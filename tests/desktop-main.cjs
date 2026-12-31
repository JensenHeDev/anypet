// Drive the built main process without touching the real tray, shortcuts or login items.
const assert = require('node:assert/strict');
const test = require('node:test');
const { EventEmitter } = require('node:events');
const path = require('node:path');
const fs = require('node:fs');

test('single-stage display selection, unplug, recall, boss key, mouse forwarding, lock escape and offline update', async t => {
  const root = process.env.ANYPET_TEST_APP || path.resolve(__dirname, '..');
  const profile = fs.mkdtempSync(path.resolve('build', 'main-controls-'));
  t.after(() => fs.rmSync(profile, { recursive: true, force: true }));
  const actions = new Map();
  const shortcuts = new Map();
  const ipcMain = Object.assign(new EventEmitter(), {
    handle: (channel, fn) => actions.set(channel, fn),
  });
  const app = Object.assign(new EventEmitter(), {
    setAppUserModelId() {}, commandLine: { appendSwitch() {} }, requestSingleInstanceLock: () => true,
    getLocale: () => 'en-GB', getPath: () => profile, getVersion: () => require(path.join(root, 'package.json')).version,
    setLoginItemSettings() {}, whenReady: async () => {},
    quit() { this.emit('before-quit'); this.emit('will-quit'); },
  });
  let menu, stage, studio, stages = 0;
  class Window extends EventEmitter {
    constructor({ x, y, width, height }) {
      super();
      this.bounds = { x, y, width, height };
    }
    getBounds() { return this.bounds; }
    setBounds(next) { this.bounds = next; }
    sent = [];
    webContents = Object.assign(new EventEmitter(), {
      send: (...message) => this.sent.push(message), mainFrame: {},
      setWindowOpenHandler: handler => { this.open = handler; },
    });
    loadURL(url) {
      this.url = url;
      if (url.includes('view=stage')) { stage = this; stages++; }
      else if (url.includes('view=studio')) studio = this;
      else assert.fail('unexpected startup view');
    }
    isDestroyed() { return false; }
    isMinimized() { return false; }
    show() {}
    showInactive() { this.shown = true; }
    focus() {}
    setVisibleOnAllWorkspaces() {}
    setAlwaysOnTop() {}
    setIgnoreMouseEvents(ignore, { forward }) { this.mouse = { ignore, forward }; }
  }
  const bounds = { x: 0, y: 0, width: 1600, height: 900 };
  const primary = { id: 0, label: 'Main', scaleFactor: 1, workArea: bounds, bounds };
  const left = { id: 52, label: 'Left', scaleFactor: 1.5,
    bounds: { x: -1280, y: -200, width: 1280, height: 720 },
    workArea: { x: -1280, y: -160, width: 1280, height: 680 } };
  const upper = { id: 27, label: 'Upper', scaleFactor: 1.5,
    bounds: { ...bounds, y: -900 }, workArea: { ...bounds, y: -900 } };
  let displays = [primary, left, upper], cursor = primary;
  const screen = Object.assign(new EventEmitter(), {
    getAllDisplays: () => displays, getPrimaryDisplay: () => primary,
    getCursorScreenPoint: () => ({ x: cursor.bounds.x + 1, y: cursor.bounds.y + 1 }),
    getDisplayNearestPoint: point => displays.find(d => point.x >= d.bounds.x && point.y >= d.bounds.y &&
      point.x < d.bounds.x + d.bounds.width && point.y < d.bounds.y + d.bounds.height),
  });
  const notifications = [];
  const powerMonitor = new EventEmitter();
  const opened = [];
  const host = {
    shell: { openExternal: url => opened.push(url) },
    powerMonitor,
    Notification: class extends EventEmitter {
      static isSupported() { return true; }
      constructor({ title, body }) { super(); this.title = title; this.body = body; }
      show() { notifications.push(this); }
    },
    app, ipcMain, BrowserWindow: Window,
    screen,
    Menu: { buildFromTemplate: items => items },
    Tray: class extends EventEmitter { setToolTip() {} setContextMenu(items) { menu = items; } },
    nativeImage: { createFromBitmap: () => ({}) },
    globalShortcut: {
      register: (key, handler) => shortcuts.set(key, handler),
      unregisterAll: () => shortcuts.clear(),
    },
    protocol: { registerSchemesAsPrivileged() {}, handle() {} },
  };
  const electron = require.resolve('electron');
  require.cache[electron] = { exports: host, loaded: true };
  t.after(() => { delete require.cache[electron]; });
  let release;
  t.mock.method(global, 'fetch', async url => {
    if (release && url.endsWith('/releases/latest')) return Response.json(release);
    throw Error('offline');
  });
  t.mock.timers.enable({ apis: ['setTimeout'] });
  let wall = new Date(2026, 0, 5, 8, 0).getTime();
  let steady = performance.now();
  t.mock.method(Date, 'now', () => wall);
  t.mock.method(performance, 'now', () => steady);
  require(path.join(root, 'dist-electron/electron/main.js'));
  await Promise.resolve();
  const item = text => menu.find(entry => entry.label?.includes(text));
  const key = shortcuts.get('CommandOrControl+Alt+H');
  const event = { sender: stage.webContents, senderFrame: stage.webContents.mainFrame };
  const move = ignore => ipcMain.emit('stage:set-ignore-mouse', event, ignore);
  const visible = () => stage.sent.findLast(([channel]) => channel === 'state:changed')[1].pets;
  const initial = actions.get('state:get')(event).pets;
  assert.ok(initial.length);
  const workshop = { sender: studio.webContents, senderFrame: studio.webContents.mainFrame };
  await t.test('an English first run localizes both startup URLs and only names new pets once', () => {
    for (const win of [stage, studio]) assert.equal(new URL(win.url).searchParams.get('lang'), 'en-US');
    assert.equal(actions.get('studio:state')(workshop).settings.language, 'en-US');
    const names = ['Tangerine', 'Travel mug'];
    assert.deepEqual(initial.map(pet => pet.name), names);
    assert.ok(item('Open AnyPet Studio'));
    actions.get('settings:update')(workshop, { language: 'zh-CN' });
    assert.deepEqual(actions.get('state:get')(event).pets.map(pet => pet.name), names);
  });
  await t.test('only the current studio main frame can preview, cancel and confirm a pack', async () => {
    for (const sender of [event, { sender: studio.webContents, senderFrame: {} }]) {
      await assert.rejects(actions.get('pet:preview-pack')(sender), /仅限工坊/);
      for (const channel of ['pet:cancel-pack', 'pet:import-pack']) {
        assert.throws(() => actions.get(channel)(sender, 'stale', {}), /仅限工坊/);
      }
    }
  });
  for (const channel of ['stage:invitation', 'stage:answer-invitation', 'stage:take-replay', 'stage:replay-result',
    'stage:positions', 'stage:set-area', 'stage:start-focus', 'stage:partners', 'stage:begin-catch', 'stage:finish-catch']) {
    const handle = actions.get(channel);
    assert.throws(() => handle({ ...event, senderFrame: {} }), /仅限舞台/);
    assert.throws(() => handle({ sender: studio.webContents, senderFrame: studio.webContents.mainFrame }), /仅限舞台/);
  }
  assert.ok(actions.get('stage:invitation')(event, [initial[0].id]).retryMs > 0);
  assert.equal(actions.get('stage:answer-invitation')(event, initial[0].id, '2000-01-01', true), false);
  const react = actions.get('stage:reaction');
  const tap = { mood: 'curious', completion: { action: 'poke', count: 1 } };
  assert.throws(() => react({ ...event, senderFrame: {} }, initial[0].id, tap), /仅限舞台/);
  assert.throws(() => react({ sender: studio.webContents, senderFrame: studio.webContents.mainFrame },
    initial[0].id, tap), /仅限舞台/);
  assert.equal(react(event, initial[0].id, tap).counts.poke, 1);
  assert.equal(react(event, initial[0].id, tap).counts.poke, 1);
  assert.equal(studio.sent.filter(([channel]) => channel === 'pet:progress').length, 1);
  assert.equal(ipcMain.listenerCount('pet:progress'), 0, 'no raw renderer growth writes');
  await t.test('shared catch requires one live round from the stage and consumes it only once', () => {
    const [first, second] = initial.map(p => p.id);
    const begin = (id, partner) => actions.get('stage:begin-catch')(event, id, partner);
    const finish = (round, reaction) => actions.get('stage:finish-catch')(event, round, reaction);
    const catchBall = { mood: 'excited', completion: { action: 'ball', count: 1 } };
    assert.equal(begin(first, first), null);
    assert.equal(begin('absent', first), null);
    assert.equal(finish(1, catchBall).games, undefined);
    const cancelled = begin(first, second);
    assert.ok(cancelled);
    finish(cancelled);
    assert.equal(finish(cancelled, catchBall).games, undefined);
    const stale = begin(first, second);
    const activeRound = begin(second, first);
    assert.equal(finish(stale, catchBall).games, undefined);
    assert.deepEqual(actions.get('stage:partners')(event, first), []);
    assert.equal(finish(activeRound, catchBall).games, 1);
    assert.equal(finish(activeRound, { ...catchBall, completion: { action: 'ball', count: 2 } }).games, undefined);
    assert.deepEqual(actions.get('stage:partners')(event, first), [[second, 1]]);
    const reload = begin(first, second);
    actions.get('state:get')(event);
    assert.equal(finish(reload, catchBall).games, undefined);
    assert.equal(studio.sent.filter(([channel]) => channel === 'pet:progress').length, 2);
    assert.doesNotMatch(JSON.stringify(studio.sent), /partnerships|partnerId|"games"/);
  });
  const forwarding = { ignore: true, forward: true };
  const inactive = { ignore: true, forward: false };
  assert.deepEqual(stage.mouse, forwarding);
  const pin = name => item('固定到指定屏').submenu.find(entry => entry.label.includes(name));
  const persisted = () => JSON.parse(fs.readFileSync(path.join(profile, 'anypet-data', 'stage-layout.json')));
  const points = initial.map((pet, i) => ({ id: pet.id, x: i ? 0.73 : 0.27, y: 0.5 }));
  const home = { ...bounds, height: 899 };
  assert.deepEqual(stage.bounds, home);
  assert.ok(actions.get('stage:positions')(event, points));
  assert.deepEqual(persisted().positions, points);
  assert.equal(actions.get('stage:positions')(event, [{ ...points[0], y: -1 }]), false);
  const areaItem = text => item('活动区域').submenu.find(entry => entry.label.includes(text));
  const setArea = actions.get('stage:set-area');
  const box = { mode: 'custom', left: 0.3, top: 0.1, right: 1, bottom: 0.8 };
  assert.equal(areaItem('全工作区').checked, true);
  areaItem('靠底栏').click();
  assert.deepEqual(persisted().area, { mode: 'bottom' });
  assert.equal(areaItem('靠底栏').checked, true);
  const draw = areaItem('自定义');
  draw.click();
  assert.deepEqual(stage.sent.at(-1), ['stage:draw-area']);
  assert.equal(setArea(event, { ...box, left: 1 }), false);
  assert.equal(setArea(event, { ...box, top: -0.2 }), false);
  assert.equal(persisted().area.mode, 'bottom');
  assert.equal(setArea(event, box), true);
  assert.deepEqual(persisted().area, box);
  assert.equal(areaItem('自定义').checked, true);
  assert.deepEqual(stage.sent.at(-1)[1].stageArea, box);
  assert.deepEqual(persisted().positions, points);
  const firstStage = stage;
  const oldStudio = studio.getBounds();
  cursor = left;
  const sent = stage.sent.length;
  screen.emit('display-metrics-changed', {}, left, ['bounds']);
  assert.deepEqual(stage.bounds, home, 'unrelated metrics must not follow the pointer');
  assert.equal(stage.sent.length, sent);
  stage.bounds = { ...home, x: -1, width: home.width + 2, height: home.height + 1 };
  screen.emit('display-metrics-changed', {}, upper, ['workArea']);
  assert.equal(stage.sent.length, sent, 'fractional DIP rounding must not interrupt a game');
  stage.bounds = { ...home, x: -1200 };
  screen.emit('display-metrics-changed', {}, primary, ['bounds']);
  assert.deepEqual(stage.bounds, home, 'an unexpectedly displaced stage is brought back');
  move(false);
  item('移到光标所在屏').click();
  assert.deepEqual(stage.bounds, left.workArea);
  assert.deepEqual(stage.mouse, forwarding);
  assert.deepEqual(stage.sent.at(-1), ['stage:relocated']);
  assert.ok(pin('Left').label.includes('150%'));
  assert.equal(persisted().pinned, false);
  pin('Left').click();
  assert.equal(pin('Left').checked, true);
  assert.equal(persisted().displayId, left.id);
  assert.equal(persisted().pinned, true);
  cursor = upper;
  left.workArea = { ...left.bounds };
  screen.emit('display-metrics-changed', {}, left, ['workArea']);
  assert.deepEqual(stage.bounds, { ...left.bounds, height: 719 });
  const staleScreen = pin('Left');
  displays = [primary, upper];
  screen.emit('display-removed', {}, left);
  assert.deepEqual(stage.bounds, home, 'fixed screen loss goes to primary even with cursor on a third screen');
  assert.ok(item('固定到指定屏').label.includes('已断开'));
  assert.equal(pin('已固定的屏幕未连接').checked, true);
  assert.equal(pin('不固定').checked, false);
  assert.equal(persisted().displayId, left.id);
  displays = [upper, left, primary];
  screen.emit('display-added', {}, left);
  assert.deepEqual(stage.bounds, { ...left.bounds, height: 719 });
  assert.equal(pin('Left').checked, true, 'pin follows display ID, not list order');
  item('召回到当前屏').click();
  assert.equal(stage.shown, true);
  assert.deepEqual(stage.bounds, { ...home, y: -900 });
  assert.deepEqual(stage.sent.at(-1), ['stage:summon']);
  assert.equal(persisted().pinned, false);
  assert.equal(persisted().displayId, upper.id);
  assert.deepEqual(persisted().positions, points, 'screen choice does not discard position history');
  const count = stage.sent.length;
  upper.scaleFactor = 1;
  screen.emit('display-metrics-changed', {}, upper, ['scaleFactor']);
  assert.deepEqual(stage.sent.slice(count), [['stage:relocated']], 'DPR-only change refreshes the backing canvas');
  cursor = primary;
  item('移到光标所在屏').click();
  assert.deepEqual(stage.bounds, home);
  assert.deepEqual(stage.sent.at(-1), ['stage:relocated'], 'same-size move still releases gestures');
  displays = [primary];
  staleScreen.click();
  assert.deepEqual(stage.bounds, home);
  assert.equal(persisted().pinned, false);
  assert.equal(stage, firstStage);
  assert.equal(stages, 1);
  assert.deepEqual(studio.getBounds(), oldStudio);
  assert.ok(!JSON.stringify(actions.get('studio:state')({
    sender: studio.webContents, senderFrame: studio.webContents.mainFrame,
  })).match(/stagePositions|stageArea/));
  assert.deepEqual(actions.get('state:get')(event).stageArea, box);
  move(false);
  assert.equal(stage.mouse.ignore, false);
  key();
  assert.deepEqual(visible(), []);
  move(false);
  assert.deepEqual(stage.mouse, inactive);
  assert.equal(item('召唤').enabled, false);
  assert.equal(item('召回到当前屏').enabled, false);
  assert.equal(areaItem('自定义').enabled, false);
  const beforeDraw = stage.sent.length;
  draw.click();
  assert.equal(stage.sent.length, beforeDraw);
  assert.equal(setArea(event, { mode: 'work' }), false);
  assert.equal(actions.get('stage:positions')(event, points), false);
  displays = [primary, left];
  screen.emit('display-added', {}, left);
  pin('Left').click();
  assert.deepEqual(stage.mouse, inactive);
  assert.deepEqual(visible(), []);
  displays = [primary];
  screen.emit('display-removed', {}, left);
  assert.deepEqual(stage.bounds, home);
  assert.deepEqual(stage.mouse, inactive);
  pin('不固定').click();
  item('恢复上次').click();
  assert.deepEqual(actions.get('state:get')(event).stagePositions, points);
  assert.deepEqual(visible().map(p => p.id), initial.map(p => p.id));
  assert.ok(visible().every(p => p.imageDataUrl));
  assert.equal(stage.sent.filter(([channel]) => channel === 'stage:spawn-impulse').length, initial.length);
  assert.deepEqual(stage.mouse, forwarding);
  item('一键收纳').click();
  assert.deepEqual(visible(), []);
  item('防误触').click({ checked: true });
  key();
  move(false);
  assert.deepEqual(stage.mouse, inactive);
  assert.equal(areaItem('自定义').enabled, false);
  assert.equal(setArea(event, { mode: 'bottom' }), false);
  assert.deepEqual(persisted().area, box);
  item('防误触').click({ checked: false });
  areaItem('全工作区').click();
  assert.equal(persisted().area, undefined);
  assert.equal(areaItem('全工作区').checked, true);
  assert.deepEqual(stage.mouse, forwarding);
  move(false);
  assert.equal(stage.mouse.ignore, false);
  actions.get('pet:stow-all')(event);
  assert.deepEqual(stage.mouse, inactive);
  actions.get('pet:restore-stowed')({ sender: studio.webContents, senderFrame: studio.webContents.mainFrame });
  assert.deepEqual(stage.mouse, forwarding);

  const id = initial[0].id;
  await t.test('only trusted main frames can change persistent settings, pets and updates', async () => {
    for (const win of [studio, stage]) {
      assert.equal(win.open().action, 'deny');
      let canceled = false;
      win.webContents.emit('will-navigate', { preventDefault() { canceled = true; } });
      assert.ok(canceled);
    }
    for (const sender of [event, { ...workshop, senderFrame: {} }]) {
      for (const channel of ['pet:delete', 'pet:restore-stowed', 'stage:test-bubble', 'stage:summon-all',
        'update:get-state', 'update:download', 'update:cancel', 'update:install']) {
        assert.throws(() => actions.get(channel)(sender, id), /仅限工坊/);
      }
      await assert.rejects(actions.get('update:check')(sender), /仅限工坊/);
      await assert.rejects(actions.get('app:open-external')(sender, 'https://example.invalid/'), /仅限工坊/);
      assert.throws(() => actions.get('settings:update')(sender, { autoLaunch: true }), /仅限工坊/);
      assert.throws(() => actions.get('pet:patch')(sender, id, { name: 'changed' }), /仅限工坊/);
    }
    const other = { ...event, senderFrame: {} };
    for (const channel of ['pet:patch', 'pet:stow-all', 'pet:duplicate', 'settings:update', 'studio:open', 'studio:profile']) {
      assert.throws(() => actions.get(channel)(other, id, {}), /仅限舞台/);
    }
    const url = 'https://github.com/JensenHeDev/anypet/releases/tag/v' + app.getVersion();
    await actions.get('app:open-external')(workshop, 'https://example.invalid/');
    await actions.get('app:open-external')(workshop, url);
    assert.deepEqual(opened, [url]);
    actions.get('pet:patch')(event, id, { scale: initial[0].scale });
    actions.get('settings:update')(event, { movementMode: 'roam' });
  });
  for (const channel of ['studio:memory', 'studio:memory-options', 'studio:clear-memory', 'studio:replay']) {
    const handle = actions.get(channel);
    assert.throws(() => handle(event, id), /仅限工坊/);
    assert.throws(() => handle({ ...workshop, senderFrame: {} }, id), /仅限工坊/);
  }
  const get = () => actions.get('studio:memory')(workshop, id).memory;
  const options = patch => actions.get('studio:memory-options')(workshop, id, patch);
  assert.deepEqual(get(), { recording: false, invitations: false, days: [], milestones: [] });
  for (const invalid of [null, undefined, 'clear', {}, [], { recording: 1 }, { invitations: true, days: [] }]) {
    assert.equal(options(invalid).ok, false);
  }
  assert.equal(get().recording, false);
  assert.equal(options({ invitations: true }).memory.invitations, false);
  assert.equal(options({ recording: true, invitations: true }).memory.invitations, true);
  assert.equal(actions.get('studio:memory')(workshop, 'not-a-pet').ok, false);
  assert.equal(actions.get('studio:clear-memory')(workshop, 'not-a-pet').ok, false);
  assert.equal(actions.get('studio:clear-memory')(workshop, id).memory.invitations, true);
  assert.equal(options({ recording: false }).memory.invitations, false);

  const play = toy => actions.get('studio:replay')(workshop, id, toy);
  const ticket = () => stage.sent.findLast(([channel]) => channel === 'stage:replay')[1];
  const take = serial => actions.get('stage:take-replay')(event, serial);
  const finish = (serial, result) => actions.get('stage:replay-result')(event, serial, result);
  assert.equal(play('poke'), 'unavailable');
  const first = play('food');
  assert.equal(play('ball'), 'busy');
  const old = ticket();
  finish(old, 'started');
  assert.equal(take(old + 1), null);
  assert.equal(take(old).toy, 'food');
  assert.equal(take(old), null);
  finish(old, 'occupied');
  assert.equal(await first, 'occupied');
  const stale = play('ball');
  key();
  assert.equal(play('box'), 'stowed');
  key();
  assert.equal(take(ticket()), null, 'stow and restore invalidates the pending request');
  assert.equal(await stale, 'expired');
  const locked = play('box');
  item('防误触').click({ checked: true });
  assert.equal(take(ticket()), null);
  assert.equal(await locked, 'expired');
  assert.equal(play('ball'), 'locked');
  item('防误触').click({ checked: false });
  const lost = play('box');
  t.mock.timers.tick(2500);
  assert.equal(await lost, 'expired');
  assert.equal(take(ticket()), null);
  const current = play('box');
  assert.equal(take(ticket()).toy, 'box');
  finish(old, 'busy');
  finish(ticket(), 'started');
  assert.equal(await current, 'started');
  assert.deepEqual(get().days, [], 'manual placement never grants a completion');
  assert.doesNotMatch(JSON.stringify([...stage.sent, ...studio.sent]), /recentActions|lastPlayedAt|milestones|recording|invitations/);
  await t.test('startup discovery reaches the workshop once without forcing a tray notification', async () => {
    const { installerName, assetUrl } = require(path.join(root, 'dist-electron/electron/updateIntegrity.js'));
    const version = app.getVersion().replace(/\d+$/, n => String(Number(n) + 1));
    const name = installerName(version);
    release = { tag_name: 'v' + version, assets: [{ name, browser_download_url: assetUrl(version, name) }] };
    t.mock.timers.tick(2500); // The replay expiry above advanced the first 2.5s.
    await new Promise(resolve => setImmediate(resolve));
    const results = studio.sent.filter(([channel]) => channel === 'update:state');
    assert.equal(results.length, 1);
    assert.equal(results[0][1].fromBackgroundCheck, true);
    assert.equal(results[0][1].stage, 'available');
    assert.equal(notifications.length, 0);
    assert.equal(item('发现新版本').label.includes(version), true);
  });
  item('发现新版本').click();
  assert.deepEqual(studio.sent.at(-1), ['studio:open-modal', 'update']);
  const published = release;
  release = undefined;
  const update = await actions.get('update:check')(workshop, { silent: false });
  assert.equal(update.stage, 'error');

  const read = () => actions.get('state:get')(event);
  const start = (minutes, muted = false) => actions.get('stage:start-focus')(event, minutes, muted);
  const settings = patch => actions.get('settings:update')(workshop, patch);
  await t.test('switching language refreshes both feeds and the entire tray', () => {
    settings({ language: 'en-US' });
    assert.equal(read().settings.language, 'en-US');
    assert.equal(actions.get('studio:state')(workshop).settings.language, 'en-US');
    assert.ok(item('Open AnyPet Studio'));
    assert.ok(item('Play area'));
    assert.ok(item('Quit AnyPet'));
    assert.doesNotMatch(JSON.stringify(menu), /[\u3400-\u9fff]/);
    settings({ language: 'zh-CN' });
    assert.equal(read().settings.language, 'zh-CN');
    assert.ok(item('打开造物工坊'));
  });
  const bodies = () => notifications.map(n => n.body);
  const wake = minutes => {
    wall += minutes * 60_000;
    powerMonitor.emit('resume');
  };
  assert.equal(actions.has('system:notify'), false);
  assert.equal(powerMonitor.listenerCount('resume'), 1);
  settings({ reminders: [
    { id: 'daily', kind: 'daily', enabled: true, time: '08:01', message: '喝水' },
    { id: 'stretch', kind: 'interval', enabled: true, intervalMinutes: 5, message: '活动' },
  ] });
  assert.equal(read().settings.reminders, undefined);
  assert.equal(actions.get('studio:state')(workshop).settings.reminders.length, 2);
  const disk = () => fs.readFileSync(path.join(profile, 'anypet-data', 'state.json'), 'utf8');
  const beforeFocus = disk();
  assert.equal(start(0), false);
  assert.equal(start(25, 'yes'), false);
  const waiting = play('box');
  assert.equal(start(25), true);
  assert.equal(await waiting, 'focusing');
  assert.equal(play('box'), 'focusing');
  assert.equal(start(50), false);
  assert.equal(actions.get('stage:invitation')(event, [id]), null);
  assert.equal(react(event, id, tap), null);
  assert.deepEqual(stage.mouse, inactive);
  assert.deepEqual(read().focus, { endsAt: wall + 25 * 60_000, muted: false });
  assert.equal(actions.get('studio:state')(workshop).focus, undefined);
  assert.equal(actions.get('stage:positions')(event, points), false);
  assert.equal(areaItem('自定义').enabled, false);
  assert.equal(item('召回到当前屏').enabled, false);
  const endFirst = item('提前结束专注');
  assert.match(endFirst.label, /08:25/);
  assert.equal(disk(), beforeFocus);
  move(false);
  assert.deepEqual(stage.mouse, inactive);
  wall += 60_000;
  t.mock.timers.tick(1000);
  assert.deepEqual(bodies(), ['喝水'], 'main timer without renderer polling');
  assert.equal(stage.sent.at(-1)[0], 'stage:bubble');
  assert.equal(stage.sent.at(-1)[1].text, '喝水');
  const sentDuringFocus = stage.sent.length;
  notifications[0].emit('click');
  assert.equal(stage.sent.length, sentDuringFocus);
  settings({ lockedClickThrough: true, soundEnabled: false, autonomousEnabled: false,
    petInteractionsEnabled: false, movementMode: 'ground', bubblesEnabled: false });
  wake(11);
  wake(0);
  assert.deepEqual(bodies(), ['喝水', '活动']);
  key();
  assert.deepEqual(visible(), []);
  const stowedAt = stage.sent.length;
  notifications[1].emit('click');
  assert.equal(stage.sent.length, stowedAt, 'an earlier notification cannot summon stowed pets');
  wake(20);
  assert.equal(read().focus, undefined);
  assert.equal(item('提前结束专注'), undefined);
  key();
  assert.deepEqual(bodies(), ['喝水', '活动']);
  assert.deepEqual(stage.mouse, inactive);
  assert.equal(start(25), false, 'explicit click-through remains locked');
  item('防误触').click({ checked: false });
  assert.equal(start(50, true), true);
  const endSecond = item('提前结束专注');
  assert.match(endSecond.label, /本次静音/);
  endFirst.click();
  assert.ok(read().focus, 'an old tray item cannot end a later session');
  key();
  wake(6);
  key();
  assert.equal(read().focus.muted, true);
  assert.deepEqual(stage.mouse, inactive);
  wake(7);
  assert.deepEqual(bodies(), ['喝水', '活动']);
  endSecond.click();
  assert.equal(read().focus, undefined);
  assert.deepEqual(stage.mouse, forwarding);
  assert.deepEqual(bodies(), ['喝水', '活动']);
  assert.equal(read().settings.autonomousEnabled, false);
  assert.equal(read().settings.movementMode, 'ground');
  assert.equal(read().settings.petInteractionsEnabled, false);
  assert.equal(read().settings.bubblesEnabled, false);
  assert.equal(read().settings.soundEnabled, false);
  assert.doesNotMatch(disk(), /"focus"|"endsAt"|"muted"/);

  settings({ reminders: [] });
  assert.ok(start(3));
  wake(4);
  wake(0);
  assert.equal(read().focus, undefined);
  assert.equal(bodies().filter(text => text.includes('专注结束')).length, 1);

  await t.test('sleep, unplug, midnight, clock correction and tray restore share one reminder delivery', () => {
    const from = stage.sent.length, first = notifications.length;
    const expectAlerts = (...expected) => {
      assert.deepEqual(bodies().slice(first), expected);
      assert.deepEqual(stage.sent.slice(from).filter(([c]) => c === 'stage:bubble').map(([, b]) => b.text), expected);
    };
    displays = [left, primary];
    screen.emit('display-added', {}, left);
    pin('Left').click();
    assert.ok(setArea(event, box));
    const saved = persisted();
    const oldRecall = item('召回到当前屏');
    const oldSummon = item('召唤桌宠归位');
    wall = new Date(2026, 0, 11, 23, 35).getTime(); // Sunday
    settings({ reminders: [
      { id: 'weekday', kind: 'daily', enabled: true, time: '00:00', weekdaysOnly: true, message: '工作日' },
      { id: 'break', kind: 'interval', enabled: true, intervalMinutes: 5, message: '休息' },
    ] });
    assert.ok(start(25));
    assert.match(item('提前结束专注').label, /00:00/);
    powerMonitor.emit('suspend');
    displays = [primary]; // No display event while the machine was sleeping.
    wake(25);
    assert.deepEqual(stage.bounds, home);
    assert.deepEqual(persisted(), saved);
    assert.equal(read().focus, undefined);
    assert.deepEqual(stage.mouse, forwarding);
    const alert = '工作日 · 休息';
    expectAlerts(alert);
    wake(0);
    screen.emit('display-removed', {}, left);
    t.mock.timers.tick(1000);
    item('一键收纳').click();
    oldRecall.click();
    oldSummon.click();
    assert.equal(stage.sent.slice(from).some(([c]) => c === 'stage:summon'), false);
    assert.deepEqual(stage.mouse, inactive);
    displays = [primary, left];
    left.workArea = { ...left.bounds, x: -1240, width: 1240 };
    screen.emit('display-added', {}, left);
    assert.deepEqual(stage.bounds, left.workArea);
    assert.deepEqual(persisted(), saved);
    key();
    assert.deepEqual(read().stageArea, box);
    assert.deepEqual(stage.mouse, forwarding);
    assert.ok(start(25));
    wake(-60);
    assert.match(item('提前结束专注').label, /23:25/);
    wake(60);
    assert.match(item('提前结束专注').label, /00:25/);
    expectAlerts(alert);
    item('提前结束专注').click();
    steady += 5 * 60_000;
    wake(5);
    expectAlerts(alert, '休息');
    assert.ok(start(25));
    key();
    powerMonitor.emit('suspend');
    wake(24 * 60 - 5); // Tuesday midnight, fully stowed
    assert.equal(read().focus, undefined);
    assert.deepEqual(stage.mouse, inactive);
    expectAlerts(alert, '休息');
    item('恢复上次').click();
    key();
    key();
    wake(0);
    expectAlerts(alert, '休息', '工作日');
    assert.deepEqual(persisted(), saved);
    assert.equal(stages, 1);
    assert.deepEqual(studio.getBounds(), oldStudio);
  });
  await t.test('a stale tray action cannot stop a new focus session with the same wall deadline', () => {
    settings({ reminders: [] });
    assert.ok(start(25));
    const oldEnd = item('提前结束专注');
    const deadline = read().focus.endsAt;
    wake(25);
    assert.equal(read().focus, undefined);
    wake(-25);
    assert.ok(start(25, true));
    assert.equal(read().focus.endsAt, deadline);
    const first = notifications.length;
    oldEnd.click();
    assert.deepEqual(read().focus, { endsAt: deadline, muted: true });
    settings({ reminders: [{ id: 'still-muted', kind: 'interval', intervalMinutes: 1,
      enabled: true, message: '保持静音' }] });
    steady += 60_000;
    wake(1);
    assert.equal(notifications.length, first);
    item('提前结束专注').click();
    assert.equal(read().focus, undefined);
  });
  await t.test('a pending timer after suspend cannot lose sleep time following a rollback', () => {
    const first = notifications.length;
    wall = new Date(2026, 0, 13, 8, 0).getTime();
    settings({ reminders: [{ id: 'stretch', kind: 'interval', enabled: true, intervalMinutes: 25, message: '伸展' }] });
    assert.ok(start(25));
    steady += 5 * 60_000;
    wake(-55);
    powerMonitor.emit('suspend');
    t.mock.timers.tick(1000); // Already queued when the OS announced suspend.
    wake(20); // The steady clock stopped during sleep.
    assert.equal(read().focus, undefined);
    assert.deepEqual(bodies().slice(first), ['伸展']);
    wake(60); // Correct the rollback after resume.
    wake(0);
    assert.deepEqual(bodies().slice(first), ['伸展']);
  });
  await t.test('a late tray click on a disconnected display preserves the pin and the play area', () => {
    pin('Left').click();
    const saved = persisted();
    const oldPin = pin('Left');
    displays = [primary];
    screen.emit('display-removed', {}, left);
    oldPin.click();
    assert.deepEqual(stage.bounds, home);
    assert.deepEqual(persisted(), saved);
    displays = [primary, left];
    screen.emit('display-added', {}, left);
    assert.deepEqual(stage.bounds, left.workArea);
    assert.equal(pin('Left').checked, true);
  });
  await t.test('late tray actions cannot reverse a boss-key press at midnight', () => {
    const first = notifications.length;
    wall = new Date(2026, 0, 13, 23, 59).getTime();
    settings({ reminders: [
      { id: 'night', kind: 'daily', enabled: true, time: '00:00', message: '午夜' },
      { id: 'rest', kind: 'interval', enabled: true, intervalMinutes: 1, message: '休息' },
    ] });
    const oldStow = item('一键收纳');
    key();
    const oldRestore = item('恢复上次');
    powerMonitor.emit('suspend');
    wake(1);
    const stowed = stage.sent.length;
    oldStow.click();
    assert.equal(stage.sent.length, stowed, 'stow cannot unexpectedly restore pets or trigger the daily alert');
    assert.deepEqual(stage.mouse, inactive);
    assert.equal(notifications.length, first);
    key();
    const restored = stage.sent.length;
    oldRestore.click();
    assert.equal(stage.sent.length, restored, 'restore cannot unexpectedly stow active pets');
    assert.deepEqual(stage.mouse, forwarding);
    wake(-60);
    wake(60);
    assert.deepEqual(bodies().slice(first), ['午夜']);
    assert.deepEqual(stage.sent.slice(stowed).filter(([c]) => c === 'stage:bubble').map(([, b]) => b.text), ['午夜']);
  });
  await t.test('lock consumes alerts, battery changes are transient and an old timer control is harmless', () => {
    settings({ reminders: [{ id: 'once', enabled: true, kind: 'interval', intervalMinutes: 1, message: '锁屏' }] });
    const first = notifications.length;
    const before = disk();
    for (const name of ['studio:timer', 'studio:pomodoro', 'studio:stop-timer', 'studio:manage-pets']) {
      assert.throws(() => actions.get(name)(event), /仅限工坊/);
    }
    const timer = () => actions.get('studio:timer')(workshop);
    assert.ok(actions.get('studio:pomodoro')(workshop, { work: 1, rest: 1, rounds: 2 }));
    const initialTimer = timer();
    assert.ok(item('结束番茄钟'));
    powerMonitor.emit('on-battery');
    assert.equal(read().onBattery, true);
    powerMonitor.emit('lock-screen');
    assert.deepEqual(read().pets, []);
    wake(1);
    assert.equal(timer().session.pomodoro.phase, 'rest');
    assert.equal(actions.get('stage:invitation')(event, [id]), null);
    assert.equal(actions.get('stage:positions')(event, points), false);
    assert.equal(actions.get('stage:reaction')(event, id, { mood: 'happy' }), null);
    assert.equal(actions.get('stage:begin-catch')(event, initial[0].id, initial[1].id), null);
    assert.equal(play('ball'), 'locked');
    powerMonitor.emit('unlock-screen');
    assert.equal(timer().session.pomodoro.phase, 'rest');
    assert.ok(read().pets.length);
    assert.equal(read().focus, undefined);
    assert.equal(actions.get('studio:stop-timer')(workshop, initialTimer.revision), false);
    assert.ok(actions.get('studio:stop-timer')(workshop, timer().revision));
    powerMonitor.emit('on-ac');
    assert.equal(read().onBattery, false);
    assert.equal(notifications.length, first);
    assert.equal(disk(), before);
  });
  await t.test('an automatic work phase retires a replay requested at the end of a break', async () => {
    settings({ reminders: [], lockedClickThrough: false });
    assert.ok(actions.get('studio:pomodoro')(workshop, { work: 1, rest: 1, rounds: 2 }));
    wake(1);
    const replay = play('ball');
    const pendingTicket = ticket();
    wake(1);
    assert.equal(take(pendingTicket), null);
    assert.equal(await replay, 'focusing');
    const current = actions.get('studio:timer')(workshop);
    assert.ok(actions.get('studio:stop-timer')(workshop, current.revision));
  });
  await t.test('English notification titles keep user reminders verbatim and localize focus alerts', () => {
    const first = notifications.length;
    settings({ language: 'en-US', reminders: [
      { id: 'literal', enabled: true, kind: 'interval', intervalMinutes: 1, message: '衣柜' },
    ] });
    wake(1);
    assert.equal(notifications[first].title, 'AnyPet reminder');
    assert.deepEqual(bodies().slice(first), ['衣柜']);
    assert.equal(stage.sent.at(-1)[1].text, '衣柜');
    settings({ reminders: [] });
    assert.equal(start(1), true);
    wake(1);
    assert.deepEqual(bodies().slice(first), ['衣柜', 'Focus complete. Stretch a little!']);
    settings({ language: 'zh-CN' });
  });
  await t.test('closed studio uses one notification and opens the update center only on click', async () => {
    const first = notifications.length;
    const previous = studio;
    release = published;
    const background = actions.get('update:check')(workshop, { silent: true });
    studio.emit('closed');
    await background;
    await assert.rejects(actions.get('update:check')(workshop, { silent: true }), /仅限工坊/);
    assert.equal(notifications.length, first + 1);
    assert.equal(studio, previous);
    assert.equal(read().settings.lastUpdatePromptVersion, undefined);
    notifications[first].emit('click');
    assert.notEqual(studio, previous);
    assert.equal(new URL(studio.url).searchParams.get('update'), '1');
  });
  item('退出').click();
  assert.equal(shortcuts.size, 0);
});
