// The pinned IMG.LY 1.7.0 data package splits one IS-Net model into ordered
// byte ranges. Never follow a manifest URL to another host or fetch code.
const version = '1.7.0';
const model = 'isnet_fp16';
const root = `https://staticimgly.com/@imgly/background-removal-data/${version}/dist/`;
export const modelKey = `${version}/${model}`;
export const maxModelBytes = 256 * 1024 * 1024;

export async function downloadModel(signal: AbortSignal, progress: (ratio: number) => void) {
  const get = async (name: string, limit: number) => {
    const url = new URL(name, root);
    if (!url.href.startsWith(root) || url.search || url.hash) throw new Error('Invalid resource');
    const response = await fetch(url, { signal, credentials: 'omit', redirect: 'error' });
    if (!response.ok || !response.body) throw new Error('Resource unavailable');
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
  const manifest = JSON.parse(await (await get('resources.json', 2 * 1024 * 1024)).text());
  const entry = manifest?.['/models/' + model];
  if (!Number.isSafeInteger(entry?.size) || entry.size <= 0 || entry.size > maxModelBytes ||
      !Array.isArray(entry.chunks) || !entry.chunks.length || entry.chunks.length > 512) {
    throw new Error('Invalid model manifest');
  }
  let offset = 0;
  const chunks: Blob[] = [];
  for (const { name, offsets } of entry.chunks) {
    if (typeof name !== 'string' || !name || !Array.isArray(offsets) || offsets[0] !== offset ||
        !Number.isSafeInteger(offsets[1]) || offsets[1] <= offset || offsets[1] > entry.size) {
      throw new Error('Invalid model range');
    }
    const part = await get(name, offsets[1] - offset);
    if (part.size !== offsets[1] - offset) throw new Error('Incomplete chunk');
    chunks.push(part);
    offset += part.size;
    progress(offset / entry.size);
  }
  if (offset !== entry.size) throw new Error('Incomplete model');
  return new Blob(chunks);
}
