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
import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { binarize, otsu, recognize, type BinaryImage, type DetectedSegment } from '../../core/imagecv';
import { COMBO_META, type SolverOutcome, type SolverConstraints, type ViewCombo } from '../../engines/ThirdViewSolver';
import { assembleUploadContours } from '../../engines/UploadContours';
import { runSolver, SOLVER_CANCELLED, type SolverHandle } from '../solverRunner';
import type { ViewId } from '../../core/types';
import type { ViewGraphic } from '../../core/exercise';
import { MiniView } from '../components/MiniView';
import { CandidateComparison } from '../components/CandidateComparison';
import { AiAnalysis } from '../components/AiAnalysis';
import { explainSolver, type SolverContext } from '../aiGeometry';
import { calibrationNames, emptyCalibration, readPoint, readScale, UploadCalibrationPanel, type UploadCalibration } from '../components/UploadCalibration';
import { useAi } from '../ai';
import './RecognizePage.css';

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

type Mode = 'inspect' | 'add' | 'move' | 'region' | 'calibrate';
type UploadPhase = 'empty' | 'loading' | 'ready' | { failed: string };

const VIEW_LABEL: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };

export function RecognizePage() {
  const { available: aiAvailable } = useAi();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const [work, setWork] = useState<DrawingWork | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('empty');
  const [dragging, setDragging] = useState(false);
  const canUseWork = work !== null && uploadPhase === 'ready';
  const [zoom, setZoom] = useState(1);
  const [regions, setRegions] = useState<Record<ViewId, Region | null>>({ front: null, top: null, left: null });
  const [regionEdit, setRegionEdit] = useState<ViewId>('front');
  const [segs, setSegs] = useState<Seg[]>([]);
  const [mode, setMode] = useState<Mode>('inspect');
  const [selected, setSelected] = useState<number | null>(null);
  const [dims, setDims] = useState({ L: '', W: '', H: '' });
  const [allowCurved, setAllowCurved] = useState(false);
  const [calibration, setCalibration] = useState(emptyCalibration);
  const nextCalibrationPoint = useRef<'a' | 'b'>('a');
  const [result, setResult] = useState<{
    input: SolverContext & { calibration: { method: string; mmPerPixel: number } };
    outcome: SolverOutcome;
  } | null>(null);
  const outcome = result?.outcome;
  const solveRef = useRef<SolverHandle | null>(null);
  const readRef = useRef<AbortController | null>(null);
  const recognizeTimer = useRef<number | null>(null);
  const fileInput = useRef<HTMLInputElement>(null);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const uploadAlert = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    // A late error may arrive while the user is at the bottom of the old
    // result. Reveal the failure, but leave reusing a drawing to the user.
    if (typeof uploadPhase !== 'object') return;
    uploadAlert.current?.focus({ preventScroll: true });
    uploadAlert.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, [uploadPhase]);
  useEffect(() => () => {
    const handle = solveRef.current;
    solveRef.current = null;
    handle?.cancel();
    readRef.current?.abort();
    if (recognizeTimer.current !== null) window.clearTimeout(recognizeTimer.current);
  }, []);
  const [notes, setNotes] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const visionSubject = useMemo(() => ({ work, regions, dims, segs, calibration }), [work, regions, dims, segs, calibration]);

  const canvasRef = useRef<HTMLCanvasElement | null>(null);
  const dragRef = useRef<{ kind: 'region' | 'move'; start: { x: number; y: number }; segId?: number; end?: 'a' | 'b' } | null>(null);
  const addPending = useRef<{ x: number; y: number } | null>(null);
  const nextId = useRef(1);

  const invalidateInput = () => {
    const handle = solveRef.current;
    solveRef.current = null;
    handle?.cancel();
    if (recognizeTimer.current !== null) window.clearTimeout(recognizeTimer.current);
    recognizeTimer.current = null;
    if (handle || result) setStatus('输入已修改，请重新求解。');
    else if (busy) setStatus('输入已修改，请重新识别。');
    setBusy(false);
    setError(null);
    setResult(null);
  };

  const changeCalibration = (next: UploadCalibration) => {
    invalidateInput();
    setCalibration(next);
    if (next.method !== 'points' && mode === 'calibrate') setMode('inspect');
  };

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
    setResult(null);
    setCalibration(emptyCalibration);
    setAllowCurved(false);
    nextCalibrationPoint.current = 'a';
    nextId.current = 1;
  };

  const onFile = async (file: File) => {
    readRef.current?.abort();
    const read = new AbortController();
    readRef.current = read;
    stopDrawingTasks();
    setResult(null);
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
      setZoom(1);
      setRegionEdit('front');
      setMode('inspect');
      setUploadPhase('ready');
      setStatus(`图片已载入：${file.name}`);
    } catch (failure) {
      if (read.signal.aborted || readRef.current !== read) return;
      setUploadPhase({ failed: failure instanceof Error ? failure.message : String(failure) });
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
      setStatus('图纸已旋转，请重新标定并核对视图区。');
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
      ctx.strokeStyle = !s.confirmed ? '#d0453c' : s.kind === 'dashed' ? '#d9822b' : s.kind === 'center' ? '#7f9cc4' : '#2f9e63';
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
    if (calibration.method === 'points') {
      const points = [calibration.a, calibration.b].map((fields) => readPoint(fields, cv.width, cv.height));
      const [a, b] = points;
      ctx.strokeStyle = '#0057a8';
      ctx.fillStyle = '#0057a8';
      ctx.lineWidth = 2;
      if (a && b) {
        ctx.setLineDash([4, 3]);
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        ctx.setLineDash([]);
      }
      points.forEach((p, i) => {
        if (!p) return;
        ctx.beginPath();
        ctx.arc(p.x, p.y, 4, 0, 2 * Math.PI);
        ctx.fill();
        ctx.fillText(i === 0 ? 'A' : 'B', p.x + 5, p.y - 5);
      });
    }
  }, [work, regions, segs, selected, regionEdit, calibration]);

  const toImage = (e: React.PointerEvent): { x: number; y: number } => {
    const cv = canvasRef.current!;
    const r = cv.getBoundingClientRect();
    return { x: ((e.clientX - r.left) / r.width) * work!.bin.w, y: ((e.clientY - r.top) / r.height) * work!.bin.h };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canUseWork || readRef.current) return;
    const p = toImage(e);
    (e.target as Element).setPointerCapture(e.pointerId);
    if (mode === 'calibrate') {
      const key = nextCalibrationPoint.current;
      const coordinates = { x: String(Number(p.x.toFixed(3))), y: String(Number(p.y.toFixed(3))) };
      const next = key === 'a' ? { ...calibration, a: coordinates, b: { x: '', y: '' } } : { ...calibration, b: coordinates };
      changeCalibration(next);
      nextCalibrationPoint.current = key === 'a' ? 'b' : 'a';
      if (key === 'b') setMode('inspect');
      return;
    }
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
          invalidateInput();
          const id = nextId.current++;
          setSegs((list) => [...list, { id, a, b: p, kind: 'solid', confidence: 1, uncertain: false, votes: 0, view, confirmed: true }]);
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
    invalidateInput();
    if (d.kind === 'region') {
      const x = Math.min(d.start.x, p.x), y = Math.min(d.start.y, p.y);
      setRegions((r) => ({ ...r, [regionEdit]: { x, y, w: Math.abs(p.x - d.start.x), h: Math.abs(p.y - d.start.y) } }));
      if (regionEdit === 'front' && calibration.estimateConfirmed) setCalibration({ ...calibration, estimateConfirmed: false });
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
    invalidateInput();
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

  const { mmPerPixel: scale, error: scaleError } = readScale(calibration, work?.bin.w ?? 0, work?.bin.h ?? 0, regions.front?.w ?? 0, dims.L);
  const unconfirmed = segs.filter((s) => !s.confirmed);

  const buildViews = (known: ViewId[]): Partial<Record<ViewId, { graphic: ViewGraphic; mm: boolean }>> => {
    const views: Partial<Record<ViewId, { graphic: ViewGraphic; mm: boolean }>> = {};
    const spans = { L: 0, W: 0, H: 0 };
    const axes = { front: ['L', 'H'], top: ['L', 'W'], left: ['W', 'H'] } as const;
    for (const v of known) {
      const r = regions[v]!;
      const list = segs.filter((s) => s.view === v);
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
      const graphic = { w: r.w * scale, h: r.h * scale, strokes };
      const unitError = '当前比例超出可处理范围，请核对毫米单位与标定端点。';
      if (!Number.isFinite(graphic.w) || !Number.isFinite(graphic.h)) throw new Error(unitError);
      let minX = Infinity, maxX = -Infinity, minY = Infinity, maxY = -Infinity;
      for (const stroke of strokes) {
        for (const p of stroke.points) {
          if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) throw new Error(unitError);
          if (stroke.type === 'center') continue;
          minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
          minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
        }
      }
      const [horizontal, vertical] = axes[v];
      spans[horizontal] = Math.max(spans[horizontal], maxX - minX);
      spans[vertical] = Math.max(spans[vertical], maxY - minY);
      views[v] = { graphic, mm: true };
    }
    // The visual hull allocates its whole voxel grid before the candidate/time budget applies.
    const cells = Object.values(spans).reduce((total, side) => total * Math.max(1, Math.ceil(side / 10)), 1);
    if (!Number.isSafeInteger(cells) || cells > 250_000) {
      throw new Error('按当前标定求解需要超过 25 万个 10 mm 网格单元，请核对尺寸单位与标定端点。');
    }
    for (const v of known) views[v]!.graphic = assembleUploadContours(views[v]!.graphic);
    return views;
  };

  const runSolve = () => {
    if (!canUseWork || readRef.current || busy) return;
    setError(null);
    const constraints: SolverConstraints = { allowCurved };
    for (const key of ['L', 'W', 'H'] as const) {
      if (!dims[key].trim()) continue;
      const value = Number(dims[key]);
      if (!Number.isFinite(value) || value <= 0) {
        setError(`${key} 必须是大于零的有限毫米数，未知时请留空。`);
        return;
      }
      constraints[key] = value;
    }
    if (scaleError) {
      setError(scaleError);
      return;
    }
    if (unconfirmed.length > 0) {
      setError(`仍有 ${unconfirmed.length} 条线段未确认，请在列表中确认或删除后再求解。`);
      return;
    }
    const present = (Object.keys(regions) as ViewId[]).filter((v) => regions[v] && segs.some((s) => s.view === v));
    if (present.length < 2) {
      setError('信息不足：至少需要两个视图区域含确认后的线段。');
      return;
    }
    const combo: ViewCombo = present.includes('front') && present.includes('top') ? 'front-top' : present.includes('front') && present.includes('left') ? 'front-left' : 'top-left';
    let views;
    try {
      views = buildViews(COMBO_META[combo].known);
    } catch (error) {
      setError(error instanceof Error ? error.message : '请校正已知视图轮廓后重试。');
      return;
    }
    const snapshot = {
      sourceId: 'upload', combo, cellSize: 10, constraints, budget: { maxCandidates: 1500, maxMs: 6000 },
      calibration: { method: calibrationNames[calibration.method], mmPerPixel: scale },
    };
    setResult(null);
    setBusy(true);
    setStatus('求解中（约束 + 视觉壳 + 重投影验证）…');
    const handle = runSolver(
      { combo, views, cellSize: snapshot.cellSize, constraints, budget: snapshot.budget },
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
        setStatus('求解已取消。');
        return;
      }
      setResult({ input: snapshot, outcome: res });
      setStatus('');
    });
  };

  const selectedSeg = segs.find((s) => s.id === selected) ?? null;
  const buildVisionRequest = () => {
    if (!canUseWork || readRef.current) throw new Error('请先确认当前图纸。');
    return {
      feature: 'vision' as const,
      text: JSON.stringify({ task: '辅助人工校正工程图', regions, dimensions: dims, calibration: { method: calibrationNames[calibration.method], mmPerPixel: scaleError ? null : scale }, localSegmentCount: segs.length }),
      image: work.canvas.toDataURL('image/jpeg', 0.82),
    };
  };

  return (
    <div className="page recognize-page"
      onDragOver={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        event.dataTransfer.dropEffect = 'copy';
        setDragging(true);
      }}
      onDragLeave={event => {
        if (!(event.relatedTarget instanceof Node && event.currentTarget.contains(event.relatedTarget))) setDragging(false);
      }}
      onDrop={event => {
        if (!event.dataTransfer.types.includes('Files')) return;
        event.preventDefault();
        setDragging(false);
        const files = event.dataTransfer.files;
        // 文件选择和拖放共用解码、取消、旧图锁定与标定失效逻辑。
        if (files.length) void onFile(files[files.length - 1]);
      }}>
      <div className="page-head">
        <div>
          <h2>图纸识别与校正</h2>
          <p className="page-sub">在本机提取图线，核对尺寸与轮廓后求解第三视图。</p>
        </div>
      </div>

      {error && <div className="solve-banner contradiction" role="alert"><b>反馈</b><p>{error}</p></div>}
      {typeof uploadPhase === 'object' && (
        <div className="solve-banner contradiction rec-recovery">
          <div ref={uploadAlert} role="alert" tabIndex={-1}>
            <b>上传失败</b>
            <p>{uploadPhase.failed}</p>
            {work && <p>预览仍是上一张图纸，已暂停识别、编辑和分析。</p>}
          </div>
          {work && <button className="chip-btn" type="button" onClick={() => {
            setUploadPhase('ready');
            setStatus('已恢复上一张图纸。');
            uploadButton.current?.focus({ preventScroll: true });
          }}>继续使用上一张</button>}
        </div>
      )}
      <p className="panel-hint rec-status" role="status">{status}</p>

      <div className={`rec-toolbar rec-drop${work ? '' : ' is-empty'}${dragging ? ' is-dragging' : ''}`}>
        {!work && <>
          <svg className="rec-file-icon" viewBox="0 0 88 88" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
            <path d="M23 10h28l17 17v44a6 6 0 0 1-6 6H23a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6Z"/>
            <path d="M50 10v13a5 5 0 0 0 5 5h13M30 44V29h8v8h10v7H30Zm0 6h18v10H30zM38 50v10"/>
            <circle cx="66" cy="65" r="17" fill="var(--site-surface)"/>
            <path d="M66 73V57m-6 6 6-6 6 6"/>
          </svg>
          <h3>{dragging ? '松开以载入图纸' : '拖放图纸到这里'}</h3>
          <p id="rec-formats">支持 JPG、PNG 和 WebP，单张不超过 8 MB</p>
        </>}
        <button ref={uploadButton} className="primary-btn small rec-upload" type="button" aria-describedby={work ? undefined : 'rec-formats'}
          onClick={() => fileInput.current?.click()}>上传图片</button>
        <input ref={fileInput} type="file" hidden accept={ACCEPT.join(',')} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          event.currentTarget.value = '';
          void onFile(file);
        }} />
        {work && <>
        <button className="chip-btn" type="button" disabled={!canUseWork} onClick={rotateDrawing}>旋转90°</button>
        <label className="draft-speed">缩放
          <input type="range" min={0.4} max={2.5} step={0.1} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} disabled={!canUseWork} />
        </label>
        <div className="seg-group" role="group" aria-label="编辑模式">
          {(['inspect', 'add', 'move', 'region'] as const).map((m) => (
            <button key={m} className={`seg-btn${mode === m ? ' on' : ''}`} aria-pressed={mode === m} type="button" disabled={!canUseWork} onClick={() => { addPending.current = null; setMode(m); }}>
              {m === 'inspect' ? '检查' : m === 'add' ? '添加线' : m === 'move' ? '移动端点' : '划区域'}
            </button>
          ))}
        </div>
        <select value={regionEdit} onChange={(e) => setRegionEdit(e.target.value as ViewId)} aria-label="当前区域" disabled={!canUseWork}>
          {(Object.keys(VIEW_LABEL) as ViewId[]).map((v) => <option key={v} value={v}>{VIEW_LABEL[v]}</option>)}
        </select>
        <button className="primary-btn small" type="button" disabled={!canUseWork || busy} onClick={runRecognize}>识别候选</button>
        </>}
      </div>
      {!work && <ol className="rec-guide">
        <li><h3>划定视图</h3><p>选择正对图纸拍摄的清晰图片，分别框出已知视图。</p></li>
        <li><h3>标定尺寸</h3><p>在图上选取两个端点，输入实际距离。尺寸文字需手动录入。</p></li>
        <li><h3>校正与求解</h3><p>核对直线和虚线，补齐轮廓后确认求解。暂不自动提取曲线。</p></li>
      </ol>}
      {!work && <p className="rec-privacy">本地识别无需联网。只有主动点击 AI 分析，才会把当前图片预览发送给你配置的服务。</p>}

      {work && uploadPhase === 'loading' && (
        <div className="solve-banner">
          <b>上一张图纸</b>
          <p>正在读取新图纸。</p>
        </div>
      )}

      {work && (
        <div className="rec-body">
          <div className="rec-canvas-wrap">
            {!canUseWork && <div className="rec-readonly">上一张图纸 · 只读</div>}
            <canvas
              ref={canvasRef}
              className="rec-canvas"
              style={{ width: `${zoom * 100}%`, maxWidth: 'none' }}
              onPointerDown={onPointerDown}
              onPointerMove={onPointerMove}
              onPointerUp={onPointerUp}
              onPointerCancel={() => { dragRef.current = null; }}
              aria-label={canUseWork ? '图纸与识别叠加' : '上一张图纸'}
              aria-disabled={!canUseWork}
            />
          </div>
          <fieldset className="rec-side" aria-label="图纸校正" disabled={!canUseWork}>
            <h3 className="panel-title">尺寸与比例</h3>
            <div className="solver-dims">
              {(['L', 'W', 'H'] as const).map((key) => <label key={key}>{key}(mm)
                <input value={dims[key]} onChange={(e) => {
                  invalidateInput();
                  setDims({ ...dims, [key]: e.target.value });
                  if (key === 'L' && calibration.estimateConfirmed) setCalibration({ ...calibration, estimateConfirmed: false });
                }} inputMode="decimal" />
              </label>)}
            </div>
            <UploadCalibrationPanel calibration={calibration} width={work.bin.w} height={work.bin.h} scale={scale}
              onChange={changeCalibration} onPick={() => {
                addPending.current = null;
                nextCalibrationPoint.current = 'a';
                setMode('calibrate');
                setStatus('请在图上点选已知长度的两个端点 A、B。');
              }} />

            <h3 className="panel-title">线段（{segs.length}）</h3>
            <div className="rec-seglist">
              {segs.map((s) => (
                <div key={s.id} className={`rec-seg${s.id === selected ? ' active' : ''}${!s.confirmed ? ' uncertain' : ''}`}>
                  <button type="button" className="rec-seg-head" onClick={() => setSelected(s.id)}>
                    <b>#{s.id}</b> {VIEW_LABEL[s.view]} · {s.kind === 'dashed' ? '虚线' : s.kind === 'center' ? '点画线' : '实线'} · 置信 {(s.confidence * 100).toFixed(0)}%
                    {!s.confirmed && <span className="warn">待确认</span>}
                  </button>
                  <div className="rec-seg-ops">
                    <button type="button" className="chip-btn" onClick={() => {
                      invalidateInput();
                      setSegs((l) => l.map((x) => x.id === s.id ? { ...x, kind: x.kind === 'solid' ? 'dashed' : x.kind === 'dashed' ? 'center' : 'solid', confirmed: false } : x));
                    }}>切换线型</button>
                    <label className="check-row"><input type="checkbox" checked={s.confirmed} onChange={(e) => {
                      const confirmed = e.target.checked;
                      invalidateInput();
                      setSegs((l) => l.map((x) => x.id === s.id ? { ...x, confirmed } : x));
                    }} />确认</label>
                    <button type="button" className="chip-btn" onClick={() => { invalidateInput(); setSegs((l) => l.filter((x) => x.id !== s.id)); if (selected === s.id) setSelected(null); }}>删除</button>
                  </div>
                </div>
              ))}
              {segs.length === 0 && <p className="empty-state">暂无候选线段：点击“识别候选”或切换“添加线”手动描线。</p>}
            </div>

            {selectedSeg && (
              <p className="panel-hint">选中 #{selectedSeg.id}：({selectedSeg.a.x.toFixed(0)},{selectedSeg.a.y.toFixed(0)})→({selectedSeg.b.x.toFixed(0)},{selectedSeg.b.y.toFixed(0)}) px；切换“移动端点”拖拽修改。</p>
            )}

            <label className="check-row">
              <input type="checkbox" name="allowCurved" checked={allowCurved} onChange={e => {
                invalidateInput();
                setAllowCurved(e.target.checked);
              }} />
              允许曲面候选（如圆柱）
            </label>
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
          <p className="panel-hint">点击分析后，当前图片预览和校正参数将发送给你配置的视觉服务。</p>
          <AiAnalysis label="AI 分析当前图片" mode="vision" subject={visionSubject} build={buildVisionRequest} />
        </section>
      )}
      {canUseWork && result && outcome && (
        <section className="card bank-detail">
          <p className="panel-hint rec-solve-input">本轮输入 · {COMBO_META[result.input.combo].label} · {result.input.calibration.method}
            {' '}{Number(result.input.calibration.mmPerPixel.toPrecision(6))} mm/px · {(['L', 'W', 'H'] as const).map((key) => {
              const value = result.input.constraints?.[key];
              return `${key}=${value === undefined ? '未知' : `${value} mm`}`;
            }).join('，')} · {result.input.constraints?.allowCurved ? '允许曲面' : '不含曲面'}
          </p>
          <AiAnalysis label="AI 解释求解结果" subject={result} build={() => explainSolver(outcome, result.input)} />
          <div className={`solve-banner ${outcome.status}`}>
            <b>求解判定：{outcome.status}</b>
            <p>{outcome.message}</p>
            <span className="solve-meta">已评估 {outcome.searched} 候选 · 耗时 {outcome.elapsedMs} ms · {outcome.exhausted ? '搜索已穷尽' : '结论限已搜索范围'}</span>
          </div>
          <CandidateComparison candidates={outcome.candidates} />
          <div className="solver-cands">
            {outcome.candidates.map((c, index) => (
              <article className="candidate-card" key={c.id}>
                <header><b>{outcome.candidates.length > 1 && `${index + 1}. `}{c.family}</b><span className="score-badge">{c.kind}</span></header>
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
