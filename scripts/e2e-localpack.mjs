import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
const AdmZip = require('adm-zip');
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
await store.update({ gameDir });
const vault = new SecretVault(path.join(configDir, 'credentials.json'), null);
await vault.load();
const auth = new AuthService({ configStore: store, vault, emit: () => {} });
const taskManager = new TaskManager((channel, task) => {
  if (channel === 'task:update' && (task.status !== 'running' || task.progress >= 100)) console.log(`[task ${task.status}] ${task.title} · ${task.subtitle}`);
});
const java = new JavaManager({ configStore: store, gameDir });
const minecraft = new MinecraftManager({ configStore: store, gameDir, javaManager: java, taskManager, authService: auth, emit: () => {} });
const modrinth = new ModrinthService({ configStore: store, minecraft, tasks: taskManager, emit: () => {} });
try {
  const zip = new AdmZip();
  zip.addFile('modrinth.index.json', Buffer.from(JSON.stringify({
    formatVersion: 1, game: 'minecraft', versionId: '1.0.0', name: 'Starisle Mini Pack',
    summary: 'Local import verification pack', files: [],
    dependencies: { minecraft: '1.21.1', 'fabric-loader': '0.20.1' },
  }), 'utf8'));
  zip.addFile('overrides/config/starisle-mini.txt', Buffer.from('hello from local modpack\n', 'utf8'));
  zip.addFile('client-overrides/config/starisle-client.txt', Buffer.from('client override\n', 'utf8'));
  const packFile = path.join(root, 'shots', 'e2e-localpack.mrpack');
  zip.writeZip(packFile);
  const started = Date.now();
  const instance = await modrinth.installLocalModpack(packFile);
  console.log('LOCAL PACK INSTANCE:', JSON.stringify(instance), `(${((Date.now() - started) / 1000).toFixed(1)}s)`);
  const file1 = path.join(gameDir, 'versions', instance.id, 'config', 'starisle-mini.txt');
  const file2 = path.join(gameDir, 'versions', instance.id, 'config', 'starisle-client.txt');
  console.log('override files present:', fs.existsSync(file1), fs.existsSync(file2));
  console.log('override content:', fs.readFileSync(file1, 'utf8').trim());
  if (!fs.existsSync(file1) || !fs.existsSync(file2)) throw new Error('Override extraction did not produce expected files');
  console.log('E2E LOCAL PACK OK');
} catch (error) {
  console.error('E2E LOCAL PACK FAILED:', error.message, error.stack);
  process.exitCode = 1;
} finally { auth.close(); }
