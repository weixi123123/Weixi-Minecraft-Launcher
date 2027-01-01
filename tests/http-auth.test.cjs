'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const http = require('node:http');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const { downloadFile, fetchJson, mapLimit } = require('../electron/lib/http.cjs');
const { hashBuffer } = require('../electron/lib/util.cjs');
const { ConfigStore, createDefaults } = require('../electron/lib/config.cjs');
const {
  SecretVault, AuthService, AuthError, XSTS_URL, XBL_URL, MC_LOGIN_URL,
  MC_ENTITLEMENT_URL, MC_PROFILE_URL, MS_TOKEN_URL, MS_DEVICE_CODE_URL,
  LIVE_CLIENT_ID, LIVE_DEVICE_CODE_URL, LIVE_TOKEN_URL,
} = require('../electron/lib/auth.cjs');

async function withServer(handler) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address();
  return { server, base: `http://127.0.0.1:${port}` };
}

test('downloadFile verifies SHA-1, streams, caches, and retries', async () => {
  const payload = Buffer.alloc(256 * 1024, 7);
  const expected = hashBuffer(payload, 'sha1');
  let hits = 0;
  let failOnce = true;
  const { server, base } = await withServer((req, res) => {
    hits += 1;
    if (failOnce) { failOnce = false; res.writeHead(503); res.end('busy'); return; }
    res.writeHead(200, { 'Content-Length': payload.length, ETag: '"x"' });
    res.end(payload);
  });
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-http-'));
  try {
    const dest = path.join(dir, 'blob.bin');
    const progress = [];
    const result = await downloadFile(`${base}/blob`, dest, { expected: { sha1: expected, size: payload.length }, onProgress: (received) => progress.push(received) });
    assert.equal(result.bytes, payload.length);
    assert.deepEqual(await fsp.readFile(dest), payload);
    assert.ok(progress.at(-1) === payload.length);
    assert.equal(await downloadFile(`${base}/blob`, dest, { expected: { sha1: expected, size: payload.length } }).then((r) => r.skipped), true);
    assert.equal((await fsp.readFile(dest)).length, payload.length);
    // Existing file with a wrong hash is replaced.
    await fsp.writeFile(dest, 'broken');
    failOnce = false;
    const again = await downloadFile(`${base}/blob`, dest, { expected: { sha1: expected, size: payload.length } });
    assert.equal(again.skipped, false);
    assert.ok(hits >= 3);
  } finally {
    server.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('downloadFile rejects corrupt content and does not leave destination behind', async () => {
  const { server, base } = await withServer((_req, res) => { res.writeHead(200); res.end('corrupted'); });
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-http-bad-'));
  try {
    const dest = path.join(dir, 'blob.bin');
    await assert.rejects(() => downloadFile(`${base}/bad`, dest, { expected: { sha1: '0'.repeat(40), size: 9 }, attempts: 1 }), /完整性校验失败|下载失败/);
    await assert.rejects(() => fsp.access(dest));
  } finally {
    server.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('fetchJson retries transient 5xx and parses JSON', async () => {
  let calls = 0;
  const { server, base } = await withServer((_req, res) => {
    calls += 1;
    if (calls === 1) { res.writeHead(502); res.end('bad gateway'); return; }
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({ ok: true, value: 42 }));
  });
  try {
    const data = await fetchJson(`${base}/json`);
    assert.deepEqual(data, { ok: true, value: 42 });
    assert.equal(calls, 2);
  } finally { server.close(); }
});

test('mapLimit runs jobs with bounded concurrency and propagates errors', async () => {
  let active = 0;
  let peak = 0;
  const results = await mapLimit([1, 2, 3, 4, 5, 6], 2, async (n) => {
    active += 1; peak = Math.max(peak, active);
    await new Promise((resolve) => setTimeout(resolve, 15));
    active -= 1;
    return n * 2;
  });
  assert.deepEqual(results, [2, 4, 6, 8, 10, 12]);
  assert.equal(peak, 2);
  await assert.rejects(() => mapLimit([1, 2, 3], 2, async (n) => { if (n === 2) throw new Error('worker failed'); return n; }), /worker failed/);
});

test('SecretVault encrypts with provided cipher and round-trips values', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-vault-'));
  try {
    const cipher = { available: () => true, encrypt: (text) => Buffer.from(`sealed:${text}`), decrypt: (buf) => Buffer.from(buf.toString().replace(/^sealed:/, '')) };
    const vault = new SecretVault(path.join(dir, 'credentials.json'), cipher);
    await vault.load();
    await vault.set('acc', { accessToken: 'secret', refreshToken: 'refresh' });
    const raw = await fsp.readFile(path.join(dir, 'credentials.json'), 'utf8');
    assert.ok(!raw.includes('secret'));
    assert.ok(raw.includes('enc:'));
    const reloaded = new SecretVault(path.join(dir, 'credentials.json'), cipher);
    await reloaded.load();
    assert.deepEqual(reloaded.get('acc'), { accessToken: 'secret', refreshToken: 'refresh' });
    await reloaded.delete('acc');
    assert.equal(reloaded.get('acc'), null);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

function jsonResponse(obj, status = 200) {
  return new Response(JSON.stringify(obj), { status, headers: { 'Content-Type': 'application/json' } });
}

function createMicrosoftFetch({ owned = true, failXsts = null } = {}) {
  const calls = [];
  const fetchImpl = async (url, options = {}) => {
    calls.push({ url, options });
    if (url === XBL_URL) return jsonResponse({ Token: 'xbl-token', DisplayClaims: { xui: [{ uhs: 'userhash' }] } });
    if (url === XSTS_URL) {
      if (failXsts) return jsonResponse({ XErr: failXsts }, 401);
      return jsonResponse({ Token: 'xsts-token', DisplayClaims: { xui: [{ xid: 'xuid-1', uhs: 'userhash' }] } });
    }
    if (url === MC_LOGIN_URL) {
      const body = JSON.parse(options.body);
      assert.equal(body.identityToken, 'XBL3.0 x=userhash;xsts-token');
      return jsonResponse({ access_token: 'mc-access', expires_in: 86400 });
    }
    if (url === MC_ENTITLEMENT_URL) {
      return jsonResponse({ items: owned ? [{ name: 'game_minecraft', signature: 'x' }] : [] });
    }
    if (url === MC_PROFILE_URL) {
      return jsonResponse({ id: '0123456789abcdef0123456789abcdef', name: 'StarPlayer', skins: [{ id: 's1', state: 'ACTIVE', url: 'https://example.invalid/skin.png', variant: 'CLASSIC' }], capes: [] });
    }
    if (url === MS_TOKEN_URL) {
      const params = new URLSearchParams(options.body);
      if (params.get('grant_type') === 'refresh_token') {
        return jsonResponse({ access_token: 'ms-new-access', refresh_token: 'ms-new-refresh', expires_in: 3600 });
      }
    }
    if (url === MS_DEVICE_CODE_URL) {
      return jsonResponse({ device_code: 'dev-code', user_code: 'ABCD-EFGH', verification_uri: 'https://microsoft.com/devicelogin', expires_in: 900, interval: 5, message: 'go to page' });
    }
    if (url === LIVE_DEVICE_CODE_URL) {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get('client_id'), LIVE_CLIENT_ID);
      assert.equal(params.get('scope'), 'service::user.auth.xboxlive.com::MBI_SSL');
      return jsonResponse({ device_code: 'live-device-code', user_code: 'LIVE-CODE', verification_uri: 'https://www.microsoft.com/link', expires_in: 900, interval: 5 });
    }
    if (url === LIVE_TOKEN_URL) {
      const params = new URLSearchParams(options.body);
      assert.equal(params.get('client_id'), LIVE_CLIENT_ID);
      if (params.get('grant_type') === 'refresh_token') {
        assert.equal(params.get('refresh_token'), 'live-refresh');
        assert.equal(params.get('scope'), 'service::user.auth.xboxlive.com::MBI_SSL');
        return jsonResponse({ access_token: 'ms-live-new-access', refresh_token: 'live-new-refresh', expires_in: 3600 });
      }
      assert.equal(params.get('grant_type'), 'urn:ietf:params:oauth:grant-type:device_code');
      assert.equal(params.get('device_code'), 'live-device-code');
      return jsonResponse({ access_token: 'ms-live-access', refresh_token: 'live-refresh', expires_in: 3600 });
    }
    throw new Error(`Unexpected fetch URL: ${url}`);
  };
  return { fetchImpl, calls };
}

async function makeAuthFixture(fetchImpl) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-auth-'));
  const store = new ConfigStore(path.join(dir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
  await store.load();
  const vault = new SecretVault(path.join(dir, 'credentials.json'), null);
  await vault.load();
  const events = [];
  const auth = new AuthService({ configStore: store, vault, emit: (channel, payload) => events.push({ channel, payload }), fetchImpl });
  return { dir, store, vault, auth, events };
}

test('offline accounts can be added, activated and removed', async () => {
  const { dir, store, auth, events } = await makeAuthFixture(createMicrosoftFetch().fetchImpl);
  try {
    await assert.rejects(() => auth.addOffline('x'), /3–16/);
    const first = await auth.addOffline('Alex');
    assert.equal(first.account.type, 'offline');
    assert.equal(first.account.name, 'Alex');
    assert.equal(store.get().activeAccountId, first.account.id);
    const second = await auth.addOffline('Steve');
    assert.equal(store.get().activeAccountId, second.account.id);
    await auth.setActive(first.account.id);
    assert.equal(auth.activeAccount().name, 'Alex');
    await auth.remove(first.account.id);
    assert.equal(auth.publicAccounts().length, 1);
    assert.equal(auth.activeAccount().name, 'Steve');
    const launch = await auth.getLaunchAuth(auth.activeAccount());
    assert.equal(launch.accessToken, '0');
    assert.equal(launch.userType, 'legacy');
    assert.match(launch.uuid, /^[0-9a-f]{32}$/);
  } finally {
    auth.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('offline accounts can set, change and clear a local PNG skin', async () => {
  const { dir, auth } = await makeAuthFixture(createMicrosoftFetch().fetchImpl);
  const pngDataUrl = (width, height) => {
    const buffer = Buffer.alloc(33);
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]).copy(buffer, 0);
    buffer.writeUInt32BE(13, 8);
    buffer.write('IHDR', 12, 'ascii');
    buffer.writeUInt32BE(width, 16);
    buffer.writeUInt32BE(height, 20);
    return `data:image/png;base64,${buffer.toString('base64')}`;
  };
  try {
    const { account } = await auth.addOffline('SkinTester');
    const accounts = await auth.setOfflineSkin(account.id, { dataUrl: pngDataUrl(64, 64), model: 'slim', fileName: 'hero.png' });
    const saved = accounts.find((a) => a.id === account.id);
    assert.equal(saved.skin.model, 'slim');
    assert.equal(saved.skin.legacy, false);
    assert.equal(saved.skin.fileName, 'hero.png');
    assert.match(saved.skin.dataUrl, /^data:image\/png;base64,/);
    const legacy = await auth.setOfflineSkin(account.id, { dataUrl: pngDataUrl(64, 32), model: 'wide' });
    assert.equal(legacy.find((a) => a.id === account.id).skin.legacy, true);
    await assert.rejects(() => auth.setOfflineSkin(account.id, { dataUrl: pngDataUrl(32, 32), model: 'wide' }), /64×64/);
    await assert.rejects(() => auth.setOfflineSkin(account.id, { dataUrl: 'data:image/png;base64,AAAA', model: 'wide' }), /64×64|PNG/);
    await assert.rejects(() => auth.setOfflineSkin(account.id, { dataUrl: 'data:image/jpeg;base64,AAAA', model: 'wide' }), /PNG/);
    const cleared = await auth.clearOfflineSkin(account.id);
    assert.equal(cleared.find((a) => a.id === account.id).skin, undefined);
    const launchAuth = await auth.getLaunchAuth(account);
    assert.equal(launchAuth.name, 'SkinTester');
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('Microsoft Xbox → Minecraft chain stores account and encrypted tokens', async () => {
  const { dir, store, vault, auth } = await makeAuthFixture(createMicrosoftFetch().fetchImpl);
  try {
    const account = await auth._completeMicrosoftLogin({ access_token: 'ms-access', refresh_token: 'ms-refresh', expires_in: 3600 }, 'test-client');
    assert.equal(account.type, 'microsoft');
    assert.equal(account.name, 'StarPlayer');
    assert.equal(account.uuid, '0123456789abcdef0123456789abcdef');
    assert.equal(store.get().activeAccountId, account.id);
    const tokens = vault.get(account.id);
    assert.equal(tokens.accessToken, 'mc-access');
    assert.equal(tokens.refreshToken, 'ms-refresh');
    assert.equal(tokens.xuid, 'xuid-1');
    const launchAuth = await auth.getLaunchAuth(account);
    assert.equal(launchAuth.accessToken, 'mc-access');
    assert.equal(launchAuth.userType, 'msa');
    assert.equal(launchAuth.xuid, 'xuid-1');
    assert.equal(launchAuth.name, 'StarPlayer');
  } finally {
    auth.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('expired Microsoft token is refreshed and new refresh token kept', async () => {
  const { fetchImpl, calls } = createMicrosoftFetch();
  const { dir, auth, vault } = await makeAuthFixture(fetchImpl);
  try {
    const account = await auth._completeMicrosoftLogin({ access_token: 'ms-access', refresh_token: 'old-refresh', expires_in: 3600 }, 'test-client');
    const original = vault.get(account.id);
    await vault.set(account.id, { ...original, accessToken: 'expired', expiresAt: Date.now() - 1000 });
    const refreshed = await auth.refreshMicrosoft(account);
    assert.equal(refreshed.accessToken, 'mc-access');
    assert.equal(refreshed.refreshToken, 'ms-new-refresh');
    assert.ok(refreshed.expiresAt > Date.now());
    const tokenCall = calls.find((c) => c.url === MS_TOKEN_URL);
    assert.ok(tokenCall);
    assert.equal(new URLSearchParams(tokenCall.options.body).get('grant_type'), 'refresh_token');
    assert.equal(new URLSearchParams(tokenCall.options.body).get('client_id'), 'test-client');
  } finally {
    auth.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('Microsoft login rejects accounts without ownership or Xbox profile', async () => {
  const noOwnership = await makeAuthFixture(createMicrosoftFetch({ owned: false }).fetchImpl);
  try {
    await assert.rejects(() => noOwnership.auth._completeMicrosoftLogin({ access_token: 'ms', refresh_token: 'r' }, 'client'), /尚未拥有 Minecraft Java 版/);
    assert.equal(noOwnership.store.get().accounts.length, 0);
  } finally { await fsp.rm(noOwnership.dir, { recursive: true, force: true }); }
  const noXbox = await makeAuthFixture(createMicrosoftFetch({ failXsts: 2148916233 }).fetchImpl);
  try {
    await assert.rejects(() => noXbox.auth._completeMicrosoftLogin({ access_token: 'ms' }, 'client'), /Xbox 档案/);
  } finally { await fsp.rm(noXbox.dir, { recursive: true, force: true }); }
});

test('Microsoft device-code flow emits code and can be cancelled', async () => {
  const { fetchImpl } = createMicrosoftFetch();
  const { dir, auth, events } = await makeAuthFixture(fetchImpl);
  try {
    const flow = await auth.startMicrosoft('test-client');
    assert.equal(flow.status, 'pending');
    assert.equal(flow.userCode, 'ABCD-EFGH');
    assert.equal(flow.verificationUri, 'https://microsoft.com/devicelogin');
    assert.ok(events.some((e) => e.channel === 'auth:msUpdate' && e.payload.userCode === 'ABCD-EFGH'));
    auth.cancelMicrosoft(flow.flowId);
    assert.equal(auth.flows.size, 0);
    await assert.rejects(() => auth.startMicrosoft('bad id!'), /Client ID/);
  } finally {
    auth.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('built-in Microsoft Live login works without any Azure client ID', async () => {
  const { fetchImpl, calls } = createMicrosoftFetch();
  const { dir, auth, vault, events } = await makeAuthFixture(fetchImpl);
  try {
    const flow = await auth.startMicrosoft('');
    assert.equal(flow.status, 'pending');
    assert.equal(flow.userCode, 'LIVE-CODE');
    assert.equal(flow.verificationUri, 'https://www.microsoft.com/link');
    assert.equal(flow.mode, 'live');
    const internal = auth.flows.get(flow.flowId);
    assert.ok(internal);
    clearTimeout(internal.timer);
    await auth._pollFlow(internal);
    assert.equal(auth.flows.has(flow.flowId), false);
    const xblCall = calls.find((c) => c.url === XBL_URL);
    assert.equal(JSON.parse(xblCall.options.body).Properties.RpsTicket, 't=ms-live-access');
    const account = auth.activeAccount();
    assert.equal(account.type, 'microsoft');
    assert.equal(account.name, 'StarPlayer');
    assert.equal(account.authMode, 'live');
    const tokens = vault.get(account.id);
    assert.equal(tokens.clientId, LIVE_CLIENT_ID);
    assert.equal(tokens.authMode, 'live');
    assert.equal(tokens.accessToken, 'mc-access');
    assert.equal(tokens.refreshToken, 'live-refresh');
    assert.ok(events.some((e) => e.channel === 'auth:msUpdate' && e.payload.status === 'success'));

    // Live tokens refresh through login.live.com and keep the built-in mode.
    await vault.set(account.id, { ...tokens, accessToken: 'expired', expiresAt: Date.now() - 1000 });
    const refreshed = await auth.refreshMicrosoft(account);
    assert.equal(refreshed.accessToken, 'mc-access');
    assert.equal(refreshed.refreshToken, 'live-new-refresh');
    assert.equal(refreshed.authMode, 'live');
    assert.equal(refreshed.clientId, LIVE_CLIENT_ID);
    const refreshCall = calls.filter((c) => c.url === LIVE_TOKEN_URL).at(-1);
    assert.equal(new URLSearchParams(refreshCall.options.body).get('refresh_token'), 'live-refresh');
    assert.ok(refreshed.expiresAt > Date.now());
    const launch = await auth.getLaunchAuth(account);
    assert.equal(launch.userType, 'msa');
    assert.equal(launch.accessToken, 'mc-access');
  } finally {
    auth.close();
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
