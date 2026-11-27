import { app, shell } from 'electron';
import { spawn } from 'node:child_process';
import fs from 'node:fs';
import path from 'node:path';
import type { UpdateStatePayload } from '../src/shared/types';

export const GITHUB_OWNER = 'Adkins7';
export const GITHUB_REPO = 'anypet';
export const GITHUB_RELEASES_API = `https://api.github.com/repos/${GITHUB_OWNER}/${GITHUB_REPO}/releases/latest`;
export const GITHUB_RELEASES_PAGE = `https://github.com/${GITHUB_OWNER}/${GITHUB_REPO}/releases`;

const DOWNLOAD_MIRRORS = ['https://gh-proxy.com/', 'https://ghfast.top/'];
const CHECK_TIMEOUT_MS = 15_000;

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

  public async checkForUpdates(options?: { silent?: boolean }): Promise<UpdateStatePayload> {
    if (this.state.stage === 'downloading' || this.state.stage === 'installing') {
      return this.getState();
    }

    const silent = !!options?.silent;
    if (!silent) {
      this.emit({ stage: 'checking', error: undefined });
    }

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS);

    try {
      const res = await fetch(GITHUB_RELEASES_API, {
        headers: {
          Accept: 'application/vnd.github+json',
          'User-Agent': `AnyPet-Desktop/${app.getVersion()}`,
        },
        signal: controller.signal,
      });

      if (res.status === 404) {
        if (silent) return this.getState();
        return this.emit({
          stage: 'up-to-date',
          latestVersion: app.getVersion(),
          releaseNotes: 'GitHub 仓库暂未发布 Release 安装包，当前为本地最新版本。',
          releaseUrl: GITHUB_RELEASES_PAGE,
          error: undefined,
        });
      }

      if (!res.ok) {
        if (silent) return this.getState();
        const detail =
          res.status === 403
            ? 'GitHub API 访问频率受限 (403)，请稍后再试'
            : `检查更新失败 (HTTP ${res.status})`;
        return this.emit({ stage: 'error', error: detail });
      }

      const release = (await res.json()) as GithubReleaseResponse;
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
        error: asset
          ? undefined
          : '已检测到新版本，但该 Release 尚未附带 Windows (.exe) 安装包',
      });
    } catch (err) {
      if (silent) return this.getState();
      const msg =
        err instanceof Error && err.name === 'AbortError'
          ? '连接 GitHub 超时，请检查网络后重试'
          : err instanceof Error
          ? `检查更新失败：${err.message}`
          : '检查更新失败，请检查网络连接';
      return this.emit({ stage: 'error', error: msg });
    } finally {
      clearTimeout(timer);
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
