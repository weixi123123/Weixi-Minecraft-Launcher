import { useEffect, useMemo, useState } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  ChevronLeft,
  ChevronRight,
  CircleAlert,
  Image as ImageIcon,
  ImagePlus,
  Images,
  LoaderCircle,
  MousePointerClick,
  Music2,
  Plus,
  RotateCcw,
  Trash2,
  Wallpaper,
  X,
} from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import type { HomePageData, HomePageItem } from '../types';
import { Modal, ModalHeader } from './Modal';

interface EffectDraft {
  image: string;
  imageName: string;
  audio: string;
  audioName: string;
}

function newItemId(): string {
  return `home-${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 8)}`;
}

function baseName(fileName: string): string {
  return fileName.replace(/\.[^.]+$/, '').slice(0, 80) || '未命名图片';
}

function EffectModal({
  item,
  onClose,
  onSave,
}: {
  item: HomePageItem | null;
  onClose: () => void;
  onSave: (itemId: string, draft: EffectDraft | null) => Promise<void>;
}) {
  const [draft, setDraft] = useState<EffectDraft | null>(null);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    if (!item) return;
    setDraft(item.clickImage && item.audio ? {
      image: item.clickImage,
      imageName: item.clickImageName || '点击图片',
      audio: item.audio,
      audioName: item.audioName || '音频',
    } : null);
    setError(null);
    setBusy(null);
  }, [item]);

  async function pickImage() {
    setBusy('image'); setError(null);
    try {
      const picked = await api.home.pickImage();
      if (picked) setDraft((prev) => ({ image: picked.dataUrl, imageName: picked.name, audio: prev?.audio || '', audioName: prev?.audioName || '' }));
    } catch (err) { setError(formatError(err)); } finally { setBusy(null); }
  }
  async function pickAudio() {
    setBusy('audio'); setError(null);
    try {
      const picked = await api.home.pickAudio();
      if (picked) setDraft((prev) => ({ image: prev?.image || '', imageName: prev?.imageName || '', audio: picked.dataUrl, audioName: picked.name }));
    } catch (err) { setError(formatError(err)); } finally { setBusy(null); }
  }
  async function submit(clear = false) {
    if (!item || busy) return;
    if (!clear && (!draft?.image || !draft?.audio)) {
      setError('请同时选择一张切换图片和一段音频，才能启用点击效果。');
      return;
    }
    setBusy('save'); setError(null);
    try { await onSave(item.id, clear ? null : draft); }
    catch (err) { setError(formatError(err)); setBusy(null); }
  }

  const ready = Boolean(draft?.image && draft?.audio);
  return (
    <Modal open={Boolean(item)} onClose={onClose} width={720} className="effect-modal" labelledBy="effect-modal-title">
      {item && (
        <>
          <ModalHeader
            id="effect-modal-title"
            title="点击效果"
            subtitle={`为「${item.title}」设置点击后切换的图片与播放的音频。`}
            icon={<MousePointerClick size={20} />}
            onClose={onClose}
          />
          <div className="modal-body effect-modal__body">
            <div className="effect-preview-row">
              <div className="effect-thumb"><img src={item.image} alt="原始图片" /></div>
              <div className="effect-arrow"><MousePointerClick size={18} /><span>点击后</span></div>
              <div className="effect-thumb effect-thumb--alt">
                {draft?.image ? <img src={draft.image} alt="切换图片" /> : <ImageIcon size={24} />}
              </div>
            </div>
            <div className="effect-choices">
              <div className="effect-choice">
                <div className="effect-choice__head"><span className="field-label">切换图片</span><small>点击时立即显示</small></div>
                <button type="button" className="effect-select" onClick={() => { void pickImage(); }} disabled={Boolean(busy)}>
                  <span className="effect-select__icon">{draft?.image ? <img src={draft.image} alt="" /> : <ImagePlus size={20} />}</span>
                  <span className="effect-select__text"><strong>{busy === 'image' ? '正在读取图片…' : draft?.image ? '更换切换图片' : '选择切换图片'}</strong><small>{draft?.image ? draft.imageName : 'PNG / JPG / WebP / GIF / BMP，最大 6 MB'}</small></span>
                </button>
              </div>
              <div className="effect-choice">
                <div className="effect-choice__head"><span className="field-label">音频</span><small>播放期间保持切换图片</small></div>
                <button type="button" className="effect-select" onClick={() => { void pickAudio(); }} disabled={Boolean(busy)}>
                  <span className="effect-select__icon"><Music2 size={20} /></span>
                  <span className="effect-select__text"><strong>{busy === 'audio' ? '正在读取音频…' : draft?.audio ? '更换音频' : '选择音频'}</strong><small>{draft?.audio ? draft.audioName : 'MP3 / WAV / OGG / M4A / FLAC / AAC，最大 15 MB'}</small></span>
                </button>
              </div>
            </div>
            <div className="effect-flow"><span>1</span> 点击原图 <i /> <span>2</span> 切换到第二张图片并播放音频 <i /> <span>3</span> 音频播放结束后自动恢复原图</div>
            <p className="field-hint">音频播放期间再次点击不会打断；音频播放失败时会立刻恢复原图。没有设置点击效果的图片只作为普通图片展示。</p>
            {error && <div className="inline-error"><CircleAlert size={15} />{error}</div>}
            <div className="effect-actions">
              {item.clickImage && <button type="button" className="button button--ghost button--small" disabled={Boolean(busy)} onClick={() => { void submit(true); }}><RotateCcw size={14} /> 清除点击效果</button>}
              <span className="skin-actions__spacer" />
              <button type="button" className="button button--soft" onClick={onClose} disabled={Boolean(busy)}>取消</button>
              <button type="button" className="button button--primary" disabled={!ready || Boolean(busy)} onClick={() => { void submit(false); }}>
                {busy === 'save' ? <LoaderCircle size={15} className="spin" /> : <Check size={15} />}
                {busy === 'save' ? '正在保存…' : '保存点击效果'}
              </button>
            </div>
          </div>
        </>
      )}
    </Modal>
  );
}

export function HomePageEditor() {
  const { homePage, updateHomePage, addToast, setPage } = useApp();
  const pageData: HomePageData = useMemo(() => homePage || { items: [], background: null }, [homePage]);
  const [busy, setBusy] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [effectItem, setEffectItem] = useState<HomePageItem | null>(null);
  const items = pageData.items;

  async function savePage(next: HomePageData, key: string, message?: string) {
    setBusy(key); setError(null);
    try {
      await updateHomePage(next);
      if (message) addToast({ type: 'success', title: message });
      return true;
    } catch (err) {
      setError(formatError(err));
      return false;
    } finally { setBusy(null); }
  }

  async function addImage() {
    if (busy) return;
    setBusy('add'); setError(null);
    try {
      const picked = await api.home.pickImage();
      if (!picked) return;
      if (items.length >= 16) { setError('启动页最多可以添加 16 张图片。'); return; }
      await savePage({ ...pageData, items: [...items, { id: newItemId(), title: baseName(picked.name), image: picked.dataUrl }] }, 'add', '图片已添加，启动页已更新');
    } catch (err) { setError(formatError(err)); } finally { setBusy(null); }
  }

  async function removeItem(id: string) {
    await savePage({ ...pageData, items: items.filter((item) => item.id !== id) }, `remove-${id}`, '图片已移除，启动页已更新');
    if (effectItem?.id === id) setEffectItem(null);
  }

  async function moveItem(id: string, direction: -1 | 1) {
    const index = items.findIndex((item) => item.id === id);
    const target = index + direction;
    if (index < 0 || target < 0 || target >= items.length) return;
    const next = items.slice();
    [next[index], next[target]] = [next[target], next[index]];
    await savePage({ ...pageData, items: next }, `move-${id}`);
  }

  async function saveEffect(itemId: string, draft: EffectDraft | null) {
    const nextItems = items.map((item) => {
      if (item.id !== itemId) return item;
      if (!draft) {
        const { clickImage: _a, audio: _b, clickImageName: _c, audioName: _d, ...plain } = item;
        return plain;
      }
      return { ...item, clickImage: draft.image, clickImageName: draft.imageName, audio: draft.audio, audioName: draft.audioName };
    });
    const ok = await savePage({ ...pageData, items: nextItems }, 'effect', draft ? '点击效果已保存' : '已清除点击效果');
    if (ok) setEffectItem(null);
  }

  async function changeBackground() {
    if (busy) return;
    setBusy('bg'); setError(null);
    try {
      const picked = await api.home.pickImage();
      if (!picked) return;
      await savePage({ ...pageData, background: { dataUrl: picked.dataUrl, name: picked.name } }, 'bg', '自定义背景已更新');
    } catch (err) { setError(formatError(err)); } finally { setBusy(null); }
  }

  async function clearBackground() {
    await savePage({ ...pageData, background: null }, 'bg-clear', '已恢复默认背景');
  }

  return (
    <div className="homepage-editor">
      <div className="homepage-editor__toolbar">
        <div className="homepage-editor__summary">
          <span className="homepage-editor__summary-icon"><Images size={19} /></span>
          <div>
            <strong>{items.length ? `已添加 ${items.length} 张图片` : '还没有添加图片'}</strong>
            <small>{items.length || pageData.background ? '这些内容会显示在启动页。' : '没有设置图片时，自定义图片画板不会占用启动页位置。'}</small>
          </div>
        </div>
        <div className="homepage-editor__actions">
          <button type="button" className="button button--soft button--small" onClick={() => setPage('home')}><ImageIcon size={15} /> 在启动页查看</button>
          <button type="button" className="button button--soft button--small" disabled={Boolean(busy)} onClick={() => { void changeBackground(); }}>
            {busy === 'bg' ? <LoaderCircle size={15} className="spin" /> : <Wallpaper size={15} />}
            {pageData.background ? '更换背景' : '用自己的图片替换背景'}
          </button>
          {pageData.background && <button type="button" className="button button--ghost button--small" disabled={Boolean(busy)} onClick={() => { void clearBackground(); }}><X size={14} /> 移除背景</button>}
          <button type="button" className="button button--primary button--small" disabled={Boolean(busy) || items.length >= 16} onClick={() => { void addImage(); }}>
            {busy === 'add' ? <LoaderCircle size={15} className="spin" /> : <Plus size={15} />}
            添加图片
          </button>
        </div>
      </div>

      {pageData.background && (
        <div className="homepage-bg-status">
          <span className="homepage-bg-status__thumb" style={{ backgroundImage: `url("${pageData.background.dataUrl}")` }} />
          <div><strong>自定义背景</strong><span>{pageData.background.name} · 同时用于启动器所有页面</span></div>
        </div>
      )}

      {error && <div className="inline-error"><CircleAlert size={15} />{error}</div>}

      {items.length === 0 ? (
        <div className="homepage-editor__empty">
          <span className="homepage-editor__empty-icon"><ImagePlus size={22} /></span>
          <div>
            <strong>还没有自定义图片</strong>
            <p>这个画板只显示你添加的纯图片与点击特效；没有添加图片时启动页不会出现自定义画板，其它模块由「主页模块」的开关控制。点击右上角「添加图片」开始布置。</p>
          </div>
        </div>
      ) : (
        <div className="homepage-editor__grid">
          <AnimatePresence initial={false}>
            {items.map((item, index) => {
              const interactive = Boolean(item.clickImage && item.audio);
              return (
                <motion.article
                  key={item.id}
                  layout
                  initial={{ opacity: 0, y: 10 }}
                  animate={{ opacity: 1, y: 0 }}
                  exit={{ opacity: 0, scale: 0.95 }}
                  transition={{ type: 'spring', stiffness: 360, damping: 30 }}
                  className="homepage-edit-card"
                >
                  <div className="homepage-edit-card__thumb">
                    <img src={item.image} alt={item.title} draggable={false} />
                    <span className="homepage-edit-card__index">{String(index + 1).padStart(2, '0')}</span>
                    {interactive && <span className="homepage-edit-card__effect"><MousePointerClick size={12} /> 点击切换图片 + 音频</span>}
                  </div>
                  <div className="homepage-edit-card__body">
                    <strong>{item.title}</strong>
                    <span>{interactive ? `${item.audioName} · 音频结束后恢复原图` : '静态图片'}</span>
                    <div className="homepage-edit-card__actions">
                      <button type="button" className="home-edit-effect" disabled={Boolean(busy)} onClick={() => setEffectItem(item)}><MousePointerClick size={14} /> {interactive ? '编辑点击效果' : '设置点击效果'}</button>
                      <button type="button" className="icon-button icon-button--tiny" title="向前移动" aria-label="向前移动" disabled={index === 0 || Boolean(busy)} onClick={() => { void moveItem(item.id, -1); }}><ChevronLeft size={15} /></button>
                      <button type="button" className="icon-button icon-button--tiny" title="向后移动" aria-label="向后移动" disabled={index === items.length - 1 || Boolean(busy)} onClick={() => { void moveItem(item.id, 1); }}><ChevronRight size={15} /></button>
                      <button type="button" className="icon-button icon-button--tiny home-edit-delete" title="移除图片" aria-label="移除图片" disabled={busy === `remove-${item.id}`} onClick={() => { void removeItem(item.id); }}><Trash2 size={15} /></button>
                    </div>
                  </div>
                </motion.article>
              );
            })}
          </AnimatePresence>
          {items.length < 16 && (
            <button type="button" className="homepage-edit-add" disabled={Boolean(busy)} onClick={() => { void addImage(); }}>
              <span>{busy === 'add' ? <LoaderCircle size={21} className="spin" /> : <Plus size={21} />}</span>
              <strong>添加图片</strong>
              <small>PNG / JPG / WebP / GIF，最多 16 张</small>
            </button>
          )}
        </div>
      )}

      <EffectModal item={effectItem} onClose={() => setEffectItem(null)} onSave={saveEffect} />
    </div>
  );
}
