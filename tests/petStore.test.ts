import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { spawnSync } from 'node:child_process';
import { PetStore } from '../electron/petStore';
import { StageLayout } from '../electron/stageLayout';
import { writeVerified } from '../electron/storeFiles';
import { createStarterPets } from '../electron/starterPets';
import { loadPets, readIndex, type WardrobeIndex } from '../electron/wardrobe';
import { listSnapshots } from '../electron/snapshots';
import { normalizeProgress } from '../src/shared/companion';
import { emptyMemory } from '../src/shared/memory';
import { getReleasesSince } from '../src/shared/changelog';

function paths(root: string) {
  return { userData: path.join(root, 'current'), appData: root, version: '1.4.1' };
}
const store = (root: string) => new PetStore(paths(root));
const directory = (root: string) => path.join(paths(root).userData, 'anypet-data');
const legacy = (root: string) => path.join(root, 'anypet-desktop', 'anypet-data');
const statePath = (dir: string) => path.join(dir, 'state.json');
const progressPath = (dir: string) => path.join(dir, 'progress.json');
const imagePath = (dir: string, name: string) => path.join(dir, 'pets', name);
const svg = (color: string) => Buffer.from(
  '<svg xmlns="http://www.w3.org/2000/svg" width="4" height="4"><rect width="4" height="4" fill="' + color + '"/></svg>'
);
const url = (color: string) => 'data:image/svg+xml;base64,' + svg(color).toString('base64');
const growth = normalizeProgress({ points: 81, lastDay: '2026-1-2', mood: 'happy', moodUntil: 1234 });
growth.counts.ball = 17;

function sandbox(t: TestContext) {
  const root = fs.mkdtempSync(path.resolve('build', 'store-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  return root;
}

test('language survives restart, rejects invalid updates and keeps legacy saves Chinese', t => {
  const root = sandbox(t);
  const db = store(root);
  db.loadState();
  db.updateSettings({ language: 'en-US' });
  assert.equal(store(root).loadState().settings.language, 'en-US');
  const file = statePath(directory(root));
  const before = fs.readFileSync(file, 'utf8');
  assert.throws(() => db.updateSettings({ language: 'fr' } as never));
  assert.equal(fs.readFileSync(file, 'utf8'), before);
  const saved = JSON.parse(before);
  for (const language of [undefined, 'fr', null]) {
    saved.settings.language = language;
    fs.writeFileSync(file, JSON.stringify(saved));
    assert.equal(store(root).loadState().settings.language, 'zh-CN');
  }
});

test('new wardrobes and settings without reminders start empty', t => {
  const root = sandbox(t);
  assert.deepEqual(store(root).loadState().settings.reminders, []);
  const file = statePath(directory(root));
  const raw = JSON.parse(fs.readFileSync(file, 'utf8'));
  delete raw.settings.reminders;
  fs.writeFileSync(file, JSON.stringify(raw));
  assert.deepEqual(store(root).loadState().settings.reminders, []);
});

test('only untouched disabled legacy reminders return to the template picker', t => {
  const root = sandbox(t);
  const db = store(root);
  const petId = db.loadState().pets[0].id;
  const defaults = [
    { id: 'rem-lunch', enabled: false, kind: 'daily', time: '12:00', weekdaysOnly: false,
      message: '🍚 干饭时间到啦！别忘了吃午饭~' },
    { id: 'rem-offwork', enabled: false, kind: 'daily', time: '18:00', weekdaysOnly: true,
      message: '🎉 到点下班啦！快收拾东西准备溜~' },
    { id: 'rem-sleep', enabled: false, kind: 'daily', time: '23:00', weekdaysOnly: false,
      message: '🌙 夜深啦，主人早点休息哦~' },
    { id: 'rem-water', enabled: false, kind: 'interval', intervalMinutes: 45,
      message: '💧 主人该喝口水、活动一下颈椎啦~' },
  ] as const;
  db.updateSettings({ reminders: [...defaults] });
  const reopened = store(root);
  assert.deepEqual(reopened.loadState().settings.reminders, []);
  const custom = [
    { ...defaults[0], enabled: true },
    { ...defaults[1], weekdaysOnly: false },
    { ...defaults[2], petId },
    { ...defaults[3], id: 'rem-user' },
  ];
  reopened.updateSettings({ reminders: [...custom, defaults[3]] });
  const mixed = store(root);
  assert.deepEqual(mixed.loadState().settings.reminders, custom);
  const edited = [{ ...defaults[0], time: '12:15' }, { ...defaults[3], message: '喝杯水' }];
  mixed.updateSettings({ reminders: edited });
  assert.deepEqual(store(root).loadState().settings.reminders, edited);
});

test('removing a main pet clears its stored targets without losing rules or the rest of the group', t => {
  const root = sandbox(t), db = store(root);
  const [a, b] = db.loadState().pets;
  db.managePets([a.id, b.id], 'deploy');
  const rule = { id: 'r', kind: 'daily' as const, time: '10:00', enabled: true, message: '午休' };
  db.updateSettings({ reminders: [{ ...rule, petId: a.id }, { ...rule, id: 's', petId: b.id }] });
  db.stowAllPets();
  db.deletePet(a.id);
  for (const settings of [db.loadState().settings, readIndex(directory(root)).settings, store(root).loadState().settings]) {
    assert.deepEqual(settings.lastStowedPetIds, [b.id]);
    assert.deepEqual(settings.reminders, [rule, { ...rule, id: 's', petId: b.id }]);
  }
  const stale = db.updateSettings({ reminders: [{ ...rule, petId: a.id }] });
  assert.deepEqual(stale.settings.reminders, [rule]);
  assert.deepEqual(db.restoreStowedPets().restoredIds, [b.id]);
});

test('invalid reminder edits cannot replace the last good rules in memory or on disk', t => {
  const root = sandbox(t), db = store(root);
  const rule = { id: 'r', kind: 'daily' as const, time: '10:00', enabled: true, message: '喝水' };
  db.updateSettings({ reminders: [rule] });
  const file = statePath(directory(root)), before = fs.readFileSync(file);
  for (const reminders of [[rule, rule], [{ ...rule, id: '' }], [{ ...rule, message: 42 }],
    [{ ...rule, time: '25:00' }], [{ ...rule, kind: 'interval', intervalMinutes: 1.5 }]]) {
    assert.throws(() => db.updateSettings({ reminders } as never));
    assert.deepEqual(db.loadState().settings.reminders, [rule]);
    assert.deepEqual(fs.readFileSync(file), before);
  }
});

test('batch changes save once, preserve other families and reject stale selections', t => {
  const root = sandbox(t);
  const db = store(root);
  const [a, b] = db.loadState().pets;
  db.managePets([a.id, b.id], 'deploy');
  const one = db.duplicatePet(a.id).clonedId!;
  const two = db.duplicatePet(b.id).clonedId!;
  const write = t.mock.method(db as any, 'persistState');
  assert.equal(db.managePets([one], 'stow'), 0);
  assert.equal(db.managePets([a.id, 'missing'], 'stow'), 0);
  assert.equal(db.managePets([a.id], 'delete'), 0);
  assert.equal(write.mock.calls.length, 0);
  assert.equal(db.managePets([a.id], 'stow'), 2);
  assert.equal(write.mock.calls.length, 1);
  assert.equal(db.loadState().pets.some(p => p.id === one), false);
  assert.ok(db.loadState().pets.some(p => p.id === two));
  assert.equal(db.managePets([b.id], 'recall'), 1);
  assert.ok(db.loadState().pets.find(p => p.id === b.id)?.active);
  assert.equal(db.managePets([a.id, b.id], 'stow'), 1);
  assert.equal(db.managePets([a.id, b.id], 'deploy'), 2);
  assert.equal(write.mock.calls.length, 4);
  const saved = store(root).loadState();
  assert.ok([a.id, b.id].every(id => saved.pets.find(p => p.id === id)?.active));
  assert.ok(!saved.pets.some(p => p.clonedFrom));
});

test('a transient replacement lock retries the same verified file without repeating validation', t => {
  const root = sandbox(t), file = statePath(root);
  fs.writeFileSync(file, 'old');
  const rename = fs.renameSync;
  let attempts = 0, validations = 0;
  const pending = new Set<string>();
  t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    assert.equal(to, file);
    pending.add(String(from));
    assert.equal(fs.readFileSync(file, 'utf8'), 'old');
    if (++attempts < 3) throw Object.assign(Error('busy'), { code: process.platform === 'win32' ? 'EPERM' : 'EBUSY' });
    rename(from, to);
  });
  const result = writeVerified(file, Buffer.from('next'), bytes => {
    validations++;
    return bytes.toString();
  });
  assert.equal(result, 'next');
  assert.deepEqual([attempts, validations, pending.size], [3, 1, 1]);
  assert.equal(fs.readFileSync(file, 'utf8'), 'next');
  assert.deepEqual(fs.readdirSync(root), ['state.json']);
});

for (const failure of ['persistent lock', 'changed destination', 'changed temporary file', 'no space']) {
  test('a failed atomic save keeps the destination intact on ' + failure, t => {
    const root = sandbox(t), file = statePath(root);
    fs.writeFileSync(file, 'old');
    let attempts = 0;
    t.mock.method(fs, 'renameSync', (from: fs.PathLike) => {
      attempts++;
      if (failure === 'changed destination') fs.writeFileSync(file, 'external');
      if (failure === 'changed temporary file') fs.writeFileSync(from, 'fake');
      throw Object.assign(Error('save failed'), { code: failure === 'no space' ? 'ENOSPC' : 'EBUSY' });
    });
    assert.throws(() => writeVerified(file, Buffer.from('next'), () => true),
      { code: failure.startsWith('changed') ? 'changed' : failure === 'no space' ? 'ENOSPC' : 'EBUSY' });
    assert.equal(attempts, failure === 'persistent lock' ? 4 : 1);
    assert.deepEqual(fs.readdirSync(root), ['state.json']);
    assert.equal(fs.readFileSync(file, 'utf8'), failure === 'changed destination' ? 'external' : 'old');
  });
}

// The two tagged versions used the same unversioned index and id-based names.
// Only v1.4.0 had personalities, lines and the independent progress file.
function fixture(dir: string, version: '1.3.1' | '1.4.0' = '1.4.0') {
  fs.mkdirSync(path.join(dir, 'pets'), { recursive: true });
  const { imageDataUrl, personality, ...profile } = createStarterPets(1000)[0];
  const pet = {
    ...profile, id: 'old', name: '豆苗', imageFile: 'old.svg',
    poseFiles: {
      idle: 'old__pose_idle.svg', walk: 'old__pose_walk.svg',
      happy: 'old__pose_happy.svg', sleep: 'old__pose_sleep.svg',
    },
    originalImageFile: 'old__orig.svg',
    ...(version === '1.4.0' && { personality: 'proud', customLines: ['去接球'] }),
  };
  const files = [pet.imageFile, ...Object.values(pet.poseFiles), pet.originalImageFile];
  files.forEach((file, i) => fs.writeFileSync(imagePath(dir, file), svg('rgb(10,20,' + i + ')')));
  const settings = {
    lastSeenVersion: version, soundEnabled: false, lockedClickThrough: false, groundOffset: 4,
    aiCartoon: { apiKey: 'virtual-test-value', model: 'test-model' },
  };
  const index = { pets: [pet], settings };
  fs.writeFileSync(statePath(dir), JSON.stringify(index));
  if (version === '1.4.0') fs.writeFileSync(progressPath(dir), JSON.stringify({ old: growth }));
  return index;
}

function previous(dir: string) {
  const name = readIndex(dir).previousIndex;
  assert.ok(name);
  const text = fs.readFileSync(path.join(dir, name), 'utf8');
  assert.doesNotMatch(text, /apiKey|virtual-test-value/);
  const index = JSON.parse(text) as WardrobeIndex;
  return { index, pets: loadPets(dir, index) };
}

function disk(dir: string) {
  return fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort().map(file => {
    const p = path.join(dir, file);
    return [file, fs.statSync(p).isFile() ? fs.readFileSync(p).toString('base64') : null];
  });
}

// Observe both the temporary write and its publication. Counting only final
// filenames misses rewrites of an existing asset and aborted transactions.
function watchImages(t: TestContext, dir: string) {
  const images = path.join(dir, 'pets');
  const inside = (file: unknown) => path.dirname(String(file)) === images;
  const reads = t.mock.method(fs, 'readFileSync');
  const writes = t.mock.method(fs, 'writeFileSync');
  const renames = t.mock.method(fs, 'renameSync');
  const unlinks = t.mock.method(fs, 'unlinkSync');
  return () => {
    for (const spy of [reads, writes, renames, unlinks]) spy.mock.restore();
    return {
      reads: reads.mock.calls.filter(c => inside(c.arguments[0])).map(c => path.basename(String(c.arguments[0]))),
      writes: writes.mock.calls.filter(c => inside(c.arguments[0])).length,
      published: renames.mock.calls.filter(c => inside(c.arguments[1])).map(c => path.basename(String(c.arguments[1]))),
      deleted: unlinks.mock.calls.filter(c => inside(c.arguments[0])).length,
    };
  };
}
const noImageIO = { reads: [], writes: 0, published: [], deleted: 0 };

const changed = {
  name: '新形象', imageDataUrl: url('pink'), poses: { sleep: url('navy') },
  originalImageDataUrl: url('teal'),
};

// Exercise abrupt termination, including a short write that runs no finally
// blocks. Only the disposable subprocess intercepts real filesystem calls.
function crash(root: string, point: string): never {
  const dir = directory(root);
  const s = store(root);
  if (point !== 'migration' && point !== 'copy') s.loadState();
  const write = fs.writeFileSync, rename = fs.renameSync, unlink = fs.unlinkSync;
  fs.writeFileSync = (file, data, options) => {
    if (Buffer.isBuffer(data) && String(file).endsWith('.tmp') &&
        ((point === 'image' && path.dirname(String(file)) === path.join(dir, 'pets')) ||
        (point === 'index' && data.includes('"previousIndex"')))) {
      write(file, data.subarray(0, 12), options);
      process.exit(77);
    }
    write(file, data, options);
  };
  fs.renameSync = (from, to) => {
    if (point === 'copy' && to === dir) process.exit(77);
    if (to === statePath(dir) && ['before', 'delete-before', 'migration'].includes(point)) process.exit(77);
    rename(from, to);
    if (to === statePath(dir) && point === 'after') process.exit(77);
    if (point === 'restore-index' && to === statePath(dir)) process.exit(77);
    if (point === 'restore-growth' && to === progressPath(dir)) process.exit(77);
  };
  fs.unlinkSync = file => {
    unlink(file);
    if (point === 'cleanup' && path.dirname(String(file)) === path.join(dir, 'pets') &&
        String(file).endsWith('.svg')) process.exit(77);
  };
  if (point === 'migration' || point === 'copy') s.loadState();
  else if (point.startsWith('restore-')) s.recover('restore', s.beginRecovery().snapshots[0].id);
  else if (point === 'delete-before' || point === 'cleanup') s.deletePet('old');
  else if (point === 'progress') s.saveProgress('old', { ...growth, points: 88 });
  else s.patchPet('old', changed);
  process.exit(point === 'progress' ? 77 : 78);
}

if (process.argv[2] === '--interrupt') crash(process.argv[3], process.argv[4]);

function interrupt(root: string, point: string) {
  const child = spawnSync(process.execPath, [__filename, '--interrupt', root, point], {
    encoding: 'utf8', timeout: 10000,
  });
  assert.equal(child.status, 77, 'did not reach ' + point + ': ' + child.stderr.slice(-300));
}

test('only an absent or empty directory seeds starters, and a saved empty wardrobe stays empty', t => {
  for (const exists of [true, false]) {
    const root = sandbox(t);
    if (exists) fs.mkdirSync(directory(root), { recursive: true });
    const s = store(root);
    const ids = s.loadState().pets.map(p => p.id);
    assert.deepEqual(ids, ['starter-orange-cat', 'starter-cozy-mug']);
    assert.equal(readIndex(directory(root)).schemaVersion, 1);
    ids.forEach(id => s.deletePet(id));
    assert.deepEqual(store(root).loadState().pets, []);
  }
});

for (const version of ['1.3.1', '1.4.0'] as const) {
  test(version + ' migrates once, with four poses, original, settings and independent growth', t => {
    const root = sandbox(t), dir = directory(root);
    const original = fixture(dir, version);
    const beforeMigration = loadPets(dir, original as WardrobeIndex);
    const s = store(root);
    const state = s.loadState();
    assert.equal(state.pets.length, 1);
    const [pet] = state.pets;
    assert.equal(pet.id, 'old');
    assert.equal(pet.name, '豆苗');
    assert.equal(pet.personality, version === '1.4.0' ? 'proud' : 'curious');
    assert.deepEqual(pet.customLines, version === '1.4.0' ? ['去接球'] : undefined);
    assert.deepEqual(pet.progress, version === '1.4.0' ? growth : undefined);
    assert.equal(Object.keys(pet.poses!).length, 4);
    assert.equal(pet.poses!.sleep, url('rgb(10,20,4)'));
    assert.equal(pet.originalImageDataUrl, undefined);
    assert.equal(s.petDetails('old', true)?.originalImageDataUrl, url('rgb(10,20,5)'));
    assert.equal(state.settings.soundEnabled, false);
    assert.equal(state.settings.lastSeenVersion, version);
    assert.ok(!('aiCartoon' in state.settings));
    assert.equal(readIndex(dir).settings.aiCartoon?.apiKey, 'virtual-test-value');
    assert.equal(readIndex(dir).schemaVersion, 1);
    assert.ok(!('progress' in readIndex(dir).pets[0]));
    assert.deepEqual(previous(dir).pets, beforeMigration);
    assert.equal(previous(dir).index.pets[0].originalImageFile, readIndex(dir).pets[0].originalImageFile);
    assert.equal(fs.readdirSync(path.join(dir, 'pets')).length, 6);
    const before = disk(dir);
    assert.deepEqual(store(root).loadState(), state);
    assert.deepEqual(disk(dir), before);
  });
}

for (const version of ['1.3.1', '1.4.0'] as const) {
  test(version + ' jumps directly to 1.5.0, retries the last commit and restores both generations', t => {
    const root = sandbox(t), dir = directory(root);
    const original = fixture(dir, version);
    const [before] = loadPets(dir, original as WardrobeIndex);
    const memory = path.join(dir, 'memory.json');
    const now = new Date(2026, 2, 2, 15).getTime();
    t.mock.method(Date, 'now', () => now);
    // A disposable in-memory handle substitutes for Windows protection.
    let value = '', writes = 0;
    const backend = {
      isEncryptionAvailable: () => true,
      encryptString(input: string) { writes++; value = input; return Buffer.from('virtual-handle'); },
      decryptString(bytes: Buffer) { assert.equal(bytes.toString(), 'virtual-handle'); return value; },
    };
    const open = () => new PetStore({ ...paths(root), version: '1.5.0' }, backend);
    const rename = fs.renameSync;
    const oldBytes = fs.readFileSync(statePath(dir));
    const noBackup = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
      if (path.basename(String(to)).startsWith('previous-')) throw Object.assign(Error(), { code: 'ENOSPC' });
      rename(from, to);
    });
    assert.throws(() => open().loadState(), { code: 'io' });
    noBackup.mock.restore();
    assert.ok(fs.readFileSync(statePath(dir)).equals(oldBytes), 'no index changes before the backup exists');
    assert.equal(writes, 0);
    assert.ok(!fs.existsSync(memory));
    const fault = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
      if (to === statePath(dir) && fs.existsSync(memory)) throw Object.assign(Error(), { code: 'ENOSPC' });
      rename(from, to);
    });
    assert.throws(() => open().loadState(), { code: 'io' });
    fault.mock.restore();
    const staged = readIndex(dir);
    assert.equal(staged.memoryVersion, undefined);
    assert.ok(staged.settings.aiCartoon?.protectedKey && !staged.settings.aiCartoon.apiKey);
    const points = listSnapshots(dir);
    assert.equal(points.length, 1);
    assert.doesNotMatch(fs.readFileSync(path.join(dir, points[0].id), 'utf8'), /aiCartoon|protectedKey|apiKey/);
    const migrated = open();
    const state = migrated.loadState();
    assert.equal(migrated.aiStatus().savedKey, 'protected');
    assert.equal(writes, 1);
    assert.deepEqual(listSnapshots(dir), points);
    assert.equal(readIndex(dir).savedByVersion, '1.5.0');
    assert.equal(readIndex(dir).memoryVersion, 1);
    assert.equal(state.settings.lastSeenVersion, version);
    assert.deepEqual(getReleasesSince(version, '1.5.0').map(r => r.version),
      ['1.5.0', '1.4.2', '1.4.1', ...(version === '1.3.1' ? ['1.4.0'] : [])]);
    const verifyPet = (s: PetStore) => {
      assert.deepEqual(s.loadState().pets.map(p => p.id), ['old']);
      const pet = s.petDetails('old', true)!;
      assert.equal(pet.imageDataUrl, before.imageDataUrl);
      assert.deepEqual(pet.poses, before.poses);
      assert.equal(pet.originalImageDataUrl, before.originalImageDataUrl);
      assert.deepEqual(pet.customLines, before.customLines);
      return pet.progress;
    };
    const previousGrowth = version === '1.4.0' ? growth : undefined;
    assert.deepEqual(verifyPet(migrated), previousGrowth);
    assert.deepEqual(migrated.getMemory('old'), emptyMemory());
    migrated.setMemoryOptions('old', { recording: true, invitations: true });
    const completion = { action: 'ball' as const, count: (previousGrowth?.counts.ball ?? 0) + 1 };
    const earned = migrated.recordReaction('old', { mood: 'happy', completion });
    assert.equal(earned?.counts.ball, completion.count);
    const records = migrated.getMemory('old')!;
    assert.equal(records.days[0].counts.ball, 1);
    assert.equal(records.milestones.some(m => m.kind === 'first'), !previousGrowth);
    const restarted = open();
    assert.deepEqual(verifyPet(restarted), earned);
    assert.deepEqual(restarted.getMemory('old'), records);
    restarted.beginRecovery();
    restarted.recover('restore', points[0].id);
    assert.deepEqual(verifyPet(restarted), previousGrowth);
    assert.deepEqual(restarted.getMemory('old'), emptyMemory());
    const undo = restarted.beginRecovery().snapshots.find(p => p.id !== points[0].id)!;
    restarted.recover('restore', undo.id);
    const final = open();
    assert.deepEqual(verifyPet(final), earned);
    assert.deepEqual(final.getMemory('old'), records);
    assert.equal(final.aiStatus().savedKey, 'protected');
    assert.equal(writes, 1);
  });
}

const candidates = ['1.4.1', '1.4.2', '1.5.0', '1.6.0', '1.7.0', '1.8.0', '1.8.1', '1.8.2'];
const currentRelease = candidates[candidates.length - 1];
for (const source of ['1.3.1', '1.4.0'] as const) {
  test(source + ' reaches the same wardrobe through all version stamps or a direct jump, including undo', t => {
    t.mock.method(Date, 'now', () => new Date(2026, 2, 2, 15).getTime());
    const run = (versions: string[]) => {
      const root = sandbox(t), dir = directory(root);
      const original = fixture(dir, source);
      const [expected] = loadPets(dir, original as WardrobeIndex);
      let protectedValue = '';
      const backend = {
        isEncryptionAvailable: () => true,
        encryptString(input: string) { protectedValue = input; return Buffer.from('local-handle'); },
        decryptString(bytes: Buffer) { assert.equal(bytes.toString(), 'local-handle'); return protectedValue; },
      };
      const open = (version = currentRelease) => new PetStore({ ...paths(root), version }, backend);
      const inspect = (s: PetStore) => {
        const state = s.loadState();
        assert.deepEqual(state.pets.map(p => p.id), ['old']);
        assert.equal(state.settings.soundEnabled, false);
        assert.equal(state.settings.language, 'zh-CN');
        assert.equal(s.aiStatus().savedKey, 'protected');
        const pet = s.petDetails('old', true)!;
        for (const field of ['imageDataUrl', 'poses', 'originalImageDataUrl', 'customLines'] as const) {
          assert.deepEqual(pet[field], expected[field]);
        }
        for (const point of listSnapshots(dir)) {
          assert.doesNotMatch(fs.readFileSync(path.join(dir, point.id), 'utf8'), /aiCartoon|apiKey|protectedKey|virtual-test-value/);
        }
        return { pet, memory: s.getMemory('old') };
      };
      for (const version of versions) {
        const before = inspect(open(version));
        assert.equal(readIndex(dir).savedByVersion, version);
        assert.deepEqual(before.pet.progress, source === '1.4.0' ? growth : undefined);
        assert.deepEqual(before.memory, emptyMemory());
        const points = listSnapshots(dir);
        assert.ok(points.length >= 1 && points.length <= 2);
        assert.deepEqual(inspect(open(version)), before);
        assert.deepEqual(listSnapshots(dir), points, 'restart must not rotate backups');
      }
      const current = open(), prior = inspect(current);
      const [backup] = current.beginRecovery().snapshots;
      current.closeRecovery();
      current.setMemoryOptions('old', { recording: true, invitations: true });
      const count = (prior.pet.progress?.counts.ball ?? 0) + 1;
      assert.equal(current.recordReaction('old', { mood: 'happy', completion: { action: 'ball', count } })?.counts.ball, count);
      const updated = inspect(open());
      assert.equal(updated.memory?.days[0].counts.ball, 1);
      current.beginRecovery();
      current.recover('restore', backup.id);
      assert.deepEqual(inspect(current), prior);
      const [undo] = current.beginRecovery().snapshots;
      current.recover('restore', undo.id);
      assert.deepEqual(inspect(open()), updated);
      return updated;
    };
    assert.deepEqual(run(candidates), run([currentRelease]));
    assert.deepEqual(getReleasesSince(source, currentRelease).map(r => r.version),
      [...candidates].reverse().concat(source === '1.3.1' ? ['1.4.0'] : []));
  });
}

test('1.5.0 to 1.6.0 preserves reminders and memories while layout stays outside restore points', t => {
  const root = sandbox(t), dir = directory(root);
  const previous = new PetStore({ ...paths(root), version: '1.5.0' });
  const reminders = [
    { id: 'midnight', kind: 'daily' as const, enabled: true, time: '00:00', weekdaysOnly: true, message: '休息' },
    { id: 'interval', kind: 'interval' as const, enabled: true, intervalMinutes: 35, message: '喝水' },
  ];
  const { pets } = previous.updateSettings({ reminders, lastSeenVersion: '1.5.0' });
  const { id } = pets.find(p => p.active)!;
  previous.setMemoryOptions(id, { recording: true, invitations: true });
  const progress = previous.recordReaction(id, { mood: 'happy', completion: { action: 'ball', count: 1 } });
  assert.equal(progress?.counts.ball, 1);
  const memory = previous.getMemory(id);
  assert.equal(memory?.days[0].counts.ball, 1);
  const open = () => new PetStore({ ...paths(root), version: '1.6.0' });
  const current = open();
  const state = current.loadState();
  assert.deepEqual(state.settings.reminders, reminders);
  assert.deepEqual(current.getMemory(id), memory);
  assert.equal(readIndex(dir).savedByVersion, '1.6.0');
  assert.deepEqual(getReleasesSince(state.settings.lastSeenVersion, '1.6.0').map(r => r.version), ['1.6.0']);
  const point = listSnapshots(dir)[0];
  const layout = new StageLayout(dir);
  layout.select(52, true);
  assert.ok(layout.setArea({ mode: 'bottom' }));
  assert.ok(layout.remember(state.pets, [{ id, x: 0.25, y: 0.8 }]));
  const location = path.join(dir, 'stage-layout.json');
  const saved = fs.readFileSync(location);
  current.updateSettings({ reminders: [] });
  current.beginRecovery();
  current.recover('restore', point.id);
  const again = open();
  assert.deepEqual(again.loadState().settings.reminders, reminders);
  assert.deepEqual(again.getMemory(id), memory);
  assert.deepEqual(again.petDetails(id, false)?.progress, progress);
  assert.deepEqual(fs.readFileSync(location), saved);
  for (const file of [statePath(dir), ...listSnapshots(dir).map(p => path.join(dir, p.id))]) {
    assert.doesNotMatch(fs.readFileSync(file, 'utf8'), /"displayId"|"stageArea"|"stagePositions"|"focus"|"endsAt"/);
  }
});

test('legacy location imports once, never overwrites a nonempty destination or modifies the source', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(legacy(root));
  const before = disk(legacy(root));
  fs.mkdirSync(dir, { recursive: true });
  fs.writeFileSync(progressPath(dir), '{}');
  assert.throws(() => store(root).loadState(), { code: 'missing-index' });
  assert.deepEqual(fs.readdirSync(dir), ['progress.json']);
  fs.unlinkSync(progressPath(dir));
  const s = store(root);
  assert.deepEqual(s.loadState().pets[0].progress, growth);
  s.patchPet('old', { name: '本机' });
  assert.equal(store(root).loadState().pets[0].name, '本机');
  assert.deepEqual(disk(legacy(root)), before);
});

test('failed legacy directory copy does not publish a partial wardrobe or seed defaults', t => {
  const root = sandbox(t);
  fixture(legacy(root));
  const before = disk(legacy(root));
  const copy = t.mock.method(fs, 'cpSync', (_source: string, dest: string) => {
    fs.writeFileSync(statePath(dest), '{');
    throw Object.assign(new Error(), { code: 'ENOSPC' });
  });
  const s = store(root);
  assert.throws(() => s.loadState(), { code: 'io' });
  assert.equal(fs.existsSync(directory(root)), false);
  copy.mock.restore();
  assert.equal(s.loadState().pets[0].id, 'old');
  assert.deepEqual(disk(legacy(root)), before);
});

for (const importing of [false, true]) {
  test('a brief directory lock publishes the same staged ' + (importing ? 'legacy import' : 'first boot'), t => {
    const root = sandbox(t), dir = directory(root);
    if (importing) fixture(legacy(root));
    const original = importing ? disk(legacy(root)) : undefined;
    fs.mkdirSync(dir, { recursive: true });
    const rename = fs.renameSync;
    const staged = new Set<string>();
    let locks = 0, indexWrites = 0;
    t.mock.method(fs, 'renameSync', (from: string, to: string) => {
      if (to === dir) {
        staged.add(from);
        assert.equal(fs.existsSync(dir), false);
        assert.ok(readIndex(from).pets.length);
        if (locks < 2) {
          locks++;
          throw Object.assign(Error('busy'), { code: process.platform === 'win32' ? 'EPERM' : 'EBUSY' });
        }
      }
      rename(from, to);
      // Count commits, not incidental lock retries of the verified file itself.
      if (path.basename(to) === 'state.json') indexWrites++;
    });
    const state = store(root).loadState();
    assert.deepEqual([locks, staged.size, indexWrites], [2, 1, 1]);
    assert.equal(state.pets.length, importing ? 1 : 2);
    assert.deepEqual(store(root).loadState().pets.map(p => p.id), state.pets.map(p => p.id));
    assert.deepEqual(fs.readdirSync(paths(root).userData), ['anypet-data']);
    if (importing) assert.deepEqual(disk(legacy(root)), original);
  });
}

for (const failure of ['persistent lock', 'EACCES', 'ENOSPC', 'new destination', 'changed image']) {
  test('directory publication stops safely on ' + failure, t => {
    const root = sandbox(t), dir = directory(root);
    const rename = fs.renameSync;
    let attempts = 0;
    const hook = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
      if (to !== dir) return rename(from, to);
      attempts++;
      if (failure === 'new destination') {
        fs.mkdirSync(dir);
        fs.writeFileSync(statePath(dir), 'external');
      } else if (failure === 'changed image') {
        fs.writeFileSync(imagePath(from, readIndex(from).pets[0].imageFile), 'external');
      }
      const code = failure === 'EACCES' || failure === 'ENOSPC' ? failure : 'EBUSY';
      throw Object.assign(Error('cannot publish'), { code });
    });
    const changed = failure === 'new destination' || failure === 'changed image';
    assert.throws(() => store(root).loadState(), { code: changed ? 'changed' : 'io' });
    assert.equal(attempts, failure === 'persistent lock' ? 4 : 1);
    hook.mock.restore();
    if (failure === 'new destination') {
      assert.equal(fs.readFileSync(statePath(dir), 'utf8'), 'external');
    } else {
      assert.deepEqual(fs.readdirSync(paths(root).userData), []);
      assert.equal(store(root).loadState().pets.length, 2);
    }
  });
}

test('failed first boot leaves an empty target that can be retried', t => {
  const root = sandbox(t), dir = directory(root);
  fs.mkdirSync(dir, { recursive: true });
  const s = store(root);
  const fail = t.mock.method(fs, 'writeFileSync', () => {
    throw Object.assign(new Error(), { code: 'ENOSPC' });
  });
  assert.throws(() => s.loadState(), { code: 'io' });
  fail.mock.restore();
  assert.deepEqual(fs.readdirSync(dir), []);
  assert.equal(s.loadState().pets.length, 2);
});

for (const [label, code, corrupt] of [
  ['truncated JSON', 'invalid-index', (dir: string) => fs.writeFileSync(statePath(dir), '{"pets":[')],
  ['invalid shape', 'invalid-index', (dir: string) => fs.writeFileSync(statePath(dir), '{"pets":null}')],
  ['invalid settings', 'invalid-index', (dir: string) => fs.writeFileSync(statePath(dir),
    '{"pets":[],"settings":{"aiCartoon":"invalid"}}')],
  ['duplicate IDs', 'invalid-index', (dir: string) => {
    const index = readIndex(dir);
    index.pets.push(index.pets[0]);
    fs.writeFileSync(statePath(dir), JSON.stringify(index));
  }],
  ['future schema', 'newer-version', (dir: string) => fs.writeFileSync(statePath(dir), '{"schemaVersion":42}')],
  ['unsafe filename', 'invalid-index', (dir: string) => {
    const index = readIndex(dir);
    index.pets[0].imageFile = '../foreign.svg';
    fs.writeFileSync(statePath(dir), JSON.stringify(index));
  }],
  ['missing index with images', 'missing-index', (dir: string) => fs.unlinkSync(statePath(dir))],
] as const) {
  test(label + ' is never reset on load, save or quit', t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    corrupt(dir);
    const before = disk(dir), s = store(root);
    assert.throws(() => s.loadState(), { code });
    assert.throws(() => s.updateSettings({ soundEnabled: true }), { code });
    s.flushProgress();
    assert.deepEqual(disk(dir), before);
  });
}

test('read denial cannot masquerade as first run, retry reads the same data', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const before = disk(dir), s = store(root);
  const deny = t.mock.method(fs, 'readdirSync', () => {
    throw Object.assign(new Error(), { code: 'EACCES' });
  });
  assert.throws(() => s.loadState(), { code: 'io' });
  deny.mock.restore();
  assert.deepEqual(disk(dir), before);
  assert.equal(s.loadState().pets[0].id, 'old');
});

test('malformed growth is isolated and never overwritten by quit or edits', t => {
  for (const bad of ['{', '[]', '{"old":null}']) {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    fs.writeFileSync(progressPath(dir), bad);
    const s = store(root);
    assert.equal(s.loadState().pets[0].id, 'old');
    assert.equal(s.saveProgress('old', growth), undefined);
    s.updateSettings({ soundEnabled: true });
    s.flushProgress();
    assert.equal(fs.readFileSync(progressPath(dir), 'utf8'), bad);
  }
});

test('a stale in-memory wardrobe never writes over a replaced index or progress file', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const stale = store(root);
  stale.loadState();
  const newer = store(root);
  newer.patchPet('old', { name: '另一次保存' });
  const before = disk(dir);
  assert.throws(() => stale.deletePet('old'), { code: 'changed' });
  stale.saveProgress('old', { ...growth, points: 93 });
  stale.flushProgress();
  assert.deepEqual(disk(dir), before);
  newer.saveProgress('old', { ...growth, points: 95 });
  fs.writeFileSync(progressPath(dir), '{');
  newer.flushProgress();
  assert.equal(fs.readFileSync(progressPath(dir), 'utf8'), '{');
});

test('migration preserves a main pet with a clone-like name and its own progress', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const index = readIndex(dir);
  index.pets.push({ ...index.pets[0], id: 'second', name: '豆苗 分身', active: false,
    originalImageFile: undefined, customLines: undefined });
  fs.writeFileSync(statePath(dir), JSON.stringify(index));
  fs.writeFileSync(progressPath(dir), JSON.stringify({ old: growth, second: growth }));
  const { pets } = store(root).loadState();
  assert.equal(pets.length, 2);
  assert.equal(pets[1].clonedFrom, undefined);
  assert.deepEqual(pets[1].progress, growth);
});

test('bad image input and corrupted index readback leave live state and rollback point intact', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root), current = s.loadState(), index = readIndex(dir);
  const bad = 'data:image/svg+xml;base64,' + Buffer.from('<svg><path></svg>').toString('base64');
  assert.throws(() => s.patchPet('old', { originalImageDataUrl: bad }), { code: 'invalid-image' });
  const write = fs.writeFileSync;
  t.mock.method(fs, 'writeFileSync', (file: string, data: Buffer, options: fs.WriteFileOptions) =>
    write(file, data.includes('"previousIndex"') ? Buffer.from('{}') : data, options));
  assert.throws(() => s.patchPet('old', changed), { code: 'io' });
  assert.equal(s.loadState(), current);
  assert.deepEqual(readIndex(dir), index);
  assert.equal(previous(dir).pets[0].name, '豆苗');
  assert.deepEqual(store(root).loadState(), current);
});

test('failed index replace aborts deletion, clone removal and stow without mutating the cache', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root), id = s.duplicatePet('old').clonedId!;
  const expected = s.loadState(), onDisk = store(root).loadState(), rename = fs.renameSync;
  t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === statePath(dir)) throw Object.assign(new Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  for (const action of [() => s.deletePet('old'), () => s.patchPet(id, { active: false }), () => s.stowAllPets()]) {
    assert.throws(action, { code: 'ENOSPC' });
    assert.equal(s.loadState(), expected);
    assert.deepEqual(store(root).loadState(), onDisk);
  }
});

test('failed migration can be retried without losing progress or importing a second pet', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const old = fs.readFileSync(statePath(dir));
  interrupt(root, 'migration');
  assert.deepEqual(fs.readFileSync(statePath(dir)), old);
  const state = store(root).loadState();
  assert.deepEqual(state.pets.map(p => p.id), ['old']);
  assert.deepEqual(state.pets[0].progress, growth);
  assert.equal(readIndex(dir).schemaVersion, 1);
});

for (const point of ['image', 'index', 'before', 'after']) {
  test('process exit at ' + point + ' exposes only one complete generation', t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    const old = store(root).petDetails('old', true)!;
    interrupt(root, point);
    const pet = store(root).petDetails('old', true)!;
    assert.deepEqual(pet, point === 'after'
      ? { ...old, ...changed, poses: { ...old.poses, ...changed.poses } } : old);
    const rollback = previous(dir).pets[0];
    assert.equal(rollback.imageDataUrl, old.imageDataUrl);
    assert.deepEqual(rollback.poses, old.poses);
    assert.equal(rollback.originalImageDataUrl, old.originalImageDataUrl);
    fs.writeFileSync(path.join(dir, 'unrelated.tmp'), 'keep');
    store(root).updateSettings({ groundOffset: 10 });
    const files = fs.readdirSync(dir, { encoding: 'utf8', recursive: true });
    assert.equal(files.filter(file => file.startsWith('previous-')).length, 2);
    assert.ok(files.every(file => !path.basename(file).startsWith('.anypet-')));
    assert.ok(files.includes('unrelated.tmp'));
  });
}

for (const point of ['delete-before', 'cleanup']) {
  test('process exit during ' + point + ' keeps all referenced images and a recoverable wardrobe', t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    const s = store(root);
    const original = s.loadState().pets[0];
    s.patchPet('old', changed);
    // Advance one more time. The first generation remains pinned until
    // two newer usable rollback points have been committed.
    s.updateSettings({ groundOffset: 9 });
    interrupt(root, point);
    const reloaded = store(root).loadState();
    if (point === 'delete-before') {
      assert.deepEqual(reloaded.pets, s.loadState().pets);
    } else {
      assert.deepEqual(reloaded.pets, []);
      assert.equal(previous(dir).pets[0].imageDataUrl, changed.imageDataUrl);
      assert.equal(previous(dir).pets[0].originalImageDataUrl, changed.originalImageDataUrl);
      assert.deepEqual(previous(dir).pets[0].poses, { ...original.poses, ...changed.poses });
      store(root).updateSettings({ groundOffset: 5 });
      store(root).updateSettings({ groundOffset: 6 });
      assert.deepEqual(fs.readdirSync(path.join(dir, 'pets')), []);
    }
  });
}

test('collection retires deleted images only after the rollback point advances', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  s.loadState();
  const old = readIndex(dir).pets[0];
  fs.writeFileSync(imagePath(dir, 'unrelated.svg'), svg('red'));
  s.deletePet('old');
  assert.equal(previous(dir).pets[0].id, 'old');
  s.updateSettings({ soundEnabled: true });
  assert.ok(fs.existsSync(imagePath(dir, old.originalImageFile!)));
  s.updateSettings({ groundOffset: 2 });
  assert.ok(!fs.existsSync(imagePath(dir, old.imageFile)));
  assert.ok(!fs.existsSync(imagePath(dir, old.originalImageFile!)));
  assert.ok(fs.existsSync(imagePath(dir, 'unrelated.svg')));
  assert.deepEqual(store(root).loadState().pets, []);
});

test('only the last unflushed batch can be lost on abrupt exit, normal quit is exact', t => {
  const root = sandbox(t);
  fixture(directory(root));
  store(root).loadState();
  interrupt(root, 'progress');
  const s = store(root);
  assert.deepEqual(s.loadState().pets[0].progress, growth);
  const last = { ...growth, points: 88 };
  s.saveProgress('old', last);
  s.flushProgress();
  assert.deepEqual(store(root).loadState().pets[0].progress, last);
});

for (const kind of ['missing', 'corrupt']) {
  test(kind + ' main, pose and original are isolated without erasing the references or another pet', t => {
    const root = sandbox(t), dir = directory(root);
    const source = fixture(dir);
    const [old] = source.pets;
    fs.writeFileSync(imagePath(dir, 'second.svg'), svg('red'));
    const other = { ...old, id: 'second', imageFile: 'second.svg', poseFiles: undefined, originalImageFile: undefined };
    fs.writeFileSync(statePath(dir), JSON.stringify({ ...source, pets: [old, other] }));
    for (const name of [old.imageFile, old.poseFiles.sleep, old.originalImageFile]) {
      if (kind === 'missing') fs.unlinkSync(imagePath(dir, name));
      else fs.writeFileSync(imagePath(dir, name), '<svg>');
    }
    const before = disk(dir), s = store(root);
    const [pet, healthy] = s.loadState().pets;
    assert.deepEqual(disk(dir), before);
    assert.equal(pet.imageDataUrl, '');
    assert.deepEqual(pet.missingImages, ['main', 'sleep', 'original']);
    assert.equal(pet.poses?.sleep, undefined);
    assert.equal(pet.poses?.happy, url('rgb(10,20,3)'));
    assert.equal(pet.originalImageDataUrl, undefined);
    assert.equal(healthy.imageDataUrl, url('red'));
    assert.deepEqual(pet.progress, growth);
    assert.equal(s.duplicatePet('old').clonedId, null);
    s.updateSettings({ soundEnabled: true });
    const onDisk = readIndex(dir).pets[0];
    assert.equal(onDisk.imageFile, old.imageFile);
    assert.equal(onDisk.poseFiles?.sleep, old.poseFiles.sleep);
    assert.equal(onDisk.originalImageFile, old.originalImageFile);
    assert.ok(!('missingImages' in onDisk));
    s.patchPet('old', { imageDataUrl: url('blue') });
    const repaired = store(root).loadState().pets[0];
    assert.deepEqual(repaired.missingImages, ['sleep', 'original']);
    assert.equal(repaired.imageDataUrl, url('blue'));
    assert.deepEqual(repaired.customLines, ['去接球']);
    assert.deepEqual(repaired.progress, growth);
  });
}

test('two upgrades and an older restore keep originals, settings, poses, growth and a pre-restore point', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const first = store(root);
  const original = structuredClone(first.loadState().pets[0]);
  const recent = { ...growth, points: 94 };
  first.saveProgress('old', recent);
  first.flushProgress();
  const second = new PetStore({ ...paths(root), version: '1.4.2' });
  assert.deepEqual(second.loadState().pets[0].progress, recent);
  const upgrades = listSnapshots(dir);
  assert.equal(upgrades.length, 2);
  assert.ok(upgrades.every(p => p.growthCount === 1 && p.canRestore));
  assert.equal(fs.readdirSync(path.join(dir, 'pets')).length, 6);
  const older = upgrades[1];
  const restored = second.recover('restore', second.beginRecovery().snapshots[1].id);
  assert.deepEqual(restored.pets[0], original);
  assert.equal(restored.settings.soundEnabled, false);
  assert.equal(restored.settings.groundOffset, 4);
  assert.ok(!('aiCartoon' in restored.settings));
  assert.equal(readIndex(dir).settings.aiCartoon?.apiKey, 'virtual-test-value');
  assert.deepEqual(storeWithVersion().loadState(), restored);
  assert.equal(listSnapshots(dir).length, 2);
  assert.ok(listSnapshots(dir).some(p => p.id === older.id));
  function storeWithVersion() { return new PetStore({ ...paths(root), version: '1.4.2' }); }
  second.patchPet('old', { ...changed, customLines: ['另一句'] });
  second.saveProgress('old', { ...growth, points: 99 });
  const undo = second.beginRecovery().snapshots[0];
  assert.deepEqual(second.recover('restore', undo.id).pets[0], original);
  const [prior] = second.beginRecovery().snapshots;
  const back = second.recover('restore', prior.id);
  assert.equal(second.petDetails('old', true)?.originalImageDataUrl, changed.originalImageDataUrl);
  assert.deepEqual(back.pets[0].poses, { ...original.poses, ...changed.poses });
  assert.equal(back.pets[0].progress?.points, 99);
  assert.deepEqual(back.pets[0].customLines, ['另一句']);
  assert.deepEqual(storeWithVersion().loadState(), back);
});

test('manifest whitelists nested fields, drops provider credentials and does not leak arbitrary metadata', t => {
  const root = sandbox(t), dir = directory(root);
  const raw = fixture(dir);
  const extra = { unknown: 'discard-me' };
  Object.assign(raw, extra);
  Object.assign(raw.settings, extra, { reminders: [{ id: 'r', message: '喝水', kind: 'daily', enabled: true, ...extra }] });
  Object.assign(raw.pets[0], extra);
  Object.assign(raw.pets[0].eyes, extra, { style: extra });
  fs.writeFileSync(statePath(dir), JSON.stringify(raw));
  fs.writeFileSync(progressPath(dir), JSON.stringify({ old: { ...growth, ...extra, counts: { ...growth.counts, ...extra } } }));
  const s = store(root);
  s.updateSettings({ soundEnabled: true });
  for (const point of listSnapshots(dir)) {
    const contents = fs.readFileSync(path.join(dir, point.id), 'utf8');
    assert.doesNotMatch(contents, /apiKey|aiCartoon|virtual-test-value|test-model|discard-me|unknown/);
    const data = JSON.parse(contents);
    assert.deepEqual(data.progress.old, growth);
    assert.deepEqual(data.pets[0].customLines, ['去接球']);
    assert.equal(data.settings.reminders[0].message, '喝水');
  }
});

test('recovery pauses autosave, manual writes and failed boot until explicit retry', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  store(root).loadState();
  const good = fs.readFileSync(statePath(dir));
  fs.writeFileSync(statePath(dir), '{');
  const s = store(root);
  assert.throws(() => s.loadState(), { code: 'invalid-index' });
  const broken = disk(dir);
  assert.ok(s.beginRecovery().blocked);
  s.flushProgress();
  assert.deepEqual(disk(dir), broken);
  fs.writeFileSync(statePath(dir), good);
  assert.equal(s.recover('retry').pets[0].id, 'old');
  s.beginRecovery();
  const paused = disk(dir);
  assert.throws(() => s.updateSettings({ groundOffset: 7 }), { code: 'paused' });
  assert.equal(s.saveProgress('old', { ...growth, points: 91 }), undefined);
  s.flushProgress();
  assert.deepEqual(disk(dir), paused);
  s.closeRecovery();
  assert.equal(s.updateSettings({ groundOffset: 7 }).settings.groundOffset, 7);
});

for (const issue of ['missing', 'corrupt', 'future']) {
  test('recovery discovers snapshots without a current index, refusing unsafe writes for ' + issue, t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    const s = store(root);
    const old = s.loadState().pets[0];
    s.patchPet('old', changed);
    if (issue === 'missing') fs.unlinkSync(statePath(dir));
    else fs.writeFileSync(statePath(dir), issue === 'future' ? '{"schemaVersion":9}' : '{"pets":[');
    const failed = store(root);
    assert.throws(() => failed.loadState());
    const before = disk(dir);
    const info = failed.beginRecovery();
    assert.equal(info.snapshots.length, 2);
    assert.equal(info.canClear, false);
    assert.ok(info.error);
    if (issue === 'future') {
      assert.equal(info.snapshots[0].canRestore, false);
      assert.throws(() => failed.recover('restore', info.snapshots[0].id));
      assert.deepEqual(disk(dir), before);
      return;
    }
    assert.deepEqual(failed.recover('restore', info.snapshots[0].id).pets[0], old);
    assert.deepEqual(store(root).loadState().pets[0], old);
    if (issue === 'corrupt') {
      const backup = fs.readdirSync(dir).find(n => n.startsWith('damaged-state-'));
      assert.ok(backup);
      assert.equal(fs.readFileSync(path.join(dir, backup), 'utf8'), '{"pets":[');
    }
  });
}

test('damaged growth alone can be restored by matching IDs without writing the wardrobe', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  s.patchPet('old', { ...changed, customLines: ['不改这句'] });
  const before = fs.readFileSync(statePath(dir));
  fs.writeFileSync(progressPath(dir), JSON.stringify({ old: { ...growth, counts: { ball: -1 } } }));
  const broken = store(root);
  assert.ok(broken.loadState().progressUnavailable);
  const info = broken.beginRecovery();
  assert.ok(info.progressUnavailable);
  const state = broken.recover('growth', info.snapshots[0].id);
  assert.equal(state.progressUnavailable, undefined);
  assert.deepEqual(state.pets[0].progress, growth);
  assert.equal(broken.petDetails('old', true)?.originalImageDataUrl, changed.originalImageDataUrl);
  assert.deepEqual(state.pets[0].customLines, ['不改这句']);
  broken.flushProgress();
  assert.deepEqual(fs.readFileSync(statePath(dir)), before);
  assert.deepEqual(store(root).loadState().pets[0].progress, growth);
  assert.ok(fs.readdirSync(dir).some(n => n.startsWith('damaged-progress-')));
});

test('a broken snapshot or missing original cannot displace or overwrite a usable one', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  s.patchPet('old', changed);
  s.updateSettings({ soundEnabled: true });
  const [newest, good] = listSnapshots(dir);
  const target = path.join(dir, newest.id);
  const snap = JSON.parse(fs.readFileSync(target, 'utf8'));
  fs.unlinkSync(imagePath(dir, snap.pets[0].originalImageFile));
  const info = s.beginRecovery();
  assert.equal(info.snapshots[0].id, good.id);
  assert.equal(info.snapshots[1].canRestore, false);
  assert.throws(() => s.recover('restore', newest.id), { code: 'invalid-snapshot' });
  fs.writeFileSync(target, '{}');
  assert.deepEqual(listSnapshots(dir).map(p => p.id), [good.id]);
  assert.throws(() => s.recover('restore', newest.id), { code: 'invalid-snapshot' });
  s.recover('restore', good.id);
  assert.equal(s.petDetails('old', true)?.originalImageDataUrl, url('rgb(10,20,5)'));
});

test('clear removes recovery materials, never the live originals, growth, or unrelated files', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  s.patchPet('old', changed);
  const live = s.loadState();
  fs.writeFileSync(imagePath(dir, 'unrelated.svg'), svg('red'));
  fs.writeFileSync(path.join(dir, 'unrelated.json'), '{}');
  assert.equal(s.beginRecovery().snapshots.length, 2);
  s.clearRecovery();
  assert.equal(s.beginRecovery().canClear, false);
  s.closeRecovery();
  assert.equal(readIndex(dir).previousIndex, undefined);
  assert.equal(listSnapshots(dir).length, 0);
  assert.equal(fs.readdirSync(path.join(dir, 'pets')).length, 7); // main, four poses, original, unrelated
  assert.ok(fs.existsSync(imagePath(dir, 'unrelated.svg')));
  assert.ok(fs.existsSync(path.join(dir, 'unrelated.json')));
  assert.deepEqual(store(root).loadState(), live);
  s.updateSettings({ groundOffset: 22 });
  assert.equal(listSnapshots(dir).length, 1);
});

test('no space for the snapshot aborts a migration before replacing or deleting anything referenced', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const before = fs.readFileSync(statePath(dir)), pets = loadPets(dir, readIndex(dir));
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (path.basename(to).startsWith('previous-')) throw Object.assign(new Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  const s = store(root);
  assert.throws(() => s.loadState(), { code: 'io' });
  assert.deepEqual(fs.readFileSync(statePath(dir)), before);
  assert.deepEqual(loadPets(dir, readIndex(dir)), pets);
  fail.mock.restore();
  s.beginRecovery();
  assert.deepEqual(s.recover('retry').pets[0].progress, growth);
});

test('interrupted directory migration reuses the untouched source and cleans only its own staging area', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(legacy(root));
  const original = disk(legacy(root));
  const unrelated = dir + '.staging-abc123';
  fs.mkdirSync(unrelated, { recursive: true });
  fs.writeFileSync(path.join(unrelated, 'keep'), 'unrelated');
  interrupt(root, 'copy');
  assert.equal(fs.existsSync(dir), false);
  assert.deepEqual(disk(legacy(root)), original);
  assert.equal(fs.readdirSync(paths(root).userData).length, 2);
  const good = fs.readFileSync(statePath(legacy(root)));
  fs.writeFileSync(statePath(legacy(root)), '{');
  const retry = store(root);
  assert.throws(() => retry.loadState(), { code: 'invalid-index' });
  assert.equal(retry.recoveryDirectory, legacy(root));
  assert.equal(fs.readdirSync(paths(root).userData).length, 2);
  fs.writeFileSync(statePath(legacy(root)), good);
  retry.beginRecovery();
  const migrated = retry.recover('retry');
  assert.deepEqual(migrated.pets.map(p => p.id), ['old']);
  assert.deepEqual(migrated.pets[0].progress, growth);
  assert.equal(retry.petDetails('old', true)?.originalImageDataUrl, url('rgb(10,20,5)'));
  assert.deepEqual(disk(legacy(root)), original);
  assert.equal(fs.readFileSync(path.join(unrelated, 'keep'), 'utf8'), 'unrelated');
  assert.deepEqual(fs.readdirSync(paths(root).userData).sort(), ['anypet-data', path.basename(unrelated)]);
});

for (const point of ['restore-index', 'restore-growth']) {
  test('abrupt exit at ' + point + ' replays the selected growth and retains the complete undo point', t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    const s = store(root);
    const before = s.loadState().pets[0];
    s.patchPet('old', changed);
    s.saveProgress('old', { ...growth, points: 95 });
    s.flushProgress();
    interrupt(root, point);
    assert.ok(readIndex(dir).restoreFrom);
    const retry = store(root);
    assert.deepEqual(retry.loadState().pets[0], before);
    assert.equal(readIndex(dir).restoreFrom, undefined);
    const undo = retry.recover('restore', retry.beginRecovery().snapshots[0].id);
    assert.equal(undo.pets[0].progress?.points, 95);
    assert.equal(retry.petDetails('old', true)?.originalImageDataUrl, changed.originalImageDataUrl);
    assert.deepEqual(store(root).loadState(), undo);
  });
}

test('missing growth with known history is recoverable, unlike an old save with no growth yet', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  store(root).loadState();
  fs.unlinkSync(progressPath(dir));
  const s = store(root);
  assert.equal(s.loadState().progressUnavailable, true);
  const before = fs.readFileSync(statePath(dir));
  s.flushProgress();
  assert.equal(fs.existsSync(progressPath(dir)), false);
  const info = s.beginRecovery();
  assert.deepEqual(s.recover('growth', info.snapshots[0].id).pets[0].progress, growth);
  assert.deepEqual(fs.readFileSync(statePath(dir)), before);
  const old = sandbox(t);
  fixture(directory(old), '1.3.1');
  assert.equal(store(old).loadState().progressUnavailable, undefined);
});

test('no space after the restore marker leaves writes paused until retry, including quit', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  const original = s.loadState().pets[0];
  s.patchPet('old', changed);
  s.saveProgress('old', { ...growth, points: 98 });
  const [point] = s.beginRecovery().snapshots;
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === progressPath(dir)) throw Object.assign(new Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  assert.throws(() => s.recover('restore', point.id), { code: 'ENOSPC' });
  assert.equal(readIndex(dir).restoreFrom, point.id);
  const paused = disk(dir);
  s.closeRecovery();
  assert.ok(s.recovering);
  assert.throws(() => s.updateSettings({ soundEnabled: true }), { code: 'paused' });
  assert.equal(s.saveProgress('old', growth), undefined);
  s.flushProgress();
  assert.deepEqual(disk(dir), paused);
  fail.mock.restore();
  assert.deepEqual(s.recover('retry').pets[0], original);
  assert.equal(readIndex(dir).restoreFrom, undefined);
  const undo = s.recover('restore', s.beginRecovery().snapshots[0].id);
  assert.equal(undo.pets[0].progress?.points, 98);
  assert.equal(s.petDetails('old', true)?.originalImageDataUrl, changed.originalImageDataUrl);
});

test('retry after moving a damaged wardrobe never creates a new one', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  fs.unlinkSync(statePath(dir));
  const s = store(root);
  assert.throws(() => s.loadState(), { code: 'missing-index' });
  s.beginRecovery();
  fs.renameSync(dir, path.join(root, 'saved-elsewhere'));
  assert.throws(() => s.recover('retry'), { code: 'missing-index' });
  assert.equal(fs.existsSync(dir), false);
});

test('repair using the exact image can replace a corrupt blob and recover shared references', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const pet = store(root).loadState().pets[0];
  const damaged = readIndex(dir).pets[0].imageFile;
  fs.writeFileSync(imagePath(dir, damaged), 'bad');
  const s = store(root);
  assert.deepEqual(s.loadState().pets[0].missingImages, ['main']);
  s.patchPet('old', { imageDataUrl: pet.imageDataUrl });
  assert.deepEqual(store(root).loadState().pets[0], pet);
  assert.ok(listSnapshots(dir).every(p => p.canRestore));
});

test('a sprite edit that omitted the original keeps the uploaded photo across cleanup and restart', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  const pet = s.petDetails('old', true)!;
  assert.ok(pet.originalImageDataUrl);
  s.upsertPet({ ...pet, originalImageDataUrl: undefined, imageDataUrl: url('black') });
  s.beginRecovery();
  s.clearRecovery();
  s.closeRecovery();
  assert.equal(store(root).petDetails('old', true)?.originalImageDataUrl, pet.originalImageDataUrl);
});

test('20 sound toggles with 10 four-pose pets perform zero image reads or writes', t => {
  const root = sandbox(t), dir = directory(root);
  const raw = fixture(dir);
  const [first] = raw.pets;
  for (let i = 1; i < 10; i++) {
    const id = 'pet-' + i;
    const asset = (slot: number) => {
      const name = id + '-' + slot + '.svg';
      fs.writeFileSync(imagePath(dir, name), svg('rgb(' + i + ',50,' + slot + ')'));
      return name;
    };
    raw.pets.push({ ...first, id, imageFile: asset(0), originalImageFile: asset(5),
      poseFiles: { idle: asset(1), walk: asset(2), sleep: asset(3), happy: asset(4) } });
  }
  fs.writeFileSync(statePath(dir), JSON.stringify(raw));
  const s = store(root);
  const { pets, settings } = s.loadState();
  const index = readIndex(dir), images = path.join(dir, 'pets');
  assert.equal(pets.length, 10);
  assert.ok(pets.every(p => Object.keys(p.poses!).length === 4 && s.hasOriginal(p) && !p.originalImageDataUrl));
  assert.equal(fs.readdirSync(images).length, 60);
  const before = disk(images);
  const finish = watchImages(t, dir);
  let soundEnabled = settings.soundEnabled;
  for (let i = 0; i < 20; i++) {
    soundEnabled = !soundEnabled;
    s.updateSettings({ soundEnabled });
    assert.equal(readIndex(dir).settings.soundEnabled, soundEnabled);
  }
  assert.deepEqual(finish(), noImageIO);
  assert.deepEqual(readIndex(dir).pets, index.pets);
  assert.deepEqual(disk(images), before);
  assert.deepEqual(store(root).loadState().pets, pets);
  assert.equal(previous(dir).index.settings.soundEnabled, !soundEnabled);
  assert.equal(listSnapshots(dir).filter(p => p.canRestore).length, 2);
});

test('profile, clone, stow and restore reuse images without reading their contents', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  const [pet] = s.loadState().pets;
  const finish = watchImages(t, dir);
  const clone = s.duplicatePet(pet.id).clonedId!;
  s.patchPet(pet.id, { name: '小树', customLines: ['新台词'], personality: 'lazy', scale: 0.7 });
  const [copy, main] = readIndex(dir).pets;
  assert.equal(copy.id, clone);
  assert.deepEqual(copy.customLines, main.customLines);
  assert.deepEqual(copy.poseFiles, main.poseFiles);
  assert.equal(copy.imageFile, main.imageFile);
  assert.equal(copy.originalImageFile, undefined);
  s.stowAllPets();
  s.restoreStowedPets();
  assert.deepEqual(finish(), noImageIO);
  assert.deepEqual(store(root).loadState().pets, [
    { ...pet, name: '小树', customLines: ['新台词'], personality: 'lazy', scale: 0.7 },
  ]);
});

for (const method of ['patch', 'editor'] as const) {
  test(method + ' replaces only sleep, keeps every other asset byte-for-byte and can undo', t => {
    const root = sandbox(t), dir = directory(root);
    fixture(dir);
    const s = store(root), [pet] = s.loadState().pets;
    const old = readIndex(dir).pets[0];
    const images = path.join(dir, 'pets'), before = disk(images);
    const sleep = url('purple');
    const edited = { ...pet, poses: { ...pet.poses, sleep } };
    const finish = watchImages(t, dir);
    if (method === 'patch') s.patchPet(pet.id, { poses: { sleep } });
    else s.upsertPet(structuredClone(edited));
    const io = finish();
    const next = readIndex(dir).pets[0], name = next.poseFiles!.sleep!;
    assert.notEqual(name, old.poseFiles!.sleep);
    assert.deepEqual(next, { ...old, poseFiles: { ...old.poseFiles, sleep: name } });
    assert.equal(io.writes, 1);
    assert.deepEqual(io.published, [name]);
    assert.equal(io.deleted, 0);
    assert.equal(io.reads.length, 1);
    assert.match(io.reads[0], /^\.anypet-.*\.tmp$/); // verified readback
    assert.deepEqual(disk(images).filter(([file]) => file !== name), before);
    assert.deepEqual(s.loadState().pets[0], edited);
    assert.deepEqual(store(root).loadState().pets[0], edited);
    const repeat = watchImages(t, dir);
    s.patchPet(pet.id, { poses: { sleep } });
    assert.deepEqual(repeat(), noImageIO);
    assert.deepEqual(previous(dir).pets[0].poses, pet.poses);
    assert.deepEqual(s.recover('restore', s.beginRecovery().snapshots[0].id).pets[0], pet);
  });
}

test('a shared pose survives rotation until neither the wardrobe nor either snapshot uses it', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root);
  const clone = s.duplicatePet('old').clonedId!;
  const shared = readIndex(dir).pets[0].poseFiles!.sleep!;
  const file = imagePath(dir, shared), bytes = fs.readFileSync(file);
  s.patchPet('old', { poses: { sleep: url('purple') } });
  s.updateSettings({ groundOffset: 5 });
  s.updateSettings({ groundOffset: 6 });
  assert.deepEqual(fs.readFileSync(file), bytes);
  assert.equal(readIndex(dir).pets.find(p => p.id === clone)!.poseFiles!.sleep, shared);
  s.patchPet(clone, { active: false });
  s.updateSettings({ groundOffset: 7 });
  assert.deepEqual(fs.readFileSync(file), bytes);
  s.updateSettings({ groundOffset: 8 });
  assert.equal(fs.existsSync(file), false);
  assert.equal(store(root).loadState().pets[0].poses!.sleep, url('purple'));
  assert.equal(listSnapshots(dir).filter(p => p.canRestore).length, 2);
});

test('settings and profile edits never convert legacy files, even after a partial repair', t => {
  const root = sandbox(t), dir = directory(root);
  const [old] = fixture(dir).pets;
  fs.unlinkSync(imagePath(dir, old.poseFiles.sleep));
  const s = store(root);
  assert.deepEqual(s.loadState().pets[0].missingImages, ['sleep']);
  const missing = watchImages(t, dir);
  s.updateSettings({ soundEnabled: true });
  s.patchPet(old.id, { name: '补图中' });
  assert.deepEqual(missing(), noImageIO);
  assert.deepEqual(readIndex(dir).pets[0].poseFiles, old.poseFiles);
  s.patchPet(old.id, { poses: { sleep: url('blue') } });
  const repaired = watchImages(t, dir);
  s.updateSettings({ soundEnabled: false });
  s.patchPet(old.id, { customLines: ['补好了'] });
  assert.deepEqual(repaired(), noImageIO);
  const record = readIndex(dir).pets[0];
  assert.equal(record.imageFile, old.imageFile);
  assert.equal(record.originalImageFile, old.originalImageFile);
  assert.deepEqual(record.poseFiles, { ...old.poseFiles, sleep: record.poseFiles!.sleep });
  assert.deepEqual(store(root).loadState(), s.loadState());
  assert.equal(listSnapshots(dir).filter(p => p.canRestore).length, 2);
});

test('rotation detects a same-size external change without rewriting it or evicting the good snapshot', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root), [original] = s.loadState().pets;
  s.patchPet('old', { poses: { sleep: url('red') } });
  const good = readIndex(dir).previousIndex!;
  s.updateSettings({ groundOffset: 10 });
  const file = readIndex(dir).pets[0].poseFiles!.sleep!, target = imagePath(dir, file);
  const damaged = Buffer.alloc(fs.statSync(target).size);
  fs.writeFileSync(target, damaged);
  fs.utimesSync(target, 1000, 1000);
  const finish = watchImages(t, dir);
  s.updateSettings({ soundEnabled: true });
  const io = finish();
  assert.ok(io.reads.includes(file));
  assert.equal(io.writes, 0);
  assert.deepEqual(io.published, []);
  assert.deepEqual(fs.readFileSync(target), damaged);
  assert.deepEqual(store(root).loadState().pets[0].missingImages, ['sleep']);
  assert.deepEqual(s.beginRecovery().snapshots.filter(p => p.canRestore).map(p => p.id), [good]);
  assert.deepEqual(s.recover('restore', good).pets[0], original);
});

test('an invalid single pose cannot change the live wardrobe, snapshots or siblings', t => {
  const root = sandbox(t), dir = directory(root);
  fixture(dir);
  const s = store(root), current = structuredClone(s.loadState()), before = disk(dir);
  assert.throws(() => s.patchPet('old', { poses: { sleep: 'data:image/svg+xml;base64,YmFk' } }),
    { code: 'invalid-image' });
  assert.deepEqual(s.loadState(), current);
  assert.deepEqual(disk(dir), before);
  assert.deepEqual(store(root).loadState(), current);
});
