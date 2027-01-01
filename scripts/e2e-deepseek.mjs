import { _electron as electron } from 'playwright';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';
import { findPackagedExe } from './packaged-exe.mjs';

/**
 * Real DeepSeek integration test. Requires DEEPSEEK_API_KEY in the environment.
 * The key is never printed and never written to the test config as plaintext.
 */
const require = createRequire(import.meta.url);
const root = process.cwd();
const shots = path.join(root, 'shots');
const docs = path.join(root, 'docs', 'screenshots');
const dataDir = path.join(shots, 'deepseek-test-data');
const gameDir = path.join(shots, 'e2e-game');
const apiKey = process.env.DEEPSEEK_API_KEY;
if (!apiKey) { console.error('DEEPSEEK_API_KEY is required'); process.exit(2); }
fs.mkdirSync(shots, { recursive: true });
fs.rmSync(dataDir, { recursive: true, force: true });
const packaged = process.argv.includes('--packaged');
const app = await electron.launch({
  executablePath: packaged ? findPackagedExe(root) : require('electron'), args: packaged ? [] : ['.'], cwd: root,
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
async function waitReply(predicate, timeout = 45000) {
  const started = Date.now();
  while (Date.now() - started < timeout) {
    const data = await snap();
    if (predicate(data)) return data;
    await page.waitForTimeout(200);
  }
  throw new Error('timed out waiting for DeepSeek reply');
}
try {
  await page.waitForSelector('.companion-orb', { timeout: 45000 });
  await page.evaluate((key) => window.starisle.ai.updateConfig({ apiKey: key }), apiKey);
  const configured = await snap();
  log('Configured:', configured.config.provider, configured.config.baseUrl, configured.config.model, 'hasApiKey:', configured.hasApiKey);
  if (!configured.hasApiKey || configured.config.provider !== 'openai') throw new Error('DeepSeek is not configured');
  const storedConfig = fs.readFileSync(path.join(dataDir, 'ai-config.json'), 'utf8');
  if (storedConfig.includes(apiKey)) throw new Error('API key leaked into ai-config.json');
  await page.locator('.companion-orb').click();
  await page.waitForSelector('.cstage__grid', { timeout: 10000 });
  await page.waitForTimeout(700);
  await page.screenshot({ path: path.join(docs, 'companion-deepseek.png') });

  // Chat through the real UI -> real DeepSeek request.
  const prompt = '主人今天有点累，跟本鱼说句话吧。';
  await page.locator('.cstage__composer textarea').fill(prompt);
  await page.locator('.cstage__composer textarea').press('Enter');
  await page.waitForTimeout(400);
  let state = await waitReply((data) => data.messages.some((m) => m.content === prompt) && data.messages.at(-1)?.role === 'assistant');
  const chatMsg = state.messages.at(-1);
  log('DeepSeek chat:', chatMsg.provider, '| reply:', JSON.stringify(chatMsg.content.slice(0, 120)));
  if (chatMsg.provider !== 'openai') throw new Error(`chat did not use DeepSeek: ${JSON.stringify(chatMsg)}`);
  // Feed an actual dish -> AI-generated reaction.
  await page.locator('.cstage__action', { hasText: '喂食' }).click();
  await page.locator('.cstage__food', { hasText: '香烤小鱼干' }).click();
  state = await waitReply((data) => data.messages.at(-1)?.kind === 'reaction' && data.messages.at(-1)?.action === 'feed');
  const feedMsg = state.messages.at(-1);
  log('Feed reply:', feedMsg.provider, '| coins:', state.state.coins, '| reply:', JSON.stringify(feedMsg.content.slice(0, 100)));
  if (feedMsg.provider !== 'openai' || state.state.coins !== 19) throw new Error('feed did not use DeepSeek or coin deduction is wrong');

  // Pat -> pooled AI-written reply.
  const beforePet = await snap();
  await page.locator('.cstage__action', { hasText: '摸摸' }).click();
  state = await waitReply((data) => data.messages.at(-1)?.action === 'pet');
  const petMsg = state.messages.at(-1);
  const petDelta = Math.round((state.state.affection - beforePet.state.affection) * 10000) / 10000;
  log('Pet reply:', petMsg.provider, '| delta:', petDelta, '| reply:', JSON.stringify(petMsg.content.slice(0, 100)));
  if (petMsg.provider !== 'openai') throw new Error('pet did not use DeepSeek');
  if (state.state.affection < 8.0501) throw new Error('pet affection not applied');

  // Start a job -> AI-generated departure reply. We do not wait the full 20s here.
  await page.locator('.cstage__action', { hasText: '工作' }).click();
  await page.waitForSelector('.cstage__drawer--work');
  await page.locator('.cstage__job', { hasText: '街角发传单' }).click();
  state = await waitReply((data) => Boolean(data.state.work));
  const workMsg = state.messages.at(-1);
  log('Work start reply:', workMsg.provider, '| energy:', state.state.energy, '| reply:', JSON.stringify(workMsg.content.slice(0, 100)));
  if (workMsg.provider !== 'openai') throw new Error('work start did not use DeepSeek');
  await page.waitForTimeout(500);
  await page.screenshot({ path: path.join(docs, 'companion-deepseek-work.png') });
  log('Messages by provider:', JSON.stringify(state.messages.reduce((acc, m) => { acc[m.provider || m.role] = (acc[m.provider || m.role] || 0) + 1; return acc; }, {})));
  log('Page errors:', errors.length ? errors.join('\n') : 'none');
  if (errors.length) throw new Error('page errors were reported');
  result.ok = true; result.checks = { provider: 'deepseek', chat: chatMsg.content, feed: feedMsg.content, pet: petMsg.content, work: workMsg.content };
  fs.writeFileSync(path.join(shots, 'deepseek-result.json'), JSON.stringify(result, null, 2));
} catch (error) {
  console.error('DEEPSEEK TEST FAILED:', error.message);
  result.ok = false; result.failure = error.message;
  fs.writeFileSync(path.join(shots, 'deepseek-result.json'), JSON.stringify(result, null, 2));
  await page.screenshot({ path: path.join(shots, 'deepseek-error.png') }).catch(() => {});
  process.exitCode = 1;
} finally { await app.close().catch(() => {}); }
