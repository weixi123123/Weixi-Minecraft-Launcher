export type Accent = 'sakura' | 'aqua' | 'violet' | 'sunset';
export type DownloadSource = 'auto' | 'official' | 'mirror';
export type ThemeMode = 'dark' | 'light';

export interface HomePageItem {
  id: string;
  title: string;
  image: string;
  clickImage?: string;
  audio?: string;
  clickImageName?: string;
  audioName?: string;
}

export interface HomePageData {
  items: HomePageItem[];
  background: { dataUrl: string; name: string } | null;
}

export interface HomePickedAsset {
  dataUrl: string;
  name: string;
  mime: string;
  size: number;
}

export interface AIWarmth {
  min: number;
  max: number;
  level: number;
  label: string;
  description: string;
}

export interface AIState {
  affection: number;
  fullness: number;
  mood: number;
  energy: number;
  coins: number;
  pets: number;
  jobsDone: number;
  cooldowns: { playUntil: number; restUntil: number };
  work: AIWork | null;
  lastUpdated: number;
  warmth: AIWarmth;
}

export interface AIWork {
  jobId: string;
  jobName: string;
  emoji?: string;
  load?: number;
  startedAt: number;
  endsAt: number;
  durationSec?: number;
  energyCost: number;
  coins: number;
}

export interface AIFood {
  id: string;
  name: string;
  emoji: string;
  price: number;
  fullness: number;
  mood: number;
  affection: number;
  desc: string;
}

export interface AIJob {
  id: string;
  name: string;
  emoji: string;
  load: number;
  durationSec: number;
  energyCost: number;
  coins: number;
  desc: string;
}

export interface AIMessage {
  id: string;
  role: 'user' | 'assistant';
  content: string;
  at: number;
  provider?: string;
  kind?: string;
  action?: string;
  foodId?: string;
  foodName?: string;
  jobId?: string;
  emoji?: string;
}

export interface AIConfig {
  name: string;
  persona: string;
  greeting: string;
  provider: 'local' | 'openai';
  baseUrl: string;
  model: string;
  temperature: number;
  maxTokens: number;
}

export interface AISnapshot {
  config: AIConfig;
  state: AIState;
  hasApiKey: boolean;
  messages: AIMessage[];
  catalog: { foods: AIFood[]; jobs: AIJob[] };
}

export interface AIChatResult extends AISnapshot {
  reply: string;
  provider: string;
  usedFallback: boolean;
  notice: string;
}

export interface AIInteractResult extends AISnapshot {
  reply: string;
  provider: string;
  usedFallback: boolean;
  notice: string;
  actionLabel: string;
}

export interface AIFeedResult extends AIInteractResult {
  food: AIFood;
}

export interface AIWorkResult extends AISnapshot {
  reply: string;
  provider: string;
  usedFallback: boolean;
  notice: string;
  actionLabel: string;
}

export interface AICollectResult extends AIWorkResult {
  reward: { coins: number; jobName: string; emoji?: string; load?: number };
}

export type AIAction = 'pet' | 'play' | 'rest';

export interface UpdateInstallerInfo {
  file: string;
  url: string;
  size: number;
  sha256: string;
}

export interface UpdateManifest {
  schema: number;
  version: string;
  tag: string;
  releasedAt: string;
  notes: string;
  releaseUrl: string;
  minVersion: string;
  installer: UpdateInstallerInfo;
}

export type UpdateState =
  | {
      status: 'available' | 'up-to-date';
      currentVersion: string;
      repo: string;
      checkedAt: string;
      latest: UpdateManifest;
    }
  | {
      status: 'error' | 'idle';
      currentVersion: string;
      repo?: string;
      checkedAt?: string | null;
      error?: string;
      code?: string;
      skipped?: boolean;
    };

export interface UpdateInfo {
  currentVersion: string;
  repo: string;
  autoCheck: boolean;
  state: UpdateState | null;
  downloaded: { version: string; size: number; filePath: string; ready: boolean } | null;
}

export interface UpdateProgress {
  phase: 'probing' | 'downloading' | 'verifying' | 'ready' | 'installing';
  version?: string;
  received?: number;
  total?: number;
  percent?: number | null;
  speedBps?: number;
}

export interface Account {
  id: string;
  type: 'offline' | 'microsoft';
  name: string;
  uuid: string;
  createdAt: number;
  lastLoginAt?: number;
  authMode?: 'live' | 'entra' | string;
  skin?: {
    dataUrl: string;
    model: 'wide' | 'slim';
    legacy?: boolean;
    fileName?: string;
    updatedAt?: number;
  };
  skins?: { id: string; state?: string; url?: string; variant?: string }[];
  capes?: { id: string; url?: string; alias?: string }[];
}

export interface Config {
  schema: number;
  gameDir: string;
  javaMode: 'auto' | 'manual';
  javaPath: string;
  minMemoryMb: number;
  maxMemoryMb: number;
  width: number;
  height: number;
  fullscreen: boolean;
  jvmArgs: string;
  gameArgs: string;
  autoDownloadJava: boolean;
  downloadConcurrency: number;
  downloadSource: DownloadSource;
  accent: Accent;
  theme: ThemeMode;
  reduceMotion: boolean;
  showSnapshots: boolean;
  homeShowHero: boolean;
  homeShowGames: boolean;
  homeShowExplore: boolean;
  homeShowCustom: boolean;
  autoUpdateCheck: boolean;
  activeAccountId: string | null;
  accounts: Account[];
}

export interface AppInfo {
  name: string;
  version: string;
  platform: string;
  arch: string;
  totalMemoryMb: number;
  configDir: string;
  electron: string;
  chrome: string;
  node: string;
  gameDir: string;
}

export type LoaderType = 'vanilla' | 'fabric' | 'forge' | 'neoforge' | 'quilt';

export interface InstanceRecord {
  id: string;
  name: string;
  mcVersion: string;
  loader: LoaderType;
  loaderVersion: string | null;
  versionId: string;
  createdAt: number;
  lastPlayedAt: number | null;
  playCount: number;
  totalPlayMs: number;
  source: 'manual' | 'modpack';
  icon?: string | null;
  modpackName?: string;
  modpackVersion?: string;
  summary?: string;
}

export interface InstancesData {
  activeId: string | null;
  instances: InstanceRecord[];
}

export interface VersionSummary {
  id: string;
  type: 'release' | 'snapshot' | 'old_beta' | 'old_alpha' | string;
  releaseTime: string;
  time: string;
}

export interface VersionsCatalog {
  latest: { release: string; snapshot: string };
  versions: VersionSummary[];
  instances: InstanceRecord[];
}

export interface LoaderOption {
  id: string;
  version: string;
  label: string;
  stable: boolean;
  installerPath?: string;
}

export interface LoaderGroup {
  items: LoaderOption[];
  error: string | null;
}

export interface LoadersResponse {
  fabric: LoaderGroup;
  quilt: LoaderGroup;
  forge: LoaderGroup;
  neoforge: LoaderGroup;
}

export interface TaskRecord {
  id: string;
  type: string;
  title: string;
  subtitle: string;
  progress: number | null;
  status: 'running' | 'done' | 'error';
  detail?: string;
  error?: string | null;
  createdAt: number;
  updatedAt: number;
}

export type GameStatus = 'idle' | 'launching' | 'running' | 'exited' | 'error';

export interface GameState {
  status: GameStatus;
  instanceId?: string | null;
  instanceName?: string;
  pid?: number | null;
  startedAt?: number;
  code?: number | null;
  signal?: string | null;
  normal?: boolean;
  stoppedByUser?: boolean;
  durationMs?: number;
  message?: string;
  error?: string;
  progress?: number;
}

export interface GameLog {
  time: number;
  stream: 'stdout' | 'stderr';
  text: string;
}

export interface SearchHit {
  id: string;
  slug: string;
  title: string;
  description: string;
  author: string;
  iconUrl: string | null;
  downloads: number;
  follows: number;
  categories: string[];
  versions: string[];
  projectType: string;
  datePublished: string | null;
  latestVersion: string | null;
  gallery: string[];
}

export interface SearchResponse {
  hits: SearchHit[];
  offset: number;
  limit: number;
  totalHits: number;
}

export interface GalleryImage {
  url: string;
  featured: boolean;
  title: string;
  description: string;
}

export interface ProjectDetail {
  id: string;
  slug: string;
  title: string;
  description: string;
  body: string;
  iconUrl: string | null;
  categories: string[];
  downloads: number;
  follows: number;
  projectType: string;
  sourceUrl: string | null;
  issuesUrl: string | null;
  wikiUrl: string | null;
  discordUrl: string | null;
  gameVersions: string[];
  loaders: string[];
  published: string | null;
  updated: string | null;
  gallery: GalleryImage[];
  license: { id: string; name: string; url: string | null } | null;
}

export interface ModFile {
  filename: string;
  url: string;
  primary: boolean;
  size: number;
  hashes: { sha1?: string; sha512?: string };
}

export interface ModDependency {
  versionId: string | null;
  projectId: string | null;
  dependencyType: 'required' | 'optional' | 'incompatible' | 'embedded' | string;
}

export interface ModVersion {
  id: string;
  projectId: string;
  name: string;
  versionNumber: string;
  versionType: 'release' | 'beta' | 'alpha' | string;
  datePublished: string | null;
  downloads: number;
  gameVersions: string[];
  loaders: string[];
  files: ModFile[];
  dependencies: ModDependency[];
}

export interface ModFileEntry {
  filename: string;
  baseFilename: string;
  name: string;
  projectId: string | null;
  versionId: string | null;
  versionNumber: string | null;
  enabled: boolean;
  size: number;
  modifiedAt: number;
}

export interface MicrosoftFlow {
  flowId: string;
  status: 'pending' | 'success' | 'error' | 'expired' | 'cancelled';
  mode?: 'live' | 'entra' | string;
  userCode?: string;
  verificationUri?: string;
  expiresIn?: number;
  message?: string;
  error?: string;
  account?: Account;
}

export interface JavaInfo {
  path: string;
  version: string;
  major: number;
  vendor: string;
}

export interface ToastMessage {
  id: string;
  type: 'success' | 'error' | 'info';
  title: string;
  message?: string;
}

export interface StarisleApi {
  info(): Promise<AppInfo>;
  openExternal(url: string): Promise<boolean>;
  copyText(text: string): Promise<boolean>;
  openFolder(kind: string, id?: string): Promise<boolean>;
  window: {
    minimize(): Promise<void>;
    maximize(): Promise<boolean>;
    close(): Promise<void>;
    onMaximized(cb: (maximized: boolean) => void): () => void;
  };
  config: {
    get(): Promise<Config>;
    update(patch: Partial<Config>): Promise<Config>;
    onChanged(cb: (config: Config) => void): () => void;
  };
  home: {
    get(): Promise<HomePageData>;
    update(page: HomePageData): Promise<HomePageData>;
    pickImage(): Promise<HomePickedAsset | null>;
    pickAudio(): Promise<HomePickedAsset | null>;
  };
  ai: {
    get(): Promise<AISnapshot>;
    updateConfig(patch: Partial<AIConfig> & { apiKey?: string; clearApiKey?: boolean }): Promise<AISnapshot>;
    chat(message: string): Promise<AIChatResult>;
    interact(action: AIAction): Promise<AIInteractResult>;
    feed(foodId: string): Promise<AIFeedResult>;
    startWork(jobId: string): Promise<AIWorkResult>;
    collectWork(): Promise<AICollectResult>;
    clearMessages(): Promise<AISnapshot>;
  };
  update: {
    getInfo(): Promise<UpdateInfo>;
    check(): Promise<UpdateState>;
    autoCheck(): Promise<UpdateState>;
    download(): Promise<{ filePath: string; version: string; size: number; sha256: string }>;
    install(): Promise<{ started: boolean; version: string }>;
    onProgress(callback: (progress: UpdateProgress) => void): () => void;
  };
  accounts: {
    list(): Promise<{ accounts: Account[]; activeAccountId: string | null }>;
    addOffline(name: string): Promise<{ account: Account; accounts: Account[] }>;
    setActive(id: string): Promise<{ accounts: Account[]; activeAccountId: string | null }>;
    remove(id: string): Promise<{ accounts: Account[]; activeAccountId: string | null }>;
    startMicrosoft(clientId: string): Promise<MicrosoftFlow>;
    cancelMicrosoft(flowId: string): Promise<boolean>;
    setOfflineSkin(accountId: string, skin: { dataUrl: string; model: 'wide' | 'slim'; fileName?: string }): Promise<{ accounts: Account[]; activeAccountId: string | null }>;
    clearOfflineSkin(accountId: string): Promise<{ accounts: Account[]; activeAccountId: string | null }>;
    onMicrosoftUpdate(cb: (flow: MicrosoftFlow) => void): () => void;
    onChanged(cb: (data: { accounts: Account[]; activeAccountId: string | null }) => void): () => void;
  };
  versions: {
    list(): Promise<VersionsCatalog>;
    loaders(mcVersion: string): Promise<LoadersResponse>;
    install(mcVersion: string): Promise<InstanceRecord>;
    installLoader(mcVersion: string, loaderType: LoaderType, loaderId: string): Promise<InstanceRecord>;
  };
  instances: {
    list(): Promise<InstancesData>;
    setActive(id: string): Promise<InstanceRecord>;
    update(id: string, patch: { name: string }): Promise<InstanceRecord>;
    remove(id: string): Promise<InstanceRecord>;
    onChanged(cb: (data: { activeId?: string }) => void): () => void;
  };
  java: {
    detect(explicitPath?: string): Promise<JavaInfo[]>;
  };
  game: {
    launch(instanceId: string): Promise<{ pid: number | null; instanceId: string }>;
    info(): Promise<{ state: GameState; logs: GameLog[]; running: boolean }>;
    stop(): Promise<boolean>;
    onState(cb: (state: GameState) => void): () => void;
    onLog(cb: (log: GameLog) => void): () => void;
  };
  tasks: {
    list(): Promise<TaskRecord[]>;
    dismiss(id: string): Promise<boolean>;
    onUpdate(cb: (task: TaskRecord) => void): () => void;
  };
  modrinth: {
    search(options: {
      projectType?: 'mod' | 'modpack';
      query?: string;
      gameVersion?: string;
      loader?: string;
      sort?: string;
      limit?: number;
      offset?: number;
    }): Promise<SearchResponse>;
    project(id: string): Promise<ProjectDetail>;
    versions(projectId: string, filters?: { gameVersion?: string; loader?: string }): Promise<ModVersion[]>;
    installMod(projectId: string, instanceId: string, versionId?: string | null): Promise<unknown>;
    modpackVersions(projectId: string): Promise<ModVersion[]>;
    installModpack(projectId: string, versionId?: string | null): Promise<InstanceRecord>;
    importLocalModpack(): Promise<InstanceRecord | null>;
  };
  mods: {
    list(instanceId: string): Promise<ModFileEntry[]>;
    toggle(instanceId: string, filename: string): Promise<ModFileEntry[]>;
    remove(instanceId: string, filename: string): Promise<ModFileEntry[]>;
    onChanged(cb: (data: { instanceId: string }) => void): () => void;
  };
  dialog: {
    pickDirectory(): Promise<string | null>;
    pickJava(): Promise<string | null>;
    pickSkin(): Promise<{ fileName: string; dataUrl: string; width: number; height: number; legacy: boolean } | null>;
  };
  events: {
    onRuntimeChanged(cb: (data: { gameDir: string }) => void): () => void;
    onToast(cb: (toast: { type: 'success' | 'error' | 'info'; title: string; message?: string }) => void): () => void;
  };
}

declare global {
  interface Window {
    starisle: StarisleApi;
  }
}
