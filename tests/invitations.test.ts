import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { PetStore } from '../electron/petStore';
import { traits, type Personality } from '../src/shared/companion';
import { invitationText, type InvitationResult, type PlayInvitation } from '../src/shared/invitations';
import { localDay, type Toy } from '../src/shared/memory';
import { PetEntity } from '../src/stage/PetEntity';
import { ParticleSystem } from '../src/stage/ParticleSystem';
import { StageInvitations, inviteGesture } from '../src/stage/StageInvitations';
import { ToyManager, toyPlacement } from '../src/stage/ToyManager';
import { memoryView } from '../src/studio/memoryView';

process.env.TZ = 'America/New_York';
const monday = new Date(2026, 2, 2, 15).getTime();
const tuesday = new Date(2026, 2, 3, 9).getTime();
const cat = 'starter-orange-cat', mug = 'starter-cozy-mug';
const enabled = { recording: true, invitations: true };

function fixture(t: TestContext) {
  const root = fs.mkdtempSync(path.resolve('build', 'invitations-test-'));
  t.after(() => fs.rmSync(root, { recursive: true, force: true }));
  const file = path.join(root, 'anypet-data', 'invitation-day.json');
  const clock = { wall: monday, tick: 0 };
  t.mock.method(Date, 'now', () => clock.wall);
  const open = () => new PetStore({ userData: root, appData: root, version: '1.5.0' }, undefined, () => clock.tick);
  const store = open();
  store.loadState();
  const add = (id: string, toy: Toy, times = 1) => {
    for (let i = 0; i < times; i++) {
      clock.wall++;
      const count = (store.loadState().pets.find(p => p.id === id)?.progress?.counts[toy] ?? 0) + 1;
      assert.equal(store.recordReaction(id, { mood: 'happy', completion: { action: toy, count } })?.counts[toy], count);
    }
  };
  const ready = () => { clock.wall = tuesday; clock.tick = 90_000; };
  return { store, clock, file, open, add, ready };
}

function offer(result: InvitationResult) {
  assert.ok(result && 'petId' in result, 'expected an invitation');
  return result;
}

test('90 seconds of uptime, one refusal across pets, stow, restart and restoring an older snapshot', t => {
  const { store, open, clock, file, add } = fixture(t);
  for (const id of [cat, mug]) store.setMemoryOptions(id, enabled);
  add(mug, 'food');
  add(cat, 'ball', 3);
  store.updateSettings({ soundEnabled: false });
  clock.wall = tuesday;
  clock.tick = 89_999;
  const ids = [mug, cat];
  assert.deepEqual(store.invitations.request(ids), { retryMs: 1 });
  assert.ok(!fs.existsSync(file));
  clock.tick++;
  const first = offer(store.invitations.request(ids));
  assert.deepEqual(first, { petId: cat, day: '2026-03-03', toy: 'ball', count: 3, expiresAt: tuesday + 8000 });
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), { schemaVersion: 1, day: first.day });
  assert.equal(store.invitations.request(ids), null, 'concurrent request');
  assert.equal(store.invitations.answer(cat, first.day, false), false);
  assert.equal(store.invitations.answer(cat, first.day, true), false);
  store.patchPet(cat, { active: false });
  assert.equal(store.invitations.request([mug]), null);
  store.restoreStowedPets();
  for (let i = 0; i < 2; i++) {
    store.stowAllPets();
    store.restoreStowedPets();
    assert.equal(store.invitations.request(ids), null);
  }
  const restarted = open();
  clock.tick += 90_000;
  assert.equal(restarted.invitations.request(ids), null);
  const point = restarted.beginRecovery().snapshots[0];
  restarted.recover('restore', point.id);
  restarted.restoreStowedPets();
  const afterRestore = open();
  clock.tick += 90_000;
  assert.ok(afterRestore.getMemory(mug)?.invitations);
  assert.equal(afterRestore.invitations.request(ids), null);
  clock.wall = new Date(2026, 2, 4, 9).getTime();
  assert.equal(afterRestore.invitations.request(ids), null, 'no Tuesday game, no Wednesday claim');
});

test('pet order uses the last game, toy order uses frequency then last completion, independent of preference', t => {
  const { store, add, ready } = fixture(t);
  for (const id of [cat, mug]) store.setMemoryOptions(id, enabled);
  add(mug, 'box', 2);
  add(mug, 'food', 2);
  add(cat, 'ball', 5);
  add(mug, 'ball');
  ready();
  const result = offer(store.invitations.request([cat, mug]));
  assert.equal(result.petId, mug);
  assert.equal(result.toy, 'food');
  assert.equal(result.count, 2);
  assert.equal(store.invitations.answer(cat, result.day, true), false);
  assert.equal(store.invitations.answer(mug, '2026-03-02', true), false);
  assert.equal(store.invitations.answer(mug, result.day, true), true);
  assert.equal(store.invitations.answer(mug, result.day, true), false);
  assert.equal(store.getMemory(mug)?.days.length, 1, 'acceptance is not completion');
});

test('two toys completed in the same clock tick use the last actual completion after restart', t => {
  const { store, open, clock } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  for (const action of ['ball', 'box'] as const) {
    assert.ok(store.recordReaction(cat, { mood: 'happy', completion: { action, count: 1 } }));
  }
  clock.wall = tuesday;
  const restarted = open();
  clock.tick += 90_000;
  assert.equal(memoryView(restarted.getMemory(cat)!, clock.wall).recent[0].toy, 'box');
  assert.equal(offer(restarted.invitations.request([cat])).toy, 'box');
});

test('a legacy week without recentActions keeps toy order, daily limit and dates across midnight', t => {
  const { store, open, file, clock, add } = fixture(t);
  for (const id of [cat, mug]) store.setMemoryOptions(id, enabled);
  add(mug, 'food');
  add(cat, 'ball', 3);
  add(cat, 'box');
  const pathToMemory = path.join(path.dirname(file), 'memory.json');
  const legacy = JSON.parse(fs.readFileSync(pathToMemory, 'utf8'));
  for (const id of [cat, mug]) delete legacy.pets[id].days[0].recentActions;
  fs.writeFileSync(pathToMemory, JSON.stringify(legacy));
  clock.wall = new Date(2026, 2, 3, 23, 59, 59).getTime();
  const s = open();
  clock.tick += 90_000;
  const ids = [cat, mug];
  const summary = memoryView(s.getMemory(cat)!, clock.wall);
  assert.deepEqual(summary.recent.map(f => f.toy), ['box', 'ball']);
  assert.equal(summary.preference.favorite, undefined);
  assert.equal(s.getMemory(cat)!.days[0].recentActions, undefined);
  const old = offer(s.invitations.request(ids));
  assert.deepEqual([old.petId, old.toy, old.count], [cat, 'ball', 3]);
  assert.ok(s.recordReaction(mug, { mood: 'happy', completion: { action: 'box', count: 1 } }));
  clock.wall += 1000;
  clock.tick += 1000;
  assert.equal(s.invitations.answer(cat, old.day, true), false, 'old offer has time left but the day changed');
  const next = offer(s.invitations.request(ids));
  assert.deepEqual([next.day, next.petId, next.toy, next.count], ['2026-03-04', mug, 'box', 1]);
  assert.equal(s.invitations.answer(cat, old.day, false), false);
  assert.equal(s.invitations.answer(mug, next.day, false), false);
  assert.equal(s.invitations.request(ids), null);
  const reopened = open();
  clock.tick += 90_000;
  assert.equal(reopened.invitations.request(ids), null);
  assert.deepEqual(reopened.getMemory(mug)!.days.map(d => d.recentActions), [['box'], undefined]);
  assert.deepEqual(reopened.getMemory(cat), s.getMemory(cat));
});

test('no invitation from a clone, stowed or missing sprite, non-toy, disabled option, or stale day', t => {
  const { store, add, ready, clock, file } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  store.setMemoryOptions(mug, { recording: true });
  store.recordMemory(cat, 'poke');
  add(mug, 'box');
  const clone = store.duplicatePet(mug).clonedId!;
  ready();
  assert.equal(store.invitations.request([cat, mug, clone]), null);
  store.setMemoryOptions(mug, { invitations: true });
  assert.deepEqual(store.invitations.request([cat, clone]), { retryMs: 1000 });
  store.patchPet(mug, { active: false });
  assert.equal(store.invitations.request([mug, clone]), null);
  store.patchPet(mug, { active: true });
  const pet = store.loadState().pets.find(p => p.id === mug)!;
  const image = pet.imageDataUrl;
  pet.imageDataUrl = '';
  assert.equal(store.invitations.request([mug]), null);
  pet.imageDataUrl = image;
  clock.wall = new Date(2026, 2, 4).getTime();
  assert.equal(store.invitations.request([cat, mug]), null);
  assert.ok(!fs.existsSync(file));
});

test('settings, recovery, busy pets and bad stage input do not spend the daily allowance', t => {
  const { store, add, ready, file } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  add(cat, 'ball');
  ready();
  for (const ids of [null, {}, cat, [], [cat, 123]]) assert.equal(store.invitations.request(ids), null);
  for (const settings of [{ lockedClickThrough: true }, { autonomousEnabled: false }, { bubblesEnabled: false }]) {
    store.updateSettings(settings);
    assert.equal(store.invitations.request([cat]), null);
    store.updateSettings({ lockedClickThrough: false, autonomousEnabled: true, bubblesEnabled: true });
  }
  store.beginRecovery();
  assert.deepEqual(store.invitations.request([cat]), { retryMs: 1000 });
  store.closeRecovery();
  assert.ok(!fs.existsSync(file));
  offer(store.invitations.request([cat]));
});

for (const reason of ['recording', 'invitations', 'erase', 'recovery', 'mode', 'lock', 'stow', 'delete'] as const) {
  test('withdraw and reject a stale click after ' + reason, t => {
    const { store, add, ready } = fixture(t);
    store.setMemoryOptions(cat, enabled);
    add(cat, 'ball');
    ready();
    let withdrawals = 0;
    const shown = offer(store.invitations.request([cat], () => withdrawals++));
    switch (reason) {
      case 'recording': case 'invitations':
        store.setMemoryOptions(cat, { [reason]: false });
        store.setMemoryOptions(cat, enabled);
        break;
      case 'erase': store.clearMemory(cat); break;
      case 'recovery': store.beginRecovery(); store.closeRecovery(); break;
      case 'mode': store.updateSettings({ movementMode: 'ground' }); break;
      case 'lock': store.updateSettings({ lockedClickThrough: true }); break;
      case 'stow': store.stowAllPets(); store.restoreStowedPets(); break;
      case 'delete': store.deletePet(cat); break;
    }
    assert.equal(withdrawals, 1);
    assert.equal(store.invitations.answer(cat, shown.day, true), false);
    assert.equal(store.invitations.request([cat]), null);
  });
}

test('DST spring and fall use yesterday by calendar and rollback cannot re-open a spent day', t => {
  const { store, add, clock, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  clock.tick = 90_000;
  for (const [month, day] of [[2, 8], [10, 1]]) {
    clock.wall = new Date(2026, month, day - 1, 15).getTime();
    add(cat, 'food');
    clock.wall = new Date(2026, month, day, 12).getTime();
    add(cat, 'box');
    clock.wall = new Date(2026, month, day + 1, 0, 1).getTime();
    const shown = offer(store.invitations.request([cat]));
    assert.equal(shown.toy, 'box');
    clock.tick += 8000;
    assert.equal(store.invitations.answer(cat, shown.day, true), false);
  }
  clock.wall = new Date(2026, 10, 1, 12).getTime();
  const restarted = open();
  clock.tick += 90_000;
  assert.equal(restarted.getMemory(cat)?.days[1].counts.food, 1, 'yesterday would qualify after rollback');
  assert.equal(restarted.invitations.request([cat]), null);
});

test('closing the renderer during withdrawal cannot interrupt a committed erasure', t => {
  const { store, add, ready, open } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  add(cat, 'ball');
  ready();
  offer(store.invitations.request([cat], () => { throw Error('closed window'); }));
  store.clearMemory(cat);
  assert.deepEqual(open().getMemory(cat)?.days, []);
  assert.equal(store.invitations.answer(cat, localDay(tuesday), true), false);
});

test('write failure, unreadable or future daily marker fails closed, leaving the original intact', t => {
  const { store, clock, add, ready, file } = fixture(t);
  store.setMemoryOptions(cat, enabled);
  add(cat, 'food');
  ready();
  for (const data of ['{', '{"schemaVersion":1,"day":"2026-02-30"}', '{"schemaVersion":2,"day":"2026-01-01"}',
    '{"schemaVersion":1,"day":"2026-03-04"}']) {
    fs.writeFileSync(file, data);
    assert.equal(store.invitations.request([cat]), null);
    assert.equal(fs.readFileSync(file, 'utf8'), data);
  }
  clock.wall = new Date(2026, 2, 4, 10).getTime();
  add(cat, 'food');
  clock.wall = new Date(2026, 2, 5, 10).getTime();
  const rename = fs.renameSync;
  const hook = t.mock.method(fs, 'renameSync', (from: fs.PathLike, to: fs.PathLike) => {
    if (to === file) throw Error('disk full');
    rename(from, to);
  });
  assert.equal(store.invitations.request([cat]), null);
  hook.mock.restore();
  assert.equal(JSON.parse(fs.readFileSync(file, 'utf8')).day, '2026-03-04');
  const shown = offer(store.invitations.request([cat]));
  clock.wall += 8000;
  assert.equal(store.invitations.answer(cat, shown.day, true), false);
});

test('six personalities share facts for all toys, animate only the inviter and never simulate a completion', t => {
  const { store } = fixture(t);
  const profile = store.loadState().pets[0];
  const particles = new ParticleSystem();
  for (const toy of ['ball', 'food', 'box'] as const) {
    const lines = new Set<string>();
    for (const trait of Object.keys(traits) as Personality[]) {
      const text = invitationText({ petId: cat, day: localDay(tuesday), toy, count: 3, expiresAt: tuesday + 8000 }, trait);
      assert.ok(text.startsWith({ ball: '昨天我接住了 3 个球。', food: '昨天你喂了我 3 次。', box: '昨天我躲进纸箱 3 次。' }[toy]));
      assert.doesNotMatch(text, /最常|偏爱|最爱/);
      lines.add(text);
      const pet = new PetEntity({ ...profile, personality: trait }, 1280, 720, 400, false);
      const before = pet.life.progress;
      const size = { width: 150, height: 140 };
      const spot = toyPlacement(toy, pet, size, 1280, 720, 'ground');
      pet.reserved = true;
      inviteGesture(pet, 900, spot.x, spot.y);
      if (trait === 'lazy') assert.ok(pet.toPose().scaleY < 1);
      if (trait === 'proud') assert.equal(pet.facing, -1);
      if (trait === 'playful') assert.equal(pet.state, 'petted');
      if (trait === 'timid') assert.equal(pet.toPose().scaleY, 1);
      for (let i = 0; i < 60; i++) pet.update(1 / 60, 0, 0, particles, size.width, size.height);
      if (trait === 'clingy') assert.ok(pet.x > 400 && pet.x < 900);
      else assert.equal(pet.x, 400);
      if (trait === 'curious') assert.ok(pet.toPose().eyeLookX > 0);
      assert.equal(pet.life.progress, before);
      assert.equal(pet.reserved, true);
      const manager = new ToyManager();
      manager.place(toy, pet, size, 1280, 720, 'ground');
      if (trait === 'curious') assert.deepEqual([manager.current?.x, manager.current?.y], [spot.x, spot.y]);
    }
    assert.equal(lines.size, 6);
  }
});

const settle = () => new Promise<void>(resolve => setImmediate(resolve));

function stageFixture(t: TestContext, toy: Toy = 'ball') {
  const { store, clock, ready, add } = fixture(t);
  const settings = store.loadState().settings;
  const [owner, other] = store.loadState().pets.map(p => new PetEntity(p, 1280, 720, 400, false));
  const pets = new Map([[cat, owner], [mug, other]]);
  store.setMemoryOptions(cat, enabled);
  add(cat, toy, 3);
  ready();
  const flags = { toy: false, drag: false, menu: false, reminder: false, busy: false };
  const shown: PlayInvitation[] = [], plays: [string, Toy][] = [];
  let hidden = 0, requests = 0, answers = 0;
  const stage = new StageInvitations({
    pets, settings: () => settings,
    blocked: () => flags.toy || flags.drag || flags.menu || flags.reminder,
    busy: id => id === cat && flags.busy,
    bridge: {
      async requestInvitation(ids) {
        requests++;
        return store.invitations.request(ids);
      },
      async answerInvitation(id, day, accept) {
        answers++;
        return store.invitations.answer(id, day, accept);
      },
    },
    show: (_, result) => shown.push(result),
    hide: () => { hidden++; },
    play: (id, toy) => plays.push([id, toy]),
  });
  let frame = 0;
  t.mock.method(performance, 'now', () => frame);
  const tick = async () => { stage.tick(frame += 1001); await settle(); };
  return { stage, clock, store, owner, other, pets, settings, flags, shown, plays, tick,
    events: () => ({ hidden, requests, answers }) };
}

test('stage waits for idle without preempting another pet or toy, then expires silently at 8 s', async t => {
  const { owner, other, flags, shown, plays, settings, tick, events, clock } = stageFixture(t);
  for (const key of ['drag', 'menu', 'toy', 'reminder'] as const) {
    flags[key] = true;
    await tick();
    flags[key] = false;
  }
  settings.bubblesEnabled = false;
  await tick();
  settings.bubblesEnabled = true;
  assert.equal(events().requests, 0);
  for (const state of ['sleep', 'walk', 'dragged', 'falling', 'nuzzle', 'knocked'] as const) {
    owner.state = state;
    await tick();
  }
  owner.rest();
  flags.busy = true;
  await tick();
  flags.busy = false;
  assert.equal(shown.length, 0);
  await tick();
  assert.equal(shown.length, 1);
  assert.ok(owner.reserved && !other.reserved);
  clock.wall += 7999;
  await tick();
  assert.equal(events().hidden, 0);
  clock.wall++;
  await tick();
  assert.equal(events().hidden, 1);
  assert.ok(!owner.reserved);
  await tick();
  assert.equal(shown.length, 1);
  assert.deepEqual(plays, []);
});

for (const toy of ['ball', 'food', 'box'] as const) {
  test('repeated acceptance starts exactly one ' + toy + ' game without incrementing counts', async t => {
    const { stage, shown, plays, store, events, owner } = stageFixture(t, toy);
    stage.tick(0);
    stage.tick(2000);
    await settle();
    assert.equal(events().requests, 1);
    await Promise.all([stage.respond(shown[0], true), stage.respond(shown[0], true)]);
    assert.deepEqual(plays, [[cat, toy]]);
    assert.equal(events().answers, 1);
    assert.ok(!owner.reserved);
    assert.equal(store.getMemory(cat)?.days.length, 1);
    assert.equal(store.loadState().pets[0].progress?.counts[toy], 3);
  });
}

test('a late empty reply must not suppress an opt-in broadcast for the rest of the day', async t => {
  const { stage, store, shown, tick, events } = stageFixture(t);
  store.setMemoryOptions(cat, { invitations: false });
  stage.tick(0);
  store.setMemoryOptions(cat, enabled);
  stage.refresh();
  await settle();
  await tick();
  assert.equal(shown.length, 1);
  assert.equal(shown[0].petId, cat);
  await stage.respond(shown[0], false);
  await tick();
  assert.equal(events().requests, 2);
});

test('reminder cancels a pending IPC offer before it can be drawn or resurrected', async t => {
  const { stage, shown, tick, flags } = stageFixture(t);
  stage.tick(0);
  flags.reminder = true;
  stage.cancel();
  await settle();
  flags.reminder = false;
  await tick();
  assert.deepEqual(shown, []);
});

for (const conflict of ['toy', 'reminder', 'mode', 'stow', 'midnight', 'timeout'] as const) {
  test('late approval cannot override ' + conflict, async t => {
    const { stage, shown, flags, plays, settings, pets, tick, clock } = stageFixture(t);
    await tick();
    const answer = stage.respond(shown[0], true);
    switch (conflict) {
      case 'toy': flags.toy = true; break;
      case 'reminder': stage.cancel(); break;
      case 'mode': settings.lockedClickThrough = true; break;
      case 'stow': pets.delete(cat); break;
      case 'midnight': clock.wall = new Date(2026, 2, 4).getTime(); break;
      case 'timeout': clock.wall += 8000; break;
    }
    await answer;
    assert.deepEqual(plays, []);
  });
}
