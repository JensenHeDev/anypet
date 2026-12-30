import { nativeImage } from 'electron';
import { DOMParser, XMLSerializer } from '@xmldom/xmldom';
import { createHash } from 'node:crypto';
import type { Stats } from 'node:fs';
import path from 'node:path';
import { entry, readRegular, StoreError, writeVerified } from './storeFiles';

const formats = { png: 'png', jpeg: 'jpg', jpg: 'jpg', 'svg+xml': 'svg' };
const thumbSize = 144;

export function thumbnail(url: string): string {
  if (!url) return '';
  // Electron's nativeImage cannot decode SVG. Keep small vector sprites
  // (including the two built-ins) scalable, with a bounded viewport and size.
  if (url.startsWith('data:image/svg+xml;')) {
    if (url.length > 32_768) return 'data:image/svg+xml,' + encodeURIComponent(
      '<svg xmlns="http://www.w3.org/2000/svg" width="144" height="144"><text x="30" y="98" font-size="72">🐾</text></svg>');
    const xml = Buffer.from(url.slice(url.indexOf(',') + 1), 'base64').toString();
    const svg = new DOMParser().parseFromString(xml, 'image/svg+xml').documentElement;
    if (!svg.hasAttribute('viewBox')) {
      const width = parseFloat(svg.getAttribute('width') || '') || thumbSize;
      const height = parseFloat(svg.getAttribute('height') || '') || thumbSize;
      svg.setAttribute('viewBox', '0 0 ' + width + ' ' + height);
    }
    for (const key of ['width', 'height']) svg.setAttribute(key, String(thumbSize));
    const scaled = new XMLSerializer().serializeToString(svg).replace(/<!--[\s\S]*?-->/g, '');
    return 'data:image/svg+xml;base64,' + Buffer.from(scaled).toString('base64');
  }
  const image = nativeImage.createFromDataURL(url);
  const { width, height } = image.getSize();
  const scaled = Math.max(width, height) > thumbSize
    ? image.resize(width >= height ? { width: thumbSize } : { height: thumbSize }) : image;
  return scaled.toDataURL();
}
export const managedImage = /^asset-[a-f0-9]{64}\.(png|jpg|svg)$/;

export function isImageName(file: unknown): file is string {
  return typeof file === 'string' && /^[^\\/:*?"<>|\x00-\x1f]+\.(png|jpe?g|svg)$/i.test(file);
}

function digest(bytes: Buffer): string {
  return createHash('sha256').update(bytes).digest('hex');
}

export function assetName(bytes: Buffer, ext: string) {
  return 'asset-' + digest(bytes) + '.' + ext;
}

export function checkImage(bytes: Buffer, ext: string): void {
  // nativeImage supports PNG/JPEG. SVG (including both starter pets) is XML.
  try {
    if (ext === 'svg') {
      const xml = new TextDecoder('utf-8', { fatal: true }).decode(bytes);
      let invalid = false;
      const doc = new DOMParser({ errorHandler: () => { invalid = true; } })
        .parseFromString(xml, 'image/svg+xml');
      if (!invalid && doc.documentElement?.localName === 'svg' &&
          doc.documentElement.namespaceURI === 'http://www.w3.org/2000/svg') return;
    } else {
      const png = ext === 'png';
      const complete = png
        ? bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex')) &&
          bytes.subarray(-12).equals(Buffer.from('0000000049454e44ae426082', 'hex'))
        : bytes[0] === 0xff && bytes[1] === 0xd8 && bytes.lastIndexOf(Buffer.from([0xff, 0xd9])) > 1;
      if (complete && !nativeImage.createFromBuffer(bytes).isEmpty()) return;
    }
  } catch { /* never expose parser output or image contents */ }
  throw new StoreError('invalid-image');
}

// Only snapshot rotation can reuse a check. Opening an image (including for
// recovery) always reads and verifies its bytes. For deferred originals the
// live index can carry a file stamp, never image data, across a cold start.
export class VerifiedImages {
  private readonly files = new Map<string, Stats>();

  stamp(name: string): string | undefined {
    const stat = this.files.get(name);
    return stat && [stat.dev, stat.ino, stat.size, stat.ctimeMs, stat.mtimeMs].join(':');
  }

  reuseOriginal(name: string, stat: Stats, expected?: string): void {
    if (!managedImage.test(name) || !expected) return;
    this.remember(name, stat);
    if (this.stamp(name) !== expected) this.forget(name);
  }

  remember(name: string, stat: Stats): void {
    this.files.set(name, stat);
  }

  forget(name: string): void {
    this.files.delete(name);
  }

  available(dir: string, name: string): boolean {
    const stat = entry(path.join(dir, name));
    if (!stat?.isFile()) return false;
    const prior = this.files.get(name);
    if (prior && prior.dev === stat.dev && prior.ino === stat.ino && prior.size === stat.size &&
        prior.ctimeMs === stat.ctimeMs && prior.mtimeMs === stat.mtimeMs) return true;
    try {
      readChecked(dir, name);
      this.remember(name, stat);
      return true;
    } catch (error) {
      if (error instanceof StoreError && error.code === 'invalid-image') return false;
      throw error;
    }
  }
}

function readChecked(dir: string, name: string) {
  const file = path.join(dir, name);
  const bytes = readRegular(file);
  const ext = path.extname(name).slice(1).toLowerCase();
  if (managedImage.test(name) && name !== assetName(bytes, ext)) {
    throw new StoreError('invalid-image');
  }
  checkImage(bytes, ext);
  return { bytes, ext };
}

export function loadImage(dir: string, name: string, verified?: VerifiedImages): string {
  const stat = entry(path.join(dir, name));
  if (!stat?.isFile()) throw new StoreError('invalid-image');
  const { bytes, ext } = readChecked(dir, name);
  verified?.remember(name, stat);
  const type = ext === 'svg' ? 'svg+xml' : ext === 'png' ? 'png' : 'jpeg';
  return 'data:image/' + type + ';base64,' + bytes.toString('base64');
}

export function decodeImageDataUrl(dataUrl: string) {
  const match = /^data:image\/(png|jpe?g|svg\+xml);base64,/.exec(dataUrl);
  if (!match) throw new StoreError('invalid-image');
  const ext = formats[match[1] as keyof typeof formats];
  const base64 = dataUrl.slice(match[0].length);
  const bytes = Buffer.from(base64, 'base64');
  if (!bytes.length || bytes.toString('base64') !== base64) throw new StoreError('invalid-image');
  return { bytes, ext };
}

export function saveImage(dir: string, dataUrl: string, verified?: VerifiedImages): string {
  const { bytes, ext } = decodeImageDataUrl(dataUrl);
  const name = assetName(bytes, ext);
  const file = path.join(dir, name);
  if (entry(file)) {
    if (readRegular(file).equals(bytes)) checkImage(bytes, ext);
    // A previously damaged content-addressed file can be repaired only with
    // the exact content its name commits to, after successful decode.
    else writeVerified(file, bytes, saved => checkImage(saved, ext));
  } else {
    writeVerified(file, bytes, saved => checkImage(saved, ext));
  }
  if (verified) {
    const stat = entry(file);
    if (!stat?.isFile()) throw new StoreError('io');
    verified.remember(name, stat);
  }
  return name;
}
