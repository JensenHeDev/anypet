import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { PackError, parsePack, previewPack, readPack, savePack, selectPack } from '../electron/petPack';
import { PetStore } from '../electron/petStore';
import { createStarterPets } from '../electron/starterPets';
import { normalizeProgress, packPet } from '../src/shared/companion';
import { emptyMemory } from '../src/shared/memory';

const [cat, mug] = createStarterPets(1);
const progress = normalizeProgress({ points: 58, lastDay: '2026-1-1' });
progress.counts.ball = 4;
const hidden = { memory: 'excluded', partnerships: ['excluded'], invitations: true, recording: true };
const profile = {
  ...cat, ...hidden, active: true, clonedFrom: mug.id, liveliness: 'hyper' as const,
  poses: { idle: cat.imageDataUrl, happy: mug.imageDataUrl }, eyes: { ...cat.eyes, ...hidden },
  originalImageDataUrl: mug.imageDataUrl, customLines: ['测试台词'],
  progress: { ...progress, ...hidden, counts: { ...progress.counts, ...hidden } },
};
const v1 = (pet: unknown) => ({ format: 'anypet-pack', version: 1, pet });
const paths = (root: string) => ({ userData: root, appData: root, version: '1.7.0' });
const store = (root: string) => new PetStore(paths(root));
const folder = (root: string) => path.join(root, 'anypet-data');
function sandbox(t: TestContext) {
  const dir = fs.mkdtempSync(path.resolve('build', 'pack-check-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return dir;
}
function files(root: string) {
  const dir = folder(root);
  return Object.fromEntries(fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort()
    .filter(name => fs.statSync(path.join(dir, name)).isFile())
    .map(name => [name, fs.readFileSync(path.join(dir, name))]));
}

test('v1 minimal and both shipped sprites work without new metadata or an original', () => {
  for (const { imageDataUrl, width, height } of [cat, mug]) {
    const pet = parsePack(v1({ imageDataUrl }));
    const preview = previewPack(pet);
    assert.deepEqual([pet.width, pet.height], [width, height]);
    assert.ok(preview.thumbnail.startsWith('data:image/svg+xml;base64,'));
    assert.deepEqual(preview.poses, {});
    assert.deepEqual([preview.hasOriginal, preview.lineCount, preview.points], [false, 0, undefined]);
  }
});

test('a summary has only thumbnails and availability, never path, identity or private text', () => {
  const candidate = parsePack(v1(profile));
  const preview = previewPack(candidate);
  assert.deepEqual(Object.keys(preview.poses), ['idle', 'happy']);
  assert.deepEqual([preview.lineCount, preview.points, preview.hasOriginal], [1, 58, true]);
  assert.doesNotMatch(JSON.stringify(preview), /测试台词|originalImageDataUrl|starter-|lastDay|counts|excluded/);
  assert.doesNotMatch(JSON.stringify(candidate), /excluded|clonedFrom|starter-|recording|invitations|partnerships/);
  assert.notEqual(preview.id, previewPack(candidate).id);
});

test('all eight v1 export choices intersect independently with all eight import choices', () => {
  const choices = (n: number) => ({ original: !!(n & 1), lines: !!(n & 2), progress: !!(n & 4) });
  for (let sent = 0; sent < 8; sent++) {
    const candidate = parsePack(v1(packPet(profile, choices(sent))));
    for (let selected = 0; selected < 8; selected++) {
      const pet = selectPack(candidate, choices(selected));
      const allow = choices(sent & selected);
      assert.equal(pet.originalImageDataUrl, allow.original ? profile.originalImageDataUrl : undefined);
      assert.deepEqual(pet.customLines, allow.lines ? profile.customLines : undefined);
      assert.deepEqual(pet.progress, allow.progress ? progress : undefined);
      assert.deepEqual(pet.poses, profile.poses);
      assert.deepEqual(pet.eyes, cat.eyes);
      assert.equal(pet.liveliness, 'normal');
      assert.ok(!('personality' in pet));
    }
  }
});

test('invalid flags and profile overrides cannot be smuggled into a confirmation', () => {
  const candidate = parsePack(v1(profile));
  for (const options of [undefined, [], { active: 1 }, { original: 'yes' }, { behavior: null },
    { lines: {} }, { id: 'reused' }, { progress: true, imageDataUrl: cat.imageDataUrl }]) {
    assert.throws(() => selectPack(candidate, options as never), /选项/);
  }
});

test('bad format, version, dimensions, eyes, lines, poses or progress are rejected before preview', () => {
  for (const version of [undefined, null, '1', 0, 1.1, 2]) assert.throws(() => parsePack({ ...v1(cat), version }), /版本/);
  for (const raw of [null, {}, [], { ...v1(cat), format: 'other' }, v1(null)]) {
    assert.throws(() => parsePack(raw), PackError);
  }
  for (const fields of [
    { name: {} }, { width: 1.5 }, { height: 4097 }, { width: 0 }, { scale: Infinity }, { eyes: [] },
    { eyes: { centerX: 2 } }, { eyes: { enabled: {} } }, { personality: 'toString' }, { liveliness: false },
    { customLines: ['x'.repeat(61)] }, { customLines: Array(11).fill('a') }, { customLines: [{}] },
    { progress: 1 }, { progress: { ...progress, points: 101 } }, { progress: { ...progress, counts: { pet: -1 } } },
    { poses: [] }, { poses: { other: cat.imageDataUrl } }, { poses: { sleep: null } },
  ]) assert.throws(() => parsePack(v1({ ...cat, ...fields })), PackError);
});

test('all six image slots must be valid, including optional content the user might skip', () => {
  for (const url of ['file:///image.png', 'data:image/png;base64,invalid!', 'data:image/webp;base64,AAAA',
    'data:image/jpeg;base64,/9j/2Q==', 'data:image/svg+xml;base64,' + Buffer.from('<svg/>').toString('base64')]) {
    assert.throws(() => parsePack(v1({ imageDataUrl: url })), /主图/);
    assert.throws(() => parsePack(v1({ ...cat, originalImageDataUrl: url })), /原照/);
    for (const key of ['idle', 'walk', 'happy', 'sleep']) {
      assert.throws(() => parsePack(v1({ ...cat, poses: { [key]: url } })), /姿态/);
    }
  }
});

test('oversized binary and JPEG dimensions are refused before native allocation', () => {
  const huge = 'data:image/png;base64,' + 'A'.repeat(23 * 1024 * 1024);
  assert.throws(() => parsePack(v1({ imageDataUrl: huge })), /16 MiB/);
  const frame = Buffer.from('ffd8ffe000040000ffc0000b08ffff200001011100ffd9', 'hex');
  const jpeg = 'data:image/jpeg;base64,' + frame.toString('base64');
  assert.throws(() => parsePack(v1({ imageDataUrl: jpeg })), /4096/);
  assert.throws(() => parsePack(v1({ ...cat, originalImageDataUrl: jpeg })), /8192/);
  frame.writeUInt16BE(8192, 13);
  assert.throws(() => parsePack(v1({ ...cat, originalImageDataUrl: 'data:image/jpeg;base64,' +
    frame.toString('base64') })), /4000 万/);
});

test('file picker validates extension, regular files, byte limit, UTF-8 and JSON without modifying input', t => {
  const dir = sandbox(t), file = path.join(dir, 'sample.ANYPET');
  const source = JSON.stringify(v1(cat));
  fs.writeFileSync(file, source);
  assert.equal(readPack(file).name, cat.name);
  assert.equal(fs.readFileSync(file, 'utf8'), source);
  assert.throws(() => readPack(file + '.json'), /anypet/);
  fs.mkdirSync(file + '.anypet');
  assert.throws(() => readPack(file + '.anypet'), /anypet/);
  fs.truncateSync(file, 48 * 1024 * 1024 + 1);
  assert.throws(() => readPack(file), /48 MiB/);
  for (const bad of ['{', '', Buffer.from([0xff, 0xfe])]) {
    fs.writeFileSync(file, bad);
    assert.throws(() => readPack(file), /损坏/);
  }
});

test('failed export leaves an existing v1 file unchanged and removes the temporary file', t => {
  const dir = sandbox(t), file = path.join(dir, 'existing.anypet');
  savePack(file, v1(packPet(cat)));
  const before = fs.readFileSync(file);
  assert.throws(() => savePack(file, v1({ ...mug, imageDataUrl: 'broken' })), /主图/);
  t.mock.method(fs, 'renameSync', () => { throw Object.assign(Error('full'), { code: 'ENOSPC' }); });
  assert.throws(() => savePack(file, v1(packPet(mug))), { code: 'ENOSPC' });
  assert.deepEqual(fs.readdirSync(dir), ['existing.anypet']);
  assert.deepEqual(fs.readFileSync(file), before);
  assert.equal(readPack(file).name, cat.name);
});

test('new independent IDs, appearance default, opt-in behavior, growth and launch survive restart', t => {
  const root = sandbox(t), s = store(root);
  const candidate = parsePack(v1(profile));
  const a = s.importPetProfile(selectPack(candidate, {})).pet;
  const b = s.importPetProfile(selectPack(candidate, {
    original: true, behavior: true, progress: true, lines: true,
  }), true).pet;
  assert.equal(new Set([cat.id, a.id, b.id]).size, 3);
  const fresh = store(root);
  const first = fresh.petDetails(a.id, true)!, second = fresh.petDetails(b.id, true)!;
  assert.deepEqual([first.active, first.liveliness, first.personality], [false, 'normal', 'curious']);
  assert.deepEqual(first.poses, profile.poses);
  assert.equal(first.progress ?? first.customLines ?? first.originalImageDataUrl, undefined);
  assert.deepEqual([second.active, second.liveliness, second.personality], [true, 'hyper', cat.personality]);
  assert.deepEqual(second.customLines, profile.customLines);
  assert.deepEqual(second.progress, progress);
  assert.equal(second.originalImageDataUrl, mug.imageDataUrl);
  assert.deepEqual(fresh.getMemory(b.id), emptyMemory());
  assert.deepEqual(fresh.partnerCounts(b.id), []);
  assert.deepEqual(fresh.loadState().pets.map(p => p.id), [b.id, a.id, cat.id, mug.id]);
  assert.equal(fresh.loadState().pets[0].originalImageDataUrl, undefined);
});

// New content-addressed images for the store tests. The public parser only
// accepts the exact two built-in vectors. Real raster decode runs in Electron.
function fixture() {
  const image = (fill: string) => 'data:image/svg+xml;base64,' + Buffer.from(
    '<svg xmlns="http://www.w3.org/2000/svg" width="12" height="12"><circle r="6" fill="' + fill + '"/></svg>'
  ).toString('base64');
  return { ...parsePack(v1(profile)), name: '新宠', imageDataUrl: image('red'),
    poses: { idle: image('red'), sleep: image('blue'), walk: mug.imageDataUrl }, originalImageDataUrl: image('green') };
}
function failAt(point: string, target: string) {
  const name = path.basename(target);
  return point === name || (point === 'asset' && name.startsWith('asset-')) ||
    (point === 'snapshot' && name.startsWith('previous-'));
}

for (const prior of [false, true]) {
  for (const point of ['pending-pack.json', 'progress.json', 'asset', 'snapshot', 'state.json']) {
    test('failed ' + point + ' leaves the complete tree intact with prior growth ' + prior, t => {
      const root = sandbox(t), s = store(root);
      const state = s.loadState();
      if (prior) {
        s.saveProgress(cat.id, progress);
        s.flushProgress();
      }
      const before = files(root);
      const rename = fs.renameSync;
      let injected = false;
      t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
        if (!injected && failAt(point, String(to))) {
          injected = true;
          throw Object.assign(Error('full'), { code: 'ENOSPC' });
        }
        rename(from, to);
      });
      assert.throws(() => s.importPetProfile(fixture()), { code: 'ENOSPC' });
      assert.ok(injected);
      assert.equal(s.loadState(), state);
      assert.deepEqual(files(root), before);
      assert.equal(store(root).loadState().pets.length, 2);
      assert.equal(s.importPetProfile(fixture()).state.pets.length, 3);
    });
  }
}

test('external growth change or unreadable growth cannot be overwritten by an import', t => {
  const root = sandbox(t), s = store(root);
  s.loadState();
  fs.writeFileSync(path.join(folder(root), 'progress.json'), '{');
  const before = files(root);
  assert.throws(() => s.importPetProfile(fixture()), { code: 'changed' });
  assert.throws(() => store(root).importPetProfile(fixture()), { code: 'invalid-progress' });
  assert.deepEqual(files(root), before);
});

test('an import leaves buffered growth intact and an appearance-only import never writes growth', t => {
  const root = sandbox(t), s = store(root);
  s.loadState();
  s.saveProgress(cat.id, progress);
  const appearance = s.importPetProfile(selectPack(fixture(), {})).pet;
  const growthFile = path.join(folder(root), 'progress.json');
  assert.ok(!fs.existsSync(growthFile));
  const full = s.importPetProfile(fixture()).pet;
  assert.deepEqual(Object.keys(JSON.parse(fs.readFileSync(growthFile, 'utf8'))), [full.id]);
  s.flushProgress();
  const fresh = store(root);
  assert.deepEqual(fresh.petDetails(cat.id, false)?.progress, progress);
  assert.deepEqual(fresh.petDetails(full.id, false)?.progress, progress);
  assert.equal(fresh.petDetails(appearance.id, false)?.progress, undefined);
});

if (process.argv[2] === '--stop-pack') {
  const s = store(process.argv[3]);
  s.loadState();
  const write = fs.writeFileSync;
  fs.writeFileSync = (file, data, options) => {
    if (process.argv[4] === 'partial' && path.basename(path.dirname(String(file))) === 'pets' && Buffer.isBuffer(data)) {
      write(file, data.subarray(0, 20), options);
      process.exit(77);
    }
    write(file, data, options);
  };
  const rename = fs.renameSync;
  fs.renameSync = (from, to) => {
    rename(from, to);
    if (failAt(process.argv[4], String(to))) process.exit(77);
  };
  s.importPetProfile(fixture());
  process.exit(78);
}
for (const point of ['partial', 'progress.json', 'asset', 'snapshot', 'state.json']) {
  test('interrupted import after ' + point + ' is resolved at startup', t => {
    const root = sandbox(t), s = store(root);
    s.loadState();
    s.saveProgress(mug.id, progress);
    s.flushProgress();
    const before = files(root);
    const result = spawnSync(process.execPath, [__filename, '--stop-pack', root, point], { timeout: 10000 });
    assert.equal(result.status, 77);
    const fresh = store(root);
    const { pets } = fresh.loadState();
    assert.equal(fs.existsSync(path.join(folder(root), 'pending-pack.json')), false);
    assert.deepEqual(fresh.petDetails(mug.id, false)?.progress, progress);
    if (point !== 'state.json') {
      assert.equal(pets.length, 2);
      assert.deepEqual(files(root), before);
    } else {
      assert.equal(pets.length, 3);
      assert.deepEqual(pets[0].progress, progress);
      assert.equal(fresh.petDetails(pets[0].id, true)?.originalImageDataUrl, fixture().originalImageDataUrl);
      assert.deepEqual(pets[0].poses, fixture().poses);
    }
  });
}
