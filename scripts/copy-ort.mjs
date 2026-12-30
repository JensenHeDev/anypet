import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const rootDir = path.resolve(__dirname, '..');
const srcDir = path.join(rootDir, 'node_modules', 'onnxruntime-web', 'dist');
const dstDir = path.join(rootDir, 'public', 'ort');

if (!fs.existsSync(srcDir)) {
  throw new Error('Missing onnxruntime-web/dist. Install the locked dependencies before building.');
}

fs.mkdirSync(dstDir, { recursive: true });
// Only the CPU backend is used. Remove outputs of older copy scripts in
// existing checkouts without touching unrelated files in the public tree.
const assets = ['ort-wasm-simd-threaded.mjs', 'ort-wasm-simd-threaded.wasm'];
for (const name of assets) fs.copyFileSync(path.join(srcDir, name), path.join(dstDir, name));
for (const entry of fs.readdirSync(dstDir, { withFileTypes: true })) {
  if (entry.isFile() && /^ort(?:[.-].+)?\.(mjs|wasm)$/.test(entry.name) && !assets.includes(entry.name)) {
    fs.unlinkSync(path.join(dstDir, entry.name));
  }
}
console.log('[copy-ort] CPU runtime ready');
