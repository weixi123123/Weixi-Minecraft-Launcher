import fs from 'node:fs';
import fsp from 'node:fs/promises';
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
fs.mkdirSync(gameDir, { recursive: true });
fs.mkdirSync(configDir, { recursive: true });
const runtimeSrc = path.join(root, 'shots', 'e2e-java', 'game', 'runtimes', 'java-21');
const runtimeDst = path.join(gameDir, 'runtimes', 'java-21');
if (fs.existsSync(runtimeSrc) && !fs.existsSync(runtimeDst)) {
  console.log('Copying already-downloaded Java 21 runtime into e2e game dir…');
  await fsp.cp(runtimeSrc, runtimeDst, { recursive: true });
}
const store = new ConfigStore(path.join(configDir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir }) });
await store.load();
await store.update({ gameDir, downloadSource: 'auto', downloadConcurrency: 8, maxMemoryMb: 2048, minMemoryMb: 512, width: 960, height: 600 });
const vault = new SecretVault(path.join(configDir, 'credentials.json'), null);
await vault.load();
const auth = new AuthService({ configStore: store, vault, emit: () => {} });
if (!store.get().accounts.length) await auth.addOffline('StarGazer');
const taskManager = new TaskManager((channel, task) => {
  if (channel === 'task:update') {
    const previous = lastLogs.get(task.id) || 0;
    if (task.status !== 'running' || Date.now() - previous > 5000 || task.progress >= 100) {
      lastLogs.set(task.id, Date.now());
      console.log(`[task ${task.status}] ${task.title} · ${task.progress == null ? '…' : Math.round(task.progress) + '%'} · ${task.subtitle || ''}`);
    }
  }
});
const lastLogs = new Map();
const java = new JavaManager({ configStore: store, gameDir });
const minecraft = new MinecraftManager({ configStore: store, gameDir, javaManager: java, taskManager, authService: auth, emit: () => {} });
const started = Date.now();
try {
  const startedAt = Date.now();
  console.log('STEP loaders');
  const loaders = await minecraft.loaders('1.21.1');
  console.log('loader counts:', Object.fromEntries(Object.entries(loaders).map(([k, v]) => [k, { count: v.items.length, error: v.error, first: v.items[0]?.id }])));
  const fabric = loaders.fabric.items.find((i) => i.stable) || loaders.fabric.items[0];
  if (!fabric) throw new Error('No Fabric loader for 1.21.1');
  console.log('STEP install vanilla 1.21.1');
  const vanilla = await minecraft.installVanilla('1.21.1');
  console.log('Vanilla installed:', vanilla.id, `(${((Date.now() - startedAt) / 1000).toFixed(1)}s)`);
  console.log('STEP install Fabric', fabric.id);
  const t = Date.now();
  const instance = await minecraft.installLoader('1.21.1', 'fabric', fabric.id);
  console.log('Fabric installed:', JSON.stringify(instance), `(${((Date.now() - t) / 1000).toFixed(1)}s)`);
  const all = await minecraft.getInstances();
  console.log('INSTANCES:', JSON.stringify(all));
  console.log('TOTAL:', ((Date.now() - startedAt) / 1000).toFixed(1) + 's');
  fs.writeFileSync(path.join(root, 'shots', 'e2e-instance.json'), JSON.stringify({ fabricInstance: instance, fabricLoader: fabric.id }, null, 2));
} catch (error) {
  console.error('E2E INSTALL FAILED:', error.message);
  console.error(error.stack);
  process.exitCode = 1;
} finally {
  auth.close();
}
