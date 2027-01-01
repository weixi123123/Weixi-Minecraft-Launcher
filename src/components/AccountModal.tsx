import { useEffect, useRef, useState, type FormEvent } from 'react';
import { AnimatePresence, motion } from 'framer-motion';
import {
  Check,
  CheckCircle2,
  CircleAlert,
  Copy,
  ExternalLink,
  KeyRound,
  LoaderCircle,
  LogIn,
  Palette,
  ShieldCheck,
  Trash2,
  UserRound,
  UserRoundPlus,
  WifiOff,
} from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import type { Account, MicrosoftFlow } from '../types';
import { Modal, ModalHeader } from './Modal';
import { PlayerAvatar } from './PlayerAvatar';

type Tab = 'offline' | 'microsoft';

export function AccountModal() {
  const { accountOpen, setAccountOpen, accounts, activeAccountId, addToast, refreshAccounts, setSkinAccountId } = useApp();
  const [tab, setTab] = useState<Tab>('offline');
  const [name, setName] = useState('');
  const [offlineBusy, setOfflineBusy] = useState(false);
  const [offlineError, setOfflineError] = useState<string | null>(null);
  const [msBusy, setMsBusy] = useState(false);
  const [msError, setMsError] = useState<string | null>(null);
  const [flow, setFlow] = useState<MicrosoftFlow | null>(null);
  const [copied, setCopied] = useState(false);
  const [pendingRemove, setPendingRemove] = useState<string | null>(null);
  const flowRef = useRef<MicrosoftFlow | null>(null);
  flowRef.current = flow;
  const wasOpen = useRef(false);

  // Subscribe for the entire lifetime: an in-flight device flow may complete
  // while the modal is hidden and the account list still needs to update.
  useEffect(() => api.accounts.onMicrosoftUpdate((update) => {
    if (!flowRef.current || update.flowId !== flowRef.current.flowId) return;
    setFlow((prev) => ({ ...(prev || update), ...update }));
    if (update.status === 'success') {
      setMsBusy(false);
      addToast({ type: 'success', title: '正版登录成功', message: `欢迎回来，${update.account?.name || '冒险家'}。` });
    } else if (update.status === 'error' || update.status === 'expired') {
      setMsBusy(false);
    }
  }), [addToast]);

  useEffect(() => {
    if (accountOpen && !wasOpen.current) {
      setName('');
      setOfflineError(null);
      setMsError(null);
      setPendingRemove(null);
      if (flowRef.current && (flowRef.current.status === 'success' || flowRef.current.status === 'error' || flowRef.current.status === 'expired' || flowRef.current.status === 'cancelled')) {
        setFlow(null);
      }
    }
    wasOpen.current = accountOpen;
  }, [accountOpen]);

  const close = () => setAccountOpen(false);
  const trimmedName = name.trim();
  const offlineNameValid = /^[A-Za-z0-9_]{3,16}$/.test(trimmedName);

  async function submitOffline(event: FormEvent) {
    event.preventDefault();
    if (!offlineNameValid || offlineBusy) return;
    setOfflineBusy(true);
    setOfflineError(null);
    try {
      const result = await api.accounts.addOffline(trimmedName);
      // Close immediately so a slow IPC listener can never leave the modal
      // lingering after the account has already been created.
      close();
      void refreshAccounts();
      addToast({ type: 'success', title: '离线账户已就绪', message: `欢迎，${result.account.name}。` });
    } catch (error) {
      setOfflineError(formatError(error));
    } finally {
      setOfflineBusy(false);
    }
  }

  async function switchAccount(account: Account) {
    if (account.id === activeAccountId) return;
    try {
      await api.accounts.setActive(account.id);
      await refreshAccounts();
      addToast({ type: 'success', title: '已切换账户', message: `当前使用 ${account.name}。` });
      close();
    } catch (error) {
      addToast({ type: 'error', title: '切换账户失败', message: formatError(error) });
    }
  }

  async function removeAccount(account: Account) {
    if (pendingRemove !== account.id) {
      setPendingRemove(account.id);
      return;
    }
    setPendingRemove(null);
    try {
      await api.accounts.remove(account.id);
      await refreshAccounts();
      addToast({ type: 'info', title: '账户已移除', message: `${account.name} 已从账户列表移除。` });
    } catch (error) {
      addToast({ type: 'error', title: '移除账户失败', message: formatError(error) });
    }
  }

  async function startMicrosoft() {
    setMsBusy(true);
    setMsError(null);
    setFlow(null);
    flowRef.current = null;
    try {
      const started = await api.accounts.startMicrosoft('');
      const next: MicrosoftFlow = { ...started, status: 'pending' };
      flowRef.current = next;
      setFlow(next);
    } catch (error) {
      setMsError(formatError(error));
      setMsBusy(false);
    }
  }

  async function cancelFlow() {
    const current = flowRef.current;
    if (!current || current.status !== 'pending') return;
    try {
      await api.accounts.cancelMicrosoft(current.flowId);
      setMsBusy(false);
      setFlow({ ...current, status: 'cancelled' });
    } catch (error) {
      setMsError(formatError(error));
    }
  }

  async function copyCode() {
    if (!flow?.userCode) return;
    let ok = false;
    try { ok = await api.copyText(flow.userCode); } catch { ok = false; }
    setCopied(ok);
    if (ok) {
      addToast({ type: 'info', title: '设备代码已复制', message: '请在微软登录页粘贴并完成授权。' });
      window.setTimeout(() => setCopied(false), 2200);
    } else {
      addToast({ type: 'error', title: '复制失败', message: '请手动选中设备代码并复制。' });
    }
  }

  async function openMicrosoftPage() {
    if (!flow?.verificationUri) return;
    try { await api.openExternal(flow.verificationUri); }
    catch (error) { setMsError(formatError(error)); }
  }

  return (
    <Modal open={accountOpen} onClose={close} width={800} className="account-modal" labelledBy="account-modal-title">
      <ModalHeader
        id="account-modal-title"
        title="账户中心"
        subtitle="离线账户适合单人与离线服务器；正版账户可进入正版服务器。"
        icon={<UserRound size={20} />}
        onClose={close}
      />
      <div className="modal-body account-modal__body">
        <section className="saved-accounts">
          <div className="section-kicker">
            <span>已保存的账户</span>
            <small>{accounts.length} 个</small>
          </div>
          {accounts.length === 0 ? (
            <div className="account-empty-inline">
              <span className="account-empty-inline__icon"><UserRoundPlus size={20} /></span>
              <div><strong>还没有账户</strong><p>在下方添加一个离线账户，或连接微软正版账户。</p></div>
            </div>
          ) : (
            <div className="account-rows">
              <AnimatePresence initial={false}>
                {accounts.map((account) => {
                  const active = account.id === activeAccountId;
                  return (
                    <motion.div
                      key={account.id}
                      layout
                      initial={{ opacity: 0, y: 10 }}
                      animate={{ opacity: 1, y: 0 }}
                      exit={{ opacity: 0, height: 0, marginBottom: 0 }}
                      className={`account-row ${active ? 'is-active' : ''}`}
                    >
                      <PlayerAvatar name={account.name} uuid={account.uuid} size={42} skinUrl={account.skin?.dataUrl} skinLegacy={account.skin?.legacy} />
                      <div className="account-row__meta">
                        <strong>{account.name}</strong>
                        <span>
                          {account.type === 'microsoft' ? <ShieldCheck size={13} /> : <WifiOff size={13} />}
                          {account.type === 'microsoft' ? '微软正版' : '离线账户'}
                          <i>·</i>
                          <code>{account.uuid.slice(0, 8)}…</code>
                        </span>
                      </div>
                      {active ? (
                        <span className="account-row__active"><Check size={14} /> 使用中</span>
                      ) : (
                        <button type="button" className="button button--tiny button--soft" onClick={() => { void switchAccount(account); }}>
                          切换
                        </button>
                      )}
                      {account.type === 'offline' && (
                        <button
                          type="button"
                          className="icon-button icon-button--tiny"
                          title="更换离线皮肤"
                          aria-label={`更换 ${account.name} 的离线皮肤`}
                          onClick={() => { close(); setSkinAccountId(account.id); }}
                        >
                          <Palette size={15} />
                        </button>
                      )}
                      <button
                        type="button"
                        className={`icon-button icon-button--tiny ${pendingRemove === account.id ? 'is-danger' : ''}`}
                        title={pendingRemove === account.id ? '再点一次确认移除' : '移除账户'}
                        onClick={() => { void removeAccount(account); }}
                        onBlur={() => { if (pendingRemove === account.id) setPendingRemove(null); }}
                      >
                        {pendingRemove === account.id ? <span className="confirm-mini">确认</span> : <Trash2 size={15} />}
                      </button>
                    </motion.div>
                  );
                })}
              </AnimatePresence>
            </div>
          )}
        </section>

        <section className="account-add-panel">
          <div className="account-tabs" role="tablist" aria-label="添加账户方式">
            <button type="button" role="tab" aria-selected={tab === 'offline'} className={tab === 'offline' ? 'is-active' : ''} onClick={() => setTab('offline')}>
              <WifiOff size={16} /> 离线登录
            </button>
            <button type="button" role="tab" aria-selected={tab === 'microsoft'} className={tab === 'microsoft' ? 'is-active' : ''} onClick={() => setTab('microsoft')}>
              <ShieldCheck size={16} /> 微软正版
            </button>
          </div>
          <AnimatePresence mode="wait" initial={false}>
            {tab === 'offline' ? (
              <motion.form
                key="offline"
                className="account-pane account-pane--offline"
                onSubmit={submitOffline}
                initial={{ opacity: 0, x: -12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: 12 }}
                transition={{ duration: 0.18 }}
              >
                <div className="account-pane__form">
                  <label className="field-label" htmlFor="offline-name">玩家名</label>
                  <div className="input-with-icon">
                    <UserRound size={17} />
                    <input
                      id="offline-name"
                      className="text-input"
                      value={name}
                      onChange={(event) => { setName(event.target.value); setOfflineError(null); }}
                      placeholder="例如 Weixi"
                      maxLength={16}
                      autoComplete="off"
                      spellCheck={false}
                    />
                  </div>
                  <p className="field-hint">3–16 位字母、数字或下划线。离线账户仅在单人和离线服务器可用，无法进入正版验证服务器。</p>
                  {offlineError && <div className="inline-error"><CircleAlert size={15} />{offlineError}</div>}
                  <button type="submit" className="button button--primary" disabled={!offlineNameValid || offlineBusy}>
                    {offlineBusy ? <LoaderCircle size={16} className="spin" /> : <LogIn size={16} />}
                    {offlineBusy ? '正在创建…' : '创建并登录'}
                  </button>
                </div>
                <div className="offline-preview">
                  <span className="offline-preview__label">角色预览</span>
                  <PlayerAvatar name={trimmedName || 'Weixi'} size={86} className={trimmedName ? '' : 'is-placeholder'} />
                  <strong>{trimmedName || '等待命名'}</strong>
                  <small>{offlineNameValid ? '离线角色 · 可以出发' : '输入玩家名以生成角色'}</small>
                </div>
              </motion.form>
            ) : (
              <motion.div
                key="microsoft"
                className="account-pane account-pane--microsoft"
                initial={{ opacity: 0, x: 12 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: -12 }}
                transition={{ duration: 0.18 }}
              >
                {flow && flow.status === 'pending' ? (
                  <div className="device-flow">
                    <div className="device-flow__head">
                      <span className="device-flow__icon"><KeyRound size={20} /></span>
                      <div>
                        <strong>在浏览器中完成微软授权</strong>
                        <p>打开登录页，输入下面的设备代码，然后登录拥有 Minecraft Java 版的微软账户。</p>
                      </div>
                    </div>
                    <div className="device-flow__code-wrap">
                      <span className="device-flow__code" id="device-code">{flow.userCode}</span>
                      <button type="button" className="button button--soft button--small" onClick={() => { void copyCode(); }}>
                        {copied ? <Check size={15} /> : <Copy size={15} />} {copied ? '已复制' : '复制代码'}
                      </button>
                    </div>
                    <button type="button" className="button button--primary button--wide" onClick={() => { void openMicrosoftPage(); }}>
                      <ExternalLink size={16} /> 打开微软登录页
                    </button>
                    <div className="device-flow__waiting">
                      <LoaderCircle size={15} className="spin" />
                      <span>等待授权中，请不要关闭此窗口…</span>
                      <button type="button" className="text-button" onClick={() => { void cancelFlow(); }}>取消</button>
                    </div>
                  </div>
                ) : flow && flow.status === 'success' ? (
                  <div className="ms-result ms-result--success">
                    <CheckCircle2 size={28} />
                    <div>
                      <strong>正版登录成功</strong>
                      <p>{flow.account?.name || '你的账户'} 已加入账户列表并设为当前账户。</p>
                    </div>
                    <button type="button" className="button button--primary" onClick={close}>完成</button>
                  </div>
                ) : (
                  <>
                    <div className="ms-intro">
                      <span className="ms-intro__badge"><ShieldCheck size={15} /> 内置微软官方登录 · 开箱即用</span>
                      <p>点击下方按钮获取一次性设备代码，在微软官方页面登录拥有 Minecraft Java 版的账户。授权完成后会自动验证 Xbox 与游戏所有权。</p>
                    </div>
                    <div className="ms-builtin">
                      <KeyRound size={15} />
                      <span>
                        无需注册 Azure 应用或填写 Client ID，Weixi 已内置微软官方登录入口。
                      </span>
                    </div>
                    <p className="field-hint ms-privacy-note">登录全程在微软官方页面完成，Weixi 不会看到你的密码；令牌只会加密保存在本机，绝不会上传到第三方服务器。</p>
                    {msError && <div className="inline-error"><CircleAlert size={15} />{msError}</div>}
                    {flow && (flow.status === 'error' || flow.status === 'expired') && (
                      <div className="inline-error"><CircleAlert size={15} />{flow.error || '授权未完成，请重试'}</div>
                    )}
                    <button type="button" className="button button--primary button--wide" disabled={msBusy} onClick={() => { void startMicrosoft(); }}>
                      {msBusy ? <LoaderCircle size={16} className="spin" /> : <ShieldCheck size={16} />}
                      {msBusy ? '正在获取设备代码…' : '获取设备代码并登录'}
                    </button>
                  </>
                )}
              </motion.div>
            )}
          </AnimatePresence>
        </section>
      </div>
    </Modal>
  );
}
