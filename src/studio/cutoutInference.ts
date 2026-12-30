import { env, InferenceSession, Tensor } from 'onnxruntime-web/wasm';

// IMG.LY's high-level loader re-fetches both the manifest and WASM and
// memoizes rejected sessions. Use the bundled CPU runtime with explicit bytes
// so a cold offline start and a manual retry both work.
export async function loadRuntime() {
  const mjs = new URL('./ort/ort-wasm-simd-threaded.mjs', window.location.href).href;
  // Verify the packaged loader before fetching weights. A missing local
  // asset must not invalidate a user's otherwise usable cached model.
  const loader = await import(/* @vite-ignore */ mjs);
  if (typeof loader.default !== 'function') throw new Error('Missing local loader');
  const response = await fetch(new URL('./ort/ort-wasm-simd-threaded.wasm', window.location.href));
  if (!response.ok) throw new Error('Missing local runtime');
  const bytes = await response.arrayBuffer();
  if (!WebAssembly.validate(bytes)) throw new Error('Invalid local runtime');
  env.wasm.numThreads = 1;
  env.wasm.wasmPaths = { mjs };
  env.wasm.wasmBinary = new Uint8Array(bytes);
}

export async function loadSession(model: Blob) {
  const session = await InferenceSession.create(await model.arrayBuffer(), { executionProviders: ['wasm'] });
  if (!session.inputNames.includes('input') || !session.outputNames.includes('output')) {
    await session.release();
    throw new Error('Unexpected model');
  }
  return session;
}

export async function cutout(session: InferenceSession, source: HTMLCanvasElement) {
  // IS-Net FP16 uses normalized RGB planes [1,3,1024,1024] and one alpha plane.
  const size = 1024;
  const pixels = size * size;
  const mask = document.createElement('canvas');
  mask.width = mask.height = size;
  const ctx = mask.getContext('2d', { willReadFrequently: true })!;
  ctx.drawImage(source, 0, 0, size, size);
  const image = ctx.getImageData(0, 0, size, size);
  const rgb = new Float32Array(pixels * 3);
  for (let i = 0; i < pixels; i++) {
    for (let channel = 0; channel < 3; channel++) {
      rgb[channel * pixels + i] = (image.data[i * 4 + channel] - 128) / 256;
    }
  }
  const { output } = await session.run({ input: new Tensor('float32', rgb, [1, 3, size, size]) });
  const alpha = output.data;
  if (!(alpha instanceof Float32Array) || alpha.length !== pixels) throw new Error('Invalid mask');
  for (let i = 0; i < pixels; i++) image.data[i * 4 + 3] = alpha[i] * 255;
  ctx.putImageData(image, 0, 0);
  const result = document.createElement('canvas');
  result.width = source.width;
  result.height = source.height;
  const out = result.getContext('2d', { willReadFrequently: true })!;
  out.drawImage(source, 0, 0);
  out.globalCompositeOperation = 'destination-in';
  out.drawImage(mask, 0, 0, result.width, result.height);
  out.globalCompositeOperation = 'source-over';
  return result;
}
