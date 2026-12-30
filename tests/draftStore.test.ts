import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import path from 'node:path';
import fs from 'node:fs';
import { randomUUID } from 'node:crypto';
import { getReleasesSince } from '../src/shared/changelog';
import type { WorkshopDraft } from '../src/shared/drafts';

// Only this test process substitutes the native PNG decoder. desktop.cjs
// exercises real decodes and the complete renderer/preload/main round trip.
const png = 'data:image/png;base64,iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAQAAAC1HAwCAAAAC0lEQVR42mP8/x8AAwMCAO+jRZkAAAAASUVORK5CYII=';
require('electron');
require.cache[require.resolve('electron')]!.exports = {
  nativeImage: { createFromBuffer: (bytes: Buffer) => ({ isEmpty: () => !png.endsWith(bytes.toString('base64')) }) },
};
const { PetStore } = require('../electron/petStore') as typeof import('../electron/petStore');
const { DraftStore, DraftError } = require('../electron/draftStore') as typeof import('../electron/draftStore');

function setup(t: TestContext) {
  const root = fs.mkdtempSync(path.resolve('build', 'draft-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const paths = { userData: root, appData: root, version: '1.6.0' };
  const store = new PetStore(paths);
  const [a, b] = store.loadState().pets;
  const dir = path.join(root, 'anypet-data');
  const files = path.join(dir, 'drafts');
  const file = (id: string) => path.join(files, id + '.draft');
  const value: WorkshopDraft = {
    target: { id: a.id, createdAt: a.createdAt },
    name: '草稿一', scale: 0.81, liveliness: 'hyper', outlineEnabled: false, flipOnWalk: true,
    eyes: { ...a.eyes, enabled: true, centerX: 0.31, centerY: 0.63, eyeSize: 0.08 },
    originalImageDataUrl: a.imageDataUrl, photo: a.imageDataUrl, source: png, work: png,
    sprite: { dataUrl: b.imageDataUrl, width: 260, height: 260 }, separateMain: a.imageDataUrl,
    poses: { idle: b.imageDataUrl, sleep: png, walk: a.imageDataUrl, happy: b.imageDataUrl },
    usingPhoto: false, selectedPose: 'sleep', previewPose: 'walk', cutout: 'original', tool: 'cartoon',
    tolerance: 41, brush: 'erase', brushSize: 22, output: 'sprite_sheet', style: 'imported_sheet',
  };
  return { dir, files, file, paths, store, drafts: store.drafts, value, pet: a };
}

test('only explicit save creates the draft area; restart preserves all images and parameters without a wardrobe write', t => {
  const { dir, files, file, paths, drafts, value } = setup(t);
  const index = () => fs.readFileSync(path.join(dir, 'state.json'));
  const before = index();
  assert.deepEqual(drafts.list(), []);
  assert.ok(!fs.existsSync(files));
  const saved = drafts.save(value);
  assert.equal(saved.bytes, fs.statSync(file(saved.id)).size);
  const next = new PetStore(paths);
  next.loadState();
  assert.deepEqual(next.drafts.list(), [saved]);
  assert.deepEqual(next.drafts.open(saved), value);
  assert.deepEqual(index(), before);
  const updated = next.drafts.save({ ...value, name: '改名' }, saved);
  assert.equal(updated.id, saved.id);
  assert.notEqual(updated.revision, saved.revision);
  assert.deepEqual(drafts.list(), [updated]);
  assert.equal(drafts.open(updated).name, '改名');
  assert.throws(() => drafts.save(value, saved), /已更改/);
  assert.throws(() => drafts.delete(saved), /已更改/);
  assert.deepEqual(index(), before);
});

test('1.6.0 wardrobe recovery and reverse recovery keep the 1.7.0 draft separate from both appearances', t => {
  const { paths, store, pet, value, file } = setup(t);
  store.patchPet(pet.id, { poses: value.poses, originalImageDataUrl: value.photo, customLines: ['hello'] });
  store.updateSettings({ lastSeenVersion: paths.version });
  const open = () => new PetStore({ ...paths, version: '1.7.0' });
  const current = open();
  const loaded = current.loadState();
  assert.deepEqual(getReleasesSince(loaded.settings.lastSeenVersion, '1.7.0').map(r => r.version), ['1.7.0']);
  const prior = current.petDetails(pet.id, true)!;
  const saved = current.drafts.save({ ...value, poses: { ...prior.poses, sleep: png } });
  const bytes = fs.readFileSync(file(saved.id));
  assert.deepEqual(open().petDetails(pet.id, true), prior);
  const poses = current.drafts.open(saved).poses;
  current.upsertPet({ ...prior, poses }, prior.createdAt);
  const edited = { ...prior, poses };
  assert.deepEqual(open().petDetails(pet.id, true), edited);
  for (const expected of [prior, edited]) {
    const session = open();
    session.loadState();
    const point = session.beginRecovery().snapshots[0];
    assert.ok(point.canRestore);
    session.recover('restore', point.id);
    const next = open();
    assert.deepEqual(next.petDetails(pet.id, true), expected);
    assert.deepEqual(fs.readFileSync(file(saved.id)), bytes);
    assert.deepEqual(next.drafts.open(saved).poses, poses);
  }
});

test('list reads just the header; no unknown fields, paths, settings or history cross disk or list IPC', t => {
  const { drafts, value, file } = setup(t);
  const marker = 'private-fixture-field';
  const saved = drafts.save({ ...value, aiCartoon: { apiKey: marker }, memory: marker, customLines: [marker],
    eyes: { ...value.eyes, unknown: marker }, sprite: { ...value.sprite, extra: marker },
    target: { ...value.target, history: marker }, poses: { ...value.poses, extra: marker } });
  assert.ok(!fs.readFileSync(file(saved.id)).includes(marker));
  assert.deepEqual(drafts.open(saved), value);
  const read = t.mock.method(fs, 'readFileSync');
  const list = drafts.list();
  assert.equal(read.mock.callCount(), 0);
  assert.doesNotMatch(JSON.stringify(list), /data:image|target|original|work|source|pose|apiKey/);
});

test('alignment bases and controls survive restart, are allowlisted, and cannot replace a valid draft with bad input', t => {
  const { drafts, value, file, dir } = setup(t);
  const edit = { base: value.photo, bottom: 0, size: 75 };
  const saved = drafts.save({ ...value, alignments: {
    sleep: { ...edit, extra: 'discard-this-field' }, unknown: 'discard-this-field',
  } });
  const before = fs.readFileSync(file(saved.id));
  assert.ok(!before.includes('discard-this-field'));
  assert.deepEqual(new DraftStore(dir).open(saved), { ...value, alignments: { sleep: edit } });
  assert.doesNotMatch(JSON.stringify(drafts.list()), /alignment|data:image/);
  for (const change of [
    { base: 'file:///invalid' }, { base: 'data:image/png;base64,AAAA' }, { size: 24 }, { size: 201 },
    { size: 99.9 }, { bottom: -1 }, { bottom: 1 }, { bottom: NaN }, { bottom: '0' },
  ]) {
    assert.throws(() => drafts.save({ ...value, alignments: { sleep: { ...edit, ...change } } }, saved), DraftError);
  }
  assert.throws(() => drafts.save({ ...value, poses: { sleep: png }, alignments: { walk: edit } }, saved), DraftError);
  assert.throws(() => drafts.save({ ...value, alignments: null }, saved), DraftError);
  assert.deepEqual(fs.readFileSync(file(saved.id)), before);
  const oldShape = drafts.save({ ...value, alignments: {} }, saved);
  assert.deepEqual(drafts.open(oldShape), value);
});

test('one deletion frees only that draft, even after the target is deleted and snapshots are cleared', t => {
  const { drafts, files, value, store, pet } = setup(t);
  const first = drafts.save(value);
  const second = drafts.save({ ...value, target: undefined, name: '同图副本' });
  store.deletePet(pet.id);
  assert.throws(() => store.upsertPet(pet, pet.createdAt), { code: 'changed' });
  store.beginRecovery();
  store.clearRecovery();
  store.closeRecovery();
  assert.deepEqual(drafts.open(first), value);
  assert.equal(drafts.list().reduce((sum, item) => sum + item.bytes, 0), first.bytes + second.bytes);
  drafts.delete(first);
  assert.deepEqual(drafts.list(), [second]);
  assert.equal(drafts.open(second).photo, value.photo);
  drafts.delete(second);
  assert.deepEqual(fs.readdirSync(files), []);
  assert.ok(!store.petDetails(pet.id, true));
});

test('invalid input cannot replace a good draft and references cannot leave the draft area', t => {
  const { value, drafts, file } = setup(t);
  const saved = drafts.save(value);
  const before = fs.readFileSync(file(saved.id));
  for (const patch of [
    { work: 'file:///invalid' }, { source: 'data:image/png;base64,AAAA' }, { photo: 'https://example.invalid/' },
    { poses: { idle: png } }, { tolerance: 100 }, { scale: NaN }, { eyes: { ...value.eyes, centerX: -1 } },
    { sprite: { ...value.sprite, crop: { x: 1, y: 0, width: 1, height: 1 } } }, { tool: 'unknown' },
  ]) assert.throws(() => drafts.save({ ...value, ...patch }, saved), DraftError);
  for (const id of ['../state', '../drafts/' + saved.id, '', saved.id + ':other']) {
    assert.throws(() => drafts.delete({ ...saved, id }), DraftError);
    assert.throws(() => drafts.open({ ...saved, id }), DraftError);
  }
  assert.deepEqual(fs.readFileSync(file(saved.id)), before);
});

test('damaged body, short header and future version stay isolated; newer data cannot be replaced', t => {
  const { drafts, value, file } = setup(t);
  const good = drafts.save(value);
  const bad = drafts.save(value);
  const bytes = fs.readFileSync(file(bad.id));
  bytes[bytes.length - 5] ^= 1;
  fs.writeFileSync(file(bad.id), bytes);
  const short = randomUUID();
  fs.writeFileSync(file(short), 'x');
  const future = drafts.save(value);
  const updated = fs.readFileSync(file(future.id));
  updated[updated.indexOf('"version":1') + 10] = 50;
  fs.writeFileSync(file(future.id), updated);
  const items = drafts.list();
  assert.equal(items.length, 4);
  const find = (id: string) => items.find(item => item.id === id)!;
  assert.equal(find(short).issue, 'damaged');
  assert.equal(find(future.id).issue, 'newer');
  for (const id of [bad.id, short, future.id]) {
    assert.throws(() => drafts.open(find(id)), DraftError);
    assert.throws(() => drafts.save(value, find(id)), DraftError);
  }
  assert.throws(() => drafts.delete(find(future.id)), /更新版本/);
  drafts.delete(find(short));
  drafts.delete(find(bad.id));
  assert.deepEqual(drafts.open(good), value);
  assert.deepEqual(fs.readFileSync(file(future.id)), updated);
});

test('disk full, interrupted write and external replacement leave the last complete document intact', t => {
  const { dir, drafts, files, file, value } = setup(t);
  const saved = drafts.save(value);
  const rename = t.mock.method(fs, 'renameSync', () => { throw Object.assign(Error('full'), { code: 'ENOSPC' }); });
  assert.throws(() => drafts.save({ ...value, name: 'uncommitted' }, saved), { code: 'ENOSPC' });
  rename.mock.restore();
  fs.writeFileSync(path.join(files, '.anypet-' + randomUUID() + '.tmp'), 'partial');
  fs.writeFileSync(path.join(files, 'unrelated.tmp'), 'keep');
  const restarted = new DraftStore(dir);
  assert.deepEqual(restarted.list(), [saved]);
  assert.deepEqual(restarted.open(saved), value);
  assert.equal(fs.readdirSync(files).length, 2);
  fs.appendFileSync(file(saved.id), 'external');
  assert.throws(() => restarted.delete(saved), /已更改/);
  assert.throws(() => restarted.save(value, saved), /已更改/);
  assert.ok(fs.readFileSync(file(saved.id), 'utf8').endsWith('external'));
});

test('a same-id replacement cannot receive a stale edit, and oversized files can be removed without opening them', t => {
  const { file, value, store, drafts, pet } = setup(t);
  assert.throws(() => store.upsertPet({ ...pet, name: 'stale' }, pet.createdAt + 1), { code: 'changed' });
  assert.equal(store.petDetails(pet.id, false)?.name, pet.name);
  const item = drafts.save(value);
  fs.truncateSync(file(item.id), 48 * 1024 * 1024 + 1);
  const [large] = drafts.list();
  assert.equal(large.bytes, 48 * 1024 * 1024 + 1);
  assert.throws(() => drafts.open(large), /48 MiB/);
  drafts.delete(large);
  assert.deepEqual(drafts.list(), []);
});
