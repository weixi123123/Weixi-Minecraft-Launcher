import { useEffect, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, ExternalLink, LoaderCircle, RefreshCw, Rocket, ShieldCheck, Sparkles } from 'lucide-react';
import ReactMarkdown from 'react-markdown';
import remarkGfm from 'remark-gfm';
import { api, formatBytes, formatDate, formatError } from '../api';
import type { UpdateInfo, UpdateProgress, UpdateState } from '../types';

interface Props {
  autoCheck: boolean;
  onAutoCheckChange: (value: boolean) => void;
}

export function UpdatePanel({ autoCheck, onAutoCheckChange }: Props) {
  const [info, setInfo] = useState<UpdateInfo | null>(null);
  const [state, setState] = useState<UpdateState | null>(null);
  const [downloaded, setDownloaded] = useState<{ version: string; size: number } | null>(null);
  const [checking, setChecking] = useState(false);
  const [downloading, setDownloading] = useState(false);
  const [installing, setInstalling] = useState(false);
  const [progress, setProgress] = useState<UpdateProgress | null>(null);
  const [error, setError] = useState('');

  useEffect(() => {
    let alive = true;
    const off = api.update.onProgress((next) => { if (alive) setProgress(next); });
    api.update.getInfo().then(async (latestInfo) => {
      if (!alive) return;
      setInfo(latestInfo);
      setState(latestInfo.state);
      setDownloaded(latestInfo.downloaded ? { version: latestInfo.downloaded.version, size: latestInfo.downloaded.size } : null);
      if (latestInfo.autoCheck && !latestInfo.state) {
        const result = await api.update.autoCheck();
        if (alive) setState(result);
      }
    }).catch((err) => { if (alive) setError(formatError(err)); });
    return () => { alive = false; off(); };
  }, []);

  async function checkNow() {
    if (checking || downloading || installing) return;
    setChecking(true); setError('');
    try {
      const result = await api.update.check();
      setState(result);
      if (result.status !== 'available') setProgress(null);
    } catch (err) {
      setError(formatError(err));
    } finally { setChecking(false); }
  }

  async function installNow() {
    if (installing || downloading) return;
    setInstalling(true); setError(''); setProgress({ phase: 'installing' });
    try {
      await api.update.install();
    } catch (err) {
      setError(formatError(err));
      setInstalling(false);
      setDownloading(false);
    }
  }

  async function downloadAndInstall() {
    if (downloading || installing) return;
    setDownloading(true); setError(''); setProgress({ phase: 'downloading', received: 0, total: state?.status === 'available' ? state.latest.installer.size : 0, percent: 0 });
    try {
      const result = await api.update.download();
      setDownloaded({ version: result.version, size: result.size });
      await installNow();
    } catch (err) {
      setError(formatError(err));
      setDownloading(false);
    }
  }

  const version = info?.currentVersion || '';
  const latest = state?.status === 'available' ? state.latest : null;
  const matchingDownload = latest && downloaded?.version === latest.version ? downloaded : null;
  const currentProgress = progress && latest && (!progress.version || progress.version === latest.version) ? progress : (installing ? { phase: 'installing' as const } : null);
  const busy = checking || downloading || installing;
  const repoUrl = info?.repo ? `https://github.com/${info.repo}/releases` : '';

  return (
    <div className="update-panel">
      <div className="update-panel__hero">
        <div className="update-panel__version">
          <span className="eyebrow">CURRENT VERSION</span>
          <strong>v{version || '…'}</strong>
          <small>{info?.repo ? <>GitHub 更新源：<code>{info.repo}</code></> : 'GitHub 更新源尚未配置'}</small>
        </div>
        <button type="button" className="button button--primary" disabled={busy || !info} onClick={() => { void checkNow(); }}>
          {checking ? <LoaderCircle size={16} className="spin" /> : <RefreshCw size={16} />} {checking ? '正在检查…' : '检查更新'}
        </button>
      </div>

      {state?.status === 'up-to-date' && (
        <div className="update-result update-result--ok">
          <CheckCircle2 size={21} />
          <div><strong>已是最新版本</strong><span>当前 v{version} · 检查于 {formatDate(state.checkedAt, true)}</span></div>
        </div>
      )}

      {state?.status === 'error' && (
        <div className="update-result update-result--error">
          <AlertTriangle size={21} />
          <div><strong>检查更新失败</strong><span>{state.error || '今天暂时无法连接更新服务，请稍后重试。'}</span></div>
        </div>
      )}

      {latest && (
        <div className="update-card">
          <div className="update-card__head">
            <span className="update-card__icon"><Sparkles size={18} /></span>
            <div>
              <strong>发现新版本 <em>v{latest.version}</em></strong>
              <small>{latest.releasedAt ? `发布于 ${formatDate(latest.releasedAt)} · ` : ''}安装包 {formatBytes(latest.installer.size)} · 当前 v{version}</small>
            </div>
          </div>
          {latest.notes && <div className="update-notes"><ReactMarkdown remarkPlugins={[remarkGfm]}>{latest.notes}</ReactMarkdown></div>}
          {currentProgress && (
            <div className="update-progress">
              <div className="update-progress__bar"><i style={{ width: `${currentProgress.phase === 'installing' ? 100 : (currentProgress.percent ?? 0)}%` }} /></div>
              <span>
                {currentProgress.phase === 'probing' && '正在测试最快的下载线路（GitHub 与加速镜像）…'}
                {currentProgress.phase === 'downloading' && (currentProgress.percent == null ? `正在下载… ${formatBytes(currentProgress.received || 0)}` : `正在下载 ${currentProgress.percent}% · ${formatBytes(currentProgress.received || 0)} / ${formatBytes(currentProgress.total || latest.installer.size)}`)}
                {currentProgress.phase === 'downloading' && currentProgress.speedBps ? ` · ${formatBytes(currentProgress.speedBps)}/s` : ''}
                {currentProgress.phase === 'verifying' && '下载完成，正在校验 SHA-256…'}
                {currentProgress.phase === 'ready' && 'SHA-256 校验通过'}
                {currentProgress.phase === 'installing' && '校验通过，正在启动安装程序…'}
              </span>
            </div>
          )}
          {error && <div className="update-card__error"><AlertTriangle size={14} /> {error}</div>}
          <div className="update-card__actions">
            {matchingDownload && !installing ? (
              <button type="button" className="button button--primary button--small" disabled={busy} onClick={() => { void installNow(); }}><Rocket size={15} /> 安装更新并重启</button>
            ) : (
              <button type="button" className="button button--primary button--small" disabled={busy} onClick={() => { void downloadAndInstall(); }}>
                {downloading ? <LoaderCircle size={15} className="spin" /> : <Download size={15} />}
                {downloading ? '正在下载更新…' : installing ? '正在启动安装程序…' : '下载并安装更新'}
              </button>
            )}
            {latest.releaseUrl && <button type="button" className="button button--ghost button--small" disabled={installing} onClick={() => { void api.openExternal(latest.releaseUrl); }}><ExternalLink size={14} /> 打开发布页</button>}
          </div>
          <p className="update-card__hint"><ShieldCheck size={13} /> 下载完成后会校验文件大小与 SHA-256；安装程序启动后启动器会自动关闭。游戏运行时不能安装更新。</p>
        </div>
      )}

      <div className="setting-row update-panel__auto">
        <div><strong>启动时自动检查更新</strong><p>每次启动时最多检查一次（6 小时内不重复），有新版本会在首页提示，不打扰游戏。</p></div>
        <button type="button" role="switch" aria-checked={autoCheck} aria-label="启动时自动检查更新" className={`switch ${autoCheck ? 'is-on' : ''}`} onClick={() => onAutoCheckChange(!autoCheck)}><span className="switch__thumb" /></button>
      </div>
      <p className="field-hint">更新来自 GitHub Releases。检查更新只读取公开的版本清单，不会上传账号或游戏数据；{repoUrl ? '发布记录与历史版本位于 GitHub Releases。' : '仓库发布后，这里会自动变为可用。'}</p>
    </div>
  );
}
