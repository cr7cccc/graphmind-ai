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
import { binarize, otsu, recognize, type BinaryImage } from '../../core/imagecv';
import { COMBO_META, type SolverOutcome, type SolverConstraints, type ViewCombo } from '../../engines/ThirdViewSolver';
import { choosePair, buildUploadViews, reviewReference, sameSolverLines, type PairChoice, type Region, type UploadLine as Seg } from '../../engines/UploadViews';
import { editLines, editRegion, emptyEdits, stepEdits } from '../uploadEdits';
import { exampleDrawing } from '../exampleDrawing';
import { decodeProject, MAX_DRAWING_SIDE, type DrawingProject } from '../drawingProject';
import { ProjectFiles } from '../components/ProjectFiles';
import { UploadLineList } from '../components/UploadLineList';
import { UploadOverlay } from '../components/UploadOverlay';
import { ThirdViewReview } from '../components/ThirdViewReview';
import { SolverSummary } from '../components/SolverSummary';
import { runSolver, SOLVER_CANCELLED, type SolverHandle } from '../solverRunner';
import type { ViewId } from '../../core/types';
import { MiniView } from '../components/MiniView';
import { CandidateComparison } from '../components/CandidateComparison';
import { AiAnalysis } from '../components/AiAnalysis';
import { explainSolver, type SolverContext } from '../aiGeometry';
import { calibrationNames, emptyCalibration, readScale, rotateCalibration, UploadCalibrationPanel, type UploadCalibration } from '../components/UploadCalibration';
import { useAi } from '../ai';
import './RecognizePage.css';

const MAX_BYTES = 8 * 1024 * 1024;
const ACCEPT = ['image/png', 'image/jpeg', 'image/webp'];

interface DrawingWork {
  image: HTMLImageElement;
  rotation: number;
  bin: BinaryImage;
  canvas: HTMLCanvasElement;
}

type Mode = 'inspect' | 'add' | 'move' | 'region' | 'calibrate';
type UploadPhase = 'empty' | 'loading' | 'ready' | { failed: string };

const VIEW_LABEL: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };

function readDimensions(fields: DrawingProject['dims']) {
  const dimensions: Partial<Record<'L' | 'W' | 'H', number>> = {};
  for (const key of ['L', 'W', 'H'] as const) {
    if (!fields[key].trim()) continue;
    const value = Number(fields[key]);
    if (!Number.isFinite(value) || value <= 0) throw new Error(`${key} 必须是大于零的有限毫米数，未知时请留空。`);
    dimensions[key] = value;
  }
  return dimensions;
}

function initialRegions(w: number, h: number) {
  return {
    front: { x: w * 0.05, y: h * 0.05, w: w * 0.42, h: h * 0.42 },
    top: { x: w * 0.05, y: h * 0.52, w: w * 0.42, h: h * 0.42 },
    left: { x: w * 0.53, y: h * 0.05, w: w * 0.42, h: h * 0.42 },
  };
}

export function RecognizePage() {
  const { available: aiAvailable } = useAi();
  const [error, setError] = useState<string | null>(null);
  const [status, setStatus] = useState<string>('');
  const [work, setWork] = useState<DrawingWork | null>(null);
  const [uploadPhase, setUploadPhase] = useState<UploadPhase>('empty');
  const [dragging, setDragging] = useState(false);
  const canUseWork = work !== null && uploadPhase === 'ready';
  const [zoom, setZoom] = useState(1);
  const [showInk, setShowInk] = useState(true);
  const [regionEdit, setRegionEdit] = useState<ViewId>('front');
  const [history, setHistory] = useState(emptyEdits);
  const { lines: segs, regions } = history;
  const [pairChoice, setPairChoice] = useState<PairChoice>('auto');
  const combo = choosePair(pairChoice, segs);
  const [drawingKey, setDrawingKey] = useState(0);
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
  const projectInput = useRef<HTMLInputElement>(null);
  const [confirmRotate, setConfirmRotate] = useState(false);
  const rotateDialog = useRef<HTMLDialogElement>(null);
  useLayoutEffect(() => {
    const dialog = rotateDialog.current;
    if (!dialog || !canUseWork || !confirmRotate) return;
    dialog.showModal();
    return () => dialog.close();
  }, [canUseWork, confirmRotate]);
  const uploadButton = useRef<HTMLButtonElement>(null);
  const uploadAlert = useRef<HTMLDivElement>(null);
  const errorAlert = useRef<HTMLDivElement>(null);
  const revealError = () => {
    const alert = errorAlert.current;
    if (!alert) return;
    alert.focus({ preventScroll: true });
    alert.scrollIntoView({ block: 'center', behavior: 'instant' });
  };
  useLayoutEffect(() => { if (error) revealError(); }, [error]);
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
  const dragRef = useRef<{
    kind: 'region' | 'move'; pointerId: number; rect: DOMRect; changed?: boolean;
    start: { x: number; y: number }; segId?: number; end?: 'a' | 'b';
  } | null>(null);
  const [dragHeight, setDragHeight] = useState<number>();
  const startDrag = (gesture: NonNullable<typeof dragRef.current>) => {
    // Invalidating the old result shortens the page. Keep the scroll position
    // available until pointer-up and use a single transform for the whole drag.
    setDragHeight(canvasRef.current?.closest<HTMLElement>('.recognize-page')?.offsetHeight);
    dragRef.current = gesture;
  };
  const endDrag = () => {
    dragRef.current = null;
    setDragHeight(undefined);
  };
  const [lineStart, setLineStart] = useState<{ x: number; y: number } | null>(null);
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

  const applyEdits = (next: typeof history) => {
    if (next === history) return;
    const frontChanged = next.regions.front !== regions.front;
    if (frontChanged && calibration.estimateConfirmed) setCalibration({ ...calibration, estimateConfirmed: false });
    const independent = combo && choosePair(pairChoice, next.lines) === combo &&
      sameSolverLines(combo, segs, next.lines) &&
      COMBO_META[combo].known.every(v => regions[v] === next.regions[v]) &&
      !(frontChanged && calibration.method === 'estimate');
    if (!independent || recognizeTimer.current !== null) invalidateInput();
    else setError(null);
    setLineStart(null);
    setHistory(next);
    setShowInk(true);
    if (!next.lines.some(s => s.id === selected)) setSelected(null);
  };
  const changeLines = (lines: Seg[], continued = false) => applyEdits(editLines(history, lines, continued));
  const stepHistory = (action: 'undo' | 'redo') => {
    if (!canUseWork || readRef.current || dragRef.current) return;
    if (lineStart) { setLineStart(null); return; }
    applyEdits(stepEdits(history, action));
  };

  const changeCalibration = (next: UploadCalibration) => {
    invalidateInput();
    setCalibration(next);
    if (next.method !== 'points' && mode === 'calibrate') setMode('inspect');
    if (status === '已选两点，请填已知长度。' && (next.method !== 'points' || next.length)) setStatus('');
  };

  const stopDrawingTasks = () => {
    const handle = solveRef.current;
    solveRef.current = null;
    handle?.cancel();
    if (recognizeTimer.current !== null) window.clearTimeout(recognizeTimer.current);
    recognizeTimer.current = null;
    endDrag();
    setLineStart(null);
    setBusy(false);
  };

  const replaceWork = (next: DrawingWork, project?: DrawingProject) => {
    const { w, h } = next.bin;
    setWork(next);
    setShowInk(true);
    setHistory(emptyEdits(project?.regions ?? initialRegions(w,h), project?.lines));
    setDrawingKey(n => n + 1);
    setPairChoice(project?.pairChoice ?? 'auto');
    setMode('inspect');
    setRegionEdit('front');
    setSelected(null);
    setNotes([]);
    setResult(null);
    setCalibration(project?.calibration ?? emptyCalibration);
    setAllowCurved(project?.allowCurved ?? false);
    nextCalibrationPoint.current = 'a';
    nextId.current = project ? 1 + Math.max(0, ...project.lines.map(l => l.id)) : 1;
  };

  const onFile = async (source: File | 'example') => {
    readRef.current?.abort();
    setConfirmRotate(false);
    const read = new AbortController();
    readRef.current = read;
    stopDrawingTasks();
    setResult(null);
    setUploadPhase('loading');
    setError(null);
    const isProject = source !== 'example' && /\.gmproj$/i.test(source.name);
    setStatus(isProject ? '读取项目…' : '读取图片…');
    try {
      const sample = source === 'example' ? await exampleDrawing() : null;
      if (read.signal.aborted || readRef.current !== read) return;
      const file = source === 'example' ? sample!.file : source;
      if (!isProject && !ACCEPT.includes(file.type)) throw new Error(`格式不支持：${file.type || file.name}。仅接受 JPG / PNG / WebP。`);
      if (!isProject && file.size > MAX_BYTES) throw new Error(`图片体积 ${(file.size / 1024 / 1024).toFixed(1)} MB 超过 8 MB 限制，请压缩后重试。`);
      const restored = isProject ? await decodeProject(file) : null;
      read.signal.throwIfAborted();
      const image = await decodeDrawing(restored?.image ?? file, read.signal);
      if (read.signal.aborted || readRef.current !== read) return;
      const next = prepareDrawing(image, 0);
      if (restored && (restored.project.width !== next.bin.w || restored.project.height !== next.bin.h)) {
        throw new Error('项目图像尺寸不符。');
      }
      replaceWork(next, restored?.project);
      if (sample) setCalibration({ ...emptyCalibration, method: 'manual', manual: String(sample.scale) });
      setDims(restored?.project.dims ?? { L: '', W: '', H: '' });
      setZoom(1);
      setUploadPhase('ready');
      setStatus(`已载入 · ${file.name}`);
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
      setCalibration(rotateCalibration(calibration,work.bin.h));
      setStatus(calibration.method === 'estimate' ? '已旋转，请重新确认选框。' : '已旋转，标定随图更新。');
      setError(null);
    } catch (failure) {
      setError(`旋转失败：${failure instanceof Error ? failure.message : String(failure)}`);
    }
  };

  useLayoutEffect(() => {
    const cv = canvasRef.current;
    if (!cv || !work) return;
    cv.width = work.bin.w;
    cv.height = work.bin.h;
    cv.getContext('2d')?.drawImage(work.canvas, 0, 0);
    cv.closest('.rec-canvas-wrap')?.scrollTo({ left: 0, top: 0 });
  }, [work]);

  const toImage = (e: React.PointerEvent, r: DOMRect) => {
    const pixel = (ratio: number, extent: number) => Number(Math.min(extent, Math.max(0, ratio * extent)).toFixed(3));
    return { x: pixel((e.clientX - r.left) / r.width, work!.bin.w), y: pixel((e.clientY - r.top) / r.height, work!.bin.h) };
  };

  const onPointerDown = (e: React.PointerEvent) => {
    if (!canUseWork || !showInk || readRef.current || !e.isPrimary || e.button !== 0) return;
    const rect = canvasRef.current!.getBoundingClientRect();
    const p = toImage(e, rect);
    e.currentTarget.setPointerCapture(e.pointerId);
    if (mode === 'calibrate') {
      const key = nextCalibrationPoint.current;
      const coordinates = { x: String(Number(p.x.toFixed(3))), y: String(Number(p.y.toFixed(3))) };
      const next = key === 'a' ? { ...calibration, a: coordinates, b: { x: '', y: '' } } : { ...calibration, b: coordinates };
      changeCalibration(next);
      nextCalibrationPoint.current = key === 'a' ? 'b' : 'a';
      if (key === 'b') {
        setMode('inspect');
        setStatus('已选两点，请填已知长度。');
      } else setStatus('点选 B。');
      return;
    }
    if (mode === 'region') {
      startDrag({ kind: 'region', pointerId: e.pointerId, start: p, rect });
      return;
    }
    if (mode === 'add') {
      if (!lineStart) {
        setLineStart(p);
      } else {
        const a = lineStart;
        setLineStart(null);
        if (Math.hypot(p.x - a.x, p.y - a.y) >= 4) {
          const from = viewAt(a, regions), to = viewAt(p, regions);
          if (from && to && from !== to) { setError('两端点应在同一视图。'); return; }
          const view = from ?? to ?? regionEdit;
          const id = nextId.current++;
          changeLines([...segs, { id, a, b: p, kind: 'solid', confidence: 1, uncertain: false, votes: 0, view, confirmed: true }]);
        }
      }
      return;
    }
    // inspect / move：命中检测
    const radius = (e.pointerType === 'touch' ? 13 : 7) * work.bin.w / rect.width;
    let nearest = radius;
    let hit: { id: number; end: 'a' | 'b' } | null = null;
    for (const s of segs) {
      for (const end of ['a', 'b'] as const) {
        const distance = Math.hypot(s[end].x - p.x, s[end].y - p.y);
        if (distance < nearest || (distance === nearest && s.id === selected)) {
          hit = { id: s.id, end };
          nearest = distance;
        }
      }
    }
    if (hit && mode === 'move') {
      startDrag({ kind: 'move', pointerId: e.pointerId, start: p, rect, segId: hit.id, end: hit.end });
      setSelected(hit.id);
      return;
    }
    let best: number | null = null;
    let bestD = radius;
    for (const s of segs) {
      const d = distToSeg(p, s.a, s.b);
      if (d < bestD) { bestD = d; best = s.id; }
    }
    setSelected(best);
  };

  const onPointerMove = (e: React.PointerEvent) => {
    const d = dragRef.current;
    if (!d || e.pointerId !== d.pointerId || !canUseWork || readRef.current) return;
    const p = toImage(e, d.rect);
    if (d.kind === 'region') {
      const x = Math.min(d.start.x, p.x), y = Math.min(d.start.y, p.y);
      const w = Math.abs(p.x - d.start.x), h = Math.abs(p.y - d.start.y);
      if (w < 2 || h < 2) return;
      applyEdits(editRegion(history, regionEdit, { x, y, w, h }, d.changed));
      d.changed = true;
    } else if (d.kind === 'move' && d.segId !== undefined && d.end) {
      const old = segs.find(s => s.id === d.segId);
      if (!old || (old[d.end].x === p.x && old[d.end].y === p.y)) return;
      changeLines(segs.map(s => s === old ? { ...s, [d.end!]: p, votes: 0, confirmed: false } : s), d.changed);
      d.changed = true;
    }
  };

  const onPointerUp = (e: React.PointerEvent) => {
    if (e.pointerId === dragRef.current?.pointerId) endDrag();
  };

  // 识别
  const runRecognize = () => {
    if (!canUseWork || readRef.current || busy) return;
    invalidateInput();
    setBusy(true);
    setError(null);
    setLineStart(null);
    setShowInk(true);
    setStatus('识别中…');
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
        setHistory(before => editLines(before, out));
        setDrawingKey(n => n + 1);
        setSelected(null);
        setMode('inspect');
        setNotes([...allNotes]);
        setStatus(out.length ? '识别完成' : '未检测到直线');
        if (out.length === 0) setError('未识别到直线，请描线或换图。');
      } catch (e) {
        setError(`识别失败：${e instanceof Error ? e.message : String(e)}`);
        setStatus('');
      }
      setBusy(false);
    }, 30);
  };

  const { mmPerPixel: scale, error: scaleError } = readScale(calibration, work?.bin.w ?? 0, work?.bin.h ?? 0, regions.front?.w ?? 0, dims.L);
  const reference = useMemo(() => {
    if (!result) return null;
    const id = COMBO_META[result.input.combo].missing;
    return reviewReference(id, segs, scale, regions[id]);
  }, [result, segs, scale, regions]);
  const results = useRef<HTMLElement>(null);
  const showResults = () => {
    results.current?.focus({ preventScroll: true });
    results.current?.scrollIntoView({ block: 'start', behavior: 'instant' });
  };
  useLayoutEffect(() => {
    if (result && (document.activeElement === document.body || document.activeElement?.closest('.rec-side .primary-btn, .rec-side .rec-jump'))) showResults();
  }, [result]);

  const runSolve = () => {
    if (!canUseWork || readRef.current || busy) return;
    if (error) revealError();
    setError(null);
    let constraints: SolverConstraints;
    try { constraints = { ...readDimensions(dims), allowCurved }; }
    catch (err) { setError(err instanceof Error ? err.message : '请检查尺寸。'); return; }
    if (scaleError) {
      setError(scaleError);
      return;
    }
    if (!combo) {
      setError('请先补齐两张视图。');
      return;
    }
    let views;
    try {
      views = buildUploadViews(combo, regions, segs, scale);
    } catch (error) {
      setError(error instanceof Error ? error.message : '请校正已知视图轮廓后重试。');
      return;
    }
    // Freeze an automatic selection so adding the third drawing cannot silently
    // switch the two inputs of a running or completed solve.
    setPairChoice(combo);
    const snapshot = {
      sourceId: 'upload', combo, cellSize: 10, constraints, budget: { maxCandidates: 1500, maxMs: 6000 },
      calibration: { method: calibrationNames[calibration.method], mmPerPixel: scale },
    };
    setResult(null);
    setBusy(true);
    setStatus('求解中…');
    const handle = runSolver(
      { combo, views, cellSize: snapshot.cellSize, constraints, budget: snapshot.budget },
      (n) => {
        if (solveRef.current === handle) setStatus(`求解中 · 已评估 ${n} 个候选`);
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

  const buildVisionRequest = () => {
    if (!canUseWork || readRef.current) throw new Error('请先确认当前图纸。');
    return {
      feature: 'vision' as const,
      text: JSON.stringify({ task: '辅助人工校正工程图', regions, dimensions: readDimensions(dims), calibration: { method: calibrationNames[calibration.method], mmPerPixel: scaleError ? null : scale }, localSegmentCount: segs.length }),
      image: visionPreview(work.canvas),
    };
  };

  return (
    <div className="page recognize-page" style={{ minHeight: dragHeight }}
      onKeyDown={e => {
        if (!canUseWork || !(e.target instanceof Element) || e.target.closest('input,select,textarea,dialog,[contenteditable]')) return;
        if (e.key === 'Escape') { setLineStart(null); setMode('inspect'); }
        if ((e.ctrlKey || e.metaKey) && !e.altKey && ['z', 'y'].includes(e.key.toLowerCase())) {
          e.preventDefault();
          stepHistory(e.key.toLowerCase() === 'y' || e.shiftKey ? 'redo' : 'undo');
        }
      }}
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
          {!work && <p className="page-sub">两图求解，第三图复核。</p>}
          <p className="panel-hint rec-status" role="status">{status || (canUseWork && result ? '已求解' : '')}</p>
        </div>
        <ProjectFiles canvas={canUseWork ? work.canvas : null} open={() => projectInput.current?.click()}
          disabled={!canUseWork || busy || !!dragHeight} report={setStatus}
          snapshot={() => ({
            width: work!.bin.w, height: work!.bin.h, dims, calibration,
            regions, lines: segs, pairChoice, allowCurved,
          })} />
      </div>

      {typeof uploadPhase === 'object' && (
        <div className="solve-banner contradiction rec-recovery">
          <div ref={uploadAlert} role="alert" tabIndex={-1}>
            <b>上传失败</b>
            <p>{uploadPhase.failed}</p>
            {work && <p>上一张图纸已锁定。</p>}
          </div>
          {work && <button className="chip-btn" type="button" onClick={() => {
            setUploadPhase('ready');
            setStatus('已恢复上一张图纸');
            uploadButton.current?.focus({ preventScroll: true });
          }}>继续使用上一张</button>}
        </div>
      )}

      <div className={`rec-toolbar rec-drop${work ? '' : ' is-empty'}${dragging ? ' is-dragging' : ''}`}>
        {!work && <>
          <svg className="rec-file-icon" viewBox="0 0 88 88" fill="none" stroke="currentColor" strokeWidth="2.5" strokeLinejoin="round" strokeLinecap="round" aria-hidden="true">
            <path d="M23 10h28l17 17v44a6 6 0 0 1-6 6H23a6 6 0 0 1-6-6V16a6 6 0 0 1 6-6Z"/>
            <path d="M50 10v13a5 5 0 0 0 5 5h13M30 44V29h8v8h10v7H30Zm0 6h18v10H30zM38 50v10"/>
            <circle cx="66" cy="65" r="17" fill="var(--site-surface)"/>
            <path d="M66 73V57m-6 6 6-6 6 6"/>
          </svg>
          <h3>{dragging ? '松开以载入图纸' : '拖放图纸到这里'}</h3>
          <p id="rec-formats">JPG、PNG、WebP · 8 MB 以内</p>
        </>}
        <div className="rec-file-actions">
        <button ref={uploadButton} className="primary-btn small rec-upload" type="button" aria-describedby={work ? undefined : 'rec-formats'}
          onClick={() => fileInput.current?.click()}>上传图片</button>
        {!work && <button className="chip-btn rec-example" type="button" onClick={() => void onFile('example')}>试用示例</button>}
        </div>
        <input ref={fileInput} type="file" hidden accept={[...ACCEPT, '.gmproj'].join(',')} onChange={(event) => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          event.currentTarget.value = '';
          void onFile(file);
        }} />
        <input ref={projectInput} type="file" hidden accept=".gmproj" onChange={event => {
          const file = event.currentTarget.files?.[0];
          if (!file) return;
          event.currentTarget.value = '';
          void onFile(file);
        }} />
        {work && <>
        <button className="chip-btn" type="button" disabled={!canUseWork} onClick={() => {
          const edited = JSON.stringify(regions) !== JSON.stringify(initialRegions(work.bin.w, work.bin.h));
          if (segs.length || history.undo.length || history.redo.length || edited) setConfirmRotate(true);
          else rotateDrawing();
        }}>旋转90°</button>
        {confirmRotate && canUseWork && <dialog ref={rotateDialog} className="rec-coordinates rec-rotate" aria-labelledby="rotate-title"
          onCancel={e => { e.preventDefault(); setConfirmRotate(false); }}
          onClick={e => { if (e.target === rotateDialog.current) setConfirmRotate(false); }}>
          <form method="dialog" onSubmit={e => {
            e.preventDefault();
            setConfirmRotate(false);
            rotateDrawing();
          }}>
            <h3 id="rotate-title">旋转图纸？</h3>
            <p>将重置选框、图线和撤销记录。可先保存项目。</p>
            <footer>
              <button className="chip-btn" type="button" onClick={() => setConfirmRotate(false)}>取消</button>
              <button type="submit" className="primary-btn">确认旋转</button>
            </footer>
          </form>
        </dialog>}
        <label className="draft-speed">缩放
          <input type="range" min={0.4} max={2.5} step={0.1} value={zoom} onChange={(e) => setZoom(Number(e.target.value))} disabled={!canUseWork} />
        </label>
        <div className="seg-group" role="group" aria-label="编辑模式">
          {(['inspect', 'add', 'move', 'region'] as const).map((m) => (
            <button key={m} className={`seg-btn${mode === m ? ' on' : ''}`} aria-pressed={mode === m} type="button" disabled={!canUseWork} onClick={() => { setShowInk(true); setLineStart(null); setMode(m); }}>
              {m === 'inspect' ? '检查' : m === 'add' ? '添加线' : m === 'move' ? '移动端点' : '划区域'}
            </button>
          ))}
        </div>
        <select value={regionEdit} onChange={(e) => { setLineStart(null); setShowInk(true); setRegionEdit(e.target.value as ViewId); }} aria-label="当前区域" disabled={!canUseWork}>
          {(Object.keys(VIEW_LABEL) as ViewId[]).map((v) => <option key={v} value={v}>{VIEW_LABEL[v]}</option>)}
        </select>
        <div className="rec-history" role="group" aria-label="图线历史">
          <button className="chip-btn" type="button" title="撤销图线 (Ctrl+Z)" disabled={!canUseWork || (!history.undo.length && !lineStart)} onClick={() => stepHistory('undo')}>撤销</button>
          <button className="chip-btn" type="button" title="重做图线 (Ctrl+Y)" disabled={!canUseWork || !history.redo.length || !!lineStart} onClick={() => stepHistory('redo')}>重做</button>
        </div>
        <button className="primary-btn small rec-detect" type="button" disabled={!canUseWork || busy} onClick={runRecognize}>识别候选</button>
        </>}
      </div>
      {!work && <ol className="rec-guide">
        <li><h3>框选视图</h3></li>
        <li><h3>标定尺寸</h3></li>
        <li><h3>校正与求解</h3></li>
      </ol>}
      {!work && <p className="rec-privacy">本地识别。仅点击 AI 分析才发送图片。</p>}

      {work && uploadPhase === 'loading' && (
        <div className="solve-banner">
          <b>上一张图纸</b>
          <p>正在读取新图纸。</p>
        </div>
      )}

      {work && (
        <div className="rec-body">
          <section className="rec-studio" aria-label="图纸预览">
            <div className="rec-canvas-wrap">
              {!canUseWork && <div className="rec-readonly">上一张图纸 · 只读</div>}
              <div className="rec-surface" style={{ width: `${zoom * 100}%` }}>
                <canvas
                  ref={canvasRef}
                  className="rec-canvas"
                  style={{ touchAction: mode === 'inspect' ? 'pan-x pan-y pinch-zoom' : 'none' }}
                  onPointerDown={onPointerDown} onPointerMove={onPointerMove} onPointerUp={onPointerUp}
                  onPointerCancel={onPointerUp} onLostPointerCapture={onPointerUp}
                  aria-label={canUseWork ? '图纸与识别叠加' : '上一张图纸'} aria-disabled={!canUseWork}
                />
                {showInk && <UploadOverlay width={work.bin.w} height={work.bin.h} regions={regions} active={regionEdit}
                  lines={segs} selected={selected} start={lineStart} calibration={calibration} />}
              </div>
            </div>
            <div className="rec-studio-footer">
              <span>{lineStart ? '点选终点' : mode === 'calibrate' ? '点选标定端点' : mode === 'region' ? `框选${VIEW_LABEL[regionEdit]}` :
                mode === 'move' ? '拖动端点' : mode === 'add' ? '点选起点' : `${work.bin.w} × ${work.bin.h} px`}</span>
              <button type="button" disabled={!canUseWork} aria-label="复位缩放" onClick={() => setZoom(1)}>{Math.round(zoom * 100)}%</button>
              <button type="button" disabled={!canUseWork} aria-pressed={showInk} onClick={() => {
                setShowInk(!showInk);
                setMode('inspect');
                setLineStart(null);
              }}>{showInk ? '看原图' : '显示标注'}</button>
            </div>
          </section>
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
                setLineStart(null);
                nextCalibrationPoint.current = 'a';
                setShowInk(true);
                setMode('calibrate');
                setStatus('依次点选 A、B。');
              }} />

            <div className="rec-solve-row">
              <label className="setting-row">
                <span>求解视图</span>
                <select aria-label="求解视图组合" value={pairChoice} onChange={event => {
                  invalidateInput();
                  setPairChoice(event.target.value as PairChoice);
                }}>
                  <option value="auto">自动选择</option>
                  {(Object.keys(COMBO_META) as ViewCombo[]).map(key => <option key={key} value={key}>
                    {COMBO_META[key].known.map(v => VIEW_LABEL[v]).join(' + ')}
                  </option>)}
                </select>
              </label>
              {combo && <p className="rec-routing">
                {COMBO_META[combo].known.map(v => VIEW_LABEL[v]).join(' + ')} → {VIEW_LABEL[COMBO_META[combo].missing]}
                {segs.some(s => s.view === COMBO_META[combo].missing) ? '复核' : '补全'}
              </p>}
            </div>
            <label className="check-row">
              <input type="checkbox" name="allowCurved" checked={allowCurved} onChange={e => {
                invalidateInput();
                setAllowCurved(e.target.checked);
              }} />
              允许曲面候选
            </label>
            <button className="primary-btn" type="button" disabled={busy || segs.length === 0} onClick={runSolve}>确认并求解第三视图</button>
            {result && <button type="button" className="chip-btn rec-jump" onClick={showResults}>查看结果 ↓</button>}
            {error && <div ref={errorAlert} tabIndex={-1} className="solve-banner contradiction rec-error" role="alert">{error}</div>}
            {busy && solveRef.current && <button className="chip-btn" type="button" onClick={() => solveRef.current?.cancel()}>取消求解</button>}
            {notes.length > 0 && (
              <details className="rec-notes"><summary>识别说明</summary>
                <ul className="bank-errors">{notes.map((n, i) => <li key={i}>{n}</li>)}</ul>
              </details>
            )}
            <UploadLineList key={drawingKey} lines={segs} selected={selected} select={setSelected} change={changeLines}
              nextId={() => nextId.current++} width={work.bin.w} height={work.bin.h} view={regionEdit} locked={!canUseWork} />
          </fieldset>
        </div>
      )}

      {canUseWork && aiAvailable && (
        <section className="card bank-detail">
          <AiAnalysis label="AI 分析当前图片" mode="vision" subject={visionSubject} build={buildVisionRequest} />
        </section>
      )}
      {canUseWork && result && outcome && (
        <section ref={results} className="card bank-detail rec-results" tabIndex={-1} aria-label="图纸求解结果">
          <button type="button" className="rec-edit-again text-link" onClick={() => {
            const toolbar = uploadButton.current?.closest('.rec-toolbar');
            toolbar?.scrollIntoView({ block: 'start', behavior: 'instant' });
            toolbar?.querySelector<HTMLButtonElement>('[aria-label="编辑模式"] button.on')?.focus({ preventScroll: true });
          }}>↑ 返回校正</button>
          <SolverSummary outcome={outcome}>
            <p className="panel-hint rec-solve-input">{result.input.calibration.method}
              {' '}{Number(result.input.calibration.mmPerPixel.toPrecision(6))} mm/px
              {(['L', 'W', 'H'] as const).map(key => {
                const value = result.input.constraints?.[key];
                return value === undefined ? null : ` · ${key}=${value} mm`;
              })}
              {result.input.constraints?.allowCurved && ' · 允许曲面'}
            </p>
          </SolverSummary>
          <AiAnalysis label="AI 解释求解结果" subject={result} build={() => explainSolver(outcome, result.input)} />
          {reference && <ThirdViewReview outcome={outcome} reference={reference} source="校正图" />}
          <CandidateComparison candidates={outcome.candidates} />
          <div className="solver-cands">
            {outcome.candidates.map((c, index) => (
              <article className="candidate-card" key={c.id}>
                <header><b>{outcome.candidates.length > 1 && `${index + 1}. `}{c.family}</b><span className="score-badge">{c.kind === 'hull' ? '视觉壳' : '参数族'}</span></header>
                <div className="cand-missing">
                  <MiniView graphic={c.missingView} title="缺失视图" />
                  <span>{VIEW_LABEL[c.missingViewId]}</span>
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

async function decodeDrawing(file: Blob, signal: AbortSignal): Promise<HTMLImageElement> {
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

// JPEG has no alpha. Render transparent ink over the same paper used for
// recognition, without putting a white rectangle on the editing canvas.
function visionPreview(source: HTMLCanvasElement) {
  const paper = document.createElement('canvas');
  paper.width = source.width;
  paper.height = source.height;
  const ctx = paper.getContext('2d');
  if (!ctx) throw new Error('无法生成图片预览。');
  ctx.fillStyle = '#fff';
  ctx.fillRect(0, 0, paper.width, paper.height);
  ctx.drawImage(source, 0, 0);
  return paper.toDataURL('image/jpeg', 0.82);
}

function prepareDrawing(image: HTMLImageElement, rotation: number): DrawingWork {
  const scale = Math.min(1, MAX_DRAWING_SIDE / Math.max(image.naturalWidth, image.naturalHeight));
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
    const offset = i * 4;
    const alpha = data[offset + 3] / 255;
    const luma = 0.299 * data[offset] + 0.587 * data[offset + 1] + 0.114 * data[offset + 2];
    gray[i] = Math.round(luma * alpha + 255 * (1 - alpha));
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
