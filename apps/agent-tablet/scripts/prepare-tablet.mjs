/*
LEEWAY HEADER - DO NOT REMOVE
REGION: LEEWAY.DIRECTIVE061.PREPARATION
TAG: MAC.TABLET.PACKAGING.R02
WHAT: Separate browser and backend artifacts.
WHY: Prevent public backend distribution.
WHO: MAC outside engineering support.
WHERE: Authorized Tablet build.
WHEN: 2026-12-17.
HOW: Explicit artifact separation and SHA256.
*/

import fs from 'node:fs';
import path from 'node:path';
import crypto from 'node:crypto';

const [sourceArg, targetArg] = process.argv.slice(2);

if (!sourceArg || !targetArg) {
    throw Error(
        'Usage: node prepare-tablet.mjs <dist> <output>'
    );
}

const source = fs.realpathSync(sourceArg);
const target = path.resolve(targetArg);

if (
    fs.existsSync(target) ||
    target.startsWith(source + path.sep) ||
    source.startsWith(target + path.sep)
) {
    throw Error('Invalid output directory');
}

for (const name of ['index.html', 'server.cjs']) {
    const file = path.join(source, name);
    if (!fs.existsSync(file) ||
        !fs.lstatSync(file).isFile()) {
        throw Error('Missing build artifact: ' + name);
    }
}

const entries = [];

function walk(dir, rel = '') {
    for (const entry of fs.readdirSync(
        dir, { withFileTypes: true }
    )) {
        const relative = path.join(rel, entry.name);

        if (entry.isSymbolicLink()) {
            throw Error('Symlink prohibited: ' + relative);
        }

        if (entry.isDirectory()) {
            walk(path.join(dir, entry.name), relative);
        } else if (entry.isFile()) {
            entries.push(relative);
        } else {
            throw Error('Unsupported entry: ' + relative);
        }
    }
}

walk(source);

const manifest = [];
const planned = [];

for (const relative of entries.sort()) {
    const parts = relative.split(path.sep);

    if (parts.some(p =>
        /^\.env(?:\.|$)|^\.git$|^node_modules$|\.(pem|key|p12|pfx)$/i.test(p)
    )) {
        throw Error('Sensitive artifact: ' + relative);
    }

    const server =
        relative === 'server.cjs' ||
        relative === 'server.cjs.map';

    if (!server &&
        /^(server\.(cjs|mjs|js)(\.map)?)$/i.test(
            path.basename(relative)
        )) {
        throw Error('Unexpected server file: ' + relative);
    }

    const lanes =
        server || relative.endsWith('.map')
        ? ['backend']
        : ['backend', 'browser'];

    planned.push({ relative, lanes });
}

for (const { relative, lanes } of planned) {
    const bytes = fs.readFileSync(
        path.join(source, relative)
    );

    for (const lane of lanes) {
        const out = path.join(target, lane, relative);

        fs.mkdirSync(path.dirname(out), {
            recursive: true
        });

        fs.writeFileSync(out, bytes, {
            flag: 'wx'
        });

        manifest.push({
            lane,
            path: relative.split(path.sep).join('/'),
            bytes: bytes.length,
            sha256: crypto.createHash('sha256')
                .update(bytes).digest('hex')
        });
    }
}

fs.writeFileSync(
    path.join(target, 'artifact-manifest.json'),
    JSON.stringify(manifest, null, 2) + '\n',
    { flag: 'wx' }
);

console.log(JSON.stringify({
    state: 'CANDIDATE_SPLIT_CREATED',
    files: manifest.length,
    publicReleaseAuthorized: false
}));