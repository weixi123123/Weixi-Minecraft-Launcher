import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findPackagedExe } from './packaged-exe.mjs';

const require = createRequire(import.meta.url);
const root = process.cwd();
const shots = path.join(root, 'shots');
const docs = path.join(root, 'docs', 'screenshots');
const dataDir = path.join(shots, 'companion-test-data');
const gameDir = path.join(shots, 'e2e-game');
fs.mkdirSync(shots, { recursive: true });
fs.mkdirSync(docs, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
const packaged = process.argv.includes('--packaged');
const executablePath = packaged ? findPackagedExe(root) : require('electron');
const app = await electron.launch({
  executablePath, args: packaged ? [] : ['.'], cwd: root,
  env: { ...process.env, STARISLE_USER_DATA: dataDir, STARISLE_GAME_DIR: gameDir, STARISLE_START_HIDDEN: '' },
  timeout: 60000,
});
const page = await app.firstWindow();
const errors = [];
page.on('pageerror', (error) => errors.push(`pageerror: ${error.message}`));
page.on('console', (message) => { if (message.type() === 'error') errors.push(`console: ${message.text()}`); });
const log = (...args) => console.log(...args);
const result = { checks: {}, errors };
const snap = () => page.evaluate(() => window.starisle.ai.get());
async function shot(name) { await page.waitForTimeout(420); await page.screenshot({ path: path.join(docs, name) }); }
async function waitSnapshot(predicate, timeout = 8000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const data = await snap();
    if (predicate(data)) return data;
    await page.waitForTimeout(120);
  }
  throw new Error('timed out waiting for AI state change');
}

try {
  await page.waitForSelector('.companion-orb', { timeout: 45000 });
  await page.waitForTimeout(1000);
  log('Default accent:', await page.evaluate(() => document.documentElement.dataset.accent), '| petals:', await page.locator('.sakura-petals span').count());
  if (await page.evaluate(() => document.documentElement.dataset.accent) !== 'sakura') throw new Error('default accent should be sakura');
  await page.screenshot({ path: path.join(docs, 'sakura-home.png') });

  const defaults = await snap();
  log('Defaults:', defaults.config.name, '| provider:', defaults.config.provider, '| model:', defaults.config.model, '| foods:', defaults.catalog.foods.length, '| jobs:', defaults.catalog.jobs.length);
  if (defaults.config.provider !== 'openai' || defaults.config.baseUrl !== 'https://api.deepseek.com/v1' || defaults.config.model !== 'deepseek-chat') throw new Error('DeepSeek should be the default provider');
  if (!defaults.config.persona.includes('DeepSeek 鲸鱼娘') || !defaults.config.persona.includes('自称本鱼')) throw new Error('default persona was not applied');
  if (defaults.catalog.foods.length < 15 || defaults.catalog.jobs.length < 8) throw new Error('catalog is too small');
  // This UI run has no API key; choose explicit local fallback so it is deterministic.
  await page.evaluate(() => window.starisle.ai.updateConfig({ provider: 'local' }));

  await page.locator('.companion-orb').click();
  await page.waitForSelector('.cstage__grid', { timeout: 10000 });
  await page.waitForTimeout(700);
  const character = page.locator('.cstage__character > img');
  const box = await character.evaluate((img) => ({ w: img.getBoundingClientRect().width, h: img.getBoundingClientRect().height, nw: img.naturalWidth, nh: img.naturalHeight }));
  log('Stage character:', JSON.stringify(box), '| centered in spotlight:', await page.locator('.cstage__spotlight .cstage__character').count());
  if (!box.w || box.nw !== 483 || box.nh !== 500) throw new Error('companion transparent image did not load in the AI page');
  await shot('companion-stage.png');

  // Petting: exactly +0.0001 each time.
  let before = await snap();
  await page.locator('.cstage__action', { hasText: '摸摸' }).click();
  let state = await waitSnapshot((data) => data.state.pets === before.state.pets + 1);
  const petDelta = Math.round((state.state.affection - before.state.affection) * 10000) / 10000;
  log('Pet 1: affection', before.state.affection, '->', state.state.affection, '| delta:', petDelta);
  if (petDelta !== 0.0001) throw new Error(`pet delta should be 0.0001, got ${petDelta}`);
  await page.waitForSelector('.cstage__character.act-happy', { timeout: 3000 }).catch(() => {});
  await shot('companion-pet.png');
  for (let i = 0; i < 9; i += 1) {
    await page.locator('.cstage__action', { hasText: '摸摸' }).click();
    state = await waitSnapshot((data) => data.state.pets === before.state.pets + i + 2);
  }
  log('After 10 pats: pets', state.state.pets, '| affection', state.state.affection.toFixed(4));

  // Play and rest with enforced cooldowns.
  before = state;
  await page.locator('.cstage__action', { hasText: '陪玩' }).click();
  state = await waitSnapshot((data) => data.state.cooldowns.playUntil > Date.now());
  log('Play: energy', before.state.energy, '->', state.state.energy, '| play cooldown seconds:', Math.ceil((state.state.cooldowns.playUntil - Date.now()) / 1000));
  if (state.state.energy !== before.state.energy - 12) throw new Error('play should cost 12 energy');
  if (!(await page.locator('.cstage__action', { hasText: '陪玩' }).isDisabled())) throw new Error('play button should be disabled during cooldown');
  before = state;
  await page.locator('.cstage__action', { hasText: '休息' }).click();
  state = await waitSnapshot((data) => data.state.cooldowns.restUntil > Date.now());
  log('Rest: energy', before.state.energy, '->', state.state.energy, '| rest cooldown seconds:', Math.ceil((state.state.cooldowns.restUntil - Date.now()) / 1000));
  if (state.state.energy !== Math.min(100, before.state.energy + 25)) throw new Error('rest should restore energy');

  // Food shop with many dishes, paid with coins.
  await page.locator('.cstage__action', { hasText: '喂食' }).click();
  await page.waitForSelector('.cstage__drawer--food');
  const foodCount = await page.locator('.cstage__food').count();
  log('Food shop items:', foodCount, '| coins:', state.state.coins);
  if (foodCount < 15) throw new Error('food shop should contain many dishes');
  await shot('companion-food-shop.png');
  before = state;
  await page.locator('.cstage__food', { hasText: '热腾腾白饭' }).click();
  state = await waitSnapshot((data) => data.state.coins === before.state.coins - 3 && data.state.fullness > before.state.fullness);
  log('Fed 热腾腾白饭: coins', before.state.coins, '->', state.state.coins, '| fullness', before.state.fullness, '->', state.state.fullness, '| provider:', state.messages.at(-1).provider);
  await page.waitForSelector('.cstage__character.act-eat', { timeout: 3000 }).catch(() => {});
  await shot('companion-eat.png');

  // Jobs: work by workload, costs energy, takes time; countdown then auto collect.
  await page.locator('.cstage__action', { hasText: '工作' }).click();
  await page.waitForSelector('.cstage__drawer--work');
  const jobCount = await page.locator('.cstage__job').count();
  const jobTexts = await page.locator('.cstage__job').allInnerTexts();
  log('Job count:', jobCount, '| first job:', jobTexts[0].replace(/\n+/g, ' | '));
  if (jobCount < 8) throw new Error('job list should contain many jobs');
  await shot('companion-jobs.png');
  before = state;
  await page.locator('.cstage__job', { hasText: '街角发传单' }).click();
  state = await waitSnapshot((data) => Boolean(data.state.work) && data.state.work.jobId === 'flyer');
  log('Started work:', state.state.work.jobName, '| load:', state.state.work.load, '| energy cost:', state.state.work.energyCost, '| duration target:', state.state.work.durationSec, 's | reward:', state.state.work.coins);
  if (state.state.energy !== before.state.energy - state.state.work.energyCost) throw new Error('work energy cost was not applied');
  await page.waitForSelector('.cstage__character.act-work', { timeout: 3000 });
  await shot('companion-work.png');
  // Open the work drawer to show active countdown.
  await page.locator('.cstage__action', { hasText: '工作' }).click();
  await page.waitForSelector('.cstage__drawer--work .cstage__active-work');
  await page.waitForTimeout(900);
  await page.screenshot({ path: path.join(docs, 'companion-working.png') });
  const started = Date.now();
  state = await waitSnapshot((data) => !data.state.work && data.state.jobsDone === 1, 30000);
  log('Work auto-collected after', ((Date.now() - started) / 1000).toFixed(1), 's additional wait | coins:', state.state.coins, '| jobsDone:', state.state.jobsDone);
  if (state.state.coins !== before.state.coins + 17) throw new Error('work reward mismatch (flyer should pay 17 coins)');
  await page.waitForTimeout(700);
  await shot('companion-work-done.png');

  // Chat (local fallback in this keyless UI test).
  const input = page.locator('.cstage__composer textarea');
  const prompt = '哼，本鱼今天乖不乖？';
  await input.fill(prompt);
  await input.press('Enter');
  state = await waitSnapshot((data) => data.messages.some((m) => m.content === prompt) && data.messages.at(-1)?.role === 'assistant');
  log('Chat reply:', state.messages.at(-1).content, '| provider:', state.messages.at(-1).provider);
  await shot('companion-chat.png');

  // Persona editing in Settings.
  await page.locator('.cstage__header-right button[aria-label="收起 AI 页面"]').click();
  await page.waitForSelector('.cstage', { state: 'detached' });
  await page.locator('.top-tab', { hasText: '设置' }).click();
  await page.waitForSelector('.settings-nav');
  await page.locator('.settings-nav > button', { hasText: 'AI 伙伴' }).click();
  await page.waitForSelector('#settings-ai');
  await page.waitForTimeout(650);
  await page.locator('#settings-ai').scrollIntoViewIfNeeded();
  await page.waitForTimeout(400);
  await shot('settings-ai.png');
  const personaValue = await page.locator('#ai-persona').inputValue();
  if (!personaValue.includes('DeepSeek 鲸鱼娘')) throw new Error('default persona not shown in settings');
  await page.locator('#ai-name').fill('小鱼');
  await page.locator('#ai-persona').fill('你是小鱼，一条爱吃小鱼干的测试角色，说话活泼又亲近。\n第二行：根据好感度改变语气。');
  await page.locator('#ai-greeting').fill('哼，主人终于来了！本鱼等你很久了。');
  await page.locator('button', { hasText: '保存 AI 伙伴设置' }).click();
  state = await waitSnapshot((data) => data.config.name === '小鱼' && data.config.persona.includes('爱吃小鱼干'), 8000);
  log('Persona saved:', state.config.name, '| length:', state.config.persona.length);
  await page.waitForTimeout(500);
  await shot('settings-ai-saved.png');
  await page.evaluate(() => window.starisle.ai.clearMessages());

  await page.locator('.top-tab', { hasText: '启动' }).click();
  await page.waitForSelector('.companion-orb');
  await page.waitForTimeout(500);
  await page.locator('.companion-orb').click();
  await page.waitForSelector('.cstage__grid', { timeout: 10000 });
  await page.waitForTimeout(500);
  const headerText = await page.locator('.cstage__brand').innerText();
  if (!headerText.includes('小鱼')) throw new Error('AI page did not pick up the edited name');
  if (!(await page.locator('.cstage__speech').innerText()).includes('主人终于来了')) throw new Error('AI page did not pick up the edited greeting');
  await shot('companion-persona.png');

  result.checks = { box, petDelta, foods: foodCount, jobs: jobCount, workReward: 17, providerDefault: defaults.config.provider };
  log('Page errors:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) throw new Error('page errors were reported');
  result.ok = true;
  fs.writeFileSync(path.join(shots, 'companion-result.json'), JSON.stringify(result, null, 2));
} catch (error) {
  console.error('COMPANION TEST FAILED:', error.message);
  result.ok = false; result.failure = error.message;
  fs.writeFileSync(path.join(shots, 'companion-result.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(shots, 'companion-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally {
  await app.close().catch(() => {});
}
