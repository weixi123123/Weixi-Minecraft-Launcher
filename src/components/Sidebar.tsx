import { motion } from 'framer-motion';
import {
  ChevronsUpDown,
  House,
  Layers3,
  PackageOpen,
  Puzzle,
  Settings2,
  UserPlus,
} from 'lucide-react';
import { useApp, type Page } from '../app-context';
import { Logo } from './Logo';
import { PlayerAvatar } from './PlayerAvatar';

const NAV_GROUPS: { label: string; items: { id: Page; label: string; icon: typeof House }[] }[] = [
  {
    label: '游戏',
    items: [
      { id: 'home', label: '启动', icon: House },
      { id: 'versions', label: '版本库', icon: Layers3 },
    ],
  },
  {
    label: '探索',
    items: [
      { id: 'mods', label: '模组工坊', icon: Puzzle },
      { id: 'modpacks', label: '整合包', icon: PackageOpen },
    ],
  },
  {
    label: '偏好',
    items: [{ id: 'settings', label: '设置', icon: Settings2 }],
  },
];

export function Sidebar() {
  const { page, setPage, activeAccount, activeInstance, info, setAccountOpen, instances } = useApp();

  return (
    <aside className="sidebar">
      <div className="sidebar__brand">
        <Logo size={42} />
        <div className="brand-text">
          <strong>Weixi</strong>
          <span>MINECRAFT LAUNCHER</span>
        </div>
      </div>

      <nav className="sidebar__nav" aria-label="主导航">
        {NAV_GROUPS.map((group) => (
          <div className="nav-group" key={group.label}>
            <div className="nav-group__label">{group.label}</div>
            {group.items.map((item) => {
              const Icon = item.icon;
              const active = page === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  className={`nav-item ${active ? 'is-active' : ''}`}
                  onClick={() => setPage(item.id)}
                  aria-current={active ? 'page' : undefined}
                >
                  {active && (
                    <motion.span
                      className="nav-item__active"
                      layoutId="sidebar-active"
                      transition={{ type: 'spring', stiffness: 430, damping: 35 }}
                    />
                  )}
                  <span className="nav-item__content">
                    <Icon size={19} strokeWidth={active ? 2.2 : 1.8} />
                    <span>{item.label}</span>
                    {item.id === 'versions' && instances.length > 0 && <em>{instances.length}</em>}
                  </span>
                </button>
              );
            })}
          </div>
        ))}
      </nav>

      <div className="sidebar__footer">
        <div className="sidebar__mini-status">
          <span className="pulse-dot" />
          <span>已就绪</span>
          <span className="sidebar__version">v{info?.version || '1.0.0'}</span>
        </div>
        <button type="button" className="account-chip" onClick={() => setAccountOpen(true)}>
          {activeAccount ? (
            <PlayerAvatar name={activeAccount.name} uuid={activeAccount.uuid} size={38} skinUrl={activeAccount.skin?.dataUrl} skinLegacy={activeAccount.skin?.legacy} />
          ) : (
            <span className="account-chip__empty"><UserPlus size={18} /></span>
          )}
          <span className="account-chip__meta">
            <strong>{activeAccount?.name || '添加账户'}</strong>
            <small>
              {activeAccount
                ? (activeAccount.type === 'microsoft' ? '微软正版账户' : '离线账户')
                : '离线 / 微软正版'}
            </small>
          </span>
          <ChevronsUpDown size={15} className="account-chip__chevron" />
        </button>
        {activeInstance && (
          <div className="sidebar__current">
            <span>当前游戏</span>
            <strong title={activeInstance.name}>{activeInstance.name}</strong>
          </div>
        )}
      </div>
    </aside>
  );
}
