/** Run after npm run build. Hidden renderer integration test with isolated user data. */
const { app, BrowserWindow, ipcMain } = require('electron');
const path = require('node:path');
const fs = require('node:fs');
const assert = require('node:assert/strict');
const project = path.resolve(__dirname, '..');
const root = process.env.ANYPET_TEST_APP || project;
const tmp = fs.mkdtempSync(path.join(require('node:os').tmpdir(), 'anypet-stage-test-'));
app.setPath('appData', tmp);
app.setPath('userData', tmp);
app.disableHardwareAcceleration();
const { PetStore } = require(path.join(root, 'dist-electron/electron/petStore.js'));
const delay = ms => new Promise(resolve => setTimeout(resolve, ms));
const timeout = setTimeout(() => { console.error('Timed out'); app.exit(1); }, 40000);

async function smoke() {
  const store = new PetStore();
  const [cat, other] = store.loadState().pets;
  store.patchPet(other.id, { active: false });
  store.patchPet(cat.id, { originalImageDataUrl: cat.imageDataUrl, liveliness: 'calm' });
  store.updateSettings({ lastSeenVersion: '1.4.0', soundEnabled: false, movementMode: 'ground',
    starPromptDismissed: true, autonomousEnabled: false });
  const windows = [];
  const errors = [];
  const broadcast = state => {
    for (const w of windows) w.webContents.send('state:changed', state);
    return state;
  };
  ipcMain.handle('state:get', () => store.loadState());
  ipcMain.handle('update:get-state', () => ({ stage: 'idle', currentVersion: '1.4.0' }));
  ipcMain.handle('studio:consume-pending-import', () => null);
  ipcMain.handle('pet:patch', (_, id, data) => broadcast(store.patchPet(id, data).state));
  ipcMain.on('pet:progress', (_, id, progress) => {
    const saved = store.saveProgress(id, progress);
    windows[0].webContents.send('pet:progress', id, saved);
  });
  async function open(view, query = {}) {
    const w = new BrowserWindow({ width: 1080, height: 740, frame: false, show: false, transparent: view === 'stage',
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
        preload: path.join(root, 'dist-electron/electron/preload.js') } });
    w.webContents.setFrameRate(60);
    windows.push(w);
    w.webContents.on('console-message', (_, level, message) => {
      if (level >= 3) { errors.push(message); console.error(view, message); }
    });
    await w.loadFile(path.join(root, 'dist/index.html'), { query: { view, ...query } });
    return w.webContents;
  }
  const evaluate = (web, func) => web.executeJavaScript('(' + func + ')()');
  const shot = async (web, name) => {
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
  await verifyLayout(studio, 'dialog');
  await shot(studio, 'profile');
  await click(studio, '傲娇');
  await evaluate(studio, () => {
    const area = document.querySelector('textarea#custom-lines');
    Object.getOwnPropertyDescriptor(HTMLTextAreaElement.prototype, 'value').set.call(area, '专属测试台词');
    area.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await click(studio, '保存档案');
  const saved = store.loadState().pets.find(p => p.id === cat.id);
  assert.equal(saved.personality, 'proud');
  assert.deepEqual(saved.customLines, ['专属测试台词']);
  await click(studio, '衣柜 (');
  await click(studio, '导出');
  await verifyLayout(studio, 'dialog');
  await shot(studio, 'export');
  assert.deepEqual(await evaluate(studio, () => [...document.querySelectorAll('dialog input')].map(el => el.checked)),
    [false, false, false]);
  await click(studio, '取消');
  console.log('PASS profile edit, save and export defaults');
  const stage = await open('stage');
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
  await mouse('mouseup');
  await until(() => saved.progress?.counts.poke === 1, 'tap');
  await until(() => evaluate(stage, () => document.body.innerText.includes('专属测试台词')), 'custom line');
  await delay(650);
  await mouse('mousedown');
  await delay(740);
  await mouse('mouseup');
  await until(() => saved.progress?.counts.hug === 1, 'hug');
  await menu();
  await delay(250);
  await verifyLayout(stage, '[data-pet-menu]');
  await shot(stage, 'menu');
  stage.send('stage:bubble', { petId: cat.id, tone: 'reminder', text: '测试提醒', durationMs: 10000 });
  await click(stage, '小零食');
  await until(() => saved.progress?.counts.food === 1, 'food');
  assert.ok(await evaluate(stage, () => document.body.innerText.includes('测试提醒')));
  await delay(950);
  await menu();
  await click(stage, '纸箱');
  await until(() => saved.progress?.counts.box === 1, 'box');
  await delay(1350);
  await shot(stage, 'box');
  broadcast(store.stowAllPets());
  await delay(260);
  assert.equal(await evaluate(stage, () => {
    const c = document.querySelector('canvas');
    return c.getContext('2d').getImageData(0, 0, c.width, c.height).data.some(x => x);
  }), false);
  assert.equal(await evaluate(stage, () => document.querySelectorAll('[data-pet-menu], [data-pet-bubble]').length), 0);
  broadcast(store.restoreStowedPets().state);
  await delay(1700);
  await menu();
  await click(stage, '弹力球');
  await delay(600);
  await shot(stage, 'ball');
  await until(() => store.loadState().pets.find(p => p.id === cat.id).progress?.counts.ball === 1, 'ball', 100);
  broadcast(store.updateSettings({ lockedClickThrough: true }));
  await delay(250);
  await mouse('mousedown', 2);
  await delay(120);
  assert.equal(await evaluate(stage, () => !!document.querySelector('[data-pet-menu]')), false);
  store.flushProgress();
  const reloaded = new PetStore().loadState().pets.find(p => p.id === cat.id);
  assert.equal(reloaded.progress.counts.hug, 1);
  assert.equal(reloaded.progress.counts.food, 1);
  assert.equal(reloaded.progress.counts.box, 1);
  const mainJson = JSON.parse(fs.readFileSync(path.join(tmp, 'anypet-data', 'state.json'), 'utf8'));
  assert.equal(mainJson.pets.some(p => 'progress' in p), false);
  assert.equal(reloaded.progress.counts.ball, 1);
  assert.equal(reloaded.personality, 'proud');
  assert.equal(reloaded.originalImageDataUrl, cat.imageDataUrl);
  assert.deepEqual(errors, []);
  const edited = store.upsertPet({ ...cat, name: 'Edited' }).state.pets.find(p => p.id === cat.id);
  assert.equal(edited.progress.counts.ball, 1);
  assert.deepEqual(edited.customLines, ['专属测试台词']);
  assert.equal(edited.personality, 'proud');
  console.log('PASS pet input, speech, reminder priority, toys, stow, lock and progress reload');
}
app.whenReady().then(smoke).then(() => { clearTimeout(timeout); app.exit(0); },
  err => { console.error(err); app.exit(1); });
