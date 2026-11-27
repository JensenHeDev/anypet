import { contextBridge, ipcRenderer } from 'electron';
import type {
  AppStatePayload,
  AutoImportPayload,
  CartoonizeRequest,
  CartoonizeResponse,
  GlobalSettings,
  PetProfile,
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
  onStudioEditPet: (cb: (petId: string) => void) => {
    const handler = (_event: Electron.IpcRendererEvent, petId: string) => cb(petId);
    ipcRenderer.on('studio:edit-pet', handler);
    return () => ipcRenderer.removeListener('studio:edit-pet', handler);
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
  updateSettings: (partial: Partial<GlobalSettings>): Promise<AppStatePayload> =>
    ipcRenderer.invoke('settings:update', partial),
  cartoonizeImage: (req: CartoonizeRequest): Promise<CartoonizeResponse> =>
    ipcRenderer.invoke('ai:cartoonize', req),
  setIgnoreMouse: (ignore: boolean): void => {
    ipcRenderer.send('stage:set-ignore-mouse', ignore);
  },
  openStudio: (editPetId?: string): Promise<void> =>
    ipcRenderer.invoke('studio:open', editPetId),
  summonAllToCenter: (): Promise<void> => ipcRenderer.invoke('stage:summon-all'),
});
