import { app } from 'electron';
import { randomUUID } from 'node:crypto';
import { isDeepStrictEqual } from 'node:util';
import { reminderTemplates, validReminder } from '../src/shared/reminderTemplates';
import { finishImport, prepareImport } from './packCommit';
import path from 'node:path';
import {
  AiChange, AiChangeResult, AiStatus,
  AppStatePayload,
  GlobalSettings,
  PetProfile,
  PetReminderRule,
  RecoveryInfo,
} from '../src/shared/types';
import { DEFAULT_LANGUAGE, formatText, languageForLocale, translateText, isAppLanguage, type AppLanguage } from '../src/shared/i18n';
import {
  activities, moods, normalizeProgress, personality, record, withMood,
  type Activity, type Progress, type StageReaction,
} from '../src/shared/companion';
import {
  changeMemoryOptions, earnedMilestones, emptyMemory, localDay, recentMemory, recordMemory,
  type MemoryOptions, type Milestone, type PetMemory,
} from '../src/shared/memory';
import { createStarterPets } from './starterPets';
import { AiCredentials, type KeyProtection } from './aiCredentials';
import { loadImage, VerifiedImages } from './petImages';
import { entry, openDirectory, readRegular, StoreError, writeVerified } from './storeFiles';
import { assertCurrentIndex, isRecord, loadPets, readIndex, type WardrobeIndex } from './wardrobe';
import { addSharedGame, memoryFor, MemoryStore } from './memoryStore';
import { DailyInvitations } from './invitations';
import { DraftStore } from './draftStore';
import {
  clearSnapshots, commitWardrobe, decodeGrowth, finishRestore, growthOf,
  hasGrowthHistory, hasRecoveryFiles, listSnapshots, restoreGrowth, restoreMemory, restoreSnapshot, syncMemory,
} from './snapshots';

function isUserReminder(rule: PetReminderRule) {
  const template = reminderTemplates.find(t => t.legacyId === rule.id);
  return !template || !isDeepStrictEqual(rule, { id: rule.id, enabled: false, ...template.preset });
}

// Keep temporary absences (stow, missing image) distinct from a deleted recipient.
// Apply to stale editor submissions as well as stored references.
function resolveRecipients(rules: PetReminderRule[], pets: PetProfile[]) {
  const mains = new Set(pets.filter(p => !p.clonedFrom).map(p => p.id));
  return rules.map(rule => {
    if (rule.petId === undefined || mains.has(rule.petId)) return rule;
    const { petId, ...automatic } = rule;
    return automatic;
  });
}

export function systemLanguage(): AppLanguage {
  try {
    return languageForLocale(app.getLocale());
  } catch {
    return DEFAULT_LANGUAGE;
  }
}

const DEFAULT_SETTINGS: GlobalSettings = {
  language: DEFAULT_LANGUAGE,
  lockedClickThrough: false,
  soundEnabled: true,
  groundOffset: 0,
  petInteractionsEnabled: true,
  movementMode: 'roam',
  lastStowedPetIds: [],
  autoLaunch: false,
  bubblesEnabled: true,
  autoDownloadUpdate: false,
};

function retainMissingReferences(previous: PetProfile, edited: PetProfile) {
  const missing = previous.missingImages?.filter(key => key === 'main' ? !edited.imageDataUrl
    : key === 'original' ? !edited.originalImageDataUrl : !edited.poses?.[key]);
  if (missing?.length) edited.missingImages = missing;
  else delete edited.missingImages;
}

export class PetStore {
  readonly drafts: DraftStore;
  readonly invitations: DailyInvitations;
  private readonly credentials: AiCredentials;
  private readonly baseDir: string;
  private readonly legacyDir: string;
  private readonly version: string;
  private progressTimer?: ReturnType<typeof setTimeout>;
  private progressReadable = true;
  private progressBytes?: Buffer;
  private memory = new MemoryStore();
  private memoryDay?: string;
  private state: AppStatePayload | null = null;
  private index: WardrobeIndex | null = null;
  private verified = new VerifiedImages();
  private paused = false;
  private failure?: StoreError;
  private openedCurrentDirectory = false;

  constructor(paths = {
    userData: app.getPath('userData'), appData: app.getPath('appData'), version: app.getVersion(),
  }, protection?: KeyProtection, monotonic?: () => number) {
    this.credentials = new AiCredentials(protection);
    this.baseDir = path.join(paths.userData, 'anypet-data');
    this.drafts = new DraftStore(this.baseDir);
    this.invitations = new DailyInvitations(this.baseDir, this, monotonic);
    this.legacyDir = path.join(paths.appData, 'anypet-desktop', 'anypet-data');
    this.version = paths.version;
  }

  // Only the open picker needs counts, and only for its visible candidates.
  public partnerCounts(id: string): [string, number][] | null {
    if (this.paused) return null;
    const { pets, settings } = this.loadState();
    const active = new Set(pets.filter(p => p.active && p.imageDataUrl && !p.clonedFrom).map(p => p.id));
    if (settings.lockedClickThrough || !active.has(id) || !this.progressReadable || !this.memory.data) return null;
    this.index = this.refreshMemory(this.baseDir, this.index!, Date.now());
    const result: [string, number][] = [];
    for (const { first, second, games } of this.memory.data.partnerships ?? []) {
      const other = first === id ? second : second === id ? first : undefined;
      if (other && active.has(other)) result.push([other, games]);
    }
    return result;
  }

  public recordReaction(id: string, reaction: StageReaction): Progress | undefined {
    return this.acceptReaction(id, reaction)?.progress;
  }

  public recordCatch(id: string, partnerId: string, reaction: StageReaction) {
    if (this.paused || typeof partnerId !== 'string' || partnerId === id ||
        reaction?.completion?.action !== 'ball' ||
        !this.loadState().pets.some(p => p.id === partnerId && p.active && p.imageDataUrl && !p.clonedFrom)) return;
    return this.acceptReaction(id, reaction, partnerId);
  }

  // Only the active main pet can report a completion. The renderer supplies
  // neither points nor dates. A replay, gap or stale counter is a no-op.
  private acceptReaction(id: string, reaction: StageReaction, partnerId?: string):
    { progress: Progress; games?: number } | undefined {
    if (this.paused || !isRecord(reaction) || typeof reaction.mood !== 'string' ||
        !Object.hasOwn(moods, reaction.mood)) return;
    const { pets, settings } = this.loadState();
    const pet = pets.find(p => p.id === id && p.active && p.imageDataUrl && !p.clonedFrom);
    if (!pet || !this.progressReadable) return;
    const now = Date.now();
    const before = normalizeProgress(pet.progress);
    const { completion, mood } = reaction;
    if (completion === undefined) return { progress: this.saveProgress(id, withMood(before, mood, now))! };
    if (settings.lockedClickThrough || !isRecord(completion) || typeof completion.action !== 'string' ||
        !Object.hasOwn(activities, completion.action) || !Number.isSafeInteger(completion.count) ||
        completion.count !== before.counts[completion.action] + 1) return;
    const { action } = completion;
    const after = withMood(record(before, action, now), mood, now);
    const recording = this.memory.data && Object.hasOwn(this.memory.data.pets, id) && this.memory.data.pets[id].recording;
    if (!this.memory.data || (!recording && !partnerId)) {
      return { progress: this.saveProgress(id, after)! };
    }

    try {
      const current = this.memoryAt(id, now)!;
      const history = current.recording ? recordMemory(current, action, now,
        earnedMilestones(before, after, action, now, current.milestones)) : undefined;
      const next = this.updatedMemory(id, history, now);
      // Use the same verified commit as growth. A crash cannot split a
      // successful return into two plays, even with recent history disabled.
      const games = partnerId ? addSharedGame(next, id, partnerId) : undefined;
      const data = Buffer.from(JSON.stringify({ ...growthOf(pets), [id]: after }));
      this.memory.commitInteraction(this.baseDir, next, this.progressBytes, data, () => this.writeProgress(data));
      pet.progress = after;
      return { progress: after, games };
    } catch {
      console.warn('[AnyPet] 本次互动未能保存，请检查存档和磁盘空间。');
    }
  }

  // Mood-only changes and pets without recording retain the batched writer.
  public saveProgress(id: string, progress: Progress): Progress | undefined {
    if (this.paused) return;
    const pet = this.loadState().pets.find(p => p.id === id && !p.clonedFrom);
    if (!pet || !this.progressReadable) return;
    pet.progress = normalizeProgress(progress);
    if (!this.progressTimer) this.progressTimer = setTimeout(() => this.flushProgress(), 2500);
    return pet.progress;
  }

  private writeProgress(data: Buffer): void {
    assertCurrentIndex(this.baseDir, this.index!);
    const file = path.join(this.baseDir, 'progress.json');
    const onDisk = entry(file) ? readRegular(file) : undefined;
    if (onDisk ? !this.progressBytes?.equals(onDisk) : this.progressBytes) {
      this.progressReadable = false;
      this.state!.progressUnavailable = true;
      throw new StoreError('changed');
    }
    writeVerified(file, data, bytes => JSON.parse(bytes.toString()));
    this.progressBytes = data;
  }

  public flushProgress(): void {
    clearTimeout(this.progressTimer);
    this.progressTimer = undefined;
    if (this.paused || !this.state || !this.index || !this.progressReadable) return;
    try {
      this.memory.finishInteraction(this.baseDir);
      const growth = growthOf(this.state.pets);
      if (!Object.keys(growth).length && !this.progressBytes) return;
      const data = Buffer.from(JSON.stringify(growth));
      if (this.progressBytes?.equals(data)) return;
      this.writeProgress(data);
    } catch {
      console.warn('[AnyPet] 成长记录未能保存。');
    }
  }

  private loadProgress(dir: string, pets: PetProfile[]): void {
    const file = path.join(dir, 'progress.json');
    this.progressReadable = true;
    this.progressBytes = undefined;
    try {
      if (!entry(file)) {
        // Pre-growth saves and pets that have never interacted legitimately
        // have no file. A matching historical record proves otherwise.
        if (hasGrowthHistory(dir, pets)) {
          throw new StoreError('invalid-progress');
        }
        return;
      }
      this.progressBytes = readRegular(file);
      const records = decodeGrowth(this.progressBytes);
      for (const pet of pets) {
        if (!pet.clonedFrom && Object.hasOwn(records, pet.id)) {
          pet.progress = records[pet.id];
        }
      }
    } catch {
      // In particular, before-quit must not replace malformed data with {}.
      this.progressReadable = false;
      console.warn('[AnyPet] 成长记录无法读取，已暂停写入成长数据。');
    }
  }

  // No midnight timer. Recheck the local date on first use after sleep, a
  // timezone change or a clock correction, including for pets in storage.
  private refreshMemory(dir: string, index: WardrobeIndex, now: number) {
    this.memory.finishInteraction(dir);
    if (!index.memoryVersion || this.memoryDay === localDay(now)) return index;
    const refreshed = syncMemory(dir, index, this.memory, now);
    this.memoryDay = localDay(now);
    return refreshed;
  }

  public getMemory(id: string): PetMemory | undefined {
    return this.memoryAt(id, Date.now());
  }

  private memoryAt(id: string, now: number): PetMemory | undefined {
    const { pets } = this.loadState();
    if (!this.memory.data || !pets.some(p => p.id === id && !p.clonedFrom)) return;
    if (!this.paused) this.index = this.refreshMemory(this.baseDir, this.index!, now);
    const entries = this.memory.data.pets;
    return Object.hasOwn(entries, id) ? structuredClone(recentMemory(entries[id], now)) : emptyMemory();
  }

  private updatedMemory(id: string, next: PetMemory | undefined, now: number) {
    if (this.paused || !this.index || !this.memory.data) throw new StoreError('paused');
    assertCurrentIndex(this.baseDir, this.index);
    const data = memoryFor(this.index.pets, this.memory.data, now);
    if (next) data.pets = { ...data.pets, [id]: next };
    return data;
  }

  private saveMemory(id: string, next: PetMemory, now: number): PetMemory {
    this.memory.save(this.baseDir, this.updatedMemory(id, next, now));
    return structuredClone(this.memory.data!.pets[id]);
  }

  public setMemoryOptions(id: string, options: Partial<MemoryOptions>): PetMemory | undefined {
    const now = Date.now();
    const current = this.memoryAt(id, now);
    if (!current) return;
    const saved = this.saveMemory(id, changeMemoryOptions(current, options), now);
    if (!saved.invitations) this.invitations.cancel(id);
    return saved;
  }

  public recordMemory(id: string, action: Activity, earned: Milestone[] = []): PetMemory | undefined {
    if (this.paused) return;
    const now = Date.now();
    const current = this.memoryAt(id, now);
    if (!current?.recording) return;
    return this.saveMemory(id, recordMemory(current, action, now, earned), now);
  }

  public clearMemory(id: string): void {
    if (this.paused) throw new StoreError('paused');
    if (!this.loadState().pets.some(p => p.id === id && !p.clonedFrom)) return;
    if (!this.memory.data) throw new StoreError('invalid-memory');
    this.memory.finishInteraction(this.baseDir);
    this.finishErasure(id);
  }

  private finishErasure(id: string) {
    this.invitations.cancel(id);
    try {
      this.index = syncMemory(this.baseDir, this.index!, this.memory, Date.now(), id);
    } catch (error) {
      // A durable deletion must finish before a stale writer can rotate the
      // old generations or reintroduce the removed pet.
      this.state = this.index = null;
      this.paused = true;
      this.failure = new StoreError('io');
      throw error;
    }
  }

  private persistState(payload: AppStatePayload, forgetMemoryOf?: string,
    importing?: { beforeSnapshot: (name: string) => void; beforeIndex: () => void }): void {
    if (this.paused || !this.state || !this.index) throw new StoreError('paused');
    if (forgetMemoryOf && !this.memory.data) throw new StoreError('invalid-memory');
    if (!importing) this.index = this.refreshMemory(this.baseDir, this.index, Date.now());
    this.index = commitWardrobe(this.baseDir, payload, this.version, this.verified, this.memory, {
      index: this.index, pets: this.state.pets, forgetMemoryOf, importing,
      growth: this.progressReadable ? growthOf(this.state.pets) : null,
    });
    if (forgetMemoryOf) this.finishErasure(forgetMemoryOf);
    this.invitations.stateChanged(payload);
    for (const pet of payload.pets) delete pet.originalImageDataUrl;
    if (!this.progressReadable) payload.progressUnavailable = true;
    if (!this.memory.data) payload.memoryUnavailable = true;
  }

  get recoveryDirectory(): string {
    if (!this.openedCurrentDirectory && entry(this.legacyDir)?.isDirectory()) return this.legacyDir;
    return entry(this.baseDir)?.isDirectory() ? this.baseDir : path.dirname(this.baseDir);
  }

  get recovering(): boolean { return this.paused; }
  get recoveryBlocked(): boolean { return !this.state; }

  public beginRecovery(): RecoveryInfo {
    this.invitations.cancel();
    if (this.progressTimer) this.flushProgress();
    if (this.index && !this.paused) this.index = this.refreshMemory(this.baseDir, this.index, Date.now());
    this.paused = true;
    const blocked = !this.state;
    const canRestore = !blocked || this.failure?.code === 'missing-index' || this.failure?.code === 'invalid-index';
    const snapshots = listSnapshots(this.baseDir, this.state?.pets);
    return {
      snapshots: snapshots.map(p => ({ ...p, canRestore: canRestore && p.canRestore })),
      blocked, error: this.failure?.message,
      canClear: !blocked && hasRecoveryFiles(this.baseDir),
      progressUnavailable: !blocked && !this.progressReadable,
      memoryUnavailable: !blocked && !this.memory.data,
    };
  }

  public closeRecovery(): void {
    if (this.state) this.paused = false;
  }

  public clearRecovery(): void {
    if (!this.paused || !this.index || !this.state) throw new StoreError('paused');
    try {
      this.index = clearSnapshots(this.baseDir, this.index);
    } catch (error) {
      // Clearing may already have detached previousIndex. Never carry a stale
      // writer across a partial collection or an externally replaced index.
      this.state = this.index = null;
      this.failure = new StoreError('io');
      throw error;
    }
  }

  public recover(action: 'retry' | 'restore' | 'growth' | 'memory' | 'reset-memory', id?: string): AppStatePayload {
    if (!this.paused) throw new StoreError('paused');
    if (action !== 'retry') {
      const points = this.beginRecovery().snapshots;
      const selected = points.find(p => p.id === id);
      if (action === 'memory' || action === 'reset-memory') {
        if (!this.state || !this.index || this.memory.data) throw new StoreError('invalid-memory');
        if (action === 'memory' ? !selected : id !== undefined || points.some(p => p.memoryCount !== undefined)) {
          throw new StoreError('invalid-snapshot');
        }
        restoreMemory(this.baseDir, selected?.id, this.index, this.memory);
        delete this.state.memoryUnavailable;
        this.paused = false;
        return this.state;
      }
      if (!selected) throw new StoreError('invalid-snapshot');
      const file = path.join(this.baseDir, 'progress.json');
      if (this.index) {
        const bytes = entry(file) ? readRegular(file) : undefined;
        if (bytes ? !this.progressBytes?.equals(bytes) : this.progressBytes) throw new StoreError('changed');
      }
      if (action === 'growth') {
        if (!this.state || !this.index || this.progressReadable) throw new StoreError('invalid-progress');
        restoreGrowth(this.baseDir, selected.id, this.index, this.state.pets);
        this.loadProgress(this.baseDir, this.state.pets);
        if (!this.progressReadable) throw new StoreError('invalid-progress');
        delete this.state.progressUnavailable;
        this.paused = false;
        return this.state;
      } else {
        if (!selected.canRestore) throw new StoreError('invalid-snapshot');
        try {
          restoreSnapshot(this.baseDir, selected.id, this.version, this.index,
            this.state && this.progressReadable ? growthOf(this.state.pets) : null,
            this.memory,
            (raw, pets) => this.normalizeState(raw, pets));
        } catch (error) {
          // A restore marker may already be durable. Only a fresh read may
          // resume writing, including when the user closes the window.
          this.state = this.index = null;
          this.failure = new StoreError('io');
          throw error;
        }
      }
    }
    if (action === 'retry' && this.openedCurrentDirectory &&
        (!entry(this.baseDir) || !entry(path.join(this.baseDir, 'state.json')))) {
      // Do not reinterpret a manually moved, previously populated store as
      // first run or silently import a stale copy during a recovery retry.
      this.state = this.index = null;
      this.failure = new StoreError('missing-index');
      throw this.failure;
    }
    this.state = this.index = null;
    const loaded = this.readState();
    this.paused = false;
    return loaded;
  }

  public loadState(): AppStatePayload {
    if (this.state) return this.state;
    if (this.paused) throw new StoreError('paused');
    return this.readState();
  }

  public aiStatus(): AiStatus {
    this.loadState();
    return this.credentials.status(this.index!);
  }

  public changeAi(change: AiChange): AiChangeResult {
    if (this.paused || !this.index) return { ok: false, error: '存档暂停时无法修改配置。' };
    try {
      this.index = this.credentials.change(this.baseDir, this.index, change);
      return { ok: true, status: this.aiStatus() };
    } catch {
      return { ok: false, error: '配置未更改。请检查接口地址、重新输入密钥或选择仅本次使用。' };
    }
  }

  public aiForRequest() {
    if (this.index && !this.paused) return this.credentials.forRequest(this.index);
  }

  public hasOriginal(pet: PetProfile): boolean {
    return !pet.clonedFrom && !pet.missingImages?.includes('original') &&
      !!this.index?.pets.find(p => p.id === pet.id)?.originalImageFile;
  }

  // Only editor and opt-in export requests materialize the selected original.
  // Neither the live profile nor future broadcasts retain its bytes.
  public petDetails(id: string, original: boolean): PetProfile | null {
    if (this.paused || typeof id !== 'string') return null;
    const { pets } = this.loadState();
    const found = pets.find(p => p.id === id);
    const pet = found?.clonedFrom ? pets.find(p => p.id === found.clonedFrom) : found;
    if (!pet?.imageDataUrl) return null;
    const file = original && this.index?.pets.find(p => p.id === pet.id)?.originalImageFile;
    if (!file) return pet;
    try {
      return { ...pet, originalImageDataUrl: loadImage(path.join(this.baseDir, 'pets'), file, this.verified) };
    } catch {
      if (!pet.missingImages?.includes('original')) {
        pet.missingImages = [...(pet.missingImages ?? []), 'original'];
      }
      return pet;
    }
  }

  private readState(): AppStatePayload {
    try {
      this.verified = new VerifiedImages();
      this.memory = new MemoryStore();
      this.memoryDay = undefined;
      const { state, index } = openDirectory(this.baseDir, this.legacyDir, (dir, firstRun) => {
        if (dir === this.baseDir) this.openedCurrentDirectory = true;
        if (firstRun) {
          const language = systemLanguage();
          const initial = {
            pets: createStarterPets().map(pet => ({ ...pet, name: translateText(pet.name, language) })),
            settings: { ...DEFAULT_SETTINGS, language, reminders: [], lastSeenVersion: this.version },
          };
          return { state: initial, index: commitWardrobe(dir, initial, this.version, this.verified, this.memory) };
        }

        const index = readIndex(dir);
        finishImport(dir, index);
        this.memory.open(dir, index);
        const restored = finishRestore(dir, index, this.memory);
        const raw = restored.forgetMemoryOf
          ? syncMemory(dir, restored, this.memory, Date.now()) : restored;
        const deferOriginals = !!raw.schemaVersion && raw.savedByVersion === this.version;
        const pets = loadPets(dir, raw, true, this.verified, deferOriginals);
        this.loadProgress(dir, pets);
        const loaded = this.normalizeState(raw, pets);
        // One schema step, committed last. Retrying a failed upgrade reads the
        // exact same unversioned wardrobe, without re-importing any pets.
        const migrate = this.memory.data && this.progressReadable && !pets.some(p => p.missingImages) &&
          (!raw.schemaVersion || !raw.memoryVersion || raw.savedByVersion !== this.version || loaded.pets.length !== pets.length ||
           loaded.pets.some((p, i) => p.clonedFrom !== pets[i].clonedFrom));
        // Opening legacy credentials may replace the index. On a version
        // jump, defer that write until the wardrobe recovery point is durable.
        const openCredentials = (source: WardrobeIndex) => this.credentials.open(dir, source);
        const committed = migrate
          ? commitWardrobe(dir, loaded, this.version, this.verified, this.memory, {
            index: raw, growth: growthOf(pets), openCredentials, ...(deferOriginals && { pets }),
          }) : openCredentials(raw);
        return { state: loaded, index: this.refreshMemory(dir, committed, Date.now()) };
      });
      for (const pet of state.pets) delete pet.originalImageDataUrl;
      this.index = index;
      this.openedCurrentDirectory = true;
      this.state = state;
      this.failure = undefined;
      return state;
    } catch (error) {
      this.failure = error instanceof StoreError ? error : new StoreError('io');
      throw this.failure;
    }
  }

  private normalizeState(raw: WardrobeIndex, pets: PetProfile[]): AppStatePayload {
    const mainCandidates = pets.filter((p) => !p.clonedFrom && !p.name.endsWith(' 分身'));
    const sanitizedPets: PetProfile[] = [];

    for (const pet of pets) {
      if (pet.clonedFrom) {
        if (!pet.active) {
          continue;
        }
        sanitizedPets.push(pet);
        continue;
      }

      // Only infer a legacy clone if there is no independent profile to lose.
      if (!raw.schemaVersion && pet.name.endsWith(' 分身') && !pet.missingImages && this.progressReadable &&
          this.memory.data && !Object.hasOwn(this.memory.data.pets, pet.id) &&
          !pet.progress && !pet.originalImageDataUrl && !pet.customLines) {
        const baseName = pet.name.replace(/( 分身)+$/, '');
        const matchedMain = mainCandidates.find(
          (m) => m.name === baseName && m.imageDataUrl === pet.imageDataUrl
        );
        if (matchedMain) {
          if (!pet.active) {
            continue;
          }
          sanitizedPets.push({ ...pet, clonedFrom: matchedMain.id });
          continue;
        }
      }

      sanitizedPets.push(pet);
    }

    for (const pet of sanitizedPets) pet.personality = personality(pet);
    const { aiCartoon, ...settings } = raw.settings;
    const loadedState: AppStatePayload = {
      pets: sanitizedPets,
      ...(!this.progressReadable && { progressUnavailable: true }),
      ...(!this.memory.data && { memoryUnavailable: true }),
      settings: {
        ...DEFAULT_SETTINGS,
        ...settings,
        language: isAppLanguage(raw.settings?.language) ? raw.settings.language : DEFAULT_LANGUAGE,
        bubblesEnabled: raw.settings?.bubblesEnabled ?? true,
        autoLaunch: raw.settings?.autoLaunch ?? false,
        lastStowedPetIds: Array.isArray(raw.settings?.lastStowedPetIds)
          ? raw.settings!.lastStowedPetIds
          : [],
        reminders: resolveRecipients((settings.reminders ?? []).filter(isUserReminder), sanitizedPets),
        lastSeenVersion:
          typeof raw.settings?.lastSeenVersion === 'string' &&
          raw.settings.lastSeenVersion.trim()
            ? raw.settings.lastSeenVersion.trim()
            : undefined,
        autoDownloadUpdate: raw.settings?.autoDownloadUpdate ?? false,
      },
    };
    return loadedState;
  }

  public upsertPet(pet: PetProfile, expectedCreatedAt?: number): { state: AppStatePayload; isNewOrActivated: boolean } {
    const current = this.loadState();
    const idx = current.pets.findIndex((p) => p.id === pet.id);
    if (expectedCreatedAt !== undefined &&
        (idx < 0 || current.pets[idx].clonedFrom || current.pets[idx].createdAt !== expectedCreatedAt)) {
      throw new StoreError('changed');
    }
    const wasInactive = idx === -1 || !current.pets[idx].active;
    const nextPets = [...current.pets];

    if (idx >= 0) {
      // Editing a sprite should preserve independent settings and live progress.
      const prev = current.pets[idx];
      const { clonedFrom, ...edited } = pet;
      nextPets[idx] = {
        ...edited, personality: personality(prev), customLines: prev.customLines, progress: prev.progress,
        ...(prev.clonedFrom && { clonedFrom: prev.clonedFrom }),
      };
      retainMissingReferences(prev, nextPets[idx]);
    } else {
      nextPets.unshift({ ...pet, personality: personality(pet) });
    }

    const nextState: AppStatePayload = { ...current, pets: nextPets };
    this.persistState(nextState);
    this.state = nextState;
    return { state: nextState, isNewOrActivated: pet.active && wasInactive };
  }

  public patchPet(
    id: string,
    partial: Partial<PetProfile>
  ): { state: AppStatePayload; isNewOrActivated: boolean } {
    const current = this.loadState();
    const idx = current.pets.findIndex((p) => p.id === id);
    if (idx === -1) return { state: current, isNewOrActivated: false };

    const prev = current.pets[idx];
    if (prev.clonedFrom && partial.active === false) {
      const nextPets = current.pets.filter((p) => p.id !== id);
      const nextState: AppStatePayload = { ...current, pets: nextPets };
      this.persistState(nextState);
      this.state = nextState;
      return { state: nextState, isNewOrActivated: false };
    }

    // Profile edits cannot reset lifetime counters or promote a clone.
    const { progress, clonedFrom, ...changes } = partial;
    const updated: PetProfile = {
      ...prev,
      ...changes,
      id,
      // A patch may contain a single pose. Full editor saves still replace
      // the complete set via upsertPet, including switching back to one sprite.
      ...(partial.poses && { poses: { ...prev.poses, ...partial.poses } }),
      eyes: partial.eyes ? { ...prev.eyes, ...partial.eyes } : prev.eyes,
    };
    retainMissingReferences(prev, updated);
    const nextPets = [...current.pets];
    nextPets[idx] = updated;
    if (!prev.clonedFrom && (partial.personality || partial.customLines)) {
      nextPets.forEach((p, i) => {
        if (p.clonedFrom === id) nextPets[i] = { ...p, personality: updated.personality, customLines: updated.customLines };
      });
    }

    const nextState: AppStatePayload = { ...current, pets: nextPets };
    this.persistState(nextState);
    this.state = nextState;
    return { state: nextState, isNewOrActivated: !prev.active && updated.active };
  }

  public deletePet(id: string): AppStatePayload {
    const current = this.loadState();
    const nextPets = current.pets.filter((p) => p.id !== id && p.clonedFrom !== id);
    if (nextPets.length === current.pets.length) return current;
    const nextState: AppStatePayload = { ...current, pets: nextPets };
    const main = current.pets.find(p => p.id === id && !p.clonedFrom);
    if (main) {
      nextState.settings = { ...current.settings,
        lastStowedPetIds: current.settings.lastStowedPetIds?.filter(key => key !== id),
        reminders: resolveRecipients(current.settings.reminders ?? [], nextPets),
      };
    }
    this.persistState(nextState, main?.id);
    this.state = nextState;
    this.flushProgress();
    return nextState;
  }

  public duplicatePet(id: string): { state: AppStatePayload; clonedId: string | null } {
    const current = this.loadState();
    const source = current.pets.find((p) => p.id === id);
    if (!source?.imageDataUrl) return { state: current, clonedId: null };

    const rootId = source.clonedFrom ?? source.id;
    const root = current.pets.find((p) => p.id === rootId) ?? source;
    const baseName = root.name.replace(/( 分身)+$/, '');

    const clonedId = `pet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cloned: PetProfile = {
      ...source,
      id: clonedId,
      name: formatText(current.settings.language ?? DEFAULT_LANGUAGE, '{0} 分身', baseName),
      active: true,
      createdAt: Date.now(),
      clonedFrom: root.id,
      progress: undefined,
      eyes: { ...source.eyes },
      poses: source.poses ? { ...source.poses } : undefined,

    };
    const nextState: AppStatePayload = {
      ...current,
      pets: [cloned, ...current.pets],
    };
    this.persistState(nextState);
    this.state = nextState;
    return { state: nextState, clonedId };
  }

  /** One save for the entire selection. A partial stow leaves the boss-key group intact. */
  public managePets(ids: unknown, action: unknown): number {
    const current = this.loadState();
    if (!Array.isArray(ids) || !ids.length || ids.length > current.pets.length ||
        !ids.every(id => typeof id === 'string') ||
        (action !== 'deploy' && action !== 'stow' && action !== 'recall')) return 0;
    const selected = new Set(ids);
    const mains = current.pets.filter(p => !p.clonedFrom && selected.has(p.id));
    if (mains.length !== selected.size || (action === 'deploy' && mains.some(p => !p.imageDataUrl))) return 0;
    let changed = 0;
    const pets: PetProfile[] = [];
    for (const pet of current.pets) {
      if (action !== 'deploy' && pet.clonedFrom && selected.has(pet.clonedFrom)) {
        changed++;
      } else if (action !== 'recall' && selected.has(pet.id) && pet.active !== (action === 'deploy')) {
        pets.push({ ...pet, active: action === 'deploy' });
        changed++;
      } else pets.push(pet);
    }
    if (!changed) return 0;
    const state = { ...current, pets };
    if (action === 'stow' && !pets.some(p => p.active && p.imageDataUrl)) {
      state.settings = { ...current.settings, lastStowedPetIds: mains.filter(p => p.active).map(p => p.id) };
    }
    this.persistState(state);
    this.state = state;
    return changed;
  }

  public updateSettings(partial: Partial<GlobalSettings>): AppStatePayload {
    const current = this.loadState();
    if ('aiCartoon' in partial) throw new Error('请通过 API 设置修改配置');
    if ('language' in partial && !isAppLanguage(partial.language)) throw new Error('语言设置无效。');
    const settings = { ...current.settings, ...partial };
    if ('reminders' in partial) {
      const rules = partial.reminders;
      if (!Array.isArray(rules) || !rules.every(validReminder) || new Set(rules.map(r => r.id)).size !== rules.length) {
        throw new Error('请检查提醒时间、内容和重复的提醒编号。');
      }
      settings.reminders = resolveRecipients(rules, current.pets);
    }
    const nextState = { ...current, settings };
    this.persistState(nextState);
    this.state = nextState;
    return nextState;
  }

  /**
   * One-click stow: remembers currently active main pets, removes temporary desktop clones,
   * and sets all pets inactive in a single atomic persist.
   */
  public stowAllPets(): AppStatePayload {
    const current = this.loadState();
    const activeMainIds = current.pets
      .filter((p) => !p.clonedFrom && p.active)
      .map((p) => p.id);

    const nextPets: PetProfile[] = [];
    for (const pet of current.pets) {
      if (pet.clonedFrom) {
        continue;
      }
      nextPets.push(pet.active ? { ...pet, active: false } : pet);
    }

    const nextState: AppStatePayload = {
      pets: nextPets,
      settings: {
        ...current.settings,
        lastStowedPetIds:
          activeMainIds.length > 0
            ? activeMainIds
            : current.settings.lastStowedPetIds ?? [],
      },
    };
    this.persistState(nextState);
    this.state = nextState;
    return nextState;
  }

  /**
   * One-click restore: reactivates the previously stowed main pets (or the first main pet
   * if none of the recorded IDs still exist).
   */
  public restoreStowedPets(): { state: AppStatePayload; restoredIds: string[] } {
    const current = this.loadState();
    const mainPets = current.pets.filter((p) => !p.clonedFrom && p.imageDataUrl);
    if (mainPets.length === 0) {
      return { state: current, restoredIds: [] };
    }

    const savedIds = current.settings.lastStowedPetIds ?? [];
    const mainIdSet = new Set(mainPets.map((p) => p.id));
    let targetIds = savedIds.filter((id) => mainIdSet.has(id));
    if (targetIds.length === 0) {
      targetIds = [mainPets[0].id];
    }
    const targetSet = new Set(targetIds);

    const nextPets = current.pets.map((p) =>
      targetSet.has(p.id) ? { ...p, active: true } : p
    );
    const nextState: AppStatePayload = {
      pets: nextPets,
      settings: { ...current.settings },
    };
    this.persistState(nextState);
    this.state = nextState;
    return { state: nextState, restoredIds: targetIds };
  }

  public importPetProfile(
    imported: Omit<PetProfile, 'id' | 'createdAt' | 'active' | 'clonedFrom'>, active = false
  ): { state: AppStatePayload; pet: PetProfile } {
    const current = this.loadState();
    if (this.paused || !this.index) throw new StoreError('paused');
    if (imported.progress && !this.progressReadable) throw new StoreError('invalid-progress');
    this.index = this.refreshMemory(this.baseDir, this.index, Date.now());
    assertCurrentIndex(this.baseDir, this.index);
    const pet: PetProfile = {
      ...imported, personality: personality(imported),
      id: 'pet-pack-' + randomUUID(),
      active: active === true,
      createdAt: Date.now(),
    };
    const state = { ...current, pets: [pet, ...current.pets] };
    const previous = this.progressBytes;
    const transaction = prepareImport(this.baseDir, this.index, pet, previous);
    try {
      this.persistState(state, undefined, {
        beforeSnapshot: transaction.beforeSnapshot,
        beforeIndex: () => { if (transaction.growth) this.writeProgress(transaction.growth); },
      });
    } catch (error) {
      try {
        finishImport(this.baseDir, readIndex(this.baseDir), previous);
        this.progressBytes = previous;
      } catch {
        // Never allow a later write to obscure an interrupted rollback.
        this.paused = true;
        this.state = this.index = null;
        this.failure = new StoreError('io');
      }
      throw error;
    }
    this.state = state;
    try { transaction.finish(); }
    catch { console.warn('[AnyPet] 分享包已导入，将在重启后清理导入标记。'); }
    return { state, pet };
  }
}
