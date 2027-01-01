'use strict';

const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const { readJson, writeJsonAtomic, ensureDir, offlineNameValid, offlineUuid, cleanError, parsePngHeader } = require('./util.cjs');

const MS_SCOPE = 'XboxLive.signin offline_access';
const MS_DEVICE_CODE_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/devicecode';
const MS_TOKEN_URL = 'https://login.microsoftonline.com/consumers/oauth2/v2.0/token';
// Built-in Xbox Live public client (the mobile Xbox app). It is a public OAuth
// client with the "mobile" flag required by Microsoft's device-code page, and
// its Live Connect tokens can be exchanged for Xbox Live → Minecraft tokens.
// Do NOT use Minecraft's legacy 00000000402b5328 here: Microsoft's modern
// device-code page rejects it with AADSTS70002 ("must be marked as mobile").
const LIVE_CLIENT_ID = '000000004C12AE6F';
const LIVE_SCOPE = 'service::user.auth.xboxlive.com::MBI_SSL';
const LIVE_DEVICE_CODE_URL = 'https://login.live.com/oauth20_connect.srf';
const LIVE_TOKEN_URL = 'https://login.live.com/oauth20_token.srf';
const XBL_URL = 'https://user.auth.xboxlive.com/user/authenticate';
const XSTS_URL = 'https://xsts.auth.xboxlive.com/xsts/authorize';
const MC_LOGIN_URL = 'https://api.minecraftservices.com/authentication/login_with_xbox';
const MC_ENTITLEMENT_URL = 'https://api.minecraftservices.com/entitlements/mcstore';
const MC_PROFILE_URL = 'https://api.minecraftservices.com/minecraft/profile';

const XERR_MESSAGES = {
  2148916233: '这个微软账户还没有 Xbox 档案。请先访问 xbox.com 登录并创建档案，再回来重试。',
  2148916235: '当前账户所在地区暂不支持 Xbox Live。',
  2148916236: '这个账户需要先完成成人身份验证。',
  2148916237: '这个账户需要先完成成人身份验证。',
  2148916238: '这是未成年账户，需要由家长将其加入微软家庭组后再登录。',
};

class AuthError extends Error {}

/** Stores tokens encrypted when Electron safeStorage is available. */
class SecretVault {
  constructor(file, cipher) {
    this.file = file;
    this.cipher = cipher || null;
    this.data = {};
    this.chain = Promise.resolve();
  }

  async load() {
    const disk = await readJson(this.file, {});
    this.data = disk && typeof disk === 'object' ? disk : {};
    return this;
  }

  _encode(value) {
    const text = JSON.stringify(value);
    if (this.cipher && this.cipher.available()) {
      return 'enc:' + this.cipher.encrypt(text).toString('base64');
    }
    return 'plain:' + Buffer.from(text, 'utf8').toString('base64');
  }

  _decode(raw) {
    if (typeof raw !== 'string') throw new AuthError('凭据文件格式无效');
    if (raw.startsWith('enc:')) {
      if (!this.cipher || !this.cipher.available()) throw new AuthError('系统凭据服务暂不可用，请重新登录');
      return JSON.parse(this.cipher.decrypt(Buffer.from(raw.slice(4), 'base64')).toString('utf8'));
    }
    if (raw.startsWith('plain:')) return JSON.parse(Buffer.from(raw.slice(6), 'base64').toString('utf8'));
    throw new AuthError('凭据文件格式无效');
  }

  get(key) {
    const raw = this.data[key];
    if (!raw) return null;
    try {
      return this._decode(raw);
    } catch {
      return null;
    }
  }

  async set(key, value) {
    this.data[key] = this._encode(value);
    await this.save();
  }

  async delete(key) {
    if (!(key in this.data)) return;
    delete this.data[key];
    await this.save();
  }

  save() {
    this.chain = this.chain.then(async () => {
      await ensureDir(path.dirname(this.file));
      await writeJsonAtomic(this.file, this.data);
    });
    return this.chain;
  }
}

class AuthService {
  constructor({ configStore, vault, emit, fetchImpl, endpoints }) {
    this.configStore = configStore;
    this.vault = vault;
    this.emit = emit || (() => {});
    this.fetchImpl = fetchImpl || fetch;
    this.endpoints = endpoints || {};
    this.flows = new Map();
  }

  publicAccounts() {
    return this.configStore.get().accounts.map((a) => ({ ...a }));
  }

  activeAccount() {
    const c = this.configStore.get();
    return c.accounts.find((a) => a.id === c.activeAccountId) || null;
  }

  async _setAccounts(accounts, activeAccountId) {
    let chosen = activeAccountId;
    if (chosen !== null && !accounts.some((a) => a.id === chosen)) chosen = accounts[0]?.id || null;
    if (chosen == null && accounts.length) chosen = accounts[0].id;
    await this.configStore.mutate((draft) => {
      draft.accounts = accounts;
      draft.activeAccountId = chosen;
    });
    return this.publicAccounts();
  }

  async addOffline(name, makeActive = true) {
    const trimmed = String(name || '').trim();
    if (!offlineNameValid(trimmed)) {
      throw new AuthError('离线用户名需为 3–16 位字母、数字或下划线');
    }
    const uuid = offlineUuid(trimmed);
    const cfg = this.configStore.get();
    const existing = cfg.accounts.find((a) => a.type === 'offline' && a.name.toLowerCase() === trimmed.toLowerCase());
    if (existing) {
      if (makeActive) await this.setActive(existing.id);
      return { account: existing, accounts: this.publicAccounts() };
    }
    const account = {
      id: `offline-${crypto.randomUUID()}`,
      type: 'offline',
      name: trimmed,
      uuid,
      createdAt: Date.now(),
    };
    await this._setAccounts([...cfg.accounts, account], makeActive ? account.id : cfg.activeAccountId);
    return { account, accounts: this.publicAccounts() };
  }

  async setActive(id) {
    const cfg = this.configStore.get();
    if (!cfg.accounts.some((a) => a.id === id)) throw new AuthError('账户不存在');
    await this.configStore.mutate((draft) => { draft.activeAccountId = id; });
    return this.publicAccounts();
  }

  async remove(id) {
    const cfg = this.configStore.get();
    const accounts = cfg.accounts.filter((a) => a.id !== id);
    if (accounts.length === cfg.accounts.length) throw new AuthError('账户不存在');
    await this._setAccounts(accounts, cfg.activeAccountId === id ? null : cfg.activeAccountId);
    await this.vault.delete(id);
    return this.publicAccounts();
  }

  /** Save a locally chosen PNG skin on an offline account (launcher avatar). */
  async setOfflineSkin(accountId, skin) {
    if (!skin || typeof skin.dataUrl !== 'string' || !skin.dataUrl.startsWith('data:image/png;base64,')) {
      throw new AuthError('请选择有效的 PNG 皮肤文件');
    }
    if (skin.dataUrl.length > 2_500_000) throw new AuthError('皮肤文件过大，请使用 64×64 的 PNG 皮肤');
    let buffer;
    try { buffer = Buffer.from(skin.dataUrl.slice('data:image/png;base64,'.length), 'base64'); }
    catch { throw new AuthError('皮肤文件不是有效的 PNG'); }
    const info = parsePngHeader(buffer);
    if (!info || info.width !== 64 || (info.height !== 64 && info.height !== 32)) {
      throw new AuthError('皮肤必须是 64×64（现代格式）或 64×32（旧版格式）的 PNG 文件');
    }
    const model = skin.model === 'slim' ? 'slim' : 'wide';
    const fileName = String(skin.fileName || 'skin.png').replace(/[\\/:*?"<>|]/g, '_').slice(0, 120);
    const normalizedUrl = `data:image/png;base64,${buffer.toString('base64')}`;
    const cfg = this.configStore.get();
    const target = cfg.accounts.find((a) => a.id === accountId);
    if (!target) throw new AuthError('账户不存在');
    if (target.type !== 'offline') throw new AuthError('只有离线账户可以使用本地皮肤');
    await this.configStore.mutate((draft) => {
      const account = draft.accounts.find((a) => a.id === accountId);
      if (!account) throw new AuthError('账户不存在');
      account.skin = { dataUrl: normalizedUrl, model, legacy: info.height === 32, fileName, updatedAt: Date.now() };
    });
    return this.publicAccounts();
  }

  async clearOfflineSkin(accountId) {
    const cfg = this.configStore.get();
    if (!cfg.accounts.some((a) => a.id === accountId)) throw new AuthError('账户不存在');
    await this.configStore.mutate((draft) => {
      const account = draft.accounts.find((a) => a.id === accountId);
      if (account) delete account.skin;
    });
    return this.publicAccounts();
  }

  async _readJsonResponse(response) {
    let data = null;
    try { data = await response.json(); } catch { data = null; }
    return data;
  }

  async _postJson(url, body, headers = {}) {
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json', ...headers },
        body: JSON.stringify(body),
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      throw new AuthError(`无法连接到微软登录服务：${cleanError(error)}`);
    }
    const data = await this._readJsonResponse(response);
    if (!response.ok) {
      const err = new AuthError((data && (data.errorMessage || data.message || data.error)) || `登录服务返回 HTTP ${response.status}`);
      err.status = response.status;
      err.data = data;
      throw err;
    }
    return data || {};
  }

  async _postForm(url, params) {
    let response;
    try {
      response = await this.fetchImpl(url, {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded', Accept: 'application/json' },
        body: new URLSearchParams(params).toString(),
        signal: AbortSignal.timeout(30000),
      });
    } catch (error) {
      throw new AuthError(`无法连接到微软登录服务：${cleanError(error)}`);
    }
    const data = await this._readJsonResponse(response);
    if (!response.ok) {
      const err = new AuthError((data && (data.error_description || data.error)) || `登录服务返回 HTTP ${response.status}`);
      err.oauthError = data?.error;
      err.status = response.status;
      throw err;
    }
    return data || {};
  }

  /**
   * Start a Microsoft device-code flow. With no custom client ID this uses the
   * built-in Microsoft Live/Minecraft client, so sign-in works out of the box.
   * A non-empty client ID (advanced setting) selects the Entra consumers flow.
   */
  async startMicrosoft(clientId) {
    const customId = String(clientId || '').trim();
    let id;
    let mode;
    let data;
    let tokenUrl;
    let verificationFallback;
    if (customId) {
      if (!/^[A-Za-z0-9-]{8,160}$/.test(customId)) throw new AuthError('自定义 Microsoft 应用 Client ID 格式无效');
      id = customId;
      mode = 'entra';
      tokenUrl = this.endpoints.token || MS_TOKEN_URL;
      verificationFallback = 'https://microsoft.com/devicelogin';
      data = await this._postForm(this.endpoints.deviceCode || MS_DEVICE_CODE_URL, {
        client_id: id,
        scope: MS_SCOPE,
      });
    } else {
      id = LIVE_CLIENT_ID;
      mode = 'live';
      tokenUrl = this.endpoints.liveToken || LIVE_TOKEN_URL;
      verificationFallback = 'https://www.microsoft.com/link';
      data = await this._postForm(this.endpoints.liveDeviceCode || LIVE_DEVICE_CODE_URL, {
        client_id: id,
        scope: LIVE_SCOPE,
        response_type: 'device_code',
      });
    }
    if (!data.device_code || !data.user_code) throw new AuthError('微软没有返回设备代码，请稍后重试');
    const flow = {
      id: crypto.randomUUID(),
      clientId: id,
      mode,
      tokenUrl,
      deviceCode: data.device_code,
      userCode: data.user_code,
      verificationUri: data.verification_uri || data.verification_url || verificationFallback,
      expiresAt: Date.now() + (Number(data.expires_in) || 900) * 1000,
      intervalMs: Math.max(5, Number(data.interval) || 5) * 1000,
      cancelled: false,
      timer: null,
      lastError: null,
    };
    this.flows.set(flow.id, flow);
    const snapshot = {
      flowId: flow.id,
      status: 'pending',
      userCode: flow.userCode,
      verificationUri: flow.verificationUri,
      mode: flow.mode,
      expiresIn: Math.floor((flow.expiresAt - Date.now()) / 1000),
      message: data.message || '打开微软登录页并输入设备代码，登录拥有 Minecraft Java 版的微软账户。',
    };
    this.emit('auth:msUpdate', snapshot);
    // Give the renderer its initial code before the first poll.
    setTimeout(() => this._pollFlow(flow), flow.intervalMs);
    return snapshot;
  }

  async _pollFlow(flow) {
    if (flow.cancelled || !this.flows.has(flow.id)) return;
    if (Date.now() > flow.expiresAt) {
      this._finishFlow(flow, { flowId: flow.id, status: 'expired', error: '设备代码已过期，请重新获取' });
      return;
    }
    try {
      const tokenUrl = flow.tokenUrl || (flow.mode === 'live' ? LIVE_TOKEN_URL : MS_TOKEN_URL);
      const token = await this._postForm(tokenUrl, {
        grant_type: 'urn:ietf:params:oauth:grant-type:device_code',
        client_id: flow.clientId,
        device_code: flow.deviceCode,
      });
      flow.lastError = null;
      const account = await this._completeMicrosoftLogin(token, flow.clientId, flow.mode);
      if (flow.cancelled) return;
      this._finishFlow(flow, {
        flowId: flow.id,
        status: 'success',
        account,
        accounts: this.publicAccounts(),
      });
      this.emit('accounts:changed', { accounts: this.publicAccounts(), activeAccountId: account.id });
      return;
    } catch (error) {
      if (flow.cancelled) return;
      const code = error.oauthError;
      if (code === 'authorization_pending' || code === 'slow_down') {
        if (code === 'slow_down') flow.intervalMs += 5000;
        flow.lastError = null;
      } else if (code === 'expired_token') {
        this._finishFlow(flow, { flowId: flow.id, status: 'expired', error: '设备代码已过期，请重新获取' });
        return;
      } else if (code === 'authorization_declined' || code === 'access_denied') {
        this._finishFlow(flow, { flowId: flow.id, status: 'error', error: '已取消微软授权' });
        return;
      } else if (code) {
        this._finishFlow(flow, { flowId: flow.id, status: 'error', error: cleanError(error) });
        return;
      } else {
        // Network hiccup: retry a few rounds before giving up.
        flow.networkFailures = (flow.networkFailures || 0) + 1;
        if (flow.networkFailures >= 4) {
          this._finishFlow(flow, { flowId: flow.id, status: 'error', error: cleanError(error) });
          return;
        }
      }
    }
    flow.timer = setTimeout(() => this._pollFlow(flow), flow.intervalMs);
  }

  _finishFlow(flow, payload) {
    if (flow.timer) clearTimeout(flow.timer);
    flow.timer = null;
    if (this.flows.has(flow.id)) this.flows.delete(flow.id);
    this.emit('auth:msUpdate', payload);
  }

  cancelMicrosoft(flowId) {
    const flow = this.flows.get(flowId);
    if (!flow) return;
    flow.cancelled = true;
    if (flow.timer) clearTimeout(flow.timer);
    this.flows.delete(flow.id);
    this.emit('auth:msUpdate', { flowId, status: 'cancelled' });
  }

  close() {
    for (const flow of this.flows.values()) {
      flow.cancelled = true;
      if (flow.timer) clearTimeout(flow.timer);
    }
    this.flows.clear();
  }

  async _completeMicrosoftLogin(msToken, clientId, mode = 'entra') {
    const msAccessToken = msToken.access_token;
    if (!msAccessToken) throw new AuthError('微软登录未返回访问令牌');
    const isLive = mode === 'live';

    const xbl = await this._postJson(this.endpoints.xbl || XBL_URL, {
      // Live Connect tokens issued for the MBI_SSL scope use the "t=" prefix;
      // Entra XboxLive.signin tokens use "d=".
      Properties: { AuthMethod: 'RPS', SiteName: 'user.auth.xboxlive.com', RpsTicket: `${isLive ? 't' : 'd'}=${msAccessToken}` },
      RelyingParty: 'http://auth.xboxlive.com',
      TokenType: 'JWT',
    });
    const uhs = xbl?.DisplayClaims?.xui?.[0]?.uhs;
    if (!xbl.Token || !uhs) throw new AuthError('Xbox Live 身份验证失败');

    let xsts;
    try {
      xsts = await this._postJson(this.endpoints.xsts || XSTS_URL, {
        Properties: { SandboxId: 'RETAIL', UserTokens: [xbl.Token] },
        RelyingParty: 'rp://api.minecraftservices.com/',
        TokenType: 'JWT',
      });
    } catch (error) {
      const xerr = error.data?.XErr;
      if (xerr && XERR_MESSAGES[xerr]) throw new AuthError(XERR_MESSAGES[xerr]);
      throw error;
    }
    const xstsToken = xsts.Token;
    const xuid = xsts?.DisplayClaims?.xui?.[0]?.xid || '';
    if (!xstsToken) throw new AuthError('Xbox 安全令牌获取失败');

    const mc = await this._postJson(this.endpoints.mcLogin || MC_LOGIN_URL, {
      identityToken: `XBL3.0 x=${uhs};${xstsToken}`,
    });
    if (!mc.access_token) throw new AuthError('Minecraft 服务登录失败');

    const entitlementResponse = await this.fetchImpl(this.endpoints.entitlements || MC_ENTITLEMENT_URL, {
      headers: { Authorization: `Bearer ${mc.access_token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(25000),
    });
    const entitlements = await this._readJsonResponse(entitlementResponse);
    if (!entitlementResponse.ok) {
      throw new AuthError(entitlementResponse.status === 401 ? 'Minecraft 登录凭据无效，请重试' : `无法验证游戏所有权（HTTP ${entitlementResponse.status}）`);
    }
    if (!Array.isArray(entitlements?.items) || entitlements.items.length === 0) {
      throw new AuthError('这个微软账户尚未拥有 Minecraft Java 版，无法进行正版登录');
    }

    const profileResponse = await this.fetchImpl(this.endpoints.profile || MC_PROFILE_URL, {
      headers: { Authorization: `Bearer ${mc.access_token}`, Accept: 'application/json' },
      signal: AbortSignal.timeout(25000),
    });
    if (profileResponse.status === 404) {
      throw new AuthError('该账户还没有 Minecraft 角色档案，请先打开官方启动器创建角色名');
    }
    const profile = await this._readJsonResponse(profileResponse);
    if (!profileResponse.ok || !profile?.id || !profile?.name) {
      throw new AuthError('获取 Minecraft 角色档案失败');
    }

    const cfg = this.configStore.get();
    const id = `ms-${profile.id}`;
    const previous = cfg.accounts.find((a) => a.id === id);
    const account = {
      id,
      type: 'microsoft',
      name: profile.name,
      uuid: profile.id,
      createdAt: previous?.createdAt || Date.now(),
      lastLoginAt: Date.now(),
      authMode: mode,
      skins: Array.isArray(profile.skins) ? profile.skins.map((s) => ({ id: s.id, state: s.state, url: s.url, variant: s.variant })) : [],
      capes: Array.isArray(profile.capes) ? profile.capes.map((c) => ({ id: c.id, url: c.url, alias: c.alias })) : [],
    };
    const oldTokens = this.vault.get(id) || {};
    await this.vault.set(id, {
      accessToken: mc.access_token,
      expiresAt: Date.now() + (Number(mc.expires_in) || 86400) * 1000,
      refreshToken: msToken.refresh_token || oldTokens.refreshToken || null,
      clientId,
      authMode: mode,
      xuid,
    });
    const accounts = cfg.accounts.filter((a) => a.id !== id).concat(account);
    await this._setAccounts(accounts, id);
    return account;
  }

  async refreshMicrosoft(account) {
    const tokens = this.vault.get(account.id);
    if (!tokens) throw new AuthError('正版账户的登录凭据已丢失，请重新进行微软登录');
    if (tokens.accessToken && tokens.expiresAt > Date.now() + 90_000) return tokens;
    if (!tokens.refreshToken) throw new AuthError('正版登录已过期，请重新进行微软登录');
    const mode = tokens.authMode || (tokens.clientId === LIVE_CLIENT_ID ? 'live' : 'entra');
    const clientId = mode === 'live' ? LIVE_CLIENT_ID : (tokens.clientId || '');
    const tokenUrl = mode === 'live' ? (this.endpoints.liveToken || LIVE_TOKEN_URL) : (this.endpoints.token || MS_TOKEN_URL);
    let refreshed;
    try {
      refreshed = await this._postForm(tokenUrl, {
        grant_type: 'refresh_token',
        client_id: clientId,
        refresh_token: tokens.refreshToken,
        scope: mode === 'live' ? LIVE_SCOPE : MS_SCOPE,
      });
    } catch (error) {
      throw new AuthError(`正版登录已过期，请重新登录：${cleanError(error)}`);
    }
    const updated = await this._completeMicrosoftLogin(refreshed, clientId, mode);
    const next = this.vault.get(account.id) || this.vault.get(updated.id);
    return next;
  }

  async getLaunchAuth(account) {
    if (!account) throw new AuthError('请先添加并选择一个账户');
    if (account.type === 'offline') {
      return {
        name: account.name,
        uuid: account.uuid.replace(/-/g, ''),
        accessToken: '0',
        userType: 'legacy',
        xuid: '',
        clientId: '',
      };
    }
    if (account.type === 'microsoft') {
      const token = await this.refreshMicrosoft(account);
      return {
        name: account.name,
        uuid: account.uuid.replace(/-/g, ''),
        accessToken: token.accessToken,
        userType: 'msa',
        xuid: token.xuid || '',
        clientId: token.clientId || '',
      };
    }
    throw new AuthError('不支持的账户类型');
  }
}

module.exports = {
  AuthService,
  SecretVault,
  AuthError,
  MS_SCOPE,
  MS_DEVICE_CODE_URL,
  MS_TOKEN_URL,
  LIVE_CLIENT_ID,
  LIVE_SCOPE,
  LIVE_DEVICE_CODE_URL,
  LIVE_TOKEN_URL,
  XBL_URL,
  XSTS_URL,
  MC_LOGIN_URL,
  MC_ENTITLEMENT_URL,
  MC_PROFILE_URL,
};
