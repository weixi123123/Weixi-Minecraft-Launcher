'use strict';

const path = require('node:path');
const fs = require('node:fs');
const fsp = require('node:fs/promises');
const os = require('node:os');
const {
  app,
  BrowserWindow,
  ipcMain,
  dialog,
  shell,
  safeStorage,
  session,
  nativeTheme,
  clipboard,
  net,
} = require('electron');
const { ConfigStore } = require('./lib/config.cjs');
const { SecretVault, AuthService } = require('./lib/auth.cjs');
const { TaskManager } = require('./lib/tasks.cjs');
const { JavaManager } = require('./lib/java.cjs');
const { MinecraftManager } = require('./lib/minecraft.cjs');
const { ModrinthService } = require('./lib/modrinth.cjs');
const { HomePageStore, assetFromBuffer } = require('./lib/home.cjs');
const { AIService } = require('./lib/ai.cjs');
const { UpdateService } = require('./lib/updater.cjs');
const PACKAGE_META = require('../package.json');
const { APP_NAME, DISPLAY_NAME, APP_VERSION, cleanError, isHttpUrl, ensureDir, safeJoin, totalMemoryMb, parsePngHeader } = require('./lib/util.cjs');

// Isolated user data makes automated smoke tests deterministic and never
// touches a real installation's accounts.
if (process.env.STARISLE_USER_DATA) {
  app.setPath('userData', path.resolve(process.env.STARISLE_USER_DATA));
}
app.setName(APP_NAME);
app.setAppUserModelId('com.starisle.launcher');

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
}

let mainWindow = null;
let configStore = null;
let vault = null;
let homePageStore = null;
let aiService = null;
let authService = null;
let updateService = null;
let taskManager = null;
let runtime = null;
let isQuitting = false;

const EVENT_CHANNELS = [
  'task:update', 'game:state', 'game:log', 'auth:msUpdate', 'accounts:changed',
  'mods:changed', 'instances:changed', 'runtime:changed', 'toast', 'window:maximized',
];

function send(channel, payload) {
  if (!mainWindow || mainWindow.isDestroyed()) return;
  try { mainWindow.webContents.send(channel, payload); } catch { /* window closing */ }
}

function createRuntime(gameDir) {
  const java = new JavaManager({ configStore, gameDir });
  const minecraft = new MinecraftManager({
    configStore,
    gameDir,
    javaManager: java,
    taskManager,
    authService,
    emit: send,
  });
  const modrinth = new ModrinthService({ configStore, minecraft, tasks: taskManager, emit: send });
  return { gameDir, java, minecraft, modrinth };
}

function handle(channel, fn) {
  ipcMain.handle(channel, async (event, ...args) => {
    try {
      return { ok: true, data: await fn(event, ...args) };
    } catch (error) {
      return { ok: false, error: cleanError(error) };
    }
  });
}

function requireRuntime() {
  if (!runtime) throw new Error('启动器服务尚未就绪');
  return runtime;
}

function anyRunningTask() {
  return taskManager?.list().some((t) => t.status === 'running');
}

async function openDialogOptions(options) {
  const parent = BrowserWindow.getFocusedWindow() || mainWindow;
  return dialog.showOpenDialog(parent, options);
}

function registerIpc() {
  handle('app:info', async () => ({
    name: DISPLAY_NAME,
    version: APP_VERSION,
    platform: process.platform,
    arch: process.arch,
    totalMemoryMb: totalMemoryMb(),
    configDir: app.getPath('userData'),
    electron: process.versions.electron,
    chrome: process.versions.chrome,
    node: process.versions.node,
    gameDir: requireRuntime().gameDir,
  }));

  handle('app:openExternal', async (_event, url) => {
    if (!isHttpUrl(url)) throw new Error('只能打开 http 或 https 链接');
    await shell.openExternal(url);
    return true;
  });

  handle('app:copyText', async (_event, text) => {
    clipboard.writeText(String(text ?? '').slice(0, 2000));
    return true;
  });

  handle('app:openFolder', async (_event, kind, id) => {
    const rt = requireRuntime();
    let target;
    if (kind === 'game') target = rt.gameDir;
    else if (kind === 'logs') target = path.join(rt.gameDir, 'logs');
    else if (kind === 'runtime') target = path.join(rt.gameDir, 'runtimes');
    else if (kind === 'instance') {
      if (!id) throw new Error('缺少游戏 ID');
      target = safeJoin(rt.minecraft.versionsDir, String(id));
    } else if (kind === 'instanceMods') {
      if (!id) throw new Error('缺少游戏 ID');
      target = safeJoin(rt.minecraft.versionsDir, String(id), 'mods');
    } else throw new Error('未知的文件夹位置');
    await ensureDir(target);
    const error = await shell.openPath(target);
    if (error) throw new Error(`无法打开文件夹：${error}`);
    return true;
  });

  handle('window:minimize', async () => { mainWindow?.minimize(); });
  handle('window:maximize', async () => {
    if (!mainWindow) return false;
    if (mainWindow.isMaximized()) mainWindow.unmaximize();
    else mainWindow.maximize();
    return mainWindow.isMaximized();
  });
  handle('window:close', async () => { mainWindow?.close(); });

  handle('config:get', async () => configStore.get());
  handle('config:update', async (_event, patch) => {
    const rt = requireRuntime();
    const before = configStore.get();
    if (patch && typeof patch === 'object' && typeof patch.gameDir === 'string') {
      const nextDir = path.resolve(patch.gameDir.trim());
      if (nextDir.toLowerCase() !== path.resolve(before.gameDir).toLowerCase()) {
        if (rt.minecraft.running) throw new Error('游戏正在运行，不能更改游戏目录');
        if (anyRunningTask()) throw new Error('有下载或安装任务正在进行，请等待完成后再更改游戏目录');
        await ensureDir(nextDir);
        // Validate the rest of the patch before switching directories.
        const nextConfig = await configStore.update({ ...patch, gameDir: nextDir });
        nativeTheme.themeSource = nextConfig.theme === 'light' ? 'light' : 'dark';
        runtime = createRuntime(nextConfig.gameDir);
        send('runtime:changed', { gameDir: runtime.gameDir });
        send('instances:changed', {});
        return nextConfig;
      }
    }
    const updated = await configStore.update(patch);
    nativeTheme.themeSource = updated.theme === 'light' ? 'light' : 'dark';
    send('config:changed', updated);
    return updated;
  });

  // ---------- Customizable startup page ----------
  handle('home:get', async () => homePageStore.get());
  handle('home:update', async (_event, page) => homePageStore.update(page));
  handle('home:pickImage', async () => {
    const result = await openDialogOptions({
      title: '选择启动页图片（PNG / JPG / WebP / GIF / BMP，最大 6 MB）',
      properties: ['openFile'],
      filters: [{ name: '图片', extensions: ['png', 'jpg', 'jpeg', 'webp', 'gif', 'bmp'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    const buffer = await fsp.readFile(file);
    return assetFromBuffer(buffer, path.basename(file), 'image');
  });
  handle('home:pickAudio', async () => {
    const result = await openDialogOptions({
      title: '选择点击图片时播放的音频（MP3 / WAV / OGG / M4A / FLAC / AAC，最大 15 MB）',
      properties: ['openFile'],
      filters: [{ name: '音频', extensions: ['mp3', 'wav', 'ogg', 'm4a', 'flac', 'aac'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    const buffer = await fsp.readFile(file);
    return assetFromBuffer(buffer, path.basename(file), 'audio');
  });

  // ---------- AI companion (大肥鱼) ----------
  handle('ai:get', async () => aiService.getSnapshot());
  handle('ai:updateConfig', async (_event, patch) => aiService.updateConfig(patch));
  handle('ai:chat', async (_event, message) => aiService.chat(message));
  handle('ai:interact', async (_event, action) => aiService.interact(action));
  handle('ai:feed', async (_event, foodId) => aiService.feed(foodId));
  handle('ai:startWork', async (_event, jobId) => aiService.startWork(jobId));
  handle('ai:collectWork', async () => aiService.collectWork());
  handle('ai:clearMessages', async () => aiService.clearMessages());

  // ---------- GitHub Releases updater ----------
  handle('update:getInfo', async () => updateService.getInfo());
  handle('update:check', async () => updateService.check());
  handle('update:autoCheck', async () => updateService.autoCheck());
  handle('update:download', async () => updateService.downloadUpdate());
  handle('update:install', async () => {
    if (runtime?.minecraft?.running) throw new Error('游戏正在运行，更新会关闭启动器并中断游戏。请先退出游戏再安装更新。');
    if (anyRunningTask()) throw new Error('有下载或安装任务正在进行，请等任务结束后再安装更新。');
    return updateService.installDownloaded();
  });

  // ---------- Accounts ----------
  handle('accounts:list', async () => ({
    accounts: authService.publicAccounts(),
    activeAccountId: configStore.get().activeAccountId,
  }));
  handle('accounts:addOffline', async (_event, name) => {
    const result = await authService.addOffline(name, true);
    send('accounts:changed', { accounts: result.accounts, activeAccountId: result.account.id });
    return result;
  });
  handle('accounts:setActive', async (_event, id) => {
    const accounts = await authService.setActive(id);
    send('accounts:changed', { accounts, activeAccountId: id });
    return { accounts, activeAccountId: id };
  });
  handle('accounts:remove', async (_event, id) => {
    const accounts = await authService.remove(id);
    const activeAccountId = configStore.get().activeAccountId;
    send('accounts:changed', { accounts, activeAccountId });
    return { accounts, activeAccountId };
  });
  handle('accounts:startMicrosoft', async () => {
    // Always use the built-in Xbox public client. Any older Client ID saved in
    // a previous version's config must not override the out-of-box login.
    return authService.startMicrosoft('');
  });
  handle('accounts:cancelMicrosoft', async (_event, flowId) => {
    authService.cancelMicrosoft(flowId);
    return true;
  });
  handle('accounts:setOfflineSkin', async (_event, accountId, skin) => {
    const accounts = await authService.setOfflineSkin(String(accountId), skin);
    const activeAccountId = configStore.get().activeAccountId;
    send('accounts:changed', { accounts, activeAccountId });
    return { accounts, activeAccountId };
  });
  handle('accounts:clearOfflineSkin', async (_event, accountId) => {
    const accounts = await authService.clearOfflineSkin(String(accountId));
    const activeAccountId = configStore.get().activeAccountId;
    send('accounts:changed', { accounts, activeAccountId });
    return { accounts, activeAccountId };
  });

  // ---------- Versions & loaders ----------
  handle('versions:list', async () => requireRuntime().minecraft.listVersions());
  handle('versions:loaders', async (_event, mcVersion) => requireRuntime().minecraft.loaders(String(mcVersion)));
  handle('versions:install', async (_event, mcVersion) => requireRuntime().minecraft.installVanilla(String(mcVersion)));
  handle('versions:installLoader', async (_event, mcVersion, loaderType, loaderId) => {
    return requireRuntime().minecraft.installLoader(String(mcVersion), String(loaderType), String(loaderId));
  });

  // ---------- Instances ----------
  handle('instances:list', async () => requireRuntime().minecraft.getInstances());
  handle('instances:setActive', async (_event, id) => requireRuntime().minecraft.setActiveInstance(String(id)));
  handle('instances:update', async (_event, id, patch) => {
    if (!patch || typeof patch !== 'object') throw new Error('无效的游戏更新');
    return requireRuntime().minecraft.updateInstance(String(id), { name: patch.name });
  });
  handle('instances:remove', async (_event, id) => requireRuntime().minecraft.removeInstance(String(id)));

  // ---------- Java ----------
  handle('java:detect', async (_event, explicitPath) => {
    const rt = requireRuntime();
    if (explicitPath) return [await rt.java.testJava(String(explicitPath))];
    const found = [];
    const candidates = [];
    const managed = [];
    try {
      const dirs = await fsp.readdir(path.join(rt.gameDir, 'runtimes'), { withFileTypes: true });
      for (const dir of dirs) {
        if (dir.isDirectory() && dir.name.startsWith('java-')) managed.push(path.join(rt.gameDir, 'runtimes', dir.name, 'bin', 'java.exe'));
      }
    } catch { /* none yet */ }
    candidates.push(...managed);
    candidates.push(...(await rt.java.systemCandidates()));
    for (const candidate of candidates.slice(0, 30)) {
      try { found.push(await rt.java.describeJava(candidate)); } catch { /* skip broken entries */ }
      if (found.length >= 8) break;
    }
    return found;
  });

  // ---------- Launch & game ----------
  handle('launch:start', async (_event, instanceId) => requireRuntime().minecraft.launch(String(instanceId)));
  handle('game:info', async () => requireRuntime().minecraft.getGameInfo());
  handle('game:stop', async () => requireRuntime().minecraft.stopGame());

  // ---------- Tasks ----------
  handle('tasks:list', async () => taskManager.list());
  handle('tasks:dismiss', async (_event, id) => taskManager.dismiss(String(id)));

  // ---------- Modrinth / mods / modpacks ----------
  handle('modrinth:search', async (_event, options) => requireRuntime().modrinth.search(options || {}));
  handle('modrinth:project', async (_event, id) => requireRuntime().modrinth.getProject(String(id)));
  handle('modrinth:versions', async (_event, projectId, filters) => requireRuntime().modrinth.getVersions(String(projectId), filters || {}));
  handle('modrinth:installMod', async (_event, projectId, instanceId, versionId) => {
    return requireRuntime().modrinth.installMod(String(projectId), String(instanceId), versionId ? String(versionId) : null);
  });
  handle('modrinth:modpackVersions', async (_event, projectId) => requireRuntime().modrinth.getModpackVersions(String(projectId)));
  handle('modrinth:installModpack', async (_event, projectId, versionId) => {
    return requireRuntime().modrinth.installModpack(String(projectId), versionId ? String(versionId) : null);
  });
  handle('mods:list', async (_event, instanceId) => requireRuntime().modrinth.listMods(String(instanceId)));
  handle('mods:toggle', async (_event, instanceId, filename) => requireRuntime().modrinth.toggleMod(String(instanceId), String(filename)));
  handle('mods:remove', async (_event, instanceId, filename) => requireRuntime().modrinth.removeMod(String(instanceId), String(filename)));

  // ---------- Native dialogs ----------
  handle('dialog:pickDirectory', async () => {
    const result = await openDialogOptions({ title: '选择 Minecraft 游戏目录', properties: ['openDirectory', 'createDirectory'] });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('dialog:pickJava', async () => {
    const result = await openDialogOptions({
      title: '选择 javaw.exe 或 java.exe',
      properties: ['openFile'],
      filters: [{ name: 'Java 可执行文件', extensions: ['exe'] }, { name: '所有文件', extensions: ['*'] }],
    });
    return result.canceled ? null : result.filePaths[0];
  });
  handle('dialog:pickSkin', async () => {
    const result = await openDialogOptions({
      title: '选择 Minecraft 皮肤（64×64 或 64×32 PNG）',
      properties: ['openFile'],
      filters: [{ name: 'Minecraft 皮肤 PNG', extensions: ['png'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    const file = result.filePaths[0];
    const stat = await fsp.stat(file);
    if (stat.size > 1_800_000) throw new Error('皮肤文件过大，请使用 64×64 或 64×32 的 PNG 皮肤');
    const buffer = await fsp.readFile(file);
    const info = parsePngHeader(buffer);
    if (!info) throw new Error('这不是有效的 PNG 图片');
    if (info.width !== 64 || (info.height !== 64 && info.height !== 32)) {
      throw new Error('皮肤必须是 64×64（现代格式）或 64×32（旧版格式）的 PNG 文件');
    }
    return {
      fileName: path.basename(file),
      dataUrl: `data:image/png;base64,${buffer.toString('base64')}`,
      width: info.width,
      height: info.height,
      legacy: info.height === 32,
    };
  });
  handle('modpacks:importLocal', async () => {
    const result = await openDialogOptions({
      title: '选择 Modrinth 整合包',
      properties: ['openFile'],
      filters: [{ name: 'Modrinth 整合包', extensions: ['mrpack', 'zip'] }],
    });
    if (result.canceled || !result.filePaths[0]) return null;
    return requireRuntime().modrinth.installLocalModpack(result.filePaths[0]);
  });
}

async function createWindow() {
  const preload = path.join(__dirname, 'preload.cjs');
  const icon = path.join(__dirname, '..', 'build', 'icon.png');
  mainWindow = new BrowserWindow({
    width: 1380,
    height: 880,
    minWidth: 1100,
    minHeight: 710,
    show: false,
    frame: false,
    title: DISPLAY_NAME,
    backgroundColor: '#07111f',
    icon: fs.existsSync(icon) ? icon : undefined,
    webPreferences: {
      preload,
      contextIsolation: true,
      nodeIntegration: false,
      sandbox: true,
      spellcheck: false,
    },
  });
  mainWindow.setMenuBarVisibility(false);
  const devUrl = process.env.STARISLE_DEV_SERVER_URL || '';
  if (devUrl) {
    await mainWindow.loadURL(devUrl);
  } else {
    await mainWindow.loadFile(path.join(__dirname, '..', 'dist', 'index.html'));
  }
  mainWindow.once('ready-to-show', () => {
    if (!process.env.STARISLE_START_HIDDEN) mainWindow?.show();
  });
  mainWindow.on('maximize', () => send('window:maximized', true));
  mainWindow.on('unmaximize', () => send('window:maximized', false));
  mainWindow.on('closed', () => { mainWindow = null; });
  mainWindow.webContents.setWindowOpenHandler(({ url }) => {
    if (isHttpUrl(url)) shell.openExternal(url).catch(() => {});
    return { action: 'deny' };
  });
  mainWindow.webContents.on('will-navigate', (event, url) => {
    const allowed = devUrl ? url.startsWith(devUrl) : url.startsWith('file://');
    if (!allowed) {
      event.preventDefault();
      if (isHttpUrl(url)) shell.openExternal(url).catch(() => {});
    }
  });
}

if (gotLock) {
  app.on('second-instance', () => {
    if (mainWindow) {
      if (mainWindow.isMinimized()) mainWindow.restore();
      mainWindow.show();
      mainWindow.focus();
    }
  });

  app.whenReady().then(async () => {
    nativeTheme.themeSource = 'dark';
    session.defaultSession.setPermissionRequestHandler((_wc, _permission, callback) => callback(false));
    session.defaultSession.setPermissionCheckHandler(() => false);
    const configDir = app.getPath('userData');
    await ensureDir(configDir);
    configStore = new ConfigStore(path.join(configDir, 'config.json'));
    await configStore.load();
    homePageStore = new HomePageStore(path.join(configDir, 'home-page.json'));
    await homePageStore.load();
    nativeTheme.themeSource = configStore.get().theme === 'light' ? 'light' : 'dark';
    if (process.env.STARISLE_GAME_DIR) {
      await ensureDir(path.resolve(process.env.STARISLE_GAME_DIR));
      await configStore.update({ gameDir: path.resolve(process.env.STARISLE_GAME_DIR) });
    }
    vault = new SecretVault(path.join(configDir, 'credentials.json'), {
      available: () => safeStorage.isEncryptionAvailable(),
      encrypt: (text) => safeStorage.encryptString(text),
      decrypt: (buffer) => safeStorage.decryptString(buffer),
    });
    await vault.load();
    aiService = new AIService({ configDir, vault });
    await aiService.ensureLoaded();
    updateService = new UpdateService({
      currentVersion: app.getVersion(),
      repo: process.env.WCL_UPDATE_REPO || PACKAGE_META.weixiUpdate?.repo || '',
      manifestUrl: process.env.WCL_UPDATE_MANIFEST_URL || '',
      tempDir: process.env.WCL_UPDATE_TEMP_DIR || path.join(app.getPath('temp'), 'weixi-minecraft-launcher-updates'),
      getConfig: () => configStore.get(),
      onProgress: (progress) => send('update:progress', progress),
      openPath: (filePath) => shell.openPath(filePath),
      quit: () => { setTimeout(() => app.quit(), 900); },
      // Use Chromium's network stack so Windows/system proxy certificates work
      // (Node's bundled CA store does not include corporate roots).
      fetchImpl: (url, options) => net.fetch(url, options),
    });
    await ensureDir(configStore.get().gameDir);
    taskManager = new TaskManager(send);
    authService = new AuthService({ configStore, vault, emit: send });
    runtime = createRuntime(configStore.get().gameDir);
    registerIpc();
    await createWindow();
    if (process.env.STARISLE_DEVTOOLS === '1') mainWindow.webContents.openDevTools({ mode: 'detach' });
  }).catch((error) => {
    console.error(`Failed to start ${DISPLAY_NAME}:`, error);
    dialog.showErrorBox(`${DISPLAY_NAME} 启动失败`, cleanError(error));
    app.quit();
  });

  app.on('activate', () => {
    if (BrowserWindow.getAllWindows().length === 0 && configStore) createWindow().catch(() => {});
  });

  app.on('before-quit', () => {
    isQuitting = true;
    authService?.close();
    try { runtime?.minecraft?.stopGame(); } catch { /* ignore */ }
  });

  app.on('window-all-closed', () => {
    app.quit();
  });
}

process.on('uncaughtException', (error) => {
  console.error('Uncaught exception:', error);
  if (!isQuitting) {
    try { send('toast', { type: 'error', title: '启动器遇到问题', message: cleanError(error) }); } catch { /* ignore */ }
  }
});
process.on('unhandledRejection', (error) => {
  console.error('Unhandled rejection:', error);
});

// Keep these referenced for clarity when adding new events.
module.exports = { EVENT_CHANNELS };
