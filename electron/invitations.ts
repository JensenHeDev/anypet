import path from 'node:path';
import {
  allowInvitations, invitationDuration, invitationWait, type InvitationResult, type PlayInvitation,
} from '../src/shared/invitations';
import { localDay, type PetMemory, type Toy } from '../src/shared/memory';
import type { AppStatePayload } from '../src/shared/types';
import type { PetStore } from './petStore';
import { entry, readRegular, StoreError, writeVerified } from './storeFiles';

function yesterday(memory: PetMemory | undefined, day: string) {
  if (!memory?.recording || !memory.invitations) return;
  const facts = memory.days.find(d => d.day === day);
  if (!facts) return;
  const toys: Toy[] = ['ball', 'food', 'box'];
  // Multiple completions can share a wall-clock millisecond. Only the
  // recorded order can break that tie. Legacy summaries keep stable order.
  const order = (toy: Toy) => {
    const index = facts.recentActions?.indexOf(toy) ?? -1;
    return index < 0 ? Number.MAX_SAFE_INTEGER : index;
  };
  const [toy] = toys.sort((a, b) => facts.counts[b] - facts.counts[a] ||
    (facts.lastPlayedAt[b] ?? 0) - (facts.lastPlayedAt[a] ?? 0) || order(a) - order(b));
  if (!facts.counts[toy]) return;
  // The most recent game need not be the most frequent one.
  return { toy, count: facts.counts[toy], last: Math.max(...Object.values(facts.lastPlayedAt)) };
}

function readDay(bytes: Buffer): string {
  const value = JSON.parse(bytes.toString('utf8'));
  if (value?.schemaVersion !== 1 || typeof value.day !== 'string' || !/^\d{4}-\d{2}-\d{2}$/.test(value.day) ||
      new Date(value.day + 'T00:00:00Z').toISOString().slice(0, 10) !== value.day) throw new StoreError('io');
  return value.day;
}

/** One main-process owner, independent of the renderer and of restorable snapshots. */
export class DailyInvitations {
  private readonly file: string;
  private readonly readyAt: number;
  private lastDay = '';
  private pending?: {
    offer: PlayInvitation;
    deadline: number;
    mode: AppStatePayload['settings']['movementMode'];
    withdraw?: () => void;
  };

  constructor(
    dir: string, private readonly store: PetStore,
    private readonly monotonic = () => performance.now()
  ) {
    this.file = path.join(dir, 'invitation-day.json');
    this.readyAt = monotonic() + invitationWait;
  }

  request(idleIds: unknown, withdraw?: () => void): InvitationResult {
    if (!Array.isArray(idleIds) || !idleIds.length || !idleIds.every(id => typeof id === 'string')) return null;
    const retryMs = this.readyAt - this.monotonic();
    if (retryMs > 0) return { retryMs };
    if (this.store.recovering) return { retryMs: 1000 };
    const now = Date.now(), day = localDay(now);
    if (day <= this.lastDay) return null;
    const { pets, settings } = this.store.loadState();
    if (!allowInvitations(settings)) return null;
    const idle = new Set(idleIds);
    const previous = localDay(now, -1);
    let best: { petId: string; toy: Toy; count: number; last: number } | undefined;
    let busy = false;
    try {
      for (const pet of pets) {
        if (!pet.active || !pet.imageDataUrl || pet.clonedFrom) continue;
        const fact = yesterday(this.store.getMemory(pet.id), previous);
        if (!fact) continue;
        if (!idle.has(pet.id)) { busy = true; continue; }
        if (!best || fact.last > best.last) best = { petId: pet.id, ...fact };
      }
      if (!best) return busy ? { retryMs: 1000 } : null;
      // Consume before returning to the renderer. A crash, reminder or stale
      // response may cost this offer, but can never cause a second prompt.
      if (entry(this.file)) {
        this.lastDay = readDay(readRegular(this.file));
        if (day <= this.lastDay) return null;
      }
      if (localDay(Date.now()) !== day) return { retryMs: 1000 };
      this.lastDay = writeVerified(this.file, Buffer.from(JSON.stringify({ schemaVersion: 1, day })), readDay);
    } catch {
      // Fail closed on unreadable history or an uncommitted daily limit.
      return null;
    }
    const { petId, toy, count } = best;
    const offer = { petId, toy, count, day, expiresAt: Date.now() + invitationDuration };
    this.pending = { offer, deadline: this.monotonic() + invitationDuration, mode: settings.movementMode, withdraw };
    return { ...offer };
  }

  cancel(petId?: string) {
    if (!this.pending || (petId !== undefined && petId !== this.pending.offer.petId)) return;
    const { withdraw } = this.pending;
    this.pending = undefined;
    // A destroyed renderer cannot invalidate a wardrobe commit or erasure.
    try { withdraw?.(); } catch { /* the offer is already invalid in the main process */ }
  }

  stateChanged({ settings, pets }: AppStatePayload) {
    if (!this.pending) return;
    const { offer, mode } = this.pending;
    if (!allowInvitations(settings) || settings.movementMode !== mode ||
        !pets.some(p => p.id === offer.petId && p.active && p.imageDataUrl && !p.clonedFrom)) this.cancel();
  }

  answer(id: string, day: string, accept: boolean): boolean {
    const pending = this.pending;
    if (!pending || pending.offer.petId !== id || pending.offer.day !== day) return false;
    this.pending = undefined;
    const now = Date.now(), { offer } = pending;
    if (accept !== true || this.store.recovering || this.monotonic() >= pending.deadline ||
        now >= offer.expiresAt || day !== localDay(now)) return false;
    const { settings, pets } = this.store.loadState();
    if (!allowInvitations(settings) || settings.movementMode !== pending.mode ||
        !pets.some(p => p.id === id && p.active && p.imageDataUrl && !p.clonedFrom)) return false;
    try {
      const fact = yesterday(this.store.getMemory(id), localDay(now, -1));
      return fact?.toy === offer.toy && fact.count === offer.count;
    } catch { return false; }
  }
}
