import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const outDir = path.resolve(__dirname, '..', 'build');
const outPath = path.join(outDir, 'icon.png');

const SIZE = 512;
const rgba = Buffer.alloc(SIZE * SIZE * 4, 0);

function blendPx(x, y, r, g, b, a) {
  if (x < 0 || y < 0 || x >= SIZE || y >= SIZE || a <= 0) return;
  const idx = (y * SIZE + x) * 4;
  const srcA = a / 255;
  const dstA = rgba[idx + 3] / 255;
  const outA = srcA + dstA * (1 - srcA);
  if (outA <= 0) return;
  rgba[idx] = Math.round((r * srcA + rgba[idx] * dstA * (1 - srcA)) / outA);
  rgba[idx + 1] = Math.round((g * srcA + rgba[idx + 1] * dstA * (1 - srcA)) / outA);
  rgba[idx + 2] = Math.round((b * srcA + rgba[idx + 2] * dstA * (1 - srcA)) / outA);
  rgba[idx + 3] = Math.round(outA * 255);
}

function drawCircle(cx, cy, radius, r, g, b, alpha = 1) {
  const minX = Math.max(0, Math.floor(cx - radius - 2));
  const maxX = Math.min(SIZE - 1, Math.ceil(cx + radius + 2));
  const minY = Math.max(0, Math.floor(cy - radius - 2));
  const maxY = Math.min(SIZE - 1, Math.ceil(cy + radius + 2));
  for (let y = minY; y <= maxY; y++) {
    for (let x = minX; x <= maxX; x++) {
      const dist = Math.hypot(x - cx, y - cy);
      const coverage = Math.min(1, Math.max(0, radius - dist + 0.75));
      if (coverage > 0) {
        blendPx(x, y, r, g, b, Math.round(coverage * alpha * 255));
      }
    }
  }
}

// Warm coral-orange gradient circular badge
const cx = SIZE / 2;
const cy = SIZE / 2;
const badgeR = SIZE * 0.455;
for (let y = 0; y < SIZE; y++) {
  for (let x = 0; x < SIZE; x++) {
    const dist = Math.hypot(x - cx, y - cy);
    const coverage = Math.min(1, Math.max(0, badgeR - dist + 0.75));
    if (coverage > 0) {
      const t = Math.min(1, Math.max(0, (y - (cy - badgeR)) / (badgeR * 2)));
      const r = Math.round(255 - t * 8);
      const g = Math.round(148 - t * 44);
      const b = Math.round(86 - t * 24);
      blendPx(x, y, r, g, b, Math.round(coverage * 255));
    }
  }
}

// Soft inner top highlight
drawCircle(cx, cy - SIZE * 0.16, SIZE * 0.28, 255, 224, 196, 0.16);

// Cute white paw pad & toes (scaled from 32x32 tray badge)
const s = SIZE / 32;
drawCircle(16 * s, 20.5 * s, 5.2 * s, 255, 255, 255, 1);
drawCircle(9.2 * s, 13.5 * s, 2.7 * s, 255, 255, 255, 1);
drawCircle(13.6 * s, 9.8 * s, 2.7 * s, 255, 255, 255, 1);
drawCircle(18.6 * s, 9.8 * s, 2.7 * s, 255, 255, 255, 1);
drawCircle(22.8 * s, 13.5 * s, 2.7 * s, 255, 255, 255, 1);

// Minimal PNG encoder
const crcTable = new Uint32Array(256);
for (let n = 0; n < 256; n++) {
  let c = n;
  for (let k = 0; k < 8; k++) {
    c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
  }
  crcTable[n] = c >>> 0;
}

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) {
    c = crcTable[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  }
  return (c ^ 0xffffffff) >>> 0;
}

function pngChunk(type, data) {
  const typeBuf = Buffer.from(type, 'ascii');
  const lenBuf = Buffer.alloc(4);
  lenBuf.writeUInt32BE(data.length, 0);
  const crcInput = Buffer.concat([typeBuf, data]);
  const crcBuf = Buffer.alloc(4);
  crcBuf.writeUInt32BE(crc32(crcInput), 0);
  return Buffer.concat([lenBuf, typeBuf, data, crcBuf]);
}

const ihdr = Buffer.alloc(13);
ihdr.writeUInt32BE(SIZE, 0);
ihdr.writeUInt32BE(SIZE, 4);
ihdr[8] = 8; // bit depth
ihdr[9] = 6; // RGBA
ihdr[10] = 0;
ihdr[11] = 0;
ihdr[12] = 0;

const raw = Buffer.alloc(SIZE * (SIZE * 4 + 1));
for (let y = 0; y < SIZE; y++) {
  const rowStart = y * (SIZE * 4 + 1);
  raw[rowStart] = 0; // filter None
  rgba.copy(raw, rowStart + 1, y * SIZE * 4, (y + 1) * SIZE * 4);
}
const compressed = zlib.deflateSync(raw, { level: 9 });

const png = Buffer.concat([
  Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]),
  pngChunk('IHDR', ihdr),
  pngChunk('IDAT', compressed),
  pngChunk('IEND', Buffer.alloc(0)),
]);

fs.mkdirSync(outDir, { recursive: true });
fs.writeFileSync(outPath, png);
console.log(`[generate-icon] Wrote ${outPath} (${png.length} bytes)`);
