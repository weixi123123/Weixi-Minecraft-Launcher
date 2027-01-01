import { useEffect, useState } from 'react';
import { motion } from 'framer-motion';
import { Boxes, Copy, Download, House, Minus, PackageOpen, Settings, Square, X } from 'lucide-react';
import { api } from '../api';
import { useApp, type Page } from '../app-context';
import { Logo } from './Logo';

const TABS: { id: Page; label: string; icon: typeof House }[] = [
  { id: 'home', label: '启动', icon: House },
  { id: 'versions', label: '下载', icon: Download },
  { id: 'mods', label: '模组', icon: Boxes },
  { id: 'modpacks', label: '整合包', icon: PackageOpen },
  { id: 'settings', label: '设置', icon: Settings },
];

export function TopBar() {
  const { page, setPage, game } = useApp();
  const [maximized, setMaximized] = useState(false);
  useEffect(() => api.window.onMaximized(setMaximized), []);
  const running = game.status === 'running' || game.status === 'launching';

  return (
    <header className="topbar" onDoubleClick={() => { void api.window.maximize(); }}>
      <button type="button" className="topbar__brand" onClick={() => setPage('home')} title="返回启动页">
        <span className="topbar__logo"><Logo size={34} /></span>
        <span className="topbar__brand-text">
          <strong>Weixi Minecraft Launcher</strong>
          <small>MINECRAFT JAVA EDITION</small>
        </span>
      </button>
      <nav className="topbar__nav" aria-label="主导航">
        {TABS.map(({ id, label, icon: Icon }) => (
          <button
            key={id}
            type="button"
            className={`top-tab ${page === id ? 'is-active' : ''}`}
            onClick={() => setPage(id)}
            aria-current={page === id ? 'page' : undefined}
          >
            {page === id && <motion.span layoutId="top-tab-active" className="top-tab__bg" transition={{ type: 'spring', stiffness: 460, damping: 34 }} />}
            <span className="top-tab__inner"><Icon size={16} strokeWidth={2.1} />{label}</span>
            {id === 'home' && running && <span className="top-tab__pulse" title="游戏运行中" />}
          </button>
        ))}
      </nav>
      <div className="topbar__side">
        <span className={`topbar__state ${running ? 'is-running' : ''}`}><i />{game.status === 'running' ? '游戏运行中' : game.status === 'launching' ? '正在启动' : '准备就绪'}</span>
        <div className="topbar__controls">
          <button type="button" className="window-button window-button--top" aria-label="最小化" onClick={() => { void api.window.minimize(); }}>
            <Minus size={16} />
          </button>
          <button type="button" className="window-button window-button--top" aria-label={maximized ? '还原' : '最大化'} onClick={() => { void api.window.maximize(); }}>
            {maximized ? <Copy size={13} /> : <Square size={13} />}
          </button>
          <button type="button" className="window-button window-button--top window-button--close" aria-label="关闭" onClick={() => { void api.window.close(); }}>
            <X size={17} />
          </button>
        </div>
      </div>
    </header>
  );
}
