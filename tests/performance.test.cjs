'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const crypto = require('node:crypto');
const { VerificationCache, hashFileIfPresent } = require('../electron/lib/http.cjs');
const { ConfigStore, createDefaults } = require('../electron/lib/config.cjs');

test('verification cache trusts unchanged files, detects mtime changes, and flushes to disk', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-vcache-'));
  try {
    const file = path.join(dir, 'asset.bin');
    const bytes = Buffer.from('verified-content-'.repeat(20));
    await fsp.writeFile(file, bytes);
    const expected = { sha1: crypto.createHash('sha1').update(bytes).digest('hex'), size: bytes.length };
    const cacheFile = path.join(dir, 'verified-files.json');
    const cache = new VerificationCache(cacheFile);
    assert.equal(await hashFileIfPresent(file, expected, cache), true);
    const entry = cache.entries[file];
    assert.ok(entry, 'verification is remembered');
    assert.equal(entry.size, bytes.length);
    await cache.flush();
    const persisted = JSON.parse(await fsp.readFile(cacheFile, 'utf8'));
    assert.equal(persisted.entries[file].fingerprint, entry.fingerprint);
    // A stat-level cache hit avoids hashing; a changed mtime invalidates it.
    const stat = await fsp.stat(file);
    assert.equal(await cache.isTrusted(file, stat, expected), true);
    await fsp.writeFile(file, Buffer.from('corrupted-content-'.repeat(20)));
    const modified = await fsp.stat(file);
    assert.equal(await cache.isTrusted(file, modified, expected), false);
    assert.equal(await hashFileIfPresent(file, expected, cache), false);
    // A different expected hash never reuses the previous trust entry.
    await fsp.writeFile(file, bytes);
    const restored = await fsp.stat(file);
    cache.remember(file, restored, expected);
    assert.equal(await cache.isTrusted(file, restored, { ...expected, sha1: '0'.repeat(40) }), false);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});

test('schema 2 migrates the old default accent and concurrency to sakura / 16', async () => {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-schema-'));
  try {
    const file = path.join(dir, 'config.json');
    await fsp.writeFile(file, JSON.stringify({ schema: 1, accent: 'aqua', downloadConcurrency: 8, gameDir: path.join(dir, 'game') }));
    const store = new ConfigStore(file, { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await store.load();
    assert.equal(store.get().schema, 2);
    assert.equal(store.get().accent, 'sakura');
    assert.equal(store.get().downloadConcurrency, 16);
    assert.equal(store.get().theme, 'dark');
    await assert.rejects(() => store.update({ downloadConcurrency: 33 }), /必须在 1 到 32 之间/);
    assert.equal((await store.update({ downloadConcurrency: 32 })).downloadConcurrency, 32);
    assert.equal((await store.update({ accent: 'sakura' })).accent, 'sakura');
    // Explicit non-default choices survive schema migration.
    await fsp.writeFile(file, JSON.stringify({ schema: 1, accent: 'sunset', downloadConcurrency: 12, gameDir: path.join(dir, 'game') }));
    const second = new ConfigStore(file, { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
    await second.load();
    assert.equal(second.get().accent, 'sunset');
    assert.equal(second.get().downloadConcurrency, 12);
  } finally {
    await fsp.rm(dir, { recursive: true, force: true });
  }
});
