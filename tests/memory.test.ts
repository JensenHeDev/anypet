import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { emptyMemoryFile, parseMemory } from '../electron/memoryStore';
import { PetStore } from '../electron/petStore';
import { listSnapshots } from '../electron/snapshots';
import { readIndex } from '../electron/wardrobe';
import { StageFeed, StudioFeed } from '../electron/windowState';
import { activities, normalizeProgress, packPet, partnershipMilestone, record, type Activity, type StageReaction } from '../src/shared/companion';
import { emptyMemory, localDay, recordMemory, toyPreference, type Milestone } from '../src/shared/memory';
import { memoryView } from '../src/studio/memoryView';
import { replayExpired, replayLifetime, type ReplayRequest } from '../src/shared/replay';
import { PetEntity } from '../src/stage/PetEntity';
import { ParticleSystem } from '../src/stage/ParticleSystem';
import { soundEffects } from '../src/stage/soundEffects';

const cat = 'starter-orange-cat', mug = 'starter-cozy-mug';
const enabled = { recording: true, invitations: true };
// node --test isolates this file in its own process. Use an explicit baseline:
// on Windows deleting TZ need not restore the system zone within that process.
process.env.TZ = 'America/New_York';
const monday = new Date(2026, 2, 2, 23, 59, 59, 999).getTime();
const paths = (root: string) => ({ userData: root, appData: root, version: '1.5.0' });
const read = (file: string) => fs.readFileSync(file, 'utf8');

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.resolve('build', 'memory-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const dir = path.join(root, 'anypet-data');
  const index = path.join(dir, 'state.json'), memory = path.join(dir, 'memory.json');
  const growth = path.join(dir, 'progress.json');
  const clock = { now: monday };
  t.mock.method(Date, 'now', () => clock.now);
  const open = () => new PetStore(paths(root));
  const store = open();
  store.loadState();
  const onDisk = () => parseMemory(JSON.parse(read(memory)));
  const snapshots = () => listSnapshots(dir).map(p => JSON.parse(read(path.join(dir, p.id))));
  return { root, dir, index, memory, growth, clock, open, store, onDisk, snapshots };
}

function play(action: Activity, count: number): StageReaction {
  return { mood: 'happy', completion: { action, count } };
}

test('shared catches count one unordered pair across rename, stow, expiry and restart without enabling history', t => {
  const { store, open, onDisk, clock } = fixture(t);
  assert.equal(onDisk().partnerships, undefined);
  assert.deepEqual(store.partnerCounts(cat), []);
  assert.equal(store.recordCatch(cat, mug, play('ball', 1))?.games, 1);
  assert.equal(store.recordCatch(cat, mug, play('ball', 1)), undefined);
  store.patchPet(mug, { name: '同名' });
  store.patchPet(cat, { name: '同名' });
  assert.equal(store.recordCatch(mug, cat, play('ball', 1))?.games, 2);
  const third = store.recordCatch(cat, mug, play('ball', 2))!;
  assert.equal(third.games, partnershipMilestone);
  assert.equal(third.progress.points, 4, 'no extra reward during cooldown');
  assert.equal(store.recordCatch(mug, cat, play('ball', 2))?.games, 4);
  assert.deepEqual(onDisk(), { schemaVersion: 1, pets: {},
    partnerships: [{ first: mug, second: cat, games: 4 }] });
  store.stowAllPets();
  assert.equal(store.partnerCounts(cat), null);
  store.restoreStowedPets();
  store.patchPet(cat, { active: false });
  assert.deepEqual(store.partnerCounts(mug), []);
  store.patchPet(cat, { active: true });
  clock.now += 9 * 86400000;
  const fresh = open();
  assert.deepEqual(fresh.partnerCounts(cat), [[mug, 4]]);
  assert.deepEqual(fresh.partnerCounts(mug), [[cat, 4]]);
  for (const p of fresh.loadState().pets) {
    assert.equal(p.progress?.points, 4);
    assert.equal(p.progress?.counts.ball, 2);
    assert.deepEqual(fresh.getMemory(p.id), emptyMemory());
  }
  assert.equal(fresh.recordCatch(cat, mug, play('ball', 3))?.games, 5);
});

test('ordinary reactions, inactive or missing partners, clones, invalid and stale completions do not form pairs', t => {
  const { store, onDisk } = fixture(t);
  const clone = store.duplicatePet(cat).clonedId!;
  const first = play('ball', 1);
  for (const other of [clone, cat, 'missing']) {
    assert.equal(store.recordCatch(cat, other, first), undefined);
    assert.equal(store.recordCatch(other, cat, first), undefined);
  }
  for (const invalid of [null, { mood: 'happy' }, play('food', 1), play('ball', 0),
    play('ball', 2), play('ball', 1.5), { ...first, mood: 'unknown' }]) {
    assert.equal(store.recordCatch(cat, mug, invalid as StageReaction), undefined);
  }
  store.patchPet(mug, { active: false });
  assert.equal(store.recordCatch(cat, mug, first), undefined);
  assert.equal(store.recordCatch(mug, cat, first), undefined);
  store.patchPet(mug, { active: true });
  store.updateSettings({ lockedClickThrough: true });
  assert.equal(store.recordCatch(cat, mug, first), undefined);
  store.updateSettings({ lockedClickThrough: false });
  store.beginRecovery();
  assert.equal(store.recordCatch(cat, mug, first), undefined);
  store.closeRecovery();
  assert.equal(store.recordReaction(cat, { ...first, partnerId: mug } as StageReaction)?.counts.ball, 1);
  store.flushProgress();
  assert.equal(store.recordCatch(cat, mug, first), undefined);
  assert.equal(store.partnerCounts(clone), null);
  assert.equal(onDisk().partnerships, undefined);
});

for (const remove of [cat, mug]) {
  test('deleting ' + remove + ' erases only its pairs in live data and every restorable snapshot', t => {
    const { store, open, onDisk, snapshots } = fixture(t);
    const other = remove === cat ? mug : cat;
    const third = 'third-pet';
    const original = store.loadState().pets.find(p => p.id === remove)!;
    store.upsertPet({ ...original, id: third });
    store.setMemoryOptions(remove, enabled);
    assert.equal(store.recordCatch(remove, other, play('ball', 1))?.games, 1);
    assert.equal(store.recordCatch(remove, third, play('ball', 2))?.games, 1);
    assert.equal(store.recordCatch(other, third, play('ball', 1))?.games, 1);
    store.updateSettings({ groundOffset: 4 });
    store.clearMemory(remove);
    assert.equal(store.partnerCounts(remove)?.length, 2, 'clearing recent history leaves lifetime totals');
    const clone = store.duplicatePet(remove).clonedId!;
    store.deletePet(clone);
    assert.equal(onDisk().partnerships?.length, 3);
    assert.ok(snapshots().every(s => s.memory.partnerships.length === 3));
    store.deletePet(remove);
    const survivor = [{ first: other, second: third, games: 1 }];
    assert.deepEqual(onDisk().partnerships, survivor);
    assert.equal(snapshots().length, 2);
    for (const point of snapshots()) assert.deepEqual(point.memory.partnerships, survivor);
    const fresh = open();
    assert.deepEqual(fresh.partnerCounts(other), [[third, 1]]);
    fresh.recover('restore', fresh.beginRecovery().snapshots[0].id);
    assert.deepEqual(fresh.partnerCounts(remove), []);
    assert.deepEqual(fresh.partnerCounts(other), [[third, 1]]);
  });
}

test('pair identities do not collide on delimiters and are never sent to ordinary feeds or any share option', t => {
  const { store, onDisk } = fixture(t);
  const base = store.loadState().pets[0];
  for (const id of ['a', 'b:c', 'a:b', 'c']) store.upsertPet({ ...base, id, name: 'same' });
  store.recordCatch('a', 'b:c', play('ball', 1));
  store.recordCatch('a:b', 'c', play('ball', 1));
  assert.deepEqual(store.partnerCounts('a'), [['b:c', 1]]);
  assert.deepEqual(store.partnerCounts('c'), [['a:b', 1]]);
  store.patchPet(cat, { originalImageDataUrl: base.imageDataUrl, customLines: ['sample'] });
  store.setMemoryOptions(cat, enabled);
  store.recordCatch(cat, mug, play('ball', 1));
  assert.equal(onDisk().partnerships?.length, 3);
  assert.equal(store.getMemory(cat)?.days[0].counts.ball, 1);
  assert.deepEqual(store.getMemory(mug), emptyMemory());
  const stage = new StageFeed();
  for (const projection of [store.loadState(), new StudioFeed().project(store), stage.initial(store.loadState()),
    stage.update(store.loadState()), store.getMemory(cat)]) {
    assert.doesNotMatch(JSON.stringify(projection), /partnerships|partnerId|"games"/);
  }
  for (let mask = 0; mask < 8; mask++) {
    const pet = store.petDetails(cat, true)!;
    const pack = packPet(pet, { lines: !!(mask & 1), progress: !!(mask & 2), original: !!(mask & 4) });
    assert.doesNotMatch(JSON.stringify(pack), /starter-cozy-mug|partnerships|partnerId|"games"|invitations|milestones/);
  }
});

test('old memory remains byte-compatible and malformed pairs are never rewritten as valid relationships', t => {
  const { memory, open, onDisk } = fixture(t);
  const pair = { first: mug, second: cat, games: 2 };
  assert.deepEqual(onDisk(), emptyMemoryFile());
  for (const partnerships of [null, {}, [pair, pair], [{ ...pair, second: mug }], [{ ...pair, first: '' }],
    [{ first: cat, second: mug, games: 1 }], ...[-1, 0, 1.2, 2 ** 53, '2'].map(games => [{ ...pair, games }])]) {
    assert.throws(() => parseMemory({ ...emptyMemoryFile(), partnerships }), /互动记忆/);
  }
  const raw = JSON.stringify({ ...emptyMemoryFile(), partnerships: [pair, pair] });
  fs.writeFileSync(memory, raw);
  const s = open();
  assert.ok(s.loadState().memoryUnavailable);
  assert.equal(s.partnerCounts(cat), null);
  assert.throws(() => s.deletePet(mug), /互动记忆/);
  assert.equal(read(memory), raw);
});

test('profile opens with two dated facts, seven local dates and all seven activity categories', t => {
  const { store, open, clock } = fixture(t);
  store.setMemoryOptions(cat, { recording: true });
  for (let count = 1; count <= 3; count++) store.recordReaction(cat, play('ball', count));
  clock.now++;
  store.recordReaction(cat, play('box', 1));
  const view = memoryView(open().getMemory(cat)!, clock.now);
  assert.deepEqual(view.recent.map(f => [f.day, f.text]), [
    ['2026-03-03', '第一次躲进纸箱'], ['2026-03-02', '接球 3 次'],
  ]);
  assert.equal(view.preference.favorite, undefined);
  assert.deepEqual(view.week[0].facts.map(f => f.text), ['躲进纸箱 1 次']);
  assert.deepEqual(view.week.map(d => d.day),
    ['2026-03-03', '2026-03-02', '2026-03-01', '2026-02-28', '2026-02-27', '2026-02-26', '2026-02-25']);
  assert.ok(view.week.slice(2).every(d => d.facts.length === 0));
  for (const action of ['ball', 'poke', 'pet', 'throw', 'food', 'hug', 'poke', 'poke'] as const) {
    store.recordMemory(cat, action);
  }
  const history = open().getMemory(cat)!;
  assert.deepEqual(history.days[0].recentActions, ['poke', 'hug']);
  const updated = memoryView(history, clock.now);
  assert.equal(updated.week[0].facts.length, 7);
  assert.deepEqual(updated.recent.map(f => f.text), ['戳戳 3 次', '抱抱 1 次']);
  assert.equal(updated.preference.favorite, 'ball');
  assert.equal(updated.preference.counts.ball, 4);
});

test('legacy summaries preserve bytes for pending interactions, new category ordering is strictly bounded', t => {
  const { store, clock, memory, onDisk } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.recordMemory(cat, 'ball');
  clock.now--;
  store.recordMemory(cat, 'box');
  const old = onDisk();
  const day = old.pets[cat].days[0];
  delete day.recentActions;
  assert.equal(JSON.stringify(parseMemory(old)), JSON.stringify(old));
  assert.deepEqual(memoryView(old.pets[cat], clock.now).recent.map(f => f.toy), ['ball', 'box']);
  Object.assign(day, { recentActions: ['private-text', 'toString', {}, 'hug', 'box', 'box', 'ball', 'poke'] });
  fs.writeFileSync(memory, JSON.stringify(old));
  assert.deepEqual(onDisk().pets[cat].days[0].recentActions, ['box', 'ball']);
  assert.doesNotMatch(JSON.stringify(onDisk()), /private-text|toString/);
});

test('expired days drop out of the profile while independent first, level and catch milestones remain', () => {
  const memory = recordMemory({ ...emptyMemory(), ...enabled }, 'ball', monday, [
    { day: localDay(monday), kind: 'first', toy: 'ball' },
    { day: localDay(monday), kind: 'ball', count: 50 },
    { day: localDay(monday), kind: 'level', level: 5 },
  ]);
  const view = memoryView(memory, new Date(2026, 2, 9).getTime());
  assert.ok(view.week.every(d => !d.facts.length));
  assert.equal(view.preference.counts.ball, 0);
  assert.deepEqual(view.milestones.map(f => f.text), ['亲密度达到 Lv.5 · 心有灵犀', '累计接住第 50 个球', '第一次接住球']);
  assert.deepEqual(view.recent, view.milestones.slice(0, 2));
});

test('replay expires at the deadline, on invalid dates or clock rollback', () => {
  const request: ReplayRequest = { petId: cat, toy: 'food', mode: 'roam', issuedAt: monday };
  assert.equal(replayExpired(request, monday - 1), true);
  assert.equal(replayExpired(request, monday - 1, 'stage'), false);
  assert.equal(replayExpired(request, monday - 2, 'stage'), true);
  assert.equal(replayExpired(request, monday + replayLifetime, 'stage'), true);
  assert.equal(replayExpired(request, monday), false);
  assert.equal(replayExpired(request, monday + replayLifetime - 1), false);
  assert.equal(replayExpired(request, monday + replayLifetime), true);
  assert.equal(replayExpired(request, NaN), true);
});

test('preference needs a unique seven-day leader with three plays on two distinct dates', () => {
  let memory = { ...emptyMemory(), ...enabled };
  const add = (action: Activity, time: number, n = 1) => {
    for (let i = 0; i < n; i++) memory = recordMemory(memory, action, time);
  };
  const tuesday = monday + 1;
  add('poke', monday, 30);
  add('food', monday);
  add('box', monday);
  add('food', tuesday);
  assert.equal(toyPreference(memory, tuesday).favorite, undefined);
  add('food', tuesday);
  assert.deepEqual(toyPreference(memory, tuesday), { counts: { ball: 0, box: 1, food: 3 }, favorite: 'food' });
  add('box', tuesday, 2);
  assert.deepEqual(toyPreference(memory, tuesday), { counts: { ball: 0, box: 3, food: 3 }, favorite: undefined });
  add('box', tuesday);
  assert.equal(toyPreference(memory, tuesday).favorite, 'box');
  add('ball', tuesday, 20);
  assert.equal(toyPreference(memory, tuesday).favorite, undefined);
  const wednesday = new Date(2026, 2, 4, 10).getTime();
  add('ball', wednesday);
  assert.equal(toyPreference(memory, tuesday).counts.ball, 20, 'no future plays');
  assert.equal(toyPreference(memory, new Date(2026, 2, 9).getTime()).favorite, 'ball');
  assert.deepEqual(toyPreference(memory, new Date(2026, 2, 10).getTime()),
    { counts: { ball: 1, food: 0, box: 0 }, favorite: undefined });
});

test('all seven stage actions use one accepted lifetime transition, even during cooldown and across midnight', t => {
  const { store, open, clock, memory, growth, index, onDisk } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  const pet = new PetEntity(structuredClone(store.loadState().pets[0]), 1280, 720, 400, false, 'ground');
  const before = read(index);
  for (const event of ['hello', 'idle', 'sleep', 'wake', 'attack', 'knocked', 'nuzzle', 'startled'] as const) {
    const reaction = pet.life.react(pet, event);
    assert.equal(reaction.completion, undefined);
    store.recordReaction(cat, reaction);
  }
  assert.deepEqual(store.getMemory(cat)?.days, []);
  const actions = Object.keys(activities) as Activity[];
  let expected = normalizeProgress();
  for (const action of [...actions, 'ball', 'ball'] as Activity[]) {
    const reaction = pet.life.react(pet, action);
    expected = record(expected, action, monday);
    assert.deepEqual(reaction.completion, { action, count: expected.counts[action] });
    const saved = store.recordReaction(cat, { ...reaction, points: 100, day: '1900-01-01' } as StageReaction)!;
    assert.equal(saved.points, expected.points);
    assert.deepEqual(saved.counts, expected.counts);
    const files = [read(memory), read(growth)];
    assert.equal(store.recordReaction(cat, reaction), undefined);
    assert.deepEqual([read(memory), read(growth)], files);
  }
  assert.equal(read(index), before);
  assert.deepEqual(onDisk().pets[cat].days[0].counts, expected.counts);
  assert.equal(expected.points, 10);
  assert.equal(expected.counts.ball, 3);
  assert.deepEqual(onDisk().pets[cat].milestones, ['ball', 'food', 'box'].map(toy =>
    ({ day: '2026-03-02', kind: 'first', toy })));
  store.flushProgress();
  clock.now++;
  const s = open();
  assert.equal(s.recordReaction(cat, play('ball', 3)), undefined);
  assert.equal(s.recordReaction(cat, play('ball', 4))?.points, 13, 'new day bonus, same action cooldown');
  const history = open().getMemory(cat)!;
  assert.deepEqual(history.days.map(d => [d.day, d.counts.ball, d.lastPlayedAt.ball]),
    [['2026-03-03', 1, monday + 1], ['2026-03-02', 3, monday]]);
  assert.equal(toyPreference(history, clock.now).favorite, 'ball');
  assert.doesNotMatch(read(growth), /milestones|lastPlayedAt|recording|completion|1900-01-01/);
});

test('reject unknown, cloned, stowed, locked, paused and malformed completions without advancing the owner', t => {
  const { store, memory, growth } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  const clone = store.duplicatePet(cat).clonedId!;
  const entity = new PetEntity(store.loadState().pets.find(p => p.id === clone)!, 1280, 720, 400, false, 'ground');
  assert.equal(entity.life.react(entity, 'ball').completion, undefined);
  store.patchPet(clone, { clonedFrom: undefined, progress: normalizeProgress({ points: 100 }) });
  const fact = play('ball', 1);
  for (const id of [clone, 'missing', '__proto__']) assert.equal(store.recordReaction(id, fact), undefined);
  assert.equal(store.getMemory(clone), undefined);
  for (const invalid of [null, {}, { mood: 'wrong' }, { mood: 'happy', completion: null },
    play('toString' as Activity, 1), play('ball', -1), play('ball', 0), play('ball', 1.5),
    play('ball', 2), play('ball', Number.MAX_SAFE_INTEGER + 1)]) {
    assert.equal(store.recordReaction(cat, invalid as StageReaction), undefined);
  }
  store.patchPet(cat, { active: false });
  assert.equal(store.recordReaction(cat, fact), undefined);
  store.patchPet(cat, { active: true });
  store.updateSettings({ lockedClickThrough: true });
  assert.equal(store.recordReaction(cat, fact), undefined);
  store.updateSettings({ lockedClickThrough: false });
  store.beginRecovery();
  assert.equal(store.recordReaction(cat, fact), undefined);
  store.closeRecovery();
  assert.equal(fs.existsSync(growth), false);
  assert.deepEqual(store.getMemory(cat)?.days, []);
  assert.ok(store.recordReaction(cat, fact));
  assert.deepEqual(Object.keys(JSON.parse(read(growth))), [cat]);
  assert.deepEqual(Object.keys(JSON.parse(read(memory)).pets), [cat]);
  store.patchPet(cat, { progress: normalizeProgress() });
  assert.equal(store.recordReaction(cat, fact), undefined);
});

test('recording off still grows, opt-in never backfills, clearing cannot repeat first plays or a level', t => {
  const { store, open, clock, growth, memory, snapshots } = fixture(t);
  const before = read(memory);
  const old = normalizeProgress({ points: 10 });
  store.saveProgress(cat, old);
  assert.equal(store.recordReaction(cat, play('ball', 1))?.points, 14);
  assert.equal(read(memory), before);
  assert.equal(fs.existsSync(growth), false, 'opted-out growth is still batched');
  store.setMemoryOptions(cat, enabled);
  assert.equal(store.recordReaction(cat, play('ball', 2))?.points, 14);
  assert.deepEqual(store.getMemory(cat)?.milestones, []);
  assert.equal(store.recordReaction(cat, play('box', 1))?.points, 15);
  assert.deepEqual(store.getMemory(cat)?.milestones, [
    { kind: 'first', toy: 'box', day: '2026-03-02' }, { kind: 'level', level: 2, day: '2026-03-02' },
  ]);
  store.updateSettings({ groundOffset: 6 });
  const saved = read(growth);
  store.clearMemory(cat);
  assert.equal(read(growth), saved);
  assert.ok(snapshots().every(s => !s.memory.pets[cat]));
  clock.now++;
  const s = open();
  assert.equal(s.recordReaction(cat, play('box', 1)), undefined);
  assert.equal(s.recordReaction(cat, play('box', 2))?.points, 18);
  assert.deepEqual(s.getMemory(cat)?.milestones, []);
  assert.equal(s.getMemory(cat)?.days[0].counts.box, 1);
  s.setMemoryOptions(cat, { recording: false });
  const paused = read(memory);
  assert.equal(s.recordReaction(cat, play('food', 1))?.points, 19);
  assert.equal(read(memory), paused);
  s.setMemoryOptions(cat, { recording: true });
  s.recordReaction(cat, play('food', 2));
  assert.deepEqual(open().getMemory(cat)?.milestones, []);
});

for (const [previous, score, level] of [[9, 34, 3], [49, 64, 4], [70, 99, 5], [50, 100, 0]]) {
  test('old pet with ' + previous + ' catches earns only newly crossed milestones', t => {
    const { store, open } = fixture(t);
    const old = normalizeProgress({ points: score });
    old.counts.ball = previous;
    store.saveProgress(cat, old);
    store.flushProgress();
    store.setMemoryOptions(cat, enabled);
    const s = open();
    const result = s.recordReaction(cat, play('ball', previous + 1))!;
    assert.equal(result.counts.ball, previous + 1);
    assert.equal(result.points, Math.min(100, score + 4));
    assert.ok(s.recordReaction(cat, play('ball', previous + 2)));
    const history = open().getMemory(cat)!;
    assert.equal(history.days[0].counts.ball, 2);
    assert.deepEqual(history.milestones, [
      ...([9, 49].includes(previous) ? [{ day: '2026-03-02', kind: 'ball', count: previous + 1 }] : []),
      ...(level ? [{ day: '2026-03-02', kind: 'level', level }] : []),
    ]);
  });
}

test('max level retains eight hug hearts, counts, new memories and catch 50 after clearing', t => {
  const { store, open } = fixture(t);
  const old = normalizeProgress({ points: 100 });
  old.counts.ball = 48;
  store.saveProgress(cat, old);
  store.setMemoryOptions(cat, enabled);
  const entity = new PetEntity(structuredClone(store.loadState().pets[0]), 1280, 720, 400, false, 'ground');
  const particles = new ParticleSystem();
  const hearts = t.mock.method(particles, 'emitHeart', () => {});
  soundEffects.setEnabled(false);
  entity.hug(particles, 120);
  assert.equal(hearts.mock.callCount(), 8);
  for (const action of ['hug', 'food', 'ball'] as const) {
    const event = entity.life.react(entity, action);
    const saved = store.recordReaction(cat, event)!;
    assert.equal(saved.points, 100);
    assert.equal(saved.counts[action], action === 'ball' ? 49 : 1);
  }
  assert.deepEqual(store.getMemory(cat)?.milestones, [{ day: '2026-03-02', kind: 'first', toy: 'food' }]);
  store.clearMemory(cat);
  const s = open();
  assert.equal(s.recordReaction(cat, play('food', 2))?.points, 100);
  assert.equal(s.recordReaction(cat, play('ball', 50))?.counts.ball, 50);
  assert.deepEqual(s.getMemory(cat)?.milestones, [{ day: '2026-03-02', kind: 'ball', count: 50 }]);
  s.clearMemory(cat);
  assert.equal(s.recordReaction(cat, play('ball', 51))?.counts.ball, 51);
  assert.deepEqual(open().getMemory(cat)?.milestones, []);
});

test('local dates cross New Year and leap day without bucketing by UTC', () => {
  try {
    process.env.TZ = 'Asia/Shanghai';
    assert.equal(localDay(Date.UTC(2025, 11, 31, 15, 59)), '2025-12-31');
    assert.equal(localDay(Date.UTC(2025, 11, 31, 16)), '2026-01-01');
    assert.equal(localDay(new Date(2024, 2, 1).getTime(), -1), '2024-02-29');
    assert.equal(localDay(new Date(2025, 2, 1).getTime(), -1), '2025-02-28');
  } finally {
    process.env.TZ = 'America/New_York';
  }
});

test('seven distinct calendar dates span both short and long DST days', () => {
  for (const [month, start, hours] of [[2, 8, 23], [10, 1, 25]]) {
    const time = (day: number) => new Date(2026, month, start + day).getTime();
    assert.equal(time(1) - time(0), hours * 3600000);
    let memory = { ...emptyMemory(), ...enabled };
    for (let i = -1; i < 7; i++) memory = recordMemory(memory, 'hug', time(i));
    assert.deepEqual(memory.days.map(d => d.day), Array.from({ length: 7 }, (_, i) => localDay(time(6 - i))));
    const last = recordMemory(memory, 'hug', time(7) - 1);
    assert.equal(last.days.length, 7);
    assert.equal(last.days[0].counts.hug, 2);
  }
});

test('new pets start opted out, invitations depend on recording, disabling preserves history', t => {
  const { store, open, memory } = fixture(t);
  const before = read(memory);
  assert.deepEqual(store.getMemory(cat), emptyMemory());
  assert.equal(store.recordMemory(cat, 'ball'), undefined);
  assert.equal(read(memory), before);
  assert.equal(store.setMemoryOptions(cat, { invitations: true })?.invitations, false);
  store.setMemoryOptions(cat, enabled);
  store.recordMemory(cat, 'ball');
  assert.equal(store.setMemoryOptions(cat, { invitations: false })?.recording, true);
  store.recordMemory(cat, 'food');
  store.setMemoryOptions(cat, { invitations: true });
  const off = store.setMemoryOptions(cat, { recording: false })!;
  assert.equal(off.invitations, false);
  assert.equal(store.recordMemory(cat, 'ball'), undefined);
  assert.equal(off.days[0].counts.ball, 1);
  assert.equal(off.days[0].counts.food, 1);
  const reopened = open();
  assert.deepEqual(reopened.getMemory(cat), off);
  assert.equal(reopened.setMemoryOptions(cat, { recording: true })?.invitations, false);
  assert.deepEqual(reopened.getMemory(mug), emptyMemory());
});

test('seven activities persist per main ID, midnight splits 3 catches, no stale clone or mutable view', t => {
  const { store, clock, open, onDisk, index } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.setMemoryOptions(mug, { recording: true });
  const clone = store.duplicatePet(cat).clonedId!;
  const before = read(index);
  for (const key of Object.keys(activities) as Activity[]) store.recordMemory(cat, key);
  store.recordMemory(cat, 'ball');
  store.recordMemory(cat, 'ball');
  store.recordMemory(mug, 'box');
  for (const id of [clone, 'unknown']) {
    assert.equal(store.setMemoryOptions(id, enabled), undefined);
    assert.equal(store.recordMemory(id, 'ball'), undefined);
    assert.equal(store.getMemory(id), undefined);
  }
  assert.equal(read(index), before);
  assert.deepEqual(Object.keys(onDisk().pets).sort(), [cat, mug].sort());
  const s = open();
  const view = s.getMemory(cat)!;
  assert.deepEqual(view.days[0].counts, { poke: 1, pet: 1, hug: 1, throw: 1, ball: 3, food: 1, box: 1 });
  assert.deepEqual(view.days[0].lastPlayedAt, { ball: monday, food: monday, box: monday });
  view.days[0].counts.ball = 100;
  clock.now++;
  s.recordMemory(cat, 'ball');
  s.patchPet(cat, { name: '改名' });
  s.stowAllPets();
  s.restoreStowedPets();
  assert.deepEqual(open().getMemory(cat)?.days.map(d => [d.day, d.counts.ball]),
    [['2026-03-03', 1], ['2026-03-02', 3]]);
  assert.equal(open().getMemory(mug)?.days[0].counts.box, 1);
  assert.equal(open().getMemory(mug)?.days[0].counts.ball, 0);
});

test('expiry affects all pets on access and restart, gaps stay empty and clock rollback removes future days', t => {
  const { store, clock, open, onDisk, snapshots, dir } = fixture(t);
  for (const id of [cat, mug]) {
    store.setMemoryOptions(id, enabled);
    store.recordMemory(id, 'food');
  }
  store.updateSettings({ groundOffset: 5 });
  assert.equal(snapshots()[0].memory.pets[mug].days.length, 1);
  clock.now = new Date(2026, 2, 8, 23, 59).getTime();
  assert.equal(store.recordMemory(cat, 'box')?.days.length, 2);
  clock.now = new Date(2026, 2, 9).getTime();
  assert.equal(store.getMemory(cat)?.days.length, 1);
  assert.deepEqual(onDisk().pets[mug].days, []);
  assert.deepEqual(snapshots()[0].memory.pets[mug].days, []);
  assert.equal(listSnapshots(dir)[0].id, readIndex(dir).previousIndex);
  store.recordMemory(cat, 'ball');
  clock.now--;
  assert.deepEqual(store.getMemory(cat)?.days.map(d => d.day), ['2026-03-08']);
  clock.now = new Date(2026, 3, 12).getTime();
  assert.deepEqual(open().getMemory(cat)?.days, []);
  assert.deepEqual(onDisk().pets[cat].days, []);
});

test('milestones have their own 20-entry bound and no unknown fields survive disk or sharing', t => {
  const { store, open, clock, memory, index, growth, snapshots } = fixture(t);
  const progress = normalizeProgress({ points: 72 });
  store.saveProgress(cat, progress);
  store.flushProgress();
  store.setMemoryOptions(cat, enabled);
  const earned: Milestone[] = Array.from({ length: 21 }, (_, i) => ({
    kind: 'first', day: localDay(clock.now, i - 20), toy: 'box', privateField: 'discard-me',
  }));
  store.recordMemory(cat, 'box', earned);
  clock.now = new Date(2026, 4, 20).getTime();
  const reloaded = open();
  assert.deepEqual(reloaded.getMemory(cat)?.days, []);
  assert.deepEqual(reloaded.getMemory(cat)?.milestones.map(m => m.day), earned.slice(1).map(m => m.day));
  reloaded.updateSettings({ soundEnabled: false });
  assert.doesNotMatch(read(memory) + JSON.stringify(snapshots()), /discard-me|privateField/);
  const state = reloaded.loadState();
  const pet = reloaded.petDetails(cat, true)!;
  const ordinary = [state, new StudioFeed().project(reloaded), new StageFeed().initial(state),
    packPet(pet), packPet(pet, { progress: true, lines: true, original: true })];
  assert.doesNotMatch(JSON.stringify(ordinary) + read(index) + read(growth), /milestones|lastPlayedAt|recentActions|recording|invitations/);
  assert.deepEqual(state.pets.find(p => p.id === cat)?.progress, progress);
});

for (const version of ['1.3.1', '1.4.0', '1.4.2']) {
  test(version + ' upgrades once with empty memory, independent of lifetime growth', t => {
    const { dir, index, memory, growth, open, onDisk } = fixture(t);
    const raw = readIndex(dir);
    delete raw.memoryVersion;
    if (version !== '1.4.2') delete raw.schemaVersion;
    raw.savedByVersion = version;
    fs.writeFileSync(index, JSON.stringify(raw));
    fs.unlinkSync(memory);
    const progress = normalizeProgress({ points: 100 });
    progress.counts.ball = 70;
    if (version !== '1.3.1') fs.writeFileSync(growth, JSON.stringify({ [cat]: progress }));
    const s = open();
    assert.deepEqual(s.getMemory(cat), emptyMemory());
    assert.deepEqual(onDisk(), emptyMemoryFile());
    assert.equal(readIndex(dir).memoryVersion, 1);
    assert.equal(s.loadState().memoryUnavailable, undefined);
    assert.deepEqual(s.loadState().pets[0].progress, version === '1.3.1' ? undefined : progress);
    const before = [read(index), read(memory), listSnapshots(dir)];
    assert.deepEqual(open().getMemory(cat), emptyMemory());
    assert.deepEqual([read(index), read(memory), listSnapshots(dir)], before);
  });
}

test('memory initialization failure leaves the pre-upgrade index intact and can be retried', t => {
  const { dir, index, memory, open } = fixture(t);
  const raw = readIndex(dir);
  delete raw.memoryVersion;
  fs.writeFileSync(index, JSON.stringify(raw));
  fs.unlinkSync(memory);
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === memory) throw Object.assign(Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  assert.throws(() => open().loadState(), { code: 'io' });
  assert.deepEqual(readIndex(dir), raw);
  assert.equal(listSnapshots(dir).length, 1);
  fail.mock.restore();
  assert.deepEqual(open().getMemory(cat), emptyMemory());
  assert.equal(listSnapshots(dir).length, 1);
});

test('restoring an older snapshot without memory resets both switches and keeps an undo point', t => {
  const { store, dir, index, open } = fixture(t);
  store.updateSettings({ groundOffset: 3 });
  const old = listSnapshots(dir)[0].id;
  const data = JSON.parse(read(path.join(dir, old)));
  delete data.memory;
  delete data.memoryVersion;
  const bytes = JSON.stringify(data);
  const id = 'previous-' + createHash('sha256').update(bytes).digest('hex') + '.json';
  fs.writeFileSync(path.join(dir, id), bytes);
  fs.unlinkSync(path.join(dir, old));
  fs.writeFileSync(index, JSON.stringify({ ...readIndex(dir), previousIndex: id }));
  const s = open();
  s.setMemoryOptions(cat, enabled);
  const before = s.recordMemory(cat, 'box');
  assert.equal(s.beginRecovery().snapshots[0].memoryCount, undefined);
  s.recover('restore', id);
  assert.deepEqual(open().getMemory(cat), emptyMemory());
  s.recover('restore', s.beginRecovery().snapshots[0].id);
  assert.deepEqual(open().getMemory(cat), before);
});

test('full recovery restores settings, growth and only in-window days, preserving the pre-restore facts', t => {
  const { store, clock, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.recordMemory(cat, 'ball');
  clock.now++;
  store.recordMemory(cat, 'box');
  store.saveProgress(cat, normalizeProgress({ points: 19 }));
  store.updateSettings({ groundOffset: 5 });
  store.recordMemory(cat, 'food');
  store.setMemoryOptions(cat, { recording: false });
  store.saveProgress(cat, normalizeProgress({ points: 21 }));
  clock.now = new Date(2026, 2, 9).getTime();
  const point = store.beginRecovery().snapshots[0];
  assert.equal(point.memoryCount, 1);
  assert.equal(store.recordMemory(cat, 'food'), undefined);
  assert.throws(() => store.setMemoryOptions(cat, enabled), { code: 'paused' });
  const result = store.recover('restore', point.id);
  assert.equal(result.pets[0].progress?.points, 19);
  assert.equal(result.settings.groundOffset, 0);
  const memory = open().getMemory(cat)!;
  assert.equal(memory.invitations, true);
  assert.deepEqual(memory.days.map(d => [d.day, d.counts.box, d.counts.food]), [['2026-03-03', 1, 0]]);
  store.recover('restore', store.beginRecovery().snapshots[0].id);
  assert.equal(store.getMemory(cat)?.recording, false);
  assert.equal(store.getMemory(cat)?.days[0].counts.food, 1);
  assert.equal(store.loadState().pets[0].progress?.points, 21);
});

for (const failure of ['missing', 'truncated', 'invalid calendar date', 'negative count', 'duplicate date']) {
  test(failure + ' is isolated and memory-only repair never rewrites growth or the wardrobe', t => {
    const { store, dir, open, memory, growth, index, onDisk } = fixture(t);
    store.setMemoryOptions(cat, enabled);
    const expected = store.recordMemory(cat, 'food');
    store.saveProgress(cat, normalizeProgress({ points: 55 }));
    store.flushProgress();
    store.updateSettings({ groundOffset: 2 });
    const bad = onDisk(), days = bad.pets[cat].days;
    if (failure === 'missing') fs.unlinkSync(memory);
    else {
      if (failure === 'invalid calendar date') days[0].day = '2026-02-29';
      if (failure === 'negative count') days[0].counts.ball = -1;
      if (failure === 'duplicate date') days.push(days[0]);
      fs.writeFileSync(memory, failure === 'truncated' ? '{' : JSON.stringify(bad));
    }
    const prior = fs.existsSync(memory) ? read(memory) : undefined;
    const s = open();
    assert.ok(s.loadState().memoryUnavailable);
    assert.equal(s.getMemory(cat), undefined);
    assert.equal(s.recordMemory(cat, 'box'), undefined);
    assert.throws(() => s.deletePet(cat), { code: 'invalid-memory' });
    s.patchPet(cat, { name: '新名字' });
    s.saveProgress(cat, normalizeProgress({ points: 60 }));
    const info = s.beginRecovery();
    assert.ok(info.memoryUnavailable);
    assert.throws(() => s.recover('reset-memory'), { code: 'invalid-snapshot' });
    const before = [read(index), read(growth)];
    assert.equal(fs.existsSync(memory) ? read(memory) : undefined, prior);
    const state = s.recover('memory', info.snapshots[0].id);
    assert.equal(state.memoryUnavailable, undefined);
    assert.equal(state.pets[0].name, '新名字');
    assert.equal(state.pets[0].progress?.points, 60);
    assert.deepEqual([read(index), read(growth)], before);
    assert.deepEqual(open().getMemory(cat), expected);
    const quarantined = fs.readdirSync(dir).filter(n => n.startsWith('damaged-memory-'));
    if (prior) assert.equal(read(path.join(dir, quarantined[0])), prior);
    else assert.deepEqual(quarantined, []);
    s.beginRecovery();
    s.clearRecovery();
    assert.ok(!fs.readdirSync(dir).some(n => n.startsWith('damaged-memory-')));
    assert.deepEqual(open().getMemory(cat), expected);
  });
}

test('a newer memory version is never overwritten by migration or full recovery', t => {
  const { store, open, memory, index } = fixture(t);
  store.updateSettings({ groundOffset: 5 });
  fs.writeFileSync(memory, '{"schemaVersion":2,"pets":{}}');
  const before = [read(memory), read(index)];
  const s = open();
  assert.throws(() => s.loadState(), { code: 'newer-version' });
  const info = s.beginRecovery();
  assert.equal(info.snapshots[0].canRestore, false);
  assert.throws(() => s.recover('restore', info.snapshots[0].id), { code: 'invalid-snapshot' });
  assert.deepEqual([read(memory), read(index)], before);
});

test('no usable memory backup requires explicit reset, preserving the damaged original and wardrobe', t => {
  const { open, dir, index, memory } = fixture(t);
  const before = read(index);
  fs.writeFileSync(memory, '{');
  const s = open();
  assert.equal(s.loadState().memoryUnavailable, true);
  assert.equal(s.beginRecovery().snapshots.length, 0);
  assert.throws(() => s.recover('memory'), { code: 'invalid-snapshot' });
  assert.equal(read(memory), '{');
  assert.equal(s.recover('reset-memory').memoryUnavailable, undefined);
  assert.equal(read(index), before);
  assert.deepEqual(open().getMemory(cat), emptyMemory());
  const saved = fs.readdirSync(dir).find(name => name.startsWith('damaged-memory-'));
  assert.ok(saved);
  assert.equal(read(path.join(dir, saved)), '{');
  s.deletePet(cat);
  assert.equal(open().getMemory(cat), undefined);
});

test('another writer cannot be overwritten by a stale event, deletion or rollback', t => {
  const { store, open, memory, index } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.updateSettings({ groundOffset: 5 });
  const newer = open();
  newer.recordMemory(cat, 'box');
  const before = [read(memory), read(index)];
  assert.throws(() => store.recordMemory(cat, 'ball'), { code: 'changed' });
  assert.throws(() => store.deletePet(cat), { code: 'changed' });
  assert.throws(() => store.recover('restore', store.beginRecovery().snapshots[0].id), { code: 'changed' });
  assert.deepEqual([read(memory), read(index)], before);
});

test('failed memory publication leaves prior counters in memory and on disk; retry counts exactly once', t => {
  const { store, memory, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  const before = store.recordMemory(cat, 'ball');
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === memory) throw Object.assign(Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  assert.throws(() => store.recordMemory(cat, 'ball'), { code: 'ENOSPC' });
  assert.deepEqual(store.getMemory(cat), before);
  assert.deepEqual(open().getMemory(cat), before);
  fail.mock.restore();
  assert.equal(store.recordMemory(cat, 'ball')?.days[0].counts.ball, 2);
});

test('a failed growth rename refuses the play, then one retry publishes it without a stale intent', t => {
  const { store, dir, growth, memory, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  const old = read(memory);
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === growth) throw Object.assign(Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  assert.equal(store.recordReaction(cat, play('ball', 1)), undefined);
  assert.equal(store.loadState().pets[0].progress, undefined);
  assert.equal(read(memory), old);
  assert.equal(fs.existsSync(path.join(dir, 'pending-interaction.json')), false);
  fail.mock.restore();
  assert.equal(store.recordReaction(cat, play('ball', 1))?.counts.ball, 1);
  assert.equal(open().getMemory(cat)?.days[0].counts.ball, 1);
});

test('a delayed memory rename is completed before a snapshot and cannot resurrect a cleared play', t => {
  const { store, dir, growth, memory, snapshots, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  const rename = fs.renameSync;
  const fail = t.mock.method(fs, 'renameSync', (from: string, to: string) => {
    if (to === memory) throw Object.assign(Error(), { code: 'ENOSPC' });
    rename(from, to);
  });
  assert.equal(store.recordReaction(cat, play('food', 1))?.counts.food, 1);
  const pending = path.join(dir, 'pending-interaction.json');
  assert.equal(JSON.parse(read(growth))[cat].counts.food, 1);
  assert.doesNotMatch(read(pending), /points|mood|imageDataUrl|settings|customLines|apiKey/);
  assert.equal(store.recordReaction(cat, play('food', 1)), undefined);
  assert.throws(() => store.updateSettings({ groundOffset: 30 }), { code: 'ENOSPC' });
  fail.mock.restore();
  store.updateSettings({ groundOffset: 30 });
  assert.equal(snapshots()[0].memory.pets[cat].days[0].counts.food, 1);
  assert.equal(fs.existsSync(pending), false);
  store.clearMemory(cat);
  const s = open();
  assert.deepEqual(s.getMemory(cat)?.days, []);
  assert.equal(s.recordReaction(cat, play('food', 2))?.counts.food, 2);
  assert.deepEqual(s.getMemory(cat)?.milestones, []);
});

test('growth-only recovery cannot date a second copy of an existing milestone', t => {
  const { store, open, growth, clock } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.saveProgress(cat, normalizeProgress({ points: 14 }));
  store.flushProgress();
  store.updateSettings({ groundOffset: 1 });
  store.recordReaction(cat, play('box', 1));
  const earned = store.getMemory(cat)?.milestones;
  assert.equal(earned?.length, 2);
  fs.writeFileSync(growth, '{');
  const s = open();
  assert.equal(s.recordReaction(cat, play('box', 1)), undefined);
  assert.equal(read(growth), '{');
  s.recover('growth', s.beginRecovery().snapshots[0].id);
  clock.now++;
  assert.equal(s.recordReaction(cat, play('box', 1))?.counts.box, 1);
  assert.deepEqual(s.getMemory(cat)?.milestones, earned);
});

for (const action of ['clear', 'delete']) {
  test(action + ' erases only the target history in live data and both local generations, even after restore', t => {
    const { store, dir, open, onDisk, snapshots } = fixture(t);
    const progress = normalizeProgress({ points: 81 });
    progress.counts.ball = 49;
    store.saveProgress(cat, progress);
    store.flushProgress();
    store.setMemoryOptions(cat, enabled);
    store.setMemoryOptions(mug, enabled);
    const other = store.recordMemory(mug, 'food');
    store.recordMemory(cat, 'box', [{ kind: 'first', toy: 'box', day: localDay(monday) }]);
    const clone = store.duplicatePet(cat).clonedId!;
    store.deletePet(clone);
    assert.equal(store.getMemory(cat)?.milestones.length, 1);
    store.updateSettings({ groundOffset: 2 });
    assert.ok(snapshots().every(s => s.memory.pets[cat].days.length === 1));
    if (action === 'delete') {
      store.deletePet(cat);
      assert.equal(open().getMemory(cat), undefined);
      assert.ok(!Object.hasOwn(onDisk().pets, cat));
    } else {
      store.clearMemory(cat);
      assert.deepEqual(open().getMemory(cat), { ...emptyMemory(), ...enabled });
      assert.deepEqual(open().loadState().pets[0].progress, progress);
    }
    assert.equal(snapshots().length, 2);
    assert.equal(readIndex(dir).forgetMemoryOf, undefined);
    assert.ok(listSnapshots(dir).some(p => p.id === readIndex(dir).previousIndex));
    for (const s of snapshots()) {
      assert.ok(!Object.hasOwn(s.memory.pets, cat));
      assert.deepEqual(s.memory.pets[mug], other);
    }
    assert.deepEqual(open().getMemory(mug), other);
    store.recover('restore', store.beginRecovery().snapshots[0].id);
    assert.deepEqual(store.getMemory(cat), emptyMemory());
    assert.deepEqual(store.getMemory(mug), other);
    assert.deepEqual(store.loadState().pets.find(p => p.id === cat)?.progress, progress);
  });
}

// Terminate a disposable writer without finally blocks at specific durable
// boundaries. The parent then opens the real directory with a fresh store.
function interrupt(root: string, point: string): never {
  Date.now = () => monday;
  const s = new PetStore(paths(root));
  s.loadState();
  const rename = fs.renameSync, unlink = fs.unlinkSync;
  fs.renameSync = (from, to) => {
    const name = path.basename(String(to));
    const memory = name === 'memory.json';
    if (memory && point === 'before-memory') process.exit(77);
    rename(from, to);
    if (point === 'play-' + name || point === 'shared-' + name) process.exit(77);
    if (memory && point === 'after-memory') process.exit(77);
    if (point === 'after-delete-index' && path.basename(String(to)) === 'state.json') process.exit(77);
  };
  fs.unlinkSync = file => {
    if (point === 'before-retiring-snapshot' && path.basename(String(file)).startsWith('previous-')) process.exit(77);
    unlink(file);
  };
  if (point.startsWith('play-')) s.recordReaction(cat, play('ball', 50));
  else if (point.startsWith('shared-')) s.recordCatch(cat, mug, play('ball', 50));
  else if (point === 'after-delete-index') s.deletePet(cat);
  else if (point === 'before-retiring-snapshot') s.clearMemory(cat);
  else s.recover('restore', s.beginRecovery().snapshots[0].id);
  process.exit(78);
}

if (process.argv[2] === '--interrupt') interrupt(process.argv[3], process.argv[4]);

test('a pending completion from before action ordering still recovers exactly once', t => {
  const { store, root, dir, open } = fixture(t);
  const old = normalizeProgress({ points: 99 });
  old.counts.ball = 49;
  store.saveProgress(cat, old);
  store.flushProgress();
  store.setMemoryOptions(cat, enabled);
  const child = spawnSync(process.execPath, [__filename, '--interrupt', root, 'play-progress.json'], { timeout: 10000 });
  assert.equal(child.status, 77);
  const file = path.join(dir, 'pending-interaction.json');
  const pending = JSON.parse(read(file));
  delete pending.memory.pets[cat].days[0].recentActions;
  pending.target = createHash('sha256').update(JSON.stringify(pending.memory)).digest('hex');
  fs.writeFileSync(file, JSON.stringify(pending));
  const recovered = open();
  assert.equal(recovered.getMemory(cat)?.days[0].counts.ball, 1);
  assert.equal(recovered.loadState().pets[0].progress?.counts.ball, 50);
  assert.equal(fs.existsSync(file), false);
  assert.equal(recovered.recordReaction(cat, play('ball', 50)), undefined);
  assert.equal(recovered.recordReaction(cat, play('hug', 1))?.counts.hug, 1);
  assert.deepEqual(memoryView(open().getMemory(cat)!, monday).recent.map(f => f.text), ['抱抱 1 次', '接球 1 次']);
});

for (const file of ['pending-interaction.json', 'progress.json', 'memory.json']) {
  test('restart after terminating real completion at ' + file + ' has one consistent growth and memory pair', t => {
    const { store, root, dir, open, clock } = fixture(t);
    const old = normalizeProgress({ points: 99 });
    old.counts.ball = 49;
    store.saveProgress(cat, old);
    store.flushProgress();
    store.setMemoryOptions(cat, enabled);
    const child = spawnSync(process.execPath, [__filename, '--interrupt', root, 'shared-' + file], { timeout: 10000 });
    assert.equal(child.status, 77);
    clock.now++;
    const s = open();
    const accepted = file !== 'pending-interaction.json';
    assert.equal(s.loadState().pets[0].progress?.counts.ball, accepted ? 50 : 49);
    assert.deepEqual(s.partnerCounts(cat), accepted ? [[mug, 1]] : []);
    assert.equal(s.getMemory(cat)?.days.length, accepted ? 1 : 0);
    assert.equal(fs.existsSync(path.join(dir, 'pending-interaction.json')), false);
    assert.equal(!!s.recordCatch(cat, mug, play('ball', 50)), !accepted);
    assert.deepEqual(open().partnerCounts(mug), [[cat, 1]]);
    const day = accepted ? '2026-03-02' : '2026-03-03';
    const history = open().getMemory(cat)!;
    assert.deepEqual(history.days.map(d => [d.day, d.counts.ball]), [[day, 1]]);
    assert.deepEqual(history.milestones, [{ kind: 'ball', count: 50, day }, { kind: 'level', level: 5, day }]);
    assert.equal(open().loadState().pets[0].progress?.points, 100);
  });
}

for (const point of ['before-memory', 'after-memory', 'after-delete-index', 'before-retiring-snapshot']) {
  test('restart after abrupt exit at ' + point + ' completes the chosen operation', t => {
    const { store, root, dir, open, snapshots } = fixture(t);
    if (point === 'after-delete-index') store.recordCatch(cat, mug, play('ball', 1));
    store.setMemoryOptions(cat, enabled);
    store.setMemoryOptions(mug, enabled);
    const other = store.recordMemory(mug, 'food');
    const before = store.recordMemory(cat, 'box');
    store.saveProgress(cat, normalizeProgress({ points: 20 }));
    store.updateSettings({ groundOffset: 3 });
    const after = store.recordMemory(cat, 'hug');
    store.saveProgress(cat, normalizeProgress({ points: 25 }));
    store.flushProgress();
    const child = spawnSync(process.execPath, [__filename, '--interrupt', root, point], { timeout: 10000 });
    assert.equal(child.status, 77, 'child did not reach ' + point);
    const s = open();
    if (point.endsWith('-memory')) {
      assert.ok(readIndex(dir).restoreFrom);
      assert.deepEqual(s.getMemory(cat), before);
      assert.equal(s.loadState().pets[0].progress?.points, 20);
      assert.equal(readIndex(dir).restoreFrom, undefined);
      s.recover('restore', s.beginRecovery().snapshots[0].id);
      assert.deepEqual(s.getMemory(cat), after);
      assert.equal(s.loadState().pets[0].progress?.points, 25);
    } else {
      assert.equal(readIndex(dir).forgetMemoryOf, cat);
      assert.deepEqual(s.getMemory(cat), point === 'after-delete-index' ? undefined : { ...emptyMemory(), ...enabled });
      assert.equal(readIndex(dir).forgetMemoryOf, undefined);
      assert.ok(snapshots().every(p => !Object.hasOwn(p.memory.pets, cat)));
      if (point === 'after-delete-index') {
        assert.deepEqual(s.partnerCounts(mug), []);
        assert.ok(snapshots().every(p => !p.memory.partnerships));
      }
      assert.equal(fs.readdirSync(dir).filter(n => n.startsWith('previous-')).length, snapshots().length);
    }
    assert.deepEqual(s.getMemory(mug), other);
  });
}
