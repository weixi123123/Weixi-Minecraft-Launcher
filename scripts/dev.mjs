import { spawn } from 'node:child_process';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { createRequire } from 'node:module';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const root = path.resolve(__dirname, '..');
const require = createRequire(import.meta.url);
const electronPath = require('electron');
const node = process.execPath;
const viteBin = path.join(root, 'node_modules', 'vite', 'bin', 'vite.js');
const devUrl = 'http://127.0.0.1:5173';

const vite = spawn(node, [viteBin, '--host', '127.0.0.1', '--port', '5173', '--strictPort'], {
  cwd: root,
  stdio: 'inherit',
  env: process.env,
});

let electron = null;
let stopping = false;

async function waitForVite() {
  for (let i = 0; i < 80; i += 1) {
    try {
      const res = await fetch(devUrl);
      if (res.ok) return true;
    } catch { /* keep waiting */ }
    await new Promise((resolve) => setTimeout(resolve, 250));
  }
  return false;
}

function stop(code = 0) {
  if (stopping) return;
  stopping = true;
  try { electron?.kill(); } catch { /* ignore */ }
  try { vite.kill(); } catch { /* ignore */ }
  setTimeout(() => process.exit(code), 200);
}

process.on('SIGINT', () => stop(0));
process.on('SIGTERM', () => stop(0));
vite.on('exit', (code) => { if (!stopping && code) stop(code); });

const ready = await waitForVite();
if (!ready) {
  console.error('Vite 开发服务器未能在预期时间内启动。');
  stop(1);
} else {
  electron = spawn(electronPath, ['.'], {
    cwd: root,
    stdio: 'inherit',
    env: { ...process.env, STARISLE_DEV_SERVER_URL: devUrl },
  });
  electron.on('exit', (code) => stop(code || 0));
}
