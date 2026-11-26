/**
 * TutorPanel — 阶段10 教学助手 UI。
 * 优先尝试云端 Cloud Agents（经站点 Function 代理，密钥仅服务端）；
 * 任何失败/未开通/超时/超额 → 回退 TutorEngine 离线规则讲解，并明确显示“规则讲解模式”。
 * 不伪造 AI 成功：云端答案仅在代理返回 ok 且含 text 时采用。
 * 提供推荐问题、对话历史、加载、取消、错误重试、清空。
 */
import { memo, useEffect, useRef, useState } from 'react';
import { answerTutor, recommendedQuestions, type TutorContext } from '../../engines/TutorEngine';
import { CLOUD_TUTOR_ENABLED } from '../../core/version';

interface Msg {
  role: 'user' | 'assistant';
  text: string;
  mode?: 'cloud' | 'rules';
  error?: boolean;
}

function TutorPanelImpl({ ctx }: { ctx: TutorContext | null }) {
  const [open, setOpen] = useState(false);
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

  // 题目切换时清空历史，避免跨题误导
  useEffect(() => {
    setMessages([]);
    setLastError(null);
    setHintLevel(1);
  }, [ctx?.specId, ctx?.targetView]);

  const send = async (question: string, level = 1) => {
    if (!ctx || loading) return;
    const q = question.trim();
    if (!q) return;
    setMessages((m) => [...m, { role: 'user', text: q }]);
    setInput('');
    setLoading(true);
    setLastError(null);
    const controller = new AbortController();
    abortRef.current = controller;
    const timer = window.setTimeout(() => controller.abort(), 8000);
    let cloudText: string | null = null;
    let cloudErr: string | null = null;
    // V1.0.0 冻结项：Cloud Agents 未获开通授权，公开版不发起注定失败的云端请求，
    // 直接走本地规则讲解（回答仍以真实几何数据为依据），并在界面如实标注模式。
    if (!CLOUD_TUTOR_ENABLED) {
      window.clearTimeout(timer);
      abortRef.current = null;
      setCloudState('unavailable');
      const ans = answerTutor(ctx, q, level);
      setMessages((m) => [...m, { role: 'assistant', text: ans.text, mode: 'rules' }]);
      if (/提示/.test(q)) setHintLevel((l) => Math.min(3, l + 1));
      setLoading(false);
      return;
    }
    try {
      const res = await fetch('/functions/v1/app?action=ai-tutor', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        signal: controller.signal,
        body: JSON.stringify({
          question: q,
          hintLevel: level,
          context: {
            problem: ctx.problemName,
            specId: ctx.specId,
            params: ctx.params,
            targetView: ctx.targetView,
            knownViews: ctx.knownViews,
            stepIndex: ctx.currentStepIndex,
            selectedStrokeId: ctx.selectedStrokeId,
            quizWrong: ctx.quizWrongLabels,
            solverStatus: ctx.solver?.status ?? null,
            candidates: ctx.solver?.candidates.map((c) => ({ family: c.family, volume: c.volumeMm3 })) ?? [],
            relations: {
              frontW: ctx.drawing.views.front.w, frontH: ctx.drawing.views.front.h,
              topW: ctx.drawing.views.top.w, topH: ctx.drawing.views.top.h,
              leftW: ctx.drawing.views.left.w, leftH: ctx.drawing.views.left.h,
            },
          },
        }),
      });
      if (res.ok) {
        const data = await res.json().catch(() => null);
        if (data && typeof data.text === 'string' && data.text.length > 0) cloudText = data.text;
        else cloudErr = '云端返回格式异常';
      } else {
        cloudErr = res.status === 429 ? '云端额度限制（429）' : res.status === 401 || res.status === 403 ? '云端访问权限不足' : `云端服务错误（${res.status}）`;
      }
    } catch (e) {
      cloudErr = controller.signal.aborted ? '云端请求超时/已取消' : '网络失败或云端未开通';
    }
    window.clearTimeout(timer);
    abortRef.current = null;
    if (cloudText) {
      setCloudState('ok');
      setMessages((m) => [...m, { role: 'assistant', text: cloudText!, mode: 'cloud' }]);
    } else {
      setCloudState('unavailable');
      setLastError(cloudErr);
      const ans = answerTutor(ctx, q, level);
      setMessages((m) => [...m, { role: 'assistant', text: ans.text, mode: 'rules' }]);
      if (/提示/.test(q)) setHintLevel((l) => Math.min(3, l + 1));
    }
    setLoading(false);
  };

  const cancel = () => {
    abortRef.current?.abort();
  };

  const rec = ctx ? recommendedQuestions(ctx) : [];

  return (
    <section className={`card tutor-panel${open ? ' open' : ''}`}>
      <div className="card-head">
        <h2>AI 教学助手</h2>
        <div className="tool-group">
          <span className={`mode-badge ${cloudState === 'ok' ? 'cloud' : 'rules'}`}>
            {cloudState === 'ok' ? '云端 AI' : '规则讲解模式'}
          </span>
          <button className="chip-btn" type="button" onClick={() => setOpen(!open)}>{open ? '收起' : '展开'}</button>
        </div>
      </div>
      {open && (
        <div className="tutor-body">
          <p className="panel-hint">
            {cloudState === 'ok'
              ? '云端 Cloud Agents 已接通；回答仍以本站几何引擎数据为上下文。'
              : (CLOUD_TUTOR_ENABLED
                ? '云端 AI 未开通或不可用：当前为基于真实几何数据与结构化教学规则的离线讲解（不伪造 AI 调用）。'
                : '本版本未启用云端服务（Cloud Agents 未获开通授权）：回答全部由本地几何内核数据与结构化教学规则生成，离线可用、不上传任何数据。')}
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
                <span className="tutor-role">{m.role === 'user' ? '我' : m.mode === 'cloud' ? '云端AI' : '规则讲解'}</span>
                <p>{m.text}</p>
              </div>
            ))}
            {loading && <p className="panel-hint" role="status">思考中…（可取消）</p>}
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
            <button className="chip-btn" type="button" onClick={() => { setMessages([]); setLastError(null); setHintLevel(1); }}>清空</button>
          </div>
        </div>
      )}
    </section>
  );
}

export const TutorPanel = memo(TutorPanelImpl);
