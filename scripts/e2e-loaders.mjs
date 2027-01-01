import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ConfigStore, createDefaults } = require('../electron/lib/config.cjs');
const { SecretVault, AuthService } = require('../electron/lib/auth.cjs');
const { TaskManager } = require('../electron/lib/tasks.cjs');
const { JavaManager } = require('../electron/lib/java.cjs');
const { MinecraftManager } = require('../electron/lib/minecraft.cjs');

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
    if (task.status !== 'running' || Date.now() - last > 6000 || task.progress >= 100) {
      lastLogs.set(task.id, Date.now());
      console.log(`[task ${task.status}] ${task.title} · ${task.progress == null ? '…' : Math.round(task.progress) + '%'} · ${task.subtitle || ''}`);
      if (task.detail) console.log('    detail:', task.detail.slice(0, 240));
      if (task.error) console.log('    error:', task.error);
    }
  }
});
const java = new JavaManager({ configStore: store, gameDir });
const minecraft = new MinecraftManager({ configStore: store, gameDir, javaManager: java, taskManager, authService: auth, emit: () => {} });
const requested = process.argv.slice(2);
const types = requested.length ? requested : ['quilt', 'forge', 'neoforge'];
const results = [];
try {
  const loaders = await minecraft.loaders('1.21.1');
  console.log('Loader list summary:', Object.fromEntries(Object.entries(loaders).map(([k, v]) => [k, { count: v.items.length, error: v.error, first: v.items[0]?.id, stable: v.items.find((i) => i.stable)?.id }])));
  for (const type of types) {
    const group = loaders[type];
    if (!group?.items?.length) { console.log(`SKIP ${type}: no versions (${group?.error})`); results.push({ type, ok: false, reason: group?.error || 'no versions' }); continue; }
    const choice = group.items.find((item) => item.label.includes('推荐')) || group.items.find((item) => item.stable) || group.items[0];
    console.log(`\n=== Installing ${type} ${choice.id} for 1.21.1 ===`);
    const started = Date.now();
    try {
      const instance = await minecraft.installLoader('1.21.1', type, choice.id);
      console.log(`INSTALLED ${type}:`, JSON.stringify(instance), `(${((Date.now() - started) / 1000).toFixed(1)}s)`);
      results.push({ type, ok: true, instance, loaderId: choice.id });
    } catch (error) {
      console.log(`FAILED ${type}:`, error.message);
      results.push({ type, ok: false, error: error.message, loaderId: choice.id });
    }
  }
  const all = await minecraft.getInstances();
  console.log('\nALL INSTANCES:', JSON.stringify(all.instances.map((i) => ({ id: i.id, name: i.name, mcVersion: i.mcVersion, loader: i.loader, loaderVersion: i.loaderVersion, source: i.source })), null, 2));
  console.log('\nRESULTS:', JSON.stringify(results.map((r) => ({ type: r.type, ok: r.ok, id: r.instance?.id, error: r.error }))));
  if (results.some((r) => !r.ok)) process.exitCode = 1;
} catch (error) {
  console.error('E2E LOADERS FAILED:', error.message);
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  auth.close();
}
