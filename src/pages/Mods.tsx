import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import {
  ArrowUpRight,
  Check,
  ChevronDown,
  CircleAlert,
  Download,
  Heart,
  Layers3,
  LoaderCircle,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Settings2,
  SlidersHorizontal,
  Sparkles,
  X,
} from 'lucide-react';
import { api, formatCount, formatError, loaderLabel } from '../api';
import { useApp } from '../app-context';
import { useDebouncedValue } from '../hooks';
import type { InstanceRecord, SearchHit } from '../types';
import { ModManagerModal } from '../components/ModManagerModal';
import { ProjectIcon } from '../components/ProjectIcon';
import { ProjectModal } from '../components/ProjectModal';

const SORT_OPTIONS = [
  { id: 'downloads', label: '下载最多' },
  { id: 'follows', label: '关注最多' },
  { id: 'newest', label: '最新发布' },
  { id: 'updated', label: '最近更新' },
];

const cardContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.035 } },
};
const cardItem: Variants = {
  hidden: { opacity: 0, y: 14 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 330, damping: 30 } },
};

export function ModsPage() {
  const {
    instances, activeId, setPage, addToast, installMod,
  } = useApp();
  const moddedInstances = useMemo(() => instances.filter((i) => i.loader !== 'vanilla'), [instances]);
  const [targetId, setTargetId] = useState('');
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), 380);
  const [sort, setSort] = useState('downloads');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [totalHits, setTotalHits] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [managerOpen, setManagerOpen] = useState(false);
  const [installBusy, setInstallBusy] = useState<Record<string, boolean>>({});
  const [quickInstalled, setQuickInstalled] = useState<Record<string, boolean>>({});
  const [modCount, setModCount] = useState<number | null>(null);

  // Keep a sensible target selected as instances appear / disappear.
  useEffect(() => {
    if (moddedInstances.some((i) => i.id === targetId)) return;
    const fallback = moddedInstances.find((i) => i.id === activeId) || moddedInstances[0] || null;
    setTargetId(fallback?.id || '');
    setQuickInstalled({});
  }, [moddedInstances, activeId, targetId]);

  const target: InstanceRecord | null = moddedInstances.find((i) => i.id === targetId) || null;
  const targetMc = target?.mcVersion || '';
  const targetLoader = target?.loader || '';

  useEffect(() => {
    if (!targetId) { setModCount(null); return; }
    let cancelled = false;
    api.mods.list(targetId)
      .then((list) => { if (!cancelled) setModCount(list.length); })
      .catch(() => { if (!cancelled) setModCount(null); });
    return () => { cancelled = true; };
  }, [targetId, installBusy, managerOpen]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.modrinth.search({
      projectType: 'mod',
      query: debouncedQuery,
      gameVersion: targetMc,
      loader: targetLoader,
      sort,
      limit: 18,
      offset: 0,
    }).then((result) => {
      if (cancelled) return;
      setHits(result.hits);
      setTotalHits(result.totalHits);
    }).catch((err) => {
      if (cancelled) return;
      setError(formatError(err));
      setHits([]);
      setTotalHits(0);
    }).finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [debouncedQuery, sort, targetMc, targetLoader, reloadKey]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || hits.length >= totalHits) return;
    setLoadingMore(true);
    try {
      const result = await api.modrinth.search({
        projectType: 'mod',
        query: debouncedQuery,
        gameVersion: targetMc,
        loader: targetLoader,
        sort,
        limit: 18,
        offset: hits.length,
      });
      setHits((prev) => {
        const seen = new Set(prev.map((h) => h.id));
        return [...prev, ...result.hits.filter((h) => !seen.has(h.id))];
      });
      setTotalHits(result.totalHits);
    } catch (err) {
      addToast({ type: 'error', title: '加载更多失败', message: formatError(err) });
    } finally { setLoadingMore(false); }
  }, [addToast, debouncedQuery, hits.length, loading, loadingMore, sort, targetLoader, targetMc, totalHits]);

  async function quickInstall(hit: SearchHit) {
    if (!target) {
      addToast({ type: 'info', title: '先创建一个带加载器的游戏', message: '安装 Fabric、Forge、NeoForge 或 Quilt 后才可以使用模组。' });
      setPage('versions');
      return;
    }
    if (installBusy[hit.id]) return;
    setInstallBusy((prev) => ({ ...prev, [hit.id]: true }));
    try {
      await installMod(hit.id, target.id, null);
      setQuickInstalled((prev) => ({ ...prev, [hit.id]: true }));
    } catch {
      // Toast is shown by the app context.
    } finally {
      setInstallBusy((prev) => { const next = { ...prev }; delete next[hit.id]; return next; });
    }
  }

  return (
    <div className="page mods-page">
      <header className="page-heading mods-heading">
        <div>
          <span className="eyebrow">MOD WORKSHOP · POWERED BY MODRINTH</span>
          <h1>模组工坊<span className="heading-dot">.</span></h1>
          <p>为你的世界，挑选一点不一样的魔法。</p>
        </div>
        <span className="source-badge"><span className="pulse-dot" /> 实时同步 Modrinth 社区</span>
      </header>

      <section className={`target-bar ${target ? '' : 'target-bar--empty'}`}>
        <div className="target-bar__left">
          <span className="target-bar__icon"><Puzzle size={21} /></span>
          {target ? (
            <div className="target-bar__text">
              <span className="eyebrow">INSTALL TARGET</span>
              <div className="target-bar__select-line">
                <span>安装到</span>
                <div className="target-select-shell">
                  <select className="target-select" value={targetId} onChange={(event) => { setTargetId(event.target.value); setQuickInstalled({}); }} aria-label="选择目标游戏">
                    {moddedInstances.map((inst) => (
                      <option key={inst.id} value={inst.id}>{inst.name} · {inst.mcVersion}</option>
                    ))}
                  </select>
                  <ChevronDown size={15} />
                </div>
                <span className={`mini-chip tone-${target.loader}`}>{loaderLabel[target.loader]}</span>
                <span className="target-bar__mc">MC {target.mcVersion}</span>
              </div>
            </div>
          ) : (
            <div className="target-bar__text">
              <strong>还没有可以安装模组的游戏</strong>
              <span>先到版本库下载一个 Fabric、Forge、NeoForge 或 Quilt 游戏，之后就能在这里一键安装模组。</span>
            </div>
          )}
        </div>
        <div className="target-bar__right">
          {target ? (
            <button type="button" className="button button--soft" onClick={() => setManagerOpen(true)}>
              <Settings2 size={15} /> 管理模组{modCount !== null ? ` · ${modCount}` : ''}
            </button>
          ) : (
            <button type="button" className="button button--primary" onClick={() => setPage('versions')}>
              <Plus size={16} /> 创建带加载器的游戏
            </button>
          )}
        </div>
      </section>

      <div className="browse-toolbar">
        <div className="search-box search-box--large">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder={target ? `在 ${loaderLabel[target.loader]} · MC ${target.mcVersion} 中搜索模组…` : '搜索模组，例如 Sodium、Iris、JEI…'}
            aria-label="搜索模组"
            spellCheck={false}
          />
          {query && <button type="button" className="search-box__clear" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>}
        </div>
        <div className="sort-wrap">
          <SlidersHorizontal size={15} />
          <select className="sort-select" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="排序方式">
            {SORT_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
          </select>
          <ChevronDown size={14} />
        </div>
      </div>

      <div className="browse-summary">
        {loading ? (
          <span><LoaderCircle size={14} className="spin" /> 正在寻找合适的模组…</span>
        ) : error ? (
          <span className="browse-summary__error"><CircleAlert size={14} /> 暂时无法连接 Modrinth</span>
        ) : (
          <span>{debouncedQuery ? `“${debouncedQuery}” 的搜索结果` : target ? `为 ${loaderLabel[target.loader]} · ${target.mcVersion} 精选` : '全站热门模组'} · 共 {formatCount(totalHits)} 个</span>
        )}
        {!loading && !error && <span className="browse-summary__hint"><Sparkles size={13} /> 点击卡片查看介绍与全部版本</span>}
      </div>

      {error ? (
        <div className="state-panel state-panel--error">
          <span className="state-panel__icon"><CircleAlert size={26} /></span>
          <h3>模组列表加载失败</h3>
          <p>{error}</p>
          <button type="button" className="button button--primary" onClick={() => setReloadKey((k) => k + 1)}><RefreshCw size={15} /> 重新加载</button>
        </div>
      ) : loading && hits.length === 0 ? (
        <div className="project-grid">
          {Array.from({ length: 6 }).map((_, index) => (
            <div className="mod-card mod-card--skeleton" key={index}>
              <div className="mod-card__top"><div className="skeleton skeleton--tile" /><div className="mod-card__sk-lines"><div className="skeleton skeleton--line" style={{ width: '55%' }} /><div className="skeleton skeleton--line" style={{ width: '92%' }} /></div></div>
              <div className="skeleton skeleton--line" style={{ width: '78%' }} />
              <div className="mod-card__foot"><div className="skeleton skeleton--pill" /><div className="skeleton skeleton--pill" /></div>
            </div>
          ))}
        </div>
      ) : hits.length === 0 ? (
        <div className="state-panel">
          <span className="state-panel__icon"><Search size={26} /></span>
          <h3>没有找到合适的模组</h3>
          <p>{target ? '这个游戏的版本或加载器可能比较小众。可以更换游戏，或者换一个关键词再试试。' : '换一个关键词再试试，或清空搜索看看热门模组。'}</p>
          <button type="button" className="button button--soft" onClick={() => setQuery('')}>清空搜索</button>
        </div>
      ) : (
        <>
          <motion.div className="project-grid" variants={cardContainer} initial="hidden" animate="show" key={`${debouncedQuery}-${sort}-${targetMc}-${targetLoader}`}>
            {hits.map((hit) => {
              const busy = Boolean(installBusy[hit.id]);
              const installed = Boolean(quickInstalled[hit.id]);
              return (
                <motion.article
                  key={hit.id}
                  className="mod-card"
                  variants={cardItem}
                  onClick={() => setSelectedProjectId(hit.id)}
                >
                  <div className="mod-card__top">
                    <ProjectIcon src={hit.iconUrl} title={hit.title} size={56} radius={17} fallback={<Puzzle size={25} />} />
                    <div className="mod-card__heading">
                      <h3 title={hit.title}>{hit.title}</h3>
                      <p>{hit.description}</p>
                    </div>
                  </div>
                  <div className="mod-card__tags">
                    {hit.categories.filter((c) => !['fabric', 'forge', 'neoforge', 'quilt', 'liteloader', 'modloader', 'rift'].includes(c)).slice(0, 3).map((cat) => (
                      <span className="tag tag--soft" key={cat}>{cat}</span>
                    ))}
                  </div>
                  <div className="mod-card__foot">
                    <div className="mod-card__stats">
                      <span title="下载量"><Download size={14} /> {formatCount(hit.downloads)}</span>
                      <span title="关注数"><Heart size={14} /> {formatCount(hit.follows)}</span>
                    </div>
                    <button
                      type="button"
                      className={`quick-install ${installed ? 'is-installed' : ''}`}
                      disabled={busy}
                      onClick={(event) => { event.stopPropagation(); void quickInstall(hit); }}
                    >
                      {busy ? <LoaderCircle size={15} className="spin" /> : installed ? <Check size={15} /> : target ? <Download size={15} /> : <ArrowUpRight size={15} />}
                      {busy ? '安装中' : installed ? '已安装' : target ? '安装' : '查看'}
                    </button>
                  </div>
                </motion.article>
              );
            })}
          </motion.div>
          <div className="browse-footer">
            <span>已显示 {hits.length} / {formatCount(totalHits)} 个模组</span>
            {hits.length < totalHits && (
              <button type="button" className="button button--soft" onClick={() => { void loadMore(); }} disabled={loadingMore}>
                {loadingMore ? <LoaderCircle size={15} className="spin" /> : <ChevronDown size={15} />}
                {loadingMore ? '正在加载…' : '加载更多模组'}
              </button>
            )}
          </div>
        </>
      )}

      <ProjectModal
        projectId={selectedProjectId}
        projectType="mod"
        target={target}
        onClose={() => setSelectedProjectId(null)}
      />
      <ModManagerModal open={managerOpen} onClose={() => setManagerOpen(false)} instance={target} />
    </div>
  );
}
