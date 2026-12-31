/** Run after npm run build. Hidden renderer integration test with isolated user data. */
const { app, BrowserWindow, ipcMain, nativeImage, safeStorage, session } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const project = path.resolve(__dirname, '..');
const root = process.env.ANYPET_TEST_APP || project;
const tmp = fs.mkdtempSync(path.join(project, 'build', 'anypet-stage-test-'));
app.setPath('appData', tmp);
app.setPath('desktop', tmp);
app.setPath('userData', tmp);
app.setPath('sessionData', tmp);
app.disableHardwareAcceleration();
// Match the tray application's lifetime while switching isolated windows.
app.on('window-all-closed', () => {});
const { registerWindowIpc } = require(path.join(root, 'dist-electron/electron/windowIpc.js'));
const { PetStore } = require(path.join(root, 'dist-electron/electron/petStore.js'));
const { StageLayout } = require(path.join(root, 'dist-electron/electron/stageLayout.js'));
const { UpdateService, GITHUB_RELEASES_API } = require(path.join(root, 'dist-electron/electron/updateService.js'));
const { assetUrl, installerName, MANIFEST, RELEASES_PAGE } = require(path.join(root, 'dist-electron/electron/updateIntegrity.js'));
const currentVersion = require(path.join(root, 'package.json')).version;
const { handleRecovery } = require(path.join(root, 'dist-electron/electron/recovery.js'));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const watchdog = (label, ms) => setTimeout(() => { console.error('Timed out:', label); app.exit(1); }, ms);
const started = performance.now();
let timeout = watchdog('desktop', 90000);

async function smoke() {
  const assetDir = path.join(root, 'dist/assets');
  const aiChunks = fs.readdirSync(assetDir).filter(file =>
    /^cutoutInference-.*\.js$/.test(file) || (file.endsWith('.js') &&
      /onnxruntime/.test(fs.readFileSync(path.join(assetDir, file), 'utf8'))));
  const requested = new Set();
  const external = [];
  let cartoonRequests = 0;
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const url = new URL(details.url);
    if (/^https?:$/.test(url.protocol)) {
      external.push(url.hostname);
      return done({ cancel: true });
    }
    if (url.protocol === 'file:') requested.add(path.basename(url.pathname));
    done({});
  });
  const assertNoEngine = () => {
    assert.equal(cartoonRequests, 0);
    assert.ok(aiChunks.some(file => file.startsWith('cutoutInference-')) &&
      [...requested].some(file => file.startsWith('StudioApp-')));
    assert.deepEqual(aiChunks.filter(file => requested.has(file)), []);
    assert.equal([...requested].some(file => file.endsWith('.wasm')), false);
    assert.deepEqual(external, []);
  };
  // Exercise the actual Electron PNG/JPEG decoders in a separate test wardrobe.
  const data = { userData: path.join(tmp, 'raster'), appData: tmp, version: currentVersion };
  const raster = new PetStore(data);
  const image = nativeImage.createFromBitmap(Buffer.alloc(16, 255), { width: 2, height: 2 });
  const png = image.toPNG();
  const imageDataUrl = 'data:image/png;base64,' + png.toString('base64');
  const originalImageDataUrl = 'data:image/jpeg;base64,' + image.toJPEG(90).toString('base64');
  const id = raster.loadState().pets[0].id;
  raster.patchPet(id, { imageDataUrl, originalImageDataUrl });
  const invalid = Buffer.concat([png.subarray(0, 8), png.subarray(-12)]);
  assert.throws(() => raster.patchPet(id, {
    imageDataUrl: 'data:image/png;base64,' + invalid.toString('base64'),
  }), { code: 'invalid-image' });
  const reopened = new PetStore(data).petDetails(id, true);
  assert.equal(reopened.imageDataUrl, imageDataUrl);
  assert.equal(reopened.originalImageDataUrl, originalImageDataUrl);
  raster.patchPet(id, { imageDataUrl: raster.loadState().pets[1].imageDataUrl, originalImageDataUrl: undefined });
  const undo = raster.recover('restore', raster.beginRecovery().snapshots[0].id);
  assert.equal(undo.pets[0].imageDataUrl, imageDataUrl);
  assert.equal(raster.petDetails(id, true).originalImageDataUrl, originalImageDataUrl);
  console.log('PASS verified PNG/JPEG storage and failed decode rollback');

  let store = new PetStore();
  const [cat, other] = store.loadState().pets;
  store.updateSettings({ language: 'zh-CN' });
  store.patchPet(other.id, { active: false });
  store.patchPet(cat.id, { originalImageDataUrl, liveliness: 'calm' });
  store.updateSettings({ lastSeenVersion: currentVersion, reminders: [], soundEnabled: false, movementMode: 'ground',
    autonomousEnabled: false });
  const windows = [];
  const errors = [];
  let studioWin, stageWin, layout, cancelExport = false;
  const exportPath = path.join(tmp, 'virtual.anypet');
  const messages = [];
  let scheduleWall = new Date(2026, 0, 5, 7, 0).getTime();
  const bridge = registerWindowIpc(() => ({
    store, studioWin, stageWin, layout, notify: text => messages.push(text),
  }), async () => cancelExport ? { canceled: true } : { canceled: false, filePath: exportPath },
  () => ({ wall: scheduleWall, steady: 0 })); // Simulate a stopped steady clock during sleep.
  const broadcast = () => bridge.broadcast();
  const testKeys = ['virtual-desktop-first', 'virtual-desktop-second', 'virtual-desktop-memory'];
  const checkPrivacy = data => {
    const text = typeof data === 'string' ? data : JSON.stringify(data);
    assert.ok(!testKeys.some(value => text.includes(value)), 'unexpected configuration value');
  };
  const ordinary = [];
  let resumed, opened;
  ipcMain.handle('store:recovery', (_, action, point) => handleRecovery(store, {
    pause: () => {}, close: () => {}, resume: state => { resumed = state; },
    openFolder: async directory => { opened = directory; return ''; },
  }, action, point));
  const nextVersion = currentVersion.replace(/\d+$/, n => String(Number(n) + 1));
  const name = installerName(nextVersion);
  const url = assetUrl(nextVersion, name);
  const packageBytes = Buffer.from('local update fixture');
  const digest = require('node:crypto').createHash('sha256').update(packageBytes).digest('hex');
  let resolveManifest, openedRelease, launches = 0, transfers = 0;
  const updates = new UpdateService(false, state => {
    for (const w of windows) if (!w.isDestroyed()) w.webContents.send('update:state', state);
  }, {
    version: currentVersion, directory: path.join(tmp, 'test-update'),
    request: async input => {
      if (input === GITHUB_RELEASES_API) return Response.json({
        tag_name: 'v' + nextVersion, body: '改进桌宠互动和衣柜体验。\n修复多屏显示问题。',
        assets: [{ name, size: packageBytes.length, browser_download_url: url }],
      });
      if (input === url) { transfers++; return new Response(packageBytes); }
      if (input === assetUrl(nextVersion, MANIFEST)) {
        return new Promise(resolve => { resolveManifest = resolve; });
      }
      throw Error('Unexpected test request');
    },
    launch: async () => { launches++; }, reveal: () => { launches++; },
  });
  ipcMain.handle('update:get-state', () => updates.getState());
  ipcMain.handle('update:check', () => updates.checkForUpdates());
  ipcMain.handle('update:download', (_, options) => updates.downloadUpdate(options));
  ipcMain.handle('update:install', (_, options) => updates.installUpdate(options, () => { launches++; }));
  ipcMain.handle('app:open-external', (_, url) => { openedRelease = url; });
  ipcMain.handle('studio:consume-pending-import', () => null);
  ipcMain.handle('settings:update', (_, data) => broadcast(store.updateSettings(data)));
  ipcMain.handle('pet:upsert', (_, pet, expectedCreatedAt) => {
    assert.equal(pet.originalImageDataUrl, undefined);
    store.upsertPet(pet, expectedCreatedAt);
    broadcast();
  });
  ipcMain.handle('pet:patch', (_, id, data) => broadcast(store.patchPet(id, data).state));
  async function open(view, query = {}) {
    const w = new BrowserWindow({ width: view === 'recovery' ? 920 : 1080, height: view === 'recovery' ? 600 : 740,
      frame: false, show: false, transparent: view === 'stage', resizable: view !== 'stage',
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
        preload: path.join(root, 'dist-electron/electron/preload.js') } });
    w.webContents.setFrameRate(60);
    windows.push(w);
    if (view === 'stage') stageWin = w;
    else studioWin = w;
    const send = w.webContents.send.bind(w.webContents);
    w.webContents.send = (channel, ...args) => {
      if (['studio:changed', 'state:changed', 'pet:progress'].includes(channel)) {
        const text = JSON.stringify(args);
        checkPrivacy(text);
        assert.ok(!text.includes(originalImageDataUrl) &&
          !/originalImageDataUrl|protectedKey|apiKey|lastPlayedAt|recentActions|milestones|recording|invitations/.test(text));
        if (channel === 'state:changed') assert.equal(view, 'stage');
        if (channel === 'studio:changed') assert.equal(view, 'studio');
        ordinary.push(channel);
      }
      return send(channel, ...args);
    };
    w.webContents.on('console-message', (_, level, message) => {
      checkPrivacy(message);
      if (level >= 3) { errors.push(message); console.error(view, message.slice(0, 180)); }
    });
    await w.loadFile(path.join(root, 'dist/index.html'), { query: { view, ...query } });
    return w.webContents;
  }
  const evaluate = (web, func) => web.executeJavaScript('(' + func + ')()');
  const observeFrames = web => evaluate(web, () => {
    const schedule = window.requestAnimationFrame;
    const proto = CanvasRenderingContext2D.prototype;
    window.probe = { raf: 0, clear: 0, draw: 0 };
    window.requestAnimationFrame = cb => {
      window.probe.raf++;
      return schedule.call(window, cb);
    };
    for (const [name, counter] of [['clearRect', 'clear'], ['drawImage', 'draw']]) {
      const fn = proto[name];
      proto[name] = function (...args) {
        if (this.canvas.isConnected) window.probe[counter]++;
        return fn.apply(this, args);
      };
    }
  });
  const frames = web => evaluate(web, () => ({ ...window.probe }));
  const shot = async (web, name) => {
    const english = name.endsWith('-en');
    const kind = name.replace(/-en$/, '');
    const capture = process.env.ANYPET_DOC_SHOTS;
    if (capture && (capture !== 'en' || english) && ['memory', 'menu'].includes(kind)) {
      const selector = kind === 'memory' ? 'dialog[open]' : '[data-pet-menu]';
      const bounds = await web.executeJavaScript(
        "document.querySelector('" + selector + "').getBoundingClientRect().toJSON()");
      const rect = Object.fromEntries(['x', 'y', 'width', 'height'].map(k => [k, Math.round(bounds[k])]));
      const frame = await web.capturePage(rect);
      const filename = 'v' + currentVersion + '-' + (kind === 'memory' ? 'profile' : 'play') + (english ? '-en' : '') + '.png';
      fs.writeFileSync(path.join(project, 'docs', 'assets', filename), frame.toPNG());
    }
    if (process.env.ANYPET_TEST_SHOTS) {
      const frame = await web.capturePage();
      fs.writeFileSync(path.join(project, 'build', 'test-' + name + '.png'), frame.toPNG());
    }
  };
  const until = async (fn, label, retries = 50) => {
    for (let i = 0; i < retries; i++) {
      if (await fn()) return;
      await delay(100);
    }
    throw new Error('Not found: ' + label);
  };
  const click = async (web, text) => {
    const js = "[...document.querySelectorAll('button')].find(b=>b.innerText.includes(" + JSON.stringify(text) + "))";
    await until(() => web.executeJavaScript('!!' + js), text);
    await web.executeJavaScript(js + '.click()');
    await delay(100);
  };
  const verifyLayout = async (web, selector) => {
    const result = await web.executeJavaScript(`(() => {
      const el = document.querySelector('${selector}');
      const rect = el.getBoundingClientRect();
      return { width: rect.width, height: rect.height, overflow: el.scrollWidth - el.clientWidth,
        visible: rect.left >= -1 && rect.top >= -1 && rect.right <= innerWidth + 1 &&
          rect.bottom <= innerHeight + 1 && getComputedStyle(el).visibility === 'visible' };
    })()`);
    console.log(selector, result);
    assert.ok(result.visible && result.overflow <= 1 && result.height > 150);
  };
  const studio = await open('studio', { profile: cat.id });
  await until(() => evaluate(studio, () => !!document.querySelector('dialog[open]')), 'profile');
  await delay(200);
  assertNoEngine();
  await observeFrames(studio);
  await delay(180);
  assert.equal((await frames(studio)).raf, 0, 'empty workshop');
  await verifyLayout(studio, 'dialog');
  await shot(studio, 'profile');
  await click(studio, '傲娇');
  await evaluate(studio, () => {
    const area = document.querySelector('textarea#custom-lines');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, '专属测试台词');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  const promptOpen = () => evaluate(studio, () => !!document.querySelector('dialog[open][aria-label="新版本提醒"]'));
  await updates.checkForUpdates({ silent: true });
  await until(() => evaluate(studio, () => !!document.querySelector('button[title^="发现新版本"]')), 'new version badge');
  assert.equal(await promptOpen(), false, 'do not displace the profile editor');
  assert.equal(store.loadState().settings.lastUpdatePromptVersion, undefined);
  await click(studio, '保存档案');
  const saved = store.loadState().pets.find(p => p.id === cat.id);
  assert.equal(saved.personality, 'proud');
  assert.deepEqual(saved.customLines, ['专属测试台词']);
  await until(promptOpen, 'deferred update prompt');
  await verifyLayout(studio, '[aria-label="新版本提醒"]');
  assert.ok(await evaluate(studio, () => {
    const prompt = document.querySelector('dialog[open]');
    return prompt.contains(document.activeElement) && prompt.innerText.includes('改进桌宠互动') &&
      prompt.innerText.includes('立即下载更新') && !prompt.innerText.includes('立即安装并重启') &&
      !prompt.innerText.includes('自动下载更新');
  }));
  await shot(studio, 'update-prompt');
  await click(studio, '稍后再说');
  assert.equal(store.loadState().settings.lastUpdatePromptVersion, nextVersion);
  await updates.checkForUpdates({ silent: true });
  await delay(100);
  assert.equal(await promptOpen(), false);
  await studio.loadFile(path.join(root, 'dist/index.html'), { query: { view: 'studio' } });
  await until(() => evaluate(studio, () => !!document.querySelector('button[title^="发现新版本"]')), 'badge after reload');
  assert.equal(await promptOpen(), false, 'persist dismissal across workshop reloads');
  assert.equal(transfers, 0);
  assert.equal(launches, 0);
  console.log('PASS background update deferred until profile saved, dialog focus, notes and reminder dismissal');
  await click(studio, '衣柜 (');
  await click(studio, '导出');
  await verifyLayout(studio, 'dialog');
  await shot(studio, 'export');
  assert.ok(await evaluate(studio, () => {
    const dialog = document.querySelector('dialog');
    return !dialog.querySelector('.memory-panel') && dialog.innerText.includes('不会导出七天互动') &&
      dialog.innerText.includes('伙伴关系') && dialog.innerText.includes('私人信息');
  }));
  assert.deepEqual(await evaluate(studio, () => [...document.querySelectorAll('dialog input')].map(el => el.checked)),
    [false, false, false]);
  await click(studio, '选择保存位置');
  await until(() => fs.existsSync(exportPath), 'default export');
  const plainPack = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  assert.ok(!plainPack.pet.originalImageDataUrl && !plainPack.pet.customLines);
  checkPrivacy(plainPack);
  await click(studio, '导出');
  await evaluate(studio, () => document.querySelector('dialog input').click());
  assert.ok(await evaluate(studio, () => {
    const text = document.querySelector('dialog').innerText;
    return text.includes('私人信息') && text.includes('原始照片，请确认');
  }));
  cancelExport = true;
  await click(studio, '选择保存位置');
  assert.deepEqual(JSON.parse(fs.readFileSync(exportPath, 'utf8')), plainPack);
  cancelExport = false;
  await click(studio, '选择保存位置');
  const included = JSON.parse(fs.readFileSync(exportPath, 'utf8'));
  assert.equal(included.pet.originalImageDataUrl, originalImageDataUrl);
  checkPrivacy(included);
  const cards = await evaluate(studio, () => window.anypet.getStudioState());
  assert.equal(cards.pets.length, 2);
  assert.ok(cards.pets[0].hasOriginal && cards.pets[0].thumbnail);
  assert.ok(!JSON.stringify(cards).includes(originalImageDataUrl));
  console.log('PASS profile edit, real sharing IPC, cancel, opt-in original and studio projection');
  await click(studio, 'v' + nextVersion);
  await click(studio, '重新检查');
  await verifyLayout(studio, '[aria-label="关于与更新"]');
  await click(studio, '更新日志');
  assert.ok(await evaluate(studio, () => document.querySelectorAll('dialog[open]').length === 1 &&
    document.querySelectorAll('dialog[open] .release-history article').length >= 2 &&
    !document.body.innerText.includes('请在 GitHub 点个 Star')));
  await click(studio, '项目主页');
  assert.equal(openedRelease, RELEASES_PAGE.replace(/\/releases$/, ''));
  await click(studio, '更新日志');
  assert.equal(await evaluate(studio, () => document.querySelectorAll('.release-history article').length), 0);
  await evaluate(studio, () => document.querySelector('[aria-label="关闭更新窗口"]').click());
  await delay(100);
  assert.equal(await promptOpen(), false, 'manual check must not trigger a second dialog');
  broadcast(store.updateSettings({ lastUpdatePromptAt: Date.now() - 24 * 60 * 60 * 1000 }));
  await updates.checkForUpdates({ silent: true });
  await until(promptOpen, 'automatic reminder after 24 hours');
  await click(studio, '立即下载更新');
  const canInstall = () => evaluate(studio, () => [...document.querySelectorAll('button')]
    .some(b => b.innerText.includes('立即安装并重启') && !b.disabled));
  await until(() => evaluate(studio, () => document.body.innerText.includes('正在校验安装包')), 'verifying');
  assert.equal(await canInstall(), false);
  await verifyLayout(studio, '[aria-label="新版本提醒"]');
  resolveManifest(new Response('', { status: 503 }));
  await click(studio, 'GitHub 官方发布页');
  assert.equal(openedRelease, RELEASES_PAGE + '/tag/v' + nextVersion);
  assert.equal(await canInstall(), false);
  await click(studio, '重试校验');
  resolveManifest(new Response(digest + '  ' + name));
  await until(canInstall, 'verified install button');
  assert.equal(transfers, 1);
  assert.ok(await evaluate(studio, () => document.body.innerText.includes('SHA-256 校验通过')));
  fs.writeFileSync(updates.getState().downloadedPath, Buffer.alloc(packageBytes.length));
  await click(studio, '立即安装并重启');
  assert.equal(await canInstall(), false);
  resolveManifest(new Response(digest + '  ' + name));
  await until(() => evaluate(studio, () => document.body.innerText.includes('安装包校验失败')), 'launch blocked');
  assert.equal(launches, 0);
  assert.equal(await canInstall(), false);
  await evaluate(studio, () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  console.log('PASS official manifest retry, verified state, installation blocked after file replacement');
  store.setMemoryOptions(cat.id, { recording: true, invitations: true });
  const stage = await open('stage');
  await observeFrames(stage);
  const initialStage = await evaluate(stage, () => window.anypet.getState());
  assert.deepEqual(initialStage.pets.map(p => p.id), [cat.id]);
  assert.ok(!JSON.stringify(initialStage).includes(originalImageDataUrl) && !('ai' in initialStage));
  assert.ok(!('lastSeenVersion' in initialStage.settings));
  const denied = await evaluate(stage, async () => {
    const id = (await window.anypet.getState()).pets[0].id;
    const results = await Promise.allSettled([
      window.anypet.getStudioState(), window.anypet.getPetForEdit(id), window.anypet.changeAi({ action: 'clear' }),
      window.anypet.exportPetPack(id, { original: true }),
      window.anypet.listDrafts(), window.anypet.openDraft({}), window.anypet.saveDraft({}), window.anypet.deleteDraft({}),
    ]);
    return results.every(r => r.status === 'rejected');
  });
  assert.ok(denied);
  const mouse = (type, button = 0, x = 540, y = 662) => stage.executeJavaScript(
    "document.querySelector('canvas').dispatchEvent(new MouseEvent(" + JSON.stringify(type)
    + ",{clientX:" + x + ",clientY:" + y + ",button:" + button + ",bubbles:true}))");
  const menu = async () => {
    const pos = await evaluate(stage, () => {
      const c = document.querySelector('canvas');
      const row = Math.floor(c.height * 0.90);
      const p = c.getContext('2d').getImageData(0, row, c.width, 1).data;
      const columns = [];
      for (let x = 0; x < c.width; x++) if (p[x * 4 + 3] > 230) columns.push(x);
      return Math.round(columns[Math.floor(columns.length / 2)] * c.clientWidth / c.width);
    });
    await mouse('mousedown', 2, pos || 540);
    await until(() => evaluate(stage, () => !!document.querySelector('[data-pet-menu]')), 'stage menu');
  };
  await delay(1700);
  await mouse('mousedown');
  await mouse('mouseup', 2);
  assert.equal(saved.progress?.counts.poke ?? 0, 0, 'other buttons cannot complete a gesture');
  await mouse('mouseup');
  await mouse('mouseup');
  await until(() => saved.progress?.counts.poke === 1, 'tap');
  const delivered = ordinary.filter(c => c === 'pet:progress').length;
  const replay = await evaluate(stage, async () => {
    const id = (await window.anypet.getState()).pets[0].id;
    return window.anypet.reportReaction(id, { mood: 'happy', completion: { action: 'poke', count: 1 } });
  });
  assert.equal(replay.counts.poke, 1);
  assert.equal(ordinary.filter(c => c === 'pet:progress').length, delivered);
  assert.equal(store.getMemory(cat.id).days[0].counts.poke, 1);
  await until(() => evaluate(stage, () => document.body.innerText.includes('专属测试台词')), 'custom line');
  await evaluate(stage, () => document.querySelector('[data-pet-bubble]').click());
  await until(() => evaluate(stage, () => !document.querySelector('[data-pet-bubble]')), 'dismiss bubble');
  broadcast(store.updateSettings({ bubblesEnabled: false }));
  await delay(650);
  await mouse('mousedown');
  await delay(740);
  await mouse('mouseup');
  await until(() => saved.progress?.counts.hug === 1, 'hug');
  assert.equal(await evaluate(stage, () => !!document.querySelector('[data-pet-bubble]')), false);
  broadcast(store.updateSettings({ bubblesEnabled: true }));
  await menu();
  await delay(250);
  await verifyLayout(stage, '[data-pet-menu]');
  await shot(stage, 'menu');

  // Exercise the live language switch without reopening either window or consuming a second startup state.
  const changeLanguage = async language => {
    await evaluate(studio, () => document.querySelector('[data-action=settings]').click());
    await until(() => evaluate(studio, () => !!document.querySelector('dialog.app-settings[open]')), 'settings');
    await studio.executeJavaScript('document.querySelector(' + JSON.stringify('button[lang="' + language + '"]') + ').click()');
    for (const web of [studio, stage]) {
      await until(async () => (await evaluate(web, () => document.documentElement.lang)) === language, 'live language');
    }
    await until(() => evaluate(studio, () => !!document.querySelector('dialog.app-settings button[aria-pressed=true]:enabled')), 'saved language');
    await verifyLayout(studio, 'dialog.app-settings');
    assert.equal(store.loadState().settings.language, language);
    const savedState = path.join(app.getPath('userData'), 'anypet-data', 'state.json');
    assert.equal(JSON.parse(fs.readFileSync(savedState, 'utf8')).settings.language, language);
    await evaluate(studio, () => document.querySelector('dialog.app-settings footer button').click());
  };
  await changeLanguage('en-US');
  await until(() => evaluate(stage, () => !!document.querySelector('[data-pet-menu]')?.querySelector('[aria-label="Focus with me"]')), 'English menu');
  await delay(150);
  await verifyLayout(stage, '[data-pet-menu]');
  await shot(stage, 'menu-en');
  assert.ok(await evaluate(studio, () => document.querySelector('[data-action=settings]').title === 'Settings'));
  await evaluate(studio, () => document.querySelector('[data-tab=workshop]').click());
  await until(() => evaluate(studio, () => document.body.innerText.includes('Upload photo')), 'English Studio');
  await shot(studio, 'studio-en');
  await evaluate(studio, () => document.querySelector('[data-action=reminders]').click());
  await until(() => evaluate(studio, () => !!document.querySelector('[aria-label="Pomodoro & reminders"]')), 'English reminders');
  await verifyLayout(studio, '[aria-label="Pomodoro & reminders"]');
  assert.ok(await evaluate(studio, () => document.querySelector('select[aria-label="Add from template"]').textContent.includes('Lunch')));
  await evaluate(studio, () => {
    const select = document.querySelector('select[aria-label="Add from template"]');
    select.value = 'rem-lunch';
    select.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await until(() => evaluate(studio, () => document.querySelector('[aria-label="Message"]')?.value ===
    '🍚 Lunch time! Remember to eat.'), 'English reminder template');
  await evaluate(studio, () => document.querySelector('[aria-label="Close reminders"]').click());
  await evaluate(studio, () => document.querySelector('[data-tab=wardrobe]').click());
  await until(() => evaluate(studio, () => document.body.innerText.includes('Batch manage')), 'English Wardrobe');
  await changeLanguage('zh-CN');
  await until(() => evaluate(stage, () => !!document.querySelector('[data-pet-menu]')?.querySelector('[aria-label="陪我专注"]')), 'Chinese menu');
  console.log('PASS live English Studio, reminders, Wardrobe, stage, saved language and Chinese switch back');
  assert.ok(await evaluate(stage, () => !document.querySelector('[role=group][aria-label="互动"]')));
  await click(stage, '互动');
  assert.ok(await evaluate(stage, () => {
    const group = document.querySelector('[role=group][aria-label="互动"]');
    return group?.querySelectorAll('[aria-pressed]').length === 3 && !group.innerText.includes('立刻偷袭');
  }), 'a single pet gets the interaction switches without an ambush action');
  await click(stage, '抛掷时撞飞其他桌宠');
  assert.equal(store.loadState().settings.collisionsEnabled, false);
  await click(stage, '抛掷时撞飞其他桌宠');
  assert.equal(store.loadState().settings.collisionsEnabled, true);
  await click(stage, '互动');
  assert.ok(await evaluate(stage, () => !document.querySelector('[role=group][aria-label="互动"]')));
  const now = new Date(scheduleWall);
  const time = [now.getHours(), now.getMinutes()].map(n => String(n).padStart(2, '0')).join(':');
  broadcast(store.updateSettings({ reminders: [{ id: 'scheduled', kind: 'daily', enabled: true, time, message: '测试提醒' }] }));
  await until(() => messages.includes('测试提醒'), 'scheduled reminder');
  await click(stage, '小零食');
  await until(() => saved.progress?.counts.food === 1, 'food');
  assert.ok(await evaluate(stage, () => document.body.innerText.includes('测试提醒')));
  await delay(950);
  await menu();
  await click(stage, '纸箱');
  await until(() => saved.progress?.counts.box === 1, 'box');
  await delay(1350);
  await shot(stage, 'box');
  const active = await frames(stage);
  assert.ok(active.raf && active.draw);
  broadcast(store.stowAllPets());
  await delay(260);
  assert.equal(await evaluate(stage, () => {
    const c = document.querySelector('canvas');
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(x => x);
  }), false);
  assert.equal(await evaluate(stage, () => document.querySelectorAll('[data-pet-menu], [data-pet-bubble]').length), 0);
  const stopped = await frames(stage);
  assert.deepEqual(await evaluate(stage, () => {
    const canvas = document.querySelector('canvas');
    return [canvas.width, canvas.height];
  }), [1, 1], 'stowed canvas releases its full-screen backing store');
  broadcast(store.updateSettings({ bubblesEnabled: true }));
  await evaluate(stage, () => { window.dispatchEvent(new Event('resize')); });
  await delay(1150);
  assert.deepEqual(await frames(stage), stopped, 'stowed, resized, settings changed');
  broadcast(store.restoreStowedPets().state);
  await delay(1700);
  assert.ok((await frames(stage)).draw > stopped.draw);
  await menu();
  await evaluate(stage, () => {
    const button = [...document.querySelectorAll('button')].find(b => b.innerText.includes('弹力球'));
    button.click();
    button.click();
    window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
  });
  await delay(400);
  assert.equal(store.getMemory(cat.id).days[0].counts.ball, 0, 'placing, replacing and cancelling are not catches');
  await menu();
  await click(stage, '弹力球');
  await delay(600);
  await shot(stage, 'ball');
  await until(() => store.loadState().pets.find(p => p.id === cat.id).progress?.counts.ball === 1, 'ball', 100);
  const played = new PetStore().getMemory(cat.id);
  assert.deepEqual(played.days[0].counts, { poke: 1, pet: 0, hug: 1, throw: 0, food: 1, box: 1, ball: 1 });
  assert.deepEqual(played.milestones.map(m => [m.kind, m.toy]), [['first', 'food'], ['first', 'box'], ['first', 'ball']]);
  broadcast(store.updateSettings({ lockedClickThrough: true }));
  await delay(250);
  await mouse('mousedown', 2);
  await delay(120);
  assert.equal(await evaluate(stage, () => !!document.querySelector('[data-pet-menu]')), false);
  broadcast(store.updateSettings({ lockedClickThrough: false, reminders: [] }));
  await delay(250);
  await menu();
  assert.deepEqual(messages, ['测试提醒']);
  // Only the main-process scheduler receives this fake clock.
  scheduleWall = new Date(2026, 0, 5, 8, 0).getTime();
  broadcast(store.updateSettings({ reminders: [
    { id: 'daily', kind: 'daily', enabled: true, time: '08:05', message: '同分钟' },
    { id: 'interval', kind: 'interval', enabled: true, intervalMinutes: 1, message: '下一次' },
  ] }));
  await delay(120);
  await click(stage, '弹力球');
  broadcast(store.stowAllPets());
  await delay(100);
  scheduleWall += 5 * 60_000;
  const asleep = await frames(stage);
  await delay(1150);
  assert.deepEqual(await frames(stage), asleep);
  assert.deepEqual(messages, ['测试提醒']);
  broadcast(store.restoreStowedPets().state);
  await until(() => messages.length > 1, 'daily in current minute');
  broadcast(store.stowAllPets());
  broadcast(store.restoreStowedPets().state);
  await delay(200);
  assert.deepEqual(messages, ['测试提醒', '同分钟']);
  scheduleWall += 60_000;
  await until(() => messages.length > 2, 'interval resumed');
  assert.deepEqual(messages, ['测试提醒', '同分钟', '下一次']);
  assert.deepEqual(store.getMemory(cat.id), played, 'stowing mid-chase cancels without a second catch');
  console.log('PASS real stage completions, memory on restart, replay, Escape and stow cancellation');
  broadcast(store.updateSettings({ reminders: [] }));
  console.log('PASS zero stowed RAF, clean canvas, resize, rapid restore and reminder timing');
  store.flushProgress();
  const reloaded = new PetStore().petDetails(cat.id, true);
  assert.equal(reloaded.progress.counts.hug, 1);
  assert.equal(reloaded.progress.counts.food, 1);
  assert.equal(reloaded.progress.counts.box, 1);
  const mainJson = JSON.parse(fs.readFileSync(path.join(tmp, 'anypet-data', 'state.json'), 'utf8'));
  assert.equal(mainJson.pets.some(p => 'progress' in p), false);
  assert.equal(reloaded.progress.counts.ball, 1);
  assert.equal(reloaded.personality, 'proud');
  assert.equal(reloaded.originalImageDataUrl, originalImageDataUrl);
  assert.deepEqual(errors, []);
  const edited = store.upsertPet({ ...cat, name: 'Edited' }).state.pets.find(p => p.id === cat.id);
  assert.equal(edited.progress.counts.ball, 1);
  assert.deepEqual(edited.customLines, ['专属测试台词']);
  assert.equal(edited.personality, 'proud');
  console.log('PASS pet input, speech, reminder priority, toys, stow, lock and progress reload');

  windows[1].destroy();
  await click(studio, '本机快照与恢复');
  await until(() => store.recovering, 'paused on recovery');
  await verifyLayout(studio, 'dialog.recovery');
  assert.ok(await evaluate(studio, () => document.querySelector('dialog').innerText.includes('个人隐私')));
  await click(studio, '打开存档目录');
  assert.equal(opened, path.join(tmp, 'anypet-data'));
  await click(studio, '清理快照');
  assert.ok(await evaluate(studio, () => document.activeElement.innerText === '取消'));
  await click(studio, '取消');
  await click(studio, '返回衣柜');
  assert.equal(store.recovering, false);
  windows[0].destroy();

  // Exercise the failed-boot view without starting the application, using
  // the production controller and a host that never touches system settings.
  const stateFile = path.join(tmp, 'anypet-data', 'state.json');
  const good = fs.readFileSync(stateFile);
  fs.writeFileSync(stateFile, '{');
  store = new PetStore();
  assert.throws(() => store.loadState(), { code: 'invalid-index' });
  const blocked = await open('recovery');
  await until(() => evaluate(blocked, () => !!document.querySelector('.recovery-point')), 'recovery points');
  await verifyLayout(blocked, 'dialog.recovery');
  await click(blocked, '恢复上一份');
  await click(blocked, '取消');
  assert.equal(fs.readFileSync(stateFile, 'utf8'), '{');
  fs.writeFileSync(stateFile, good);
  await click(blocked, '重试');
  assert.equal(resumed.pets.find(p => p.id === cat.id).name, 'Edited');
  windows[2].destroy();
  resumed = undefined;
  const growthFile = path.join(tmp, 'anypet-data', 'progress.json');
  fs.writeFileSync(growthFile, '{');
  store = new PetStore();
  const broken = await open('studio');
  await click(broken, '只恢复成长');
  await click(broken, '确认恢复');
  assert.equal(resumed.pets.find(p => p.id === cat.id).progress.counts.ball, 1);
  assert.deepEqual(fs.readFileSync(stateFile), good);
  windows[3].destroy();

  const damaged = JSON.parse(good);
  const asset = damaged.pets.find(p => p.id === other.id).imageFile;
  fs.unlinkSync(path.join(tmp, 'anypet-data', 'pets', asset));
  store = new PetStore();
  const partial = await open('studio');
  await until(() => evaluate(partial, () => !!document.querySelector('input[aria-label$="补主图"]')), 'repair prompt');
  assert.ok(await evaluate(partial, () => document.body.innerText.includes('档案已保留')));
  await evaluate(partial, () => {
    const canvas = document.createElement('canvas');
    canvas.width = canvas.height = 3;
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(canvas.toDataURL().split(',')[1]), c => c.charCodeAt(0))],
      'repair.png', { type: 'image/png' }));
    const input = document.querySelector('input[aria-label$="补主图"]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await until(() => store.loadState().pets.find(p => p.id === other.id).imageDataUrl.startsWith('data:image/png'), 'repair save');
  await click(partial, '本机快照与恢复');
  await click(partial, '清理快照');
  await click(partial, '确认清理');
  await until(() => evaluate(partial, () => document.body.innerText.includes('已清理本机快照')), 'cleanup status');
  await click(partial, '返回衣柜');
  assert.equal(store.beginRecovery().canClear, false);
  store.closeRecovery();
  assert.equal(new PetStore().petDetails(cat.id, true).originalImageDataUrl, originalImageDataUrl);
  windows[4].destroy();
  store.updateSettings({ groundOffset: 21 });
  fs.writeFileSync(stateFile, '{"pets":[');
  store = new PetStore();
  assert.throws(() => store.loadState(), { code: 'invalid-index' });
  resumed = undefined;
  const restore = await open('recovery');
  await click(restore, '恢复上一份');
  await click(restore, '确认恢复');
  await until(() => !!resumed, 'recovered on startup');
  assert.equal(resumed.settings.groundOffset, 0);
  assert.equal(store.petDetails(cat.id, true).originalImageDataUrl, originalImageDataUrl);
  assert.equal(new PetStore().loadState().pets.find(p => p.id === cat.id).progress.counts.ball, 1);
  assert.deepEqual(errors, []);
  console.log('PASS startup restore, retry, growth-only restore, photo repair and confirmed cleanup');
  windows[5].destroy();

  const memoryBefore = store.getMemory(cat.id);
  assert.deepEqual(memoryBefore, played);
  store.updateSettings({ groundOffset: 16 });
  const wardrobeBefore = fs.readFileSync(stateFile), growthBefore = fs.readFileSync(growthFile);
  const memoryFile = path.join(tmp, 'anypet-data', 'memory.json');
  fs.writeFileSync(memoryFile, '{');
  store = new PetStore();
  resumed = undefined;
  const memoryWindow = await open('studio', { profile: cat.id });
  await until(() => evaluate(memoryWindow, () => document.body.innerText.includes('互动记忆缺失或损坏')), 'memory alert');
  assert.equal(await evaluate(memoryWindow, () => document.querySelectorAll('dialog[open]').length), 1);
  assert.equal(await memoryWindow.executeJavaScript(
    'window.anypet.getMemory(' + JSON.stringify(cat.id) + ').then(result => result.ok)'), false);
  await verifyLayout(memoryWindow, 'dialog.recovery');
  await click(memoryWindow, '只恢复记忆');
  await click(memoryWindow, '取消');
  assert.equal(fs.readFileSync(memoryFile, 'utf8'), '{');
  await click(memoryWindow, '只恢复记忆');
  await click(memoryWindow, '确认恢复');
  await until(() => !!resumed, 'memory-only recovery');
  assert.deepEqual(new PetStore().getMemory(cat.id), memoryBefore);
  assert.deepEqual(fs.readFileSync(stateFile), wardrobeBefore);
  assert.deepEqual(fs.readFileSync(growthFile), growthBefore);
  for (let bits = 0; bits < 8; bits++) {
    const options = { original: !!(bits & 1), lines: !!(bits & 2), progress: !!(bits & 4) };
    const shared = await memoryWindow.executeJavaScript(
      'window.anypet.exportPetPack(' + JSON.stringify(cat.id) + ',' + JSON.stringify(options) + ')');
    assert.ok(shared.ok);
    const sharedBytes = fs.readFileSync(exportPath, 'utf8');
    const pack = JSON.parse(sharedBytes);
    checkPrivacy(sharedBytes);
    assert.deepEqual(Object.keys(pack).sort(), ['exportedAt', 'format', 'pet', 'version']);
    assert.doesNotMatch(sharedBytes, /lastPlayedAt|recentActions|milestones|recording|invitations|"days"|"memory"|apiKey|protectedKey/);
    const pet = pack.pet;
    assert.deepEqual(Object.keys(pet).sort(), [
      'name', 'imageDataUrl', 'width', 'height', 'scale', 'liveliness', 'outlineEnabled', 'flipOnWalk', 'eyes', 'personality',
      ...(pet.poses ? ['poses'] : []), ...(options.original ? ['originalImageDataUrl'] : []),
      ...(options.lines ? ['customLines'] : []), ...(options.progress ? ['progress'] : []),
    ].sort());
    assert.equal(pet.originalImageDataUrl, options.original ? originalImageDataUrl : undefined);
    assert.deepEqual(pet.customLines, options.lines ? ['专属测试台词'] : undefined);
    if (options.progress) {
      assert.equal(pet.progress.counts.ball, 1);
      assert.deepEqual(Object.keys(pet.progress).sort(), ['counts', 'lastDay', 'mood', 'moodUntil', 'points', 'rewards']);
      assert.deepEqual(Object.keys(pet.progress.counts).sort(), ['ball', 'box', 'food', 'hug', 'pet', 'poke', 'throw']);
    }
  }
  windows[6].destroy();
  console.log('PASS isolated memory recovery, cancellation and all eight real share files without memory');

  store.beginRecovery();
  store.clearRecovery();
  store.closeRecovery();
  fs.writeFileSync(memoryFile, '{');
  store = new PetStore();
  resumed = undefined;
  const noBackup = await open('studio');
  await click(noBackup, '重建空记忆');
  await click(noBackup, '取消');
  assert.equal(fs.readFileSync(memoryFile, 'utf8'), '{');
  await click(noBackup, '重建空记忆');
  await click(noBackup, '确认重建');
  await until(() => !!resumed, 'memory reset without backup');
  assert.deepEqual(new PetStore().getMemory(cat.id), { recording: false, invitations: false, days: [], milestones: [] });
  assert.deepEqual(fs.readFileSync(growthFile), growthBefore);
  windows[7].destroy();
  console.log('PASS no-backup memory reset requires confirmation and keeps growth');

  // Imported pets can have a different main sprite and idle pose. Exercise
  // the actual brush, editor save payload and preload in the raster wardrobe.
  store = raster;
  store.updateSettings({ lastSeenVersion: currentVersion, soundEnabled: false });
  const poses = Object.fromEntries(['idle', 'walk', 'sleep', 'happy'].map((key, i) => {
    const pixels = Buffer.alloc(64 * 64 * 4, Buffer.from([20, 60 + i * 40, 120, 255]));
    const sprite = nativeImage.createFromBitmap(pixels, { width: 64, height: 64 });
    return [key, 'data:image/png;base64,' + sprite.toPNG().toString('base64')];
  }));
  store.patchPet(id, { poses });
  const readRaster = () => JSON.parse(fs.readFileSync(path.join(data.userData, 'anypet-data', 'state.json'), 'utf8'));
  const before = readRaster().pets[0];
  let editor = await open('studio');
  await observeFrames(editor);
  assert.ok(ordinary.includes('studio:changed') && ordinary.includes('state:changed'));
  await until(() => evaluate(editor, () => !!document.querySelector('button')), 'editor loaded');
  assert.ok(safeStorage.isEncryptionAvailable(), 'isolated desktop requires system protection');
  const aiFile = path.join(data.userData, 'anypet-data', 'state.json');
  const initialAi = readRaster();
  initialAi.settings.aiCartoon = { apiKey: testKeys[0], provider: 'volcengine', model: 'virtual-model',
    baseUrl: 'https://example.invalid/v3' };
  fs.writeFileSync(aiFile, JSON.stringify(initialAi));
  store = new PetStore(data);
  assert.equal(store.aiStatus().savedKey, 'protected');
  assert.ok(store.aiForRequest().apiKey === testKeys[0]);
  assert.ok(readRaster().settings.aiCartoon.protectedKey);
  checkPrivacy(fs.readFileSync(aiFile, 'utf8'));
  broadcast();
  const enterKey = async index => {
    await editor.executeJavaScript(`(() => {
      const input = document.querySelector('input[type=password]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, ${JSON.stringify(testKeys[index])});
      input.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    await delay(90);
  };
  const emptyInput = () => evaluate(editor, () => document.querySelector('input[type=password]')?.value === '');
  await click(editor, 'API 设置');
  await verifyLayout(editor, '[role=dialog]');
  assert.ok(await emptyInput());
  assert.ok(await evaluate(editor, () => document.body.innerText.includes('已配置 · 系统保护')));
  const providerSummary = () => evaluate(editor, () => {
    const panel = document.querySelector('.provider-settings');
    return !panel.open && panel.querySelector('summary').innerText.includes('https://example.invalid') &&
      panel.querySelector('summary').innerText.includes('virtual-model') &&
      !panel.querySelector('input').checkVisibility() && document.querySelector('.provider-key input').checkVisibility();
  });
  assert.ok(await providerSummary(), 'key entry and destination visible with advanced fields collapsed');
  await evaluate(editor, () => document.querySelector('.provider-settings summary').click());
  await verifyLayout(editor, '[role=dialog]');
  assert.ok(await evaluate(editor, () => document.querySelector('.provider-settings[open] input').checkVisibility()));
  await click(editor, 'Gemini');
  await click(editor, 'gemini-3.1-flash-image');
  await evaluate(editor, () => document.querySelector('.provider-settings summary').click());
  assert.ok(await evaluate(editor, () => {
    const summary = document.querySelector('.provider-settings summary');
    return summary.innerText.includes('gemini-3.1-flash-image') && summary.innerText.includes('googleapis.com');
  }));
  await click(editor, '关闭');
  await click(editor, 'API 设置');
  assert.ok(await providerSummary(), 'dismissal discarded the unsaved provider change');
  await evaluate(editor, () => document.querySelector('.provider-settings summary').click());
  await enterKey(1);
  await click(editor, '替换密钥');
  assert.ok(await emptyInput());
  assert.ok(store.aiForRequest().apiKey === testKeys[1]);
  checkPrivacy(fs.readFileSync(aiFile, 'utf8'));
  await click(editor, '关闭');
  const unavailable = { isEncryptionAvailable: () => false };
  store = new PetStore(data, unavailable);
  store.loadState();
  broadcast();
  const beforeSession = fs.readFileSync(aiFile);
  await click(editor, 'API 设置');
  assert.ok(await providerSummary(), 'advanced settings collapse on every open');
  assert.ok(await evaluate(editor, () => document.body.innerText.includes('系统保护不可用')));
  await enterKey(2);
  await click(editor, '仅本次使用');
  assert.ok(await emptyInput());
  assert.ok(store.aiStatus().sessionOnly && store.aiForRequest().apiKey === testKeys[2]);
  assert.deepEqual(fs.readFileSync(aiFile), beforeSession);
  await click(editor, '关闭');
  store = new PetStore(data);
  store.loadState();
  assert.ok(!store.aiStatus().sessionOnly && store.aiForRequest().apiKey === testKeys[1]);
  broadcast();
  await click(editor, 'API 设置');
  await click(editor, '清除密钥');
  await click(editor, '确认清除');
  assert.equal(new PetStore(data).aiStatus().savedKey, 'none');
  await click(editor, '关闭');
  checkPrivacy(await evaluate(editor, () => window.anypet.getStudioState()));
  console.log('PASS Windows safeStorage migration, replacement, empty input, temporary override, restart and clear');
  await click(editor, '衣柜 (');
  await evaluate(editor, () => document.querySelector('button[title="切换互动音效"]').click());
  await until(() => readRaster().settings.soundEnabled, 'sound switch');
  assert.deepEqual(readRaster().pets[0], before);
  await click(editor, '编辑');
  await until(() => evaluate(editor, () => !!document.querySelector('button img[alt="睡觉"]')), 'pose editor');
  await until(async () => (await frames(editor)).raf > 4, 'live preview');
  const wardrobeAtEdit = fs.readFileSync(aiFile);
  const editCanvas = () => evaluate(editor, () => document.querySelector('canvas').toDataURL());
  const reopenWorkshop = async ({ paths = data, offline = false } = {}) => {
    studioWin.destroy();
    store = new PetStore(paths);
    store.loadState();
    editor = await open('studio');
    await observeFrames(editor);
    if (offline) await evaluate(editor, () => {
      Object.defineProperty(navigator, 'onLine', { value: false });
      window.dispatchEvent(new Event('offline'));
    });
    await until(() => evaluate(editor, () => !!document.querySelector('.draft-bar button:enabled')), 'draft toolbar');
  };
  const clickDraft = async (index, button) => {
    await editor.executeJavaScript("document.querySelectorAll('dialog.drafts .recovery-point')[" +
      index + "].querySelectorAll('button')[" + button + "].click()");
    await delay(100);
  };
  await evaluate(editor, () => document.querySelector('button img[alt="睡觉"]').closest('button').click());
  await click(editor, '橡皮擦');
  const paintCenter = () => evaluate(editor, () => {
    const canvas = document.querySelector('canvas[style*="crosshair"]');
    const rect = canvas.getBoundingClientRect();
    for (const name of ['mousedown', 'mouseup']) {
      canvas.dispatchEvent(new MouseEvent(name, { bubbles: true, clientX: rect.x + rect.width / 2,
        clientY: rect.y + rect.height / 2 }));
    }
  });
  await paintCenter();
  await evaluate(editor, () => {
    const checkbox = [...document.querySelectorAll('label')].find(l => l.innerText.includes('点睛成精')).querySelector('input');
    if (!checkbox.checked) checkbox.click();
    const set = (el, v) => {
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, v);
      el.dispatchEvent(new Event('input', { bubbles: true }));
    };
    set(document.querySelector('input[type=text]'), '睡姿草稿');
    set(document.querySelector('input[min="0.4"]'), '1.15');
    set(document.querySelector('input[min="8"]'), '32');
  });
  await click(editor, '搞怪大眼');
  await evaluate(editor, () => {
    const canvas = document.querySelectorAll('canvas')[1];
    const rect = canvas.getBoundingClientRect();
    for (const name of ['mousedown', 'mouseup']) canvas.dispatchEvent(new MouseEvent(name, {
      bubbles: true, clientX: rect.x + 127, clientY: rect.y + 155,
    }));
  });
  await click(editor, '试看行走');
  const sleepWork = await editCanvas();
  await click(editor, '保存草稿');
  await until(() => store.drafts.list().length === 1, 'draft saved');
  const savedDraft = store.drafts.list()[0];
  const doc = store.drafts.open(savedDraft);
  assert.equal(doc.work, sleepWork);
  assert.notEqual(doc.source, doc.work);
  assert.equal(doc.originalImageDataUrl, originalImageDataUrl);
  assert.equal(doc.separateMain, imageDataUrl);
  assert.deepEqual(doc.poses, { ...poses, sleep: sleepWork });
  assert.deepEqual([doc.selectedPose, doc.previewPose, doc.name, doc.scale, doc.brushSize, doc.eyes.style],
    ['sleep', 'walk', '睡姿草稿', 1.15, 32, 'googly']);
  assert.ok(doc.eyes.enabled && doc.eyes.centerX !== before.eyes.centerX && doc.eyes.centerY !== before.eyes.centerY);
  assert.deepEqual(fs.readFileSync(aiFile), wardrobeAtEdit);
  assert.equal((await evaluate(editor, () => window.anypet.listDrafts())).value[0].bytes, savedDraft.bytes);
  const draftFile = path.join(data.userData, 'anypet-data', 'drafts', savedDraft.id + '.draft');
  checkPrivacy(fs.readFileSync(draftFile, 'utf8'));
  assert.equal(fs.statSync(draftFile).size, savedDraft.bytes);
  await reopenWorkshop();
  studioWin.setSize(920, 640);
  await click(editor, '草稿箱');
  await verifyLayout(editor, 'dialog.drafts');
  await shot(editor, 'drafts');
  await click(editor, '继续编辑');
  await until(() => evaluate(editor, () => !!document.querySelector('canvas[style*="crosshair"]')), 'draft canvas restored');
  assert.equal(await editCanvas(), sleepWork);
  assert.ok(await evaluate(editor, () => [...document.querySelectorAll('button[aria-pressed=true]')]
    .some(b => b.innerText.includes('试看行走')) && !!document.querySelector('button[aria-pressed=true] img[alt="睡觉"]')));
  await click(editor, '更新草稿');
  const updatedDraft = store.drafts.list()[0];
  assert.notEqual(updatedDraft.revision, savedDraft.revision);
  assert.deepEqual(store.drafts.open(updatedDraft), doc);
  await click(editor, '恢复画笔');
  await paintCenter();
  assert.notEqual(await editCanvas(), sleepWork);
  await click(editor, '撤销');
  assert.equal(await editCanvas(), sleepWork);
  assert.deepEqual(fs.readFileSync(aiFile), wardrobeAtEdit);
  assertNoEngine();
  await click(editor, '保存修改并同步到桌面');
  await until(() => readRaster().pets[0].poseFiles.sleep !== before.poseFiles.sleep, 'sleep pose saved');
  const after = readRaster().pets[0];
  assert.equal(after.imageFile, before.imageFile);
  assert.equal(after.originalImageFile, before.originalImageFile);
  assert.deepEqual(after.poseFiles, { ...before.poseFiles, sleep: after.poseFiles.sleep });
  const editedRaster = new PetStore(data).petDetails(id, true);
  assert.equal(editedRaster.imageDataUrl, imageDataUrl);
  assert.equal(editedRaster.originalImageDataUrl, originalImageDataUrl);
  assert.deepEqual(editedRaster.poses, { ...poses, sleep: editedRaster.poses.sleep });
  assert.deepEqual(editedRaster.eyes, doc.eyes);
  assert.equal(editedRaster.name, doc.name);
  assert.deepEqual(store.drafts.open(updatedDraft), doc);
  assert.deepEqual(errors, []);
  console.log('PASS draft restart, exact eyes, restore brush, undo and explicit commit preserve main, other poses and JPEG original');
  await delay(200);
  const hidden = await frames(editor);
  await delay(200);
  assert.deepEqual(await frames(editor), hidden, 'wardrobe pauses preview');

  // A separate import path must never invoke whole-photo upload, cutout or AI.
  ipcMain.removeHandler('ai:cartoonize');
  ipcMain.handle('ai:cartoonize', () => { cartoonRequests++; return { ok: false }; });
  const selectFrame = async label => {
    await editor.executeJavaScript('document.querySelector(' +
      JSON.stringify('button img[alt="' + label + '"]') + ').closest("button").click()');
  };
  const chooseFrame = async (kind, error, fixture) => {
    await editor.executeJavaScript('(' + ((kind, fixture) => {
      const input = document.querySelector('dialog.pose-replacement input[type=file]');
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 64;
      const ctx = c.getContext('2d');
      ctx.fillStyle = '#1342ff';
      if (kind === 'opaque') ctx.fillRect(0, 0, 128, 64);
      else if (kind !== 'empty') {
        ctx.fillRect(16, 8, 96, 48);
        ctx.globalAlpha = 0.5;
        ctx.fillRect(8, 8, 8, 48);
      }
      const url = fixture ?? c.toDataURL(kind === 'renamed' ? 'image/jpeg' : 'image/png');
      const bytes = Uint8Array.from(atob(url.split(',')[1]), ch => ch.charCodeAt(0));
      const dt = new DataTransfer();
      dt.items.add(new File([kind === 'broken' ? bytes.slice(0, -2) : bytes], '姿态.png', { type: 'image/png' }));
      if (kind === 'drop') {
        input.closest('dialog').dispatchEvent(new DragEvent('drop', { bubbles: true, cancelable: true, dataTransfer: dt }));
      } else {
        input.files = dt.files;
        input.dispatchEvent(new Event('change', { bubbles: true }));
      }
    }) + ')(...' + JSON.stringify([kind, fixture]) + ')');
    if (kind === 'delayed') return;
    await until(() => evaluate(editor, () => {
      const dialog = document.querySelector('dialog.pose-replacement');
      return dialog?.querySelector('section[aria-busy=false]') &&
        !!(dialog.querySelector('[role=alert]') || dialog.querySelector('.primary:enabled'));
    }), 'pose input ' + kind);
    const result = await evaluate(editor, () => {
      const dialog = document.querySelector('dialog.pose-replacement');
      return { error: dialog.querySelector('[role=alert]')?.innerText,
        ready: !dialog.querySelector('.primary').disabled, preview: dialog.querySelector('figure:last-child img')?.src };
    });
    if (error) {
      assert.ok(result.error?.includes(error), kind + ' should explain ' + error);
      assert.ok(!result.ready && !result.preview);
    } else assert.ok(result.ready && result.preview?.startsWith('data:image/png;base64,'));
    return result.preview;
  };
  const applyFrame = async () => {
    await click(editor, '替换此姿态');
    const preview = await chooseFrame('valid');
    await click(editor, '确认替换');
    assert.equal(await editCanvas(), preview);
    return preview;
  };
  const wardrobeBeforePng = fs.readFileSync(aiFile);
  await click(editor, '编辑');
  await until(() => evaluate(editor, () => !!document.querySelector('.pose-actions button:enabled')), 'replace toolbar');
  await selectFrame('睡觉');
  assert.equal(await editCanvas(), sleepWork);
  await click(editor, '试看行走');
  // Keep one file read pending while cancelling via the native Escape path.
  // Pasting into a modal must not trigger the global whole-photo import either.
  await evaluate(editor, () => {
    const trigger = document.querySelector('.pose-actions button');
    trigger.focus();
    trigger.click();
    const read = File.prototype.arrayBuffer;
    File.prototype.arrayBuffer = function () {
      File.prototype.arrayBuffer = read;
      return new Promise(resolve => { window.finishPoseRead = () => resolve(read.call(this)); });
    };
  });
  await chooseFrame('delayed');
  assert.ok(await evaluate(editor, () => {
    const dialog = document.querySelector('dialog.pose-replacement');
    const clip = new DataTransfer();
    const url = document.querySelector('canvas').toDataURL();
    clip.items.add(new File([Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0))],
      '粘贴.png', { type: 'image/png' }));
    window.dispatchEvent(new ClipboardEvent('paste', { clipboardData: clip }));
    return !!dialog.querySelector('section[aria-busy=true]') && dialog.querySelector('.primary').disabled;
  }));
  await evaluate(editor, () => {
    const dialog = document.querySelector('dialog.pose-replacement');
    if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
  });
  assert.ok(await evaluate(editor, () => document.activeElement === document.querySelector('.pose-actions button')));
  await click(editor, '替换此姿态');
  await evaluate(editor, () => { window.finishPoseRead(); delete window.finishPoseRead; });
  await delay(100);
  assert.ok(await evaluate(editor, () => !!document.querySelector('dialog.pose-replacement .primary:disabled') &&
    !document.querySelector('.pose-compare figure:last-child img')));
  await verifyLayout(editor, 'dialog.pose-replacement');
  assert.ok(await evaluate(editor, () => document.querySelector('#replace-title').innerText.includes('睡觉')));
  const candidate = await chooseFrame('valid');
  assert.ok(await evaluate(editor, () => [...document.querySelectorAll('.pose-compare img')].every(img =>
    img.complete && img.naturalWidth && img.offsetWidth <= img.parentElement.clientWidth &&
    img.offsetHeight <= img.parentElement.clientHeight)));
  await shot(editor, 'replace-pose');
  assert.equal(await editCanvas(), sleepWork);
  assert.equal(await evaluate(editor, () => document.querySelector('button img[alt="睡觉"]').src), editedRaster.poses.sleep);
  for (const [kind, message] of [['renamed', '请选择 PNG'], ['broken', '损坏'], ['opaque', '没有透明'], ['empty', '完全透明']]) {
    await chooseFrame(kind, message);
    assert.equal(await editCanvas(), sleepWork);
  }
  assert.equal(await chooseFrame('drop'), candidate);
  await evaluate(editor, () => document.querySelector('dialog.pose-replacement footer button').click());
  assert.equal(await editCanvas(), sleepWork);
  assert.ok(await evaluate(editor, () => [...document.querySelectorAll('button[aria-pressed=true]')]
    .some(b => b.innerText.includes('试看行走')) && !document.querySelector('.pose-actions').innerText.includes('撤回替换')));
  assert.equal(await applyFrame(), candidate);
  const liveBlue = () => evaluate(editor, () => {
    const c = document.querySelectorAll('canvas')[1];
    const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
    let count = 0;
    for (let i = 0; i < pixels.length; i += 4) {
      if (pixels[i] < 55 && pixels[i + 1] < 100 && pixels[i + 2] > 225 && pixels[i + 3] > 200) count++;
    }
    return count > 500;
  });
  await until(liveBlue, 'sleep artwork in live preview');
  assert.deepEqual(await evaluate(editor, () => {
    const c = document.querySelector('canvas');
    const alpha = (x, y) => c.getContext('2d').getImageData(x, y, 1, 1).data[3];
    return [c.width, c.height, alpha(32, 10), alpha(2, 48), alpha(6, 48), alpha(32, 48)];
  }), [64, 64, 0, 0, 128, 255]);
  await click(editor, '试看待机');
  await until(async () => !await liveBlue(), 'idle preview still uses old idle');
  assert.equal(await editCanvas(), candidate);
  await selectFrame('行走');
  await selectFrame('睡觉');
  await until(liveBlue, 'sleep artwork after switching');
  store.beginRecovery();
  try {
    await click(editor, '保存修改并同步到桌面');
    await until(() => evaluate(editor, () => document.body.innerText.includes('保存失败')), 'blocked commit keeps editor');
  } finally { store.closeRecovery(); }
  assert.equal(await editCanvas(), candidate);
  assert.deepEqual(fs.readFileSync(aiFile), wardrobeBeforePng);
  await click(editor, '撤回替换');
  assert.equal(await editCanvas(), sleepWork);
  assert.equal(await evaluate(editor, () => document.querySelector('button img[alt="睡觉"]').src), editedRaster.poses.sleep);
  console.log('PASS local PNG validation, comparison, cancel, live sleep preview, failed save and exact rollback');

  await applyFrame();
  await click(editor, '橡皮擦');
  await paintCenter();
  assert.notEqual(await editCanvas(), candidate);
  await click(editor, '撤销');
  assert.equal(await editCanvas(), candidate);
  await selectFrame('待机');
  await applyFrame();
  await click(editor, '保存草稿');
  const withIdle = store.drafts.open(store.drafts.list()[0]);
  assert.equal(withIdle.sprite.dataUrl, candidate);
  assert.equal(withIdle.separateMain, imageDataUrl);
  assert.deepEqual(withIdle.poses, { ...poses, sleep: candidate, idle: candidate });
  await click(editor, '撤回替换');
  await selectFrame('睡觉');
  await click(editor, '更新草稿');
  const poseDraft = store.drafts.list()[0];
  const poseDoc = store.drafts.open(poseDraft);
  assert.deepEqual(poseDoc.poses, { ...poses, sleep: candidate });
  assert.equal(poseDoc.sprite.dataUrl, poses.idle);
  assert.equal(poseDoc.originalImageDataUrl, originalImageDataUrl);
  assert.deepEqual([poseDoc.source, poseDoc.work, poseDoc.selectedPose, poseDoc.previewPose],
    [candidate, candidate, 'sleep', 'sleep']);
  assert.deepEqual(fs.readFileSync(aiFile), wardrobeBeforePng);
  await reopenWorkshop();
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await until(liveBlue, 'restored sleep preview');
  assert.equal(await editCanvas(), candidate);
  assert.ok(!await evaluate(editor, () => document.body.innerText.includes('撤回替换')));
  assert.deepEqual(fs.readFileSync(aiFile), wardrobeBeforePng);
  await click(editor, '保存修改并同步到桌面');
  await until(() => readRaster().pets[0].poseFiles.sleep !== after.poseFiles.sleep, 'replacement committed');
  const replaced = readRaster().pets[0];
  assert.deepEqual(replaced, { ...after, poseFiles: { ...after.poseFiles, sleep: replaced.poseFiles.sleep } });
  const reloadedPosePet = new PetStore(data).petDetails(id, true);
  assert.deepEqual(reloadedPosePet, { ...editedRaster, poses: { ...poses, sleep: candidate } });
  assert.deepEqual(store.drafts.open(poseDraft), poseDoc);
  store.drafts.delete(poseDraft);
  assertNoEngine();
  console.log('PASS independent idle rollback, brush undo, draft restart and disk commit change only sleep');

  // An alignment is editable in a draft but is just a regular PNG on stage.
  const adjust = (size, bottom) => editor.executeJavaScript('(' + ((size, bottom) => {
    for (const [id, value] of [['pose-size', size], ['pose-bottom', bottom]]) {
      if (value == null) continue;
      const input = document.getElementById(id);
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(value));
      input.dispatchEvent(new Event('input', { bubbles: true }));
    }
  }) + ')(' + JSON.stringify(size) + ',' + JSON.stringify(bottom) + ')');
  const readAdjustment = () => evaluate(editor, () => [
    document.querySelector('#pose-size').valueAsNumber, document.querySelector('#pose-bottom').valueAsNumber,
    document.querySelector('dialog.pose-alignment .primary').disabled,
  ]);
  const toggleGhost = () => evaluate(editor, () => document.querySelector('.alignment-overlay input').click());
  const compareCanvas = () => evaluate(editor, () => document.querySelector('.alignment-board canvas').toDataURL());
  const paintedBounds = () => evaluate(editor, () => {
    const canvas = document.querySelector('canvas');
    const { width, height } = canvas;
    const pixels = canvas.getContext('2d').getImageData(0, 0, width, height).data;
    let x0 = width, x1 = -1, y0 = height, y1 = -1, soft = 0;
    for (let i = 3; i < pixels.length; i += 4) {
      if (!pixels[i]) continue;
      const x = (i >> 2) % width, y = Math.floor((i >> 2) / width);
      x0 = Math.min(x0, x);
      x1 = Math.max(x1, x);
      y0 = Math.min(y0, y);
      y1 = Math.max(y1, y);
      if (pixels[i] > 45 && pixels[i] < 205) soft++;
    }
    return { w: x1 - x0 + 1, h: y1 - y0 + 1, bottom: height - 1 - y1, soft };
  });
  const openAlignment = async () => {
    await evaluate(editor, () => {
      const button = document.querySelector('.pose-actions button[title*="调脚底线"]');
      button.focus();
      button.click();
    });
    await until(() => evaluate(editor, () => !!document.querySelector('dialog.pose-alignment[open]')), 'alignment dialog');
  };
  const cancelAlignment = () => evaluate(editor, () => {
    document.querySelector('dialog.pose-alignment').dispatchEvent(new Event('cancel', { cancelable: true }));
  });
  const beforeAlignment = fs.readFileSync(aiFile);
  studioWin.setSize(920, 640);
  await click(editor, '编辑');
  await until(() => evaluate(editor, () => !!document.querySelector('.pose-actions button:enabled')), 'alignment toolbar');
  await selectFrame('睡觉');
  const initialSleep = await paintedBounds();
  await click(editor, '试看行走');
  await openAlignment();
  await verifyLayout(editor, 'dialog.pose-alignment');
  assert.ok(await evaluate(editor, () => {
    const dialog = document.querySelector('dialog.pose-alignment');
    const board = dialog.querySelector('.alignment-board');
    const displayed = board.querySelector('canvas').getBoundingClientRect();
    return dialog.contains(document.activeElement) && dialog.innerText.includes('与待机叠图') &&
      displayed.height > 150 && displayed.width <= board.clientWidth + 1 &&
      dialog.querySelector('section').scrollWidth <= dialog.querySelector('section').clientWidth + 1;
  }));
  assert.deepEqual(await readAdjustment(), [100, initialSleep.bottom, true]);
  await adjust(200, 12);
  assert.ok(await evaluate(editor, () => document.querySelector('.pose-alignment [role=alert]').innerText.includes('超出') &&
    document.querySelector('.pose-alignment .primary').disabled));
  await cancelAlignment();
  assert.ok(await evaluate(editor, () => document.activeElement.innerText.includes('姿态对齐') &&
    [...document.querySelectorAll('button[aria-pressed=true]')].some(b => b.innerText.includes('试看行走'))));
  assert.equal(await editCanvas(), candidate);
  await openAlignment();
  await adjust(75, 20);
  assert.deepEqual(await readAdjustment(), [75, 20, false]);
  const ghost = await compareCanvas();
  await toggleGhost();
  const aligned = await compareCanvas();
  assert.notEqual(ghost, aligned);
  await toggleGhost();
  assert.equal(await compareCanvas(), ghost);
  assert.equal(await editCanvas(), candidate);
  await click(editor, '确认对齐');
  assert.equal(await editCanvas(), aligned, 'idle and guides never enter the frame');
  const correctedSleep = await paintedBounds();
  assert.deepEqual([correctedSleep.w, correctedSleep.h, correctedSleep.bottom],
    [Math.round(initialSleep.w * 0.75), Math.round(initialSleep.h * 0.75), 20]);
  assert.ok(correctedSleep.soft > 20);
  await until(liveBlue, 'aligned sleep preview');
  await applyFrame();
  await openAlignment();
  assert.deepEqual(await readAdjustment(), [100, initialSleep.bottom, true]);
  await cancelAlignment();
  await click(editor, '撤回替换');
  assert.equal(await editCanvas(), aligned);
  await click(editor, '橡皮擦');
  await paintCenter();
  assert.notEqual(await editCanvas(), aligned);
  await openAlignment();
  assert.equal((await readAdjustment())[0], 100, 'new paint becomes a fresh alignment base');
  await cancelAlignment();
  await click(editor, '撤销');
  assert.equal(await editCanvas(), aligned);
  await selectFrame('互动');
  await selectFrame('睡觉');
  await openAlignment();
  assert.deepEqual(await readAdjustment(), [75, 20, true]);
  await adjust(50, 9);
  await click(editor, '确认对齐');
  await openAlignment();
  await adjust(75, 20);
  await click(editor, '确认对齐');
  assert.equal(await editCanvas(), aligned, 'no cumulative resampling');
  await click(editor, '试看行走');
  await click(editor, '保存草稿');
  const alignedDraft = store.drafts.list()[0];
  const alignedDoc = store.drafts.open(alignedDraft);
  assert.deepEqual(alignedDoc.alignments, { sleep: { base: candidate, size: 75, bottom: 20 } });
  assert.deepEqual(alignedDoc.poses, { ...poses, sleep: aligned });
  assert.deepEqual(alignedDoc.eyes, doc.eyes);
  assert.deepEqual([alignedDoc.selectedPose, alignedDoc.previewPose, alignedDoc.source, alignedDoc.work],
    ['sleep', 'walk', aligned, aligned]);
  assert.deepEqual(fs.readFileSync(aiFile), beforeAlignment);
  await reopenWorkshop();
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  assert.equal(await editCanvas(), aligned);
  assert.deepEqual(await paintedBounds(), correctedSleep);
  assert.ok(await evaluate(editor, () => [...document.querySelectorAll('button[aria-pressed=true]')]
    .some(b => b.innerText.includes('试看行走')) && !!document.querySelector('button[aria-pressed=true] img[alt="睡觉"]')));
  await openAlignment();
  assert.deepEqual(await readAdjustment(), [75, 20, true]);
  await click(editor, '重置对齐');
  await click(editor, '确认对齐');
  assert.equal(await editCanvas(), candidate);
  await openAlignment();
  await adjust(75, 20);
  await click(editor, '确认对齐');
  await until(liveBlue, 'sleep preview after resetting and reapplying');
  assert.deepEqual(fs.readFileSync(aiFile), beforeAlignment);
  await click(editor, '保存修改并同步到桌面');
  await until(() => readRaster().pets[0].poseFiles.sleep !== replaced.poseFiles.sleep, 'alignment committed');
  const alignedPet = readRaster().pets[0];
  assert.deepEqual(alignedPet, { ...replaced, poseFiles: { ...replaced.poseFiles, sleep: alignedPet.poseFiles.sleep } });
  assert.deepEqual(new PetStore(data).petDetails(id, true), { ...reloadedPosePet, poses: alignedDoc.poses });
  assert.deepEqual(store.drafts.open(alignedDraft), alignedDoc);
  store.drafts.delete(alignedDraft);
  assertNoEngine();
  console.log('PASS overlay isolation, bounds, paint undo, replacement rollback, repeat adjustment, restart, eyes and sleep-only commit');

  await click(editor, '造物工坊');
  const afterCommit = fs.readFileSync(aiFile);
  const uneven = await evaluate(editor, () => {
    const frame = (color, x, y, w, h) => {
      const c = document.createElement('canvas');
      c.width = 128;
      c.height = 96;
      const ctx = c.getContext('2d');
      ctx.fillStyle = color;
      ctx.fillRect(x + 2, y, w - 4, h);
      ctx.globalAlpha = 0.5;
      ctx.fillRect(x, y, 2, h);
      ctx.fillRect(x + w - 2, y, 2, h);
      return c.toDataURL();
    };
    return {
      idle: frame('#f59d5c', 40, 14, 48, 68),
      walk: frame('#85ded6', 60, 3, 8, 90),
      sleep: frame('#1342ff', 12, 28, 104, 20),
      happy: frame('#b094fc', 44, 34, 40, 32),
    };
  });
  const unevenDraft = store.drafts.save({ ...doc, target: undefined, style: 'pixel_sprite', output: 'sprite_sheet',
    poses: uneven, selectedPose: 'idle', previewPose: 'idle', source: uneven.idle, work: uneven.idle,
    sprite: { dataUrl: uneven.idle, width: 128, height: 96 } });
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await until(async () => await editCanvas() === uneven.idle, 'uneven set');
  await openAlignment();
  assert.deepEqual(await readAdjustment(), [100, 14, true]);
  assert.ok(await evaluate(editor, () => document.querySelector('.alignment-overlay').innerText.includes('调整前')));
  await adjust(100, 10);
  await click(editor, '确认对齐');
  const corrected = { idle: await editCanvas() };
  for (const [key, label, margin, size, width, height] of [
    ['walk', '行走', 3, 80, 6, 72], ['sleep', '睡觉', 48, 100, 104, 20], ['happy', '互动', 30, 125, 50, 40],
  ]) {
    await selectFrame(label);
    assert.equal(await editCanvas(), uneven[key]);
    await openAlignment();
    assert.deepEqual(await readAdjustment(), [100, margin, true]);
    if (key === 'sleep') {
      // Wait for the compositor as well as the DOM. capturePage can otherwise
      // return the workshop frame from just before showModal().
      const guidePositions = await evaluate(editor, async () => {
        await new Promise(done => requestAnimationFrame(() => requestAnimationFrame(done)));
        const board = document.querySelector('.alignment-board');
        const frame = board.querySelector('canvas').getBoundingClientRect();
        return [...board.querySelectorAll('i')].map(line => {
          const rect = line.getBoundingClientRect();
          return [Math.round((frame.bottom - rect.bottom) * 96 / frame.height),
            Math.round(rect.width) === Math.round(frame.width), getComputedStyle(line).borderTopStyle];
        });
      });
      assert.deepEqual(guidePositions, [[48, true, 'solid'], [10, true, 'dashed']]);
      await shot(editor, 'align-pose');
    }
    await click(editor, '对齐待机脚底');
    if (key === 'walk') {
      assert.deepEqual(await readAdjustment(), [100, 10, true], 'long subject would clip at the top');
    }
    await adjust(size, null);
    assert.deepEqual(await readAdjustment(), [size, 10, false]);
    await click(editor, '确认对齐');
    corrected[key] = await editCanvas();
    const bounds = await paintedBounds();
    assert.deepEqual([bounds.w, bounds.h, bounds.bottom], [width, height, 10]);
    assert.ok(bounds.soft > 0);
  }
  await click(editor, '试看睡觉');
  await click(editor, '更新草稿');
  const correctedDraft = store.drafts.list().find(item => item.id === unevenDraft.id);
  const correctedDoc = store.drafts.open(correctedDraft);
  assert.deepEqual(correctedDoc.poses, corrected);
  assert.equal(correctedDoc.sprite.dataUrl, corrected.idle);
  assert.equal(correctedDoc.separateMain, imageDataUrl);
  assert.deepEqual(correctedDoc.eyes, doc.eyes);
  for (const key of Object.keys(uneven)) assert.equal(correctedDoc.alignments[key].base, uneven[key]);
  await reopenWorkshop();
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await until(liveBlue, 'restored wide sleeping frame');
  assert.equal(await editCanvas(), corrected.happy);
  await click(editor, '还原原图');
  await click(editor, '转卡通桌宠');
  await click(editor, '像素小人');
  for (const [key, label, size] of [['idle', '待机', 100], ['walk', '行走', 80], ['sleep', '睡觉', 100], ['happy', '互动', 125]]) {
    await selectFrame(label);
    assert.equal(await editCanvas(), corrected[key]);
    assert.equal((await paintedBounds()).bottom, 10);
    await openAlignment();
    assert.deepEqual(await readAdjustment(), [size, 10, true]);
    await cancelAlignment();
  }
  store.drafts.delete(correctedDraft);
  await reopenWorkshop();
  assert.deepEqual(fs.readFileSync(aiFile), afterCommit);
  assertNoEngine();
  console.log('PASS four uneven frames, narrow and wide shapes, translucent edges, idle adjustment, saved bases and local style cache');

  // Each shape gets a complete old wardrobe and a different replacement.
  // Use the real file input, disk store, second renderer and explicit save.
  const desktopRemaining = 90000 - (performance.now() - started);
  clearTimeout(timeout);
  timeout = watchdog('offline wardrobe edits', 45000);
  const samples = await evaluate(editor, () => {
    function sample(kind, width, height, w, h, margins, size) {
      const c = document.createElement('canvas');
      c.width = width;
      c.height = height;
      const ctx = c.getContext('2d');
      function frame(index, bottom) {
        ctx.clearRect(0, 0, width, height);
        const x = (width - w) / 2, y = height - bottom - h;
        ctx.fillStyle = ['#f6b557', '#31969a', '#e8813c', '#5b4295', '#357ce8', '#a15522'][index];
        if (kind === 'wide') {
          ctx.beginPath();
          ctx.ellipse(width / 2, y + h / 2, w / 2, h / 2, 0, 0, Math.PI * 2);
          ctx.fill();
        } else if (kind === 'soft') {
          // A faint last row is part of the foot, even at alpha 1/255.
          ctx.globalAlpha = 0.5;
          ctx.fillRect(x, y, w, h - 1);
          ctx.globalAlpha = 1 / 255;
          ctx.fillRect(x, y + h - 1, w, 1);
          ctx.globalAlpha = 1;
          ctx.fillRect(x + 4, y + 4, w - 8, h - 8);
        } else ctx.fillRect(x, y, w, h);
        return c.toDataURL();
      }
      const poses = Object.fromEntries(['idle', 'walk', 'sleep', 'happy'].map((key, i) => [key, frame(i, margins[i])]));
      const replacement = frame(4, 2);
      const main = kind === 'thin' || kind === 'legacy' ? poses.idle : frame(5, margins[0]);
      return { kind, width, height, w, h, margins, size, poses, replacement, main,
        photo: kind === 'legacy' ? undefined : c.toDataURL('image/jpeg', 0.9) };
    }
    return [
      sample('wide', 240, 64, 216, 36, [9, 9, 9, 9], 75),
      sample('thin', 48, 240, 8, 208, [16, 16, 16, 16], 100),
      sample('soft', 96, 96, 64, 64, [12, 12, 12, 12], 100),
      sample('uneven', 128, 96, 60, 44, [14, 3, 48, 30], 125),
      sample('legacy', 80, 80, 44, 44, [8, 8, 8, 8], 100),
    ];
  });
  for (const sample of samples) {
    const { kind, width, height, w, h, margins, size, poses, replacement, main, photo } = sample;
    const paths = { ...data, userData: path.join(tmp, 'poses-' + kind) };
    if (kind === 'legacy') {
      // The native PNG encoder produces different bytes than a canvas export.
      poses.sleep = nativeImage.createFromDataURL(poses.sleep).toDataURL();
    }
    const old = new PetStore({ ...paths, version: '1.6.0' });
    const [pet] = old.loadState().pets;
    const eyes = { ...pet.eyes, enabled: true, centerX: 0.375, centerY: 0.4375 };
    old.patchPet(pet.id, { active: true, width, height, eyes, poses, imageDataUrl: main,
      originalImageDataUrl: photo, customLines: ['test line'], personality: 'proud' });
    old.updateSettings({ lastSeenVersion: currentVersion, reminders: [] });
    const index = path.join(paths.userData, 'anypet-data', 'state.json');
    const read = () => JSON.parse(fs.readFileSync(index, 'utf8'));
    assert.equal(read().savedByVersion, '1.6.0');
    await reopenWorkshop({ paths, offline: true });
    const before = store.petDetails(pet.id, true);
    const initial = fs.readFileSync(index);
    const entry = read().pets[0];
    assert.equal(read().savedByVersion, currentVersion);
    assert.deepEqual(before.poses, poses);
    assert.equal(before.originalImageDataUrl, photo);
    assert.equal(before.imageDataUrl, main);
    await click(editor, '衣柜 (');
    await click(editor, '编辑');
    await until(() => evaluate(editor, () => !!document.querySelector('.pose-actions button:enabled')), kind);
    for (const [label, margin] of [['待机', margins[0]], ['行走', margins[1]], ['互动', margins[3]], ['睡觉', margins[2]]]) {
      await selectFrame(label);
      assert.equal((await paintedBounds()).bottom, margin);
    }
    if (kind === 'legacy') {
      await click(editor, '橡皮擦');
      const canvas = await editCanvas();
      assert.notEqual(canvas, poses.sleep);
      await paintCenter();
      assert.notEqual(await editCanvas(), canvas);
      await click(editor, '撤销');
      assert.equal(await editCanvas(), canvas);
      assert.equal(await evaluate(editor, () => document.querySelector('button img[alt="睡觉"]').src), poses.sleep);
    }
    await click(editor, '替换此姿态');
    const base = await chooseFrame('valid', undefined, replacement);
    await click(editor, '确认替换');
    assert.equal(await editCanvas(), base);
    await openAlignment();
    assert.deepEqual(await readAdjustment(), [100, 2, true]);
    await click(editor, '对齐待机脚底');
    await adjust(size, null);
    assert.deepEqual(await readAdjustment(), [size, margins[0], false]);
    await click(editor, '确认对齐');
    const sleep = await editCanvas();
    const bounds = await paintedBounds();
    assert.deepEqual([bounds.w, bounds.h, bounds.bottom], [w * size / 100, h * size / 100, margins[0]]);
    if (kind === 'soft') assert.equal(bounds.soft, w * (h - 1) - (w - 8) * (h - 8));
    await click(editor, '试看行走');
    await click(editor, '保存草稿');
    await until(() => store.drafts.list().length === 1, kind + ' draft');
    const [saved] = store.drafts.list();
    const draft = store.drafts.open(saved);
    assert.deepEqual(draft.poses, { ...poses, sleep });
    assert.deepEqual(draft.alignments, { sleep: { base, bottom: margins[0], size } });
    assert.equal(draft.originalImageDataUrl, photo);
    assert.deepEqual(draft.eyes, eyes);
    assert.deepEqual(fs.readFileSync(index), initial);
    await reopenWorkshop({ paths, offline: true });
    await click(editor, '草稿箱');
    await click(editor, '继续编辑');
    await until(() => evaluate(editor, () => !!document.querySelector('.pose-actions button:enabled')), kind + ' restart');
    assert.equal(await editCanvas(), sleep);
    assert.deepEqual(await paintedBounds(), bounds);
    await openAlignment();
    assert.deepEqual(await readAdjustment(), [size, margins[0], true]);
    await cancelAlignment();
    await click(editor, '更新草稿');
    await until(() => store.drafts.list()[0].revision !== saved.revision, kind + ' resave');
    assert.deepEqual(store.drafts.open(store.drafts.list()[0]), draft);
    assert.deepEqual(fs.readFileSync(index), initial);
    await click(editor, '保存修改并同步到桌面');
    await until(() => read().pets[0].poseFiles.sleep !== entry.poseFiles.sleep, kind + ' commit');
    const after = read().pets[0];
    assert.deepEqual(after, { ...entry, poseFiles: { ...entry.poseFiles, sleep: after.poseFiles.sleep } });
    assert.deepEqual(new PetStore(paths).petDetails(pet.id, true), { ...before, poses: { ...poses, sleep } });
    assertNoEngine();
    assert.deepEqual(errors, []);
    console.log('PASS offline sleep-only edit, draft, eyes and disk reload', kind, bounds);
  }
  // A single legacy sprite may be the only copy of its transparent padding.
  // Opening it or undoing the last stroke must not implicitly trim it.
  for (const hasPhoto of [false, true]) {
    const paths = { ...data, userData: path.join(tmp, 'single-' + hasPhoto) };
    const old = new PetStore({ ...paths, version: '1.6.0' });
    const [pet] = old.loadState().pets;
    const { main, width, height } = samples.find(s => s.kind === 'soft');
    old.patchPet(pet.id, { active: true, width, height, imageDataUrl: main, poses: undefined,
      originalImageDataUrl: hasPhoto ? main : undefined });
    old.updateSettings({ lastSeenVersion: currentVersion, reminders: [] });
    await reopenWorkshop({ paths, offline: true });
    const before = store.petDetails(pet.id, true);
    await click(editor, '衣柜 (');
    await click(editor, '编辑');
    await until(() => evaluate(editor, () => !!document.querySelector('.draft-bar button:enabled') &&
      document.querySelectorAll('canvas').length === 2), 'old single');
    await click(editor, '保存草稿');
    const current = () => store.drafts.open(store.drafts.list()[0]);
    const sprite = { dataUrl: main, width, height };
    assert.deepEqual([current().sprite.width, current().sprite.height], [width, height], 'preserve single sprite margins');
    assert.deepEqual(current().sprite, sprite);
    await reopenWorkshop({ paths, offline: true });
    await click(editor, '草稿箱');
    await click(editor, '继续编辑');
    await click(editor, '橡皮擦');
    const canvas = await editCanvas();
    await paintCenter();
    assert.notEqual(await editCanvas(), canvas);
    await click(editor, '撤销');
    assert.equal(await editCanvas(), canvas);
    await evaluate(editor, () => {
      const input = document.querySelector('input[type=text]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, '保留留白');
      input.dispatchEvent(new Event('input', { bubbles: true }));
    });
    await click(editor, '更新草稿');
    assert.deepEqual(current().sprite, sprite);
    assert.deepEqual(new PetStore(paths).petDetails(pet.id, true), before);
    await click(editor, '保存修改并同步到桌面');
    await until(() => store.petDetails(pet.id, false).name === '保留留白', 'legacy rename');
    assert.deepEqual(new PetStore(paths).petDetails(pet.id, true), { ...before, name: '保留留白' });
    assertNoEngine();
    console.log('PASS single sprite margins, draft, undo and rename, original present', hasPhoto);
  }
  await reopenWorkshop();
  assert.deepEqual(fs.readFileSync(aiFile), afterCommit);
  clearTimeout(timeout);
  timeout = watchdog('desktop', desktopRemaining);

  const upload = await evaluate(editor, () => {
    const canvas = document.createElement('canvas');
    canvas.width = 180;
    canvas.height = 90;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 180, 90);
    ctx.fillStyle = '#142263';
    ctx.fillRect(20, 15, 130, 62);
    const url = canvas.toDataURL();
    const dt = new DataTransfer();
    dt.items.add(new File([Uint8Array.from(atob(url.split(',')[1]), c => c.charCodeAt(0))], '横向样图.png', { type: 'image/png' }));
    const input = document.querySelector('input[type=file]');
    input.files = dt.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
    return url;
  });
  await click(editor, '纯色秒抠');
  await evaluate(editor, () => {
    const tolerance = document.querySelector('input[min="10"]');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(tolerance, '52');
    tolerance.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(editor, '保存草稿');
  const newDoc = store.drafts.open(store.drafts.list()[0]);
  assert.equal(newDoc.photo, upload);
  assert.ok(!newDoc.target && !newDoc.poses);
  assert.deepEqual(newDoc.sprite.crop, { x: 20, y: 15, width: 130, height: 62 });
  assert.deepEqual([newDoc.tolerance, newDoc.cutout, newDoc.sprite.width, newDoc.sprite.height], [52, 'wand', 130, 62]);
  const invalidDraft = await evaluate(editor, async () => {
    const [item] = (await window.anypet.listDrafts()).value;
    const source = (await window.anypet.openDraft(item)).value;
    source.work = source.work.slice(0, 60);
    return window.anypet.saveDraft(source, item);
  });
  assert.equal(invalidDraft.ok, false);
  assert.match(invalidDraft.error, /图片/);
  await reopenWorkshop();
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await until(() => evaluate(editor, () => document.body.innerText.includes('容差 52')), 'wand tolerance');
  assert.equal(await editCanvas(), newDoc.work);
  await click(editor, '另存草稿');
  assert.equal(store.drafts.list().length, 3);
  assert.deepEqual(store.drafts.open(store.drafts.list()[0]), newDoc);
  await click(editor, '草稿箱');
  await clickDraft(2, 0);
  assert.equal(await evaluate(editor, () => document.activeElement.innerText), '取消');
  await click(editor, '取消');
  assert.equal(await editCanvas(), newDoc.work);
  await clickDraft(0, 1);
  assert.equal(await evaluate(editor, () => document.activeElement.innerText), '取消');
  await click(editor, '取消');
  assert.equal(store.drafts.list().length, 3);
  await clickDraft(0, 1);
  await click(editor, '确认删除');
  assert.equal(store.drafts.list().length, 2);
  assert.deepEqual(store.drafts.open(updatedDraft), doc);
  assert.ok(await evaluate(editor, () => document.querySelector('dialog').innerText.includes('已删除草稿')));
  await click(editor, '返回工坊');
  assert.equal(await editCanvas(), newDoc.work);
  assert.ok(await evaluate(editor, () => document.querySelector('.draft-bar').innerText.includes('保存草稿')));
  const corrupt = store.drafts.save(newDoc);
  const brokenFile = path.join(data.userData, 'anypet-data', 'drafts', corrupt.id + '.draft');
  fs.truncateSync(brokenFile, corrupt.bytes - 1);
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await click(editor, '替换当前画布');
  await until(() => evaluate(editor, () => !!document.querySelector('dialog.drafts [role=alert]')), 'broken draft');
  await click(editor, '返回工坊');
  assert.equal(await editCanvas(), newDoc.work);
  store.drafts.delete(store.drafts.list().find(item => item.id === corrupt.id));
  store.beginRecovery();
  const blockedDraft = await evaluate(editor, () => window.anypet.listDrafts());
  assert.equal(blockedDraft.ok, false);
  store.closeRecovery();
  const orphan = store.drafts.save({ ...doc, style: 'pixel_sprite', target: { id: 'removed-fixture', createdAt: 1 } });
  await click(editor, '草稿箱');
  await clickDraft(0, 0);
  await click(editor, '替换当前画布');
  await until(() => evaluate(editor, () => document.body.innerText.includes('原宠已不可用')), 'missing target');
  assert.ok(!await evaluate(editor, () => document.body.innerText.includes('保存修改并同步')));
  assert.equal(await editCanvas(), doc.work);
  await click(editor, '还原原图');
  await click(editor, '转卡通桌宠');
  assert.ok(await evaluate(editor, () => !!document.querySelector('button[title*="已缓存「像素小人」"]')));
  await click(editor, '像素小人');
  await evaluate(editor, () => document.querySelector('button img[alt="睡觉"]').closest('button').click());
  assert.equal(await editCanvas(), doc.work);
  await applyFrame();
  await click(editor, '还原原图');
  await click(editor, '转卡通桌宠');
  await click(editor, '像素小人');
  await selectFrame('睡觉');
  assert.equal(await editCanvas(), candidate);
  store.drafts.delete(orphan);
  assert.deepEqual(fs.readFileSync(aiFile), afterCommit);
  assertNoEngine();
  console.log('PASS offline upload, crop, tolerance, copies, confirmation, delete, missing target and no draft-only writes to wardrobe');
  await click(editor, '衣柜 (');
  const paused = await frames(editor);
  await click(editor, '编辑');
  await until(async () => (await frames(editor)).raf > paused.raf + 4, 'preview resumes');
  assertNoEngine();
  await click(editor, '橡皮擦');
  const frameBefore = await editCanvas();
  await paintCenter();
  const frameAfter = await editCanvas();
  assert.ok(frameBefore !== frameAfter);
  await evaluate(editor, () => {
    const local = window.fetch.bind(window);
    window.modelAttempts = 0;
    window.fetch = async (url, options) => {
      if (new URL(url).protocol === 'file:') return local(url, options);
      window.modelAttempts++;
      throw new TypeError('offline fixture');
    };
  });
  await click(editor, 'AI 智能抠图');
  await until(() => evaluate(editor, () => document.body.innerText.includes('已保留当前编辑')), 'offline fallback');
  assert.ok(aiChunks.some(file => requested.has(file)));
  assert.equal(await evaluate(editor, () => window.modelAttempts), 1);
  assert.ok(await evaluate(editor, () => !!document.querySelector('button img[alt="睡觉"]')));
  assert.ok(await editCanvas() === frameAfter);
  await click(editor, '撤销');
  assert.ok(await editCanvas() === frameBefore);
  await click(editor, '纯色秒抠');
  assert.ok(await evaluate(editor, () => document.body.innerText.includes('容差')));
  assert.equal(cartoonRequests, 0);
  assert.deepEqual(external, []);
  assert.deepEqual(errors, []);
  console.log('PASS lazy AI engine, offline fallback, preview pause and restart');
  studioWin.destroy();

  // Use the real preload, main-process scheduler, stage frames and toy callback.
  // Only these isolated test clocks move. No OS time or real wardrobe changes.
  const invitationPaths = { ...data, userData: path.join(tmp, 'invitation') };
  const actualNow = Date.now;
  let wall = new Date(2026, 2, 2, 15).getTime(), uptime = 0;
  const restart = () => new PetStore(invitationPaths, undefined, () => uptime);
  const visible = web => evaluate(web, () => {
    const el = document.querySelector('[data-invitation]');
    return el && getComputedStyle(el).visibility === 'visible' ? el.innerText : '';
  });
  const complete = (id, action) => {
    const count = (store.loadState().pets.find(p => p.id === id).progress?.counts[action] ?? 0) + 1;
    wall++;
    assert.ok(store.recordReaction(id, { mood: 'happy', completion: { action, count } }));
  };
  const setWall = web => web.executeJavaScript('window.wall=' + wall + '; Date.now=()=>window.wall; void 0');
  const nextDay = async (web, day, action, expected) => {
    complete(cat.id, action);
    wall = new Date(2026, 2, day, 9).getTime();
    await setWall(web);
    broadcast();
    await until(async () => (await visible(web)).includes(expected), expected);
  };
  let ignore = true;
  const capture = (event, value) => { if (event.sender === stageWin.webContents) ignore = value; };
  ipcMain.on('stage:set-ignore-mouse', capture);
  Date.now = () => wall;
  try {
    store = restart();
    store.updateSettings({ reminders: [], movementMode: 'ground', soundEnabled: false,
      autonomousEnabled: false, petInteractionsEnabled: false });
    for (const p of [cat, other]) {
      store.patchPet(p.id, { active: true, personality: 'curious', liveliness: 'calm' });
      store.setMemoryOptions(p.id, { recording: true, invitations: true });
    }
    complete(other.id, 'box');
    for (let i = 0; i < 3; i++) complete(cat.id, 'ball');
    wall = new Date(2026, 2, 3, 9).getTime();
    uptime = 89_000;
    let web = await open('stage');
    await setWall(web);
    await evaluate(web, () => { Math.random = () => 0.96; });
    broadcast(store.updateSettings({ autonomousEnabled: true }));
    await delay(1400);
    assert.equal(await visible(web), '');
    assert.deepEqual(await evaluate(web, () => window.anypet.requestInvitation(['starter-orange-cat'])), { retryMs: 1000 });
    uptime = 90_000;
    broadcast();
    await until(async () => (await visible(web)).includes('昨天我接住了 3 个球'), 'most recent pet after 90s');
    assert.deepEqual(await evaluate(web, () => {
      const el = document.querySelector('[data-invitation]'), rect = el.getBoundingClientRect();
      const buttons = [...el.querySelectorAll('button')];
      const hit = (x, y) => document.elementFromPoint(x, y);
      const inside = rect.top >= 0 && rect.left >= 0 && rect.right <= innerWidth && rect.bottom <= innerHeight;
      const textPassesThrough = !el.contains(hit(rect.x + 28, rect.y + 15));
      const targets = buttons.map(button => {
        const box = button.getBoundingClientRect();
        const x = box.x + box.width / 2, y = box.y + box.height / 2;
        hit(x, y).dispatchEvent(new MouseEvent('mousemove', { clientX: x, clientY: y, bubbles: true }));
        return hit(x, y) === button && box.height >= 32 ? button.innerText : '';
      });
      return { inside, textPassesThrough, targets };
    }), { inside: true, textPassesThrough: true, targets: ['再来一球', '先不了'] });
    await until(() => !ignore, 'button captures pointer');
    await shot(web, 'invitation');
    await click(web, '先不了');
    await until(() => ignore, 'refusal releases pointer');
    assert.equal(await visible(web), '');
    broadcast(store.stowAllPets());
    broadcast(store.restoreStowedPets());
    broadcast(store.patchPet(cat.id, { active: false }).state);
    assert.equal(await evaluate(web, () => window.anypet.requestInvitation(['starter-cozy-mug'])), null);
    stageWin.destroy();
    store.flushProgress();
    store = restart();
    uptime += 90_000;
    store.patchPet(cat.id, { active: true });
    store.updateSettings({ autonomousEnabled: false });
    web = await open('stage');
    await setWall(web);
    await evaluate(web, () => { Math.random = () => 0.96; });
    broadcast(store.updateSettings({ autonomousEnabled: true }));
    await delay(1450);
    assert.equal(await visible(web), '');
    assert.equal(store.getMemory(cat.id).days.length, 1);
    assert.equal(await evaluate(web, () => window.anypet.requestInvitation(['starter-orange-cat', 'starter-cozy-mug'])), null);
    console.log('PASS invitation wait, hit regions, refusal, stow, switch and restart');

    await nextDay(web, 4, 'box', '再玩纸箱');
    web.send('stage:bubble', { petId: other.id, tone: 'reminder', text: '跨宠优先提醒' });
    await until(() => evaluate(web, () => document.body.innerText.includes('跨宠优先提醒')), 'reminder preempts offer');
    assert.equal(await visible(web), '');
    await evaluate(web, () => [...document.querySelectorAll('[data-pet-bubble]')]
      .find(el => el.innerText.includes('跨宠优先提醒')).click());
    broadcast();
    assert.equal(await evaluate(web, () => window.anypet.requestInvitation(['starter-orange-cat'])), null);
    await nextDay(web, 5, 'food', '再喂一次');
    wall += 8000;
    await setWall(web);
    await until(async () => !await visible(web), '8 second expiry');
    assert.equal(await evaluate(web, () => window.anypet.requestInvitation(['starter-orange-cat'])), null);
    await nextDay(web, 6, 'food', '再喂一次');
    store.setMemoryOptions(cat.id, { invitations: false });
    await until(async () => !await visible(web), 'immediate opt-out withdrawal without state broadcast');
    store.setMemoryOptions(cat.id, { invitations: true });
    console.log('PASS cross-pet reminder priority, no re-prompt, timeout and opt-out');

    // Reload after seeding games so the stage starts with the real lifetime counters.
    stageWin.destroy();
    complete(cat.id, 'ball');
    store.flushProgress();
    wall = new Date(2026, 2, 7, 9).getTime();
    store.updateSettings({ autonomousEnabled: false });
    web = await open('stage');
    await setWall(web);
    broadcast(store.updateSettings({ autonomousEnabled: true }));
    await until(async () => (await visible(web)).includes('再来一球'), 'clickable ball invitation');
    const count = () => store.loadState().pets.find(p => p.id === cat.id).progress.counts.ball;
    assert.equal(count(), 4);
    await evaluate(web, () => {
      const button = document.querySelector('[data-invitation] button');
      button.click();
      button.click();
    });
    await until(async () => !await visible(web), 'answer dismissed');
    assert.equal(count(), 4, 'placing a ball is not a catch');
    await until(() => count() === 5, 'invitation started an actual catch');
    await delay(350);
    assert.equal(count(), 5);
    const today = restart().getMemory(cat.id).days[0];
    assert.equal(today.day, '2026-03-07');
    assert.equal(today.counts.ball, 1);
    assert.deepEqual(errors, []);
    console.log('PASS double acceptance starts one real ball game, one persisted completion');

    stageWin.destroy();
    store.flushProgress();
    wall = new Date(2026, 2, 2, 15).getTime();
    uptime = 0;
    const archivePaths = { ...data, userData: path.join(tmp, 'profile') };
    const archiveDir = path.join(archivePaths.userData, 'anypet-data');
    const reopen = () => new PetStore(archivePaths, undefined, () => uptime);
    store = reopen();
    store.loadState();
    store.updateSettings({ lastSeenVersion: currentVersion, reminders: [], movementMode: 'ground',
      soundEnabled: false, petInteractionsEnabled: false, autonomousEnabled: false });
    store.patchPet(cat.id, { active: true, personality: 'proud', originalImageDataUrl });
    store.saveProgress(cat.id, { points: 100 });
    store.flushProgress();
    store.patchPet(other.id, { active: true });
    store.setMemoryOptions(other.id, { recording: true });
    complete(other.id, 'box');
    const profile = await open('studio');
    await setWall(profile);
    studioWin.setSize(920, 640);
    await click(profile, '衣柜 (');
    await evaluate(profile, () => {
      const opener = [...document.querySelectorAll('button')].find(button => button.innerText.includes('性格与档案'));
      opener.focus();
      opener.click();
    });
    const panel = () => evaluate(profile, () => document.querySelector('.memory-panel')?.innerText || '');
    const switches = () => evaluate(profile, () => [...document.querySelectorAll('.memory-controls input')]
      .map(el => [el.checked, el.disabled]));
    const toggle = async index => {
      await profile.executeJavaScript(`(() => {
        const input = document.querySelectorAll('.memory-controls input')[${index}];
        input.focus();
        input.click();
      })()`);
      await until(() => evaluate(profile, () => !document.querySelector('.memory-panel [aria-disabled=true]:not(:disabled)')),
        'profile change committed');
      assert.ok(await evaluate(profile, () => document.activeElement.matches('.memory-controls input')));
    };
    await until(async () => (await switches()).length === 2, 'profile controls');
    assert.deepEqual(await switches(), [[false, false], [false, true]]);
    assert.ok(await evaluate(profile, () => document.querySelector('dialog[open]').contains(document.activeElement)));
    await toggle(0);
    assert.deepEqual(await switches(), [[true, false], [false, false]]);
    // Reading through another PetStore can itself rotate or normalize files.
    // Keep one writer until the actual restart.
    const readArchive = () => JSON.parse(fs.readFileSync(path.join(archiveDir, 'memory.json'), 'utf8')).pets;
    assert.equal(readArchive()[cat.id].recording, true, 'setting is immediate even without saving traits');
    complete(cat.id, 'food');
    for (let i = 0; i < 3; i++) complete(cat.id, 'ball');
    broadcast();
    await until(async () => (await panel()).includes('接球 3 次'), 'active profile refreshed');
    assert.ok(!(await panel()).includes('最近最常玩'));
    wall = new Date(2026, 2, 3, 9).getTime();
    await setWall(profile);
    await until(async () => (await panel()).includes('昨天'), 'midnight relabel without closing');
    complete(cat.id, 'box');
    broadcast();
    await until(async () => (await panel()).includes('第一次躲进纸箱'), 'first box');
    assert.deepEqual(await evaluate(profile, () => [...document.querySelectorAll('[aria-label="最近的回忆"] li')]
      .map(el => el.textContent)), ['今天第一次躲进纸箱', '昨天接球 3 次']);
    await verifyLayout(profile, 'dialog[open]');
    await shot(profile, 'memory');
    broadcast(store.updateSettings({ language: 'en-US' }));
    await until(async () => (await panel()).includes('First time in the box'), 'English profile');
    assert.deepEqual(await evaluate(profile, () => [...document.querySelectorAll('[aria-label="Recent memories"] li')]
      .map(el => [...el.children].map(child => child.textContent))),
      [['Today', 'First time in the box'], ['Yesterday', 'Catch × 3']]);
    await verifyLayout(profile, 'dialog[open]');
    await delay(150);
    await shot(profile, 'memory-en');
    broadcast(store.updateSettings({ language: 'zh-CN' }));
    await until(async () => (await panel()).includes('第一次躲进纸箱'), 'restore Chinese profile');
    await click(profile, '展开近七天');
    assert.deepEqual(await evaluate(profile, () => {
      const list = document.querySelector('[aria-label="七日互动"]');
      const section = list.closest('section');
      return [list.children.length, list.querySelectorAll('small').length,
        document.querySelector('[aria-label="里程碑"]').children.length,
        document.querySelector('[aria-controls="memory-history"]').ariaExpanded,
        section.scrollWidth <= section.clientWidth, section.scrollHeight > section.clientHeight];
    }), [7, 5, 3, 'true', true, true]);
    assert.match(await panel(), /躲进纸箱 1 次/);
    assert.ok(await evaluate(profile, () => {
      const targets = [...document.querySelectorAll('.memory-panel > div > button, .memory-controls label')];
      return targets.length >= 6 && targets.every(el => {
        el.scrollIntoView({ block: 'center' });
        const r = el.getBoundingClientRect();
        return r.height >= 32 && el.contains(document.elementFromPoint(r.x + r.width / 2, r.y + r.height / 2));
      });
    }));
    await shot(profile, 'week');
    await click(profile, '收起');
    console.log('PASS minimum studio size, independent switches, two dated facts, midnight, seven days and milestones');

    web = await open('stage');
    await setWall(web);
    await evaluate(web, () => { Math.random = () => 0.96; });
    uptime = 90_000;
    broadcast(store.updateSettings({ autonomousEnabled: true }));
    await delay(1500);
    assert.equal(await visible(web), '');
    await toggle(1);
    await until(async () => (await visible(web)).includes('接住了 3 个球'), 'opt-in refreshes stage eligibility');
    const otherReplay = () => profile.executeJavaScript(
      'window.anypet.replayToy(' + JSON.stringify(other.id) + ', "box")');
    const otherBefore = store.getMemory(other.id);
    assert.equal(await otherReplay(), 'busy', 'a second pet cannot take the slot during an invitation');
    assert.match(await visible(web), /接住了 3 个球/);
    await toggle(1);
    await until(async () => !await visible(web), 'profile invitation switch withdraws active offer');
    assert.deepEqual(await switches(), [[true, false], [false, false]]);
    await toggle(1);
    await toggle(0);
    assert.deepEqual(await switches(), [[false, false], [false, true]]);
    assert.equal((await panel()).includes('接球 3 次'), true);
    broadcast(store.updateSettings({ autonomousEnabled: false, bubblesEnabled: false }));
    const replayFromProfile = async toy => {
      await profile.executeJavaScript(`(() => {
        const button = document.querySelector('[aria-label="再玩一次 · ${toy}"]');
        button.focus();
        button.click();
      })()`);
      await until(() => evaluate(profile, () => !!document.querySelector('.memory-panel [role=alert]') ||
        !!document.querySelector('.memory-panel [role=status]')?.textContent), 'manual play answer');
      return panel();
    };
    const escapeToy = () => evaluate(web, () => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
    const archived = store.getMemory(cat.id);
    assert.match(await replayFromProfile('小零食'), /已放上桌面/);
    assert.equal(store.petDetails(cat.id, false).progress.counts.food, 1);
    await until(() => store.petDetails(cat.id, false).progress.counts.food === 2, 'manual food while recording disabled');
    assert.deepEqual(store.getMemory(cat.id), archived, 'off still grows but does not record');
    await toggle(0);
    assert.deepEqual(await switches(), [[true, false], [false, false]]);
    await delay(1050);
    await evaluate(web, () => { window.wall += 3000; });
    assert.match(await replayFromProfile('弹力球'), /过期/);
    await setWall(web);
    assert.match(await replayFromProfile('纸箱'), /已放上桌面/);
    assert.equal(await otherReplay(), 'occupied', 'other pet cannot replace the active toy');
    assert.match(await replayFromProfile('弹力球'), /已有玩具/);
    await escapeToy();
    await delay(400);
    assert.deepEqual(store.getMemory(other.id), otherBefore);
    assert.equal(store.petDetails(cat.id, false).progress.counts.box, 1);
    assert.equal(store.getMemory(cat.id).days[0].counts.box, 1);
    assert.equal(await otherReplay(), 'started', 'Escape released the shared toy slot');
    await escapeToy();
    await delay(400);
    assert.deepEqual(store.getMemory(other.id), otherBefore);
    assert.equal(store.petDetails(other.id, false).progress.counts.box, 1);
    console.log('PASS cross-pet invitation and toy conflicts, Escape releases the slot without scoring either pet');
    // A reminder also makes its recipient hop. Exercise that independently
    // after the slot test so the second pet is idle when it claims the box.
    web.send('stage:bubble', { petId: other.id, tone: 'reminder', text: '回忆测试提醒' });
    await until(() => evaluate(web, () => document.body.innerText.includes('回忆测试提醒')), 'reminder before replay');
    assert.match(await replayFromProfile('弹力球'), /正在忙/);
    await evaluate(web, () => document.querySelector('[data-pet-bubble]').click());
    assert.match(await replayFromProfile('弹力球'), /已放上桌面/);
    assert.equal(count(), 3);
    await until(() => count() === 4, 'profile play reached actual ball completion', 100);
    await until(async () => (await panel()).includes('最近最常玩弹力球'), 'two-day preference after play');
    assert.equal(store.petDetails(cat.id, false).progress.points, 100);
    assert.equal(store.getMemory(cat.id).days[0].counts.ball, 1);
    assert.equal(store.getMemory(cat.id).invitations, false);
    broadcast(store.updateSettings({ lockedClickThrough: true }));
    assert.match(await replayFromProfile('弹力球'), /关闭防误触/);
    broadcast(store.patchPet(cat.id, { active: false }).state);
    await until(() => evaluate(profile, async () => !(await window.anypet.getStudioState()).pets[0].active), 'stowed');
    assert.match(await replayFromProfile('弹力球'), /放上桌面/);
    assert.equal(count(), 4);
    console.log('PASS profile withdrawal, replay with consent off, expiry, reminder, toy conflict, cancel, max level and stow');

    stageWin.destroy();
    store.flushProgress();
    const beforeClear = structuredClone(store.petDetails(cat.id, true));
    const otherMemory = store.getMemory(other.id);
    const beforeMemory = store.getMemory(cat.id);
    const snapshots = () => fs.readdirSync(archiveDir).filter(name => /^previous-.*\.json$/.test(name))
      .map(name => JSON.parse(fs.readFileSync(path.join(archiveDir, name), 'utf8')));
    assert.equal(snapshots().length, 2);
    assert.ok(snapshots().every(s => s.memory.pets[cat.id].days.length > 0));
    const openClear = () => evaluate(profile, () => {
      const erase = document.querySelector('.memory-controls button');
      erase.focus();
      erase.click();
      const dialog = document.querySelector('.memory-confirm[open]');
      return dialog.contains(document.activeElement) && document.activeElement.innerText === '取消' &&
        ['本机恢复快照', '自行复制', '隔离', '累计次数', '原照'].every(t => dialog.innerText.includes(t));
    });
    assert.ok(await openClear());
    await verifyLayout(profile, '.memory-confirm[open]');
    await shot(profile, 'clear-memory');
    await evaluate(profile, () => document.activeElement.click());
    assert.ok(await evaluate(profile, () => document.activeElement.matches('.memory-controls .memory-clear')));
    assert.deepEqual(readArchive()[cat.id], beforeMemory);
    assert.ok(await openClear());
    await evaluate(profile, () => {
      const dialog = document.querySelector('.memory-confirm[open]');
      // Exercise the native Escape cancel path without sending OS key events.
      if (dialog.dispatchEvent(new Event('cancel', { cancelable: true }))) dialog.close();
    });
    assert.ok(await evaluate(profile, () => document.querySelectorAll('dialog[open]').length === 1 &&
      document.activeElement.matches('.memory-controls .memory-clear')));
    assert.deepEqual(readArchive()[cat.id], beforeMemory);
    assert.ok(await openClear());
    await click(profile, '确认清除');
    await until(async () => (await panel()).includes('已清除这只宠物'), 'confirmed profile erasure');
    assert.equal(await evaluate(profile, () => document.querySelectorAll('dialog[open]').length), 1);
    assert.deepEqual(store.getMemory(cat.id), { recording: true, invitations: false, days: [], milestones: [] });
    assert.deepEqual(store.petDetails(cat.id, true), beforeClear);
    assert.deepEqual(readArchive()[other.id], otherMemory);
    assert.equal(snapshots().length, 2);
    for (const snapshot of snapshots()) {
      assert.equal(Object.hasOwn(snapshot.memory.pets, cat.id), false);
      assert.deepEqual(snapshot.memory.pets[other.id], otherMemory);
    }
    await evaluate(profile, () => document.querySelector('dialog[open] > footer button').click());
    await until(() => evaluate(profile, () => !document.querySelector('dialog[open]') &&
      document.activeElement.innerText.includes('性格与档案') && document.activeElement.tagName === 'BUTTON'),
      'closing profile returns focus to wardrobe');
    studioWin.destroy();
    const restoreId = store.beginRecovery().snapshots[0].id;
    store.recover('restore', restoreId);
    assert.deepEqual(reopen().getMemory(cat.id).days, []);
    assert.deepEqual(reopen().getMemory(cat.id).milestones, []);
    assert.deepEqual(reopen().getMemory(other.id), otherMemory);
    assert.deepEqual(errors, []);
    console.log('PASS focused cancel, per-pet erasure and local restore without bringing back history');
  } finally {
    Date.now = actualNow;
    ipcMain.removeListener('stage:set-ignore-mouse', capture);
    if (!stageWin.isDestroyed()) stageWin.destroy();
  }

  // New profile and hidden production renderer. Native window sizes are DIP.
  const screenPaths = { ...data, userData: path.join(tmp, 'screen') };
  store = new PetStore(screenPaths);
  store.updateSettings({ reminders: [], movementMode: 'roam', soundEnabled: false,
    autonomousEnabled: false, petInteractionsEnabled: false });
  const dir = store.recoveryDirectory;
  layout = new StageLayout(dir);
  layout.select(52, true);
  const coords = [{ id: cat.id, x: 0.25, y: 0.5 }, { id: other.id, x: 0.75, y: 0.5 }];
  assert.ok(layout.remember(store.loadState().pets, coords));
  const disk = () => JSON.parse(fs.readFileSync(path.join(dir, 'stage-layout.json'))).positions;
  const wardrobe = fs.readFileSync(path.join(dir, 'state.json'));
  const openStage = async () => {
    const web = await open('stage');
    await evaluate(web, () => {
      Math.random = () => 0.96;
      window.atPet = (x, y) => {
        const c = document.querySelector('canvas');
        return !!c && c.getContext('2d').getImageData(
          x * c.width / c.clientWidth, y * c.height / c.clientHeight, 1, 1).data[3] > 120;
      };
      window.mouse = (type, x, y, button = 0) => document.querySelector('canvas').dispatchEvent(
        new MouseEvent(type, { clientX: x, clientY: y, button, bubbles: true }));
    });
    return web;
  };
  ipcMain.on('stage:set-ignore-mouse', capture);
  try {
    let web = await openStage();
    await until(() => evaluate(web, () => atPet(270, 310) && atPet(810, 310)), 'restored pair');
    // Fractional desktop scaling can round the requested native bounds by
    // one or two DIP. The renderer must use its actual CSS viewport.
    stageWin.setBounds({ x: 0, y: 0, width: 800, height: 600 });
    await until(() => evaluate(web, () => Math.abs(innerWidth - 800) <= 2 && Math.abs(innerHeight - 600) <= 2 &&
      atPet(innerWidth / 4, innerHeight / 2 - 60) && atPet(innerWidth * 0.75, innerHeight / 2 - 60)),
      'native stage resize with proportional layout');
    const [width, height] = await evaluate(web, () => [innerWidth, innerHeight]);
    // Simulate a new backing scale without changing OS display configuration.
    await evaluate(web, () => { Object.defineProperty(window, 'devicePixelRatio', { value: 1.5 }); });
    web.send('stage:relocated');
    await until(() => evaluate(web, () => document.querySelector('canvas').width === Math.floor(innerWidth * 1.5) &&
      document.querySelector('canvas').height === Math.floor(innerHeight * 1.5) &&
      atPet(200, 240) && atPet(600, 240)), '150% backing store');
    await evaluate(web, () => { mouse('mousedown', 200, 240); mouse('mousemove', 420, 450); });
    await until(() => !ignore, 'drag captures mouse');
    await delay(160);
    await evaluate(web, () => { mouse('mouseup', 420, 450); });
    await until(() => Math.abs(disk()[0].x - (0.25 + 220 / width)) < 1e-8 &&
      Math.abs(disk()[0].y - (0.5 + 210 / height)) < 1e-8, 'drag saved in local units');
    assert.deepEqual(disk()[1], coords[1]);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'state.json')), wardrobe, 'placement leaves wardrobe untouched');
    stageWin.destroy();
    store = new PetStore(screenPaths);
    store.loadState();
    layout = new StageLayout(dir);
    web = await openStage();
    await until(() => evaluate(web, () => atPet(567, 569) && atPet(810, 310)), 'drag restored on larger screen');
    broadcast(store.stowAllPets());
    await delay(100);
    web.send('stage:relocated');
    broadcast(store.restoreStowedPets().state);
    web.send('stage:spawn-impulse', cat.id);
    web.send('stage:spawn-impulse', other.id);
    await until(() => evaluate(web, () => atPet(567, 569) && atPet(810, 310)), 'stow restore retains saved placement');
    await evaluate(web, () => { mouse('mousedown', 567, 569, 2); });
    await until(() => evaluate(web, () => !!document.querySelector('[data-pet-menu]')), 'menu on moved pet');
    web.send('stage:relocated');
    await until(async () => ignore && await evaluate(web, () => !document.querySelector('[data-pet-menu]')),
      'same-size move closes menu and releases capture');
    await evaluate(web, () => { mouse('mousedown', 567, 569); });
    await until(() => !ignore, 'drag before recall');
    web.send('stage:summon');
    await until(() => ignore && disk().every(p => p.y === 0.54), 'summon cancels drag and centers pair');
    await evaluate(web, () => { mouse('mouseup', 567, 569); });
    const viewport = await evaluate(web, () => innerWidth);
    assert.deepEqual(disk().map(p => Math.round((p.x - 0.5) * viewport)), [-65, 65]);
    await until(() => evaluate(web, () => atPet(475, 340) && atPet(605, 340)), 'pair rendered at center');
    assert.equal(store.loadState().pets[0].progress?.counts.poke ?? 0, 0);
    assert.deepEqual(errors, []);
    console.log('PASS real stage resize, simulated 150% DPR, drag persistence, stow, menu release and recall');

    // The transparent window stays full size. Only the simulated world moves.
    broadcast(store.patchPet(other.id, { active: false }).state);
    web.send('stage:summon');
    await until(() => evaluate(web, () => atPet(innerWidth / 2, innerHeight * 0.54 - 60)), 'one centered pet');
    const originalWardrobe = fs.readFileSync(path.join(dir, 'state.json'));
    const areaOnDisk = () => JSON.parse(fs.readFileSync(path.join(dir, 'stage-layout.json'))).area;
    const editing = () => evaluate(web, () => !!document.querySelector('[data-area-sheet]'));
    const draw = async (ax, ay, bx, by) => {
      web.sendInputEvent({ type: 'mouseDown', button: 'left', x: ax, y: ay, clickCount: 1 });
      web.sendInputEvent({ type: 'mouseMove', modifiers: ['leftButtonDown'], x: bx, y: by });
      web.sendInputEvent({ type: 'mouseUp', button: 'left', x: bx, y: by, clickCount: 1 });
      await delay(100);
    };
    const insideBox = (left, top, right, bottom) => web.executeJavaScript(`(() => {
      const c = document.querySelector('canvas');
      const pixels = c.getContext('2d').getImageData(0, 0, c.width, c.height).data;
      const xs = c.width / innerWidth, ys = c.height / innerHeight;
      let visible = false;
      for (let y = 0; y < c.height; y++) for (let x = 0; x < c.width; x++) {
        if (pixels[(y * c.width + x) * 4 + 3] === 0) continue;
        if (x < ${left} * xs - 2 || x > ${right} * xs + 2 ||
            y < ${top} * ys - 2 || y > ${bottom} * ys + 2) return false;
        visible = true;
      }
      return visible;
    })()`);
    await evaluate(web, () => { mouse('mousedown', innerWidth / 2, innerHeight * 0.54 - 60, 2); });
    await click(web, '自定义画框');
    await until(async () => !ignore && await editing(), 'editor captures the whole workspace');
    await draw(120, 212, 140, 250);
    assert.equal(await evaluate(web, () => document.querySelector('.area-apply').disabled &&
      document.body.innerText.includes('请扩大到至少')), true);
    assert.equal(areaOnDisk(), undefined);
    await evaluate(web, () => { window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })); });
    await until(async () => ignore && !await editing(), 'Esc releases capture and cancels without saving');
    web.send('stage:draw-area');
    await until(editing, 'draw from tray');
    await click(web, '工具栏移到底部');
    const [vw, vh] = await evaluate(web, () => [innerWidth, innerHeight]);
    await draw(vw - 2, 320, vw - 502, 0);
    await click(web, '应用区域');
    const preferred = { mode: 'custom', left: (vw - 502) / vw, top: 0, right: (vw - 2) / vw, bottom: 320 / vh };
    await until(() => ignore && areaOnDisk()?.mode === 'custom', 'apply reversed selection');
    assert.deepEqual(areaOnDisk(), preferred);
    await until(() => evaluate(web, () => atPet(innerWidth - 252, 110)), 'local foot converted to viewport');
    assert.ok(await insideBox(vw - 502, 0, vw - 2, 320));
    await evaluate(web, () => {
      mouse('mousedown', innerWidth - 252, 110);
      mouse('mousemove', innerWidth + 220, -150);
      mouse('mouseup', innerWidth + 220, -150);
    });
    const petWidth = 180 * 1.45 * cat.scale;
    await until(() => ignore && Math.abs(disk()[0].x - (500 - petWidth / 2 - 8) / 500) < 1e-6 &&
      Math.abs(disk()[0].y - (petWidth + 24) / 320) < 1e-6, 'outside drop clamps to nearest local corner');
    assert.equal(store.loadState().pets[0].progress?.counts.throw ?? 0, 0);
    assert.deepEqual(fs.readFileSync(path.join(dir, 'state.json')), originalWardrobe);
    await until(() => evaluate(web, () => atPet(innerWidth - 83, 110)), 'edge pet on canvas');
    await evaluate(web, () => { mouse('mousedown', innerWidth - 83, 110, 2); });
    await until(() => evaluate(web, () => !!document.querySelector('[data-pet-menu]')), 'edge menu');
    await verifyLayout(web, '[data-pet-menu]');
    assert.equal(await evaluate(web, () => document.querySelector('.area-options [aria-pressed=true]').innerText), '自定义画框');
    await click(web, '弹力球');
    await until(() => store.loadState().pets[0].progress?.counts.ball === 1, 'custom area chase', 100);
    assert.ok(await insideBox(vw - 502, 0, vw - 2, 320));
    stageWin.destroy();
    layout = new StageLayout(dir);
    web = await openStage();
    await until(() => evaluate(web, () => atPet(innerWidth - 83, 110)), 'corner restored after reboot');
    for (const tone of ['normal', 'reminder']) {
      web.send('stage:bubble', { petId: cat.id, tone, text: '右上角多行可见性测试'.repeat(12) });
      await until(() => evaluate(web, () => {
        const bubble = document.querySelector('[data-pet-bubble]');
        if (!bubble || bubble.style.opacity !== '1') return false;
        const r = bubble.getBoundingClientRect();
        return r.height > 80 && r.left >= 0 && r.top >= 0 && r.right <= innerWidth && r.bottom <= innerHeight &&
          bubble.dataset.below === 'true' && bubble.scrollWidth <= bubble.clientWidth;
      }), tone + ' multiline bubble entirely visible below pet');
      await evaluate(web, () => document.querySelector('[data-pet-bubble]').click());
    }
    stageWin.setBounds({ x: 0, y: 0, width: 720, height: 480 });
    await until(() => evaluate(web, () => Math.abs(innerWidth - 720) <= 2 && atPet(innerWidth - 83, 110)),
      'smaller screen retains proportional custom box and edge clearance');
    web.send('stage:summon');
    await until(() => disk()[0].x === 0.5, 'summon inside custom box');
    const [sw, sh] = await evaluate(web, () => [innerWidth, innerHeight]);
    await until(() => insideBox(Math.round(preferred.left * sw), 0,
      Math.round(preferred.right * sw), Math.round(preferred.bottom * sh)), 'scaled selection');
    broadcast(store.patchPet(cat.id, { scale: 1.25 }).state);
    await until(() => evaluate(web, () => document.body.innerText.includes('已临时扩大')), 'warn about enlarged pet');
    assert.deepEqual(areaOnDisk(), preferred);
    broadcast(store.patchPet(cat.id, { scale: cat.scale }).state);
    web.send('stage:draw-area');
    await until(editing, 'reopen editor');
    await draw(40, 130, 40, 130);
    await until(() => evaluate(web, () => document.body.innerText.includes('再点一下对角')), 'first corner');
    await draw(510, 430, 510, 430);
    await click(web, '应用区域');
    await until(() => areaOnDisk()?.left === 40 / sw, 'two-click alternative');
    const second = areaOnDisk();
    assert.deepEqual(second, { mode: 'custom', left: 40 / sw, top: 130 / sh, right: 510 / sw, bottom: 430 / sh });
    broadcast(store.updateSettings({ movementMode: 'ground' }));
    await until(() => evaluate(web, () => atPet(275, 370)), 'ground mode lands on selected lower edge');
    assert.ok(await insideBox(40, 130, 510, 430));
    // Switching modes changes the visible feet, but the previous saved
    // placement can still be a roaming height. Relocation persists the
    // ground position. Establish that baseline before checking that focus
    // and a late Windows resize never save the temporary corner instead.
    const roaming = disk();
    web.send('stage:relocated');
    await until(() => disk()[0].y === 1, 'persist ground placement before focus');
    const beforeCorner = disk();
    assert.deepEqual(beforeCorner, [{ ...roaming[0], x: 0.5, y: 1 }, roaming[1]]);
    const beforeSession = fs.readFileSync(path.join(dir, 'state.json'));
    const beforeMessages = messages.length;
    await evaluate(web, () => { mouse('mousedown', 275, 370, 2); });
    await click(web, '自定义');
    await verifyLayout(web, '[data-pet-menu]');
    const editMinutes = async n => web.executeJavaScript(`(() => {
      const field = document.querySelector('.pet-focus input[type=number]');
      Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(field, '${n}');
      field.dispatchEvent(new Event('input', { bubbles: true }));
    })()`);
    assert.ok(await evaluate(web, () => document.activeElement.matches('.pet-focus input[type=number]')));
    await editMinutes(0);
    assert.ok(await evaluate(web, () => document.querySelector('.pet-focus [type=submit]').disabled &&
      document.querySelector('.pet-focus [aria-invalid=true]') !== null));
    await editMinutes(7);
    await evaluate(web, () => { document.querySelector('.pet-focus input[type=checkbox]').click(); });
    await click(web, '开始专注');
    assert.deepEqual(bridge.focus, { endsAt: scheduleWall + 7 * 60_000, muted: true });
    await until(async () => ignore && await evaluate(web, () => atPet(427, 365) && !atPet(275, 370) &&
      !document.querySelector('[data-pet-menu]')), 'corner and click-through');
    assert.ok(await insideBox(40, 130, 510, 430));
    assert.deepEqual(fs.readFileSync(path.join(dir, 'state.json')), beforeSession);
    await evaluate(web, () => {
      mouse('mousedown', 427, 365, 2);
      mouse('mousedown', 427, 365);
      mouse('mousemove', 275, 370);
      mouse('mouseup', 275, 370);
    });
    web.send('stage:summon');
    web.send('stage:draw-area');
    web.send('stage:relocated');
    broadcast(store.updateSettings({ autonomousEnabled: true, lockedClickThrough: true,
      reminders: [{ id: 'muted', kind: 'interval', enabled: true, intervalMinutes: 1, message: '静音中' }] }));
    scheduleWall += 60_000;
    bridge.refreshSchedule();
    await delay(180);
    assert.ok(await evaluate(web, () => !document.querySelector('[data-pet-menu], [data-pet-bubble], [data-area-sheet]') &&
      atPet(427, 365)));
    assert.deepEqual(disk(), beforeCorner);
    broadcast(store.updateSettings({ reminders: [] }));
    scheduleWall += 6 * 60_000;
    bridge.refreshSchedule();
    await until(() => evaluate(web, () => atPet(275, 370) && !atPet(427, 365)), 'ordinary position after focus');
    assert.equal(bridge.focus, undefined);
    assert.equal(messages.length, beforeMessages);
    assert.equal(store.loadState().settings.lockedClickThrough, true);
    assert.equal(store.loadState().settings.autonomousEnabled, true);
    broadcast(store.updateSettings({ lockedClickThrough: false, autonomousEnabled: false }));
    await delay(180);
    await evaluate(web, () => { mouse('mousedown', 275, 370, 2); });
    await click(web, '25 分钟');
    assert.deepEqual(bridge.focus, { endsAt: scheduleWall + 25 * 60_000, muted: false });
    broadcast(store.updateSettings({ reminders: [
      { id: 'focus-daily', kind: 'daily', enabled: true, time: '08:13', message: '专注中定时提醒' },
    ] }));
    await until(() => evaluate(web, () => document.body.innerText.includes('专注中定时提醒') && atPet(427, 365)),
      'regular reminder in focus corner');
    assert.deepEqual(messages.slice(beforeMessages), ['专注中定时提醒']);
    broadcast(store.stowAllPets());
    await until(() => evaluate(web, () => !document.querySelector('[data-pet-bubble]') && !atPet(427, 365)),
      'boss stow clears the corner and alert');
    broadcast(store.restoreStowedPets().state);
    await until(() => evaluate(web, () => atPet(427, 365) && !document.querySelector('[data-pet-bubble]')),
      'restored focus without duplicates');
    bridge.endFocus(bridge.focus);
    broadcast(store.updateSettings({ reminders: [] }));
    await until(() => evaluate(web, () => atPet(275, 370)), 'early finish restores saved feet');
    assert.deepEqual(disk(), beforeCorner);
    assert.deepEqual(messages.slice(beforeMessages), ['专注中定时提醒']);
    console.log('PASS custom and preset focus, quiet corner, dynamic settings, mute, priority, stow and early end');

    // Sleep through multiple ticks and wake right at the next local day.
    // Resize the native stage while stowed, then restore in that same minute.
    scheduleWall = new Date(2026, 0, 11, 23, 35).getTime();
    const previousAlerts = messages.length;
    broadcast(store.updateSettings({ reminders: [
      { id: 'midnight', kind: 'daily', enabled: true, weekdaysOnly: true, time: '00:00', message: '跨日' },
      { id: 'break', kind: 'interval', enabled: true, intervalMinutes: 5, message: '活动' },
    ] }));
    await evaluate(web, () => { mouse('mousedown', 275, 370, 2); });
    await click(web, '25 分钟');
    await until(() => evaluate(web, () => atPet(427, 365)), 'focus before midnight');
    bridge.suspendSchedule();
    scheduleWall += 25 * 60_000;
    bridge.resumeSchedule();
    bridge.refreshSchedule();
    await until(() => evaluate(web, () => {
      const all = document.querySelectorAll('[data-pet-bubble]');
      return all.length === 1 && all[0].textContent.includes('跨日 · 活动') && atPet(275, 370);
    }), 'one combined midnight reminder instead of a separate focus alarm');
    assert.equal(bridge.focus, undefined);
    broadcast(store.stowAllPets());
    await until(() => evaluate(web, () => !atPet(275, 370) && !document.querySelector('[data-pet-bubble]')),
      'stow clears midnight alert');
    stageWin.setBounds({ x: 0, y: 0, width: 1080, height: 720 });
    await until(() => evaluate(web, () => Math.abs(innerWidth - 1080) <= 2), 'stowed resize');
    web.send('stage:relocated');
    scheduleWall -= 60 * 60_000;
    bridge.refreshSchedule();
    broadcast(store.restoreStowedPets().state);
    scheduleWall += 60 * 60_000;
    bridge.refreshSchedule();
    await until(() => evaluate(web, () => atPet(412, 580)), 'scaled ground position after restore');
    // Windows can deliver a final resize after restore even if the stage
    // already changed size while stowed. Exercise that ordering every run.
    web.send('stage:relocated');
    await until(() => evaluate(web, () => atPet(412, 580)), 'ground position after delayed relocation');
    const restored = await evaluate(web, async () => (await window.anypet.getState()).stagePositions);
    assert.deepEqual(restored, [beforeCorner[0]]);
    assert.equal(await evaluate(web, () => !!document.querySelector('[data-pet-bubble]')), false);
    assert.deepEqual(messages.slice(previousAlerts), ['跨日 · 活动']);
    assert.deepEqual(areaOnDisk(), second);
    assert.deepEqual(disk(), beforeCorner);
    broadcast(store.updateSettings({ reminders: [] }));
    stageWin.setBounds({ x: 0, y: 0, width: 720, height: 480 });
    await until(() => evaluate(web, () => atPet(275, 370)), 'return to original workspace');
    console.log('PASS focus across midnight, one combined alert, stowed resize and clock correction');

    await evaluate(web, () => { mouse('mousedown', 275, 370, 2); });
    await click(web, '靠底栏');
    await until(() => evaluate(web, () => atPet(innerWidth / 2, innerHeight - 60)), 'bottom edge');
    assert.ok(await insideBox(0, sh - Math.ceil(petWidth + 68), sw, sh));
    assert.deepEqual(areaOnDisk(), { mode: 'bottom' });
    for (const abort of ['move', 'blur', 'lock', 'stow']) {
      web.send('stage:draw-area');
      await until(async () => !ignore && await editing(), abort + ' during selection');
      if (abort === 'move') web.send('stage:relocated');
      if (abort === 'blur') await evaluate(web, () => { window.dispatchEvent(new Event('blur')); });
      if (abort === 'lock') broadcast(store.updateSettings({ lockedClickThrough: true }));
      if (abort === 'stow') broadcast(store.stowAllPets());
      await until(async () => ignore && !await editing(), abort + ' releases editor');
      assert.deepEqual(areaOnDisk(), { mode: 'bottom' });
      if (abort === 'lock') broadcast(store.updateSettings({ lockedClickThrough: false }));
      if (abort === 'stow') broadcast(store.restoreStowedPets().state);
    }
    await until(() => evaluate(web, () => atPet(innerWidth / 2, innerHeight - 60)), 'bottom mode after restore');
    await evaluate(web, () => { mouse('mousedown', innerWidth / 2, innerHeight - 60, 2); });
    await verifyLayout(web, '[data-pet-menu]');
    await click(web, '全工作区');
    await until(() => !areaOnDisk() && ignore, 'reset area and release capture');
    stageWin.destroy();
    store.updateSettings({ movementMode: 'roam' });
    store.patchPet(other.id, { active: true });
    assert.ok(layout.remember(store.loadState().pets, coords));
    web = await openStage();
    await until(() => evaluate(web, () => atPet(270, 310) && atPet(810, 310)), 'pair for manual ambush');
    await evaluate(web, () => { mouse('mousedown', 270, 310, 2); });
    await until(() => evaluate(web, () => !!document.querySelector('[data-pet-menu]')), 'pair menu');
    assert.ok(await evaluate(web, () => !document.body.innerText.includes('立刻偷袭')));
    await click(web, '互动');
    await verifyLayout(web, '[data-pet-menu]');
    assert.ok(await evaluate(web, () => {
      const menu = document.querySelector('[data-pet-menu]').getBoundingClientRect();
      const group = document.querySelector('[role=group][aria-label="互动"]').getBoundingClientRect();
      return group.bottom <= menu.bottom && group.top >= menu.top;
    }), 'opening the submenu reveals all interaction actions');
    await click(web, '立刻偷袭其他桌宠');
    await until(async () => ignore && await evaluate(web, () => !document.querySelector('[data-pet-menu]') &&
      !atPet(270, 310)), 'manual ambush starts and releases the menu');
    console.log('PASS compact interaction submenu, global switches and manual ambush with two pets');
    assert.deepEqual(errors, []);
    console.log('PASS custom draw, small area, corner drop, menu, multiline bubbles, catch, resize, ground, bottom and cancel');
  } finally {
    ipcMain.removeListener('stage:set-ignore-mouse', capture);
    if (!stageWin.isDestroyed()) stageWin.destroy();
  }
}
app.whenReady().then(smoke).then(() => { clearTimeout(timeout); app.exit(0); },
  err => { console.error(err); app.exit(1); });
