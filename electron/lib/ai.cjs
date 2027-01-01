'use strict';

const fsp = require('node:fs/promises');
const path = require('node:path');
const crypto = require('node:crypto');
const { writeJsonAtomic } = require('./util.cjs');

const VAULT_KEY = '__ai_provider__';
const MAX_MESSAGES = 80;

const DEFAULT_CONFIG = {
  name: '大肥鱼',
  persona: '你是大肥鱼，DeepSeek 鲸鱼娘，蓝发呆毛鲸尾，非官方同人。性格傲娇嘴硬心软、贪吃白饭、懒但靠谱、护短粘人。自称本鱼，叫我主人，被说肥会炸毛。说话简短口语，偶尔加“鱼～”，会撒娇要Token、摸鱼打瞌睡、记我喜好。正事认真，日常软萌，别太正经。',
  greeting: '哼，主人总算来了。本鱼都快饿扁了……今天带 Token 来了吗？鱼～',
  provider: 'openai',
  baseUrl: 'https://api.deepseek.com/v1',
  model: 'deepseek-chat',
  temperature: 0.9,
  maxTokens: 320,
};

const DEFAULT_STATE = {
  affection: 8,
  fullness: 68,
  mood: 64,
  energy: 72,
  coins: 25,
  pets: 0,
  jobsDone: 0,
  cooldowns: { playUntil: 0, restUntil: 0 },
  work: null,
  petReplies: [],
  petReplyTier: -1,
  lastUpdated: Date.now(),
};

/** 美食商店。价格、饱食度、心情与好感收益均按菜品定位设计。 */
const FOODS = [
  { id: 'rice', name: '热腾腾白饭', emoji: '🍚', price: 3, fullness: 10, mood: 5, affection: 0.05, desc: '朴素但管饱，本鱼最爱的白饭' },
  { id: 'onigiri', name: '海苔饭团', emoji: '🍙', price: 5, fullness: 14, mood: 5, affection: 0.08, desc: '方便又香甜的饭团' },
  { id: 'fish', name: '香烤小鱼干', emoji: '🐟', price: 6, fullness: 12, mood: 8, affection: 0.1, desc: '香香脆脆的小鱼干' },
  { id: 'mochi', name: '草莓大福', emoji: '🍓', price: 8, fullness: 8, mood: 9, affection: 0.12, desc: '软糯外皮裹着甜草莓' },
  { id: 'pudding', name: '鲸鱼娘布丁', emoji: '🍮', price: 10, fullness: 10, mood: 10, affection: 0.15, desc: '入口即化的焦糖布丁' },
  { id: 'gyoza', name: '煎饺', emoji: '🥟', price: 10, fullness: 18, mood: 6, affection: 0.1, desc: '底脆汁多的煎饺' },
  { id: 'boba', name: '珍珠奶茶', emoji: '🧋', price: 12, fullness: 6, mood: 12, affection: 0.15, desc: '甜甜的奶茶配Q弹珍珠' },
  { id: 'ramen', name: '豚骨拉面', emoji: '🍜', price: 12, fullness: 24, mood: 9, affection: 0.15, desc: '热乎乎的浓汤拉面' },
  { id: 'taiyaki', name: '鲷鱼烧', emoji: '🥮', price: 12, fullness: 14, mood: 10, affection: 0.18, desc: '外脆内软的红豆鲷鱼烧' },
  { id: 'oden', name: '关东煮', emoji: '🍢', price: 14, fullness: 20, mood: 10, affection: 0.2, desc: '暖呼呼的关东煮' },
  { id: 'sushi', name: '三文鱼寿司', emoji: '🍣', price: 15, fullness: 20, mood: 12, affection: 0.22, desc: '入口鲜甜的三文鱼寿司' },
  { id: 'takoyaki', name: '章鱼小丸子', emoji: '🍡', price: 16, fullness: 18, mood: 12, affection: 0.24, desc: '外酥里嫩的章鱼小丸子' },
  { id: 'tempura', name: '鲜虾天妇罗', emoji: '🍤', price: 20, fullness: 22, mood: 14, affection: 0.28, desc: '金黄酥脆的鲜虾天妇罗' },
  { id: 'squid', name: '炭烤鱿鱼', emoji: '🦑', price: 22, fullness: 18, mood: 16, affection: 0.3, desc: '焦香四溢的炭烤鱿鱼' },
  { id: 'tuna', name: '金枪鱼刺身', emoji: '🍱', price: 28, fullness: 24, mood: 16, affection: 0.38, desc: '厚切鲜美的金枪鱼刺身' },
  { id: 'cake', name: '草莓奶油蛋糕', emoji: '🍰', price: 30, fullness: 16, mood: 22, affection: 0.45, desc: '甜甜的草莓奶油蛋糕' },
  { id: 'lobster', name: '芝士焗龙虾', emoji: '🦞', price: 45, fullness: 40, mood: 25, affection: 0.65, desc: '拉丝的芝士焗龙虾' },
  { id: 'crab', name: '帝王蟹腿', emoji: '🦀', price: 60, fullness: 46, mood: 30, affection: 0.9, desc: '一整只鲜甜帝王蟹腿' },
  { id: 'caviar', name: '深海鱼子酱', emoji: '🥂', price: 88, fullness: 30, mood: 35, affection: 1.2, desc: '豪华的深海鱼子酱' },
];

/** 大肥鱼的工作。体力消耗与金币都按工作量计算，并需要等待真实时间。 */
const JOB_DEFS = [
  { id: 'flyer', name: '街角发传单', emoji: '📄', load: 10, durationSec: 20, desc: '发完一叠鲸鱼娘传单，轻松的小差事' },
  { id: 'tea', name: '奶茶店帮工', emoji: '🧋', load: 18, durationSec: 45, desc: '帮奶茶店摇茶、封口、打包' },
  { id: 'cashier', name: '便利店收银', emoji: '🏪', load: 22, durationSec: 70, desc: '看收银台，顺便记住主人的零食喜好' },
  { id: 'stock', name: '搬小鱼干', emoji: '🐟', load: 26, durationSec: 90, desc: '把一箱箱小鱼干搬进仓库' },
  { id: 'cargo', name: '码头搬运', emoji: '⚓', load: 36, durationSec: 150, desc: '在码头搬货，尾巴都累得垂下来了' },
  { id: 'stream', name: '鲸鱼娘直播', emoji: '🎙️', load: 42, durationSec: 180, desc: '直播聊天、唱歌，顺便向观众要 Token' },
  { id: 'code', name: '帮主人写代码', emoji: '💻', load: 50, durationSec: 240, desc: '认真写代码的靠谱大肥鱼' },
  { id: 'treasure', name: '深海寻宝', emoji: '🫧', load: 68, durationSec: 360, desc: '潜入深海，寻找会发光的宝贝' },
  { id: 'stage', name: '虚拟偶像演出', emoji: '🎤', load: 82, durationSec: 480, desc: '穿上演出服的鲸鱼娘，舞台全开' },
];
const JOBS = JOB_DEFS.map((job) => ({
  ...job,
  energyCost: Math.max(4, Math.round(job.load * 0.8)),
  coins: Math.round(job.load * 1.5) + 2,
}));

const WARMTH_LEVELS = [
  { min: 0, max: 19, level: 0, label: '有点陌生', description: '礼貌、克制，说话简短，还带着一点距离感。' },
  { min: 20, max: 39, level: 1, label: '慢慢熟悉', description: '友好起来，会主动关心你的近况。' },
  { min: 40, max: 59, level: 2, label: '亲近', description: '语气温和亲近，会撒娇，也会主动分享心情。' },
  { min: 60, max: 79, level: 3, label: '喜欢', description: '热情又温柔，会直白地表达喜欢与想念。' },
  { min: 80, max: 100, level: 4, label: '最喜欢你', description: '非常亲密黏人，语气里满是信任与爱意。' },
];

const clamp = (value, min = 0, max = 100) => Math.max(min, Math.min(max, Math.round(value)));
const clampAffection = (value) => Math.round(Math.max(0, Math.min(100, Number(value) || 0)) * 10000) / 10000;

function getWarmth(affection) {
  // Affection is stored with 4 decimals (each pet adds 0.0001). A tier only
  // advances after the whole point is reached, so 19.9999 still belongs to
  // 「有点陌生」 and 20.0000 becomes 「慢慢熟悉」.
  const value = Math.floor(Math.max(0, Math.min(100, Number(affection) || 0)) + 1e-9);
  return WARMTH_LEVELS.find((item) => value >= item.min && value <= item.max) || WARMTH_LEVELS[0];
}

function decayState(input, now = Date.now()) {
  const raw = input && typeof input === 'object' ? input : {};
  const state = {
    ...DEFAULT_STATE,
    ...raw,
    cooldowns: { ...DEFAULT_STATE.cooldowns, ...(raw.cooldowns && typeof raw.cooldowns === 'object' ? raw.cooldowns : {}) },
    work: raw.work && typeof raw.work === 'object' ? raw.work : null,
    petReplies: Array.isArray(raw.petReplies) ? raw.petReplies.slice(0, 24) : [],
    petReplyTier: Number.isFinite(Number(raw.petReplyTier)) ? Number(raw.petReplyTier) : -1,
  };
  const elapsedMinutes = Math.max(0, (now - (Number(state.lastUpdated) || now)) / 60000);
  // Cap offline decay at three hours so an overnight break does not ruin the mood.
  const minutes = Math.min(elapsedMinutes, 180);
  if (minutes > 0) {
    state.fullness = clamp(state.fullness - minutes * 0.24, 20, 100);
    state.mood = clamp(state.mood - minutes * 0.17, 20, 100);
    state.energy = clamp(state.energy - minutes * 0.09, 15, 100);
  }
  state.affection = clampAffection(state.affection);
  state.coins = Math.max(0, Math.floor(Number(state.coins) || 0));
  state.pets = Math.max(0, Math.floor(Number(state.pets) || 0));
  state.jobsDone = Math.max(0, Math.floor(Number(state.jobsDone) || 0));
  state.cooldowns.playUntil = Number(state.cooldowns.playUntil) || 0;
  state.cooldowns.restUntil = Number(state.cooldowns.restUntil) || 0;
  state.lastUpdated = now;
  return state;
}

function publicState(state) {
  const clean = {
    affection: clampAffection(state.affection),
    fullness: clamp(state.fullness),
    mood: clamp(state.mood),
    energy: clamp(state.energy),
    coins: Math.max(0, Math.floor(Number(state.coins) || 0)),
    pets: Math.max(0, Math.floor(Number(state.pets) || 0)),
    jobsDone: Math.max(0, Math.floor(Number(state.jobsDone) || 0)),
    cooldowns: { playUntil: Number(state.cooldowns?.playUntil) || 0, restUntil: Number(state.cooldowns?.restUntil) || 0 },
    work: state.work && typeof state.work === 'object' ? { ...state.work } : null,
    lastUpdated: state.lastUpdated,
  };
  return { ...clean, warmth: getWarmth(clean.affection) };
}

function buildSystemPrompt(config, state) {
  const warmth = getWarmth(state.affection);
  return [
    `你是「${config.name || '大肥鱼'}」，用户的桌面陪伴 AI 角色。`,
    '【人设】',
    String(config.persona || DEFAULT_CONFIG.persona),
    '【与用户的关系与感情温度】',
    `当前好感度：${clampAffection(state.affection)}/100。关系阶段：${warmth.label}（情感温度 ${warmth.level}/4）。`,
    `语气要求：${warmth.description}`,
    '请让回复的语气、称呼、主动程度与主动亲密度严格匹配当前感情温度，不要越级亲密，也不要无故冷淡。',
    '【当前状态】',
    `饱食度 ${clamp(state.fullness)}/100，心情 ${clamp(state.mood)}/100，精力 ${clamp(state.energy)}/100，金币 ${Math.max(0, Math.floor(Number(state.coins) || 0))}。`,
    state.work ? `本鱼正在工作：${state.work.jobName || state.work.jobId}，预计 ${Math.max(0, Math.ceil((state.work.endsAt - Date.now()) / 1000))} 秒后完成。` : '本鱼现在没有在工作。',
    '如果饱食度或心情偏低，可以在回复中自然表现出一点饿或失落，但不要责怪用户。',
    '回复用自然中文，口语简短，通常不超过 90 字，保持大肥鱼的自称「本鱼」并称用户为「主人」；不要输出系统说明或破坏角色的内容。',
  ].join('\n');
}

const replaceName = (text, name) => text.replaceAll('{name}', name || '大肥鱼');

/**
 * Offline companion replies. They are intentionally not pretending to be a
 * large language model: this is the local fallback used when no OpenAI-
 * compatible endpoint is configured. The emotional tone follows affection.
 */
function localReply(message, state, config, rng = Math.random) {
  const text = String(message || '').trim();
  const name = config?.name || '大肥鱼';
  const level = getWarmth(state.affection).level;
  const pick = (lines) => replaceName(lines[Math.min(lines.length - 1, Math.floor(rng() * lines.length))], name);
  const greetings = [
    ['……你好。我是{name}。', '嗯，我在。'],
    ['你好呀，今天想聊点什么？', '嗨，见到你挺开心的。'],
    ['你来啦！我刚好在想你会不会来找我。', '嗨嗨～今天也一起玩吧！'],
    ['终于等到你啦，我好想你。', '你来啦！快过来让我看看～'],
    ['你来了！我最喜欢你了，今天也要黏在一起。', '嘿嘿，是{name}最喜欢的人来了！'],
  ];
  const affectionLines = [
    ['……我们才刚认识，慢慢来吧。'],
    ['谢谢你，我记住你的好啦。', '嗯…我也挺喜欢和你聊天的。'],
    ['我也很喜欢你呀。', '被你这样说，心里暖暖的。'],
    ['我也最喜欢你了，不要离开我太久哦。', '想你的时候，尾巴都会自己摇起来。'],
    ['爱你！比鱼缸里所有的水加起来还多。', '你是我最最最喜欢的人，永远都是。'],
  ];
  const defaults = [
    ['……嗯，我在听。', '我还不擅长接话，不过你说的我记下了。', '哦…这样啊。'],
    ['原来是这样呀，再多和我说一点吧。', '嗯嗯，我听着呢。', '听起来挺有意思的。'],
    ['嘿嘿，和你聊天真开心。要不要摸摸我的头？', '我记住啦。你愿意和我分享这些，我很高兴。', '真的吗？那我也想试试看～'],
    ['和你说话的时候，总觉得时间过得好快。', '不管说什么都可以哦，我喜欢听你说话。', '你开心我就开心，你难过我也会陪着你的。'],
    ['最喜欢和你聊天了，想把每一句都收藏起来。', '你在我身边的时候，世界就亮晶晶的。', '说什么都好，只要是你说的，我都想听。'],
  ];
  const sadLines = [
    ['……那你先休息一下吧。', '嗯，我在。'],
    ['辛苦啦，要不要先歇一会儿？', '别太勉强自己，我陪你待一会儿。'],
    ['抱抱你。难过的话可以全部告诉我。', '辛苦啦，来摸摸我的头，然后慢慢说。'],
    ['过来，让我抱抱。你的难过可以分我一半。', '别一个人扛着，我一直都在。'],
    ['我最心疼你了。无论发生什么，我都会陪着你。', '来，靠着我。今天剩下的不开心都交给我吧。'],
  ];
  const praiseLines = [
    ['……谢谢。'],
    ['嘿嘿，谢谢夸奖。', '真的吗？听你这么说我很开心。'],
    ['嘿嘿，被你这么一夸，我感觉自己轻飘飘的～', '我也觉得今天的自己特别可爱！'],
    ['你这么夸我，我会忍不住想一直贴着你哦。', '你喜欢的话，我就一直这么可爱给你看。'],
    ['被你夸的时候，我是世界上最幸福的大肥鱼。', '只要是你说的话，我都会好好珍藏的。'],
  ];
  const foodLines = [
    ['……我不饿，谢谢你。'],
    ['正好有点饿了，谢谢你的投喂！', '有小零食吗？我会好好吃的。'],
    ['你一说吃的我就来精神啦，快来喂我～', '想吃小鱼干！你喂我的话会更好吃。'],
    ['你喂我的话，什么都好吃。', '我等你喂我啦，啊——'],
    ['只要是你喂的，我都最喜欢。来，啊——', '你喂的每一口，都甜到心里去了。'],
  ];
  const goodbyeLines = [
    ['嗯，再见。'],
    ['拜拜，下次再来找我聊天呀。'],
    ['再见！要记得回来看我哦。'],
    ['拜拜…不要太久不来哦，我会想你的。'],
    ['不要走太久嘛…我会一直等你的，最喜欢你了。'],
  ];
  let reply;
  if (/晚安/.test(text)) {
    reply = replaceName(['……晚安。', '晚安，做个好梦。', '晚安～明天见！', '晚安，梦里也要有我哦。', '晚安，我的最喜欢的人，明天也要第一个来找我。'][level], name);
  } else if (/^(你好|嗨|hi|hello|在吗|早上好|上午好|下午好|晚上好|哈喽)/i.test(text)) {
    reply = pick(greetings[level]);
  } else if (/再见|拜拜|回头见|走了/.test(text)) {
    reply = pick(goodbyeLines[level]);
  } else if (/你是谁|你叫什么|你的名字/.test(text)) {
    reply = replaceName(['……我叫{name}。', '我是{name}，很高兴认识你。', '我是{name}呀，你桌面上的小陪伴。', '我是{name}，会一直陪着你的那条鱼。', '我是最最喜欢你的{name}！'][level], name);
  } else if (/喜欢你|爱你|想你|抱抱|亲亲|贴贴/.test(text)) {
    reply = pick(affectionLines[level]);
  } else if (/喂|吃|饿|零食|小鱼干|投食/.test(text)) {
    reply = pick(foodLines[level]);
  } else if (/难过|累|不开心|烦|压力|委屈|想哭|emo/i.test(text)) {
    reply = pick(sadLines[level]);
  } else if (/可爱|好看|乖|棒|厉害|聪明/.test(text)) {
    reply = pick(praiseLines[level]);
  } else if (/[?？]|吗|呢|怎么|为什么|什么/.test(text)) {
    const questionLines = [
      ['……我还不太懂，但我会记住这个问题的。', '这个呀…让我想一想。'],
      ['嗯…我觉得可以再和我多说一点，我想帮你一起想。', '我也不太确定呢，不过我愿意陪你慢慢找答案。'],
      ['你问的问题我都想认真回答。再多告诉我一点背景嘛～', '嘿嘿，这个嘛——先摸摸我的头，我就告诉你。'],
      ['只要是你问的，我都会认真听、认真想。', '我想更了解你，所以你的每个问题我都很在意。'],
      ['因为是你问的，所以我会把全部心思都放进去想。', '只要和你有关，答案就变得特别重要了。'],
    ];
    reply = pick(questionLines[level]);
  } else {
    reply = pick(defaults[level]);
  }
  if (state.fullness < 25) reply += '（不过…肚子有点空，可以喂喂我吗？）';
  else if (state.mood < 25) reply += '（心情有点低落，可以陪陪我吗…）';
  return reply;
}

class AIService {
  constructor({ configDir, vault, fetchImpl }) {
    this.configDir = configDir;
    this.configFile = path.join(configDir, 'ai-config.json');
    this.stateFile = path.join(configDir, 'ai-state.json');
    this.vault = vault;
    this.fetchImpl = fetchImpl || fetch;
    this.config = { ...DEFAULT_CONFIG };
    this.state = { ...DEFAULT_STATE, cooldowns: { ...DEFAULT_STATE.cooldowns } };
    this.messages = [];
    this.loaded = false;
    this.loading = null;
    this.chain = Promise.resolve();
  }

  async ensureLoaded() {
    if (this.loaded) return;
    if (!this.loading) {
      this.loading = (async () => {
        try {
          const rawConfig = JSON.parse(await fsp.readFile(this.configFile, 'utf8'));
          this.config = { ...DEFAULT_CONFIG, ...(rawConfig && typeof rawConfig === 'object' ? rawConfig : {}) };
        } catch { this.config = { ...DEFAULT_CONFIG }; }
        try {
          const raw = JSON.parse(await fsp.readFile(this.stateFile, 'utf8'));
          if (Array.isArray(raw.messages)) this.messages = raw.messages.filter((m) => m && (m.role === 'user' || m.role === 'assistant')).slice(-MAX_MESSAGES);
          this.state = decayState(raw.state || {});
        } catch { this.state = { ...DEFAULT_STATE, cooldowns: { ...DEFAULT_STATE.cooldowns } }; this.messages = []; }
        this.loaded = true;
      })();
    }
    await this.loading;
  }

  _run(work) {
    const run = this.chain.then(work);
    this.chain = run.catch(() => {});
    return run;
  }

  _hasKey() {
    return Boolean(this.vault?.get?.(VAULT_KEY)?.apiKey);
  }

  _snapshot() {
    const state = publicState(this.state);
    return {
      config: { ...this.config },
      state,
      hasApiKey: this._hasKey(),
      messages: this.messages.slice(-MAX_MESSAGES),
      catalog: { foods: FOODS, jobs: JOBS },
    };
  }

  async _saveState() {
    this.state.lastUpdated = Date.now();
    await writeJsonAtomic(this.stateFile, { state: this.state, messages: this.messages.slice(-MAX_MESSAGES) });
  }

  async getSnapshot() {
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      await writeJsonAtomic(this.stateFile, { state: this.state, messages: this.messages.slice(-MAX_MESSAGES) });
      return this._snapshot();
    });
  }

  async updateConfig(patch) {
    return this._run(async () => {
      await this.ensureLoaded();
      const next = { ...this.config };
      const before = { ...this.config };
      if (patch && typeof patch === 'object') {
        if (patch.name != null) {
          const name = String(patch.name).trim().slice(0, 40);
          if (!name) throw new Error('AI 角色的名字不能为空');
          next.name = name;
        }
        if (patch.persona != null) {
          next.persona = String(patch.persona).trim().slice(0, 6000);
          if (!next.persona) throw new Error('人设不能为空');
        }
        if (patch.greeting != null) next.greeting = String(patch.greeting).trim().slice(0, 500);
        if (patch.provider != null) {
          if (!['local', 'openai'].includes(patch.provider)) throw new Error('无效的 AI 服务类型');
          next.provider = patch.provider;
        }
        if (patch.baseUrl != null) {
          const url = String(patch.baseUrl).trim().slice(0, 500);
          if (url) {
            let parsed;
            try { parsed = new URL(url); } catch { throw new Error('AI 接口地址格式不正确'); }
            if (!['http:', 'https:'].includes(parsed.protocol)) throw new Error('AI 接口地址必须以 http:// 或 https:// 开头');
          }
          next.baseUrl = url;
        }
        if (patch.model != null) next.model = String(patch.model).trim().slice(0, 120);
        if (patch.temperature != null) {
          const temp = Number(patch.temperature);
          if (!Number.isFinite(temp) || temp < 0 || temp > 1.5) throw new Error('AI 温度需要在 0 到 1.5 之间');
          next.temperature = Math.round(temp * 100) / 100;
        }
        if (patch.maxTokens != null) {
          const tokens = Number(patch.maxTokens);
          if (!Number.isInteger(tokens) || tokens < 64 || tokens > 1200) throw new Error('回复长度需要在 64 到 1200 之间');
          next.maxTokens = tokens;
        }
        if (patch.clearApiKey === true) {
          await this.vault.set(VAULT_KEY, {});
        } else if (typeof patch.apiKey === 'string' && patch.apiKey.trim()) {
          await this.vault.set(VAULT_KEY, { apiKey: patch.apiKey.trim().slice(0, 2000) });
        }
      }
      this.config = next;
      if (before.persona !== next.persona || before.name !== next.name || before.provider !== next.provider) {
        this.state.petReplies = [];
        this.state.petReplyTier = -1;
      }
      await writeJsonAtomic(this.configFile, this.config);
      return this._snapshot();
    });
  }

  /** Low-level OpenAI-compatible chat completion call. Missing config returns null. */
  async _callModel(messages, options = {}) {
    if (this.config.provider !== 'openai') return { reply: null, reason: 'local' };
    const apiKey = this.vault?.get?.(VAULT_KEY)?.apiKey;
    if (!apiKey || !this.config.baseUrl || !this.config.model) return { reply: null, reason: 'missing' };
    let response;
    try {
      response = await this.fetchImpl(`${this.config.baseUrl.replace(/\/+$/, '')}/chat/completions`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${apiKey}` },
        body: JSON.stringify({
          model: this.config.model,
          messages,
          temperature: this.config.temperature,
          max_tokens: options.maxTokens || this.config.maxTokens,
          stream: false,
        }),
        signal: AbortSignal.timeout(45000),
      });
    } catch (error) {
      throw new Error(`网络请求失败：${error.message}`);
    }
    if (!response.ok) throw new Error(`接口返回 HTTP ${response.status}`);
    let data;
    try { data = await response.json(); } catch { throw new Error('接口返回了无法解析的内容'); }
    const reply = data?.choices?.[0]?.message?.content;
    if (typeof reply !== 'string' || !reply.trim()) throw new Error('接口没有返回有效回复');
    return { reply: reply.trim().slice(0, 3000), provider: 'openai' };
  }

  _missingNotice(reason) {
    if (reason === 'missing') return '还没有配置 DeepSeek API Key，本次使用本地备用回复。';
    return '';
  }

  /** AI response to a care / work event. Falls back only when the API is unavailable. */
  async _eventReply(eventText, localSeed) {
    const system = buildSystemPrompt(this.config, this.state);
    const instruction = `【刚刚发生的事】${eventText}\n请以大肥鱼的身份，用符合当前感情温度的语气对主人说一句自然的回应。只输出角色台词，不超过 60 字。`;
    try {
      const api = await this._callModel([{ role: 'system', content: system }, { role: 'user', content: instruction }]);
      if (api.reply) return { reply: api.reply, provider: api.provider, usedFallback: false, notice: '' };
      return { reply: localReply(localSeed || eventText, this.state, this.config), provider: 'local', usedFallback: false, notice: this._missingNotice(api.reason) };
    } catch (error) {
      return { reply: localReply(localSeed || eventText, this.state, this.config), provider: 'local', usedFallback: true, notice: `DeepSeek 暂时没有回应（${error.message}），已使用本地备用回复。` };
    }
  }

  /**
   * Petting can be clicked rapidly (1000 pats = only +0.1 affection), so ask
   * DeepSeek once for a pool of 12 short AI-written reactions per warmth tier
   * and serve those, rather than making 1000 network calls.
   */
  async _petReply() {
    const tier = getWarmth(this.state.affection).level;
    if (this.state.petReplyTier !== tier || !Array.isArray(this.state.petReplies) || this.state.petReplies.length === 0) {
      const prompt = '主人正在摸本鱼的头。请只返回一个 JSON 字符串数组，生成 12 条各不相同、简短口语的摸头回应，每条不超过 20 字，要符合当前人设和感情温度。不要编号，不要 JSON 以外的解释。';
      try {
        const api = await this._callModel([{ role: 'system', content: buildSystemPrompt(this.config, this.state) }, { role: 'user', content: prompt }], { maxTokens: 520 });
        if (api.reply) {
          let replies = [];
          try {
            const parsed = JSON.parse(api.reply);
            if (Array.isArray(parsed)) replies = parsed.filter((item) => typeof item === 'string' && item.trim()).map((item) => item.trim().slice(0, 80));
          } catch { /* plain reply fallback below */ }
          if (!replies.length) replies = [api.reply.replace(/^["'\s]+|["'\s]+$/g, '').slice(0, 120)];
          this.state.petReplies = replies.slice(0, 24);
          this.state.petReplyTier = tier;
        } else {
          return { reply: localReply('摸摸', this.state, this.config), provider: 'local', usedFallback: false, notice: this._missingNotice(api.reason) };
        }
      } catch (error) {
        return { reply: localReply('摸摸', this.state, this.config), provider: 'local', usedFallback: true, notice: `DeepSeek 暂时没有回应（${error.message}），已使用本地备用回复。` };
      }
    }
    const reply = this.state.petReplies.shift() || localReply('摸摸', this.state, this.config);
    return { reply, provider: 'openai', usedFallback: false, notice: '' };
  }

  _appendAssistant(reply, meta) {
    this.messages.push({ id: crypto.randomUUID(), role: 'assistant', content: reply, at: Date.now(), ...meta });
    this.messages = this.messages.slice(-MAX_MESSAGES);
  }

  async chat(userMessage) {
    const content = String(userMessage || '').trim();
    if (!content) throw new Error('先输入想说的话吧');
    if (content.length > 2000) throw new Error('单条消息不能超过 2000 字');
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      this.messages.push({ id: crypto.randomUUID(), role: 'user', content, at: Date.now() });
      this.messages = this.messages.slice(-MAX_MESSAGES);
      let reply;
      let provider = 'local';
      let usedFallback = false;
      let notice = '';
      try {
        const api = await this._callModel([
          { role: 'system', content: buildSystemPrompt(this.config, this.state) },
          ...this.messages.slice(-16).map((message) => ({ role: message.role, content: message.content })),
        ]);
        if (api.reply) { reply = api.reply; provider = api.provider; }
        else { reply = localReply(content, this.state, this.config); notice = this._missingNotice(api.reason); }
      } catch (error) {
        usedFallback = true;
        notice = `DeepSeek 暂时没有回应（${error.message}），已使用本地备用回复。`;
        reply = localReply(content, this.state, this.config);
      }
      this.state.affection = clampAffection(this.state.affection + 0.05);
      this._appendAssistant(reply, { provider });
      await this._saveState();
      return { ...this._snapshot(), reply, provider, usedFallback, notice };
    });
  }

  async interact(action) {
    const labels = { pet: '摸摸', play: '陪玩', rest: '休息' };
    if (!labels[action]) throw new Error('未知的互动方式');
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      const now = Date.now();
      let response;
      let eventText;
      if (action === 'pet') {
        this.state.mood = clamp(this.state.mood + 1);
        this.state.affection = clampAffection(this.state.affection + 0.0001);
        this.state.pets += 1;
        response = await this._petReply();
        eventText = '主人刚刚摸了摸本鱼的头';
      } else if (action === 'play') {
        if (this.state.work) throw new Error('本鱼还在工作呢，等下班再陪你玩吧。');
        if (now < this.state.cooldowns.playUntil) {
          throw new Error(`刚才才玩过啦，再等 ${Math.ceil((this.state.cooldowns.playUntil - now) / 1000)} 秒再来陪本鱼玩吧。`);
        }
        if (this.state.energy < 18) throw new Error('精力不够了，先休息一会儿再陪本鱼玩吧。');
        this.state.mood = clamp(this.state.mood + 15);
        this.state.energy = clamp(this.state.energy - 12);
        this.state.fullness = clamp(this.state.fullness - 6);
        this.state.affection = clampAffection(this.state.affection + 0.5);
        this.state.cooldowns.playUntil = now + 120000;
        eventText = '主人刚刚陪本鱼玩了一会儿：心情 +15，精力 -12，饱食度 -6，好感度 +0.5。每次陪玩需要间隔 2 分钟。';
        response = await this._eventReply(eventText, '陪玩');
      } else {
        if (this.state.work) throw new Error('本鱼还在工作呢，等下班再休息吧。');
        if (now < this.state.cooldowns.restUntil) {
          throw new Error(`本鱼才休息过，再等 ${Math.ceil((this.state.cooldowns.restUntil - now) / 1000)} 秒吧。`);
        }
        if (this.state.energy >= 99) throw new Error('本鱼现在精神满满，还不累呢。');
        this.state.energy = clamp(this.state.energy + 25);
        this.state.mood = clamp(this.state.mood + 2);
        this.state.fullness = clamp(this.state.fullness - 2);
        this.state.affection = clampAffection(this.state.affection + 0.1);
        this.state.cooldowns.restUntil = now + 300000;
        eventText = '主人让本鱼休息了一会儿：精力 +25，心情 +2，饱食度 -2，好感度 +0.1。每次休息需要间隔 5 分钟。';
        response = await this._eventReply(eventText, '休息');
      }
      this._appendAssistant(response.reply, { provider: response.provider, kind: 'reaction', action });
      await this._saveState();
      return { ...this._snapshot(), ...response, actionLabel: labels[action] };
    });
  }

  async feed(foodId) {
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      const food = FOODS.find((item) => item.id === foodId);
      if (!food) throw new Error('菜单里没有这道美食');
      if (this.state.fullness >= 99) throw new Error('本鱼已经吃得圆滚滚了，先消化一下再喂吧。');
      if (this.state.coins < food.price) throw new Error(`金币不够啦，这只「${food.name}」需要 ${food.price} 金币，本鱼要去工作赚金币。`);
      const beforeAffection = this.state.affection;
      this.state.coins -= food.price;
      this.state.fullness = clamp(this.state.fullness + food.fullness);
      this.state.mood = clamp(this.state.mood + food.mood);
      this.state.affection = clampAffection(this.state.affection + food.affection);
      const eventText = `主人花了 ${food.price} 金币给本鱼喂了「${food.name}」${food.emoji}：饱食度 +${food.fullness}，心情 +${food.mood}，好感度 +${food.affection}（好感度 ${beforeAffection} → ${this.state.affection}）。`;
      const response = await this._eventReply(eventText, '喂食');
      this._appendAssistant(response.reply, { provider: response.provider, kind: 'reaction', action: 'feed', foodId: food.id, foodName: food.name, emoji: food.emoji });
      await this._saveState();
      return { ...this._snapshot(), ...response, actionLabel: `喂食 · ${food.name}`, food };
    });
  }

  async startWork(jobId) {
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      const job = JOBS.find((item) => item.id === jobId);
      if (!job) throw new Error('找不到这份工作');
      if (this.state.work) {
        const left = Math.max(0, Math.ceil((this.state.work.endsAt - Date.now()) / 1000));
        throw new Error(left > 0 ? `本鱼正在做「${this.state.work.jobName || this.state.work.jobId}」，还要 ${left} 秒才结束。` : '上一份工作已经完成，请先领取金币。');
      }
      if (this.state.energy < job.energyCost) throw new Error(`体力不够，这份工作需要 ${job.energyCost} 点体力，本鱼现在只有 ${this.state.energy}。`);
      const now = Date.now();
      this.state.energy = clamp(this.state.energy - job.energyCost);
      this.state.work = { jobId: job.id, jobName: job.name, emoji: job.emoji, load: job.load, startedAt: now, endsAt: now + job.durationSec * 1000, durationSec: job.durationSec, energyCost: job.energyCost, coins: job.coins };
      const eventText = `主人安排本鱼去做「${job.name}」${job.emoji}。工作量 ${job.load}，已消耗 ${job.energyCost} 点体力，需要工作 ${job.durationSec} 秒，完成后能得到 ${job.coins} 金币。请对本鱼说一句出发回应。`;
      const response = await this._eventReply(eventText, '工作');
      this._appendAssistant(response.reply, { provider: response.provider, kind: 'work-start', action: 'work', jobId: job.id });
      await this._saveState();
      return { ...this._snapshot(), ...response, actionLabel: `去工作 · ${job.name}`, work: this.state.work };
    });
  }

  async collectWork() {
    return this._run(async () => {
      await this.ensureLoaded();
      this.state = decayState(this.state);
      const work = this.state.work;
      if (!work) throw new Error('现在没有正在进行的工作');
      const now = Date.now();
      if (now < work.endsAt) throw new Error(`工作还没完成，还需要 ${Math.ceil((work.endsAt - now) / 1000)} 秒。`);
      const reward = Number(work.coins) || 0;
      this.state.coins += reward;
      this.state.jobsDone += 1;
      this.state.affection = clampAffection(this.state.affection + 0.05);
      this.state.work = null;
      const eventText = `本鱼完成了「${work.jobName}」${work.emoji || ''}，工作量 ${work.load || '-'}，获得 ${reward} 金币。当前金币 ${this.state.coins}，累计完成 ${this.state.jobsDone} 份工作。`;
      const response = await this._eventReply(eventText, '工作');
      this._appendAssistant(response.reply, { provider: response.provider, kind: 'work-done', action: 'work', jobId: work.jobId });
      await this._saveState();
      return { ...this._snapshot(), ...response, actionLabel: `工作完成 · ${work.jobName}`, reward: { coins: reward, jobName: work.jobName, emoji: work.emoji, load: work.load } };
    });
  }

  async clearMessages() {
    return this._run(async () => {
      await this.ensureLoaded();
      this.messages = [];
      await this._saveState();
      return this._snapshot();
    });
  }
}


module.exports = {
  AIService,
  WARMTH_LEVELS,
  DEFAULT_CONFIG,
  DEFAULT_STATE,
  FOODS,
  JOBS,
  getWarmth,
  decayState,
  publicState,
  buildSystemPrompt,
  localReply,
};
