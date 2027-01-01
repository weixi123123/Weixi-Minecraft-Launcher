'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn, execFile } = require('node:child_process');
const extract = require('extract-zip');
const { ensureDir, pathExists, verifyFile, cleanError, readJson, safeJoin } = require('./util.cjs');
const { fetchJson, downloadFile, mapLimit } = require('./http.cjs');

const ADOPTIUM_ASSETS = 'https://api.adoptium.net/v3/assets/latest';
const RUNTIME_INDEX_URL = 'https://piston-meta.mojang.com/v1/products/java-runtime/2ec0cc96c44e5a76b9c8b7c39df7210883d12871/all.json';
const BMCLAPI = 'https://bmclapi2.bangbang93.com';
const RUNTIME_COMPONENTS = {
  8: 'jre-legacy',
  16: 'java-runtime-alpha',
  17: 'java-runtime-gamma',
  21: 'java-runtime-delta',
  25: 'java-runtime-epsilon',
};

function runtimePlatformKey() {
  if (process.platform === 'win32') return process.arch === 'ia32' ? 'windows-x86' : process.arch === 'arm64' ? 'windows-arm64' : 'windows-x64';
  if (process.platform === 'darwin') return process.arch === 'arm64' ? 'mac-os-arm64' : 'mac-os';
  return process.arch === 'ia32' ? 'linux-i386' : 'linux';
}

function mirrorRuntimeUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'piston-meta.mojang.com' || u.hostname === 'piston-data.mojang.com') {
      return `${BMCLAPI}${u.pathname}${u.search}`;
    }
    return url;
  } catch {
    return url;
  }
}

function parseJavaMajor(versionString) {
  const first = String(versionString || '').split(/[._+-]/)[0];
  if (first === '1') {
    const legacy = String(versionString).split('.')[1];
    return Number(legacy) || 8;
  }
  return Number(first) || 0;
}

function runProcess(command, args, options = {}) {
  return new Promise((resolve, reject) => {
    let stdout = '';
    let stderr = '';
    let settled = false;
    const child = spawn(command, args, {
      windowsHide: true,
      ...options,
      stdio: ['ignore', 'pipe', 'pipe'],
    });
    const timeout = setTimeout(() => {
      if (settled) return;
      settled = true;
      try { child.kill(); } catch { /* ignore */ }
      reject(new Error('Java 进程响应超时'));
    }, options.timeoutMs || 12000);
    child.stdout.on('data', (chunk) => { stdout += chunk.toString(); if (stdout.length > 65536) stdout = stdout.slice(-65536); });
    child.stderr.on('data', (chunk) => { stderr += chunk.toString(); if (stderr.length > 65536) stderr = stderr.slice(-65536); });
    child.on('error', (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      reject(error);
    });
    child.on('close', (code) => {
      if (settled) return;
      settled = true;
      clearTimeout(timeout);
      resolve({ code, stdout, stderr });
    });
  });
}

function execWhere(executable) {
  return new Promise((resolve) => {
    execFile('where.exe', [executable], { windowsHide: true, timeout: 5000 }, (error, stdout) => {
      if (error) return resolve([]);
      resolve(String(stdout).split(/\r?\n/).map((s) => s.trim()).filter(Boolean));
    });
  });
}

class JavaManager {
  constructor({ configStore, gameDir }) {
    this.configStore = configStore;
    this.gameDir = gameDir;
    this.cache = new Map();
  }

  runtimeDir(major) {
    return path.join(this.gameDir, 'runtimes', `java-${major}`);
  }

  managedJavaPath(major) {
    return path.join(this.runtimeDir(major), 'bin', 'java.exe');
  }

  async describeJava(javaPath) {
    if (!javaPath) throw new Error('Java 路径为空');
    const resolved = path.resolve(javaPath);
    if (!(await pathExists(resolved))) throw new Error(`找不到 Java：${resolved}`);
    const stat = await fsp.stat(resolved).catch(() => null);
    if (!stat || !stat.isFile()) throw new Error(`Java 路径不是可执行文件：${resolved}`);
    const key = `${resolved}:${stat.mtimeMs}:${stat.size}`;
    if (this.cache.has(key)) return this.cache.get(key);
    let result;
    try {
      result = await runProcess(resolved, ['-version'], { timeoutMs: 10000 });
    } catch (error) {
      throw new Error(`无法运行 Java（${path.basename(resolved)}）：${cleanError(error)}`);
    }
    const output = `${result.stderr}\n${result.stdout}`;
    const versionMatch = output.match(/version "([^"]+)"/i) || output.match(/openjdk\s+([^\s]+)/i);
    if (result.code !== 0 || !versionMatch) {
      throw new Error(`无法识别 Java 版本：${output.trim().split(/\r?\n/)[0] || '未知输出'}`);
    }
    const version = versionMatch[1];
    const major = parseJavaMajor(version);
    const vendorLine = output.split(/\r?\n/).find((line) => /runtime environment|openjdk/i.test(line)) || '';
    const info = { path: resolved, version, major, vendor: vendorLine.trim().slice(0, 160) };
    this.cache.set(key, info);
    return info;
  }

  async systemCandidates() {
    const candidates = [];
    if (process.env.JAVA_HOME) candidates.push(path.join(process.env.JAVA_HOME, 'bin', 'java.exe'));
    const where = await execWhere('java.exe').catch(() => []);
    candidates.push(...where);
    const roots = [
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Java'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Eclipse Adoptium'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Eclipse Foundation'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Microsoft'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Zulu'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'BellSoft'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Amazon Corretto'),
      path.join(process.env.ProgramFiles || 'C:\\Program Files', 'Dragonwell'),
    ];
    for (const root of roots) {
      try {
        const entries = await fsp.readdir(root, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          for (const suffix of ['bin/java.exe', 'Contents/Home/bin/java.exe', 'jre/bin/java.exe']) {
            const candidate = path.join(root, entry.name, suffix);
            if (await pathExists(candidate)) candidates.push(candidate);
          }
        }
      } catch { /* directory not present */ }
    }
    const unique = [];
    const seen = new Set();
    for (const c of candidates) {
      const normalized = path.resolve(c).toLowerCase();
      if (seen.has(normalized)) continue;
      seen.add(normalized);
      unique.push(path.resolve(c));
    }
    return unique;
  }

  async findSystemJava(major) {
    for (const candidate of await this.systemCandidates()) {
      try {
        const info = await this.describeJava(candidate);
        if (info.major === major) return info;
      } catch { /* not a usable Java */ }
    }
    return null;
  }

  _runtimeUrls(url) {
    const mirrored = mirrorRuntimeUrl(url);
    if (this.configStore.get().downloadSource === 'official') return [url];
    return mirrored !== url ? Array.from(new Set([mirrored, url])) : [url];
  }

  async _downloadRuntimeAny(urls, dest, options = {}) {
    let lastError;
    const candidates = Array.from(new Set(urls.filter(Boolean)));
    for (let index = 0; index < candidates.length; index += 1) {
      const url = candidates[index];
      try {
        const attempts = index === candidates.length - 1 ? Math.max(2, options.attempts || 2) : 1;
        return await downloadFile(url, dest, { ...options, attempts });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('没有可用的 Java 运行时下载地址');
  }

  async ensureJava(major, ctx, options = {}) {
    const required = Number(major) || 8;
    const cfg = this.configStore.get();
    if (cfg.javaMode === 'manual' && cfg.javaPath) {
      const info = await this.describeJava(cfg.javaPath);
      if (info.major !== required) {
        throw new Error(`手动指定的 Java 为 ${info.major}，但此 Minecraft 版本需要 Java ${required}。请在「设置 → 游戏与 Java」中切换为自动，或选择匹配的 Java。`);
      }
      ctx?.progress?.(100, `使用 Java ${info.version}`);
      return info;
    }
    const managedPath = this.managedJavaPath(required);
    if (await pathExists(managedPath)) {
      try {
        const info = await this.describeJava(managedPath);
        if (info.major === required) {
          ctx?.progress?.(100, `Java ${info.version} 已就绪`);
          return info;
        }
      } catch { /* reinstall below */ }
    }
    const system = await this.findSystemJava(required);
    if (system) {
      ctx?.progress?.(100, `使用系统 Java ${system.version}`);
      return system;
    }
    if (!cfg.autoDownloadJava && !options.forceDownload) {
      throw new Error(`未找到 Java ${required}。请在设置中开启「自动下载 Java 运行时」，或手动指定 Java 路径。`);
    }
    try {
      return await this._installOfficialRuntime(required, options.component, ctx);
    } catch (error) {
      if (error.code === 'RUNTIME_MISSING' && process.platform === 'win32') {
        try {
          return await this._ensureJavaAdoptiumLegacy(required, ctx, { ...options, forceDownload: true });
        } catch (fallbackError) {
          throw new Error(`无法自动安装 Java ${required}：${cleanError(error)}。备用下载也失败：${cleanError(fallbackError)}`);
        }
      }
      throw new Error(`自动安装 Java ${required} 失败：${cleanError(error)}`);
    }
  }

  /**
   * Install Mojang's official Java runtime. Its many small files are fetched
   * from BMCLAPI first (falling back to Mojang) and each SHA-1 checked.
   */
  async _installOfficialRuntime(required, component, ctx) {
    const runtimeComponent = component || RUNTIME_COMPONENTS[required];
    if (!runtimeComponent) {
      const error = new Error(`Mojang 没有为 Java ${required} 提供自动运行时`);
      error.code = 'RUNTIME_MISSING';
      throw error;
    }
    ctx?.progress?.(2, `读取 Java ${required} 运行库清单…`);
    let index = null;
    let lastError = null;
    for (const url of this._runtimeUrls(RUNTIME_INDEX_URL)) {
      try {
        const data = await fetchJson(url, { attempts: 2, timeoutMs: 25000 });
        if (data && typeof data === 'object') { index = data; break; }
      } catch (error) { lastError = error; }
    }
    if (!index) throw new Error(`无法获取 Java 运行时索引：${cleanError(lastError)}`);
    const platform = runtimePlatformKey();
    const runtimeEntry = index[platform]?.[runtimeComponent]?.[0];
    if (!runtimeEntry?.manifest?.url) {
      const error = new Error(`Java 运行时 ${runtimeComponent} 在 ${platform} 上暂不可用`);
      error.code = 'RUNTIME_MISSING';
      throw error;
    }
    ctx?.progress?.(4, `下载 Java ${required} 运行时清单（${runtimeEntry.version?.name || runtimeComponent}）…`);
    const manifestFile = path.join(this.gameDir, 'cache', 'runtimes', `${runtimeComponent}-${platform}-manifest.json`);
    await this._downloadRuntimeAny(this._runtimeUrls(runtimeEntry.manifest.url), manifestFile, {
      expected: { sha1: runtimeEntry.manifest.sha1, size: runtimeEntry.manifest.size },
      attempts: 2,
      timeoutMs: 30000,
    });
    const manifest = await readJson(manifestFile, null);
    if (!manifest?.files || typeof manifest.files !== 'object') throw new Error('Java 运行时清单格式无效');

    const runtimesRoot = path.join(this.gameDir, 'runtimes');
    await ensureDir(runtimesRoot);
    const tempDir = path.join(runtimesRoot, `.java-install-${required}-${crypto.randomBytes(4).toString('hex')}`);
    await fsp.rm(tempDir, { recursive: true, force: true });
    await ensureDir(tempDir);
    const allEntries = Object.entries(manifest.files);
    try {
      for (const [relative, entry] of allEntries) {
        if (entry?.type === 'directory') await ensureDir(safeJoin(tempDir, relative));
      }
      const files = allEntries.filter(([, entry]) => entry?.type === 'file' && entry.downloads?.raw?.url && entry.downloads?.raw?.sha1);
      if (!files.length) throw new Error('Java 运行时清单中没有可下载的文件');
      const totalBytes = files.reduce((sum, [, entry]) => sum + (Number(entry.downloads.raw.size) || 0), 0);
      let completed = 0;
      const active = new Map();
      let lastEmit = 0;
      let lastPercent = -1;
      const report = (force = false) => {
        const now = Date.now();
        if (!force && now - lastEmit < 100) return;
        lastEmit = now;
        let current = completed;
        for (const bytes of active.values()) current += bytes;
        const percent = 5 + Math.min(1, current / Math.max(1, totalBytes)) * 81;
        if (percent - lastPercent >= 0.3 || force) {
          lastPercent = percent;
          ctx?.progress?.(percent, `正在安装 Java ${required} 官方运行时（${files.length} 个文件）…`);
        }
      };
      const concurrency = this.configStore.get().downloadConcurrency || 8;
      await mapLimit(files, concurrency, async ([relative, entry], fileIndex) => {
        const raw = entry.downloads.raw;
        const expectedSize = Number(raw.size) || 0;
        const dest = safeJoin(tempDir, relative);
        await ensureDir(path.dirname(dest));
        await this._downloadRuntimeAny(this._runtimeUrls(raw.url), dest, {
          expected: { sha1: raw.sha1, size: raw.size },
          attempts: 2,
          timeoutMs: 60000,
          onProgress: (received) => {
            active.set(fileIndex, Math.min(received, expectedSize || received));
            report();
          },
        });
        active.delete(fileIndex);
        completed += expectedSize;
        report(true);
        if (entry.executable && process.platform !== 'win32') {
          await fsp.chmod(dest, 0o755).catch(() => {});
        }
      });
      ctx?.progress?.(88, '正在验证 Java 运行时…');
      const executable = process.platform === 'win32' ? 'bin/java.exe' : 'bin/java';
      if (!(await pathExists(safeJoin(tempDir, executable)))) throw new Error('Java 运行时结构异常：缺少 java 可执行文件');
      const target = this.runtimeDir(required);
      await fsp.rm(target, { recursive: true, force: true });
      try {
        await fsp.rename(tempDir, target);
      } catch {
        // Antivirus may briefly hold a freshly downloaded file; copy as fallback.
        await fsp.cp(tempDir, target, { recursive: true, force: true });
      }
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
    } catch (error) {
      await fsp.rm(tempDir, { recursive: true, force: true }).catch(() => {});
      throw error;
    }
    ctx?.progress?.(96, '正在确认 Java 版本…');
    const info = await this.describeJava(this.managedJavaPath(required));
    if (info.major !== required) throw new Error(`Java 运行时版本不匹配：需要 ${required}，实际 ${info.major}`);
    ctx?.progress?.(100, `Java ${info.version} 已就绪`);
    return info;
  }

  async _ensureJavaAdoptiumLegacy(major, ctx, options = {}) {
    const required = Number(major) || 8;
    const cfg = this.configStore.get();
    if (cfg.javaMode === 'manual' && cfg.javaPath) {
      const info = await this.describeJava(cfg.javaPath);
      if (info.major !== required) {
        throw new Error(`手动指定的 Java 为 ${info.major}，但此 Minecraft 版本需要 Java ${required}。请在「设置 → 游戏与 Java」中切换为自动，或选择匹配的 Java。`);
      }
      ctx?.progress?.(100, `使用 Java ${info.version}`);
      return info;
    }
    const managedPath = this.managedJavaPath(required);
    if (await pathExists(managedPath)) {
      try {
        const info = await this.describeJava(managedPath);
        if (info.major === required) {
          ctx?.progress?.(100, `Java ${info.version} 已就绪`);
          return info;
        }
      } catch { /* reinstall below */ }
    }
    const system = await this.findSystemJava(required);
    if (system) {
      ctx?.progress?.(100, `使用系统 Java ${system.version}`);
      return system;
    }
    if (!cfg.autoDownloadJava && !options.forceDownload) {
      throw new Error(`未找到 Java ${required}。请在设置中开启「自动下载 Java 运行时」，或手动指定 Java 路径。`);
    }

    ctx?.progress?.(1, `正在准备 Java ${required} 运行时…`);
    const architecture = process.arch === 'ia32' ? 'x86' : process.arch === 'arm64' ? 'aarch64' : 'x64';
    const api = `${ADOPTIUM_ASSETS}/${required}/hotspot?architecture=${architecture}&image_type=jre&os=windows&vendor=eclipse&project=jdk`;
    let assets;
    try {
      assets = await fetchJson(api, { timeoutMs: 30000 });
    } catch (error) {
      throw new Error(`无法获取 Java ${required} 下载信息：${cleanError(error)}`);
    }
    if (!Array.isArray(assets) || !assets[0]?.binary?.package?.link) {
      throw new Error(`暂无可用的 Java ${required} 自动下载，请在设置中手动指定已安装的 Java`);
    }
    const pkg = assets[0].binary.package;
    const archive = path.join(this.gameDir, 'cache', 'runtimes', `${required}-${pkg.name.replace(/[^A-Za-z0-9._-]/g, '_')}.zip`);
    const expected = { sha256: pkg.checksum, size: pkg.size };
    ctx?.progress?.(2, `正在下载 Java ${required}…`);
    let lastPercent = 2;
    await downloadFile(pkg.link, archive, {
      expected,
      attempts: 3,
      timeoutMs: 120000,
      onProgress: (received, _total) => {
        if (!pkg.size) return;
        const percent = 2 + Math.round(Math.min(1, received / pkg.size) * 78);
        if (percent !== lastPercent) {
          lastPercent = percent;
          ctx?.progress?.(percent, `正在下载 Java ${required} 运行时…`);
        }
      },
    });
    ctx?.progress?.(82, '正在解压 Java 运行时…');
    const runtimesRoot = path.join(this.gameDir, 'runtimes');
    await ensureDir(runtimesRoot);
    const tempDir = path.join(runtimesRoot, `.extract-${required}-${crypto.randomBytes(4).toString('hex')}`);
    await fsp.rm(tempDir, { recursive: true, force: true });
    await ensureDir(tempDir);
    try {
      await extract(archive, { dir: path.resolve(tempDir) });
    } catch (error) {
      await fsp.rm(tempDir, { recursive: true, force: true });
      throw new Error(`解压 Java 运行时失败：${cleanError(error)}`);
    }
    const entries = await fsp.readdir(tempDir, { withFileTypes: true });
    const homeEntry = entries.find((e) => e.isDirectory());
    const extractedHome = homeEntry ? path.join(tempDir, homeEntry.name) : tempDir;
    const javaExecutable = path.join(extractedHome, 'bin', 'java.exe');
    if (!(await pathExists(javaExecutable))) {
      await fsp.rm(tempDir, { recursive: true, force: true });
      throw new Error('下载的 Java 运行时结构异常：缺少 bin/java.exe');
    }
    ctx?.progress?.(95, '正在完成 Java 运行时安装…');
    const target = this.runtimeDir(required);
    await fsp.rm(target, { recursive: true, force: true });
    try {
      await fsp.rename(extractedHome, target);
    } catch (error) {
      // Antivirus can briefly hold freshly extracted DLLs. Copy as a fallback.
      await fsp.cp(extractedHome, target, { recursive: true, force: true });
    }
    await fsp.rm(tempDir, { recursive: true, force: true });
    const info = await this.describeJava(this.managedJavaPath(required));
    if (info.major !== required) throw new Error(`Java 运行时版本不匹配：需要 ${required}，实际 ${info.major}`);
    ctx?.progress?.(100, `Java ${info.version} 已就绪`);
    return info;
  }

  async testJava(javaPath) {
    return this.describeJava(javaPath);
  }
}

module.exports = { JavaManager, parseJavaMajor, runProcess };
