import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ConfigStore, createDefaults } = require('../electron/lib/config.cjs');
const { SecretVault, AuthService } = require('../electron/lib/auth.cjs');
const { TaskManager } = require('../electron/lib/tasks.cjs');
const { JavaManager } = require('../electron/lib/java.cjs');
const { MinecraftManager } = require('../electron/lib/minecraft.cjs');
const { ModrinthService } = require('../electron/lib/modrinth.cjs');

const root = process.cwd();
const gameDir = path.join(root, 'shots', 'e2e-game');
const configDir = path.join(root, 'shots', 'e2e-config');
const store = new ConfigStore(path.join(configDir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir }) });
await store.load();
await store.update({ gameDir, downloadSource: 'auto', downloadConcurrency: 8, maxMemoryMb: 2048, minMemoryMb: 512, width: 960, height: 600 });
const vault = new SecretVault(path.join(configDir, 'credentials.json'), null);
await vault.load();
const auth = new AuthService({ configStore: store, vault, emit: () => {} });
const lastLogs = new Map();
const taskManager = new TaskManager((channel, task) => {
  if (channel === 'task:update') {
    const last = lastLogs.get(task.id) || 0;
    if (task.status !== 'running' || Date.now() - last > 5000 || task.progress >= 100) {
      lastLogs.set(task.id, Date.now());
      console.log(`[task ${task.status}] ${task.title} · ${task.progress == null ? '…' : Math.round(task.progress) + '%'} · ${task.subtitle || ''}`);
      if (task.error) console.log('   error:', task.error);
    }
  }
});
const java = new JavaManager({ configStore: store, gameDir });
const minecraft = new MinecraftManager({ configStore: store, gameDir, javaManager: java, taskManager, authService: auth, emit: () => {} });
const modrinth = new ModrinthService({ configStore: store, minecraft, tasks: taskManager, emit: () => {} });
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
const argument = process.argv[2] || 'mods';
const step = (text) => console.log(`\n=== ${text} ===`);

try {
  const data = await minecraft.getInstances();
  const target = data.instances.find((i) => i.loader === 'fabric' && i.source === 'manual');
  if (!target) throw new Error('No manual Fabric instance; run e2e-install.mjs first');
  if (argument === 'mods' || argument === 'all') {
    step(`search mods for ${target.mcVersion} / ${target.loader}`);
    const sodiumSearch = await modrinth.search({ projectType: 'mod', query: 'Sodium', gameVersion: target.mcVersion, loader: target.loader, sort: 'downloads', limit: 5 });
    console.log('Search hits:', sodiumSearch.hits.map((h) => `${h.slug} (${h.title})`));
    const sodiumHit = sodiumSearch.hits.find((h) => h.slug === 'sodium') || sodiumSearch.hits[0];
    if (!sodiumHit) throw new Error('Sodium not found');
    const sodiumProject = await modrinth.getProject(sodiumHit.id);
    const versions = await modrinth.getVersions(sodiumProject.id, { gameVersion: target.mcVersion, loader: target.loader });
    console.log('Sodium project:', sodiumProject.title, 'compatible versions:', versions.slice(0, 4).map((v) => v.versionNumber));
    const chosen = versions.find((v) => v.versionType === 'release') || versions[0];
    const result = await modrinth.installMod(sodiumProject.id, target.id, chosen.id);
    console.log('Installed Sodium:', JSON.stringify(result.installed), 'skipped:', result.skipped);
    console.log('Mods:', (await modrinth.listMods(target.id)).map((m) => `${m.filename} enabled=${m.enabled}`));

    step('toggle sodium off and back on');
    const first = (await modrinth.listMods(target.id)).find((m) => m.projectId === sodiumProject.id);
    if (!first) throw new Error('Sodium file not in mod list');
    const disabled = await modrinth.toggleMod(target.id, first.filename);
    console.log('After disable:', disabled.map((m) => `${m.filename} enabled=${m.enabled}`));
    const disabledRow = disabled.find((m) => m.projectId === sodiumProject.id);
    if (!disabledRow || disabledRow.enabled) throw new Error('Toggle disable did not work');
    const enabled = await modrinth.toggleMod(target.id, disabledRow.filename);
    console.log('After enable:', enabled.map((m) => `${m.filename} enabled=${m.enabled}`));
    if (!enabled.find((m) => m.projectId === sodiumProject.id)?.enabled) throw new Error('Toggle enable did not work');

    step('install Iris Shaders (dependency resolution)');
    const irisSearch = await modrinth.search({ projectType: 'mod', query: 'Iris Shaders', gameVersion: target.mcVersion, loader: target.loader, sort: 'downloads', limit: 5 });
    const irisHit = irisSearch.hits.find((h) => h.slug === 'iris') || irisSearch.hits[0];
    if (!irisHit) throw new Error('Iris not found');
    const irisResult = await modrinth.installMod(irisHit.id, target.id, null);
    console.log('Installed Iris:', JSON.stringify(irisResult.installed));
    const afterIris = await modrinth.listMods(target.id);
    console.log('Mods after Iris:', afterIris.map((m) => `${m.filename} enabled=${m.enabled}`));

    step('install and remove a disposable mod (Lithium)');
    const lithiumSearch = await modrinth.search({ projectType: 'mod', query: 'Lithium', gameVersion: target.mcVersion, loader: target.loader, sort: 'downloads', limit: 8 });
    const lithiumHit = lithiumSearch.hits.find((h) => h.slug === 'lithium') || lithiumSearch.hits[0];
    if (lithiumHit) {
      const lithiumResult = await modrinth.installMod(lithiumHit.id, target.id, null);
      console.log('Installed Lithium:', JSON.stringify(lithiumResult.installed));
      const row = (await modrinth.listMods(target.id)).find((m) => m.filename === lithiumResult.installed[0]?.filename);
      if (row) {
        const remaining = await modrinth.removeMod(target.id, row.filename);
        console.log('Mods after removing Lithium:', remaining.map((m) => `${m.filename} enabled=${m.enabled}`));
      }
    } else {
      console.log('Lithium search had no hits; skipping remove test.');
    }
    const finalMods = await modrinth.listMods(target.id);
    console.log('FINAL MODS:', finalMods.map((m) => `${m.filename} enabled=${m.enabled}`));
  }
  if (argument === 'modpack' || argument === 'all') {
    step('search modpacks');
    const packs = await modrinth.search({ projectType: 'modpack', query: 'Fabulously Optimized', gameVersion: '1.21.1', loader: 'fabric', sort: 'downloads', limit: 5 });
    console.log('Pack hits:', packs.hits.map((h) => `${h.slug} (${h.title})`));
    const hit = packs.hits.find((h) => h.slug === 'fabulously-optimized') || packs.hits.find((h) => /fabulously optimized/i.test(h.title)) || packs.hits[0];
    if (!hit) throw new Error('No modpack found');
    const project = await modrinth.getProject(hit.id);
    const versions = await modrinth.getVersions(project.id, { gameVersion: '1.21.1', loader: 'fabric' });
    console.log('Pack versions for 1.21.1:', versions.slice(0, 6).map((v) => `${v.versionNumber}/${v.versionType}`));
    const version = versions.find((v) => v.versionType === 'release') || versions[0];
    if (!version) throw new Error('No compatible Fabulously Optimized version for 1.21.1');
    console.log('Installing pack:', project.title, version.versionNumber, 'file', version.files[0]?.filename, version.files[0]?.size);
    const started = Date.now();
    const instance = await modrinth.installModpack(project.id, version.id);
    console.log('PACK INSTANCE:', JSON.stringify(instance), `(${((Date.now() - started) / 1000).toFixed(1)}s)`);
    const all = await minecraft.getInstances();
    console.log('ALL INSTANCES:', JSON.stringify(all.instances.map((i) => ({ id: i.id, name: i.name, loader: i.loader, mcVersion: i.mcVersion, versionId: i.versionId, source: i.source }))));
    const packMods = await modrinth.listMods(instance.id);
    console.log('Pack mod count:', packMods.length, packMods.slice(0, 10).map((m) => m.filename));
  }
  console.log('\nE2E MODS DONE');
} catch (error) {
  console.error('E2E MODS FAILED:', error.message);
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  auth.close();
}
