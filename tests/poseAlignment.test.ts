import test from 'node:test';
import assert from 'node:assert/strict';
import { footMargin, placePose, visibleBounds } from '../src/studio/poseAlignment';

function raster(width: number, height: number, points: number[][]) {
  const data = new Uint8ClampedArray(width * height * 4);
  for (const [x, y, alpha] of points) data[(y * width + x) * 4 + 3] = alpha;
  return { width, height, data };
}

test('alpha bounds include faint feet and detached extremities, but ignore RGB in transparent pixels', () => {
  const frame = raster(64, 64, [[12, 20, 255], [8, 28, 128], [56, 30, 255], [25, 52, 1]]);
  frame.data[0] = 255;
  const bounds = visibleBounds(frame)!;
  assert.deepEqual(bounds, { x: 8, y: 20, width: 49, height: 33 });
  assert.equal(footMargin(frame, bounds), 11);
  assert.equal(visibleBounds(raster(64, 48, [])), null);
});

test('a horizontal pet can grow into transparent margins without moving its feet or changing aspect', () => {
  const frame = { width: 180, height: 80 };
  const bounds = { x: 30, y: 18, width: 120, height: 24 };
  assert.deepEqual(placePose(frame, bounds, { size: 100, bottom: footMargin(frame, bounds) }),
    { ...bounds, fits: true });
  assert.deepEqual(placePose(frame, bounds, { size: 150, bottom: 8 }),
    { x: 0, y: 36, width: 180, height: 36, fits: true });
  assert.equal(placePose(frame, bounds, { size: 151, bottom: 8 }).fits, false);
  assert.equal(placePose(frame, { ...bounds, x: 5 }, { size: 130, bottom: 8 }).fits, false);
});

test('thin objects keep at least one column and an exact foot margin, with overflow reported before commit', () => {
  const frame = { width: 27, height: 160 };
  const bounds = { x: 8, y: 10, width: 1, height: 128 };
  assert.deepEqual(placePose(frame, bounds, { size: 25, bottom: 0 }),
    { x: 8, y: 128, width: 1, height: 32, fits: true });
  assert.equal(placePose(frame, bounds, { size: 125, bottom: 0 }).fits, true);
  assert.equal(placePose(frame, bounds, { size: 125, bottom: 1 }).fits, false);
  assert.equal(placePose(frame, bounds, { size: 100, bottom: -1 }).fits, false);
});

test('four mismatched frames align to the same display height across different pixel resolutions', () => {
  const idle = { width: 100, height: 80 };
  const feet = { x: 20, y: 12, width: 60, height: 60 };
  for (const [w, h, y] of [[100, 80, 12], [200, 160, 53], [75, 60, 0], [300, 240, 180]]) {
    const frame = { width: w, height: h };
    const bottom = footMargin(idle, feet, h);
    const rect = placePose(frame, { x: 8, y, width: 36, height: 40 }, { size: 110, bottom });
    assert.equal(rect.fits, true);
    assert.equal((rect.y + rect.height) / h, 0.9);
  }
  assert.equal(footMargin(idle, { x: 0, y: 0, width: 1, height: 1 }, 1), 0);
});
