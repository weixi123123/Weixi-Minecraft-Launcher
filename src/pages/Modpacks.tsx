import { useCallback, useEffect, useMemo, useState } from 'react';
import { motion, type Variants } from 'framer-motion';
import {
  ArrowUpRight,
  CheckCircle2,
  ChevronDown,
  CircleAlert,
  Download,
  FileArchive,
  Heart,
  Layers3,
  LoaderCircle,
  PackageOpen,
  RefreshCw,
  Search,
  Sparkles,
  X,
} from 'lucide-react';
import { api, formatCount, formatError, loaderLabel } from '../api';
import { useApp } from '../app-context';
import { useDebouncedValue } from '../hooks';
import type { SearchHit } from '../types';
import { ProjectIcon } from '../components/ProjectIcon';
import { ProjectModal } from '../components/ProjectModal';

const SORT_OPTIONS = [
  { id: 'downloads', label: '下载最多' },
  { id: 'follows', label: '关注最多' },
  { id: 'newest', label: '最新发布' },
  { id: 'updated', label: '最近更新' },
];

const LOADER_FILTERS = [
  { id: '', label: '全部加载器' },
  { id: 'fabric', label: 'Fabric' },
  { id: 'forge', label: 'Forge' },
  { id: 'neoforge', label: 'NeoForge' },
  { id: 'quilt', label: 'Quilt' },
];

const POPULAR_VERSIONS = ['1.21.1', '1.20.1', '1.19.2', '1.18.2', '1.16.5', '1.12.2', '1.8.9', '1.7.10'];
const LOADER_CATS = ['fabric', 'forge', 'neoforge', 'quilt'];

const packContainer: Variants = {
  hidden: {},
  show: { transition: { staggerChildren: 0.045 } },
};
const packItem: Variants = {
  hidden: { opacity: 0, y: 16 },
  show: { opacity: 1, y: 0, transition: { type: 'spring', stiffness: 320, damping: 30 } },
};

export function ModpacksPage() {
  const { catalog, setPage, importLocalModpack, addToast } = useApp();
  const [query, setQuery] = useState('');
  const debouncedQuery = useDebouncedValue(query.trim(), 380);
  const [gameVersion, setGameVersion] = useState('');
  const [loader, setLoader] = useState('');
  const [sort, setSort] = useState('downloads');
  const [hits, setHits] = useState<SearchHit[]>([]);
  const [totalHits, setTotalHits] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [selectedProjectId, setSelectedProjectId] = useState<string | null>(null);
  const [importing, setImporting] = useState(false);

  const versionOptions = useMemo(() => {
    const versions = catalog?.versions || [];
    const releases = versions.filter((v) => v.type === 'release').map((v) => v.id);
    const wanted = new Set<string>([...releases.slice(0, 18), ...POPULAR_VERSIONS]);
    // Keep manifest order (newest first) for the curated list.
    return releases.filter((v) => wanted.has(v));
  }, [catalog]);

  useEffect(() => {
    let cancelled = false;
    setLoading(true);
    setError(null);
    api.modrinth.search({
      projectType: 'modpack',
      query: debouncedQuery,
      gameVersion,
      loader,
      sort,
      limit: 12,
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
  }, [debouncedQuery, gameVersion, loader, sort, reloadKey]);

  const loadMore = useCallback(async () => {
    if (loadingMore || loading || hits.length >= totalHits) return;
    setLoadingMore(true);
    try {
      const result = await api.modrinth.search({
        projectType: 'modpack',
        query: debouncedQuery,
        gameVersion,
        loader,
        sort,
        limit: 12,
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
  }, [addToast, debouncedQuery, gameVersion, hits.length, loader, loading, loadingMore, sort, totalHits]);

  async function handleImport() {
    if (importing) return;
    setImporting(true);
    try {
      const instance = await importLocalModpack();
      if (instance) setPage('home');
    } catch {
      // Context shows the specific error toast.
    } finally { setImporting(false); }
  }

  const hasFilters = Boolean(query || gameVersion || loader);

  return (
    <div className="page modpacks-page">
      <header className="page-heading modpacks-heading">
        <div>
          <span className="eyebrow">MODPACK COLLECTION · CURATED WORLDS</span>
          <h1>整合包<span className="heading-dot">.</span></h1>
          <p>把别人的世界，一键装进你的游戏。下载即玩，不必逐个配置。</p>
        </div>
        <span className="source-badge"><PackageOpen size={14} /> 精选自 Modrinth</span>
      </header>

      <section className="pack-banner">
        <div className="pack-banner__ambient" />
        <div className="pack-banner__blocks" aria-hidden="true">
          <span /><span /><span /><span />
        </div>
        <div className="pack-banner__text">
          <span className="eyebrow">BRING YOUR OWN WORLD</span>
          <h2>已经下载了整合包？拖进来，马上开玩。</h2>
          <p>支持 Modrinth <code>.mrpack</code> 与包含索引的 <code>.zip</code>，自动配置 Minecraft、加载器与覆盖文件。</p>
        </div>
        <button type="button" className="button button--hero pack-banner__button" disabled={importing} onClick={() => { void handleImport(); }}>
          {importing ? <LoaderCircle size={18} className="spin" /> : <FileArchive size={18} />}
          {importing ? '正在导入整合包…' : '导入本地整合包'}
        </button>
      </section>

      <div className="pack-toolbar">
        <div className="search-box search-box--large">
          <Search size={18} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索整合包，例如 Fabulously Optimized、Better MC…"
            aria-label="搜索整合包"
            spellCheck={false}
          />
          {query && <button type="button" className="search-box__clear" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>}
        </div>
        <div className="pack-filters">
          <div className="sort-wrap">
            <Layers3 size={15} />
            <select className="sort-select" value={gameVersion} onChange={(event) => setGameVersion(event.target.value)} aria-label="Minecraft 版本">
              <option value="">全部游戏版本</option>
              {versionOptions.map((version) => <option key={version} value={version}>{version}</option>)}
            </select>
            <ChevronDown size={14} />
          </div>
          <div className="sort-wrap">
            <select className="sort-select" value={loader} onChange={(event) => setLoader(event.target.value)} aria-label="加载器">
              {LOADER_FILTERS.map((item) => <option key={item.id} value={item.id}>{item.label}</option>)}
            </select>
            <ChevronDown size={14} />
          </div>
          <div className="sort-wrap">
            <select className="sort-select" value={sort} onChange={(event) => setSort(event.target.value)} aria-label="排序方式">
              {SORT_OPTIONS.map((option) => <option key={option.id} value={option.id}>{option.label}</option>)}
            </select>
            <ChevronDown size={14} />
          </div>
        </div>
      </div>

      <div className="browse-summary">
        {loading ? (
          <span><LoaderCircle size={14} className="spin" /> 正在打包一份新的冒险…</span>
        ) : error ? (
          <span className="browse-summary__error"><CircleAlert size={14} /> 暂时无法连接 Modrinth</span>
        ) : (
          <span>{debouncedQuery ? `“${debouncedQuery}” 的搜索结果` : '社区精选整合包'} · 共 {formatCount(totalHits)} 个</span>
        )}
        {!loading && !error && <span className="browse-summary__hint"><Sparkles size={13} /> 包含模组、配置、资源包与地图</span>}
      </div>

      {error ? (
        <div className="state-panel state-panel--error">
          <span className="state-panel__icon"><CircleAlert size={26} /></span>
          <h3>整合包列表加载失败</h3>
          <p>{error}</p>
          <button type="button" className="button button--primary" onClick={() => setReloadKey((k) => k + 1)}><RefreshCw size={15} /> 重新加载</button>
        </div>
      ) : loading && hits.length === 0 ? (
        <div className="pack-grid">
          {Array.from({ length: 4 }).map((_, index) => (
            <div className="pack-card pack-card--skeleton" key={index}>
              <div className="pack-card__top"><div className="skeleton skeleton--tile pack-skeleton__icon" /><div className="pack-card__sk"><div className="skeleton skeleton--line" style={{ width: '55%' }} /><div className="skeleton skeleton--line" style={{ width: '92%' }} /><div className="skeleton skeleton--line" style={{ width: '78%' }} /></div></div>
              <div className="pack-card__foot"><div className="skeleton skeleton--pill" /><div className="skeleton skeleton--pill" /></div>
            </div>
          ))}
        </div>
      ) : hits.length === 0 ? (
        <div className="state-panel">
          <span className="state-panel__icon"><PackageOpen size={26} /></span>
          <h3>没有找到合适的整合包</h3>
          <p>试试更换游戏版本或加载器，也可以清空筛选条件看看所有热门整合包。</p>
          {hasFilters && (
            <button type="button" className="button button--soft" onClick={() => { setQuery(''); setGameVersion(''); setLoader(''); }}>清空所有筛选</button>
          )}
        </div>
      ) : (
        <>
          <motion.div className="pack-grid" variants={packContainer} initial="hidden" animate="show" key={`${debouncedQuery}-${gameVersion}-${loader}-${sort}`}>
            {hits.map((hit) => {
              const packLoaders = hit.categories.filter((cat) => LOADER_CATS.includes(cat));
              const tags = hit.categories.filter((cat) => !LOADER_CATS.includes(cat)).slice(0, 3);
              return (
                <motion.article
                  key={hit.id}
                  className="pack-card"
                  variants={packItem}
                  onClick={() => setSelectedProjectId(hit.id)}
                >
                  <div className="pack-card__top">
                    <ProjectIcon src={hit.iconUrl} title={hit.title} size={68} radius={20} fallback={<PackageOpen size={30} />} />
                    <div className="pack-card__heading">
                      <h3 title={hit.title}>{hit.title}</h3>
                      <p>{hit.description}</p>
                    </div>
                  </div>
                  <div className="pack-card__tags">
                    {packLoaders.slice(0, 3).map((loaderId) => (
                      <span key={loaderId} className={`mini-chip tone-${loaderId}`}>{loaderLabel[loaderId] || loaderId}</span>
                    ))}
                    {tags.map((tag) => <span className="tag tag--soft" key={tag}>{tag}</span>)}
                  </div>
                  <div className="pack-card__foot">
                    <div className="pack-card__stats">
                      <span><Download size={14} /> {formatCount(hit.downloads)}</span>
                      <span><Heart size={14} /> {formatCount(hit.follows)}</span>
                      {hit.versions.length > 0 && <span className="pack-card__versions"><CheckCircle2 size={13} /> {hit.versions.length}+ 个版本</span>}
                    </div>
                    <span className="pack-card__action">查看并安装 <ArrowUpRight size={15} /></span>
                  </div>
                </motion.article>
              );
            })}
          </motion.div>
          <div className="browse-footer">
            <span>已显示 {hits.length} / {formatCount(totalHits)} 个整合包</span>
            {hits.length < totalHits && (
              <button type="button" className="button button--soft" onClick={() => { void loadMore(); }} disabled={loadingMore}>
                {loadingMore ? <LoaderCircle size={15} className="spin" /> : <ChevronDown size={15} />}
                {loadingMore ? '正在加载…' : '加载更多整合包'}
              </button>
            )}
          </div>
        </>
      )}

      <ProjectModal
        projectId={selectedProjectId}
        projectType="modpack"
        target={null}
        onClose={() => setSelectedProjectId(null)}
      />
    </div>
  );
}
