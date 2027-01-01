import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CircleAlert,
  ImageUp,
  LoaderCircle,
  Palette,
  RotateCcw,
  ShieldCheck,
  Upload,
} from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import { Modal, ModalHeader } from './Modal';
import { PlayerAvatar } from './PlayerAvatar';

interface PendingSkin {
  dataUrl: string;
  fileName: string;
  legacy: boolean;
  width: number;
  height: number;
}

export function SkinModal() {
  const { skinAccountId, setSkinAccountId, accounts, refreshAccounts, addToast, setAccountOpen } = useApp();
  const account = useMemo(() => accounts.find((a) => a.id === skinAccountId) || null, [accounts, skinAccountId]);
  const [pending, setPending] = useState<PendingSkin | null>(null);
  const [model, setModel] = useState<'wide' | 'slim'>('wide');
  const [busy, setBusy] = useState(false);
  const [picking, setPicking] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const open = Boolean(skinAccountId && account);

  useEffect(() => {
    if (!open) return;
    setPending(null);
    setError(null);
    setBusy(false);
    setModel((account?.skin?.model as 'wide' | 'slim') || 'wide');
  }, [open, skinAccountId]); // eslint-disable-line react-hooks/exhaustive-deps

  if (!account) {
    return (
      <Modal open={false} onClose={() => setSkinAccountId(null)} width={760} className="skin-modal">
        <span />
      </Modal>
    );
  }

  const activeSkin = pending || account.skin || null;
  const activeLegacy = Boolean(pending?.legacy ?? account.skin?.legacy);
  const savedModel = (account.skin?.model as 'wide' | 'slim') || null;
  const modelChanged = Boolean(account.skin && !pending && model !== savedModel);
  const canSave = Boolean((pending || modelChanged) && !busy);
  const close = () => { setSkinAccountId(null); setPending(null); setError(null); };

  async function pickFile() {
    if (picking) return;
    setPicking(true);
    setError(null);
    try {
      const picked = await api.dialog.pickSkin();
      if (picked) {
        setPending(picked);
        setModel((account?.skin?.model as 'wide' | 'slim') || 'wide');
      }
    } catch (err) {
      setError(formatError(err));
    } finally { setPicking(false); }
  }

  async function saveSkin() {
    if (!account || busy || !canSave) return;
    setBusy(true);
    setError(null);
    try {
      const payload = pending
        ? { dataUrl: pending.dataUrl, model, fileName: pending.fileName }
        : { dataUrl: account.skin!.dataUrl, model, fileName: account.skin!.fileName || 'skin.png' };
      await api.accounts.setOfflineSkin(account.id, payload);
      await refreshAccounts();
      addToast({ type: 'success', title: '离线皮肤已更新', message: `${account.name} 的新外观已经生效。` });
      close();
    } catch (err) {
      setError(formatError(err));
    } finally { setBusy(false); }
  }

  async function restoreDefault() {
    if (!account || busy || !account.skin) return;
    setBusy(true);
    setError(null);
    try {
      await api.accounts.clearOfflineSkin(account.id);
      await refreshAccounts();
      addToast({ type: 'info', title: '已恢复默认外观', message: `${account.name} 现在使用默认像素头像。` });
      close();
    } catch (err) {
      setError(formatError(err));
    } finally { setBusy(false); }
  }

  return (
    <Modal open={open} onClose={close} width={800} className="skin-modal" labelledBy="skin-modal-title">
      <ModalHeader
        id="skin-modal-title"
        title="离线皮肤"
        subtitle={`为 ${account.name} 更换本地皮肤，立即应用到启动器头像与账户展示。`}
        icon={<Palette size={20} />}
        onClose={close}
      />
      <div className="modal-body skin-modal__body">
        <div className="skin-layout">
          <div className="skin-preview-card">
            <span className="eyebrow">LIVE PREVIEW</span>
            <div className="skin-preview-avatar">
              <PlayerAvatar
                name={account.name}
                uuid={account.uuid}
                size={124}
                skinUrl={activeSkin?.dataUrl || null}
                skinLegacy={activeLegacy}
              />
            </div>
            <strong>{account.name}</strong>
            <small>离线账户 · {pending ? '待保存' : account.skin ? (account.skin.model === 'slim' ? '纤细模型' : '经典模型') : '默认头像'}</small>
            <AnimatePresence mode="wait" initial={false}>
              {activeSkin ? (
                <motion.div
                  key="sheet"
                  className="skin-sheet"
                  initial={{ opacity: 0, y: 8 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0 }}
                >
                  <img src={activeSkin.dataUrl} alt="皮肤贴图预览" draggable={false} />
                  <span>皮肤展开图</span>
                </motion.div>
              ) : (
                <motion.div key="empty" className="skin-sheet skin-sheet--empty" initial={{ opacity: 0 }} animate={{ opacity: 1 }}>
                  <ImageUp size={22} />
                  <span>选择 PNG 后在此预览</span>
                </motion.div>
              )}
            </AnimatePresence>
          </div>
          <div className="skin-controls">
            <div className="field-group">
              <span className="field-label">皮肤文件</span>
              <button type="button" className="skin-upload" onClick={() => { void pickFile(); }} disabled={picking || busy}>
                <span className="skin-upload__icon">{picking ? <LoaderCircle size={20} className="spin" /> : pending ? <ImageUp size={20} /> : <Upload size={20} />}</span>
                <span className="skin-upload__text">
                  <strong>{picking ? '正在读取皮肤文件…' : pending ? '已选择新皮肤，点击可重新选择' : account.skin ? '更换 PNG 皮肤文件' : '选择 PNG 皮肤文件'}</strong>
                  <small>{pending ? `${pending.fileName} · ${pending.width}×${pending.height}` : '支持 64×64（现代）或 64×32（旧版）格式'}</small>
                </span>
              </button>
              <p className="field-hint">皮肤文件只保存在你的电脑上，不会上传到网络。经典皮肤包（如皮肤站下载的 PNG）可以直接选择。</p>
            </div>
            <div className="field-group">
              <span className="field-label">角色模型</span>
              <div className="choice-cards choice-cards--two">
                <button type="button" className={`choice-card skin-model-card ${model === 'wide' ? 'is-active' : ''}`} onClick={() => setModel('wide')}>
                  <span className="choice-card__radio">{model === 'wide' && <Check size={12} />}</span>
                  <div><strong>经典 <em>Steve</em></strong><span>4 像素手臂，兼容绝大多数皮肤。</span></div>
                </button>
                <button type="button" className={`choice-card skin-model-card ${model === 'slim' ? 'is-active' : ''}`} onClick={() => setModel('slim')}>
                  <span className="choice-card__radio">{model === 'slim' && <Check size={12} />}</span>
                  <div><strong>纤细 <em>Alex</em></strong><span>3 像素手臂，适合纤细版型皮肤。</span></div>
                </button>
              </div>
            </div>
            <div className="skin-note">
              <ShieldCheck size={15} />
              <div>
                <strong>关于游戏内显示</strong>
                <p>新皮肤会立即显示在启动器头像与账户列表中。离线游戏内的自定义外观依赖游戏版本，可配合 CustomSkinLoader 等皮肤模组或皮肤站使用；正版账户请直接在官方渠道更换皮肤。</p>
              </div>
            </div>
            {error && <div className="inline-error"><CircleAlert size={15} />{error}</div>}
            <div className="skin-actions">
              {account.skin && (
                <button type="button" className="button button--ghost button--small" disabled={busy} onClick={() => { void restoreDefault(); }}>
                  <RotateCcw size={14} /> 恢复默认
                </button>
              )}
              <span className="skin-actions__spacer" />
              <button type="button" className="button button--soft" onClick={close}>取消</button>
              <button type="button" className="button button--primary" disabled={!canSave} onClick={() => { void saveSkin(); }}>
                {busy ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                {busy ? '正在保存…' : pending ? '保存新皮肤' : '应用模型设置'}
              </button>
            </div>
          </div>
        </div>
      </div>
    </Modal>
  );
}
