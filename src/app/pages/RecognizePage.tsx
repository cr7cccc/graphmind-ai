/**
 * RecognizePage — 阶段09 上传·识别·交互式校正·求解。
 *
 * 真实流程：上传(JPG/PNG/WebP, ≤8MB) → 预览/旋转/裁剪/缩放 → 标记三视图区域 →
 * 确定性 CV 识别候选直线/端点/交点/虚线（Otsu+Hough，见 imagecv）→ 原图叠加检查 →
 * 手动增/删/移/改线段与尺寸录入 → 不确定项必须确认 → 确认后交第三视图求解引擎 →
 * 展示候选/缺失视图/验证结果。
 *
 * 自动识别使用本地确定性 CV。用户可主动将缩放预览交给已配置的视觉模型获取校正建议。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { binarize, otsu, recognize, type BinaryImage, type DetectedSegment } from '../../core/imagecv';
import { type SolverOutcome, type ViewCombo } from '../../engines/ThirdViewSolver';
import { runSolver, SOLVER_CANCELLED, type SolverHandle } from '../solverRunner';
import type { ViewId } from '../../core/types';
import type { ViewGraphic } from '../../core/exercise';
import { MiniView } from '../components/MiniView';
import { AiAnalysis } from '../components/AiAnalysis';
import { explainSolver } from '../aiGeometry';
import { useAi } from '../ai';

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_DIM = 1200;
const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];

interface Seg extends DetectedSegment {
  id: number;
  view: ViewId;
  confirmed: boolean;
}

interface Region {
  x: number;
  y: number;
  w: number;
  h: number;
}

interface DrawingWork {
  image: HTMLImageElement;
  rotation: number;
  bin: BinaryImage;
  canvas: HTMLCanvasElement;
}

type Mode = 'inspect' | 'add' | 'move' | 'region';
type UploadPhase = 'empty' | 'loading' | 'ready' | 'failed';

const VIEW_LABEL: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };

export function RecognizePage() {
  const { available: aiAvailable } = useAi();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const [work, setWork] = useState<DrawingWork | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('empty');
  const canUseWork = work !== null && uploadPhase === 'ready';
  const [zoom, setZoom] = useState(1);
  const [regions, setRegions] = useState<Record<ViewId, Region | null>>({ front: null, top: null, left: null });
  const [regionEdit, setRegionEdit] = useState<ViewId>('front');
  const [segs, setSegs] = useState<Seg[]>([]);
  const [mode, setMode] = useState<Mode>('inspect');
  const [selected, setSelected] = useState<number | null>(null);
  const [dims, setDims] = useState({ L: '', W: '', H: '' });
  const [scaleManual, setScaleManual] = useState('');
  const [outcome, setOutcome] = useState<SolverOutcome | null>(null);
  const solveRef = useRef<SolverHandle | null>(null);
  const readRef = useRef<AbortController | null>(null);
  const recognizeTimer = useRef<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  useEffect(() => () => {
    const handle = solveRef.current;
    solveRef.current = null;
    handle?.cancel();
    readRef.current?.abort();
    if (recognizeTimer.current !== null) window.clearTimeout(recognizeTimer.current);
  }, []);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const visionSubject = useMemo(() => ({ work, regions, dims, segs }), [work, regions, dims, segs]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ kind: 'region' | 'move'; start: { x: number; y: number }; segId?: number; end?: 'a' | 'b' } | null>(null);
  const addPending = useRef<{ x: number; y: number } | null>(null);
  const nextId = useRef(1);

  const stopDrawingTasks = () => {
    const handle = solveRef.current;
    solveRef.current = null;
    handle?.cancel();
    if (recognizeTimer.current !== null) window.clearTimeout(recognizeTimer.current);
    recognizeTimer.current = null;
    dragRef.current = null;
    addPending.current = null;
    setBusy(false);
  };

  const replaceWork = (next: DrawingWork) => {
    const { w, h } = next.bin;
    setWork(next);
    setRegions({
      front: { x: w * 0.05, y: h * 0.05, w: w * 0.42, h: h * 0.42 },
      top: { x: w * 0.05, y: h * 0.52, w: w * 0.42, h: h * 0.42 },
      left: { x: w * 0.53, y: h * 0.05, w: w * 0.42, h: h * 0.42 },
    });
    setSegs([]);
    setSelected(null);
    setNotes([]);
    setOutcome(null);
    nextId.current = 1;
  };

  const onFile = async (file: File) => {
    readRef.current?.abort();
    const read = new AbortController();
    readRef.current = read;
    stopDrawingTasks();
    setUploadPhase('loading');
    setError(null);
    setStatus('读取图片…');
    try {
      if (!ACCEPT.includes(file.type)) throw new Error(`格式不支持：${file.type || file.name}。仅接受 JPG / PNG / WebP。`);
      if (file.size > MAX_BYTES) throw new Error(`图片体积 ${(file.size / 1024 / 1024).toFixed(1)} MB 超过 8 MB 限制，请压缩后重试。`);
      const image = await decodeDrawing(file, read.signal);
      if (read.signal.aborted || readRef.current !== read) return;
      const next = prepareDrawing(image, 0);
      replaceWork(next);
      setDims({ L: '', W: '', H: '' });
      setScaleManual('');
      setZoom(1);
      setRegionEdit('front');
      setMode('inspect');
      setUploadPhase('ready');
      setStatus(`图片已载入：${file.name}`);
    } catch (failure) {
      if (read.signal.aborted || readRef.current !== read) return;
      setError(`上传失败：${failure instanceof Error ? failure.message : String(failure)}`);
      setUploadPhase('failed');
      setStatus('');
    } finally {
      if (readRef.current === read) readRef.current = null;
    }
  };

  const rotateDrawing = () => {
    if (!canUseWork || readRef.current) return;
    try {
      const next = prepareDrawing(work.image, (work.rotation + 90) % 360);
      stopDrawingTasks();
      replaceWork(next);
      setStatus('');
      setError(null);
    } catch (failure) {
      setError(`旋转失败：${failure instanceof Error ? failure.message : String(failure)}`);
    }
  };

  // 绘制叠加
  useEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !work) return;
    const dpr = 1;
    cv.width = work.bin.w * dpr;
    cv.height = work.bin.h * dpr;
    const ctx = cv.getContext('2d');
    if (!ctx) return;
    ctx.drawImage(work.canvas, 0, 0);
    // 区域
    (Object.keys(regions) as ViewId[]).forEach((v) => {
      const r = regions[v];
      if (!r) return;
      ctx.strokeStyle = v === regionEdit ? '#3b6fd4' : '#9db4d0';
      ctx.lineWidth = 1.5;
      ctx.setLineDash([6, 4]);
      ctx.strokeRect(r.x, r.y, r.w, r.h);
      ctx.setLineDash([]);
      ctx.fillStyle = '#3b6fd4';
      ctx.font = '12px sans-serif';
      ctx.fillText(VIEW_LABEL[v], r.x + 4, r.y + 14);
    });
    // 线段
    for (const s of segs) {
      ctx.strokeStyle = s.uncertain && !s.confirmed ? '#d0453c' : s.kind === 'dashed' ? '#d9822b' : s.kind === 'center' ? '#7f9cc4' : '#2f9e63';
      ctx.lineWidth = s.id === selected ? 3 : 2;
      ctx.setLineDash(s.kind === 'dashed' ? [6, 4] : s.kind === 'center' ? [14, 5, 3, 5] : []);
      ctx.beginPath();
      ctx.moveTo(s.a.x, s.a.y);
      ctx.lineTo(s.b.x, s.b.y);
      ctx.stroke();
      ctx.setLineDash([]);
      ctx.fillStyle = ctx.strokeStyle;
      for (const p of [s.a, s.b]) {
        ctx.beginPath();
        ctx.arc(p.x, p.y, s.id === selected ? 4 : 2.5, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  }, [work, regions, segs, selected, regionEdit]);

  const toImage = (e: React.PointerEvent): { x: number; y: number } => {
    const cv = canvasRef.current!;
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * work!.bin.w, y: ((e.clientY - r.top) / r.height) * work!.bin.h };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canUseWork || readRef.current) return;
    const p = toImage(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (mode === 'region') {
      dragRef.current = { kind: 'region', start: p };
      return;
    }
    if (mode === 'add') {
      if (!addPending.current) {
        addPending.current = p;
      } else {
        const a = addPending.current;
        addPending.current = null;
        if (Math.hypot(p.x - a.x, p.y - a.y) >= 4) {
          const view = viewAt(p, regions) ?? regionEdit;
          setSegs((list) => [...list, { id: nextId.current++, a, b: p, kind: 'solid', confidence: 1, uncertain: false, votes: 0, view, confirmed: true }]);
        }
      }
      return;
    }
    // inspect / move：命中检测
    let hit: { id: number; end: 'a' | 'b' } | null = null;
    for (const s of segs) {
      for (const end of ['a', 'b'] as const) {
        if (Math.hypot(s[end].x - p.x, s[end].y - p.y) < 6) hit = { id: s.id, end };
      }
    }
    if (hit && mode === 'move') {
      dragRef.current = { kind: 'move', start: p, segId: hit.id, end: hit.end };
      setSelected(hit.id);
      return;
    }
    let best: number | null = null;
    let bestD = 6;
    for (const s of segs) {
      const d = distToSeg(p, s.a, s.b);
      if (d < bestD) { bestD = d; best = s.id; }
    }
    setSelected(best);
    dragRef.current = null;
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || !canUseWork || readRef.current) return;
    const p = toImage(e);
    if (d.kind === 'region') {
      const x = Math.min(d.start.x, p.x), y = Math.min(d.start.y, p.y);
      setRegions((r) => ({ ...r, [regionEdit]: { x, y, w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) } }));
    } else if (d.kind === 'move' && d.segId !== undefined && d.end) {
      setSegs((list) => list.map((s) => (s.id === d.segId ? { ...s, [d.end!]: p, confirmed: false } : s)));
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    const d = dragRef.current;
    dragRef.current = null;
    if (!d || !work) return;
    void e;
  };

  // 识别
  const runRecognize = () => {
    if (!canUseWork || readRef.current || busy) return;
    setBusy(true);
    setError(null);
    setStatus('识别中（Otsu + Hough）…');
    const t0 = performance.now();
    recognizeTimer.current = window.setTimeout(() => {
      recognizeTimer.current = null;
      try {
        const out: Seg[] = [];
        const allNotes = new Set<string>();
        (Object.keys(regions) as ViewId[]).forEach((v) => {
          const r = regions[v];
          if (!r || r.w < 8 || r.h < 8) return;
          const x0 = Math.max(0, Math.round(r.x)), y0 = Math.max(0, Math.round(r.y));
          const w = Math.min(work.bin.w - x0, Math.round(r.w));
          const h = Math.min(work.bin.h - y0, Math.round(r.h));
          const sub: BinaryImage = { w, h, data: new Uint8Array(w * h) };
          for (let y = 0; y < h; y++) for (let x = 0; x < w; x++) sub.data[y * w + x] = work.bin.data[(y0 + y) * work.bin.w + (x0 + x)];
          const res = recognize(sub);
          res.notes.forEach((n) => allNotes.add(n));
          for (const s of res.segments) {
            out.push({ ...s, id: nextId.current++, a: { x: s.a.x + x0, y: s.a.y + y0 }, b: { x: s.b.x + x0, y: s.b.y + y0 }, view: v, confirmed: !s.uncertain });
          }
        });
        const elapsed = performance.now() - t0;
        if (elapsed > 8000) {
          setError(`识别超时（${(elapsed / 1000).toFixed(1)} s）：请裁剪更小区域或降低图片分辨率后重试。`);
        }
        setSegs(out);
        setNotes([...allNotes]);
        setStatus(out.length ? `识别完成：${out.length} 条候选线段（${out.filter((s) => s.uncertain).length} 条待确认）` : '识别完成：未检测到候选直线');
        if (out.length === 0) setError('识别失败/无候选：图纸可能为纯曲线、空白或曝光异常；请人工描线或更换图片。');
      } catch (e) {
        setError(`识别失败：${e instanceof Error ? e.message : String(e)}`);
        setStatus('');
      }
      setBusy(false);
    }, 30);
  };

  // 比例 mm/px
  const scale = useMemo(() => {
    const manual = Number(scaleManual);
    if (manual > 0) return manual;
    const L = Number(dims.L);
    const r = regions.front;
    if (L > 0 && r && r.w > 0) return L / r.w;
    return 0;
  }, [scaleManual, dims.L, regions.front]);

  const unconfirmed = segs.filter((s) => s.uncertain && !s.confirmed);

  const buildViews = (): Partial<Record<ViewId, { graphic: ViewGraphic; mm: boolean }>> => {
    const views: Partial<Record<ViewId, { graphic: ViewGraphic; mm: boolean }>> = {};
    (Object.keys(regions) as ViewId[]).forEach((v) => {
      const r = regions[v];
      const list = segs.filter((s) => s.view === v);
      if (!r || list.length === 0 || scale <= 0) return;
      const strokes = list.map((s, i) => ({
        id: i,
        view: v,
        type: (s.kind === 'dashed' ? 'hidden' : s.kind === 'center' ? 'center' : 'visible') as 'hidden' | 'visible' | 'center',
        closed: false,
        label: `${VIEW_LABEL[v]} · ${s.kind === 'dashed' ? '虚线' : s.kind === 'center' ? '中心线' : '粗实线'}`,
        points: [
          { x: (s.a.x - r.x) * scale, y: (s.a.y - r.y) * scale },
          { x: (s.b.x - r.x) * scale, y: (s.b.y - r.y) * scale },
        ],
      }));
      views[v] = { graphic: { w: r.w * scale, h: r.h * scale, strokes }, mm: true };
    });
    return views;
  };

  const runSolve = () => {
    if (!canUseWork || readRef.current || busy) return;
    setError(null);
    if (scale <= 0) {
      setError('缺少比例：请录入总长 L（mm）或手动比例 mm/px。');
      return;
    }
    if (unconfirmed.length > 0) {
      setError(`仍有 ${unconfirmed.length} 条不确定线段未确认：请在列表中勾选确认或删除后再求解。`);
      return;
    }
    const views = buildViews();
    const present = (Object.keys(views) as ViewId[]).filter((v) => views[v]);
    if (present.length < 2) {
      setError('信息不足：至少需要两个视图区域含确认后的线段。');
      return;
    }
    const combo: ViewCombo = present.includes('front') && present.includes('top') ? 'front-top' : present.includes('front') && present.includes('left') ? 'front-left' : 'top-left';
    setOutcome(null);
    setBusy(true);
    setStatus('求解中（约束 + 视觉壳 + 重投影验证）…');
    const handle = runSolver(
      { combo, views, constraints: { allowCurved: false }, budget: { maxCandidates: 1500, maxMs: 6000 } },
      (n) => {
        if (solveRef.current === handle) setStatus(`求解中（约束 + 视觉壳 + 重投影验证）… 已评估 ${n} 个候选`);
      },
    );
    solveRef.current = handle;
    void handle.promise.then((res) => {
      if (solveRef.current !== handle) return;
      solveRef.current = null;
      setBusy(false);
      if (res === SOLVER_CANCELLED) {
        setOutcome(null);
        setStatus('求解已取消（结果未变）。');
        return;
      }
      setOutcome(res);
      setStatus('');
    });
  };

  const selectedSeg = segs.find((s) => s.id === selected) ?? null;
  const buildVisionRequest = () => {
    if (!canUseWork || readRef.current) throw new Error('请先确认当前图纸。');
    return {
      feature: 'vision' as const,
      text: JSON.stringify({ task: '辅助人工校正工程图', regions, dimensions: dims, localSegmentCount: segs.length }),
      image: work.canvas.toDataURL('image/jpeg', 0.82),
    };
  };

  return (
    <div className="page recognize-page">
      <div className="page-head">
        <h2>图纸上传 · 识别 · 校正</h2>
        <p className="page-sub">
          上传 JPG/PNG/WebP（≤8MB）→ 标记视图区域 → 确定性 CV 候选识别 → 叠加检查与手动校正 → 确认后交求解引擎。
          本地识别只生成待校正的候选。主动点击 AI 分析时，才会向已配置的服务发送当前图片预览。
        </p>
        <p className="panel-hint">
          能力核查：Qoder Cloud Agents 已配置但托管会话契约为文本块、无已验证视觉输入路径，且后端开通需另行授权；
          故本页自动识别为本地确定性 CV（Otsu+Hough），尺寸文字与曲线不支持自动识别，需人工录入/描线。
        </p>
      </div>

      {error && <div className="solve-banner contradiction" role="alert"><b>反馈</b><p>{error}</p></div>}
      <p className="panel-hint rec-status" role="status">{status}</p>

      <div className="rec-toolbar">
        <button className="primary-btn small rec-upload" type="button" onClick={() => fileInput.current?.click()}>上传图片</button>
        <input ref={fileInput} type="file" hidden accept={ACCEPT.join(',')} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          event.currentTarget.value = '';
          void onFile(file);
        }} />
        <button className="chip-btn" type="button" disabled={!canUseWork} onClick={rotateDrawing}>旋转90°</button>
        <label className="draft-speed">缩放
          <input type="range" min={0.4} max={2.5} step={0.1} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} disabled={!canUseWork} />
        </label>
        <div className="seg-group" role="group" aria-label="编辑模式">
          {(['inspect', 'add', 'move', 'region'] as Mode[]).map((m) => (
            <button key={m} className={`seg-btn${mode === m ? ' on' : ''}`} type="button" disabled={!canUseWork} onClick={() => setMode(m)}>
              {m === 'inspect' ? '检查' : m === 'add' ? '添加线' : m === 'move' ? '移动端点' : '划区域'}
            </button>
          ))}
        </div>
        <select value={regionEdit} onChange={(e) => setRegionEdit(e.target.value as ViewId)} aria-label="当前区域" disabled={!canUseWork}>
          {(Object.keys(VIEW_LABEL) as ViewId[]).map((v) => <option key={v} value={v}>{VIEW_LABEL[v]}</option>)}
        </select>
        <button className="primary-btn small" type="button" disabled={!canUseWork || busy} onClick={runRecognize}>识别候选</button>
      </div>

      {work && !canUseWork && (
        <div className="solve-banner">
          <b>上一张图纸</b>
          <p>{uploadPhase === 'loading' ? '正在读取新图纸。' : '选择继续使用上一张后，可恢复识别、编辑和求解。'}</p>
          {uploadPhase === 'failed' && <button className="chip-btn" type="button" onClick={() => {
            setUploadPhase('ready');
            setError(null);
            setStatus('已恢复上一张图纸。');
          }}>继续使用上一张</button>}
        </div>
      )}

      {work && (
        <div className="rec-body">
          <div className="rec-canvas-wrap" style={{ zoom }}>
            <canvas
              ref={canvasRef}
              className="rec-canvas"
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              aria-label={canUseWork ? '图纸与识别叠加' : '上一张图纸'}
              aria-disabled={!canUseWork}
            />
          </div>
          <fieldset className="rec-side" aria-label="图纸校正" disabled={!canUseWork}>
            <h3 className="panel-title">尺寸与比例</h3>
            <div className="solver-dims">
              <label>L(mm)<input value={dims.L} onChange={(e) => setDims({ ...dims, L: e.target.value })} inputMode="decimal" /></label>
              <label>W(mm)<input value={dims.W} onChange={(e) => setDims({ ...dims, W: e.target.value })} inputMode="decimal" /></label>
              <label>H(mm)<input value={dims.H} onChange={(e) => setDims({ ...dims, H: e.target.value })} inputMode="decimal" /></label>
            </div>
            <label className="setting-row"><span>手动比例 mm/px</span><input value={scaleManual} onChange={(e) => setScaleManual(e.target.value)} inputMode="decimal" placeholder="自动=L/主视图宽" /></label>
            <p className="panel-hint">当前比例：{scale > 0 ? `${scale.toFixed(3)} mm/px` : '未确定'}</p>

            <h3 className="panel-title">线段（{segs.length}）</h3>
            <div className="rec-seglist">
              {segs.map((s) => (
                <div key={s.id} className={`rec-seg${s.id === selected ? ' active' : ''}${s.uncertain && !s.confirmed ? ' uncertain' : ''}`}>
                  <button type="button" className="rec-seg-head" onClick={() => setSelected(s.id)}>
                    <b>#{s.id}</b> {VIEW_LABEL[s.view]} · {s.kind === 'dashed' ? '虚线' : s.kind === 'center' ? '点画线' : '实线'} · 置信 {(s.confidence * 100).toFixed(0)}%
                    {s.uncertain && !s.confirmed && <span className="warn">待确认</span>}
                  </button>
                  <div className="rec-seg-ops">
                    <button type="button" className="chip-btn" onClick={() => setSegs((l) => l.map((x) => x.id === s.id ? { ...x, kind: x.kind === 'solid' ? 'dashed' : x.kind === 'dashed' ? 'center' : 'solid', confirmed: false } : x))}>切换线型</button>
                    {s.uncertain && (
                      <label className="check-row"><input type="checkbox" checked={s.confirmed} onChange={(e) => setSegs((l) => l.map((x) => x.id === s.id ? { ...x, confirmed: e.target.checked } : x))} />确认</label>
                    )}
                    <button type="button" className="chip-btn" onClick={() => { setSegs((l) => l.filter((x) => x.id !== s.id)); if (selected === s.id) setSelected(null); }}>删除</button>
                  </div>
                </div>
              ))}
              {segs.length === 0 && <p className="empty-state">暂无候选线段：点击“识别候选”或切换“添加线”手动描线。</p>}
            </div>

            {selectedSeg && (
              <p className="panel-hint">选中 #{selectedSeg.id}：({selectedSeg.a.x.toFixed(0)},{selectedSeg.a.y.toFixed(0)})→({selectedSeg.b.x.toFixed(0)},{selectedSeg.b.y.toFixed(0)}) px；切换“移动端点”拖拽修改。</p>
            )}

            <button className="primary-btn" type="button" disabled={busy || segs.length === 0} onClick={runSolve}>确认并求解第三视图</button>
            {busy && solveRef.current && <button className="chip-btn" type="button" onClick={() => solveRef.current?.cancel()}>取消求解</button>}
            {notes.length > 0 && (
              <ul className="bank-errors">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
            )}
          </fieldset>
        </div>
      )}

      {canUseWork && aiAvailable && (
        <section className="card bank-detail">
          <h3 className="panel-title">视觉校正建议</h3>
          <AiAnalysis label="AI 分析当前图片" mode="vision" subject={visionSubject} build={buildVisionRequest} />
        </section>
      )}
      {canUseWork && outcome && (
        <section className="card bank-detail">
          <AiAnalysis label="AI 解释求解结果" subject={outcome} build={() => explainSolver(outcome)} />
          <div className={`solve-banner ${outcome.status}`}>
            <b>求解判定：{outcome.status}</b>
            <p>{outcome.message}</p>
            <span className="solve-meta">已评估 {outcome.searched} 候选 · 耗时 {outcome.elapsedMs} ms · {outcome.exhausted ? '搜索已穷尽' : '结论限已搜索范围'}</span>
          </div>
          <div className="solver-cands">
            {outcome.candidates.map((c) => (
              <article className="candidate-card" key={c.id}>
                <header><b>{c.family}</b><span className="score-badge">{c.kind}</span></header>
                <div className="cand-missing">
                  <MiniView graphic={c.missingView} title="缺失视图" />
                  <span>缺失视图：{VIEW_LABEL[c.missingViewId]}</span>
                </div>
                <p className="cand-diff">{c.difference}</p>
                <p className="cand-params">体积 {c.volumeMm3.toFixed(0)} mm³</p>
              </article>
            ))}
          </div>
        </section>
      )}
    </div>
  );
}

async function decodeDrawing(file: File, signal: AbortSignal): Promise<HTMLImageElement> {
  signal.throwIfAborted();
  const url = URL.createObjectURL(file);
  const image = new Image();
  let abort: () => void = () => {};
  try {
    await new Promise<void>((resolve, reject) => {
      abort = () => reject(signal.reason);
      signal.addEventListener('abort', abort, { once: true });
      image.onload = () => resolve();
      image.onerror = () => reject(new Error('图片解码失败'));
      image.src = url;
    });
    return image;
  } finally {
    signal.removeEventListener('abort', abort);
    image.onload = image.onerror = null;
    if (signal.aborted) image.removeAttribute('src');
    URL.revokeObjectURL(url);
  }
}

function prepareDrawing(image: HTMLImageElement, rotation: number): DrawingWork {
  const scale = Math.min(1, MAX_DIM / Math.max(image.naturalWidth, image.naturalHeight));
  const w = Math.max(1, Math.round(image.naturalWidth * scale));
  const h = Math.max(1, Math.round(image.naturalHeight * scale));
  const swap = rotation === 90 || rotation === 270;
  const canvas = document.createElement('canvas');
  canvas.width = swap ? h : w;
  canvas.height = swap ? w : h;
  const ctx = canvas.getContext('2d');
  if (!ctx) throw new Error('当前浏览器不支持 Canvas 2D。');
  ctx.translate(canvas.width / 2, canvas.height / 2);
  ctx.rotate((rotation * Math.PI) / 180);
  ctx.drawImage(image, -w / 2, -h / 2, w, h);
  const data = ctx.getImageData(0, 0, canvas.width, canvas.height).data;
  const gray = new Uint8Array(canvas.width * canvas.height);
  for (let i = 0; i < gray.length; i++) {
    gray[i] = Math.round(0.299 * data[i * 4] + 0.587 * data[i * 4 + 1] + 0.114 * data[i * 4 + 2]);
  }
  return { image, rotation, bin: binarize(gray, canvas.width, canvas.height, otsu(gray)), canvas };
}

function distToSeg(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const abx = b.x - a.x, aby = b.y - a.y;
  const l2 = abx * abx + aby * aby;
  let t = l2 > 0 ? ((p.x - a.x) * abx + (p.y - a.y) * aby) / l2 : 0;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

function viewAt(p: { x: number; y: number }, regions: Record<ViewId, Region | null>): ViewId | null {
  for (const v of Object.keys(regions) as ViewId[]) {
    const r = regions[v];
    if (r && p.x >= r.x && p.x <= r.x + r.w && p.y >= r.y && p.y <= r.y + r.h) return v;
  }
  return null;
}
