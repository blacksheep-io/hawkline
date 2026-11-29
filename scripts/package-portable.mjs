import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import { readFile, readdir, rename, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { build } from 'esbuild';
import { unzipSync, zipSync } from 'three/examples/jsm/libs/fflate.module.js';

const root = fileURLToPath(new URL('../', import.meta.url));
const entries = {};
const put = (name, bytes) => { entries['Hawkline/' + name] = new Uint8Array(bytes); };
async function addDirectory(name) {
  for (const entry of await readdir(path.join(root, name), {withFileTypes: true})) {
    const relative = name + '/' + entry.name;
    if (entry.isDirectory()) await addDirectory(relative);
    else if (entry.isFile()) put(relative, await readFile(path.join(root, relative)));
  }
}
for (const name of ['src','server','public','scripts','supabase','tests','dist','dist-offline','.vscode','docs/captures']) await addDirectory(name);
for (const name of ['README.md','.gitignore','.env.example','package.json','package-lock.json','index.html','vite.config.ts','tsconfig.json']) {
  put(name, await readFile(path.join(root, name)));
}
// The historical reference notes include local filenames. Ship only production documentation.
for (const name of ['art-bible','asset-register','audio-production','production-verification','release-gallery','standings']) {
  put('docs/' + name + '.md', await readFile(path.join(root, 'docs', name + '.md')));
}
for (const aircraft of ['falcon','viper','bulwark']) {
  const name = aircraft + '.glb';
  put('airframes/' + name, await readFile(path.join(root, 'test-results', 'airframes', name)));
}
const bundled = await build({
  entryPoints: [path.join(root, 'server/index.ts')], platform: 'node', target: 'node22',
  bundle: true, format: 'cjs', write: false, minify: true, external: ['bufferutil','utf-8-validate']
});
put('host/server.cjs', bundled.outputFiles[0].contents);
put('Host Multiplayer.cmd', Buffer.from('@echo off\r\ncd /d "%~dp0"\r\nwhere node >nul 2>nul\r\nif errorlevel 1 (echo Install Node.js 22 or later to host a room. & pause & exit /b 1)\r\nnode host\\server.cjs\r\nif errorlevel 1 pause\r\n'));
for (const library of ['three','ws']) put('licenses/' + library + '.txt', await readFile(path.join(root, 'node_modules', library, 'LICENSE')));
const offline = entries['Hawkline/dist-offline/hawkline-offline.html'];
assert(offline && entries['Hawkline/dist/index.html'] && entries['Hawkline/.vscode/launch.json'], 'Both built editions and the VS Code launcher must exist.');
const archive = zipSync(entries, {level: 6});
const extracted = unzipSync(archive);
for (const [name, bytes] of Object.entries(entries)) assert.deepEqual(extracted[name], bytes, name);
const dest = path.join(root, 'Hawkline-Portable.zip');
const temp = dest + '.' + randomUUID() + '.tmp';
await writeFile(temp, archive, {flag: 'wx'});
await rename(temp, dest);
console.log(`Verified ${Object.keys(entries).length} files in ${dest} (${archive.length} bytes).`);
