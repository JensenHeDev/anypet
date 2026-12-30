import fs from 'node:fs';
import path from 'node:path';
import { randomUUID } from 'node:crypto';

const messages = {
  'missing-index': '存档目录已有数据，但找不到衣柜索引。',
  'invalid-index': '衣柜索引损坏或格式不正确。',
  'newer-version': '存档来自更新版本，请使用兼容版本打开。',
  'invalid-image': '存档图片缺失或无法解码。',
  'invalid-progress': '成长记录损坏或无法读取，已暂停写入成长数据。',
  'invalid-memory': '互动记忆缺失或损坏，已暂停写入记忆。',
  'invalid-snapshot': '这份快照已损坏或缺少素材，请选择其他快照。',
  'paused': '正在恢复存档，已暂停保存。',
  'changed': '存档已在其他地方更改，请重新打开。',
  'io': '无法读写存档，请检查访问权限和磁盘空间。',
};

export class StoreError extends Error {
  constructor(readonly code: keyof typeof messages) {
    super(messages[code]);
  }
}

// Never turn access errors, a dangling link, or an unexpected file type into "first run".
export function entry(file: string): fs.Stats | undefined {
  try {
    const stat = fs.lstatSync(file);
    if (!stat.isDirectory() && !stat.isFile()) throw new StoreError('io');
    return stat;
  } catch (error) {
    if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error;
    return undefined;
  }
}

export function readRegular(file: string): Buffer {
  if (!entry(file)?.isFile()) throw new StoreError('io');
  return fs.readFileSync(file);
}

function sameEntry(a: fs.Stats | undefined, b: fs.Stats | undefined): boolean {
  return a?.dev === b?.dev && a?.ino === b?.ino && a?.size === b?.size &&
    a?.ctimeMs === b?.ctimeMs && a?.mtimeMs === b?.mtimeMs;
}

// Windows can briefly lock a file or a whole staged directory. Only retry
// the rename, never replay a save, copy an import again or remove a new target.
const renameWait = new Int32Array(new SharedArrayBuffer(4));
function renameWithRetry(from: string, to: string, unchanged: () => boolean): void {
  for (let attempt = 0; ; attempt++) {
    try {
      fs.renameSync(from, to);
      return;
    } catch (error) {
      const { code } = error as NodeJS.ErrnoException;
      if (attempt >= 3 || !(code === 'EBUSY' || (process.platform === 'win32' && code === 'EPERM'))) throw error;
      // This store commits synchronously. Cap the extra wait at 8 + 16 + 32 ms.
      Atomics.wait(renameWait, 0, 0, 8 << attempt);
      if (!unchanged()) throw new StoreError('changed');
    }
  }
}

export function writeVerified<T>(file: string, data: Buffer, verify: (bytes: Buffer) => T): T {
  const tmp = path.join(path.dirname(file), '.anypet-' + randomUUID() + '.tmp');
  try {
    fs.writeFileSync(tmp, data, { flag: 'wx', flush: true, mode: 0o600 });
    const bytes = readRegular(tmp);
    if (!bytes.equals(data)) throw new StoreError('io');
    const result = verify(bytes);
    const before = entry(file);
    renameWithRetry(tmp, file, () => sameEntry(before, entry(file)) && readRegular(tmp).equals(bytes));
    return result;
  } catch (error) {
    // A failed commit must never remove its destination.
    if ((error as NodeJS.ErrnoException).code !== 'EEXIST') {
      try { fs.unlinkSync(tmp); } catch { /* cleanup deferred */ }
    }
    throw error;
  }
}

export function cleanInterruptedWrites(dir: string): void {
  for (const name of fs.readdirSync(dir)) {
    if (/^\.anypet-[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}\.tmp$/.test(name)) {
      fs.unlinkSync(path.join(dir, name));
    }
  }
}

function emptyDirectory(dir: string): boolean {
  if (!entry(dir)) return true;
  return fs.readdirSync(dir).length === 0;
}

// A write inside pets/ need not change the parent directory's timestamps.
// Record metadata only on initial publication, never on normal wardrobe loads.
function stagedEntries(root: string): Map<string, fs.Stats> {
  const entries = new Map<string, fs.Stats>();
  function visit(file: string) {
    const stat = entry(file);
    if (!stat) throw new StoreError('changed');
    entries.set(file, stat);
    if (stat.isDirectory()) {
      for (const name of fs.readdirSync(file)) visit(path.join(file, name));
    }
  }
  visit(root);
  return entries;
}

// Stage first boot and cross-directory imports beside the destination. A crash
// during copy cannot make a partial directory look like a successful import.
export function openDirectory<T>(
  dir: string, legacyDir: string, load: (root: string, firstRun: boolean) => T
): T {
  if (!emptyDirectory(dir)) return load(dir, false);

  const sameDir = path.relative(dir, legacyDir) === '';
  const firstRun = sameDir || emptyDirectory(legacyDir);
  fs.mkdirSync(path.dirname(dir), { recursive: true });
  // Only reclaim our own interrupted copies. A similarly named user folder
  // or an import whose source disappeared must never be treated as disposable.
  const prefix = path.basename(dir) + '.staging-';
  const interrupted: string[] = [];
  for (const name of fs.readdirSync(path.dirname(dir))) {
    if (!name.startsWith(prefix) || !/^[a-zA-Z0-9]{6}$/.test(name.slice(prefix.length))) continue;
    const old = path.join(path.dirname(dir), name);
    if (!entry(old)?.isDirectory()) continue;
    const marker = path.join(old, '.anypet-import');
    if (!entry(marker)) continue;
    const kind = readRegular(marker).toString();
    if (kind !== 'legacy' && kind !== 'first') continue;
    if (kind === 'legacy' && firstRun) throw new StoreError('missing-index');
    interrupted.push(old);
  }
  const container = fs.mkdtempSync(dir + '.staging-');
  const staging = path.join(container, 'data');
  try {
    fs.writeFileSync(path.join(container, '.anypet-import'), firstRun ? 'first' : 'legacy', { flush: true });
    fs.mkdirSync(staging);
    if (!firstRun) {
      fs.cpSync(legacyDir, staging, {
        recursive: true,
        filter: source => {
          if (!entry(source)) throw new StoreError('io');
          return true;
        },
      });
    }
    const state = load(staging, firstRun);
    const before = stagedEntries(staging);
    // Windows cannot replace an existing directory. rmdir only accepts an empty one.
    if (entry(dir)) fs.rmdirSync(dir);
    renameWithRetry(staging, dir, () => {
      if (entry(dir)) return false;
      const current = stagedEntries(staging);
      if (current.size !== before.size) return false;
      for (const [file, stat] of before) {
        if (!sameEntry(stat, current.get(file))) return false;
      }
      return true;
    });
    // The source may also have changed since the interruption. Don't discard
    // the last staged copy until its replacement has been verified and published.
    for (const old of interrupted) {
      try { fs.rmSync(old, { recursive: true, force: true }); }
      catch { console.warn('[AnyPet] 上次迁移的临时文件未清理。'); }
    }
    return state;
  } finally {
    try { fs.rmSync(container, { recursive: true, force: true }); } catch { /* retry on next import */ }
  }
}
