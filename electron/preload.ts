import type { TimerSnapshot, PomodoroPlan } from '../src/shared/focus';
import type { CatchResult, Progress, ShareOptions, StageReaction } from '../src/shared/companion';
import type { InvitationResult } from '../src/shared/invitations';
import type { StageArea, StagePosition, StageState } from '../src/shared/stageLayout';
import type { MemoryOptions, Toy } from '../src/shared/memory';
import type { ReplayRequest, ReplayStatus } from '../src/shared/replay';
import type { DraftReference, WorkshopDraft } from '../src/shared/drafts';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  AiChange, AiChangeResult, StudioState,
  AutoImportPayload,
  CartoonizeRequest,
  CartoonizeResponse,
  GlobalSettings,
  MemoryResult,
  PackPreviewResult,
  PackSelection,
  PetPackActionResult,
  PetProfile,
  RecoveryAction,
  RecoveryInfo,
  StageBubblePayload,
  StudioModalTarget,
  UpdateStatePayload,
} from '../src/shared/types';

contextBridge.exposeInMainWorld('anypet', {
  recovery: (action: RecoveryAction, id?: string): Promise<RecoveryInfo> =>
    ipcRenderer.invoke('store:recovery', action, id),
  getState: (): Promise<StageState> => ipcRenderer.invoke('state:get'),
  startFocus: (minutes: number, muted: boolean): Promise<boolean> =>
    ipcRenderer.invoke('stage:start-focus', minutes, muted),
  startPomodoro: (plan: PomodoroPlan) => ipcRenderer.invoke('studio:pomodoro', plan),
  getTimer: () => ipcRenderer.invoke('studio:timer'),
  stopTimer: (revision: number) => ipcRenderer.invoke('studio:stop-timer', revision),
  onTimer: (cb: (snapshot: TimerSnapshot) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, snapshot: TimerSnapshot) => cb(snapshot);
    ipcRenderer.on('studio:timer-changed', handler);
    return () => ipcRenderer.removeListener('studio:timer-changed', handler);
  },
  managePets: (ids: string[], action: string) => ipcRenderer.invoke('studio:manage-pets', ids, action),
  onStateChanged: (cb: (state: StageState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: StageState) => cb(state);
    ipcRenderer.on('state:changed', handler);
    return () => ipcRenderer.removeListener('state:changed', handler);
  },
  rememberPositions: (positions: StagePosition[]): Promise<boolean> =>
    ipcRenderer.invoke('stage:positions', positions),
  setStageArea: (area: StageArea): Promise<boolean> => ipcRenderer.invoke('stage:set-area', area),
  onDrawStageArea: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('stage:draw-area', handler);
    return () => ipcRenderer.removeListener('stage:draw-area', handler);
  },
  onStageRelocated: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('stage:relocated', handler);
    return () => ipcRenderer.removeListener('stage:relocated', handler);
  },
  getStudioState: (): Promise<StudioState> => ipcRenderer.invoke('studio:state'),
  onStudioStateChanged: (cb: (state: StudioState) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: StudioState) => cb(state);
    ipcRenderer.on('studio:changed', handler);
    return () => ipcRenderer.removeListener('studio:changed', handler);
  },
  getPetForEdit: (id: string): Promise<PetProfile | null> => ipcRenderer.invoke('studio:pet-for-edit', id),
  listDrafts: () => ipcRenderer.invoke('studio:list-drafts'),
  saveDraft: (draft: WorkshopDraft, current?: DraftReference) => ipcRenderer.invoke('studio:save-draft', draft, current),
  openDraft: (ref: DraftReference) => ipcRenderer.invoke('studio:open-draft', ref),
  deleteDraft: (ref: DraftReference) => ipcRenderer.invoke('studio:delete-draft', ref),
  getMemory: (id: string): Promise<MemoryResult> => ipcRenderer.invoke('studio:memory', id),
  setMemoryOptions: (id: string, options: Partial<MemoryOptions>): Promise<MemoryResult> =>
    ipcRenderer.invoke('studio:memory-options', id, options),
  clearMemory: (id: string): Promise<MemoryResult> => ipcRenderer.invoke('studio:clear-memory', id),
  replayToy: (id: string, toy: Toy): Promise<ReplayStatus> => ipcRenderer.invoke('studio:replay', id, toy),
  onReplay: (cb: (request: ReplayRequest) => ReplayStatus) => {
    const handler = async (_event: Electron.IpcRendererEvent, serial: number) => {
      try {
        const request: ReplayRequest | null = await ipcRenderer.invoke('stage:take-replay', serial);
        if (request) await ipcRenderer.invoke('stage:replay-result', serial, cb(request));
      } catch { /* A closing or replaced stage leaves the request to time out. */ }
    };
    ipcRenderer.on('stage:replay', handler);
    return () => ipcRenderer.removeListener('stage:replay', handler);
  },
  changeAi: (change: AiChange): Promise<AiChangeResult> => ipcRenderer.invoke('ai:change', change),
  onSpawnImpulse: (cb: (petId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, petId: string) => cb(petId);
    ipcRenderer.on('stage:spawn-impulse', handler);
    return () => ipcRenderer.removeListener('stage:spawn-impulse', handler);
  },
  onSummonAll: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('stage:summon', handler);
    return () => ipcRenderer.removeListener('stage:summon', handler);
  },
  onStageBubble: (cb: (payload: StageBubblePayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: StageBubblePayload) => cb(payload);
    ipcRenderer.on('stage:bubble', handler);
    return () => ipcRenderer.removeListener('stage:bubble', handler);
  },
  requestInvitation: (idleIds: string[]): Promise<InvitationResult> => ipcRenderer.invoke('stage:invitation', idleIds),
  answerInvitation: (id: string, day: string, accept: boolean): Promise<boolean> =>
    ipcRenderer.invoke('stage:answer-invitation', id, day, accept),
  onWithdrawInvitation: (cb: () => void) => {
    const handler = () => cb();
    ipcRenderer.on('stage:withdraw-invitation', handler);
    return () => ipcRenderer.removeListener('stage:withdraw-invitation', handler);
  },
  onStudioEditPet: (cb: (petId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, petId: string) => cb(petId);
    ipcRenderer.on('studio:edit-pet', handler);
    return () => ipcRenderer.removeListener('studio:edit-pet', handler);
  },
  onStudioOpenModal: (cb: (modal: StudioModalTarget) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, modal: StudioModalTarget) => cb(modal);
    ipcRenderer.on('studio:open-modal', handler);
    return () => ipcRenderer.removeListener('studio:open-modal', handler);
  },
  consumePendingImport: (): Promise<AutoImportPayload | null> =>
    ipcRenderer.invoke('studio:consume-pending-import'),
  onAutoImport: (cb: (payload: AutoImportPayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, payload: AutoImportPayload) => cb(payload);
    ipcRenderer.on('studio:auto-import', handler);
    return () => ipcRenderer.removeListener('studio:auto-import', handler);
  },
  upsertPet: (pet: PetProfile, expectedCreatedAt?: number): Promise<void> =>
    ipcRenderer.invoke('pet:upsert', pet, expectedCreatedAt),
  patchPet: (id: string, partial: Partial<PetProfile>): Promise<void> =>
    ipcRenderer.invoke('pet:patch', id, partial),
  deletePet: (id: string): Promise<void> => ipcRenderer.invoke('pet:delete', id),
  duplicatePet: (id: string): Promise<void> => ipcRenderer.invoke('pet:duplicate', id),
  stowAllPets: (): Promise<void> => ipcRenderer.invoke('pet:stow-all'),
  restoreStowedPets: (): Promise<void> => ipcRenderer.invoke('pet:restore-stowed'),
  reportReaction: (id: string, reaction: StageReaction): Promise<Progress | null> =>
    ipcRenderer.invoke('stage:reaction', id, reaction),
  partnerCounts: (id: string): Promise<[string, number][] | null> => ipcRenderer.invoke('stage:partners', id),
  beginCatch: (id: string, partnerId: string): Promise<number | null> =>
    ipcRenderer.invoke('stage:begin-catch', id, partnerId),
  finishCatch: (round: number, reaction?: StageReaction): Promise<CatchResult> =>
    ipcRenderer.invoke('stage:finish-catch', round, reaction),
  onProgress: (cb: (id: string, progress: Progress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, id: string, progress: Progress) => cb(id, progress);
    ipcRenderer.on('pet:progress', handler);
    return () => ipcRenderer.removeListener('pet:progress', handler);
  },
  openProfile: (petId: string): Promise<void> => ipcRenderer.invoke('studio:profile', petId),
  exportPetPack: (petId: string, options?: ShareOptions): Promise<PetPackActionResult> =>
    ipcRenderer.invoke('pet:export-pack', petId, options),
  previewPetPack: (): Promise<PackPreviewResult> => ipcRenderer.invoke('pet:preview-pack'),
  cancelPetPack: (id: string): Promise<void> => ipcRenderer.invoke('pet:cancel-pack', id),
  importPetPack: (id: string, selection: PackSelection): Promise<PetPackActionResult> =>
    ipcRenderer.invoke('pet:import-pack', id, selection),
  updateSettings: (partial: Partial<GlobalSettings>): Promise<void> =>
    ipcRenderer.invoke('settings:update', partial),
  testPetBubble: (payload: StageBubblePayload): Promise<void> =>
    ipcRenderer.invoke('stage:test-bubble', payload),
  cartoonizeImage: (req: CartoonizeRequest): Promise<CartoonizeResponse> =>
    ipcRenderer.invoke('ai:cartoonize', req),
  setIgnoreMouse: (ignore: boolean): void => {
    ipcRenderer.send('stage:set-ignore-mouse', ignore);
  },
  openStudio: (editPetId?: string): Promise<void> =>
    ipcRenderer.invoke('studio:open', editPetId),
  summonAllToCenter: (): Promise<void> => ipcRenderer.invoke('stage:summon-all'),
  getUpdateState: (): Promise<UpdateStatePayload> => ipcRenderer.invoke('update:get-state'),
  onUpdateState: (cb: (state: UpdateStatePayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: UpdateStatePayload) => cb(state);
    ipcRenderer.on('update:state', handler);
    return () => ipcRenderer.removeListener('update:state', handler);
  },
  checkForUpdates: (options?: { silent?: boolean }): Promise<UpdateStatePayload> =>
    ipcRenderer.invoke('update:check', options),
  downloadUpdate: (options?: { useMirror?: boolean }): Promise<UpdateStatePayload> =>
    ipcRenderer.invoke('update:download', options),
  cancelUpdateDownload: (): Promise<UpdateStatePayload> => ipcRenderer.invoke('update:cancel'),
  installUpdate: (options?: {
    silent?: boolean;
  }): Promise<{ ok: boolean; error?: string; devRevealed?: boolean }> =>
    ipcRenderer.invoke('update:install', options),
  openExternalUrl: (url: string): Promise<void> => ipcRenderer.invoke('app:open-external', url),
});
