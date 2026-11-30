import { useEffect, useRef, useState, type FormEvent } from 'react';
import { requestAi, useAi, type AiSettings } from '../ai';

const defaults: AiSettings = { enabled: false, endpoint: '', textModel: '', visionModel: '', apiKey: '', removeKey: false };

export function AiSettingsPage() {
  const { available, config, save } = useAi();
  const [form, setForm] = useState(defaults);
  const [status, setStatus] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  const request = useRef<AbortController | null>(null);
  useEffect(() => () => request.current?.abort(), []);
  useEffect(() => {
    if (config) {
      const { enabled, endpoint, textModel, visionModel } = config;
      setForm({ enabled, endpoint, textModel, visionModel, apiKey: '', removeKey: false });
    }
  }, [config]);

  const field = <K extends keyof AiSettings,>(name: K, value: AiSettings[K]) =>
    setForm((previous) => ({ ...previous, [name]: value }));
  const action = async (run: () => Promise<string>) => {
    setBusy(true);
    setError('');
    setStatus('');
    try { setStatus(await run()); }
    catch (failure) { setError(failure instanceof Error ? failure.message : '操作失败。'); }
    finally { setBusy(false); }
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    void action(async () => {
      await save(form);
      setForm((previous) => ({ ...previous, apiKey: '', removeKey: false }));
      return '已保存 API 设置。';
    });
  };
  const test = (vision: boolean) => {
    void action(async () => {
      const controller = new AbortController();
      request.current = controller;
      try {
        let image: string | undefined;
        if (vision) {
          const canvas = document.createElement('canvas');
          canvas.width = canvas.height = 64;
          const ctx = canvas.getContext('2d');
          if (!ctx) throw new Error('无法创建视觉接口测试图。');
          ctx.fillStyle = '#fff';
          ctx.fillRect(0, 0, 64, 64);
          ctx.strokeRect(12, 12, 40, 40);
          image = canvas.toDataURL('image/png');
        }
        await requestAi({ feature: 'test', text: vision ? '这是一张接口测试图。' : '这是文本接口连接测试。', image }, controller.signal);
        return vision ? '视觉模型连接成功。' : '文本模型连接成功。';
      } finally {
        request.current = null;
      }
    });
  };

  return (
    <div className="page narrow ai-settings">
      <header className="page-head"><h2>AI API 设置</h2><p className="muted">配置 OpenAI 兼容的 Chat Completions 端口。</p></header>
      {available ? (
        <form className="card ai-form" onSubmit={submit} aria-busy={busy}>
          <label className="check-row"><input type="checkbox" checked={form.enabled} onChange={(event) => field('enabled', event.target.checked)} />启用外部 AI API</label>
          <label>API 端口<input value={form.endpoint} maxLength={2048} placeholder="https://api.example.com/v1" onChange={(event) => field('endpoint', event.target.value)} /></label>
          <p className="panel-hint">可填写基础地址或完整的 /chat/completions 地址。HTTP 仅用于本机服务。</p>
          <label>文本模型<input value={form.textModel} maxLength={240} onChange={(event) => field('textModel', event.target.value)} /></label>
          <p className="panel-hint">用于教学助教、求解解释与练习纠错。</p>
          <label>视觉模型<input value={form.visionModel} maxLength={240} onChange={(event) => field('visionModel', event.target.value)} /></label>
          <p className="panel-hint">用于识别校正页的图像分析。模型需要支持 image_url 输入。</p>
          <label>API 密钥<input type="password" autoComplete="off" maxLength={4096} value={form.apiKey} placeholder={config?.hasKey ? '已加密保存，留空沿用' : '本地免鉴权服务可留空'} onChange={(event) => field('apiKey', event.target.value)} /></label>
          {config?.hasKey && <label className="check-row"><input type="checkbox" checked={form.removeKey} onChange={(event) => field('removeKey', event.target.checked)} />移除已保存密钥</label>}
          <p className="panel-hint">密钥保存在本机。更换端口时请填写对应密钥。启用后，只在使用对应 AI 功能时发送所需的上下文。</p>
          <div className="tool-group">
            <button className="primary-btn" type="submit" disabled={busy || !config}>保存</button>
            <button className="chip-btn" type="button" disabled={busy || !config?.enabled || !config.textModel} onClick={() => test(false)}>测试已保存的文本接口</button>
            <button className="chip-btn" type="button" disabled={busy || !config?.enabled || !config.visionModel} onClick={() => test(true)}>测试已保存的视觉接口</button>
          </div>
          {status && <p role="status">{status}</p>}
          {error && <p className="tutor-err" role="alert">{error}</p>}
        </form>
      ) : <p className="empty-state">外部 AI API 配置可在 Windows 桌面版使用。浏览器版继续使用本地教学和几何功能。</p>}
    </div>
  );
}
