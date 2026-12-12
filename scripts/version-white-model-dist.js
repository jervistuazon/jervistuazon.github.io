'use strict';

const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const { buildPortfolioMediaUrl, getPortfolioMediaOrigin, listOversizedMediaFiles } = require('./dist-media');

const modelFile = 'presentation/white_model/model.glb';

function versionWhiteModel(rootDir) {
    const modelPath = path.join(rootDir, 'dist', modelFile);
    const indexPath = path.join(path.dirname(modelPath), 'index.html');
    const html = fs.readFileSync(indexPath, 'utf8');
    const modelReference = /(const\s+modelData\s*=\s*)(["'])([^"']+)\2\s*;/;
    const match = modelReference.exec(html);
    if (!match) throw new Error('Could not find the white-model modelData reference to cache-bust.');

    if (!fs.statSync(modelPath, { throwIfNoEntry: false })?.isFile()) {
        // The R2 filename already contains the content hash. Only accept the
        // exact URL for this oversized source, never an arbitrary missing GLB.
        const origin = getPortfolioMediaOrigin();
        const [external] = origin ? listOversizedMediaFiles(rootDir, [modelFile]) : [];
        if (!external) throw new Error(`Missing white model GLB: dist/${modelFile}`);
        const expected = buildPortfolioMediaUrl(origin, external.objectKey);
        if (match[3].split(/[?#]/, 1)[0] !== expected) {
            throw new Error(`White model modelData must reference the current R2 model: ${expected}`);
        }
        // GLTFLoader otherwise resolves the GLB's relative buffers and textures
        // against R2. The viewer's assets/model-landscape.bin stays on Pages.
        const viewer = html.replace(
            /(new\s+GLTFLoader\(\s*\))(\s*\.load\(\s*modelData\b)/,
            "$1.setResourcePath('./')$2"
        );
        if (viewer !== html) fs.writeFileSync(indexPath, viewer);
        console.log(`[OK] White model uses the versioned R2 object: ${external.objectKey}`);
        return;
    }

    if (!/^\.\/model\.glb(?:\?v=[^"']+)?$/.test(match[3])) {
        throw new Error('Expected a local ./model.glb reference for the White Model.');
    }

    const modelHash = crypto
        .createHash('sha256')
        .update(fs.readFileSync(modelPath))
        .digest('hex')
        .slice(0, 16);

    const versioned = html.replace(modelReference, () => match[0].replace(match[3], `./model.glb?v=${modelHash}`));
    if (html !== versioned) fs.writeFileSync(indexPath, versioned);

    console.log(`[OK] white_model/model.glb cache version: ${modelHash}`);
}

if (require.main === module) {
    try {
        versionWhiteModel(path.resolve(__dirname, '..'));
    } catch (error) {
        console.error(`[ERROR] White model cache busting failed: ${error.message}`);
        process.exitCode = 1;
    }
}

module.exports = { versionWhiteModel };
