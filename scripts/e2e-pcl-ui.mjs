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
const dataDir = path.join(shots, 'pcl-test-data');
const gameDir = path.join(shots, 'e2e-game');
const packaged = process.argv.includes('--packaged');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(docs, { recursive: true });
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
function makeSkinPng() {
  const size = 64;
  const pixels = Buffer.alloc(size * size * 4);
  const set = (x, y, r, g, b, a = 255) => {
    if (x < 0 || y < 0 || x >= size || y >= size) return;
    const i = (y * size + x) * 4;
    pixels[i] = r; pixels[i + 1] = g; pixels[i + 2] = b; pixels[i + 3] = a;
  };
  const rect = (x0, y0, w, h, r, g, b, a = 255) => { for (let y = y0; y < y0 + h; y += 1) for (let x = x0; x < x0 + w; x += 1) set(x, y, r, g, b, a); };
  rect(0, 16, 56, 16, 45, 45, 94);           // arms + legs base
  rect(16, 16, 24, 16, 92, 66, 146);          // torso
  rect(40, 16, 16, 16, 128, 94, 184);         // right arm
  rect(0, 16, 16, 16, 55, 51, 108);           // right leg
  rect(16, 48, 16, 16, 55, 51, 108);          // left leg
  rect(32, 48, 16, 16, 128, 94, 184);         // left arm
  rect(0, 0, 32, 16, 102, 64, 130);           // head hair sides/top
  rect(8, 8, 8, 8, 247, 203, 170);            // face
  rect(8, 8, 8, 2, 118, 74, 150);             // fringe
  rect(9, 12, 2, 2, 52, 37, 78); rect(13, 12, 2, 2, 52, 37, 78); // eyes
  rect(11, 14, 2, 1, 195, 113, 125);          // mouth
  rect(28, 8, 4, 8, 102, 64, 130);            // extra hair side
  rect(44, 47, 16, 16, 128, 94, 184);         // sleeve copy
  const raw = Buffer.alloc((size * 4 + 1) * size);
  for (let y = 0; y < size; y += 1) {
    raw[y * (size * 4 + 1)] = 0;
    pixels.copy(raw, y * (size * 4 + 1) + 1, y * size * 4, (y + 1) * size * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0); ihdr.writeUInt32BE(size, 4); ihdr[8] = 8; ihdr[9] = 6;
  const png = Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr), chunk('IDAT', zlib.deflateSync(raw)), chunk('IEND', Buffer.alloc(0)),
  ]);
  return { png, dataUrl: `data:image/png;base64,${png.toString('base64')}` };
}
const skin = makeSkinPng();
const skinFile = path.join(shots, 'weixi-test-skin.png');
fs.writeFileSync(skinFile, skin.png);

const app = await electron.launch({
  executablePath: packaged ? findPackagedExe(root) : require('electron'), args: packaged ? [] : ['.'], cwd: root,
  env: { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '' },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
const result = { checks: {}, errors };
const log = (...args) => console.log(...args);
try {
  await page.waitForSelector('.app-shell', { timeout: 45000 });
  await page.waitForTimeout(1300);
  log('App name:', await page.title(), '| brand:', (await page.locator('.topbar__brand-text strong').innerText()).trim());
  result.checks.brand = (await page.locator('.topbar__brand-text strong').innerText()).trim();
  const tabs = await page.locator('.top-tab').allInnerTexts();
  log('Top tabs:', tabs.join(' / '));
  if (!tabs.join(' ').includes('下载')) throw new Error('top navigation missing expected tabs');
  await page.screenshot({ path: path.join(docs, 'home.png') });

  // 1) Add an offline account through the new launch dock.
  await page.locator('.dock-account-info .dock-link').click();
  await page.waitForSelector('.account-modal');
  await page.locator('#offline-name').fill('WeixiTester');
  await page.locator('.account-pane--offline .button--primary').click();
  await page.waitForSelector('.account-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(500);
  log('Dock account:', await page.locator('.dock-account-info strong').innerText());
  result.checks.account = await page.locator('.dock-account-info strong').innerText();

  // 2) Download 1.21.1 again from the UI even though it is already installed.
  await page.locator('.top-tab', { hasText: '下载' }).click();
  await page.waitForSelector('.version-row:not(.version-row--skeleton)', { timeout: 30000 });
  await page.getByPlaceholder(/搜索版本号/).fill('1.21.1');
  await page.waitForTimeout(900);
  const row = page.locator('.version-row').filter({ has: page.locator('.version-row__title strong', { hasText: /^1\.21\.1$/ }) }).first();
  await row.waitFor({ timeout: 20000 });
  await row.click();
  await page.waitForSelector('.install-modal');
  await page.waitForTimeout(500);
  const repeatButton = page.locator('.install-modal__footer .button--primary');
  const repeatLabel = (await repeatButton.innerText()).trim();
  log('Repeat install button:', repeatLabel);
  if (!repeatLabel.includes('再次下载')) throw new Error(`expected repeat-download button, got: ${repeatLabel}`);
  if (await repeatButton.isDisabled()) throw new Error('repeat-download button is disabled');
  await page.screenshot({ path: path.join(docs, 'install-multiple.png') });
  const before = (await page.evaluate(() => window.starisle.instances.list())).instances;
  await repeatButton.click();
  await page.waitForSelector('.install-modal', { state: 'detached', timeout: 180000 });
  await page.waitForTimeout(900);
  const afterOne = await page.evaluate(() => window.starisle.instances.list());
  const copy2 = afterOne.instances.find((i) => i.id === '1.21.1-2');
  log('After first repeat:', afterOne.instances.length, 'instances, new active:', afterOne.activeId);
  if (!copy2 || afterOne.instances.length !== before.length + 1) throw new Error('first repeated install did not create a new instance');
  result.checks.multipleInstall = { firstCopy: copy2.id, name: copy2.name, versionId: copy2.versionId, total: afterOne.instances.length };

  // A second repeat via the same IPC/backend path creates yet another instance.
  const secondCopy = await page.evaluate(() => window.starisle.versions.install('1.21.1'));
  await page.waitForTimeout(800);
  const afterTwo = await page.evaluate(() => window.starisle.instances.list());
  log('After second repeat:', afterTwo.instances.length, 'instances, new active:', afterTwo.activeId, 'copy id:', secondCopy.id);
  if (secondCopy.id !== '1.21.1-3' || afterTwo.instances.length !== before.length + 2) throw new Error('second repeated install did not create a separate instance');
  result.checks.multipleInstall.secondCopy = secondCopy.id;
  await page.screenshot({ path: path.join(docs, 'home-after-repeat.png') });

  // 3) Change the offline account skin using the real file-pick IPC + dialog handler.
  await page.locator('.dock-avatar-button').click();
  await page.waitForSelector('.skin-modal');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(docs, 'skin-studio.png') });
  await app.evaluate(({ dialog }, filePath) => {
    dialog.showOpenDialog = async () => ({ canceled: false, filePaths: [filePath] });
  }, skinFile);
  await page.locator('.skin-upload').click();
  await page.waitForFunction(() => document.querySelector('.skin-upload__text strong')?.textContent?.includes('已选择新皮肤'), null, { timeout: 15000 });
  await page.locator('.skin-model-card', { hasText: '纤细' }).click();
  await page.waitForTimeout(550);
  const previewImg = page.locator('.skin-sheet img');
  await previewImg.waitFor({ timeout: 5000 });
  const dims = await previewImg.evaluate((img) => ({ complete: img.complete, width: img.naturalWidth, height: img.naturalHeight }));
  log('Skin preview image:', JSON.stringify(dims));
  if (dims.width !== 64 || dims.height !== 64) throw new Error('skin preview image did not load as 64x64');
  await page.screenshot({ path: path.join(docs, 'skin-studio-preview.png') });
  await page.locator('.skin-actions .button--primary').click();
  await page.waitForSelector('.skin-modal', { state: 'detached', timeout: 15000 });
  await page.waitForTimeout(700);
  const accountsAfterSkin = await page.evaluate(() => window.starisle.accounts.list());
  const saved = accountsAfterSkin.accounts.find((a) => a.name === 'WeixiTester');
  if (!saved?.skin?.dataUrl || saved.skin.model !== 'slim') throw new Error('offline skin was not persisted');
  if (!(await page.locator('.dock-avatar-button .player-avatar--skin svg image').count())) throw new Error('dock avatar did not render the custom skin');
  log('Saved skin:', saved.skin.model, saved.skin.legacy ? 'legacy' : 'modern', saved.skin.fileName);
  result.checks.skin = { model: saved.skin.model, fileName: saved.skin.fileName, legacy: saved.skin.legacy };
  await page.locator('.dock-avatar-button').click();
  await page.waitForSelector('.skin-modal');
  await page.waitForTimeout(600);
  await page.screenshot({ path: path.join(docs, 'skin-studio-saved.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);
  await page.locator('.dock-link').click();
  await page.waitForSelector('.account-modal');
  await page.waitForTimeout(500);
  const savedAvatar = await page.locator('.account-row .player-avatar--skin').count();
  log('Account row custom skin avatar:', savedAvatar);
  if (!savedAvatar) throw new Error('account row did not show custom skin avatar');
  await page.screenshot({ path: path.join(docs, 'account-skin.png') });
  await page.keyboard.press('Escape');
  await page.waitForTimeout(350);

  // 4) Make sure the remaining top tabs render.
  for (const [label, name] of [['模组', 'mods'], ['整合包', 'modpacks'], ['设置', 'settings']]) {
    await page.locator('.top-tab', { hasText: label }).click();
    await page.waitForTimeout(650);
    await page.screenshot({ path: path.join(docs, `${name}.png`) });
    log('Page ok:', label);
  }
  const aboutText = await page.locator('.settings-about__brand').innerText().catch(() => '');
  if (!aboutText.includes('Weixi Minecraft Launcher')) throw new Error('about section is missing the new product name');
  log('Errors:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) throw new Error('page errors were reported');
  result.ok = true;
  fs.writeFileSync(path.join(shots, 'pcl-ui-result.json'), JSON.stringify(result, null, 2));
} catch (error) {
  console.error('PCL UI TEST FAILED:', error.message);
  result.ok = false;
  result.failure = error.message;
  fs.writeFileSync(path.join(shots, 'pcl-ui-result.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(shots, 'pcl-ui-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close();
}
