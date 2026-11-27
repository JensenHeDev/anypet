import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const dstDir = path.join(rootDir, 'public', 'ort');

if (!fs.existsSync(srcDir)) {
  console.log('[copy-ort] onnxruntime-web/dist not found yet, skipping.');
  process.exit(0);
}

fs.mkdirSync(dstDir, { recursive: true });
const entries = fs.readdirSync(srcDir);
let copied = 0;

for (const name of entries) {
  if (name.endsWith('.wasm') || name.endsWith('.mjs')) {
    fs.copyFileSync(path.join(srcDir, name), path.join(dstDir, name));
    copied++;
  }
}

console.log(`[copy-ort] Copied ${copied} runtime asset(s) to public/ort/`);
