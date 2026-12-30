export class PoseImageError extends Error {}

const invalid = 'PNG 文件不完整或已损坏，请重新导出后再试。';
const crcTable = Uint32Array.from({ length: 256 }, (_, n) => {
  for (let i = 0; i < 8; i++) n = (n >>> 1) ^ ((n & 1) ? 0xedb88320 : 0);
  return n;
});

// Check the actual file before allocating a bitmap. Browsers can tolerate
// partial PNGs or bad checksums and silently show only one frame of an APNG.
export function checkPosePng(bytes: Uint8Array, maxSide = 4096) {
  const view = new DataView(bytes.buffer, bytes.byteOffset, bytes.byteLength);
  if (bytes.length < 8 || view.getUint32(0) !== 0x89504e47 || view.getUint32(4) !== 0x0d0a1a0a) {
    throw new PoseImageError('请选择 PNG 图片，修改文件后缀无法转换格式。');
  }
  let hasPixels = false;
  for (let offset = 8; offset + 12 <= bytes.length;) {
    const length = view.getUint32(offset);
    const end = offset + 8 + length;
    if (end + 4 > bytes.length) throw new PoseImageError(invalid);
    const type = String.fromCharCode(...bytes.subarray(offset + 4, offset + 8));
    if (offset === 8) {
      if (type !== 'IHDR' || length !== 13) throw new PoseImageError(invalid);
      const width = view.getUint32(16), height = view.getUint32(20);
      if (!width || !height) throw new PoseImageError(invalid);
      if (width > maxSide || height > maxSide) throw new PoseImageError('请缩小图片，宽和高均不能超过 ' + maxSide + ' 像素。');
    } else if (type === 'IHDR') throw new PoseImageError(invalid);
    if (type === 'acTL') throw new PoseImageError('请选择静态 PNG，动画请先导出单帧。');
    let crc = 0xffffffff;
    for (let i = offset + 4; i < end; i++) crc = (crc >>> 8) ^ crcTable[(crc ^ bytes[i]) & 255];
    if ((~crc >>> 0) !== view.getUint32(end)) throw new PoseImageError(invalid);
    offset = end + 4;
    if (type === 'IDAT' && length) hasPixels = true;
    if (type === 'IEND') {
      if (length || !hasPixels || offset !== bytes.length) throw new PoseImageError(invalid);
      return;
    }
  }
  throw new PoseImageError(invalid);
}
