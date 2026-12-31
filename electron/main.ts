import {
  app,
  BrowserWindow,
  globalShortcut,
  ipcMain,
  Menu,
  nativeImage,
  net,
  Notification,
  powerMonitor,
  protocol,
  screen,
  shell,
  Tray,
} from 'electron';
import { bundleFile, parseImportFromArgv } from './appFiles';
import { GITHUB_REPO_URL, GITHUB_RELEASES_URL } from '../src/shared/changelog';
import path from 'node:path';
import { pathToFileURL } from 'node:url';
import type {
  AppStatePayload,
  AutoImportPayload,
  GlobalSettings,
  PetProfile,
  RecoveryAction,
  RecoveryInfo,
  StageBubblePayload,
  StudioModalTarget,
  UpdateStatePayload,
} from '../src/shared/types';
import { registerWindowIpc } from './windowIpc';
import { chooseDisplay, StageLayout, stageBounds } from './stageLayout';
import { PetStore, systemLanguage } from './petStore';
import { StoreError } from './storeFiles';
import { handleRecovery } from './recovery';
import { UpdateService } from './updateService';
import { updatePromptDue } from '../src/shared/updatePrompt';
import { formatText, translateText, type AppLanguage } from '../src/shared/i18n';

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

const isDev = !app.isPackaged && Boolean(process.env.VITE_DEV_SERVER_URL);
const distDir = path.resolve(__dirname, '..', '..', 'dist');
const preloadPath = path.join(__dirname, 'preload.js');

let stageWin: BrowserWindow | null = null;
let studioWin: BrowserWindow | null = null;
let tray: Tray | null = null;
let isQuitting = false;
let runtimeReady = false;
let stageMouse: 'inactive' | 'forward' | 'capture' | undefined;

let pendingImport: AutoImportPayload | null = singleLock ? parseImportFromArgv(process.argv) : null;

const petStore = new PetStore();
let layout: StageLayout;
let stageDisplay: { id: number; scale: number; bounds: Electron.Rectangle } | undefined;
let windowIpc: ReturnType<typeof registerWindowIpc>;

let autoDownloadNotifiedVersion: string | null = null;

function broadcastUpdateState(state: UpdateStatePayload): void {
  if (studioWin && !studioWin.isDestroyed()) {
    studioWin.webContents.send('update:state', state);
  }
  rebuildTrayMenu();
}

const updateService = new UpdateService(isDev, broadcastUpdateState);

function appLanguage(): AppLanguage {
  if (!runtimeReady || petStore.recovering) return systemLanguage();
  return petStore.loadState().settings.language === 'en-US' ? 'en-US' : 'zh-CN';
}

function uiText(value: string): string {
  return translateText(value, appLanguage());
}

function notifyUpdate(state: UpdateStatePayload): void {
  const version = state.latestVersion;
  if (!version || isQuitting || petStore.recovering || !Notification.isSupported()) return;
  const ready = state.stage === 'downloaded';
  if (state.fromBackgroundCheck) {
    // The workshop handles its own dialog. Never reopen a closed editor or take focus.
    if (studioWin || windowIpc.focus || !updatePromptDue(state, petStore.loadState().settings)) return;
  } else if (!ready || autoDownloadNotifiedVersion === version) return;

  try {
    const n = new Notification({
      title: uiText(ready ? `万物桌宠 AnyPet v${version} 已就绪` : `万物桌宠 AnyPet 发现新版本 v${version}`),
      body: uiText(ready ? '安装包已通过校验，点击查看并安装更新。' : '点击查看更新内容和安装选项。'),
      icon: createTrayIcon(),
    });
    n.on('click', () => openStudioWindow(undefined, 'update'));
    n.show();
    if (ready) autoDownloadNotifiedVersion = version;
    if (state.fromBackgroundCheck) {
      petStore.updateSettings({ lastUpdatePromptVersion: version, lastUpdatePromptAt: Date.now() });
    }
  } catch {
    // Notifications and reminder persistence are best effort. The tray entry stays available.
  }
}

function handleUpdateCheck(state: UpdateStatePayload): void {
  if (isQuitting || petStore.recovering) return;
  if (state.stage === 'available' && state.assetName && petStore.loadState().settings.autoDownloadUpdate) {
    void updateService.downloadUpdate({ useMirror: false, fallbackMirror: true }).then(notifyUpdate);
  } else if (state.fromBackgroundCheck) {
    notifyUpdate(state);
  }
}

function syncAutoLaunch(enabled: boolean): void {
  if (isDev) return;
  try {
    app.setLoginItemSettings({ openAtLogin: enabled });
  } catch (err) {
    console.warn('[AnyPet] setLoginItemSettings failed:', err);
  }
}

function toggleStowOrRestoreAll(expectedActive?: boolean): void {
  if (petStore.recovering) return;
  const current = petStore.loadState();
  const hasActive = current.pets.some((p) => p.active && p.imageDataUrl);
  // A tray command retains its label even if the boss key ran while the
  // menu was open. Only the shortcut itself is an unconditional toggle.
  if (expectedActive !== undefined && hasActive !== expectedActive) return;
  if (hasActive) {
    petStore.stowAllPets();
    broadcastState();
    return;
  }
  const { restoredIds } = petStore.restoreStowedPets();
  broadcastState();
  for (const id of restoredIds) {
    stageWin?.webContents.send('stage:spawn-impulse', id);
  }
}

function getViewUrl(view: 'stage' | 'studio' | 'recovery'): string {
  if (isDev && process.env.VITE_DEV_SERVER_URL) {
    return `${process.env.VITE_DEV_SERVER_URL}?view=${view}&lang=${appLanguage()}`;
  }
  return `app://bundle/index.html?view=${view}&lang=${appLanguage()}`;
}

function registerAppProtocol(): void {
  protocol.handle('app', (request) => {
    const resolved = bundleFile(distDir, request.url);
    if (!resolved) return new Response('Not Found', { status: 404 });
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

// A fully stowed (or locked) stage doesn't need Windows to forward mouse moves.
// Re-enable hit testing on restore even when the renderer was already ignoring clicks.
function syncStageMouse(ignore = stageMouse !== 'capture'): void {
  if (!stageWin || stageWin.isDestroyed() || petStore.recovering) return;
  const { pets, settings } = petStore.loadState();
  const mode = windowIpc.screenLocked || windowIpc.focus || settings.lockedClickThrough || !pets.some(p => p.active && p.imageDataUrl)
    ? 'inactive' : ignore ? 'forward' : 'capture';
  if (stageMouse === mode) return;
  stageWin.setIgnoreMouseEvents(mode !== 'capture', { forward: mode === 'forward' });
  stageMouse = mode;
}

function broadcastState(): void {
  syncStageMouse();
  windowIpc.broadcast();
  rebuildTrayMenu();
}

function getActiveDisplay(): Electron.Display {
  try {
    return screen.getDisplayNearestPoint(screen.getCursorScreenPoint()) || screen.getPrimaryDisplay();
  } catch {
    return screen.getPrimaryDisplay();
  }
}

function targetDisplay() {
  const id = layout.choice?.displayId ?? getActiveDisplay().id;
  const display = chooseDisplay(screen.getAllDisplays(), screen.getPrimaryDisplay(), id);
  // A disconnected fixed display remains preferred for reconnection. An
  // ordinary move remembers the last usable screen, including a fallback.
  if (display && !layout.choice?.pinned) layout.select(display.id, false);
  return display;
}

function applyStageBounds(recall = false): void {
  if (!stageWin || stageWin.isDestroyed() || petStore.recovering) return;
  const display = targetDisplay();
  if (!display) return; // Transient zero-sized work areas during desktop reconfiguration.
  const next = stageBounds(display);
  const current = stageWin.getBounds();
  // On fractional DPI Windows can round the native window back to a
  // slightly different DIP rectangle. Compare requests exactly (including
  // the auto-hide inset), but tolerate that round trip on unrelated events.
  const moved = (['x', 'y', 'width', 'height'] as const).some(key =>
    stageDisplay?.bounds[key] !== next[key] || Math.abs(current[key] - next[key]) > 2);
  if (moved || stageDisplay?.id !== display.id || stageDisplay.scale !== display.scaleFactor || recall) {
    syncStageMouse(true);
    if (moved || recall) stageWin.setBounds(next);
    stageDisplay = { id: display.id, scale: display.scaleFactor, bounds: next };
    // Same-size moves and DPI changes do not necessarily fire DOM resize.
    stageWin.webContents.send(recall ? 'stage:summon' : 'stage:relocated');
    if (recall) stageWin.showInactive();
  }
  rebuildTrayMenu();
}

function selectStageScreen(displayId: number, pinned: boolean, recall = false) {
  if (petStore.recovering || (recall && !canSummon())) return;
  // The tray may have been open when a monitor disappeared.
  const display = chooseDisplay(screen.getAllDisplays(), screen.getPrimaryDisplay(), displayId);
  if (!display || (pinned && display.id !== displayId)) return;
  layout.select(display.id, pinned);
  applyStageBounds(recall);
}

// A native menu can stay open across a boss-key press or a focus change.
function canSummon() {
  return !petStore.recovering && !windowIpc.screenLocked && !windowIpc.focus && stageWin && !stageWin.isDestroyed() &&
    petStore.loadState().pets.some(p => p.active && p.imageDataUrl);
}

function screenMenu(active: boolean): Electron.MenuItemConstructorOptions[] {
  const primary = screen.getPrimaryDisplay();
  const displays = screen.getAllDisplays();
  const fixed = layout.choice?.pinned;
  const offline = fixed && !displays.some(d => d.id === layout.choice?.displayId);
  const release = fixed ? '（解除固定）' : '';
  return [
    { label: uiText('移到光标所在屏' + release), click: () => selectStageScreen(getActiveDisplay().id, false) },
    {
      label: uiText('固定到指定屏' + (offline ? '（已断开，暂用主屏）' : '')),
      submenu: [
        ...(offline ? [{ label: uiText('已固定的屏幕未连接'), type: 'radio' as const, checked: true, enabled: false }] : []),
        { label: uiText('不固定'), type: 'radio', checked: !fixed,
          click: () => selectStageScreen(stageDisplay?.id ?? primary.id, false) },
        ...displays.map((d, i): Electron.MenuItemConstructorOptions => ({
          label: [formatText(appLanguage(), '屏幕 {0}', i + 1), d.id === primary.id ? uiText('主屏') : '', d.label?.replace(/&/g, '&&'),
            `${d.bounds.width} × ${d.bounds.height} · ${Math.round(d.scaleFactor * 100)}%`,
            d.id === stageDisplay?.id ? uiText('当前舞台') : ''].filter(Boolean).join(' · '),
          type: 'radio', checked: fixed && d.id === layout.choice?.displayId,
          enabled: d.workArea.width > 0 && d.workArea.height > 0,
          click: () => selectStageScreen(d.id, true),
        })),
      ],
    },
    { label: uiText('召回到当前屏' + release), enabled: active,
      click: () => selectStageScreen(getActiveDisplay().id, false, true) },
    ...(layout.unsaved ? [{ label: uiText('屏幕、活动区域与位置暂未保存'), enabled: false }] : []),
  ];
}

function protectView(win: BrowserWindow) {
  // Only the main process switches views. External project links use explicit IPC.
  win.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
  win.webContents.on('will-navigate', event => event.preventDefault());
}

function createStageWindow(): void {
  const display = targetDisplay() ?? screen.getPrimaryDisplay();
  stageDisplay = { id: display.id, scale: display.scaleFactor, bounds: stageBounds(display) };
  stageWin = new BrowserWindow({
    ...stageDisplay.bounds,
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

  protectView(stageWin);
  stageWin.setAlwaysOnTop(true, 'screen-saver');
  stageWin.setVisibleOnAllWorkspaces(true, { visibleOnFullScreen: true });
  stageMouse = undefined;
  syncStageMouse();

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
    if (petStore.recovering) return;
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
    title: uiText('万物桌宠 AnyPet — 造物工坊'),
    backgroundColor: '#111319',
    autoHideMenuBar: true,
    icon: createTrayIcon(),
    webPreferences: {
      preload: preloadPath,
      contextIsolation: true,
      nodeIntegration: false,
    },
  });

  protectView(studioWin);
  studioWin.once('ready-to-show', () => {
    studioWin?.show();
    studioWin?.focus();
  });
  studioWin.webContents.on?.('did-start-loading', () => windowIpc?.discardPack());
  studioWin.webContents.on?.('render-process-gone', () => windowIpc?.discardPack());

  // A newly opened studio may finish loading before the lazy React view subscribes.
  const profileId = openModal?.startsWith('profile:') ? openModal.slice('profile:'.length) : '';
  studioWin.loadURL(getViewUrl(runtimeReady ? 'studio' : 'recovery') +
    (profileId ? '&profile=' + encodeURIComponent(profileId) : '') +
    (openModal === 'update' ? '&update=1' : '') +
    (editPetId ? '&edit=' + encodeURIComponent(editPetId) : ''));
  if (openModal && !profileId && openModal !== 'update') {
    studioWin.webContents.once('did-finish-load', () => {
      if (openModal) {
        studioWin?.webContents.send('studio:open-modal', openModal);
      }
    });
  }

  // Destroy Studio window on close instead of hiding it, so its renderer
  // process and any ONNX/WASM background-removal memory are released immediately.
  studioWin.on('closed', () => {
    studioWin = null;
    windowIpc?.releaseStudio();
    if (!isQuitting && (!runtimeReady || petStore.recovering)) {
      petStore.closeRecovery();
      if (!runtimeReady || petStore.recovering) app.quit();
      else {
        stageWin?.showInactive();
        windowIpc.refreshSchedule(true);
        applyStageBounds();
      }
    }
  });
}

function rebuildTrayMenu(): void {
  if (!tray || petStore.recovering) return;
  const { pets, settings } = petStore.loadState();
  const activeCount = pets.filter((p) => p.active && p.imageDataUrl).length;
  const focus = windowIpc.focus;
  const timer = windowIpc.timer;
  const plan = timer?.pomodoro;
  const until = timer ? new Date(timer.endsAt).toLocaleTimeString(appLanguage(), {
    hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
  }) : '';
  const mainCount = pets.filter((p) => !p.clonedFrom && p.imageDataUrl).length;
  const updateState = updateService.getState();
  const hasNewUpdate =
    updateState.stage === 'available' || updateState.stage === 'downloaded' ||
    updateState.stage === 'verification-pending';

  const menu = Menu.buildFromTemplate([
    {
      label: uiText('✨ 打开造物工坊（上传照片变桌宠）'),
      click: () => openStudioWindow(),
    },
    {
      label: uiText('🐾 召唤桌宠归位'),
      enabled: activeCount > 0 && !focus,
      click: () => {
        if (canSummon()) stageWin?.webContents.send('stage:summon');
      },
    },
    ...screenMenu(activeCount > 0 && !focus),
    {
      label: uiText('活动区域'),
      submenu: [
        ...(['work', 'bottom'] as const).map(mode => ({
          label: uiText(mode === 'work' ? '全工作区' : '靠底栏'),
          type: 'radio' as const, checked: layout.area.mode === mode,
          click: () => {
            if (petStore.recovering) return;
            layout.setArea({ mode });
            broadcastState();
          },
        })),
        {
          label: uiText('自定义画框…'), type: 'radio', checked: layout.area.mode === 'custom',
          enabled: activeCount > 0 && !settings.lockedClickThrough && !focus,
          click: () => {
            if (petStore.recovering || windowIpc.focus || !stageWin || stageWin.isDestroyed()) return;
            const state = petStore.loadState();
            if (state.settings.lockedClickThrough || !state.pets.some(p => p.active && p.imageDataUrl)) return;
            stageWin.focus();
            stageWin.webContents.send('stage:draw-area');
            rebuildTrayMenu();
          },
        },
      ],
    },
    {
      label: uiText(
        activeCount > 0
          ? '📥 一键收纳所有桌宠 (Ctrl+Alt+H)'
          : '🐾 恢复上次桌宠 (Ctrl+Alt+H)'),
      enabled: activeCount > 0 || mainCount > 0,
      click: () => toggleStowOrRestoreAll(activeCount > 0),
    },
    { type: 'separator' },
    ...(timer ? [{
      label: plan
        ? formatText(appLanguage(), '结束番茄钟（{0}/{1} · {2}到 {3}）', plan.round, plan.rounds,
          uiText(focus ? '专注' : '休息'), until)
        : formatText(appLanguage(), '提前结束专注（到 {0}{1}）', until, timer.muted ? uiText(' · 本次静音') : ''),
      click: () => windowIpc.endFocus(timer),
    }] : []),
    {
      label: uiText('🔒 专注防误触模式（半透明穿透）'),
      type: 'checkbox',
      checked: settings.lockedClickThrough,
      click: (item) => {
        petStore.updateSettings({ lockedClickThrough: item.checked });
        broadcastState();
      },
    },
    {
      label: uiText('🔊 Q弹互动音效'),
      type: 'checkbox',
      checked: settings.soundEnabled,
      click: (item) => {
        petStore.updateSettings({ soundEnabled: item.checked });
        broadcastState();
      },
    },
    {
      label: uiText('⚔️ 桌宠自动互动（打闹/贴贴）'),
      type: 'checkbox',
      checked: settings.petInteractionsEnabled ?? true,
      click: (item) => {
        petStore.updateSettings({ petInteractionsEnabled: item.checked });
        broadcastState();
      },
    },
    {
      label: uiText('💬 桌宠互动对话气泡'),
      type: 'checkbox',
      checked: settings.bubblesEnabled ?? true,
      click: (item) => {
        petStore.updateSettings({ bubblesEnabled: item.checked });
        broadcastState();
      },
    },
    {
      label: uiText('🚀 开机自动启动'),
      type: 'checkbox',
      checked: settings.autoLaunch ?? false,
      click: (item) => {
        petStore.updateSettings({ autoLaunch: item.checked });
        syncAutoLaunch(item.checked);
        broadcastState();
      },
    },
    { type: 'separator' },
    {
      label: uiText('🔔 番茄钟与自定义提醒...'),
      click: () => openStudioWindow(undefined, 'reminders'),
    },
    {
      label: uiText('📖 使用指南'),
      click: () => openStudioWindow(undefined, 'guide'),
    },
    {
      label: uiText(
        updateState.stage === 'downloaded' && updateState.latestVersion
          ? `🚀 新版本 v${updateState.latestVersion} 已下载（点击安装）`
          : hasNewUpdate
          ? `🆕 发现新版本 v${updateState.latestVersion}`
          : `🔄 检查更新 (v${app.getVersion()})`),
      click: () => openStudioWindow(undefined, 'update'),
    },
    { type: 'separator' },
    {
      label: uiText('❌ 退出万物桌宠'),
      click: () => {
        isQuitting = true;
        app.quit();
      },
    },
  ]);
  tray.setToolTip(uiText('万物桌宠 AnyPet'));
  tray.setContextMenu(menu);
}

function setupTray(): void {
  try {
    tray = new Tray(createTrayIcon());
    tray.setToolTip(uiText('万物桌宠 AnyPet'));
    tray.on('double-click', () => openStudioWindow());
    rebuildTrayMenu();
  } catch (err) {
    console.warn('[AnyPet] Tray unavailable:', err);
  }
}

function notifyReminder(text: string) {
  if (!Notification.isSupported()) return;
  try {
    const notification = new Notification({
      title: uiText('万物桌宠 AnyPet 提醒'), body: text, icon: createTrayIcon(),
    });
    notification.on('click', () => {
      if (canSummon()) stageWin?.webContents.send('stage:summon');
    });
    notification.show();
  } catch {
    console.warn('[AnyPet] 无法发送系统提醒');
  }
}

function setupIpc(): void {
  windowIpc = registerWindowIpc(() => ({
    store: petStore, layout, stageWin, studioWin, areaChanged: rebuildTrayMenu,
    notify: notifyReminder, imported: broadcastState,
    focusChanged() { syncStageMouse(true); rebuildTrayMenu(); },
  }));
  // Both windows have wardrobe controls, but only the studio edits saved
  // photos, reminder rules, startup options or the update lifecycle.
  function fromStage(event: Electron.IpcMainInvokeEvent) {
    if (event.sender === stageWin?.webContents) {
      windowIpc.requireStage(event);
      if (petStore.recovering || windowIpc.screenLocked || windowIpc.focus) throw new StoreError('paused');
      return true;
    }
    windowIpc.requireStudio(event);
    return false;
  }
  function requireVisible(id: string) {
    if (!petStore.loadState().pets.some(p => p.id === id && p.active && p.imageDataUrl)) {
      throw new StoreError('changed');
    }
  }
  ipcMain.handle('pet:upsert', (event, pet: PetProfile, expectedCreatedAt?: number) => {
    windowIpc.requireStudio(event);
    const { isNewOrActivated } = petStore.upsertPet(pet, expectedCreatedAt);
    broadcastState();
    if (isNewOrActivated) {
      stageWin?.webContents.send('stage:spawn-impulse', pet.id);
    }
  });

  ipcMain.handle('studio:consume-pending-import', event => {
    windowIpc.requireStudio(event);
    const payload = pendingImport;
    pendingImport = null;
    return payload;
  });

  ipcMain.handle('pet:patch', (event, id: string, partial: Partial<PetProfile>) => {
    if (fromStage(event)) {
      requireVisible(id);
      const allowed = ['scale', 'liveliness', 'eyes', 'outlineEnabled', 'flipOnWalk', 'active'];
      if (Object.keys(partial).some(k => !allowed.includes(k)) ||
          ('active' in partial && partial.active !== false)) throw new Error('仅限工坊操作');
    }
    const { isNewOrActivated } = petStore.patchPet(id, partial);
    broadcastState();
    if (isNewOrActivated) {
      stageWin?.webContents.send('stage:spawn-impulse', id);
    }
  });

  ipcMain.handle('studio:manage-pets', (event, ids: unknown, action: unknown) => {
    const { store } = windowIpc.requireStudio(event);
    if (store.recovering) return 0;
    const count = store.managePets(ids, action);
    if (count) broadcastState();
    return count;
  });

  ipcMain.handle('pet:delete', (event, id: string) => {
    windowIpc.requireStudio(event);
    petStore.deletePet(id);
    broadcastState();
  });

  ipcMain.handle('pet:duplicate', (event, id: string) => {
    if (fromStage(event)) requireVisible(id);
    const { clonedId } = petStore.duplicatePet(id);
    broadcastState();
    if (clonedId) {
      stageWin?.webContents.send('stage:spawn-impulse', clonedId);
    }
  });

  ipcMain.handle('pet:stow-all', event => {
    fromStage(event);
    petStore.stowAllPets();
    broadcastState();
  });

  ipcMain.handle('pet:restore-stowed', event => {
    windowIpc.requireStudio(event);
    const { restoredIds } = petStore.restoreStowedPets();
    broadcastState();
    for (const id of restoredIds) {
      stageWin?.webContents.send('stage:spawn-impulse', id);
    }
  });

  ipcMain.handle('studio:profile', (event, petId: string) => {
    windowIpc.requireStage(event);
    const pet = petStore.loadState().pets.find(p => p.id === petId);
    if (pet) openStudioWindow(undefined, `profile:${pet.clonedFrom ?? pet.id}`);
  });

  ipcMain.handle('settings:update', (event, partial: Partial<GlobalSettings>) => {
    if (fromStage(event) && Object.keys(partial).some(key =>
      !['movementMode', 'petInteractionsEnabled', 'autonomousEnabled', 'collisionsEnabled'].includes(key))) {
      throw new Error('仅限工坊操作');
    }
    petStore.updateSettings(partial);
    if (typeof partial.autoLaunch === 'boolean') {
      syncAutoLaunch(partial.autoLaunch);
    }
    broadcastState();
    if (partial.autoDownloadUpdate === true) {
      handleUpdateCheck(updateService.getState());
    }
  });

  ipcMain.handle('stage:test-bubble', (event, payload: StageBubblePayload) => {
    windowIpc.requireStudio(event);
    if (!petStore.recovering && !windowIpc.screenLocked && !windowIpc.focus?.muted && stageWin && !stageWin.isDestroyed()) {
      stageWin.webContents.send('stage:bubble', payload);
    }
  });

  ipcMain.on('stage:set-ignore-mouse', (event, ignore: boolean) => {
    if (stageWin && !stageWin.isDestroyed() && event.sender === stageWin.webContents &&
        event.senderFrame === stageWin.webContents.mainFrame && typeof ignore === 'boolean') syncStageMouse(ignore);
  });

  ipcMain.handle('studio:open', (event, editPetId?: string) => {
    windowIpc.requireStage(event);
    openStudioWindow(editPetId);
  });

  ipcMain.handle('stage:summon-all', event => {
    windowIpc.requireStudio(event);
    if (canSummon()) stageWin?.webContents.send('stage:summon');
  });

  ipcMain.handle('update:get-state', event => {
    windowIpc.requireStudio(event);
    return updateService.getState();
  });
  ipcMain.handle('update:check', async (event, options?: { silent?: boolean }) => {
    windowIpc.requireStudio(event);
    const result = await updateService.checkForUpdates(options);
    handleUpdateCheck(result);
    return result;
  });
  ipcMain.handle('update:download', (event, options?: { useMirror?: boolean }) => {
    windowIpc.requireStudio(event);
    return updateService.downloadUpdate(options);
  });
  ipcMain.handle('update:cancel', event => {
    windowIpc.requireStudio(event);
    return updateService.cancelDownload();
  });
  ipcMain.handle('update:install', (event, options?: { silent?: boolean }) => {
    windowIpc.requireStudio(event);
    return updateService.installUpdate(options, () => {
      isQuitting = true;
      app.quit();
    });
  });
  ipcMain.handle('app:open-external', async (event, url: string) => {
    windowIpc.requireStudio(event);
    const tag = GITHUB_RELEASES_URL + '/tag/v';
    if (url === GITHUB_REPO_URL || url === GITHUB_RELEASES_URL ||
        (typeof url === 'string' && url.startsWith(tag) && /^\d+\.\d+\.\d+$/.test(url.slice(tag.length)))) {
      await shell.openExternal(url);
    }
  });
}

app.on('second-instance', (_event, commandLine, workingDirectory) => {
  if (!runtimeReady || petStore.recovering) {
    studioWin?.focus();
    return;
  }
  const payload = parseImportFromArgv(commandLine, workingDirectory);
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
  windowIpc?.pauseSchedule();
  petStore.flushProgress();
  if (!petStore.recovering) layout?.flush();
  isQuitting = true;
});

app.on('will-quit', () => {
  globalShortcut.unregisterAll();
});

function startRuntime(initialState: AppStatePayload) {
  runtimeReady = true;
  layout = new StageLayout(petStore.recoveryDirectory);
  syncAutoLaunch(Boolean(initialState.settings.autoLaunch));
  setupIpc();
  createStageWindow();
  setupTray();
  if (powerMonitor.getSystemIdleState?.(1) === 'locked') windowIpc.setScreenLocked(true);
  else windowIpc.refreshSchedule();
  const lock = (locked: boolean) => {
    windowIpc.setScreenLocked(locked);
    syncStageMouse(true);
  };
  powerMonitor.on('lock-screen', () => lock(true));
  powerMonitor.on('unlock-screen', () => lock(false));
  powerMonitor.on('on-battery', () => windowIpc.setBattery(true));
  powerMonitor.on('on-ac', () => windowIpc.setBattery(false));
  windowIpc.setBattery(powerMonitor.isOnBatteryPower?.() ?? false);
  powerMonitor.on('suspend', () => windowIpc.suspendSchedule());
  powerMonitor.on('resume', () => {
    // A dock can disappear while asleep without a display-removed event.
    applyStageBounds();
    windowIpc.resumeSchedule();
  });
  if (studioWin) void studioWin.loadURL(getViewUrl('studio'));
  else openStudioWindow();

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
    // A manual check during startup already owns the result and its UI.
    if (isQuitting || petStore.recovering || updateService.getState().stage !== 'idle') return;
    void updateService.checkForUpdates({ silent: true }).then(handleUpdateCheck);
  }, 5000);

  const refreshDisplay = () => applyStageBounds();
  screen.on('display-metrics-changed', refreshDisplay);
  screen.on('display-added', refreshDisplay);
  screen.on('display-removed', refreshDisplay);
}

app.whenReady().then(() => {
  if (!isDev) registerAppProtocol();
  // This is the only bridge enabled on a failed boot. No stage, tray,
  // update checks, settings sync or automatic saves until a verified load.
  ipcMain.handle('store:recovery', async (event, action: RecoveryAction, id?: string): Promise<RecoveryInfo> => {
    if (!studioWin || studioWin.isDestroyed() || event.sender !== studioWin.webContents ||
        event.senderFrame !== studioWin.webContents.mainFrame) throw new StoreError('paused');
    return handleRecovery(petStore, {
      pause() {
        windowIpc?.pauseSchedule();
        stageWin?.hide();
        tray?.setContextMenu(Menu.buildFromTemplate([
          { label: uiText('返回存档恢复'), click: () => openStudioWindow() },
          { label: uiText('退出万物桌宠'), click: () => app.quit() },
        ]));
      },
      openFolder: dir => shell.openPath(dir),
      close() {
        if (!runtimeReady || petStore.recovering) app.quit();
        else {
          stageWin?.showInactive();
          windowIpc.refreshSchedule(true);
          applyStageBounds();
        }
      },
      resume(state) {
        if (!runtimeReady) return startRuntime(state);
        // Destroy old entities before they can submit interactions from a
        // different generation. The editor also needs a fresh working copy.
        stageWin?.destroy();
        createStageWindow();
        windowIpc.refreshSchedule();
        rebuildTrayMenu();
        void studioWin?.loadURL(getViewUrl('studio'));
      },
    }, action, id);
  });
  let initialState: AppStatePayload;
  try { initialState = petStore.loadState(); }
  catch {
    openStudioWindow();
    return;
  }
  startRuntime(initialState);
});

app.on('window-all-closed', () => {
  // Keep alive in tray while pets live on desktop
});
