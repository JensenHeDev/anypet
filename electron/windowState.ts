import type { AppStatePayload, PetProfile, StudioState, WardrobePet } from '../src/shared/types';
import { cleanLines, normalizeProgress, packPet, scalarFields as fields } from '../src/shared/companion';
import type { PetStore } from './petStore';
import { thumbnail } from './petImages';

function stageSettings({ settings: s }: AppStatePayload) {
  return {
    ...fields(s, ['language', 'lockedClickThrough', 'soundEnabled', 'groundOffset', 'petInteractionsEnabled',
      'autonomousEnabled', 'collisionsEnabled', 'movementMode', 'bubblesEnabled']),
  };
}

function renderPet(pet: PetProfile): PetProfile {
  const missing = pet.missingImages?.filter(key => key !== 'original' && key !== 'main');
  return {
    ...(missing?.length && { missingImages: missing }),
    ...fields(pet, ['id', 'active', 'createdAt', 'clonedFrom']),
    ...packPet(pet, { lines: true, progress: true }),
  };
}

export function editorPet(store: PetStore, id: string): PetProfile | null {
  const pet = store.petDetails(id, true);
  if (!pet) return null;
  return {
    ...fields(pet, ['id', 'active', 'createdAt']),
    ...packPet(pet, { original: true }),
    ...(pet.missingImages && { missingImages: pet.missingImages.slice() }),
  };
}

// Hold only the last set of live sprites. The initial reply always contains
// everything needed to draw, including after a reload or recovery.
export class StageFeed {
  private previous = new Map<string, PetProfile>();

  initial(state: AppStatePayload): AppStatePayload {
    this.previous.clear();
    return this.project(state, false);
  }

  update(state: AppStatePayload) {
    return this.project(state, true);
  }

  private project(state: AppStatePayload, incremental: boolean) {
    const active = state.pets.filter(p => p.active && p.imageDataUrl);
    const pets = active.map(p => {
      const before = this.previous.get(p.id);
      const profile = renderPet(p);
      if (incremental && before?.imageDataUrl === p.imageDataUrl && before.poses === p.poses) {
        // Empty imageDataUrl is reserved for reuse. Unrenderable pets never
        // enter this stream. If poses change, send the complete replacement.
        profile.imageDataUrl = '';
        delete profile.poses;
      }
      return profile;
    });
    this.previous = new Map(active.map(p => [p.id, p]));
    return { pets, settings: stageSettings(state) };
  }
}

export class StudioFeed {
  private previews = new Map<string, string>();

  project(store: PetStore): StudioState {
    const state = store.loadState();
    const previews = new Map<string, string>();
    const pets = state.pets.map((p): WardrobePet => {
      const image = p.imageDataUrl;
      const preview = previews.get(image) ?? this.previews.get(image) ?? thumbnail(image);
      previews.set(image, preview);
      return {
        ...fields(p, ['id', 'name', 'active', 'clonedFrom', 'scale', 'liveliness', 'personality', 'createdAt']),
        thumbnail: preview, hasOriginal: store.hasOriginal(p), eyesEnabled: !!p.eyes.enabled,
        poseCount: Object.keys(p.poses ?? {}).length,
        ...(p.missingImages && { missingImages: p.missingImages.slice() }),
        ...(p.customLines && { customLines: cleanLines(p.customLines) }),
        ...(p.progress && { progress: normalizeProgress(p.progress) }),
      };
    });
    this.previews = previews;
    const s = state.settings;
    return {
      pets, ai: store.aiStatus(), progressUnavailable: state.progressUnavailable,
      memoryUnavailable: state.memoryUnavailable,
      settings: {
        ...stageSettings(state),
        reminders: s.reminders?.map(r => fields(r, ['id', 'enabled', 'kind', 'time', 'weekdaysOnly',
          'intervalMinutes', 'message', 'petId'])),
        ...fields(s, ['autoLaunch', 'lastSeenVersion', 'autoDownloadUpdate',
          'lastUpdatePromptVersion', 'lastUpdatePromptAt']),
        lastStowedPetIds: s.lastStowedPetIds?.slice(),
      },
    };
  }
}
