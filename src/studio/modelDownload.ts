// The pinned IMG.LY 1.7.0 data package splits one IS-Net model into ordered
// byte ranges. Never follow a manifest URL to another host or fetch code.
const version = '1.7.0';
const model = 'isnet_fp16';
const root = `https://staticimgly.com/@imgly/background-removal-data/${version}/dist/`;
export const modelKey = `${version}/${model}`;
export const maxModelBytes = 256 * 1024 * 1024;

export async function downloadModel(signal: AbortSignal, progress: (ratio: number) => void) {
  const resource = (name: string) => {
    const url = new URL(name, root);
    if (!url.href.startsWith(root) || url.search || url.hash) throw new Error('Invalid resource');
    return url;
  };
  const get = async (url: URL, limit: number, requestSignal: AbortSignal) => {
    requestSignal.throwIfAborted();
    const response = await fetch(url, { signal: requestSignal, credentials: 'omit', redirect: 'error' });
    if (!response.ok || !response.body) {
      void response.body?.cancel().catch(() => {});
      throw new Error('Resource unavailable');
    }
    const reader = response.body.getReader();
    const parts: BlobPart[] = [];
    let received = 0;
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      received += value.byteLength;
      if (received > limit) {
        await reader.cancel();
        throw new Error('Oversized resource');
      }
      parts.push(value);
    }
    return new Blob(parts);
  };
  const manifest = JSON.parse(await (await get(resource('resources.json'), 2 * 1024 * 1024, signal)).text());
  const entry = manifest?.['/models/' + model];
  if (!Number.isSafeInteger(entry?.size) || entry.size <= 0 || entry.size > maxModelBytes ||
      !Array.isArray(entry.chunks) || !entry.chunks.length || entry.chunks.length > 512) {
    throw new Error('Invalid model manifest');
  }
  let offset = 0;
  const ranges: { url: URL; size: number }[] = [];
  for (const { name, offsets } of entry.chunks) {
    if (typeof name !== 'string' || !name || !Array.isArray(offsets) || offsets[0] !== offset ||
        !Number.isSafeInteger(offsets[1]) || offsets[1] <= offset || offsets[1] > entry.size) {
      throw new Error('Invalid model range');
    }
    ranges.push({ url: resource(name), size: offsets[1] - offset });
    offset = offsets[1];
  }
  if (offset !== entry.size) throw new Error('Incomplete model');
  // Validate the entire manifest first. Assemble by manifest index even when
  // requests finish out of order, and abort siblings on the first failure.
  const chunks: Blob[] = [];
  const stop = new AbortController();
  const combined = AbortSignal.any([signal, stop.signal]);
  let next = 0, received = 0;
  async function consume() {
    while (next < ranges.length) {
      const index = next++;
      const { url, size } = ranges[index];
      const part = await get(url, size, combined);
      combined.throwIfAborted();
      if (part.size !== size) throw new Error('Incomplete chunk');
      chunks[index] = part;
      received += size;
      progress(received / entry.size);
    }
  }
  try {
    await Promise.all(Array.from({ length: Math.min(4, ranges.length) }, consume));
    return new Blob(chunks);
  } catch (error) {
    stop.abort();
    throw error;
  }
}
