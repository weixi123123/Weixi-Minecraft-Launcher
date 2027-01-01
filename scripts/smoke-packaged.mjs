import { _electron as electron } from 'playwright';
import { findPackagedExe } from './packaged-exe.mjs';
import fs from 'node:fs';
import path from 'node:path';

const root = process.cwd();
const executablePath = findPackagedExe(root);
const dataDir = path.join(root, 'shots', 'packaged-data');
const gameDir = path.join(root, 'shots', 'packaged-game');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(gameDir, { recursive: true, force: true });
fs.mkdirSync(path.join(root, 'shots'), { recursive: true });
const app = await electron.launch({
  executablePath,
  args: [],
  cwd: root,
  env: { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '' },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
try {
  await page.waitForSelector('.app-shell', { timeout: 60000 });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(root, 'shots', 'packaged-home.png') });
  console.log('Packaged app booted:', await page.title(), page.url());
  console.log('Info:', await page.evaluate(() => window.starisle.info()));
  console.log('Errors:', errors.length ? errors.join('\n') : 'none');
} catch (error) {
  console.error('PACKAGED SMOKE FAILED:', error.message);
  console.error('Errors:', errors.join('\n'));
  await page.screenshot({ path: path.join(root, 'shots', 'packaged-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
