'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { Readable, Transform } = require('node:stream');
const { pipeline } = require('node:stream/promises');
const { ensureDir, sleep, hashFile, USER_AGENT } = require('./util.cjs');

function makeHeaders(extra = {}) {
  return { 'User-Agent': USER_AGENT, ...extra };
}

async function fetchWithRetry(url, options = {}, attempts = 3) {
  let lastError;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetch(url, {
        redirect: 'follow',
        ...options,
        headers: makeHeaders(options.headers),
        signal: options.signal || AbortSignal.timeout(options.timeoutMs || 45000),
      });
      if (!response.ok) {
        const error = new Error(`请求失败（HTTP ${response.status}）：${new URL(url).host}`);
        error.status = response.status;
        error.retryable = response.status === 429 || response.status >= 500;
        throw error;
      }
      return response;
    } catch (error) {
      lastError = error;
      if (options.signal?.aborted) throw error;
      const retryable = error.retryable !== false && !(error.status >= 400 && error.status < 500 && error.status !== 429);
      if (!retryable || attempt === attempts) break;
      await sleep(400 * attempt * attempt);
    }
  }
  throw lastError;
}

async function fetchJson(url, options = {}) {
  const response = await fetchWithRetry(url, options, options.attempts || 3);
  const text = await response.text();
  try {
    return JSON.parse(text);
  } catch {
    throw new Error(`服务返回了无效数据：${new URL(url).host}`);
  }
}

async function fetchText(url, options = {}) {
  const response = await fetchWithRetry(url, options, options.attempts || 3);
  return response.text();
}

/**
 * Download url to dest with checksum validation.
 * expected: { sha1?, sha256?, sha512?, size? }
 * onProgress: (receivedBytesOfThisFile, expectedSize) => void
 */
/**
 * In-memory + on-disk cache of "this file was already verified at this exact
 * size/mtime for this expected hash". Repeated launches / installs of a
 * version contain thousands of unchanged files; trusting this cache avoids
 * re-reading every asset, library and native on each launch.
 */
class VerificationCache {
  constructor(file) {
    this.file = file;
    this.entries = {};
    this.loaded = false;
    this.loading = null;
    this.dirty = false;
    this.timer = null;
  }

  async _ensureLoaded() {
    if (this.loaded) return;
    if (!this.loading) {
      this.loading = (async () => {
        try {
          const raw = JSON.parse(await fsp.readFile(this.file, 'utf8'));
          if (raw && raw.entries && typeof raw.entries === 'object') this.entries = raw.entries;
        } catch { /* missing or corrupt cache: rebuild lazily */ }
        finally { this.loaded = true; }
      })();
    }
    await this.loading;
  }

  _fingerprint(expected) {
    return ['sha1', 'sha256', 'sha512'].map((key) => expected[key] ? `${key}:${String(expected[key]).toLowerCase()}` : '').join('|') + `|size:${expected.size ?? ''}`;
  }

  async isTrusted(dest, stat, expected) {
    await this._ensureLoaded();
    const entry = this.entries[dest];
    return Boolean(entry && entry.size === stat.size && entry.mtimeMs === stat.mtimeMs && entry.fingerprint === this._fingerprint(expected));
  }

  remember(dest, stat, expected) {
    this.entries[dest] = { size: stat.size, mtimeMs: stat.mtimeMs, fingerprint: this._fingerprint(expected) };
    this.dirty = true;
    if (!this.timer) {
      this.timer = setTimeout(() => { this.timer = null; this.flush().catch(() => {}); }, 1200);
      this.timer.unref?.();
    }
  }

  async flush() {
    if (!this.loaded || !this.dirty) return;
    if (this.timer) { clearTimeout(this.timer); this.timer = null; }
    this.dirty = false;
    try {
      await ensureDir(path.dirname(this.file));
      const tmp = `${this.file}.${process.pid}.${Date.now()}.tmp`;
      await fsp.writeFile(tmp, JSON.stringify({ version: 1, entries: this.entries }), 'utf8');
      await fsp.rename(tmp, this.file);
    } catch { this.dirty = true; }
  }
}

async function downloadFile(url, dest, options = {}) {
  const expected = options.expected || {};
  if (!options.force && await hashFileIfPresent(dest, expected, options.verificationCache)) {
    if (options.onProgress) options.onProgress(Number(expected.size) || 0, Number(expected.size) || 0);
    return { skipped: true, bytes: Number(expected.size) || 0 };
  }
  await ensureDir(path.dirname(dest));
  const tmp = `${dest}.${process.pid}.${crypto.randomBytes(4).toString('hex')}.part`;
  let lastError;
  const attempts = options.attempts || 3;
  for (let attempt = 1; attempt <= attempts; attempt += 1) {
    try {
      const response = await fetchWithRetry(url, {
        ...options,
        headers: options.headers,
        timeoutMs: options.timeoutMs || 60000,
      }, 2);
      if (!response.body) throw new Error('下载响应没有内容');
      const hashes = {};
      for (const algorithm of ['sha1', 'sha256', 'sha512']) {
        if (expected[algorithm]) hashes[algorithm] = crypto.createHash(algorithm);
      }
      let received = 0;
      let lastNotified = 0;
      const total = Number(response.headers.get('content-length')) || Number(expected.size) || 0;
      const verifier = new Transform({
        transform(chunk, _encoding, callback) {
          received += chunk.length;
          for (const h of Object.values(hashes)) h.update(chunk);
          const now = Date.now();
          if (options.onProgress && (now - lastNotified > 120 || received === total)) {
            lastNotified = now;
            options.onProgress(received, total);
          }
          callback(null, chunk);
        },
      });
      await pipeline(Readable.fromWeb(response.body), verifier, fs.createWriteStream(tmp));
      if (expected.size != null && Number(expected.size) >= 0 && received !== Number(expected.size) && Number(expected.size) !== 0) {
        throw new Error(`文件大小校验失败：${path.basename(dest)}`);
      }
      for (const [algorithm, h] of Object.entries(hashes)) {
        const actual = h.digest('hex');
        if (actual.toLowerCase() !== String(expected[algorithm]).toLowerCase()) {
          throw new Error(`文件完整性校验失败（${algorithm}）：${path.basename(dest)}`);
        }
      }
      await fsp.rm(dest, { force: true });
      await fsp.rename(tmp, dest);
      if (options.verificationCache) {
        try { options.verificationCache.remember(dest, await fsp.stat(dest), expected); } catch { /* cache is best effort */ }
      }
      if (options.onProgress) options.onProgress(received, received);
      return { skipped: false, bytes: received };
    } catch (error) {
      lastError = error;
      await fsp.rm(tmp, { force: true });
      if (options.signal?.aborted) throw error;
      if (error.message?.includes('完整性校验失败') || error.message?.includes('大小校验失败')) break;
      if (attempt < attempts) await sleep(500 * attempt * attempt);
    }
  }
  throw new Error(`下载失败：${new URL(url).pathname.split('/').pop() || url} — ${lastError?.message || lastError}`);
}

async function hashFileIfPresent(dest, expected = {}, verificationCache = null) {
  let stat;
  try {
    stat = await fsp.stat(dest);
  } catch {
    return false;
  }
  if (!stat.isFile()) return false;
  const expectedSize = Number(expected.size);
  if (expected.size != null && stat.size !== expectedSize) return false;
  if (verificationCache && await verificationCache.isTrusted(dest, stat, expected)) return true;
  for (const algorithm of ['sha1', 'sha256', 'sha512']) {
    if (!expected[algorithm]) continue;
    try {
      if ((await hashFile(dest, algorithm)).toLowerCase() !== String(expected[algorithm]).toLowerCase()) return false;
    } catch {
      return false;
    }
  }
  if (expected.size == null) {
    // No hash and no size: existence is not enough for remote downloads.
    if (!expected.sha1 && !expected.sha256 && !expected.sha512) return stat.size > 0;
  }
  verificationCache?.remember?.(dest, stat, expected);
  return true;
}

/** Run async jobs with a bounded concurrency. Preserves input result order. */
async function mapLimit(items, limit, worker) {
  const results = new Array(items.length);
  let cursor = 0;
  let failed = null;
  const runners = new Array(Math.min(Math.max(1, limit), items.length || 1)).fill(0).map(async () => {
    while (!failed) {
      const index = cursor++;
      if (index >= items.length) return;
      try {
        results[index] = await worker(items[index], index);
      } catch (error) {
        failed = error;
        return;
      }
    }
  });
  await Promise.all(runners);
  if (failed) throw failed;
  return results;
}

module.exports = { fetchWithRetry, fetchJson, fetchText, downloadFile, hashFileIfPresent, mapLimit, VerificationCache };
