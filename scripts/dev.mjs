import { spawn } from 'node:child_process';
import http from 'node:http';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const devUrl = 'http://127.0.0.1:5173';
const isWin = process.platform === 'win32';
const npmBin = isWin ? 'npm.cmd' : 'npm';
const npxBin = isWin ? 'npx.cmd' : 'npx';

function waitForServer(url, timeoutMs = 30000) {
  const start = Date.now();
  return new Promise((resolve, reject) => {
    const check = () => {
      const req = http.get(url, (res) => {
        res.resume();
        resolve();
      });
      req.on('error', () => {
        if (Date.now() - start > timeoutMs) {
          reject(new Error(`Timed out waiting for ${url}`));
        } else {
          setTimeout(check, 250);
        }
      });
    };
    check();
  });
}

async function run() {
  const buildProc = spawn(npmBin, ['run', 'build:electron'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
  });
  await new Promise((resolve, reject) => {
    buildProc.on('exit', (code) =>
      code === 0 ? resolve() : reject(new Error(`build:electron exited with ${code}`))
    );
  });

  const viteProc = spawn(npxBin, ['vite', '--port', '5173', '--strictPort'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
  });

  await waitForServer(devUrl);

  const electronProc = spawn(npxBin, ['electron', '.'], {
    cwd: rootDir,
    stdio: 'inherit',
    shell: isWin,
    env: { ...process.env, VITE_DEV_SERVER_URL: devUrl },
  });

  const cleanup = () => {
    if (!viteProc.killed) viteProc.kill();
    if (!electronProc.killed) electronProc.kill();
  };

  electronProc.on('exit', (code) => {
    cleanup();
    process.exit(code ?? 0);
  });
  process.on('SIGINT', () => {
    cleanup();
    process.exit(0);
  });
}

run().catch((err) => {
  console.error(err);
  process.exit(1);
});
