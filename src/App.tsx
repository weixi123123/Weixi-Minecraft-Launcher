import { useEffect, useRef } from 'react';
import { AnimatePresence, MotionConfig, motion } from 'framer-motion';
import { AlertTriangle, LoaderCircle, RefreshCw } from 'lucide-react';
import { useApp, type Page } from './app-context';
import { AccountModal } from './components/AccountModal';
import { GameBar } from './components/GameBar';
import { InstanceDrawer } from './components/InstanceDrawer';
import { LogDrawer } from './components/LogDrawer';
import { Logo } from './components/Logo';
import { LaunchDock } from './components/LaunchDock';
import { SkinModal } from './components/SkinModal';
import { TaskDock } from './components/TaskDock';
import { TopBar } from './components/TopBar';
import { Toasts } from './components/Toasts';
import { HomePage } from './pages/Home';
import { ModsPage } from './pages/Mods';
import { ModpacksPage } from './pages/Modpacks';
import { SettingsPage } from './pages/Settings';
import { VersionsPage } from './pages/Versions';

function PageContent({ page }: { page: Page }) {
  switch (page) {
    case 'versions': return <VersionsPage />;
    case 'mods': return <ModsPage />;
    case 'modpacks': return <ModpacksPage />;
    case 'settings': return <SettingsPage />;
    default: return <HomePage />;
  }
}

function BootScreen({ error, onRetry }: { error: string | null; onRetry: () => void }) {
  return (
    <div className="boot-screen">
      <div className="boot-screen__aurora" />
      <div className="boot-screen__content">
        <div className="boot-screen__logo"><Logo size={64} /></div>
        <span className="eyebrow">WEIXI MINECRAFT LAUNCHER</span>
        <h1>Weixi Minecraft Launcher</h1>
        {error ? (
          <>
            <p className="boot-screen__error"><AlertTriangle size={16} /> 启动器初始化失败</p>
            <div className="boot-screen__error-box">{error}</div>
            <button type="button" className="button button--primary" onClick={onRetry}><RefreshCw size={15} /> 重新尝试</button>
          </>
        ) : (
          <>
            <p>正在准备属于你的方块世界…</p>
            <div className="boot-screen__progress"><span /></div>
            <div className="boot-screen__status"><LoaderCircle size={14} className="spin" /> 正在载入账户与游戏</div>
          </>
        )}
      </div>
      <span className="boot-screen__version">v1.0.0 · Minecraft Java Edition</span>
    </div>
  );
}

function Shell() {
  const { ready, bootError, retryBoot, config, page, homePage } = useApp();
  const scrollRef = useRef<HTMLDivElement>(null);

  useEffect(() => {
    scrollRef.current?.scrollTo({ top: 0, behavior: 'auto' });
  }, [page]);

  if (!ready || !config) return <BootScreen error={bootError} onRetry={retryBoot} />;

  return (
    <MotionConfig reducedMotion={config.reduceMotion ? 'always' : 'never'}>
      <div className={`app-shell app-shell--pcl ${homePage?.background ? 'has-custom-bg' : ''}`}>
        {homePage?.background && (
          <div className="app-custom-bg" aria-hidden="true" style={{ backgroundImage: `url("${homePage.background.dataUrl}")` }} />
        )}
        <div className="app-backdrop" aria-hidden="true" />
        {config.accent === 'sakura' && (
          <div className="sakura-petals" aria-hidden="true">
            {Array.from({ length: 14 }).map((_, index) => <span key={index} />)}
          </div>
        )}
        <TopBar />
        <div className="workspace">
          <LaunchDock />
          <div className="app-main app-main--pcl">
          <main className="content-scroll" ref={scrollRef}>
            <AnimatePresence mode="wait" initial={false}>
              <motion.div
                key={page}
                className="page-motion"
                initial={{ opacity: 0, y: config.reduceMotion ? 0 : 10 }}
                animate={{ opacity: 1, y: 0 }}
                exit={{ opacity: 0, y: config.reduceMotion ? 0 : -7 }}
                transition={{ duration: config.reduceMotion ? 0.01 : 0.2, ease: [0.22, 1, 0.36, 1] }}
              >
                <PageContent page={page} />
              </motion.div>
            </AnimatePresence>
          </main>
          </div>
        </div>
        <AccountModal />
        <SkinModal />
        <InstanceDrawer />
        <LogDrawer />
        <Toasts />
        <TaskDock />
        <GameBar />
      </div>
    </MotionConfig>
  );
}

export default function App() {
  return <Shell />;
}
