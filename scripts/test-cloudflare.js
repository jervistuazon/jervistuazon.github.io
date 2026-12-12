'use strict';

const assert = require('assert');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { patchForestville } = require('./fix-forestville-dist');
const { versionWhiteModel } = require('./version-white-model-dist');

const {
    FORESTVILLE_PRESENTATION_DIR,
    collectGenericPresentationRuntimeFiles,
    collectRuntimeFiles,
    discoverPresentationDirs,
    expectedDistFiles,
    extractReferenceValues,
    loadGalleryData
} = require('./dist-config');
const {
    buildPortfolioMediaUrl,
    externalizeOversizedMedia,
    getMediaContentType,
    getPortfolioMediaOrigin,
    isExternalizableMediaPath,
    listOversizedMediaFiles,
    PAGE_ASSET_LIMIT_BYTES,
    replaceMediaReferences,
    verifyExternalizedMedia
} = require('./dist-media');

const origin = 'https://www.jervistuazon.com';
const rootDir = path.resolve(__dirname, '..');
const oversizedFiles = [
    'assets/Interactive Presentation/Apartment Demo.mp4',
    'presentation/cinematic_web_presentation/Video/Sequence Demo.mp4',
    'presentation/new_web_presentation/assets/Sequence Demo.mp4'
];

function createOversizedFixture(filePath) {
    fs.mkdirSync(path.dirname(filePath), { recursive: true });
    fs.writeFileSync(filePath, 'fixture');
    fs.truncateSync(filePath, PAGE_ASSET_LIMIT_BYTES + 1);
}

function assertGalleryMediaPaths(rootDir) {
    const distDir = path.join(rootDir, 'dist');
    const commercial = 'assets/Commercial/Sushi Bar/Foyer.webp';
    const residential = 'assets/Residential/House/Foyer.webp';
    const mixedEncoding = 'assets/Commercial/Prism+/A + B.webp';
    const source = `window.galleryData = {
        Commercial: {
            "Sushi Bar": ["Foyer.webp", { src: "Foyer.webp?v=3#view", label: "Foyer.webp", href: "Foyer.webp", featured: true }],
            Lobby: ["Foyer.webp"],
            "Prism+": ["A%20+%20B.webp"],
            _standalone: ["Foyer.webp", "assets/Commercial/Sushi%20Bar/Foyer.webp"]
        },
        Residential: { House: ["Foyer.webp"] },
        Other: ["Foyer.webp", "https://example.org/Foyer.webp"]
    };
    window.galleryCategories = ["Commercial", "Residential"]; // "Foyer.webp"`;
    const gallery = path.join(distDir, 'gallery-data.js');
    fs.mkdirSync(distDir, { recursive: true });
    fs.writeFileSync(path.join(rootDir, 'gallery-data.js'), source);
    fs.writeFileSync(gallery, source);
    createOversizedFixture(path.join(rootDir, commercial));
    createOversizedFixture(path.join(rootDir, mixedEncoding));
    fs.writeFileSync(path.join(distDir, 'index.html'), `<img src="${mixedEncoding}">`);
    const expectedFiles = expectedDistFiles(rootDir);
    assert.ok(expectedFiles.has(commercial) && expectedFiles.has(residential));
    const plan = listOversizedMediaFiles(rootDir, expectedFiles);
    assert.deepStrictEqual(new Set(plan.map(file => file.relativePath)), new Set([commercial, mixedEncoding]));
    externalizeOversizedMedia({ distDir, oversizedFiles: plan });
    const urlFor = relative => buildPortfolioMediaUrl(origin, plan.find(file => file.relativePath === relative).objectKey);
    const url = urlFor(commercial);
    const mixedUrl = urlFor(mixedEncoding);
    const expected = source.replace('"Foyer.webp"', JSON.stringify(url))
        .replace('Foyer.webp?v=3#view', url + '?v=3#view')
        .replace('A%20+%20B.webp', mixedUrl)
        .replace('assets/Commercial/Sushi%20Bar/Foyer.webp', url);
    assert.strictEqual(fs.readFileSync(gallery, 'utf8'), expected);
    const check = () => verifyExternalizedMedia({ rootDir, distDir, expectedFiles }).errors;
    assert.deepStrictEqual(check(), []);
    fs.writeFileSync(gallery, expected.replace(mixedUrl, 'A%20+%20B.webp'));
    assert.deepStrictEqual(check(), ['Local oversized runtime asset reference remains in dist/: ' + mixedEncoding]);
    fs.writeFileSync(gallery, expected.replace(url, 'Foyer.webp'));
    assert.deepStrictEqual(check(), ['Local oversized runtime asset reference remains in dist/: ' + commercial]);
    const second = replaceMediaReferences(expected, residential, 'gallery-data.js', 'https://media.example/house.webp');
    assert.strictEqual(second.replacements, 1);
    assert.strictEqual(second.text, expected.replace('House: ["Foyer.webp"]', 'House: ["https://media.example/house.webp"]'));
    console.log('[OK] Gallery rewrites respect project paths and preserve custom fields.');
}

function assertWhiteModelVersioning(rootDir) {
    const distDir = path.join(rootDir, 'dist');
    const relative = 'presentation/white_model/model.glb';
    const localModel = path.join(distDir, relative);
    const index = path.join(path.dirname(localModel), 'index.html');
    const readIndex = () => fs.readFileSync(index, 'utf8');
    fs.mkdirSync(path.dirname(index), { recursive: true });
    fs.writeFileSync(index, 'const modelData = "./model.glb?v=old";');
    fs.writeFileSync(localModel, 'local glb');
    versionWhiteModel(rootDir);
    const local = readIndex();
    assert.match(local, /model\.glb\?v=[a-f0-9]{16}"/);
    versionWhiteModel(rootDir);
    assert.strictEqual(readIndex(), local);
    fs.unlinkSync(localModel);
    assert.throws(() => versionWhiteModel(rootDir), /Missing white model GLB/);

    createOversizedFixture(path.join(rootDir, relative));
    const plan = listOversizedMediaFiles(rootDir, [relative]);
    fs.copyFileSync(path.resolve(__dirname, '../presentation/white_model/index.html'), index);
    externalizeOversizedMedia({ distDir, oversizedFiles: plan });
    const url = buildPortfolioMediaUrl(origin, plan[0].objectKey);
    versionWhiteModel(rootDir);
    const viewer = readIndex();
    assert.ok(viewer.includes(`const modelData = "${url}";`));
    assert.match(viewer, /\.setResourcePath\(['"]\.\/['"]\)\s*\.load\(\s*modelData\b/);
    versionWhiteModel(rootDir);
    assert.strictEqual(readIndex(), viewer);
    fs.writeFileSync(index, viewer.replace(url, 'https://invalid.example/model.glb'));
    assert.throws(() => versionWhiteModel(rootDir), /current R2 model/);
    fs.writeFileSync(index, `const modelData = "${url}";`);
    fs.appendFileSync(path.join(rootDir, relative), 'changed');
    assert.throws(() => versionWhiteModel(rootDir), /current R2 model/);
    console.log('[OK] White Model supports local and hashed R2 URLs and rejects missing or stale models.');
}

function assertThaneRoutes() {
    const target = '/presentation/thane_master/';
    const expected = expectedDistFiles(rootDir);
    assert.ok(expected.has('_redirects') && expected.has(target.slice(1) + 'index.html'));
    assert.ok(!expected.has('presentation/thane/index.html'), 'The old Thane model should stay out of the published site.');
    const rules = fs.readFileSync(path.join(rootDir, '_redirects'), 'utf8')
        .split(/\r?\n/).map(line => line.trim().split(/\s+/));
    for (const from of ['/thane', '/thane_master', '/presentation/thane']) {
        for (const alias of [from, from + '/']) {
            assert.deepStrictEqual(rules.find(([url]) => url === alias), [alias, target, '301']);
        }
    }
    assert.ok(!rules.some(([url]) => url === target), 'The canonical viewer must open directly.');
    console.log('[OK] Thane shortcuts lead to one published viewer.');
}

function assertForestvillePresentationInventory() {
    const presentationRoot = path.join(rootDir, FORESTVILLE_PRESENTATION_DIR.replaceAll('/', path.sep));
    const sourceIndex = path.join(presentationRoot, 'index.html');
    const sourceAssets = path.join(presentationRoot, 'assets');
    assert.ok(fs.existsSync(sourceIndex), 'Forestville source index.html is missing.');

    const runtimeAssets = collectRuntimeFiles(sourceAssets);
    assert.ok(runtimeAssets.length > 0, 'Forestville runtime asset inventory is empty.');
    const runtimeExtensions = new Set(runtimeAssets.map(relative => path.extname(relative).toLowerCase()));
    for (const extension of ['.jpg', '.json', '.ttf']) {
        assert.ok(runtimeExtensions.has(extension), `Forestville runtime inventory is missing ${extension} assets.`);
    }

    const expected = expectedDistFiles(rootDir, loadGalleryData(rootDir));
    const indexRelative = `${FORESTVILLE_PRESENTATION_DIR}/index.html`;
    assert.ok(expected.has(indexRelative), `Expected dist inventory is missing ${indexRelative}.`);

    for (const asset of runtimeAssets) {
        const relative = `${FORESTVILLE_PRESENTATION_DIR}/assets/${asset}`;
        assert.ok(expected.has(relative), `Expected dist inventory is missing ${relative}.`);
    }

    console.log(`[OK] Forestville presentation inventory regression checks passed (${runtimeAssets.length} runtime assets).`);
}

function assertForestvilleBuildPatch() {
    const raw = '<html>\n<body>\n<button id="requestLandscapeButton">Rotate</button>  </body>\n</html>';
    const patched = patchForestville(raw);
    assert.strictEqual(patchForestville(patched), patched);
    assert.strictEqual(patchForestville(raw.replaceAll('\n', '\r\n')).replaceAll('\r\n', '\n'), patched);
    assert.strictEqual(patched.match(/FORESTVILLE_MOBILE_LANDSCAPE_FIX_START/g).length, 1);
    assert.match(patched, /--mobile-ui-scale/);
    assert.match(patched, /VIEW LANDSCAPE/);
    const version = html => html.match(/const cacheVersion = '([0-9a-f]{12})'/)[1];
    assert.notStrictEqual(version(patched), version(patchForestville(raw.replace('Rotate', 'View'))));
    assert.throws(() => patchForestville('<body>'), /missing <\/body>/);
    console.log('[OK] Forestville export patch is stable across rebuilds and line endings.');
}

function assertPresentationDiscovery() {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-presentation-discovery-'));
    try {
        const presentationRoot = path.join(fixtureRoot, 'presentation');
        const publishable = path.join(presentationRoot, 'new_presentation');
        fs.mkdirSync(path.join(publishable, 'assets'), { recursive: true });
        fs.writeFileSync(path.join(publishable, 'index.html'), '<script src="app.js"></script>');
        fs.writeFileSync(path.join(publishable, 'app.js'), 'console.log("runtime");');
        fs.writeFileSync(path.join(publishable, 'assets', 'image.webp'), 'image');
        fs.writeFileSync(path.join(publishable, 'project.manifest.json'), '{}');
        fs.mkdirSync(path.join(publishable, 'Tools'), { recursive: true });
        fs.writeFileSync(path.join(publishable, 'Tools', 'editor.html'), 'authoring tool');
        fs.mkdirSync(path.join(publishable, 'vendor'), { recursive: true });
        fs.writeFileSync(path.join(publishable, 'vendor', 'editor.js'), 'authoring library');

        const whiteModel = path.join(presentationRoot, 'white_model');
        fs.mkdirSync(path.join(whiteModel, 'vendor', 'examples', 'jsm'), { recursive: true });
        fs.writeFileSync(path.join(whiteModel, 'index.html'), '<script src="./vendor/three.module.js"></script>');
        fs.writeFileSync(path.join(whiteModel, 'vendor', 'three.module.js'), 'runtime');
        fs.writeFileSync(path.join(whiteModel, 'vendor', 'examples', 'jsm', 'loader.js'), 'runtime');
        fs.writeFileSync(path.join(whiteModel, 'vendor', 'authoring.psd'), 'not runtime');
        assert.deepStrictEqual(collectGenericPresentationRuntimeFiles(fixtureRoot, 'presentation/white_model'), [
            'index.html', 'vendor/examples/jsm/loader.js', 'vendor/three.module.js'
        ]);

        const duplicate = path.join(presentationRoot, 'Interactive Web Presentation');
        fs.mkdirSync(duplicate, { recursive: true });
        fs.writeFileSync(path.join(duplicate, 'index.html'), 'duplicate');

        const draft = path.join(presentationRoot, 'draft_presentation');
        fs.mkdirSync(draft, { recursive: true });
        fs.writeFileSync(path.join(draft, 'index.html'), 'draft');
        fs.writeFileSync(path.join(draft, '.no-publish'), '');

        const incomplete = path.join(presentationRoot, 'missing_index');
        fs.mkdirSync(incomplete, { recursive: true });
        fs.writeFileSync(path.join(incomplete, 'app.js'), 'console.log("not publishable");');

        assert.deepStrictEqual(discoverPresentationDirs(fixtureRoot), ['presentation/new_presentation', 'presentation/white_model']);
        assert.deepStrictEqual(
            collectGenericPresentationRuntimeFiles(fixtureRoot, 'presentation/new_presentation'),
            ['app.js', 'assets/image.webp', 'index.html']
        );
        assert.throws(
            () => collectGenericPresentationRuntimeFiles(fixtureRoot, 'presentation/new_presentation/nested'),
            /immediate child/
        );

        fs.writeFileSync(path.join(publishable, 'app.js'), 'fetch("./project.manifest.json");');
        assert.deepStrictEqual(
            collectGenericPresentationRuntimeFiles(fixtureRoot, 'presentation/new_presentation'),
            ['app.js', 'assets/image.webp', 'index.html', 'project.manifest.json']
        );
    } finally {
        fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }

    console.log('[OK] Automatic presentation discovery regression checks passed.');
}

function assertHyattPresentationInventory() {
    const hyattPresentationDir = 'presentation/hyatt_web_presentation';
    const presentationRoot = path.join(rootDir, hyattPresentationDir.replaceAll('/', path.sep));
    const sourceIndex = path.join(presentationRoot, 'index.html');
    const sourceAssets = path.join(presentationRoot, 'assets');
    assert.ok(fs.existsSync(sourceIndex), 'Hyatt source index.html is missing.');

    const runtimeAssets = collectRuntimeFiles(sourceAssets);
    assert.ok(runtimeAssets.length > 0, 'Hyatt runtime asset inventory is empty.');
    // Exports can change image formats. Check the assets used by the current page.
    const references = extractReferenceValues(fs.readFileSync(sourceIndex, 'utf8'))
        .filter(value => /^(?:\.\/)?assets\//.test(value))
        .map(value => decodeURIComponent(value.split(/[?#]/, 1)[0]).replace(/^\.\//, ''));
    assert.ok(references.some(value => /\.(?:jpe?g|png|webp|avif)$/i.test(value)), 'Missing Hyatt images.');
    assert.ok(references.some(value => /\.(?:mp4|webm)$/i.test(value)), 'Missing Hyatt video.');

    const expected = expectedDistFiles(rootDir, loadGalleryData(rootDir));
    assert.ok(discoverPresentationDirs(rootDir).includes(hyattPresentationDir), 'Hyatt presentation was not auto-discovered.');
    const indexRelative = `${hyattPresentationDir}/index.html`;
    assert.ok(expected.has(indexRelative), `Expected dist inventory is missing ${indexRelative}.`);
    for (const reference of references) {
        assert.ok(expected.has(`${hyattPresentationDir}/${reference}`), `Unpublished Hyatt asset: ${reference}`);
    }

    for (const asset of runtimeAssets) {
        const relative = `${hyattPresentationDir}/assets/${asset}`;
        assert.ok(expected.has(relative), `Expected dist inventory is missing ${relative}.`);
    }
    assert.ok(!expected.has(`${hyattPresentationDir}/project.manifest.json`), 'Authoring-only Hyatt manifest must not be published.');

    console.log(`[OK] Hyatt presentation inventory regression checks passed (${runtimeAssets.length} runtime assets).`);
}

function assertOrchardRuntimeInventory() {
    const orchardDir = 'presentation/orchard_architectural_maquette';
    const runtimeFiles = collectGenericPresentationRuntimeFiles(rootDir, orchardDir);
    assert.ok(!runtimeFiles.includes('model_decompressed.glb'), 'Orchard Blender import copy must not be published.');
    for (const file of [
        'index.html',
        'environment.jpg',
        'model.glb',
        'vendor/three.module.js',
        'vendor/examples/jsm/loaders/GLTFLoader.js',
        'vendor/examples/jsm/libs/draco/gltf/draco_decoder.wasm'
    ]) {
        assert.ok(runtimeFiles.includes(file), `Orchard runtime inventory is missing ${file}.`);
    }

    const expected = expectedDistFiles(rootDir, loadGalleryData(rootDir));
    assert.ok(!expected.has(`${orchardDir}/model_decompressed.glb`), 'Orchard Blender import copy must not enter dist inventory.');
    for (const file of runtimeFiles) {
        assert.ok(expected.has(`${orchardDir}/${file}`), `Expected dist inventory is missing ${orchardDir}/${file}.`);
    }
    console.log(`[OK] Orchard runtime/vendor inventory regression checks passed (${runtimeFiles.length} runtime files).`);
}

function assertOversizedRuntimeMediaContract() {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-runtime-media-'));
    const distFixture = path.join(fixtureRoot, 'dist');
    const modelRelative = 'presentation/orchard_architectural_maquette/model.glb';
    const modelAbsolute = path.join(fixtureRoot, modelRelative);
    const exactRelative = 'presentation/orchard_architectural_maquette/exact.bin';
    const exactAbsolute = path.join(fixtureRoot, exactRelative);
    const previousOrigin = process.env.PORTFOLIO_MEDIA_ORIGIN;
    process.env.PORTFOLIO_MEDIA_ORIGIN = 'https://media.example';
    try {
        for (const extension of ['.avi', '.mkv', '.mov', '.mp4', '.webm']) {
            assert.ok(isExternalizableMediaPath(`assets/movie${extension}`), `${extension} videos must remain externalizable.`);
        }
        fs.mkdirSync(path.dirname(modelAbsolute), { recursive: true });
        fs.mkdirSync(path.dirname(exactAbsolute), { recursive: true });
        fs.writeFileSync(modelAbsolute, Buffer.from('fixture-model'));
        fs.writeFileSync(exactAbsolute, Buffer.alloc(PAGE_ASSET_LIMIT_BYTES));
        fs.mkdirSync(path.dirname(path.join(distFixture, modelRelative)), { recursive: true });
        fs.copyFileSync(modelAbsolute, path.join(distFixture, modelRelative));
        fs.writeFileSync(
            path.join(distFixture, 'presentation/orchard_architectural_maquette/index.html'),
            '<script>const modelData = "./model.glb?rev=1#mesh";</script>'
        );

        const exactInventory = listOversizedMediaFiles(fixtureRoot, new Set([exactRelative]));
        assert.deepStrictEqual(exactInventory, [], 'A file exactly at 25 MiB must remain eligible for Pages.');

        fs.truncateSync(modelAbsolute, PAGE_ASSET_LIMIT_BYTES + 1);
        fs.copyFileSync(modelAbsolute, path.join(distFixture, modelRelative));
        const inventory = listOversizedMediaFiles(fixtureRoot, new Set([modelRelative]));
        assert.strictEqual(inventory.length, 1);
        assert.strictEqual(inventory[0].contentType, 'model/gltf-binary');
        assert.match(inventory[0].objectKey, /^presentation\/orchard_architectural_maquette\/model\.[0-9a-f]{16}\.glb$/);
        assert.strictEqual(getMediaContentType('presentation/orchard/model.glb'), 'model/gltf-binary');

        const hash = require('crypto').createHash('sha256').update(fs.readFileSync(modelAbsolute)).digest('hex').slice(0, 16);
        assert.ok(inventory[0].objectKey.endsWith(`model.${hash}.glb`));

        const rewritten = replaceMediaReferences(
            '"./model.glb?rev=1#mesh" "/presentation/orchard_architectural_maquette/model.glb" "./model.glb.backup" "./model.glb2" "https://host/?file=./model.glb" "https://cdn.example/model.glb"',
            modelRelative,
            'presentation/orchard_architectural_maquette/index.html',
            buildPortfolioMediaUrl('https://media.example', inventory[0].objectKey)
        );
        assert.strictEqual(rewritten.replacements, 2);
        assert.match(rewritten.text, /https:\/\/media\.example\/presentation\/orchard_architectural_maquette\/model\.[0-9a-f]{16}\.glb\?rev=1#mesh/);
        assert.match(rewritten.text, /https:\/\/media\.example\/presentation\/orchard_architectural_maquette\/model\.[0-9a-f]{16}\.glb/);
        assert.match(rewritten.text, /\.\/model\.glb\.backup/);
        assert.match(rewritten.text, /\.\/model\.glb2/);
        assert.match(rewritten.text, /https:\/\/host\/\?file=\.\/model\.glb/);
        assert.match(rewritten.text, /https:\/\/cdn\.example\/model\.glb/);

        const nestedRelative = replaceMediaReferences(
            '"../model.glb?camera=1#frame"',
            modelRelative,
            'presentation/orchard_architectural_maquette/nested/view.js',
            buildPortfolioMediaUrl('https://media.example', inventory[0].objectKey)
        );
        assert.strictEqual(nestedRelative.replacements, 1);
        assert.match(nestedRelative.text, /https:\/\/media\.example\/presentation\/orchard_architectural_maquette\/model\.[0-9a-f]{16}\.glb\?camera=1#frame/);

        const encodedRelative = replaceMediaReferences(
            '"/presentation/orchard_architectural_maquette/model%20file.glb?variant=2#encoded"',
            'presentation/orchard_architectural_maquette/model file.glb',
            'presentation/orchard_architectural_maquette/index.html',
            'https://media.example/presentation/orchard_architectural_maquette/model-file-hash.glb'
        );
        assert.strictEqual(encodedRelative.replacements, 1);
        assert.match(encodedRelative.text, /model-file-hash\.glb\?variant=2#encoded/);

        const externalized = externalizeOversizedMedia({
            distDir: distFixture,
            expectedFiles: new Set([modelRelative])
        });
        assert.strictEqual(externalized[0].objectKey, inventory[0].objectKey);
        assert.ok(!fs.existsSync(path.join(distFixture, modelRelative)));
        const externalizedIndex = fs.readFileSync(path.join(distFixture, 'presentation/orchard_architectural_maquette/index.html'), 'utf8');
        assert.match(externalizedIndex, new RegExp(`https://media\\.example`, 'i'));
        assert.deepStrictEqual(
            verifyExternalizedMedia({
                distDir: distFixture,
                rootDir: fixtureRoot,
                expectedFiles: new Set([modelRelative])
            }).errors,
            []
        );
    } finally {
        if (previousOrigin === undefined) delete process.env.PORTFOLIO_MEDIA_ORIGIN;
        else process.env.PORTFOLIO_MEDIA_ORIGIN = previousOrigin;
        fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
    console.log('[OK] Oversized runtime-asset limit, hashing, MIME, and rewrite checks passed.');
}

function assertGltfDependencyGuard() {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-gltf-guard-'));
    const relativePath = 'presentation/gltf_viewer/model.gltf';
    const absolutePath = path.join(fixtureRoot, relativePath);
    try {
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(
            absolutePath,
            JSON.stringify({ buffers: [{ uri: 'model.bin' }], extras: 'x'.repeat(PAGE_ASSET_LIMIT_BYTES + 1) })
        );
        assert.throws(
            () => listOversizedMediaFiles(fixtureRoot, new Set([relativePath])),
            /Cannot externalize oversized glTF .*local buffer\/image resources/
        );
    } finally {
        fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
    console.log('[OK] Oversized glTF external-dependency guard passed.');
}

function assertPublishedMediaInventoryScope() {
    const fixtureRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-media-inventory-'));
    const createOversizedSparseFile = relativePath => {
        const absolutePath = path.join(fixtureRoot, relativePath);
        fs.mkdirSync(path.dirname(absolutePath), { recursive: true });
        fs.writeFileSync(absolutePath, Buffer.from('runtime fixture'));
        fs.truncateSync(absolutePath, PAGE_ASSET_LIMIT_BYTES + 1);
    };
    try {
        fs.writeFileSync(path.join(fixtureRoot, 'gallery-data.js'), 'window.galleryData = {};');
        fs.mkdirSync(path.join(fixtureRoot, 'presentation', 'published'), { recursive: true });
        fs.writeFileSync(path.join(fixtureRoot, 'presentation', 'published', 'index.html'), '<script>load("./model.glb")</script>');
        createOversizedSparseFile('presentation/published/model.glb');

        const orchardDir = 'presentation/orchard_architectural_maquette';
        fs.mkdirSync(path.join(fixtureRoot, orchardDir), { recursive: true });
        fs.writeFileSync(path.join(fixtureRoot, orchardDir, 'index.html'), '<script>load("./model.glb")</script>');
        createOversizedSparseFile(`${orchardDir}/model.glb`);
        createOversizedSparseFile(`${orchardDir}/model_decompressed.glb`);

        fs.mkdirSync(path.join(fixtureRoot, 'presentation', 'draft'), { recursive: true });
        fs.writeFileSync(path.join(fixtureRoot, 'presentation', 'draft', '.no-publish'), '');
        createOversizedSparseFile('presentation/draft/model.glb');
        createOversizedSparseFile('presentation/published/notes.pdf');
        createOversizedSparseFile('presentation/published/node_modules/hidden.glb');
        createOversizedSparseFile('dist/hidden.glb');
        createOversizedSparseFile('assets/drafts/hidden.mp4');

        const inventory = listOversizedMediaFiles(fixtureRoot);
        assert.deepStrictEqual(inventory.map(file => file.relativePath), [
            `${orchardDir}/model.glb`,
            'presentation/published/model.glb'
        ]);
        assert.ok(fs.existsSync(path.join(fixtureRoot, orchardDir, 'model_decompressed.glb')), 'Inventory exclusion must preserve the local Blender import copy.');
    } finally {
        fs.rmSync(fixtureRoot, { recursive: true, force: true });
    }
    console.log('[OK] Published runtime media inventory excludes drafts, tools, docs, and dist files.');
}

const previousOrigin = process.env.PORTFOLIO_MEDIA_ORIGIN;
const temporaryRoot = fs.mkdtempSync(path.join(os.tmpdir(), 'portfolio-pages-media-'));
const distDir = path.join(temporaryRoot, 'dist');

try {
    const siteDir = 'presentation/site_feasibility';
    const siteFiles = collectGenericPresentationRuntimeFiles(rootDir, siteDir);
    for (const file of ['index.rsc', '_next/static/chunks/index-6WA9XbZN.js',
        '_next/static/css/page.Ceravn7Y.css', 'development/index.html',
        'development/vendor/three.module.js', 'development/model-manifest.json']) {
        assert.ok(siteFiles.includes(file), `Site feasibility runtime is missing ${file}.`);
    }
    const modelManifest = JSON.parse(fs.readFileSync(path.join(rootDir, siteDir, 'development/model-manifest.json'), 'utf8'));
    let modelBytes = 0;
    for (const part of modelManifest.parts) {
        assert.ok(siteFiles.includes(`development/${part}`), `Missing model part: ${part}`);
        const bytes = fs.statSync(path.join(rootDir, siteDir, 'development', part)).size;
        assert.ok(bytes <= 25 * 1024 * 1024, `${part} exceeds the Pages size limit.`);
        modelBytes += bytes;
    }
    assert.strictEqual(modelBytes, modelManifest.bytes);
    assert.ok(!siteFiles.some(file => file.startsWith('.vite/')));
    assert.deepStrictEqual(extractReferenceValues('new URL(e,`http://localhost`);new URL(`/source`,import.meta.url)'), []);
    assert.ok(extractReferenceValues('background:url("./assets/photo (1).jpg")').includes('./assets/photo (1).jpg'));
    assert.ok(extractReferenceValues(String.raw`src=\"./assets/photo.jpg\"`).includes('./assets/photo.jpg'));
    console.log('[OK] Site feasibility runtime, model parts, and reference extraction checks passed.');
    assertPresentationDiscovery();
    assertThaneRoutes();
    assertForestvillePresentationInventory();
    assertForestvilleBuildPatch();
    assertHyattPresentationInventory();
    assertOrchardRuntimeInventory();
    assertOversizedRuntimeMediaContract();
    assertGltfDependencyGuard();
    assertPublishedMediaInventoryScope();

    process.env.PORTFOLIO_MEDIA_ORIGIN = origin;
    assert.strictEqual(getPortfolioMediaOrigin(), origin);
    assertGalleryMediaPaths(path.join(temporaryRoot, 'gallery'));
    assertWhiteModelVersioning(path.join(temporaryRoot, 'white-model'));
    assert.strictEqual(
        buildPortfolioMediaUrl(origin, oversizedFiles[0]),
        'https://www.jervistuazon.com/assets/Interactive%20Presentation/Apartment%20Demo.mp4'
    );

    for (const relativePath of oversizedFiles) {
        createOversizedFixture(path.join(temporaryRoot, relativePath));
        createOversizedFixture(path.join(distDir, relativePath));
    }

    fs.mkdirSync(path.join(distDir, 'presentation/cinematic_web_presentation'), { recursive: true });
    fs.writeFileSync(
        path.join(distDir, 'gallery-data.js'),
        'window.galleryData = { "Interactive Presentation": { _standalone: ["Apartment Demo.mp4"] } };\n'
    );
    fs.writeFileSync(
        path.join(distDir, 'presentation/cinematic_web_presentation/index.html'),
        '<source data-src="Video/Sequence%20Demo.mp4?v=123" type="video/mp4">\n'
    );
    fs.writeFileSync(
        path.join(distDir, 'presentation/new_web_presentation/index.html'),
        '<source src="assets/Sequence%20Demo.mp4?v=456" type="video/mp4">\n'
    );

    const expectedFiles = new Set(oversizedFiles);
    const externalized = externalizeOversizedMedia({ distDir, expectedFiles });
    assert.deepStrictEqual(externalized.map(file => file.relativePath), oversizedFiles);

    assert.ok(!fs.existsSync(path.join(distDir, oversizedFiles[0])));
    assert.ok(!fs.existsSync(path.join(distDir, oversizedFiles[1])));
    assert.ok(!fs.existsSync(path.join(distDir, oversizedFiles[2])));
    assert.match(
        fs.readFileSync(path.join(distDir, 'gallery-data.js'), 'utf8'),
        /https:\/\/www\.jervistuazon\.com\/assets\/Interactive%20Presentation\/Apartment%20Demo\.mp4/
    );
    assert.match(
        fs.readFileSync(path.join(distDir, 'presentation/cinematic_web_presentation/index.html'), 'utf8'),
        /https:\/\/www\.jervistuazon\.com\/presentation\/cinematic_web_presentation\/Video\/Sequence%20Demo\.mp4\?v=123/
    );
    assert.match(
        fs.readFileSync(path.join(distDir, 'presentation/new_web_presentation/index.html'), 'utf8'),
        /https:\/\/www\.jervistuazon\.com\/presentation\/new_web_presentation\/assets\/Sequence%20Demo\.mp4\?v=456/
    );

    const verification = verifyExternalizedMedia({
        distDir,
        rootDir: temporaryRoot,
        expectedFiles
    });
    assert.deepStrictEqual(verification.errors, []);

    // Reproduce a clean build where media exists only in the source tree.
    const plannedDist = path.join(temporaryRoot, 'planned');
    const index = path.join(plannedDist, 'index.html');
    const plan = listOversizedMediaFiles(temporaryRoot, expectedFiles);
    fs.mkdirSync(plannedDist);
    const links = oversizedFiles.map((file, i) => '<a href="/' + (i ? encodeURI(file) : file) + '?v=3#clip">');
    fs.writeFileSync(index, links.join('\n'));
    delete process.env.PORTFOLIO_MEDIA_ORIGIN;
    assert.deepStrictEqual(externalizeOversizedMedia({ distDir: plannedDist, oversizedFiles: plan }), []);
    assert.strictEqual(fs.readFileSync(index, 'utf8'), links.join('\n'));
    process.env.PORTFOLIO_MEDIA_ORIGIN = origin;
    externalizeOversizedMedia({ distDir: plannedDist, oversizedFiles: plan });
    const rewritten = fs.readFileSync(index, 'utf8');
    for (const file of oversizedFiles) {
        assert.ok(rewritten.includes(buildPortfolioMediaUrl(origin, file) + '?v=3#clip'));
        assert.ok(fs.existsSync(path.join(temporaryRoot, file)));
        assert.ok(!fs.existsSync(path.join(plannedDist, file)));
    }
    const check = () => verifyExternalizedMedia({ distDir: plannedDist, rootDir: temporaryRoot, expectedFiles });
    assert.deepStrictEqual(check().errors, []);
    fs.appendFileSync(index, links[1]);
    assert.deepStrictEqual(check().errors, ['Local oversized runtime asset reference remains in dist/: ' + oversizedFiles[1]]);
    fs.writeFileSync(index, links.slice(1).join('\n'));
    assert.throws(() => externalizeOversizedMedia({ distDir: plannedDist, oversizedFiles: plan }), /no rewritable dist reference/);
    console.log('[OK] Cloudflare external-media rewrite regression checks passed.');
} finally {
    if (previousOrigin === undefined) {
        delete process.env.PORTFOLIO_MEDIA_ORIGIN;
    } else {
        process.env.PORTFOLIO_MEDIA_ORIGIN = previousOrigin;
    }
    fs.rmSync(temporaryRoot, { recursive: true, force: true });
}
