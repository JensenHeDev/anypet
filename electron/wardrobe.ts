import fs from 'node:fs';
import path from 'node:path';
import type { GlobalSettings, PetImageKey, PetPoseKey, PetProfile } from '../src/shared/types';
import type { StoredAi } from './aiCredentials';
import { entry, readRegular, StoreError } from './storeFiles';
import { isImageName, loadImage, saveImage, type VerifiedImages } from './petImages';

const POSE_KEYS: PetPoseKey[] = ['idle', 'walk', 'sleep', 'happy'];
// Both v1.3.1 and v1.4.0 wrote unversioned indexes. Progress is a separate file.
export const SCHEMA_VERSION = 1;
export const previousName = /^previous-[a-f0-9]{64}\.json$/;

interface StoredPet extends Omit<PetProfile, 'imageDataUrl' | 'poses' | 'originalImageDataUrl' | 'progress' | 'missingImages'> {
  imageFile: string;
  poseFiles?: Partial<Record<PetPoseKey, string>>;
  originalImageFile?: string;
}

export interface WardrobeIndex {
  schemaVersion?: number;
  previousIndex?: string;
  savedByVersion?: string;
  originalStamps?: Record<string, string>;
  restoreFrom?: string;
  memoryVersion?: 1;
  forgetMemoryOf?: string;
  pets: StoredPet[];
  settings: GlobalSettings & { aiCartoon?: StoredAi };
}

export function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value);
}

export function parseIndex(bytes: Buffer): WardrobeIndex {
  let raw: unknown;
  try {
    raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes));
  } catch {
    throw new StoreError('invalid-index');
  }
  if (!isRecord(raw)) throw new StoreError('invalid-index');
  const version = raw.schemaVersion === undefined ? 0 : raw.schemaVersion;
  if (typeof version !== 'number' || !Number.isSafeInteger(version) || version < 0) {
    throw new StoreError('invalid-index');
  }
  if (version > SCHEMA_VERSION || 'formatVersion' in raw || 'version' in raw ||
      (raw.memoryVersion !== undefined && raw.memoryVersion !== 1)) {
    throw new StoreError('newer-version');
  }
  if (!Array.isArray(raw.pets) || !isRecord(raw.settings) ||
      (raw.forgetMemoryOf !== undefined && (typeof raw.forgetMemoryOf !== 'string' ||
        !raw.forgetMemoryOf.trim() || raw.restoreFrom !== undefined)) ||
      [raw.previousIndex, raw.restoreFrom].some(name => name !== undefined &&
        (typeof name !== 'string' || !previousName.test(name)))) {
    throw new StoreError('invalid-index');
  }
  const { aiCartoon, reminders, lastStowedPetIds } = raw.settings;
  if ((aiCartoon != null && (!isRecord(aiCartoon) ||
        ['provider', 'model', 'baseUrl', 'apiKey', 'protectedKey'].some(k =>
          aiCartoon[k] != null && typeof aiCartoon[k] !== 'string'))) ||
      (reminders !== undefined && (!Array.isArray(reminders) || !reminders.every(isRecord))) ||
      (lastStowedPetIds !== undefined && (!Array.isArray(lastStowedPetIds) ||
        lastStowedPetIds.some(id => typeof id !== 'string')))) {
    throw new StoreError('invalid-index');
  }

  const ids = new Set<string>();
  for (const p of raw.pets) {
    if (!isRecord(p) || typeof p.id !== 'string' || !p.id.trim() || ids.has(p.id) ||
        typeof p.name !== 'string' || typeof p.active !== 'boolean' || !isRecord(p.eyes) ||
        !Number.isFinite(p.width) || !Number.isFinite(p.height) || !Number.isFinite(p.scale) ||
        !isImageName(p.imageFile) ||
        (p.customLines !== undefined && (!Array.isArray(p.customLines) ||
          p.customLines.some(line => typeof line !== 'string'))) ||
        (p.originalImageFile !== undefined && !isImageName(p.originalImageFile)) ||
        (p.clonedFrom !== undefined && typeof p.clonedFrom !== 'string') ||
        (p.poseFiles !== undefined && (!isRecord(p.poseFiles) ||
          Object.entries(p.poseFiles).some(([key, name]) =>
            !POSE_KEYS.includes(key as PetPoseKey) || !isImageName(name))))) {
      throw new StoreError('invalid-index');
    }
    ids.add(p.id);
  }
  return raw as unknown as WardrobeIndex;
}

export function readIndex(dir: string): WardrobeIndex {
  const file = path.join(dir, 'state.json');
  if (!entry(file)) throw new StoreError('missing-index');
  return parseIndex(readRegular(file));
}

export function assertCurrentIndex(dir: string, expected: WardrobeIndex): void {
  if (JSON.stringify(readIndex(dir)) !== JSON.stringify(expected)) throw new StoreError('changed');
}

export function loadPets(
  dir: string, index: WardrobeIndex, allowMissing = false, verified?: VerifiedImages, deferOriginals = false
): PetProfile[] {
  const images = path.join(dir, 'pets');
  const stat = entry(images);
  if (stat && !stat.isDirectory()) throw new StoreError('io');
  const urls = new Map<string, string>();
  return index.pets.map(({ imageFile, poseFiles, originalImageFile, ...pet }) => {
    const missing: PetImageKey[] = [];
    function image(name: string, key: PetImageKey) {
      if (!urls.has(name)) {
        try { urls.set(name, loadImage(images, name, verified)); }
        catch (error) {
          if (!allowMissing || !(error instanceof StoreError && error.code === 'invalid-image')) throw error;
          urls.set(name, '');
        }
      }
      const url = urls.get(name)!;
      if (!url) missing.push(key);
      return url;
    }
    const result: PetProfile = { ...pet, imageDataUrl: image(imageFile, 'main') };
    delete result.progress;
    delete result.originalImageDataUrl;
    delete result.poses;
    delete result.missingImages;
    for (const key of POSE_KEYS) {
      const file = poseFiles?.[key];
      if (file) {
        const url = image(file, key);
        if (url) (result.poses ??= {})[key] = url;
      }
    }
    if (originalImageFile && deferOriginals && !missing.length) {
      const stat = entry(path.join(images, originalImageFile));
      if (!stat?.isFile()) missing.push('original');
      else verified?.reuseOriginal(originalImageFile, stat, index.originalStamps?.[originalImageFile]);
    } else if (originalImageFile) {
      const url = image(originalImageFile, 'original');
      if (url) result.originalImageDataUrl = url;
    }
    if (missing.length) result.missingImages = missing;
    return result;
  });
}

// Only new or replaced slots enter the decoder and the content-addressed store.
// A batch may reuse a sprite for both the main image and the idle pose.
function imageWriter(dir: string, verified?: VerifiedImages) {
  const images = path.join(dir, 'pets');
  const names = new Map<string, string>();
  return (url: string, oldUrl?: string, oldFile?: string) => {
    if (oldFile && url === oldUrl) return oldFile;
    if (!names.size) {
      if (!entry(images)) fs.mkdirSync(images);
      if (!entry(images)?.isDirectory()) throw new StoreError('io');
    }
    if (!names.has(url)) names.set(url, saveImage(images, url, verified));
    return names.get(url)!;
  };
}

// Match by stable ID, never by array position. A new clone can start from
// its main pet's files even though it has no stored record of its own.
export function savePets(
  dir: string, pets: PetProfile[], verified?: VerifiedImages,
  baseline?: { index: WardrobeIndex; pets: PetProfile[] }
): StoredPet[] {
  const oldPets = new Map(baseline?.pets.map(p => [p.id, p]));
  const files = new Map(baseline?.index.pets.map(p => [p.id, p]));
  const image = imageWriter(dir, verified);
  return pets.map(profile => {
    const sourceId = oldPets.has(profile.id) ? profile.id : profile.clonedFrom ?? profile.id;
    const before = oldPets.get(sourceId);
    const prior = files.get(sourceId);
    if (prior && profile === before) return prior;
    const { progress, imageDataUrl, poses, originalImageDataUrl, missingImages, ...pet } = profile;
    if (prior && before && poses === before.poses && imageDataUrl === before.imageDataUrl &&
        originalImageDataUrl === before.originalImageDataUrl && pet.clonedFrom === before.clonedFrom) {
      // Profile-only change. Preserve even the unavailable slots by name.
      return { ...pet, imageFile: prior.imageFile, poseFiles: prior.poseFiles, originalImageFile: prior.originalImageFile };
    }
    const stored: StoredPet = { ...pet, imageFile: image(imageDataUrl, before?.imageDataUrl, prior?.imageFile) };
    // File references are assigned here, never accepted from a renderer.
    delete stored.poseFiles;
    delete stored.originalImageFile;
    for (const key of POSE_KEYS) {
      const url = poses?.[key];
      const name = url !== undefined ? image(url, before?.poses?.[key], prior?.poseFiles?.[key])
        : missingImages?.includes(key) && prior?.poseFiles?.[key];
      if (name) (stored.poseFiles ??= {})[key] = name;
    }
    if (!pet.clonedFrom) {
      if (originalImageDataUrl) {
        stored.originalImageFile = image(originalImageDataUrl, before?.originalImageDataUrl, prior?.originalImageFile);
      } else if (prior?.originalImageFile) {
        stored.originalImageFile = prior.originalImageFile;
      }
    }
    return stored;
  });
}

export function imageNames(index: WardrobeIndex): string[] {
  return index.pets.flatMap(p => [
    p.imageFile, ...Object.values(p.poseFiles ?? {}), ...(p.originalImageFile ? [p.originalImageFile] : []),
  ]);
}
