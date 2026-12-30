import { safeStorage } from 'electron';
import path from 'node:path';
import type { AiCartoonSettings, AiChange, AiStatus } from '../src/shared/types';
import { assertCurrentIndex, parseIndex, type WardrobeIndex } from './wardrobe';
import { writeVerified } from './storeFiles';

export interface StoredAi extends Partial<AiCartoonSettings> {
  apiKey?: string; // Read only for migration. Never create a new plaintext entry.
  protectedKey?: string;
}

export type AiRequestConfig = AiCartoonSettings & { apiKey: string };
export type KeyProtection = Pick<Electron.SafeStorage, 'isEncryptionAvailable' | 'encryptString' | 'decryptString'> &
  Partial<Pick<Electron.SafeStorage, 'getSelectedStorageBackend'>>;

const defaults: AiCartoonSettings = {
  provider: 'volcengine',
  baseUrl: 'https://ark.cn-beijing.volces.com/api/v3',
  model: 'doubao-seedream-5-0-260128',
};

function settingsOf(saved?: StoredAi): AiCartoonSettings {
  const provider = saved?.provider ||
    (saved?.baseUrl?.includes('googleapis.com') || saved?.model?.toLowerCase().startsWith('gemini')
      ? 'gemini' : saved?.baseUrl?.includes('dashscope') ? 'dashscope' : defaults.provider);
  return {
    provider, baseUrl: saved?.baseUrl?.trim().replace(/\/+$/, '') || defaults.baseUrl,
    model: saved?.model?.trim() || defaults.model,
  };
}

function validSettings(s: AiCartoonSettings, key?: string): boolean {
  try {
    const url = new URL(s.baseUrl);
    return ['volcengine', 'dashscope', 'gemini', 'openai_compat'].includes(s.provider) &&
      ['https:', 'http:'].includes(url.protocol) && !url.username && !url.password &&
      !url.search && !url.hash && (!key || ![s.baseUrl, s.model].some(value => value.includes(key)));
  } catch { return false; }
}

// A temporary override lives only in this process, including its endpoint. It
// cannot change the destination of the saved key, even after a restart.
export class AiCredentials {
  private session?: AiRequestConfig;
  private usable = false;

  constructor(private readonly protection: KeyProtection = safeStorage) {}

  private available(): boolean {
    try {
      return !!this.protection?.isEncryptionAvailable() &&
        this.protection.getSelectedStorageBackend?.() !== 'basic_text';
    } catch { return false; }
  }

  private unlock(saved: StoredAi): string {
    if (!saved.protectedKey || !this.available()) throw new Error('无法使用系统保护');
    const bytes = Buffer.from(saved.protectedKey, 'base64');
    if (!bytes.length || bytes.toString('base64') !== saved.protectedKey) throw new Error('配置损坏');
    const value = JSON.parse(this.protection.decryptString(bytes));
    const config = settingsOf(saved);
    if (value.provider !== config.provider || value.baseUrl !== config.baseUrl ||
        typeof value.key !== 'string' || !value.key.trim() || !validSettings(config, value.key)) {
      throw new Error('配置不匹配');
    }
    return value.key;
  }

  private protect(settings: AiCartoonSettings, key: string): StoredAi {
    if (!this.available() || !validSettings(settings, key)) throw new Error('无法保护密钥');
    const { provider, baseUrl } = settings;
    const bytes = this.protection.encryptString(JSON.stringify({ provider, baseUrl, key }));
    return { ...settings, protectedKey: bytes.toString('base64') };
  }

  // The old index stays in place until the exact bytes read back from the
  // temporary index can be decrypted and matched. No separate key file can
  // get out of sync, and a key-only change never rotates pet backups.
  private commit(dir: string, index: WardrobeIndex, aiCartoon: StoredAi, expected?: string) {
    const next = { ...index, settings: { ...index.settings, aiCartoon } };
    assertCurrentIndex(dir, index);
    return writeVerified(path.join(dir, 'state.json'), Buffer.from(JSON.stringify(next, null, 2)), bytes => {
      const parsed = parseIndex(bytes);
      if (expected && this.unlock(parsed.settings.aiCartoon!) !== expected) throw new Error('验证失败');
      assertCurrentIndex(dir, index);
      return parsed;
    });
  }

  open(dir: string, index: WardrobeIndex): WardrobeIndex {
    this.usable = false;
    const saved = index.settings.aiCartoon;
    if (!saved) return index;
    try {
      if (saved.apiKey?.trim() && !saved.protectedKey) {
        const protectedConfig = this.protect(settingsOf(saved), saved.apiKey);
        const migrated = this.commit(dir, index, protectedConfig, saved.apiKey);
        this.usable = true;
        return migrated;
      }
      if (saved.protectedKey) this.usable = !!this.unlock(saved);
      if (saved.apiKey !== undefined && (!saved.apiKey?.trim() ||
          (this.usable && this.unlock(saved) === saved.apiKey))) {
        const { apiKey, ...clean } = saved;
        return this.commit(dir, index, clean, this.usable ? apiKey : undefined);
      }
    } catch {
      // Never expose an OS exception, decrypted content or the legacy value.
      // A later boot can retry without blocking unrelated wardrobe operations.
      this.usable = false;
    }
    return index;
  }

  status(index: WardrobeIndex): AiStatus {
    const saved = index.settings.aiCartoon;
    const canProtect = this.available();
    const savedKey = saved?.apiKey?.trim() ? 'legacy' : saved?.protectedKey
      ? this.usable && canProtect ? 'protected' : 'locked' : 'none';
    const settings = settingsOf(this.session ?? saved);
    return {
      ...(validSettings(settings, this.session?.apiKey ?? saved?.apiKey) ? settings : defaults),
      canProtect, savedKey, sessionOnly: !!this.session,
      configured: !!this.session || savedKey === 'protected',
    };
  }

  change(dir: string, index: WardrobeIndex, change: AiChange): WardrobeIndex {
    if (change.action === 'end-session') {
      this.session = undefined;
      return index;
    }
    const saved = index.settings.aiCartoon;
    if (change.action === 'clear') {
      const clean = settingsOf(saved);
      const next = this.commit(dir, index, validSettings(clean, saved?.apiKey) ? clean : defaults);
      this.session = undefined;
      this.usable = false;
      return next;
    }
    if (change.action !== 'save' && change.action !== 'session') throw new Error('操作无效');
    const settings = settingsOf(change.settings);
    const replacement = change.replacement?.trim();
    const prior = change.action === 'session' ? this.session : saved;
    let key = replacement;
    if (!key && prior) {
      const previous = settingsOf(prior);
      if (previous.provider !== settings.provider || previous.baseUrl !== settings.baseUrl) {
        throw new Error('切换服务需重新输入密钥');
      }
      key = change.action === 'session' ? this.session?.apiKey : this.unlock(prior);
    }
    if (!key || !validSettings(settings, key)) throw new Error('配置无效');
    if (change.action === 'session') {
      this.session = { ...settings, apiKey: key };
      return index;
    }
    const next = this.commit(dir, index, this.protect(settings, key), key);
    this.session = undefined;
    this.usable = true;
    return next;
  }

  forRequest(index: WardrobeIndex): AiRequestConfig | undefined {
    if (this.session) return { ...this.session };
    const saved = index.settings.aiCartoon;
    if (!saved || this.status(index).savedKey !== 'protected') return;
    try { return { ...settingsOf(saved), apiKey: this.unlock(saved) }; }
    catch { this.usable = false; return; }
  }
}
