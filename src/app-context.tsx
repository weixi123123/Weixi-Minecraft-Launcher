import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from 'react';
import { api, formatError } from './api';
import type {
  Account,
  AppInfo,
  Config,
  GameLog,
  GameState,
  HomePageData,
  InstanceRecord,
  InstancesData,
  LoaderType,
  MicrosoftFlow,
  TaskRecord,
  ToastMessage,
  VersionSummary,
} from './types';

export type Page = 'home' | 'versions' | 'mods' | 'modpacks' | 'settings';

interface Catalog {
  latest: { release: string; snapshot: string };
  versions: VersionSummary[];
}

interface AppContextValue {
  ready: boolean;
  bootError: string | null;
  retryBoot: () => void;
  info: AppInfo | null;
  config: Config | null;
  accounts: Account[];
  activeAccountId: string | null;
  activeAccount: Account | null;
  instances: InstanceRecord[];
  activeId: string | null;
  activeInstance: InstanceRecord | null;
  tasks: TaskRecord[];
  game: GameState;
  logs: GameLog[];
  catalog: Catalog | null;
  catalogLoading: boolean;
  catalogError: string | null;
  modsRevision: number;
  page: Page;
  setPage: (page: Page) => void;
  accountOpen: boolean;
  setAccountOpen: (open: boolean) => void;
  instanceOpen: boolean;
  setInstanceOpen: (open: boolean) => void;
  logsOpen: boolean;
  setLogsOpen: (open: boolean) => void;
  skinAccountId: string | null;
  setSkinAccountId: (id: string | null) => void;
  homePage: HomePageData | null;
  updateHomePage: (page: HomePageData) => Promise<HomePageData>;
  toasts: ToastMessage[];
  addToast: (toast: Omit<ToastMessage, 'id'>) => void;
  dismissToast: (id: string) => void;
  updateConfig: (patch: Partial<Config>) => Promise<Config>;
  refreshCatalog: () => Promise<void>;
  refreshInstances: () => Promise<void>;
  refreshAccounts: () => Promise<void>;
  selectInstance: (id: string) => Promise<void>;
  launch: (instanceId?: string) => Promise<void>;
  stopGame: () => Promise<void>;
  installVersion: (mcVersion: string) => Promise<InstanceRecord>;
  installLoader: (mcVersion: string, loaderType: LoaderType, loaderId: string) => Promise<InstanceRecord>;
  installMod: (projectId: string, instanceId: string, versionId?: string | null) => Promise<void>;
  installModpack: (projectId: string, versionId?: string | null) => Promise<InstanceRecord>;
  importLocalModpack: () => Promise<InstanceRecord | null>;
  dismissTask: (id: string) => Promise<void>;
  launchingId: string | null;
}

const AppContext = createContext<AppContextValue | null>(null);

export function useApp(): AppContextValue {
  const value = useContext(AppContext);
  if (!value) throw new Error('useApp must be used inside AppProvider');
  return value;
}

export function AppProvider({ children }: { children: ReactNode }) {
  const [ready, setReady] = useState(false);
  const [bootError, setBootError] = useState<string | null>(null);
  const [info, setInfo] = useState<AppInfo | null>(null);
  const [config, setConfig] = useState<Config | null>(null);
  const [accounts, setAccounts] = useState<Account[]>([]);
  const [activeAccountId, setActiveAccountId] = useState<string | null>(null);
  const [instances, setInstances] = useState<InstanceRecord[]>([]);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [tasks, setTasks] = useState<TaskRecord[]>([]);
  const [game, setGame] = useState<GameState>({ status: 'idle', instanceId: null });
  const [logs, setLogs] = useState<GameLog[]>([]);
  const [catalog, setCatalog] = useState<Catalog | null>(null);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogError, setCatalogError] = useState<string | null>(null);
  const [modsRevision, setModsRevision] = useState(0);
  const [page, setPage] = useState<Page>('home');
  const [accountOpen, setAccountOpen] = useState(false);
  const [instanceOpen, setInstanceOpen] = useState(false);
  const [logsOpen, setLogsOpen] = useState(false);
  const [skinAccountId, setSkinAccountId] = useState<string | null>(null);
  const [homePage, setHomePage] = useState<HomePageData | null>(null);
  const [toasts, setToasts] = useState<ToastMessage[]>([]);
  const [launchingId, setLaunchingId] = useState<string | null>(null);
  const configRef = useRef<Config | null>(null);
  configRef.current = config;
  const tasksRef = useRef<TaskRecord[]>([]);
  tasksRef.current = tasks;

  const dismissToast = useCallback((id: string) => {
    setToasts((prev) => prev.filter((t) => t.id !== id));
  }, []);

  const addToast = useCallback((toast: Omit<ToastMessage, 'id'>) => {
    const id = `${Date.now()}-${Math.random().toString(36).slice(2, 8)}`;
    setToasts((prev) => [...prev.slice(-3), { ...toast, id }]);
    window.setTimeout(() => {
      setToasts((prev) => prev.filter((t) => t.id !== id));
    }, toast.type === 'error' ? 7000 : 4300);
  }, []);

  const applyConfig = useCallback((next: Config) => {
    setConfig(next);
    configRef.current = next;
    setAccounts(Array.isArray(next.accounts) ? next.accounts : []);
    setActiveAccountId(next.activeAccountId ?? null);
    const root = document.documentElement;
    root.dataset.accent = next.accent || 'aqua';
    root.dataset.theme = next.theme === 'light' ? 'light' : 'dark';
    root.dataset.motion = next.reduceMotion ? 'off' : 'on';
  }, []);

  const refreshCatalog = useCallback(async () => {
    setCatalogLoading(true);
    setCatalogError(null);
    try {
      const data = await api.versions.list();
      setCatalog({ latest: data.latest, versions: data.versions });
    } catch (error) {
      setCatalogError(formatError(error));
    } finally {
      setCatalogLoading(false);
    }
  }, []);

  const refreshInstances = useCallback(async () => {
    const data: InstancesData = await api.instances.list();
    setInstances(data.instances);
    setActiveId(data.activeId);
  }, []);

  const refreshAccounts = useCallback(async () => {
    const data = await api.accounts.list();
    setAccounts(data.accounts);
    setActiveAccountId(data.activeAccountId);
    setConfig((prev) => prev ? { ...prev, accounts: data.accounts, activeAccountId: data.activeAccountId } : prev);
  }, []);

  const bootstrap = useCallback(async () => {
    setBootError(null);
    try {
      const [infoRes, configRes, accountsRes, instancesRes, tasksRes, gameRes, homeRes] = await Promise.all([
        api.info(),
        api.config.get(),
        api.accounts.list(),
        api.instances.list(),
        api.tasks.list(),
        api.game.info(),
        api.home.get(),
      ]);
      setInfo(infoRes);
      applyConfig(configRes);
      setAccounts(accountsRes.accounts);
      setActiveAccountId(accountsRes.activeAccountId);
      setInstances(instancesRes.instances);
      setActiveId(instancesRes.activeId);
      setTasks(tasksRes);
      setGame(gameRes.state || { status: 'idle' });
      setLogs(gameRes.logs || []);
      setHomePage(homeRes);
      setReady(true);
      void refreshCatalog();
    } catch (error) {
      setBootError(formatError(error));
      setReady(false);
    }
  }, [applyConfig, refreshCatalog]);

  useEffect(() => {
    void bootstrap();
  }, [bootstrap]);

  // Event subscriptions. Each preload `on*` returns its own cleanup.
  useEffect(() => {
    const cleanups: Array<() => void> = [];
    cleanups.push(api.tasks.onUpdate((task) => {
      setTasks((prev) => {
        const existing = prev.findIndex((t) => t.id === task.id);
        if (existing >= 0) {
          const copy = prev.slice();
          copy[existing] = task;
          return copy;
        }
        return [task, ...prev];
      });
      if (task.status === 'done') {
        window.setTimeout(() => {
          setTasks((prev) => prev.filter((t) => t.id !== task.id));
        }, 7000);
      }
    }));
    cleanups.push(api.game.onState((state) => {
      setGame(state);
      if (state.status === 'exited' && !state.normal && !state.stoppedByUser) {
        addToast({ type: 'error', title: '游戏异常退出', message: `退出代码 ${state.code ?? '未知'}，可在运行日志中查看原因。` });
      }
    }));
    cleanups.push(api.game.onLog((log) => {
      setLogs((prev) => [...prev.slice(-799), log]);
    }));
    cleanups.push(api.accounts.onChanged((data) => {
      setAccounts(data.accounts);
      setActiveAccountId(data.activeAccountId);
      setConfig((prev) => prev ? { ...prev, accounts: data.accounts, activeAccountId: data.activeAccountId } : prev);
    }));
    cleanups.push(api.accounts.onMicrosoftUpdate((flow: MicrosoftFlow) => {
      // AccountModal listens for its own flow; this keeps the account chip
      // up-to-date even if the modal was closed just before success.
      if (flow.status === 'success') void refreshAccounts();
    }));
    cleanups.push(api.config.onChanged((next) => {
      applyConfig(next);
    }));
    cleanups.push(api.events.onRuntimeChanged(() => {
      void (async () => {
        try {
          const [infoRes, configRes, accountsRes, instancesRes] = await Promise.all([
            api.info(), api.config.get(), api.accounts.list(), api.instances.list(),
          ]);
          setInfo(infoRes);
          applyConfig(configRes);
          setAccounts(accountsRes.accounts);
          setActiveAccountId(accountsRes.activeAccountId);
          setInstances(instancesRes.instances);
          setActiveId(instancesRes.activeId);
          setCatalog(null);
          void refreshCatalog();
        } catch (error) {
          addToast({ type: 'error', title: '重新载入失败', message: formatError(error) });
        }
      })();
    }));
    cleanups.push(api.events.onToast((toast) => addToast(toast)));
    cleanups.push(api.instances.onChanged(() => {
      void refreshInstances().catch(() => {});
    }));
    cleanups.push(api.mods.onChanged(() => {
      setModsRevision((v) => v + 1);
    }));
    return () => { for (const off of cleanups) { try { off(); } catch { /* ignore */ } } };
  }, [addToast, applyConfig, refreshAccounts, refreshCatalog, refreshInstances]);

  const updateConfig = useCallback(async (patch: Partial<Config>) => {
    try {
      const next = await api.config.update(patch);
      applyConfig(next);
      return next;
    } catch (error) {
      addToast({ type: 'error', title: '保存设置失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, applyConfig]);

  const updateHomePage = useCallback(async (next: HomePageData) => {
    const saved = await api.home.update(next);
    setHomePage(saved);
    return saved;
  }, []);

  const selectInstance = useCallback(async (id: string) => {
    try {
      await api.instances.setActive(id);
      await refreshInstances();
    } catch (error) {
      addToast({ type: 'error', title: '切换游戏失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, refreshInstances]);

  const launch = useCallback(async (instanceId?: string) => {
    const targetId = instanceId || activeId;
    if (!targetId) {
      addToast({ type: 'info', title: '还没有可启动的游戏', message: '先到版本库下载一个 Minecraft 版本吧。' });
      setPage('versions');
      return;
    }
    if (!configRef.current?.activeAccountId) {
      addToast({ type: 'info', title: '先登录一个账户', message: '离线账户或微软正版账户都可以开始游戏。' });
      setAccountOpen(true);
      return;
    }
    if (launchingId) return;
    setLaunchingId(targetId);
    try {
      await api.game.launch(targetId);
    } catch (error) {
      addToast({ type: 'error', title: '启动失败', message: formatError(error) });
    } finally {
      setLaunchingId(null);
    }
  }, [activeId, addToast, launchingId]);

  const stopGame = useCallback(async () => {
    try {
      const stopped = await api.game.stop();
      if (stopped) addToast({ type: 'info', title: '正在结束游戏', message: '已向 Minecraft 进程发送关闭请求。' });
    } catch (error) {
      addToast({ type: 'error', title: '无法结束游戏', message: formatError(error) });
    }
  }, [addToast]);

  const installVersion = useCallback(async (mcVersion: string) => {
    try {
      const instance = await api.versions.install(mcVersion);
      await refreshInstances();
      addToast({ type: 'success', title: '安装完成', message: `${instance.name} 已加入你的游戏。` });
      return instance;
    } catch (error) {
      addToast({ type: 'error', title: '安装失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, refreshInstances]);

  const installLoader = useCallback(async (mcVersion: string, loaderType: LoaderType, loaderId: string) => {
    try {
      const instance = await api.versions.installLoader(mcVersion, loaderType, loaderId);
      await refreshInstances();
      addToast({ type: 'success', title: '加载器安装完成', message: `${instance.name} 已就绪。` });
      return instance;
    } catch (error) {
      addToast({ type: 'error', title: '加载器安装失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, refreshInstances]);

  const installMod = useCallback(async (projectId: string, instanceId: string, versionId?: string | null) => {
    try {
      const result = await api.modrinth.installMod(projectId, instanceId, versionId ?? null) as { installed?: unknown[] };
      const count = result?.installed?.length || 1;
      addToast({ type: 'success', title: '模组已安装', message: count > 1 ? `已安装主模组及 ${count - 1} 个必需前置。` : '文件已保存到游戏的 mods 文件夹。' });
      setModsRevision((v) => v + 1);
    } catch (error) {
      addToast({ type: 'error', title: '模组安装失败', message: formatError(error) });
      throw error;
    }
  }, [addToast]);

  const installModpack = useCallback(async (projectId: string, versionId?: string | null) => {
    try {
      const instance = await api.modrinth.installModpack(projectId, versionId ?? null);
      await refreshInstances();
      addToast({ type: 'success', title: '整合包安装完成', message: `${instance.name} 已创建，可以开始游戏了。` });
      return instance;
    } catch (error) {
      addToast({ type: 'error', title: '整合包安装失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, refreshInstances]);

  const importLocalModpack = useCallback(async () => {
    try {
      const instance = await api.modrinth.importLocalModpack();
      if (!instance) return null;
      await refreshInstances();
      addToast({ type: 'success', title: '整合包导入完成', message: `${instance.name} 已创建，可以开始游戏了。` });
      return instance;
    } catch (error) {
      addToast({ type: 'error', title: '导入整合包失败', message: formatError(error) });
      throw error;
    }
  }, [addToast, refreshInstances]);

  const dismissTask = useCallback(async (id: string) => {
    setTasks((prev) => prev.filter((t) => t.id !== id));
    try { await api.tasks.dismiss(id); } catch { /* ignore */ }
  }, []);

  const activeAccount = useMemo(
    () => accounts.find((a) => a.id === activeAccountId) || null,
    [accounts, activeAccountId],
  );
  const activeInstance = useMemo(
    () => instances.find((i) => i.id === activeId) || null,
    [instances, activeId],
  );

  const value = useMemo<AppContextValue>(() => ({
    ready,
    bootError,
    retryBoot: () => { void bootstrap(); },
    info,
    config,
    accounts,
    activeAccountId,
    activeAccount,
    instances,
    activeId,
    activeInstance,
    tasks,
    game,
    logs,
    catalog,
    catalogLoading,
    catalogError,
    modsRevision,
    page,
    setPage,
    accountOpen,
    setAccountOpen,
    instanceOpen,
    setInstanceOpen,
    logsOpen,
    setLogsOpen,
    skinAccountId,
    setSkinAccountId,
    homePage,
    updateHomePage,
    toasts,
    addToast,
    dismissToast,
    updateConfig,
    refreshCatalog,
    refreshInstances,
    refreshAccounts,
    selectInstance,
    launch,
    stopGame,
    installVersion,
    installLoader,
    installMod,
    installModpack,
    importLocalModpack,
    dismissTask,
    launchingId,
  }), [
    ready, bootError, bootstrap, info, config, accounts, activeAccountId, activeAccount,
    instances, activeId, activeInstance, tasks, game, logs, catalog, catalogLoading,
    catalogError, modsRevision, page, accountOpen, instanceOpen, logsOpen, skinAccountId, homePage, toasts,
    addToast, dismissToast, updateConfig, refreshCatalog, refreshInstances, refreshAccounts,
    selectInstance, launch, stopGame, installVersion, installLoader, installMod, installModpack,
    importLocalModpack, dismissTask, launchingId, updateHomePage,
  ]);

  return <AppContext.Provider value={value}>{children}</AppContext.Provider>;
}
