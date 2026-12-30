import { useSyncExternalStore } from 'react';
import { modelCache } from './modelCache';
import { downloadModel } from './modelDownload';

export interface CutoutProgress {
  label: string;
  ratio: number;
}

interface Status {
  busy?: boolean;
  resident?: boolean;
  runtime: '运行时待加载' | '运行时已就绪' | '运行时不可用';
  model: '正在检查模型' | '模型未下载' | '模型下载中' | '模型校验中' | '模型已缓存' |
    '模型下载失败' | '模型下载已停止' | '模型缓存损坏' | '模型仅本次可用';
  percent?: number;
}

let status: Status = { runtime: '运行时待加载', model: '正在检查模型' };
const listeners = new Set<() => void>();
function update(patch: Partial<Status>) {
  status = { ...status, ...patch };
  listeners.forEach(listener => listener());
}

let cached: Promise<Blob | undefined> | undefined;
function inspect() {
  return cached ??= modelCache().catch(() => undefined).then(blob => {
    update({ model: blob ? '模型已缓存' : '模型未下载' });
    return blob;
  });
}

function subscribe(listener: () => void) {
  listeners.add(listener);
  void inspect();
  return () => { listeners.delete(listener); };
}

export function useCutoutStatus() {
  return useSyncExternalStore(subscribe, () => status);
}

let transfer: AbortController | undefined;
export function cancelModelDownload() {
  transfer?.abort('stopped');
}

type Engine = typeof import('./cutoutInference');
let session: InstanceType<Engine['CutoutEngine']> | undefined;
let idle: number | undefined;

function release() {
  window.clearTimeout(idle);
  session?.dispose();
  session = undefined;
  cached = undefined;
  update({ resident: false, runtime: '运行时待加载',
    ...(status.model === '模型仅本次可用' && { model: '模型未下载' }) });
}

export async function clearModelCache() {
  if (status.busy) return;
  update({ busy: true });
  try {
    await modelCache(null);
    release();
    cached = Promise.resolve(undefined);
    update({ model: '模型未下载' });
  } finally {
    update({ busy: false });
  }
}

async function start(engine: Engine, report?: (info: CutoutProgress) => void) {
  const [saved, runtime] = await Promise.all([inspect(), engine.loadRuntime().catch(() => {
    update({ runtime: '运行时不可用' });
    throw new Error('无法加载本机抠图运行时。');
  })]);
  update({ runtime: '运行时已就绪' });
  let model = saved;
  if (!model) {
    if (!navigator.onLine) throw new Error('当前离线，联网后可下载抠图模型。');
    const controller = new AbortController();
    transfer = controller;
    const interrupt = () => controller.abort();
    let timeout: number;
    window.addEventListener('offline', interrupt);
    const progress = (ratio: number) => {
      window.clearTimeout(timeout);
      timeout = window.setTimeout(interrupt, 120_000);
      const percent = Math.floor(ratio * 100);
      update({ model: '模型下载中', percent });
      report?.({ label: '正在下载抠图模型 · ' + percent + '%', ratio: ratio * 0.8 });
    };
    progress(0);
    try {
      model = await downloadModel(controller.signal, progress);
      controller.signal.throwIfAborted();
    } catch {
      if (controller.signal.reason === 'stopped') {
        update({ model: '模型下载已停止' });
        throw new Error('已停止下载。');
      }
      update({ model: '模型下载失败' });
      throw new Error('模型下载未完成，可联网后再点「AI 智能抠图」。');
    } finally {
      window.clearTimeout(timeout!);
      window.removeEventListener('offline', interrupt);
      transfer = undefined;
    }
    update({ model: '模型校验中' });
  }
  report?.({ label: '正在本机加载抠图模型…', ratio: 0.82 });
  const loaded = new engine.CutoutEngine();
  try {
    await loaded.init(runtime, model);
  } catch (error) {
    loaded.dispose();
    if (!(error instanceof engine.InvalidModel)) {
      update({ runtime: '运行时不可用' });
      throw new Error('推理线程启动失败，请稍后重试。');
    }
    if (saved) {
      cached = Promise.resolve(undefined);
      await modelCache(null).catch(() => {});
    }
    update({ model: saved ? '模型缓存损坏' : '模型下载失败' });
    throw new Error('模型无法加载，请手动重新下载。');
  }
  if (!saved) {
    try {
      await modelCache(model);
      update({ model: '模型已缓存' });
    } catch {
      update({ model: '模型仅本次可用' });
    }
  }
  return loaded;
}

export async function runAiBackgroundRemoval(
  source: HTMLCanvasElement,
  report?: (info: CutoutProgress) => void
): Promise<HTMLCanvasElement> {
  if (status.busy) throw new Error('抠图模型正在使用中，请稍后再试。');
  window.clearTimeout(idle);
  update({ busy: true });
  try {
    if (!session) {
      const engine = await import('./cutoutInference').catch(() => {
        update({ runtime: '运行时不可用' });
        throw new Error('无法启动本机抠图运行时。');
      });
      session = await start(engine, report);
      update({ resident: true });
    }
    report?.({ label: '正在本机分离主体与背景…', ratio: 0.9 });
    try {
      return await session.cutout(source);
    } catch {
      release();
      throw new Error('本机抠图失败，请检查图片或改用画笔。');
    }
  } finally {
    update({ busy: false });
    if (session) idle = window.setTimeout(release, 120_000);
  }
}
