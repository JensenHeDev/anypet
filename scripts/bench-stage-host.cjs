const { app, BrowserWindow, ipcMain, session } = require('electron');
const { setTimeout: sleep } = require('node:timers/promises');
const { execFileSync } = require('node:child_process');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const [root, mode] = process.argv.slice(2);
const quick = mode === '--quick';
const warm = quick ? 2500 : 30000;
const duration = quick ? 4500 : 180000;
const version = require(path.join(root, 'package.json')).version;
const { createStarterPets } = require(path.join(root, 'starterPets.cjs'));
const data = fs.mkdtempSync(path.join(root, 'profile-'));
for (const key of ['appData', 'userData', 'sessionData', 'desktop']) app.setPath(key, data);
app.commandLine.appendSwitch('force-device-scale-factor', '1');
app.disableHardwareAcceleration();
app.on('window-all-closed', () => {});
const power = () => execFileSync('powercfg', ['/getactivescheme'], { windowsHide: true })
  .toString().match(/[0-9a-f-]{36}/i)?.[0];
const plan = power();
assert.ok(plan);
const settings = { groundOffset: 0, movementMode: 'ground', reminders: [], soundEnabled: false,
  lockedClickThrough: false, autonomousEnabled: false, petInteractionsEnabled: false,
  bubblesEnabled: false, lastSeenVersion: version };
const states = new Map();
const quantile = (list, q) => list.length ? list.sort((a, b) => a - b)[Math.ceil(list.length * q) - 1] : null;
const report = { version, electron: process.versions.electron, warm, duration, plan, studio: [], rows: [] };
function save() {
  fs.writeFileSync(path.join(root, 'results.json'), JSON.stringify(report, null, 2) + '\n');
}
async function open(view, count) {
  const start = performance.now();
  const win = new BrowserWindow({ show: false, width: 1600, height: 900, frame: false, transparent: view === 'stage',
    webPreferences: { offscreen: true, backgroundThrottling: false, contextIsolation: true,
      nodeIntegration: false, preload: path.join(root, 'preload.cjs') } });
  const web = win.webContents;
  web.setFrameRate(60);
  const pets = Array.from({ length: count }, (_, i) => ({ ...createStarterPets(1)[0], id: 'pet' + i }));
  states.set(web, { settings, pets });
  web.on('console-message', (_, level, message) => {
    if (level >= 3) throw Error(message.slice(0, 150));
  });
  await win.loadFile(path.join(root, 'dist/index.html'), { query: { view } });
  const run = js => web.executeJavaScript(js);
  await run(`new Promise((resolve, reject) => {
    const check = () => {
      if (innerWidth !== 1600 || innerHeight !== 900 || devicePixelRatio !== 1) reject(Error('Unexpected viewport'));
      else if (${view === 'stage' ? 'window.probe?.frames.length' : "document.querySelector('input[type=file]')"}) resolve();
      else if (performance.now() > 10000) reject(Error('View timeout'));
      else requestAnimationFrame(check);
    };
    check();
  })`);
  return { win, web, run, count, pid: web.getOSProcessId(), openMs: Math.round(performance.now() - start) };
}
async function setup({ web, run }, scene) {
  if (scene === 'stowed') {
    web.send('state:changed', { settings, pets: version === '1.4.0'
      ? states.get(web).pets.map(p => ({ ...p, active: false })) : [] });
  }
  if (scene === 'drag') {
    assert.ok(await run('probe.drag()'), 'Drag missed the pet');
    await run(`setInterval(() => {
      const t = performance.now() / 1000;
      document.querySelector('canvas').dispatchEvent(new MouseEvent('mousemove', {
        bubbles: true, clientX: 800 + 450 * Math.sin(t), clientY: 450 + 180 * Math.cos(2 * t)
      }));
    }, 16)`);
  }
  if (scene === 'ball') await run('probe.ball(); setInterval(probe.ball, 100)');
}
async function measure(scene, trial) {
  const group = await Promise.all([1, 5, 10].map(n => open('stage', n)));
  assert.equal(new Set(group.map(w => w.pid)).size, group.length);
  await sleep(1800);
  await Promise.all(group.map(w => setup(w, scene)));
  await sleep(warm);
  for (const w of group) {
    assert.equal(await w.run('probe.count()'), scene === 'stowed' ? 0 : w.count);
    w.cpu = [];
    w.memory = [];
  }
  app.getAppMetrics();
  await Promise.all(group.map(w => w.run('probe.reset(); probe.start = performance.now()')));
  const end = performance.now() + duration;
  for (let i = 0; i < Math.ceil(duration / 1000); i++) {
    await sleep(Math.max(0, Math.min(1000, end - performance.now())));
    const metrics = app.getAppMetrics();
    for (const w of group) {
      const m = metrics.find(p => p.pid === w.pid);
      w.cpu.push(m.cpu.percentCPUUsage);
      w.memory.push(m.memory.workingSetSize / 1024);
    }
  }
  await sleep(Math.max(0, Math.ceil(end - performance.now())));
  const rows = await Promise.all(group.map(async w => {
    const { frames, wakes, catches, dragFrames, ms } = await w.run(
      '({ frames:probe.frames, wakes:probe.wakes, catches:probe.catches, dragFrames:probe.dragFrames, ms:performance.now()-probe.start })');
    assert.ok(ms >= duration - 2 && ms < duration + 3000, 'Sample interrupted');
    assert.ok(scene === 'stowed' || frames.length > duration / 100);
    if (scene === 'ball' && !quick) assert.ok(catches > 10);
    if (scene === 'drag') assert.equal(dragFrames, frames.length);
    if (scene === 'stowed' && version !== '1.4.0') assert.equal(wakes, 0);
    const row = { scene, trial, pets: w.count, openMs: w.openMs, ms: Math.round(ms), wakes, frames: frames.length,
      catches, dragFrames, cpu: +quantile(w.cpu, 0.5).toFixed(4), peakMiB: +Math.max(...w.memory).toFixed(1),
      p95: frames.length ? +quantile(frames, 0.95).toFixed(3) : null };
    states.delete(w.web);
    w.win.destroy();
    return row;
  }));
  assert.equal(power(), plan);
  report.rows.push(...rows);
  save();
  console.log(scene, trial, rows.map(r => [r.pets, r.wakes, r.frames, r.catches, r.cpu, r.peakMiB, r.p95].join('/')).join(' '));
}
app.whenReady().then(async () => {
  session.defaultSession.webRequest.onBeforeRequest({ urls: ['http://*/*', 'https://*/*'] },
    (_, callback) => callback({ cancel: true }));
  ipcMain.handle('state:get', e => states.get(e.sender));
  ipcMain.handle('stage:reaction', () => null);
  ipcMain.handle('studio:state', e => ({ ...states.get(e.sender), ai: { savedKey: 'none' } }));
  ipcMain.handle('studio:consume-pending-import', () => null);
  ipcMain.handle('update:get-state', () => ({ stage: 'idle', currentVersion: version }));
  for (let trial = 1; trial <= (quick ? 1 : 3); trial++) {
    const studio = await open('studio', 0);
    report.studio.push(studio.openMs);
    states.delete(studio.web);
    studio.win.destroy();
    for (const scene of ['idle', 'drag', 'ball', 'stowed']) await measure(scene, trial);
  }
  console.log('Studio open (ms)', report.studio);
  app.exit(0);
}).catch(err => { console.error(err); app.exit(1); });
