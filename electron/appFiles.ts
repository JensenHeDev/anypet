import fs from 'node:fs';
import path from 'node:path';
import type { AutoImportPayload } from '../src/shared/types';

// Only serve regular files under the packaged frontend. Walk each component
// so a directory junction cannot quietly redirect a legitimate asset name.
export function bundleFile(root: string, request: string): string | undefined {
  try {
    const url = new URL(request);
    if (url.protocol !== 'app:' || url.host !== 'bundle' || url.username || url.password) return;
    const relative = decodeURIComponent(url.pathname.slice(1)) || 'index.html';
    const parts = relative.split('/');
    let file = root;
    for (const [i, name] of parts.entries()) {
      if (!name || name === '.' || name === '..' || /[\\:\x00-\x1f]|[. ]$/.test(name)) return;
      file = path.join(file, name);
      const stat = fs.lstatSync(file);
      if (i === parts.length - 1 ? !stat.isFile() : !stat.isDirectory()) return;
    }
    return file;
  } catch {
    return;
  }
}

const maxImport = 32 * 1024 * 1024;

function imageType(bytes: Buffer) {
  if (bytes.subarray(0, 8).equals(Buffer.from('89504e470d0a1a0a', 'hex'))) return 'png';
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return 'jpeg';
  if (/^GIF8[79]a/.test(bytes.toString('ascii', 0, 6))) return 'gif';
  if (bytes.toString('ascii', 0, 4) === 'RIFF' && bytes.toString('ascii', 8, 12) === 'WEBP') return 'webp';
}

// Invalid or disappearing inputs must not prevent startup or take down a
// running instance. Bound the allocation before encoding a photo for IPC.
export function parseImportFromArgv(argv: string[], cwd = process.cwd()): AutoImportPayload | null {
  const option = (prefix: string) => argv.find(a => a.startsWith(prefix))?.slice(prefix.length).replace(/^["']|["']$/g, '');
  const input = option('--import=');
  if (!input) return null;
  try {
    const file = path.resolve(cwd, input);
    const stat = fs.lstatSync(file);
    if (!stat.isFile() || !stat.size || stat.size > maxImport) return null;
    const fd = fs.openSync(file, 'r');
    try {
      const current = fs.fstatSync(fd);
      if (!current.isFile() || current.size !== stat.size || current.ino !== stat.ino || current.dev !== stat.dev) return null;
      const bytes = Buffer.alloc(current.size);
      let offset = 0;
      while (offset < bytes.length) {
        const count = fs.readSync(fd, bytes, offset, bytes.length - offset, offset);
        if (!count) return null;
        offset += count;
      }
      const type = imageType(bytes);
      if (!type) return null;
      return {
        id: 'import-' + Date.now() + '-' + Math.random().toString(36).slice(2, 6),
        dataUrl: 'data:image/' + type + ';base64,' + bytes.toString('base64'),
        name: option('--name=') || path.basename(file, path.extname(file)) || '我的新桌宠',
        autoDeploy: argv.includes('--auto-deploy'),
      };
    } finally {
      fs.closeSync(fd);
    }
  } catch {
    return null;
  }
}
