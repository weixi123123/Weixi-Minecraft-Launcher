'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { once } = require('node:events');

const UPDATE_SCHEMA = 1;
const MAX_INSTALLER_BYTES = 1024 * 1024 * 1024;
const AUTO_CHECK_INTERVAL_MS = 6 * 60 * 60 * 1000;

function normalizeVersion(value) {
  return String(value || '').trim().replace(/^v/i, '');
}

function parseVersion(value) {
  const match = /^(\d+)\.(\d+)\.(\d+)(?:-([0-9A-Za-z.-]+))?(?:\+[0-9A-Za-z.-]+)?$/.exec(normalizeVersion(value));
  if (!match) return null;
  return { major: Number(match[1]), minor: Number(match[2]), patch: Number(match[3]), pre: match[4] ? match[4].split('.') : [] };
}

/** Semver precedence (build metadata ignored); returns 1 when a > b. */
function compareVersions(a, b) {
  const left = parseVersion(a);
  const right = parseVersion(b);
  if (!left || !right) throw new Error('版本号格式无效');
  for (const key of ['major', 'minor', 'patch']) {
    if (left[key] !== right[key]) return left[key] > right[key] ? 1 : -1;
  }
  if (!left.pre.length && !right.pre.length) return 0;
  if (!left.pre.length) return 1;
  if (!right.pre.length) return -1;
  const length = Math.max(left.pre.length, right.pre.length);
  for (let i = 0; i < length; i += 1) {
    if (left.pre[i] === undefined) return -1;
    if (right.pre[i] === undefined) return 1;
    const x = left.pre[i]; const y = right.pre[i];
    if (x === y) continue;
    const xn = /^\d+$/.test(x); const yn = /^\d+$/.test(y);
    if (xn && yn) return Number(x) > Number(y) ? 1 : -1;
    if (xn !== yn) return xn ? -1 : 1;
    return x > y ? 1 : -1;
  }
  return 0;
}

function safeInstallerName(name) {
  const base = path.basename(String(name || 'Weixi-Minecraft-Launcher-Setup.exe')).replace(/[^A-Za-z0-9._ -]/g, '_').slice(0, 160) || 'Weixi-Minecraft-Launcher-Setup.exe';
  return base.toLowerCase().endsWith('.exe') ? base : `${base}.exe`;
}

function validateHttpsUrl(value, label, allowHttp) {
  let url;
  try { url = new URL(String(value || '')); } catch { throw new Error(`${label}不是有效的链接`); }
  if (url.protocol !== 'https:' && !(allowHttp && url.protocol === 'http:')) throw new Error(`${label}必须使用 HTTPS`);
  if (url.username || url.password) throw new Error(`${label}不能包含账号或密码`);
  return url;
}

/**
 * Validate the latest.json manifest published as a GitHub Release asset.
 * Only the installer fields needed for a safe, verified download are retained.
 */
function parseReleaseManifest(raw, options = {}) {
  let data = raw;
  if (typeof raw === 'string') {
    try { data = JSON.parse(raw); } catch { throw new Error('更新清单不是有效的 JSON'); }
  }
  if (!data || typeof data !== 'object') throw new Error('更新清单格式不正确');
  if (data.schema !== UPDATE_SCHEMA) throw new Error('更新清单版本不受支持，请升级启动器');
  const version = normalizeVersion(data.version);
  if (!parseVersion(version)) throw new Error('更新清单中的版本号格式无效');
  const installer = data.installer && typeof data.installer === 'object' ? data.installer : {};
  const url = validateHttpsUrl(installer.url, '更新包下载地址', Boolean(options.allowHttp));
  const sha256 = String(installer.sha256 || '').trim().toLowerCase();
  if (!/^[a-f0-9]{64}$/.test(sha256)) throw new Error('更新清单缺少有效的 SHA-256 校验值');
  const size = Number(installer.size);
  if (!Number.isSafeInteger(size) || size <= 0 || size > MAX_INSTALLER_BYTES) throw new Error('更新清单中的安装包大小无效');
  const fileName = safeInstallerName(installer.file || decodeURIComponent(path.posix.basename(url.pathname)));
  let releaseUrl = '';
  if (data.releaseUrl) releaseUrl = validateHttpsUrl(data.releaseUrl, '发布页面地址', Boolean(options.allowHttp)).toString();
  let minVersion = '';
  if (data.minVersion) {
    minVersion = normalizeVersion(data.minVersion);
    if (!parseVersion(minVersion)) throw new Error('更新清单中的最低版本格式无效');
  }
  return {
    schema: UPDATE_SCHEMA,
    version,
    tag: String(data.tag || `v${version}`).slice(0, 80),
    releasedAt: data.releasedAt ? new Date(data.releasedAt).toISOString() : '',
    notes: typeof data.notes === 'string' ? data.notes.slice(0, 12000) : '',
    releaseUrl,
    minVersion,
    installer: { file: fileName, url: url.toString(), size, sha256 },
  };
}

function updateErrorMessage(error) {
  const message = error instanceof Error ? error.message : String(error || '未知错误');
  if (/timeout|timed out|aborted/i.test(message) || error?.name === 'TimeoutError' || error?.name === 'AbortError') return '连接超时，请检查网络后重试';
  if (/fetch failed|ENOTFOUND|ECONNREFUSED|ECONNRESET|EAI_AGAIN|network/i.test(message)) return '无法连接 GitHub，请检查网络后重试';
  return message.replace(/^Error:\s*/, '');
}

async function hashFile(filePath) {
  const hash = crypto.createHash('sha256');
  for await (const chunk of fs.createReadStream(filePath)) hash.update(chunk);
  return hash.digest('hex');
}

class UpdateService {
  constructor(options = {}) {
    this.currentVersion = normalizeVersion(options.currentVersion || '1.0.0');
    this.repo = String(options.repo || '').trim() || 'unknown/weixi-minecraft-launcher';
    this.manifestUrl = String(options.manifestUrl || '').trim();
    this.fetchImpl = options.fetchImpl || fetch;
    this.getConfig = options.getConfig || (() => ({ autoUpdateCheck: true }));
    this.onProgress = options.onProgress || (() => {});
    this.tempDir = options.tempDir || path.join(process.cwd(), 'shots', 'update-cache');
    this.openPath = options.openPath || (async () => '');
    this.quit = options.quit || (() => {});
    this.now = options.now || (() => Date.now());
    this.lastResult = null;
    this._checkPromise = null;
    this._autoPromise = null;
    this._downloadPromise = null;
    this._downloaded = null;
    this._installRequested = false;
  }

  get manifestEndpoint() {
    if (this.manifestUrl) return this.manifestUrl;
    if (!this.repo || this.repo.startsWith('unknown/')) return '';
    return `https://github.com/${this.repo}/releases/latest/download/latest.json`;
  }

  get allowInsecureForTest() {
    return Boolean(this.manifestUrl) && /^http:\/\/(127\.0\.0\.1|localhost)(:\d+)?\//.test(this.manifestUrl);
  }

  async getInfo() {
    return {
      currentVersion: this.currentVersion,
      repo: this.repo.startsWith('unknown/') ? '' : this.repo,
      autoCheck: Boolean(this.getConfig()?.autoUpdateCheck),
      state: this.lastResult,
      downloaded: this._downloaded && this._downloaded.ready ? { version: this._downloaded.version, size: this._downloaded.size, filePath: this._downloaded.filePath, ready: true } : null,
    };
  }

  async _performCheck() {
    const checkedAt = new Date(this.now()).toISOString();
    try {
      const endpoint = this.manifestEndpoint;
      if (!endpoint) {
        const result = { status: 'error', code: 'not_configured', currentVersion: this.currentVersion, repo: '', checkedAt, error: '更新仓库尚未发布，暂时无法检查更新' };
        this.lastResult = result;
        return result;
      }
      let response;
      try {
        response = await this.fetchImpl(endpoint, {
          headers: { Accept: 'application/json', 'User-Agent': `Weixi-Minecraft-Launcher/${this.currentVersion}` },
          redirect: 'follow',
          signal: AbortSignal.timeout(15000),
        });
      } catch (error) { throw new Error(updateErrorMessage(error)); }
      if (!response.ok) {
        if (response.status === 404) throw new Error('找不到最新版本清单（404），仓库可能还没有发布版本');
        throw new Error(`无法获取更新信息（HTTP ${response.status}）`);
      }
      const raw = await response.text();
      const manifest = parseReleaseManifest(raw, { allowHttp: this.allowInsecureForTest });
      const newer = compareVersions(manifest.version, this.currentVersion) > 0;
      const result = {
        status: newer ? 'available' : 'up-to-date',
        currentVersion: this.currentVersion,
        repo: this.repo,
        checkedAt,
        latest: manifest,
      };
      this.lastResult = result;
      if (!newer) this._downloaded = null;
      return result;
    } catch (error) {
      const result = { status: 'error', currentVersion: this.currentVersion, repo: this.repo, checkedAt, error: updateErrorMessage(error) };
      this.lastResult = result;
      return result;
    }
  }

  async check() {
    if (!this._checkPromise) {
      this._checkPromise = this._performCheck().finally(() => { this._checkPromise = null; });
    }
    return this._checkPromise;
  }

  /** Called on renderer boot; silently skips when disabled or recently checked. */
  async autoCheck() {
    if (!this.getConfig()?.autoUpdateCheck) {
      return { status: 'idle', skipped: true, currentVersion: this.currentVersion, repo: this.repo.startsWith('unknown/') ? '' : this.repo, checkedAt: null };
    }
    if (this._autoPromise) return this._autoPromise;
    this._autoPromise = (async () => {
      if (this.lastResult) {
        if (this.lastResult.status === 'error') return this.lastResult;
        const age = this.now() - Date.parse(this.lastResult.checkedAt);
        if (age >= 0 && age < AUTO_CHECK_INTERVAL_MS) return this.lastResult;
      }
      return this.check();
    })().finally(() => { this._autoPromise = null; });
    return this._autoPromise;
  }

  async _downloadInstaller(manifest, progress) {
    await fsp.mkdir(this.tempDir, { recursive: true });
    const target = path.join(this.tempDir, safeInstallerName(manifest.installer.file));
    const part = `${target}.download`;
    await fsp.rm(part, { force: true }).catch(() => {});
    progress({ phase: 'downloading', version: manifest.version, received: 0, total: manifest.installer.size, percent: 0 });
    let out = null;
    try {
      let response;
      try {
        response = await this.fetchImpl(manifest.installer.url, {
          headers: { 'User-Agent': `Weixi-Minecraft-Launcher/${this.currentVersion}` },
          redirect: 'follow',
          signal: AbortSignal.timeout(20 * 60 * 1000),
        });
      } catch (error) { throw new Error(`下载更新失败：${updateErrorMessage(error)}`); }
      if (!response.ok) throw new Error(`下载更新失败（HTTP ${response.status}）`);
      if (!response.body) throw new Error('下载更新失败：服务器没有返回文件内容');
      const total = Number(response.headers?.get?.('content-length')) || manifest.installer.size;
      out = fs.createWriteStream(part);
      let received = 0;
      let lastPercent = -1;
      for await (const chunk of response.body) {
        const buffer = Buffer.isBuffer(chunk) ? chunk : Buffer.from(chunk);
        received += buffer.length;
        if (received > MAX_INSTALLER_BYTES || (manifest.installer.size && received > manifest.installer.size + 1024 * 1024)) throw new Error('更新包大小超出预期，已中止下载');
        if (!out.write(buffer)) await once(out, 'drain');
        const percent = total ? Math.min(100, Math.round((received / total) * 100)) : null;
        if (percent !== lastPercent) {
          lastPercent = percent;
          progress({ phase: 'downloading', version: manifest.version, received, total, percent });
        }
      }
      await new Promise((resolve, reject) => { out.end((error) => (error ? reject(error) : resolve())); });
      out = null;
      progress({ phase: 'verifying', version: manifest.version, received, total: manifest.installer.size, percent: 100 });
      const stat = await fsp.stat(part);
      if (stat.size !== manifest.installer.size) throw new Error(`更新包大小不符（期望 ${manifest.installer.size} 字节，实际 ${stat.size} 字节）`);
      const digest = await hashFile(part);
      if (digest !== manifest.installer.sha256) throw new Error('更新包 SHA-256 校验失败，已删除不可信文件');
      await fsp.rm(target, { force: true }).catch(() => {});
      await fsp.rename(part, target);
      const entry = { filePath: target, version: manifest.version, manifest, size: stat.size, sha256: digest, ready: true };
      this._downloaded = entry;
      progress({ phase: 'ready', version: manifest.version, received: stat.size, total: stat.size, percent: 100 });
      return { filePath: target, version: manifest.version, size: stat.size, sha256: digest };
    } catch (error) {
      if (out) { try { out.destroy(); } catch { /* ignore */ } }
      await fsp.rm(part, { force: true }).catch(() => {});
      throw error;
    }
  }

  async downloadUpdate() {
    if (this._downloadPromise) throw new Error('更新正在下载中，请稍候');
    let result = this.lastResult;
    if (!result || result.status !== 'available') result = await this.check();
    if (result.status !== 'available') throw new Error(result.status === 'error' ? result.error : '当前已经是最新版本，不需要下载');
    this._downloadPromise = this._downloadInstaller(result.latest, this.onProgress).finally(() => { this._downloadPromise = null; });
    return this._downloadPromise;
  }

  async installDownloaded() {
    const downloaded = this._downloaded;
    if (!downloaded || !downloaded.ready) throw new Error('还没有下载好更新包，请先下载更新');
    if (this._installRequested) throw new Error('安装程序正在启动，请稍候');
    if (this.lastResult?.latest?.version !== downloaded.version) throw new Error('更新版本已经变化，请重新检查更新');
    let stat;
    try { stat = await fsp.stat(downloaded.filePath); } catch { throw new Error('更新包已不存在，请重新下载'); }
    if (stat.size !== downloaded.size || (await hashFile(downloaded.filePath)) !== downloaded.sha256) {
      this._downloaded = null;
      throw new Error('更新包校验失败，请重新下载');
    }
    this._installRequested = true;
    let openError = '';
    try { openError = String(await this.openPath(downloaded.filePath) || ''); } catch (error) { openError = updateErrorMessage(error); }
    if (openError) { this._installRequested = false; throw new Error(`无法启动安装程序：${openError}`); }
    this.quit();
    return { started: true, version: downloaded.version };
  }
}

module.exports = { UpdateService, UPDATE_SCHEMA, compareVersions, parseVersion, parseReleaseManifest, updateErrorMessage, safeInstallerName, hashFile };
