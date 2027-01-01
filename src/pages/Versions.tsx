import { useDeferredValue, useEffect, useMemo, useState } from 'react';
import { motion } from 'framer-motion';
import {
  Box,
  CheckCircle2,
  ChevronRight,
  CircleAlert,
  Download,
  FlaskConical,
  Hourglass,
  Layers3,
  LoaderCircle,
  RefreshCw,
  Search,
  Settings2,
  Sparkles,
  X,
} from 'lucide-react';
import { formatDate, loaderLabel } from '../api';
import { useApp } from '../app-context';
import type { InstanceRecord, VersionSummary } from '../types';
import { InstallModal } from '../components/InstallModal';
import { ProjectIcon } from '../components/ProjectIcon';

type FilterId = 'all' | 'release' | 'snapshot' | 'old' | 'installed';

const FILTER_LABELS: { id: FilterId; label: string }[] = [
  { id: 'all', label: '全部' },
  { id: 'release', label: '正式版' },
  { id: 'snapshot', label: '快照' },
  { id: 'old', label: '远古版本' },
  { id: 'installed', label: '已安装' },
];

const PAGE_SIZE = 24;

function versionTypeLabel(type: string): string {
  switch (type) {
    case 'release': return '正式版';
    case 'snapshot': return '快照';
    case 'old_beta': return 'Beta 旧版';
    case 'old_alpha': return 'Alpha 旧版';
    default: return type || '版本';
  }
}

function VersionIcon({ version }: { version: VersionSummary }) {
  if (version.type === 'release') return <Box size={21} />;
  if (version.type === 'snapshot') return <FlaskConical size={21} />;
  return <Hourglass size={21} />;
}

export function VersionsPage() {
  const {
    catalog, catalogLoading, catalogError, refreshCatalog, instances, config,
  } = useApp();
  const [filter, setFilter] = useState<FilterId>(() => (config?.showSnapshots === false ? 'release' : 'all'));
  const [query, setQuery] = useState('');
  const deferredQuery = useDeferredValue(query);
  const [visibleCount, setVisibleCount] = useState(PAGE_SIZE);
  const [selected, setSelected] = useState<VersionSummary | null>(null);

  const installedByVersion = useMemo(() => {
    const map = new Map<string, InstanceRecord[]>();
    for (const instance of instances) {
      const list = map.get(instance.mcVersion) || [];
      list.push(instance);
      map.set(instance.mcVersion, list);
    }
    return map;
  }, [instances]);

  const counts = useMemo(() => {
    const versions = catalog?.versions || [];
    return {
      all: versions.length,
      release: versions.filter((v) => v.type === 'release').length,
      snapshot: versions.filter((v) => v.type === 'snapshot').length,
      old: versions.filter((v) => v.type === 'old_beta' || v.type === 'old_alpha').length,
      installed: versions.filter((v) => installedByVersion.has(v.id)).length,
    } as Record<FilterId, number>;
  }, [catalog, installedByVersion]);

  const filtered = useMemo(() => {
    if (!catalog) return [];
    const q = deferredQuery.trim().toLowerCase();
    return catalog.versions.filter((version) => {
      if (filter === 'all') {
        if (!config?.showSnapshots && version.type === 'snapshot') return false;
      } else if (filter === 'release') {
        if (version.type !== 'release') return false;
      } else if (filter === 'snapshot') {
        if (version.type !== 'snapshot') return false;
      } else if (filter === 'old') {
        if (version.type !== 'old_beta' && version.type !== 'old_alpha') return false;
      } else if (filter === 'installed') {
        if (!installedByVersion.has(version.id)) return false;
      }
      if (q && !version.id.toLowerCase().includes(q)) return false;
      return true;
    });
  }, [catalog, filter, deferredQuery, installedByVersion, config?.showSnapshots]);

  useEffect(() => { setVisibleCount(PAGE_SIZE); }, [filter, deferredQuery]);

  const visible = filtered.slice(0, visibleCount);
  const hasMore = visible.length < filtered.length;

  return (
    <div className="page versions-page">
      <header className="page-heading versions-heading">
        <div>
          <span className="eyebrow">VERSION LIBRARY · {catalog ? `${catalog.versions.length} RELEASES` : 'LOADING'}</span>
          <h1>版本库<span className="heading-dot">.</span></h1>
          <p>从最初的心跳，到最新的世界。原版与模组加载器，都在这里。</p>
        </div>
        <button type="button" className="button button--soft" onClick={() => { void refreshCatalog(); }} disabled={catalogLoading}>
          <RefreshCw size={15} className={catalogLoading ? 'spin' : ''} /> 刷新清单
        </button>
      </header>

      <div className="library-overview">
        <div className="library-stat library-stat--accent">
          <span className="library-stat__icon"><Sparkles size={19} /></span>
          <div><small>最新正式版</small><strong>{catalog?.latest.release || '—'}</strong></div>
          <button
            type="button"
            className="library-stat__action"
            disabled={!catalog}
            onClick={() => {
              const found = catalog?.versions.find((v) => v.id === catalog.latest.release);
              if (found) setSelected(found);
            }}
          >
            查看 <ChevronRight size={14} />
          </button>
        </div>
        <div className="library-stat">
          <span className="library-stat__icon library-stat__icon--violet"><FlaskConical size={19} /></span>
          <div><small>最新快照</small><strong>{catalog?.latest.snapshot || '—'}</strong></div>
          <button
            type="button"
            className="library-stat__action"
            disabled={!catalog}
            onClick={() => {
              const found = catalog?.versions.find((v) => v.id === catalog.latest.snapshot);
              if (found) setSelected(found);
            }}
          >
            查看 <ChevronRight size={14} />
          </button>
        </div>
        <div className="library-stat">
          <span className="library-stat__icon library-stat__icon--warm"><Layers3 size={19} /></span>
          <div><small>已安装游戏</small><strong>{instances.length}</strong></div>
          <span className="library-stat__note">{new Set(instances.map((i) => i.mcVersion)).size} 个版本</span>
        </div>
      </div>

      <div className="library-toolbar">
        <div className="search-box">
          <Search size={17} />
          <input
            value={query}
            onChange={(event) => setQuery(event.target.value)}
            placeholder="搜索版本号，例如 1.21.1、26.4.1 或 12w01a"
            aria-label="搜索 Minecraft 版本"
            spellCheck={false}
          />
          {query && (
            <button type="button" className="search-box__clear" aria-label="清空搜索" onClick={() => setQuery('')}><X size={15} /></button>
          )}
        </div>
        <div className="segmented" role="tablist" aria-label="筛选版本">
          {FILTER_LABELS.map((item) => (
            <button
              key={item.id}
              type="button"
              role="tab"
              aria-selected={filter === item.id}
              className={filter === item.id ? 'is-active' : ''}
              onClick={() => setFilter(item.id)}
            >
              {item.label}
              <span>{counts[item.id]}</span>
            </button>
          ))}
        </div>
      </div>

      {catalogError && !catalog ? (
        <div className="state-panel state-panel--error">
          <span className="state-panel__icon"><CircleAlert size={26} /></span>
          <h3>版本清单加载失败</h3>
          <p>{catalogError}</p>
          <button type="button" className="button button--primary" onClick={() => { void refreshCatalog(); }}><RefreshCw size={15} /> 重新加载</button>
        </div>
      ) : !catalog ? (
        <div className="version-list">
          {Array.from({ length: 7 }).map((_, index) => <div className="version-row version-row--skeleton" key={index}><div className="skeleton skeleton--circle" /><div className="skeleton skeleton--line" style={{ width: `${26 + (index % 3) * 9}%` }} /><div className="skeleton skeleton--pill" /></div>)}
        </div>
      ) : filtered.length === 0 ? (
        <div className="state-panel">
          <span className="state-panel__icon"><Search size={26} /></span>
          <h3>{filter === 'installed' ? '还没有已安装的版本' : '没有找到匹配的版本'}</h3>
          <p>{filter === 'installed' ? '去「全部」中挑选一个版本，安装后会出现在这里。' : '换一个关键词，或者清理筛选条件再试试。'}</p>
          <button type="button" className="button button--soft" onClick={() => { setQuery(''); setFilter('all'); }}>查看全部版本</button>
        </div>
      ) : (
        <>
          <div className="version-list">
            {visible.map((version, index) => {
              const installed = installedByVersion.get(version.id) || [];
              const isLatestRelease = version.id === catalog.latest.release;
              const isLatestSnapshot = version.id === catalog.latest.snapshot;
              const uniqueLoaders = Array.from(new Set(installed.map((i) => i.loader)));
              const loaderCounts = installed.reduce<Record<string, number>>((acc, item) => {
                acc[item.loader] = (acc[item.loader] || 0) + 1;
                return acc;
              }, {});
              return (
                <motion.div
                  key={version.id}
                  className={`version-row ${installed.length ? 'is-installed' : ''}`}
                  role="button"
                  tabIndex={0}
                  initial={{ opacity: 0, y: 9 }}
                  animate={{ opacity: 1, y: 0 }}
                  transition={{ duration: 0.25, delay: Math.min(index * 0.018, 0.24) }}
                  onClick={() => setSelected(version)}
                  onKeyDown={(event) => {
                    if (event.key === 'Enter' || event.key === ' ') { event.preventDefault(); setSelected(version); }
                  }}
                >
                  <span className={`version-row__icon version-row__icon--${version.type}`}>
                    <VersionIcon version={version} />
                  </span>
                  <div className="version-row__main">
                    <div className="version-row__title">
                      <strong>{version.id}</strong>
                      {isLatestRelease && <span className="badge badge--accent"><Sparkles size={11} /> 最新正式版</span>}
                      {isLatestSnapshot && version.type === 'snapshot' && <span className="badge badge--violet">最新快照</span>}
                      {installed.length > 0 && <span className="badge badge--success"><CheckCircle2 size={11} /> 已安装</span>}
                    </div>
                    <div className="version-row__meta">
                      <span>{versionTypeLabel(version.type)}</span>
                      <i className="dot-sep">·</i>
                      <span>发布于 {formatDate(version.releaseTime)}</span>
                    </div>
                  </div>
                  <div className="version-row__installed">
                    {installed.length === 0 ? (
                      <span className="version-row__not-installed">尚未安装</span>
                    ) : (
                      <>
                        {uniqueLoaders.slice(0, 3).map((loader) => (
                          <span key={loader} className={`mini-chip tone-${loader}`}>
                            {loaderLabel[loader] || loader}{loaderCounts[loader] > 1 ? ` ×${loaderCounts[loader]}` : ''}
                          </span>
                        ))}
                        {uniqueLoaders.length > 3 && <span className="mini-chip">+{uniqueLoaders.length - 3}</span>}
                      </>
                    )}
                  </div>
                  <button
                    type="button"
                    className={`button button--small ${installed.length ? 'button--soft' : 'button--install'}`}
                    onClick={(event) => { event.stopPropagation(); setSelected(version); }}
                  >
                    {installed.length ? <Settings2 size={14} /> : <Download size={14} />}
                    {installed.length ? '管理' : '安装'}
                  </button>
                  <ChevronRight size={16} className="version-row__chevron" />
                </motion.div>
              );
            })}
          </div>
          <div className="library-footer">
            <span>已显示 {visible.length} / {filtered.length} 个版本</span>
            {hasMore && (
              <button type="button" className="button button--soft" onClick={() => setVisibleCount((n) => n + PAGE_SIZE)}>
                加载更多版本 <ChevronRight size={15} className="rotate-90" />
              </button>
            )}
          </div>
        </>
      )}
      <InstallModal version={selected} onClose={() => setSelected(null)} />
    </div>
  );
}
