import { useEffect, useMemo, useState } from 'react';
import {
  Bot,
  Check,
  CircleAlert,
  CloudDownload,
  Coffee,
  Cpu,
  FolderOpen,
  Gauge,
  Globe,
  HardDrive,
  ImagePlus,
  Info,
  KeyRound,
  LayoutGrid,
  LoaderCircle,
  MemoryStick,
  Monitor,
  Moon,
  Palette,
  RefreshCw,
  Save,
  ShieldCheck,
  Sparkles,
  Sun,
  Terminal,
  Zap,
} from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import type { Accent, Config, DownloadSource, JavaInfo } from '../types';
import { Logo } from '../components/Logo';
import { HomePageEditor } from '../components/HomePageEditor';
import { AISettings } from '../components/AISettings';
import { UpdatePanel } from '../components/UpdatePanel';

const DRAFT_KEYS = [
  'gameDir', 'javaMode', 'javaPath', 'minMemoryMb', 'maxMemoryMb', 'width', 'height',
  'fullscreen', 'jvmArgs', 'gameArgs', 'autoDownloadJava', 'downloadConcurrency',
  'downloadSource', 'accent', 'reduceMotion', 'showSnapshots', 'theme',
  'homeShowHero', 'homeShowGames', 'homeShowExplore', 'homeShowCustom',
  'autoUpdateCheck',
] as const;
type DraftKey = (typeof DRAFT_KEYS)[number];
type Draft = Pick<Config, DraftKey>;

function makeDraft(config: Config): Draft {
  return {
    gameDir: config.gameDir,
    javaMode: config.javaMode,
    javaPath: config.javaPath,
    minMemoryMb: config.minMemoryMb,
    maxMemoryMb: config.maxMemoryMb,
    width: config.width,
    height: config.height,
    fullscreen: config.fullscreen,
    jvmArgs: config.jvmArgs,
    gameArgs: config.gameArgs,
    autoDownloadJava: config.autoDownloadJava,
    downloadConcurrency: config.downloadConcurrency,
    downloadSource: config.downloadSource,
    accent: config.accent,
    reduceMotion: config.reduceMotion,
    showSnapshots: config.showSnapshots,
    theme: config.theme,
    homeShowHero: config.homeShowHero,
    homeShowGames: config.homeShowGames,
    homeShowExplore: config.homeShowExplore,
    homeShowCustom: config.homeShowCustom,
    autoUpdateCheck: config.autoUpdateCheck,
  };
}

const SECTIONS = [
  { id: 'java', label: '游戏与 Java', icon: Coffee },
  { id: 'launch', label: '内存与启动', icon: Gauge },
  { id: 'network', label: '下载与网络', icon: CloudDownload },
  { id: 'appearance', label: '外观与动效', icon: Palette },
  { id: 'home-modules', label: '主页模块', icon: LayoutGrid },
  { id: 'homepage', label: '自定义页面', icon: ImagePlus },
  { id: 'ai', label: 'AI 伙伴', icon: Bot },
  { id: 'updates', label: '检查更新', icon: RefreshCw },
  { id: 'account', label: '账户与高级', icon: KeyRound },
  { id: 'about', label: '关于 Weixi', icon: Info },
];

const ACCENTS: { id: Accent; label: string; desc: string; colors: [string, string] }[] = [
  { id: 'sakura', label: '樱花粉', desc: '柔粉、花瓣、微光', colors: ['#ff8fb8', '#ffd0e0'] },
  { id: 'aqua', label: '潮汐青', desc: '清澈、沉静', colors: ['#58e6d9', '#5db8ff'] },
  { id: 'violet', label: '星云紫', desc: '神秘、梦幻', colors: ['#b59cff', '#ff9bd2'] },
  { id: 'sunset', label: '落日橙', desc: '温暖、明亮', colors: ['#ffb86b', '#ff7a8a'] },
];

const SOURCES: { id: DownloadSource; label: string; desc: string; icon: typeof Zap }[] = [
  { id: 'auto', label: '自动选择', desc: '官方源优先，失败时回退到国内镜像', icon: Zap },
  { id: 'official', label: '仅用官方', desc: 'Mojang、Fabric 与 Forge 官方服务器', icon: Globe },
  { id: 'mirror', label: '国内镜像', desc: '优先 BMCLAPI，下载通常更快', icon: CloudDownload },
];

function Switch({ checked, onChange, label }: { checked: boolean; onChange: (value: boolean) => void; label: string }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={checked}
      aria-label={label}
      className={`switch ${checked ? 'is-on' : ''}`}
      onClick={() => onChange(!checked)}
    >
      <span className="switch__thumb" />
    </button>
  );
}

export function SettingsPage() {
  const { config, info, updateConfig, addToast } = useApp();
  const [draft, setDraft] = useState<Draft | null>(config ? makeDraft(config) : null);
  const [saving, setSaving] = useState(false);
  const [javaList, setJavaList] = useState<JavaInfo[]>([]);
  const [detecting, setDetecting] = useState(false);
  const [detectError, setDetectError] = useState<string | null>(null);

  useEffect(() => {
    if (config && !draft) setDraft(makeDraft(config));
  }, [config, draft]);

  async function detectJava(explicitPath?: string) {
    setDetecting(true);
    setDetectError(null);
    try {
      const list = await api.java.detect(explicitPath);
      setJavaList(list);
      if (list.length === 0) {
        addToast({ type: 'info', title: '没有检测到本机 Java', message: '开启自动下载后，启动游戏时会自动准备合适的运行时。' });
      }
    } catch (error) {
      setDetectError(formatError(error));
    } finally { setDetecting(false); }
  }

  useEffect(() => {
    let cancelled = false;
    setDetecting(true);
    api.java.detect()
      .then((list) => { if (!cancelled) setJavaList(list); })
      .catch((error) => { if (!cancelled) setDetectError(formatError(error)); })
      .finally(() => { if (!cancelled) setDetecting(false); });
    return () => { cancelled = true; };
  }, []);

  const baseDraft = useMemo(() => (config ? makeDraft(config) : null), [config]);
  const dirty = Boolean(draft && baseDraft && JSON.stringify(draft) !== JSON.stringify(baseDraft));

  const validationErrors = useMemo(() => {
    if (!draft) return [];
    const errors: string[] = [];
    if (!draft.gameDir.trim()) errors.push('游戏目录不能为空');
    if (draft.minMemoryMb > draft.maxMemoryMb) errors.push('最小内存不能大于最大内存');
    if (!/^[A-Za-z]:[\\/]|^\//.test(draft.gameDir.trim())) errors.push('游戏目录必须是绝对路径');
    if (!Number.isInteger(draft.width) || draft.width < 320 || draft.width > 7680) errors.push('窗口宽度需要在 320–7680 之间');
    if (!Number.isInteger(draft.height) || draft.height < 240 || draft.height > 4320) errors.push('窗口高度需要在 240–4320 之间');
    return errors;
  }, [draft]);

  if (!config || !draft) return null;

  function update<K extends DraftKey>(key: K, value: Draft[K]) {
    setDraft((prev) => (prev ? { ...prev, [key]: value } : prev));
  }

  async function save() {
    if (!draft || saving || validationErrors.length > 0 || !dirty) return;
    setSaving(true);
    try {
      const patch: Partial<Config> = {};
      for (const key of DRAFT_KEYS) {
        (patch as Record<string, unknown>)[key] = typeof draft[key] === 'string' ? String(draft[key]).trim() : draft[key];
      }
      const next = await updateConfig(patch);
      setDraft(makeDraft(next));
      addToast({ type: 'success', title: '设置已保存', message: '新的配置已经生效。' });
    } catch {
      // Context shows the detailed failure toast.
    } finally { setSaving(false); }
  }

  async function pickDirectory() {
    try {
      const picked = await api.dialog.pickDirectory();
      if (picked) update('gameDir', picked);
    } catch (error) { addToast({ type: 'error', title: '无法选择目录', message: formatError(error) }); }
  }

  async function pickJava() {
    try {
      const picked = await api.dialog.pickJava();
      if (picked) { update('javaMode', 'manual'); update('javaPath', picked); setDetectError(null); }
    } catch (error) { addToast({ type: 'error', title: '无法选择 Java', message: formatError(error) }); }
  }

  async function openGameFolder() {
    try { await api.openFolder('game'); }
    catch (error) { addToast({ type: 'error', title: '无法打开游戏目录', message: formatError(error) }); }
  }

  const physicalMemoryGb = info ? Math.round(info.totalMemoryMb / 1024) : 8;
  const sliderMax = Math.max(4096, Math.min(65536, Math.floor(((info?.totalMemoryMb || 8192) * 0.85) / 256) * 256), draft.maxMemoryMb);
  const concurrencyOptions = Array.from(new Set([4, 8, 12, 16, 24, 32, draft.downloadConcurrency])).sort((a, b) => a - b);

  return (
    <div className="page settings-page">
      <header className="page-heading settings-heading">
        <div>
          <span className="eyebrow">PREFERENCES · MAKE IT YOURS</span>
          <h1>设置<span className="heading-dot">.</span></h1>
          <p>让 Weixi Minecraft Launcher 更贴合你的设备与习惯。</p>
        </div>
        <div className="settings-heading__actions">
          {dirty && <span className="unsaved-dot"><span /> 有未保存的更改</span>}
          <button type="button" className="button button--primary" disabled={!dirty || saving || validationErrors.length > 0} onClick={() => { void save(); }}>
            {saving ? <LoaderCircle size={16} className="spin" /> : <Save size={16} />}
            {saving ? '正在保存…' : '保存设置'}
          </button>
        </div>
      </header>

      <div className="settings-layout">
        <nav className="settings-nav" aria-label="设置分类">
          {SECTIONS.map((section) => {
            const Icon = section.icon;
            return (
              <button
                key={section.id}
                type="button"
                onClick={() => { document.getElementById(`settings-${section.id}`)?.scrollIntoView({ behavior: config.reduceMotion ? 'auto' : 'smooth', block: 'start' }); }}
              >
                <Icon size={16} /> {section.label}
              </button>
            );
          })}
          <div className="settings-nav__foot">
            <Sparkles size={14} />
            <span>所有设置自动保存在本机</span>
          </div>
        </nav>

        <div className="settings-content">
          {validationErrors.length > 0 && (
            <div className="settings-validation">
              <CircleAlert size={16} />
              <div><strong>请先修正以下内容</strong><span>{validationErrors.join('；')}</span></div>
            </div>
          )}

          <section className="settings-card" id="settings-java">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--teal"><Coffee size={19} /></span>
              <div><h2>游戏与 Java</h2><p>游戏安装位置、Java 运行时的选择与管理。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="field-group">
                <label className="field-label" htmlFor="game-dir">游戏目录</label>
                <div className="path-field">
                  <input id="game-dir" className="text-input text-input--mono" value={draft.gameDir} onChange={(event) => update('gameDir', event.target.value)} spellCheck={false} />
                  <button type="button" className="button button--soft button--small" onClick={() => { void pickDirectory(); }}><FolderOpen size={14} /> 更换</button>
                  <button type="button" className="icon-button icon-button--soft" title="打开当前游戏目录" aria-label="打开当前游戏目录" onClick={() => { void openGameFolder(); }}><HardDrive size={16} /></button>
                </div>
                <p className="field-hint">版本、存档、模组与 Java 运行时都会保存在这里。更改目录后，已有游戏仍留在原目录，请按需迁移。</p>
              </div>

              <div className="field-group">
                <span className="field-label">Java 运行时</span>
                <div className="choice-cards choice-cards--two">
                  <button type="button" className={`choice-card ${draft.javaMode === 'auto' ? 'is-active' : ''}`} onClick={() => update('javaMode', 'auto')}>
                    <span className="choice-card__radio">{draft.javaMode === 'auto' && <Check size={12} />}</span>
                    <div><strong>自动管理 <em>推荐</em></strong><span>按版本需要自动匹配 Java 8 / 17 / 21 / 25，缺失时自动下载。</span></div>
                  </button>
                  <button type="button" className={`choice-card ${draft.javaMode === 'manual' ? 'is-active' : ''}`} onClick={() => update('javaMode', 'manual')}>
                    <span className="choice-card__radio">{draft.javaMode === 'manual' && <Check size={12} />}</span>
                    <div><strong>手动指定</strong><span>使用你选择的 Java，适合高级用户或特殊运行时。</span></div>
                  </button>
                </div>
              </div>

              {draft.javaMode === 'manual' && (
                <div className="field-group field-group--inset">
                  <label className="field-label" htmlFor="java-path">Java 可执行文件路径</label>
                  <div className="path-field">
                    <input id="java-path" className="text-input text-input--mono" placeholder="例如 C:\\Program Files\\Eclipse Adoptium\\jdk-21\\bin\\java.exe" value={draft.javaPath} onChange={(event) => update('javaPath', event.target.value)} spellCheck={false} />
                    <button type="button" className="button button--soft button--small" onClick={() => { void pickJava(); }}><FolderOpen size={14} /> 浏览</button>
                  </div>
                  <p className="field-hint">手动 Java 的版本必须与每个游戏版本的要求匹配，否则启动前会给出提示。</p>
                </div>
              )}

              <div className="field-group">
                <div className="detected-java__head">
                  <div><span className="field-label">已检测到的 Java</span><p className="field-hint">自动模式下会优先选择与 Minecraft 版本完全匹配的 Java。</p></div>
                  <button type="button" className="button button--ghost button--small" disabled={detecting} onClick={() => { void detectJava(draft.javaMode === 'manual' && draft.javaPath.trim() ? draft.javaPath.trim() : undefined); }}>
                    {detecting ? <LoaderCircle size={14} className="spin" /> : <RefreshCw size={14} />} 重新检测
                  </button>
                </div>
                {javaList.length > 0 ? (
                  <div className="java-list">
                    {javaList.slice(0, 5).map((java) => (
                      <button
                        key={java.path}
                        type="button"
                        className={`java-item ${draft.javaMode === 'manual' && draft.javaPath === java.path ? 'is-selected' : ''}`}
                        title={java.path}
                        onClick={() => { update('javaMode', 'manual'); update('javaPath', java.path); }}
                      >
                        <span className="java-item__major">Java {java.major}</span>
                        <span className="java-item__version">{java.version}</span>
                        <span className="java-item__path">{java.path}</span>
                      </button>
                    ))}
                  </div>
                ) : detecting ? (
                  <div className="java-scan"><LoaderCircle size={16} className="spin" /> 正在扫描本机 Java 运行时…</div>
                ) : (
                  <div className="java-empty"><Cpu size={16} /><span>尚未检测到可用的 Java。{draft.autoDownloadJava ? '首次启动时会自动准备合适的运行时。' : '请手动指定，或开启自动下载。'}</span></div>
                )}
                {detectError && <div className="inline-error"><CircleAlert size={15} />{detectError}</div>}
              </div>

              <div className="setting-row">
                <div><strong>自动下载 Java 运行时</strong><p>找不到匹配的 Java 时，从 Mojang 官方运行时目录下载并逐个校验 SHA-1，优先通过国内镜像加速。</p></div>
                <Switch checked={draft.autoDownloadJava} onChange={(value) => update('autoDownloadJava', value)} label="自动下载 Java 运行时" />
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-launch">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--blue"><Gauge size={19} /></span>
              <div><h2>内存与启动</h2><p>让游戏流畅运行，同时给系统留出足够的空间。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="memory-panel">
                <div className="memory-panel__top">
                  <div><span className="field-label">最大内存</span><strong>{draft.maxMemoryMb} <small>MB</small></strong></div>
                  <span className="memory-panel__hint"><MemoryStick size={14} /> 本机物理内存约 {physicalMemoryGb} GB</span>
                </div>
                <input
                  className="range-input"
                  type="range"
                  min={1024}
                  max={sliderMax}
                  step={256}
                  value={Math.min(draft.maxMemoryMb, sliderMax)}
                  onChange={(event) => {
                    const value = Number(event.target.value);
                    setDraft((prev) => prev ? { ...prev, maxMemoryMb: value, minMemoryMb: Math.min(prev.minMemoryMb, value) } : prev);
                  }}
                  aria-label="最大内存"
                />
                <div className="range-labels"><span>1 GB</span><span>{Math.round(sliderMax / 1024)} GB</span></div>
                <p className="field-hint">建议分配 2–6 GB。分配越多并不一定越快，记得为操作系统留出至少 2 GB。</p>
                <div className="memory-panel__min">
                  <label className="field-label" htmlFor="min-memory">最小内存（MB）</label>
                  <input id="min-memory" type="number" className="text-input text-input--number" min={256} max={draft.maxMemoryMb} step={256} value={draft.minMemoryMb} onChange={(event) => update('minMemoryMb', Math.max(256, Number(event.target.value) || 0))} />
                  <span>{draft.minMemoryMb >= 256 ? `${(draft.minMemoryMb / 1024).toFixed(2)} GB` : '至少 256 MB'}</span>
                </div>
              </div>

              <div className="field-group">
                <span className="field-label">游戏窗口</span>
                <div className="resolution-row">
                  <div className="number-with-icon"><Monitor size={16} /><input type="number" aria-label="窗口宽度" min={320} max={7680} value={draft.width} onChange={(event) => update('width', Number(event.target.value) || 0)} /><span>×</span><input type="number" aria-label="窗口高度" min={240} max={4320} value={draft.height} onChange={(event) => update('height', Number(event.target.value) || 0)} /></div>
                  <span className="field-hint">像素。全屏启动时仍会保留此分辨率设置。</span>
                </div>
              </div>

              <div className="setting-row">
                <div><strong>全屏启动</strong><p>每次启动游戏时自动进入全屏模式。</p></div>
                <Switch checked={draft.fullscreen} onChange={(value) => update('fullscreen', value)} label="全屏启动" />
              </div>

              <div className="field-group advanced-fields">
                <div className="advanced-fields__title"><Terminal size={16} /><span>高级启动参数</span><small>留空即可，通常不需要修改</small></div>
                <label className="field-label" htmlFor="jvm-args">JVM 参数</label>
                <input id="jvm-args" className="text-input text-input--mono" value={draft.jvmArgs} placeholder="-XX:+UseG1GC -Dsun.rmi.dgc.server.gcInterval=…" onChange={(event) => update('jvmArgs', event.target.value)} spellCheck={false} />
                <label className="field-label" htmlFor="game-args">附加游戏参数</label>
                <input id="game-args" className="text-input text-input--mono" value={draft.gameArgs} placeholder="例如 --demo 或 --quickPlaySingleplayer 世界名" onChange={(event) => update('gameArgs', event.target.value)} spellCheck={false} />
                <p className="field-hint">参数会按空格分词，包含空格的路径请用英文双引号包裹。内存参数由上方滑块统一管理。</p>
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-network">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--green"><CloudDownload size={19} /></span>
              <div><h2>下载与网络</h2><p>控制下载来源与并发数。下载失败时会自动重试并校验文件完整性。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="field-group">
                <span className="field-label">下载源偏好</span>
                <div className="choice-cards choice-cards--three">
                  {SOURCES.map((source) => {
                    const Icon = source.icon;
                    return (
                      <button type="button" key={source.id} className={`choice-card choice-card--stack ${draft.downloadSource === source.id ? 'is-active' : ''}`} onClick={() => update('downloadSource', source.id)}>
                        <span className="choice-card__radio">{draft.downloadSource === source.id && <Check size={12} />}</span>
                        <span className="choice-card__icon"><Icon size={18} /></span>
                        <strong>{source.label}</strong>
                        <span>{source.desc}</span>
                      </button>
                    );
                  })}
                </div>
                <p className="field-hint">自动模式优先使用官方源，失败时自动切换到 BMCLAPI 镜像；NeoForge 会依次尝试官方 ForgeCDN、CreeperHost 与 BMCLAPI，尽最大可能完成安装。</p>
              </div>
              <div className="field-group">
                <span className="field-label">同时下载的文件数量</span>
                <div className="pill-options">
                  {concurrencyOptions.map((n) => (
                    <button type="button" key={n} className={draft.downloadConcurrency === n ? 'is-active' : ''} onClick={() => update('downloadConcurrency', n)}>{n}</button>
                  ))}
                </div>
                <p className="field-hint">默认 16 个并发，网络良好时可调到 24 或 32 以加快下载；网络不稳定时调低一些可以减少超时。已校验且未修改的文件会使用哈希缓存，不会在每次启动时重复读取校验。</p>
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-appearance">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--violet"><Palette size={19} /></span>
              <div><h2>外观与动效</h2><p>一点色彩，一点流动感，让启动器成为你的专属角落。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="field-group">
                <span className="field-label">界面主题</span>
                <div className="theme-options">
                  <button type="button" className={`theme-option theme-option--dark ${draft.theme === 'dark' ? 'is-active' : ''}`} onClick={() => update('theme', 'dark')}>
                    <span className="theme-option__preview theme-option__preview--dark"><i /><i /><i /><b /></span>
                    <span className="theme-option__text"><strong><Moon size={14} /> 黑色主题</strong><small>深海夜色、星屿悬浮岛与柔和霓虹</small></span>
                    <span className="theme-option__radio">{draft.theme === 'dark' && <Check size={12} />}</span>
                  </button>
                  <button type="button" className={`theme-option theme-option--light ${draft.theme === 'light' ? 'is-active' : ''}`} onClick={() => update('theme', 'light')}>
                    <span className="theme-option__preview theme-option__preview--light"><i /><i /><i /><b /></span>
                    <span className="theme-option__text"><strong><Sun size={14} /> 白色主题</strong><small>清爽的白色面板与柔和阴影</small></span>
                    <span className="theme-option__radio">{draft.theme === 'light' && <Check size={12} />}</span>
                  </button>
                </div>
                <p className="field-hint">保存设置后切换主题。自定义背景图片可在首页的「自定义页面」或「更换背景」中设置，背景会同时用于白色与黑色主题。</p>
              </div>
              <div className="field-group">
                <span className="field-label">主题强调色</span>
                <div className="accent-options">
                  {ACCENTS.map((accent) => (
                    <button type="button" key={accent.id} className={`accent-option ${draft.accent === accent.id ? 'is-active' : ''}`} onClick={() => update('accent', accent.id)}>
                      <span className="accent-swatch" style={{ background: `linear-gradient(135deg, ${accent.colors[0]}, ${accent.colors[1]})` }}>
                        {draft.accent === accent.id && <Check size={18} />}
                      </span>
                      <span><strong>{accent.label}</strong><small>{accent.desc}</small></span>
                    </button>
                  ))}
                </div>
                <p className="field-hint">强调色会立即应用到按钮、徽标、悬浮岛和进度条。</p>
              </div>
              <div className="setting-row">
                <div><strong>减少动态效果</strong><p>关闭页面切换时的位移动画与装饰漂浮动画，适合偏好安静界面的你。</p></div>
                <Switch checked={draft.reduceMotion} onChange={(value) => update('reduceMotion', value)} label="减少动态效果" />
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-home-modules">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--blue"><LayoutGrid size={19} /></span>
              <div><h2>主页模块</h2><p>把之前的首页内容加回来，并可以逐个开关这些窗口；切换后点击右上角「保存设置」生效。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="home-module-actions">
                <span>所有窗口都可以独立显示或隐藏。</span>
                <div>
                  <button type="button" className="button button--ghost button--small" onClick={() => { update('homeShowHero', true); update('homeShowGames', true); update('homeShowExplore', true); update('homeShowCustom', true); }}>全部开启</button>
                  <button type="button" className="button button--ghost button--small" onClick={() => { update('homeShowHero', false); update('homeShowGames', false); update('homeShowExplore', false); update('homeShowCustom', false); }}>全部关闭</button>
                </div>
              </div>
              <div className="setting-row">
                <div><strong>当前游戏展示卡</strong><p>首页顶部的大横幅：当前游戏、悬浮岛插画、游玩时间、游戏管理与运行日志入口。</p></div>
                <Switch checked={draft.homeShowHero} onChange={(value) => update('homeShowHero', value)} label="首页显示当前游戏展示卡" />
              </div>
              <div className="setting-row">
                <div><strong>我的游戏</strong><p>显示最近的游戏卡片、当前游戏标记、快速启动按钮与「添加新游戏」入口。</p></div>
                <Switch checked={draft.homeShowGames} onChange={(value) => update('homeShowGames', value)} label="首页显示我的游戏" />
              </div>
              <div className="setting-row">
                <div><strong>探索更多</strong><p>显示模组工坊与整合包的两张探索卡片，快速前往发现新内容。</p></div>
                <Switch checked={draft.homeShowExplore} onChange={(value) => update('homeShowExplore', value)} label="首页显示探索更多" />
              </div>
              <div className="setting-row">
                <div><strong>自定义图片画板</strong><p>显示你在「自定义页面」中添加的纯图片与点击效果；没有添加图片时不会占用位置。</p></div>
                <Switch checked={draft.homeShowCustom} onChange={(value) => update('homeShowCustom', value)} label="首页显示自定义图片" />
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-homepage">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--green"><ImagePlus size={19} /></span>
              <div><h2>自定义页面</h2><p>在这里管理启动页的纯图片、点击效果与背景；没有设置图片时不会显示自定义画板，其它内容由「主页模块」开关控制。</p></div>
            </div>
            <div className="settings-card__body">
              <HomePageEditor />
            </div>
          </section>

          <section className="settings-card" id="settings-ai">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--violet"><Bot size={19} /></span>
              <div><h2>AI 伙伴 · 大肥鱼</h2><p>自定义角色名字、人设提示词与 AI 接口；人设和好感度共同决定聊天的感情温度。</p></div>
            </div>
            <div className="settings-card__body">
              <AISettings />
            </div>
          </section>

          <section className="settings-card" id="settings-account">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--warm"><KeyRound size={19} /></span>
              <div><h2>账户与高级</h2><p>正版登录状态与版本列表的默认行为。</p></div>
            </div>
            <div className="settings-card__body">
              <div className="field-group">
                <span className="field-label"><ShieldCheck size={14} /> 微软正版登录</span>
                <div className="ms-builtin">
                  <KeyRound size={15} />
                  <span>已内置 Xbox 公共客户端与 Microsoft Live 设备代码登录，无需注册 Azure、无需填写 Client ID，开箱即用。登录全程在微软官方页面完成，令牌只加密保存在本机。</span>
                </div>
              </div>
              <div className="setting-row">
                <div><strong>默认显示快照版本</strong><p>开启后，版本库的「全部」列表会包含快照；关闭后只展示正式版，可随时手动切换到快照标签。</p></div>
                <Switch checked={draft.showSnapshots} onChange={(value) => update('showSnapshots', value)} label="默认显示快照版本" />
              </div>
            </div>
          </section>

          <section className="settings-card" id="settings-updates">
            <div className="settings-card__head">
              <span className="settings-card__icon settings-card__icon--blue"><RefreshCw size={19} /></span>
              <div><h2>检查更新</h2><p>从 GitHub Releases 读取最新版本清单；发现新版本后可以查看更新日志、下载、校验并启动安装程序。</p></div>
            </div>
            <div className="settings-card__body">
              <UpdatePanel autoCheck={draft.autoUpdateCheck} onAutoCheckChange={(value) => update('autoUpdateCheck', value)} />
            </div>
          </section>

          <section className="settings-card settings-about" id="settings-about">
            <div className="settings-about__brand">
              <Logo size={52} />
              <div>
                <span className="eyebrow">WEIXI MINECRAFT LAUNCHER</span>
                <h2>Weixi Minecraft Launcher <span>v{info?.version || '1.0.0'}</span></h2>
                <p>此软件为未晞创作而成的第三方Minecraft 启动器，联系方式：qq：3869695165<br />微信：13975679276，抖音：未晞95167795869</p>
              </div>
            </div>
            <div className="settings-about__meta">
              <span>Electron {info?.electron || '—'}</span>
              <span>Chromium {info?.chrome?.split('.')[0] || '—'}</span>
              <span>Node {info?.node || '—'}</span>
              <span>{info?.platform || 'win32'} · {info?.arch || 'x64'}</span>
            </div>
            <p className="settings-about__note">Minecraft 是 Mojang Studios 的商标。Weixi Minecraft Launcher 与 Mojang、Microsoft、FabricMC、NeoForged、Modrinth 没有官方关联。游戏文件均从官方或公开镜像源下载并校验。</p>
          </section>
        </div>
      </div>
    </div>
  );
}
