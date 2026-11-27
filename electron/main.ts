import {
  app,
  BrowserWindow,
  ipcMain,
  Menu,
  nativeImage,
  net,
  protocol,
  screen,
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
  PetProfile,
} from '../src/shared/types';
import { DEFAULT_AI_CARTOON, PetStore } from './petStore';
import { cartoonizeWithAi } from './cartoonService';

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

function openStudioWindow(editPetId?: string): void {
  if (studioWin && !studioWin.isDestroyed()) {
    if (studioWin.isMinimized()) studioWin.restore();
    studioWin.show();
    studioWin.focus();
    if (editPetId) {
      studioWin.webContents.send('studio:edit-pet', editPetId);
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

  studioWin.loadURL(getViewUrl('studio'));
  if (editPetId) {
    studioWin.webContents.once('did-finish-load', () => {
      studioWin?.webContents.send('studio:edit-pet', editPetId);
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
  const { settings } = petStore.loadState();
  const menu = Menu.buildFromTemplate([
    {
      label: '✨ 打开造物工坊（上传照片变桌宠）',
      click: () => openStudioWindow(),
    },
    {
      label: '🐾 召唤桌宠归位',
      click: () => {
        stageWin?.webContents.send('stage:summon');
      },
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

  ipcMain.handle('settings:update', (_e, partial: Partial<GlobalSettings>) => {
    const state = petStore.updateSettings(partial);
    if (state.settings.lockedClickThrough && stageWin && !stageWin.isDestroyed()) {
      stageWin.setIgnoreMouseEvents(true, { forward: true });
      lastMouseIgnore = true;
    }
    broadcastState(state);
    return state;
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
  isQuitting = true;
});

app.whenReady().then(() => {
  if (!isDev) {
    registerAppProtocol();
  }
  petStore.loadState();
  setupIpc();
  createStageWindow();
  setupTray();
  openStudioWindow();

  screen.on('display-metrics-changed', applyStageBounds);
  screen.on('display-added', applyStageBounds);
  screen.on('display-removed', applyStageBounds);
});

app.on('window-all-closed', () => {
  // Keep alive in tray while pets live on desktop
});
