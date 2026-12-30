import fs from 'node:fs';
import path from 'node:path';
import { createHash } from 'node:crypto';
import { activities, levels, type Activity, type Progress } from '../src/shared/companion';
import {
  isToy, milestoneLimit, recentMemory, type MemoryDay, type Milestone, type PetMemory,
} from '../src/shared/memory';
import { entry, readRegular, StoreError, writeVerified } from './storeFiles';
import { isRecord, type WardrobeIndex } from './wardrobe';

export interface MemoryFile {
  schemaVersion: 1;
  pets: Record<string, PetMemory>;
  // Lifetime totals are independent of either pet's seven-day history.
  // Keep this absent on old saves, including pending interaction digests.
  partnerships?: Partnership[];
}

interface Partnership {
  first: string;
  second: string;
  games: number;
}

export const emptyMemoryFile = (): MemoryFile => ({ schemaVersion: 1, pets: {} });
const filename = (dir: string) => path.join(dir, 'memory.json');
const pendingFile = (dir: string) => path.join(dir, 'pending-interaction.json');
const digest = (bytes?: Buffer) => bytes ? createHash('sha256').update(bytes).digest('hex') : null;
const invalid = (): never => { throw new StoreError('invalid-memory'); };
const count = (n: unknown): n is number => typeof n === 'number' && Number.isSafeInteger(n) && n >= 0;

function parsePartnerships(raw: unknown): Partnership[] {
  if (!Array.isArray(raw)) return invalid();
  const seen = new Set<string>();
  return raw.map(pair => {
    if (!isRecord(pair)) return invalid();
    const { first, second, games } = pair;
    if (typeof first !== 'string' || typeof second !== 'string' || !first.trim() || !second.trim() ||
        first >= second || !count(games) || !games) return invalid();
    const key = JSON.stringify([first, second]);
    if (seen.has(key)) return invalid();
    seen.add(key);
    return { first, second, games };
  });
}

// Only mutate the next transaction, never a pair shared with the live file.
export function addSharedGame(next: MemoryFile, owner: string, partner: string): number {
  const [first, second] = owner < partner ? [owner, partner] : [partner, owner];
  const pairs = next.partnerships ??= [];
  const i = pairs.findIndex(p => p.first === first && p.second === second);
  const games = Math.min(Number.MAX_SAFE_INTEGER, (pairs[i]?.games ?? 0) + 1);
  pairs[i < 0 ? pairs.length : i] = { first, second, games };
  return games;
}

function dateKey(day: unknown): string {
  if (typeof day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(day)) return invalid();
  const date = new Date(day + 'T00:00:00Z');
  if (!Number.isFinite(date.getTime()) || date.toISOString().slice(0, 10) !== day) return invalid();
  return day;
}

function parseDay(raw: unknown): MemoryDay {
  if (!isRecord(raw) || !isRecord(raw.counts) || !isRecord(raw.lastPlayedAt)) return invalid();
  const counts = {} as Progress['counts'];
  const lastPlayedAt: MemoryDay['lastPlayedAt'] = {};
  for (const key of Object.keys(activities) as (keyof typeof activities)[]) {
    const value = raw.counts[key];
    if (!count(value)) return invalid();
    counts[key] = value;
    if (isToy(key) && value) {
      const time = raw.lastPlayedAt[key];
      if (!count(time) || !Number.isFinite(new Date(time).getTime())) return invalid();
      lastPlayedAt[key] = time;
    }
  }
  const result: MemoryDay = { day: dateKey(raw.day), counts, lastPlayedAt };
  // Preserve the exact legacy representation for uncommitted interaction digests.
  if (Array.isArray(raw.recentActions)) {
    const ordered = new Set<Activity>();
    for (const key of raw.recentActions) {
      if (typeof key === 'string' && Object.hasOwn(activities, key) && counts[key as Activity]) {
        ordered.add(key as Activity);
        if (ordered.size === 2) break;
      }
    }
    result.recentActions = [...ordered];
  }
  return result;
}

function parseMilestone(raw: unknown): Milestone {
  if (!isRecord(raw)) return invalid();
  const day = dateKey(raw.day);
  if (raw.kind === 'first' && isToy(raw.toy)) return { kind: 'first', day, toy: raw.toy };
  if (raw.kind === 'ball' && (raw.count === 10 || raw.count === 50)) return { kind: 'ball', day, count: raw.count };
  if (raw.kind === 'level' && count(raw.level) && raw.level > 0 && raw.level <= levels.length) {
    return { kind: 'level', day, level: raw.level };
  }
  return invalid();
}

// Rebuild every field, even in a snapshot. No arbitrary text or nested data
// from a file or a caller is carried through to a new generation.
export function parseMemory(raw: unknown): MemoryFile {
  if (isRecord(raw) && typeof raw.schemaVersion === 'number' && raw.schemaVersion > 1) {
    throw new StoreError('newer-version');
  }
  if (!isRecord(raw) || raw.schemaVersion !== 1 || !isRecord(raw.pets)) return invalid();
  const pets = Object.entries(raw.pets).map(([id, pet]) => {
    if (!id.trim() || !isRecord(pet) || typeof pet.recording !== 'boolean' ||
        typeof pet.invitations !== 'boolean' || !Array.isArray(pet.days) || !Array.isArray(pet.milestones)) {
      return invalid();
    }
    const days = pet.days.map(parseDay).sort((a, b) => b.day.localeCompare(a.day));
    if (days.some((d, i) => d.day === days[i - 1]?.day)) return invalid();
    return [id, {
      recording: pet.recording, invitations: pet.recording && pet.invitations,
      days, milestones: pet.milestones.slice(-milestoneLimit).map(parseMilestone),
    }] as const;
  });
  const partnerships = raw.partnerships === undefined ? undefined : parsePartnerships(raw.partnerships);
  return { schemaVersion: 1, pets: Object.fromEntries(pets),
    ...(partnerships?.length && { partnerships }) };
}

export function memoryFor(
  pets: { id: string; clonedFrom?: string }[], data: MemoryFile, now = Date.now(), deletedId?: string
): MemoryFile {
  const mains = new Set(pets.filter(p => !p.clonedFrom && p.id !== deletedId).map(p => p.id));
  const entries = [...mains].filter(id => Object.hasOwn(data.pets, id))
    .map(id => [id, recentMemory(data.pets[id], now)]);
  const partnerships = data.partnerships?.filter(p => mains.has(p.first) && mains.has(p.second));
  return { schemaVersion: 1, pets: Object.fromEntries(entries),
    ...(partnerships?.length && { partnerships }) };
}

function decodeMemory(bytes: Buffer): MemoryFile {
  let raw: unknown;
  try { raw = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(bytes)); }
  catch { return invalid(); }
  return parseMemory(raw);
}

function readBytes(dir: string) {
  const file = filename(dir);
  return entry(file) ? readRegular(file) : undefined;
}

// The live store belongs to the main process only. Keep even corrupt bytes as
// an optimistic concurrency check until an explicit recovery replaces them.
export class MemoryStore {
  private bytes?: Buffer;
  private pending = false;
  data: MemoryFile | null = emptyMemoryFile();

  open(dir: string, index?: WardrobeIndex) {
    this.bytes = readBytes(dir);
    try {
      if (!this.bytes && index?.memoryVersion) return invalid();
      this.data = this.bytes ? decodeMemory(this.bytes) : emptyMemoryFile();
    } catch (error) {
      if (!(error instanceof StoreError && error.code === 'invalid-memory')) throw error;
      this.data = null;
    }
    this.pending = !!entry(pendingFile(dir));
    this.finishInteraction(dir);
  }

  // progress.json is the commit point. Stage only the next structured memory
  // and file fingerprints, never images, settings or a copy of growth history.
  // On interruption either discard an uncommitted play or finish it exactly once.
  commitInteraction(
    dir: string, next: MemoryFile, before: Buffer | undefined, after: Buffer, publishGrowth: () => void
  ) {
    const file = pendingFile(dir);
    if (this.pending || entry(file)) throw new StoreError('changed');
    const memory = parseMemory(next);
    const intent = {
      version: 1, before: digest(before), after: digest(after), previous: digest(this.bytes),
      target: digest(Buffer.from(JSON.stringify(memory))), memory,
    };
    this.assertCurrent(dir);
    writeVerified(file, Buffer.from(JSON.stringify(intent)), bytes => {
      this.assertCurrent(dir);
      if (entry(file)) throw new StoreError('changed');
      return JSON.parse(bytes.toString());
    });
    this.pending = true;
    try {
      publishGrowth();
    } catch (error) {
      // The verified atomic growth writer rejected the change before rename.
      fs.unlinkSync(file);
      this.pending = false;
      throw error;
    }
    try {
      this.save(dir, memory);
      fs.unlinkSync(file);
      this.pending = false;
    } catch {
      // Growth is durable. Keep the intent and retry before any further
      // publication, snapshot, erasure or after a restart.
      console.warn('[AnyPet] 互动记忆待写入，将在下次访问时重试。');
    }
  }

  finishInteraction(dir: string) {
    if (!this.pending) return;
    const file = pendingFile(dir);
    const intent: unknown = JSON.parse(readRegular(file).toString());
    if (!isRecord(intent) || intent.version !== 1) throw new StoreError('invalid-memory');
    const memory = parseMemory(intent.memory);
    if (intent.target !== digest(Buffer.from(JSON.stringify(memory)))) throw new StoreError('invalid-memory');
    const growthFile = path.join(dir, 'progress.json');
    const growth = digest(entry(growthFile) ? readRegular(growthFile) : undefined);
    this.assertCurrent(dir);
    const current = digest(this.bytes);
    if (growth === intent.after) {
      if (current !== intent.previous && current !== intent.target) throw new StoreError('changed');
      this.save(dir, memory);
    } else if (growth !== intent.before || current !== intent.previous) {
      throw new StoreError('changed');
    }
    fs.unlinkSync(file);
    this.pending = false;
  }

  assertCurrent(dir: string) {
    if (!this.pending && entry(pendingFile(dir))) throw new StoreError('changed');
    const bytes = readBytes(dir);
    if (bytes ? !this.bytes?.equals(bytes) : this.bytes) throw new StoreError('changed');
  }

  save(dir: string, next: MemoryFile) {
    const data = parseMemory(next);
    const bytes = Buffer.from(JSON.stringify(data));
    this.assertCurrent(dir);
    if (this.bytes?.equals(bytes)) return;
    this.data = writeVerified(filename(dir), bytes, saved => {
      const parsed = decodeMemory(saved);
      this.assertCurrent(dir);
      return parsed;
    });
    this.bytes = bytes;
  }
}
