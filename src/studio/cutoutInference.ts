import type { Request, Reply } from './cutout.worker';

export async function loadRuntime() {
  const loader = new URL('./ort/ort-wasm-simd-threaded.mjs', window.location.href).href;
  const binary = new URL('./ort/ort-wasm-simd-threaded.wasm', window.location.href);
  const [module, response] = await Promise.all([import(/* @vite-ignore */ loader), fetch(binary)]);
  if (typeof module.default !== 'function' || !response.ok) throw new Error('Missing local runtime');
  const wasm = await response.arrayBuffer();
  if (!WebAssembly.validate(wasm)) throw new Error('Invalid local runtime');
  return { loader, wasm };
}

export class InvalidModel extends Error {}

// One request at a time. Termination also returns the WASM heap to Chromium,
// which releasing only the ONNX session cannot guarantee.
export class CutoutEngine {
  private worker = new Worker(new URL('./cutout.worker.ts', import.meta.url), { type: 'module' });

  dispose() { this.worker.terminate(); }

  private send(request: Request, transfer: Transferable[]) {
    return new Promise<Reply>((resolve, reject) => {
      this.worker.onmessage = ({ data }: MessageEvent<Reply>) => {
        if (data.type === 'error') reject(data.reason === 'model' ? new InvalidModel() : new Error(data.reason));
        else resolve(data);
      };
      this.worker.onmessageerror = this.worker.onerror = () => reject(new Error('Worker unavailable'));
      this.worker.postMessage(request, transfer);
    });
  }

  async init(runtime: Awaited<ReturnType<typeof loadRuntime>>, model: Blob) {
    await this.send({ type: 'init', ...runtime, model }, [runtime.wasm]);
  }

  async cutout(source: HTMLCanvasElement) {
    const result = document.createElement('canvas');
    result.width = source.width;
    result.height = source.height;
    const out = result.getContext('2d', { willReadFrequently: true })!;
    out.drawImage(source, 0, 0);
    const image = await createImageBitmap(result);
    const reply = await this.send({ type: 'infer', image }, [image]);
    if (reply.type !== 'mask') throw new Error('Missing mask');
    try {
      out.globalCompositeOperation = 'destination-in';
      out.drawImage(reply.image, 0, 0, result.width, result.height);
      out.globalCompositeOperation = 'source-over';
      return result;
    } finally {
      reply.image.close();
    }
  }
}
