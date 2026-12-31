import test from 'node:test';
import assert from 'node:assert/strict';
import { cartoonizeWithAi } from '../electron/cartoonService';
import { downloadModel, maxModelBytes } from '../src/studio/modelDownload';
import type { AiCartoonSettings, CartoonizeRequest } from '../src/shared/types';

const manifest = (size = 5, name = 'part-b', offset = 2) => Response.json({
  '/models/isnet_fp16': { size, chunks: [
    { name: 'part-a', offsets: [0, 2] }, { name, offsets: [offset, 5] },
  ] },
});

test('download requests model data only, progress follows completed bytes in order', async t => {
  const responses = [manifest(), new Response('ab'), new Response('cde')];
  const signal = new AbortController().signal;
  const paths: string[] = [];
  t.mock.method(globalThis, 'fetch', async (url: URL, init: RequestInit) => {
    assert.equal(url.hostname, 'staticimgly.com');
    assert.equal(init.credentials, 'omit');
    assert.equal(init.redirect, 'error');
    assert.ok(init.signal instanceof AbortSignal && !init.signal.aborted);
    paths.push(url.pathname.split('/').at(-1)!);
    return responses.shift()!;
  });
  const ratios: number[] = [];
  const model = await downloadModel(signal, ratio => ratios.push(ratio));
  assert.equal(await model.text(), 'abcde');
  assert.deepEqual(paths, ['resources.json', 'part-a', 'part-b']);
  assert.deepEqual(ratios, [0.4, 1]);
});

test('failed, incomplete, misdirected and malformed downloads never produce a cacheable model', async t => {
  for (const [first, second, calls] of [
    [new Response('', { status: 503 }), null, 1],
    [Response.json({}), null, 1],
    [manifest(maxModelBytes + 1), null, 1],
    [manifest(), new Response('a'), 3],
    [manifest(), new Response('abc'), 3],
    [manifest(), new Response('ab', { status: 404 }), 3],
    [manifest(5, 'https://example.invalid/part'), new Response('ab'), 1],
    [manifest(5, 'part-b', 1), new Response('ab'), 1],
    [manifest(6), new Response('ab'), 1],
  ] as const) {
    const responses = [first, second, new Response('cde')];
    const mock = t.mock.method(globalThis, 'fetch', async () => responses.shift());
    await assert.rejects(downloadModel(new AbortController().signal, () => {}));
    assert.equal(mock.mock.calls.length, calls);
    mock.mock.restore();
  }
});

test('a rejected model manifest releases its response stream', async t => {
  let canceled = false;
  t.mock.method(globalThis, 'fetch', async () =>
    new Response(new ReadableStream({ cancel() { canceled = true; } }), { status: 503 }));
  await assert.rejects(downloadModel(new AbortController().signal, () => {}));
  assert.equal(canceled, true);
});

test('downloads at most four parts at once and reorders them for inference', async t => {
  let active = 0, peak = 0;
  const chunks = Array.from({ length: 9 }, (_, i) => ({ name: String(i), offsets: [i, i + 1] }));
  t.mock.method(globalThis, 'fetch', async (url: URL) => {
    if (url.pathname.endsWith('.json')) return Response.json({ '/models/isnet_fp16': { size: 9, chunks } });
    const id = url.pathname.slice(-1);
    peak = Math.max(peak, ++active);
    await new Promise(resolve => setTimeout(resolve, id === '0' ? 20 : 1));
    active--;
    return new Response(id);
  });
  const ratios: number[] = [];
  const result = await downloadModel(new AbortController().signal, n => ratios.push(n));
  assert.equal(peak, 4);
  assert.equal(await result.text(), '012345678');
  assert.deepEqual(ratios, chunks.map((_, i) => (i + 1) / 9));
});

const settings: AiCartoonSettings = {
  provider: 'volcengine', model: 'fixture', baseUrl: 'https://example.invalid/v1',
};
const req: CartoonizeRequest = {
  style: 'pixel_sprite', imageDataUrl: 'data:image/jpeg;base64,YWJj', confirmed: settings,
};

test('missing confirmation or changed provider, URL or model blocks the photo before transport', async t => {
  const fetch = t.mock.method(globalThis, 'fetch', async () => new Response(''));
  for (const confirmed of [undefined, { ...settings, provider: 'gemini' },
    { ...settings, baseUrl: 'https://other.invalid' }, { ...settings, model: 'other' }]) {
    const result = await cartoonizeWithAi({ ...req, confirmed } as CartoonizeRequest,
      { ...settings, apiKey: 'virtual-configuration' });
    assert.equal(result.ok, false);
    assert.match(result.error!, /重新确认/);
  }
  assert.equal(fetch.mock.calls.length, 0);
});

for (const provider of ['volcengine', 'dashscope', 'gemini', 'openai_compat'] as const) {
  test(provider + ' makes one non-redirecting paid attempt even for unsupported formats, timeouts and errors', async t => {
    const confirmed = { ...settings, provider };
    for (const status of [400, 404, 405, 415, 422, 429, 501, 503, 0]) {
      const fetch = t.mock.method(globalThis, 'fetch', async () => {
        if (!status) throw new DOMException('test', 'TimeoutError');
        return new Response('fixture', { status });
      });
      const result = await cartoonizeWithAi({ ...req, confirmed }, { ...confirmed, apiKey: 'virtual-configuration' });
      assert.equal(result.ok, false);
      assert.equal(fetch.mock.calls.length, 1);
      const init = fetch.mock.calls[0].arguments[1] as RequestInit;
      assert.equal(init.method, 'POST');
      assert.equal(init.redirect, 'error');
      fetch.mock.restore();
    }
  });
}

test('an explicit generations endpoint receives one photo request, without probing edits', async t => {
  const confirmed = { ...settings, provider: 'openai_compat' as const, baseUrl: settings.baseUrl + '/images/generations' };
  const fetch = t.mock.method(globalThis, 'fetch', async () => Response.json({ data: [{ b64_json: 'YQ==' }] }));
  const result = await cartoonizeWithAi({ ...req, confirmed }, { ...confirmed, apiKey: 'virtual-configuration' });
  assert.equal(result.ok, true);
  assert.equal(fetch.mock.calls.length, 1);
  const [url, init] = fetch.mock.calls[0].arguments;
  assert.equal(url, confirmed.baseUrl);
  assert.equal(JSON.parse(init!.body as string).image, req.imageDataUrl);
});
