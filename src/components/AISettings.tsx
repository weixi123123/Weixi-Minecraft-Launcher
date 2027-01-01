import { useEffect, useState } from 'react';
import { Bot, Check, Cloud, KeyRound, LoaderCircle, Save, ShieldCheck, Sparkles, Trash2 } from 'lucide-react';
import { api, formatError } from '../api';
import { useApp } from '../app-context';
import type { AIConfig, AISnapshot } from '../types';

type AIForm = Omit<AIConfig, 'provider'> & { provider: 'local' | 'openai' };

function toForm(config: AIConfig): AIForm {
  const { provider, ...rest } = config;
  return { ...rest, provider: provider === 'openai' ? 'openai' : 'local' };
}

export function AISettings() {
  const { addToast } = useApp();
  const [snapshot, setSnapshot] = useState<AISnapshot | null>(null);
  const [form, setForm] = useState<AIForm | null>(null);
  const [apiKey, setApiKey] = useState('');
  const [clearKey, setClearKey] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let cancelled = false;
    api.ai.get().then((data) => {
      if (cancelled) return;
      setSnapshot(data);
      setForm(toForm(data.config));
    }).catch((err) => { if (!cancelled) setError(formatError(err)); });
    return () => { cancelled = true; };
  }, []);

  if (!snapshot || !form) {
    return <div className="ai-settings-loading">{error ? <span>{error}</span> : <><LoaderCircle size={15} className="spin" /> 正在读取 AI 伙伴设置…</>}</div>;
  }

  function change<K extends keyof AIForm>(key: K, value: AIForm[K]) {
    setForm((prev) => prev ? { ...prev, [key]: value } : prev);
    setError(null);
  }

  async function save() {
    if (!form || busy) return;
    setBusy(true); setError(null);
    try {
      const result = await api.ai.updateConfig({ ...form, apiKey: apiKey.trim() || undefined, clearApiKey: clearKey });
      setSnapshot(result);
      setForm(toForm(result.config));
      setApiKey('');
      setClearKey(false);
      addToast({ type: 'success', title: 'AI 伙伴设置已保存', message: result.config.provider === 'openai' && result.hasApiKey ? '将使用已配置的 AI 接口，失败时自动回退本地陪伴回复。' : '当前使用本地陪伴回复，无需联网。' });
    } catch (err) { setError(formatError(err)); } finally { setBusy(false); }
  }

  const openai = form.provider === 'openai';
  const keySaved = snapshot.hasApiKey && !clearKey;
  return (
    <div className="ai-settings">
      <div className="ai-settings__note">
        <Sparkles size={16} />
        <div>
          <strong>大肥鱼 · DeepSeek 鲸鱼娘</strong>
          <p>在启动页右下角点击大肥鱼进入 AI 页面：聊天、喂食、摸摸、陪玩、休息和工作回复都交给 DeepSeek 生成（本地陪伴模式仅作为无 Key 或接口失败时的备用）。已填入你提供的正式默认人设，之后仍可随时在这里修改。好感度与感情温度会一起提供给模型。</p>
        </div>
      </div>

      <div className="ai-field-grid">
        <div className="field-group">
          <label className="field-label" htmlFor="ai-name">角色名字</label>
          <input id="ai-name" className="text-input" value={form.name} maxLength={40} onChange={(event) => change('name', event.target.value)} placeholder="大肥鱼" />
        </div>
        <div className="field-group">
          <label className="field-label" htmlFor="ai-greeting">开场白</label>
          <input id="ai-greeting" className="text-input" value={form.greeting} maxLength={500} onChange={(event) => change('greeting', event.target.value)} placeholder="嗨，我是大肥鱼，今天也一起玩吧！" />
        </div>
      </div>

      <div className="field-group">
          <label className="field-label" htmlFor="ai-persona"><Bot size={14} /> 人设提示词（默认已填入正式人设）</label>
        <textarea id="ai-persona" className="text-input ai-textarea" rows={6} value={form.persona} maxLength={6000} onChange={(event) => change('persona', event.target.value)} placeholder="描述大肥鱼的性格、说话方式、背景故事和禁忌…" />
        <p className="field-hint">人设是 AI 的长期角色说明。调用 AI 接口时会和「当前好感度 / 情感温度 / 饱食度 / 心情 / 精力」一起发送给模型；本地陪伴模式也会使用名字和好感度决定语气。把正式人设粘贴到这里即可替换默认内容。</p>
      </div>

      <div className="field-group">
        <span className="field-label">AI 服务方式</span>
        <div className="choice-cards choice-cards--two">
          <button type="button" className={`choice-card ai-provider-card ${form.provider === 'local' ? 'is-active' : ''}`} onClick={() => change('provider', 'local')}>
            <span className="choice-card__radio">{form.provider === 'local' && <Check size={12} />}</span>
            <div><strong>本地陪伴模式 <em>备用</em></strong><span>无 Key 或接口失败时的备用回复，离线也能简单聊天；不使用 DeepSeek。</span></div>
          </button>
          <button type="button" className={`choice-card ai-provider-card ${form.provider === 'openai' ? 'is-active' : ''}`} onClick={() => change('provider', 'openai')}>
            <span className="choice-card__radio">{form.provider === 'openai' && <Check size={12} />}</span>
            <div><strong>DeepSeek / OpenAI 兼容接口 <em>默认</em></strong><span>聊天、喂食、互动与工作回复都会调用模型；失败时自动回退并提示。</span></div>
          </button>
        </div>
      </div>

      {openai && (
        <div className="ai-api-fields">
          <div className="ai-field-grid">
            <div className="field-group">
              <label className="field-label" htmlFor="ai-base-url">API 地址</label>
              <input id="ai-base-url" className="text-input text-input--mono" value={form.baseUrl} maxLength={500} onChange={(event) => change('baseUrl', event.target.value)} placeholder="https://api.deepseek.com/v1" spellCheck={false} autoComplete="off" />
              <p className="field-hint">不需要在末尾填写 <code>/chat/completions</code>，启动器会自动补全。</p>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="ai-model">模型名称</label>
              <input id="ai-model" className="text-input text-input--mono" value={form.model} maxLength={120} onChange={(event) => change('model', event.target.value)} placeholder="deepseek-chat" spellCheck={false} autoComplete="off" />
            </div>
          </div>
          <div className="ai-field-grid ai-field-grid--three">
            <div className="field-group ai-range-field">
              <label className="field-label" htmlFor="ai-temperature">模型温度 <small>{form.temperature.toFixed(2)}</small></label>
              <input id="ai-temperature" className="range-input" type="range" min={0} max={1.5} step={0.05} value={form.temperature} onChange={(event) => change('temperature', Number(event.target.value))} />
              <p className="field-hint">越高越活泼发散，越低越稳定。</p>
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="ai-max-tokens">最大回复长度</label>
              <input id="ai-max-tokens" className="text-input text-input--number" type="number" min={64} max={1200} step={16} value={form.maxTokens} onChange={(event) => change('maxTokens', Number(event.target.value) || 300)} />
            </div>
            <div className="field-group">
              <label className="field-label" htmlFor="ai-api-key"><KeyRound size={14} /> API Key</label>
              <input id="ai-api-key" className="text-input text-input--mono" type="password" value={apiKey} onChange={(event) => { setApiKey(event.target.value); setClearKey(false); }} placeholder={keySaved ? '已安全保存 · 留空保持不变' : '输入 API Key'} autoComplete="new-password" spellCheck={false} />
            </div>
          </div>
          <div className="ai-key-status">
            <span><ShieldCheck size={14} /> {keySaved ? 'API Key 已使用系统安全存储加密保存在本机，不会写入设置文件或日志。' : clearKey ? '保存后将清除已保存的 API Key。' : 'API Key 只会加密保存在本机，不会显示在界面或日志中。'}</span>
            <div>
              {snapshot.hasApiKey && !clearKey && <button type="button" className="button button--ghost button--tiny" onClick={() => { setClearKey(true); setApiKey(''); }}><Trash2 size={13} /> 清除已保存的 Key</button>}
              {clearKey && <button type="button" className="button button--ghost button--tiny" onClick={() => setClearKey(false)}>撤销清除</button>}
            </div>
          </div>
          <p className="field-hint ai-api-hint"><Cloud size={13} /> 使用第三方接口会产生相应费用并受其隐私政策约束；需要网络连接。未配置完整时会在聊天里自动使用本地陪伴回复。</p>
        </div>
      )}

      {error && <div className="inline-error">{error}</div>}
      <div className="ai-settings__footer">
        <span><Sparkles size={13} /> 当前状态：{snapshot.state.warmth.label} · 好感度 {snapshot.state.affection}/100</span>
        <button type="button" className="button button--primary" disabled={busy || !form.name.trim() || !form.persona.trim()} onClick={() => { void save(); }}>
          {busy ? <LoaderCircle size={15} className="spin" /> : <Save size={15} />} {busy ? '正在保存…' : '保存 AI 伙伴设置'}
        </button>
      </div>
    </div>
  );
}
