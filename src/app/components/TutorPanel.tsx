/** 教学助手使用已配置的文本 API，并在请求失败时使用本地规则。 */
import { memo, useEffect, useRef, useState } from 'react';
import { answerTutor, recommendedQuestions, type TutorContext } from '../../engines/TutorEngine';
import { Link } from 'react-router-dom';
import { requestAi, useAi } from '../ai';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  mode?: 'cloud' | 'rules';
}

function TutorPanelImpl({ ctx, openFromNavigation }: { ctx: TutorContext | null; openFromNavigation?: string }) {
  const { available, textReady } = useAi();
  const [open, setOpen] = useState(Boolean(openFromNavigation));
  useEffect(() => {
    if (openFromNavigation) setOpen(true);
  }, [openFromNavigation]);
  const [messages, setMessages] = useState<Msg[]>([]);
  const [input, setInput] = useState('');
  const [loading, setLoading] = useState(false);
  const [cloudState, setCloudState] = useState<'unknown' | 'ok' | 'unavailable'>('unknown');
  const [lastError, setLastError] = useState<string | null>(null);
  const [hintLevel, setHintLevel] = useState(1);
  const abortRef = useRef<AbortController | null>(null);
  const listRef = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    listRef.current?.scrollTo({ top: listRef.current.scrollHeight });
  }, [messages, loading]);

  useEffect(() => {
    setMessages([]);
    setLastError(null);
    setHintLevel(1);
    setLoading(false);
    setCloudState('unknown');
    return () => { abortRef.current?.abort(); abortRef.current = null; };
  }, [ctx?.specId, ctx?.problemName, ctx?.targetView, ctx?.drawing]);

  const send = async (question: string, level = 1) => {
    if (!ctx || abortRef.current) return;
    const q = question.trim().slice(0, 2000);
    if (!q) return;
    const local = answerTutor(ctx, q, level);
    setMessages((m) => [...m, { role: 'user', text: q }]);
    setInput('');
    setLastError(null);
    if (/提示/.test(q)) setHintLevel((l) => Math.min(3, l + 1));
    if (!textReady) {
      setCloudState('unavailable');
      setMessages((m) => [...m, { role: 'assistant', text: local.text, mode: 'rules' }]);
      return;
    }
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const text = await requestAi({
        feature: 'tutor',
        text: JSON.stringify({
          question: q,
          hintLevel: level,
          problem: ctx.problemName,
          specId: ctx.specId,
          params: ctx.params,
          targetView: ctx.targetView,
          knownViews: ctx.knownViews,
          stepIndex: ctx.currentStepIndex,
          selectedStrokeId: ctx.selectedStrokeId,
          dimensions: Object.fromEntries(Object.entries(ctx.drawing.views).map(([view, value]) => [view, { width: value.w, height: value.h }])),
          localExplanation: local.text,
        }),
      }, controller.signal);
      if (abortRef.current !== controller) return;
      setCloudState('ok');
      setMessages((m) => [...m, { role: 'assistant', text, mode: 'cloud' }]);
    } catch (error) {
      if (abortRef.current !== controller || controller.signal.aborted) return;
      setCloudState('unavailable');
      setLastError(error instanceof Error ? error.message : 'API 请求失败。');
      setMessages((m) => [...m, { role: 'assistant', text: local.text, mode: 'rules' }]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  };

  const cancel = () => {
    abortRef.current?.abort();
  };

  const rec = ctx ? recommendedQuestions(ctx) : [];

  return (
    <section className={`card tutor-panel glass-surface glass-tutor${open ? ' open' : ''}`} data-glass-light>
      <div className="card-head">
        <h2>AI 教学助手</h2>
        <div className="tool-group">
          <span className={`mode-badge ${textReady && cloudState === 'ok' ? 'cloud' : 'rules'}`}>
            {textReady && cloudState !== 'unavailable' ? '文本 API' : '规则讲解模式'}
          </span>
          <button className="chip-btn" type="button" aria-expanded={open} aria-controls="tutor-content" onClick={() => setOpen(!open)}>{open ? '收起' : '展开'}</button>
        </div>
      </div>
      {open && (
        <div className="tutor-body" id="tutor-content">
          <p className="panel-hint">
            {textReady && cloudState !== 'unavailable'
              ? '提问时会将当前题目和必要的几何数据发送给已配置的文本模型。'
              : '未启用外部文本 API 或接口不可用，当前为离线规则讲解。'}
            {available && <> <Link className="text-link" to="/ai-settings">API 设置</Link></>}
            {lastError && <span className="tutor-err">（{lastError}）</span>}
          </p>
          <div className="tutor-rec">
            {rec.map((r) => (
              <button key={r} className="chip-btn" type="button" disabled={loading || !ctx} onClick={() => send(r, /提示/.test(r) ? hintLevel : 1)}>{r}</button>
            ))}
          </div>
          <div className="tutor-history" ref={listRef} role="log" aria-label="对话历史">
            {messages.length === 0 && <p className="empty-state">围绕当前题目提问，或点击推荐问题。</p>}
            {messages.map((m, i) => (
              <div key={i} className={`tutor-msg ${m.role}`}>
                <span className="tutor-role">{m.role === 'user' ? '我' : m.mode === 'cloud' ? '文本 API' : '规则讲解'}</span>
                <p>{m.text}</p>
              </div>
            ))}
            {loading && <p className="panel-hint glass-processing" role="status">思考中…（可取消）</p>}
          </div>
          <div className="tutor-input">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') send(input); }}
              placeholder="问当前题目：步骤 / 实虚线 / 三等关系 / 错误 / 提示 / 多解 / 建议"
              aria-label="教学助手输入"
              disabled={!ctx}
            />
            <button className="primary-btn small" type="button" disabled={loading || !ctx} onClick={() => send(input)}>发送</button>
            {loading && <button className="chip-btn" type="button" onClick={cancel}>取消</button>}
            {lastError && !loading && <button className="chip-btn" type="button" onClick={() => send(input || '当前这一步在画什么？为什么这样画？')}>重试</button>}
            <button className="chip-btn" type="button" onClick={() => { cancel(); setMessages([]); setLastError(null); setHintLevel(1); }}>清空</button>
          </div>
        </div>
      )}
    </section>
  );
}

export const TutorPanel = memo(TutorPanelImpl);
