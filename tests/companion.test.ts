import test from 'node:test';
import assert from 'node:assert/strict';
import { createStarterPets } from '../electron/starterPets';
import { cleanLines, levelOf, moodOf, normalizeProgress, packPet, personality, record } from '../src/shared/companion';
import { ParticleSystem } from '../src/stage/ParticleSystem';
import { PetEntity } from '../src/stage/PetEntity';
import { chooseInteraction } from '../src/stage/PetInteractionManager';
import { soundEffects } from '../src/stage/soundEffects';

soundEffects.setEnabled(false);
const particles = new ParticleSystem();
const cat = createStarterPets()[0];
const spawn = (x = 400, mode: 'roam' | 'ground' = 'ground') =>
  new PetEntity({ ...cat, id: 'pet' + x }, 1280, 720, x, false, mode);
const tick = (pet: PetEntity) => pet.update(1 / 45, 600, 400, particles, 120, 120);

test('English reactions leave custom lines intact even when they match a translated label', () => {
  const pet = new PetEntity({ ...cat, customLines: ['衣柜'] }, 1280, 720, 400, false, 'ground');
  assert.equal(pet.life.react(pet, 'hug', Date.now(), 'en-US').text, '衣柜');
});

test('old profiles get stable defaults and imported text is bounded', () => {
  assert.equal(personality({ liveliness: 'calm' }), 'lazy');
  assert.equal(personality({ liveliness: 'normal' }), 'curious');
  assert.deepEqual(cleanLines([' hi ', 'hi', 8, '', 'ok']), ['hi', 'ok']);
  assert.equal(cleanLines(['x'.repeat(100)])[0].length, 60);
  assert.equal(normalizeProgress({ points: 120 }).points, 100);
});

test('daily bonus, per-action cooldown, counts, progress cap and no decay', () => {
  const now = new Date(2026, 3, 9, 9).getTime();
  let p = record(normalizeProgress(), 'pet', now);
  assert.equal(p.points, 4);
  p = record(p, 'pet', now + 50);
  assert.equal(p.counts.pet, 2);
  assert.equal(p.points, 4);
  p = record(p, 'hug', now + 60);
  assert.equal(p.points, 5);
  p = record(p, 'pet', now + 30000);
  assert.equal(p.points, 6);
  p = record(p, 'pet', now + 86400000 * 20);
  assert.equal(p.points, 10);
  assert.equal(levelOf(record({ ...p, points: 99 }, 'throw', now).points), 5);
});

test('double hop, repeated pokes, comfort and mood expiry work without speech', () => {
  const pet = spawn();
  const t = Date.now();
  pet.life.react(pet, 'poke', t);
  assert.equal(pet.life.react(pet, 'poke', t + 150).mood, 'excited');
  assert.equal(pet.state, 'petted');
  const heights = Array.from({ length: 40 }, () => { tick(pet); return pet.toPose().y; });
  assert.equal(heights.filter((y, i) => y < heights[i - 1] && y < heights[i + 1]).length, 2);
  assert.equal(pet.life.react(pet, 'poke', t + 1100).mood, 'angry');
  assert.equal(pet.state, 'walk');
  assert.match(pet.life.react(pet, 'pet', t + 1400).text, /原谅/);
  assert.equal(moodOf(pet.life.progress, t + 25000), 'calm');
});

test('sleep ends on its own in both movement modes, preview stays asleep', () => {
  for (const mode of ['roam', 'ground'] as const) {
    const pet = spawn(400, mode);
    pet.nap();
    for (let i = 0; i < 90 * 45 && pet.state === 'sleep'; i++) tick(pet);
    assert.equal(pet.state, 'idle');
    pet.applyPreviewDemoState('sleep');
    for (let i = 0; i < 90 * 45; i++) tick(pet);
    assert.equal(pet.state, 'sleep');
  }
});

test('clone interaction does not grant points and attack frequency depends on personality', () => {
  const pet = spawn();
  pet.profile.clonedFrom = 'original';
  pet.life.react(pet, 'hug');
  assert.equal(pet.life.progress.points, 0);
  pet.profile.personality = 'timid';
  assert.notEqual(chooseInteraction(pet, 0.18), 'attack');
  pet.profile.personality = 'playful';
  assert.equal(chooseInteraction(pet, 0.18), 'attack');
});

test('export excludes all optional data by default, with independent opt-ins', () => {
  const profile = { ...cat, originalImageDataUrl: 'private photo', customLines: ['private phrase'], progress: normalizeProgress() };
  const plain = packPet(profile);
  assert.equal('originalImageDataUrl' in plain, false);
  assert.equal('customLines' in plain, false);
  assert.equal('progress' in plain, false);
  assert.equal(packPet(profile, { original: true }).originalImageDataUrl, profile.originalImageDataUrl);
  assert.deepEqual(packPet(profile, { progress: true }).progress, profile.progress);
  assert.deepEqual(packPet(profile, { lines: true }).customLines, profile.customLines);
});

test('every sharing option combination restricts nested fields, including future memory and settings', () => {
  const privateFields = { memory: 'dummy-private', ai: { apiKey: 'dummy-private' } };
  const growth = normalizeProgress({ points: 42 });
  const profile = {
    ...cat, ...privateFields, originalImageDataUrl: 'photo', customLines: ['line'],
    eyes: { ...cat.eyes, ...privateFields },
    poses: { idle: 'picture', ...privateFields },
    progress: { ...growth, ...privateFields, counts: { ...growth.counts, ...privateFields } },
  };
  for (let bits = 0; bits < 8; bits++) {
    const opts = { original: !!(bits & 1), lines: !!(bits & 2), progress: !!(bits & 4) };
    const packed = JSON.parse(JSON.stringify(packPet(profile, opts)));
    assert.equal(JSON.stringify(packed).includes('dummy-private'), false);
    assert.equal(packed.originalImageDataUrl, opts.original ? 'photo' : undefined);
    assert.deepEqual(packed.customLines, opts.lines ? ['line'] : undefined);
    assert.deepEqual(packed.progress, opts.progress ? growth : undefined);
    assert.deepEqual(packed.poses, { idle: 'picture' });
    assert.deepEqual(packed.eyes, cat.eyes);
  }
});

import { ToyManager, type ToyKind } from '../src/stage/ToyManager';
import { ThrowCollisions } from '../src/stage/ThrowCollisions';

const size = { width: 120, height: 120 };
for (const mode of ['ground', 'roam'] as const) {
  for (const kind of ['ball', 'food', 'box'] as const) {
    test(mode + ': ' + kind + ' is reachable and rewards only one completed action', () => {
      const pet = spawn(400, mode);
      const toys = new ToyManager();
      toys.place(kind, pet, size, 1280, 720, mode);
      assert.equal(pet.isAvailableForInteraction(true), false);
      const events: ToyKind[] = [];
      for (let i = 0; i < 45 * 16; i++) {
        toys.update(1 / 45, 1280, 720, size, particles, (_, k) => events.push(k));
        tick(pet);
      }
      assert.deepEqual(events, [kind]);
      if (kind === 'ball') {
        assert.equal(toys.current?.phase, 'wait');
        const t = toys.current!;
        assert.ok(toys.hit(t.x, t.y));
        toys.grab(t.x, t.y, 50);
        toys.drag(0, 0, 65, 1280, 720);
        toys.release(70);
        assert.equal(t.phase, 'chase');
        assert.ok(t.vx < 0);
      } else assert.equal(toys.current, undefined);
      toys.clear();
      assert.equal(pet.reserved, false);
    });
  }
}

test('changing toys releases the previous pet and cancels drag', () => {
  const pet = spawn(), other = spawn(900);
  const toys = new ToyManager();
  toys.place('food', pet, size, 1280, 720, 'ground');
  toys.grab(570, 698, 0);
  toys.place('box', other, size, 1280, 720, 'ground');
  assert.equal(pet.reserved, false);
  assert.equal(other.reserved, true);
  assert.equal(toys.current?.held, undefined);
  toys.clear();
  assert.equal(other.reserved, false);
});

test('only a fresh chase can complete again, including reentrant updates and repeated releases', () => {
  const pet = spawn();
  const toys = new ToyManager();
  const events: ToyKind[] = [];
  const step = () => toys.update(1 / 45, 1280, 720, size, particles, (_, kind) => {
    events.push(kind);
    assert.notEqual(toys.current?.phase, 'chase');
    step();
  });
  const run = (frames: number) => {
    for (let i = 0; i < frames; i++) { step(); tick(pet); }
  };
  toys.place('food', pet, size, 1280, 720, 'ground');
  run(8);
  toys.place('box', pet, size, 1280, 720, 'ground');
  toys.current!.age = 50;
  run(1);
  assert.equal(toys.current, undefined);
  toys.place('ball', pet, size, 1280, 720, 'ground');
  const ball = toys.current!;
  toys.grab(ball.x, ball.y, 0);
  run(60);
  assert.deepEqual(events, []);
  for (let i = 0; i < 2; i++) {
    if (i) toys.grab(ball.x, ball.y, 1000);
    toys.release(1100);
    toys.release(1101);
    run(45 * 12);
    assert.equal(ball.phase, 'wait');
    assert.equal(events.length, i + 1);
  }
  toys.place('food', pet, size, 1280, 720, 'ground');
  run(45 * 8);
  toys.place('box', pet, size, 1280, 720, 'ground');
  run(45 * 8);
  assert.deepEqual(events, ['ball', 'ball', 'food', 'box']);
});

test('a thrown pet can start a chain but cannot hit the same target twice', () => {
  const pets = [spawn(250), spawn(450), spawn(570)];
  const stage = new Map(pets.map(p => [p.profile.id, p]));
  const collisions = new ThrowCollisions();
  const hits: string[] = [];
  pets[0].state = 'falling';
  pets[0].vx = 920;
  pets[0].vy = -210;
  collisions.launch(pets[0]);
  for (let i = 0; i < 90; i++) {
    pets.forEach(tick);
    collisions.update(1 / 45, stage, () => size, particles, id => hits.push(id));
  }
  assert.deepEqual(hits, ['pet450', 'pet570']);
});

test('dragged pets, reserved pets and passive overlap never cause knockback', () => {
  const a = spawn(250), b = spawn(320), c = spawn(360);
  const stage = new Map([a, b, c].map(p => [p.profile.id, p]));
  const collisions = new ThrowCollisions();
  const hit = () => assert.fail('unexpected hit');
  a.state = 'falling';
  a.vx = 860;
  tick(a);
  collisions.update(1 / 45, stage, () => size, particles, hit);
  b.state = 'dragged';
  c.reserved = true;
  collisions.launch(a);
  tick(a);
  collisions.update(1 / 45, stage, () => size, particles, hit);
});

test('stroking requires reversals and sustained petting can soothe a pet to sleep', () => {
  const pet = spawn();
  for (const x of [360, 366, 380, 420]) pet.notifyHoverMove(x, 620, 120, particles);
  assert.equal(pet.state, 'idle');
  for (let i = 0; i < 150; i++) {
    pet.notifyHoverMove(i % 2 ? 430 : 370, 620, 120, particles);
    tick(pet);
  }
  assert.equal(pet.state, 'petted');
  for (let i = 0; i < 25; i++) tick(pet);
  assert.equal(pet.state, 'sleep');
});

test('a paused drag is a placement, a quick flick in roam causes a collision', () => {
  const source = spawn(300, 'roam');
  const target = spawn(600, 'roam');
  source.y = target.y = 380;
  source.startDrag(300, 380);
  source.moveDrag(350, 380, 0.016);
  source.endDrag(particles, true);
  assert.equal(source.vx, 0);
  source.startDrag(350, 380);
  for (const x of [385, 420, 455, 490]) source.moveDrag(x, 380, 0.016);
  source.endDrag(particles);
  const stage = new Map([source, target].map(p => [p.profile.id, p]));
  const collisions = new ThrowCollisions();
  collisions.launch(source);
  let hits = 0;
  for (let i = 0; i < 45; i++) {
    tick(source);
    tick(target);
    collisions.update(1 / 45, stage, () => size, particles, () => { hits++; });
  }
  assert.equal(hits, 1);
});

test('clicking a hidden pet’s box brings it back out without a second reward', () => {
  const pet = spawn();
  const toys = new ToyManager();
  toys.place('box', pet, size, 1280, 720, 'ground');
  let rewards = 0;
  for (let i = 0; i < 240 && toys.current?.phase !== 'hide'; i++) {
    toys.update(1 / 45, 1280, 720, size, particles, () => { rewards++; });
    tick(pet);
  }
  const t = toys.current!;
  assert.equal(t.phase, 'hide');
  toys.grab(t.x, t.y, 500);
  toys.release(555);
  assert.equal(rewards, 1);
  assert.equal(toys.current, undefined);
  assert.equal(pet.reserved, false);
});
