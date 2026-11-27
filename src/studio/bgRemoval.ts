import { removeBackground } from '@imgly/background-removal';
import * as ort from 'onnxruntime-web';

export interface CutoutProgress {
  label: string;
  ratio: number;
}

export async function runAiBackgroundRemoval(
  sourceCanvas: HTMLCanvasElement,
  onProgress?: (info: CutoutProgress) => void
): Promise<HTMLCanvasElement> {
  ort.env.wasm.wasmPaths = new URL('./ort/', window.location.href).href;
  ort.env.wasm.numThreads = 1;

  const blob = await new Promise<Blob>((resolve, reject) => {
    sourceCanvas.toBlob(
      (b) => (b ? resolve(b) : reject(new Error('无法编码图片数据'))),
      'image/png'
    );
  });

  const resultBlob = await removeBackground(blob, {
    device: 'cpu',
    model: 'isnet_fp16',
    proxyToWorker: false,
    output: {
      format: 'image/png',
      quality: 1,
    },
    progress: (key: string, current: number, total: number) => {
      if (!onProgress) return;
      const ratio = total > 0 ? Math.min(1, current / total) : 0;
      const label = key.includes('fetch')
        ? '首次使用正在下载本地 AI 抠图模型（会自动缓存）...'
        : 'AI 正在精细分离主体与背景...';
      onProgress({ label, ratio });
    },
  });

  const url = URL.createObjectURL(resultBlob);
  try {
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const el = new Image();
      el.onload = () => resolve(el);
      el.onerror = () => reject(new Error('抠图结果解析失败'));
      el.src = url;
    });

    const out = document.createElement('canvas');
    out.width = img.naturalWidth || sourceCanvas.width;
    out.height = img.naturalHeight || sourceCanvas.height;
    const ctx = out.getContext('2d', { willReadFrequently: true });
    ctx?.drawImage(img, 0, 0, out.width, out.height);
    return out;
  } finally {
    URL.revokeObjectURL(url);
  }
}
