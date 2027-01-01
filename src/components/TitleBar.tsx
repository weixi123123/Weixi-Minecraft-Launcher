import { useEffect, useState } from 'react';
import { Copy, Minus, Square, X } from 'lucide-react';
import { api } from '../api';
import { useApp, type Page } from '../app-context';

const PAGE_LABELS: Record<Page, string> = {
  home: '游戏大厅',
  versions: '版本库',
  mods: '模组工坊',
  modpacks: '整合包',
  settings: '设置',
};

export function TitleBar() {
  const { page, game } = useApp();
  const [maximized, setMaximized] = useState(false);

  useEffect(() => api.window.onMaximized(setMaximized), []);

  return (
    <header className="titlebar" onDoubleClick={() => { void api.window.maximize(); }}>
      <div className="titlebar__crumb">
        <span className="titlebar__dot" data-running={game.status === 'running'} />
        <span>Weixi Minecraft Launcher</span>
        <span className="titlebar__slash">/</span>
        <span className="titlebar__page">{PAGE_LABELS[page]}</span>
      </div>
      <div className="titlebar__controls">
        <button type="button" className="window-button" aria-label="最小化" onClick={() => { void api.window.minimize(); }}>
          <Minus size={16} />
        </button>
        <button
          type="button"
          className="window-button"
          aria-label={maximized ? '还原' : '最大化'}
          onClick={() => { void api.window.maximize(); }}
        >
          {maximized ? <Copy size={13} /> : <Square size={13} />}
        </button>
        <button type="button" className="window-button window-button--close" aria-label="关闭" onClick={() => { void api.window.close(); }}>
          <X size={17} />
        </button>
      </div>
    </header>
  );
}
