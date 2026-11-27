import { app } from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import {
  AiCartoonSettings,
  AppStatePayload,
  GlobalSettings,
  PetProfile,
} from '../src/shared/types';
import { createStarterPets } from './starterPets';

interface StoredPetMeta extends Omit<PetProfile, 'imageDataUrl'> {
  imageFile: string;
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

const DEFAULT_SETTINGS: GlobalSettings = {
  lockedClickThrough: false,
  soundEnabled: true,
  groundOffset: 0,
  petInteractionsEnabled: true,
  movementMode: 'roam',
  aiCartoon: { ...DEFAULT_AI_CARTOON },
};

export class PetStore {
  private baseDir: string;
  private petsDir: string;
  private stateFile: string;
  private state: AppStatePayload | null = null;

  constructor() {
    this.baseDir = path.join(app.getPath('userData'), 'anypet-data');
    this.petsDir = path.join(this.baseDir, 'pets');
    this.stateFile = path.join(this.baseDir, 'state.json');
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
    const ext = isSvg ? 'svg' : 'png';
    const fileName = `${petId}.${ext}`;
    const filePath = path.join(this.petsDir, fileName);

    const commaIdx = dataUrl.indexOf(',');
    const base64 = commaIdx >= 0 ? dataUrl.slice(commaIdx + 1) : dataUrl;
    fs.writeFileSync(filePath, Buffer.from(base64, 'base64'));

    // Clean up alternate extension if pet image format changed
    const otherExt = isSvg ? 'png' : 'svg';
    const otherPath = path.join(this.petsDir, `${petId}.${otherExt}`);
    if (fs.existsSync(otherPath)) {
      fs.unlinkSync(otherPath);
    }

    return fileName;
  }

  private readFileToDataUrl(fileName: string): string | null {
    const filePath = path.join(this.petsDir, fileName);
    if (!fs.existsSync(filePath)) return null;
    const buf = fs.readFileSync(filePath);
    const mime = fileName.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
    return `data:${mime};base64,${buf.toString('base64')}`;
  }

  private removePetImageFiles(id: string): void {
    for (const ext of ['png', 'svg']) {
      const p = path.join(this.petsDir, `${id}.${ext}`);
      if (fs.existsSync(p)) {
        try {
          fs.unlinkSync(p);
        } catch {
          // ignore
        }
      }
    }
  }

  private persistState(payload: AppStatePayload): void {
    this.ensureDirs();
    const stored: StoredStateFile = {
      settings: payload.settings,
      pets: payload.pets.map((pet) => {
        const imageFile = this.writeDataUrlToFile(pet.id, pet.imageDataUrl);
        const { imageDataUrl: _omit, ...rest } = pet;
        return { ...rest, imageFile };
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
        settings: { ...DEFAULT_SETTINGS },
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
        const { imageFile: _omit, ...rest } = meta;
        pets.push({ ...rest, imageDataUrl: dataUrl });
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

      const loadedState: AppStatePayload = {
        pets: sanitizedPets,
        settings: {
          ...DEFAULT_SETTINGS,
          ...(raw.settings ?? {}),
          aiCartoon: normalizeAiCartoonSettings(raw.settings?.aiCartoon),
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
        settings: { ...DEFAULT_SETTINGS },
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
      nextPets[idx] = pet;
    } else {
      nextPets.unshift(pet);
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
      eyes: { ...source.eyes },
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
}
