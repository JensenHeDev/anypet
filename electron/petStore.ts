import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiCartoonSettings,
  AppStatePayload,
  GlobalSettings,
  PetPoseKey,
  PetPoseSprites,
  PetProfile,
  PetReminderRule,
} from '../src/shared/types';
import { normalizeProgress, personality, type Progress } from '../src/shared/companion';
import { createStarterPets } from './starterPets';

const POSE_KEYS: PetPoseKey[] = ['idle', 'walk', 'sleep', 'happy'];

interface StoredPetMeta
  extends Omit<PetProfile, 'imageDataUrl' | 'poses' | 'originalImageDataUrl' | 'progress'> {
  imageFile: string;
  poseFiles?: Partial<Record<PetPoseKey, string>>;
  originalImageFile?: string;
}

interface StoredStateFile {
  pets: StoredPetMeta[];
  settings: GlobalSettings;
}

export const DEFAULT_AI_CARTOON: AiCartoonSettings = {
  provider: 'volcengine',
  apiKey: '',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  model: 'doubao-seedream-5-0-260128',
};

function normalizeAiCartoonSettings(
  saved?: Partial<AiCartoonSettings> | null
): AiCartoonSettings {
  if (!saved) return { ...DEFAULT_AI_CARTOON };
  let provider = saved.provider;
  if (!provider) {
    if (
      saved.baseUrl?.includes('googleapis.com') ||
      saved.model?.toLowerCase().startsWith('gemini')
    ) {
      provider = 'gemini';
    } else if (saved.baseUrl?.includes('dashscope')) {
      provider = 'dashscope';
    } else {
      provider = DEFAULT_AI_CARTOON.provider;
    }
  }
  return {
    provider,
    apiKey: saved.apiKey ?? '',
    baseUrl: saved.baseUrl ?? DEFAULT_AI_CARTOON.baseUrl,
    model: saved.model ?? DEFAULT_AI_CARTOON.model,
  };
}

export const DEFAULT_REMINDERS: PetReminderRule[] = [
  {
    id: 'rem-lunch',
    enabled: false,
    kind: 'daily',
    time: '12:00',
    weekdaysOnly: false,
    message: '🍚 干饭时间到啦！别忘了吃午饭~',
  },
  {
    id: 'rem-offwork',
    enabled: false,
    kind: 'daily',
    time: '18:00',
    weekdaysOnly: true,
    message: '🎉 到点下班啦！快收拾东西准备溜~',
  },
  {
    id: 'rem-sleep',
    enabled: false,
    kind: 'daily',
    time: '23:00',
    weekdaysOnly: false,
    message: '🌙 夜深啦，主人早点休息哦~',
  },
  {
    id: 'rem-water',
    enabled: false,
    kind: 'interval',
    intervalMinutes: 45,
    message: '💧 主人该喝口水、活动一下颈椎啦~',
  },
];

const DEFAULT_SETTINGS: GlobalSettings = {
  lockedClickThrough: false,
  soundEnabled: true,
  groundOffset: 0,
  petInteractionsEnabled: true,
  movementMode: 'roam',
  aiCartoon: { ...DEFAULT_AI_CARTOON },
  lastStowedPetIds: [],
  autoLaunch: false,
  bubblesEnabled: true,
  reminders: DEFAULT_REMINDERS.map((r) => ({ ...r })),
  starPromptDismissed: false,
  autoDownloadUpdate: false,
};

export class PetStore {
  private baseDir: string;
  private petsDir: string;
  private stateFile: string;
  private progressFile: string;
  private progressTimer?: ReturnType<typeof setTimeout>;
  private state: AppStatePayload | null = null;

  constructor() {
    this.baseDir = path.join(app.getPath('userData'), 'anypet-data');
    this.petsDir = path.join(this.baseDir, 'pets');
    this.stateFile = path.join(this.baseDir, 'state.json');
    this.progressFile = path.join(this.baseDir, 'progress.json');
    this.migrateLegacyDataIfNeeded();
  }

  private migrateLegacyDataIfNeeded(): void {
    if (fs.existsSync(this.stateFile)) return;
    const legacyDir = path.join(app.getPath('appData'), 'anypet-desktop', 'anypet-data');
    if (
      path.resolve(legacyDir).toLowerCase() === path.resolve(this.baseDir).toLowerCase()
    ) {
      return;
    }
    if (!fs.existsSync(path.join(legacyDir, 'state.json'))) return;
    try {
      fs.mkdirSync(this.baseDir, { recursive: true });
      fs.cpSync(legacyDir, this.baseDir, { recursive: true });
    } catch (err) {
      console.warn('[AnyPet] Legacy data migration skipped:', err);
    }
  }

  private ensureDirs(): void {
    fs.mkdirSync(this.petsDir, { recursive: true });
  }

  private writeDataUrlToFile(petId: string, dataUrl: string): string {
    this.ensureDirs();
    const isSvg = dataUrl.startsWith('data:image/svg+xml');
    const isJpeg = dataUrl.startsWith('data:image/jpeg') || dataUrl.startsWith('data:image/jpg');
    const ext = isSvg ? 'svg' : isJpeg ? 'jpg' : 'png';
    const fileName = `${petId}.${ext}`;
    const filePath = path.join(this.petsDir, fileName);

    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));

    // Clean up alternate extensions if pet image format changed
    for (const altExt of ['png', 'jpg', 'svg']) {
      if (altExt === ext) continue;
      const altPath = path.join(this.petsDir, `${petId}.${altExt}`);
      if (fs.existsSync(altPath)) {
        try {
          fs.unlinkSync(altPath);
        } catch {
          // ignore
        }
      }
    }

    return fileName;
  }

  private readFileToDataUrl(fileName: string): string | null {
    const filePath = path.join(this.petsDir, fileName);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    const lower = fileName.toLowerCase();
    const mime = lower.endsWith('.svg')
      ? 'image/svg+xml'
      : lower.endsWith('.jpg') || lower.endsWith('.jpeg')
      ? 'image/jpeg'
      : 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  }

  private removePetImageFiles(id: string): void {
    for (const ext of ['png', 'jpg', 'svg']) {
      const p = path.join(this.petsDir, `${id}.${ext}`);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
      const origPath = path.join(this.petsDir, `${id}__orig.${ext}`);
      if (fs.existsSync(origPath)) {
        try {
          fs.unlinkSync(origPath);
        } catch {
          // ignore
        }
      }
      for (const poseKey of POSE_KEYS) {
        const posePath = path.join(this.petsDir, `${id}__pose_${poseKey}.${ext}`);
        if (fs.existsSync(posePath)) {
          try {
            fs.unlinkSync(posePath);
          } catch {
            // ignore
          }
        }
      }
    }
  }

  // The stage sends only completed events. Never re-encode pet images for these updates.
  public saveProgress(id: string, progress: Progress): Progress | undefined {
    const pet = this.loadState().pets.find(p => p.id === id && !p.clonedFrom);
    if (!pet) return;
    pet.progress = normalizeProgress(progress);
    if (!this.progressTimer) this.progressTimer = setTimeout(() => this.flushProgress(), 2500);
    return pet.progress;
  }

  public flushProgress(): void {
    clearTimeout(this.progressTimer);
    this.progressTimer = undefined;
    if (!this.state) return;
    const entries = this.state.pets.filter(p => !p.clonedFrom && p.progress).map(p => [p.id, p.progress]);
    try {
      const tmp = this.progressFile + '.tmp';
      fs.writeFileSync(tmp, JSON.stringify(Object.fromEntries(entries)), 'utf8');
      fs.renameSync(tmp, this.progressFile);
    } catch (err) {
      console.warn('[AnyPet] Could not save progress', err);
    }
  }

  private persistState(payload: AppStatePayload): void {
    this.ensureDirs();
    const stored: StoredStateFile = {
      settings: payload.settings,
      pets: payload.pets.map((pet) => {
        const imageFile = this.writeDataUrlToFile(pet.id, pet.imageDataUrl);
        let poseFiles: Partial<Record<PetPoseKey, string>> | undefined;
        if (pet.poses) {
          const nextPoseFiles: Partial<Record<PetPoseKey, string>> = {};
          for (const poseKey of POSE_KEYS) {
            const poseUrl = pet.poses[poseKey];
            if (poseUrl) {
              nextPoseFiles[poseKey] = this.writeDataUrlToFile(`${pet.id}__pose_${poseKey}`, poseUrl);
            }
          }
          if (Object.keys(nextPoseFiles).length > 0) {
            poseFiles = nextPoseFiles;
          }
        } else {
          // Remove stale pose files if pet was restored to single-frame image
          for (const poseKey of POSE_KEYS) {
            for (const ext of ['png', 'jpg', 'svg']) {
              const stale = path.join(this.petsDir, `${pet.id}__pose_${poseKey}.${ext}`);
              if (fs.existsSync(stale)) {
                try {
                  fs.unlinkSync(stale);
                } catch {
                  // ignore
                }
              }
            }
          }
        }
        let originalImageFile: string | undefined;
        if (!pet.clonedFrom && pet.originalImageDataUrl) {
          originalImageFile = this.writeDataUrlToFile(`${pet.id}__orig`, pet.originalImageDataUrl);
        }
        const {
          progress: _omitProgress,
          imageDataUrl: _omit,
          poses: _omitPoses,
          originalImageDataUrl: _omitOrig,
          ...rest
        } = pet;
        return {
          ...rest,
          imageFile,
          ...(poseFiles ? { poseFiles } : {}),
          ...(originalImageFile ? { originalImageFile } : {}),
        };
      }),
    };
    fs.writeFileSync(this.stateFile, JSON.stringify(stored, null, 2), 'utf8');
  }

  public loadState(): AppStatePayload {
    if (this.state) return this.state;

    this.ensureDirs();
    if (!fs.existsSync(this.stateFile)) {
      const initial: AppStatePayload = {
        pets: createStarterPets(),
        settings: {
          ...DEFAULT_SETTINGS,
          lastSeenVersion: app.getVersion(),
        },
      };
      this.persistState(initial);
      this.state = initial;
      return this.state;
    }

    try {
      const raw = JSON.parse(fs.readFileSync(this.stateFile, 'utf8')) as StoredStateFile;
      const pets: PetProfile[] = [];
      for (const meta of raw.pets ?? []) {
        const dataUrl = this.readFileToDataUrl(meta.imageFile);
        if (!dataUrl) continue;
        let poses: PetPoseSprites | undefined;
        if (meta.poseFiles) {
          const loadedPoses: PetPoseSprites = {};
          for (const poseKey of POSE_KEYS) {
            const pf = meta.poseFiles[poseKey];
            if (!pf) continue;
            const poseDataUrl = this.readFileToDataUrl(pf);
            if (poseDataUrl) {
              loadedPoses[poseKey] = poseDataUrl;
            }
          }
          if (Object.keys(loadedPoses).length > 0) {
            poses = loadedPoses;
          }
        }
        const originalImageDataUrl = meta.originalImageFile
          ? this.readFileToDataUrl(meta.originalImageFile) ?? undefined
          : undefined;
        const {
          imageFile: _omit,
          poseFiles: _omitPoseFiles,
          originalImageFile: _omitOrigFile,
          ...rest
        } = meta;
        pets.push({
          ...rest,
          imageDataUrl: dataUrl,
          ...(poses ? { poses } : {}),
          ...(originalImageDataUrl ? { originalImageDataUrl } : {}),
        });
      }
      const mainCandidates = pets.filter((p) => !p.clonedFrom && !p.name.endsWith(' 分身'));
      const sanitizedPets: PetProfile[] = [];
      let needsPersist = false;

      for (const pet of pets) {
        if (pet.clonedFrom) {
          if (!pet.active) {
            this.removePetImageFiles(pet.id);
            needsPersist = true;
            continue;
          }
          sanitizedPets.push(pet);
          continue;
        }

        if (pet.name.endsWith(' 分身')) {
          const baseName = pet.name.replace(/( 分身)+$/, '');
          const matchedMain = mainCandidates.find(
            (m) => m.name === baseName && m.imageDataUrl === pet.imageDataUrl
          );
          if (matchedMain) {
            needsPersist = true;
            if (!pet.active) {
              this.removePetImageFiles(pet.id);
              continue;
            }
            sanitizedPets.push({ ...pet, clonedFrom: matchedMain.id });
            continue;
          }
        }

        sanitizedPets.push(pet);
      }

      // An unreadable progress file must never reset a user's wardrobe.
      try {
        if (fs.existsSync(this.progressFile)) {
          const records = JSON.parse(fs.readFileSync(this.progressFile, 'utf8'));
          for (const pet of sanitizedPets) {
            if (!pet.clonedFrom && records?.[pet.id]) pet.progress = normalizeProgress(records[pet.id]);
          }
        }
      } catch (err) {
        console.warn('[AnyPet] Could not read progress', err);
      }
      for (const pet of sanitizedPets) pet.personality = personality(pet);
      const loadedState: AppStatePayload = {
        pets: sanitizedPets,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(raw.settings ?? {}),
          aiCartoon: normalizeAiCartoonSettings(raw.settings?.aiCartoon),
          bubblesEnabled: raw.settings?.bubblesEnabled ?? true,
          autoLaunch: raw.settings?.autoLaunch ?? false,
          lastStowedPetIds: Array.isArray(raw.settings?.lastStowedPetIds)
            ? raw.settings!.lastStowedPetIds
            : [],
          reminders: Array.isArray(raw.settings?.reminders)
            ? raw.settings!.reminders
            : DEFAULT_REMINDERS.map((r) => ({ ...r })),
          lastSeenVersion:
            typeof raw.settings?.lastSeenVersion === 'string' &&
            raw.settings.lastSeenVersion.trim()
              ? raw.settings.lastSeenVersion.trim()
              : undefined,
          starPromptDismissed: raw.settings?.starPromptDismissed ?? false,
          autoDownloadUpdate: raw.settings?.autoDownloadUpdate ?? false,
        },
      };
      if (needsPersist) {
        this.persistState(loadedState);
      }
      this.state = loadedState;
      return this.state;
    } catch {
      const fallback: AppStatePayload = {
        pets: createStarterPets(),
        settings: {
          ...DEFAULT_SETTINGS,
          lastSeenVersion: app.getVersion(),
        },
      };
      this.persistState(fallback);
      this.state = fallback;
      return this.state;
    }
  }

  public upsertPet(pet: PetProfile): { state: AppStatePayload; isNewOrActivated: boolean } {
    const current = this.loadState();
    const idx = current.pets.findIndex((p) => p.id === pet.id);
    const wasInactive = idx === -1 || !current.pets[idx].active;
    const nextPets = [...current.pets];

    if (idx >= 0) {
      // Editing a sprite should preserve independent settings and live progress.
      const prev = current.pets[idx];
      nextPets[idx] = { ...pet, personality: personality(prev), customLines: prev.customLines, progress: prev.progress };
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
      this.removePetImageFiles(id);
      const nextState: AppStatePayload = { ...current, pets: nextPets };
      this.persistState(nextState);
      this.state = nextState;
      return { state: nextState, isNewOrActivated: false };
    }

    const updated: PetProfile = {
      ...prev,
      ...partial,
      eyes: partial.eyes ? { ...prev.eyes, ...partial.eyes } : prev.eyes,
    };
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
    const removedIds = current.pets
      .filter((p) => p.id === id || p.clonedFrom === id)
      .map((p) => p.id);
    const nextPets = current.pets.filter((p) => p.id !== id && p.clonedFrom !== id);
    for (const removedId of removedIds) {
      this.removePetImageFiles(removedId);
    }
    const nextState: AppStatePayload = { ...current, pets: nextPets };
    this.persistState(nextState);
    this.state = nextState;
    if (removedIds.length) this.flushProgress();
    return nextState;
  }

  public duplicatePet(id: string): { state: AppStatePayload; clonedId: string | null } {
    const current = this.loadState();
    const source = current.pets.find((p) => p.id === id);
    if (!source) return { state: current, clonedId: null };

    const rootId = source.clonedFrom ?? source.id;
    const root = current.pets.find((p) => p.id === rootId) ?? source;
    const baseName = root.name.replace(/( 分身)+$/, '');

    const clonedId = `pet-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`;
    const cloned: PetProfile = {
      ...source,
      id: clonedId,
      name: `${baseName} 分身`,
      active: true,
      createdAt: Date.now(),
      clonedFrom: root.id,
      progress: undefined,
      eyes: { ...source.eyes },
      poses: source.poses ? { ...source.poses } : undefined,
      originalImageDataUrl: undefined,
    };
    const nextState: AppStatePayload = {
      ...current,
      pets: [cloned, ...current.pets],
    };
    this.persistState(nextState);
    this.state = nextState;
    return { state: nextState, clonedId };
  }

  public updateSettings(partial: Partial<GlobalSettings>): AppStatePayload {
    const current = this.loadState();
    const nextAiCartoon = partial.aiCartoon
      ? normalizeAiCartoonSettings({
          ...(current.settings.aiCartoon ?? DEFAULT_AI_CARTOON),
          ...partial.aiCartoon,
        })
      : normalizeAiCartoonSettings(current.settings.aiCartoon);
    const nextState: AppStatePayload = {
      ...current,
      settings: {
        ...current.settings,
        ...partial,
        aiCartoon: nextAiCartoon,
      },
    };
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
        this.removePetImageFiles(pet.id);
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
    const mainPets = current.pets.filter((p) => !p.clonedFrom);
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
    imported: Omit<PetProfile, 'id' | 'createdAt' | 'active' | 'clonedFrom'>
  ): { state: AppStatePayload; pet: PetProfile } {
    const pet: PetProfile = {
      ...imported,
      id: `pet-pack-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
      active: true,
      createdAt: Date.now(),
    };
    const { state } = this.upsertPet(pet);
    if (pet.progress) this.flushProgress();
    return { state, pet };
  }
}
