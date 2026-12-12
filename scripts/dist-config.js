'use strict';

const fs = require('fs');
const path = require('path');
const vm = require('vm');

const PROJECT_PAGE_CATEGORIES = [
    'Commercial',
    'Hospitality',
    'Institutional',
    'Mixed-Use',
    'Mix Used Development',
    'Residential',
    'Residential Development'
];

const ROOT_RUNTIME_FILES = [
    '_headers',
    '_redirects',
    'index.html',
    '404.html',
    'gallery-data.js',
    'script.min.js',
    'styles.min.css',
    'site.webmanifest',
    'sitemap.xml',
    'robots.txt'
];

// Changing a reference here can activate media that is already in the repo.
const ROOT_ASSET_SOURCES = ['index.html', '404.html', 'site.webmanifest', 'styles.css'];

const INTERACTIVE_PRESENTATION_DIR = 'presentation/interactive_presentation_demo';
const CINEMATIC_PRESENTATION_DIR = 'presentation/cinematic_web_presentation';
const FORESTVILLE_PRESENTATION_DIR = 'presentation/forestville';

const SPECIAL_PRESENTATION_DIRS = new Set([
    INTERACTIVE_PRESENTATION_DIR,
    CINEMATIC_PRESENTATION_DIR,
    FORESTVILLE_PRESENTATION_DIR
]);

// These are source/authoring copies, not independently published presentations.
// A .no-publish marker gives future drafts the same explicit opt-out mechanism.
const EXCLUDED_PRESENTATION_DIR_NAMES = new Set([
    'Interactive Web Presentation',
    'animated_webpage'
]);

const RUNTIME_ASSET_EXTENSIONS = new Set([
    '.avif',
    '.bin',
    '.draco',
    '.exr',
    '.gif',
    '.glb',
    '.gltf',
    '.hdr',
    '.jpeg',
    '.jpg',
    '.json',
    '.ktx2',
    '.mp4',
    '.ply',
    '.png',
    '.splat',
    '.svg',
    '.ttf',
    '.wasm',
    '.webm',
    '.webp',
    '.woff',
    '.woff2'
]);

const PRESENTATION_RUNTIME_EXTENSIONS = new Set([
    ...RUNTIME_ASSET_EXTENSIONS,
    '.css',
    '.html',
    '.js',
    '.mjs',
    '.txt',
    '.webmanifest',
    '.xml'
]);

function toPosix(relativePath) {
    return relativePath.split(path.sep).join('/');
}

function decodeUrlPath(value) {
    try {
        return decodeURIComponent(value);
    } catch {
        return value;
    }
}

function withoutUrlSuffix(value) {
    return value.split(/[?#]/, 1)[0];
}

function extractReferenceValues(text) {
    // Exported HTML can contain serialized markup with escaped attribute quotes.
    text = text.replace(/\\"/g, '"');
    const references = [];
    const patterns = [
        /\b(?:src|href|data-src|poster|content)\s*=\s*["']([^"']+)["']/gi,
        /["'](?:src|href|data-src|poster)["']\s*:\s*["']([^"']+)["']/gi,
        /\burl\(\s*"([^"\r\n]+)"\s*\)/gi,
        /\burl\(\s*'([^'\r\n]+)'\s*\)/gi,
        /\burl\(\s*([^"'`(),\s]+)\s*\)/gi,
        /["'`]((?:\.\.\/|\.\/)?(?:assets|presentation|projects)\/[^"'`]+)["'`]/gi
    ];

    for (const pattern of patterns) {
        for (const match of text.matchAll(pattern)) {
            references.push(match[1]);
        }
    }

    return [...new Set(references)];
}

function localAssetReference(value) {
    if (typeof value !== 'string' || !value || value.includes('${')) return null;

    const cleanValue = decodeUrlPath(withoutUrlSuffix(value.trim()));
    if (!cleanValue || /^(?:[a-z][a-z0-9+.-]*:|\/\/|#)/i.test(cleanValue)) return null;

    const normalized = cleanValue.replace(/^\.\//, '');
    if (normalized.startsWith('assets/')) return normalized;
    return null;
}

function loadGalleryData(rootDir) {
    const galleryPath = path.join(rootDir, 'gallery-data.js');
    const source = fs.readFileSync(galleryPath, 'utf8').replace(/^\uFEFF/, '').replace(/window\./g, 'global.');
    const sandbox = { global: {} };
    sandbox.window = sandbox.global;
    vm.runInNewContext(source, sandbox, { filename: galleryPath });

    if (!sandbox.global.galleryData || typeof sandbox.global.galleryData !== 'object') {
        throw new Error('gallery-data.js did not define an object at window.galleryData');
    }

    return sandbox.global.galleryData;
}

function galleryMediaPath(category, projectName, filename) {
    if (typeof filename !== 'string') return null;
    const decoded = decodeUrlPath(withoutUrlSuffix(filename));
    if (!decoded || /^(?:[a-z][a-z0-9+.-]*:|\/\/)/i.test(decoded)) return null;
    const relative = decoded.replace(/^(?:\.\/|\/)/, '');
    if (/^(?:assets|presentation)\//.test(relative)) return toPosix(relative);
    const folder = projectName && projectName !== '_standalone' ? `${projectName}/` : '';
    return toPosix(`assets/${category}/${folder}${relative}`);
}

function collectGalleryAssetReferences(galleryData) {
    const references = new Set();
    function addEntry(category, projectName, entry) {
        const filename = entry && typeof entry === 'object' ? entry.src : entry;
        const relative = galleryMediaPath(category, projectName, filename);
        // Presentation assets are collected by the published-presentation inventory.
        if (relative?.startsWith('assets/')) references.add(relative);
    }

    for (const [category, categoryData] of Object.entries(galleryData)) {
        if (Array.isArray(categoryData)) {
            categoryData.forEach(entry => addEntry(category, null, entry));
            continue;
        }

        if (!categoryData || typeof categoryData !== 'object') continue;
        for (const [projectName, entries] of Object.entries(categoryData)) {
            if (!Array.isArray(entries)) continue;
            entries.forEach(entry => addEntry(category, projectName, entry));
        }
    }

    return references;
}

function collectRootReferencedAssets(rootDir) {
    const references = new Set();
    for (const relativeFile of ROOT_ASSET_SOURCES) {
        const absoluteFile = path.join(rootDir, relativeFile);
        if (!fs.existsSync(absoluteFile)) continue;
        const source = fs.readFileSync(absoluteFile, 'utf8');
        for (const reference of extractReferenceValues(source)) {
            const asset = localAssetReference(reference);
            if (asset) references.add(asset);
        }
    }

    return references;
}

function walkFiles(directory) {
    const files = [];
    if (!fs.existsSync(directory)) return files;

    for (const entry of fs.readdirSync(directory, { withFileTypes: true })) {
        const absolutePath = path.join(directory, entry.name);
        if (entry.isDirectory()) {
            files.push(...walkFiles(absolutePath).map(relative => toPosix(path.join(entry.name, relative))));
        } else if (entry.isFile()) {
            files.push(entry.name);
        }
    }

    return files;
}

function collectRuntimeFiles(directory) {
    return walkFiles(directory).filter(relative => RUNTIME_ASSET_EXTENSIONS.has(path.extname(relative).toLowerCase()));
}

function discoverPresentationDirs(rootDir) {
    const presentationRoot = path.join(rootDir, 'presentation');
    if (!fs.existsSync(presentationRoot)) return [];

    return fs.readdirSync(presentationRoot, { withFileTypes: true })
        .filter(entry => entry.isDirectory())
        .filter(entry => !EXCLUDED_PRESENTATION_DIR_NAMES.has(entry.name))
        .filter(entry => !fs.existsSync(path.join(presentationRoot, entry.name, '.no-publish')))
        .filter(entry => {
            const indexPath = path.join(presentationRoot, entry.name, 'index.html');
            return fs.existsSync(indexPath) && fs.lstatSync(indexPath).isFile();
        })
        .map(entry => `presentation/${entry.name}`)
        .sort((left, right) => left.localeCompare(right));
}

function collectReferencedProjectManifests(presentationRoot, runtimeFiles) {
    const referenced = new Set();
    const textExtensions = new Set(['.css', '.html', '.js', '.mjs', '.txt', '.xml']);

    for (const relativeFile of runtimeFiles) {
        if (!textExtensions.has(path.posix.extname(relativeFile).toLowerCase())) continue;
        const source = fs.readFileSync(path.join(presentationRoot, relativeFile.replaceAll('/', path.sep)), 'utf8');
        const manifestReferences = source.matchAll(/["'`]([^"'`]*project\.manifest\.json(?:[?#][^"'`]*)?)["'`]/gi);
        for (const match of manifestReferences) {
            const decoded = decodeUrlPath(withoutUrlSuffix(match[1])).replaceAll('\\', '/');
            if (/^(?:[a-z][a-z0-9+.-]*:|\/\/|\/)/i.test(decoded)) continue;
            const resolved = path.posix.normalize(path.posix.join(path.posix.dirname(relativeFile), decoded));
            if (resolved !== '..' && !resolved.startsWith('../')) referenced.add(resolved);
        }
    }

    return referenced;
}

function runtimeSourcesReferenceDirectory(presentationRoot, runtimeFiles, directoryName) {
    const textExtensions = new Set(['.css', '.html', '.js', '.mjs', '.rsc', '.txt', '.xml']);
    const marker = `${directoryName}/`;

    return runtimeFiles.some(relativeFile => {
        if (!textExtensions.has(path.posix.extname(relativeFile).toLowerCase())) return false;
        const absoluteFile = path.join(presentationRoot, relativeFile.replaceAll('/', path.sep));
        return fs.readFileSync(absoluteFile, 'utf8').includes(marker);
    });
}

function collectGenericPresentationRuntimeFiles(rootDir, presentationDir) {
    const presentationsRoot = path.resolve(rootDir, 'presentation');
    const presentationRoot = path.resolve(rootDir, presentationDir.replaceAll('/', path.sep));
    if (path.dirname(presentationRoot) !== presentationsRoot) {
        throw new Error(`Presentation must be an immediate child of presentation/: ${presentationDir}`);
    }

    // This static export uses framework chunks and a nested 3D viewer at runtime.
    // Keep the exception scoped so other presentations' authoring folders stay private.
    const isSiteFeasibility = presentationDir === 'presentation/site_feasibility';
    const runtimeExtensions = isSiteFeasibility
        ? new Set([...PRESENTATION_RUNTIME_EXTENSIONS, '.rsc', '.bin'])
        : PRESENTATION_RUNTIME_EXTENSIONS;

    const entries = fs.readdirSync(presentationRoot, { withFileTypes: true });
    const referenceFiles = entries
        .filter(entry => entry.isFile())
        .filter(entry => runtimeExtensions.has(path.extname(entry.name).toLowerCase()))
        .map(entry => entry.name);
    const assetsEntry = entries.find(entry => entry.isDirectory() && entry.name.toLowerCase() === 'assets');
    if (assetsEntry) {
        for (const relative of collectRuntimeFiles(path.join(presentationRoot, assetsEntry.name))) {
            referenceFiles.push(toPosix(path.join(assetsEntry.name, relative)));
        }
    }

    const runtimeFiles = [];
    for (const entry of entries) {
        if (entry.isFile()) {
            // Blender import copy produced by Orchard's decompressor; the viewer uses model.glb.
            if (presentationDir === 'presentation/orchard_architectural_maquette'
                && entry.name === 'model_decompressed.glb') continue;
            const extension = path.extname(entry.name).toLowerCase();
            if (entry.name.toLowerCase() !== 'project.manifest.json' && runtimeExtensions.has(extension)) {
                runtimeFiles.push(entry.name);
            }
            continue;
        }

        // Keep a vendor tree only when the shipped runtime uses it. This lets
        // exported viewers bring their local libraries and codecs along while
        // leaving unreferenced authoring dependencies out of the deployment.
        const isWhiteModelVendor = presentationDir === 'presentation/white_model' && entry.name === 'vendor';
        const isReferencedVendor = entry.name === 'vendor'
            && runtimeSourcesReferenceDirectory(presentationRoot, referenceFiles, entry.name);
        if (entry.isDirectory() && (isWhiteModelVendor || isReferencedVendor || (isSiteFeasibility && ['_next', 'development'].includes(entry.name)))) {
            for (const relative of walkFiles(path.join(presentationRoot, entry.name))) {
                if (runtimeExtensions.has(path.extname(relative).toLowerCase())) {
                    runtimeFiles.push(toPosix(path.join(entry.name, relative)));
                }
            }
            continue;
        }

        if (entry.isDirectory() && entry.name.toLowerCase() === 'assets') {
            const assetsRoot = path.join(presentationRoot, entry.name);
            for (const relative of collectRuntimeFiles(assetsRoot)) {
                runtimeFiles.push(toPosix(path.join(entry.name, relative)));
            }
        }
    }

    const referencedManifests = collectReferencedProjectManifests(presentationRoot, runtimeFiles);
    const manifestPath = path.join(presentationRoot, 'project.manifest.json');
    if (referencedManifests.has('project.manifest.json')
        && fs.existsSync(manifestPath)
        && fs.lstatSync(manifestPath).isFile()) {
        runtimeFiles.push('project.manifest.json');
    }

    return runtimeFiles.sort((left, right) => left.localeCompare(right));
}

function collectCinematicRuntimeAssets(rootDir) {
    const presentationRoot = path.join(rootDir, CINEMATIC_PRESENTATION_DIR.replaceAll('/', path.sep));
    const references = new Set();
    const sourceFiles = [
        path.join(presentationRoot, 'index.html'),
        path.join(presentationRoot, 'script.js'),
        path.join(presentationRoot, 'styles.css')
    ];

    for (const sourceFile of sourceFiles) {
        if (!fs.existsSync(sourceFile)) continue;
        const source = fs.readFileSync(sourceFile, 'utf8');
        for (const reference of extractReferenceValues(source)) {
            if (typeof reference !== 'string' || reference.includes('${')) continue;
            const decoded = decodeUrlPath(withoutUrlSuffix(reference.trim())).replace(/^\.\//, '');
            if (decoded.startsWith('Assets/') || decoded.startsWith('Video/')) {
                references.add(`${CINEMATIC_PRESENTATION_DIR}/${decoded}`);
            }
        }
    }

    // This video is the gallery card thumbnail/source and is not referenced by
    // the scroll page itself, so it is part of the active runtime inventory too.
    references.add(`${CINEMATIC_PRESENTATION_DIR}/Video/cinematic_web_presentation.mp4`);
    return references;
}

function slugify(text) {
    return text.toLowerCase()
        .replace(/ - F$| -F$/i, '')
        .replace(/[^a-z0-9]+/g, '-')
        .replace(/^-+|-+$/g, '');
}

function expectedProjectPageFiles(galleryData) {
    const files = new Set();

    for (const category of PROJECT_PAGE_CATEGORIES) {
        const categoryData = galleryData[category];
        if (!categoryData || typeof categoryData !== 'object' || Array.isArray(categoryData)) continue;

        for (const [projectName, entries] of Object.entries(categoryData)) {
            if (projectName === '_standalone' || !Array.isArray(entries) || entries.length === 0) continue;
            files.add(`projects/${slugify(projectName)}.html`);
        }
    }

    return files;
}

function expectedDistFiles(rootDir, galleryData = loadGalleryData(rootDir)) {
    const expected = new Set(ROOT_RUNTIME_FILES);

    for (const page of expectedProjectPageFiles(galleryData)) expected.add(page);
    for (const asset of collectGalleryAssetReferences(galleryData)) expected.add(asset);
    for (const asset of collectRootReferencedAssets(rootDir)) expected.add(asset);

    expected.add(`${INTERACTIVE_PRESENTATION_DIR}/index.html`);
    const interactiveAssetsDir = path.join(rootDir, INTERACTIVE_PRESENTATION_DIR.replaceAll('/', path.sep), 'assets');
    for (const asset of collectRuntimeFiles(interactiveAssetsDir)) {
        expected.add(`${INTERACTIVE_PRESENTATION_DIR}/assets/${asset}`);
    }

    expected.add(`${CINEMATIC_PRESENTATION_DIR}/index.html`);
    expected.add(`${CINEMATIC_PRESENTATION_DIR}/script.js`);
    expected.add(`${CINEMATIC_PRESENTATION_DIR}/styles.css`);
    for (const asset of collectCinematicRuntimeAssets(rootDir)) expected.add(asset);

    expected.add(`${FORESTVILLE_PRESENTATION_DIR}/index.html`);
    const forestvilleAssetsDir = path.join(rootDir, FORESTVILLE_PRESENTATION_DIR.replaceAll('/', path.sep), 'assets');
    for (const asset of collectRuntimeFiles(forestvilleAssetsDir)) {
        expected.add(`${FORESTVILLE_PRESENTATION_DIR}/assets/${asset}`);
    }

    for (const presentationDir of discoverPresentationDirs(rootDir)) {
        if (SPECIAL_PRESENTATION_DIRS.has(presentationDir)) continue;
        for (const relativeFile of collectGenericPresentationRuntimeFiles(rootDir, presentationDir)) {
            expected.add(`${presentationDir}/${relativeFile}`);
        }
    }

    return expected;
}

module.exports = {
    CINEMATIC_PRESENTATION_DIR,
    EXCLUDED_PRESENTATION_DIR_NAMES,
    FORESTVILLE_PRESENTATION_DIR,
    INTERACTIVE_PRESENTATION_DIR,
    PROJECT_PAGE_CATEGORIES,
    PRESENTATION_RUNTIME_EXTENSIONS,
    ROOT_ASSET_SOURCES,
    ROOT_RUNTIME_FILES,
    RUNTIME_ASSET_EXTENSIONS,
    collectCinematicRuntimeAssets,
    collectGenericPresentationRuntimeFiles,
    collectGalleryAssetReferences,
    collectRootReferencedAssets,
    collectRuntimeFiles,
    decodeUrlPath,
    discoverPresentationDirs,
    expectedDistFiles,
    expectedProjectPageFiles,
    extractReferenceValues,
    galleryMediaPath,
    loadGalleryData,
    toPosix,
    walkFiles
};
