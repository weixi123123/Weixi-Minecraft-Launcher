import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findPackagedExe } from './packaged-exe.mjs';

const require = createRequire(import.meta.url);
const root = process.cwd();
const shots = path.join(root, 'shots');
const dataDir = path.join(shots, 'ms-ui-data');
const gameDir = path.join(shots, 'ms-ui-game');
const packaged = process.argv.includes('--packaged');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(gameDir, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(dataDir, { recursive: true });
// Simulate an older build that had saved a custom Azure Client ID. The app
// must ignore and clean it instead of overriding the built-in login.
fs.writeFileSync(path.join(dataDir, 'config.json'), JSON.stringify({ msClientId: 'f1d5dc15-7d69-4c2b-a0cc-cff78658dc78' }), 'utf8');
const app = await electron.launch({
  executablePath: packaged ? findPackagedExe(root) : require('electron'),
  args: packaged ? [] : ['.'],
  cwd: root,
  env: { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
try {
  await page.waitForSelector('.app-shell', { timeout: 40000 });
  const migrated = await page.evaluate(async () => {
    const c = await window.starisle.config.get();
    return !Object.prototype.hasOwnProperty.call(c, 'msClientId');
  });
  console.log('Stale Client ID removed from config:', migrated);
  if (!migrated) throw new Error('Stale Client ID was not cleaned up');
  await page.locator('.dock-account-info .dock-link').click();
  await page.waitForSelector('.account-modal');
  await page.locator('.account-tabs button', { hasText: '微软正版' }).click();
  await page.waitForSelector('.account-pane--microsoft');
  await page.waitForTimeout(450);
  console.log('Client ID inputs in MS pane:', await page.locator('.account-pane--microsoft input').count());
  console.log('MS pane lead:', (await page.locator('.account-pane--microsoft .ms-intro').innerText()).replace(/\n+/g, ' | '));
  await page.screenshot({ path: path.join(shots, 'ms-live-ready.png') });
  await page.locator('.account-pane--microsoft > .button--primary').click();
  await page.waitForSelector('#device-code', { timeout: 30000 });
  const code = (await page.locator('#device-code').innerText()).trim();
  console.log('Device code received:', /^[A-Z0-9]{6,12}$/i.test(code) ? '<valid format>' : code);
  if (!/^[A-Z0-9]{6,12}$/i.test(code)) throw new Error('Device code format was unexpected');
  console.log('Has open Microsoft page button:', await page.locator('.device-flow .button--primary', { hasText: '打开微软登录页' }).count());
  await page.screenshot({ path: path.join(shots, 'ms-live-device-code.png') });
  await page.locator('.device-flow .button--small', { hasText: '复制代码' }).click();
  await page.waitForTimeout(350);
  console.log('Copy button state:', (await page.locator('.device-flow .button--small').innerText()).trim());
  await page.locator('.device-flow__waiting .text-button', { hasText: '取消' }).click();
  await page.waitForSelector('#device-code', { state: 'detached', timeout: 10000 });
  await page.waitForTimeout(600);
  const primary = page.locator('.account-pane--microsoft > .button--primary');
  console.log('After cancel, primary enabled:', await primary.isEnabled(), 'text:', (await primary.innerText()).trim());
  console.log('Page errors:', errors.length ? errors.join('\n') : 'none');
} catch (error) {
  console.error('MS UI E2E FAILED:', error.message);
  console.error('Errors:', errors.join('\n'));
  await page.screenshot({ path: path.join(shots, 'ms-ui-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
