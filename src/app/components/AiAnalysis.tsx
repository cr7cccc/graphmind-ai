import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { requestAi, useAi, type AiRequest } from '../ai';

export function AiAnalysis({ label, mode = 'text', subject, build }: {
  label: string;
  mode?: 'text' | 'vision';
  subject: object;
  build: () => AiRequest;
}) {
  const { available, textReady, visionReady } = useAi();
  const ready = mode === 'vision' ? visionReady : textReady;
  const controller = useRef<AbortController | null>(null);
  const [result, setResult] = useState('');
  const [error, setError] = useState('');
  const [busy, setBusy] = useState(false);
  useEffect(() => {
    setResult('');
    setError('');
    setBusy(false);
    return () => { controller.current?.abort(); controller.current = null; };
  }, [subject]);

  const run = async () => {
    if (controller.current) return;
    const request = new AbortController();
    controller.current = request;
    setResult('');
    setError('');
    setBusy(true);
    try {
      const answer = await requestAi(build(), request.signal);
      if (controller.current === request) setResult(answer);
    } catch (failure) {
      if (!request.signal.aborted && controller.current === request) {
        setError(failure instanceof Error ? failure.message : 'AI 接口请求失败。');
      }
    } finally {
      if (controller.current === request) {
        controller.current = null;
        setBusy(false);
      }
    }
  };
  if (!available) return null;
  return (
    <div className="ai-analysis">
      <div className="tool-group">
        <button className="chip-btn" type="button" disabled={!ready || busy} onClick={run}>{label}</button>
        {busy && <button className="chip-btn" type="button" onClick={() => controller.current?.abort()}>取消 AI 请求</button>}
        {!ready && <Link className="text-link" to="/ai-settings">配置{mode === 'vision' ? '视觉' : '文本'}模型</Link>}
      </div>
      {mode === 'vision' && <p className="panel-hint">点击分析后会把当前缩放后的图片发送给已配置的服务。</p>}
      {busy && <p className="panel-hint glass-processing" role="status">正在等待模型回复…</p>}
      {error && <p className="tutor-err" role="alert">{error}</p>}
      {result && <div className="ai-result" role="status"><strong>AI 辅助建议</strong><p>{result}</p></div>}
    </div>
  );
}
