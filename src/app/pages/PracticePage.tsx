/**
 * PracticePage — 阶段11 交互式绘图练习与智能纠错。
 * 真实二维画布：直线/端点吸附/网格吸附/水平垂直约束/粗实线/虚线/辅助线/橡皮/撤销/重做/清空。
 * 提交后经 normalize2d 标准化 + PracticeJudge 确定性判题（六类错误+可解释评分+多解边界）。
 * 反馈颜色/线型区分并与三维模型对应部位联动。四模式：自主练习/分步提示/答案对照/错题记录。
 * 进度与错题仅存本机 localStorage，不跨设备同步。
 */
import { lazy, Suspense, useEffect, useMemo, useRef, useState } from 'react';
import { useSearchParams } from 'react-router-dom';
import { BANK } from '../../engines/ProblemBank';
import { useBankProblem } from '../useBankProblem';
import type { JudgeItem } from '../../engines/PracticeJudge';
import type { RawSeg } from '../../core/normalize2d';
import type { Point2 } from '../../core/types';
import { storage, type DrawAssistance, type DrawSave } from '../../engines/StorageService';
import { MiniView } from '../components/MiniView';
import { AiAnalysis } from '../components/AiAnalysis';
import { KnownViews, VIEW_NAME } from '../components/KnownViews';
import { linkedEdge, matchedReference, practiceAdvice, practiceReferences, referenceModel, submitPractice, type PracticeSubmission } from '../practiceFeedback';
import { PracticeHistory } from '../components/PracticeHistory';
import { CoordinateEntry } from '../components/CoordinateEntry';
import './PracticePage.css';
const ModelViewer = lazy(() => import('../components/ModelViewer'));

const GRID = 5;
type Mode = 'draw' | 'hint' | 'compare' | 'wrong';
type Tool = 'line' | 'erase';
type Round = { problemId: string; restored?: RawSeg[]; key: number };
type StartRound = (problemId: string, restored?: RawSeg[]) => void;

/* 画布恒白底（主题无关），故固定使用白底对比度 ≥3:1 的图形语义色，与 styles.css 令牌同名 */
const KIND_COLOR: Record<string, string> = {
  correct: '#15803d',
  missing: '#b91c1c',
  extra: '#b45309',
  position: '#6d28d9',
  linetype: '#1d4ed8',
  projection: '#0369a1',
};
const KIND_LABEL: Record<string, string> = {
  correct: '正确', missing: '缺失', extra: '多余', position: '位置/尺寸', linetype: '线型', projection: '投影对应',
};

export function PracticePage() {
  const [searchParams] = useSearchParams();
  const initial = searchParams.get('problem');
  return <PracticeRounds key={initial} initial={initial && BANK.some(x => x.id === initial) ? initial : 'GM-03'} />;
}

function PracticeRounds({ initial }: { initial: string }) {
  const [round, setRound] = useState<Round>({ problemId: initial, key: 0 });
  // New rounds also reset pointer capture, in-progress strokes, undo/redo, hints
  // and the lifetime of the current AI request, even when reviewing the same problem.
  const start: StartRound = (problemId, restored) => {
    if (!BANK.some(p => p.id === problemId)) return;
    setRound(previous => ({ problemId, restored, key: previous.key + 1 }));
  };
  return <PracticeRound key={round.key} round={round} start={start} />;
}

function PracticeRound({ round, start }: { round: Round; start: StartRound }) {
  const { problemId } = round;
  const [mode, setMode] = useState<Mode>('draw');
  const [tool, setTool] = useState<Tool>('line');
  const [lineType, setLineType] = useState<'visible' | 'hidden' | 'center'>('visible');
  const [gridSnap, setGridSnap] = useState(true);
  const [endSnap, setEndSnap] = useState(true);
  const [ortho, setOrtho] = useState(true);
  const [segs, setSegs] = useState<RawSeg[]>(round.restored ?? []);
  const [undoStack, setUndoStack] = useState<RawSeg[][]>([]);
  const [redoStack, setRedoStack] = useState<RawSeg[][]>([]);
  const [draft, setDraft] = useState<{ a: Point2; b: Point2 } | null>(null);
  const [submission, setSubmission] = useState<PracticeSubmission | null>(null);
  const [pending, setPending] = useState<{ segments: RawSeg[]; assistance: DrawAssistance } | null>(null);
  const [hintIdx, setHintIdx] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const [marked, setMarked] = useState<JudgeItem | null>(null);
  const [assistance, setAssistance] = useState<DrawAssistance>(round.restored ? 'review' : 'independent');
  const [save, setSave] = useState<DrawSave | null>(null);
  const writes = useRef(new WeakMap<RawSeg[], { id: string; assistance: DrawAssistance }>());
  const [progress, setProgress] = useState(() => storage.getDrawProgress());
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStart = useRef<Point2 | null>(null);
  const [zoom, setZoom] = useState(1);
  const eraseTarget = useRef<RawSeg | null>(null);
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const draftRef = useRef<{ a: Point2; b: Point2 } | null>(null);

  const problem = BANK.find((p) => p.id === problemId)!;
  const loaded = useBankProblem(problem);
  const references = useMemo(() => practiceReferences(loaded), [loaded]);
  const reference = submission ? matchedReference(submission) : references[0] ?? null;
  const result = reference ? submission?.result : null;
  const bundle = useMemo(() => referenceModel(reference), [reference]);
  const highlight = useMemo(() => marked && reference && bundle ? linkedEdge(reference.graphic, marked) : null,
    [reference, bundle, marked]);
  // extractView already includes the center-line extensions in the local mm
  // origin. Use a common paper extent and leave room for the outer stroke width.
  const W = Math.max(...references.map(r => r.graphic.w));
  const H = Math.max(...references.map(r => r.graphic.h));
  const paperW = (W + 4) / zoom;
  const paperH = (H + 4) / zoom;

  const invalidate = () => {
    setPending(null);
    setSubmission(null);
    setSave(null);
    setMarked(null);
    setShowAnswer(false);
    if (mode === 'compare') setMode('draw');
  };

  const changeMode = (next: Mode) => {
    setMode(next);
    setShowAnswer(next === 'compare' && !!reference);
    if (next === 'compare' && reference) setAssistance('answer');
    if (next === 'hint' && assistance === 'independent') setAssistance('hint');
    if (next === 'wrong') {
      setPending(null);
      clearDraft();
      setMarked(null);
    }
  };

  const snap = (p: Point2, exclude?: Point2): Point2 => {
    let q = { ...p };
    let snapped = false;
    if (endSnap) {
      let best: Point2 | null = null;
      let bd = 2.0;
      for (const s of segs) {
        for (const e of [s.a, s.b]) {
          if (exclude && Math.hypot(e.x - exclude.x, e.y - exclude.y) < 0.01) continue;
          const d = Math.hypot(e.x - q.x, e.y - q.y);
          if (d < bd) { bd = d; best = e; }
        }
      }
      if (best) { q = { ...best }; snapped = true; }
    }
    if (gridSnap && !snapped) q = { x: Math.round(q.x / GRID) * GRID, y: Math.round(q.y / GRID) * GRID };
    if (ortho && dragStart.current) {
      const dx = Math.abs(q.x - dragStart.current.x);
      const dy = Math.abs(q.y - dragStart.current.y);
      if (dx > dy) q = { x: q.x, y: dragStart.current.y };
      else q = { x: dragStart.current.x, y: q.y };
    }
    return q;
  };

  const toMM = (e: React.PointerEvent): Point2 => {
    const svg = svgRef.current!;
    const ctm = svg.getScreenCTM();
    if (!ctm) return { x: 0, y: 0 };
    const pt = svg.createSVGPoint();
    pt.x = e.clientX;
    pt.y = e.clientY;
    const p = pt.matrixTransform(ctm.inverse());
    return { x: p.x, y: p.y };
  };

  const pushSegs = (next: RawSeg[]) => {
    invalidate();
    setUndoStack((u) => [...u, segs]);
    setRedoStack([]);
    setSegs(next);
  };

  const clearDraft = () => {
    dragStart.current = null;
    draftRef.current = null;
    eraseTarget.current = null;
    pointers.current.clear();
    pinch.current = null;
    setDraft(null);
  };

  useEffect(() => {
    window.addEventListener('blur', clearDraft);
    return () => window.removeEventListener('blur', clearDraft);
  }, []);

  const onDown = (e: React.PointerEvent<SVGSVGElement>) => {
    if (e.button !== 0 || (e.pointerType === 'touch' && !e.isPrimary && !pointers.current.size)) return;
    // Preserve click targeting on feedback lines. The paper captures drawing
    // gestures so lifting just outside an edge still ends the same stroke.
    const target = e.target as Element;
    try { (target.matches('line[role=button]') ? target : e.currentTarget).setPointerCapture(e.pointerId); }
    catch { /* Some devices can lose capture before pointerdown is delivered. */ }
    if (pending) setPending(null);
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size > 2) return;
    if (pointers.current.size === 2) {
      eraseTarget.current = null;
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
      dragStart.current = null;
      draftRef.current = null;
      setDraft(null);
      return;
    }
    const p = toMM(e);
    if (tool === 'erase') {
      let best = -1;
      let bd = 2.0;
      segs.forEach((s, i) => {
        const d = distToSeg(p, s.a, s.b);
        if (d < bd) { bd = d; best = i; }
      });
      // Commit on release only. A second touch or a system cancel is never a delete.
      eraseTarget.current = segs[best] ?? null;
      return;
    }
    const a = snap(p);
    dragStart.current = a;
    draftRef.current = { a, b: a };
    setDraft({ a, b: a });
  };

  const onMove = (e: React.PointerEvent) => {
    const previous = pointers.current.get(e.pointerId);
    if (!previous) return;
    if (eraseTarget.current && Math.hypot(e.clientX - previous.x, e.clientY - previous.y) > 9) eraseTarget.current = null;
    if (!eraseTarget.current) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size >= 2 && pinch.current) {
      const [a, b] = [...pointers.current.values()];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d > 8 && pinch.current.d > 8) {
        const z = Math.min(6, Math.max(0.5, pinch.current.z * (d / pinch.current.d)));
        setZoom(z);
      }
      return;
    }
    if (pinch.current) return;
    if (!dragStart.current) return;
    const dr = { a: dragStart.current, b: snap(toMM(e), dragStart.current) };
    if ((submission || showAnswer) && Math.hypot(dr.a.x - dr.b.x, dr.a.y - dr.b.y) > 1) invalidate();
    draftRef.current = dr;
    setDraft(dr);
  };

  const onUp = (e: React.PointerEvent) => {
    const pointer = pointers.current.get(e.pointerId);
    if (!pointer) return;
    pointers.current.delete(e.pointerId);
    if (pinch.current) {
      if (!pointers.current.size) clearDraft();
      return;
    }
    const target = eraseTarget.current;
    const a = dragStart.current;
    if (target && segs.includes(target) && Math.hypot(e.clientX - pointer.x, e.clientY - pointer.y) <= 9) {
      pushSegs(segs.filter(s => s !== target));
    } else if (a && draftRef.current) {
      // Some pens deliver the last position only with pointerup.
      const b = snap(toMM(e), a);
      if (Math.hypot(b.x - a.x, b.y - a.y) > 1) pushSegs([...segs, { a, b, type: lineType }]);
    }
    clearDraft();
  };

  const undo = () => {
    if (undoStack.length === 0) return;
    clearDraft();
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, segs]);
    setSegs(prev);
    invalidate();
  };
  const redo = () => {
    if (redoStack.length === 0) return;
    clearDraft();
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, segs]);
    setSegs(next);
    invalidate();
  };

  const grade = (aid: DrawAssistance) => {
    if (!loaded.solver || !references.length || segs.length === 0 || (result && save === 'saved')) return;
    const snapshot = submission && result ? submission : submitPractice(loaded, segs);
    setSubmission(snapshot);
    setMarked(null);
    setZoom(1);
    if (!matchedReference(snapshot)) return;
    let attempt = writes.current.get(segs);
    if (!attempt) {
      attempt = { id: `d${Date.now()}-${Math.random().toString(36).slice(2)}`, assistance: aid };
      writes.current.set(segs, attempt);
    }
    const status = storage.addDrawRecord({
      ...attempt, problemId: snapshot.problem.id, problemName: snapshot.problem.name,
      score: snapshot.result.score, counts: snapshot.result.counts, segments: snapshot.segments,
    });
    setSave(status);
    setProgress(storage.getDrawProgress());
  };

  // Never grade the provisional default projection while other answers are still
  // being verified. The immutable line array identifies the submitted revision.
  const submit = () => {
    if (!loaded.solver) setPending({ segments: segs, assistance });
    else grade(assistance);
  };
  useEffect(() => {
    if (!pending || !loaded.solver) return;
    setPending(null);
    if (pending.segments === segs && !draftRef.current) grade(pending.assistance);
  }, [pending, loaded.solver, segs]);

  if (!references.length) {
    return <div className="page practice-page">
      <p className="tutor-err" role="alert">本题参考图不完整，请重新载入题目后重新提交判题。</p>
      <button type="button" className="chip-btn" onClick={() => start(problemId)}>重新载入题目</button>
    </div>;
  }

  const locate = (item: JudgeItem) => {
    setMarked(item);
    setZoom(1);
  };

  return (
    <div className="page practice-page">
      <div className="page-head">
        <div>
          <h2>绘图练习</h2>
          <p className="page-sub">补画{VIEW_NAME[problem.targetView]} · {problem.dims}</p>
          {problem.insufficient && <p className="practice-boundary">主视图不能确定宽度。本次按示例宽度 {problem.params.W} mm、贯通缺口练习。</p>}
          {problem.silhouetteOnly && <p className="practice-boundary">仅知外轮廓，按已验证的多解判分。</p>}
        </div>
      </div>

      <div className="practice-toolbar">
        <select autoFocus={round.key > 0} value={problemId} onChange={e => start(e.target.value)} aria-label="练习题">
          {BANK.map((p) => <option key={p.id} value={p.id}>{p.id} {p.name}（最佳 {progress[p.id] ?? 0} 分）</option>)}
        </select>
        <div className="seg-group" role="group" aria-label="模式">
          {(['draw', 'hint', 'compare', 'wrong'] as Mode[]).map((m) => (
            <button key={m} className={`seg-btn${mode === m ? ' on' : ''}`} type="button" aria-pressed={mode === m} onClick={() => changeMode(m)}>
              {m === 'draw' ? '自主练习' : m === 'hint' ? '分步提示' : m === 'compare' ? '答案对照' : '错题记录'}
            </button>
          ))}
        </div>
      </div>

      {mode !== 'wrong' && (
        <div className="practice-body">
          <div className="practice-left">
            <KnownViews problem={problem} drawing={loaded.drawing} />
            <div className="practice-tools">
              <div className="seg-group" role="group" aria-label="工具">
                <button className={`seg-btn${tool === 'line' ? ' on' : ''}`} aria-pressed={tool === 'line'} type="button" onClick={() => setTool('line')}>直线</button>
                <button className={`seg-btn${tool === 'erase' ? ' on' : ''}`} aria-pressed={tool === 'erase'} type="button" onClick={() => setTool('erase')}>橡皮</button>
              </div>
              <select value={lineType} onChange={(e) => setLineType(e.target.value as RawSeg['type'])} aria-label="线型">
                <option value="visible">粗实线</option>
                <option value="hidden">虚线</option>
                <option value="center">辅助/点画线</option>
              </select>
              <label className="check-row"><input type="checkbox" checked={gridSnap} onChange={(e) => setGridSnap(e.target.checked)} />网格吸附</label>
              <label className="check-row"><input type="checkbox" checked={endSnap} onChange={(e) => setEndSnap(e.target.checked)} />端点吸附</label>
              <label className="check-row"><input type="checkbox" checked={ortho} onChange={(e) => setOrtho(e.target.checked)} />水平垂直约束</label>
              <button className="chip-btn" type="button" onClick={undo} disabled={undoStack.length === 0}>撤销</button>
              <button className="chip-btn" type="button" onClick={redo} disabled={redoStack.length === 0}>重做</button>
              <button className="chip-btn" type="button" onClick={() => pushSegs([])}>清空</button>
              <button className="chip-btn" type="button" aria-label="放大画布" onClick={() => setZoom((z) => Math.min(6, z * 1.25))}>＋</button>
              <button className="chip-btn" type="button" aria-label="缩小画布" onClick={() => setZoom((z) => Math.max(0.5, z / 1.25))}>−</button>
              <button className="chip-btn" type="button" onClick={() => setZoom(1)}>复位视图</button>
              <button className="primary-btn small" type="button" onClick={submit} disabled={segs.length === 0 || !!draft || !!pending}>提交判题</button>
              <CoordinateEntry type={lineType} width={W} height={H} add={seg => pushSegs([...segs, seg])} />
            </div>
            {pending && <p className="panel-hint" role="status">正在验证，完成后自动判题。改图或换题将取消。</p>}
            {submission && !reference && <p role="alert" className="tutor-err">判分参考图不完整，请重新提交判题。</p>}
            {save === 'history-failed' && <p role="alert" className="tutor-err">本次评分有效，但记录未能保存到本机。请检查存储空间或权限后再次提交。</p>}
            {save === 'progress-failed' && <p role="alert" className="tutor-err">作答已保存，最高分未能保存。请检查本机存储后再次提交。</p>}
            <div className="practice-readout">
              <span>每格 {GRID} mm · {Math.round(zoom * 100)}%</span>
              <span>{draft ? coordinates(draft) : `已画 ${segs.length} 段`}</span>
            </div>
            <div className="practice-paper"><svg
              ref={svgRef}
              className="practice-canvas"
              viewBox={`${(W - paperW) / 2} ${(H - paperH) / 2} ${paperW} ${paperH}`}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={clearDraft}
              onLostPointerCapture={e => { if (pointers.current.has(e.pointerId)) clearDraft(); }}
              onPointerLeave={e => {
                if (pointers.current.has(e.pointerId) && !e.buttons) clearDraft();
              }}
              aria-label="第三视图绘图画布"
            >
              <defs>
                {[GRID, GRID * 5].map(size => (
                  <pattern key={size} id={`practice-grid-${size}`} patternUnits="userSpaceOnUse" width={size} height={size}>
                    <path d={`M0 ${size}V0H${size}`} fill="none" stroke={size === GRID ? '#cbd1da' : '#9eacbd'}
                      vectorEffect="non-scaling-stroke" strokeWidth={1.5} />
                  </pattern>
                ))}
              </defs>
              {[GRID, GRID * 5].map(size => (
                <rect key={size} x={-W * 5} y={-H * 5} width={W * 11} height={H * 11} fill={`url(#practice-grid-${size})`} />
              ))}
              {showAnswer && reference?.graphic.strokes.map((s, i) => {
                const Outline = s.closed ? 'polygon' : 'polyline';
                return <Outline key={`a${i}`} points={s.points.map(p => `${p.x},${p.y}`).join(' ')}
                  fill="none" stroke="#517aaf" strokeWidth={2.5}
                  strokeDasharray={s.type === 'hidden' ? '6 4' : s.type === 'center' ? '10 3 2 3' : undefined} />;
              })}
              {segs.map((s, i) => (
                <line key={i} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke={s.type === 'hidden' ? '#d9822b' : s.type === 'center' ? '#7f9cc4' : '#101418'} strokeWidth={s.type === 'visible' ? 2.5 : 1.8} strokeDasharray={s.type === 'hidden' ? '6 4' : s.type === 'center' ? '10 3 2 3' : undefined} />
              ))}
              {draft && <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} stroke="#3b6fd4" strokeWidth={2} strokeDasharray="5 3" />}
              {result?.items.map((it, i) => (
                <line key={`f${i}`} x1={it.a.x} y1={it.a.y} x2={it.b.x} y2={it.b.y}
                  role="button" tabIndex={0} aria-pressed={marked === it}
                  aria-label={`${KIND_LABEL[it.kind]} · ${it.type === 'center' ? '中心线' : it.type === 'hidden' ? '虚线' : '实线'} ${coordinates(it)}`}
                  stroke={KIND_COLOR[it.kind]} strokeWidth={marked === it ? 5 : 3}
                  strokeDasharray={it.type === 'center' ? '10 3 2 3' : it.type === 'hidden' || it.kind === 'missing' ? '6 4' : undefined}
                  opacity={marked && marked !== it ? 0.32 : 0.9}
                  onClick={() => locate(it)} onKeyDown={e => {
                    if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); locate(it); }
                  }} />
              ))}
            </svg></div>
            <div className="practice-legend">
              {Object.keys(KIND_COLOR).map((k) => (
                <span key={k}><i style={{ background: KIND_COLOR[k] }} />{KIND_LABEL[k]}</span>
              ))}
            </div>
          </div>

          <aside className="practice-right">
            {mode === 'hint' && (
              <div className="card">
                <h3 className="panel-title">分步提示（{hintIdx + 1}/{loaded.plan.steps.length}）</h3>
                <p className="bank-solution">{loaded.plan.steps[hintIdx]?.explanation}</p>
                <div className="bank-actions">
                  <button className="chip-btn" type="button" onClick={() => setHintIdx((i) => Math.max(0, i - 1))}>上一步</button>
                  <button className="chip-btn" type="button" onClick={() => setHintIdx((i) => Math.min(loaded.plan.steps.length - 1, i + 1))}>下一步提示</button>
                </div>
              </div>
            )}
            {mode === 'compare' && reference && (
              <div className="card practice-reference">
                <h3 className="panel-title">答案对照</h3>
                <p className="panel-hint">{result ? '本次判分参考' : '题目参考'} · {reference.name}</p>
                <label className="check-row"><input type="checkbox" checked={showAnswer} onChange={e => setShowAnswer(e.target.checked)} />在画布叠加参考图</label>
                <MiniView graphic={reference.graphic} title="标准答案" />
              </div>
            )}
            {result && submission && (
              <div className="card practice-evaluation">
                <h3 className="panel-title" role="status">评分 {result.score} / 100</h3>
                {result.boundaryNote && <p className="tutor-err">{result.boundaryNote}</p>}
                <ul className="bank-errors practice-errors">
                  {result.items.filter((i) => i.kind !== 'correct').map((it, i) => (
                    <li key={i}>
                      <button className="chip-btn" type="button" aria-pressed={marked === it} onClick={() => locate(it)}>
                        定位{KIND_LABEL[it.kind]} · {coordinates(it)}
                      </button>
                      <div>{it.reason}</div>
                    </li>
                  ))}
                </ul>
                <details>
                  <summary>查看评分依据和容差</summary>
                  <p className="bank-solution">{result.basis}</p>
                </details>
                <AiAnalysis label="AI 给出纠错建议" subject={submission} build={() => practiceAdvice(submission)} />
              </div>
            )}
            <div className="card practice-link">
              <h3 className="panel-title">三维联动</h3>
              <p role="status" className="panel-hint">
                {reference && (result ? reference.name : bundle?.specName)}
                {!bundle ? ' 无法联动三维模型，请查看二维图线。' :
                  marked && (highlight ? ` · 已定位 ${coordinates(marked)}` : ' · 本项没有可确认的对应边，无法联动。已保留二维定位。')}
              </p>
              {bundle && <Suspense fallback={<div className="viewer3d viewer-placeholder" role="status">正在加载三维引擎…</div>}><ModelViewer mesh={bundle.mesh} preserveView displayMode="solid" cameraMode="perspective" gridVisible={false} axesVisible={false} autorotate={false} highlightPoints={highlight} /></Suspense>}
            </div>
          </aside>
        </div>
      )}

      {mode === 'wrong' && <PracticeHistory start={start} />}
    </div>
  );
}

function coordinates({ a, b }: Pick<JudgeItem, 'a' | 'b'>) {
  const point = (p: Point2) => `(${+p.x.toFixed(2)}, ${+p.y.toFixed(2)})`;
  return `${point(a)} → ${point(b)} mm`;
}

function distToSeg(p: Point2, a: Point2, b: Point2): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}
