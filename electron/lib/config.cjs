'use strict';

const fs = require('node:fs');
const path = require('node:path');
const os = require('node:os');
const { readJson, writeJsonAtomic, totalMemoryMb } = require('./util.cjs');

const ACCENTS = ['sakura', 'aqua', 'violet', 'sunset'];
const THEMES = ['dark', 'light'];
const DOWNLOAD_SOURCES = ['auto', 'official', 'mirror'];

function clone(value) {
  return value == null ? value : JSON.parse(JSON.stringify(value));
}

function defaultMaxMemory() {
  const total = totalMemoryMb();
  const quarter = Math.round(total / 4 / 512) * 512;
  return Math.max(1024, Math.min(4096, quarter));
}

function createDefaults() {
  return {
    schema: 2,
    gameDir: path.join(os.homedir(), '.starisle'),
    javaMode: 'auto',
    javaPath: '',
    minMemoryMb: 512,
    maxMemoryMb: defaultMaxMemory(),
    width: 1280,
    height: 720,
    fullscreen: false,
    jvmArgs: '',
    gameArgs: '',
    autoDownloadJava: true,
    downloadConcurrency: 16,
    downloadSource: 'auto',
    accent: 'sakura',
    theme: 'dark',
    reduceMotion: false,
    showSnapshots: true,
    homeShowHero: true,
    homeShowGames: true,
    homeShowExplore: true,
    homeShowCustom: true,
    autoUpdateCheck: true,
    activeInstanceId: null,
    activeAccountId: null,
    accounts: [],
  };
}

const STRING_FIELDS = {
  gameDir: 1024,
  javaMode: 16,
  javaPath: 1024,
  jvmArgs: 3000,
  gameArgs: 3000,
  accent: 16,
  theme: 16,
  downloadSource: 16,
  activeInstanceId: 160,
  activeAccountId: 160,
};

const BOOLEAN_FIELDS = new Set(['fullscreen', 'autoDownloadJava', 'reduceMotion', 'showSnapshots', 'homeShowHero', 'homeShowGames', 'homeShowExplore', 'homeShowCustom', 'autoUpdateCheck']);
const NUMBER_FIELDS = {
  minMemoryMb: [256, 131072],
  maxMemoryMb: [512, 262144],
  width: [320, 7680],
  height: [240, 4320],
  downloadConcurrency: [1, 32],
};

class ConfigError extends Error {}

function validatePatch(patch, current) {
  if (!patch || typeof patch !== 'object' || Array.isArray(patch)) throw new ConfigError('设置数据格式无效');
  const next = clone(current);
  for (const [key, raw] of Object.entries(patch)) {
    if (key === 'accounts' || key === 'schema') throw new ConfigError(`设置项 ${key} 不可直接修改`);
    if (BOOLEAN_FIELDS.has(key)) {
      if (typeof raw !== 'boolean') throw new ConfigError(`${key} 必须是布尔值`);
      next[key] = raw;
      continue;
    }
    if (Object.prototype.hasOwnProperty.call(NUMBER_FIELDS, key)) {
      const value = Number(raw);
      const [min, max] = NUMBER_FIELDS[key];
      if (!Number.isInteger(value) || value < min || value > max) {
        throw new ConfigError(`${key} 必须在 ${min} 到 ${max} 之间`);
      }
      next[key] = value;
      continue;
    }
    if (STRING_FIELDS[key] !== undefined) {
      if (raw == null) raw = '';
      if (typeof raw !== 'string') throw new ConfigError(`${key} 必须是文本`);
      if (raw.length > STRING_FIELDS[key]) throw new ConfigError(`${key} 内容过长`);
      next[key] = key === 'gameDir' || key === 'javaPath' ? raw.trim() : raw.trim();
      continue;
    }
    throw new ConfigError(`未知设置项：${key}`);
  }
  if (next.gameDir && !path.isAbsolute(next.gameDir)) throw new ConfigError('游戏目录必须是绝对路径');
  if (next.minMemoryMb > next.maxMemoryMb) throw new ConfigError('最小内存不能大于最大内存');
  if (!ACCENTS.includes(next.accent)) throw new ConfigError('无效的强调色');
  if (!THEMES.includes(next.theme)) throw new ConfigError('无效的主题模式');
  if (!DOWNLOAD_SOURCES.includes(next.downloadSource)) throw new ConfigError('无效的下载源');
  if (!['auto', 'manual'].includes(next.javaMode)) throw new ConfigError('无效的 Java 运行时模式');
  return next;
}

class ConfigStore {
  constructor(file, options = {}) {
    this.file = file;
    this.defaultsFactory = options.defaultsFactory || createDefaults;
    this.totalMemoryMb = options.totalMemoryMb || totalMemoryMb;
    this.data = null;
    this.writeChain = Promise.resolve();
  }

  async load() {
    const defaults = this.defaultsFactory();
    const disk = await readJson(this.file, null);
    const legacy = !disk || !Number.isFinite(disk.schema) || disk.schema < 2;
    this.data = { ...defaults, ...(disk && typeof disk === 'object' ? disk : {}) };
    if (!Array.isArray(this.data.accounts)) this.data.accounts = [];
    if (!this.data.gameDir) this.data.gameDir = defaults.gameDir;
    if (!ACCENTS.includes(this.data.accent)) this.data.accent = 'sakura';
    if (legacy) {
      // Schema 2: default look becomes the sakura theme and the default download
      // concurrency doubles to 16 for faster asset downloads. Preserve choices
      // that are clearly not the old defaults.
      if (this.data.accent === 'aqua') this.data.accent = 'sakura';
      if (!disk || disk.downloadConcurrency == null || Number(disk.downloadConcurrency) <= 8) this.data.downloadConcurrency = 16;
    }
    this.data.schema = 2;
    if (!THEMES.includes(this.data.theme)) this.data.theme = 'dark';
    if (!DOWNLOAD_SOURCES.includes(this.data.downloadSource)) this.data.downloadSource = 'auto';
    if (!Number.isFinite(this.data.maxMemoryMb)) this.data.maxMemoryMb = defaults.maxMemoryMb;
    // Older versions stored a user-supplied Azure Client ID here. Microsoft
    // sign-in is now always built-in, so drop that stale override on load.
    if (Object.prototype.hasOwnProperty.call(this.data, 'msClientId')) delete this.data.msClientId;
    await this.persist();
    return this;
  }

  get() {
    if (!this.data) throw new Error('配置尚未加载');
    return clone(this.data);
  }

  async mutate(mutator) {
    if (!this.data) throw new Error('配置尚未加载');
    const draft = clone(this.data);
    const result = await mutator(draft);
    this.data = draft;
    await this.persist();
    return result;
  }

  async update(patch) {
    const next = validatePatch(patch, this.data);
    await this.mutate((draft) => {
      for (const key of Object.keys(draft)) {
        if (key !== 'accounts') draft[key] = next[key];
      }
    });
    return this.get();
  }

  persist() {
    this.writeChain = this.writeChain.then(() => writeJsonAtomic(this.file, this.data)).catch((err) => {
      // Keep the chain alive so a single failed write does not poison later saves.
      throw err;
    });
    return this.writeChain;
  }
}

module.exports = { ConfigStore, ConfigError, createDefaults, validatePatch, ACCENTS, DOWNLOAD_SOURCES };
