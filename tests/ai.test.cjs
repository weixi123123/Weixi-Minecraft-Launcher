'use strict';

const test = require('node:test');
const assert = require('node:assert/strict');
const fsp = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const { AIService, FOODS, JOBS, getWarmth, buildSystemPrompt, localReply } = require('../electron/lib/ai.cjs');
const { SecretVault } = require('../electron/lib/auth.cjs');

async function fixture(fetchImpl) {
  const dir = await fsp.mkdtemp(path.join(os.tmpdir(), 'starisle-ai-'));
  const vault = new SecretVault(path.join(dir, 'ai-credentials.json'), null);
  await vault.load();
  const ai = new AIService({ configDir: dir, vault, fetchImpl });
  return { dir, vault, ai };
}

function modelMock() {
  const calls = [];
  const fetchImpl = async (url, options) => {
    const body = JSON.parse(options.body);
    calls.push({ url, options, body });
    const prompt = body.messages.at(-1)?.content || '';
    const content = prompt.includes('JSON 字符串数组')
      ? JSON.stringify(['哼，主人才想起摸本鱼？鱼～', '再摸一下也不是不行啦。', '本鱼的呆毛都被摸乱了……'])
      : '哼，本鱼收到啦，主人。鱼～';
    return { ok: true, status: 200, json: async () => ({ choices: [{ message: { content } }] }) };
  };
  return { fetchImpl, calls };
}

test('default companion uses the supplied 大肥鱼 persona and DeepSeek settings', async () => {
  const { dir, ai } = await fixture(async () => { throw new Error('should not be called'); });
  try {
    const snapshot = await ai.getSnapshot();
    assert.equal(snapshot.config.name, '大肥鱼');
    assert.equal(snapshot.config.provider, 'openai');
    assert.equal(snapshot.config.baseUrl, 'https://api.deepseek.com/v1');
    assert.equal(snapshot.config.model, 'deepseek-chat');
    assert.match(snapshot.config.persona, /DeepSeek 鲸鱼娘/);
    assert.match(snapshot.config.persona, /自称本鱼/);
    assert.match(snapshot.config.persona, /叫我主人/);
    assert.match(snapshot.config.persona, /被说肥会炸毛/);
    assert.equal(snapshot.hasApiKey, false);
    assert.ok(snapshot.catalog.foods.length >= 15, 'the food shop has many dishes');
    assert.ok(snapshot.catalog.jobs.length >= 8, 'there are many jobs');
    for (const food of snapshot.catalog.foods) {
      assert.ok(food.price > 0 && food.fullness > 0 && food.emoji);
    }
    for (const job of snapshot.catalog.jobs) {
      assert.ok(job.durationSec > 0 && job.load > 0);
      assert.equal(job.energyCost, Math.max(4, Math.round(job.load * 0.8)));
      assert.equal(job.coins, Math.round(job.load * 1.5) + 2);
    }
    assert.equal(snapshot.state.coins, 25);
    assert.equal(snapshot.state.work, null);
    assert.equal(snapshot.state.cooldowns.playUntil, 0);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('petting adds exactly 0.0001 affection each time and play/rest have enforced time intervals', async () => {
  const { dir, ai } = await fixture(async () => { throw new Error('no network'); });
  try {
    const start = await ai.getSnapshot();
    let state = start;
    for (let i = 1; i <= 10; i += 1) {
      state = await ai.interact('pet');
      assert.equal(state.state.pets, i);
      assert.equal(state.state.affection, Math.round((8 + i * 0.0001) * 10000) / 10000);
    }
    assert.equal(state.state.affection, 8.001);
    assert.equal(state.state.mood, Math.min(100, 64 + 10));
    assert.equal(state.provider, 'local', 'without a key the fallback reply is marked as local');
    assert.match(state.notice, /DeepSeek API Key/);
    assert.equal(state.messages.at(-1).role, 'assistant');

    const beforePlay = state.state;
    const played = await ai.interact('play');
    assert.equal(played.state.energy, beforePlay.energy - 12);
    assert.equal(played.state.mood, Math.min(100, beforePlay.mood + 15));
    assert.equal(played.state.fullness, beforePlay.fullness - 6);
    assert.equal(played.state.affection, Math.round((beforePlay.affection + 0.5) * 10000) / 10000);
    assert.ok(played.state.cooldowns.playUntil > Date.now());
    await assert.rejects(() => ai.interact('play'), /再等|才玩过/);
    const rested = await ai.interact('rest');
    assert.equal(rested.state.energy, played.state.energy + 25);
    assert.ok(rested.state.cooldowns.restUntil > Date.now());
    await assert.rejects(() => ai.interact('rest'), /才休息过|再等/);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('AI replies are used for chat, petting, feeding, play/rest and work when the DeepSeek key is configured', async () => {
  const { fetchImpl, calls } = modelMock();
  const { dir, ai } = await fixture(fetchImpl);
  try {
    const config = await ai.updateConfig({ apiKey: 'sk-test-secret' });
    assert.equal(config.hasApiKey, true);
    const rawConfig = await fsp.readFile(path.join(dir, 'ai-config.json'), 'utf8');
    const rawCreds = await fsp.readFile(path.join(dir, 'ai-credentials.json'), 'utf8');
    assert.equal(rawConfig.includes('sk-test-secret'), false);
    assert.equal(rawCreds.includes('sk-test-secret'), false);
    const firstCall = await ai.chat('主人今天有点累');
    assert.equal(firstCall.provider, 'openai');
    assert.equal(firstCall.reply, '哼，本鱼收到啦，主人。鱼～');
    assert.equal(calls[0].url, 'https://api.deepseek.com/v1/chat/completions');
    assert.equal(calls[0].options.headers.Authorization, 'Bearer sk-test-secret');
    assert.equal(calls[0].body.model, 'deepseek-chat');
    assert.match(calls[0].body.messages[0].content, /你是大肥鱼，DeepSeek 鲸鱼娘/);
    assert.match(calls[0].body.messages[0].content, /情感温度/);
    assert.equal(calls[0].body.messages.at(-1).content, '主人今天有点累');

    // Pet pool: one AI call supplies many AI-written pet reactions.
    const callCountBeforePet = calls.length;
    const pet1 = await ai.interact('pet');
    assert.equal(pet1.provider, 'openai');
    assert.ok(['哼，主人才想起摸本鱼？鱼～', '再摸一下也不是不行啦。', '本鱼的呆毛都被摸乱了……'].includes(pet1.reply));
    assert.equal(pet1.state.affection, 8.0501, 'chat +0.05 and pet +0.0001');
    const pet2 = await ai.interact('pet');
    assert.equal(calls.length, callCountBeforePet + 1, 'second pat serves a cached AI reply');
    assert.notEqual(pet2.reply, pet1.reply);
    await ai.interact('pet');
    await ai.interact('pet');
    assert.equal(calls.length, callCountBeforePet + 2, 'pool refreshes after its 3 replies are used');
    assert.ok(calls.at(-1).body.messages.at(-1).content.includes('JSON 字符串数组'));

    const beforeFeed = await ai.getSnapshot();
    const fed = await ai.feed('sushi');
    assert.equal(fed.provider, 'openai');
    assert.equal(fed.reply, '哼，本鱼收到啦，主人。鱼～');
    assert.equal(fed.state.coins, beforeFeed.state.coins - 15);
    assert.equal(fed.state.fullness, beforeFeed.state.fullness + 20);
    assert.equal(fed.state.affection, Math.round((beforeFeed.state.affection + 0.22) * 10000) / 10000);
    assert.equal(fed.food.id, 'sushi');
    assert.ok(calls.at(-1).body.messages.at(-1).content.includes('三文鱼寿司'));
    await assert.rejects(() => ai.feed('caviar'), /金币不够/);
    assert.equal((await ai.getSnapshot()).state.coins, fed.state.coins, 'failed feed does not charge coins');

    const played = await ai.interact('play');
    assert.equal(played.provider, 'openai');
    assert.ok(calls.at(-1).body.messages.at(-1).content.includes('陪本鱼玩'));
    const rested = await ai.interact('rest');
    assert.equal(rested.provider, 'openai');
    assert.ok(calls.at(-1).body.messages.at(-1).content.includes('休息'));

    const beforeWork = rested.state;
    const job = JOBS.find((item) => item.id === 'flyer');
    const started = await ai.startWork('flyer');
    assert.equal(started.provider, 'openai');
    assert.equal(started.state.work.jobId, 'flyer');
    assert.equal(started.state.work.energyCost, job.energyCost);
    assert.equal(started.state.work.coins, job.coins);
    assert.equal(started.state.work.endsAt - started.state.work.startedAt, job.durationSec * 1000);
    assert.equal(started.state.energy, beforeWork.energy - job.energyCost);
    await assert.rejects(() => ai.startWork('tea'), /正在做/);
    await assert.rejects(() => ai.interact('play'), /还在工作/);
    await assert.rejects(() => ai.collectWork(), /还没完成/);
    ai.state.work.endsAt = Date.now() - 1;
    const done = await ai.collectWork();
    assert.equal(done.provider, 'openai');
    assert.equal(done.state.coins, started.state.coins + job.coins);
    assert.equal(done.state.work, null);
    assert.equal(done.state.jobsDone, 1);
    assert.equal(done.reward.coins, job.coins);
    assert.ok(calls.at(-1).body.messages.at(-1).content.includes('完成了'));
    await assert.rejects(() => ai.collectWork(), /没有正在进行的工作/);

    const failing = await fixture(async () => { throw new Error('network down'); });
    try {
      await failing.ai.updateConfig({ apiKey: 'sk-test' });
      const fallback = await failing.ai.chat('你好');
      assert.equal(fallback.usedFallback, true);
      assert.equal(fallback.provider, 'local');
      assert.match(fallback.notice, /本地备用回复/);
      assert.ok(fallback.reply.length > 0);
    } finally { await fsp.rm(failing.dir, { recursive: true, force: true }); }
    const cleared = await ai.updateConfig({ clearApiKey: true });
    assert.equal(cleared.hasApiKey, false);
  } finally { await fsp.rm(dir, { recursive: true, force: true }); }
});

test('affection controls the emotional temperature prompt and local fallback tone', () => {
  const lowState = { affection: 5, fullness: 70, mood: 60, energy: 70, coins: 20, cooldowns: { playUntil: 0, restUntil: 0 }, lastUpdated: Date.now() };
  const highState = { ...lowState, affection: 95.5 };
  assert.equal(getWarmth(5).label, '有点陌生');
  assert.equal(getWarmth(19.9999).label, '有点陌生');
  assert.equal(getWarmth(20).label, '慢慢熟悉');
  assert.equal(getWarmth(50).label, '亲近');
  assert.equal(getWarmth(95).label, '最喜欢你');
  const lowPrompt = buildSystemPrompt({ name: '大肥鱼', persona: '测试人设' }, lowState);
  const highPrompt = buildSystemPrompt({ name: '大肥鱼', persona: '测试人设' }, highState);
  assert.match(lowPrompt, /测试人设/);
  assert.match(lowPrompt, /有点陌生/);
  assert.match(lowPrompt, /克制/);
  assert.match(highPrompt, /最喜欢你/);
  assert.match(highPrompt, /非常亲密/);
  const lowReply = localReply('你好', lowState, { name: '大肥鱼' }, () => 0);
  const highReply = localReply('你好', highState, { name: '大肥鱼' }, () => 0);
  assert.notEqual(lowReply, highReply);
  assert.match(lowReply, /……/);
  assert.match(highReply, /喜欢/);
});
