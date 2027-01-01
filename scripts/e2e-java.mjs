import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { ConfigStore, createDefaults } = require('../electron/lib/config.cjs');
const { JavaManager } = require('../electron/lib/java.cjs');

const root = process.cwd();
const dir = path.join(root, 'shots', 'e2e-java');
fs.mkdirSync(dir, { recursive: true });
const major = Number(process.argv[2] || 21);
const store = new ConfigStore(path.join(dir, 'config.json'), { defaultsFactory: () => ({ ...createDefaults(), gameDir: path.join(dir, 'game') }) });
await store.load();
const java = new JavaManager({ configStore: store, gameDir: path.join(dir, 'game') });
const started = Date.now();
let lastLog = 0;
const ctx = {
  progress: (percent, label) => {
    const now = Date.now();
    if (now - lastLog > 3000 || percent >= 100 || percent === 82) {
      lastLog = now;
      console.log(`[java ${major}] ${percent == null ? '?' : Math.round(percent)}% ${label || ''} (${((now - started) / 1000).toFixed(1)}s)`);
    }
  },
};
try {
  const info = await java.ensureJava(major, ctx);
  console.log('JAVA OK:', JSON.stringify(info));
  console.log('Total time:', ((Date.now() - started) / 1000).toFixed(1) + 's');
} catch (error) {
  console.error('JAVA FAILED:', error.message);
  process.exitCode = 1;
}
