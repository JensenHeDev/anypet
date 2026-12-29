import type { Progress, ShareOptions } from '../src/shared/companion';
import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppStatePayload,
  AutoImportPayload,
  CartoonizeRequest,
  CartoonizeResponse,
  GlobalSettings,
  PetPackActionResult,
  PetProfile,
  StageBubblePayload,
  StudioModalTarget,
  UpdateStatePayload,
} from '../src/shared/types';

contextBridge.exposeInMainWorld('anypet', {
  getState: (): Promise<AppStatePayload> => ipcRenderer.invoke('state:get'),
  onStateChanged: (cb: (state: AppStatePayload) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, state: AppStatePayload) => cb(state);
    ipcRenderer.on('state:changed', handler);
    return () => ipcRenderer.removeListener('state:changed', handler);
  },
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
  upsertPet: (pet: PetProfile): Promise<AppStatePayload> =>
    ipcRenderer.invoke('pet:upsert', pet),
  patchPet: (id: string, partial: Partial<PetProfile>): Promise<AppStatePayload> =>
    ipcRenderer.invoke('pet:patch', id, partial),
  deletePet: (id: string): Promise<AppStatePayload> => ipcRenderer.invoke('pet:delete', id),
  duplicatePet: (id: string): Promise<AppStatePayload> => ipcRenderer.invoke('pet:duplicate', id),
  stowAllPets: (): Promise<AppStatePayload> => ipcRenderer.invoke('pet:stow-all'),
  restoreStowedPets: (): Promise<AppStatePayload> => ipcRenderer.invoke('pet:restore-stowed'),
  saveProgress: (id: string, progress: Progress) => ipcRenderer.send('pet:progress', id, progress),
  onProgress: (cb: (id: string, progress: Progress) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, id: string, progress: Progress) => cb(id, progress);
    ipcRenderer.on('pet:progress', handler);
    return () => ipcRenderer.removeListener('pet:progress', handler);
  },
  openProfile: (petId: string): Promise<void> => ipcRenderer.invoke('studio:profile', petId),
  exportPetPack: (petId: string, options?: ShareOptions): Promise<PetPackActionResult> =>
    ipcRenderer.invoke('pet:export-pack', petId, options),
  importPetPack: (): Promise<PetPackActionResult> => ipcRenderer.invoke('pet:import-pack'),
  updateSettings: (partial: Partial<GlobalSettings>): Promise<AppStatePayload> =>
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
  showSystemNotification: (payload: { title: string; body: string }): Promise<void> =>
    ipcRenderer.invoke('system:notify', payload),
});
