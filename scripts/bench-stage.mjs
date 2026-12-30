// Build an instrumented copy only. Never install a benchmark hook in the app.
import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import electron from 'electron';
import { build as bundle } from 'esbuild';
import { build } from 'vite';

const project = fileURLToPath(new URL('../', import.meta.url));
process.chdir(project);
const [source, option] = process.argv.slice(2);
assert.ok(['baseline', 'v1.8.0', 'candidate'].includes(source) && (!option || option === '--quick'),
  'Usage: npm run bench:stage -- baseline|v1.8.0|candidate [--quick]');
fs.mkdirSync('build', { recursive: true });
const root = fs.mkdtempSync(path.resolve('build', 'bench-' + source + '-'));
if (source !== 'candidate') {
  const archive = execFileSync('git', ['archive', source === 'baseline' ? 'b892eb2' : '76cb810', 'src', 'electron', 'index.html', 'package.json', 'vite.config.ts']);
  execFileSync('tar', ['-xf', '-', '-C', root], { input: archive });
} else {
  for (const file of ['src', 'electron', 'index.html', 'package.json', 'vite.config.ts']) {
    fs.cpSync(file, path.join(root, file), { recursive: true });
  }
}
const version = JSON.parse(fs.readFileSync(path.join(root, 'package.json'))).version;
if (source === 'baseline') assert.equal(version, '1.4.0');
if (source === 'v1.8.0') assert.equal(version, '1.8.0');
const stage = path.join(root, 'src/stage/StageApp.tsx');
let code = fs.readFileSync(stage, 'utf8');
function after(anchor, body) {
  assert.equal(code.split(anchor).length, 2, 'Benchmark anchor changed: ' + anchor);
  code = code.replace(anchor, anchor + '\n' + body);
}
after('let mounted = true;',
  `window.probe = {
    reset() { this.wakes = this.catches = this.dragFrames = 0; this.frames = []; },
    count: () => entitiesRef.current.size,
    ball: () => { if (!toysRef.current.current || toysRef.current.current.phase === 'wait') play('pet0', 'ball'); },
    drag: () => {
      const pet = entitiesRef.current.get('pet0');
      canvasRef.current.dispatchEvent(new MouseEvent('mousedown', {
        bubbles: true, clientX: pet.x, clientY: pet.y - 65
      }));
      return !!dragRef.current;
    }
  };
  window.probe.reset();`);
after(source === 'baseline' ? 'const reactTo = (pet: PetEntity, event: LifeEvent, speak = true) => {' :
  'const reactTo = (pet: PetEntity, event: LifeEvent, speak: boolean | string = true, partner?: PetEntity) => {',
  "if (event === 'ball') window.probe.catches++;");
after('const tick = (now: number) => {', 'const start = performance.now(); window.probe.wakes++;');
after('prevDirtyRects = nextDirtyRects;', `window.probe.frames.push(performance.now() - start);
  if (dragRef.current?.moved) window.probe.dragFrames++;`);
fs.writeFileSync(stage, 'let seed = 42; Math.random = () => (seed = seed * 16807 % 2147483647) / 2147483647;\n' + code);
await build({ root, logLevel: 'error', publicDir: false });
await bundle({ entryPoints: [path.join(root, 'electron/preload.ts'), path.join(root, 'electron/starterPets.ts')],
  platform: 'node', external: ['electron'], bundle: true, outdir: root, outExtension: { '.js': '.cjs' } });
console.log('Benchmark', version, path.relative(project, root), option || 'full');
execFileSync(electron, ['scripts/bench-stage-host.cjs', root, option || '--full'], { stdio: 'inherit', windowsHide: true });
