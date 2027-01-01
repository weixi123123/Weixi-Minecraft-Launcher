import { useEffect, useMemo, useRef } from 'react';
import {
  FolderOpen,
  LoaderCircle,
  ScrollText,
  Square,
  X,
} from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import { SidePanel } from './SidePanel';

function pad(n: number): string { return String(n).padStart(2, '0'); }

export function LogDrawer() {
  const { logsOpen, setLogsOpen, logs, game, launchingId, stopGame, addToast } = useApp();
  const bodyRef = useRef<HTMLDivElement>(null);
  const close = () => setLogsOpen(false);

  useEffect(() => {
    if (logsOpen && bodyRef.current) {
      bodyRef.current.scrollTop = bodyRef.current.scrollHeight;
    }
  }, [logs.length, logsOpen, game.status]);

  const status = useMemo(() => {
    if (launchingId) return { label: '正在准备启动', tone: 'preparing' };
    if (game.status === 'running') return { label: '游戏运行中', tone: 'running' };
    if (game.status === 'launching') return { label: '正在创建进程', tone: 'preparing' };
    if (game.status === 'exited') return { label: game.normal ? '游戏已退出' : `异常退出 · ${game.code ?? '未知'}`, tone: game.normal ? 'idle' : 'error' };
    if (game.status === 'error') return { label: '启动失败', tone: 'error' };
    return { label: '等待启动', tone: 'idle' };
  }, [game, launchingId]);

  async function openLogFolder() {
    try { await api.openFolder('logs'); }
    catch (error) { addToast({ type: 'error', title: '无法打开日志目录', message: formatError(error) }); }
  }

  return (
    <SidePanel open={logsOpen} onClose={close} width={700} label="运行日志">
      <header className="side-panel__header log-drawer__header">
        <div className="side-panel__title">
          <span className="modal-header__icon"><ScrollText size={20} /></span>
          <div>
            <h2>运行日志</h2>
            <p>{game.instanceName ? `${game.instanceName} · ` : ''}实时输出与启动诊断</p>
          </div>
        </div>
        <div className="log-drawer__header-actions">
          <span className={`log-status log-status--${status.tone}`}>
            {(status.tone === 'running' || status.tone === 'preparing') && <span className="log-status__dot" />}
            {status.label}
          </span>
          <button type="button" className="icon-button icon-button--soft" title="打开日志文件夹" aria-label="打开日志文件夹" onClick={() => { void openLogFolder(); }}>
            <FolderOpen size={17} />
          </button>
          <button type="button" className="icon-button icon-button--soft" onClick={close} aria-label="关闭运行日志">
            <X size={18} />
          </button>
        </div>
      </header>
      <div className="log-console" ref={bodyRef}>
        {logs.length === 0 ? (
          <div className="log-console__empty">
            {launchingId || game.status === 'launching'
              ? <LoaderCircle size={24} className="spin" />
              : <ScrollText size={24} />}
            <strong>{launchingId || game.status === 'launching' ? '正在启动，日志即将出现…' : '还没有运行日志'}</strong>
            <p>启动游戏后，Minecraft 与加载器的输出会实时显示在这里。</p>
          </div>
        ) : (
          logs.map((log, index) => {
            const text = log.text;
            const tone = /exception|error|fatal|failed|caused by|crash/i.test(text)
              ? 'error'
              : /warn/i.test(text) ? 'warn' : log.stream === 'stderr' ? 'stderr' : 'info';
            const date = new Date(log.time);
            return (
              <div key={`${log.time}-${index}`} className={`log-line log-line--${tone}`}>
                <span className="log-line__time">{pad(date.getHours())}:{pad(date.getMinutes())}:{pad(date.getSeconds())}</span>
                <span className="log-line__text">{text}</span>
              </div>
            );
          })
        )}
      </div>
      <footer className="log-drawer__footer">
        <div className="log-drawer__summary">
          <span className="log-drawer__count">{logs.length} 行</span>
          {game.status === 'exited' && <span>退出代码 {game.code ?? '未知'} · 本次运行 {Math.max(0, Math.round((game.durationMs || 0) / 1000))} 秒</span>}
          {game.status === 'error' && <span className="log-drawer__error">{game.message || game.error}</span>}
          {game.status === 'running' && <span>PID {game.pid ?? '—'}</span>}
        </div>
        {game.status === 'running' && (
          <button type="button" className="button button--danger button--small" onClick={() => { void stopGame(); }}>
            <Square size={12} fill="currentColor" /> 结束游戏
          </button>
        )}
      </footer>
    </SidePanel>
  );
}
