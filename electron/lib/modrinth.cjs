'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const AdmZip = require('adm-zip');
const {
  ensureDir,
  pathExists,
  readJson,
  writeJsonAtomic,
  safeJoin,
  cleanError,
  sanitizeFileComponent,
  sleep,
} = require('./util.cjs');
const { fetchJson } = require('./http.cjs');
const { mapContext } = require('./minecraft.cjs');

const MODRINTH_API = 'https://api.modrinth.com/v2';
const MODRINTH_SORTS = new Set(['relevance', 'downloads', 'follows', 'newest', 'updated']);
const LOADERS = new Set(['fabric', 'quilt', 'forge', 'neoforge']);

class ModrinthError extends Error {}

function normalizeSearchHit(hit) {
  return {
    id: hit.project_id || hit.id,
    slug: hit.slug,
    title: hit.title,
    description: hit.description || '',
    author: hit.author || '',
    iconUrl: hit.icon_url || null,
    downloads: Number(hit.downloads) || 0,
    follows: Number(hit.follows) || 0,
    categories: Array.isArray(hit.categories) ? hit.categories : [],
    versions: Array.isArray(hit.versions) ? hit.versions : [],
    projectType: hit.project_type || '',
    datePublished: hit.date_published || null,
    latestVersion: hit.latest_version || null,
    gallery: Array.isArray(hit.gallery) ? hit.gallery.map((g) => g.url || g).filter(Boolean) : [],
  };
}

function normalizeProject(project) {
  return {
    id: project.id,
    slug: project.slug,
    title: project.title,
    description: project.description || '',
    body: project.body || '',
    iconUrl: project.icon_url || null,
    categories: Array.isArray(project.categories) ? project.categories : [],
    downloads: Number(project.downloads) || 0,
    follows: Number(project.followers ?? project.follows) || 0,
    projectType: project.project_type || '',
    sourceUrl: project.source_url || null,
    issuesUrl: project.issues_url || null,
    wikiUrl: project.wiki_url || null,
    discordUrl: project.discord_url || null,
    gameVersions: Array.isArray(project.game_versions) ? project.game_versions : [],
    loaders: Array.isArray(project.loaders) ? project.loaders : [],
    published: project.published || null,
    updated: project.updated || null,
    gallery: Array.isArray(project.gallery)
      ? project.gallery.map((g) => ({ url: g.url, featured: Boolean(g.featured), title: g.title || '', description: g.description || '' })).filter((g) => g.url)
      : [],
    license: project.license ? { id: project.license.id, name: project.license.name, url: project.license.url || null } : null,
  };
}

function normalizeVersion(version) {
  return {
    id: version.id,
    projectId: version.project_id,
    name: version.name || version.version_number || version.id,
    versionNumber: version.version_number || version.name || version.id,
    versionType: version.version_type || 'release',
    datePublished: version.date_published || null,
    downloads: Number(version.downloads) || 0,
    gameVersions: Array.isArray(version.game_versions) ? version.game_versions : [],
    loaders: Array.isArray(version.loaders) ? version.loaders : [],
    files: (Array.isArray(version.files) ? version.files : []).map((f) => ({
      filename: f.filename,
      url: f.url,
      primary: Boolean(f.primary),
      size: Number(f.size) || 0,
      hashes: f.hashes || {},
    })).filter((f) => f.url && f.filename),
    dependencies: (Array.isArray(version.dependencies) ? version.dependencies : []).map((d) => ({
      versionId: d.version_id || null,
      projectId: d.project_id || null,
      dependencyType: d.dependency_type || 'required',
    })),
  };
}

function primaryFile(version) {
  return version.files.find((f) => f.primary) || version.files[0] || null;
}

function expectedFromFile(file) {
  const expected = {};
  if (file.hashes?.sha512) expected.sha512 = file.hashes.sha512;
  if (file.hashes?.sha1) expected.sha1 = file.hashes.sha1;
  if (file.size) expected.size = file.size;
  else if (file.hashes?.sha256) expected.sha256 = file.hashes.sha256;
  return expected;
}

/**
 * A mods folder must never contain two versions of the same mod project: Fabric
 * and Forge both fail hard on duplicate mod ids. Return installed files that
 * should be removed before `planned` ({filename, version:{projectId}}) is written.
 */
function staleModFilenames(existingMods, planned) {
  const plannedNames = new Set(planned.map((item) => item.filename));
  const stale = [];
  for (const existing of existingMods) {
    const conflicts = planned.some((item) => (
      (item.version?.projectId && existing.projectId === item.version.projectId)
      || existing.baseFilename === item.filename
    ));
    if (!conflicts) continue;
    // Same filename already enabled will simply be hash-checked/overwritten by
    // the downloader. Everything else (old project version, disabled twin) goes.
    if (plannedNames.has(existing.baseFilename) && existing.enabled) continue;
    stale.push(existing.filename);
  }
  return Array.from(new Set(stale));
}

class ModrinthService {
  constructor({ configStore, minecraft, tasks, emit }) {
    this.configStore = configStore;
    this.minecraft = minecraft;
    this.tasks = tasks;
    this.emit = emit || (() => {});
    this.metaChain = Promise.resolve();
  }

  async api(endpoint, options = {}) {
    try {
      return await fetchJson(`${MODRINTH_API}${endpoint}`, { attempts: options.attempts || 3, timeoutMs: options.timeoutMs || 30000 });
    } catch (error) {
      throw new ModrinthError(`Modrinth 服务请求失败：${cleanError(error)}`);
    }
  }

  async search(options = {}) {
    const projectType = options.projectType === 'modpack' ? 'modpack' : 'mod';
    const query = String(options.query || '').trim().slice(0, 100);
    const gameVersion = String(options.gameVersion || '').trim();
    const loader = String(options.loader || '').trim().toLowerCase();
    const sort = MODRINTH_SORTS.has(options.sort) ? options.sort : (query ? 'relevance' : 'downloads');
    const limit = Math.max(1, Math.min(30, Number(options.limit) || 15));
    const offset = Math.max(0, Number(options.offset) || 0);
    const facets = [[`project_type:${projectType}`]];
    if (gameVersion) facets.push([`versions:${gameVersion}`]);
    if (loader && (projectType === 'modpack' || LOADERS.has(loader))) facets.push([`categories:${loader}`]);
    const params = new URLSearchParams({
      query,
      facets: JSON.stringify(facets),
      index: sort,
      limit: String(limit),
      offset: String(offset),
    });
    const data = await this.api(`/search?${params.toString()}`);
    return {
      hits: (Array.isArray(data.hits) ? data.hits : []).map(normalizeSearchHit),
      offset: Number(data.offset) || 0,
      limit: Number(data.limit) || limit,
      totalHits: Number(data.total_hits) || 0,
    };
  }

  async getProject(id) {
    const project = await this.api(`/project/${encodeURIComponent(id)}`);
    if (!project?.id) throw new ModrinthError('找不到这个 Modrinth 项目');
    return normalizeProject(project);
  }

  async getVersion(id) {
    const version = await this.api(`/version/${encodeURIComponent(id)}`);
    if (!version?.id) throw new ModrinthError('找不到这个 Modrinth 版本');
    return normalizeVersion(version);
  }

  /** Return versions newest first, optionally filtered for an instance. */
  async getVersions(projectId, filters = {}) {
    const list = await this.api(`/project/${encodeURIComponent(projectId)}/version`);
    const gameVersion = filters.gameVersion || '';
    const loader = filters.loader || '';
    const versions = (Array.isArray(list) ? list : []).map(normalizeVersion).filter((v) => {
      if (gameVersion && !v.gameVersions.includes(gameVersion)) return false;
      if (loader && !v.loaders.includes(loader)) return false;
      return true;
    });
    versions.sort((a, b) => String(b.datePublished || '').localeCompare(String(a.datePublished || '')));
    return versions;
  }

  async _instance(instanceId) {
    const data = await this.minecraft.getInstances();
    const instance = data.instances.find((i) => i.id === instanceId);
    if (!instance) throw new ModrinthError('目标游戏不存在，请重新选择一个游戏');
    return instance;
  }

  // ---------- Mod installation ----------
  async installMod(projectId, instanceId, requestedVersionId = null) {
    const instance = await this._instance(instanceId);
    if (instance.loader === 'vanilla') throw new ModrinthError('原版游戏不能安装模组，请先创建一个 Fabric、Forge、NeoForge 或 Quilt 游戏');
    const project = await this.getProject(projectId);
    let rootVersion;
    if (requestedVersionId) {
      rootVersion = await this.getVersion(requestedVersionId);
      if (rootVersion.projectId !== project.id) throw new ModrinthError('所选版本不属于这个模组');
      this._assertCompatible(rootVersion, instance, project.title);
    } else {
      const versions = await this.getVersions(project.id, { gameVersion: instance.mcVersion, loader: instance.loader });
      if (!versions.length) throw new ModrinthError(`${project.title} 没有适配 ${instance.mcVersion} · ${instance.loader} 的文件`);
      rootVersion = versions.find((v) => v.versionType === 'release') || versions[0];
    }
    return this.tasks.run({
      type: 'mod',
      key: `mod:${instanceId}:${project.id}`,
      title: `安装模组 · ${project.title}`,
      subtitle: '解析模组信息…',
      doneText: '模组安装完成',
    }, async (ctx) => {
      try {
        ctx.setTitle(`安装模组 · ${project.title}`, `查找 ${instance.mcVersion} · ${instance.loader} 所需文件…`);
        const versions = await this._collectWithDependencies(rootVersion, instance);
        const modsDir = safeJoin(this.minecraft.versionsDir, instance.id, 'mods');
        await ensureDir(modsDir);
        const items = [];
        const skipped = [];
        for (const version of versions) {
          const file = primaryFile(version);
          if (!file) continue;
          const filename = this._safeModFilename(file.filename);
          if (!filename.toLowerCase().endsWith('.jar')) {
            skipped.push({ filename, reason: '不是可安装的 .jar 文件' });
            continue;
          }
          items.push({
            urls: this.minecraft.urlCandidates(file.url),
            dest: safeJoin(modsDir, filename),
            expected: expectedFromFile(file),
            filename,
            version,
          });
        }
        if (items.length === 0) throw new ModrinthError('这个版本没有可以安装的模组文件');
        // Replace older versions of the same mod (including a pinned dependency
        // version brought in by another mod) instead of leaving duplicate jars.
        const existingMods = await this.listMods(instance.id).catch(() => []);
        for (const filename of staleModFilenames(existingMods, items)) {
          await fsp.rm(safeJoin(modsDir, filename), { force: true }).catch(() => {});
        }
        await this.minecraft.downloadItems(items, ctx, `下载模组文件（${items.length} 项${versions.length > 1 ? '，含必需依赖' : ''}）`, { timeoutMs: 240000, attempts: 2 });
        await this._updateModMeta(instance.id, (meta) => {
          const plannedNames = new Set(items.map((item) => item.filename));
          for (const [name, info] of Object.entries(meta)) {
            if (plannedNames.has(name)) continue;
            if (items.some((item) => item.version.projectId === info.projectId)) delete meta[name];
          }
          for (const item of items) {
            meta[item.filename] = {
              filename: item.filename,
              projectId: item.version.projectId,
              versionId: item.version.id,
              name: item.version.name,
              versionNumber: item.version.versionNumber,
              installedAt: Date.now(),
            };
          }
        });
        ctx.progress(100, '模组文件已就绪');
        this.emit('mods:changed', { instanceId: instance.id });
        return {
          project: { id: project.id, title: project.title, slug: project.slug },
          installed: items.map((item) => ({ filename: item.filename, name: item.version.name, projectId: item.version.projectId })),
          skipped,
          instanceId: instance.id,
          mainVersionId: rootVersion.id,
        };
      } catch (error) {
        throw new Error(`安装 ${project.title} 失败：${cleanError(error)}`);
      }
    });
  }

  _safeModFilename(filename) {
    const base = path.basename(String(filename || '').replace(/\\/g, '/')).replace(/[<>:"|?*\u0000-\u001f]/g, '_').trim();
    if (!base || base === '.' || base === '..') throw new ModrinthError('模组文件名为空或不安全');
    return base.slice(0, 220);
  }

  _assertCompatible(version, instance, title) {
    if (!version.gameVersions.includes(instance.mcVersion)) {
      throw new ModrinthError(`${title} 的 ${version.versionNumber} 不支持 Minecraft ${instance.mcVersion}`);
    }
    if (!version.loaders.includes(instance.loader)) {
      throw new ModrinthError(`${title} 的 ${version.versionNumber} 不支持 ${instance.loader} 加载器`);
    }
  }

  async _collectWithDependencies(rootVersion, instance) {
    const visited = new Map();
    const titles = new Map();
    const walk = async (version, depth) => {
      if (visited.has(version.id)) return;
      if (depth > 12 || visited.size >= 40) throw new ModrinthError('依赖链过于复杂，已停止自动解析');
      this._assertCompatible(version, instance, version.name || version.id);
      visited.set(version.id, version);
      for (const dep of version.dependencies) {
        if (dep.dependencyType !== 'required') continue;
        let depVersion = null;
        if (dep.versionId) {
          depVersion = await this.getVersion(dep.versionId);
        } else if (dep.projectId) {
          const candidates = await this.getVersions(dep.projectId, { gameVersion: instance.mcVersion, loader: instance.loader });
          depVersion = candidates.find((v) => v.versionType === 'release') || candidates[0];
          if (!depVersion) throw new ModrinthError(`缺少必需的前置模组（项目 ${dep.projectId}），且找不到适配当前游戏的版本`);
          if (!titles.has(dep.projectId)) {
            const project = await this.getProject(dep.projectId).catch(() => null);
            if (project) titles.set(dep.projectId, project.title);
          }
        }
        if (!depVersion) continue;
        try {
          this._assertCompatible(depVersion, instance, titles.get(depVersion.projectId) || depVersion.name || depVersion.projectId);
        } catch (error) {
          throw new ModrinthError(`必需的前置依赖与当前游戏不兼容：${cleanError(error)}`);
        }
        await walk(depVersion, depth + 1);
      }
    };
    await walk(rootVersion, 0);
    return Array.from(visited.values());
  }

  // ---------- Mod management ----------
  _metaFile(instanceId) {
    return safeJoin(this.minecraft.versionsDir, instanceId, '.starisle', 'mods.json');
  }

  async _readModMeta(instanceId) {
    const data = await readJson(this._metaFile(instanceId), {});
    return data && typeof data === 'object' ? data : {};
  }

  _updateModMeta(instanceId, mutator) {
    const run = this.metaChain.then(async () => {
      const meta = await this._readModMeta(instanceId);
      await mutator(meta);
      await writeJsonAtomic(this._metaFile(instanceId), meta);
    });
    this.metaChain = run.catch(() => {});
    return run;
  }

  async listMods(instanceId) {
    const instance = await this._instance(instanceId);
    const modsDir = safeJoin(this.minecraft.versionsDir, instance.id, 'mods');
    const meta = await this._readModMeta(instanceId);
    let names = [];
    try { names = await fsp.readdir(modsDir); } catch { names = []; }
    const mods = [];
    for (const actual of names) {
      if (!actual.endsWith('.jar') && !actual.endsWith('.jar.disabled')) continue;
      const stat = await fsp.stat(path.join(modsDir, actual)).catch(() => null);
      if (!stat?.isFile()) continue;
      const enabled = actual.endsWith('.jar');
      const base = enabled ? actual : actual.slice(0, -'.disabled'.length);
      const info = meta[base] || {};
      mods.push({
        filename: actual,
        baseFilename: base,
        name: info.name || base.replace(/\.jar$/i, ''),
        projectId: info.projectId || null,
        versionId: info.versionId || null,
        versionNumber: info.versionNumber || null,
        enabled,
        size: stat.size,
        modifiedAt: stat.mtimeMs,
      });
    }
    mods.sort((a, b) => a.name.localeCompare(b.name, 'zh-CN'));
    return mods;
  }

  async toggleMod(instanceId, filename) {
    await this._instance(instanceId);
    const base = path.basename(String(filename || '').replace(/\\/g, '/'));
    if (!base || (base !== filename)) throw new ModrinthError('无效的模组文件名');
    const modsDir = safeJoin(this.minecraft.versionsDir, instanceId, 'mods');
    const current = safeJoin(modsDir, base);
    if (!(await pathExists(current))) throw new ModrinthError('模组文件不存在，可能已被移动或删除');
    const targetName = base.endsWith('.jar.disabled') ? base.slice(0, -'.disabled'.length) : `${base}.disabled`;
    const target = safeJoin(modsDir, targetName);
    if (await pathExists(target)) throw new ModrinthError('无法切换：目标文件名已经存在');
    await fsp.rename(current, target);
    this.emit('mods:changed', { instanceId });
    return this.listMods(instanceId);
  }

  async removeMod(instanceId, filename) {
    await this._instance(instanceId);
    const base = path.basename(String(filename || '').replace(/\\/g, '/'));
    if (!base || base !== filename) throw new ModrinthError('无效的模组文件名');
    const modsDir = safeJoin(this.minecraft.versionsDir, instanceId, 'mods');
    const file = safeJoin(modsDir, base);
    if (!(await pathExists(file))) throw new ModrinthError('模组文件不存在，可能已被移动或删除');
    await fsp.unlink(file);
    const jarName = base.endsWith('.jar.disabled') ? base.slice(0, -'.disabled'.length) : base;
    await this._updateModMeta(instanceId, (meta) => { delete meta[jarName]; });
    this.emit('mods:changed', { instanceId });
    return this.listMods(instanceId);
  }

  // ---------- Modpacks ----------
  async installModpack(projectId, versionId = null) {
    const project = await this.getProject(projectId);
    let version = null;
    if (versionId) {
      version = await this.getVersion(versionId);
      if (version.projectId !== project.id) throw new ModrinthError('所选版本不属于这个整合包');
    } else {
      const versions = await this.getVersions(project.id);
      version = versions.find((v) => v.versionType === 'release') || versions[0];
      if (!version) throw new ModrinthError('这个整合包还没有可安装的版本');
    }
    const file = primaryFile(version);
    if (!file) throw new ModrinthError('这个整合包版本没有可下载的文件');
    const cacheFile = safeJoin(this.minecraft.cacheDir, 'modpacks', sanitizeFileComponent(version.id), this._safeModFilename(file.filename));
    return this.tasks.run({
      type: 'modpack',
      key: `modpack:${project.id}`,
      title: `安装整合包 · ${project.title}`,
      subtitle: `下载 ${version.versionNumber}…`,
      doneText: '整合包安装完成',
    }, async (ctx) => {
      try {
        ctx.progress(1, `下载整合包 ${version.versionNumber}…`);
        const expected = expectedFromFile(file);
        await this.minecraft.downloadAny(this.minecraft.urlCandidates(file.url), cacheFile, {
          expected,
          attempts: 3,
          timeoutMs: 180000,
          onProgress: (received) => {
            if (expected.size) ctx.progress(1 + Math.min(100, (received / expected.size) * 100) * 0.1, `下载整合包 ${version.versionNumber}…`);
          },
        });
        ctx.progress(12, '读取整合包索引…');
        return await this._installPackFile(cacheFile, { project, version }, ctx);
      } catch (error) {
        throw new Error(`安装整合包 ${project.title} 失败：${cleanError(error)}`);
      }
    });
  }

  async installLocalModpack(filePath) {
    if (!filePath || typeof filePath !== 'string') throw new ModrinthError('没有选择整合包文件');
    const resolved = path.resolve(filePath);
    if (!(await pathExists(resolved))) throw new ModrinthError('找不到所选整合包文件');
    const ext = path.extname(resolved).toLowerCase();
    if (ext !== '.mrpack' && ext !== '.zip') throw new ModrinthError('仅支持 Modrinth 整合包（.mrpack）或包含 mrpack 索引的 .zip 文件');
    const displayName = path.basename(resolved);
    return this.tasks.run({
      type: 'modpack',
      key: `modpack-local:${resolved.toLowerCase()}`,
      title: `导入整合包 · ${displayName}`,
      subtitle: '读取整合包…',
      doneText: '整合包安装完成',
    }, async (ctx) => {
      try {
        ctx.progress(12, '读取整合包索引…');
        return await this._installPackFile(resolved, { project: null, version: null, displayName }, ctx);
      } catch (error) {
        throw new Error(`导入整合包 ${displayName} 失败：${cleanError(error)}`);
      }
    });
  }

  async _installPackFile(packPath, meta, ctx) {
    let zip;
    try {
      zip = new AdmZip(packPath);
    } catch (error) {
      throw new ModrinthError(`无法打开整合包压缩文件：${cleanError(error)}`);
    }
    const indexEntry = zip.getEntry('modrinth.index.json');
    if (!indexEntry) {
      throw new ModrinthError('这个压缩包缺少 modrinth.index.json，目前仅支持 Modrinth 格式的整合包（.mrpack）');
    }
    let index;
    try {
      index = JSON.parse(indexEntry.getData().toString('utf8'));
    } catch {
      throw new ModrinthError('整合包索引不是有效的 JSON');
    }
    if (!index || index.game !== 'minecraft' || !index.dependencies?.minecraft) {
      throw new ModrinthError('整合包索引缺少 Minecraft 依赖信息');
    }
    if (Number(index.formatVersion) !== 1) throw new ModrinthError('仅支持格式版本 1 的 Modrinth 整合包');
    const mcVersion = String(index.dependencies.minecraft);
    if (!/^[A-Za-z0-9._-]+$/.test(mcVersion)) throw new ModrinthError('整合包指定的 Minecraft 版本不合法');
    const deps = index.dependencies;
    let loaderType = 'vanilla';
    let loaderId = null;
    let label = '原版';
    if (deps['fabric-loader']) {
      loaderType = 'fabric'; loaderId = String(deps['fabric-loader']); label = 'Fabric';
    } else if (deps['quilt-loader']) {
      loaderType = 'quilt'; loaderId = String(deps['quilt-loader']); label = 'Quilt';
    } else if (deps.neoforge) {
      loaderType = 'neoforge'; label = 'NeoForge';
      const v = String(deps.neoforge);
      loaderId = v.startsWith(`${mcVersion}-`) ? v : `${mcVersion}-${v}`;
      if (mcVersion !== '1.20.1' && loaderId.startsWith(`${mcVersion}-`)) loaderId = loaderId.slice(mcVersion.length + 1);
    } else if (deps.forge) {
      loaderType = 'forge'; label = 'Forge';
      const v = String(deps.forge);
      loaderId = v.startsWith(`${mcVersion}-`) ? v : `${mcVersion}-${v}`;
    }
    if (loaderType !== 'vanilla' && !loaderId) throw new ModrinthError('整合包没有指定加载器版本');

    ctx.progress(14, `准备 Minecraft ${mcVersion}${loaderType === 'vanilla' ? '' : ' · ' + label}…`);
    let versionId;
    let actualLoaderVersion = null;
    if (loaderType === 'vanilla') {
      await this.minecraft.ensureVanillaCore(mcVersion, mapContext(ctx, 14, 48));
      versionId = mcVersion;
    } else {
      const env = await this.minecraft.ensureLoaderFiles(mcVersion, loaderType, loaderId, label, mapContext(ctx, 14, 50));
      versionId = env.versionId;
      actualLoaderVersion = env.loaderVersion;
    }

    const existing = await this.minecraft.getInstances();
    const slugBase = sanitizeFileComponent(meta?.project?.slug || (meta?.project?.title || index.name || 'pack'), 'pack').slice(0, 28);
    // Deterministic instance id keeps retries resumable: already verified pack
    // files are skipped by the downloader, and reinstalling the same pack
    // version reuses its instance rather than leaving an orphan directory.
    const identity = `${meta?.project?.id || 'local'}:${meta?.version?.id || index.versionId || packPath}:${mcVersion}:${loaderType}:${loaderId || ''}`;
    const identityHash = crypto.createHash('sha1').update(identity).digest('hex').slice(0, 8);
    const instanceId = `pack-${slugBase}-${identityHash}`;
    const instanceDir = safeJoin(this.minecraft.versionsDir, instanceId);
    await ensureDir(instanceDir);

    const files = Array.isArray(index.files) ? index.files : [];
    if (files.length > 6000) throw new ModrinthError('整合包包含过多文件，已拒绝安装');
    const items = [];
    const seenDest = new Set();
    for (const f of files) {
      if (!f || typeof f.path !== 'string') continue;
      if (f.env?.client === 'unsupported') continue;
      if (!Array.isArray(f.downloads) || !f.downloads.length) continue;
      const rel = f.path.replace(/\\/g, '/').replace(/^\/+/, '');
      if (!rel || rel.split('/').includes('..')) throw new ModrinthError(`整合包包含非法文件路径：${f.path}`);
      const dest = safeJoin(instanceDir, rel);
      if (seenDest.has(dest)) throw new ModrinthError(`整合包文件路径重复：${f.path}`);
      seenDest.add(dest);
      const expected = {};
      if (f.hashes?.sha1) expected.sha1 = f.hashes.sha1;
      if (f.hashes?.sha512) expected.sha512 = f.hashes.sha512;
      if (f.fileSize != null) expected.size = Number(f.fileSize);
      if (expected.size != null && (!Number.isFinite(expected.size) || expected.size < 0)) throw new ModrinthError('整合包文件大小无效');
      items.push({ urls: f.downloads.filter((u) => typeof u === 'string'), dest, expected });
    }
    await this.minecraft.downloadItems(items, mapContext(ctx, 50, 88), `下载整合包内容（${items.length} 项）`, { timeoutMs: 240000, attempts: 2 });

    // Extract both the common and client-only overrides.
    const overrideFiles = [];
    let totalBytes = 0;
    for (const entry of zip.getEntries()) {
      if (entry.isDirectory) continue;
      const name = entry.entryName.replace(/\\/g, '/');
      let rel = null;
      if (name.startsWith('overrides/')) rel = name.slice('overrides/'.length);
      else if (name.startsWith('client-overrides/')) rel = name.slice('client-overrides/'.length);
      if (!rel) continue;
      rel = rel.replace(/^\/+/, '');
      if (!rel || rel.split('/').includes('..')) throw new ModrinthError(`整合包覆盖文件路径非法：${name}`);
      const size = entry.header?.size || 0;
      totalBytes += size;
      if (totalBytes > 8 * 1024 * 1024 * 1024) throw new ModrinthError('整合包覆盖文件过大');
      overrideFiles.push({ entry, rel, dest: safeJoin(instanceDir, rel) });
    }
    const ovCtx = mapContext(ctx, 88, 98);
    ovCtx.progress(0, '应用整合包配置与覆盖文件…');
    let written = 0;
    for (const item of overrideFiles) {
      await ensureDir(path.dirname(item.dest));
      await fsp.writeFile(item.dest, item.entry.getData());
      written += 1;
      ovCtx.progress((written / Math.max(1, overrideFiles.length)) * 100, '应用整合包配置与覆盖文件…');
    }

    const name = String(index.name || meta?.project?.title || meta?.displayName || path.basename(packPath)).trim().slice(0, 60) || '整合包游戏';
    const record = {
      id: instanceId,
      name,
      mcVersion,
      loader: loaderType,
      loaderVersion: actualLoaderVersion,
      versionId,
      source: 'modpack',
      modpackName: meta?.project?.title || name,
      modpackVersion: meta?.version?.versionNumber || index.versionId || '',
      icon: meta?.project?.iconUrl || null,
      summary: String(index.summary || meta?.project?.description || '').slice(0, 240),
    };
    const instance = await this.minecraft.addInstance(record, true);
    ctx.progress(100, '整合包已就绪，可以开始游戏了');
    this.emit('instances:changed', { activeId: instance.id });
    return instance;
  }

  async getModpackVersions(projectId) {
    return this.getVersions(projectId);
  }
}

module.exports = {
  ModrinthService,
  ModrinthError,
  normalizeSearchHit,
  normalizeProject,
  normalizeVersion,
  primaryFile,
  expectedFromFile,
  staleModFilenames,
  MODRINTH_API,
};
