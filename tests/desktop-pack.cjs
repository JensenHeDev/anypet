// Real preload, Studio, native decoders and on-disk storage. Only the file
// picker is replaced. No operating system dialogs, network or user profile.
const { app, BrowserWindow, ipcMain, session, nativeImage } = require('electron');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const project = path.resolve(__dirname, '..');
const root = process.env.ANYPET_TEST_APP || project;
const tmp = fs.mkdtempSync(path.join(project, 'build', 'anypet-pack-'));
for (const key of ['appData', 'desktop', 'userData', 'sessionData']) app.setPath(key, tmp);
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const electronDir = path.join(root, 'dist-electron/electron');
const { PetStore } = require(path.join(electronDir, 'petStore.js'));
const { registerWindowIpc } = require(path.join(electronDir, 'windowIpc.js'));
const { parsePack } = require(path.join(electronDir, 'petPack.js'));
const version = require(path.join(root, 'package.json')).version;
const pause = ms => new Promise(resolve => setTimeout(resolve, ms));
async function wait(fn, label) {
  for (let i = 0; i < 100; i++) {
    if (await fn()) return;
    await pause(40);
  }
  throw Error('Timed out waiting for ' + label);
}

async function run() {
  const problems = [];
  session.defaultSession.webRequest.onBeforeRequest((req, done) => {
    const remote = /^https?:/.test(req.url);
    if (remote) problems.push('network');
    done({ cancel: remote });
  });
  const paths = { userData: tmp, appData: tmp, version };
  const store = new PetStore(paths);
  const [cat, mug] = store.loadState().pets;
  store.updateSettings({ language: 'zh-CN' });
  store.updateSettings({ lastSeenVersion: version, reminders: [] });
  const dir = store.recoveryDirectory;
  const files = () => Object.fromEntries(fs.readdirSync(dir, { recursive: true }).sort()
    .filter(n => fs.statSync(path.join(dir, n)).isFile()).map(n => [n, fs.readFileSync(path.join(dir, n))]));
  const file = path.join(tmp, 'fixture.anypet');
  const pick = () => ({ canceled: false, filePaths: [file] });
  let picker = pick;
  const create = () => {
    const win = new BrowserWindow({ width: 920, height: 640, frame: false, show: false,
      webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true, nodeIntegration: false,
        preload: path.join(electronDir, 'preload.js') } });
    win.webContents.on('console-message', (_, level) => { if (level >= 3) problems.push('renderer'); });
    return win;
  };
  const studioWin = create(), stageWin = create();
  const spawned = [], states = [];
  const send = stageWin.webContents.send.bind(stageWin.webContents);
  stageWin.webContents.send = (name, data) => {
    if (name === 'stage:spawn-impulse') spawned.push(data);
    if (name === 'state:changed') states.push(data);
    send(name, data);
  };
  const bridge = registerWindowIpc(() => ({ store, studioWin, stageWin }),
    async () => ({ canceled: false, filePath: file }), undefined, async (win, options) => {
      assert.equal(win, studioWin);
      assert.deepEqual(options.filters[0].extensions, ['anypet']);
      return picker();
    });
  ipcMain.handle('update:get-state', () => ({ currentVersion: version, stage: 'idle' }));
  ipcMain.handle('studio:consume-pending-import', () => null);
  await studioWin.loadFile(path.join(root, 'dist/index.html'), { query: { view: 'studio' } });
  await stageWin.loadURL('about:blank');
  const web = (fn, ...args) => studioWin.webContents.executeJavaScript('(' + fn + ')(...' + JSON.stringify(args) + ')');
  const click = async label => {
    await wait(() => web(text => {
      const b = [...document.querySelectorAll('button')].find(b => b.innerText.includes(text) && !b.disabled);
      if (!b) return false;
      b.focus();
      b.click();
      return true;
    }, label), label);
  };
  const visible = () => web(() => !!document.querySelector('dialog.pack-preview[open]'));
  const opened = async () => {
    await click('导入宠物包');
    await wait(visible, 'preview');
  };
  const closed = () => wait(async () => !await visible(), 'preview closed');
  const check = key => web(name => document.querySelector('dialog input[name="' + name + '"]').click(), key);
  const preview = () => web(() => window.anypet.previewPetPack());
  const commit = (id, opts = {}) => web((id, opts) => window.anypet.importPetPack(id, opts), id, opts);
  await click('衣柜 (');
  const before = files();
  picker = () => ({ canceled: true, filePaths: [] });
  await click('导入宠物包');
  await wait(() => web(() => !document.querySelector('[aria-disabled=true]') &&
    document.body.innerText.includes('导入宠物包')), 'file picker canceled');
  assert.equal(await visible(), false);
  picker = pick;
  const make = (value, width = 172, height = 102) =>
    nativeImage.createFromBitmap(Buffer.alloc(width * height * 4, value), { width, height });
  const image = make(255);
  const photo = 'data:image/jpeg;base64,' + make(180, 301, 200).toJPEG(87).toString('base64');
  const poses = { idle: image.toDataURL(), walk: make(195).toDataURL(),
    sleep: make(101).toDataURL(), happy: make(218).toDataURL() };
  const pet = {
    ...cat, active: true, clonedFrom: mug.id, imageDataUrl: make(241).toDataURL(),
    name: '分享预览测试', width: 172, height: 102, poses, originalImageDataUrl: photo,
    personality: 'proud', liveliness: 'hyper', customLines: ['只随勾选保存'],
    progress: { points: 37, counts: { ball: 3 }, partnerships: ['ignored'] },
    memory: { recording: true }, invitations: true, partnerships: ['ignored'],
  };
  const save = (value, version = 1) => fs.writeFileSync(file, JSON.stringify({ format: 'anypet-pack', version, pet: value }));
  save(pet, 2);
  await click('导入宠物包');
  await wait(() => web(() => document.querySelector('[role=alert]')?.innerText.includes('版本')), 'version error');
  assert.equal(await visible(), false);
  const damaged = image.toPNG();
  damaged[damaged.length - 19] ^= 1;
  const invalid = 'data:image/png;base64,' + damaged.toString('base64');
  save({ ...pet, poses: { ...poses, sleep: invalid } });
  assert.match((await preview()).error, /睡觉姿态.*损坏/);
  // SOF dimensions pass preflight, but there is no scan for the decoder.
  save({ ...pet, originalImageDataUrl: 'data:image/jpeg;base64,' +
    Buffer.from('ffd8ffc0000b080003000301011100ffd9', 'hex').toString('base64') });
  assert.match((await preview()).error, /原照.*解码/);
  save({ ...pet, imageDataUrl: make(255, 4097, 1).toDataURL() });
  assert.match((await preview()).error, /4096/);
  // Enlarge a valid JPEG with bounded application segments. The size limit
  // counts repeated slots too, irrespective of later on-disk deduplication.
  const jpeg = image.toJPEG(85), segment = Buffer.alloc(65537);
  segment.writeUInt32BE(0xffefffff);
  const large = 'data:image/jpeg;base64,' + Buffer.concat([
    jpeg.subarray(0, 2), ...Array(175).fill(segment), jpeg.subarray(2),
  ]).toString('base64');
  assert.throws(() => parsePack({ format: 'anypet-pack', version: 1,
    pet: { imageDataUrl: large, poses: { idle: large, walk: large } } }), /32 MiB/);
  assert.deepEqual(files(), before);
  console.log('PASS picker cancel, version, corrupt pose, JPEG decode, PNG dimensions and aggregate image limit');

  save(pet);
  const summary = (await preview()).preview;
  assert.equal(summary.points, 37);
  assert.equal(summary.lineCount, 1);
  assert.ok(summary.hasOriginal && !JSON.stringify(summary).includes(photo));
  assert.doesNotMatch(JSON.stringify(summary), /只随勾选保存|starter-|ignored|filePath/);
  assert.equal((await commit('stale')).ok, false);
  await web(id => window.anypet.cancelPetPack(id), summary.id);
  assert.equal((await commit(summary.id)).ok, false);
  const stale = (await preview()).preview;
  const newer = (await preview()).preview;
  assert.equal((await commit(stale.id)).ok, false);
  assert.equal((await commit(newer.id, { active: 'true' })).ok, false);
  assert.equal((await commit(newer.id)).ok, false);
  const closing = (await preview()).preview;
  bridge.releaseStudio();
  assert.equal((await commit(closing.id)).ok, false);
  let release;
  picker = () => new Promise(resolve => { release = resolve; });
  const resolving = preview();
  await wait(() => !!release, 'delayed file picker');
  bridge.releaseStudio();
  release(pick());
  assert.equal((await resolving).canceled, true);
  picker = pick;
  await opened();
  await wait(() => web(() => {
    const d = document.querySelector('dialog');
    const images = [...d.querySelectorAll('img')];
    return images.length === 5 && images.every(i => i.complete && i.naturalWidth > 0 && i.naturalWidth <= 144);
  }), 'decoded thumbnails');
  assert.ok(await web(() => {
    const d = document.querySelector('dialog'), rect = d.getBoundingClientRect();
    return d.contains(document.activeElement) && rect.top >= 0 && rect.bottom <= innerHeight && d.scrollWidth <= d.clientWidth &&
      d.querySelector('footer').getBoundingClientRect().bottom <= innerHeight &&
      [...d.querySelectorAll('input')].every(i => !i.checked && !i.disabled) &&
      ['含原照', '1 条', '37 / 100', '傲娇', '导入衣柜'].every(s => d.innerText.includes(s));
  }));
  await check('original');
  await check('progress');
  await click('只导入外观');
  assert.ok(await web(() => !document.querySelector('dialog input:checked')));
  await web(() => document.querySelector('dialog').dispatchEvent(new Event('cancel', { cancelable: true })));
  await closed();
  assert.ok(await web(() => document.activeElement.innerText.includes('导入宠物包')));
  await opened();
  await click('取消');
  await closed();
  assert.deepEqual(files(), before);
  assert.equal(states.length + spawned.length, 0);
  console.log('PASS single-use preview, late picker, no private payload, decoded previews at 920x640, reset and cancel focus');

  await opened();
  save(mug); // The original immutable preview must be committed.
  await click('导入衣柜');
  await closed();
  const first = store.loadState().pets[0];
  assert.equal(first.name, pet.name);
  assert.deepEqual(first.poses, poses);
  assert.deepEqual([first.active, first.personality, first.liveliness], [false, 'curious', 'normal']);
  assert.ok(!first.clonedFrom && !first.progress && !first.customLines && !store.hasOriginal(first));
  assert.ok(!states.at(-1).pets.some(p => p.id === first.id) && !spawned.length);
  assert.ok(await web(() => [...document.querySelectorAll('[role=status]')].some(el =>
    el.getClientRects().length && el.innerText.includes('加入衣柜'))));
  await opened();
  assert.deepEqual(await web(() => [...document.querySelectorAll('dialog input:disabled')].map(i => i.name)),
    ['original', 'lines', 'progress']);
  assert.equal(await web(() => document.querySelectorAll('dialog figure small').length), 4);
  await click('取消');
  await closed();
  save(pet);
  await opened();
  for (const key of ['behavior', 'original', 'lines', 'progress', 'active']) await check(key);
  await click('导入并投放');
  await closed();
  const fresh = new PetStore(paths), second = fresh.loadState().pets[0];
  assert.deepEqual(spawned, [second.id]);
  assert.deepEqual([second.active, second.personality, second.liveliness], [true, 'proud', 'hyper']);
  assert.equal(fresh.petDetails(second.id, true).originalImageDataUrl, photo);
  assert.equal(second.progress.counts.ball, 3);
  assert.deepEqual(second.customLines, pet.customLines);
  assert.equal(fresh.getMemory(second.id).recording, false);
  assert.deepEqual(fresh.partnerCounts(second.id), []);
  assert.equal(new Set([first.id, second.id, cat.id, mug.id]).size, 4);
  assert.ok(states.at(-1).pets.some(p => p.id === second.id) && !JSON.stringify(states).includes(photo));
  assert.doesNotMatch(fs.readFileSync(path.join(dir, 'state.json'), 'utf8'), /ignored|partnerships|invitations|recording/);
  console.log('PASS stable v1 appearance, optional content, new identities, wardrobe default and one requested spawn');

  const all = { original: true, lines: true, progress: true };
  assert.ok((await web((id, options) => window.anypet.exportPetPack(id, options), second.id, all)).ok);
  const actual = (await preview()).preview;
  assert.ok(actual.hasOriginal && actual.points === 37 && actual.lineCount === 1);
  const selected = await commit(actual.id, { lines: true });
  assert.ok(selected.ok);
  assert.equal((await commit(actual.id, all)).ok, false);
  const third = store.loadState().pets[0];
  assert.deepEqual(third.customLines, pet.customLines);
  assert.ok(!third.active && !third.progress && !store.hasOriginal(third));
  assert.deepEqual(spawned, [second.id]);
  const beforeFailure = files();
  const failed = (await preview()).preview;
  store.beginRecovery();
  assert.equal((await commit(failed.id, all)).ok, false);
  store.closeRecovery();
  assert.equal((await commit(failed.id, all)).ok, false);
  assert.deepEqual(files(), beforeFailure);
  assert.deepEqual(problems, []);
  bridge.pauseSchedule();
  console.log('PASS real v1 re-export, lines only, consumed confirmation, recovery refusal and no network');
}

const watchdog = setTimeout(() => { console.error('Timed out: sharing preview'); app.exit(1); }, 35000);
app.whenReady().then(run).then(() => { clearTimeout(watchdog); app.exit(0); },
  error => { console.error(error); app.exit(1); });
