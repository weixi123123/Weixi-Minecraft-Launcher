'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { UpdateService, compareVersions, parseReleaseManifest, parseVersion, mirrorCandidateUrls } = require('../electron/lib/updater.cjs');

async function startServer(payload = Buffer.from('MZ-not-a-real-installer'), manifestPatch = {}) {
  const state = { manifestPatch, requests: [], rangeRequests: [] };
  const server = http.createServer((req, res) => {
    state.requests.push(req.url);
    if (req.url === '/latest.json') {
      const manifest = {
        schema: 1,
        version: '1.0.1',
        tag: 'v1.0.1',
        releasedAt: '2027-01-02T00:00:00.000Z',
        notes: '修复问题\n新增首页模块',
        releaseUrl: 'https://github.com/example/weixi/releases/tag/v1.0.1',
        installer: {
          file: 'Weixi-Minecraft-Launcher-Setup-1.0.1.exe',
          url: `${state.base}/installer.exe`,
          size: payload.length,
          sha256: crypto.createHash('sha256').update(payload).digest('hex'),
        },
        ...state.manifestPatch,
      };
      res.writeHead(200, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify(manifest));
      return;
    }
    if (req.url === '/installer.exe') {
      const range = /^bytes=(\d+)-(\d+)$/.exec(req.headers.range || '');
      if (range) {
        const start = Number(range[1]);
        const end = Math.min(Number(range[2]), payload.length - 1);
        state.rangeRequests.push(req.headers.range);
        res.writeHead(206, {
          'Content-Type': 'application/octet-stream', 'Content-Length': end - start + 1,
          'Content-Range': `bytes ${start}-${end}/${payload.length}`, 'Accept-Ranges': 'bytes',
        });
        res.end(payload.subarray(start, end + 1));
        return;
      }
      res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': payload.length });
      res.end(payload);
      return;
    }
    if (req.url === '/bad-json') { res.writeHead(200); res.end('not json'); return; }
    res.writeHead(404); res.end('not found');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  state.base = `http://127.0.0.1:${port}`;
  state.server = server;
  state.close = () => new Promise((resolve) => server.close(resolve));
  return state;
}

function makeService(server, dir, options = {}) {
  const events = [];
  const opened = [];
  const progress = [];
  let quitCount = 0;
  const service = new UpdateService({
    currentVersion: '1.0.0',
    repo: 'example/weixi',
    manifestUrl: `${server.base}/latest.json`,
    tempDir: path.join(dir, 'updates'),
    getConfig: () => ({ autoUpdateCheck: true }),
    onProgress: (event) => progress.push(event),
    openPath: async (filePath) => { opened.push(filePath); return options.openError || ''; },
    quit: () => { quitCount += 1; },
    now: options.now || (() => Date.parse('2027-01-02T01:00:00Z')),
    ...options.service,
  });
  return { service, events, opened, progress, getQuitCount: () => quitCount };
}

test('semver comparison and manifest validation reject unsafe update metadata', () => {
  assert.equal(compareVersions('1.0.1', '1.0.0'), 1);
  assert.equal(compareVersions('v1.0.0', '1.0.0'), 0);
  assert.equal(compareVersions('1.10.0', '1.9.9'), 1);
  assert.equal(compareVersions('1.0.0-beta.2', '1.0.0-beta.1'), 1);
  assert.equal(compareVersions('1.0.0', '1.0.0-rc.1'), 1);
  assert.equal(compareVersions('1.0.0-alpha', '1.0.0-beta'), -1);
  assert.equal(parseVersion('1.2.3').minor, 2);
  assert.equal(parseVersion('nonsense'), null);
  const good = {
    schema: 1, version: 'v1.0.1', notes: 'hello',
    installer: { file: 'Weixi Setup.exe', url: 'https://github.com/example/weixi/releases/download/v1.0.1/Weixi.exe', size: 1234, sha256: 'a'.repeat(64) },
  };
  const parsed = parseReleaseManifest(JSON.stringify(good));
  assert.equal(parsed.version, '1.0.1');
  assert.equal(parsed.installer.size, 1234);
  assert.throws(() => parseReleaseManifest('{oops'), /JSON/);
  assert.throws(() => parseReleaseManifest({ ...good, schema: 99 }), /不受支持/);
  assert.throws(() => parseReleaseManifest({ ...good, installer: { ...good.installer, url: 'http://insecure.example/file.exe' } }), /HTTPS/);
  assert.throws(() => parseReleaseManifest({ ...good, installer: { ...good.installer, sha256: '1234' } }), /SHA-256/);
  assert.throws(() => parseReleaseManifest({ ...good, installer: { ...good.installer, size: 0 } }), /大小/);
  assert.equal(parseReleaseManifest({ ...good, installer: { ...good.installer, url: 'http://127.0.0.1:1234/a.exe' } }, { allowHttp: true }).installer.url, 'http://127.0.0.1:1234/a.exe');
  const svc = new UpdateService({ currentVersion: '1.0.0', repo: 'example/weixi' });
  assert.equal(svc.manifestEndpoint, 'https://github.com/example/weixi/releases/latest/download/latest.json');
});

test('GitHub manifest check reports available / up-to-date / error, respects auto-check setting and throttles', async () => {
  const server = await startServer();
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'weixi-update-'));
  let clock = Date.parse('2027-01-02T01:00:00Z');
  const { service } = makeService(server, dir, { now: () => clock });
  try {
    const first = await service.autoCheck();
    assert.equal(first.status, 'available');
    assert.equal(first.latest.version, '1.0.1');
    assert.match(first.latest.notes, /新增首页模块/);
    assert.equal(server.requests.filter((u) => u === '/latest.json').length, 1);
    assert.equal((await service.getInfo()).repo, 'example/weixi');

    // Within six hours: cached result, no new network call.
    clock += 60 * 60 * 1000;
    assert.equal((await service.autoCheck()).status, 'available');
    assert.equal(server.requests.filter((u) => u === '/latest.json').length, 1);
    // After the throttle window: checked again.
    clock += 6 * 60 * 60 * 1000;
    await service.autoCheck();
    assert.equal(server.requests.filter((u) => u === '/latest.json').length, 2);

    // Manual check always gets fresh data.
    await service.check();
    assert.equal(server.requests.filter((u) => u === '/latest.json').length, 3);

    const disabled = makeService(server, dir, { service: { getConfig: () => ({ autoUpdateCheck: false }) } });
    const beforeDisabled = server.requests.length;
    const skipped = await disabled.service.autoCheck();
    assert.equal(skipped.status, 'idle');
    assert.equal(skipped.skipped, true);
    assert.equal(server.requests.length, beforeDisabled);

    const current = makeService(server, dir, { service: { currentVersion: '1.0.1' } });
    const latest = await current.service.check();
    assert.equal(latest.status, 'up-to-date');
    await assert.rejects(() => current.service.downloadUpdate(), /最新版本/);

    const missing = makeService(server, dir, { service: { manifestUrl: `${server.base}/does-not-exist` } });
    const notFound = await missing.service.check();
    assert.equal(notFound.status, 'error');
    assert.match(notFound.error, /404|找不到/);

    const bad = makeService(server, dir, { service: { manifestUrl: `${server.base}/bad-json` } });
    const badResult = await bad.service.check();
    assert.equal(badResult.status, 'error');
    assert.match(badResult.error, /JSON/);

    const unconfigured = new UpdateService({ currentVersion: '1.0.0', repo: '' });
    const unconfiguredResult = await unconfigured.check();
    assert.equal(unconfiguredResult.status, 'error');
    assert.equal(unconfiguredResult.code, 'not_configured');
  } finally { await server.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('update download reports progress, verifies size and SHA-256, then installs the verified installer', async () => {
  const payload = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(256 * 1024)]);
  const server = await startServer(payload);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'weixi-update-'));
  const { service, progress, opened, getQuitCount } = makeService(server, dir);
  try {
    const checked = await service.check();
    assert.equal(checked.status, 'available');
    const result = await service.downloadUpdate();
    assert.equal(result.version, '1.0.1');
    assert.equal(result.size, payload.length);
    assert.equal(result.sha256, crypto.createHash('sha256').update(payload).digest('hex'));
    assert.equal((await fsp.stat(result.filePath)).size, payload.length);
    assert.deepEqual(await fsp.readFile(result.filePath), payload);
    assert.ok(progress.some((p) => p.phase === 'downloading' && p.received === payload.length && p.percent === 100));
    assert.ok(progress.some((p) => p.phase === 'verifying' && p.percent === 100));
    assert.ok(progress.some((p) => p.phase === 'ready'));
    const info = await service.getInfo();
    assert.equal(info.downloaded.version, '1.0.1');
    const installed = await service.installDownloaded();
    assert.deepEqual(installed, { started: true, version: '1.0.1' });
    assert.deepEqual(opened, [result.filePath]);
    assert.equal(getQuitCount(), 1);
    await assert.rejects(() => service.installDownloaded(), /正在启动/);
  } finally { await server.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('a corrupted or tampered download is rejected and never handed to the installer', async () => {
  const payload = Buffer.from('MZ-valid-payload');
  const server = await startServer(payload, { installer: { file: 'Weixi.exe', url: '', size: payload.length, sha256: 'b'.repeat(64) } });
  // Fill the URL after the server has chosen its port.
  server.manifestPatch.installer.url = `${server.base}/installer.exe`;
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'weixi-update-'));
  const { service, opened, getQuitCount } = makeService(server, dir);
  try {
    const checked = await service.check();
    assert.equal(checked.status, 'available');
    await assert.rejects(() => service.downloadUpdate(), /SHA-256 校验失败/);
    const files = await fsp.readdir(path.join(dir, 'updates')).catch(() => []);
    assert.deepEqual(files, [], 'tampered partially downloaded files are removed');
    assert.equal(opened.length, 0);
    assert.equal(getQuitCount(), 0);
    assert.equal((await service.getInfo()).downloaded, null);
  } finally { await server.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});

test('large installers use parallel range downloads and mirrors are only optional candidates', async () => {
  assert.equal(mirrorCandidateUrls('https://github.com/a/b/releases/download/v1/a.exe').length, 4);
  assert.deepEqual(mirrorCandidateUrls('http://127.0.0.1/a.exe'), []);
  const payload = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(9 * 1024 * 1024 + 12345)]);
  const server = await startServer(payload);
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'weixi-update-'));
  const { service, progress, opened } = makeService(server, dir);
  try {
    const checked = await service.check();
    assert.equal(checked.status, 'available');
    const result = await service.downloadUpdate();
    assert.equal(result.size, payload.length);
    assert.equal(result.sha256, crypto.createHash('sha256').update(payload).digest('hex'));
    assert.deepEqual(await fsp.readFile(result.filePath), payload);
    assert.ok(progress.some((event) => event.phase === 'probing'), 'the downloader probes sources first');
    assert.ok(progress.some((event) => event.phase === 'downloading' && Number.isFinite(event.speedBps) && event.speedBps >= 0));
    assert.ok(server.rangeRequests.some((range) => range.startsWith('bytes=0-')), 'probe uses a small range');
    assert.ok(server.rangeRequests.some((range) => {
      const match = /^bytes=(\d+)-(\d+)$/.exec(range);
      return match && Number(match[2]) - Number(match[1]) + 1 > 1024 * 1024;
    }), `chunks use larger byte ranges: ${JSON.stringify(server.rangeRequests)}`);
    assert.ok(server.rangeRequests.length > 2, 'multiple range requests are made');
    assert.equal(service._downloaded.version, '1.0.1');
    assert.deepEqual((await fsp.readdir(path.join(dir, 'updates'))).filter((name) => name.endsWith('.download')), []);
    await service.installDownloaded();
    assert.deepEqual(opened, [result.filePath]);
  } finally { await server.close(); await fsp.rm(dir, { recursive: true, force: true }); }
});
