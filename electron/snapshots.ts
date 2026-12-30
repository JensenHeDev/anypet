import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import type { AppStatePayload, PetProfile, SnapshotInfo } from '../src/shared/types';
import { activities, moods, normalizeProgress, scalarFields as fields, type Progress } from '../src/shared/companion';
import { emptyMemoryFile, memoryFor, MemoryStore, parseMemory, type MemoryFile } from './memoryStore';
import { cleanInterruptedWrites, entry, readRegular, StoreError, writeVerified } from './storeFiles';
import { managedImage, VerifiedImages } from './petImages';
import {
  assertCurrentIndex, imageNames, isRecord, loadPets, parseIndex, previousName,
  readIndex, savePets, SCHEMA_VERSION, type WardrobeIndex,
} from './wardrobe';

export type Growth = Record<string, Progress>;
interface Snapshot extends WardrobeIndex {
  savedAt: number;
  progress: Growth;
  memory?: MemoryFile; // absent in pre-memory restore points
}
interface Point {
  id: string;
  data: Snapshot;
  complete: boolean;
}
const json = (data: unknown) => Buffer.from(JSON.stringify(data, null, 2));
const snapshotName = (bytes: Buffer) => 'previous-' + createHash('sha256').update(bytes).digest('hex') + '.json';

export function parseGrowth(raw: unknown): Growth {
  if (!isRecord(raw)) throw new StoreError('invalid-progress');
  const count = (n: unknown) => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;
  return Object.fromEntries(Object.entries(raw).map(([id, p]) => {
    if (!isRecord(p) || !count(p.points) || Number(p.points) > 100 || !isRecord(p.counts) ||
        (p.rewards !== undefined && !isRecord(p.rewards)) ||
        (p.lastDay !== undefined && typeof p.lastDay !== 'string') ||
        (p.mood !== undefined && (typeof p.mood !== 'string' || !Object.hasOwn(moods, p.mood))) ||
        (p.moodUntil !== undefined && !count(p.moodUntil))) throw new StoreError('invalid-progress');
    for (const fields of [p.counts, p.rewards]) {
      if (isRecord(fields) && Object.keys(activities).some(k => k in fields && !count(fields[k]))) {
        throw new StoreError('invalid-progress');
      }
    }
    return [id, normalizeProgress(p as Partial<Progress>)];
  }));
}

export function decodeGrowth(bytes: Buffer): Growth {
  try { return parseGrowth(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes))); }
  catch { throw new StoreError('invalid-progress'); }
}

export function growthOf(pets: PetProfile[]): Growth {
  return Object.fromEntries(pets.filter(p => !p.clonedFrom && p.progress).map(p => [p.id, p.progress!]));
}

function manifest(index: WardrobeIndex, progress: Growth, memory?: MemoryFile): Omit<Snapshot, 'savedAt'> {
  const s = index.settings;
  return {
    schemaVersion: index.schemaVersion ?? 0,
    pets: index.pets.map(p => ({
      ...fields(p, ['id', 'name', 'width', 'height', 'scale', 'liveliness', 'personality',
        'outlineEnabled', 'flipOnWalk', 'active', 'createdAt', 'clonedFrom', 'imageFile', 'originalImageFile']),
      eyes: fields(p.eyes, ['enabled', 'centerX', 'centerY', 'spacing', 'eyeSize', 'blushEnabled', 'style']),
      customLines: p.customLines?.slice(),
      poseFiles: p.poseFiles && fields(p.poseFiles, ['idle', 'walk', 'sleep', 'happy']),
    })),
    settings: {
      ...fields(s, ['lockedClickThrough', 'soundEnabled', 'groundOffset', 'petInteractionsEnabled',
        'autonomousEnabled', 'collisionsEnabled', 'movementMode', 'autoLaunch', 'bubblesEnabled',
        'lastSeenVersion', 'starPromptDismissed', 'autoDownloadUpdate',
        'lastUpdatePromptVersion', 'lastUpdatePromptAt']),
      lastStowedPetIds: s.lastStowedPetIds?.slice(),
      reminders: s.reminders?.map(r => fields(r, ['id', 'enabled', 'kind', 'time', 'weekdaysOnly',
        'intervalMinutes', 'message'])),
    },
    progress: parseGrowth(progress),
    ...(memory && { memoryVersion: 1, memory: parseMemory(memory) }),
  };
}

function parseSnapshot(bytes: Buffer): Snapshot {
  const raw = parseIndex(bytes) as Snapshot;
  if (!Number.isSafeInteger(raw.savedAt) || raw.savedAt <= 0) throw new StoreError('invalid-snapshot');
  if (raw.memoryVersion && !raw.memory) throw new StoreError('invalid-snapshot');
  return { ...manifest(raw, raw.progress, raw.memory), savedAt: raw.savedAt };
}

function readSnapshot(dir: string, id: string): Snapshot {
  if (!previousName.test(id)) throw new StoreError('invalid-snapshot');
  const bytes = readRegular(path.join(dir, id));
  if (snapshotName(bytes) !== id) throw new StoreError('invalid-snapshot');
  return parseSnapshot(bytes);
}

function knownFiles(dir: string) {
  return fs.readdirSync(dir).filter(name => previousName.test(name));
}

// Each pass examines a shared file once. Cleanup starts a fresh pass after
// the atomic index replacement, so a changed file is checked again.
function imageCheck(dir: string, verified = new VerifiedImages()) {
  const images = path.join(dir, 'pets');
  const stat = entry(images);
  if (stat && !stat.isDirectory()) throw new StoreError('io');
  const checked = new Map<string, boolean>();
  return (index: WardrobeIndex) => imageNames(index).every(name => {
    if (!checked.has(name)) checked.set(name, verified.available(images, name));
    return checked.get(name)!;
  });
}

// Directory discovery still works when state.json and its previousIndex are lost.
// Access errors abort rotation. A damaged file must not evict a good generation.
function points(dir: string, completeImages = imageCheck(dir)): Point[] {
  const list: Point[] = [];
  for (const id of knownFiles(dir)) {
    try {
      const data = readSnapshot(dir, id);
      const complete = completeImages(data);
      list.push({ id, data, complete });
    } catch (error) {
      if (!(error instanceof StoreError) || error.code === 'io' || error.code === 'newer-version') throw error;
    }
  }
  return list.sort((a, b) => b.data.savedAt - a.data.savedAt);
}

export function listSnapshots(dir: string, pets?: PetProfile[]): SnapshotInfo[] {
  if (!entry(dir)) return [];
  const all = points(dir);
  const valid = all.filter(p => p.complete).slice(0, 2);
  return [...valid, ...all.filter(p => !p.complete)].slice(0, 2).map(({ id, data, complete }) => ({
    id, savedAt: data.savedAt, canRestore: complete,
    petCount: data.pets.filter(p => !p.clonedFrom).length,
    growthCount: (pets ?? data.pets).filter(p => !p.clonedFrom && Object.hasOwn(data.progress, p.id)).length,
    ...(data.memory && { memoryCount: (pets ?? data.pets)
      .filter(p => !p.clonedFrom && Object.hasOwn(data.memory!.pets, p.id)).length }),
  }));
}

// A hash-verified manifest is enough to establish that growth existed.
// Missing progress must not force decoding every historical photo on startup.
export function hasGrowthHistory(dir: string, pets: PetProfile[]): boolean {
  return points(dir, () => true).some(({ data }) =>
    pets.some(p => !p.clonedFrom && Object.hasOwn(data.progress, p.id)));
}

function preserve(
  dir: string, index: WardrobeIndex, progress: Growth | null, memory: MemoryFile | null,
  verified = new VerifiedImages(), migrating = false, beforeSnapshot?: (name: string) => void
): string | undefined {
  if (progress === null || memory === null) return;
  const completeImages = imageCheck(dir, verified);
  if (!completeImages(index)) return;
  // Only migration converts legacy filenames. Even a partially repaired
  // wardrobe must not import its remaining photos on a settings change.
  const canonical = migrating && imageNames(index).some(name => !managedImage.test(name))
    ? { ...index, pets: savePets(dir, loadPets(dir, index), verified) } : index;
  const data = manifest(canonical, progress, memoryFor(index.pets, memory));
  const latest = points(dir, completeImages).find(p => p.complete);
  if (latest && json(manifest(latest.data, latest.data.progress, latest.data.memory)).equals(json(data))) return latest.id;
  const savedAt = Math.max(Date.now(), (latest?.data.savedAt ?? 0) + 1);
  const bytes = json({ ...data, savedAt });
  const id = snapshotName(bytes);
  if (beforeSnapshot && !entry(path.join(dir, id))) beforeSnapshot(id);
  writeVerified(path.join(dir, id), bytes, parseSnapshot);
  return id;
}

function cleanup(
  dir: string, current: WardrobeIndex, retired?: WardrobeIndex, clear = false, verified = new VerifiedImages()
): void {
  const retained = clear ? [] : points(dir, imageCheck(dir, verified)).filter(p => p.complete).slice(0, 2);
  const keep = new Set([current, ...retained.map(p => p.data)].flatMap(imageNames).map(s => s.toLowerCase()));
  const images = path.join(dir, 'pets');
  const files = knownFiles(dir).filter(id => !retained.some(p => p.id === id));
  cleanInterruptedWrites(dir);
  if (entry(images)?.isDirectory()) {
    cleanInterruptedWrites(images);
    // Unreadable originals can refer to any blob. Keep those until the user
    // explicitly clears local recovery data.
    const quarantined = fs.readdirSync(dir).some(n => n.startsWith('damaged-state-') && damagedName.test(n));
    const candidates = new Set<string>();
    if (clear || !quarantined) {
      if (retired) for (const name of imageNames(retired)) candidates.add(name);
      for (const name of fs.readdirSync(images)) if (managedImage.test(name)) candidates.add(name);
    }
    for (const name of candidates) {
      if (!keep.has(name.toLowerCase())) {
        const file = path.join(images, name);
        if (entry(file)?.isFile()) fs.unlinkSync(file);
        verified.forget(name);
      }
    }
  }
  for (const name of fs.readdirSync(dir)) {
    if (files.includes(name) || (clear && damagedName.test(name))) {
      const file = path.join(dir, name);
      if (entry(file)?.isFile()) fs.unlinkSync(file);
    }
  }
}

function afterCommit(dir: string, committed: WardrobeIndex, retired?: WardrobeIndex, verified?: VerifiedImages) {
  try { cleanup(dir, committed, retired, false, verified); }
  catch { console.warn('[AnyPet] 存档已提交，旧素材清理未完成。'); }
  return committed;
}

export function commitWardrobe(
  dir: string, payload: AppStatePayload, version: string, verified: VerifiedImages, memory: MemoryStore,
  current?: {
    index: WardrobeIndex; growth: Growth | null; pets?: PetProfile[]; forgetMemoryOf?: string;
    importing?: { beforeSnapshot: (name: string) => void; beforeIndex: () => void };
    openCredentials?: (index: WardrobeIndex) => WardrobeIndex;
  }
): WardrobeIndex {
  if (current) assertCurrentIndex(dir, current.index);
  memory.assertCurrent(dir);
  const baseline = current?.pets && { index: current.index, pets: current.pets };
  // Settings edits keep the live array. Avoid serializing any profiles or
  // passing image data to the writer, but still snapshot and commit atomically.
  const pets = baseline?.pets === payload.pets
    ? baseline.index.pets : savePets(dir, payload.pets, verified, baseline);
  const next: WardrobeIndex = {
    schemaVersion: SCHEMA_VERSION, savedByVersion: version,
    memoryVersion: memory.data ? 1 : current?.index.memoryVersion,
    forgetMemoryOf: current?.forgetMemoryOf,
    // Credentials never travel through the live settings or through a snapshot.
    settings: { ...payload.settings, aiCartoon: current?.index.settings.aiCartoon }, pets,
  };
  for (const { originalImageFile: name } of pets) {
    const stamp = name && verified.stamp(name);
    if (name && stamp && managedImage.test(name)) (next.originalStamps ??= {})[name] = stamp;
  }
  if (current) {
    const { index: expected, growth } = current;
    const { previousIndex, ...last } = expected;
    if (json(last).equals(json(next))) return current.openCredentials?.(expected) ?? expected;
    const before = preserve(dir, expected, growth, memory.data, verified, !baseline, current.importing?.beforeSnapshot);
    if (!before && !expected.schemaVersion) {
      // A manual edit may be the first write on a partially readable legacy
      // wardrobe. Keep its original references without rotating good points.
      keepDamaged(dir, 'state', json(manifest(expected, growth ?? {})));
    }
    next.previousIndex = before ?? previousIndex;
    assertCurrentIndex(dir, expected);
    if (current.openCredentials) {
      if (!before) throw new StoreError('invalid-snapshot');
      const migrated = current.openCredentials(expected);
      next.settings.aiCartoon = migrated.settings.aiCartoon;
      assertCurrentIndex(dir, migrated);
    }
  }
  // Publish the empty sidecar only after backing up the old wardrobe. A retry
  // before the index swap can use the same file without reseeding any pet.
  if (!current?.index.memoryVersion && memory.data) memory.save(dir, memory.data);
  memory.assertCurrent(dir);
  const committed = writeVerified(path.join(dir, 'state.json'), json(next), bytes => {
    const checked = parseIndex(bytes);
    // Stage and verify every other write first. A failed allocation must
    // not require extra disk space to restore an existing growth file.
    current?.importing?.beforeIndex();
    return checked;
  });
  return current ? afterCommit(dir, committed, current.index, verified) : committed;
}

const damagedName = /^damaged-(state|progress|memory)-[a-f0-9]{64}\.json$/;
export function hasRecoveryFiles(dir: string): boolean {
  return fs.readdirSync(dir).some(n => previousName.test(n) || damagedName.test(n));
}

export function clearSnapshots(dir: string, current: WardrobeIndex): WardrobeIndex {
  assertCurrentIndex(dir, current);
  const { previousIndex, ...index } = current;
  if (previousIndex) writeVerified(path.join(dir, 'state.json'), json(index), parseIndex);
  cleanup(dir, index, undefined, true);
  return index;
}

// Keep damaged originals separate from valid restore points. Redact every
// readable index. Unparseable originals must remain byte-for-byte recoverable.
function keepDamaged(dir: string, kind: 'state' | 'progress' | 'memory', redacted?: Buffer) {
  const file = path.join(dir, kind + '.json');
  if (entry(file)) {
    const bytes = redacted ?? readRegular(file);
    const hash = createHash('sha256').update(bytes).digest('hex');
    const target = path.join(dir, 'damaged-' + kind + '-' + hash + '.json');
    if (!entry(target)) writeVerified(target, bytes, () => undefined);
    else if (!readRegular(target).equals(bytes)) throw new StoreError('io');
  }
}

function writeGrowth(dir: string, growth: Growth) {
  return writeVerified(path.join(dir, 'progress.json'), Buffer.from(JSON.stringify(growth)), decodeGrowth);
}

// state.json is the commit point. Replay both sidecars before exposing any
// pets and retire the marker only after both verified writes have succeeded.
export function finishRestore(dir: string, current: WardrobeIndex, memory: MemoryStore): WardrobeIndex {
  if (!current.restoreFrom) return current;
  const target = readSnapshot(dir, current.restoreFrom);
  loadPets(dir, target);
  assertCurrentIndex(dir, current);
  writeGrowth(dir, target.progress);
  memory.save(dir, memoryFor(current.pets, target.memory ?? emptyMemoryFile()));
  const { restoreFrom, ...next } = current;
  next.memoryVersion = 1;
  const committed = writeVerified(path.join(dir, 'state.json'), json(next), parseIndex);
  return afterCommit(dir, committed);
}

export function restoreSnapshot(
  dir: string, id: string, version: string, expected: WardrobeIndex | null, growth: Growth | null,
  memory: MemoryStore,
  normalize: (index: WardrobeIndex, pets: PetProfile[]) => AppStatePayload
) {
  const data = readSnapshot(dir, id);
  const pets = loadPets(dir, data);
  for (const p of pets) if (!p.clonedFrom && Object.hasOwn(data.progress, p.id)) p.progress = data.progress[p.id];
  const payload = normalize(data, pets);
  if (expected) assertCurrentIndex(dir, expected);
  else {
    try {
      readIndex(dir);
      throw new StoreError('changed');
    } catch (e) {
      if (!(e instanceof StoreError && ['missing-index', 'invalid-index'].includes(e.code))) throw e;
    }
  }
  if (!expected) memory.open(dir);
  memory.assertCurrent(dir);
  const before = expected && preserve(dir, expected, growth, memory.data);
  if (!before) {
    keepDamaged(dir, 'state', expected ? json(manifest(expected, growth ?? {})) : undefined);
    keepDamaged(dir, 'progress');
    keepDamaged(dir, 'memory');
  }
  const next: WardrobeIndex = {
    schemaVersion: SCHEMA_VERSION, savedByVersion: version,
    settings: { ...payload.settings, aiCartoon: expected?.settings.aiCartoon },
    pets: savePets(dir, payload.pets), previousIndex: before ?? id, restoreFrom: id,
  };
  const committed = writeVerified(path.join(dir, 'state.json'), json(next), parseIndex);
  return finishRestore(dir, committed, memory);
}

export function restoreMemory(dir: string, id: string | undefined, current: WardrobeIndex, memory: MemoryStore) {
  assertCurrentIndex(dir, current);
  const target = id === undefined ? emptyMemoryFile() : readSnapshot(dir, id).memory;
  if (memory.data || !target) throw new StoreError('invalid-memory');
  memory.assertCurrent(dir);
  keepDamaged(dir, 'memory');
  memory.save(dir, memoryFor(current.pets, target));
}

// Expiry and single-pet erasure apply to local restore points too. Publish each
// new content-addressed manifest before unlinking its predecessor. Expiry is
// recalculated on boot. Explicit erasure also has a durable intent marker.
export function syncMemory(
  dir: string, current: WardrobeIndex, memory: MemoryStore, now: number, id = current.forgetMemoryOf
): WardrobeIndex {
  if (!memory.data) {
    if (id) throw new StoreError('invalid-memory');
    return current;
  }
  assertCurrentIndex(dir, current);
  const indexFile = path.join(dir, 'state.json');
  const commit = (next: WardrobeIndex) => {
    assertCurrentIndex(dir, current);
    memory.assertCurrent(dir);
    current = writeVerified(indexFile, json(next), parseIndex);
  };
  if (id && !current.forgetMemoryOf) commit({ ...current, forgetMemoryOf: id });
  const live = memoryFor(current.pets, memory.data, now);
  // Clearing a living pet leaves its switches alone. Deleted pets have no entry.
  if (id && Object.hasOwn(live.pets, id)) {
    live.pets[id] = { ...live.pets[id], days: [], milestones: [] };
  }
  memory.save(dir, live);
  // A snapshot may still contain the deleted pet's sprite. Do not let a
  // restore resurrect its partnerships. Clearing recent history on a living
  // pet, on the other hand, preserves lifetime counts.
  const deletedId = id && !current.pets.some(p => p.id === id && !p.clonedFrom) ? id : undefined;
  for (const point of points(dir, () => true)) {
    const { data } = point;
    if (!data.memory) continue;
    const next = memoryFor(data.pets, data.memory, now, deletedId);
    if (id) delete next.pets[id];
    if (json(next).equals(json(data.memory))) continue;
    data.memory = next;
    const bytes = json(data);
    const replacement = snapshotName(bytes);
    writeVerified(path.join(dir, replacement), bytes, parseSnapshot);
    if (current.previousIndex === point.id) commit({ ...current, previousIndex: replacement });
    fs.unlinkSync(path.join(dir, point.id));
  }
  if (id) {
    cleanInterruptedWrites(dir);
    const { forgetMemoryOf, ...done } = current;
    commit(done);
  }
  return current;
}

export function restoreGrowth(dir: string, id: string, current: WardrobeIndex, pets: PetProfile[]) {
  assertCurrentIndex(dir, current);
  const { progress } = readSnapshot(dir, id);
  const matches = pets.filter(p => !p.clonedFrom && Object.hasOwn(progress, p.id));
  if (!matches.length) throw new StoreError('invalid-progress');
  keepDamaged(dir, 'progress');
  writeGrowth(dir, Object.fromEntries(matches.map(p => [p.id, progress[p.id]])));
}
