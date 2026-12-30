import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

export type Request =
  | { type: 'init'; loader: string; wasm: ArrayBuffer; model: Blob }
  | { type: 'infer'; image: ImageBitmap };
export type Reply = { type: 'ready' } | { type: 'mask'; image: ImageBitmap } |
  { type: 'error'; reason: 'model' | 'runtime' | 'inference' };

const worker = self as unknown as {
  onmessage: (event: MessageEvent<Request>) => void;
  postMessage: (reply: Reply, transfer?: Transferable[]) => void;
};
let session: InferenceSession;
const size = 1024;
const pixels = size * size;

async function infer(source: ImageBitmap) {
  const canvas = new OffscreenCanvas(size, size);
  const ctx = canvas.getContext('2d', { willReadFrequently: true })!;
  try { ctx.drawImage(source, 0, 0, size, size); }
  finally { source.close(); }
  const image = ctx.getImageData(0, 0, size, size);
  const rgb = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    for (let channel = 0; channel < 3; channel++) {
      rgb[channel * pixels + i] = (image.data[i * 4 + channel] - 128) / 256;
    }
  }
  const input = new Tensor('float32', rgb, [1, 3, size, size]);
  try {
    const outputs = await session.run({ input });
    try {
      const alpha = outputs.output.data;
      if (!(alpha instanceof Float32Array) || alpha.length !== pixels) throw new Error('Invalid mask');
      for (let i = 0; i < pixels; i++) image.data[i * 4 + 3] = alpha[i] * 255;
    } finally {
      for (const tensor of Object.values(outputs)) tensor.dispose();
    }
  } finally { input.dispose(); }
  ctx.putImageData(image, 0, 0);
  return canvas.transferToImageBitmap();
}

worker.onmessage = async ({ data }) => {
  if (data.type === 'init') {
    env.wasm.numThreads = 1;
    env.wasm.wasmPaths = { mjs: data.loader };
    env.wasm.wasmBinary = new Uint8Array(data.wasm);
    try {
      session = await InferenceSession.create(await data.model.arrayBuffer(), { executionProviders: ['wasm'] });
      if (!session.inputNames.includes('input') || !session.outputNames.includes('output')) {
        worker.postMessage({ type: 'error', reason: 'model' });
        return;
      }
      worker.postMessage({ type: 'ready' });
    } catch (error) {
      // Only discard a cached blob for an explicit graph/format error.
      const invalid = /invalid (protobuf|model|graph)|protobuf parsing|failed to load model|no graph|model format/i.test(String(error));
      worker.postMessage({ type: 'error', reason: invalid ? 'model' : 'runtime' });
    }
    return;
  }
  try {
    const image = await infer(data.image);
    worker.postMessage({ type: 'mask', image }, [image]);
  } catch {
    worker.postMessage({ type: 'error', reason: 'inference' });
  }
};
