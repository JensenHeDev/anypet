// Offline studio integration, using the packaged origin, actual WASM, and an
// in-memory ONNX graph with the same input and output shapes as IS-Net.
const { app, BrowserWindow, ipcMain, net, protocol, session } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const assert = require('node:assert/strict');
const { onnx } = require('../node_modules/onnxruntime-web/lib/onnxjs/ort-schema/protobuf/onnx.js');
const project = path.resolve(__dirname, '..');
const root = process.env.ANYPET_TEST_APP || project;
const dist = path.join(root, 'dist');
const tmp = fs.mkdtempSync(path.join(project, 'build', 'anypet-workshop-'));
for (const key of ['appData', 'desktop', 'userData', 'sessionData']) app.setPath(key, tmp);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
protocol.registerSchemesAsPrivileged([{ scheme: 'app', privileges: {
  standard: true, secure: true, supportFetchAPI: true, corsEnabled: true, stream: true,
} }]);
const { PetStore } = require(path.join(root, 'dist-electron/electron/petStore.js'));
const { registerWindowIpc } = require(path.join(root, 'dist-electron/electron/windowIpc.js'));
const version = require(path.join(root, 'package.json')).version;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));

function fixtureModel() {
  const tensor = (name, channels) => ({ name, type: { tensorType: {
    elemType: 1, shape: { dim: [1, channels, 1024, 1024].map(dimValue => ({ dimValue })) },
  } } });
  const graph = {
    name: 'local-alpha', input: [tensor('input', 3)], output: [tensor('output', 1)],
    node: [
      { opType: 'ReduceMean', input: ['input'], output: ['gray'], attribute: [{ name: 'axes', type: 7, ints: [1] }] },
      { opType: 'Sigmoid', input: ['gray'], output: ['output'] },
    ],
  };
  return Array.from(onnx.ModelProto.encode({ irVersion: 8, opsetImport: [{ version: 13 }], graph }).finish());
}

async function run() {
  const store = new PetStore({ appData: tmp, userData: tmp, version });
  store.loadState();
  store.updateSettings({ lastSeenVersion: version, starPromptDismissed: true, reminders: [] });
  const settings = { provider: 'volcengine', baseUrl: 'https://example.invalid/test', model: 'fixture' };
  assert.equal(store.changeAi({ action: 'session', settings, replacement: 'virtual-workshop' }).ok, true);
  let studioWin;
  registerWindowIpc(() => ({ store, studioWin }));
  ipcMain.handle('update:get-state', () => ({ currentVersion: version, stage: 'idle' }));
  ipcMain.handle('studio:consume-pending-import', () => null);
  const remote = [], local = [], posts = [], errors = [];
  let reply = () => new Response('rejected', { status: 400 });
  globalThis.fetch = async (url, init) => {
    assert.equal(url, settings.baseUrl + '/images/generations');
    assert.equal(init.method, 'POST');
    posts.push(JSON.parse(init.body).image);
    return reply();
  };
  session.defaultSession.webRequest.onBeforeRequest((details, done) => {
    const url = new URL(details.url);
    if (/^https?:$/.test(url.protocol)) {
      remote.push(url.hostname);
      return done({ cancel: true });
    }
    done({});
  });
  protocol.handle('app', req => {
    const filename = path.resolve(dist, '.' + new URL(req.url).pathname);
    assert.ok(filename.startsWith(dist + path.sep));
    assert.ok(fs.existsSync(filename), 'Missing local asset ' + path.basename(filename));
    local.push(path.basename(filename));
    return net.fetch(pathToFileURL(filename).href);
  });
  const evaluate = (fn, ...args) => studioWin.webContents.executeJavaScript(
    '(' + fn + ')(...' + JSON.stringify(args) + ')');
  const wait = async (fn, message) => {
    for (let i = 0; i < 160; i++) {
      if (await fn()) return;
      await pause(40);
    }
    const status = await evaluate(() => document.querySelector('.cutout-status')?.innerText);
    throw new Error(message + ' (' + status + ')');
  };
  const includes = text => evaluate(text => document.body.innerText.includes(text), text);
  const see = text => wait(() => includes(text), text);
  const click = async text => {
    await wait(() => evaluate(text => {
      const b = [...document.querySelectorAll('button:enabled')].find(el => el.innerText.includes(text));
      if (b) b.click();
      return !!b;
    }, text), text);
    await pause(50);
  };
  const connectivity = online => evaluate(value => {
    Object.defineProperty(navigator, 'onLine', { value, configurable: true });
    window.dispatchEvent(new Event(value ? 'online' : 'offline'));
  }, online);
  const canvas = () => evaluate(() => document.querySelector('canvas').toDataURL());
  const attempts = () => evaluate(() => window.downloads);
  const open = async (online = true) => {
    studioWin?.destroy();
    studioWin = new BrowserWindow({ width: 920, height: 640, show: false, frame: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true,
        nodeIntegration: false, preload: path.join(root, 'dist-electron/electron/preload.js') } });
    studioWin.webContents.on('console-message', (_, level) => { if (level >= 3) errors.push(level); });
    await studioWin.loadURL('app://bundle/index.html?view=studio');
    await see('草稿箱');
    await connectivity(online);
    const reference = await evaluate(model => {
      const native = window.fetch.bind(window);
      window.downloads = 0;
      window.fetch = async (url, options) => {
        const resource = new URL(url);
        if (window.noWasm && resource.pathname.endsWith('.wasm')) return new Response('', { status: 404 });
        if (resource.protocol === 'app:') return native(url, options);
        window.downloads++;
        if (!navigator.onLine || resource.hostname !== 'staticimgly.com') throw new TypeError();
        if (resource.pathname.endsWith('/resources.json')) {
          return Response.json({ '/models/isnet_fp16': { size: model.length,
            chunks: [{ name: 'model', offsets: [0, model.length] }] } });
        }
        if (!window.allowDownload) return new Promise((_, reject) => {
          options.signal.addEventListener('abort', () => reject(new DOMException('aborted', 'AbortError')));
        });
        return new Response(new Uint8Array(model));
      };
      const c = document.createElement('canvas');
      c.width = 160;
      c.height = 80;
      const ctx = c.getContext('2d');
      ctx.fillStyle = 'white';
      ctx.fillRect(0, 0, 160, 80);
      ctx.fillStyle = '#808080';
      ctx.fillRect(20, 10, 120, 60);
      const dt = new DataTransfer();
      const bytes = Uint8Array.from(atob(c.toDataURL().split(',')[1]), ch => ch.charCodeAt(0));
      dt.items.add(new File([bytes], 'local.png', { type: 'image/png' }));
      const input = document.querySelector('input[type=file]');
      input.files = dt.files;
      input.dispatchEvent(new Event('change', { bubbles: true }));
      return c.toDataURL('image/jpeg', 0.92);
    }, fixtureModel());
    await see('AI 智能抠图');
    return reference;
  };

  const original = await open();
  await see('模型未下载');
  await click('纯色秒抠');
  await click('橡皮擦');
  const unpainted = await canvas();
  await evaluate(() => {
    const c = document.querySelector('canvas');
    const r = c.getBoundingClientRect();
    for (const type of ['mousedown', 'mouseup']) c.dispatchEvent(new MouseEvent(type, {
      bubbles: true, clientX: r.left + r.width / 2, clientY: r.top + r.height / 2,
    }));
  });
  const painted = await canvas();
  assert.ok(painted !== unpainted);
  assert.ok(!local.some(file => /cutoutInference|\.wasm$/.test(file)));
  assert.equal(await attempts(), 0);
  await click('AI 智能抠图');
  await see('模型下载中');
  await see('运行时已就绪');
  await wait(async () => await attempts() === 2, 'chunk started');
  await connectivity(false);
  await see('模型下载失败');
  assert.ok(await canvas() === painted);
  await click('撤销');
  assert.ok(await canvas() === unpainted);
  await click('转卡通桌宠');
  await click('黏土手办');
  await see('未发送图片');
  assert.equal(posts.length, 0);
  await connectivity(true);
  await click('AI 智能抠图');
  await click('停止下载');
  await see('模型下载已停止');
  await see('已保留当前编辑');
  assert.equal(await attempts(), 4);
  assert.ok(await canvas() === unpainted);
  console.log('PASS app origin, lazy WASM, interrupted download, brush undo, offline redraw blocked and manual stop');

  await click('黏土手办');
  await see('确认在线重绘');
  const dialog = await evaluate(() => {
    const el = document.querySelector('dialog.redraw[open]');
    const rect = el.getBoundingClientRect();
    return { text: el.innerText, photo: el.querySelector('img').src, focus: document.activeElement.innerText,
      fits: el.scrollWidth <= el.clientWidth && rect.top >= 0 && rect.bottom <= innerHeight };
  });
  for (const label of ['火山方舟', 'https://example.invalid', '原照', 'API 费用', '四姿态', '不会自动重试']) {
    assert.ok(dialog.text.includes(label), label);
  }
  assert.ok(dialog.fits && dialog.photo === original && !dialog.text.includes('virtual-workshop'));
  assert.equal(dialog.focus, '取消');
  await click('取消');
  assert.ok(await canvas() === unpainted);
  assert.equal(posts.length, 0);
  await click('单图贴纸');
  await click('日漫萌系');
  await see('确认在线重绘');
  await connectivity(false);
  await see('离线 ·');
  assert.equal(await includes('确认在线重绘'), false);
  await connectivity(true);
  await click('日漫萌系');
  await evaluate(() => {
    const button = document.querySelector('dialog.redraw .primary');
    button.click();
    button.click();
  });
  await see('未自动重试');
  assert.equal(posts.length, 1);
  assert.ok(posts[0] === original && await canvas() === unpainted);
  let finish;
  reply = () => new Promise(resolve => { finish = resolve; });
  await click('日漫萌系');
  await click('确认发送并重绘');
  await wait(() => !!finish, 'pending redraw');
  await connectivity(false);
  await see('未自动重试');
  await click('恢复画笔');
  const success = () => Response.json({ data: [{ b64_json: painted.split(',')[1] }] });
  finish(success());
  await pause(150);
  assert.ok(await canvas() === unpainted);
  assert.equal(posts.length, 2);
  await connectivity(true);
  reply = success;
  await click('日漫萌系');
  await click('确认发送并重绘');
  await see('重新生成');
  assert.ok(await canvas() === painted);
  await click('重新生成');
  await see('确认在线重绘');
  await click('取消');
  await connectivity(false);
  await click('还原原图');
  await click('转卡通桌宠');
  await click('日漫萌系');
  assert.ok(await canvas() === painted);
  assert.equal(posts.length, 3);
  assert.ok(posts.every(photo => photo === original));
  console.log('PASS exact photo preview and recipient, cancel, single POST, disconnect, late reply, regenerate and offline cache');

  await connectivity(true);
  await evaluate(() => { window.allowDownload = true; });
  await click('AI 智能抠图');
  await see('模型已缓存');
  await see('重新抠图');
  const inferred = await canvas();
  const mask = await evaluate(() => {
    const ctx = document.querySelector('canvas').getContext('2d');
    return [80, 5].map(x => ctx.getImageData(x, 40, 1, 1).data[3]);
  });
  assert.deepEqual(mask, [128, 158]);
  assert.equal(await attempts(), 6);
  await open(false);
  await see('模型已缓存');
  await evaluate(() => { window.noWasm = true; });
  const initial = await canvas();
  await click('AI 智能抠图');
  await see('运行时不可用');
  await see('模型已缓存');
  assert.ok(await canvas() === initial);
  await evaluate(() => { window.noWasm = false; });
  await click('AI 智能抠图');
  await see('重新抠图');
  assert.ok(await canvas() === inferred);
  assert.equal(await attempts(), 0);
  assert.equal(posts.length, 3);
  console.log('PASS manual retry, model commit, missing runtime, real CPU inference and cold offline reuse');

  // Replace only this test profile's model with the same number of bad bytes.
  await evaluate(() => new Promise((resolve, reject) => {
    const db = indexedDB.open('anypet-cutout');
    db.onerror = () => reject(db.error);
    db.onsuccess = () => {
      const tx = db.result.transaction('models', 'readwrite');
      const cursor = tx.objectStore('models').openCursor();
      cursor.onsuccess = () => {
        if (!cursor.result) { tx.abort(); return; }
        const { size } = cursor.result.value;
        cursor.result.update({ model: new Blob([new Uint8Array(size)]), size });
      };
      tx.oncomplete = () => { db.result.close(); resolve(); };
      tx.onabort = () => reject(tx.error);
    };
  }));
  await open(false);
  await click('AI 智能抠图');
  await see('模型缓存损坏');
  assert.equal(await attempts(), 0);
  assert.ok(await canvas() === initial);
  await open();
  await see('模型未下载');
  await evaluate(() => {
    window.allowDownload = true;
    const put = IDBObjectStore.prototype.put;
    IDBObjectStore.prototype.put = function (...args) {
      if (this.name === 'models') throw new DOMException('fixture', 'QuotaExceededError');
      return put.apply(this, args);
    };
  });
  await click('AI 智能抠图');
  await see('模型仅本次可用');
  await see('重新抠图');
  assert.ok(await canvas() === inferred);
  await click('重新抠图');
  await wait(() => evaluate(() => !![...document.querySelectorAll('button:enabled')]
    .find(b => b.innerText.includes('重新抠图'))), 'session reuse');
  assert.equal(await attempts(), 2);
  await open(false);
  await see('模型未下载');
  await click('AI 智能抠图');
  await see('联网后可下载');
  assert.equal(await attempts(), 0);
  assert.equal(posts.length, 3);
  assert.deepEqual(remote, []);
  assert.deepEqual(errors, []);
  console.log('PASS corrupt model evicted, quota failure allows current session only, no remote requests');
}

const timeout = setTimeout(() => { console.error('Workshop timeout'); app.exit(1); }, 45000);
app.whenReady().then(run).then(() => { clearTimeout(timeout); app.exit(0); }, error => {
  console.error(error);
  app.exit(1);
});
