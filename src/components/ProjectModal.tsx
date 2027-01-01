import { useEffect, useMemo, useState } from 'react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import {
  AlertCircle,
  ArrowRight,
  BookOpen,
  Check,
  CircleAlert,
  Download,
  ExternalLink,
  FileArchive,
  Globe,
  Heart,
  History,
  Layers3,
  LoaderCircle,
  PackageOpen,
  Puzzle,
  RefreshCw,
  ShieldCheck,
  X,
} from 'lucide-react';
import { api, formatCount, formatDate, formatError } from '../api';
import { useApp } from '../app-context';
import type { InstanceRecord, ModVersion, ProjectDetail } from '../types';
import { Modal } from './Modal';
import { ProjectIcon } from './ProjectIcon';

const VERSION_TYPE_LABEL: Record<string, string> = {
  release: '正式版', beta: 'Beta', alpha: 'Alpha',
};

export function ProjectModal({
  projectId,
  projectType,
  target,
  onClose,
}: {
  projectId: string | null;
  projectType: 'mod' | 'modpack';
  target: InstanceRecord | null;
  onClose: () => void;
}) {
  const { installMod, installModpack, setPage, addToast } = useApp();
  const [project, setProject] = useState<ProjectDetail | null>(null);
  const [versions, setVersions] = useState<ModVersion[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [reloadKey, setReloadKey] = useState(0);
  const [versionId, setVersionId] = useState('');
  const [busy, setBusy] = useState(false);
  const [installedVersion, setInstalledVersion] = useState<string | null>(null);

  const open = Boolean(projectId);
  const targetId = target?.id || '';
  const targetMc = target?.mcVersion || '';
  const targetLoader = target?.loader || '';

  useEffect(() => {
    if (!projectId) return undefined;
    let cancelled = false;
    setLoading(true);
    setError(null);
    setProject(null);
    setVersions([]);
    setVersionId('');
    setInstalledVersion(null);
    setBusy(false);
    const versionPromise = projectType === 'mod' && target && target.loader !== 'vanilla'
      ? api.modrinth.versions(projectId, { gameVersion: target.mcVersion, loader: target.loader })
      : api.modrinth.versions(projectId, {});
    Promise.all([api.modrinth.project(projectId), versionPromise])
      .then(([detail, list]) => {
        if (cancelled) return;
        setProject(detail || null);
        setVersions(list || []);
        const pick = (list || []).find((v) => v.versionType === 'release') || (list || [])[0];
        setVersionId(pick?.id || '');
      })
      .catch((err) => { if (!cancelled) setError(formatError(err)); })
      .finally(() => { if (!cancelled) setLoading(false); });
    return () => { cancelled = true; };
  }, [projectId, projectType, targetId, targetMc, targetLoader, reloadKey]);

  const selectedVersion = useMemo(
    () => versions.find((v) => v.id === versionId) || null,
    [versions, versionId],
  );
  const targetIsUsable = projectType === 'modpack' || Boolean(target && target.loader !== 'vanilla');
  const alreadyInstalled = projectType === 'mod' && Boolean(versionId) && installedVersion === versionId;

  async function handleInstall() {
    if (!project || !selectedVersion || busy || !targetIsUsable) return;
    setBusy(true);
    try {
      if (projectType === 'mod') {
        if (!target) return;
        await installMod(project.id, target.id, selectedVersion.id);
        setInstalledVersion(selectedVersion.id);
      } else {
        await installModpack(project.id, selectedVersion.id);
        onClose();
        setPage('home');
      }
    } catch {
      // Context already showed a toast with the detailed reason.
    } finally {
      setBusy(false);
    }
  }

  async function openLink(url: string | null | undefined) {
    if (!url) return;
    try { await api.openExternal(url); }
    catch (error) { addToast({ type: 'error', title: '无法打开链接', message: formatError(error) }); }
  }

  function goVersions() {
    onClose();
    setPage('versions');
  }

  const linkButtons = project ? [
    { url: project.sourceUrl, label: '源代码', icon: Globe },
    { url: project.issuesUrl, label: '问题反馈', icon: CircleAlert },
    { url: project.wikiUrl, label: '文档', icon: BookOpen },
  ].filter((link) => Boolean(link.url)) : [];

  return (
    <Modal open={open} onClose={onClose} width={930} className="project-modal" labelledBy="project-modal-title">
      {loading ? (
        <div className="project-skeleton">
          <div className="project-skeleton__hero skeleton" />
          <div className="project-skeleton__body">
            <div className="skeleton skeleton--line" style={{ width: '82%' }} />
            <div className="skeleton skeleton--line" style={{ width: '94%' }} />
            <div className="skeleton skeleton--line" style={{ width: '76%' }} />
            <div className="skeleton skeleton--line" style={{ width: '88%' }} />
            <div className="skeleton skeleton--block" />
          </div>
        </div>
      ) : error || !project ? (
        <div className="project-error">
          <button type="button" className="icon-button icon-button--soft project-error__close" onClick={onClose} aria-label="关闭"><X size={18} /></button>
          <span className="project-error__icon"><AlertCircle size={26} /></span>
          <h2>详情加载失败</h2>
          <p>{error || '没有找到这个项目'}</p>
          <div className="project-error__actions">
            <button type="button" className="button button--primary" onClick={() => setReloadKey((k) => k + 1)}><RefreshCw size={15} /> 重新加载</button>
            <button type="button" className="button button--soft" onClick={onClose}>关闭</button>
          </div>
        </div>
      ) : (
        <>
          <div className="project-hero">
            {project.iconUrl && <img className="project-hero__bg" src={project.iconUrl} alt="" aria-hidden="true" />}
            <div className="project-hero__scrim" />
            <button type="button" className="icon-button icon-button--glass project-hero__close" onClick={onClose} aria-label="关闭项目详情"><X size={18} /></button>
            <div className="project-hero__content">
              <ProjectIcon
                src={project.iconUrl}
                title={project.title}
                size={88}
                radius={24}
                fallback={projectType === 'modpack' ? <PackageOpen size={38} /> : <Puzzle size={38} />}
              />
              <div className="project-hero__text">
                <span className="eyebrow">{projectType === 'modpack' ? 'MODPACK' : 'MOD'} · {project.slug}</span>
                <h2 id="project-modal-title">{project.title}</h2>
                <p>{project.description}</p>
                <div className="project-hero__stats">
                  <span><Download size={14} /> {formatCount(project.downloads)} 次下载</span>
                  <span><Heart size={14} /> {formatCount(project.follows)} 人关注</span>
                  {project.updated && <span><History size={14} /> {formatDate(project.updated)} 更新</span>}
                </div>
              </div>
            </div>
          </div>
          <div className="project-modal__body">
            <div className="project-content">
              {project.categories.length > 0 && (
                <div className="project-tags">
                  {project.categories.slice(0, 8).map((cat) => <span className="tag" key={cat}>{cat}</span>)}
                </div>
              )}
              {project.gallery.length > 0 && (
                <div className="project-gallery">
                  {project.gallery.slice(0, 3).map((image, index) => (
                    <button
                      type="button"
                      key={`${image.url}-${index}`}
                      className="project-gallery__item"
                      title={image.title || '查看图片'}
                      onClick={() => { void openLink(image.url); }}
                    >
                      <img src={image.url} alt={image.title || `${project.title} 展示图 ${index + 1}`} loading="lazy" />
                    </button>
                  ))}
                </div>
              )}
              <article className="markdown-body">
                <ReactMarkdown
                  remarkPlugins={[remarkGfm]}
                  components={{
                    a: ({ href, children }) => (
                      <a
                        href={href}
                        onClick={(event) => {
                          event.preventDefault();
                          if (href && /^https?:\/\//i.test(href)) void openLink(href);
                        }}
                      >
                        {children}
                      </a>
                    ),
                    img: ({ src, alt }) => (
                      typeof src === 'string' && /^https?:\/\//i.test(src)
                        ? <img src={src} alt={alt || ''} loading="lazy" />
                        : null
                    ),
                  }}
                >
                  {project.body || project.description || '_这个项目还没有填写详细说明。_'}
                </ReactMarkdown>
              </article>
            </div>
            <aside className="project-install">
              <div className="project-install__card">
                <div className="project-install__head">
                  <span className="project-install__icon">
                    {projectType === 'modpack' ? <PackageOpen size={19} /> : <Puzzle size={19} />}
                  </span>
                  <div>
                    <strong>{projectType === 'modpack' ? '安装整合包' : '安装到游戏'}</strong>
                    <span>{projectType === 'modpack' ? '自动配置游戏与加载器' : '自动补齐必需的前置模组'}</span>
                  </div>
                </div>

                {projectType === 'mod' ? (
                  target && target.loader !== 'vanilla' ? (
                    <div className="project-install__target">
                      <span className="label-mini">目标游戏</span>
                      <div className="target-instance">
                        <span className={`target-instance__dot tone-${target.loader}`} />
                        <div><strong>{target.name}</strong><small>MC {target.mcVersion} · {target.loader}</small></div>
                      </div>
                    </div>
                  ) : target && target.loader === 'vanilla' ? (
                    <div className="project-install__notice project-install__notice--warn">
                      <CircleAlert size={15} />
                      <span>原版游戏不能安装模组。请先创建一个带加载器的游戏。</span>
                    </div>
                  ) : (
                    <div className="project-install__notice project-install__notice--warn">
                      <CircleAlert size={15} />
                      <span>需要先创建一个带加载器的游戏，才能把 {project.title} 安装进去。</span>
                    </div>
                  )
                ) : (
                  <div className="project-install__notice">
                    <ShieldCheck size={15} />
                    <span>将为整合包创建独立游戏，不会影响现有存档。</span>
                  </div>
                )}

                <label className="field-label" htmlFor="project-version">{projectType === 'modpack' ? '整合包版本' : '模组版本'}</label>
                {versions.length === 0 ? (
                  <div className="project-install__empty">
                    {projectType === 'mod' && target
                      ? `没有适配 ${target.mcVersion} · ${target.loader} 的版本`
                      : '暂时没有可安装的版本'}
                  </div>
                ) : (
                  <div className="select-shell">
                    <select
                      id="project-version"
                      className="select-input"
                      value={versionId}
                      onChange={(event) => { setVersionId(event.target.value); }}
                      disabled={busy}
                    >
                      {versions.map((v) => (
                        <option key={v.id} value={v.id}>
                          {v.versionNumber} · {VERSION_TYPE_LABEL[v.versionType] || v.versionType} · {formatDate(v.datePublished)}
                        </option>
                      ))}
                    </select>
                  </div>
                )}
                {selectedVersion && (
                  <div className="project-version-meta">
                    <span><Layers3 size={13} /> {selectedVersion.gameVersions.slice(0, 3).join(', ')}</span>
                    <span>{selectedVersion.loaders.slice(0, 3).join(' / ')}</span>
                    {selectedVersion.files[0] && <span>{(selectedVersion.files[0].size / 1024 / 1024).toFixed(1)} MB</span>}
                  </div>
                )}

                {projectType === 'mod' && (!target || target.loader === 'vanilla') ? (
                  <button type="button" className="button button--primary button--wide" onClick={goVersions}>
                    前往版本库创建带加载器的游戏 <ArrowRight size={15} />
                  </button>
                ) : (
                  <button
                    type="button"
                    className={`button button--primary button--wide ${alreadyInstalled ? 'is-done' : ''}`}
                    disabled={busy || !selectedVersion || !targetIsUsable || alreadyInstalled}
                    onClick={() => { void handleInstall(); }}
                  >
                    {busy ? <LoaderCircle size={16} className="spin" /> : alreadyInstalled ? <Check size={16} /> : projectType === 'modpack' ? <FileArchive size={16} /> : <Download size={16} />}
                    {busy
                      ? (projectType === 'modpack' ? '正在安装整合包…' : '正在下载与安装…')
                      : alreadyInstalled
                        ? '已安装到此游戏'
                        : projectType === 'modpack'
                          ? '安装这个整合包'
                          : `安装到 ${target?.name || '游戏'}`}
                  </button>
                )}
                {projectType === 'mod' && versions.length > 0 && (
                  <p className="project-install__footnote">
                    {alreadyInstalled ? '可以在模组工坊的「管理模组」中启用、禁用或删除它。' : '安装完成后可直接启动游戏。必需的前置模组会自动安装。'}
                  </p>
                )}
              </div>
              {linkButtons.length > 0 && (
                <div className="project-links">
                  {linkButtons.map((link) => {
                    const Icon = link.icon;
                    return (
                      <button type="button" key={link.label} className="project-link" onClick={() => { void openLink(link.url); }}>
                        <Icon size={14} /> {link.label} <ExternalLink size={12} />
                      </button>
                    );
                  })}
                </div>
              )}
              {project.license && (
                <p className="project-license">使用 {project.license.name || project.license.id} 许可协议</p>
              )}
            </aside>
          </div>
        </>
      )}
    </Modal>
  );
}
