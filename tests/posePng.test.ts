import test from 'node:test';
import assert from 'node:assert/strict';
import { crc32, deflateSync } from 'node:zlib';
import { checkPosePng, PoseImageError, preparePosePng } from '../src/studio/posePng';

// Use Node's independent CRC implementation to exercise the renderer guard.
function chunk(tag: string, bytes = Buffer.alloc(0)) {
  const result = Buffer.alloc(bytes.length + 12);
  result.writeUInt32BE(bytes.length);
  result.write(tag, 4, 'ascii');
  bytes.copy(result, 8);
  result.writeUInt32BE(crc32(result.subarray(4, -4)), result.length - 4);
  return result;
}
const signature = Buffer.from('89504e470d0a1a0a', 'hex');
function header(width = 2, height = 1) {
  const bytes = Buffer.alloc(13);
  bytes.writeUInt32BE(width);
  bytes.writeUInt32BE(height, 4);
  bytes[8] = 8;
  bytes[9] = 6;
  return chunk('IHDR', bytes);
}
const pixels = deflateSync(Buffer.from([0, 80, 20, 60, 128, 0, 0, 0, 0]));
const idat = chunk('IDAT', pixels);
const end = chunk('IEND');
const png = Buffer.concat([signature, header(), idat, end]);

test('pose PNG accepts a complete static image with ancillary data, split pixels and a nonzero buffer offset', () => {
  const bytes = Buffer.concat([Buffer.alloc(17), signature, header(), chunk('tEXt', Buffer.from('test\0pose')),
    chunk('IDAT', pixels.subarray(0, 3)), chunk('IDAT', pixels.subarray(3)), end]);
  checkPosePng(bytes.subarray(17));
  checkPosePng(png);
});

test('pose PNG rejects renamed files, truncation at every byte, bad ordering, missing data and appended content', () => {
  for (let i = 0; i < png.length; i++) assert.throws(() => checkPosePng(png.subarray(0, i)), PoseImageError);
  for (const invalid of [
    Buffer.from('ffd8ffe012345678ffd9', 'hex'),
    Buffer.concat([signature, idat, header(), end]),
    Buffer.concat([signature, header(), header(), idat, end]),
    Buffer.concat([signature, header(), end]),
    Buffer.concat([signature, header(), chunk('IDAT'), end]),
    Buffer.concat([png, end]),
  ]) assert.throws(() => checkPosePng(invalid), PoseImageError);
});

test('pose PNG rejects corrupt lengths and checksums before decode', () => {
  for (const offset of [8, 27, 33, 41, png.length - 1]) {
    const bad = Buffer.from(png);
    bad[offset] ^= 255;
    assert.throws(() => checkPosePng(bad), PoseImageError);
  }
});

test('pose PNG limits dimensions and refuses animation before allocating a bitmap', () => {
  for (const [w, h] of [[0, 1], [2, 0], [4097, 1], [1, 4097]]) {
    assert.throws(() => checkPosePng(Buffer.concat([signature, header(w, h), idat, end])), PoseImageError);
  }
  assert.throws(() => checkPosePng(Buffer.concat([signature, header(), chunk('acTL', Buffer.alloc(8)), idat, end])), /静态/);
});

test('oversized pose file is rejected before reading its contents', async () => {
  const file = { size: 16 * 1024 * 1024 + 1, arrayBuffer: () => assert.fail('file was read') };
  await assert.rejects(preparePosePng(file, 64, 64), /16 MiB/);
});
