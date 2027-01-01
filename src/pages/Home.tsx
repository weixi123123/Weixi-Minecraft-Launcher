import { useEffect, useMemo, useRef, useState } from 'react';
import { AnimatePresence, motion, type Variants } from 'framer-motion';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronRight,
  Clock3,
  Cpu,
  Gamepad2,
  LoaderCircle,
  MemoryStick,
  PackageOpen,
  Play,
  Plus,
  Puzzle,
  Radio,
  ScrollText,
  Settings2,
  ShieldCheck,
  Sparkles,
  UserRoundPlus,
  WifiOff,
} from 'lucide-react';
import { formatError, formatPlayTime, loaderLabel, relativeTime } from '../api';
import { useApp } from '../app-context';
import type { HomePageData, HomePageItem, InstanceRecord } from '../types';
import { Companion } from '../components/Companion';
import { FloatingIsland } from '../components/FloatingIsland';
import { InstanceGlyph } from '../components/InstanceGlyph';
import { UpdateNotice } from '../components/UpdateNotice';

const container: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.055, delayChildren: 0.04 } },
};
const itemMotion: Variants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 320, damping: 30 } },
};

function greeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return '夜深了';
  if (hour < 11) return '早上好';
  if (hour < 14) return '中午好';
  if (hour < 18) return '下午好';
  return '晚上好';
}

function englishGreeting(): string {
  const hour = new Date().getHours();
  if (hour < 5) return 'STILL AWAKE';
  if (hour < 12) return 'GOOD MORNING';
  if (hour < 18) return 'GOOD AFTERNOON';
  return 'GOOD EVENING';
}

export function HomePage() {
  const {
    homePage, addToast, activeAccount, activeInstance, activeId, config, instances, launchingId, game,
    setPage, setAccountOpen, setInstanceOpen, setLogsOpen, launch, selectInstance,
  } = useApp();
  const pageData: HomePageData = useMemo(() => homePage || { items: [], background: null }, [homePage]);
  const [playingId, setPlayingId] = useState<string | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const items = pageData.items;
  const showHero = config?.homeShowHero !== false;
  const showGames = config?.homeShowGames !== false;
  const showExplore = config?.homeShowExplore !== false;
  const showCustom = config?.homeShowCustom !== false;

  const featuredInstances = useMemo(() => {
    const sorted = instances.slice().sort((a, b) => {
      if (a.id === activeId) return -1;
      if (b.id === activeId) return 1;
      return (b.lastPlayedAt || b.createdAt) - (a.lastPlayedAt || a.createdAt);
    });
    return sorted.slice(0, 3);
  }, [instances, activeId]);

  const memoryGb = ((config?.maxMemoryMb || 4096) / 1024).toFixed(config && config.maxMemoryMb % 1024 === 0 ? 0 : 1);

  async function playInstance(instance: InstanceRecord) {
    if (launchingId) return;
    if (activeId !== instance.id) {
      try { await selectInstance(instance.id); } catch { return; }
    }
    await launch(instance.id);
  }

  function openHomeModuleSettings() {
    setPage('settings');
    window.setTimeout(() => { document.getElementById('settings-home-modules')?.scrollIntoView({ behavior: 'smooth', block: 'start' }); }, 420);
  }

  function stopAudio() {
    const audio = audioRef.current;
    if (audio) {
      audio.onended = null;
      audio.onerror = null;
      audio.pause();
      audioRef.current = null;
    }
    setPlayingId(null);
  }

  useEffect(() => () => {
    const audio = audioRef.current;
    if (audio) { audio.onended = null; audio.onerror = null; audio.pause(); audioRef.current = null; }
  }, []);

  useEffect(() => {
    if (playingId && !items.some((item) => item.id === playingId)) stopAudio();
  }, [items, playingId]); // eslint-disable-line react-hooks/exhaustive-deps

  async function handleItemClick(item: HomePageItem) {
    if (!item.clickImage || !item.audio) return;
    if (playingId) return;
    if (audioRef.current) stopAudio();
    setPlayingId(item.id);
    try {
      const audio = new Audio(item.audio);
      audioRef.current = audio;
      audio.onended = () => {
        if (audioRef.current === audio) { audioRef.current = null; setPlayingId(null); }
      };
      audio.onerror = () => {
        if (audioRef.current === audio) {
          audioRef.current = null; setPlayingId(null);
          addToast({ type: 'error', title: '音频播放失败', message: '文件可能已损坏或编码不受支持，请在设置中重新选择音频。' });
        }
      };
      await audio.play();
    } catch (err) {
      audioRef.current = null;
      setPlayingId(null);
      addToast({ type: 'error', title: '音频无法播放', message: formatError(err) });
    }
  }

  const dateText = new Intl.DateTimeFormat('zh-CN', { month: 'long', day: 'numeric', weekday: 'long' }).format(new Date());

  return (
    <motion.div className="page home-page" variants={container} initial="hidden" animate="show">
      <motion.div className="page-heading home-heading" variants={itemMotion}>
        <div>
          <span className="eyebrow">{englishGreeting()} · {dateText}</span>
          <h1>{greeting()}，{activeAccount?.name || '冒险家'}<span className="heading-dot">.</span></h1>
        </div>
        <div className="home-heading__right">
          {activeAccount ? (
            <span className="status-note">
              {activeAccount.type === 'microsoft' ? <ShieldCheck size={14} /> : <WifiOff size={14} />}
              {activeAccount.type === 'microsoft' ? '正版账户已连接' : '离线账户已连接'}
            </span>
          ) : (
            <button type="button" className="status-note status-note--button" onClick={() => setAccountOpen(true)}>
              <UserRoundPlus size={14} /> 还没有登录账户
            </button>
          )}
          <button type="button" className="icon-button icon-button--soft" title="查看运行日志" aria-label="查看运行日志" onClick={() => setLogsOpen(true)}>
            <ScrollText size={17} />
          </button>
          <button type="button" className="icon-button icon-button--soft" title="主页模块开关" aria-label="主页模块开关" onClick={openHomeModuleSettings}>
            <Settings2 size={17} />
          </button>
        </div>
      </motion.div>

      <UpdateNotice />

      {showHero && (
        <motion.section className={`hero ${activeInstance ? '' : 'hero--empty'}`} variants={itemMotion}>
          <div className="hero__ambient hero__ambient--one" />
          <div className="hero__ambient hero__ambient--two" />
          <div className="hero__grid-lines" />
          <div className="hero__content">
            <div className="hero__eyebrow">
              <span className="hero__eyebrow-dot" />
              {activeInstance ? '当前游戏' : '欢迎来到 Weixi'}
              {activeInstance?.source === 'modpack' && <span className="hero__eyebrow-tag">整合包</span>}
            </div>
            <h2 className="hero__title">
              {activeInstance ? activeInstance.name : <>向星海，<br /><span className="hero__title-accent">再出发。</span></>}
            </h2>
            {activeInstance ? (
              <div className="hero__meta">
                <span className={`mini-chip tone-${activeInstance.loader}`}>{loaderLabel[activeInstance.loader]}</span>
                <span>Minecraft {activeInstance.mcVersion}</span>
                {activeInstance.loaderVersion && <span>{activeInstance.loaderVersion}</span>}
                <i className="dot-sep">·</i>
                <span><Clock3 size={13} /> {activeInstance.lastPlayedAt ? `${relativeTime(activeInstance.lastPlayedAt)}游玩` : '尚未开始冒险'}</span>
              </div>
            ) : (
              <p className="hero__subtitle">在左侧选择游戏并启动，或前往版本库下载原版、加载器与整合包；属于你的方块世界从这里开始。</p>
            )}
            <div className="hero__actions">
              {activeInstance ? (
                <>
                  <button type="button" className="button button--hero-ghost" onClick={() => setInstanceOpen(true)}>
                    <Settings2 size={17} /> 游戏管理
                  </button>
                  <button type="button" className="button button--hero-ghost" onClick={() => setLogsOpen(true)}>
                    <ScrollText size={17} /> 运行日志
                  </button>
                </>
              ) : (
                <>
                  <button type="button" className="button button--hero" onClick={() => setPage('versions')}>
                    <Sparkles size={19} /> 挑选一个版本
                  </button>
                  <button type="button" className="button button--hero-ghost" onClick={() => setAccountOpen(true)}>
                    <UserRoundPlus size={17} /> 登录账户
                  </button>
                </>
              )}
            </div>
            <div className="hero__foot">
              {activeInstance ? (
                <>
                  <span>已游玩 {formatPlayTime(activeInstance.totalPlayMs)}</span>
                  <span className="dot-sep">·</span>
                  <span>累计 {activeInstance.playCount || 0} 次启动</span>
                </>
              ) : (
                <span>支持正式版、快照与全部历史版本，内置 Fabric / Forge / NeoForge / Quilt</span>
              )}
            </div>
          </div>
          <div className="hero__art"><FloatingIsland /></div>
          <div className="hero__runtime">
            <span className="hero__runtime-chip"><Cpu size={13} /> {config?.javaMode === 'manual' && config.javaPath ? '手动 Java' : 'Java 自动'}</span>
            <span className="hero__runtime-chip"><MemoryStick size={13} /> {memoryGb} GB 内存</span>
          </div>
        </motion.section>
      )}

      {showCustom && items.length > 0 && (
        <motion.section className="home-custom-canvas home-custom-canvas--in-home" variants={itemMotion}>
          <div className="home-mosaic">
            <AnimatePresence initial={false}>
              {items.map((item) => {
                const playing = playingId === item.id;
                const interactive = Boolean(item.clickImage && item.audio);
                return (
                  <motion.article
                    key={item.id}
                    layout
                    initial={{ opacity: 0, y: 14, scale: 0.98 }}
                    animate={{ opacity: 1, y: 0, scale: 1 }}
                    exit={{ opacity: 0, scale: 0.94 }}
                    transition={{ type: 'spring', stiffness: 340, damping: 30 }}
                    className={`home-media-card ${playing ? 'is-playing' : ''} ${interactive ? 'is-interactive' : ''}`}
                    data-playing={playing ? 'true' : 'false'}
                  >
                    <button
                      type="button"
                      className="home-media-card__view"
                      disabled={Boolean(playingId)}
                      onClick={() => { void handleItemClick(item); }}
                      aria-label={interactive ? `${item.title}：点击切换图片并播放音频` : item.title}
                    >
                      <AnimatePresence mode="wait" initial={false}>
                        <motion.img
                          key={playing ? 'click' : 'base'}
                          src={playing ? item.clickImage : item.image}
                          alt={item.title}
                          draggable={false}
                          initial={{ opacity: 0, scale: 1.035 }}
                          animate={{ opacity: 1, scale: 1 }}
                          exit={{ opacity: 0 }}
                          transition={{ duration: 0.24, ease: [0.22, 1, 0.36, 1] }}
                        />
                      </AnimatePresence>
                    </button>
                  </motion.article>
                );
              })}
            </AnimatePresence>
          </div>
        </motion.section>
      )}

      {showGames && (
        <motion.section className="home-section" variants={itemMotion}>
          <div className="section-heading">
            <div>
              <h2>我的游戏</h2>
              <span className="section-count">{instances.length}</span>
            </div>
            <button type="button" className="text-button text-button--arrow" onClick={() => setInstanceOpen(true)}>
              管理全部 <ChevronRight size={15} />
            </button>
          </div>
          {instances.length === 0 ? (
            <div className="onboarding-card">
              <div className="onboarding-card__art">
                <div className="orbital-ring"><Gamepad2 size={34} /></div>
              </div>
              <div className="onboarding-card__text">
                <span className="eyebrow">READY WHEN YOU ARE</span>
                <h3>创建你的第一个游戏</h3>
                <p>按顺序完成下面三步，就可以进入 Minecraft 的世界。</p>
                <div className="onboarding-steps">
                  <button type="button" onClick={() => setPage('versions')}><i>01</i><span><strong>下载游戏版本</strong><small>原版或带加载器</small></span><ChevronRight size={15} /></button>
                  <button type="button" onClick={() => setAccountOpen(true)}><i>02</i><span><strong>登录账户</strong><small>离线或微软正版</small></span><ChevronRight size={15} /></button>
                  <button type="button" onClick={() => setPage('mods')}><i>03</i><span><strong>挑选模组</strong><small>让世界更精彩</small></span><ChevronRight size={15} /></button>
                </div>
              </div>
            </div>
          ) : (
            <div className="instance-grid">
              {featuredInstances.map((instance, index) => {
                const active = instance.id === activeId;
                const isLaunching = launchingId === instance.id || (game.status === 'launching' && game.instanceId === instance.id);
                const isRunning = game.status === 'running' && game.instanceId === instance.id;
                return (
                  <motion.article
                    key={instance.id}
                    className={`instance-card ${active ? 'is-active' : ''}`}
                    onClick={() => { if (!active) void selectInstance(instance.id).catch(() => {}); }}
                    whileHover={{ y: -4 }}
                    transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                  >
                    <div className="instance-card__top">
                      <InstanceGlyph instance={instance} size={50} />
                      <div className="instance-card__badges">
                        {active && <span className="badge badge--accent"><CheckCircle2 size={12} /> 当前</span>}
                        {isRunning && <span className="badge badge--success">运行中</span>}
                      </div>
                    </div>
                    <h3>{instance.name}</h3>
                    <div className="instance-card__meta">
                      <span className={`mini-chip tone-${instance.loader}`}>{loaderLabel[instance.loader]}</span>
                      <span>MC {instance.mcVersion}</span>
                      {instance.loaderVersion && <span>{instance.loaderVersion}</span>}
                    </div>
                    <div className="instance-card__foot">
                      <span className="instance-card__played">
                        {instance.lastPlayedAt ? `${relativeTime(instance.lastPlayedAt)}游玩` : '等待第一次冒险'}
                      </span>
                      <button
                        type="button"
                        className="instance-card__play"
                        aria-label={`启动 ${instance.name}`}
                        title={isRunning ? '查看运行状态' : '启动游戏'}
                        disabled={(Boolean(launchingId) && !isLaunching) || (game.status === 'running' && !isRunning)}
                        onClick={(event) => {
                          event.stopPropagation();
                          if (isRunning) { setLogsOpen(true); return; }
                          void playInstance(instance);
                        }}
                      >
                        {isLaunching ? <LoaderCircle size={18} className="spin" /> : isRunning ? <Radio size={17} /> : <Play size={17} fill="currentColor" />}
                      </button>
                    </div>
                    <span className="instance-card__index">0{index + 1}</span>
                  </motion.article>
                );
              })}
              {featuredInstances.length < 3 && (
                <motion.button
                  type="button"
                  className="instance-add-card"
                  onClick={() => setPage('versions')}
                  whileHover={{ y: -4 }}
                  transition={{ type: 'spring', stiffness: 380, damping: 28 }}
                >
                  <span className="instance-add-card__icon"><Plus size={22} /></span>
                  <strong>添加新游戏</strong>
                  <span>从版本库下载原版或模组加载器</span>
                </motion.button>
              )}
            </div>
          )}
        </motion.section>
      )}

      {showExplore && (
        <motion.section className="home-section" variants={itemMotion}>
          <div className="section-heading">
            <div>
              <h2>探索更多</h2>
              <span className="section-sub">让每一次进入世界，都有新的理由。</span>
            </div>
          </div>
          <div className="explore-grid">
            <button type="button" className="explore-card explore-card--mods" onClick={() => setPage('mods')}>
              <span className="explore-card__glow" />
              <span className="explore-card__icon"><Puzzle size={25} /></span>
              <span className="explore-card__text">
                <small>MOD WORKSHOP</small>
                <strong>给世界加一点不一样</strong>
                <span>从性能优化到全新维度，探索数万款社区模组。</span>
              </span>
              <span className="explore-card__arrow"><ArrowUpRight size={19} /></span>
              <i className="explore-card__shape explore-card__shape--one" />
              <i className="explore-card__shape explore-card__shape--two" />
            </button>
            <button type="button" className="explore-card explore-card--packs" onClick={() => setPage('modpacks')}>
              <span className="explore-card__glow" />
              <span className="explore-card__icon"><PackageOpen size={25} /></span>
              <span className="explore-card__text">
                <small>MODPACK COLLECTION</small>
                <strong>一键装下别人的世界</strong>
                <span>精心打包的整合包，下载即玩，不必逐个配置。</span>
              </span>
              <span className="explore-card__arrow"><ArrowUpRight size={19} /></span>
              <i className="explore-card__shape explore-card__shape--three" />
            </button>
          </div>
        </motion.section>
      )}

      <Companion />
    </motion.div>
  );
}
