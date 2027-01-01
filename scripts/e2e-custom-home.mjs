import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import zlib from 'node:zlib';
import { createRequire } from 'node:module';
import { findPackagedExe } from './packaged-exe.mjs';

const require = createRequire(import.meta.url);
const root = process.cwd();
const shots = path.join(root, 'shots');
const docs = path.join(root, 'docs', 'screenshots');
const dataDir = path.join(shots, 'custom-home-data');
const gameDir = path.join(shots, 'e2e-game');
const fixtures = path.join(shots, 'custom-home-assets');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(docs, { recursive: true });
fs.mkdirSync(fixtures, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });

function crc32(buffer) {
  let crc = 0xffffffff;
  for (const byte of buffer) {
    crc ^= byte;
    for (let k = 0; k < 8; k += 1) crc = (crc >>> 1) ^ (0xedb88320 & -(crc & 1));
  }
  return (crc ^ 0xffffffff) >>> 0;
}
function chunk(type, data) {
  const length = Buffer.alloc(4); length.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4); crc.writeUInt32BE(crc32(body));
  return Buffer.concat([length, body, crc]);
}
function makeImage(file, width, height, paint) {
  const pixels = Buffer.alloc(width * height * 4);
  for (let y = 0; y < height; y += 1) {
    for (let x = 0; x < width; x += 1) {
      const [r, g, b, a = 255] = paint(x, y, width, height);
      const i = (y * width + x) * 4;
      pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = a;
    }
  }
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y += 1) {
    raw[y * (width * 4 + 1)] = 0;
    pixels.copy(raw, y * (width * 4 + 1) + 1, y * width * 4, (y + 1) * width * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  fs.writeFileSync(file, png);
  return file;
}
function makeWav(file, seconds = 1.25, frequency = 440) {
  const sampleRate = 22050;
  const samples = Math.round(sampleRate * seconds);
  const data = Buffer.alloc(samples * 2);
  for (let i = 0; i < samples; i += 1) {
    const t = i / sampleRate;
    const env = Math.min(1, t / 0.02) * Math.min(1, (seconds - t) / 0.06);
    data.writeInt16LE(Math.round(Math.sin(2 * Math.PI * frequency * t) * 2400 * env), i * 2);
  }
  const header = Buffer.alloc(44);
  header.write('RIFF', 0, 'ascii'); header.writeUInt32LE(36 + data.length, 4); header.write('WAVE', 8, 'ascii');
  header.write('fmt ', 12, 'ascii'); header.writeUInt32LE(16, 16); header.writeUInt16LE(1, 20); header.writeUInt16LE(1, 22);
  header.writeUInt32LE(sampleRate, 24); header.writeUInt32LE(sampleRate * 2, 28); header.writeUInt16LE(2, 32); header.writeUInt16LE(16, 34);
  header.write('data', 36, 'ascii'); header.writeUInt32LE(data.length, 40);
  fs.writeFileSync(file, Buffer.concat([header, data]));
  return file;
}

const bgFile = makeImage(path.join(fixtures, 'weixi-sunset-bg.png'), 960, 600, (x, y, w, h) => {
  const t = y / h; const u = x / w;
  return [Math.round(20 + 170 * u * (1 - t) + 70 * t), Math.round(35 + 80 * u), Math.round(90 + 110 * (1 - t)), 255];
});
const imgOne = makeImage(path.join(fixtures, 'weixi-island.png'), 640, 400, (x, y, w, h) => {
  const wave = Math.sin(x / 35) * 20;
  if (y > h * 0.58 + wave) return [32, 122, 168, 255];
  const cloud = Math.sin(x / 63 + y / 40) > 0.72 ? 28 : 0;
  return [Math.min(255, 17 + cloud + Math.round(40 * y / h)), 46 + cloud + Math.round(92 * y / h), 92 + cloud + Math.round(96 * y / h), 255];
});
const imgTwo = makeImage(path.join(fixtures, 'weixi-night.png'), 640, 520, (x, y, w, h) => {
  const star = ((x * 13 + y * 7) % 97 === 0) ? 180 : 0;
  const moon = Math.hypot(x - w * 0.7, y - h * 0.32) < 50 ? 70 : 0;
  return [Math.min(255, 72 + star + moon * 0.6), Math.min(255, 54 + star + moon * 0.65), Math.min(255, 134 + star + moon * 0.45), 255];
});
const imgAlt = makeImage(path.join(fixtures, 'weixi-lights.png'), 640, 400, (x, y, w, h) => {
  const ribbon = Math.sin((x + y) / 55) * 35;
  return [Math.min(255, 196 + ribbon), Math.min(255, 110 + ribbon / 2), Math.min(255, 170 - ribbon / 2), 255];
});
const audioFile = makeWav(path.join(fixtures, 'weixi-chime.wav'));

const electronPath = require('electron');
const packaged = process.argv.includes('--packaged');
const executablePath = packaged ? findPackagedExe(root) : electronPath;
const launchArgs = packaged ? [] : ['.'];
const env = { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '' };
let app = await electron.launch({ executablePath, args: launchArgs, cwd: root, env, timeout: 60000 });
let page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
const log = (...args) => console.log(...args);
const result = { checks: {}, errors };
async function shoot(name) { await page.waitForTimeout(550); await page.screenshot({ path: path.join(docs, name) }); }
async function clearToasts() {
  for (let i = 0; i < 5; i += 1) {
    const close = page.locator('.toast__close').first();
    if (!(await close.count())) break;
    await close.click({ timeout: 1000 }).catch(() => {});
    await page.waitForTimeout(160);
  }
}

try {
  await page.waitForSelector('.app-shell', { timeout: 45000 });
  await page.waitForTimeout(1000);
  const visibleText = await page.locator('.home-page').innerText();
  const homeCardsBefore = await page.locator('.home-media-card').count();
  const heroCountBefore = await page.locator('.hero').count();
  const sectionCountBefore = await page.locator('.home-section').count();
  log('Home restored modules: hero =', heroCountBefore, '| sections =', sectionCountBefore, '| custom cards =', homeCardsBefore, '| text has 我的游戏 / 探索更多:', visibleText.includes('我的游戏') && visibleText.includes('探索更多'));
  if (heroCountBefore !== 1 || sectionCountBefore !== 2 || !visibleText.includes('我的游戏') || !visibleText.includes('探索更多')) throw new Error('restored homepage modules are missing');
  if (homeCardsBefore !== 0 || (await page.locator('.home-custom-canvas').count()) !== 0) throw new Error('custom image canvas should be empty before adding images');
  log('Companion orb present:', await page.locator('.companion-orb').count(), '| default accent:', await page.evaluate(() => document.documentElement.dataset.accent), '| petals:', await page.locator('.sakura-petals span').count());
  if (!(await page.locator('.companion-orb').count())) throw new Error('AI companion orb is missing from the home page');
  const navTabs = (await page.locator('.top-tab').allInnerTexts()).join(' ');
  log('Top tabs:', navTabs);
  await shoot('custom-home-empty.png');

  // Every restored module can be switched off / on from Settings → 主页模块.
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.settings-nav');
  await page.locator('.settings-nav > button', { hasText: '主页模块' }).click();
  await page.waitForSelector('#settings-home-modules');
  await page.waitForTimeout(600);
  await page.locator('#settings-home-modules').scrollIntoViewIfNeeded();
  await page.waitForTimeout(350);
  await shoot('settings-home-modules.png');
  await page.locator('#settings-home-modules .home-module-actions .button', { hasText: '全部关闭' }).click();
  await page.locator('.settings-heading__actions .button--primary', { hasText: '保存设置' }).click();
  await page.waitForFunction(async () => {
    const c = await window.starisle.config.get();
    return c.homeShowHero === false && c.homeShowGames === false && c.homeShowExplore === false && c.homeShowCustom === false;
  }, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.home-heading');
  await page.waitForTimeout(500);
  const hidden = { hero: await page.locator('.hero').count(), sections: await page.locator('.home-section').count(), custom: await page.locator('.home-custom-canvas').count() };
  log('After switching all modules off:', JSON.stringify(hidden));
  if (hidden.hero || hidden.sections || hidden.custom) throw new Error('module switches did not hide the homepage windows');
  await shoot('home-all-modules-hidden.png');
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.settings-nav');
  await page.locator('.settings-nav > button', { hasText: '主页模块' }).click();
  await page.waitForSelector('#settings-home-modules');
  await page.locator('#settings-home-modules .home-module-actions .button', { hasText: '全部开启' }).click();
  await page.locator('.settings-heading__actions .button--primary', { hasText: '保存设置' }).click();
  await page.waitForFunction(async () => {
    const c = await window.starisle.config.get();
    return c.homeShowHero === true && c.homeShowGames === true && c.homeShowExplore === true && c.homeShowCustom === true;
  }, null, { timeout: 15000 });
  await page.waitForTimeout(300);
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.hero');
  if ((await page.locator('.home-section').count()) !== 2) throw new Error('module switches did not restore the homepage windows');
  log('Module switches restored hero + 2 sections: true');
  await clearToasts();

  // Queue all native file picker responses: background, image 1, image 2, alt image, audio.
  await app.evaluate(({ dialog }, queue) => {
    globalThis.__weixiHomeQueue = queue.slice();
    dialog.showOpenDialog = async () => {
      const next = globalThis.__weixiHomeQueue.shift();
      return next ? { canceled: false, filePaths: [next] } : { canceled: true, filePaths: [] };
    };
  }, [bgFile, imgOne, imgTwo, imgAlt, audioFile]);

  // Custom page management now lives in Settings → 自定义页面.
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.settings-nav');
  await page.locator('.settings-nav > button', { hasText: '自定义页面' }).click();
  await page.waitForSelector('.homepage-editor');
  await page.waitForTimeout(650);
  const editorEmptyText = await page.locator('.homepage-editor').innerText();
  if (!editorEmptyText.includes('还没有自定义图片') || !editorEmptyText.includes('不会出现自定义画板')) throw new Error('Settings should explain the empty custom image canvas');
  await shoot('settings-custom-page-empty.png');

  // Replace the app background with our own image from Settings.
  await page.locator('.homepage-editor__actions .button', { hasText: '用自己的图片替换背景' }).click();
  await page.waitForSelector('.app-shell.has-custom-bg', { timeout: 15000 });
  await page.waitForTimeout(700);
  log('Custom background active:', await page.evaluate(() => Boolean(document.querySelector('.app-custom-bg')?.getAttribute('style')?.includes('data:image/png'))));
  await shoot('custom-home-background.png');

  // Add two images from the Settings editor (not from the startup page).
  await page.locator('.homepage-editor__actions .button--primary', { hasText: '添加图片' }).click();
  await page.waitForFunction(() => document.querySelectorAll('.homepage-edit-card').length === 1, null, { timeout: 15000 });
  await page.locator('.homepage-edit-add').click();
  await page.waitForFunction(() => document.querySelectorAll('.homepage-edit-card').length === 2, null, { timeout: 15000 });
  await page.waitForTimeout(500);
  log('Added images in Settings:', await page.locator('.homepage-edit-card').count());

  // Configure click effect on the first image through EffectModal.
  await page.locator('.homepage-edit-card').first().locator('.home-edit-effect').click();
  await page.waitForSelector('.effect-modal');
  await page.locator('.effect-choice').first().locator('.effect-select').click();
  await page.waitForFunction(() => document.querySelector('.effect-choice .effect-select__text strong')?.textContent?.includes('更换切换图片'), null, { timeout: 15000 });
  await page.locator('.effect-choice').nth(1).locator('.effect-select').click();
  await page.waitForFunction(() => document.querySelectorAll('.effect-select__text strong')[1]?.textContent?.includes('更换音频'), null, { timeout: 15000 });
  await page.waitForTimeout(400);
  await shoot('effect-editor.png');
  await page.locator('.effect-actions .button--primary', { hasText: '保存点击效果' }).click();
  await page.waitForSelector('.effect-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(500);
  await clearToasts();
  await shoot('settings-custom-page.png');
  await page.locator('.homepage-editor__actions .button', { hasText: '在启动页查看' }).click();
  await page.waitForSelector('.home-media-card', { timeout: 15000 });
  await page.waitForTimeout(700);
  const homeAfterSetup = await page.locator('.home-page').innerText();
  if (homeAfterSetup.includes('我的实例') || homeAfterSetup.includes('把这里变成你的专属页面') || !homeAfterSetup.includes('我的游戏') || !homeAfterSetup.includes('探索更多')) throw new Error('home page modules are not in the expected restored state');
  log('Home after setup: hero =', await page.locator('.hero').count(), '| sections =', await page.locator('.home-section').count(), '| custom cards =', await page.locator('.home-media-card').count(), '| editor bar =', await page.locator('.home-editor-bar').count());
  if ((await page.locator('.hero').count()) !== 1 || (await page.locator('.home-section').count()) !== 2 || (await page.locator('.home-editor-bar').count()) !== 0) throw new Error('home after setup is not showing restored modules plus configured custom images');
  const imageBoxes = await page.locator('.home-media-card__view img').evaluateAll((imgs) => imgs.map((img) => ({ w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, nw: img.naturalWidth, nh: img.naturalHeight })));
  log('Pure-image card boxes:', JSON.stringify(imageBoxes.map((b) => `${Math.round(b.w)}x${Math.round(b.h)} (natural ${b.nw}x${b.nh})`)));
  const pureText = await page.locator('.home-media-card').allInnerTexts();
  if (pureText.some((text) => text.trim().length > 0)) throw new Error('image cards should not contain caption text');
  if (await page.locator('.home-media-card__footer, .home-media-card__hint, .home-media-card__nowplaying').count()) throw new Error('extra text overlays remain on pure-image cards');
  if (Math.abs(imageBoxes[0].h - imageBoxes[1].h) < 20) throw new Error('image card heights should follow each image aspect ratio');
  for (const box of imageBoxes) if (Math.abs(box.w / box.h - box.nw / box.nh) > 0.02) throw new Error('image aspect ratio was not preserved');
  await shoot('custom-home-dark.png');

  const firstCard = page.locator('.home-media-card').first();
  const beforeSrc = await firstCard.locator('.home-media-card__view img').getAttribute('src');
  const started = Date.now();
  await firstCard.locator('.home-media-card__view').click();
  await page.waitForSelector('.home-media-card.is-playing', { timeout: 5000 });
  await page.waitForTimeout(420);
  const playingSrc = await firstCard.locator('.home-media-card__view img').getAttribute('src');
  log('Click switched image:', beforeSrc !== playingSrc, '| caption/overlay count:', await firstCard.locator('.home-media-card__footer, .home-media-card__nowplaying').count());
  await shoot('custom-home-playing.png');
  await page.waitForSelector('.home-media-card.is-playing', { state: 'detached', timeout: 8000 });
  await page.waitForTimeout(420);
  const restoredSrc = await firstCard.locator('.home-media-card__view img').getAttribute('src');
  const playedMs = Date.now() - started;
  log('Restored original image after audio ended:', restoredSrc === beforeSrc, `| around ${playedMs} ms`);
  if (playingSrc === beforeSrc || restoredSrc !== beforeSrc) throw new Error('click-to-switch image did not behave as expected');
  result.checks.clickEffect = { switched: true, restored: true, playedMs };

  // Persistence across restart.
  const saved = await page.evaluate(() => window.starisle.home.get());
  if (saved.items.length !== 2 || !saved.background || !saved.items[0].clickImage || !saved.items[0].audio) throw new Error('home page data was not saved');
  await app.close();
  app = await electron.launch({ executablePath, args: launchArgs, cwd: root, env, timeout: 60000 });
  page = await app.firstWindow();
  page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
  page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
  await page.waitForSelector('.home-media-card', { timeout: 45000 });
  await page.waitForTimeout(900);
  log('Reloaded custom page:', await page.locator('.home-media-card').count(), 'images | background:', await page.locator('.app-shell.has-custom-bg').count());
  if (await page.locator('.home-media-card').count() !== 2 || !(await page.locator('.app-shell.has-custom-bg').count())) throw new Error('custom page did not survive restart');
  const restoredFirst = page.locator('.home-media-card').first();
  await restoredFirst.locator('.home-media-card__view').click();
  await page.waitForSelector('.home-media-card.is-playing', { timeout: 5000 });
  await page.waitForSelector('.home-media-card.is-playing', { state: 'detached', timeout: 8000 });
  log('Effect works after restart: true');
  result.checks.persistence = true;

  // Switch to the light theme through Settings -> 外观与动效 -> 保存设置.
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.theme-option--light', { timeout: 15000 });
  await page.locator('.theme-option--light').scrollIntoViewIfNeeded();
  await page.locator('.theme-option--light').click();
  await page.locator('.settings-heading__actions .button--primary', { hasText: '保存设置' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'light' && document.documentElement.dataset.motion !== undefined, null, { timeout: 15000 });
  await page.waitForTimeout(650);
  log('Theme dataset:', await page.evaluate(() => document.documentElement.dataset.theme), '| config theme:', await page.evaluate(async () => (await window.starisle.config.get()).theme));
  await clearToasts();
  await page.evaluate(() => document.querySelector('.content-scroll')?.scrollTo({ top: 0 }));
  await page.waitForTimeout(400);
  await shoot('light-settings.png');
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.home-media-card');
  await page.waitForTimeout(650);
  await shoot('light-home.png');
  await page.locator('.top-tab', { hasText: '下载' }).click();
  await page.waitForTimeout(850);
  await shoot('light-versions.png');
  await page.locator('.top-tab', { hasText: '模组' }).click();
  await page.waitForTimeout(900);
  await shoot('light-mods.png');
  await page.locator('.top-tab', { hasText: '整合包' }).click();
  await page.waitForTimeout(900);
  await shoot('light-modpacks.png');

  // Visit a modal in light theme for a visual check.
  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.home-media-card');
  await page.locator('.dock-account-info .dock-link').click();
  await page.waitForSelector('.account-modal');
  await page.waitForTimeout(600);
  await shoot('light-account-modal.png');
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);

  // Switch back to dark and verify both theme values persist correctly.
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.theme-option--dark');
  await page.locator('.theme-option--dark').scrollIntoViewIfNeeded();
  await page.locator('.theme-option--dark').click();
  await page.locator('.settings-heading__actions .button--primary', { hasText: '保存设置' }).click();
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark', null, { timeout: 15000 });
  log('Theme returned to dark: true');
  result.checks.theme = 'dark/light switch verified';
  log('Page errors:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) throw new Error('page errors were reported');
  result.ok = true;
  fs.writeFileSync(path.join(shots, 'custom-home-result.json'), JSON.stringify(result, null, 2));
} catch (error) {
  console.error('CUSTOM HOME TEST FAILED:', error.message);
  result.ok = false; result.failure = error.message;
  fs.writeFileSync(path.join(shots, 'custom-home-result.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(shots, 'custom-home-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
}
