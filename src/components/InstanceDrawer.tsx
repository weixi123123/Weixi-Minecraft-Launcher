import { useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CircleAlert,
  FolderOpen,
  Layers3,
  LoaderCircle,
  Pencil,
  Play,
  Plus,
  Trash2,
  X,
} from 'lucide-react';
import { api, formatError, formatPlayTime, loaderLabel, relativeTime } from '../api';
import { useApp } from '../app-context';
import type { InstanceRecord } from '../types';
import { InstanceGlyph } from './InstanceGlyph';
import { SidePanel } from './SidePanel';

export function InstanceDrawer() {
  const {
    instanceOpen, setInstanceOpen, instances, activeId, refreshInstances,
    selectInstance, launch, launchingId, addToast, setPage, game,
  } = useApp();
  const [editingId, setEditingId] = useState<string | null>(null);
  const [draftName, setDraftName] = useState('');
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const [busyId, setBusyId] = useState<string | null>(null);

  const close = () => { setInstanceOpen(false); setEditingId(null); setPendingRemove(null); };

  function beginRename(instance: InstanceRecord) {
    setEditingId(instance.id);
    setDraftName(instance.name);
    setPendingRemove(null);
  }

  async function saveRename(instance: InstanceRecord) {
    const value = draftName.trim();
    if (!value) { addToast({ type: 'error', title: '名称不能为空', message: '给这个游戏起一个名字吧。' }); return; }
    if (value === instance.name) { setEditingId(null); return; }
    setBusyId(instance.id);
    try {
      await api.instances.update(instance.id, { name: value });
      await refreshInstances();
      setEditingId(null);
      addToast({ type: 'success', title: '游戏已重命名', message: value });
    } catch (error) {
      addToast({ type: 'error', title: '重命名失败', message: formatError(error) });
    } finally { setBusyId(null); }
  }

  async function removeInstance(instance: InstanceRecord) {
    if (pendingRemove !== instance.id) { setPendingRemove(instance.id); return; }
    setPendingRemove(null);
    setBusyId(instance.id);
    try {
      await api.instances.remove(instance.id);
      await refreshInstances();
      addToast({ type: 'info', title: '游戏已从列表移除', message: `${instance.name} 的存档与版本文件仍保留在游戏目录中。` });
    } catch (error) {
      addToast({ type: 'error', title: '移除游戏失败', message: formatError(error) });
    } finally { setBusyId(null); }
  }

  async function playInstance(instance: InstanceRecord) {
    if (busyId) return;
    if (activeId !== instance.id) {
      try { await selectInstance(instance.id); }
      catch { return; }
    }
    close();
    await launch(instance.id);
  }

  async function openFolder(instance: InstanceRecord) {
    try { await api.openFolder('instance', instance.id); }
    catch (error) { addToast({ type: 'error', title: '无法打开文件夹', message: formatError(error) }); }
  }

  return (
    <SidePanel open={instanceOpen} onClose={close} width={620} label="游戏管理">
      <header className="side-panel__header">
        <div className="side-panel__title">
          <span className="modal-header__icon"><Layers3 size={20} /></span>
          <div>
            <h2>游戏管理</h2>
            <p>{instances.length ? `共 ${instances.length} 个游戏，选择一个继续冒险。` : '你的游戏会出现在这里。'}</p>
          </div>
        </div>
        <button type="button" className="icon-button icon-button--soft" onClick={close} aria-label="关闭游戏管理">
          <X size={18} />
        </button>
      </header>
      <div className="side-panel__body instance-list">
        {instances.length === 0 ? (
          <div className="panel-empty">
            <span className="panel-empty__icon"><Layers3 size={26} /></span>
            <strong>还没有游戏</strong>
            <p>前往版本库，选择一个 Minecraft 版本或模组加载器开始安装。</p>
            <button type="button" className="button button--primary" onClick={() => { close(); setPage('versions'); }}>
              <Plus size={16} /> 浏览版本库
            </button>
          </div>
        ) : (
          <AnimatePresence initial={false}>
            {instances.map((instance) => {
              const active = instance.id === activeId;
              const isLaunching = launchingId === instance.id || (game.status === 'launching' && game.instanceId === instance.id);
              const editing = editingId === instance.id;
              return (
                <motion.article
                  key={instance.id}
                  layout
                  initial={{ opacity: 0, y: 12 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 28, height: 0, marginBottom: 0 }}
                  className={`instance-row ${active ? 'is-active' : ''}`}
                >
                  <InstanceGlyph instance={instance} size={52} />
                  <div className="instance-row__main">
                    {editing ? (
                      <div className="instance-row__edit">
                        <input
                          className="text-input text-input--compact"
                          value={draftName}
                          maxLength={60}
                          autoFocus
                          onChange={(event) => setDraftName(event.target.value)}
                          onKeyDown={(event) => {
                            if (event.key === 'Enter') { event.preventDefault(); void saveRename(instance); }
                            if (event.key === 'Escape') { event.stopPropagation(); setEditingId(null); }
                          }}
                        />
                        <button type="button" className="icon-button icon-button--tiny icon-button--accent" aria-label="保存名称" onClick={() => { void saveRename(instance); }}>
                          {busyId === instance.id ? <LoaderCircle size={15} className="spin" /> : <Check size={16} />}
                        </button>
                        <button type="button" className="icon-button icon-button--tiny" aria-label="取消重命名" onClick={() => setEditingId(null)}>
                          <X size={15} />
                        </button>
                      </div>
                    ) : (
                      <div className="instance-row__name">
                        <strong title={instance.name}>{instance.name}</strong>
                        {active && <span className="badge badge--accent">当前</span>}
                        {isLaunching && <span className="badge badge--warm"><LoaderCircle size={11} className="spin" /> 启动中</span>}
                      </div>
                    )}
                    <div className="instance-row__meta">
                      <span className={`mini-chip tone-${instance.loader}`}>{loaderLabel[instance.loader] || instance.loader}</span>
                      <span>MC {instance.mcVersion}</span>
                      {instance.loaderVersion && <span>{instance.loaderVersion}</span>}
                      <span className="dot-sep">·</span>
                      <span>{relativeTime(instance.lastPlayedAt)}</span>
                    </div>
                    <div className="instance-row__sub">
                      <span>游玩 {instance.playCount || 0} 次</span>
                      <span>累计 {formatPlayTime(instance.totalPlayMs)}</span>
                    </div>
                  </div>
                  <div className="instance-row__actions">
                    {!active && !editing && (
                      <button type="button" className="button button--tiny button--soft" onClick={() => { void selectInstance(instance.id).then(close).catch(() => {}); }}>
                        设为当前
                      </button>
                    )}
                    <button
                      type="button"
                      className="instance-row__play"
                      aria-label={`启动 ${instance.name}`}
                      title="启动这个游戏"
                      disabled={isLaunching || Boolean(launchingId) || game.status === 'running'}
                      onClick={() => { void playInstance(instance); }}
                    >
                      {isLaunching ? <LoaderCircle size={17} className="spin" /> : <Play size={17} fill="currentColor" />}
                    </button>
                    <button type="button" className="icon-button icon-button--tiny" title="重命名" aria-label="重命名" onClick={() => beginRename(instance)}>
                      <Pencil size={15} />
                    </button>
                    <button type="button" className="icon-button icon-button--tiny" title="打开游戏文件夹" aria-label="打开游戏文件夹" onClick={() => { void openFolder(instance); }}>
                      <FolderOpen size={16} />
                    </button>
                    <button
                      type="button"
                      className={`icon-button icon-button--tiny ${pendingRemove === instance.id ? 'is-danger is-confirming' : ''}`}
                      title={pendingRemove === instance.id ? '再次点击确认从列表移除' : '从列表移除游戏'}
                      aria-label="移除游戏"
                      onBlur={() => { if (pendingRemove === instance.id) setPendingRemove(null); }}
                      onClick={() => { void removeInstance(instance); }}
                    >
                      {pendingRemove === instance.id ? <span className="confirm-mini">移除?</span> : <Trash2 size={15} />}
                    </button>
                  </div>
                </motion.article>
              );
            })}
          </AnimatePresence>
        )}
      </div>
      <footer className="side-panel__footer">
        <CircleAlert size={14} />
        <span>从列表移除不会删除存档、模组和版本文件，只会取消游戏登记。</span>
      </footer>
    </SidePanel>
  );
}
