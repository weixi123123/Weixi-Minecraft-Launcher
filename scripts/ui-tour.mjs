import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const root = process.cwd();
const shots = path.join(root, 'shots');
const dataDir = path.join(shots, 'tour-data');
const gameDir = path.join(shots, 'tour-game');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(gameDir, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
const log = (...args) => console.log(...args);
const app = await electron.launch({
  executablePath: electronPath,
  args: ['.'],
  cwd: root,
  env: { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '' },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => {
  if (message.type() === 'error') errors.push(`console: ${message.text()}`);
});
const snap = async (name) => {
  await page.waitForTimeout(650);
  await page.screenshot({ path: path.join(shots, name) });
  log('shot:', name);
};
const nav = async (label) => {
  await page.locator('.nav-item', { hasText: label }).click();
  await page.waitForTimeout(500);
};

try {
  await page.waitForSelector('.app-shell', { timeout: 60000 });
  await page.waitForTimeout(1800);
  await snap('01-home-empty.png');

  // --- Offline account via the real UI ---
  await page.locator('.account-chip').click();
  await page.waitForSelector('.account-modal');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, '02-account-offline.png') });
  log('shot: 02-account-offline.png');
  await page.locator('#offline-name').fill('StarGazer');
  await page.locator('.account-pane--offline .button--primary').click();
  await page.waitForSelector('.account-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(700);
  await snap('03-home-with-account.png');
  log('sidebar account:', await page.locator('.account-chip__meta').innerText());

  // --- Microsoft tab ---
  await page.locator('.account-chip').click();
  await page.waitForSelector('.account-modal');
  await page.locator('.account-tabs button', { hasText: '微软正版' }).click();
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, '04-account-microsoft.png') });
  log('shot: 04-account-microsoft.png');
  await page.locator('.account-modal .modal-header .icon-button').click();
  await page.waitForSelector('.account-modal', { state: 'detached' });

  // --- Versions ---
  await nav('版本库');
  await page.waitForSelector('.version-row:not(.version-row--skeleton)', { timeout: 45000 });
  await snap('05-versions.png');
  log('versions count:', await page.locator('.version-row').count(), 'summary:', await page.locator('.library-overview').innerText());
  await page.locator('.versions-page .search-box input').fill('1.21.1');
  await page.waitForTimeout(500);
  const row121 = page.locator('.version-row').filter({ has: page.locator('.version-row__title strong', { hasText: /^1\.21\.1$/ }) }).first();
  await row121.click();
  await page.waitForSelector('.install-hero');
  await page.waitForTimeout(2200);
  await snap('06-install-modal-vanilla.png');
  await page.locator('.loader-tab', { hasText: 'Fabric' }).click();
  await page.waitForTimeout(1200);
  await snap('07-install-modal-fabric.png');
  await page.locator('.install-hero__close').click();
  await page.waitForSelector('.install-hero', { state: 'detached' });

  // --- Mods ---
  await nav('模组工坊');
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 45000 }).catch(async () => { log('mods did not load:', await page.locator('.browse-summary').innerText()); });
  await snap('08-mods-empty-target.png');
  log('mods summary:', await page.locator('.browse-summary').innerText());

  // --- Modpacks ---
  await nav('整合包');
  await page.waitForSelector('.pack-card:not(.pack-card--skeleton)', { timeout: 45000 }).catch(async () => { log('packs did not load:', await page.locator('.browse-summary').innerText()); });
  await snap('09-modpacks.png');
  if (await page.locator('.pack-card:not(.pack-card--skeleton)').count()) {
    await page.locator('.pack-card:not(.pack-card--skeleton)').first().click();
    await page.waitForSelector('.project-hero', { timeout: 30000 });
    await page.waitForTimeout(1200);
    await snap('10-modpack-project.png');
    await page.locator('.project-hero__close').click();
    await page.waitForSelector('.project-hero', { state: 'detached' });
  }

  // --- Settings ---
  await nav('设置');
  await page.waitForSelector('.settings-card');
  await page.waitForTimeout(900);
  await snap('11-settings-top.png');
  await page.locator('.settings-nav > button', { hasText: '外观与动效' }).click();
  await page.waitForTimeout(900);
  await snap('12-settings-appearance.png');

  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
} catch (error) {
  console.error('TOUR ERROR:', error.message);
  console.error('ERRORS:', errors.join('\n'));
  await page.screenshot({ path: path.join(shots, 'tour-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
