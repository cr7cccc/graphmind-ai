/**
 * PracticePage — 阶段11 交互式绘图练习与智能纠错。
 * 真实二维画布：直线/端点吸附/网格吸附/水平垂直约束/粗实线/虚线/辅助线/橡皮/撤销/重做/清空。
 * 提交后经 normalize2d 标准化 + PracticeJudge 确定性判题（六类错误+可解释评分+多解边界）。
 * 反馈颜色/线型区分并与三维模型对应部位联动。四模式：自主练习/分步提示/答案对照/错题记录。
 * 进度与错题仅存本机 localStorage，不跨设备同步。
 */
import {lazy, Suspense,  useMemo, useRef, useState } from 'react';
import { Link, useSearchParams } from 'react-router-dom';
import { BANK, loadProblem } from '../../engines/ProblemBank';
import { judgePractice, type JudgeResult } from '../../engines/PracticeJudge';
import type { RawSeg } from '../../core/normalize2d';
import type { Point2, Vec3, ViewId } from '../../core/types';
import { storage } from '../../engines/StorageService';
import { MiniView } from '../components/MiniView';
import { AiAnalysis } from '../components/AiAnalysis';
import { extractView } from '../../core/exercise';
const ModelViewer = lazy(() => import('../components/ModelViewer'));
import { buildBundle } from '../../engines/GeometryEngine';
import { ALL_MODEL_LIBRARY } from '../../core/library';

const SCALE = 6;
const GRID = 5;
type Mode = 'draw' | 'hint' | 'compare' | 'wrong';
type Tool = 'line' | 'erase';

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
  // 直达某题：/practice?problem=GM-07（首页案例卡、题库与学习记录均可跳转至此）
  const initial = searchParams.get('problem');
  const [problemId, setProblemId] = useState(
    initial && BANK.some((x) => x.id === initial) ? initial : 'GM-03',
  );
  const [mode, setMode] = useState<Mode>('draw');
  const [tool, setTool] = useState<Tool>('line');
  const [lineType, setLineType] = useState<'visible' | 'hidden' | 'center'>('visible');
  const [gridSnap, setGridSnap] = useState(true);
  const [endSnap, setEndSnap] = useState(true);
  const [ortho, setOrtho] = useState(true);
  const [segs, setSegs] = useState<RawSeg[]>([]);
  const [undoStack, setUndoStack] = useState<RawSeg[][]>([]);
  const [redoStack, setRedoStack] = useState<RawSeg[][]>([]);
  const [draft, setDraft] = useState<{ a: Point2; b: Point2 } | null>(null);
  const [result, setResult] = useState<JudgeResult | null>(null);
  const [hintIdx, setHintIdx] = useState(0);
  const [showAnswer, setShowAnswer] = useState(false);
  const [highlight, setHighlight] = useState<Vec3[] | null>(null);
  const [history, setHistory] = useState(() => storage.getDrawHistory());
  const svgRef = useRef<SVGSVGElement | null>(null);
  const dragStart = useRef<Point2 | null>(null);
  const [zoom, setZoom] = useState(1);
  const [pan, setPan] = useState<{ x: number; y: number }>({ x: 0, y: 0 });
  const pinch = useRef<{ d: number; z: number } | null>(null);
  const pointers = useRef<Map<number, { x: number; y: number }>>(new Map());
  const draftRef = useRef<{ a: Point2; b: Point2 } | null>(null);

  const problem = BANK.find((p) => p.id === problemId)!;
  const loaded = useMemo(() => loadProblem(problem), [problem]);
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === problem.specId)!;
  const bundle = useMemo(() => buildBundle(spec, problem.params), [spec, problem]);
  const answers = useMemo(() => {
    const base = [loaded.answer];
    if (loaded.solver && loaded.solver.candidates.length > 1) {
      for (const c of loaded.solver.candidates) base.push(c.missingView);
    }
    return base;
  }, [loaded]);

  const W = loaded.answer.w;
  const H = loaded.answer.h;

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
    setUndoStack((u) => [...u, segs]);
    setRedoStack([]);
    setSegs(next);
    setResult(null);
  };

  const onDown = (e: React.PointerEvent) => {
    pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
    if (pointers.current.size === 2) {
      const [a, b] = [...pointers.current.values()];
      pinch.current = { d: Math.hypot(a.x - b.x, a.y - b.y), z: zoom };
      dragStart.current = null;
      draftRef.current = null;
      return;
    }
    const p = toMM(e);
    try { (e.target as Element).setPointerCapture(e.pointerId); } catch { /* 合成指针无 active pointer 时忽略 */ }
    if (tool === 'erase') {
      let best = -1;
      let bd = 2.0;
      segs.forEach((s, i) => {
        const d = distToSeg(p, s.a, s.b);
        if (d < bd) { bd = d; best = i; }
      });
      if (best >= 0) pushSegs(segs.filter((_, i) => i !== best));
      return;
    }
    const a = snap(p);
    dragStart.current = a;
    draftRef.current = { a, b: a };
    setDraft({ a, b: a });
  };

  const onMove = (e: React.PointerEvent) => {
    if (pointers.current.has(e.pointerId)) pointers.current.set(e.pointerId, { x: e.clientX, y: e.clientY });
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
    draftRef.current = dr;
    setDraft(dr);
  };

  const onUp = (e?: React.PointerEvent) => {
    if (e) pointers.current.delete(e.pointerId);
    if (pointers.current.size < 2) pinch.current = null;
    if (e && dragStart.current === null && draftRef.current === null) return;
    const d = draftRef.current;
    if (d && Math.hypot(d.b.x - d.a.x, d.b.y - d.a.y) > 1) {
      pushSegs([...segs, { a: d.a, b: d.b, type: lineType }]);
    }
    dragStart.current = null;
    draftRef.current = null;
    setDraft(null);
  };

  const undo = () => {
    if (undoStack.length === 0) return;
    const prev = undoStack[undoStack.length - 1];
    setUndoStack((u) => u.slice(0, -1));
    setRedoStack((r) => [...r, segs]);
    setSegs(prev);
    setResult(null);
  };
  const redo = () => {
    if (redoStack.length === 0) return;
    const next = redoStack[redoStack.length - 1];
    setRedoStack((r) => r.slice(0, -1));
    setUndoStack((u) => [...u, segs]);
    setSegs(next);
    setResult(null);
  };

  const submit = () => {
    const res = judgePractice(segs, answers, {
      targetView: problem.targetView,
      exhaustive: loaded.solver ? loaded.solver.exhausted : true,
    });
    setResult(res);
    storage.addDrawRecord({
      problemId: problem.id,
      problemName: problem.name,
      score: res.score,
      counts: res.counts,
      segments: segs.map((s) => ({ a: s.a, b: s.b, type: s.type })),
    });
    setHistory(storage.getDrawHistory());
  };

  const linkItem = (a: Point2, b: Point2) => {
    for (const s of loaded.answer.strokes) {
      const n = s.points.length;
      const sc = s.closed ? n : n - 1;
      for (let i = 0; i < sc; i++) {
        const p = s.points[i], q = s.points[(i + 1) % n];
        if ((Math.hypot(p.x - a.x, p.y - a.y) < 2 && Math.hypot(q.x - b.x, q.y - b.y) < 2) || (Math.hypot(p.x - b.x, p.y - b.y) < 2 && Math.hypot(q.x - a.x, q.y - a.y) < 2)) {
          setHighlight(s.source3D && s.source3D.length > 1 ? s.source3D : null);
          return;
        }
      }
    }
    setHighlight(null);
  };

  const progress = storage.getDrawProgress();

  return (
    <div className="page practice-page">
      <div className="page-head">
        <h2>绘图练习 · 智能纠错</h2>
        <p className="page-sub">根据已知两视图自行绘制第三视图；提交后确定性几何判题（六类错误+公开评分依据），反馈与三维模型联动。进度与错题仅存本机，不跨设备同步。</p>
      </div>

      <div className="practice-toolbar">
        <select value={problemId} onChange={(e) => { setProblemId(e.target.value); setSegs([]); setUndoStack([]); setRedoStack([]); setResult(null); setHintIdx(0); }} aria-label="练习题">
          {BANK.map((p) => <option key={p.id} value={p.id}>{p.id} {p.name}（最佳 {progress[p.id] ?? 0} 分）</option>)}
        </select>
        <div className="seg-group" role="group" aria-label="模式">
          {(['draw', 'hint', 'compare', 'wrong'] as Mode[]).map((m) => (
            <button key={m} className={`seg-btn${mode === m ? ' on' : ''}`} type="button" onClick={() => setMode(m)}>
              {m === 'draw' ? '自主练习' : m === 'hint' ? '分步提示' : m === 'compare' ? '答案对照' : '错题记录'}
            </button>
          ))}
        </div>
      </div>

      {mode !== 'wrong' && (
        <div className="practice-body">
          <div className="practice-left">
            <div className="bank-known-views">
              {problem.knownViews.map((v) => (
                <figure key={v}>
                  <MiniView graphic={extractView(loaded.drawing, v)} title={v} />
                  <figcaption>{v === 'front' ? '主视图' : v === 'top' ? '俯视图' : '左视图'}</figcaption>
                </figure>
              ))}
            </div>
            <div className="practice-tools">
              <div className="seg-group" role="group" aria-label="工具">
                <button className={`seg-btn${tool === 'line' ? ' on' : ''}`} type="button" onClick={() => setTool('line')}>直线</button>
                <button className={`seg-btn${tool === 'erase' ? ' on' : ''}`} type="button" onClick={() => setTool('erase')}>橡皮</button>
              </div>
              <select value={lineType} onChange={(e) => setLineType(e.target.value as 'visible')} aria-label="线型">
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
              <button className="chip-btn" type="button" onClick={() => { setZoom(1); setPan({ x: 0, y: 0 }); }}>复位视图</button>
              <button className="primary-btn small" type="button" onClick={submit} disabled={segs.length === 0}>提交判题</button>
            </div>
            <div className="practice-paper"><svg
              ref={svgRef}
              className="practice-canvas"
              viewBox={`${-pan.x} ${-pan.y} ${W / zoom} ${H / zoom}`}
              onPointerDown={onDown}
              onPointerMove={onMove}
              onPointerUp={onUp}
              onPointerCancel={onUp}
              onPointerLeave={onUp}
              aria-label="第三视图绘图画布"
            >
              {Array.from({ length: Math.floor(W / GRID) + 1 }, (_, i) => (
                <line key={`v${i}`} x1={i * GRID} y1={0} x2={i * GRID} y2={H} stroke={i % 5 === 0 ? '#c8cbd1' : '#dedfe3'} strokeWidth={0.25} />
              ))}
              {Array.from({ length: Math.floor(H / GRID) + 1 }, (_, i) => (
                <line key={`h${i}`} x1={0} y1={i * GRID} x2={W} y2={i * GRID} stroke={i % 5 === 0 ? '#c8cbd1' : '#dedfe3'} strokeWidth={0.25} />
              ))}
              {(mode === 'compare' || showAnswer) && loaded.answer.strokes.filter((s) => s.type !== 'center').map((s, i) => (
                <polyline key={`a${i}`} points={s.points.map((p) => `${p.x},${p.y}`).join(' ')} fill="none" stroke="#9db4d0" strokeWidth={0.5} strokeDasharray={s.type === 'hidden' ? '2 1.5' : undefined} />
              ))}
              {segs.map((s, i) => (
                <line key={i} x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} stroke={s.type === 'hidden' ? '#d9822b' : s.type === 'center' ? '#7f9cc4' : '#101418'} strokeWidth={s.type === 'visible' ? 0.8 : 0.5} strokeDasharray={s.type === 'hidden' ? '3 2' : s.type === 'center' ? '6 2 1.5 2' : undefined} />
              ))}
              {draft && <line x1={draft.a.x} y1={draft.a.y} x2={draft.b.x} y2={draft.b.y} stroke="#3b6fd4" strokeWidth={0.6} strokeDasharray="2 1" />}
              {result && result.items.map((it, i) => (
                <line key={`f${i}`} x1={it.a.x} y1={it.a.y} x2={it.b.x} y2={it.b.y} stroke={KIND_COLOR[it.kind]} strokeWidth={1.1} strokeDasharray={it.kind === 'missing' ? '3 2' : undefined} opacity={0.85} onClick={() => linkItem(it.a, it.b)} style={{ cursor: 'pointer' }} />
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
            {mode === 'compare' && (
              <div className="card">
                <h3 className="panel-title">答案对照</h3>
                <label className="check-row"><input type="checkbox" checked={showAnswer} onChange={(e) => setShowAnswer(e.target.checked)} />在画布叠加标准答案</label>
                <MiniView graphic={loaded.answer} title="标准答案" />
              </div>
            )}
            {result && (
              <div className="card">
                <h3 className="panel-title">评分 {result.score} / 100</h3>
                <p className="bank-solution">{result.basis}</p>
                {result.boundaryNote && <p className="tutor-err">{result.boundaryNote}</p>}
                <ul className="bank-errors">
                  {result.items.filter((i) => i.kind !== 'correct').map((it, i) => (
                    <li key={i}><b style={{ color: KIND_COLOR[it.kind] }}>{KIND_LABEL[it.kind]}</b>：{it.reason}（({it.a.x.toFixed(0)},{it.a.y.toFixed(0)})→({it.b.x.toFixed(0)},{it.b.y.toFixed(0)})）</li>
                  ))}
                </ul>
                <p className="panel-hint">点击画布上的反馈线可联动三维对应部位。</p>
                <AiAnalysis label="AI 给出纠错建议" subject={result} build={() => ({
                  feature: 'practice',
                  text: JSON.stringify({
                    problem: loaded.problem.name,
                    target: loaded.problem.targetView,
                    score: result.score,
                    basis: result.basis,
                    scope: result.boundaryNote,
                    errors: result.items.filter((item) => item.kind !== 'correct').slice(0, 24).map(({ kind, reason, a, b }) => ({ kind, reason, a, b })),
                  }),
                })} />
              </div>
            )}
            <div className="card">
              <h3 className="panel-title">三维联动</h3>
              <Suspense fallback={<div className="viewer3d viewer-placeholder" role="status">正在加载三维引擎…</div>}><ModelViewer mesh={bundle.mesh} preserveView displayMode="solid" cameraMode="perspective" gridVisible={false} axesVisible={false} autorotate={false} highlightPoints={highlight} /></Suspense>
            </div>
          </aside>
        </div>
      )}

      {mode === 'wrong' && (
        <div className="card">
          <h3 className="panel-title">错题记录（本机，不跨设备同步）</h3>
          {history.length === 0 && <p className="empty-state">暂无记录：提交一次练习后在此回顾。</p>}
          <ul className="bank-errors">
            {history.map((h) => (
              <li key={h.id}>
                <b>{h.problemId} {h.problemName}</b> · {h.score} 分 · {new Date(h.at).toLocaleString()} ·
                缺{h.counts.missing ?? 0}/多{h.counts.extra ?? 0}/位{h.counts.position ?? 0}/线{h.counts.linetype ?? 0}/投{h.counts.projection ?? 0}
                <button className="chip-btn" type="button" onClick={() => { setProblemId(h.problemId); setSegs(h.segments as RawSeg[]); setMode('draw'); setResult(null); }}>回顾重画</button>
              </li>
            ))}
          </ul>
        </div>
      )}
    </div>
  );
}

function distToSeg(p: Point2, a: Point2, b: Point2): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}
