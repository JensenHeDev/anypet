import test, { type TestContext } from 'node:test';
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { UpdateService, GITHUB_RELEASES_API, GITHUB_LATEST_WEB, GITHUB_RAW_PACKAGE_JSON } from '../electron/updateService';
import { assetUrl, checksumFor, installerName, MANIFEST, RELEASES_PAGE } from '../electron/updateIntegrity';
import type { UpdateStatePayload } from '../src/shared/types';
import { updatePromptDue } from '../src/shared/updatePrompt';

const version = '1.4.2';
const name = 'AnyPet-Setup-1.4.2.exe';
const page = RELEASES_PAGE + '/tag/v1.4.2';
const direct = RELEASES_PAGE + '/download/v1.4.2/' + name;
const official = RELEASES_PAGE + '/download/v1.4.2/SHA256SUMS.txt';
const mirror = 'https://gh-proxy.com/';
const bytes = Buffer.from('local sample, never executable');
const other = Buffer.alloc(bytes.length, 42);
const digest = createHash('sha256').update(bytes).digest('hex');
const sums = digest + '  ' + name + '\r\n' + '0'.repeat(64) + '  ' + name + '.blockmap\r\n';
const json = (body: unknown) => Response.json(body);

function fixture(t: TestContext, dev = false) {
  const directory = fs.mkdtempSync(path.resolve('build', 'update-test-'));
  t.after(() => fs.rmSync(directory, { recursive: true, force: true }));
  const file = path.join(directory, name);
  const requests: string[] = [];
  const states: UpdateStatePayload[] = [];
  const starts: { file: string; args: string[] }[] = [];
  const reveals: string[] = [];
  const asset = { name, browser_download_url: direct, size: bytes.length };
  const release = { tag_name: 'v' + version, assets: [asset], html_url: 'https://example.invalid/' };
  const routes = new Map<string, (init: RequestInit) => Response | Promise<Response>>([
    [GITHUB_RELEASES_API, () => json(release)],
    [direct, () => new Response(bytes)],
    [official, () => new Response(sums)],
  ]);
  const service = new UpdateService(dev, state => states.push(state), {
    version: '1.4.1', directory,
    request: async (input, init) => {
      const url = String(input);
      requests.push(url);
      const route = routes.get(url);
      if (!route) throw new Error('offline');
      return route(init ?? {});
    },
    reveal: file => reveals.push(file),
    launch: async (file, args) => { starts.push({ file, args }); },
  });
  let quits = 0;
  const install = (silent = true) => service.installUpdate({ silent }, () => { quits++; });
  const blocked = async () => {
    assert.equal((await install()).ok, false);
    assert.deepEqual(starts, []);
    assert.deepEqual(reveals, []);
    assert.equal(quits, 0);
    assert.equal(service.getState().downloadedPath, undefined);
  };
  return { directory, file, requests, states, starts, reveals, routes, service, install, blocked, release, asset };
}

test('only an actionable background release prompts, once per version in 24 hours', async t => {
  const f = fixture(t);
  const now = Date.now();
  const day = 24 * 60 * 60 * 1000;
  const seen = { lastUpdatePromptVersion: version, lastUpdatePromptAt: now };
  const check = () => f.service.checkForUpdates({ silent: true });
  f.release.tag_name = 'v1.4.1';
  assert.equal(updatePromptDue(await check(), {}), false);
  f.release.tag_name = 'v' + version;
  f.asset.name = 'other.exe';
  assert.equal(updatePromptDue(await check(), {}), false);
  f.asset.name = name;
  const found = await check();
  assert.equal(updatePromptDue(found, {}), true);
  assert.equal(updatePromptDue(found, seen, now + day - 1), false);
  assert.equal(updatePromptDue(found, seen, now + day), true);
  assert.equal(updatePromptDue(found, { ...seen, lastUpdatePromptVersion: '1.4.1' }, now), true);
  assert.equal(updatePromptDue(found, seen, now - 1), true, 'clock rollback');
  assert.equal(updatePromptDue({ ...found, stage: 'error' }, {}), false);
  const ready = await f.service.downloadUpdate();
  assert.equal(updatePromptDue(ready, seen, now + 1000), false, 'no second prompt after download');
  assert.equal(updatePromptDue(await check(), {}), true, 'verified cache on next launch');
  assert.equal(updatePromptDue(await f.service.checkForUpdates(), {}), false, 'manual check');
  assert.equal(f.starts.length, 0);
});

test('version-bound official URLs and unambiguous SHA256SUMS entries', () => {
  assert.equal(installerName(version), name);
  assert.equal(assetUrl(version, MANIFEST), official);
  assert.throws(() => installerName('1.4.2-rc'));
  assert.throws(() => assetUrl(version, '../' + name));
  assert.equal(checksumFor('\uFEFF' + sums, name), digest);
  assert.equal(checksumFor(digest.toUpperCase() + ' *' + name, name), digest);
  for (const invalid of ['', sums + sums, sums.slice(1), sums.replace(name, 'x' + name),
    digest + '  ' + name + '.blockmap', digest + '  ./'+name, digest + '  ' + name + '\0']) {
    assert.throws(() => checksumFor(invalid, name));
  }
});

test('direct download verifies before enabling install and again before a single simulated launch', async t => {
  const f = fixture(t);
  assert.equal((await f.service.checkForUpdates()).releaseUrl, page);
  await f.blocked();
  const ready = await f.service.downloadUpdate();
  assert.equal(ready.downloadedPath, f.file);
  assert.deepEqual(f.states.map(s => s.stage), ['checking', 'available', 'downloading', 'verifying', 'downloaded']);
  assert.deepEqual(fs.readFileSync(f.file), bytes);
  const first = f.install();
  assert.equal((await f.install()).ok, false);
  assert.equal((await first).ok, true);
  assert.deepEqual(f.starts, [{ file: f.file, args: ['/S', '--force-run'] }]);
  assert.equal(f.service.getState().stage, 'installing');
  assert.deepEqual(f.requests, [GITHUB_RELEASES_API, direct, official, official]);
  assert.equal((await f.install()).ok, false);
});

for (const mode of ['mirror', 'automatic fallback', 'mirror discovery']) {
  test(mode + ' always checks the direct official manifest', async t => {
    const f = fixture(t);
    f.routes.delete(direct);
    if (mode === 'mirror discovery') {
      f.routes.delete(GITHUB_RELEASES_API);
      f.routes.set(mirror + GITHUB_RAW_PACKAGE_JSON, () => json({ version }));
    }
    f.routes.set(mirror + direct, () => new Response(bytes));
    f.routes.set(mirror + official, () => new Response('untrusted'));
    assert.equal((await f.service.checkForUpdates({ silent: true })).stage, 'available');
    const ready = await f.service.downloadUpdate(mode === 'automatic fallback'
      ? { fallbackMirror: true } : mode === 'mirror' ? { useMirror: true } : {});
    assert.equal(ready.stage, 'downloaded');
    assert.deepEqual(f.requests.slice(-2), [mirror + direct, official]);
    assert.ok(!f.requests.includes(mirror + official));
    assert.equal((await f.install(false)).ok, true);
    assert.deepEqual(f.starts, [{ file: f.file, args: [] }]);
  });
}

test('HTML discovery without asset sizes verifies an existing cache instead of downloading', async t => {
  const f = fixture(t);
  f.routes.delete(GITHUB_RELEASES_API);
  f.routes.set(GITHUB_LATEST_WEB, () => Object.defineProperty(new Response(''), 'url', { value: page }));
  f.routes.set(RELEASES_PAGE + '/expanded_assets/v' + version, () => new Response('<a href="' + direct + '">'));
  fs.writeFileSync(f.file, bytes);
  assert.equal((await f.service.checkForUpdates()).stage, 'downloaded');
  assert.deepEqual(f.states.map(s => s.stage), ['checking', 'verifying', 'downloaded']);
  assert.equal(f.requests.at(-1), official);
  assert.ok(!f.requests.includes(direct));
});

for (const source of ['direct', 'mirror', 'old cache', 'before launch', 'dev reveal']) {
  test(source + ' rejects same-length changes, deletes only the bad cache and permits retry', async t => {
    const f = fixture(t, source === 'dev reveal');
    const unrelated = path.join(f.directory, 'unrelated.exe');
    fs.writeFileSync(unrelated, other);
    if (source === 'old cache') fs.writeFileSync(f.file, other);
    await f.service.checkForUpdates();
    if (source === 'direct' || source === 'mirror') {
      f.routes.set(source === 'mirror' ? mirror + direct : direct, () => new Response(other));
      await f.service.downloadUpdate({ useMirror: source === 'mirror' });
    } else if (source !== 'old cache') {
      assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
      fs.writeFileSync(f.file, other);
    }
    await f.blocked();
    assert.equal(f.service.getState().stage, 'error');
    assert.equal(fs.existsSync(f.file), false);
    assert.deepEqual(fs.readFileSync(unrelated), other);
    f.routes.set(direct, () => new Response(bytes));
    assert.equal((await f.service.downloadUpdate({ useMirror: false })).stage, 'downloaded');
  });
}

for (const [reason, response] of Object.entries({
  offline: () => { throw new Error('offline'); },
  missing: () => new Response('', { status: 404 }),
  'wrong version': () => new Response(sums.replaceAll(version, '1.4.3')),
  'missing entry': () => new Response(digest + '  ' + name + '.blockmap'),
  duplicate: () => new Response(sums + sums),
  'invalid hex': () => new Response(sums.replace(digest, 'z'.repeat(64))),
  oversized: () => new Response(sums + ' '.repeat(65537)),
  'untrusted redirect': () => Response.redirect(mirror + official),
  'insecure redirect': () => Response.redirect('http://release-assets.githubusercontent.com/file'),
})) {
  test(reason + ' keeps the unverified download and retries only the official manifest', async t => {
    const f = fixture(t);
    await f.service.checkForUpdates();
    f.routes.set(official, response);
    const pending = await f.service.downloadUpdate();
    assert.equal(pending.stage, 'verification-pending');
    assert.equal(pending.releaseUrl, page);
    assert.deepEqual(fs.readFileSync(f.file), bytes);
    await f.blocked();
    assert.deepEqual(f.requests, [GITHUB_RELEASES_API, direct, official]);
    const cdn = 'https://release-assets.githubusercontent.com/github-production-release-asset/test';
    f.routes.set(official, init => {
      if (init.redirect !== 'manual' || init.cache !== 'no-store') throw new Error('unsafe request');
      return Response.redirect(cdn);
    });
    f.routes.set(cdn, () => new Response(sums));
    assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
    assert.deepEqual(f.requests.slice(3), [official, cdn]);
  });
}

test('manifest unavailable on cache reuse and again at launch never authorizes a stale result', async t => {
  const f = fixture(t);
  fs.writeFileSync(f.file, bytes);
  f.routes.delete(official);
  assert.equal((await f.service.checkForUpdates({ silent: true })).stage, 'verification-pending');
  await f.blocked();
  f.routes.set(official, () => new Response(sums));
  assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
  f.routes.delete(official);
  await f.blocked();
  assert.equal(f.service.getState().stage, 'verification-pending');
  assert.deepEqual(fs.readFileSync(f.file), bytes);
  f.routes.set(official, () => new Response(sums));
  await f.service.downloadUpdate();
  f.routes.set(official, () => new Response(sums.replace(digest, 'f'.repeat(64))));
  await f.blocked();
  assert.equal(fs.existsSync(f.file), false);
});

test('rechecking, duplicate downloads and IPC install cannot bypass a pending comparison', async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  const waiting = Promise.withResolvers<Response>();
  const reached = Promise.withResolvers<void>();
  f.routes.set(official, () => { reached.resolve(); return waiting.promise; });
  const download = f.service.downloadUpdate();
  await reached.promise;
  await f.blocked();
  assert.equal((await f.service.checkForUpdates()).stage, 'verifying');
  assert.equal((await f.service.downloadUpdate()).stage, 'verifying');
  assert.equal(f.service.cancelDownload().stage, 'verifying');
  waiting.resolve(new Response(sums));
  assert.equal((await download).stage, 'downloaded');
  assert.equal(f.requests.length, 3);
  f.release.tag_name = 'v1.4.1';
  assert.equal((await f.service.checkForUpdates()).stage, 'up-to-date');
  await f.blocked();
});

test('offline and truncated transfers leave no reusable partial file', async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  f.routes.delete(direct);
  assert.equal((await f.service.downloadUpdate()).stage, 'error');
  await f.blocked();
  f.routes.set(direct, () => new Response(bytes.subarray(1)));
  assert.equal((await f.service.downloadUpdate()).stage, 'error');
  await f.blocked();
  f.routes.set(direct, () => new Response(bytes, { headers: { 'content-length': String(bytes.length + 1) } }));
  assert.equal((await f.service.downloadUpdate()).stage, 'error');
  assert.deepEqual(fs.readdirSync(f.directory), []);
  f.routes.set(direct, () => new Response(bytes));
  assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
});

test('unused error pages are canceled before trying a download mirror', async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  let canceled = false;
  f.routes.set(direct, () => new Response(new ReadableStream({ cancel() { canceled = true; } }), { status: 503 }));
  f.routes.set(mirror + direct, () => {
    assert.equal(canceled, true);
    return new Response(bytes);
  });
  assert.equal((await f.service.downloadUpdate({ fallbackMirror: true })).stage, 'downloaded');
});

test('an oversized stream stops before EOF and cannot leave a partial installer', { timeout: 5000 }, async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  let canceled = false;
  f.routes.set(direct, () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(new Uint8Array(bytes.length + 1)); },
    cancel() { canceled = true; },
  })));
  const result = await f.service.downloadUpdate();
  assert.equal(result.stage, 'error');
  assert.ok(canceled);
  assert.deepEqual(fs.readdirSync(f.directory), []);
  assert.ok(!f.requests.includes(official));
  f.routes.set(direct, () => new Response(bytes));
  assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
});

test('stalled installer requests time out and free the slot for retry', async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  t.mock.timers.enable({ apis: ['setTimeout'] });
  f.routes.set(direct, init => new Promise((_, reject) => {
    init.signal!.addEventListener('abort', () => reject(new Error('timeout')), { once: true });
  }));
  const transfer = f.service.downloadUpdate();
  t.mock.timers.tick(120_000);
  assert.equal((await transfer).stage, 'error');
  assert.deepEqual(fs.readdirSync(f.directory), []);
  t.mock.timers.reset();
  f.routes.set(direct, () => new Response(bytes));
  assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
});

test('cancel during streaming closes the partial file, never installs, then retries', async t => {
  const f = fixture(t);
  await f.service.checkForUpdates();
  const reading = Promise.withResolvers<void>();
  f.routes.set(direct, () => new Response(new ReadableStream({
    start(controller) { controller.enqueue(bytes.subarray(0, 2)); },
    pull() { reading.resolve(); },
  })));
  const transfer = f.service.downloadUpdate();
  await reading.promise;
  f.service.cancelDownload();
  assert.equal((await transfer).stage, 'available');
  assert.deepEqual(fs.readdirSync(f.directory), []);
  assert.ok(!f.requests.includes(official));
  await f.blocked();
  f.routes.set(direct, () => new Response(bytes));
  assert.equal((await f.service.downloadUpdate()).stage, 'downloaded');
});

test('unrelated files, foreign URLs and non-release tags cannot become install targets', async t => {
  const f = fixture(t);
  f.asset.name = 'something-else.exe';
  assert.equal((await f.service.checkForUpdates()).assetName, undefined);
  f.asset.name = name;
  f.asset.browser_download_url = 'https://example.invalid/' + name;
  assert.equal((await f.service.checkForUpdates()).assetName, undefined);
  f.release.tag_name = 'v1.4.2-beta';
  assert.equal((await f.service.checkForUpdates()).stage, 'error');
  await f.blocked();
  assert.ok(f.requests.every(url => url === GITHUB_RELEASES_API));
});
