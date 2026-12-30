import test from 'node:test';
import assert from 'node:assert/strict';
import { createStarterPets } from '../electron/starterPets';
import type { MovementMode } from '../src/shared/types';
import { ParticleSystem } from '../src/stage/ParticleSystem';
import { PetEntity } from '../src/stage/PetEntity';
import { PetInteractionManager } from '../src/stage/PetInteractionManager';
import { soundEffects } from '../src/stage/soundEffects';
import { ToyManager, type ToyKind } from '../src/stage/ToyManager';

soundEffects.setEnabled(false);
const small = { width: 86, height: 80 };
const tall = { width: 108, height: 200 };
const dt = 1 / 45;

test('the shared slot calls cancellation once on interruption and never on a completed return', () => {
  const { a, b, toys, step, width, height, events } = game();
  let cancelled = 0;
  const launch = () => toys.startCatch(a, b, small, width, height, 'ground', false, () => cancelled++);
  assert.ok(launch());
  toys.clear();
  toys.clear();
  assert.equal(cancelled, 1);
  assert.ok(launch());
  for (let i = 0; i < 300 && toys.current; i++) step();
  assert.equal(events.length, 1);
  assert.equal(cancelled, 1);
});

test('synchronized celebration under reduced motion shows both happy poses without jumps or scoring', () => {
  const { a, b, step, particles } = game();
  const feet = [a.y, b.y];
  for (const p of [a, b]) p.celebrate(true);
  for (let i = 0; i < 45; i++) {
    step();
    assert.deepEqual([a.y, b.y], feet);
    assert.equal(a.state, b.state);
    if (i < 32) assert.equal(a.toPose(1).state, 'petted');
  }
  assert.equal(a.state, 'idle');
  assert.equal(a.life.progress.points + b.life.progress.points, 0);
  assert.equal(particles.hasParticles(), false);
});

function game(mode: MovementMode = 'ground', width = 1080, height = 720) {
  const [cat, mug] = createStarterPets(123);
  const a = new PetEntity(cat, width, height, 80, false, mode, small);
  const b = new PetEntity(mug, width, height, width - 80, false, mode, tall);
  a.relocate(width, height, small, { id: cat.id, x: 0, y: 0 });
  b.relocate(width, height, tall, { id: mug.id, x: 1, y: 1 });
  const toys = new ToyManager();
  const particles = new ParticleSystem();
  const start = (reduce = false) => toys.startCatch(a, b, small, width, height, mode, reduce);
  const events: string[][] = [];
  const report = (pet: PetEntity, kind: ToyKind, partner?: PetEntity) => {
    assert.ok(!toys.current && !a.reserved && !b.reserved, 'release both before reporting');
    events.push([pet.profile.id, kind, partner?.profile.id ?? '']);
    pet.life.react(pet, kind, 1700000000000);
  };
  const step = (onPlay = report) => {
    toys.update(dt, width, height, toys.receiver === b ? tall : small, particles, onPlay);
    a.update(dt, 0, 0, particles, small.width, small.height);
    b.update(dt, 0, 0, particles, tall.width, tall.height);
  };
  const reach = (phase: 'serve' | 'pass' | 'passBack') => {
    assert.ok(start());
    for (let i = 0; i < 300 && toys.current?.phase !== phase; i++) step();
    assert.equal(toys.current?.phase, phase);
    assert.equal(events.length, 0);
  };
  return { a, b, toys, width, height, particles, start, events, report, step, reach };
}

for (const mode of ['ground', 'roam'] as const) {
  test(mode + ': one ball lands at A, B and A, with one completion even on re-entry', () => {
    const { a, b, toys, start, step, report, events, width, height } = game(mode);
    assert.ok(start());
    const ball = toys.current!;
    const catches: string[] = [];
    const play = (...args: Parameters<typeof report>) => {
      report(...args);
      step();
    };
    for (let i = 0; i < 300 && toys.current; i++) {
      assert.equal(toys.current, ball);
      assert.ok(a.reserved && b.reserved && toys.involves(a) && toys.involves(b));
      const target = toys.receiver!;
      const phase = ball.phase;
      assert.equal(events.length, 0);
      step(play);
      assert.ok(ball.x >= 22 && ball.x <= width - 22 && ball.y >= 22 && ball.y <= height - 22);
      if (toys.current?.phase !== phase) {
        catches.push(target.profile.id);
        assert.ok(Math.abs(ball.x - target.x) < 0.001);
        const body = target === a ? small : tall;
        assert.ok(ball.y > target.y - body.height && ball.y < target.y);
      }
    }
    assert.deepEqual(catches, [a.profile.id, b.profile.id, a.profile.id]);
    assert.ok(a.isAvailableForInteraction() && b.isAvailableForInteraction());
    for (let i = 0; i < 3000; i++) step();
    assert.deepEqual(events, [[a.profile.id, 'ball', b.profile.id]]);
    assert.deepEqual([a.life.progress.counts.ball, a.life.progress.points], [1, 4]);
    assert.deepEqual([b.life.progress.counts.ball, b.life.progress.points], [0, 0]);
  });

  test(mode + ': narrow area, different body sizes, reduced motion and a second explicit round', () => {
    const { a, b, start, toys, step, events, particles } = game(mode, 124, 236);
    for (let round = 1; round <= 2; round++) {
      assert.ok(start(true));
      for (let i = 0; i < 300 && toys.current; i++) {
        const ball = toys.current;
        step();
        assert.ok(ball.x >= 22 && ball.x <= 102 && ball.y >= 22 && ball.y <= 214);
        assert.equal(ball.rotation, 0);
      }
      assert.equal(events.length, round);
      assert.equal(a.life.progress.points, 4, 'same action cooldown still applies');
      assert.equal(b.life.progress.points, 0);
      assert.equal(particles.hasParticles(), false);
    }
  });
}

test('the right pet can initiate and the completion callback can safely start a different game', () => {
  const { a, b, toys, width, height, step, report, events } = game('roam');
  assert.ok(toys.startCatch(b, a, tall, width, height, 'roam'));
  let reachedLeft = false;
  for (let i = 0; i < 300 && events.length === 0; i++) {
    const ball = toys.current!;
    const receiver = toys.receiver;
    const onPlay = (...args: Parameters<typeof report>) => {
      report(...args);
      toys.place('food', a, small, width, height, 'roam');
    };
    step(onPlay);
    if (receiver === a && toys.receiver === b) {
      assert.equal(ball.x, a.x);
      reachedLeft = true;
    }
    if (events.length) assert.equal(ball.x, b.x);
  }
  assert.ok(reachedLeft);
  assert.deepEqual(events, [[b.profile.id, 'ball', a.profile.id]]);
  assert.equal(toys.current?.kind, 'food');
  assert.ok(a.reserved && !b.reserved);
  assert.deepEqual([a.life.progress.counts.ball, b.life.progress.counts.ball], [0, 1]);
});

test('both participants must be distinct idle active main pets, without partially reserving either', () => {
  for (const side of ['a', 'b'] as const) {
    for (const change of [
      (p: PetEntity) => { p.profile.active = false; },
      (p: PetEntity) => { p.profile.imageDataUrl = ''; },
      (p: PetEntity) => { p.profile.clonedFrom = 'root'; },
      (p: PetEntity) => { p.interactionCooldown = 1; },
      (p: PetEntity) => { p.reserved = true; },
      (p: PetEntity) => p.nap(), (p: PetEntity) => p.startDrag(p.x, p.y),
      (p: PetEntity) => p.steerWalkToward(400), (p: PetEntity) => p.celebrate(),
    ]) {
      const fixture = game();
      const { a, b, toys, start } = fixture;
      change(fixture[side]);
      const before = [a.state, b.state, a.reserved, b.reserved];
      assert.equal(start(), false);
      assert.equal(toys.current, undefined);
      assert.deepEqual([a.state, b.state, a.reserved, b.reserved], before);
    }
  }
  const { a, b, toys, start } = game();
  assert.equal(toys.startCatch(a, a, small, 1080, 720, 'ground'), false);
  b.profile.id = a.profile.id;
  assert.equal(start(), false);
});

test('a second game cannot steal the slot, while explicit toy replacement frees both players', () => {
  const { a, b, toys, start, particles, events, width, height } = game();
  const c = new PetEntity({ ...a.profile, id: 'third' }, width, height, 450);
  assert.ok(start());
  const ball = toys.current!;
  assert.equal(start(), false);
  assert.equal(toys.startCatch(c, b, small, width, height, 'ground'), false);
  assert.equal(toys.current, ball);
  assert.equal(toys.involves(c), false);
  const pets = new Map([a, b, c].map(p => [p.profile.id, p]));
  assert.equal(new PetInteractionManager().triggerManualAttack(c.profile.id, pets, () => small, particles), false);
  toys.place('box', c, small, width, height, 'ground');
  assert.ok(!a.reserved && !b.reserved && c.reserved);
  assert.equal(start(), false);
  assert.equal(toys.current?.kind, 'box');
  toys.clear();
  assert.ok(start());
  assert.equal(events.length, 0);
});

for (const phase of ['serve', 'pass', 'passBack'] as const) {
  test(phase + ': either pet leaving, being dragged or changing mode releases both immediately', () => {
    for (const side of ['a', 'b'] as const) {
      for (const cancel of ['delete', 'stow', 'replaced', 'mode', 'lock', 'drag'] as const) {
        const fixture = game('roam');
        const { a, b, toys, reach, start, step, events } = fixture;
        reach(phase);
        const pet = fixture[side];
        const profiles = [a, b].map(p => ({ ...p.profile, name: 'renamed' }));
        assert.equal(toys.cancelIfInvalid(profiles, 'roam', false), false, 'rename keeps the round');
        const profile = profiles.find(p => p.id === pet.profile.id)!;
        if (cancel === 'drag') {
          pet.startDrag(pet.x, pet.y);
          step();
          assert.equal(pet.state, 'dragged');
          pet.rest();
        } else {
          if (cancel === 'delete') profiles.splice(profiles.indexOf(profile), 1);
          if (cancel === 'stow') profile.active = false;
          if (cancel === 'replaced') profile.createdAt++;
          assert.ok(toys.cancelIfInvalid(profiles, cancel === 'mode' ? 'ground' : 'roam', cancel === 'lock'));
        }
        assert.ok(!toys.current && !a.reserved && !b.reserved);
        assert.ok(start(), 'the next round can use both pets');
        toys.clear();
        step();
        assert.deepEqual(events, []);
      }
    }
  });

  test(phase + ': intercept, timeout or repeated clear cannot score or revive the ball', () => {
    for (const reason of ['grab', 'timeout', 'clear']) {
      const { a, b, toys, reach, step, events } = game();
      reach(phase);
      const ball = toys.current!;
      if (reason === 'grab') toys.grab(ball.x, ball.y, 0);
      if (reason === 'timeout') ball.age = 50;
      if (reason === 'clear') { toys.clear(); toys.clear(); }
      toys.drag(100, 100, 70, 1080, 720);
      toys.release(90);
      for (let i = 0; i < 300; i++) step();
      assert.ok(!toys.current && !a.reserved && !b.reserved);
      assert.deepEqual(events, []);
    }
  });
}
