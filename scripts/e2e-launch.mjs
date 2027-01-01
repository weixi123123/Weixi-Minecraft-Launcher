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
await store.update({ gameDir, maxMemoryMb: 2048, minMemoryMb: 512, width: 960, height: 600 });
const vault = new SecretVault(path.join(configDir, 'credentials.json'), null);
await vault.load();
const auth = new AuthService({ configStore: store, vault, emit: () => {} });
const taskManager = new TaskManager((channel, task) => {
  if (channel === 'task:update') {
    const last = lastLogs.get(task.id) || 0;
    if (task.status !== 'running' || Date.now() - last > 4000 || task.progress >= 100) {
      lastLogs.set(task.id, Date.now());
      console.log(`[task ${task.status}] ${task.title} · ${task.progress == null ? '…' : Math.round(task.progress) + '%'} · ${task.subtitle || ''}`);
      if (task.detail) console.log('    detail:', task.detail);
    }
  }
});
const lastLogs = new Map();
let gameState = { status: 'idle' };
const logs = [];
let logFlush = 0;
const emit = (channel, payload) => {
  if (channel === 'game:state') {
    gameState = payload;
    console.log('[game state]', JSON.stringify(payload));
  } else if (channel === 'game:log') {
    logs.push(payload);
    if (logs.length > 1200) logs.splice(0, logs.length - 1200);
    if (Date.now() - logFlush > 3000 || /ERROR|Exception|Caused by|Crash|FATAL/i.test(payload.text)) {
      logFlush = Date.now();
      console.log(`    [${payload.stream}] ${payload.text.slice(0, 260)}`);
    }
  } else if (channel === 'toast') {
    console.log('[toast]', JSON.stringify(payload));
  }
};
const java = new JavaManager({ configStore: store, gameDir });
const minecraft = new MinecraftManager({ configStore: store, gameDir, javaManager: java, taskManager, authService: auth, emit });

function sleep(ms) { return new Promise((resolve) => setTimeout(resolve, ms)); }
async function waitFor(predicate, timeoutMs, label) {
  const start = Date.now();
  while (Date.now() - start < timeoutMs) {
    if (predicate()) return true;
    await sleep(250);
  }
  throw new Error(`Timed out waiting for ${label}; state=${JSON.stringify(gameState)}`);
}

try {
  const data = await minecraft.getInstances();
  const wanted = process.argv[2];
  const target = wanted
    ? (data.instances.find((i) => i.id === wanted) || data.instances.find((i) => i.loader === wanted))
    : (data.instances.find((i) => i.loader === 'fabric') || data.instances.find((i) => i.loader === 'vanilla') || data.instances[0]);
  if (!target) throw new Error('No installed instance found. Run e2e-install.mjs first.');
  console.log('Launching instance:', target.id, target.name, 'account:', auth.activeAccount()?.name);
  await minecraft.setActiveInstance(target.id);
  const started = Date.now();
  const launchResult = await minecraft.launch(target.id);
  console.log('Launch returned:', JSON.stringify(launchResult), `(${((Date.now() - started) / 1000).toFixed(1)}s)`);
  await waitFor(() => gameState.status === 'running' || gameState.status === 'error' || gameState.status === 'exited', 150000, 'game process');
  if (gameState.status !== 'running') throw new Error(`Game did not start: ${JSON.stringify(gameState)}`);
  const watchMs = Number(process.env.E2E_WATCH_MS) || 18000;
  console.log(`Game is running, watching for ${Math.round(watchMs / 1000)} seconds…`);
  const runStarted = Date.now();
  while (Date.now() - runStarted < watchMs && gameState.status === 'running') await sleep(500);
  console.log('State after watch:', gameState.status, 'logs:', logs.length);
  if (gameState.status === 'running') {
    console.log('Stopping game via launcher API…');
    await minecraft.stopGame();
    await waitFor(() => gameState.status !== 'running', 20000, 'game stop');
  }
  console.log('FINAL STATE:', JSON.stringify(gameState));
  const errors = logs.filter((l) => /ERROR|Exception|Caused by|FATAL/i.test(l.text));
  console.log('Error-looking log lines:', errors.length);
  for (const line of errors.slice(0, 15)) console.log('  ERR:', line.text.slice(0, 300));
  const updated = await minecraft.getInstances();
  console.log('Instance after run:', JSON.stringify(updated.instances.find((i) => i.id === target.id)));
  if (gameState.status === 'error' || (gameState.code !== 0 && !gameState.stoppedByUser)) process.exitCode = 1;
} catch (error) {
  console.error('E2E LAUNCH FAILED:', error.message);
  console.error('STATE:', JSON.stringify(gameState));
  console.error('LAST LOGS:');
  for (const line of logs.slice(-35)) console.error(' ', line.text);
  process.exitCode = 1;
} finally {
  auth.close();
}
