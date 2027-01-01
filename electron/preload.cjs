'use strict';

const { contextBridge, ipcRenderer } = require('electron');

async function call(channel, ...args) {
  const response = await ipcRenderer.invoke(channel, ...args);
  if (!response || typeof response !== 'object') throw new Error('启动器后台没有返回有效结果');
  if (!response.ok) throw new Error(response.error || '操作失败');
  return response.data;
}

const allowedEvents = new Set([
  'task:update', 'game:state', 'game:log', 'auth:msUpdate', 'accounts:changed',
  'mods:changed', 'instances:changed', 'runtime:changed', 'toast', 'window:maximized',
  'config:changed',
  'update:progress',
]);

function listen(channel, callback) {
  if (!allowedEvents.has(channel)) throw new Error('不支持的事件');
  const listener = (_event, payload) => callback(payload);
  ipcRenderer.on(channel, listener);
  return () => ipcRenderer.removeListener(channel, listener);
}

const api = {
  info: () => call('app:info'),
  openExternal: (url) => call('app:openExternal', url),
  copyText: (text) => call('app:copyText', text),
  openFolder: (kind, id) => call('app:openFolder', kind, id),
  window: {
    minimize: () => call('window:minimize'),
    maximize: () => call('window:maximize'),
    close: () => call('window:close'),
    onMaximized: (callback) => listen('window:maximized', callback),
  },
  config: {
    get: () => call('config:get'),
    update: (patch) => call('config:update', patch),
    onChanged: (callback) => listen('config:changed', callback),
  },
  home: {
    get: () => call('home:get'),
    update: (page) => call('home:update', page),
    pickImage: () => call('home:pickImage'),
    pickAudio: () => call('home:pickAudio'),
  },
  ai: {
    get: () => call('ai:get'),
    updateConfig: (patch) => call('ai:updateConfig', patch),
    chat: (message) => call('ai:chat', message),
    interact: (action) => call('ai:interact', action),
    feed: (foodId) => call('ai:feed', foodId),
    startWork: (jobId) => call('ai:startWork', jobId),
    collectWork: () => call('ai:collectWork'),
    clearMessages: () => call('ai:clearMessages'),
  },
  update: {
    getInfo: () => call('update:getInfo'),
    check: () => call('update:check'),
    autoCheck: () => call('update:autoCheck'),
    download: () => call('update:download'),
    install: () => call('update:install'),
    onProgress: (callback) => listen('update:progress', callback),
  },
  accounts: {
    list: () => call('accounts:list'),
    addOffline: (name) => call('accounts:addOffline', name),
    setActive: (id) => call('accounts:setActive', id),
    remove: (id) => call('accounts:remove', id),
    startMicrosoft: (clientId) => call('accounts:startMicrosoft', clientId),
    cancelMicrosoft: (flowId) => call('accounts:cancelMicrosoft', flowId),
    setOfflineSkin: (accountId, skin) => call('accounts:setOfflineSkin', accountId, skin),
    clearOfflineSkin: (accountId) => call('accounts:clearOfflineSkin', accountId),
    onMicrosoftUpdate: (callback) => listen('auth:msUpdate', callback),
    onChanged: (callback) => listen('accounts:changed', callback),
  },
  versions: {
    list: () => call('versions:list'),
    loaders: (mcVersion) => call('versions:loaders', mcVersion),
    install: (mcVersion) => call('versions:install', mcVersion),
    installLoader: (mcVersion, loaderType, loaderId) => call('versions:installLoader', mcVersion, loaderType, loaderId),
  },
  instances: {
    list: () => call('instances:list'),
    setActive: (id) => call('instances:setActive', id),
    update: (id, patch) => call('instances:update', id, patch),
    remove: (id) => call('instances:remove', id),
    onChanged: (callback) => listen('instances:changed', callback),
  },
  java: {
    detect: (explicitPath) => call('java:detect', explicitPath || null),
  },
  game: {
    launch: (instanceId) => call('launch:start', instanceId),
    info: () => call('game:info'),
    stop: () => call('game:stop'),
    onState: (callback) => listen('game:state', callback),
    onLog: (callback) => listen('game:log', callback),
  },
  tasks: {
    list: () => call('tasks:list'),
    dismiss: (id) => call('tasks:dismiss', id),
    onUpdate: (callback) => listen('task:update', callback),
  },
  modrinth: {
    search: (options) => call('modrinth:search', options),
    project: (id) => call('modrinth:project', id),
    versions: (projectId, filters) => call('modrinth:versions', projectId, filters || {}),
    installMod: (projectId, instanceId, versionId) => call('modrinth:installMod', projectId, instanceId, versionId || null),
    modpackVersions: (projectId) => call('modrinth:modpackVersions', projectId),
    installModpack: (projectId, versionId) => call('modrinth:installModpack', projectId, versionId || null),
    importLocalModpack: () => call('modpacks:importLocal'),
  },
  mods: {
    list: (instanceId) => call('mods:list', instanceId),
    toggle: (instanceId, filename) => call('mods:toggle', instanceId, filename),
    remove: (instanceId, filename) => call('mods:remove', instanceId, filename),
    onChanged: (callback) => listen('mods:changed', callback),
  },
  dialog: {
    pickDirectory: () => call('dialog:pickDirectory'),
    pickJava: () => call('dialog:pickJava'),
    pickSkin: () => call('dialog:pickSkin'),
  },
  events: {
    onRuntimeChanged: (callback) => listen('runtime:changed', callback),
    onToast: (callback) => listen('toast', callback),
  },
};

contextBridge.exposeInMainWorld('starisle', api);
