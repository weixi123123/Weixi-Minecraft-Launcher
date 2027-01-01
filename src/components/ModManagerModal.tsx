import { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  CircleAlert,
  FolderOpen,
  LoaderCircle,
  Power,
  PowerOff,
  Puzzle,
  RefreshCw,
  Trash2,
} from 'lucide-react';
import { api, formatBytes, formatError, loaderLabel } from '../api';
import { useApp } from '../app-context';
import type { InstanceRecord, ModFileEntry } from '../types';
import { Modal, ModalHeader } from './Modal';

export function ModManagerModal({
  open,
  onClose,
  instance,
}: {
  open: boolean;
  onClose: () => void;
  instance: InstanceRecord | null;
}) {
  const { modsRevision, addToast } = useApp();
  const [mods, setMods] = useState<ModFileEntry[]>([]);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [busyFile, setBusyFile] = useState<string | null>(null);
  const [pendingDelete, setPendingDelete] = useState<string | null>(null);
  const instanceId = instance?.id || '';

  const load = useCallback(async () => {
    if (!instanceId) return;
    setLoading(true);
    setError(null);
    try {
      const list = await api.mods.list(instanceId);
      setMods(list);
    } catch (err) {
      setError(formatError(err));
    } finally { setLoading(false); }
  }, [instanceId]);

  useEffect(() => {
    if (!open || !instanceId) return;
    setPendingDelete(null);
    void load();
  }, [open, instanceId, modsRevision, load]);

  async function toggle(file: ModFileEntry) {
    if (busyFile) return;
    setBusyFile(file.filename);
    setPendingDelete(null);
    try {
      const list = await api.mods.toggle(instanceId, file.filename);
      setMods(list);
    } catch (err) {
      addToast({ type: 'error', title: '切换模组失败', message: formatError(err) });
    } finally { setBusyFile(null); }
  }

  async function remove(file: ModFileEntry) {
    if (busyFile) return;
    if (pendingDelete !== file.filename) { setPendingDelete(file.filename); return; }
    setBusyFile(file.filename);
    setPendingDelete(null);
    try {
      const list = await api.mods.remove(instanceId, file.filename);
      setMods(list);
      addToast({ type: 'info', title: '模组文件已删除', message: file.baseFilename });
    } catch (err) {
      addToast({ type: 'error', title: '删除模组失败', message: formatError(err) });
    } finally { setBusyFile(null); }
  }

  async function openFolder() {
    if (!instanceId) return;
    try { await api.openFolder('instanceMods', instanceId); }
    catch (err) { addToast({ type: 'error', title: '无法打开模组文件夹', message: formatError(err) }); }
  }

  const enabledCount = mods.filter((m) => m.enabled).length;

  return (
    <Modal open={open} onClose={onClose} width={720} className="mod-manager-modal" labelledBy="mod-manager-title">
      <ModalHeader
        id="mod-manager-title"
        title="模组管理"
        subtitle={instance ? `${instance.name} · ${loaderLabel[instance.loader]} · MC ${instance.mcVersion}` : ''}
        icon={<Puzzle size={20} />}
        onClose={onClose}
      />
      <div className="modal-body mod-manager__body">
        <div className="mod-manager__toolbar">
          <div className="mod-manager__summary">
            <strong>{mods.length}</strong> 个模组
            <span className="dot-sep">·</span>
            <span className="mod-manager__enabled">{enabledCount} 个已启用</span>
          </div>
          <button type="button" className="button button--soft button--small" onClick={() => { void openFolder(); }}>
            <FolderOpen size={15} /> 打开 mods 文件夹
          </button>
        </div>
        {loading && mods.length === 0 ? (
          <div className="mod-manager__loading"><LoaderCircle size={20} className="spin" /> 正在读取模组列表…</div>
        ) : error ? (
          <div className="panel-empty panel-empty--compact">
            <span className="panel-empty__icon"><CircleAlert size={24} /></span>
            <strong>读取模组失败</strong>
            <p>{error}</p>
            <button type="button" className="button button--soft button--small" onClick={() => { void load(); }}><RefreshCw size={14} /> 重试</button>
          </div>
        ) : mods.length === 0 ? (
          <div className="panel-empty panel-empty--compact">
            <span className="panel-empty__icon"><Puzzle size={26} /></span>
            <strong>还没有安装模组</strong>
            <p>关闭此窗口，到「模组工坊」挑选适合当前游戏的模组吧。</p>
          </div>
        ) : (
          <div className="mod-file-list">
            <AnimatePresence initial={false}>
              {mods.map((file) => (
                <motion.div
                  key={file.filename}
                  layout
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, x: 20, height: 0, marginBottom: 0 }}
                  className={`mod-file-row ${file.enabled ? '' : 'is-disabled'}`}
                >
                  <button
                    type="button"
                    className={`mod-toggle ${file.enabled ? 'is-on' : ''}`}
                    title={file.enabled ? '点击禁用' : '点击启用'}
                    aria-label={file.enabled ? `禁用 ${file.name}` : `启用 ${file.name}`}
                    onClick={() => { void toggle(file); }}
                    disabled={busyFile === file.filename}
                  >
                    {busyFile === file.filename ? <LoaderCircle size={15} className="spin" /> : file.enabled ? <Power size={16} /> : <PowerOff size={16} />}
                  </button>
                  <div className="mod-file-row__meta">
                    <strong>{file.name}</strong>
                    <span>
                      {file.versionNumber ? `v${file.versionNumber.replace(/^v/i, '')}` : '本地模组'}
                      <i>·</i>
                      <code>{file.filename}</code>
                    </span>
                  </div>
                  <span className="mod-file-row__size">{formatBytes(file.size)}</span>
                  <span className={`mod-file-row__state ${file.enabled ? 'is-on' : ''}`}>{file.enabled ? '已启用' : '已禁用'}</span>
                  <button
                    type="button"
                    className={`icon-button icon-button--tiny ${pendingDelete === file.filename ? 'is-danger is-confirming' : ''}`}
                    title={pendingDelete === file.filename ? '再点一次确认删除' : '删除模组文件'}
                    aria-label={`删除 ${file.name}`}
                    onBlur={() => { if (pendingDelete === file.filename) setPendingDelete(null); }}
                    onClick={() => { void remove(file); }}
                  >
                    {pendingDelete === file.filename ? <span className="confirm-mini">确认删除</span> : <Trash2 size={15} />}
                  </button>
                </motion.div>
              ))}
            </AnimatePresence>
          </div>
        )}
      </div>
      <footer className="mod-manager__footer">
        <span>禁用模组只会把文件重命名为 <code>.disabled</code>，之后可以随时重新启用。</span>
      </footer>
    </Modal>
  );
}
