import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Box,
  CheckCircle2,
  CircleAlert,
  Download,
  FlaskConical,
  Hourglass,
  Layers3,
  LoaderCircle,
  Play,
  RefreshCw,
  X,
} from 'lucide-react';
import { api, formatDate, formatError, loaderLabel } from '../api';
import { useApp } from '../app-context';
import type { LoaderOption, LoadersResponse, LoaderType, VersionSummary } from '../types';
import { InstanceGlyph } from './InstanceGlyph';
import { Modal } from './Modal';

const TABS: { id: 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt'; label: string }[] = [
  { id: 'vanilla', label: '原版' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge' },
  { id: 'neoforge', label: 'NeoForge' },
  { id: 'quilt', label: 'Quilt' },
];

const LOADER_DESCRIPTIONS: Record<string, string> = {
  vanilla: '纯净的 Minecraft 体验。适合原版生存、创造与朋友联机，也是安装加载器的基础。',
  fabric: '轻量、更新迅速的现代加载器，拥有大量性能优化与玩法模组，对快照的支持也很积极。',
  forge: '历史最悠久的模组加载器之一，模组生态庞大，许多经典整合包都基于 Forge。',
  neoforge: '从 Forge 分支发展而来的新生代加载器，面向现代 Minecraft 版本，性能与开发体验更佳。',
  quilt: 'Fabric 的社区分支，兼容大部分 Fabric 模组，同时率先尝试新的模组加载标准。',
};

function typeLabel(type: string): string {
  switch (type) {
    case 'release': return '正式版';
    case 'snapshot': return '快照';
    case 'old_beta': return '旧版 Beta';
    case 'old_alpha': return '旧版 Alpha';
    default: return type || '未知类型';
  }
}

function VersionTypeIcon({ type }: { type: string }) {
  if (type === 'release') return <Box size={28} />;
  if (type === 'snapshot') return <FlaskConical size={28} />;
  return <Hourglass size={28} />;
}

export function InstallModal({ version, onClose }: { version: VersionSummary | null; onClose: () => void }) {
  const {
    instances, installVersion, installLoader, selectInstance, launch,
    launchingId, game, activeId,
  } = useApp();
  const [tab, setTab] = useState<(typeof TABS)[number]['id']>('vanilla');
  const [data, setData] = useState<LoadersResponse | null>(null);
  const [loadError, setLoadError] = useState<string | null>(null);
  const [loadingLoaders, setLoadingLoaders] = useState(false);
  const [selected, setSelected] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [actionError, setActionError] = useState<string | null>(null);

  const installed = useMemo(
    () => (version ? instances.filter((i) => i.mcVersion === version.id) : []),
    [instances, version],
  );

  useEffect(() => {
    if (!version) return;
    setTab('vanilla');
    setActionError(null);
    setBusy(false);
    setData(null);
    setLoadError(null);
    setSelected({});
    let cancelled = false;
    setLoadingLoaders(true);
    api.versions.loaders(version.id)
      .then((result) => {
        if (cancelled) return;
        setData(result);
        const picks: Record<string, string> = {};
        for (const key of ['fabric', 'forge', 'neoforge', 'quilt'] as LoaderType[]) {
          const group = result[key as keyof LoadersResponse] as { items: LoaderOption[] };
          if (!group?.items?.length) continue;
          const recommended = group.items.find((item) => item.label.includes('推荐'))
            || group.items.find((item) => item.stable)
            || group.items[0];
          picks[key] = recommended.id;
        }
        setSelected(picks);
      })
      .catch((error) => { if (!cancelled) setLoadError(formatError(error)); })
      .finally(() => { if (!cancelled) setLoadingLoaders(false); });
    return () => { cancelled = true; };
  }, [version]);

  async function retryLoaders() {
    if (!version) return;
    setLoadingLoaders(true);
    setLoadError(null);
    try {
      const result = await api.versions.loaders(version.id);
      setData(result);
      const picks: Record<string, string> = {};
      for (const key of ['fabric', 'forge', 'neoforge', 'quilt']) {
        const items = result[key as keyof LoadersResponse].items;
        if (!items.length) continue;
        const pick = items.find((item) => item.label.includes('推荐')) || items.find((item) => item.stable) || items[0];
        picks[key] = pick.id;
      }
      setSelected(picks);
    } catch (error) { setLoadError(formatError(error)); }
    finally { setLoadingLoaders(false); }
  }

  async function handleInstall() {
    if (!version || busy) return;
    setBusy(true);
    setActionError(null);
    try {
      if (tab === 'vanilla') {
        await installVersion(version.id);
      } else {
        const loaderId = selected[tab];
        if (!loaderId) throw new Error('请选择一个加载器版本');
        await installLoader(version.id, tab, loaderId);
      }
      onClose();
    } catch (error) {
      setActionError(formatError(error));
    } finally {
      setBusy(false);
    }
  }

  async function handlePlay(instanceId: string) {
    if (launchingId) return;
    if (activeId !== instanceId) {
      try { await selectInstance(instanceId); } catch { return; }
    }
    onClose();
    await launch(instanceId);
  }

  const currentGroup = tab === 'vanilla' ? null : data?.[tab] || null;
  const vanillaInstalled = installed.some((i) => i.loader === 'vanilla');
  const currentOption = currentGroup?.items.find((i) => i.id === selected[tab]) || null;
  const versionType = version?.type || 'release';

  return (
    <Modal open={Boolean(version)} onClose={onClose} width={760} className="install-modal" labelledBy="install-modal-title">
      {version && (
        <>
          <div className={`install-hero install-hero--${versionType}`}>
            <div className="install-hero__glow" />
            <div className="install-hero__icon"><VersionTypeIcon type={versionType} /></div>
            <div className="install-hero__text">
              <span className="eyebrow">Minecraft · {typeLabel(versionType)}</span>
              <h2 id="install-modal-title">{version.id}</h2>
              <p>发布于 {formatDate(version.releaseTime)} · 选择你想安装的版本形态</p>
            </div>
            <button type="button" className="icon-button icon-button--glass install-hero__close" onClick={onClose} aria-label="关闭安装窗口">
              <X size={18} />
            </button>
          </div>
          <div className="modal-body install-modal__body">
            {installed.length > 0 && (
              <section className="install-installed">
                <div className="section-kicker">
                  <span>已安装的游戏</span>
                  <small>{installed.length} 个</small>
                </div>
                <div className="install-installed__list">
                  {installed.map((instance) => {
                    const isLaunching = launchingId === instance.id || (game.status === 'launching' && game.instanceId === instance.id);
                    return (
                      <div className={`installed-row ${instance.id === activeId ? 'is-active' : ''}`} key={instance.id}>
                        <InstanceGlyph instance={instance} size={42} />
                        <div className="installed-row__meta">
                          <strong>{instance.name}</strong>
                          <span>
                            {loaderLabel[instance.loader]} {instance.loaderVersion || ''}
                            {instance.id === activeId ? ' · 当前游戏' : ''}
                          </span>
                        </div>
                        <button
                          type="button"
                          className="button button--primary button--small"
                          disabled={Boolean(launchingId) || game.status === 'running'}
                          onClick={() => { void handlePlay(instance.id); }}
                        >
                          {isLaunching ? <LoaderCircle size={14} className="spin" /> : <Play size={14} fill="currentColor" />}
                          {isLaunching ? '启动中' : '启动'}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            )}

            <section className="install-options">
              <div className="section-kicker">
                <span>{installed.length > 0 ? '再次下载 / 安装另一种形态' : '选择安装形态'}</span>
                <small>重复安装会创建独立游戏，不会覆盖已有存档</small>
              </div>
              <div className="loader-tabs" role="tablist" aria-label="安装形态">
                {TABS.map((item) => {
                  const group = item.id === 'vanilla' ? null : data?.[item.id as keyof LoadersResponse] as { items: LoaderOption[]; error: string | null } | undefined;
                  return (
                    <button
                      key={item.id}
                      type="button"
                      role="tab"
                      aria-selected={tab === item.id}
                      className={`loader-tab ${tab === item.id ? 'is-active' : ''} ${item.id !== 'vanilla' && data && !group?.items.length ? 'is-empty' : ''}`}
                      onClick={() => { setTab(item.id); setActionError(null); }}
                    >
                      {tab === item.id && <motion.span layoutId="install-tab" className="loader-tab__bg" transition={{ type: 'spring', stiffness: 480, damping: 36 }} />}
                      <span className="loader-tab__content">{item.label}</span>
                    </button>
                  );
                })}
              </div>

              <AnimatePresence mode="wait" initial={false}>
                <motion.div
                  key={tab}
                  className="install-pane"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, y: -6 }}
                  transition={{ duration: 0.16 }}
                >
                  <div className="install-pane__desc">
                    <div className={`install-pane__badge tone-${tab}`}><Layers3 size={20} /></div>
                    <div>
                      <h3>{TABS.find((t) => t.id === tab)?.label} {tab !== 'vanilla' && currentOption ? <span>{currentOption.version}</span> : null}</h3>
                      <p>{LOADER_DESCRIPTIONS[tab]}</p>
                    </div>
                  </div>

                  {tab === 'vanilla' ? (
                    <div className="install-vanilla-note">
                      <span className="pulse-dot" />
                      <span>{vanillaInstalled ? `Minecraft ${version.id} 原版已安装，仍可再次下载，创建一个全新的独立游戏。` : '将下载游戏核心、运行库与资源文件，安装完成后即可启动。'}</span>
                    </div>
                  ) : loadingLoaders && !data ? (
                    <div className="install-pane__loading"><LoaderCircle size={18} className="spin" /> 正在查询 {loaderLabel[tab]} 的版本列表…</div>
                  ) : loadError && !data ? (
                    <div className="inline-error">
                      <CircleAlert size={16} /> {loadError}
                      <button type="button" className="text-button" onClick={() => { void retryLoaders(); }}><RefreshCw size={13} /> 重试</button>
                    </div>
                  ) : currentGroup?.error ? (
                    <div className="inline-error">
                      <CircleAlert size={16} /> {currentGroup.error}
                    </div>
                  ) : !currentGroup?.items?.length ? (
                    <div className="install-pane__empty">
                      <CircleAlert size={16} />
                      <span>暂时没有适用于 Minecraft {version.id} 的 {loaderLabel[tab]} 版本。可以试试其他加载器或正式版。</span>
                    </div>
                  ) : (
                    <div className="install-select-row">
                      <div className="install-select-wrap">
                        <label htmlFor={`loader-select-${tab}`}>{loaderLabel[tab]} 版本</label>
                        <div className="select-shell">
                          <select
                            id={`loader-select-${tab}`}
                            className="select-input"
                            value={selected[tab] || ''}
                            onChange={(event) => { setSelected((prev) => ({ ...prev, [tab]: event.target.value })); setActionError(null); }}
                            disabled={busy}
                          >
                            {currentGroup.items.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
                          </select>
                        </div>
                      </div>
                      <div className="install-select-meta">
                        <strong>{currentGroup.items.length}</strong>
                        <span>个可用构建</span>
                      </div>
                    </div>
                  )}
                </motion.div>
              </AnimatePresence>
            </section>

            {actionError && <div className="inline-error install-action-error"><CircleAlert size={16} />{actionError}</div>}
          </div>
          <footer className="install-modal__footer">
            <div className="install-modal__hint">
              {tab !== 'vanilla' && selected[tab] && !loadingLoaders ? (
                <><CheckCircle2 size={15} /> 自动下载原版依赖、加载器与所需运行库</>
              ) : (
                <><Layers3 size={15} /> 每个游戏拥有独立的模组与配置目录</>
              )}
            </div>
            <button
              type="button"
              className="button button--primary button--large"
              disabled={busy || (tab !== 'vanilla' && (loadingLoaders || !selected[tab] || !currentGroup?.items?.length || Boolean(currentGroup?.error)))}
              onClick={() => { void handleInstall(); }}
            >
              {busy ? <LoaderCircle size={17} className="spin" /> : tab === 'vanilla' ? (vanillaInstalled ? <Download size={17} /> : <Box size={17} />) : <Layers3 size={17} />}
              {busy
                ? '正在安装，请稍候…'
                : tab === 'vanilla'
                  ? (vanillaInstalled ? '再次下载并创建新游戏' : '安装原版')
                  : `下载并安装 ${loaderLabel[tab]}${currentOption ? ' ' + currentOption.version : ''}`}
            </button>
          </footer>
        </>
      )}
    </Modal>
  );
}
