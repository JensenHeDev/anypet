import {
  app,
  BrowserWindow,
  dialog,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import fs from 'node:fs';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  AppStatePayload,
  AutoImportPayload,
  CartoonizeRequest,
  GlobalSettings,
  PetPackActionResult,
  PetProfile,
  StageBubblePayload,
  StudioModalTarget,
  UpdateStatePayload,
} from '../src/shared/types';
import { cleanLines, normalizeProgress, packPet, personality, type Progress, type ShareOptions } from '../src/shared/companion';
import { DEFAULT_AI_CARTOON, PetStore } from './petStore';
import { cartoonizeWithAi } from './cartoonService';
import { UpdateService } from './updateService';

protocol.registerSchemesAsPrivileged([
  {
    scheme: 'app',
    privileges: {
      standard: true,
      secure: true,
      supportFetchAPI: true,
      corsEnabled: true,
      stream: true,
    },
  },
]);

app.setAppUserModelId('com.anypet.desktop');
// Allow desktop pet reminder chimes to play without prior clicks inside the transparent stage window
app.commandLine.appendSwitch('autoplay-policy', 'no-user-gesture-required');

const singleLock = app.requestSingleInstanceLock();
if (!singleLock) {
  app.quit();
}

const isDev = Boolean(process.env.VITE_DEV_SERVER_URL);
const distDir = path.resolve(__dirname, '..', '..', 'dist');
const preloadPath = path.join(__dirname, 'preload.js');

let stageWin: BrowserWindow | null = null;
let studioWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let lastMouseIgnore: boolean | null = null;

function parseImportFromArgv(argv: string[]): AutoImportPayload | null {
  const importArg = argv.find((a) => a.startsWith('--import='));
  if (!importArg) return null;
  const filePath = importArg.slice('--import='.length).replace(/^["']|["']$/g, '');
  if (!filePath || !fs.existsSync(filePath)) return null;

  const nameArg = argv.find((a) => a.startsWith('--name='));
  const rawName = nameArg ? nameArg.slice('--name='.length).replace(/^["']|["']$/g, '') : '';
  const name = rawName || path.basename(filePath, path.extname(filePath)) || '我的新桌宠';
  const autoDeploy = argv.includes('--auto-deploy');

  const ext = path.extname(filePath).toLowerCase();
  const mime =
    ext === '.png'
      ? 'image/png'
      : ext === '.webp'
      ? 'image/webp'
      : ext === '.gif'
      ? 'image/gif'
      : 'image/jpeg';
  const buf = fs.readFileSync(filePath);
  return {
    id: `import-${Date.now()}-${Math.random().toString(36).slice(2, 6)}`,
    dataUrl: `data:${mime};base64,${buf.toString('base64')}`,
    name,
    autoDeploy,
  };
}

let pendingImport: AutoImportPayload | null = parseImportFromArgv(process.argv);

const petStore = new PetStore();

let autoDownloadNotifiedVersion: string | null = null;

function broadcastUpdateState(state: UpdateStatePayload): void {
  if (studioWin && !studioWin.isDestroyed()) {
    studioWin.webContents.send('update:state', state);
  }
  rebuildTrayMenu();
}

const updateService = new UpdateService(isDev, broadcastUpdateState);

function maybeAutoDownloadUpdate(state: UpdateStatePayload): void {
  if (!petStore.loadState().settings.autoDownloadUpdate) return;
  if (state.stage !== 'available' || !state.assetName) return;
  void updateService
    .downloadUpdate({ useMirror: false, fallbackMirror: true })
    .then((result) => {
      if (
        result.stage === 'downloaded' &&
        result.latestVersion &&
        autoDownloadNotifiedVersion !== result.latestVersion &&
        Notification.isSupported()
      ) {
        autoDownloadNotifiedVersion = result.latestVersion;
        try {
          const n = new Notification({
            title: `万物桌宠 AnyPet v${result.latestVersion} 已就绪`,
            body: '新版本安装包已在后台自动下载完成，点击立即查看并安装更新。',
            icon: createTrayIcon(),
          });
          n.on('click', () => openStudioWindow(undefined, 'update'));
          n.show();
        } catch {
          // ignore notification error
        }
      }
    });
}

function syncAutoLaunch(enabled: boolean): void {
  if (isDev) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
  } catch (err) {
    console.warn('[AnyPet] setLoginItemSettings failed:', err);
  }
}

function toggleStowOrRestoreAll(): void {
  const current = petStore.loadState();
  const hasActive = current.pets.some((p) => p.active);
  if (hasActive) {
    const next = petStore.stowAllPets();
    broadcastState(next);
    return;
  }
  const { state, restoredIds } = petStore.restoreStowedPets();
  broadcastState(state);
  for (const id of restoredIds) {
    stageWin?.webContents.send('stage:spawn-impulse', id);
  }
}

function getViewUrl(view: 'stage' | 'studio'): string {
  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    return `${process.env.VITE_DEV_SERVER_URL}?view=${view}`;
  }
  return `app://bundle/index.html?view=${view}`;
}

function registerAppProtocol(): void {
  protocol.handle('app', (request) => {
    const url = new URL(request.url);
    let relPath = decodeURIComponent(url.pathname).replace(/^\/+/, '');
    if (!relPath || relPath === '/') relPath = 'index.html';

    const resolved = path.resolve(distDir, relPath);
    if (!resolved.startsWith(distDir)) {
      return new Response('Forbidden', { status: 403 });
    }
    if (!fs.existsSync(resolved)) {
      return new Response('Not Found', { status: 404 });
    }
    return net.fetch(pathToFileURL(resolved).toString());
  });
}

function createTrayIcon(): Electron.NativeImage {
  const size = 32;
  const buf = Buffer.alloc(size * size * 4, 0);

  const setPx = (x: number, y: number, r: number, g: number, b: number, a: number) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    // Electron createFromBitmap on Windows expects BGRA order
    buf[i] = b;
    buf[i + 1] = g;
    buf[i + 2] = r;
    buf[i + 3] = a;
  };

  const drawCircle = (cx: number, cy: number, radius: number, r: number, g: number, b: number) => {
    const r2 = radius * radius;
    for (let y = Math.floor(cy - radius - 1); y <= Math.ceil(cy + radius + 1); y++) {
      for (let x = Math.floor(cx - radius - 1); x <= Math.ceil(cx + radius + 1); x++) {
        const dx = x - cx;
        const dy = y - cy;
        const d2 = dx * dx + dy * dy;
        if (d2 <= r2) {
          const edge = Math.min(1, Math.max(0, radius - Math.sqrt(d2) + 0.6));
          setPx(x, y, r, g, b, Math.round(255 * edge));
        }
      }
    }
  };

  // Warm orange-coral paw badge
  drawCircle(16, 16, 14.5, 255, 132, 75);
  // White paw pad & toes
  drawCircle(16, 20.5, 5.2, 255, 255, 255);
  drawCircle(9.2, 13.5, 2.7, 255, 255, 255);
  drawCircle(13.6, 9.8, 2.7, 255, 255, 255);
  drawCircle(18.6, 9.8, 2.7, 255, 255, 255);
  drawCircle(22.8, 13.5, 2.7, 255, 255, 255);

  return nativeImage.createFromBitmap(buf, { width: size, height: size });
}

function broadcastState(state: AppStatePayload): void {
  if (stageWin && !stageWin.isDestroyed()) {
    stageWin.webContents.send('state:changed', state);
  }
  if (studioWin && !studioWin.isDestroyed()) {
    studioWin.webContents.send('state:changed', state);
  }
  rebuildTrayMenu();
}

function getActiveDisplay(): Electron.Display {
  try {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) || screen.getPrimaryDisplay();
  } catch {
    return screen.getPrimaryDisplay();
  }
}

function getStageBounds(): Electron.Rectangle {
  const display = getActiveDisplay();
  const { workArea, bounds } = display;
  // Prevent Windows DWM fullscreen black-screen optimization when taskbar is auto-hidden
  const height =
    workArea.width === bounds.width && workArea.height === bounds.height
      ? Math.max(100, workArea.height - 1)
      : workArea.height;
  return {
    x: workArea.x,
    y: workArea.y,
    width: workArea.width,
    height,
  };
}

function applyStageBounds(): void {
  if (!stageWin || stageWin.isDestroyed()) return;
  stageWin.setBounds(getStageBounds());
}

function createStageWindow(): void {
  const stageBounds = getStageBounds();
  stageWin = new BrowserWindow({
    x: stageBounds.x,
    y: stageBounds.y,
    width: stageBounds.width,
    height: stageBounds.height,
    show: false,
    transparent: true,
    frame: false,
    skipTaskbar: true,
    hasShadow: false,
    resizable: false,
    alwaysOnTop: true,
    focusable: true,
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
      backgroundThrottling: false,
    },
  });

  stageWin.setAlwaysOnTop(true, 'screen-saver');
  stageWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  stageWin.setIgnoreMouseEvents(true, { forward: true });
  lastMouseIgnore = true;

  stageWin.once('ready-to-show', () => {
    stageWin?.showInactive();
  });

  stageWin.loadURL(getViewUrl('stage'));

  stageWin.on('closed', () => {
    stageWin = null;
  });
}

function openStudioWindow(editPetId?: string, openModal?: StudioModalTarget): void {
  if (studioWin && !studioWin.isDestroyed()) {
    if (studioWin.isMinimized()) studioWin.restore();
    studioWin.show();
    studioWin.focus();
    if (editPetId) {
      studioWin.webContents.send('studio:edit-pet', editPetId);
    }
    if (openModal) {
      studioWin.webContents.send('studio:open-modal', openModal);
    }
    return;
  }

  const displayBounds = getActiveDisplay().workArea;
  const winW = 1080;
  const winH = 740;
  studioWin = new BrowserWindow({
    x: Math.round(displayBounds.x + (displayBounds.width - winW) / 2),
    y: Math.round(displayBounds.y + (displayBounds.height - winH) / 2),
    width: winW,
    height: winH,
    minWidth: 920,
    minHeight: 640,
    show: false,
    title: '万物桌宠 AnyPet — 造物工坊',
    backgroundColor: '#111319',
    autoHideMenuBar: true,
    icon: createTrayIcon(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  studioWin.once('ready-to-show', () => {
    studioWin?.show();
    studioWin?.focus();
  });

  // A newly opened studio may finish loading before the lazy React view subscribes.
  const profileId = openModal?.startsWith('profile:') ? openModal.slice('profile:'.length) : '';
  studioWin.loadURL(getViewUrl('studio') + (profileId ? '&profile=' + encodeURIComponent(profileId) : ''));
  if (editPetId || (openModal && !profileId)) {
    studioWin.webContents.once('did-finish-load', () => {
      if (editPetId) {
        studioWin?.webContents.send('studio:edit-pet', editPetId);
      }
      if (openModal) {
        studioWin?.webContents.send('studio:open-modal', openModal);
      }
    });
  }

  // Destroy Studio window on close instead of hiding it, so its renderer
  // process and any ONNX/WASM background-removal memory are released immediately.
  studioWin.on('closed', () => {
    studioWin = null;
  });
}

function rebuildTrayMenu(): void {
  if (!tray) return;
  const { pets, settings } = petStore.loadState();
  const activeCount = pets.filter((p) => p.active).length;
  const mainCount = pets.filter((p) => !p.clonedFrom).length;
  const updateState = updateService.getState();
  const hasNewUpdate =
    updateState.stage === 'available' || updateState.stage === 'downloaded';

  const menu = Menu.buildFromTemplate([
    {
      label: '✨ 打开造物工坊（上传照片变桌宠）',
      click: () => openStudioWindow(),
    },
    {
      label: '🐾 召唤桌宠归位',
      enabled: activeCount > 0,
      click: () => {
        stageWin?.webContents.send('stage:summon');
      },
    },
    {
      label:
        activeCount > 0
          ? '📥 一键收纳所有桌宠 (Ctrl+Alt+H)'
          : '🐾 恢复上次桌宠 (Ctrl+Alt+H)',
      enabled: activeCount > 0 || mainCount > 0,
      click: () => toggleStowOrRestoreAll(),
    },
    { type: 'separator' },
    {
      label: '🔒 专注防误触模式（半透明穿透）',
      type: 'checkbox',
      checked: settings.lockedClickThrough,
      click: (item) => {
        const next = petStore.updateSettings({ lockedClickThrough: item.checked });
        if (item.checked && stageWin && !stageWin.isDestroyed()) {
          stageWin.setIgnoreMouseEvents(true, { forward: true });
          lastMouseIgnore = true;
        }
        broadcastState(next);
      },
    },
    {
      label: '🔊 Q弹互动音效',
      type: 'checkbox',
      checked: settings.soundEnabled,
      click: (item) => {
        const next = petStore.updateSettings({ soundEnabled: item.checked });
        broadcastState(next);
      },
    },
    {
      label: '⚔️ 桌宠自动互动（打闹/贴贴）',
      type: 'checkbox',
      checked: settings.petInteractionsEnabled ?? true,
      click: (item) => {
        const next = petStore.updateSettings({ petInteractionsEnabled: item.checked });
        broadcastState(next);
      },
    },
    {
      label: '💬 桌宠互动对话气泡',
      type: 'checkbox',
      checked: settings.bubblesEnabled ?? true,
      click: (item) => {
        const next = petStore.updateSettings({ bubblesEnabled: item.checked });
        broadcastState(next);
      },
    },
    {
      label: '🚀 开机自动启动',
      type: 'checkbox',
      checked: settings.autoLaunch ?? false,
      click: (item) => {
        const next = petStore.updateSettings({ autoLaunch: item.checked });
        syncAutoLaunch(item.checked);
        broadcastState(next);
      },
    },
    { type: 'separator' },
    {
      label: '🔔 自定义提醒设置...',
      click: () => openStudioWindow(undefined, 'reminders'),
    },
    {
      label: '📖 使用指南',
      click: () => openStudioWindow(undefined, 'guide'),
    },
    {
      label: '✨ 近期更新日志',
      click: () => openStudioWindow(undefined, 'whatsnew'),
    },
    {
      label:
        updateState.stage === 'downloaded' && updateState.latestVersion
          ? `🚀 新版本 v${updateState.latestVersion} 已下载（点击安装）`
          : hasNewUpdate
          ? `🆕 发现新版本 v${updateState.latestVersion}`
          : `🔄 检查更新 (v${app.getVersion()})`,
      click: () => openStudioWindow(undefined, 'update'),
    },
    { type: 'separator' },
    {
      label: '❌ 退出万物桌宠',
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setContextMenu(menu);
}

function setupTray(): void {
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip('万物桌宠 AnyPet');
    tray.on('double-click', () => openStudioWindow());
    rebuildTrayMenu();
  } catch (err) {
    console.warn('[AnyPet] Tray unavailable:', err);
  }
}

function setupIpc(): void {
  ipcMain.handle('state:get', () => petStore.loadState());

  ipcMain.handle('pet:upsert', (_e, pet: PetProfile) => {
    const { state, isNewOrActivated } = petStore.upsertPet(pet);
    console.log('[AnyPet] Upserted pet:', pet.id, pet.name, pet.width, pet.height);
    broadcastState(state);
    if (isNewOrActivated) {
      stageWin?.webContents.send('stage:spawn-impulse', pet.id);
    }
    return state;
  });

  ipcMain.handle('studio:consume-pending-import', () => {
    const payload = pendingImport;
    pendingImport = null;
    return payload;
  });

  ipcMain.handle('pet:patch', (_e, id: string, partial: Partial<PetProfile>) => {
    const { state, isNewOrActivated } = petStore.patchPet(id, partial);
    broadcastState(state);
    if (isNewOrActivated) {
      stageWin?.webContents.send('stage:spawn-impulse', id);
    }
    return state;
  });

  ipcMain.handle('pet:delete', (_e, id: string) => {
    const state = petStore.deletePet(id);
    broadcastState(state);
    return state;
  });

  ipcMain.handle('pet:duplicate', (_e, id: string) => {
    const { state, clonedId } = petStore.duplicatePet(id);
    broadcastState(state);
    if (clonedId) {
      stageWin?.webContents.send('stage:spawn-impulse', clonedId);
    }
    return state;
  });

  ipcMain.handle('pet:stow-all', () => {
    const state = petStore.stowAllPets();
    broadcastState(state);
    return state;
  });

  ipcMain.handle('pet:restore-stowed', () => {
    const { state, restoredIds } = petStore.restoreStowedPets();
    broadcastState(state);
    for (const id of restoredIds) {
      stageWin?.webContents.send('stage:spawn-impulse', id);
    }
    return state;
  });

  ipcMain.handle('studio:profile', (_e, petId: string) => {
    const pet = petStore.loadState().pets.find(p => p.id === petId);
    if (pet) openStudioWindow(undefined, `profile:${pet.clonedFrom ?? pet.id}`);
  });

  ipcMain.on('pet:progress', (event, id: string, progress: Progress) => {
    if (event.sender !== stageWin?.webContents) return;
    const saved = petStore.saveProgress(id, progress);
    if (saved && studioWin && !studioWin.isDestroyed()) studioWin.webContents.send('pet:progress', id, saved);
  });

  ipcMain.handle('pet:export-pack', async (_e, petId: string, options?: ShareOptions): Promise<PetPackActionResult> => {
    try {
      const { pets } = petStore.loadState();
      const found = pets.find((p) => p.id === petId);
      const target = found?.clonedFrom
        ? pets.find((p) => p.id === found.clonedFrom) ?? found
        : found;
      if (!target) {
        return { ok: false, error: '未找到要导出的宠物' };
      }
      const safeName = (target.name || 'anypet').replace(/[<>:"/\\|?*]/g, '_');
      const saveOptions: Electron.SaveDialogOptions = {
        title: `导出宠物包 — ${target.name}`,
        defaultPath: path.join(app.getPath('desktop'), `${safeName}.anypet`),
        filters: [{ name: 'AnyPet 宠物分享包', extensions: ['anypet'] }],
      };
      const res =
        studioWin && !studioWin.isDestroyed()
          ? await dialog.showSaveDialog(studioWin, saveOptions)
          : await dialog.showSaveDialog(saveOptions);
      if (res.canceled || !res.filePath) {
        return { ok: false, canceled: true };
      }

      const pack = {
        format: 'anypet-pack',
        version: 1,
        exportedAt: Date.now(),
        pet: packPet(target, options),
      };
      fs.writeFileSync(res.filePath, JSON.stringify(pack), 'utf8');
      return { ok: true, filePath: res.filePath, petName: target.name };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导出宠物包失败';
      return { ok: false, error: msg };
    }
  });

  ipcMain.handle('pet:import-pack', async (): Promise<PetPackActionResult> => {
    try {
      const openOptions: Electron.OpenDialogOptions = {
        title: '导入 AnyPet 宠物分享包',
        properties: ['openFile'],
        filters: [{ name: 'AnyPet 宠物分享包', extensions: ['anypet'] }],
      };
      const res =
        studioWin && !studioWin.isDestroyed()
          ? await dialog.showOpenDialog(studioWin, openOptions)
          : await dialog.showOpenDialog(openOptions);
      if (res.canceled || !res.filePaths[0]) {
        return { ok: false, canceled: true };
      }

      const filePath = res.filePaths[0];
      const raw = JSON.parse(fs.readFileSync(filePath, 'utf8')) as {
        format?: string;
        pet?: Partial<PetProfile>;
      };
      const p = raw?.pet;
      const imageDataUrl = p?.imageDataUrl;
      if (
        raw?.format !== 'anypet-pack' ||
        !p ||
        typeof imageDataUrl !== 'string' ||
        !imageDataUrl.startsWith('data:image/')
      ) {
        return { ok: false, error: '文件格式无效，请选择有效的 .anypet 宠物包' };
      }

      const { state, pet } = petStore.importPetProfile({
        name: (p.name || '导入萌宠').slice(0, 20),
        imageDataUrl,
        personality: personality({ personality: p.personality, liveliness: p.liveliness ?? 'normal' }),
        customLines: cleanLines(p.customLines),
        progress: p.progress ? normalizeProgress(p.progress) : undefined,
        originalImageDataUrl:
          typeof p.originalImageDataUrl === 'string' &&
          p.originalImageDataUrl.startsWith('data:image/')
            ? p.originalImageDataUrl
            : undefined,
        poses: p.poses && typeof p.poses === 'object' ? p.poses : undefined,
        width: typeof p.width === 'number' && p.width > 0 ? p.width : 256,
        height: typeof p.height === 'number' && p.height > 0 ? p.height : 256,
        scale: typeof p.scale === 'number' ? p.scale : 0.72,
        liveliness:
          p.liveliness === 'calm' || p.liveliness === 'hyper' ? p.liveliness : 'normal',
        outlineEnabled: p.outlineEnabled ?? true,
        flipOnWalk: p.flipOnWalk ?? true,
        eyes: p.eyes ?? {
          enabled: false,
          centerX: 0.5,
          centerY: 0.44,
          spacing: 0.25,
          eyeSize: 0.068,
          blushEnabled: true,
          style: 'cute',
        },
      });
      broadcastState(state);
      stageWin?.webContents.send('stage:spawn-impulse', pet.id);
      return { ok: true, filePath, petName: pet.name, state };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '导入宠物包失败';
      return { ok: false, error: msg };
    }
  });

  ipcMain.handle('settings:update', (_e, partial: Partial<GlobalSettings>) => {
    const state = petStore.updateSettings(partial);
    if (typeof partial.autoLaunch === 'boolean') {
      syncAutoLaunch(partial.autoLaunch);
    }
    if (state.settings.lockedClickThrough && stageWin && !stageWin.isDestroyed()) {
      stageWin.setIgnoreMouseEvents(true, { forward: true });
      lastMouseIgnore = true;
    }
    broadcastState(state);
    if (partial.autoDownloadUpdate === true) {
      maybeAutoDownloadUpdate(updateService.getState());
    }
    return state;
  });

  ipcMain.handle('stage:test-bubble', (_e, payload: StageBubblePayload) => {
    if (stageWin && !stageWin.isDestroyed()) {
      stageWin.webContents.send('stage:bubble', payload);
    }
  });

  ipcMain.handle('ai:cartoonize', async (_e, req: CartoonizeRequest) => {
    const { settings } = petStore.loadState();
    return cartoonizeWithAi(req, settings.aiCartoon ?? DEFAULT_AI_CARTOON);
  });

  ipcMain.on('stage:set-ignore-mouse', (_e, ignore: boolean) => {
    if (!stageWin || stageWin.isDestroyed()) return;
    const { settings } = petStore.loadState();
    const effectiveIgnore = settings.lockedClickThrough ? true : ignore;
    if (effectiveIgnore === lastMouseIgnore) return;
    lastMouseIgnore = effectiveIgnore;
    stageWin.setIgnoreMouseEvents(effectiveIgnore, { forward: true });
  });

  ipcMain.handle('studio:open', (_e, editPetId?: string) => {
    openStudioWindow(editPetId);
  });

  ipcMain.handle('stage:summon-all', () => {
    stageWin?.webContents.send('stage:summon');
  });

  // Update IPC handlers
  ipcMain.handle('update:get-state', () => updateService.getState());
  ipcMain.handle('update:check', async (_e, options?: { silent?: boolean }) => {
    const result = await updateService.checkForUpdates(options);
    maybeAutoDownloadUpdate(result);
    return result;
  });
  ipcMain.handle('update:download', (_e, options?: { useMirror?: boolean }) =>
    updateService.downloadUpdate(options)
  );
  ipcMain.handle('update:cancel', () => updateService.cancelDownload());
  ipcMain.handle('update:install', (_e, options?: { silent?: boolean }) =>
    updateService.installUpdate(options, () => {
      isQuitting = true;
      app.quit();
    })
  );
  ipcMain.handle('app:open-external', async (_e, url: string) => {
    if (typeof url === 'string' && /^https?:\/\//i.test(url)) {
      await shell.openExternal(url);
    }
  });
  ipcMain.handle('system:notify', (_e, payload: { title?: string; body?: string }) => {
    if (!Notification.isSupported()) return;
    try {
      const n = new Notification({
        title: payload?.title || '万物桌宠 AnyPet 提醒',
        body: payload?.body || '',
        icon: createTrayIcon(),
        silent: false,
      });
      n.on('click', () => {
        stageWin?.webContents.send('stage:summon');
      });
      n.show();
    } catch (err) {
      console.warn('[AnyPet] System notification failed:', err);
    }
  });
}

app.on('second-instance', (_event, commandLine) => {
  const payload = parseImportFromArgv(commandLine);
  if (payload) {
    if (studioWin && !studioWin.isDestroyed()) {
      openStudioWindow();
      studioWin.webContents.send('studio:auto-import', payload);
      return;
    }
    pendingImport = payload;
  }
  openStudioWindow();
});

app.on('before-quit', () => {
  petStore.flushProgress();
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

app.whenReady().then(() => {
  if (!isDev) {
    registerAppProtocol();
  }
  const initialState = petStore.loadState();
  syncAutoLaunch(Boolean(initialState.settings.autoLaunch));
  setupIpc();
  createStageWindow();
  setupTray();
  openStudioWindow();

  // Global boss key: Ctrl+Alt+H toggles one-click stow / restore
  try {
    globalShortcut.register('CommandOrControl+Alt+H', () => {
      toggleStowOrRestoreAll();
    });
  } catch (err) {
    console.warn('[AnyPet] Boss key registration skipped:', err);
  }

  // Background silent update check 5s after startup
  setTimeout(() => {
    void updateService.checkForUpdates({ silent: true }).then((res) => {
      maybeAutoDownloadUpdate(res);
    });
  }, 5000);

  screen.on('display-metrics-changed', applyStageBounds);
  screen.on('display-added', applyStageBounds);
  screen.on('display-removed', applyStageBounds);
});

app.on('window-all-closed', () => {
  // Keep alive in tray while pets live on desktop
});
