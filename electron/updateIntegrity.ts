import { createHash } from 'node:crypto';
import fs from 'node:fs';

export const RELEASES_PAGE = 'https://github.com/JensenHeDev/anypet/releases';
export const MANIFEST = 'SHA256SUMS.txt';
const MAX_MANIFEST_BYTES = 64 * 1024;
const assetHosts = new Set([
  'release-assets.githubusercontent.com',
  'objects.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export function stableVersion(raw?: string): string | undefined {
  const match = /^v?((?:0|[1-9]\d{0,8})(?:\.(?:0|[1-9]\d{0,8})){2})$/.exec(raw ?? '');
  return match?.[1];
}

export function installerName(version: string): string {
  if (stableVersion(version) !== version) throw new Error('无效的正式版本号');
  return 'AnyPet-Setup-' + version + '.exe';
}

export function assetUrl(version: string, file: string): string {
  const exe = installerName(version);
  if (![exe, exe + '.blockmap', MANIFEST].includes(file)) throw new Error('无效的发布文件名');
  return RELEASES_PAGE + '/download/v' + version + '/' + file;
}

// Only the installer transport may use a mirror. Build the trust URL locally,
// then follow GitHub's signed asset redirect without accepting other origins.
export async function officialAsset(
  version: string, file: string, request: typeof fetch, signal: AbortSignal
): Promise<Response> {
  const url = assetUrl(version, file);
  const init: RequestInit = { redirect: 'manual', cache: 'no-store', signal };
  let res = await request(url, init);
  if ([301, 302, 303, 307, 308].includes(res.status)) {
    await res.body?.cancel();
    const target = new URL(res.headers.get('location') ?? '');
    if (target.protocol !== 'https:' || !assetHosts.has(target.hostname) ||
        target.port || target.username || target.password) throw new Error('非官方发布文件来源');
    res = await request(target.href, init);
  }
  if (res.status !== 200 || !res.body || res.redirected) {
    await res.body?.cancel();
    throw new Error('无法获取官方发布文件');
  }
  return res;
}

export function checksumFor(text: string, file: string): string {
  let expected: string | undefined;
  for (const line of text.replace(/^\uFEFF/, '').split(/\r?\n/)) {
    if (!line.trim()) continue;
    const entry = /^([a-fA-F0-9]{64}) [ *]([^\r\n]+)$/.exec(line);
    if (!entry) throw new Error('官方校验清单格式错误');
    if (entry[2] !== file) continue;
    if (expected) throw new Error('官方校验清单存在重复条目');
    expected = entry[1].toLowerCase();
  }
  if (!expected) throw new Error('官方校验清单未列出此文件');
  return expected;
}

export async function officialManifest(version: string, request: typeof fetch, timeoutMs: number): Promise<string> {
  const signal = AbortSignal.timeout(timeoutMs);
  const response = await officialAsset(version, MANIFEST, request, signal);
  const reader = response.body!.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  while (true) {
    const { value, done } = await reader.read();
    if (done) break;
    size += value.byteLength;
    if (size > MAX_MANIFEST_BYTES) {
      await reader.cancel();
      throw new Error('官方校验清单超出大小限制');
    }
    chunks.push(value);
  }
  return new TextDecoder('utf-8', { fatal: true }).decode(Buffer.concat(chunks));
}

export async function sha256File(file: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of fs.createReadStream(file)) hash.update(chunk);
  return hash.digest('hex');
}
