import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import test, { type TestContext } from 'node:test';
import { chooseDisplay, stageBounds, StageLayout } from '../electron/stageLayout';
import { createStarterPets } from '../electron/starterPets';
import {
  customArea, minimumArea, normalizePosition, parseArea, petLimits, positionOnStage,
  resolveArea, workArea, workspace, type Size,
} from '../src/shared/stageLayout';
import { PetEntity } from '../src/stage/PetEntity';
import { ParticleSystem } from '../src/stage/ParticleSystem';
import { ThrowCollisions } from '../src/stage/ThrowCollisions';
import { ToyManager } from '../src/stage/ToyManager';
import { soundEffects } from '../src/stage/soundEffects';
import { JellyRenderer } from '../src/stage/JellyRenderer';

soundEffects.setEnabled(false);

const main = {
  id: 0, scaleFactor: 1,
  bounds: { x: 0, y: 0, width: 1920, height: 1080 },
  workArea: { x: 0, y: 0, width: 1920, height: 1040 },
};
const left = {
  id: 82, scaleFactor: 1.5,
  bounds: { x: -1280, y: -320, width: 1280, height: 720 },
  workArea: { x: -1240, y: -320, width: 1240, height: 720 },
};
const size = { width: 180, height: 150 };
const pets = createStarterPets(0);
const positions = pets.map(({ id }, i) => ({ id, x: i ? 0.75 : 0.25, y: 0.6 }));

function fixture(t: TestContext) {
  const dir = fs.mkdtempSync(path.resolve('build', 'stage-layout-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  return { dir, file: path.join(dir, 'stage-layout.json'), open: () => new StageLayout(dir) };
}

test('100% and 150% screens use DIP with negative origins and left or top taskbars', () => {
  assert.deepEqual(stageBounds(main), main.workArea);
  assert.deepEqual(stageBounds(left), left.workArea);
  const top = { ...left, workArea: { x: -1280, y: -280, width: 1280, height: 680 } };
  assert.deepEqual(stageBounds(top), top.workArea);
  assert.equal(chooseDisplay([left, main], main, 0), main);
  assert.equal(chooseDisplay([main, left], main, left.id), left);
});

test('auto-hidden taskbar leaves exactly one logical pixel without accumulating shrinkage', () => {
  const hidden = { ...left, workArea: left.bounds };
  for (let i = 0; i < 5; i++) {
    assert.deepEqual(stageBounds(hidden), { x: -1280, y: -320, width: 1280, height: 719 });
    assert.deepEqual(stageBounds(left), left.workArea);
  }
  assert.equal(stageBounds({ ...hidden, workArea: { ...left.bounds, height: 1 } }).height, 1);
});

test('unknown, detached and transient zero-size displays fall back to a usable primary', () => {
  const blank = { ...left, workArea: { ...left.workArea, width: 0 } };
  assert.equal(chooseDisplay([main], main, left.id), main);
  assert.equal(chooseDisplay([left, main], main, 999), main);
  assert.equal(chooseDisplay([blank, main], main, left.id), main);
  assert.equal(chooseDisplay([blank, main], blank, left.id), main);
  assert.equal(chooseDisplay([blank], blank, left.id), undefined);
});

test('a roaming group keeps individual foot positions through repeated mixed-DPI round trips', () => {
  for (let i = 0; i < pets.length; i++) {
    const pet = new PetEntity(pets[i], 1920, 1000, 480 + i * 960, false, 'roam');
    pet.y = 600;
    pet.vx = 800;
    pet.state = 'dragged';
    for (let j = 0; j < 10; j++) {
      pet.relocate(1240, 700, size);
      assert.deepEqual([pet.x, pet.y, pet.vx, pet.state], [310 + i * 620, 420, 0, 'idle']);
      pet.relocate(1920, 1000, size);
      assert.deepEqual(pet.stagePosition(), positions[i]);
    }
    pet.summonToCenter(i, 2, size);
    assert.deepEqual([pet.x, pet.y], [895 + i * 130, 540]);
  }
});

test('ground pets stay on their new floor through jumps, sleep and reopen', () => {
  const pet = new PetEntity(pets[0], 1600, 850, 400, true, 'ground');
  assert.equal(pet.stagePosition().y, 1);
  pet.relocate(1280, 680, size);
  assert.deepEqual([pet.x, pet.y], [320, 680]);
  pet.state = 'sleep';
  pet.relocate(1920, 1040, size, positions[1]);
  assert.deepEqual([pet.x, pet.y, pet.state], [1440, 1040, 'sleep']);
});

test('edge, oversize and invalid coordinates cannot strand a pet outside the work area', () => {
  const pos = normalizePosition('p', -100, 900, 100, 700);
  assert.deepEqual(pos, { id: 'p', x: 0, y: 1 });
  assert.deepEqual(positionOnStage(pos, 1200, 720, size), { x: 98, y: 708 });
  assert.deepEqual(positionOnStage({ ...pos, x: 1, y: 0 }, 1200, 720, size), { x: 1102, y: 174 });
  assert.deepEqual(positionOnStage(pos, 96, 60, size), { x: 48, y: 48 });
  assert.deepEqual(normalizePosition('p', NaN, Infinity, 0, 0), { id: 'p', x: 0.5, y: 0.54 });
});

test('machine-local layout survives restart, fixed display loss and reconnection', t => {
  const { open, file } = fixture(t);
  const layout = open();
  assert.equal(layout.choice, undefined);
  assert.deepEqual(layout.forStage(pets), []);
  assert.equal(fs.existsSync(file), false);
  layout.select(left.id, true);
  assert.ok(layout.remember(pets, positions.map(p => ({ ...p, extra: 'discard' }))));
  const saved = open();
  assert.deepEqual(saved.choice, { displayId: left.id, pinned: true });
  assert.equal(chooseDisplay([main], main, saved.choice?.displayId), main);
  assert.equal(chooseDisplay([main, left], main, saved.choice?.displayId), left);
  assert.deepEqual(saved.forStage(pets), positions);
  assert.deepEqual(JSON.parse(fs.readFileSync(file, 'utf8')), {
    schemaVersion: 1, displayId: left.id, pinned: true, positions,
  });
  saved.select(main.id, false);
  assert.deepEqual(open().choice, { displayId: 0, pinned: false });
});

test('positions are validated as a batch, retained for stowed pets and pruned on removal', t => {
  const { open, file } = fixture(t);
  const layout = open();
  layout.select(main.id, false);
  layout.remember(pets, positions);
  const original = fs.readFileSync(file);
  const stowed = [{ ...pets[0], active: false }, pets[1]];
  assert.deepEqual(layout.forStage(stowed), [positions[1]]);
  assert.equal(layout.remember(stowed, [positions[0]]), false);
  const first = { ...positions[0], x: 0.35 };
  for (const bad of [null, [], [null], [first, first], [first, { ...first, id: 'unknown' }],
    ...[NaN, Infinity, -1, 1.01, '0.5', null].map(x => [first, { ...positions[1], x }])]) {
    assert.equal(layout.remember(pets, bad), false);
  }
  assert.deepEqual(layout.forStage(pets), positions);
  assert.deepEqual(fs.readFileSync(file), original);
  layout.forStage([pets[1]]);
  assert.deepEqual(open().forStage(pets), [positions[1]]);
});

test('malformed, newer and externally replaced layout files stay untouched, movement still works', t => {
  const { open, file } = fixture(t);
  for (const content of ['{', '{"schemaVersion":2}', JSON.stringify({
    schemaVersion: 1, displayId: 8, pinned: true, positions: [{ id: 'p', x: 4, y: 0 }],
  })]) {
    fs.writeFileSync(file, content);
    const layout = open();
    assert.equal(layout.choice, undefined);
    layout.select(main.id, false);
    assert.ok(layout.remember(pets, positions));
    assert.deepEqual(layout.forStage(pets), positions);
    assert.ok(layout.unsaved);
    assert.equal(fs.readFileSync(file, 'utf8'), content);
  }
  fs.unlinkSync(file);
  const first = open();
  const second = open();
  first.select(main.id, true);
  second.select(left.id, false);
  assert.ok(second.unsaved);
  assert.deepEqual(open().choice, first.choice);
});

test('failed layout replacement preserves the prior file and retries without idle writes', t => {
  const { open, file } = fixture(t);
  const layout = open();
  layout.select(main.id, true);
  const older = fs.readFileSync(file);
  const rename = t.mock.method(fs, 'renameSync', () => { throw new Error('disk full'); });
  layout.remember(pets, positions);
  assert.ok(layout.unsaved);
  assert.deepEqual(fs.readFileSync(file), older);
  rename.mock.restore();
  layout.flush();
  assert.deepEqual(open().forStage(pets), positions);
  const writes = t.mock.method(fs, 'writeFileSync');
  for (let i = 0; i < 20; i++) {
    layout.select(main.id, true);
    layout.remember(pets, positions);
    layout.forStage(pets);
  }
  assert.equal(writes.mock.callCount(), 0);
});

test('bottom band and custom corners use the drawable DIP workspace exactly once', () => {
  const work = workspace(1200, 780, 60);
  const min = minimumArea([{ width: 92, height: 225.4 }, { width: 310, height: 109 }]);
  assert.deepEqual(min, { width: 326, height: 262 });
  assert.deepEqual(resolveArea(workArea, work, min), { x: 0, y: 0, width: 1200, height: 720, expanded: false });
  assert.deepEqual(resolveArea({ mode: 'bottom' }, work, min),
    { x: 0, y: 426, width: 1200, height: 294, expanded: false });
  const box = customArea({ x: 600, y: 360, width: 600, height: 360 }, work);
  assert.deepEqual(resolveArea(box, work, min), { x: 600, y: 360, width: 600, height: 360, expanded: false });
  assert.deepEqual(resolveArea(box, workspace(800, 500, 24), min),
    { x: 400, y: 214, width: 400, height: 262, expanded: true });
  assert.deepEqual(resolveArea(box, workspace(200, 125, 0), min),
    { x: 0, y: 0, width: 200, height: 125, expanded: true });
  assert.equal(resolveArea(box, work, min).expanded, false, 'temporary expansion does not replace the preference');
  assert.deepEqual(workspace(12, 10, 40), { width: 12, height: 1 });
  assert.deepEqual(workspace(12, 10, -90), { width: 12, height: 10 });
});

test('v1 layouts default to full workspace, keep relative positions and never persist invalid areas', t => {
  const { open, file } = fixture(t);
  const layout = open();
  layout.select(main.id, true);
  layout.remember(pets, positions);
  const saved = open();
  assert.deepEqual(saved.area, workArea);
  const area = { mode: 'custom', left: 0.15, top: 0, right: 0.7, bottom: 1 };
  assert.ok(saved.setArea({ ...area, extra: 'ignored' }));
  assert.deepEqual(open().area, area);
  assert.deepEqual(open().forStage(pets), positions);
  const content = fs.readFileSync(file, 'utf8');
  assert.ok(!content.includes('ignored'));
  for (const bad of [null, 1, [], { mode: 'other' }, { mode: 'custom' }, { ...area, left: area.right },
    { ...area, top: 1 }, ...[-0.01, 1.04, NaN, Infinity, '0.1', null].map(left => ({ ...area, left }))]) {
    assert.equal(parseArea(bad), undefined);
    assert.equal(saved.setArea(bad), false);
  }
  assert.equal(fs.readFileSync(file, 'utf8'), content);
  saved.setArea({ mode: 'bottom' });
  assert.deepEqual(open().area, { mode: 'bottom' });
  const invalid = JSON.stringify({ ...JSON.parse(content), area: { ...area, left: 0.8 } });
  fs.writeFileSync(file, invalid);
  const blocked = open();
  blocked.select(0, false);
  assert.ok(blocked.setArea({ mode: 'bottom' }));
  assert.ok(blocked.unsaved);
  assert.equal(fs.readFileSync(file, 'utf8'), invalid);
});

test('oversize sprites fit a small monitor temporarily and retain wardrobe scale on return', () => {
  const renderer = new JellyRenderer();
  const large = { ...pets[0], scale: 1.6 };
  const before = renderer.getDisplaySize(large);
  renderer.workspace = { width: 220, height: 180 };
  const small = renderer.getDisplaySize(large);
  assert.ok(small.width <= 204 && small.height <= 144);
  renderer.workspace = main.workArea;
  assert.deepEqual(renderer.getDisplaySize(large), before);
  assert.equal(large.scale, 1.6);
});

const dt = 1 / 45;
const particles = new ParticleSystem();
function assertInside(pet: PetEntity, area: Size, body: Size, roam: boolean) {
  const { side, ceiling, top, bottom } = petLimits(area.width, area.height, body);
  assert.ok(pet.x >= side && pet.x <= area.width - side);
  assert.ok(pet.y >= (roam ? top : ceiling) && pet.y <= (roam ? bottom : area.height));
  const pose = pet.toPose();
  assert.ok(pose.y >= ceiling && pose.y <= area.height);
  assert.ok(pose.groundY <= area.height);
}

for (const mode of ['ground', 'roam'] as const) {
  const roam = mode === 'roam';
  test(mode + ' placements, jumps, autonomous walks, dashes and impacts respect a tight box', () => {
    const body = { width: 200, height: 170 };
    const a = { width: 296, height: 210 };
    const pet = new PetEntity(pets[0], a.width, a.height, -200, true, mode, body);
    const tick = () => {
      pet.update(dt, -1, -1, particles, body.width, body.height);
      assertInside(pet, a, body, roam);
    };
    const { side, top, bottom, ceiling } = petLimits(a.width, a.height, body);
    assertInside(pet, a, body, roam);
    pet.startDrag(pet.x, pet.y);
    pet.moveDrag(9999, -9999, dt);
    pet.endDrag(particles);
    assert.deepEqual([pet.x, pet.y, pet.vx, pet.vy], [a.width - side, roam ? top : ceiling, 0, 0]);
    for (let i = 0; i < 60; i++) tick();
    pet.startDrag(pet.x, pet.y);
    pet.moveDrag(-9999, 9999, dt);
    pet.endDrag(particles);
    assert.deepEqual([pet.x, pet.y], [side, roam ? bottom : a.height]);
    const placement = pet.stagePosition();
    pet.triggerSpawnDrop();
    assertInside(pet, a, body, roam);
    pet.relocate(a.width, a.height, body, placement);
    assert.deepEqual(pet.stagePosition(), placement);
    for (const action of [
      () => pet.summonToCenter(1, 3, body), () => pet.poke(particles), () => pet.celebrate(),
      () => pet.steerWalkToward(3000, 2, -200), () => pet.startAttackDash(-1, 950, particles, -2),
      () => pet.receiveHit(1, 1.5, particles, body.height, -1),
    ]) {
      action();
      for (let i = 0; i < 200; i++) tick();
    }
  });

  test(mode + ' collision sweep and knockback stay inside the band at the right wall', () => {
    const a = { width: 540, height: 182 };
    const body = { width: 130, height: 130 };
    const pair = pets.map((p, i) => new PetEntity(p, a.width, a.height, i ? 466 : 365, false, mode, body));
    const stage = new Map(pair.map(p => [p.profile.id, p]));
    const throws = new ThrowCollisions();
    const hits: string[] = [];
    pair[0].state = 'falling';
    pair[0].vx = 950;
    pair[0].vy = -100;
    throws.launch(pair[0]);
    for (let i = 0; i < 130; i++) {
      for (const p of pair) p.update(dt, -1, -1, particles, body.width, body.height);
      throws.update(dt, stage, () => body, particles, id => hits.push(id));
      for (const p of pair) assertInside(p, a, body, roam);
    }
    assert.deepEqual(hits, [pair[1].profile.id]);
  });

  for (const kind of ['ball', 'food', 'box'] as const) {
    test(mode + ': drag ' + kind + ' past both corners, catch exactly once and return within local bounds', () => {
      for (const body of [{ width: 258, height: 95 }, { width: 64, height: 209 }]) {
        const a = { width: 455, height: 252 };
        const pet = new PetEntity(pets[0], a.width, a.height, 110, false, mode, body);
        const toys = new ToyManager();
        toys.place(kind, pet, body, a.width, a.height, mode);
        const t = toys.current!;
        const checkToy = () => {
          assert.ok(t.x >= t.width / 2 && t.x <= a.width - t.width / 2);
          assert.ok(t.y >= t.height / 2 && t.y <= a.height - t.height / 2);
        };
        checkToy();
        toys.grab(t.x, t.y, 0);
        toys.drag(-500, 1200, 80, a.width, a.height);
        checkToy();
        toys.drag(1300, -400, 160, a.width, a.height);
        checkToy();
        toys.release(175);
        const events: string[] = [];
        for (let i = 0; i < 45 * 13; i++) {
          toys.update(dt, a.width, a.height, body, particles, (_, k) => events.push(k));
          pet.update(dt, -1, -1, particles, body.width, body.height);
          assertInside(pet, a, body, roam);
          if (toys.current) checkToy();
        }
        assert.deepEqual(events, [kind]);
        if (kind === 'ball') assert.equal(t.phase, 'wait');
      }
    });
  }
}
