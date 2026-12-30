import type { AppStatePayload, RecoveryAction, RecoveryInfo } from '../src/shared/types';
import type { PetStore } from './petStore';
import { StoreError } from './storeFiles';

interface RecoveryHost {
  pause: () => void;
  openFolder: (directory: string) => Promise<string>;
  close: () => void;
  resume: (state: AppStatePayload) => void;
}

// The renderer only gets summaries and opaque IDs. It cannot supply a path,
// a replacement index, or raw progress for a recovery operation.
export async function handleRecovery(
  store: PetStore, host: RecoveryHost, action: RecoveryAction, id?: string
): Promise<RecoveryInfo> {
  const empty = { snapshots: [], canClear: false };
  try {
    if (action === 'inspect') {
      host.pause();
      return store.beginRecovery();
    }
    if (action === 'close') {
      store.closeRecovery();
      host.close();
      return empty;
    }
    if (!store.recovering) throw new StoreError('paused');
    if (action === 'open') {
      if (await host.openFolder(store.recoveryDirectory)) throw new StoreError('io');
      if (!store.recovering) return empty;
      return store.beginRecovery();
    }
    if (action === 'clear') {
      store.clearRecovery();
      return store.beginRecovery();
    }
    if (action !== 'retry' && action !== 'growth' && action !== 'memory' && action !== 'reset-memory' && action !== 'restore') {
      throw new StoreError('paused');
    }
    host.resume(store.recover(action, id));
    return empty;
  } catch (error) {
    const detail = error instanceof StoreError ? error.message : new StoreError('io').message;
    try { return { ...store.beginRecovery(), error: detail }; }
    catch { return { ...empty, error: detail, blocked: store.recoveryBlocked }; }
  }
}
