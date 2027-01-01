'use strict';

const fs = require('node:fs');
const fsp = require('node:fs/promises');
const path = require('node:path');
const os = require('node:os');
const crypto = require('node:crypto');
const { spawn } = require('node:child_process');
const { pathToFileURL } = require('node:url');
const AdmZip = require('adm-zip');
const {
  APP_VERSION,
  ensureDir,
  pathExists,
  readJson,
  writeJsonAtomic,
  hashBuffer,
  safeJoin,
  splitArgs,
  cleanError,
  sanitizeFileComponent,
} = require('./util.cjs');
const { fetchJson, fetchText, downloadFile, mapLimit, VerificationCache } = require('./http.cjs');

const OFFICIAL_MANIFEST = 'https://piston-meta.mojang.com/mc/game/version_manifest_v2.json';
const BMCLAPI = 'https://bmclapi2.bangbang93.com';
const OFFICIAL_LIBRARIES = 'https://libraries.minecraft.net/';
const FABRIC_META = 'https://meta.fabricmc.net/v2';
const QUILT_META = 'https://meta.quiltmc.org/v3';
const FORGE_MAVEN = 'https://maven.minecraftforge.net';
const LOADER_TYPES = ['fabric', 'forge', 'neoforge', 'quilt'];

function platformName() {
  if (process.platform === 'win32') return 'windows';
  if (process.platform === 'darwin') return 'osx';
  return 'linux';
}

function archName() {
  if (process.arch === 'ia32') return 'x86';
  if (process.arch === 'arm64') return 'arm64';
  return 'x64';
}

function currentEnv() {
  return { name: platformName(), arch: archName(), version: os.release() };
}

function parseComparableVersion(value) {
  return String(value || '').split(/[.\-+_]/).map((part) => {
    const n = Number(part);
    return Number.isFinite(n) ? n : null;
  });
}

function compareVersions(a, b) {
  const pa = parseComparableVersion(a);
  const pb = parseComparableVersion(b);
  const len = Math.max(pa.length, pb.length);
  for (let i = 0; i < len; i += 1) {
    const x = pa[i];
    const y = pb[i];
    if (x === y) continue;
    if (x === null) return -1;
    if (y === null) return 1;
    return x > y ? 1 : -1;
  }
  return String(a).localeCompare(String(b));
}

function versionInRange(version, range) {
  if (typeof range === 'string') {
    try { return new RegExp(range).test(version); } catch { return false; }
  }
  if (range && typeof range === 'object') {
    if (range.min && compareVersions(version, range.min) < 0) return false;
    if (range.max && compareVersions(version, range.max) > 0) return false;
    return true;
  }
  return true;
}

function ruleMatches(rule, features = {}, env = currentEnv()) {
  if (rule.features) {
    for (const [key, value] of Object.entries(rule.features)) {
      if (Boolean(features[key]) !== Boolean(value)) return false;
    }
  }
  if (rule.os) {
    if (rule.os.name && rule.os.name !== env.name) return false;
    if (rule.os.arch && rule.os.arch !== env.arch) return false;
    if (rule.os.version && !versionInRange(env.version, rule.os.version)) return false;
    if (rule.os.versionRange && !versionInRange(env.version, rule.os.versionRange)) return false;
  }
  return true;
}

/** Minecraft's rule list: no match => disallow for rule lists present; last match wins. */
function evaluateRules(rules, features = {}, env = currentEnv()) {
  if (!Array.isArray(rules) || rules.length === 0) return true;
  let allowed = false;
  for (const rule of rules) {
    if (ruleMatches(rule, features, env)) allowed = rule.action === 'allow';
  }
  return allowed;
}

function flattenArgumentEntry(entry) {
  if (typeof entry === 'string') return [entry];
  if (Array.isArray(entry)) return entry;
  if (entry && typeof entry === 'object' && entry.value !== undefined) {
    return Array.isArray(entry.value) ? entry.value : [entry.value];
  }
  return [];
}

function evaluateArguments(list, features = {}, env = currentEnv()) {
  const result = [];
  if (!Array.isArray(list)) return result;
  for (const entry of list) {
    if (typeof entry === 'string') {
      result.push(entry);
    } else if (entry && typeof entry === 'object') {
      if (evaluateRules(entry.rules, features, env)) {
        for (const value of flattenArgumentEntry(entry)) {
          if (typeof value === 'string') result.push(value);
        }
      }
    }
  }
  return result;
}

function parseMavenCoordinate(name) {
  if (!name || typeof name !== 'string') throw new Error('无效的 Maven 坐标');
  const at = name.lastIndexOf('@');
  const extension = at >= 0 ? name.slice(at + 1) : 'jar';
  const main = at >= 0 ? name.slice(0, at) : name;
  const parts = main.split(':');
  if (parts.length < 3) throw new Error(`无法解析 Maven 坐标：${name}`);
  return {
    group: parts[0],
    artifact: parts[1],
    version: parts[2],
    classifier: parts[3] || '',
    extension,
  };
}

function mavenArtifactPath(coord) {
  const base = coord.group.replace(/\./g, '/');
  const file = `${coord.artifact}-${coord.version}${coord.classifier ? '-' + coord.classifier : ''}.${coord.extension || 'jar'}`;
  return `${base}/${coord.artifact}/${coord.version}/${file}`;
}

function mavenUrlFor(lib, artifactPath) {
  const base = lib.url || OFFICIAL_LIBRARIES;
  return base.replace(/\/?$/, '/') + artifactPath;
}

function nativeClassifierMatchesArch(classifier, env) {
  if (!classifier.startsWith('natives-')) return true;
  if (classifier.endsWith('-arm64')) return env.arch === 'arm64';
  if (classifier.endsWith('-x86')) return env.arch === 'x86';
  if (classifier.endsWith('-x64')) return env.arch === 'x64';
  // The unsuffixed natives-windows / natives-macos builds are the x64 builds.
  if (env.name === 'windows' || env.name === 'osx') return env.arch === 'x64';
  return true;
}

/**
 * Turn merged raw libraries into the files that must be on the classpath and
 * the legacy native archives that must be extracted. Later (child) libraries
 * override earlier ones for the same group:artifact:classifier.
 */
function resolveLibraryArtifacts(libraries, env = currentEnv()) {
  const selected = new Map();
  for (const lib of libraries || []) {
    if (!lib || !lib.name) continue;
    if (!evaluateRules(lib.rules, {}, env)) continue;
    const coord = parseMavenCoordinate(lib.name);
    // Mojang's version JSON lists all Windows native jars with only an
    // os.name rule; selecting the wrong architecture makes Forge complain
    // about duplicate native modules (or worse, load a DLL for another CPU).
    if (!nativeClassifierMatchesArch(coord.classifier, env)) continue;
    const artifact = lib.downloads?.artifact;
    if (artifact && artifact.path) {
      const key = `${coord.group}:${coord.artifact}:${coord.classifier}`;
      selected.set(key, {
        key,
        path: artifact.path,
        // An explicit empty URL means the installer's processors generate this
        // file locally (e.g. Forge's patched client jar); never try to fetch it.
        url: artifact.url === '' ? '' : (artifact.url || mavenUrlFor(lib, artifact.path)),
        sha1: artifact.sha1 || '',
        size: artifact.size != null ? Number(artifact.size) : undefined,
        extract: null,
      });
    } else if (!lib.natives) {
      const artifactPath = mavenArtifactPath(coord);
      const key = `${coord.group}:${coord.artifact}:${coord.classifier}`;
      selected.set(key, {
        key,
        path: artifactPath,
        url: mavenUrlFor(lib, artifactPath),
        sha1: '',
        size: undefined,
        extract: null,
      });
    }
    if (lib.natives && lib.natives[env.name]) {
      const classifier = String(lib.natives[env.name]).replace('${arch}', env.arch === 'x86' ? '32' : '64');
      const nativeDownload = lib.downloads?.classifiers?.[classifier];
      if (nativeDownload && nativeDownload.path) {
        const key = `${coord.group}:${coord.artifact}:native:${classifier}`;
        const nativeCoord = { ...coord, classifier, extension: 'jar' };
        const nativePath = nativeDownload.path || mavenArtifactPath(nativeCoord);
        selected.set(key, {
          key,
          path: nativePath,
          url: nativeDownload.url || mavenUrlFor(lib, nativePath),
          sha1: nativeDownload.sha1 || '',
          size: nativeDownload.size != null ? Number(nativeDownload.size) : undefined,
          extract: { exclude: lib.extract?.exclude || [] },
        });
      }
    }
  }
  return Array.from(selected.values());
}

/** Read versions/<id>/<id>.json and flatten the inheritsFrom chain. */
async function resolveVersionChain(versionId, versionsDir) {
  if (!/^[A-Za-z0-9._-]+$/.test(String(versionId))) throw new Error('版本 ID 包含非法字符');
  const chain = [];
  const seen = new Set();
  let current = versionId;
  while (current) {
    if (seen.has(current)) throw new Error(`版本继承关系存在循环：${current}`);
    seen.add(current);
    const file = safeJoin(versionsDir, current, `${current}.json`);
    const json = await readJson(file, null);
    if (!json) throw new Error(`缺少版本文件：versions/${current}/${current}.json。请重新安装此版本。`);
    chain.push({ id: current, json });
    current = json.inheritsFrom || null;
  }
  chain.reverse();
  const merged = {
    id: versionId,
    chainIds: chain.map((c) => c.id),
    type: 'release',
    assets: '',
    assetIndex: undefined,
    mainClass: '',
    minecraftArguments: undefined,
    arguments: { game: [], jvm: [] },
    libraries: [],
    javaVersion: undefined,
    logging: undefined,
    downloads: undefined,
    clientVersionId: undefined,
    clientDownload: undefined,
    releaseTime: undefined,
  };
  for (const { id, json } of chain) {
    merged.type = json.type || merged.type;
    if (json.assets !== undefined) merged.assets = json.assets;
    if (json.assetIndex !== undefined) merged.assetIndex = json.assetIndex;
    if (json.mainClass !== undefined) merged.mainClass = json.mainClass;
    if (json.minecraftArguments !== undefined) merged.minecraftArguments = json.minecraftArguments;
    if (json.arguments) {
      if (Array.isArray(json.arguments.game)) merged.arguments.game.push(...json.arguments.game);
      if (Array.isArray(json.arguments.jvm)) merged.arguments.jvm.push(...json.arguments.jvm);
    }
    if (Array.isArray(json.libraries)) merged.libraries.push(...json.libraries);
    if (json.javaVersion !== undefined) merged.javaVersion = json.javaVersion;
    if (json.logging !== undefined) merged.logging = json.logging;
    if (json.downloads !== undefined) merged.downloads = json.downloads;
    if (json.downloads?.client) {
      merged.clientVersionId = id;
      merged.clientDownload = json.downloads.client;
    }
    if (json.releaseTime !== undefined) merged.releaseTime = json.releaseTime;
  }
  return merged;
}

function mapContext(ctx, start, end) {
  return {
    ...ctx,
    progress(percent, label) {
      ctx.progress(start + ((end - start) * Math.max(0, Math.min(100, Number(percent) || 0))) / 100, label);
    },
  };
}

function buildLaunchArgs({ resolved, instance, auth, settings, gameDir, librariesDir, nativesDir, assetVirtualDir }) {
  const features = {
    is_demo_user: false,
    has_custom_resolution: Number(settings.width) > 0 && Number(settings.height) > 0,
    has_quick_plays_support: false,
    is_quick_play_singleplayer: false,
    is_quick_play_multiplayer: false,
    is_quick_play_realms: false,
  };
  const env = currentEnv();
  const artifacts = resolveLibraryArtifacts(resolved.libraries, env);
  const classpathEntries = artifacts.map((a) => path.join(librariesDir, a.path));
  const clientJar = path.join(versionsDirOf(resolved.clientVersionId, librariesDir), `${resolved.clientVersionId}.jar`);
  classpathEntries.push(clientJar);
  const classpath = classpathEntries.join(';');
  const instanceDir = path.join(gameDir, 'versions', instance.id);
  const vars = {
    auth_player_name: auth.name,
    version_name: resolved.id,
    game_directory: instanceDir,
    assets_root: path.join(gameDir, 'assets'),
    game_assets: assetVirtualDir || path.join(gameDir, 'assets'),
    assets_index_name: resolved.assetIndex?.id || resolved.assets || 'legacy',
    auth_uuid: auth.uuid,
    auth_access_token: auth.accessToken,
    auth_session: `token:${auth.accessToken}:${auth.uuid}`,
    user_type: auth.userType || 'legacy',
    user_properties: '{}',
    clientid: auth.clientId || '',
    auth_xuid: auth.xuid || '',
    version_type: resolved.type || 'release',
    resolution_width: String(settings.width || 1280),
    resolution_height: String(settings.height || 720),
    launcher_name: 'Starisle',
    launcher_version: APP_VERSION,
    natives_directory: nativesDir,
    classpath,
    classpath_separator: ';',
    library_directory: librariesDir,
    primary_jar: clientJar,
  };
  const substitute = (value) => String(value).replace(/\$\{([^}]+)\}/g, (_match, key) => {
    return Object.prototype.hasOwnProperty.call(vars, key) ? String(vars[key]) : '';
  });
  const jvm = [];
  jvm.push(`-Xms${Math.max(256, Number(settings.minMemoryMb) || 512)}m`);
  jvm.push(`-Xmx${Math.max(512, Number(settings.maxMemoryMb) || 4096)}m`);
  const rawClientJarName = `${resolved.clientVersionId || resolved.id}.jar`;
  const versionJvm = evaluateArguments(resolved.arguments?.jvm, features, env).map((entry) => {
    // NeoForge (and modern Forge) use -DignoreList=...,${version_name}.jar for
    // the *raw* inherited client jar. The placeholder must resolve to the jar
    // actually on the classpath (e.g. 1.21.1.jar), not to the loader profile id,
    // otherwise BootstrapLauncher hits a JPMS split-package error at startup.
    const patched = entry.includes('-DignoreList=')
      ? entry.split('${version_name}').join(rawClientJarName.replace(/\.jar$/, ''))
      : entry;
    return substitute(patched);
  });
  if (versionJvm.length > 0) {
    jvm.push(...versionJvm);
  } else {
    jvm.push(`-Djava.library.path=${nativesDir}`, '-cp', classpath);
  }
  jvm.push(...splitArgs(settings.jvmArgs || ''));
  const logFile = resolved.logging?.client?.file;
  if (logFile?.id && resolved.logging?.client?.argument) {
    const logPath = path.join(gameDir, 'assets', 'log_configs', logFile.id);
    const template = resolved.logging.client.argument;
    // log4j parses this system property as a URI. A Windows path with
    // backslashes fails in Forge/NeoForge's log4j setup, so pass a file URL.
    const logUri = pathToFileURL(logPath).href;
    jvm.push(template.includes('${path}') ? template.replace('${path}', logUri) : substitute(template));
  }
  const game = [];
  if (resolved.minecraftArguments) {
    game.push(...splitArgs(resolved.minecraftArguments).map(substitute));
  } else {
    game.push(...evaluateArguments(resolved.arguments?.game, features, env).map(substitute));
  }
  if (!game.includes('--fullscreen') && settings.fullscreen) game.push('--fullscreen');
  game.push(...splitArgs(settings.gameArgs || ''));
  const args = [...jvm, resolved.mainClass, ...game];
  return { args, classpath, artifacts, versionJvm, instanceDir };
}

// Small helper that avoids passing versionsDir into buildLaunchArgs.
function versionsDirOf(versionId, librariesDir) {
  return path.join(path.dirname(librariesDir), 'versions', versionId);
}

function mirrorUrl(url) {
  try {
    const u = new URL(url);
    if (u.hostname === 'resources.download.minecraft.net') return `${BMCLAPI}/assets${u.pathname}`;
    if (['piston-meta.mojang.com', 'piston-data.mojang.com', 'launchermeta.mojang.com', 'launcher.mojang.com'].includes(u.hostname)) {
      return `${BMCLAPI}${u.pathname}${u.search}`;
    }
    if (u.hostname === 'libraries.minecraft.net' || u.hostname === 'maven.minecraftforge.net') {
      return `${BMCLAPI}/maven${u.pathname}`;
    }
    if (u.hostname === 'maven.neoforged.net') {
      const p = u.pathname.replace(/^\/releases(?=\/)/, '');
      return `${BMCLAPI}/maven${p}`;
    }
    return url;
  } catch {
    return url;
  }
}

/** Alternate endpoints for Modrinth's file CDN. */
function modrinthCdnCandidates(url) {
  try {
    const u = new URL(url);
    if (u.hostname !== 'cdn.modrinth.com' && u.hostname !== 'cdn-raw.modrinth.com') return null;
    const suffix = `${u.pathname}${u.search}`;
    return {
      raw: `https://cdn-raw.modrinth.com${suffix}`,
      main: `https://cdn.modrinth.com${suffix}`,
      mirror: `https://mod.mcimirror.top${suffix}`,
    };
  } catch {
    return null;
  }
}

function normalizeNeoForgeCoordinates(mcVersion, loaderId) {
  if (loaderId.startsWith(`${mcVersion}-`)) {
    return { legacy: true, full: loaderId, group: 'net/neoforged/forge', artifact: 'forge', file: `forge-${loaderId}-installer.jar` };
  }
  return { legacy: false, full: loaderId, group: 'net/neoforged/neoforge', artifact: 'neoforge', file: `neoforge-${loaderId}-installer.jar` };
}

/**
 * Modern Minecraft versions configure log4j's console appender with
 * LegacyXMLLayout. Turn one <log4j:Event> block into a human-readable line.
 */
function parseLog4jXmlEvent(raw) {
  const open = raw.match(/<log4j:Event\b([^>]*)>/);
  if (!open) return null;
  const attrs = open[1];
  const pick = (name) => {
    const match = attrs.match(new RegExp(`\\b${name}="([^"]*)"`));
    return match ? match[1] : '';
  };
  const extractBody = (tag) => {
    const match = raw.match(new RegExp(`<log4j:${tag}>([\\s\\S]*?)<\\/log4j:${tag}>`));
    if (!match) return '';
    let body = match[1].trim();
    if (body.startsWith('<![CDATA[')) return body.slice(9).replace(/\]\]>$/, '');
    body = body.replace(/<[^>]+>/g, '').replace(/&lt;/g, '<').replace(/&gt;/g, '>').replace(/&amp;/g, '&');
    return body;
  };
  const level = pick('level') || 'INFO';
  const thread = pick('thread') || 'main';
  const logger = pick('logger') || 'Minecraft';
  const time = Number(pick('timestamp')) || Date.now();
  const message = extractBody('Message');
  const throwable = extractBody('Throwable');
  const prefix = `[${thread}/${level}] [${logger}]: `;
  const lines = (message || '').split(/\r?\n/).map((line, index) => (index === 0 ? prefix + line : `    ${line}`));
  if (throwable) lines.push(...throwable.split(/\r?\n/).map((line) => `    ${line}`));
  return { time, text: lines.join('\n'), level, thread, logger };
}

class MinecraftManager {
  constructor({ configStore, gameDir, javaManager, taskManager, authService, emit }) {
    this.configStore = configStore;
    this.gameDir = gameDir;
    this.java = javaManager;
    this.tasks = taskManager;
    this.auth = authService;
    this.emit = emit || (() => {});
    this.versionsDir = path.join(gameDir, 'versions');
    this.librariesDir = path.join(gameDir, 'libraries');
    this.assetsDir = path.join(gameDir, 'assets');
    this.cacheDir = path.join(gameDir, 'cache');
    this.verifyCache = new VerificationCache(path.join(this.cacheDir, 'verified-files.json'));
    this.manifestMem = null;
    this.loaderListCache = new Map();
    this.running = null;
    this.gameLogs = [];
    this.gameState = { status: 'idle', instanceId: null };
    this.instanceChain = Promise.resolve();
  }

  // ---------- URL selection and generic downloads ----------
  urlCandidates(url) {
    if (!url) return [];
    const modrinth = modrinthCdnCandidates(url);
    if (modrinth) {
      const source = this.configStore.get().downloadSource;
      const ordered = source === 'mirror'
        ? [modrinth.mirror, modrinth.raw, modrinth.main]
        : source === 'official'
          ? [modrinth.raw, modrinth.main]
          : [modrinth.raw, modrinth.main, modrinth.mirror];
      return Array.from(new Set(ordered));
    }
    const mirrored = mirrorUrl(url);
    const source = this.configStore.get().downloadSource;
    if (source === 'official') return [url];
    // Auto is tuned for speed: try the nearby BMCLAPI mirror first, fall back
    // to the official CDN if a file is missing or the mirror is unavailable.
    if (source === 'auto') return mirrored !== url ? Array.from(new Set([mirrored, url])) : [url];
    if (mirrored !== url) return Array.from(new Set([mirrored, url]));
    return [url];
  }

  async downloadAny(urls, dest, options = {}) {
    let lastError;
    const candidates = Array.from(new Set(urls.filter(Boolean)));
    for (let index = 0; index < candidates.length; index += 1) {
      const url = candidates[index];
      try {
        // With multiple sources, spend one attempt on a mirror so a dead CDN
        // edge falls back quickly; retry only the final candidate.
        const attempts = index === candidates.length - 1 ? (options.attempts || 2) : 1;
        return await downloadFile(url, dest, { ...options, attempts, verificationCache: this.verifyCache });
      } catch (error) {
        lastError = error;
      }
    }
    throw lastError || new Error('没有可用的下载地址');
  }

  /** items: [{urls: string[], dest, expected: {sha1?,sha256?,sha512?,size?}}] */
  async downloadItems(items, ctx, label, options = {}) {
    if (!items.length) {
      ctx?.progress?.(100, label || '无需下载');
      return;
    }
    const total = items.reduce((sum, item) => sum + (Number(item.expected?.size) || 0), 0);
    if (!total) {
      ctx?.progress?.(0, label || '正在处理…');
      let done = 0;
      const concurrency = this.configStore.get().downloadConcurrency || 8;
      await mapLimit(items, concurrency, async (item) => {
        await this.downloadAny(item.urls, item.dest, { expected: item.expected, timeoutMs: options.timeoutMs || 60000, attempts: options.attempts || 2 });
        done += 1;
        ctx?.progress?.((done / items.length) * 100, label || '正在处理…');
      });
      ctx?.progress?.(100, label || '完成');
      await this.verifyCache.flush();
      return;
    }
    let completed = 0;
    const active = new Map();
    let lastEmit = 0;
    let lastPercent = -1;
    const report = (force = false) => {
      const now = Date.now();
      if (!force && now - lastEmit < 85) return;
      lastEmit = now;
      let current = completed;
      for (const value of active.values()) current += value;
      const percent = Math.max(0, Math.min(100, (current / total) * 100));
      if (percent - lastPercent >= 0.2 || force || percent === 100) {
        lastPercent = percent;
        ctx?.progress?.(percent, label || '正在下载…');
      }
    };
    const concurrency = this.configStore.get().downloadConcurrency || 8;
    await mapLimit(items, concurrency, async (item, index) => {
      const expectedSize = Number(item.expected?.size) || 0;
      await this.downloadAny(item.urls, item.dest, {
        expected: item.expected,
        timeoutMs: options.timeoutMs || 60000,
        attempts: options.attempts || 2,
        onProgress: (received) => {
          active.set(index, Math.min(received, expectedSize || received));
          report();
        },
      });
      active.delete(index);
      completed += expectedSize;
      report(true);
    });
    ctx?.progress?.(100, label || '下载完成');
    await this.verifyCache.flush();
  }

  // ---------- Manifest and version metadata ----------
  async loadManifest(force = false) {
    const now = Date.now();
    if (!force && this.manifestMem && now - this.manifestMem.fetchedAt < 5 * 60 * 1000) return this.manifestMem.data;
    const cacheFile = path.join(this.cacheDir, 'version_manifest.json');
    let lastError;
    for (const url of this.urlCandidates(OFFICIAL_MANIFEST)) {
      try {
        const data = await fetchJson(url, { attempts: 2, timeoutMs: 30000 });
        if (!Array.isArray(data.versions) || !data.latest) throw new Error('版本清单格式无效');
        await writeJsonAtomic(cacheFile, { fetchedAt: now, data });
        this.manifestMem = { fetchedAt: now, data };
        return data;
      } catch (error) {
        lastError = error;
      }
    }
    const cached = await readJson(cacheFile, null);
    if (cached?.data?.versions) {
      this.manifestMem = cached;
      return cached.data;
    }
    throw new Error(`无法获取 Minecraft 版本清单，请检查网络或切换下载源：${cleanError(lastError)}`);
  }

  async ensureVersionJson(entry) {
    const cacheFile = safeJoin(this.cacheDir, 'versions', `${entry.id}.json`);
    await this.downloadAny(this.urlCandidates(entry.url), cacheFile, {
      expected: entry.sha1 ? { sha1: entry.sha1 } : {},
      attempts: 2,
      timeoutMs: 45000,
    });
    const json = await readJson(cacheFile, null);
    if (!json || !Array.isArray(json.libraries)) throw new Error(`版本 ${entry.id} 的元数据不完整`);
    return json;
  }

  async listVersions() {
    const manifest = await this.loadManifest();
    const instances = await this.getInstances();
    return {
      latest: manifest.latest,
      versions: manifest.versions.map((v) => ({ id: v.id, type: v.type, releaseTime: v.releaseTime, time: v.time })),
      instances,
    };
  }

  async fetchLoaderProfiles(mcVersion, loaderType, loaderId) {
    if (loaderType === 'fabric') {
      const url = `${FABRIC_META}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderId)}/profile/json`;
      try {
        return await fetchJson(url, { attempts: 3, timeoutMs: 30000 });
      } catch (error) {
        const mirror = url.replace('https://meta.fabricmc.net', `${BMCLAPI}/fabric-meta`);
        return fetchJson(mirror, { attempts: 2, timeoutMs: 30000 });
      }
    }
    if (loaderType === 'quilt') {
      const url = `${QUILT_META}/versions/loader/${encodeURIComponent(mcVersion)}/${encodeURIComponent(loaderId)}/profile/json`;
      return fetchJson(url, { attempts: 3, timeoutMs: 30000 });
    }
    throw new Error('该加载器不需要生成安装档案');
  }

  async loaders(mcVersion) {
    if (!mcVersion) throw new Error('缺少 Minecraft 版本');
    const cached = this.loaderListCache.get(mcVersion);
    if (cached && Date.now() - cached.at < 10 * 60 * 1000) return cached.data;
    const result = {
      fabric: { items: [], error: null },
      quilt: { items: [], error: null },
      forge: { items: [], error: null },
      neoforge: { items: [], error: null },
    };
    const tasks = [
      (async () => {
        const list = await fetchJson(`${FABRIC_META}/versions/loader/${encodeURIComponent(mcVersion)}`, { attempts: 3, timeoutMs: 30000 });
        const seen = new Set();
        result.fabric.items = (Array.isArray(list) ? list : [])
          .filter((e) => e?.loader?.version && !seen.has(e.loader.version) && seen.add(e.loader.version))
          .map((e) => ({
            id: e.loader.version,
            version: e.loader.version,
            label: `${e.loader.version}${e.loader.stable ? ' · 推荐' : ' · 测试版'}`,
            stable: Boolean(e.loader.stable),
          }));
      })().catch((e) => { result.fabric.error = `Fabric 版本列表获取失败：${cleanError(e)}`; }),
      (async () => {
        const list = await fetchJson(`${QUILT_META}/versions/loader/${encodeURIComponent(mcVersion)}`, { attempts: 3, timeoutMs: 30000 });
        const seen = new Set();
        result.quilt.items = (Array.isArray(list) ? list : [])
          .filter((e) => e?.loader?.version && !seen.has(e.loader.version) && seen.add(e.loader.version))
          .map((e) => ({
            id: e.loader.version,
            version: e.loader.version,
            label: `${e.loader.version}${/beta|rc|alpha/i.test(e.loader.version) ? ' · 测试版' : ' · 稳定版'}`,
            stable: !/beta|rc|alpha/i.test(e.loader.version),
          }));
      })().catch((e) => { result.quilt.error = `Quilt 版本列表获取失败：${cleanError(e)}`; }),
      (async () => {
        const text = await fetchText(`${FORGE_MAVEN}/net/minecraftforge/forge/maven-metadata.xml`, { attempts: 2, timeoutMs: 30000 });
        const all = Array.from(text.matchAll(/<version>([^<]+)<\/version>/g)).map((m) => m[1]);
        const prefix = `${mcVersion}-`;
        const matching = all.filter((v) => v.startsWith(prefix));
        let recommended = null;
        try {
          const promos = await fetchJson('https://files.minecraftforge.net/net/minecraftforge/forge/promotions_slim.json', { attempts: 1, timeoutMs: 8000 });
          const rec = promos?.promos?.[`${mcVersion}-recommended`];
          if (rec) recommended = `${mcVersion}-${rec}`;
        } catch { /* optional hint */ }
        matching.sort((a, b) => compareVersions(b, a));
        result.forge.items = matching.map((coordinate, index) => ({
          id: coordinate,
          version: coordinate.slice(prefix.length),
          label: `${coordinate.slice(prefix.length)}${coordinate === recommended || (!recommended && index === 0) ? ' · 推荐' : ''}`,
          stable: !/(beta|alpha|pre)/i.test(coordinate),
        }));
      })().catch((e) => { result.forge.error = `Forge 版本列表获取失败：${cleanError(e)}`; }),
      (async () => {
        const seen = new Set();
        let sourceError = null;
        let mapped = null;
        // Maven metadata is the canonical NeoForge version list. ForgeCDN is
        // official, CreeperHost is a community mirror, and BMCLAPI's list is a
        // last-resort fallback (its CDN edges can be unreachable at times).
        const mavenBases = ['https://neoforged.forgecdn.net/releases', 'https://maven.creeperhost.net'];
        for (const base of mavenBases) {
          try {
            const legacy = mcVersion === '1.20.1';
            const groupPath = legacy ? 'forge' : 'neoforge';
            const text = await fetchText(`${base}/net/neoforged/${groupPath}/maven-metadata.xml`, { attempts: 2, timeoutMs: 20000 });
            const allVersions = Array.from(text.matchAll(/<version>([^<]+)<\/version>/g)).map((m) => m[1]);
            const prefix = legacy ? `${mcVersion}-` : `${mcVersion.split('.')[1]}.${mcVersion.split('.')[2] || '0'}.`;
            let matching = allVersions.filter((v) => v.startsWith(prefix));
            const stableOnly = matching.filter((v) => !/(alpha|beta|rc|pre|snapshot|\+)/i.test(v));
            if (stableOnly.length) matching = stableOnly;
            mapped = matching
              .filter((v) => !seen.has(v) && seen.add(v))
              .map((coordinate) => {
                const display = legacy ? coordinate.slice(mcVersion.length + 1) : coordinate;
                return { id: coordinate, version: display, raw: coordinate, label: display, stable: !/(alpha|beta|rc|pre|snapshot|\+)/i.test(coordinate) };
              });
            break;
          } catch (error) {
            sourceError = error;
          }
        }
        if (!mapped) {
          const list = await fetchJson(`${BMCLAPI}/neoforge/list/${encodeURIComponent(mcVersion)}`, { attempts: 2, timeoutMs: 20000 });
          mapped = (Array.isArray(list) ? list : [])
            .filter((e) => e && (e.version || e.rawVersion) && !seen.has(e.version || e.rawVersion) && seen.add(e.version || e.rawVersion))
            .map((e) => {
              const raw = e.rawVersion || e.version;
              const legacy = raw.startsWith(`${mcVersion}-`);
              const coordinate = legacy ? raw : e.version;
              const display = legacy ? raw.slice(mcVersion.length + 1) : e.version;
              return { id: coordinate, version: display, raw, label: display, stable: !/(alpha|beta|rc|pre|snapshot|\+)/i.test(coordinate) };
            });
        }
        mapped.sort((a, b) => compareVersions(b.version, a.version));
        mapped.forEach((item, index) => {
          if (index === 0 && !/ · /.test(item.label)) item.label += ' · 最新';
        });
        result.neoforge.items = mapped;
      })().catch((e) => { result.neoforge.error = `NeoForge 版本列表获取失败：${cleanError(e)}`; }),
    ];
    await Promise.all(tasks);
    this.loaderListCache.set(mcVersion, { at: Date.now(), data: result });
    return result;
  }

  // ---------- Instances ----------
  get instancesFile() {
    return path.join(this.gameDir, 'instances.json');
  }

  async readInstancesFile() {
    const data = await readJson(this.instancesFile, null);
    if (!data || !Array.isArray(data.instances)) return { schema: 1, activeId: null, instances: [] };
    return { schema: 1, activeId: data.activeId || null, instances: data.instances.filter((i) => i && i.id && i.versionId) };
  }

  mutateInstances(mutator) {
    const run = this.instanceChain.then(async () => {
      const current = await this.readInstancesFile();
      const draft = JSON.parse(JSON.stringify(current));
      const result = await mutator(draft);
      if (draft.activeId && !draft.instances.some((i) => i.id === draft.activeId)) draft.activeId = null;
      if (!draft.activeId && draft.instances.length) draft.activeId = draft.instances[0].id;
      await ensureDir(this.gameDir);
      await writeJsonAtomic(this.instancesFile, draft);
      return result;
    });
    this.instanceChain = run.catch(() => {});
    return run;
  }

  async getInstances() {
    await this.instanceChain;
    return this.readInstancesFile();
  }

  async addInstance(record, makeActive = true) {
    return this.mutateInstances((draft) => {
      let existing = draft.instances.find((i) => i.id === record.id);
      if (existing) {
        Object.assign(existing, record);
      } else {
        existing = { lastPlayedAt: null, playCount: 0, totalPlayMs: 0, createdAt: Date.now(), ...record };
        draft.instances.push(existing);
      }
      if (makeActive) draft.activeId = existing.id;
      return { ...existing };
    });
  }

  /**
   * Always register a new instance for a manual download. The first copy keeps
   * the clean id/name; repeated downloads of the same version/loader get a
   * numeric suffix while sharing the immutable version files.
   */
  async addInstanceCopy(record) {
    // Never reuse an old instance directory that was left behind after the
    // user removed an instance from the list ("remove" keeps files on disk).
    // Otherwise a fresh download could unexpectedly inherit old saves/configs.
    const existingDirs = new Set(await fsp.readdir(this.versionsDir).catch(() => []));
    return this.mutateInstances((draft) => {
      const baseId = record.id;
      const baseName = record.name;
      let id = baseId;
      let name = baseName;
      let copy = 1;
      if (draft.instances.some((i) => i.id === id)) {
        do {
          copy += 1;
          id = `${baseId}-${copy}`;
          name = `${baseName} (${copy})`;
        } while (draft.instances.some((i) => i.id === id) || existingDirs.has(id));
      }
      const item = { lastPlayedAt: null, playCount: 0, totalPlayMs: 0, createdAt: Date.now(), ...record, id, name };
      draft.instances.push(item);
      draft.activeId = id;
      return { ...item };
    });
  }

  async setActiveInstance(id) {
    return this.mutateInstances((draft) => {
      if (!draft.instances.some((i) => i.id === id)) throw new Error('游戏不存在');
      draft.activeId = id;
      return { ...draft.instances.find((i) => i.id === id) };
    });
  }

  async updateInstance(id, patch) {
    return this.mutateInstances((draft) => {
      const item = draft.instances.find((i) => i.id === id);
      if (!item) throw new Error('游戏不存在');
      if (typeof patch.name === 'string' && patch.name.trim()) item.name = patch.name.trim().slice(0, 60);
      return { ...item };
    });
  }

  async removeInstance(id) {
    return this.mutateInstances((draft) => {
      const item = draft.instances.find((i) => i.id === id);
      if (!item) throw new Error('游戏不存在');
      draft.instances = draft.instances.filter((i) => i.id !== id);
      return { ...item };
    });
  }

  async updateInstanceStats(id, patch) {
    return this.mutateInstances((draft) => {
      const item = draft.instances.find((i) => i.id === id);
      if (item) Object.assign(item, patch);
    }).catch(() => {});
  }

  instanceDir(instance) {
    return path.join(this.versionsDir, instance.id);
  }

  // ---------- Core file preparation ----------
  artifactItems(artifacts) {
    return artifacts.map((artifact) => ({
      urls: this.urlCandidates(artifact.url),
      dest: safeJoin(this.librariesDir, artifact.path),
      expected: {
        ...(artifact.sha1 ? { sha1: artifact.sha1 } : {}),
        ...(artifact.size !== undefined ? { size: artifact.size } : {}),
      },
    }));
  }

  async ensureAssets(resolved, ctx, resourcesDir) {
    const indexInfo = resolved.assetIndex;
    if (!indexInfo?.url) {
      ctx.progress(100, '无需额外资源');
      return { indexId: null };
    }
    ctx.progress(1, '下载资源索引…');
    const indexFile = safeJoin(this.assetsDir, 'indexes', `${indexInfo.id}.json`);
    await this.downloadAny(this.urlCandidates(indexInfo.url), indexFile, {
      expected: { sha1: indexInfo.sha1, size: indexInfo.size },
      attempts: 2,
    });
    const index = await readJson(indexFile, null);
    if (!index?.objects) throw new Error(`资源索引 ${indexInfo.id} 格式无效`);
    const objects = new Map();
    for (const [name, obj] of Object.entries(index.objects)) {
      if (!obj?.hash) continue;
      if (!objects.has(obj.hash)) objects.set(obj.hash, { hash: obj.hash, size: Number(obj.size) || 0 });
    }
    const items = Array.from(objects.values()).map((obj) => ({
      urls: this.urlCandidates(`https://resources.download.minecraft.net/${obj.hash.slice(0, 2)}/${obj.hash}`),
      dest: safeJoin(this.assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash),
      expected: { sha1: obj.hash, size: obj.size },
    }));
    await this.downloadItems(items, mapContext(ctx, 2, 86), `下载游戏资源（${items.length} 个文件）`);

    const needsVirtual = Boolean(index.virtual);
    const needsResources = Boolean(index.map_to_resources);
    if (needsVirtual || needsResources) {
      const relCtx = mapContext(ctx, 86, 100);
      const entries = Object.entries(index.objects);
      let done = 0;
      relCtx.progress(0, needsVirtual ? '整理旧版虚拟资源…' : '整理旧版资源目录…');
      await mapLimit(entries, 8, async ([name, obj]) => {
        if (!obj?.hash) return;
        const source = safeJoin(this.assetsDir, 'objects', obj.hash.slice(0, 2), obj.hash);
        if (needsVirtual) {
          const dest = safeJoin(this.assetsDir, 'virtual', indexInfo.id, name);
          await this.copyIfNeeded(source, dest);
        }
        if (needsResources && resourcesDir) {
          const dest = safeJoin(resourcesDir, 'resources', name);
          await this.copyIfNeeded(source, dest);
        }
        done += 1;
        relCtx.progress((done / entries.length) * 100, '整理旧版游戏资源…');
      });
    }
    ctx.progress(100, '资源文件已就绪');
    return { indexId: indexInfo.id, virtual: needsVirtual };
  }

  async copyIfNeeded(source, dest) {
    try {
      const [a, b] = await Promise.all([fsp.stat(source), fsp.stat(dest).catch(() => null)]);
      if (b && b.size === a.size) return;
      await ensureDir(path.dirname(dest));
      await fsp.copyFile(source, dest);
    } catch (error) {
      if (error.code !== 'ENOENT') throw error;
    }
  }

  async ensureLogging(resolved, ctx) {
    const file = resolved.logging?.client?.file;
    if (!file?.url || !file.id) {
      ctx.progress(100, '无需日志配置');
      return;
    }
    ctx.progress(5, '下载日志配置…');
    const dest = safeJoin(this.assetsDir, 'log_configs', sanitizeFileComponent(file.id, 'log4j.xml'));
    await this.downloadAny(this.urlCandidates(file.url), dest, {
      expected: { sha1: file.sha1, size: file.size },
      attempts: 2,
    });
    ctx.progress(100, '日志配置已就绪');
  }

  /**
   * Resolve and verify every file a version needs to launch.
   * Accepts a resolved chain and a context with 0..100 local progress.
   */
  async prepareFiles(resolved, ctx, options = {}) {
    const progress = ctx || { progress() {} };
    const resourcesDir = options.resourcesDir || path.join(this.versionsDir, resolved.id);
    progress.progress(1, '检查游戏核心…');
    if (resolved.clientVersionId && resolved.clientDownload?.url) {
      const dest = safeJoin(this.versionsDir, resolved.clientVersionId, `${resolved.clientVersionId}.jar`);
      const expected = { sha1: resolved.clientDownload.sha1, size: resolved.clientDownload.size };
      const clientCtx = mapContext(progress, 1, 6);
      clientCtx.progress(0, '检查游戏核心…');
      await this.downloadAny(this.urlCandidates(resolved.clientDownload.url), dest, {
        expected,
        attempts: 2,
        timeoutMs: 90000,
        onProgress: (received) => {
          if (expected.size) clientCtx.progress(Math.min(100, (received / expected.size) * 100), '下载游戏核心…');
        },
      });
      clientCtx.progress(100, '游戏核心已就绪');
    }
    const artifacts = resolveLibraryArtifacts(resolved.libraries, currentEnv());
    const downloadableArtifacts = artifacts.filter((artifact) => artifact.url);
    const generatedArtifacts = artifacts.filter((artifact) => !artifact.url);
    for (const artifact of generatedArtifacts) {
      const dest = safeJoin(this.librariesDir, artifact.path);
      if (!(await pathExists(dest))) {
        throw new Error(`缺少运行库文件：${artifact.path}。如果这是 Forge / NeoForge 游戏，请重新安装对应的加载器。`);
      }
    }
    await this.downloadItems(this.artifactItems(downloadableArtifacts), mapContext(progress, 6, 24), `下载运行库（${downloadableArtifacts.length} 项）`);
    await this.ensureAssets(resolved, mapContext(progress, 24, 95), resourcesDir);
    await this.ensureLogging(resolved, mapContext(progress, 95, 99));
    progress.progress(100, '文件检查完成');
    return artifacts;
  }

  async ensureVanillaCore(mcVersion, ctx) {
    ctx.progress(1, '获取 Minecraft 版本清单…');
    const manifest = await this.loadManifest();
    const entry = manifest.versions.find((v) => v.id === mcVersion);
    if (!entry) throw new Error(`在 Mojang 版本清单中找不到 ${mcVersion}`);
    ctx.progress(3, '读取版本信息…');
    await this.ensureVersionJson(entry);
    const versionFile = safeJoin(this.versionsDir, mcVersion, `${mcVersion}.json`);
    await ensureDir(path.dirname(versionFile));
    await fsp.copyFile(safeJoin(this.cacheDir, 'versions', `${mcVersion}.json`), versionFile);
    ctx.progress(5, '检查原版游戏文件…');
    const resolved = await resolveVersionChain(mcVersion, this.versionsDir);
    await this.prepareFiles(resolved, mapContext(ctx, 4, 100), { resourcesDir: path.join(this.versionsDir, mcVersion) });
    ctx.progress(100, '原版游戏文件已就绪');
    return resolved;
  }

  async installVanilla(mcVersion) {
    const cfgs = this.configStore.get();
    return this.tasks.run({
      type: 'version',
      key: `install:vanilla:${mcVersion}`,
      title: `安装 Minecraft ${mcVersion}`,
      subtitle: '准备下载…',
      doneText: '安装完成',
    }, async (ctx) => {
      await this.ensureVanillaCore(mcVersion, ctx).catch((error) => { throw new Error(`安装 Minecraft ${mcVersion} 失败：${cleanError(error)}`); });
      // Every install creates a fresh instance (with its own game directory).
      // Repeated downloads of the same Minecraft version are therefore allowed.
      const instance = await this.addInstanceCopy({
        id: mcVersion,
        name: `Minecraft ${mcVersion}`,
        mcVersion,
        loader: 'vanilla',
        loaderVersion: null,
        versionId: mcVersion,
        source: 'manual',
        icon: null,
      });
      return instance;
    });
  }

  async installLoader(mcVersion, loaderType, loaderId) {
    if (!LOADER_TYPES.includes(loaderType)) throw new Error('不支持的模组加载器');
    if (!loaderId) throw new Error('请选择加载器版本');
    const label = { fabric: 'Fabric', quilt: 'Quilt', forge: 'Forge', neoforge: 'NeoForge' }[loaderType];
    return this.tasks.run({
      type: 'loader',
      key: `install:${loaderType}:${mcVersion}:${loaderId}`,
      title: `安装 ${label} · ${mcVersion}`,
      subtitle: '准备安装…',
      doneText: '安装完成',
    }, async (ctx) => {
      try {
        if (loaderType === 'fabric' || loaderType === 'quilt') {
          return await this._installFabricLike(mcVersion, loaderType, loaderId, label, ctx);
        }
        return await this._installForgeLike(mcVersion, loaderType, loaderId, label, ctx);
      } catch (error) {
        throw new Error(`${label} ${loaderId} 安装失败：${cleanError(error)}`);
      }
    });
  }

  /**
   * Download / install the files for a loader without registering a separate
   * instance. Used by modpack installation, which registers its own instance.
   */
  async ensureLoaderFiles(mcVersion, loaderType, loaderId, label, ctx) {
    if (loaderType === 'fabric' || loaderType === 'quilt') {
      return this._installFabricLike(mcVersion, loaderType, loaderId, label, ctx, { register: false });
    }
    if (loaderType === 'forge' || loaderType === 'neoforge') {
      return this._installForgeLike(mcVersion, loaderType, loaderId, label, ctx, { register: false });
    }
    throw new Error('不支持的模组加载器');
  }

  async _installFabricLike(mcVersion, loaderType, loaderId, label, ctx, options = {}) {
    const vanillaCtx = mapContext(ctx, 0, 48);
    await this.ensureVanillaCore(mcVersion, vanillaCtx);
    const loaderCtx = mapContext(ctx, 48, 100);
    loaderCtx.progress(2, `获取 ${label} 安装档案…`);
    const profile = await this.fetchLoaderProfiles(mcVersion, loaderType, loaderId);
    if (!profile || profile.inheritsFrom !== mcVersion || !profile.id) throw new Error(`${label} 安装档案格式无效`);
    if (!/^[A-Za-z0-9._-]+$/.test(profile.id)) throw new Error('加载器生成的版本 ID 不安全');
    const profileFile = safeJoin(this.versionsDir, profile.id, `${profile.id}.json`);
    await writeJsonAtomic(profileFile, profile);
    const resolved = await resolveVersionChain(profile.id, this.versionsDir);
    await this.prepareFiles(resolved, mapContext(loaderCtx, 4, 98), { resourcesDir: path.join(this.versionsDir, profile.id) });
    let instance = {
      id: profile.id,
      name: `${mcVersion} · ${label} ${loaderId}`,
      mcVersion,
      loader: loaderType,
      loaderVersion: loaderId,
      versionId: profile.id,
      source: 'manual',
      icon: null,
    };
    if (options.register !== false) instance = await this.addInstanceCopy(instance);
    loaderCtx.progress(100, `${label} 安装完成`);
    return instance;
  }

  loaderInstallerUrl(mcVersion, loaderType, loaderId) {
    if (loaderType === 'neoforge') {
      const info = normalizeNeoForgeCoordinates(mcVersion, loaderId);
      return `${BMCLAPI}/maven/${info.group}/${info.full}/${info.file}`;
    }
    const coordinate = loaderId.startsWith(`${mcVersion}-`) ? loaderId : `${mcVersion}-${loaderId}`;
    return `${FORGE_MAVEN}/net/minecraftforge/forge/${coordinate}/forge-${coordinate}-installer.jar`;
  }

  neoforgeUrlsFor(url) {
    try {
      const u = new URL(url);
      if (u.hostname !== 'maven.neoforged.net') return this.urlCandidates(url);
      const pathname = u.pathname.replace(/^\/releases(?=\/)/, '').replace(/^\/+/, '');
      return Array.from(new Set([
        `https://neoforged.forgecdn.net/releases/${pathname}`,
        `https://maven.creeperhost.net/${pathname}`,
        `${BMCLAPI}/maven/${pathname}`,
        url,
      ]));
    } catch {
      return [url];
    }
  }

  loaderInstallerUrls(mcVersion, loaderType, loaderId) {
    if (loaderType === 'neoforge') {
      const info = normalizeNeoForgeCoordinates(mcVersion, loaderId);
      return this.neoforgeUrlsFor(`https://maven.neoforged.net/releases/${info.group}/${info.full}/${info.file}`);
    }
    return this.urlCandidates(this.loaderInstallerUrl(mcVersion, loaderType, loaderId));
  }

  async _ensureLauncherProfiles() {
    const file = path.join(this.gameDir, 'launcher_profiles.json');
    let existing = null;
    try { existing = JSON.parse(await fsp.readFile(file, 'utf8')); } catch { existing = null; }
    if (!existing || typeof existing !== 'object') {
      await writeJsonAtomic(file, { profiles: {}, selectedProfile: '', clientToken: '', launcherVersion: { name: 'Starisle', format: 21 } });
    }
  }

  async runInstallerProcess(javaPath, args, cwd, ctx, timeoutMs = 12 * 60 * 1000) {
    return new Promise((resolve, reject) => {
      let output = '';
      let settled = false;
      const child = spawn(javaPath, args, { cwd, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
      const timer = setTimeout(() => {
        if (settled) return;
        settled = true;
        try { child.kill(); } catch { /* ignore */ }
        reject(new Error('加载器安装器运行超时'));
      }, timeoutMs);
      const onData = (chunk) => {
        output += chunk.toString();
        if (output.length > 65536) output = output.slice(-65536);
        const lines = output.split(/\r?\n/).filter((l) => l.trim());
        if (lines.length) ctx?.detail?.(lines[lines.length - 1].slice(0, 240));
      };
      child.stdout.on('data', onData);
      child.stderr.on('data', onData);
      child.on('error', (error) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        reject(new Error(`无法启动加载器安装器：${cleanError(error)}`));
      });
      child.on('close', (code) => {
        if (settled) return;
        settled = true;
        clearTimeout(timer);
        if (code === 0) return resolve(output);
        const tail = output.split(/\r?\n/).filter((l) => l.trim()).slice(-8).join(' | ');
        reject(new Error(`加载器安装器退出代码 ${code}${tail ? `：${tail}` : ''}`));
      });
    });
  }

  async _installForgeLike(mcVersion, loaderType, loaderId, label, ctx, options = {}) {
    const vanillaCtx = mapContext(ctx, 0, 36);
    const resolvedVanilla = await this.ensureVanillaCore(mcVersion, vanillaCtx);
    const loaderCtx = mapContext(ctx, 36, 100);
    loaderCtx.progress(1, '下载加载器安装器…');
    const installerUrls = this.loaderInstallerUrls(mcVersion, loaderType, loaderId);
    const installerName = sanitizeFileComponent(installerUrls[0].split('/').pop());
    const installerFile = safeJoin(this.cacheDir, 'loaders', installerName);
    await this.downloadAny(installerUrls, installerFile, { attempts: 2, timeoutMs: 60000 });
    let zip;
    let versionJson;
    let installProfile;
    try {
      zip = new AdmZip(installerFile);
      const vEntry = zip.getEntry('version.json');
      const pEntry = zip.getEntry('install_profile.json');
      installProfile = pEntry ? JSON.parse(pEntry.getData().toString('utf8')) : {};
      versionJson = vEntry ? JSON.parse(vEntry.getData().toString('utf8')) : installProfile.versionInfo;
      if (!versionJson?.id) throw new Error('安装器缺少 version.json');
    } catch (error) {
      throw new Error(`无法读取加载器安装器：${cleanError(error)}`);
    }
    const versionId = String(versionJson.id);
    if (!/^[A-Za-z0-9._-]+$/.test(versionId)) throw new Error('加载器版本 ID 不安全');
    loaderCtx.progress(8, '下载加载器依赖库…');
    const profileLibs = Array.isArray(installProfile.libraries) ? installProfile.libraries : [];
    const mergedLibs = [...profileLibs, ...(Array.isArray(versionJson.libraries) ? versionJson.libraries : [])];
    const prefetchItems = [];
    const seenDest = new Set();
    let maxLibIndex = 0;
    for (const lib of mergedLibs) {
      const artifact = lib?.downloads?.artifact;
      if (!artifact?.path) continue;
      const dest = safeJoin(this.librariesDir, artifact.path);
      if (seenDest.has(dest)) continue;
      seenDest.add(dest);
      // Empty URL = produced by the installer's own processors, not downloadable.
      if (artifact.url === '') continue;
      let url = artifact.url;
      if (url == null && lib.name) {
        try {
          const coord = parseMavenCoordinate(lib.name);
          url = mavenUrlFor(lib, artifact.path || mavenArtifactPath(coord));
        } catch { url = ''; }
      }
      if (!url) continue;
      const urls = loaderType === 'neoforge' ? this.neoforgeUrlsFor(url) : this.urlCandidates(url);
      prefetchItems.push({ urls, dest, expected: { ...(artifact.sha1 ? { sha1: artifact.sha1 } : {}), ...(artifact.size != null ? { size: Number(artifact.size) } : {}) } });
    }
    await this.downloadItems(prefetchItems, mapContext(loaderCtx, 10, 38), `下载加载器依赖库（${prefetchItems.length} 项）`);
    await this._ensureLauncherProfiles();

    const requiredJava = versionJson.javaVersion?.majorVersion || resolvedVanilla.javaVersion?.majorVersion || (mcVersion.startsWith('1.17') || mcVersion.startsWith('1.18') || mcVersion.startsWith('1.19') ? 17 : /^1\.(20\.(5|6)|21|22|23|24|25|26)/.test(mcVersion) ? 21 : 8);
    loaderCtx.progress(40, `准备 Java ${requiredJava}…`);
    const javaInfo = await this.java.ensureJava(requiredJava, mapContext(loaderCtx, 40, 52), {
      component: versionJson.javaVersion?.component || resolvedVanilla.javaVersion?.component,
    });
    loaderCtx.progress(54, '运行加载器安装器（解包与修补可能需要几分钟）…');
    const startedAt = Date.now();
    await this.runInstallerProcess(javaInfo.path, ['-Djava.awt.headless=true', '-jar', installerFile, '--installClient', this.gameDir], this.gameDir, mapContext(loaderCtx, 54, 93));
    loaderCtx.progress(95, '验证加载器安装结果…');
    let installedFile = safeJoin(this.versionsDir, versionId, `${versionId}.json`);
    if (!(await pathExists(installedFile))) {
      // Some legacy installers pick a slightly different version id. Find the
      // freshly written inheriting profile as a fallback.
      let found = null;
      try {
        const entries = await fsp.readdir(this.versionsDir, { withFileTypes: true });
        for (const entry of entries) {
          if (!entry.isDirectory()) continue;
          const jsonFile = path.join(this.versionsDir, entry.name, `${entry.name}.json`);
          const stat = await fsp.stat(jsonFile).catch(() => null);
          if (!stat || stat.mtimeMs < startedAt - 3000) continue;
          const j = await readJson(jsonFile, null);
          if (j?.inheritsFrom === mcVersion && String(j.id).toLowerCase().includes(loaderType)) {
            found = j.id;
            break;
          }
        }
      } catch { /* ignore */ }
      if (!found) throw new Error(`安装器已结束，但没有找到版本文件 versions/${versionId}/${versionId}.json`);
      installedFile = safeJoin(this.versionsDir, found, `${found}.json`);
    }
    const actualId = path.basename(path.dirname(installedFile));
    const installedJson = await readJson(installedFile, null);
    if (!installedJson?.mainClass) throw new Error('加载器安装结果不完整');
    // Make the freshly installed profile readable and launchable. The official
    // installer already downloaded/repaired most libraries; prepareFiles fills
    // in anything else, including assets.
    loaderCtx.progress(96, '校验加载器运行文件…');
    try {
      const resolved = await resolveVersionChain(actualId, this.versionsDir);
      await this.prepareFiles(resolved, mapContext(loaderCtx, 96, 100), { resourcesDir: path.join(this.versionsDir, actualId) });
    } catch (error) {
      throw new Error(`加载器安装后校验失败：${cleanError(error)}`);
    }
    const displayVersion = loaderType === 'forge'
      ? (loaderId.startsWith(`${mcVersion}-`) ? loaderId.slice(mcVersion.length + 1) : loaderId)
      : loaderId.replace(`${mcVersion}-`, '');
    let instance = {
      id: actualId,
      name: `${mcVersion} · ${label} ${displayVersion}`,
      mcVersion,
      loader: loaderType,
      loaderVersion: displayVersion,
      versionId: actualId,
      source: 'manual',
      icon: null,
    };
    if (options.register !== false) instance = await this.addInstanceCopy(instance);
    loaderCtx.progress(100, `${label} 安装完成`);
    return instance;
  }

  // ---------- Native extraction and launch ----------
  async extractNatives(artifacts, nativesDir) {
    await ensureDir(nativesDir);
    for (const sub of ['java', 'jna', 'lwjgl', 'netty']) {
      await ensureDir(path.join(nativesDir, sub));
    }
    for (const artifact of artifacts) {
      if (!artifact.extract) continue;
      const jarFile = safeJoin(this.librariesDir, artifact.path);
      if (!(await pathExists(jarFile))) continue;
      let zip;
      try { zip = new AdmZip(jarFile); } catch { continue; }
      for (const entry of zip.getEntries()) {
        if (entry.isDirectory) continue;
        const entryName = entry.entryName.replace(/\\/g, '/');
        if (artifact.extract.exclude?.some((prefix) => entryName.startsWith(prefix))) continue;
        if (entryName.startsWith('META-INF/')) continue;
        let dest;
        try { dest = safeJoin(nativesDir, entryName); } catch { continue; }
        await ensureDir(path.dirname(dest));
        await fsp.writeFile(dest, entry.getData());
      }
    }
  }

  async resolveVersionForInstance(instance) {
    const resolved = await resolveVersionChain(instance.versionId, this.versionsDir);
    return resolved;
  }

  async launch(instanceId) {
    if (this.running) throw new Error('已有一个 Minecraft 进程正在运行，请先关闭它');
    const data = await this.getInstances();
    const instance = data.instances.find((i) => i.id === instanceId);
    if (!instance) throw new Error('找不到要启动的游戏');
    const account = this.auth.activeAccount();
    if (!account) throw new Error('请先登录：可以在左下角添加离线账户或微软正版账户');
    const taskPromise = this.tasks.run({
      type: 'launch',
      key: `launch:${instanceId}`,
      title: `启动 ${instance.name}`,
      subtitle: '准备启动…',
      doneText: '游戏已启动',
    }, async (ctx) => {
      try {
        ctx.progress(1, '读取版本信息…');
        const resolved = await this.resolveVersionForInstance(instance);
        const settings = this.configStore.get();
        if (!(await pathExists(safeJoin(this.versionsDir, instance.id)))) await ensureDir(safeJoin(this.versionsDir, instance.id));
        const requiredJava = resolved.javaVersion?.majorVersion || 8;
        ctx.progress(2, `准备 Java ${requiredJava}…`);
        const javaInfo = await this.java.ensureJava(requiredJava, mapContext(ctx, 2, 14), {
          component: resolved.javaVersion?.component,
        });
        ctx.setTitle?.(`启动 ${instance.name}`, '检查并补齐游戏文件…');
        await this.prepareFiles(resolved, mapContext(ctx, 14, 86), { resourcesDir: this.instanceDir(instance) });
        const nativeCtx = mapContext(ctx, 86, 95);
        nativeCtx.progress(5, '解压本地运行库…');
        const env = currentEnv();
        const artifacts = resolveLibraryArtifacts(resolved.libraries, env);
        const nativesDir = path.join(this.gameDir, 'natives', sanitizeFileComponent(instance.id));
        await this.extractNatives(artifacts, nativesDir);
        nativeCtx.progress(100, '本地运行库已就绪');
        ctx.progress(96, '获取登录凭据…');
        const auth = await this.auth.getLaunchAuth(account);
        const assetIndex = await readJson(safeJoin(this.assetsDir, 'indexes', `${resolved.assetIndex?.id}.json`), {});
        const assetVirtualDir = assetIndex.virtual ? path.join(this.assetsDir, 'virtual', resolved.assetIndex.id) : undefined;
        ctx.progress(98, '组装启动参数…');
        const { args, instanceDir } = buildLaunchArgs({
          resolved,
          instance,
          auth,
          settings,
          gameDir: this.gameDir,
          librariesDir: this.librariesDir,
          nativesDir,
          assetVirtualDir,
        });
        await ensureDir(instanceDir);
        await ensureDir(path.join(this.gameDir, 'logs'));
        const logFile = path.join(this.gameDir, 'logs', 'latest.log');
        await fsp.writeFile(logFile, '', 'utf8');
        ctx.progress(100, '正在创建游戏进程…');
        const child = spawn(javaInfo.path, args, { cwd: instanceDir, windowsHide: true, stdio: ['ignore', 'pipe', 'pipe'] });
        const startedAt = Date.now();
        const state = { status: 'launching', instanceId: instance.id, instanceName: instance.name, startedAt, pid: child.pid || null, progress: 100, message: '正在创建游戏进程…' };
        this.running = { child, instance, startedAt, logFile, stopRequested: false, logChain: Promise.resolve() };
        this.gameLogs = [];
        this._setGameState(state);
        const logBuffers = { stdout: '', stderr: '' };
        const xmlMode = { stdout: false, stderr: false };
        const xmlLines = { stdout: [], stderr: [] };
        const commitLog = (text, stream, time = Date.now()) => {
          const record = { time, stream, text };
          this.gameLogs.push(record);
          if (this.gameLogs.length > 2000) this.gameLogs.splice(0, this.gameLogs.length - 2000);
          this.emit('game:log', record);
          const running = this.running;
          if (running?.logFile) {
            running.logChain = running.logChain.then(() => fsp.appendFile(running.logFile, `[${new Date(record.time).toISOString()}] [${stream}] ${text}\n`)).catch(() => {});
          }
        };
        const flushXmlEvent = (stream) => {
          if (!xmlLines[stream].length) return;
          const raw = xmlLines[stream].join('\n');
          xmlLines[stream] = [];
          const parsed = stream === 'stdout' ? parseLog4jXmlEvent(raw) : null;
          if (parsed) commitLog(parsed.text, 'stdout', parsed.time);
          else commitLog(raw, stream);
        };
        const processLogLine = (stream, line) => {
          if (xmlMode[stream]) {
            xmlLines[stream].push(line);
            if (line.includes('</log4j:Event>')) flushXmlEvent(stream);
            return;
          }
          if (stream === 'stdout' && line.trimStart().startsWith('<log4j:Event')) {
            xmlMode[stream] = true;
            xmlLines[stream] = [line];
            if (line.includes('</log4j:Event>')) flushXmlEvent(stream);
            return;
          }
          commitLog(line, stream);
        };
        const appendLog = (stream, chunk) => {
          logBuffers[stream] += chunk.toString();
          const lines = logBuffers[stream].split(/\r?\n/);
          logBuffers[stream] = lines.pop() ?? '';
          for (const raw of lines) {
            const line = raw.replace(/\r$/, '');
            if (line) processLogLine(stream, line);
          }
        };
        const flushLogBuffers = () => {
          for (const stream of ['stdout', 'stderr']) {
            if (logBuffers[stream]) processLogLine(stream, logBuffers[stream]);
            logBuffers[stream] = '';
            flushXmlEvent(stream);
            xmlMode[stream] = false;
          }
        };
        child.stdout?.on('data', (chunk) => appendLog('stdout', chunk));
        child.stderr?.on('data', (chunk) => appendLog('stderr', chunk));
        child.once('spawn', () => {
          if (this.running?.child !== child) return;
          this._setGameState({ ...state, status: 'running', pid: child.pid || state.pid, message: '游戏正在运行' });
          this.updateInstanceStats(instance.id, { lastPlayedAt: startedAt, playCount: (Number(instance.playCount) || 0) + 1 }).catch(() => {});
        });
        child.once('error', (error) => {
          if (this.running?.child === child) this.running = null;
          this._setGameState({ ...state, status: 'error', message: `无法启动游戏：${cleanError(error)}`, error: cleanError(error) });
          this.emit('toast', { type: 'error', title: '启动失败', message: `无法启动 ${instance.name}：${cleanError(error)}` });
        });
        child.once('exit', (code, signal) => {
          flushLogBuffers();
          const current = this.running;
          if (current?.child === child) {
            const durationMs = Date.now() - current.startedAt;
            current.logChain.finally(() => this.updateInstanceStats(instance.id, { totalPlayMs: (Number(instance.totalPlayMs) || 0) + durationMs })).catch(() => {});
            this.running = null;
            this._setGameState({ status: 'exited', instanceId: instance.id, instanceName: instance.name, code, signal, normal: code === 0, stoppedByUser: current.stopRequested, durationMs, message: code === 0 ? '游戏已退出' : `游戏进程已结束（退出代码 ${code}）` });
          }
        });
        return { pid: child.pid || null, instanceId: instance.id };
      } catch (error) {
        const message = cleanError(error);
        this._setGameState({ status: 'error', instanceId: instance.id, instanceName: instance.name, message, error: message });
        throw error;
      }
    });
    return taskPromise;
  }

  _setGameState(next) {
    this.gameState = { ...this.gameState, ...next };
    this.emit('game:state', { ...this.gameState });
  }

  async stopGame() {
    if (!this.running) return false;
    this.running.stopRequested = true;
    try { this.running.child.kill(); } catch { /* ignore */ }
    return true;
  }

  getGameInfo() {
    return { state: { ...this.gameState }, logs: this.gameLogs.slice(-600), running: Boolean(this.running) };
  }
}

module.exports = {
  MinecraftManager,
  evaluateRules,
  evaluateArguments,
  resolveLibraryArtifacts,
  resolveVersionChain,
  parseMavenCoordinate,
  mavenArtifactPath,
  buildLaunchArgs,
  mirrorUrl,
  normalizeNeoForgeCoordinates,
  mapContext,
  compareVersions,
  parseLog4jXmlEvent,
  nativeClassifierMatchesArch,
  modrinthCdnCandidates,
  OFFICIAL_MANIFEST,
  BMCLAPI,
};
