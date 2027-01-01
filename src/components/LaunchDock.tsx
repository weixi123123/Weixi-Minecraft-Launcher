import { ChevronDown, Download, Layers3, LogIn, Palette, Play, Power, LoaderCircle, UserRound } from 'lucide-react';
import { loaderLabel } from '../api';
import { useApp } from '../app-context';
import { InstanceGlyph } from './InstanceGlyph';
import { PlayerAvatar } from './PlayerAvatar';

export function LaunchDock() {
  const {
    accounts, activeAccount, activeId, activeInstance, instances, game, launchingId,
    launch, setPage, setAccountOpen, setInstanceOpen, setSkinAccountId, setLogsOpen,
  } = useApp();
  const offline = activeAccount?.type === 'offline';
  const launching = Boolean(activeId && (launchingId === activeId || game.status === 'launching'));
  const running = game.status === 'running';
  const canLaunch = Boolean(activeAccount && activeInstance && !launching && !running);
  const loader = activeInstance ? (loaderLabel[activeInstance.loader] || activeInstance.loader) : '';

  function onAvatarClick() {
    if (offline && activeAccount) setSkinAccountId(activeAccount.id);
    else setAccountOpen(true);
  }

  return (
    <aside className="launch-dock" aria-label="快速启动栏">
      <div className="launch-dock__topline">
        <span className="dock-kicker">QUICK LAUNCH</span>
        <span className="dock-count"><Layers3 size={12} /> {instances.length} 个游戏</span>
      </div>
      <div className="dock-account">
        <button
          type="button"
          className={`dock-avatar-button ${offline ? 'is-editable' : ''}`}
          onClick={onAvatarClick}
          title={offline ? '点击更换离线皮肤' : '管理账户'}
        >
          {activeAccount ? (
            <PlayerAvatar
              name={activeAccount.name}
              uuid={activeAccount.uuid}
              size={62}
              skinUrl={activeAccount.skin?.dataUrl}
              skinLegacy={activeAccount.skin?.legacy}
            />
          ) : (
            <span className="dock-avatar-empty"><UserRound size={28} /></span>
          )}
          {offline && <span className="dock-avatar-edit"><Palette size={12} /></span>}
        </button>
        <div className="dock-account-info">
          <span className={`account-kind account-kind--${activeAccount?.type || 'none'}`}>
            {activeAccount ? (offline ? '离线账户' : '微软正版') : '尚未添加账户'}
          </span>
          <strong>{activeAccount?.name || '欢迎来到 Weixi'}</strong>
          <button type="button" className="dock-link" onClick={() => setAccountOpen(true)}>
            {activeAccount ? '切换账户' : '添加账户'} <ChevronDown size={12} />
          </button>
        </div>
      </div>
      {offline && <button type="button" className="dock-skin-hint" onClick={() => setSkinAccountId(activeAccount!.id)}><Palette size={13} /> 点击头像或这里更换离线皮肤</button>}
      <div className="dock-divider" />
      <div className="dock-section-head">
        <span>当前游戏</span>
        <button type="button" onClick={() => setInstanceOpen(true)}>全部游戏 <ChevronDown size={11} /></button>
      </div>
      <button type="button" className="dock-instance" onClick={() => setInstanceOpen(true)} title="切换游戏">
        {activeInstance ? (
          <>
            <InstanceGlyph instance={activeInstance} size={48} />
            <span className="dock-instance__text">
              <strong>{activeInstance.name}</strong>
              <small>{activeInstance.mcVersion} · {activeInstance.loader === 'vanilla' ? '原版' : loader}{activeInstance.loaderVersion ? ` ${activeInstance.loaderVersion}` : ''}</small>
            </span>
            <ChevronDown size={15} />
          </>
        ) : (
          <>
            <span className="dock-instance__empty"><Download size={21} /></span>
            <span className="dock-instance__text"><strong>还没有游戏</strong><small>点击前往版本库下载游戏</small></span>
            <ChevronDown size={15} />
          </>
        )}
      </button>
      <div className="dock-quick">
        <button type="button" onClick={() => setPage('versions')}><Download size={14} /> 下载游戏</button>
        <button type="button" onClick={() => setInstanceOpen(true)}><Layers3 size={14} /> 游戏管理</button>
      </div>
      <div className="dock-spacer" />
      <div className="dock-launch-area">
        {running ? (
          <button type="button" className="dock-launch dock-launch--running" onClick={() => setLogsOpen(true)} title="查看运行日志（可在底部状态栏结束游戏）">
            <Power size={19} /> <span>游戏运行中 · 查看日志</span>
          </button>
        ) : (
          <button type="button" className="dock-launch" disabled={!canLaunch} onClick={() => { void launch(activeId || undefined); }}>
            {launching ? <LoaderCircle size={21} className="spin" /> : <Play size={21} fill="currentColor" />}
            <span>{launching ? '正在启动…' : '启动游戏'}</span>
          </button>
        )}
        <p className="dock-launch-hint">
          {!activeAccount ? '请先添加一个账户，离线账户也可以开始冒险。' : !activeInstance ? '还没有游戏，前往版本库下载游戏吧。' : running ? '游戏已在运行，可在底部状态栏查看日志或结束游戏。' : `${activeAccount.name} 将使用 ${activeInstance.name} 进入游戏`}
        </p>
        {accounts.length === 0 && (
          <button type="button" className="dock-first-account" onClick={() => setAccountOpen(true)}><LogIn size={14} /> 添加你的第一个账户</button>
        )}
      </div>
    </aside>
  );
}
