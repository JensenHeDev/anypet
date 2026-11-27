import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateStatePayload } from '../src/shared/types';

export const GITHUB_OWNER = 'JensenHeDev';
export const GITHUB_REPO = 'anypet';
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;
export const GITHUB_LATEST_WEB = `${GITHUB_RELEASES_PAGE}/latest`;
export const GITHUB_RAW_PACKAGE_JSON = `https://raw.githubusercontent.com/${GITHUB_OWNER}/${GITHUB_REPO}/main/package.json`;

const DOWNLOAD_MIRRORS = ['https://gh-proxy.com/', 'https://ghfast.top/'];
const CHECK_TIMEOUT_MS = 12_000;
const API_TIMEOUT_MS = 6_500;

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

function pickWindowsInstallerAsset(assets: GithubReleaseAsset[] = []): GithubReleaseAsset | null {
  const exeAssets = assets.filter((a) => {
    const name = (a.name || '').toLowerCase();
    return name.endsWith('.exe') && !name.endsWith('.blockmap') && !!a.browser_download_url;
  });
  if (exeAssets.length === 0) return null;
  const setup = exeAssets.find((a) => (a.name || '').toLowerCase().includes('setup'));
  return setup ?? exeAssets[0];
}

export class UpdateService {
  private isDev: boolean;
  private onChange: (state: UpdateStatePayload) => void;
  private state: UpdateStatePayload;
  private assetDownloadUrl: string | null = null;
  private abortController: AbortController | null = null;

  constructor(isDev: boolean, onChange: (state: UpdateStatePayload) => void) {
    this.isDev = isDev;
    this.onChange = onChange;
    this.state = {
      stage: 'idle',
      currentVersion: app.getVersion(),
      releaseUrl: GITHUB_RELEASES_PAGE,
      useMirror: false,
      isDev,
    };
  }

  public getState(): UpdateStatePayload {
    return { ...this.state };
  }

  private emit(partial: Partial<UpdateStatePayload>): UpdateStatePayload {
    this.state = {
      ...this.state,
      ...partial,
      currentVersion: app.getVersion(),
      isDev: this.isDev,
    };
    const snapshot = this.getState();
    this.onChange(snapshot);
    return snapshot;
  }

  private async fetchWithTimeout(
    url: string,
    init: RequestInit,
    timeoutMs: number
  ): Promise<Response> {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), timeoutMs);
    try {
      return await fetch(url, { ...init, signal: controller.signal });
    } finally {
      clearTimeout(timer);
    }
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
            'User-Agent': `AnyPet-Desktop/${app.getVersion()}`,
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
          headers: { 'User-Agent': `AnyPet-Desktop/${app.getVersion()}` },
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
        { headers: { 'User-Agent': `AnyPet-Desktop/${app.getVersion()}` } },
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
   * Tier 3: Domestic mirror fallback via raw package.json + verified installer HEAD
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
          { headers: { 'User-Agent': `AnyPet-Desktop/${app.getVersion()}` } },
          CHECK_TIMEOUT_MS
        );
        if (!res.ok) {
          lastError = `镜像返回 HTTP ${res.status}`;
          continue;
        }
        const pkg = (await res.json()) as { version?: string };
        const ver = normalizeVersion(pkg.version || '');
        if (!ver || ver === '0.0.0') continue;

        const tag = `v${ver}`;
        const assetCandidates = [
          `AnyPet-Setup-${ver}.exe`,
          encodeURIComponent(`万物桌宠 AnyPet-Setup-${ver}.exe`),
        ];

        const assets: GithubReleaseAsset[] = [];
        for (const fileName of assetCandidates) {
          const directUrl = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}/${fileName}`;
          const probeUrl = item.prefix ? `${item.prefix}${directUrl}` : directUrl;
          try {
            const head = await this.fetchWithTimeout(
              probeUrl,
              {
                method: 'HEAD',
                redirect: 'follow',
                headers: { 'User-Agent': `AnyPet-Desktop/${app.getVersion()}` },
              },
              8_000
            );
            if (head.ok) {
              const size = Number.parseInt(head.headers.get('content-length') || '0', 10) || 0;
              assets.push({
                name: decodeURIComponent(fileName),
                size,
                browser_download_url: directUrl,
              });
              break;
            }
          } catch {
            // try next candidate filename
          }
        }

        if (assets.length === 0) {
          const fallbackName = `AnyPet-Setup-${ver}.exe`;
          assets.push({
            name: fallbackName,
            browser_download_url: `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases/download/${tag}/${fallbackName}`,
          });
        }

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
    if (this.state.stage === 'downloading' || this.state.stage === 'installing') {
      return this.getState();
    }

    const silent = !!options?.silent;
    if (!silent) {
      this.emit({ stage: 'checking', error: undefined });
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
          latestVersion: app.getVersion(),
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
            latestVersion: app.getVersion(),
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

      const latestVersion = normalizeVersion(release.tag_name || release.name || '');
      const currentVersion = app.getVersion();
      const asset = pickWindowsInstallerAsset(release.assets);
      const releaseUrl = release.html_url || GITHUB_RELEASES_PAGE;

      if (!latestVersion || compareSemver(latestVersion, currentVersion) <= 0) {
        this.assetDownloadUrl = null;
        if (silent) return this.getState();
        return this.emit({
          stage: 'up-to-date',
          latestVersion: latestVersion || currentVersion,
          releaseName: release.name || release.tag_name,
          releaseNotes: release.body?.trim() || '',
          publishedAt: release.published_at,
          releaseUrl,
          useMirror: usedMirror || this.state.useMirror,
          error: undefined,
        });
      }

      this.assetDownloadUrl = asset?.browser_download_url ?? null;

      // Check if already downloaded intact in temp dir
      const safeFileName = (asset?.name || `AnyPet-Setup-${latestVersion}.exe`).replace(
        /[<>:"/\\|?*]/g,
        '_'
      );
      const existingPath = path.join(app.getPath('temp'), 'anypet-updates', safeFileName);
      if (
        asset?.size &&
        asset.size > 0 &&
        fs.existsSync(existingPath) &&
        fs.statSync(existingPath).size === asset.size
      ) {
        return this.emit({
          stage: 'downloaded',
          latestVersion,
          releaseName: release.name || `v${latestVersion}`,
          releaseNotes: release.body?.trim() || '',
          publishedAt: release.published_at,
          releaseUrl,
          assetName: asset.name,
          totalBytes: asset.size,
          transferredBytes: asset.size,
          percent: 100,
          bytesPerSecond: 0,
          downloadedPath: existingPath,
          useMirror: usedMirror || this.state.useMirror,
          error: undefined,
        });
      }

      return this.emit({
        stage: 'available',
        latestVersion,
        releaseName: release.name || `v${latestVersion}`,
        releaseNotes: release.body?.trim() || '',
        publishedAt: release.published_at,
        releaseUrl,
        assetName: asset?.name,
        totalBytes: asset?.size ?? 0,
        transferredBytes: 0,
        percent: 0,
        bytesPerSecond: 0,
        downloadedPath: undefined,
        useMirror: usedMirror || this.state.useMirror,
        error: asset
          ? undefined
          : '已检测到新版本，但该 Release 尚未附带 Windows (.exe) 安装包',
      });
    } catch (err) {
      if (silent) return this.getState();
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? '连接更新源超时，请检查网络后重试'
          : err instanceof Error
          ? `检查更新失败：${err.message}`
          : '检查更新失败，请检查网络连接';
      return this.emit({ stage: 'error', error: msg });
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
        const res = await fetch(candidateUrl, {
          headers: { 'User-Agent': `AnyPet-Desktop/${app.getVersion()}` },
          redirect: 'follow',
          signal,
        });
        if (res.ok && res.body) {
          return res;
        }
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
    if (this.state.stage === 'downloading') {
      return this.getState();
    }
    if (!this.assetDownloadUrl) {
      const checked = await this.checkForUpdates();
      if (!this.assetDownloadUrl) {
        return checked;
      }
    }

    const useMirror = options?.useMirror ?? this.state.useMirror ?? false;
    const fallbackMirror = options?.fallbackMirror ?? false;
    const rawName =
      this.state.assetName || `AnyPet-Setup-${this.state.latestVersion || 'latest'}.exe`;
    const safeFileName = rawName.replace(/[<>:"/\\|?*]/g, '_');
    const updatesDir = path.join(app.getPath('temp'), 'anypet-updates');
    fs.mkdirSync(updatesDir, { recursive: true });
    const finalPath = path.join(updatesDir, safeFileName);
    const partPath = `${finalPath}.part`;

    if (fs.existsSync(partPath)) {
      try {
        fs.unlinkSync(partPath);
      } catch {
        // ignore
      }
    }

    const controller = new AbortController();
    this.abortController = controller;

    this.emit({
      stage: 'downloading',
      useMirror,
      transferredBytes: 0,
      percent: 0,
      bytesPerSecond: 0,
      error: undefined,
    });

    let writeStream: fs.WriteStream | null = null;
    try {
      const res = await this.fetchAssetStream(
        this.assetDownloadUrl,
        useMirror,
        controller.signal,
        fallbackMirror
      );
      const headerLen = Number.parseInt(res.headers.get('content-length') || '0', 10) || 0;
      const totalBytes = headerLen || this.state.totalBytes || 0;

      writeStream = fs.createWriteStream(partPath);
      const reader = res.body!.getReader();

      let transferred = 0;
      let lastEmitTime = Date.now();
      let speedWindowStart = lastEmitTime;
      let speedWindowBytes = 0;
      let currentSpeed = 0;

      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!value) continue;

        transferred += value.byteLength;
        speedWindowBytes += value.byteLength;

        if (!writeStream.write(Buffer.from(value))) {
          await new Promise<void>((resolve, reject) => {
            writeStream!.once('drain', resolve);
            writeStream!.once('error', reject);
          });
        }

        const now = Date.now();
        const speedDt = now - speedWindowStart;
        if (speedDt >= 450) {
          currentSpeed = Math.round((speedWindowBytes * 1000) / speedDt);
          speedWindowStart = now;
          speedWindowBytes = 0;
        }

        if (now - lastEmitTime >= 120) {
          lastEmitTime = now;
          const percent =
            totalBytes > 0 ? Math.min(99, Math.round((transferred / totalBytes) * 1000) / 10) : 0;
          this.emit({
            stage: 'downloading',
            totalBytes,
            transferredBytes: transferred,
            percent,
            bytesPerSecond: currentSpeed,
          });
        }
      }

      await new Promise<void>((resolve, reject) => {
        writeStream!.end(() => resolve());
        writeStream!.once('error', reject);
      });
      writeStream = null;

      const statSize = fs.statSync(partPath).size;
      if (totalBytes > 0 && statSize < totalBytes * 0.98) {
        throw new Error('安装包下载不完整，请重试');
      }

      if (fs.existsSync(finalPath)) {
        fs.unlinkSync(finalPath);
      }
      fs.renameSync(partPath, finalPath);

      return this.emit({
        stage: 'downloaded',
        totalBytes: totalBytes || statSize,
        transferredBytes: statSize,
        percent: 100,
        bytesPerSecond: 0,
        downloadedPath: finalPath,
        error: undefined,
      });
    } catch (err) {
      if (writeStream) {
        try {
          writeStream.destroy();
        } catch {
          // ignore
        }
      }
      if (fs.existsSync(partPath)) {
        try {
          fs.unlinkSync(partPath);
        } catch {
          // ignore
        }
      }

      if (controller.signal.aborted) {
        return this.emit({
          stage: 'available',
          transferredBytes: 0,
          percent: 0,
          bytesPerSecond: 0,
          error: undefined,
        });
      }

      const rawMsg = err instanceof Error ? err.message : String(err);
      const hint = !useMirror ? '（建议勾选“国内加速镜像”后重试）' : '';
      return this.emit({
        stage: 'error',
        bytesPerSecond: 0,
        error: `下载安装包失败：${rawMsg}${hint}`,
      });
    } finally {
      if (this.abortController === controller) {
        this.abortController = null;
      }
    }
  }

  public cancelDownload(): UpdateStatePayload {
    if (this.abortController) {
      this.abortController.abort();
      this.abortController = null;
    }
    if (this.state.stage === 'downloading') {
      return this.emit({
        stage: 'available',
        transferredBytes: 0,
        percent: 0,
        bytesPerSecond: 0,
        error: undefined,
      });
    }
    return this.getState();
  }

  public installUpdate(
    options: { silent?: boolean } | undefined,
    onWillQuit: () => void
  ): { ok: boolean; error?: string; devRevealed?: boolean } {
    const installerPath = this.state.downloadedPath;
    if (!installerPath || !fs.existsSync(installerPath)) {
      this.emit({ stage: 'available', error: '安装包文件不存在，请重新下载' });
      return { ok: false, error: '安装包文件不存在，请重新下载' };
    }

    if (this.isDev) {
      shell.showItemInFolder(installerPath);
      return { ok: true, devRevealed: true };
    }

    try {
      this.emit({ stage: 'installing', error: undefined });
      const silent = options?.silent !== false;
      const args = silent ? ['/S', '--force-run'] : [];
      const child = spawn(installerPath, args, {
        detached: true,
        stdio: 'ignore',
      });
      child.unref();

      setTimeout(() => {
        onWillQuit();
      }, 280);
      return { ok: true };
    } catch (err) {
      const msg = err instanceof Error ? err.message : '启动安装程序失败';
      this.emit({ stage: 'error', error: msg });
      return { ok: false, error: msg };
    }
  }
}
