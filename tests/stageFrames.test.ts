import assert from 'node:assert/strict';
import test from 'node:test';
import { StageFrames } from '../src/stage/StageFrames';
import { JellyRenderer } from '../src/stage/JellyRenderer';
import { createStarterPets } from '../electron/starterPets';
import { PetEntity } from '../src/stage/PetEntity';

function fixture() {
  const pending = new Map<number, FrameRequestCallback>();
  const steps: number[] = [];
  let clears = 0;
  let id = 0;
  const loop = new StageFrames(now => steps.push(loop.step(now, true)), () => { clears++; }, {
    requestAnimationFrame(fn) { pending.set(id, fn); return id++; },
    cancelAnimationFrame(key) { pending.delete(key); },
  });
  const advance = (now: number) => {
    assert.equal(pending.size, 1);
    const [[key, fn]] = pending;
    pending.delete(key);
    fn(now);
  };
  return { loop, advance, steps, pending, clears: () => clears };
}

test('empty startup schedules nothing, active updates share one chain and stow clears once', () => {
  const f = fixture();
  f.loop.setActive(false);
  assert.equal(f.pending.size, 0);
  assert.equal(f.clears(), 0);
  f.loop.setActive(true);
  f.loop.setActive(true);
  f.advance(0);
  f.advance(16);
  f.loop.setActive(true);
  f.advance(34);
  assert.deepEqual(f.steps, [1 / 60, 0, 0.034]);
  f.loop.setActive(false);
  f.loop.setActive(false);
  assert.equal(f.clears(), 1);
  assert.equal(f.pending.size, 0);
});

test('stow cancels request zero and invalidates a callback already dequeued on rapid restore', () => {
  const f = fixture();
  f.loop.setActive(true);
  const stale = f.pending.get(0)!;
  f.loop.setActive(false);
  assert.equal(f.pending.size, 0);
  f.loop.setActive(true);
  stale(123);
  assert.equal(f.steps.length, 0);
  f.advance(150);
  assert.equal(f.pending.size, 1);
  assert.deepEqual(f.steps, [1 / 60]);
});

test('restore, long suspend and reversed clocks start with one short physics step', () => {
  const f = fixture();
  f.loop.setActive(true);
  f.advance(1);
  f.advance(40);
  f.loop.setActive(false);
  f.loop.setActive(true);
  f.advance(3_600_000);
  f.advance(7_200_000);
  f.advance(10);
  f.advance(43);
  assert.deepEqual(f.steps, [1 / 60, 0.039, 1 / 60, 1 / 60, 1 / 60, 0.033]);
});

test('battery mode throttles drawing and AC restores the normal cadence', () => {
  const { loop } = fixture();
  loop.step(0, false, true);
  assert.equal(loop.step(50, false, true), 0);
  assert.equal(loop.step(67, false, true), 0.067);
  assert.equal(loop.step(90, true, true), 0);
  assert.equal(loop.step(91, true, false), 0.024);
});

test('idle and busy limits still accumulate skipped time and cap short stalls', () => {
  const { loop } = fixture();
  assert.equal(loop.step(0, false), 1 / 60);
  assert.equal(loop.step(49, false), 0);
  assert.equal(loop.step(50, false), 0.05);
  assert.equal(loop.step(72, true), 0);
  assert.equal(loop.step(73, true), 0.023);
  assert.equal(loop.step(573, true), 0.08);
});

test('changing poses drops unused backing stores but preserves the sprites still used by a clone', () => {
  const renderer = new JellyRenderer();
  const main = createStarterPets(1)[0];
  const clone = { ...main, id: 'clone', clonedFrom: main.id, poses: { walk: 'walk' } };
  const sprite = (source: string) => ({
    source, outline: main.outlineEnabled, canvas: { width: 64, height: 64 }, alphaData: new Uint8Array(512),
  });
  const walk = sprite('walk'), sleep = sprite('sleep'), idle = sprite(main.imageDataUrl);
  const cache = new Map([
    [main.id, new Map([['default', idle], ['walk', walk], ['sleep', sleep]])],
    [clone.id, new Map([['default', idle], ['walk', walk]])],
  ]);
  Object.assign(renderer, { cache });
  renderer.pruneCache([{ ...main, poses: undefined }, clone]);
  assert.deepEqual([...cache.get(main.id)!.keys()], ['default']);
  assert.equal(sleep.canvas.width, 0);
  assert.equal(sleep.alphaData.length, 0);
  assert.equal(walk.canvas.width, 64);
  renderer.pruneCache([{ ...main, poses: undefined }]);
  assert.equal(walk.canvas.width, 0);
  assert.equal(idle.canvas.width, 64);
  renderer.pruneCache([]);
  assert.equal(cache.size, 0);
  assert.equal(idle.canvas.height, 0);
});

test('a single shared flip preserves each jelly strip’s screen-space bend in both directions', () => {
  const pet = createStarterPets(1)[0];
  const pose = new PetEntity(pet, 900, 500, 450).toPose(1);
  const renderer = new JellyRenderer();
  Object.assign(renderer, { getSprite: () => ({
    ready: true, imgWidth: 280, imgHeight: 280, pad: 8, canvasWidth: 296, canvasHeight: 296,
  }) });
  for (const facing of [-1, 1] as const) {
    for (const state of ['idle', 'dragged'] as const) {
      const stack: number[] = [];
      let scale = 1;
      const centers: number[] = [];
      const context = {
        beginPath() {}, ellipse() {}, fill() {}, rotate() {}, translate() {},
        save() { stack.push(scale); },
        restore() { scale = stack.pop()!; },
        scale(x: number) { scale *= x; },
        drawImage(...args: number[]) {
          assert.equal(scale, facing);
          centers.push((args[5] + args[7] / 2) * scale);
        },
      };
      renderer.renderPet(context as unknown as CanvasRenderingContext2D, pet, { ...pose, facing, state, bendX: -22 });
      assert.equal(centers.length, 24);
      for (const [i, x] of centers.entries()) {
        const u = (i + 0.5) / centers.length;
        const expected = -22 * (state === 'dragged' ? u ** 1.35 : (1 - u) ** 1.45);
        assert.ok(Math.abs(expected - x) < 1e-9);
      }
      assert.equal(scale, 1);
      assert.equal(stack.length, 0);
    }
  }
});
