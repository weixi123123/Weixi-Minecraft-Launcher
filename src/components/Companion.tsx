import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  BedDouble,
  Briefcase,
  Clock3,
  Coins,
  Gamepad2,
  HandHeart,
  Heart,
  LoaderCircle,
  MessageCircleHeart,
  Send,
  Settings2,
  Sparkles,
  UtensilsCrossed,
  X,
} from 'lucide-react';
import dafeiyu from '../assets/dafeiyu.png';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import type { AIAction, AISnapshot, AIState } from '../types';

type AnimAction = 'idle' | 'happy' | 'eat' | 'play' | 'rest' | 'work' | 'pout' | 'talk';
type CarePanel = 'feed' | 'work' | null;

const CARE: { id: AIAction; label: string; icon: typeof Heart }[] = [
  { id: 'pet', label: '摸摸', icon: HandHeart },
  { id: 'play', label: '陪玩', icon: Gamepad2 },
  { id: 'rest', label: '休息', icon: BedDouble },
];

function secondsText(totalSeconds: number): string {
  const seconds = Math.max(0, Math.ceil(totalSeconds));
  const m = Math.floor(seconds / 60);
  const s = seconds % 60;
  return m > 0 ? `${m}:${String(s).padStart(2, '0')}` : `${s} 秒`;
}

function durationText(seconds: number): string {
  return seconds >= 60 ? `${Math.floor(seconds / 60)} 分${seconds % 60 ? ` ${seconds % 60} 秒` : ''}` : `${seconds} 秒`;
}

function latestSpeech(snapshot: AISnapshot | null): string {
  if (!snapshot) return '';
  const last = [...snapshot.messages].reverse().find((message) => message.role === 'assistant');
  return last?.content || snapshot.config.greeting || '哼，主人来啦。';
}

function affectionText(value: number): string {
  return Number(value).toFixed(4);
}

export function Companion() {
  const { addToast, setPage } = useApp();
  const [snapshot, setSnapshot] = useState<AISnapshot | null>(null);
  const [open, setOpen] = useState(false);
  const [text, setText] = useState('');
  const [sending, setSending] = useState(false);
  const [busy, setBusy] = useState<string | null>(null);
  const [carePanel, setCarePanel] = useState<CarePanel>(null);
  const [speech, setSpeech] = useState('');
  const [flashAction, setFlashAction] = useState<AnimAction>('idle');
  const [animKey, setAnimKey] = useState(0);
  const [lastFoodEmoji, setLastFoodEmoji] = useState('🍙');
  const [now, setNow] = useState(Date.now());
  const listRef = useRef<HTMLDivElement>(null);
  const inputRef = useRef<HTMLTextAreaElement>(null);
  const flashTimer = useRef<number | null>(null);
  const collecting = useRef(false);

  useEffect(() => {
    let cancelled = false;
    api.ai.get().then((data) => {
      if (cancelled) return;
      setSnapshot(data);
      setSpeech(latestSpeech(data));
    }).catch((error) => { if (!cancelled) addToast({ type: 'error', title: '无法读取大肥鱼的状态', message: formatError(error) }); });
    return () => {
      cancelled = true;
      if (flashTimer.current) window.clearTimeout(flashTimer.current);
    };
  }, [addToast]);

  useEffect(() => {
    if (!open) return undefined;
    let cancelled = false;
    api.ai.get().then((data) => { if (!cancelled) setSnapshot(data); }).catch(() => {});
    window.setTimeout(() => inputRef.current?.focus(), 280);
    const timer = window.setInterval(() => setNow(Date.now()), 500);
    return () => { cancelled = true; window.clearInterval(timer); };
  }, [open]);

  useEffect(() => {
    if (!open || !listRef.current) return;
    listRef.current.scrollTop = listRef.current.scrollHeight;
  }, [open, snapshot?.messages.length, sending]);

  function flash(action: AnimAction, ms = 1300) {
    if (flashTimer.current) window.clearTimeout(flashTimer.current);
    setFlashAction(action);
    setAnimKey((value) => value + 1);
    flashTimer.current = window.setTimeout(() => { flashTimer.current = null; setFlashAction('idle'); }, ms);
  }

  function applyResult(result: AISnapshot & { reply?: string; notice?: string; usedFallback?: boolean }, action: AnimAction, ms = 1400) {
    setSnapshot(result);
    if (result.reply) setSpeech(result.reply);
    else setSpeech(latestSpeech(result));
    flash(action, ms);
    if (result.notice) addToast({ type: 'info', title: result.usedFallback ? '已使用本地备用回复' : '提示', message: result.notice });
  }

  async function send(event?: FormEvent) {
    event?.preventDefault();
    const message = text.trim();
    if (!message || sending) return;
    setSending(true);
    try {
      const result = await api.ai.chat(message);
      setText('');
      applyResult(result, 'talk', 1000);
    } catch (error) {
      addToast({ type: 'error', title: '发送失败', message: formatError(error) });
      flash('pout', 800);
    } finally { setSending(false); }
  }

  async function care(action: AIAction) {
    if (busy || sending) return;
    if (snapshot?.state.work) { addToast({ type: 'info', title: '大肥鱼正在工作', message: '等本鱼下班再陪你玩或休息吧。' }); return; }
    setBusy(action);
    try {
      const result = await api.ai.interact(action);
      applyResult(result, action === 'pet' ? 'happy' : action === 'play' ? 'play' : 'rest', action === 'rest' ? 1900 : 1400);
    } catch (error) {
      addToast({ type: 'error', title: action === 'play' ? '现在还不能陪玩' : action === 'rest' ? '现在还不能休息' : '互动失败', message: formatError(error) });
      flash('pout', 850);
    } finally { setBusy(null); }
  }

  async function feed(foodId: string) {
    if (busy || sending) return;
    const food = snapshot?.catalog.foods.find((item) => item.id === foodId);
    if (!food) return;
    setBusy('feed');
    try {
      const result = await api.ai.feed(foodId);
      setLastFoodEmoji(food.emoji);
      setCarePanel(null);
      applyResult(result, 'eat', 1700);
    } catch (error) {
      addToast({ type: 'error', title: '无法投喂', message: formatError(error) });
      flash('pout', 850);
    } finally { setBusy(null); }
  }

  async function startWork(jobId: string) {
    if (busy || sending) return;
    setBusy('work');
    try {
      const result = await api.ai.startWork(jobId);
      setCarePanel(null);
      applyResult(result, 'work', 1600);
    } catch (error) {
      addToast({ type: 'error', title: '无法开始工作', message: formatError(error) });
      flash('pout', 850);
    } finally { setBusy(null); }
  }

  async function collectWork(manual = false) {
    if (collecting.current || busy === 'collect') return;
    collecting.current = true;
    setBusy(manual ? 'collect' : 'work');
    try {
      const result = await api.ai.collectWork();
      applyResult(result, 'happy', 1900);
      if (result.reward) addToast({ type: 'success', title: '工作完成，金币到账', message: `${result.reward.emoji || '💼'} ${result.reward.jobName} 完成，获得 ${result.reward.coins} 金币。` });
    } catch (error) {
      if (manual) addToast({ type: 'error', title: '领取工资失败', message: formatError(error) });
    } finally {
      collecting.current = false;
      setBusy(null);
    }
  }

  // Auto-collect once the countdown reaches zero (also after reopening the app).
  useEffect(() => {
    const work = snapshot?.state.work;
    if (!open || !work || now < work.endsAt || collecting.current || busy) return;
    void collectWork(false);
  }, [now, open, snapshot?.state.work?.endsAt]); // eslint-disable-line react-hooks/exhaustive-deps

  async function clearChat() {
    if (sending || busy) return;
    try {
      const result = await api.ai.clearMessages();
      setSnapshot(result);
      setSpeech(latestSpeech(result));
    } catch (error) {
      addToast({ type: 'error', title: '清空聊天失败', message: formatError(error) });
    }
  }

  function openPersonaSettings() {
    setOpen(false);
    setPage('settings');
    window.setTimeout(() => { document.getElementById('settings-ai')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 420);
  }

  function toggleOpen() {
    setOpen((value) => {
      const next = !value;
      if (next) { setNow(Date.now()); setSpeech(latestSpeech(snapshot)); setCarePanel(null); }
      return next;
    });
  }

  const state: AIState | undefined = snapshot?.state;
  const catalog = snapshot?.catalog;
  const work = state?.work || null;
  const action: AnimAction = work ? 'work' : flashAction;
  const playRemain = state ? Math.max(0, (state.cooldowns.playUntil - now) / 1000) : 0;
  const restRemain = state ? Math.max(0, (state.cooldowns.restUntil - now) / 1000) : 0;
  const workRemain = work ? Math.max(0, (work.endsAt - now) / 1000) : 0;
  const particles = action === 'happy' ? ['💗', '✨', '💗'] : action === 'eat' ? [lastFoodEmoji, '✨', lastFoodEmoji] : action === 'play' ? ['🎾', '✨', '💫'] : action === 'rest' ? ['💤', '💤', '💤'] : action === 'work' ? ['💼', '💦', '🪙'] : action === 'pout' ? ['💢', '💢', ''] : action === 'talk' ? ['💬', '✨', ''] : ['', '', ''];
  const providerLabel = snapshot ? (snapshot.config.provider === 'openai' ? (snapshot.hasApiKey ? (snapshot.config.model || 'DeepSeek') : '未配置 Key · 本地备用') : '本地陪伴') : '';

  return (
    <>
      <motion.button
        type="button"
        className={`companion-orb ${open ? 'is-open' : ''}`}
        onClick={toggleOpen}
        aria-label={open ? '收起大肥鱼' : '打开大肥鱼的 AI 页面'}
        title="大肥鱼 · 点击进入 AI 伙伴页面"
        initial={{ opacity: 0, y: 18, scale: 0.9 }}
        animate={{ opacity: 1, y: 0, scale: 1 }}
        transition={{ type: 'spring', stiffness: 300, damping: 24, delay: 0.2 }}
        whileHover={{ y: -4, scale: 1.025 }}
        whileTap={{ scale: 0.97 }}
      >
        <span className="companion-orb__halo" />
        <img src={dafeiyu} alt="" draggable={false} />
        <span className="companion-orb__badge"><Heart size={11} fill="currentColor" /> {state ? state.affection.toFixed(1) : 'AI'}</span>
        <span className="companion-orb__name">{snapshot?.config.name || '大肥鱼'}</span>
      </motion.button>

      <AnimatePresence>
        {open && (
          <motion.div
            className="cstage"
            role="dialog"
            aria-modal="true"
            aria-label="大肥鱼 AI 伙伴页面"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.2 }}
          >
            <motion.div
              className="cstage__panel"
              initial={{ opacity: 0, y: 28, scale: 0.97 }}
              animate={{ opacity: 1, y: 0, scale: 1 }}
              exit={{ opacity: 0, y: 18, scale: 0.98 }}
              transition={{ type: 'spring', stiffness: 320, damping: 30 }}
            >
              <header className="cstage__header">
                <div className="cstage__brand">
                  <span className="cstage__brand-avatar"><img src={dafeiyu} alt="" /></span>
                  <div>
                    <strong>{snapshot?.config.name || '大肥鱼'} <span>DeepSeek 鲸鱼娘</span></strong>
                    <small><Sparkles size={12} /> {state ? `本鱼现在${action === 'work' ? '在认真工作' : action === 'eat' ? '吃得正香' : action === 'rest' ? '打个盹' : action === 'play' ? '玩得开心' : action === 'happy' ? '心情很好' : action === 'talk' ? '在听主人说话' : '在摸鱼'} · 情感温度：${state.warmth.label}` : '正在叫醒本鱼…'}</small>
                  </div>
                </div>
                <div className="cstage__header-right">
                  {state && <span className="cstage__wallet-pill"><Coins size={14} /> {state.coins} <small>金币</small></span>}
                  {state && work && <span className="cstage__work-pill"><LoaderCircle size={13} className="spin" /> {work.jobName} · {workRemain > 0 ? secondsText(workRemain) : '可领取'}</span>}
                  <button type="button" className="icon-button icon-button--soft" title="AI 人设与接口设置" aria-label="AI 人设与接口设置" onClick={openPersonaSettings}><Settings2 size={17} /></button>
                  <button type="button" className="icon-button icon-button--soft" title="收起 AI 页面" aria-label="收起 AI 页面" onClick={() => setOpen(false)}><X size={18} /></button>
                </div>
              </header>

              {!snapshot || !state || !catalog ? (
                <div className="cstage__loading"><LoaderCircle size={22} className="spin" /><span>本鱼正在赶来…</span></div>
              ) : (
                <div className="cstage__grid">
                  <aside className="cstage__side">
                    <div className="cstage__side-title"><Heart size={15} /> 本鱼的状态</div>
                    <div className="cstage__stat cstage__stat--main">
                      <div className="cstage__stat-head"><span><Heart size={13} fill="currentColor" /> 好感度</span><b>{affectionText(state.affection)}<small>/100</small></b></div>
                      <div className="cstage__bar"><i style={{ width: `${state.affection}%` }} /></div>
                      <small className="cstage__stat-note">摸头每次只 +0.0001 · 已摸 {state.pets.toLocaleString()} 次</small>
                    </div>
                    <div className="cstage__stat">
                      <div className="cstage__stat-head"><span><UtensilsCrossed size={13} /> 饱食度</span><b>{state.fullness}</b></div>
                      <div className="cstage__bar cstage__bar--warm"><i style={{ width: `${state.fullness}%` }} /></div>
                    </div>
                    <div className="cstage__stat">
                      <div className="cstage__stat-head"><span><MessageCircleHeart size={13} /> 心情</span><b>{state.mood}</b></div>
                      <div className="cstage__bar cstage__bar--pink"><i style={{ width: `${state.mood}%` }} /></div>
                    </div>
                    <div className="cstage__stat">
                      <div className="cstage__stat-head"><span><BedDouble size={13} /> 精力</span><b>{state.energy}</b></div>
                      <div className="cstage__bar cstage__bar--blue"><i style={{ width: `${state.energy}%` }} /></div>
                    </div>

                    <div className="cstage__warmth"><Sparkles size={15} /><div><strong>{state.warmth.label}</strong><span>{state.warmth.description}</span></div></div>

                    <div className="cstage__info-card">
                      <strong><Briefcase size={14} /> 本鱼的小金库</strong>
                      <div className="cstage__coins-line"><Coins size={16} /><b>{state.coins}</b><span>金币</span></div>
                      <p>喂食会花金币。让本鱼去工作赚金币，工作会按工作量消耗体力并需要等待时间。</p>
                    </div>
                    <div className="cstage__info-card cstage__info-card--quiet">
                      <strong><Clock3 size={14} /> 互动时间</strong>
                      <p>陪玩后需间隔 2 分钟；休息后需间隔 5 分钟。工作期间不能陪玩或休息。</p>
                      <div className="cstage__mini-timers">
                        <span>陪玩 {playRemain > 0 ? secondsText(playRemain) : '可用'}</span>
                        <span>休息 {restRemain > 0 ? secondsText(restRemain) : '可用'}</span>
                      </div>
                    </div>
                    <div className="cstage__side-foot">已经完成了 {state.jobsDone} 份工作 · 本鱼会记得主人的喜好</div>
                  </aside>

                  <section className={`cstage__spotlight ${carePanel ? 'has-drawer' : ''}`}>
                    <div className="cstage__speech"><span>{sending ? '本鱼正在想怎么回主人…' : speech}</span></div>
                    <div className={`cstage__character act-${action}`}>
                      <div className="cstage__character-glow" />
                      <img key={`${action}-${animKey}`} src={dafeiyu} alt={`${snapshot.config.name}的${action === 'work' ? '工作' : action === 'eat' ? '进食' : action === 'happy' ? '开心' : action === 'rest' ? '休息' : action === 'play' ? '玩耍' : action === 'talk' ? '说话' : action === 'pout' ? '鼓起脸' : '待机'}动作`} draggable={false} />
                      <div className="cstage__particles" aria-hidden="true">
                        {particles.map((emoji, index) => emoji ? <span key={`${animKey}-${index}`} className={`cstage__particle cstage__particle--${index + 1}`}>{emoji}</span> : null)}
                      </div>
                    </div>

                    <div className="cstage__actions">
                      <button type="button" className={`cstage__action ${carePanel === 'feed' ? 'is-open' : ''}`} disabled={Boolean(busy) || sending || state.fullness >= 99} title="打开美食商店，用金币给本鱼买吃的" onClick={() => setCarePanel((value) => value === 'feed' ? null : 'feed')}>
                        <span className="cstage__action-icon cstage__action-icon--feed"><UtensilsCrossed size={18} /></span><span><strong>喂食</strong><small>美食商店</small></span>
                      </button>
                      {CARE.map(({ id, label, icon: Icon }) => {
                        const remain = id === 'play' ? playRemain : id === 'rest' ? restRemain : 0;
                        const blockedByWork = Boolean(work);
                        return (
                          <button key={id} type="button" className="cstage__action" disabled={Boolean(busy) || sending || remain > 0 || blockedByWork || (id === 'rest' && state.energy >= 99)} title={id === 'pet' ? '摸摸头：每次好感度 +0.0001' : remain > 0 ? `还需要等待 ${secondsText(remain)}` : blockedByWork ? '本鱼正在工作' : undefined} onClick={() => { void care(id); }}>
                            <span className="cstage__action-icon"><Icon size={18} /></span><span><strong>{label}</strong><small>{remain > 0 ? secondsText(remain) : id === 'pet' ? '+0.0001' : id === 'play' ? '间隔 2 分钟' : '间隔 5 分钟'}</small></span>
                          </button>
                        );
                      })}
                      <button type="button" className={`cstage__action ${carePanel === 'work' ? 'is-open' : ''}`} disabled={Boolean(busy) || sending} title="打开工作列表，让本鱼赚金币" onClick={() => setCarePanel((value) => value === 'work' ? null : 'work')}>
                        <span className="cstage__action-icon cstage__action-icon--work"><Briefcase size={18} /></span><span><strong>工作</strong><small>{work ? `${work.jobName} ${workRemain > 0 ? secondsText(workRemain) : '可领取'}` : '赚金币'}</small></span>
                      </button>
                    </div>

                    {carePanel === 'feed' && (
                      <div className="cstage__drawer cstage__drawer--food">
                        <div className="cstage__drawer-head">
                          <strong>🍽️ 本鱼的美食商店</strong>
                          <span>金币 {state.coins} · 点选立即投喂</span>
                          <button type="button" aria-label="关闭美食商店" onClick={() => setCarePanel(null)}><X size={14} /></button>
                        </div>
                        {state.fullness >= 99 && <div className="cstage__drawer-warning">本鱼吃得太饱啦，先消化一下再喂吧。</div>}
                        <div className="cstage__food-grid">
                          {catalog.foods.map((food) => {
                            const poor = state.coins < food.price;
                            return (
                              <button key={food.id} type="button" className={`cstage__food ${poor ? 'is-poor' : ''}`} disabled={Boolean(busy) || sending || poor || state.fullness >= 99} title={food.desc} onClick={() => { void feed(food.id); }}>
                                <span className="cstage__food-emoji">{food.emoji}</span>
                                <span className="cstage__food-text"><strong>{food.name}</strong><small>饱食 +{food.fullness} · 心情 +{food.mood} · 好感 +{food.affection}</small></span>
                                <span className="cstage__food-price"><Coins size={11} /> {food.price}</span>
                              </button>
                            );
                          })}
                        </div>
                      </div>
                    )}

                    {carePanel === 'work' && (
                      <div className="cstage__drawer cstage__drawer--work">
                        <div className="cstage__drawer-head">
                          <strong>💼 本鱼的工作</strong>
                          <span>体力 {state.energy}/100 · 按工作量消耗体力</span>
                          <button type="button" aria-label="关闭工作列表" onClick={() => setCarePanel(null)}><X size={14} /></button>
                        </div>
                        {work ? (
                          <div className="cstage__active-work">
                            <span className="cstage__active-emoji">{work.emoji || '💼'}</span>
                            <div><strong>{work.jobName}</strong><small>工作量 {work.load} · 已扣体力 {work.energyCost} · 报酬 {work.coins} 金币</small></div>
                            <div className="cstage__active-timer"><b>{workRemain > 0 ? secondsText(workRemain) : '可以领取'}</b><small>{workRemain > 0 ? '剩余时间' : '工作完成'}</small></div>
                            <button type="button" className="button button--primary button--small" disabled={busy === 'collect' || busy === 'work' || workRemain > 0} onClick={() => { void collectWork(true); }}>
                              {busy === 'collect' ? <LoaderCircle size={14} className="spin" /> : <Coins size={14} />} 领取 {work.coins} 金币
                            </button>
                          </div>
                        ) : (
                          <div className="cstage__job-list">
                            {catalog.jobs.map((job) => {
                              const tired = state.energy < job.energyCost;
                              return (
                                <button key={job.id} type="button" className={`cstage__job ${tired ? 'is-tired' : ''}`} disabled={Boolean(busy) || sending || tired} title={job.desc} onClick={() => { void startWork(job.id); }}>
                                  <span className="cstage__job-emoji">{job.emoji}</span>
                                  <span className="cstage__job-text"><strong>{job.name}</strong><small>工作量 {job.load} · {durationText(job.durationSec)} · 体力 -{job.energyCost}</small></span>
                                  <span className="cstage__job-reward"><Coins size={12} /> +{job.coins}</span>
                                </button>
                              );
                            })}
                          </div>
                        )}
                      </div>
                    )}
                  </section>

                  <aside className="cstage__chat">
                    <div className="cstage__chat-head"><span><MessageCircleHeart size={15} /> 和{snapshot.config.name}聊天</span><small className={snapshot.config.provider === 'openai' && snapshot.hasApiKey ? 'is-deepseek' : ''}>{providerLabel}</small></div>
                    <div className="cstage__messages" ref={listRef}>
                      <div className="cstage__bubble cstage__bubble--assistant cstage__bubble--greeting">{snapshot.config.greeting}</div>
                      {snapshot.messages.map((message) => (
                        <div key={message.id} className={`cstage__bubble ${message.role === 'user' ? 'cstage__bubble--user' : 'cstage__bubble--assistant'} ${message.kind ? 'is-event' : ''}`}>{message.content}</div>
                      ))}
                      {sending && <div className="cstage__bubble cstage__bubble--assistant cstage__typing"><i /><i /><i /><span>本鱼正在打字…</span></div>}
                    </div>
                    <form className="cstage__composer" onSubmit={send}>
                      <textarea ref={inputRef} value={text} onChange={(event) => setText(event.target.value)} onKeyDown={(event) => { if (event.key === 'Enter' && !event.shiftKey) { event.preventDefault(); void send(); } }} placeholder={`和${snapshot.config.name}说点什么…（Enter 发送）`} maxLength={2000} rows={2} disabled={sending} />
                      <div className="cstage__composer-foot">
                        <button type="button" className="cstage__clear" disabled={!snapshot.messages.length || sending || Boolean(busy)} onClick={() => { void clearChat(); }}><X size={12} /> 清空聊天</button>
                        <button type="submit" className="cstage__send" disabled={!text.trim() || sending}>{sending ? <LoaderCircle size={14} className="spin" /> : <Send size={14} />} 发送</button>
                      </div>
                    </form>
                  </aside>
                </div>
              )}
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </>
  );
}
