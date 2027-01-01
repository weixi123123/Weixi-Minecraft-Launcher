import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const electronPath = require('electron');
const root = process.cwd();
const shots = path.join(root, 'shots');
const dataDir = path.join(shots, 'showcase-data');
const gameDir = path.join(shots, 'e2e-game');
fs.rmSync(dataDir, { recursive: true, force: true });
fs.mkdirSync(shots, { recursive: true });
if (!fs.existsSync(path.join(gameDir, 'instances.json'))) {
  console.error('Missing e2e game data. Run the e2e install/loader scripts first.');
  process.exit(1);
}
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
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
const snap = async (name, delay = 650) => {
  await page.waitForTimeout(delay);
  await page.screenshot({ path: path.join(shots, name) });
  log('shot:', name);
};
const nav = async (label) => {
  await page.locator('.nav-item', { hasText: label }).click();
  await page.waitForTimeout(500);
};
const checks = {};

try {
  await page.waitForSelector('.app-shell', { timeout: 60000 });
  await page.waitForTimeout(1000);

  // Offline account via the real UI
  await page.locator('.account-chip').click();
  await page.waitForSelector('.account-pane--offline');
  await page.locator('#offline-name').fill('StarGazer');
  await page.locator('.account-pane--offline .button--primary').click();
  await page.waitForSelector('.account-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(4800);
  checks.account = await page.locator('.account-chip__meta strong').innerText();
  log('Account added:', checks.account);

  // Instances drawer
  await page.locator('.text-button--arrow', { hasText: '管理全部' }).click();
  await page.waitForSelector('.side-panel');
  await page.waitForTimeout(550);
  await page.screenshot({ path: path.join(shots, 'instances.png') });
  log('shot: instances.png');
  const fabricRow = page.locator('.instance-row').filter({ hasText: 'Fabric 0.20.1' }).first();
  const makeCurrent = fabricRow.locator('button', { hasText: '设为当前' });
  checks.instanceCount = await page.locator('.instance-row').count();
  if (await makeCurrent.count()) {
    await makeCurrent.click();
    await page.waitForSelector('.side-panel', { state: 'detached' });
  } else {
    await page.locator('.side-panel__header .icon-button').click();
    await page.waitForSelector('.side-panel', { state: 'detached' });
  }
  await page.waitForTimeout(700);
  checks.activeInstance = await page.locator('.sidebar__current strong').innerText();
  log('Instance count:', checks.instanceCount, 'active:', checks.activeInstance);
  await snap('home.png');

  // Launch via the real UI, inspect live logs, stop the game.
  await page.locator('.button--hero').click();
  await page.waitForSelector('.game-bar__pulse.is-running', { timeout: 60000 });
  log('Game running via UI launch.');
  await page.waitForTimeout(9500);
  await page.locator('.game-bar__button', { hasText: '日志' }).click();
  await page.waitForSelector('.log-drawer__header');
  await page.waitForFunction(() => document.querySelectorAll('.log-line').length > 8, null, { timeout: 25000 });
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(shots, 'logs.png') });
  log('shot: logs.png', 'log lines:', await page.locator('.log-line').count());
  checks.logLines = await page.locator('.log-line').count();
  await page.locator('.log-drawer__header-actions .icon-button[aria-label="关闭运行日志"]').click();
  await page.waitForSelector('.log-drawer__header', { state: 'detached' });
  await page.locator('.game-bar__button--danger').click();
  await page.waitForSelector('.game-bar', { state: 'detached', timeout: 20000 });
  log('Game stopped from UI, game-bar hidden.');
  await page.waitForTimeout(5000);

  // Mods page with target instance & mods
  await nav('模组工坊');
  await page.waitForSelector('.mod-card:not(.mod-card--skeleton)', { timeout: 45000 });
  await page.waitForTimeout(1800);
  await page.screenshot({ path: path.join(shots, 'mods.png') });
  log('shot: mods.png', 'target:', await page.locator('.target-select').inputValue());
  checks.modCountText = await page.locator('.target-bar__right .button').innerText();
  await page.locator('.target-bar__right .button').click();
  await page.waitForSelector('.mod-manager-modal');
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(shots, 'mod-manager.png') });
  log('shot: mod-manager.png', 'rows:', await page.locator('.mod-file-row').count());
  checks.modRows = await page.locator('.mod-file-row').count();
  await page.locator('.mod-manager-modal .modal-header .icon-button').click();
  await page.waitForSelector('.mod-manager-modal', { state: 'detached' });
  await page.waitForTimeout(350);
  await page.locator('.mod-card:not(.mod-card--skeleton)').first().click();
  await page.waitForSelector('.project-modal .project-hero', { timeout: 30000 });
  await page.waitForTimeout(1500);
  await page.screenshot({ path: path.join(shots, 'mod-detail.png') });
  log('shot: mod-detail.png');
  await page.locator('.project-hero__close').click();
  await page.waitForSelector('.project-modal', { state: 'detached' });

  // Modpacks
  await nav('整合包');
  await page.waitForSelector('.pack-card:not(.pack-card--skeleton)', { timeout: 45000 });
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(shots, 'modpacks.png') });
  log('shot: modpacks.png');

  // Versions + install modal (with installed loaders)
  await nav('版本库');
  await page.waitForSelector('.version-row:not(.version-row--skeleton)', { timeout: 45000 });
  await page.waitForTimeout(400);
  await page.screenshot({ path: path.join(shots, 'versions.png') });
  log('shot: versions.png');
  await page.locator('.versions-page .search-box input').fill('1.21.1');
  await page.waitForTimeout(600);
  const row = page.locator('.version-row').filter({ has: page.locator('.version-row__title strong', { hasText: /^1\.21\.1$/ }) }).first();
  await row.click();
  await page.waitForSelector('.install-hero');
  await page.waitForTimeout(2400);
  await page.locator('.loader-tab', { hasText: 'NeoForge' }).click();
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(shots, 'install.png') });
  log('shot: install.png', 'installed rows:', await page.locator('.installed-row').count());
  checks.installedRows = await page.locator('.installed-row').count();
  await page.locator('.install-hero__close').click();
  await page.waitForSelector('.install-hero', { state: 'detached' });

  // Settings + persistence test
  await nav('设置');
  await page.waitForSelector('.settings-card');
  await page.waitForTimeout(1100);
  await page.screenshot({ path: path.join(shots, 'settings.png') });
  log('shot: settings.png');
  await page.locator('.pill-options button', { hasText: /^12$/ }).click();
  await page.locator('.settings-heading__actions .button--primary').click();
  await page.waitForTimeout(1300);
  checks.savedConcurrency = await page.evaluate(async () => (await window.starisle.config.get()).downloadConcurrency);
  await page.locator('.accent-option', { hasText: '落日橙' }).click();
  await page.locator('.settings-heading__actions .button--primary').click();
  await page.waitForTimeout(1000);
  checks.accentAfterSave = await page.evaluate(() => document.documentElement.dataset.accent);
  await page.screenshot({ path: path.join(shots, 'accent-sunset.png') });
  // Restore defaults in this showcase profile
  await page.locator('.accent-option', { hasText: '潮汐青' }).click();
  await page.locator('.pill-options button', { hasText: /^8$/ }).click();
  await page.locator('.settings-heading__actions .button--primary').click();
  await page.waitForTimeout(1000);
  checks.restoredConcurrency = await page.evaluate(async () => (await window.starisle.config.get()).downloadConcurrency);
  log('SETTINGS CHECKS:', JSON.stringify({ savedConcurrency: checks.savedConcurrency, accentAfterSave: checks.accentAfterSave, restoredConcurrency: checks.restoredConcurrency }));
  if (checks.savedConcurrency !== 12 || checks.accentAfterSave !== 'sunset' || checks.restoredConcurrency !== 8) throw new Error('Settings persistence check failed');
  log('CHECKS:', JSON.stringify(checks));
  console.log('ERRORS:', errors.length ? errors.join('\n') : 'none');
  fs.writeFileSync(path.join(shots, 'showcase-result.json'), JSON.stringify({ checks, errors }, null, 2));
} catch (error) {
  console.error('SHOWCASE ERROR:', error.message);
  console.error('ERRORS:', errors.join('\n'));
  await page.screenshot({ path: path.join(shots, 'showcase-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
