// Local dist never publishes or contacts GitHub. Readback is a separate,
// explicit operation for a public test release before promotion to Latest.
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import { createRequire } from 'node:module';
import path from 'node:path';
import { gunzipSync } from 'node:zlib';

const read = file => fs.readFileSync(file, 'utf8');
const json = file => JSON.parse(read(file));
const pkg = json('package.json');
const version = pkg.version;
const tag = 'v' + version;
const setup = 'AnyPet-Setup-' + version + '.exe';
const files = [setup, setup + '.blockmap'];
const out = path.join('release', tag);
const manifestPath = path.join(out, 'SHA256SUMS.txt');
const [mode, requestedTag] = process.argv.slice(2);

function preflight() {
  assert.match(version, /^(0|[1-9]\d{0,8})(\.(0|[1-9]\d{0,8})){2}$/);
  if (requestedTag !== undefined || mode === 'readback') assert.equal(requestedTag, tag, 'Release tag mismatch');
  const lock = json('package-lock.json');
  assert.equal(lock.version, version);
  assert.equal(lock.packages[''].version, version);
  const changelog = read('src/shared/changelog.ts');
  assert.equal(changelog.match(/CHANGELOG_RELEASES[^=]*=\s*\[\s*\{\s*version:\s*'([^']+)'/)?.[1], version);
  assert.equal(pkg.build.win.artifactName.replace('${version}', version).replace('${ext}', 'exe'), setup);
  assert.equal(pkg.build.directories.output, 'release/v${version}');
  assert.ok(pkg.build.win.target.some(t => t.target === 'nsis' && t.arch.includes('x64')));
  const notes = read('docs/releases/' + tag + '.md').split(/^## English\s*$/m);
  assert.equal(notes.length, 2, 'Bilingual release notes required');
  for (const [i, section] of notes.entries()) {
    const guide = read(i ? 'README.en.md' : 'README.md');
    for (const item of [tag, setup, 'SHA256SUMS.txt', 'Get-FileHash']) {
      assert.ok(section.includes(item), 'Missing in release notes: ' + item);
    }
    for (const item of [setup, 'SHA256SUMS.txt']) {
      assert.ok(section.includes('https://github.com/JensenHeDev/anypet/releases/download/' + tag + '/' + item),
        'Unexpected release URL: ' + item);
    }
    for (const asset of [tag + '-profile.png', tag + '-play.png',
      'anypet-social-preview' + (i ? '-en' : '') + '.png', 'anypet-promo-poster' + (i ? '-en' : '') + '.jpg']) {
      assert.ok(guide.includes('docs/assets/' + asset), 'Missing in guide: ' + asset);
      assert.ok(fs.statSync(path.join('docs/assets', asset)).size > 0, 'Empty asset: ' + asset);
    }
    assert.ok(guide.includes('docs/releases/' + tag + '.md') && guide.includes(setup));
  }
  assert.ok(fs.existsSync('scripts/render-docs.cjs'));
  console.log('Preflight passed', tag, setup, 'Windows x64');
}

function peMachine(file) {
  const fd = fs.openSync(file, 'r');
  const header = Buffer.alloc(4096);
  try { fs.readSync(fd, header); } finally { fs.closeSync(fd); }
  assert.equal(header.readUInt16LE(), 0x5a4d, 'Missing MZ header');
  const offset = header.readUInt32LE(0x3c);
  assert.equal(header.readUInt32LE(offset), 0x4550, 'Missing PE header');
  return header.readUInt16LE(offset + 4);
}

function checkPackage() {
  const unpacked = path.join(out, 'win-unpacked');
  const app = path.join(unpacked, 'resources', 'app');
  assert.equal(json(path.join(app, 'package.json')).version, version);
  const runtime = path.join(app, 'dist', 'ort');
  assert.deepEqual(fs.readdirSync(runtime).sort(), ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm']);
  assert.ok(!fs.existsSync(path.join(app, 'node_modules')));
  assert.equal(fs.readdirSync(path.join(app, 'dist', 'assets')).filter(name => name.endsWith('.wasm')).length, 0);
  for (const locale of pkg.build.electronLanguages) {
    assert.ok(fs.existsSync(path.join(unpacked, 'locales', locale + '.pak')));
  }
  for (const file of [pkg.main, 'dist/index.html', 'dist-electron/electron/updateIntegrity.js']) {
    assert.ok(fs.statSync(path.join(app, file)).size > 0, 'Missing app file: ' + file);
  }
  // The NSIS bootstrapper can be 32-bit. Inspect the actual application for x64.
  assert.equal(peMachine(path.join(unpacked, pkg.build.productName + '.exe')), 0x8664);
  const installer = path.join(out, setup);
  peMachine(installer);
  const map = JSON.parse(gunzipSync(fs.readFileSync(installer + '.blockmap')));
  assert.equal(map.files.length, 1);
  const [entry] = map.files;
  assert.equal(entry.checksums.length, entry.sizes.length);
  assert.equal(entry.sizes.reduce((sum, n) => sum + n, 0), fs.statSync(installer).size);
}

async function run() {
  assert.ok(['preflight', 'manifest', 'verify', 'readback'].includes(mode), 'Unknown release operation');
  preflight();
  if (mode === 'preflight') return;
  checkPackage();
  const { sha256File, checksumFor, officialManifest, officialAsset, installerName } =
    createRequire(import.meta.url)('../dist-electron/electron/updateIntegrity.js');
  assert.equal(installerName(version), setup);
  const lines = [];
  for (const file of files) lines.push(await sha256File(path.join(out, file)) + '  ' + file);
  const expected = lines.join('\n') + '\n';
  if (mode === 'manifest') {
    fs.writeFileSync(manifestPath, expected);
    console.log('Created', manifestPath);
    return;
  }
  assert.equal(read(manifestPath), expected, 'Local checksums differ from the built files');
  for (const file of files) checksumFor(expected, file);
  console.log('Verified local installer, blockmap and x64 app for', tag);
  if (mode !== 'readback') return;
  const remote = await officialManifest(version, fetch, 30_000);
  assert.equal(remote, expected, 'Official manifest differs from local manifest');
  for (const file of files) {
    const response = await officialAsset(version, file, fetch, AbortSignal.timeout(300_000));
    const hash = createHash('sha256');
    for await (const chunk of response.body) hash.update(chunk);
    assert.equal(hash.digest('hex'), checksumFor(remote, file), 'Official file mismatch: ' + file);
  }
  console.log('Verified official Release assets for', tag);
}

run().catch(error => {
  console.error('Release check failed:', error.message);
  process.exitCode = 1;
});
