import { _electron as electron } from 'playwright';
import http from 'node:http';
import fs from 'node:fs';
import path from 'node:path';
import os from 'node:os';
import crypto from 'node:crypto';
import { createRequire } from 'node:module';
import { findPackagedExe } from './packaged-exe.mjs';

/**
 * End-to-end GitHub-release update check against a local HTTP fixture.
 * WCL_UPDATE_MANIFEST_URL is a development/test override; production builds read
 * the manifest from GitHub Releases: /<owner>/<repo>/releases/latest/download/latest.json.
 */
const require = createRequire(import.meta.url);
const root = process.cwd();
const shots = path.join(root, 'shots');
const docs = path.join(root, 'docs', 'screenshots');
const dataDir = path.join(shots, 'update-test-data');
const gameDir = path.join(shots, 'e2e-game');
const downloadDir = path.join(shots, 'update-download-test');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(docs, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
fs.rmSync(downloadDir, { recursive: true, force: true });

const payload = Buffer.concat([Buffer.from('MZ'), crypto.randomBytes(2 * 1024 * 1024 + 12345)]);
const digest = crypto.createHash('sha256').update(payload).digest('hex');
let manifestVersion = '1.0.5';
let manifestRequests = 0;
const server = http.createServer((req, res) => {
  if (req.url === '/latest.json') {
    manifestRequests += 1;
    res.writeHead(200, { 'Content-Type': 'application/json' });
    res.end(JSON.stringify({
      schema: 1, version: manifestVersion, tag: `v${manifestVersion}`, releasedAt: '2027-01-02T00:00:00.000Z',
      notes: '## v1.0.5 更新内容\n\n- 新增 GitHub Releases 检查更新\n- 支持下载、SHA-256 校验与启动安装程序\n- 修复若干问题',
      releaseUrl: 'https://github.com/example/weixi-minecraft-launcher/releases/tag/v1.0.5',
      installer: { file: 'Weixi-Minecraft-Launcher-Setup-1.0.5.exe', url: `${base}/installer.exe`, size: payload.length, sha256: digest },
    }));
    return;
  }
  if (req.url === '/installer.exe') {
    res.writeHead(200, { 'Content-Type': 'application/octet-stream', 'Content-Length': payload.length });
    const chunk = 256 * 1024;
    let offset = 0;
    const send = () => {
      if (res.destroyed) return;
      if (offset >= payload.length) { res.end(); return; }
      res.write(payload.subarray(offset, offset + chunk));
      offset += chunk;
      setTimeout(send, 20);
    };
    send();
    return;
  }
  res.writeHead(404); res.end('not found');
});
await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
const base = `http://127.0.0.1:${server.address().port}`;
const packaged = process.argv.includes('--packaged');
const app = await electron.launch({
  executablePath: packaged ? findPackagedExe(root) : require('electron'), args: packaged ? [] : ['.'], cwd: root,
  env: {
    ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '',
    WCL_UPDATE_MANIFEST_URL: `${base}/latest.json`, WCL_UPDATE_REPO: 'example/weixi-minecraft-launcher', WCL_UPDATE_TEMP_DIR: downloadDir,
  },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
const log = (...args) => console.log(...args);
const result = { checks: {}, errors };
try {
  await page.waitForSelector('.app-shell', { timeout: 45000 });
  await page.waitForSelector('.update-banner', { timeout: 15000 });
  await page.waitForTimeout(650);
  const banner = (await page.locator('.update-banner').innerText()).replace(/\s+/g, ' ');
  log('Boot auto-check banner:', banner);
  if (!banner.includes('v1.0.5')) throw new Error('update banner is missing');
  await page.screenshot({ path: path.join(docs, 'update-banner.png') });

  await page.locator('.update-banner').click();
  await page.waitForSelector('#settings-updates', { timeout: 15000 });
  await page.waitForSelector('#settings-updates .update-card', { timeout: 15000 });
  await page.waitForTimeout(650);
  await page.locator('#settings-updates').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  const card = (await page.locator('#settings-updates .update-card').innerText()).replace(/\s+/g, ' ');
  log('Update card:', card.slice(0, 160));
  if (!card.includes('发现新版本') || !card.includes('1.0.5') || !card.includes('SHA-256')) throw new Error('update card content is incomplete');
  const repoText = await page.locator('.update-panel__version small').innerText();
  log('Settings current version / repo:', await page.locator('.update-panel__version strong').innerText(), '|', repoText);
  if (!repoText.includes('example/weixi-minecraft-launcher')) throw new Error('repository label is missing');
  const autoSwitch = page.locator('#settings-updates button[aria-label="启动时自动检查更新"]');
  if ((await autoSwitch.getAttribute('aria-checked')) !== 'true') throw new Error('auto-update check should default to on');
  await page.screenshot({ path: path.join(docs, 'settings-updates.png') });

  // Manual check button triggers a fresh manifest request.
  const beforeManual = manifestRequests;
  await page.locator('#settings-updates .update-panel__hero .button', { hasText: '检查更新' }).click();
  await page.waitForTimeout(900);
  if (manifestRequests <= beforeManual) throw new Error('manual check did not request the manifest');
  if (!(await page.locator('#settings-updates .update-card').count())) throw new Error('manual check lost the available update');
  log('Manual check requested fresh manifest:', manifestRequests - beforeManual, 'request(s)');

  // Download through the real IPC path, capturing progress events; do not launch the fixture installer.
  await page.evaluate(() => {
    window.__wclProgress = [];
    window.__wclUnlisten = window.starisle.update.onProgress((event) => window.__wclProgress.push(event));
  });
  const downloaded = await page.evaluate(() => window.starisle.update.download());
  const progress = await page.evaluate(() => window.__wclProgress);
  log('Downloaded:', JSON.stringify({ version: downloaded.version, size: downloaded.size, sha256Prefix: downloaded.sha256.slice(0, 12), progressEvents: progress.length, phases: [...new Set(progress.map((p) => p.phase))] }));
  if (downloaded.version !== '1.0.5' || downloaded.size !== payload.length) throw new Error('download result mismatch');
  if (downloaded.sha256 !== digest) throw new Error('downloaded SHA-256 mismatch');
  for (const phase of ['downloading', 'verifying', 'ready']) if (!progress.some((p) => p.phase === phase)) throw new Error(`missing progress phase: ${phase}`);
  const onDisk = fs.readFileSync(downloaded.filePath);
  if (crypto.createHash('sha256').update(onDisk).digest('hex') !== digest) throw new Error('downloaded file on disk is corrupt');
  if (fs.existsSync(`${downloaded.filePath}.download`)) throw new Error('partial download file was left behind');
  const info = await page.evaluate(() => window.starisle.update.getInfo());
  if (!info.downloaded || info.downloaded.version !== '1.0.5') throw new Error('getInfo does not report the verified download');
  log('Downloaded file:', downloaded.filePath);

  // Leave settings and return so the panel reads the verified downloaded state from main.
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.home-page');
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('#settings-updates');
  await page.waitForSelector('#settings-updates .update-card');
  await page.waitForTimeout(650);
  await page.locator('#settings-updates').scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  const readyText = await page.locator('#settings-updates .update-card__actions').innerText();
  log('Ready state action:', readyText.replace(/\s+/g, ' '));
  if (!readyText.includes('安装更新并重启')) throw new Error('verified download is not offered for installation');
  await page.screenshot({ path: path.join(docs, 'settings-updates-ready.png') });

  // Auto-check switch: turn off, save, reload home -> no banner should appear.
  await page.locator('#settings-updates button[aria-label="启动时自动检查更新"]').click();
  await page.locator('.settings-heading__actions .button--primary', { hasText: '保存设置' }).click();
  await page.waitForFunction(async () => (await window.starisle.config.get()).autoUpdateCheck === false, null, { timeout: 15000 });
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.home-page');
  await page.waitForTimeout(1100);
  const bannerAfterOff = await page.locator('.update-banner').count();
  log('Auto-check off: saved config, home update banner count =', bannerAfterOff);
  if (bannerAfterOff !== 0) throw new Error('auto-check-off should hide the update banner');

  // Up-to-date path via manual check.
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('#settings-updates');
  await page.waitForTimeout(500);
  manifestVersion = '1.0.4';
  await page.locator('#settings-updates .update-panel__hero .button', { hasText: '检查更新' }).click();
  await page.waitForFunction(() => document.querySelector('#settings-updates .update-result--ok')?.textContent?.includes('已是最新版本'), null, { timeout: 15000 });
  log('Up-to-date state shown:', (await page.locator('#settings-updates .update-result--ok').innerText()).replace(/\s+/g, ' '));
  await page.screenshot({ path: path.join(docs, 'settings-updates-latest.png') });
  log('Page errors:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) throw new Error('page errors were reported');
  result.ok = true; result.checks = { version: downloaded.version, size: downloaded.size, sha256: digest, progressEvents: progress.length, manifestRequests };
  fs.writeFileSync(path.join(shots, 'update-result.json'), JSON.stringify(result, null, 2));
} catch (error) {
  console.error('UPDATE TEST FAILED:', error.message);
  result.ok = false; result.failure = error.message;
  fs.writeFileSync(path.join(shots, 'update-result.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(shots, 'update-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
  await new Promise((resolve) => server.close(resolve));
}
