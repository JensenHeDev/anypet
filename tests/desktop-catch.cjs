// Exercise the production stage, preload, replay slot and growth store in an
// isolated desktop. Only inspect the rendered ball, never React's private state.
const { app, BrowserWindow, ipcMain, session } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const root = process.env.ANYPET_TEST_APP || project;
const tmp = fs.mkdtempSync(path.join(project, 'build', 'anypet-catch-'));
for (const key of ['appData', 'desktop', 'userData', 'sessionData']) app.setPath(key, tmp);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const { PetStore } = require(path.join(root, 'dist-electron/electron/petStore.js'));
const { StageLayout } = require(path.join(root, 'dist-electron/electron/stageLayout.js'));
const { registerWindowIpc } = require(path.join(root, 'dist-electron/electron/windowIpc.js'));
const version = require(path.join(root, 'package.json')).version;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(fn, label) {
  for (let n = 0; n < 180; n++) {
    if (await fn()) return;
    await pause(40);
  }
  throw Error('Timed out waiting for ' + label);
}

async function run() {
  const paths = { appData: tmp, userData: tmp, version };
  const store = new PetStore(paths);
  const [a, b] = store.loadState().pets;
  store.updateSettings({ language: 'zh-CN' });
  const { clonedId } = store.duplicatePet(a.id);
  assert.ok(clonedId);
  store.updateSettings({ movementMode: 'ground', petInteractionsEnabled: false, autonomousEnabled: false,
    soundEnabled: false, reminders: [], lastSeenVersion: version });
  for (const pet of [a, b]) store.setMemoryOptions(pet.id, { recording: true, invitations: false });
  const layout = new StageLayout(store.recoveryDirectory);
  layout.select(1, false);
  assert.ok(layout.remember(store.loadState().pets, [a.id, clonedId, b.id].map((id, i) => ({
    id, x: (i + 1) / 4, y: 1,
  }))));

  const errors = [];
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const remote = /^https?:/.test(details.url);
    if (remote) errors.push('unexpected network request');
    done({ cancel: remote });
  });
  const create = transparent => {
    const win = new BrowserWindow({ width: 1080, height: 740, show: false, frame: false, transparent,
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
        preload: path.join(root, 'dist-electron/electron/preload.js') } });
    win.webContents.on('console-message', (_, level) => { if (level >= 3) errors.push('renderer error'); });
    return win;
  };
  const stageWin = create(true), studioWin = create(false);
  const exportPath = path.join(tmp, 'partner-test.anypet');
  const bridge = registerWindowIpc(() => ({ store, stageWin, studioWin, layout }),
    async () => ({ canceled: false, filePath: exportPath }));
  let ignore = true;
  ipcMain.on('stage:set-ignore-mouse', (_, value) => { ignore = value; });
  ipcMain.handle('update:get-state', () => ({ currentVersion: version, stage: 'idle' }));
  ipcMain.handle('studio:consume-pending-import', () => null);
  const entry = path.join(root, 'dist/index.html');
  await studioWin.loadFile(entry, { query: { view: 'studio' } });
  await stageWin.loadFile(entry, { query: { view: 'stage' } });
  const stage = (fn, ...args) => stageWin.webContents.executeJavaScript(
    '(' + fn + ')(...' + JSON.stringify(args) + ')');
  const replay = id => studioWin.webContents.executeJavaScript(
    'window.anypet.replayToy(' + JSON.stringify(id) + ', "box")');
  await stage(() => {
    Math.random = () => 0.96; // keep idle pets at their saved feet
    const media = window.matchMedia.bind(window);
    window.matchMedia = query => query.includes('prefers-reduced-motion') ? { matches: false } : media(query);
    window.mouse = (type, x, button = 0) => document.querySelector('canvas').dispatchEvent(
      new MouseEvent(type, { bubbles: true, clientX: innerWidth * x, clientY: innerHeight - 68, button }));
    window.visiblePet = x => {
      const c = document.querySelector('canvas');
      return !!c && c.getContext('2d').getImageData(c.width * x, c.height * (1 - 68 / innerHeight), 1, 1).data[3] > 120;
    };
    window.flight = [];
    window.hearts = [];
    const proto = CanvasRenderingContext2D.prototype;
    const fillText = proto.fillText;
    proto.fillText = function (label, x, ...args) {
      if (this.canvas.isConnected && this.fillStyle === '#ff6b9d') {
        hearts.push([document.timeline.currentTime, x / innerWidth]);
      }
      return fillText.call(this, label, x, ...args);
    };
    const fill = proto.fill;
    proto.fill = function (...args) {
      // The mint outer circle is drawn once per frame in the front layer.
      if (this.canvas.isConnected && this.fillStyle === '#e6fff9') {
        flight.push(this.getTransform().e / this.canvas.width);
      }
      return fill.apply(this, args);
    };
  });
  const both = () => wait(() => stage(() => visiblePet(0.25) && visiblePet(0.75)), 'both pets on stage');
  const escape = () => stage(() => window.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' })));
  const menu = async x => {
    await stage(x => mouse('mousedown', x, 2), x);
    await wait(() => stage(() => document.querySelector('[data-pet-menu]')?.style.visibility === 'visible'), 'pet menu');
  };
  const picker = async (x = 0.25) => {
    await menu(x);
    await stage(() => document.querySelector('.catch-picker [aria-expanded]').click());
    await wait(() => stage(() => !!document.querySelector('.catch-picker [role=group]')), 'catch choices');
  };
  let games = 0;
  let partnerName = b.name;
  const launch = async (reverse = false) => {
    await picker(reverse ? 0.75 : 0.25);
    await wait(() => stage(n => document.querySelector('.catch-picker small')?.innerText === '一起玩过 ' + n + ' 局', games),
      'the current pair total in the picker');
    assert.deepEqual(await stage(() => [...document.querySelectorAll('.catch-picker [role=group] button')]
      .map(el => el.querySelector('span').innerText.trim())), [reverse ? a.name : partnerName]);
    await stage(() => {
      flight.length = 0;
      hearts.length = 0;
      const button = document.querySelector('.catch-picker [role=group] button');
      button.click();
      button.click();
    });
    await wait(async () => ignore && await stage(() => !document.querySelector('[data-pet-menu]') && flight.length > 0),
      'one shared ball and released menu capture');
  };
  const count = (store, id) => store.loadState().pets.find(p => p.id === id).progress?.counts.ball ?? 0;
  const released = async id => {
    assert.equal(await replay(id), 'started', 'remaining pet can immediately claim the shared toy');
    await escape();
    assert.equal(count(store, a.id), games === 4 ? 2 : 1, 'cancelled rounds never score');
  };
  await both();
  await menu(0.5);
  assert.ok(await stage(() => !document.querySelector('.catch-picker')), 'clone cannot initiate');
  await escape();
  assert.equal(await replay(b.id), 'started');
  await picker();
  await stage(() => document.querySelector('.catch-picker [role=group] button').click());
  await wait(() => stage(() => document.querySelector('.catch-picker [role=status]')?.innerText.includes('已有玩具')),
    'visible reason for unavailable toy');
  assert.ok(await stage(() => {
    const menu = document.querySelector('[data-pet-menu]');
    const rect = menu.getBoundingClientRect();
    return menu.scrollWidth <= menu.clientWidth + 1 && rect.top >= 0 && rect.bottom <= innerHeight &&
      rect.left >= 0 && rect.right <= innerWidth;
  }));
  assert.equal(await replay(a.id), 'occupied');
  await escape();
  await launch();
  assert.equal(await replay(b.id), 'occupied');
  await wait(() => stage(() => flight.some(x => x > 0.74)), 'pass reaches the second pet');
  assert.deepEqual([count(store, a.id), count(store, b.id)], [0, 0]);
  assert.deepEqual(store.partnerCounts(a.id), []);
  await wait(() => count(store, a.id) === 1, 'the return reaches the first pet');
  games = 1;
  assert.ok(await stage(() => {
    const left = flight.findIndex(x => x < 0.26);
    const right = flight.findIndex(x => x > 0.74);
    return left > 0 && right > left && flight.at(-1) < 0.31;
  }));
  store.flushProgress();
  const reopened = new PetStore(paths);
  assert.deepEqual([count(reopened, a.id), count(reopened, b.id)], [1, 0]);
  assert.deepEqual(reopened.loadState().pets.filter(p => !p.clonedFrom).map(p => p.progress?.points ?? 0), [4, 0]);
  assert.equal(reopened.getMemory(a.id).days[0].counts.ball, 1);
  assert.deepEqual(reopened.getMemory(b.id).days, []);
  assert.deepEqual(reopened.partnerCounts(b.id), [[a.id, 1]]);
  assert.equal(await stage(() => hearts.length), 0);
  console.log('PASS two main pets, one rendered A-B-A flight and one saved catch, clone and replay excluded');

  await launch();
  await wait(() => stage(() => flight.some(x => x > 0.53)), 'outgoing pass before partner drag');
  await stage(() => { mouse('mousedown', 0.75); mouse('mousemove', 0.79); mouse('mousemove', 0.75); });
  await pause(160);
  await stage(() => mouse('mouseup', 0.75));
  await released(a.id);
  await launch();
  store.patchPet(b.id, { active: false });
  bridge.broadcast();
  await wait(() => stage(() => !visiblePet(0.75)), 'partner stowed');
  await released(a.id);
  await picker();
  assert.ok(await stage(() => document.querySelector('.catch-picker').innerText.includes('再放一只主宠')));
  await escape();
  store.patchPet(b.id, { active: true });
  bridge.broadcast();
  await both();
  await launch();
  store.stowAllPets();
  bridge.broadcast();
  await wait(() => stage(() => !visiblePet(0.25) && !visiblePet(0.75)), 'empty stage');
  store.restoreStowedPets();
  bridge.broadcast();
  await both();
  await launch();
  assert.ok(await stage(() => window.anypet.startFocus(25, true)));
  assert.equal(await replay(b.id), 'focusing');
  bridge.endFocus(bridge.focus);
  await both();
  await released(b.id);
  await launch();
  store.updateSettings({ lockedClickThrough: true });
  bridge.broadcast();
  assert.equal(await replay(b.id), 'locked');
  store.updateSettings({ lockedClickThrough: false });
  bridge.broadcast();
  await released(a.id);
  assert.deepEqual(store.partnerCounts(a.id), [[b.id, 1]], 'all interrupted attempts preserve the first result');
  partnerName = '新名字';
  store.patchPet(b.id, { name: partnerName });
  store.patchPet(a.id, { originalImageDataUrl: a.imageDataUrl, customLines: ['测试台词'] });
  bridge.broadcast();
  await launch(true);
  await wait(() => count(store, b.id) === 1, 'reverse catch');
  games = 2;
  assert.equal(await stage(() => hearts.length), 0);
  await launch();
  await wait(() => stage(() => hearts.length >= 2 && ['一起接了3局啦！', '好搭档，击个掌！'].every(text =>
    [...document.querySelectorAll('[data-pet-bubble]')].some(el => el.innerText.includes(text)))), 'shared celebration');
  games = 3;
  const [leftHeart, rightHeart] = await stage(() => hearts.slice(0, 2).sort((a, b) => a[1] - b[1]));
  assert.equal(leftHeart[0], rightHeart[0], 'both hearts first rendered in the same frame');
  assert.ok(leftHeart[1] < 0.33 && rightHeart[1] > 0.67);
  assert.deepEqual(new PetStore(paths).partnerCounts(a.id), [[b.id, 3]]);
  await wait(() => stage(() => !document.querySelector('[data-pet-bubble]')), 'celebration finishes');
  await launch(true);
  await wait(() => count(store, b.id) === 2, 'fourth round');
  games = 4;
  await wait(() => stage(() => document.body.innerText.includes('传回来的球')), 'ordinary fourth catch');
  assert.equal(await stage(() => hearts.length), 0);
  assert.deepEqual(store.partnerCounts(a.id), [[b.id, 4]]);
  for (const p of [a, b]) {
    assert.equal(count(store, p.id), 2);
    assert.equal(store.getMemory(p.id).days[0].counts.ball, 2);
  }
  console.log('PASS rename, reverse initiator, third round simultaneous hearts and bubbles, no repeat on round four');

  for (let mask = 0; mask < 8; mask++) {
    const options = { lines: !!(mask & 1), original: !!(mask & 2), progress: !!(mask & 4) };
    const saved = await studioWin.webContents.executeJavaScript(
      'window.anypet.exportPetPack(' + JSON.stringify(a.id) + ',' + JSON.stringify(options) + ')');
    assert.ok(saved.ok);
    const text = fs.readFileSync(exportPath, 'utf8');
    const pack = JSON.parse(text);
    assert.equal(pack.version, 1);
    assert.ok(!text.includes(b.id) && !text.includes(partnerName));
    assert.doesNotMatch(text, /partnerships|partnerId|"games"|invitations|recording|milestones|lastPlayedAt/);
    assert.equal(pack.pet.progress?.counts.ball, options.progress ? 2 : undefined);
    assert.equal(pack.pet.originalImageDataUrl, options.original ? a.imageDataUrl : undefined);
    assert.deepEqual(pack.pet.customLines, options.lines ? ['测试台词'] : undefined);
  }
  console.log('PASS eight exported v1 files omit the partner, pair count, invitations and recent memories');
  await launch();
  store.updateSettings({ movementMode: 'roam' });
  bridge.broadcast();
  await released(b.id);
  await launch();
  store.deletePet(b.id);
  bridge.broadcast();
  await wait(() => stage(() => !visiblePet(0.75)), 'partner deleted');
  await released(a.id);
  assert.equal(store.getMemory(a.id).days[0].counts.ball, 2);
  assert.equal(store.getMemory(b.id), undefined);
  assert.deepEqual(new PetStore(paths).partnerCounts(a.id), []);
  for (const name of fs.readdirSync(store.recoveryDirectory).filter(n => /^(memory|previous-.*)\.json$/.test(n))) {
    assert.doesNotMatch(fs.readFileSync(path.join(store.recoveryDirectory, name), 'utf8'), /"partnerships"/);
  }
  assert.deepEqual(errors, []);
  console.log('PASS partner drag, stow, full stow, focus, lock, mode change and deletion release the slot without scoring');
}

const watchdog = setTimeout(() => { console.error('Timed out: two-pet catch'); app.exit(1); }, 55000);
app.whenReady().then(run).then(() => { clearTimeout(watchdog); app.exit(0); },
  error => { console.error(error); app.exit(1); });
