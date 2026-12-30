import fs from 'node:fs';
import path from 'node:path';
import { createHash, randomUUID } from 'node:crypto';
import { poseSizeRange, type DraftReference, type DraftSummary, type PoseAlignments, type WorkshopDraft } from '../src/shared/drafts';
import type { PetPoseSprites } from '../src/shared/types';
import { checkImage, decodeImageDataUrl } from './petImages';
import { cleanInterruptedWrites, entry, readRegular, writeVerified } from './storeFiles';
import { isRecord } from './wardrobe';

const filePattern = /^([a-f0-9]{8}(?:-[a-f0-9]{4}){3}-[a-f0-9]{12})\.draft$/;
const maxSize = 48 * 1024 * 1024;
const maxHeader = 2048;
const poseKeys = ['idle', 'walk', 'sleep', 'happy'] as const;
const invalid = '草稿内容损坏或参数无效，当前编辑已保留。';
const changed = '草稿已更改或删除，请重新打开草稿箱。';
const oversized = '单份草稿不能超过 48 MiB，请缩小原图后重试。';
const newer = '草稿来自更新版本，请使用兼容版本打开。';

export class DraftError extends Error {}

function ensure(valid: unknown, message = invalid): asserts valid {
  if (!valid) throw new DraftError(message);
}

function range(value: unknown, min: number, max: number, integer = false): number {
  ensure(typeof value === 'number' && value >= min && value <= max && (!integer || Number.isInteger(value)));
  return value;
}
function flag(value: unknown): boolean {
  ensure(typeof value === 'boolean');
  return value;
}
function choice<const T extends readonly string[]>(value: unknown, allowed: T): T[number] {
  ensure(typeof value === 'string' && allowed.includes(value));
  return value;
}

// Reconstruct every nested field on both sides of disk. In particular, never
// serialize the renderer object, its provider configuration, or pet history.
function documentOf(raw: unknown): WorkshopDraft {
  ensure(isRecord(raw) && isRecord(raw.eyes) && isRecord(raw.sprite));
  const { eyes, sprite, target, name } = raw;
  ensure(typeof name === 'string' && name.length <= 100);
  ensure(target === undefined || (isRecord(target) && typeof target.id === 'string' &&
    target.id.length > 0 && target.id.length <= 256 && Number.isSafeInteger(target.createdAt)));
  let budget = maxSize;
  const checked = new Map<string, string>();
  function image(url: unknown, canvas = false) {
    ensure(typeof url === 'string');
    budget -= url.length;
    ensure(budget >= 0, oversized);
    if (!checked.has(url)) {
      try {
        const { bytes, ext } = decodeImageDataUrl(url);
        if (ext === 'png') {
          const w = bytes.readUInt32BE(16), h = bytes.readUInt32BE(20);
          ensure(w && h && w * h <= 40_000_000);
          checked.set(url, w + 'x' + h);
        } else checked.set(url, ext);
        checkImage(bytes, ext);
      } catch { throw new DraftError('草稿图片不完整或无法解码，当前编辑已保留。'); }
    }
    if (canvas) ensure(url.startsWith('data:image/png;base64,'));
    return url;
  }
  const source = image(raw.source, true), work = image(raw.work, true);
  ensure(checked.get(source) === checked.get(work));
  const [w, h] = checked.get(work)!.split('x').map(Number);
  ensure(w <= 768 && h <= 768);
  const crop = sprite.crop;
  ensure(crop === undefined || isRecord(crop));
  const poses: PetPoseSprites = {};
  const selectedPose = choice(raw.selectedPose, poseKeys);
  if (raw.poses !== undefined) {
    ensure(isRecord(raw.poses));
    for (const key of poseKeys) {
      if (raw.poses[key] !== undefined) poses[key] = image(raw.poses[key]);
    }
    ensure(Object.keys(poses).length && (selectedPose === 'idle' || poses[selectedPose]));
  } else ensure(selectedPose === 'idle');
  const alignments: PoseAlignments = {};
  if (raw.alignments !== undefined) {
    ensure(isRecord(raw.alignments));
    for (const key of poseKeys) {
      const item = raw.alignments[key];
      if (item === undefined) continue;
      const pose = poses[key];
      ensure(isRecord(item) && pose && pose.startsWith('data:image/png;base64,'));
      const [width, height] = checked.get(pose)!.split('x').map(Number);
      ensure(width <= 512 && height <= 512 && (key !== selectedPose || (width === w && height === h)));
      alignments[key] = {
        base: image(item.base),
        size: range(item.size, poseSizeRange.min, poseSizeRange.max, true),
        bottom: range(item.bottom, 0, height - 1, true),
      };
    }
  }
  return {
    name, scale: range(raw.scale, 0.1, 5),
    liveliness: choice(raw.liveliness, ['calm', 'normal', 'hyper']),
    outlineEnabled: flag(raw.outlineEnabled), flipOnWalk: flag(raw.flipOnWalk),
    eyes: {
      enabled: flag(eyes.enabled), blushEnabled: flag(eyes.blushEnabled),
      centerX: range(eyes.centerX, 0, 1), centerY: range(eyes.centerY, 0, 1),
      spacing: range(eyes.spacing, 0, 0.6), eyeSize: range(eyes.eyeSize, 0.03, 0.16),
      style: choice(eyes.style, ['cute', 'googly', 'sleepy']),
    },
    ...(target && { target: { id: target.id as string, createdAt: target.createdAt as number } }),
    photo: image(raw.photo), source, work, usingPhoto: flag(raw.usingPhoto),
    ...(raw.originalImageDataUrl !== undefined && { originalImageDataUrl: image(raw.originalImageDataUrl) }),
    ...(raw.separateMain !== undefined && { separateMain: image(raw.separateMain) }),
    sprite: {
      dataUrl: image(sprite.dataUrl),
      width: range(sprite.width, 1, 32768, true), height: range(sprite.height, 1, 32768, true),
      ...(crop && { crop: {
        x: range(crop.x, 0, w - 1, true), y: range(crop.y, 0, h - 1, true),
        width: range(crop.width, 1, w - Number(crop.x), true),
        height: range(crop.height, 1, h - Number(crop.y), true),
      } }),
    },
    ...(raw.poses !== undefined && { poses }),
    ...(Object.keys(alignments).length > 0 && { alignments }),
    selectedPose, previewPose: choice(raw.previewPose, poseKeys),
    cutout: choice(raw.cutout, ['ai', 'wand', 'original']),
    tool: choice(raw.tool, ['ai', 'wand', 'original', 'cartoon']),
    tolerance: range(raw.tolerance, 10, 90, true),
    brush: choice(raw.brush, ['none', 'erase', 'restore']), brushSize: range(raw.brushSize, 8, 64, true),
    output: choice(raw.output, ['single', 'sprite_sheet']),
    ...(raw.style !== undefined && { style: choice(raw.style,
      ['chibi_sticker', 'clay_toy', 'anime_cute', 'pixel_sprite', 'imported_sheet']) }),
  };
}

function hash(data: Buffer | string) {
  return createHash('sha256').update(data).digest('hex');
}
function revision(stat: fs.Stats) {
  return hash([stat.dev, stat.ino, stat.ctimeMs, stat.mtimeMs, stat.size].join(':'));
}
function parse(bytes: Buffer): unknown {
  try { return JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { throw new DraftError(invalid); }
}
function headerOf(data: Buffer, id: string) {
  const header = parse(data);
  ensure(isRecord(header) && header.id === id && typeof header.version === 'number');
  ensure(header.version <= 1, newer);
  ensure(header.version === 1 && typeof header.name === 'string' && header.name.length <= 100 &&
    typeof header.savedAt === 'number' && Number.isSafeInteger(header.savedAt) &&
    typeof header.editing === 'boolean' && typeof header.digest === 'string');
  return { name: header.name, savedAt: header.savedAt, editing: header.editing, digest: header.digest };
}

// One atomic file per draft. A length-prefixed header lets listing read
// only the title and timestamp, even for drafts containing large photos.
export class DraftStore {
  private readonly dir: string;
  constructor(root: string) { this.dir = path.join(root, 'drafts'); }

  private current(ref: DraftReference) {
    ensure(ref && typeof ref.id === 'string' && filePattern.test(ref.id + '.draft'), changed);
    ensure(entry(this.dir)?.isDirectory(), changed);
    const file = path.join(this.dir, ref.id + '.draft');
    const stat = entry(file);
    ensure(stat && stat.isFile() && revision(stat) === ref.revision, changed);
    return { file, stat };
  }

  private summary(file: string, id: string, stat: fs.Stats): DraftSummary {
    const base = { id, revision: revision(stat), bytes: stat.size };
    const fd = fs.openSync(file, 'r');
    try {
      const length = Buffer.alloc(4);
      ensure(fs.readSync(fd, length) === 4);
      const size = length.readUInt32BE();
      ensure(size > 0 && size <= maxHeader && size + 4 < stat.size);
      const header = Buffer.alloc(size);
      ensure(fs.readSync(fd, header) === size);
      const { name, savedAt, editing } = headerOf(header, id);
      ensure(stat.size <= maxSize);
      return { ...base, name, savedAt, editing };
    } catch (error) {
      if (!(error instanceof DraftError)) throw error;
      const future = error.message === newer;
      return { ...base, name: future ? '新版草稿' : '损坏的草稿', savedAt: stat.mtimeMs,
        editing: false, issue: future ? 'newer' : 'damaged' };
    } finally { fs.closeSync(fd); }
  }

  list(): DraftSummary[] {
    if (!entry(this.dir)) return [];
    cleanInterruptedWrites(this.dir);
    const items: DraftSummary[] = [];
    for (const item of fs.readdirSync(this.dir, { withFileTypes: true })) {
      const match = filePattern.exec(item.name);
      if (!match || !item.isFile()) continue;
      const file = path.join(this.dir, item.name);
      const stat = entry(file);
      if (stat?.isFile()) items.push(this.summary(file, match[1], stat));
    }
    return items.sort((a, b) => b.savedAt - a.savedAt);
  }

  open(ref: DraftReference): WorkshopDraft {
    const { file, stat } = this.current(ref);
    ensure(stat.size <= maxSize, oversized);
    const data = readRegular(file);
    ensure(data.length >= 4);
    const size = data.readUInt32BE();
    ensure(size > 0 && size <= maxHeader);
    const info = headerOf(data.subarray(4, 4 + size), ref.id);
    const body = data.subarray(4 + size);
    ensure(hash(body) === info.digest);
    const draft = documentOf(parse(body));
    ensure(draft.name === info.name && !!draft.target === info.editing);
    return draft;
  }

  save(value: unknown, ref?: DraftReference): DraftSummary {
    if (ref !== undefined) this.open(ref); // Never replace an unreadable or newer document.
    const draft = documentOf(value);
    const id = ref?.id ?? randomUUID();
    const file = path.join(this.dir, id + '.draft');
    const body = Buffer.from(JSON.stringify(draft));
    const header = Buffer.from(JSON.stringify({ version: 1, id, name: draft.name, savedAt: Date.now(),
      editing: !!draft.target, digest: hash(body) }));
    ensure(header.length <= maxHeader && 4 + header.length + body.length <= maxSize, oversized);
    const length = Buffer.alloc(4);
    length.writeUInt32BE(header.length);
    if (!entry(this.dir)) fs.mkdirSync(this.dir, { mode: 0o700 });
    writeVerified(file, Buffer.concat([length, header, body]), () => {
      if (ref) this.current(ref);
      else ensure(!entry(file), changed);
    });
    return this.summary(file, id, entry(file)!);
  }

  delete(ref: DraftReference) {
    const { file, stat } = this.current(ref);
    ensure(this.summary(file, ref.id, stat).issue !== 'newer', newer);
    fs.unlinkSync(file);
  }
}
