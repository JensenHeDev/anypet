import assert from 'node:assert/strict';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import type { KeyProtection } from '../electron/aiCredentials';
import { cartoonizeWithAi } from '../electron/cartoonService';
import { bundleFile, parseImportFromArgv } from '../electron/appFiles';
import { PetStore } from '../electron/petStore';
import { createStarterPets } from '../electron/starterPets';
import { editorPet, StageFeed, StudioFeed } from '../electron/windowState';
import { readIndex } from '../electron/wardrobe';
import { packPet } from '../src/shared/companion';

const settings = { provider: 'volcengine' as const, model: 'fixture-model', baseUrl: 'https://example.invalid/v3' };
const legacy = 'virtual-old-only', replacement = 'virtual-new-only', temporary = 'virtual-session-only';
const original = (color: string) => 'data:image/svg+xml;base64,' + Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="800" height="650"><circle fill="' + color + '" r="80"/></svg>'
).toString('base64');

function noSecrets(value: unknown) {
  const serialized = typeof value === 'string' ? value : JSON.stringify(value);
  for (const marker of [legacy, replacement, temporary, 'apiKey', 'protectedKey']) {
    assert.ok(!serialized.includes(marker), 'unexpected private data');
  }
}

// Opaque handles deliberately have no mathematical relationship to the test input.
function protection(): KeyProtection {
  const values = new Map<string, string>();
  return {
    isEncryptionAvailable: () => true,
    encryptString(input) {
      const handle = randomUUID();
      values.set(handle, input);
      return Buffer.from(handle);
    },
    decryptString(bytes) {
      const value = values.get(bytes.toString());
      if (!value) throw Error('unavailable');
      return value;
    },
  };
}

function fixture(t: TestContext, key?: string) {
  const root = fs.mkdtempSync(path.resolve('build', 'privacy-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'anypet-data'), file = path.join(dir, 'state.json');
  const backend = protection();
  const open = (p = backend) => new PetStore({ userData: root, appData: root, version: '1.4.2' }, p);
  const seed = open();
  const [a, b] = seed.loadState().pets;
  seed.patchPet(a.id, { originalImageDataUrl: original('coral'), poses: { idle: original('blue'), sleep: original('navy') } });
  seed.patchPet(b.id, { originalImageDataUrl: original('purple'), active: false });
  if (key) {
    const raw = readIndex(dir);
    raw.settings.aiCartoon = { ...settings, apiKey: key };
    fs.writeFileSync(file, JSON.stringify(raw));
  }
  const disk = () => fs.readdirSync(dir).filter(n => n.endsWith('.json') || n.endsWith('.tmp'))
    .map(n => fs.readFileSync(path.join(dir, n), 'utf8')).join('\n');
  return { dir, file, backend, open, a, b, disk };
}

test('bundled views resolve packaged files only, including through encoded names and directory links', t => {
  const root = fs.mkdtempSync(path.resolve('build', 'app-files-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const bundle = path.join(root, 'dist');
  const sibling = path.join(root, 'dist-assets');
  fs.mkdirSync(bundle);
  fs.mkdirSync(sibling);
  for (const dir of [bundle, sibling]) fs.writeFileSync(path.join(dir, 'index.html'), 'local');
  fs.symlinkSync(sibling, path.join(bundle, 'link'), 'junction');
  assert.equal(bundleFile(bundle, 'app://bundle/?view=stage'), path.join(bundle, 'index.html'));
  for (const url of ['app://other/index.html', 'app://bundle/%', 'app://bundle/missing.png',
    'app://bundle/..%2fdist-assets/index.html', 'app://bundle/link/index.html', 'app://bundle/..%5cdist-assets/index.html']) {
    assert.equal(bundleFile(bundle, url), undefined);
  }
});

test('command-line imports use the sending directory and skip unreadable or oversized inputs', t => {
  const root = fs.mkdtempSync(path.resolve('build', 'app-import-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const sample = Buffer.from('89504e470d0a1a0a', 'hex');
  fs.writeFileSync(path.join(root, 'local.png'), sample);
  fs.writeFileSync(path.join(root, 'other.png'), 'not an image');
  const large = path.join(root, 'big.png');
  fs.writeFileSync(large, sample);
  fs.truncateSync(large, 33 * 1024 * 1024);
  for (const name of ['.', 'missing', 'other.png', 'big.png']) {
    assert.equal(parseImportFromArgv(['--import=' + name], root), null);
  }
  const result = parseImportFromArgv(['--import="local.png"', '--name=小猫', '--auto-deploy'], root);
  assert.equal(result?.name, '小猫');
  assert.equal(result?.autoDeploy, true);
  assert.equal(result?.dataUrl, 'data:image/png;base64,' + sample.toString('base64'));
});

test('the stage can fall back to the main sprite for a missing pose without seeing photo status', () => {
  const pet = createStarterPets(1)[0];
  pet.active = true;
  pet.missingImages = ['sleep', 'original'];
  const feed = new StageFeed();
  const state = { pets: [pet], settings: { lockedClickThrough: false, soundEnabled: false, groundOffset: 0 } };
  assert.deepEqual(feed.initial(state).pets[0].missingImages, ['sleep']);
  assert.deepEqual(feed.update(state).pets[0].missingImages, ['sleep']);
});

test('cold start, sound, lines and stow avoid original reads and repeated sprite IPC', t => {
  const { dir, open, a, b } = fixture(t, legacy);
  const filenames = readIndex(dir).pets.map(p => p.originalImageFile!);
  const spy = t.mock.method(fs, 'readFileSync');
  const reads = () => spy.mock.calls.map(c => path.basename(String(c.arguments[0]))).filter(n => filenames.includes(n));
  const store = open(), stage = new StageFeed(), studio = new StudioFeed();
  const state = store.loadState();
  const first = stage.initial(state), wardrobe = studio.project(store);
  assert.deepEqual(first.pets.map(p => p.id), [a.id]);
  assert.deepEqual(first.pets[0].poses, state.pets[0].poses);
  assert.equal(first.pets[0].imageDataUrl, a.imageDataUrl);
  assert.equal(wardrobe.pets.length, 2);
  assert.ok(wardrobe.pets.every(p => p.hasOriginal && p.thumbnail && !('imageDataUrl' in p) && !('poses' in p)));
  assert.equal(wardrobe.pets[0].poseCount, 2);
  assert.notEqual(wardrobe.pets[0].thumbnail, a.imageDataUrl);
  assert.ok(!('autoLaunch' in first.settings) && !('lastSeenVersion' in first.settings) && !('ai' in first));
  assert.equal(wardrobe.ai?.savedKey, 'protected');
  const ordinary: unknown[] = [state, first, wardrobe];
  for (let i = 0; i < 20; i++) {
    const next = stage.update(store.updateSettings({ soundEnabled: !!(i % 2) }));
    assert.ok(!JSON.stringify(next).includes('data:image/'));
    ordinary.push(next, studio.project(store));
  }
  const lines = stage.update(store.patchPet(a.id, { customLines: ['hello'] }).state);
  assert.deepEqual(lines.pets[0].customLines, ['hello']);
  assert.ok(!JSON.stringify(lines).includes('data:image/'));
  const stowed = stage.update(store.stowAllPets());
  assert.deepEqual(stowed.pets, []);
  const restored = stage.update(store.restoreStowedPets().state);
  assert.equal(restored.pets[0].imageDataUrl, a.imageDataUrl);
  ordinary.push(lines, stowed, restored, studio.project(store), packPet(store.petDetails(a.id, false)!));
  const serialized = JSON.stringify(ordinary);
  noSecrets(serialized);
  assert.ok(!serialized.includes('originalImageDataUrl') && !serialized.includes(original('coral')) &&
    !serialized.includes(original('purple')));
  assert.deepEqual(reads(), []);
  assert.equal(editorPet(store, 'unknown'), null);
  assert.equal(editorPet(store, a.id)?.originalImageDataUrl, original('coral'));
  assert.deepEqual(reads(), [filenames[0]]);
  const shared = packPet(store.petDetails(b.id, true)!, { original: true });
  assert.equal(shared.originalImageDataUrl, original('purple'));
  assert.deepEqual(reads(), filenames);
  assert.ok(!JSON.stringify(store.loadState()).includes('originalImageDataUrl'));
  noSecrets([editorPet(store, b.id), shared]);
});

test('fresh sprite changes, clone edits, missing originals and unknown nested fields are isolated', t => {
  const { dir, open, a } = fixture(t);
  const store = open(), stage = new StageFeed();
  stage.initial(store.loadState());
  const updated = stage.update(store.patchPet(a.id, { poses: { sleep: original('green') } }).state);
  assert.equal(updated.pets[0].poses?.sleep, original('green'));
  const clone = store.duplicatePet(a.id).clonedId!;
  assert.equal(editorPet(store, clone)?.id, a.id);
  assert.equal(editorPet(store, clone)?.originalImageDataUrl, original('coral'));
  const main = store.petDetails(a.id, false)!;
  for (const node of [main, main.eyes, main.poses!, store.loadState().settings]) {
    Object.assign(node, { privateData: { apiKey: legacy } });
  }
  noSecrets([stage.initial(store.loadState()), new StudioFeed().project(store), editorPet(store, a.id)]);
  const name = readIndex(dir).pets.find(p => p.id === a.id)!.originalImageFile!;
  fs.writeFileSync(path.join(dir, 'pets', name), 'broken');
  const damaged = editorPet(store, a.id);
  assert.equal(damaged?.originalImageDataUrl, undefined);
  assert.deepEqual(damaged?.missingImages, ['original']);
  assert.equal(store.hasOriginal(main), false);
  store.upsertPet({ ...damaged!, imageDataUrl: original('gold') });
  assert.equal(readIndex(dir).pets.find(p => p.id === a.id)?.originalImageFile, name);
});

test('same-version legacy migration verifies the staged ciphertext before replacing the old index', t => {
  const { dir, file, open, backend, a, disk } = fixture(t, legacy);
  const decrypt = backend.decryptString;
  let verified = false;
  backend.decryptString = bytes => {
    if (!verified) {
      assert.equal(readIndex(dir).settings.aiCartoon?.apiKey, legacy);
      const tmp = fs.readdirSync(dir).find(n => n.endsWith('.tmp'))!;
      const staged = JSON.parse(fs.readFileSync(path.join(dir, tmp), 'utf8'));
      assert.equal(staged.settings.aiCartoon.protectedKey, bytes.toString('base64'));
      assert.ok(!('apiKey' in staged.settings.aiCartoon));
      verified = true;
    }
    return decrypt(bytes);
  };
  const store = open();
  noSecrets(store.loadState());
  assert.ok(verified);
  assert.ok(!disk().includes(legacy));
  assert.equal(store.aiForRequest()?.apiKey, legacy);
  const before = fs.readFileSync(file);
  assert.equal(store.changeAi({ action: 'save', settings: { ...settings, baseUrl: 'https://other.invalid' } }).ok, false);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(store.changeAi({ action: 'save', settings: { ...settings, model: 'changed' } }).ok, true);
  assert.equal(store.aiForRequest()?.apiKey, legacy);
  const result = store.changeAi({ action: 'save', settings, replacement });
  assert.ok(result.ok);
  noSecrets(result);
  assert.equal(store.aiForRequest()?.apiKey, replacement);
  store.patchPet(a.id, { customLines: ['new'] });
  const summary = store.beginRecovery();
  noSecrets(summary);
  for (const { id } of summary.snapshots) noSecrets(fs.readFileSync(path.join(dir, id), 'utf8'));
  noSecrets(store.recover('restore', summary.snapshots[0].id));
  assert.equal(store.aiForRequest()?.apiKey, replacement);
  const restarted = open();
  restarted.loadState();
  assert.equal(restarted.aiForRequest()?.apiKey, replacement);
  assert.ok(!disk().includes(replacement));
  assert.equal(restarted.changeAi({ action: 'clear' }).ok, true);
  assert.equal(open().aiStatus().configured, false);
  noSecrets(disk());
});

for (const failure of ['unavailable', 'basic_text', 'encrypt', 'decrypt', 'mismatch', 'replace']) {
  test('migration preserves the old index and retries after ' + failure, t => {
    const { file, open, backend, disk } = fixture(t, legacy);
    const before = fs.readFileSync(file);
    const fail = () => { throw Error(legacy); };
    const platform = { ...backend };
    if (failure === 'unavailable') platform.isEncryptionAvailable = () => false;
    if (failure === 'basic_text') platform.getSelectedStorageBackend = () => 'basic_text';
    if (failure === 'encrypt') platform.encryptString = fail;
    if (failure === 'decrypt') platform.decryptString = fail;
    if (failure === 'mismatch') platform.decryptString = () => JSON.stringify({ ...settings, key: replacement });
    const rename = failure === 'replace' ? t.mock.method(fs, 'renameSync', fail) : undefined;
    const logs = t.mock.method(console, 'warn', () => {});
    const store = open(platform);
    noSecrets([store.loadState(), store.aiStatus(), logs.mock.calls.map(c => c.arguments)]);
    assert.equal(store.aiStatus().savedKey, 'legacy');
    assert.equal(store.aiForRequest(), undefined);
    assert.equal(store.changeAi({ action: 'save', settings, replacement: temporary }).ok, false);
    assert.deepEqual(fs.readFileSync(file), before);
    rename?.mock.restore();
    store.updateSettings({ soundEnabled: false });
    assert.ok(disk().includes(legacy) && !disk().includes(temporary));
    const retry = open();
    assert.equal(retry.aiStatus().savedKey, 'protected');
    assert.equal(retry.aiForRequest()?.apiKey, legacy);
    assert.ok(!disk().includes(legacy));
  });
}

test('session use never writes or redirects a saved key, even during edits and recovery', t => {
  const { file, open, backend, disk } = fixture(t, legacy);
  assert.equal(open().aiStatus().savedKey, 'protected');
  const store = open({ ...backend, isEncryptionAvailable: () => false });
  const before = fs.readFileSync(file);
  assert.equal(store.aiStatus().savedKey, 'locked');
  assert.equal(store.aiForRequest(), undefined);
  const tempSettings = { ...settings, baseUrl: 'https://temporary.invalid' };
  const result = store.changeAi({ action: 'session', settings: tempSettings, replacement: temporary });
  assert.ok(result.ok && result.status.sessionOnly && result.status.configured && !result.status.canProtect);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(store.aiForRequest()?.apiKey, temporary);
  noSecrets([result, store.updateSettings({ soundEnabled: false }), new StudioFeed().project(store)]);
  assert.throws(() => store.updateSettings({ aiCartoon: { apiKey: temporary } } as never));
  store.recover('restore', store.beginRecovery().snapshots[0].id);
  assert.equal(store.aiForRequest()?.apiKey, temporary);
  assert.ok(!disk().includes(temporary) && !disk().includes('temporary.invalid'));
  const restart = open();
  assert.equal(restart.aiStatus().sessionOnly, false);
  assert.equal(restart.aiForRequest()?.apiKey, legacy);
  assert.ok(store.changeAi({ action: 'end-session' }).ok);
  assert.equal(store.aiForRequest(), undefined);
  assert.ok(store.changeAi({ action: 'clear' }).ok);
  noSecrets(disk());
});

test('broken ciphertext and storage exceptions cannot leak or silently change the active key', t => {
  const { open, file, dir, backend } = fixture(t, legacy);
  const store = open();
  store.loadState();
  const original = fs.readFileSync(file);
  const fail = t.mock.method(fs, 'renameSync', () => { throw Error(replacement); });
  const failed = store.changeAi({ action: 'save', settings, replacement });
  noSecrets(failed);
  assert.equal(failed.ok, false);
  assert.equal(store.aiForRequest()?.apiKey, legacy);
  assert.deepEqual(fs.readFileSync(file), original);
  fail.mock.restore();
  const raw = readIndex(dir);
  raw.settings.aiCartoon!.protectedKey = 'broken';
  fs.writeFileSync(file, JSON.stringify(raw));
  const corrupt = open(backend);
  assert.equal(corrupt.aiStatus().savedKey, 'locked');
  assert.equal(corrupt.aiForRequest(), undefined);
  assert.ok(corrupt.changeAi({ action: 'save', settings, replacement }).ok);
  assert.equal(corrupt.aiForRequest()?.apiKey, replacement);
});

test('provider echoes, malformed JSON, invalid images and transport errors never reach diagnostics', async t => {
  const req = { imageDataUrl: original('beige'), style: 'clay_toy' as const, confirmed: settings };
  const config = { ...settings, apiKey: temporary };
  const responses = [
    () => Response.json({ error: { message: temporary } }, { status: 401 }),
    () => new Response(temporary),
    () => Response.json({ data: [{ b64_json: temporary }] }),
    () => { throw Error(temporary); },
  ];
  for (const respond of responses) {
    const mock = t.mock.method(globalThis, 'fetch', async () => respond());
    const result = await cartoonizeWithAi(req, config);
    assert.equal(result.ok, false);
    noSecrets(result);
    assert.equal(mock.mock.calls.length, 1);
    mock.mock.restore();
  }
});
