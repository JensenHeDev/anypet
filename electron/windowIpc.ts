import { DEFAULT_LANGUAGE, formatText, translateText } from '../src/shared/i18n';
import { app, dialog, ipcMain, type BrowserWindow } from 'electron';
import path from 'node:path';
import type { AiChange, CartoonizeRequest, MemoryResult, PackPreviewResult, PackSelection, PetPackActionResult, StageBubblePayload } from '../src/shared/types';
import { PackError, previewPack, readPack, savePack, selectPack } from './petPack';
import { StoreError } from './storeFiles';
import { ReminderScheduler, type ClockReading } from './reminderScheduler';
import type { FocusSession } from '../src/shared/focus';
import { normalizeProgress, packPet, type CatchResult, type Progress, type ShareOptions, type StageReaction } from '../src/shared/companion';
import { isToy, type MemoryOptions } from '../src/shared/memory';
import { replayExpired, replayLifetime, replayMessages, type ReplayRequest, type ReplayStatus } from '../src/shared/replay';
import { cartoonizeWithAi } from './cartoonService';
import type { PetStore } from './petStore';
import type { StageLayout } from './stageLayout';
import { editorPet, StageFeed, StudioFeed } from './windowState';
import type { DraftReference, DraftResult } from '../src/shared/drafts';
import { DraftError, type DraftStore } from './draftStore';

interface WindowHost {
  store: PetStore;
  layout?: StageLayout;
  areaChanged?: () => void;
  focusChanged?: () => void;
  notify?: (text: string) => void;
  imported?: () => void;
  stageWin?: BrowserWindow | null;
  studioWin?: BrowserWindow | null;
}

export function registerWindowIpc(
  host: () => WindowHost,
  saveDialog = (win: BrowserWindow, options: Electron.SaveDialogOptions) => dialog.showSaveDialog(win, options),
  clock: () => ClockReading = () => ({ wall: Date.now(), steady: performance.now() }),
  openDialog = (win: BrowserWindow, options: Electron.OpenDialogOptions) => dialog.showOpenDialog(win, options)
) {
  const stageFeed = new StageFeed();
  let studioFeed = new StudioFeed();
  const schedule = new ReminderScheduler();
  let timer: ReturnType<typeof setTimeout> | undefined;
  let publishedTimer: FocusSession | undefined;
  let revision = 0;
  let screenLocked = false;
  let onBattery = false;
  const snapshot = () => ({ revision, session: publishedTimer });
  let readyStage: BrowserWindow | undefined;
  let picker = 0;
  let pack: { id: string; store: PetStore; win: BrowserWindow; pet: ReturnType<typeof readPack> } | undefined;
  function discardPack() {
    picker++;
    pack = undefined;
  }
  // One ephemeral round per shared toy. A late return cannot be reassigned
  // to another game, a replaced pet, or a newly loaded stage.
  let nextRound = 0;
  let playing: { round: number; valid: () => boolean; id: string; partnerId: string } | undefined;
  let startup: { bubble: StageBubblePayload; expires: number } | undefined;

  function studio(event: Electron.IpcMainInvokeEvent) {
    const { store, studioWin } = host();
    if (!studioWin || studioWin.isDestroyed() || event.sender !== studioWin.webContents ||
        event.senderFrame !== studioWin.webContents.mainFrame) throw new Error('仅限工坊操作');
    return { store, studioWin };
  }

  function stage(event: Electron.IpcMainInvokeEvent) {
    const { stageWin, store } = host();
    if (!stageWin || stageWin.isDestroyed() || event.sender !== stageWin.webContents ||
        event.senderFrame !== stageWin.webContents.mainFrame) throw new Error('仅限舞台操作');
    return store;
  }

  function stageState(store: PetStore, initial: boolean) {
    const state = store.loadState();
    if (initial || (playing && !playing.valid())) playing = undefined;
    const visible = screenLocked ? { ...state, pets: [] } : state;
    const payload = { ...(initial ? stageFeed.initial(visible) : stageFeed.update(visible)),
      focus: schedule.focus, screenLocked, onBattery };
    const { layout } = host();
    return layout && !store.recovering
      ? { ...payload, stagePositions: layout.forStage(state.pets), stageArea: layout.area } : payload;
  }

  function pauseSchedule() {
    discardPack();
    clearTimeout(timer);
    playing = undefined;
    pending?.finish('expired');
    startup = undefined;
    schedule.pause();
  }

  // State changes, the next deadline and system resume all use this same
  // path. Deliver wardrobe/focus changes before their corresponding bubble.
  function refreshSchedule(sendState = false, endEarly = false) {
    clearTimeout(timer);
    const { store, stageWin, focusChanged, notify } = host();
    if (store.recovering) return pauseSchedule();
    const state = store.loadState();
    const now = clock();
    const { delay, bubble } = schedule.check(state, now, endEarly, screenLocked);
    if (delay !== undefined) timer = setTimeout(refreshSchedule, delay);
    const current = schedule.timer;
    const changed = publishedTimer?.endsAt !== current?.endsAt ||
      publishedTimer?.pomodoro?.phase !== current?.pomodoro?.phase ||
      publishedTimer?.pomodoro?.round !== current?.pomodoro?.round;
    if (changed) {
      // A new work phase can start autonomously during a break-time interaction.
      if (schedule.focus) {
        pending?.finish('focusing');
        playing = undefined;
        store.invitations.cancel();
      }
      publishedTimer = current;
      revision++;
      const { studioWin } = host();
      if (studioWin && !studioWin.isDestroyed()) studioWin.webContents.send('studio:timer-changed', snapshot());
      focusChanged?.();
    }
    if ((sendState || changed) && stageWin && !stageWin.isDestroyed()) {
      stageWin.webContents.send('state:changed', stageState(store, false));
    }
    if (!state.pets.some(p => p.active && p.imageDataUrl)) startup = undefined;
    if (!bubble || screenLocked) return;
    // Scheduled user messages must pass through verbatim.
    if (bubble.focusComplete) bubble.text = translateText(bubble.text, state.settings.language ?? DEFAULT_LANGUAGE);
    store.invitations.cancel();
    if (stageWin && !stageWin.isDestroyed() && stageWin === readyStage) {
      stageWin.webContents.send('stage:bubble', bubble);
    } else {
      startup = { bubble, expires: now.wall + (bubble.durationMs ?? 12_000) };
    }
    notify?.(bubble.text);
  }

  function broadcast() {
    const { store, studioWin } = host();
    refreshSchedule(true);
    if (studioWin && !studioWin.isDestroyed()) {
      studioWin.webContents.send('studio:changed', studioFeed.project(store));
    }
  }

  function memoryAction(event: Electron.IpcMainInvokeEvent, id: string, action: 'read' | 'options' | 'clear',
    options?: Partial<MemoryOptions>): MemoryResult {
    const { store } = studio(event);
    if (store.recovering) return { ok: false, error: '请先完成存档恢复。' };
    try {
      if (action === 'options' && (!options || typeof options !== 'object' || Array.isArray(options) ||
          !Object.keys(options).length || Object.entries(options).some(([key, value]) =>
            !['recording', 'invitations'].includes(key) || typeof value !== 'boolean'))) {
        return { ok: false, error: '记忆设置无效。' };
      }
      if (action === 'clear') store.clearMemory(id);
      const memory = action === 'options' ? store.setMemoryOptions(id, options!) : store.getMemory(id);
      if (!memory) return { ok: false, error: '无法读取这只主宠的回忆，请检查衣柜和本机快照。' };
      // Only the requesting profile receives the history. Ordinary state
      // changes let the stage reconsider eligibility without seeing consent.
      if (action !== 'read') broadcast();
      return { ok: true, memory };
    } catch {
      return { ok: false, error: store.recovering ? '清除尚未完成，请重启应用以继续处理。' :
        '无法读写回忆，请检查磁盘空间和存档权限后重试。' };
    }
  }

  ipcMain.handle('studio:memory', (event, id: string) => memoryAction(event, id, 'read'));
  ipcMain.handle('studio:memory-options', (event, id: string, options: Partial<MemoryOptions>) =>
    memoryAction(event, id, 'options', options));
  ipcMain.handle('studio:clear-memory', (event, id: string) => memoryAction(event, id, 'clear'));

  // Drafts stay outside wardrobe broadcasts, sharing, and snapshot rotation.
  function draftAction<T>(event: Electron.IpcMainInvokeEvent, run: (drafts: DraftStore) => T): DraftResult<T> {
    const { store } = studio(event);
    if (store.recovering || store.recoveryBlocked) return { ok: false, error: '请先完成存档恢复。' };
    try { return { ok: true, value: run(store.drafts) }; }
    catch (error) {
      return { ok: false, error: error instanceof DraftError ? error.message :
        '无法读写本地草稿，请检查磁盘空间和目录权限后重试。' };
    }
  }
  ipcMain.handle('studio:list-drafts', event => draftAction(event, drafts => drafts.list()));
  ipcMain.handle('studio:save-draft', (event, value: unknown, ref?: DraftReference) =>
    draftAction(event, drafts => drafts.save(value, ref)));
  ipcMain.handle('studio:open-draft', (event, ref: DraftReference) =>
    draftAction(event, drafts => drafts.open(ref)));
  ipcMain.handle('studio:delete-draft', (event, ref: DraftReference) =>
    draftAction(event, drafts => drafts.delete(ref)));

  // The desktop has one shared toy slot. Send a wake-up only, then let the
  // current stage claim one short-lived request after a second state check.
  let serial = 0;
  let pending: {
    serial: number;
    take: () => ReplayRequest | null;
    taken: boolean;
    finish: (status: ReplayStatus) => void;
  } | undefined;
  ipcMain.handle('studio:replay', (event, id: string, toy: unknown): ReplayStatus | Promise<ReplayStatus> => {
    const { store, studioWin } = studio(event);
    const { stageWin } = host();
    if (!isToy(toy) || store.recovering || !stageWin || stageWin.isDestroyed()) return 'unavailable';
    const { pets, settings } = store.loadState();
    const pet = pets.find(p => p.id === id && !p.clonedFrom);
    if (!pet?.active) return 'stowed';
    if (!pet.imageDataUrl) return 'missing';
    if (screenLocked) return 'locked';
    if (schedule.focus) return 'focusing';
    if (settings.lockedClickThrough) return 'locked';
    if (pending) return 'busy';
    const request: ReplayRequest = { petId: id, toy, mode: settings.movementMode ?? 'roam', issuedAt: Date.now() };
    const deadline = performance.now() + replayLifetime;
    const ticket = ++serial;
    return new Promise<ReplayStatus>(resolve => {
      const finish = (status: ReplayStatus) => {
        if (pending?.serial !== ticket) return;
        clearTimeout(timer);
        pending = undefined;
        resolve(status);
      };
      const timer = setTimeout(() => finish('expired'), replayLifetime);
      pending = {
        serial: ticket, taken: false, finish,
        take() {
          const current = host();
          if (current.store !== store || current.studioWin !== studioWin || studioWin.isDestroyed() ||
              current.stageWin !== stageWin || store.recovering || screenLocked || schedule.focus || performance.now() >= deadline ||
              replayExpired(request, Date.now())) return null;
          const state = store.loadState();
          if (!state.pets.includes(pet) || !pet.active || !pet.imageDataUrl || state.settings.lockedClickThrough ||
              (state.settings.movementMode ?? 'roam') !== request.mode) return null;
          return request;
        },
      };
      try { stageWin.webContents.send('stage:replay', ticket); }
      catch { finish('unavailable'); }
    });
  });
  ipcMain.handle('stage:take-replay', (event, ticket: number) => {
    stage(event);
    if (!pending || pending.serial !== ticket || pending.taken) return null;
    pending.taken = true;
    const request = pending.take();
    if (!request) pending.finish('expired');
    return request;
  });
  ipcMain.handle('stage:replay-result', (event, ticket: number, status: ReplayStatus) => {
    stage(event);
    if (pending?.serial === ticket && pending.taken) {
      pending.finish(typeof status === 'string' && Object.hasOwn(replayMessages, status) ? status : 'unavailable');
    }
  });

  ipcMain.handle('state:get', event => {
    const store = stage(event);
    readyStage = host().stageWin!;
    const initialBubble = startup && startup.expires > clock().wall ? startup.bubble : undefined;
    startup = undefined;
    return { ...stageState(store, true), initialBubble };
  });
  ipcMain.handle('studio:timer', event => {
    studio(event);
    return snapshot();
  });
  ipcMain.handle('studio:stop-timer', (event, expected: unknown) => {
    if (studio(event).store.recovering || !publishedTimer || expected !== revision) return false;
    refreshSchedule(false, true);
    return true;
  });
  ipcMain.handle('studio:pomodoro', (event, plan: unknown) => {
    const { store } = studio(event);
    if (store.recovering || screenLocked || !store.loadState().pets.some(p => p.active && p.imageDataUrl) ||
        !schedule.startPomodoro(plan, clock())) return false;
    refreshSchedule();
    return true;
  });
  ipcMain.handle('stage:start-focus', (event, minutes: unknown, muted: unknown) => {
    const store = stage(event);
    if (store.recovering) return false;
    const { settings, pets } = store.loadState();
    if (screenLocked || settings.lockedClickThrough || !pets.some(p => p.active && p.imageDataUrl) ||
        !schedule.start(minutes, muted, clock())) return false;
    refreshSchedule();
    return true;
  });
  ipcMain.handle('stage:positions', (event, positions: unknown) => {
    const store = stage(event);
    return !screenLocked && !store.recovering && !schedule.focus && !!host().layout?.remember(store.loadState().pets, positions);
  });
  ipcMain.handle('stage:set-area', (event, area: unknown) => {
    const store = stage(event);
    if (screenLocked || store.recovering || schedule.focus) return false;
    const { pets, settings } = store.loadState();
    const { layout, stageWin, areaChanged } = host();
    if (settings.lockedClickThrough || !pets.some(p => p.active && p.imageDataUrl) ||
        !layout?.setArea(area)) return false;
    stageWin!.webContents.send('state:changed', stageState(store, false));
    areaChanged?.();
    return true;
  });
  ipcMain.handle('stage:invitation', (event, idleIds: unknown) => {
    const { sender } = event;
    const store = stage(event);
    if (screenLocked || schedule.focus) return null;
    return store.invitations.request(idleIds, () => {
      if (!sender.isDestroyed() && sender === host().stageWin?.webContents) sender.send('stage:withdraw-invitation');
    });
  });
  ipcMain.handle('stage:answer-invitation', (event, id: string, day: string, accept: boolean) =>
    stage(event).invitations.answer(id, day, accept));
  function publishProgress(store: PetStore, id: string, saved?: Progress) {
    const { studioWin } = host();
    if (saved) {
      if (studioWin && !studioWin.isDestroyed()) studioWin.webContents.send('pet:progress', id, saved);
      return saved;
    }
    // Reconcile stale optimistic counts without broadcasting a duplicate.
    const active = store.loadState().pets.find(p => p.id === id && p.active && p.imageDataUrl && !p.clonedFrom);
    return active ? normalizeProgress(active.progress) : null;
  }

  ipcMain.handle('stage:reaction', (event, id: string, reaction: StageReaction) => {
    const store = stage(event);
    if (screenLocked || store.recovering || schedule.focus) return null;
    return publishProgress(store, id, store.recordReaction(id, reaction));
  });
  ipcMain.handle('stage:partners', (event, id: string) => {
    const store = stage(event);
    if (screenLocked || schedule.focus) return null;
    try { return store.partnerCounts(id); } catch { return null; }
  });
  ipcMain.handle('stage:begin-catch', (event, id: string, partnerId: string) => {
    const store = stage(event);
    if (screenLocked || store.recovering || schedule.focus || id === partnerId) return null;
    const { pets, settings } = store.loadState();
    const participants = [id, partnerId].map(key => pets.find(p => p.id === key));
    const valid = () => {
      if (store !== host().store || screenLocked || store.recovering || schedule.focus) return false;
      const state = store.loadState();
      return !state.settings.lockedClickThrough && state.settings.movementMode === settings.movementMode &&
        participants.every(before => before && state.pets.some(p => p.id === before.id &&
          p.createdAt === before.createdAt && p.active && p.imageDataUrl && !p.clonedFrom));
    };
    if (!valid()) return null;
    playing = { round: ++nextRound, valid, id, partnerId };
    return playing.round;
  });
  ipcMain.handle('stage:finish-catch', (event, round: number, reaction?: StageReaction): CatchResult => {
    const store = stage(event);
    if (!playing || round !== playing.round) return { progress: null };
    const { id, partnerId, valid } = playing;
    playing = undefined;
    // Clear, intercept and interruption consume the ticket without a reaction.
    if (!reaction || !valid()) return { progress: null };
    const result = store.recordCatch(id, partnerId, reaction);
    return { progress: publishProgress(store, id, result?.progress), games: result?.games };
  });
  ipcMain.handle('studio:state', event => {
    const { store: petStore, studioWin } = studio(event);
    return studioFeed.project(petStore);
  });
  ipcMain.handle('studio:pet-for-edit', (event, id: string) => {
    const { store: petStore, studioWin } = studio(event);
    const pet = editorPet(petStore, id);
    if (pet?.missingImages?.includes('original')) {
      studioWin?.webContents.send('studio:changed', studioFeed.project(petStore));
    }
    return pet;
  });
  ipcMain.handle('ai:change', (event, change: AiChange) => {
    const { store: petStore, studioWin } = studio(event);
    const result = petStore.changeAi(change);
    if (result.ok) studioWin?.webContents.send('studio:changed', studioFeed.project(petStore));
    return result;
  });

  ipcMain.handle('pet:preview-pack', async (event): Promise<PackPreviewResult> => {
    const { store, studioWin } = studio(event);
    discardPack();
    const request = picker;
    try {
      const selected = await openDialog(studioWin, {
        title: translateText('预览 AnyPet 宠物分享包', store.loadState().settings.language ?? DEFAULT_LANGUAGE), properties: ['openFile'],
        filters: [{ name: translateText('AnyPet 宠物分享包', host().store.loadState().settings.language ?? DEFAULT_LANGUAGE), extensions: ['anypet'] }],
      });
      if (request !== picker || selected.canceled || !selected.filePaths[0] ||
          studio(event).store !== store || store.recovering) return { ok: false, canceled: true };
      const pet = readPack(selected.filePaths[0]);
      const preview = previewPack(pet);
      pack = { id: preview.id, store, win: studioWin, pet };
      return { ok: true, preview };
    } catch (error) {
      return { ok: false, error: error instanceof PackError ? error.message : '无法读取分享包，请检查文件和访问权限。' };
    }
  });
  ipcMain.handle('pet:cancel-pack', (event, id: string) => {
    studio(event);
    if (pack?.id === id) discardPack();
  });
  ipcMain.handle('pet:import-pack', (event, id: string, options: PackSelection): PetPackActionResult => {
    const { store, studioWin } = studio(event);
    if (!pack || pack.id !== id || pack.win !== studioWin || pack.store !== store) {
      return { ok: false, error: '预览已失效，请重新选择分享包。' };
    }
    const { pet: candidate } = pack;
    discardPack();
    let pet;
    try {
      const selected = selectPack(candidate, options);
      pet = store.importPetProfile(selected, options.active === true).pet;
    } catch (error) {
      return { ok: false, error: error instanceof PackError || error instanceof StoreError
        ? error.message : '导入失败，请检查存储空间和访问权限后重试。' };
    }
    // An IPC failure after the durable commit must not invite a second import.
    try {
      (host().imported ?? broadcast)();
      if (pet.active) host().stageWin?.webContents.send('stage:spawn-impulse', pet.id);
    } catch { console.warn('[AnyPet] 已导入，窗口刷新未完成。'); }
    return { ok: true, petName: pet.name };
  });

  ipcMain.handle('pet:export-pack', async (event, petId: string, options?: ShareOptions): Promise<PetPackActionResult> => {
    const { store: petStore, studioWin } = studio(event);
    try {
      const target = petStore.petDetails(petId, false);
      if (!target?.imageDataUrl) {
        return { ok: false, error: '未找到要导出的宠物' };
      }
      const safeName = (target.name || 'anypet').replace(/[<>:"/\\|?*]/g, '_');
      const saveOptions: Electron.SaveDialogOptions = {
        title: formatText(petStore.loadState().settings.language ?? DEFAULT_LANGUAGE, '导出宠物包 — {0}', target.name),
        defaultPath: path.join(app.getPath('desktop'), `${safeName}.anypet`),
        filters: [{ name: translateText('AnyPet 宠物分享包', host().store.loadState().settings.language ?? DEFAULT_LANGUAGE), extensions: ['anypet'] }],
      };
      const res = await saveDialog(studioWin, saveOptions);
      if (res.canceled || !res.filePath) {
        return { ok: false, canceled: true };
      }

      if (studio(event).store !== petStore || petStore.petDetails(target.id, false) !== target) {
        return { ok: false, error: '宠物已更改，请重新确认分享内容。' };
      }
      const selected = petStore.petDetails(target.id, options?.original === true);
      if (!selected || (options?.original === true && !selected.originalImageDataUrl)) {
        return { ok: false, error: '宠物或原照不可用，请检查衣柜和本机快照。' };
      }
      const pack = {
        format: 'anypet-pack',
        version: 1,
        exportedAt: Date.now(),
        pet: packPet(selected, options),
      };
      savePack(res.filePath, pack);
      return { ok: true, filePath: res.filePath, petName: target.name };
    } catch (error) {
      return { ok: false, error: error instanceof PackError ? error.message : '导出宠物包失败，请检查文件和存储位置。' };
    }
  });

  ipcMain.handle('ai:cartoonize', async (event, req: CartoonizeRequest) => {
    const { store: petStore, studioWin } = studio(event);
    const config = petStore.aiForRequest();
    if (!config) return { ok: false, error: '密钥不可用，请在 API 设置中重新配置。' };
    return cartoonizeWithAi(req, config);
  });

  return {
    // A tray callback holds this exact snapshot. A later session can have
    // the same wall deadline after a clock adjustment.
    get focus() { return publishedTimer?.pomodoro?.phase === 'rest' ? undefined : publishedTimer; },
    get timer() { return publishedTimer; },
    get screenLocked() { return screenLocked; },
    setScreenLocked(locked: boolean) {
      if (screenLocked === locked) return;
      // Consume any overdue reminders while delivery is still suppressed.
      if (!locked) refreshSchedule();
      screenLocked = locked;
      startup = undefined;
      if (locked) {
        pending?.finish('expired');
        playing = undefined;
        host().store.invitations.cancel();
      }
      refreshSchedule(true);
    },
    setBattery(battery: boolean) {
      if (onBattery === battery) return;
      onBattery = battery;
      refreshSchedule(true);
    },
    endFocus(focus: FocusSession) {
      if (publishedTimer !== focus || host().store.recovering) return;
      refreshSchedule(false, true);
    },
    refreshSchedule,
    suspendSchedule() { schedule.suspend(clock()); },
    resumeSchedule() {
      schedule.resume(clock());
      refreshSchedule();
    },
    pauseSchedule,
    requireStudio: studio,
    requireStage: stage,
    discardPack,
    releaseStudio() {
      discardPack();
      pending?.finish('expired');
      studioFeed = new StudioFeed();
    },
    broadcast,
  };
}
