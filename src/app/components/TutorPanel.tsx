/** 教学助手使用已配置的文本 API，并在请求失败时使用本地规则。 */
import { memo, useEffect, useRef, useState } from 'react';
import { answerTutor, tutorPrompts, type TutorContext } from '../../engines/TutorEngine';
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
  const [lastError, setLastError] = useState<{ message: string; payload: string } | null>(null);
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

  const send = (question: string, level = 1, fromDraft = true) => {
    if (!ctx || abortRef.current) return;
    const q = question.trim().slice(0, 2000);
    if (!q) return;
    const local = answerTutor(ctx, q, level);
    setMessages((m) => [...m, { role: 'user', text: q }]);
    if (fromDraft) setInput('');
    setLastError(null);
    if (/提示/.test(q)) setHintLevel((l) => Math.min(3, l + 1));
    if (!textReady) {
      setCloudState('unavailable');
      setMessages((m) => [...m, { role: 'assistant', text: local.text, mode: 'rules' }]);
      return;
    }
    // Snapshot only submitted data. Retrying must never read the current draft.
    const payload = JSON.stringify({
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
    });
    void askModel(payload, local.text);
  };

  async function askModel(payload: string, fallback?: string) {
    if (!textReady || !ctx || abortRef.current) return;
    setLoading(true);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const text = await requestAi({ feature: 'tutor', text: payload }, controller.signal);
      if (abortRef.current !== controller) return;
      setCloudState('ok');
      setLastError(null);
      setMessages((m) => [...m, { role: 'assistant', text, mode: 'cloud' }]);
    } catch (error) {
      if (abortRef.current !== controller || controller.signal.aborted) return;
      setCloudState('unavailable');
      setLastError({ payload, message: error instanceof Error ? error.message : 'API 请求失败。' });
      if (fallback) setMessages((m) => [...m, { role: 'assistant', text: fallback, mode: 'rules' }]);
    } finally {
      if (abortRef.current === controller) {
        abortRef.current = null;
        setLoading(false);
      }
    }
  }

  const cancel = () => {
    abortRef.current?.abort();
  };

  const rec = ctx ? tutorPrompts(ctx) : [];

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
            {textReady
              ? '提问或重试会发送问题、题目和相关几何数据。'
              : '未启用外部文本 API，使用离线规则讲解。'}
            {available && <> <Link className="text-link" to="/ai-settings">API 设置</Link></>}
            {lastError && <span role="alert" className="tutor-err">（{lastError.message}）</span>}
          </p>
          <div className="tutor-rec">
            {rec.map(({ label, question, wide }) => (
              <button key={question} className={'chip-btn' + (wide ? ' wide' : '')} type="button"
                title={question} aria-label={label + '，' + question} disabled={loading || !ctx}
                onClick={() => send(question, /提示/.test(question) ? hintLevel : 1, false)}>{label}</button>
            ))}
          </div>
          <div className="tutor-history" ref={listRef} role="log" aria-label="对话历史">
            {messages.length === 0 && <p className="empty-state">选择问题或直接提问。</p>}
            {messages.map((m, i) => (
              <div key={i} className={`tutor-msg ${m.role}`}>
                <span className="tutor-role">{m.role === 'user' ? '我' : m.mode === 'cloud' ? '文本 API' : '规则讲解'}</span>
                <p>{m.text}</p>
              </div>
            ))}
            {loading && <p className="panel-hint glass-processing" role="status">思考中…</p>}
          </div>
          <div className="tutor-input">
            <input
              value={input}
              onChange={(e) => setInput(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter' && !e.nativeEvent.isComposing && e.nativeEvent.keyCode !== 229 && !e.repeat) send(input); }}
              maxLength={2000} placeholder="这一步为什么画虚线？"
              aria-label="教学助手输入"
              disabled={!ctx}
            />
            <button className="primary-btn small" type="button" disabled={loading || !ctx} onClick={() => send(input)}>发送</button>
            {loading && <button className="chip-btn" type="button" onClick={cancel}>取消</button>}
            {lastError && textReady && !loading && <button className="chip-btn" type="button" title="重试上次提问"
              onClick={() => void askModel(lastError.payload)}>重试</button>}
            <button className="chip-btn" type="button" onClick={() => { cancel(); setMessages([]); setLastError(null); setHintLevel(1); }}>清空</button>
          </div>
        </div>
      )}
    </section>
  );
}

export const TutorPanel = memo(TutorPanelImpl);
