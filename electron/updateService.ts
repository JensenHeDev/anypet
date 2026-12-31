import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import fs from 'node:fs';
import { Readable, Transform } from 'node:stream';
import { pipeline } from 'node:stream/promises';
import { assetUrl, checksumFor, installerName, officialManifest, RELEASES_PAGE, sha256File, stableVersion } from './updateIntegrity';
import path from 'node:path';
import type { UpdateStatePayload } from '../src/shared/types';

export const GITHUB_OWNER = 'JensenHeDev';
export const GITHUB_REPO = 'anypet';
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE = RELEASES_PAGE;
export const GITHUB_LATEST_WEB = `${GITHUB_RELEASES_PAGE}/latest`;
export const GITHUB_RAW_PACKAGE_JSON = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/package.json`;

const DOWNLOAD_MIRRORS = ['https://gh-proxy.com/', 'https://ghfast.top/'];
const CHECK_TIMEOUT_MS = 12_000;
const API_TIMEOUT_MS = 6_500;
const DOWNLOAD_IDLE_MS = 120_000;
const MAX_INSTALLER_BYTES = 512 * 1024 * 1024;

interface GithubReleaseAsset {
  name?: string;
  size?: number;
  browser_download_url?: string;
}

interface GithubReleaseResponse {
  tag_name?: string;
  name?: string;
  body?: string;
  published_at?: string;
  html_url?: string;
  assets?: GithubReleaseAsset[];
}

function normalizeVersion(raw: string): string {
  return raw.trim().replace(/^v/i, '').split('-')[0] || '0.0.0';
}

export function compareSemver(a: string, b: string): number {
  const pa = normalizeVersion(a)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const pb = normalizeVersion(b)
    .split('.')
    .map((n) => Number.parseInt(n, 10) || 0);
  const len = Math.max(pa.length, pb.length, 3);
  for (let i = 0; i < len; i++) {
    const va = pa[i] ?? 0;
    const vb = pb[i] ?? 0;
    if (va !== vb) return va > vb ? 1 : -1;
  }
  return 0;
}

export interface UpdateHost {
  version: string;
  directory: string;
  request: typeof fetch;
  reveal: (file: string) => void;
  launch: (file: string, args: string[]) => Promise<void>;
}

function electronHost(): UpdateHost {
  return {
    version: app.getVersion(),
    directory: path.join(app.getPath('temp'), 'anypet-updates'),
    request: fetch,
    reveal: file => shell.showItemInFolder(file),
    launch: (file, args) => new Promise((resolve, reject) => {
      const child = spawn(file, args, { detached: true, stdio: 'ignore' });
      child.once('error', reject);
      child.once('spawn', () => {
        child.unref();
        resolve();
      });
    }),
  };
}

type Target = { version: string; name: string; size: number; file: string };

export class UpdateService {
  private state: UpdateStatePayload;
  private target?: Target;
  private checking = false;
  private abortController: AbortController | null = null;

  constructor(
    private readonly isDev: boolean,
    private readonly onChange: (state: UpdateStatePayload) => void,
    private readonly host: UpdateHost = electronHost()
  ) {
    this.state = {
      stage: 'idle',
      currentVersion: host.version,
      releaseUrl: GITHUB_RELEASES_PAGE,
      useMirror: false,
      isDev,
    };
  }

  public getState(): UpdateStatePayload {
    return { ...this.state };
  }

  private emit(partial: Partial<UpdateStatePayload>): UpdateStatePayload {
    this.state = { ...this.state, ...partial };
    const snapshot = this.getState();
    this.onChange(snapshot);
    return snapshot;
  }

  private busy(): boolean {
    return this.checking || !!this.abortController ||
      this.state.stage === 'verifying' || this.state.stage === 'installing';
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    // Headers alone do not complete a check. Keep the deadline through
    // json()/text(), and release unused error pages and redirect bodies.
    const response = await this.host.request(url, { ...init, signal: AbortSignal.timeout(timeoutMs) });
    if (!response.ok || url === GITHUB_LATEST_WEB) void response.body?.cancel().catch(() => {});
    return response;
  }

  /**
   * Tier 1: Official GitHub Releases REST API (rich metadata + exact asset size,
   * but subject to 60 req/hr anonymous IP rate limit on shared proxy nodes).
   */
  private async fetchReleaseViaApi(): Promise<{
    release?: GithubReleaseResponse;
    notFound?: boolean;
    error?: string;
  }> {
    try {
      const res = await this.fetchWithTimeout(
        GITHUB_RELEASES_API,
        {
          headers: {
            Accept: 'application/vnd.github+json',
            'User-Agent': `AnyPet-Desktop/${this.host.version}`,
          },
        },
        API_TIMEOUT_MS
      );
      if (res.status === 404) {
        return { notFound: true };
      }
      if (!res.ok) {
        return {
          error:
            res.status === 403 || res.status === 429
              ? `GitHub API 频率受限 (${res.status})`
              : `GitHub API HTTP ${res.status}`,
        };
      }
      const release = (await res.json()) as GithubReleaseResponse;
      return { release };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'GitHub API 连接失败',
      };
    }
  }

  /**
   * Tier 2: Direct GitHub web redirect + expanded_assets HTML (ZERO API rate limit;
   * works reliably behind shared VPN/proxy exit IPs where api.github.com returns 403).
   */
  private async fetchReleaseViaWeb(): Promise<{
    release?: GithubReleaseResponse;
    notFound?: boolean;
    error?: string;
  }> {
    try {
      const res = await this.fetchWithTimeout(
        GITHUB_LATEST_WEB,
        {
          redirect: 'follow',
          headers: { 'User-Agent': `AnyPet-Desktop/${this.host.version}` },
        },
        CHECK_TIMEOUT_MS
      );
      if (res.status === 404) {
        return { notFound: true };
      }
      if (!res.ok) {
        return { error: `GitHub 页面访问失败 (HTTP ${res.status})` };
      }

      const tagMatch = res.url.match(/\/releases\/tag\/([^/?#]+)/i);
      if (!tagMatch) {
        if (res.url.replace(/\/+$/, '').endsWith('/releases')) {
          return { notFound: true };
        }
        return { error: '未能从 GitHub Release 页面解析最新版本号' };
      }
      const tag = decodeURIComponent(tagMatch[1]);
      const assetsUrl = `${GITHUB_RELEASES_PAGE}/expanded_assets/${encodeURIComponent(tag)}`;
      const assetsRes = await this.fetchWithTimeout(
        assetsUrl,
        { headers: { 'User-Agent': `AnyPet-Desktop/${this.host.version}` } },
        CHECK_TIMEOUT_MS
      );

      const assets: GithubReleaseAsset[] = [];
      if (assetsRes.ok) {
        const html = await assetsRes.text();
        const matches = html.match(/releases\/download\/[^"<>\s]+\.exe/gi) ?? [];
        const seen = new Set<string>();
        for (const rel of matches) {
          if (seen.has(rel)) continue;
          seen.add(rel);
          const rawFile = rel.split('/').pop() || '';
          const name = decodeURIComponent(rawFile);
          assets.push({
            name,
            browser_download_url: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/${rel}`,
          });
        }
      }

      return {
        release: {
          tag_name: tag,
          name: `万物桌宠 AnyPet ${tag}`,
          html_url: res.url,
          assets,
        },
      };
    } catch (err) {
      return {
        error: err instanceof Error ? err.message : 'GitHub 网页检查失败',
      };
    }
  }

  /**
   * Tier 3: Domestic mirror fallback via raw package.json
   * (works for users in mainland China without VPN when github.com direct access fails).
   */
  private async fetchReleaseViaMirror(): Promise<{
    release?: GithubReleaseResponse;
    viaMirror?: boolean;
    error?: string;
  }> {
    const candidates = [
      ...DOWNLOAD_MIRRORS.map((prefix) => ({ url: `${prefix}${GITHUB_RAW_PACKAGE_JSON}`, prefix })),
      { url: GITHUB_RAW_PACKAGE_JSON, prefix: '' },
    ];

    let lastError = '国内加速镜像连接失败';
    for (const item of candidates) {
      try {
        const res = await this.fetchWithTimeout(
          item.url,
          { headers: { 'User-Agent': `AnyPet-Desktop/${this.host.version}` } },
          CHECK_TIMEOUT_MS
        );
        if (!res.ok) {
          lastError = `镜像返回 HTTP ${res.status}`;
          continue;
        }
        const pkg = (await res.json()) as { version?: string };
        const ver = stableVersion(pkg.version);
        if (!ver || ver === '0.0.0') continue;
        // A mirror can suggest a version but cannot choose the file, digest
        // or destination URL. Only a published official checksum authorizes it.
        const tag = 'v' + ver;
        const name = installerName(ver);
        const assets = [{ name, browser_download_url: assetUrl(ver, name) }];

        return {
          viaMirror: Boolean(item.prefix),
          release: {
            tag_name: tag,
            name: `万物桌宠 AnyPet ${tag}`,
            html_url: `${GITHUB_RELEASES_PAGE}/tag/${tag}`,
            assets,
          },
        };
      } catch (err) {
        lastError = err instanceof Error ? err.message : lastError;
      }
    }
    return { error: lastError };
  }

  public async checkForUpdates(options?: { silent?: boolean }): Promise<UpdateStatePayload> {
    if (this.busy()) return this.getState();
    this.checking = true;
    const silent = !!options?.silent;
    if (!silent) {
      this.target = undefined;
      this.emit({
        stage: 'checking', error: undefined, downloadedPath: undefined, assetName: undefined,
        latestVersion: undefined, fromBackgroundCheck: false, releaseUrl: GITHUB_RELEASES_PAGE, releaseNotes: undefined,
      });
    }

    try {
      let release: GithubReleaseResponse | undefined;
      let usedMirror = false;
      let lastError = '检查更新失败，请检查网络连接';

      // Tier 1: GitHub API
      const apiRes = await this.fetchReleaseViaApi();
      if (apiRes.notFound) {
        if (silent) return this.getState();
        return this.emit({
          stage: 'up-to-date',
          latestVersion: this.host.version,
          releaseNotes: 'GitHub 仓库暂未发布 Release 安装包，当前为本地最新版本。',
          releaseUrl: GITHUB_RELEASES_PAGE,
          error: undefined,
        });
      }
      if (apiRes.release) {
        release = apiRes.release;
      } else {
        if (apiRes.error) lastError = apiRes.error;
        // Tier 2: Direct GitHub Web Channel (no 60/hr API rate limit)
        const webRes = await this.fetchReleaseViaWeb();
        if (webRes.notFound) {
          if (silent) return this.getState();
          return this.emit({
            stage: 'up-to-date',
            latestVersion: this.host.version,
            releaseNotes: 'GitHub 仓库暂未发布 Release 安装包，当前为本地最新版本。',
            releaseUrl: GITHUB_RELEASES_PAGE,
            error: undefined,
          });
        }
        if (webRes.release) {
          release = webRes.release;
        } else {
          if (webRes.error) lastError = webRes.error;
          // Tier 3: Domestic Mirror Fallback
          const mirrorRes = await this.fetchReleaseViaMirror();
          if (mirrorRes.release) {
            release = mirrorRes.release;
            usedMirror = Boolean(mirrorRes.viaMirror);
          } else if (mirrorRes.error) {
            lastError = mirrorRes.error;
          }
        }
      }

      if (!release) {
        if (silent) return this.getState();
        return this.emit({
          stage: 'error',
          error: `检查更新失败（直连与国内镜像均未连通）：${lastError}`,
        });
      }

      const version = stableVersion(release.tag_name);
      if (!version || release.tag_name !== 'v' + version) {
        throw new Error('未能识别正式发布版本');
      }
      const releaseUrl = GITHUB_RELEASES_PAGE + '/tag/v' + version;
      if (compareSemver(version, this.host.version) <= 0) {
        if (silent) return this.getState();
        return this.emit({
          stage: 'up-to-date', latestVersion: version, releaseUrl,
          releaseNotes: release.body?.trim() || '', error: undefined,
        });
      }

      const name = installerName(version);
      const asset = release.assets?.find(a => a.name === name &&
        a.browser_download_url === assetUrl(version, name));
      const size = asset?.size && Number.isSafeInteger(asset.size) && asset.size > 0 ? asset.size : 0;
      this.target = asset ? { version, name, size, file: path.join(this.host.directory, name) } : undefined;
      const metadata: Partial<UpdateStatePayload> = {
        fromBackgroundCheck: silent,
        latestVersion: version, releaseName: release.name || release.tag_name,
        releaseNotes: release.body?.trim() || '', publishedAt: release.published_at,
        releaseUrl, assetName: asset?.name, totalBytes: size,
        transferredBytes: 0, percent: 0, bytesPerSecond: 0, downloadedPath: undefined,
        useMirror: usedMirror || this.state.useMirror,
        error: asset ? undefined : '此版本尚未附带匹配的 Windows 安装包，请查看官方发布页',
      };
      if (this.target && fs.existsSync(this.target.file)) {
        return await this.verify(this.target, metadata);
      }
      return this.emit({ ...metadata, stage: 'available' });
    } catch (err) {
      if (silent) return this.getState();
      this.target = undefined;
      return this.emit({
        stage: 'error', downloadedPath: undefined, assetName: undefined,
        error: err instanceof Error ? '检查更新失败：' + err.message : '检查更新失败，请稍后重试',
      });
    } finally {
      this.checking = false;
    }
  }

  private discard(target: Target): UpdateStatePayload {
    let removed = true;
    try {
      fs.unlinkSync(target.file);
    } catch (error) {
      removed = (error as NodeJS.ErrnoException).code === 'ENOENT';
    }
    return this.emit({
      stage: 'error', downloadedPath: undefined, transferredBytes: 0, percent: 0, bytesPerSecond: 0,
      error: removed
        ? '安装包校验失败，文件已丢失或与官方版本不符。错误缓存已清除，请重新下载。'
        : '安装包校验失败，无法清除缓存。请关闭占用文件的程序再重试，切勿运行此文件。',
    });
  }

  // All three entry points (download, old cache, launch) read the official
  // manifest afresh. Only this method can grant the downloaded state.
  private async verify(
    target: Target, metadata: Partial<UpdateStatePayload> = {}, beforeLaunch = false
  ): Promise<UpdateStatePayload> {
    this.emit({
      ...metadata, stage: 'verifying', downloadedPath: undefined, percent: 100,
      bytesPerSecond: 0, error: undefined,
    });
    let expected: string;
    try {
      const manifest = await officialManifest(target.version, this.host.request, CHECK_TIMEOUT_MS);
      expected = checksumFor(manifest, target.name);
    } catch {
      return this.emit({
        stage: 'verification-pending',
        error: '暂时无法取得有效的 GitHub 官方 SHA-256 校验信息。已保留下载，暂停安装。请重试校验或查看官方发布页。',
      });
    }

    try {
      const before = fs.lstatSync(target.file);
      if (!before.isFile() || !before.size || (target.size && before.size !== target.size)) {
        return this.discard(target);
      }
      const actual = await sha256File(target.file);
      const after = fs.lstatSync(target.file);
      if (actual !== expected || !after.isFile() || before.ino !== after.ino ||
          before.size !== after.size || before.ctimeMs !== after.ctimeMs || before.mtimeMs !== after.mtimeMs) {
        return this.discard(target);
      }
      const verified: UpdateStatePayload = {
        ...this.state, stage: 'downloaded', downloadedPath: target.file,
        totalBytes: after.size, transferredBytes: after.size,
      };
      // Do not notify the renderer or re-enable install between the final
      // comparison and handing the verified path to the launcher.
      return beforeLaunch ? verified : this.emit(verified);
    } catch (err) {
      if ((err as NodeJS.ErrnoException).code === 'ENOENT') return this.discard(target);
      return this.emit({
        stage: 'verification-pending',
        error: '无法读取安装包，暂停安装。请关闭占用文件的程序后重试校验。',
      });
    }
  }

  private async fetchAssetStream(
    directUrl: string,
    useMirror: boolean,
    signal: AbortSignal,
    fallbackMirror = false
  ): Promise<Response> {
    const candidates = useMirror
      ? [...DOWNLOAD_MIRRORS.map((prefix) => `${prefix}${directUrl}`), directUrl]
      : fallbackMirror
      ? [directUrl, ...DOWNLOAD_MIRRORS.map((prefix) => `${prefix}${directUrl}`)]
      : [directUrl];

    let lastError: Error | null = null;
    for (const candidateUrl of candidates) {
      try {
        const res = await this.host.request(candidateUrl, {
          headers: { 'User-Agent': `AnyPet-Desktop/${this.host.version}` },
          redirect: 'follow',
          signal,
        });
        if (res.ok && res.body) {
          return res;
        }
        void res.body?.cancel().catch(() => {});
        lastError = new Error(`HTTP ${res.status}`);
      } catch (err) {
        if (signal.aborted) throw err;
        lastError = err instanceof Error ? err : new Error(String(err));
      }
    }
    throw lastError ?? new Error('无法连接安装包下载地址');
  }

  public async downloadUpdate(options?: {
    useMirror?: boolean;
    fallbackMirror?: boolean;
  }): Promise<UpdateStatePayload> {
    if (this.busy()) return this.getState();
    if (!this.target) return this.checkForUpdates();
    const target = this.target;
    if (fs.existsSync(target.file)) return this.verify(target);

    const useMirror = options?.useMirror ?? this.state.useMirror ?? false;
    const controller = new AbortController();
    this.abortController = controller;
    this.emit({
      stage: 'downloading', useMirror, downloadedPath: undefined, totalBytes: target.size,
      transferredBytes: 0, percent: 0, bytesPerSecond: 0, error: undefined,
    });

    const part = target.file + '.' + randomUUID() + '.part';
    const idle = setTimeout(() => controller.abort('idle'), DOWNLOAD_IDLE_MS);
    try {
      fs.mkdirSync(this.host.directory, { recursive: true });
      const res = await this.fetchAssetStream(
        assetUrl(target.version, target.name), useMirror, controller.signal, options?.fallbackMirror
      );
      const headerLen = Number(res.headers.get('content-length')) || 0;
      const totalBytes = target.size || headerLen;
      if (totalBytes > MAX_INSTALLER_BYTES || (headerLen && target.size && headerLen !== target.size)) {
        void res.body?.cancel().catch(() => {});
        throw new Error('安装包长度与发布信息不符，请重新下载');
      }
      let transferred = 0;
      let lastEmit = Date.now();
      let lastBytes = 0;
      const progress = new Transform({
        transform: (chunk, _encoding, next) => {
          transferred += chunk.length;
          if (transferred > (totalBytes || MAX_INSTALLER_BYTES)) {
            next(new Error('安装包超过预期大小，已停止下载'));
            return;
          }
          idle.refresh();
          const now = Date.now();
          if (now - lastEmit >= 250) {
            this.emit({
              transferredBytes: transferred, totalBytes,
              percent: totalBytes ? Math.min(99, 100 * transferred / totalBytes) : 0,
              bytesPerSecond: Math.round(1000 * (transferred - lastBytes) / (now - lastEmit)),
            });
            lastEmit = now;
            lastBytes = transferred;
          }
          next(null, chunk);
        },
      });
      await pipeline(
        Readable.fromWeb(res.body! as import('node:stream/web').ReadableStream<Uint8Array>),
        progress, fs.createWriteStream(part, { flags: 'wx' }), { signal: controller.signal }
      );
      clearTimeout(idle);
      controller.signal.throwIfAborted();
      if (!transferred || (headerLen && transferred !== headerLen) ||
          (target.size && transferred !== target.size) || fs.statSync(part).size !== transferred) {
        throw new Error('安装包长度与发布信息不符，请重新下载');
      }
      fs.renameSync(part, target.file);
      return await this.verify(target, { totalBytes: transferred, transferredBytes: transferred });
    } catch (err) {
      try { fs.unlinkSync(part); } catch { /* Nothing reusable at this unique partial path. */ }
      if (controller.signal.reason === 'idle') {
        return this.emit({ stage: 'error', bytesPerSecond: 0, error: '下载长时间没有响应，请重试。' });
      }
      if (controller.signal.aborted) {
        return this.emit({
          stage: 'available', transferredBytes: 0, percent: 0, bytesPerSecond: 0, error: undefined,
        });
      }
      return this.emit({
        stage: 'error', bytesPerSecond: 0,
        error: '下载安装包失败：' + (err instanceof Error ? err.message : '请检查网络后重试'),
      });
    } finally {
      clearTimeout(idle);
      this.abortController = null;
    }
  }

  public cancelDownload(): UpdateStatePayload {
    // Let the active pipeline close and clean up before allowing another attempt.
    if (this.state.stage === 'downloading') this.abortController?.abort();
    return this.getState();
  }

  public async installUpdate(
    options: { silent?: boolean } | undefined,
    onWillQuit: () => void
  ): Promise<{ ok: boolean; error?: string; devRevealed?: boolean }> {
    const target = this.target;
    if (this.busy() || !target || this.state.stage !== 'downloaded' || this.state.downloadedPath !== target.file) {
      return { ok: false, error: '请先完成安装包校验' };
    }
    const result = await this.verify(target, {}, true);
    if (result.stage !== 'downloaded') return { ok: false, error: result.error };

    try {
      if (this.isDev) {
        this.host.reveal(target.file);
        this.emit(result);
        return { ok: true, devRevealed: true };
      }
      await this.host.launch(target.file, options?.silent === false ? [] : ['/S', '--force-run']);
      this.emit({ stage: 'installing' });
      setTimeout(onWillQuit, 280);
      return { ok: true };
    } catch {
      const error = '无法启动安装程序，请重试校验后再安装';
      this.emit({ stage: 'verification-pending', error });
      return { ok: false, error };
    }
  }
}
