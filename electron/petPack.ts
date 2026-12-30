import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { cleanLines, personality, traits } from '../src/shared/companion';
import { checkPosePng, PoseImageError } from '../src/shared/staticPng';
import type { PackPreview, PackSelection, PetPoseSprites, PetProfile } from '../src/shared/types';
import { checkImage, decodeImageDataUrl, thumbnail } from './petImages';
import { parseGrowth } from './snapshots';
import { createStarterPets } from './starterPets';
import { entry, writeVerified } from './storeFiles';
import { isRecord } from './wardrobe';

const MiB = 1024 * 1024;
const maxFile = 48 * MiB;
const oversized = '分享包过大，文件不能超过 48 MiB。';
const poseLabels = { idle: '待机', walk: '走路', sleep: '睡觉', happy: '开心' } as const;
const poseKeys = Object.keys(poseLabels) as (keyof typeof poseLabels)[];
const starters = createStarterPets();
type Candidate = Omit<PetProfile, 'id' | 'active' | 'createdAt' | 'clonedFrom'>;

export class PackError extends Error {}

function ensure(ok: unknown, message = '分享包内容损坏，请重新导出。'): asserts ok {
  if (!ok) throw new PackError(message);
}

// Read the frame header before allowing nativeImage to allocate a bitmap.
// Skip length-prefixed segments (including embedded EXIF thumbnails).
function jpegSize(bytes: Buffer) {
  ensure(bytes.readUInt16BE(0) === 0xffd8 && bytes.readUInt16BE(bytes.length - 2) === 0xffd9);
  for (let i = 2; i + 4 < bytes.length;) {
    ensure(bytes[i++] === 0xff);
    while (bytes[i] === 0xff) i++;
    const marker = bytes[i++];
    const length = bytes.readUInt16BE(i);
    ensure(length >= 2 && i + length <= bytes.length - 2 && marker !== 0xda);
    if (marker >= 0xc0 && marker <= 0xcf && ![0xc4, 0xc8, 0xcc].includes(marker)) {
      ensure(marker <= 0xc2 && length >= 11);
      return { width: bytes.readUInt16BE(i + 5), height: bytes.readUInt16BE(i + 3) };
    }
    i += length;
  }
  throw new PackError('缺少 JPEG 尺寸。');
}

function imageReader() {
  let remaining = 32 * MiB, pixels = 40_000_000;
  return (value: unknown, label: string, maxSide = 4096) => {
    const invalid = label + '损坏或无法解码，请重新导出。';
    ensure(typeof value === 'string' && /^data:image\/(png|jpe?g|svg\+xml);base64,/.test(value),
      label + '格式不支持，请使用静态 PNG 或 JPEG。');
    ensure(value.length <= 4 * Math.ceil(16 * MiB / 3) + 32, label + '超过单张 16 MiB 上限。');
    let decoded;
    try { decoded = decodeImageDataUrl(value); } catch { throw new PackError(invalid); }
    const { bytes, ext } = decoded;
    ensure(bytes.length <= 16 * MiB, label + '超过单张 16 MiB 上限。');
    remaining -= bytes.length;
    ensure(remaining >= 0, '分享包图片合计超过 32 MiB，请缩小图片或去掉原照。');
    let size;
    if (ext === 'svg') {
      // v1 shipped two vector sprites. Do not render arbitrary XML from a file.
      size = starters.find(p => p.imageDataUrl === value);
      ensure(size, label + '只支持内置矢量形象，请将其他矢量图转换为 PNG。');
    } else {
      try {
        if (ext === 'png') {
          checkPosePng(bytes, maxSide);
          size = { width: bytes.readUInt32BE(16), height: bytes.readUInt32BE(20) };
        } else size = jpegSize(bytes);
      } catch (error) {
        throw new PackError(error instanceof PoseImageError ? label + '：' + error.message : invalid);
      }
    }
    const { width, height } = size;
    ensure(width && height, invalid);
    ensure(width <= maxSide && height <= maxSide, label + '宽高不能超过 ' + maxSide + ' 像素。');
    pixels -= width * height;
    ensure(pixels >= 0, '分享包图片合计不能超过 4000 万像素，请缩小图片或去掉原照。');
    try { checkImage(bytes, ext); } catch { throw new PackError(invalid); }
    return { url: value, width, height };
  };
}

function number(value: unknown, fallback: number, min: number, max: number) {
  if (value === undefined) return fallback;
  ensure(typeof value === 'number' && value >= min && value <= max, '外观参数超出范围，请检查尺寸、体型和眼睛位置。');
  return value;
}
function flag(value: unknown, fallback: boolean) {
  ensure(value === undefined || typeof value === 'boolean');
  return value ?? fallback;
}

// Build a fresh v1 profile, including fresh nested objects. Neither the file nor
// the renderer supplies a local identity, relationships, memory or settings.
export function parsePack(raw: unknown): Candidate {
  ensure(isRecord(raw) && raw.format === 'anypet-pack', '文件格式无效，请选择 AnyPet 分享包。');
  ensure(raw.version === 1, '不支持此分享包版本，当前仅支持 v1。');
  const p = raw.pet;
  ensure(isRecord(p), '分享包缺少宠物档案。');
  const image = imageReader();
  const main = image(p.imageDataUrl, '主图');
  const poses: PetPoseSprites = {};
  if (p.poses !== undefined) {
    ensure(isRecord(p.poses) && Object.keys(p.poses).every(k => Object.hasOwn(poseLabels, k)),
      '姿态格式无效，仅支持待机、走路、睡觉和开心。');
    for (const key of poseKeys) {
      if (p.poses[key] !== undefined) poses[key] = image(p.poses[key], poseLabels[key] + '姿态').url;
    }
  }
  const original = p.originalImageDataUrl === undefined ? undefined : image(p.originalImageDataUrl, '原照', 8192).url;
  ensure(p.name === undefined || typeof p.name === 'string');
  const width = number(p.width, main.width, 1, 4096), height = number(p.height, main.height, 1, 4096);
  ensure(Number.isInteger(width) && Number.isInteger(height), '主图尺寸无效。');
  const eyes = p.eyes === undefined ? {} : p.eyes;
  ensure(isRecord(eyes));
  const style = eyes.style ?? 'cute';
  ensure(style === 'cute' || style === 'googly' || style === 'sleepy');
  const liveliness = p.liveliness ?? 'normal';
  ensure(liveliness === 'calm' || liveliness === 'normal' || liveliness === 'hyper');
  ensure(p.personality === undefined || (typeof p.personality === 'string' && Object.hasOwn(traits, p.personality)));
  ensure(p.customLines === undefined || (Array.isArray(p.customLines) && p.customLines.length <= 10 &&
    p.customLines.every(s => typeof s === 'string' && s.length <= 60)), '自定义台词格式无效，最多 10 条，每条 60 字。');
  const lines = cleanLines(p.customLines);
  let progress;
  if (p.progress !== undefined) {
    try { progress = parseGrowth({ pet: p.progress }).pet; }
    catch { throw new PackError('成长记录格式无效，请重新导出。'); }
  }
  return {
    name: p.name?.trim().slice(0, 20) || '导入萌宠',
    imageDataUrl: main.url, width, height, scale: number(p.scale, 0.72, 0.1, 5),
    outlineEnabled: flag(p.outlineEnabled, true), flipOnWalk: flag(p.flipOnWalk, true),
    eyes: {
      enabled: flag(eyes.enabled, false), centerX: number(eyes.centerX, 0.5, 0, 1),
      centerY: number(eyes.centerY, 0.44, 0, 1), spacing: number(eyes.spacing, 0.25, 0, 0.6),
      eyeSize: number(eyes.eyeSize, 0.068, 0.03, 0.16), blushEnabled: flag(eyes.blushEnabled, true), style,
    },
    liveliness, personality: personality({ liveliness, personality: p.personality as keyof typeof traits | undefined }),
    ...(Object.keys(poses).length && { poses }),
    ...(original && { originalImageDataUrl: original }),
    ...(lines.length && { customLines: lines }), ...(progress && { progress }),
  };
}

// Never replace a previous export with a truncated or unreadable package.
export function savePack(file: string, pack: unknown) {
  const bytes = Buffer.from(JSON.stringify(pack));
  ensure(bytes.length <= maxFile, oversized);
  parsePack(pack);
  writeVerified(file, bytes, () => undefined);
}

export function readPack(file: string) {
  ensure(path.extname(file).toLowerCase() === '.anypet' && entry(file)?.isFile(), '请选择 .anypet 分享包文件。');
  const fd = fs.openSync(file, 'r');
  try {
    const { size } = fs.fstatSync(fd);
    ensure(size <= maxFile, oversized);
    // Bound the read even if another process appends to the chosen file.
    const bytes = Buffer.allocUnsafe(size + 1);
    let n = 0;
    while (n < bytes.length) {
      const read = fs.readSync(fd, bytes, n, bytes.length - n, null);
      if (!read) break;
      n += read;
    }
    ensure(n === size, '分享包已更改，请重新选择。');
    let raw: unknown;
    try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes.subarray(0, n))); }
    catch { throw new PackError('分享包损坏，无法读取 UTF-8 JSON，请重新导出。'); }
    return parsePack(raw);
  } finally { fs.closeSync(fd); }
}

export function previewPack(pet: Candidate): PackPreview {
  const poses: PetPoseSprites = {};
  for (const key of poseKeys) if (pet.poses?.[key]) poses[key] = thumbnail(pet.poses[key]!);
  return {
    id: randomUUID(), name: pet.name, thumbnail: thumbnail(pet.imageDataUrl), poses,
    personality: personality(pet), liveliness: pet.liveliness, hasOriginal: !!pet.originalImageDataUrl,
    lineCount: pet.customLines?.length ?? 0, points: pet.progress?.points,
  };
}

export function selectPack(pet: Candidate, options: PackSelection) {
  ensure(isRecord(options) && Object.entries(options).every(([key, v]) =>
    ['active', 'behavior', 'original', 'lines', 'progress'].includes(key) && typeof v === 'boolean'),
    '导入选项无效，请重新选择。');
  const { originalImageDataUrl, customLines, progress, personality, liveliness, ...appearance } = pet;
  return {
    ...appearance,
    ...(options.behavior === true ? { personality, liveliness } : { liveliness: 'normal' as const }),
    ...(options.original === true && originalImageDataUrl && { originalImageDataUrl }),
    ...(options.lines === true && customLines && { customLines }),
    ...(options.progress === true && progress && { progress }),
  };
}
