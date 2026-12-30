/**
 * WorkbenchPage — 智能绘图工作台。
 * 布局：左侧题目与操作，中间图纸、播放控制和三维模型，右侧参数与助教。
 * 数据流：store（统一几何源 bundle）→ ModelViewer / DrawingPanel / StepsBar 单向同步；
 * 播放控制经共享 DrawingView 实例下发；笔画联动经 onActive/onHover 回传 store 派生高亮。
 */
import { lazy, Suspense, useCallback, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { Link, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { AiAnalysis } from '../components/AiAnalysis';
import { ALL_MODEL_LIBRARY, GENERAL_NOTES } from '../../core/library';
import { runSelfTest } from '../../core/selftest';
import { findProblem } from '../../engines/ProblemLibrary';
import { BANK } from '../../engines/ProblemBank';
import { solveFromDrawing, type SolveResult } from '../../engines/ReconstructionEngine';
import { stepIndexForStroke } from '../../engines/AITutor';
import { storage } from '../../engines/StorageService';
import type { Stroke2D, Vec3, ViewId } from '../../engines/spec';
import { Viewer3D, type CameraMode, type DisplayMode, type PickResult } from '../../ui/viewer3d';
import type { DrawingView } from '../../ui/drawing2d';
const ModelViewer = lazy(() => import('../components/ModelViewer'));
import { DrawingPanel } from '../components/DrawingPanel';
import { StepsBar } from '../components/StepsBar';
import { DraftPlayer } from '../components/DraftPlayer';
import { UnfoldDialog } from '../components/UnfoldDialog';
import { TutorPanel } from '../components/TutorPanel';
import { buildDraftPlan, type DraftPlan } from '../../core/draftplan';
import type { TutorContext } from '../../engines/TutorEngine';
import type { DraftStep } from '../../core/draftplan';
import { useStore, useToast } from '../store';
import { usePaneNavigation } from '../usePaneNavigation';

type LeftTab = 'problem' | 'notes' | 'source' | 'reconstruct';

const VIEW_NAME: Record<string, string> = { front: '主视图', top: '俯视图', left: '左视图' };

export function WorkbenchPage() {
  const { state, spec, bundle, building, buildError, lesson, dispatch, retry } = useStore();
  const { push } = useToast();
  const navigation = usePaneNavigation();

  const [tab, setTab] = useState<LeftTab>('problem');
  const [playing, setPlaying] = useState(false);
  const [progress01, setProgress01] = useState(0);
  const [progressLabel, setProgressLabel] = useState('逐笔动画 · 待播放');
  const [activeStroke, setActiveStroke] = useState<Stroke2D | null>(null);
  const [hoverStroke, setHoverStroke] = useState<Stroke2D | null>(null);
  const [selftestRows, setSelftestRows] = useState<{ name: string; pass: boolean; detail: string }[] | null>(null);
  const [solveResult, setSolveResult] = useState<SolveResult | null>(null);
  const [unfolding, setUnfolding] = useState(false);
  const [solving, setSolving] = useState(false);
  const solveTimer = useRef(0);
  useLayoutEffect(() => {
    setSolveResult(null);
    setSelftestRows(null);
    setUnfolding(false);
    setSolving(false);
    setHoverStroke(null);
    setActiveStroke(null);
    return () => window.clearTimeout(solveTimer.current);
  }, [bundle, state.problemId]);
  const [displayMode, setDisplayMode] = useState<DisplayMode>('solid');
  const [cameraMode, setCameraMode] = useState<CameraMode>('perspective');
  const [showGrid, setShowGrid] = useState(true);
  const [showAxes, setShowAxes] = useState(true);
  const [pickInfo, setPickInfo] = useState<PickResult | null>(null);
  const [draftTarget, setDraftTarget] = useState<ViewId>('left');
  const [demoAuto, setDemoAuto] = useState(false);
  const [sidebarOpen, setSidebarOpen] = useState(true);
  const [fullscreen, setFullscreen] = useState(false);
  const [searchParams] = useSearchParams();
  const isDemo = searchParams.get('demo') === '1';
  const [showOnboard, setShowOnboard] = useState(() => {
    try { return !isDemo && localStorage.getItem('gm-onboarded') !== '1'; } catch { return false; }
  });
  const guide = useRef<HTMLDialogElement>(null);
  const modelList = useRef<HTMLDivElement>(null);
  const [modelQuery, setModelQuery] = useState('');
  const query = modelQuery.trim().toLowerCase();
  const models = query ? ALL_MODEL_LIBRARY.filter(m =>
    [m.name, m.id, m.description].some(text => text.toLowerCase().includes(query))) : ALL_MODEL_LIBRARY;
  const { hash, key, search } = useLocation();
  const navigate = useNavigate();
  const sectionHash = hash || (isDemo ? '#draft' : '');
  const section = workbenchSections.find(({ id }) => sectionHash === '#' + id);
  const mobilePane = section?.pane ?? '3d';

  useLayoutEffect(() => {
    const dialog = guide.current;
    if (!showOnboard || !dialog) return;
    dialog.showModal();
    return () => dialog.close();
  }, [showOnboard]);

  // 移动端快速换题时只移动模型列表，避免把上方绘图区域滚出视口。
  useLayoutEffect(() => {
    const list = modelList.current;
    if (!list || !sidebarOpen || list.scrollWidth <= list.clientWidth) return;
    const card = list.querySelector<HTMLElement>('.model-card.active');
    if (!card) return;
    const item = card.getBoundingClientRect(), bounds = list.getBoundingClientRect();
    if (item.left < bounds.left || item.right > bounds.right) {
      list.scrollLeft += item.left - bounds.left;
    }
  }, [sidebarOpen, state.specId, tab, query]);

  // 题目入口：/workbench?problem=GM-05（题库/练习/记录页跳转携带），载入题面、参数与目标视图
  useEffect(() => {
    const pid = searchParams.get('problem');
    if (!pid) return;
    const p = BANK.find((x) => x.id === pid);
    if (!p) return;
    dispatch({ type: 'load-problem', problemId: p.id, specId: p.specId, params: p.params });
    setDraftTarget(p.targetView);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);

  // 现场演示入口：/workbench?demo=1&spec=..&target=..
  useEffect(() => {
    if (searchParams.get('demo') === '1') {
      const spec = searchParams.get('spec');
      const target = searchParams.get('target') as ViewId | null;
      if (spec && !BANK.some(p => p.id === searchParams.get('problem'))) dispatch({ type: 'select-model', specId: spec });
      if (target === 'front' || target === 'top' || target === 'left') setDraftTarget(target);
      setDemoAuto(true);
      dispatch({ type: 'set-flag', key: 'link3d', value: true });
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [searchParams]);
  const [draftStep, setDraftStep] = useState<DraftStep | null>(null);

  const drawViewRef = useRef<DrawingView | null>(null);
  const viewerRef = useRef<Viewer3D | null>(null);
  const scrubbing = useRef(false);
  const prevSpecId = useRef(state.specId);
  const [preserveView, setPreserveView] = useState(false);

  // 换模型复位视角；参数微调保留视角
  useEffect(() => {
    setPreserveView(prevSpecId.current === state.specId);
    prevSpecId.current = state.specId;
    setPickInfo(null);
  }, [state.specId, bundle]);

  // 题面：优先用阶段08 题库（GM-xx，与练习/自测同源），否则退回早期题号（p-*）
  const bankProblem = state.problemId ? BANK.find((p) => p.id === state.problemId) : undefined;
  const legacyProblem = state.problemId && !bankProblem ? findProblem(state.problemId) : undefined;
  const brief = bankProblem
    ? {
        tag: bankProblem.knowledge[0] ?? bankProblem.tier,
        difficulty: bankProblem.difficulty,
        title: `${bankProblem.id} · ${bankProblem.name}`,
        task: `已知${bankProblem.knownViews.map((v) => VIEW_NAME[v]).join('、')}，求画${VIEW_NAME[bankProblem.targetView]}（${bankProblem.dims}）。${bankProblem.solution}`,
        problemId: bankProblem.id,
        targetView: bankProblem.targetView as ViewId,
      }
    : legacyProblem
      ? {
          tag: legacyProblem.tags[0],
          difficulty: legacyProblem.difficulty,
          title: legacyProblem.title,
          task: legacyProblem.task,
          problemId: legacyProblem.id,
          targetView: null,
        }
      : null;

  // 步骤 → 时间轴首笔映射
  const stepFirstIndex = useMemo<(number | null)[]>(() => {
    if (!bundle) return lesson.map(() => null);
    const ordered = bundle.drawing.order.map((id) => bundle.drawing.strokes.find((s) => s.id === id)!);
    return lesson.map((st) => {
      if (!st.match) return null;
      const i = ordered.findIndex((s) => st.match!(s));
      return i >= 0 ? i : null;
    });
  }, [bundle, lesson]);

  const activeStep = useMemo(() => stepIndexForStroke(lesson, activeStroke), [lesson, activeStroke]);

  // 3D 联动高亮（同一几何源派生）
  const highlightPoints: Vec3[] | null = useMemo(() => {
    if (!state.link3d) return null;
    if (draftStep?.source3D && draftStep.source3D.length > 0) {
      const p = draftStep.source3D;
      return p.length > 2 ? [...p, p[0]] : p;
    }
    const s = activeStroke ?? hoverStroke;
    if (!s || !s.source3D || s.source3D.length === 0) return null;
    return s.closed && s.source3D.length > 2 ? [...s.source3D, s.source3D[0]] : s.source3D;
  }, [state.link3d, activeStroke, hoverStroke, draftStep]);

  // 逐笔动画当前步骤 → 全图对应笔画联动高亮
  useEffect(() => {
    drawViewRef.current?.setLinkedStroke(draftStep?.strokeId ?? null);
  }, [draftStep, bundle]);

  const draftPlan: DraftPlan | null = useMemo(
    () => (bundle ? buildDraftPlan(bundle.drawing, draftTarget) : null),
    [bundle, draftTarget],
  );

  const tutorCtx: TutorContext | null = useMemo(() => {
    if (!bundle) return null;
    return {
      problemName: spec.name,
      specId: spec.id,
      params: state.params,
      drawing: bundle.drawing,
      targetView: draftTarget,
      knownViews: (['front', 'top', 'left'] as ViewId[]).filter((v) => v !== draftTarget),
      plan: draftPlan,
      currentStepIndex: draftStep ? draftStep.index - 1 : null,
      selectedStrokeId: hoverStroke?.id ?? activeStroke?.id ?? null,
      quizWrongLabels: storage
        .getQuizMisses()
        .filter((m) => m.problemId === state.problemId || m.problemId === spec.id)
        .slice(0, 3)
        .map((m) => m.chosenLabel),
      solver: solveResult ? { status: solveResult.status, message: solveResult.message, candidates: solveResult.candidates.map((c, i) => ({ id: `c${i}`, family: c.family })) } : null,
      progress: (state.problemId ? storage.getBankProgress()[state.problemId] : undefined) ?? { seen: false, solved: false },
    };
  }, [bundle, spec, state.params, state.problemId, draftTarget, draftPlan, draftStep, hoverStroke, activeStroke, solveResult]);

  const onSeekStep = useCallback((i: number) => {
    const idx = stepFirstIndex[i];
    drawViewRef.current?.seekToIndex(idx ?? 0);
  }, [stepFirstIndex]);

  // 空格播放/暂停
  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      const t = e.target as HTMLElement;
      const inField = t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLButtonElement || t instanceof HTMLTextAreaElement;
      if (e.defaultPrevented || e.ctrlKey || e.metaKey || e.altKey || guide.current?.open || t.closest?.('dialog, [role="dialog"]')) return;
      if (e.code === 'Escape') { setFullscreen(false); return; }
      if (inField) return;
      if (e.code === 'KeyF') { e.preventDefault(); setFullscreen((f) => !f); return; }
      if (e.code !== 'Space') return;
      e.preventDefault();
      drawViewRef.current?.toggle();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  const runSelfTestNow = useCallback(() => {
    if (!bundle) {
      setSelftestRows([{ name: '暂无几何数据', pass: false, detail: '请先等待重建完成' }]);
      return;
    }
    const results = runSelfTest(bundle.mesh, bundle.drawing);
    setSelftestRows(results);
    const passed = results.filter((r) => r.pass).length;
    storage.recordSelfTest(passed, results.length);
    push(`几何自检 ${passed}/${results.length} 项通过`);
  }, [bundle, push]);

  const runSolve = useCallback(() => {
    if (!bundle) return;
    setSolving(true);
    setSolveResult(null);
    solveTimer.current = window.setTimeout(() => {
      try {
        setSolveResult(solveFromDrawing(bundle.drawing));
      } catch (err) {
        push(`读图反求失败：${err instanceof Error ? err.message : String(err)}`);
        setSolveResult(null);
      } finally {
        setSolving(false);
      }
    }, 0);
  }, [bundle, push]);

  const exportSVG = useCallback(() => {
    if (!bundle) return;
    const svg = drawViewRef.current?.exportSVG() ?? '';
    if (!svg) {
      push('暂无可导出的图样');
      return;
    }
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GraphMind-${spec.name}-三视图.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    push('已导出标准三视图 SVG（GB 线型）');
  }, [bundle, spec.name, push]);

  const copySource = useCallback(async () => {
    if (!bundle) return;
    const ops = bundle.mesh.operations;
    try {
      await navigator.clipboard.writeText(JSON.stringify({ spec: spec.id, name: spec.name, params: bundle.params, operations: ops }, null, 2));
      push('已复制几何 JSON');
    } catch {
      push('复制失败：浏览器未授权剪贴板');
    }
  }, [bundle, spec, push]);

  const drawOpts = state.drawOpts;

  useEffect(() => {
    document.body.dataset.gmFullscreen = fullscreen ? '1' : '0';
    return () => { document.body.dataset.gmFullscreen = '0'; };
  }, [fullscreen]);

  const closeGuide = () => {
    // Close before React detaches the dialog so the browser can restore focus.
    guide.current?.close();
    setShowOnboard(false);
  };
  const dismissOnboard = () => {
    closeGuide();
    try { localStorage.setItem('gm-onboarded', '1'); } catch { /* 忽略 */ }
  };

  const scrolledKey = useRef<string | null>(null);
  useEffect(() => {
    if (!section) { scrolledKey.current = null; return; }
    // The problem brief and animation steps change the page height on initial load.
    if (scrolledKey.current === key || (isDemo && (!demoAuto || building))) return;
    const frame = requestAnimationFrame(() => {
      const target = document.getElementById(section.id);
      if (!target) return;
      scrolledKey.current = key;
      if (isDemo && section.id === 'draft') target.focus({ preventScroll: true });
      target.scrollIntoView({ block: 'start', behavior: isDemo ? 'instant' : 'auto' });
    });
    return () => cancelAnimationFrame(frame);
  }, [section, key, isDemo, demoAuto, building]);

  return (
    <div className={`page workbench-page${fullscreen ? ' fullscreen-mode' : ''}`} data-pane={mobilePane}>
      <nav ref={navigation} className="wb-section-nav glass-surface glass-toolstrip" aria-label="工作台功能">
        {workbenchSections.map(({ id, pane, label }) => (
          <Link key={id} to={{ search, hash: '#' + id }} className={`seg-btn${mobilePane === pane ? ' on' : ''}`}
            aria-current={mobilePane === pane ? 'location' : undefined}>
            {label}
          </Link>
        ))}
      </nav>
      <div className="wb-quickbar glass-surface glass-toolstrip" data-glass-light>
        <label className="wb-quick-select">
          <span className="sr-only">快速切换题目</span>
          <select value={state.specId} onChange={(e) => {
            setModelQuery('');
            dispatch({ type: 'select-model', specId: e.target.value });
          }} aria-label="快速切换题目">
            {ALL_MODEL_LIBRARY.map((m) => <option key={m.id} value={m.id}>{m.name}</option>)}
          </select>
        </label>
        <button className="chip-btn" type="button" aria-expanded={sidebarOpen} onClick={() => setSidebarOpen((o) => !o)}><ToolIcon name="sidebar" />{sidebarOpen ? '收起侧栏' : '展开侧栏'}</button>
        <button className="chip-btn" type="button" aria-pressed={fullscreen} onClick={() => setFullscreen((f) => !f)}><ToolIcon name="expand" />{fullscreen ? '退出全屏' : '全屏学习'}</button>
        <button className="chip-btn" type="button" aria-haspopup="dialog" onClick={() => setShowOnboard(true)}><ToolIcon name="help" />使用引导</button>
        <button className="chip-btn wb-unfold" type="button" aria-haspopup="dialog" disabled={!bundle}
          onClick={() => { drawViewRef.current?.pause(); setUnfolding(true); }}>
          <ToolIcon name="unfold" />投影展开
        </button>
        <span className="wb-quick-hint">空格 播放/暂停 · F 全屏 · Esc 退出</span>
      </div>
      {unfolding && bundle && <UnfoldDialog bundle={bundle} onDismiss={() => setUnfolding(false)} />}
      {showOnboard && (
        <dialog className="wb-guide" ref={guide} aria-labelledby="guide-title" aria-describedby="guide-tips"
          onCancel={event => { event.preventDefault(); closeGuide(); }}
          onClick={event => { if (event.target === guide.current) closeGuide(); }}>
          <div className="about-dialog-panel onboard-panel glass-surface glass-dialog" data-glass-light>
            <h3 id="guide-title">三步开始学习</h3>
            <ol className="onboard-list" id="guide-tips">
              <li><b>选模型</b>，或从题库载入例题。</li>
              <li><b>看投影</b>，转动模型，对照三视图。</li>
              <li><b>练补图</b>，先看逐笔教学，再到练习中心试画。</li>
            </ol>
            <div className="modal-actions">
              <button className="primary-btn" type="button" onClick={dismissOnboard}>开始学习</button>
              <button className="ghost-btn" type="button" onClick={dismissOnboard}>跳过</button>
            </div>
          </div>
        </dialog>
      )}
      <div className={`wb-layout${sidebarOpen ? '' : ' sidebar-collapsed'}`}>
        {/* ---------- 左：题目与操作 ---------- */}
        <aside className="wb-left">
          <nav className="tabs glass-surface glass-toolstrip" data-glass-light role="tablist" aria-label="工作台侧栏">
            {([
              ['problem', '题目/操作'],
              ['notes', '知识点'],
              ['source', '数据源'],
              ['reconstruct', '读图反求'],
            ] as [LeftTab, string][]).map(([k, label]) => (
              <button key={k} className={`tab${tab === k ? ' active' : ''}`} role="tab" aria-selected={tab === k} type="button" onClick={() => setTab(k)}>
                {label}
              </button>
            ))}
          </nav>

          {tab === 'problem' && (
            <section className="tabpane active" role="tabpanel" aria-label="题目与操作">
              {brief ? (
                <div className="problem-brief">
                  <div className="problem-brief-head">
                    <span className="problem-tag">{brief.tag}</span>
                    <span className="difficulty">{'★'.repeat(brief.difficulty)}</span>
                  </div>
                  <h2 className="panel-title">{brief.title}</h2>
                  <p className="panel-hint">{brief.task}</p>
                  {brief.problemId.startsWith('GM-') && (
                    <p className="panel-hint">
                      <Link className="text-link" to={`/practice?problem=${brief.problemId}`}>练习这道题 →</Link>
                    </p>
                  )}
                </div>
              ) : (
                <Link to="/problems" className="text-link wb-bank-link">从题库载入 →</Link>
              )}

              <h2 className="panel-title wb-library">模型库 <span aria-live="polite">{models.length}</span></h2>
              <input type="search" className="model-search" aria-label="搜索模型" placeholder="搜索模型" maxLength={80}
                value={modelQuery} onChange={e => setModelQuery(e.target.value)}
                onKeyDown={e => {
                  if (e.nativeEvent.isComposing) return;
                  if (e.key === 'Escape' && modelQuery) {
                    e.preventDefault();
                    setModelQuery('');
                  } else if (e.key === 'Enter' && query && models.length) {
                    e.preventDefault();
                    const model = models.find(m => m.name === query || m.id === query) ?? models[0];
                    dispatch({ type: 'select-model', specId: model.id });
                  }
                }} />
              {!models.length && <p className="empty-state" role="status">未找到模型</p>}
              <div className="model-list" ref={modelList} role="group" aria-label="教学模型列表">
                {models.map((m) => (
                  <button
                    key={m.id}
                    className={`model-card${m.id === state.specId ? ' active' : ''}`}
                    aria-pressed={m.id === state.specId}
                    title={m.description}
                    type="button"
                    onClick={() => dispatch({ type: 'select-model', specId: m.id })}
                  >
                    <span className="m-cat"><svg className="m-icon" viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3 20 7.5v9L12 21l-8-4.5v-9Z" fill="none" stroke="currentColor" strokeWidth="1.6" /><path d="M4 7.5 12 12l8-4.5M12 12v9" fill="none" stroke="currentColor" strokeWidth="1.2" /></svg></span>
                    <span className="m-body">
                      <span className="m-name">{m.name} <span className="m-dots">{'★'.repeat(m.difficulty)}</span></span>
                      {m.id === state.specId && <span className="m-desc">{m.description}</span>}
                    </span>
                  </button>
                ))}
              </div>

            </section>
          )}

          {tab === 'notes' && (
            <section className="tabpane active" role="tabpanel" aria-label="知识点">
              {spec.notes.map((n) => (
                <div className="note-card" key={n.title}>
                  <h3>{n.title}</h3>
                  <p>{n.body}</p>
                </div>
              ))}
              <h2 className="panel-title">通用知识</h2>
              {GENERAL_NOTES.map((n) => (
                <div className="note-card" key={n.title}>
                  <h3>{n.title}</h3>
                  <p>{n.body}</p>
                </div>
              ))}
            </section>
          )}

          {tab === 'source' && (
            <section className="tabpane active" role="tabpanel" aria-label="统一几何数据源">
              <div className="source-head">
                <h2 className="panel-title">统一几何数据源</h2>
                <div className="source-actions">
                  <button className="ghost-btn small" type="button" onClick={runSelfTestNow} disabled={!bundle} aria-label="运行几何自检" title="运行几何自检">自检</button>
                  <button className="ghost-btn small" type="button" onClick={copySource} disabled={!bundle}>复制 JSON</button>
                </div>
              </div>
              <p className="panel-hint">投影与教学共用当前模型。</p>
              {bundle && (
                <div className="source-stats">
                  <span className="stat">三角面 <b>{bundle.drawing.stats.triangles}</b></span>
                  <span className="stat">棱线 <b>{bundle.drawing.stats.edges}</b></span>
                  <span className="stat">粗实线 <b>{bundle.drawing.stats.visibleStrokes}</b> 笔</span>
                  <span className="stat">虚线 <b>{bundle.drawing.stats.hiddenStrokes}</b> 笔</span>
                  <span className="stat">中心线 <b>{bundle.drawing.stats.centerStrokes}</b> 笔</span>
                </div>
              )}
              {bundle && selftestRows && (
                <div className="selftest" role="status">
                  {selftestRows.map((r, i) => (
                    <div className={`st-row ${r.pass ? 'pass' : 'fail'}`} key={i}>
                      <span className="st-mark">{r.pass ? '✓' : '✗'}</span>
                      <span className="st-name">{r.name}</span>
                      <span className="st-detail">{r.detail}</span>
                    </div>
                  ))}
                </div>
              )}
              {bundle && (
                <pre className="source-json" tabIndex={0}>
                  {JSON.stringify({ spec: spec.id, name: spec.name, params: bundle.params, operations: bundle.mesh.operations }, null, 2)}
                </pre>
              )}
            </section>
          )}

          {tab === 'reconstruct' && (
            <section className="tabpane active" role="tabpanel" aria-label="读图反求">
              <h2 className="panel-title">读图反求</h2>
              <p className="panel-hint">
                由主、俯视图还原模型。限直棱柱、阶梯体、矩形切割体和开槽圆柱。
              </p>
              <button className="primary-btn" type="button" onClick={runSolve} disabled={!bundle || solving}>
                {solving ? '求解中…' : '反求模型'}
              </button>
              {bundle && solveResult && (
                <div className="solve-result">
                  <AiAnalysis label="AI 解释求解结果" subject={solveResult} build={() => ({
                    feature: 'solver',
                    text: JSON.stringify({
                      status: solveResult.status,
                      message: solveResult.message,
                      candidates: solveResult.candidates.slice(0, 10).map(({ params, score, note }) => ({ params, score, note })),
                    }),
                  })} />
                  <div className={`solve-status ${solveResult.status}`}>
                    {solveResult.status === 'matched' ? '✓ 已匹配' : solveResult.status === 'inconsistent' ? '⚠ 视图不自洽' : '△ 无法确定'}
                    <span className="solve-ms">{solveResult.elapsedMs} ms</span>
                  </div>
                  <p className="panel-hint">{solveResult.message}</p>
                  {solveResult.candidates.map((c, i) => (
                    <div className="candidate-card" key={i}>
                      <div className="candidate-head">
                        <strong>{c.family}</strong>
                        <span className={`score-badge score-${c.score === 1 ? 'full' : 'partial'}`}>{c.score === 1 ? '两视图一致' : '部分相似'}</span>
                      </div>
                      <p className="candidate-params">
                        {Object.entries(c.params).map(([k, v]) => `${k}=${v}`).join('，')}
                      </p>
                      <p className="candidate-note">{c.note}</p>
                    </div>
                  ))}
                </div>
              )}
            </section>
          )}
        </aside>

        {/* ---------- 中：三维模型 ---------- */}
        <section className="card viewer-card" id="model">
          <div className="card-head">
            <h2>三维模型</h2>
            <div className="tool-group" role="group" aria-label="视角控制">
              <button className="chip-btn" type="button" title="从前往后看（主视图方向）" onClick={() => viewerRef.current?.goToView('front')}>正视</button>
              <button className="chip-btn" type="button" title="从上往下看（俯视图方向）" onClick={() => viewerRef.current?.goToView('top')}>俯视</button>
              <button className="chip-btn" type="button" title="从左往右看（左视图方向）" onClick={() => viewerRef.current?.goToView('left')}>左视</button>
              <button className="chip-btn" type="button" title="恢复轴测视角" onClick={() => viewerRef.current?.goToView('iso')}>复位</button>
            </div>
          </div>
          <div className="viewer-tools">
            <div className="seg-group" role="group" aria-label="显示模式">
              {([['solid', '实体'], ['wireframe', '线框'], ['transparent', '透明']] as [DisplayMode, string][]).map(([m, label]) => (
                <button key={m} className={`seg-btn${displayMode === m ? ' on' : ''}`} type="button" aria-pressed={displayMode === m} onClick={() => setDisplayMode(m)}>{label}</button>
              ))}
            </div>
            <div className="seg-group" role="group" aria-label="相机模式">
              <button className={`seg-btn${cameraMode === 'perspective' ? ' on' : ''}`} type="button" aria-pressed={cameraMode === 'perspective'} onClick={() => setCameraMode('perspective')}>透视</button>
              <button className={`seg-btn${cameraMode === 'orthographic' ? ' on' : ''}`} type="button" aria-pressed={cameraMode === 'orthographic'} onClick={() => setCameraMode('orthographic')}>正交</button>
            </div>
            <button className={`chip-btn toggle${showGrid ? ' on' : ''}`} type="button" aria-pressed={showGrid} onClick={() => setShowGrid(!showGrid)}>网格</button>
            <button className={`chip-btn toggle${showAxes ? ' on' : ''}`} type="button" aria-pressed={showAxes} onClick={() => setShowAxes(!showAxes)}>坐标轴</button>
            <button
              className={`chip-btn toggle${state.autorotate ? ' on' : ''}`}
              type="button"
              aria-pressed={state.autorotate}
              onClick={() => dispatch({ type: 'set-flag', key: 'autorotate', value: !state.autorotate })}
            >
              旋转
            </button>
          </div>
          <Suspense fallback={<div className="viewer3d viewer-placeholder" role="status">正在加载三维引擎…</div>}>
          <ModelViewer
            mesh={bundle?.mesh ?? null}
            preserveView={preserveView}
            suspended={unfolding}
            displayMode={displayMode}
            cameraMode={cameraMode}
            gridVisible={showGrid}
            axesVisible={showAxes}
            autorotate={state.autorotate}
            highlightPoints={highlightPoints}
            onReady={(v) => (viewerRef.current = v)}
            onPick={setPickInfo}
            onUse2D={() => navigate({ search, hash: '#drawing' })}
          />
          </Suspense>
          {pickInfo && (
            <div className="pick-info" role="status">
              <span className={`pick-kind ${pickInfo.kind}`}>{pickInfo.kind === 'face' ? '选中面' : '选中棱边'}</span>
              <b>{pickInfo.label}</b>
              <span className="pick-detail">{pickInfo.detail}</span>
              <button className="ghost-btn small" type="button" onClick={() => { viewerRef.current?.clearSelection(); setPickInfo(null); }}>清除</button>
            </div>
          )}
          <div className="viewer-hint">拖动旋转 · 滚轮缩放 · 右键平移 · 单击选面 · Shift 选棱</div>
        </section>

        {/* ---------- 右：二维投影 ---------- */}
        <section className="card drawing-card" id="drawing">
          <div className="card-head">
            <h2>标准三视图</h2>
            <div className="tool-group" role="group" aria-label="图样显示控制">
              {([
                ['showHidden', '虚线'],
                ['showCenter', '中心线'],
                ['showGuides', '投影连线'],
                ['showLabels', '标签'],
                ['showDims', '标注'],
              ] as [keyof typeof drawOpts, string][]).map(([k, label]) => (
                <button
                  key={k}
                  className={`chip-btn toggle${drawOpts[k] ? ' on' : ''}`}
                  type="button"
                  aria-pressed={drawOpts[k]}
                  onClick={() => dispatch({ type: 'set-drawopt', key: k, value: !drawOpts[k] })}
                >
                  {label}
                </button>
              ))}
              <span className="tool-sep" aria-hidden="true" />
              <button className="chip-btn" type="button" onClick={() => drawViewRef.current?.zoomOut()} aria-label="缩小">−</button>
              <button className="chip-btn" type="button" onClick={() => drawViewRef.current?.fit()} aria-label="适配窗口">适配</button>
              <button className="chip-btn" type="button" onClick={() => drawViewRef.current?.zoomIn()} aria-label="放大">＋</button>
              <button className="chip-btn" type="button" onClick={() => { drawViewRef.current?.pause(); drawViewRef.current?.seek01(1); }}>完整图样</button>
              <button className="chip-btn" type="button" onClick={exportSVG} disabled={!bundle}>导出 SVG</button>
            </div>
          </div>
          <DrawingPanel
            drawing={bundle?.drawing ?? null}
            opts={drawOpts}
            loading={building}
            error={buildError}
            onRetry={retry}
            onReady={(v) => (drawViewRef.current = v)}
            onActiveStroke={setActiveStroke}
            onHoverStroke={setHoverStroke}
            onProgress={(t01, label) => {
              setProgress01(t01);
              setProgressLabel(label);
              if (!scrubbing.current) {
                const el = document.querySelector<HTMLInputElement>('.anim-progress');
                if (el) el.value = String(Math.round(t01 * 1000));
              }
            }}
            onPlayState={setPlaying}
          />
        </section>
        {/* ---------- 底部：教学步骤 + 播放控制 ---------- */}
        <div className="card wb-bottom">
          <StepsBar
            steps={lesson}
            activeStep={activeStep}
            stepFirstIndex={stepFirstIndex}
            playing={playing}
            progress01={progress01}
            progressLabel={progressLabel}
            speed={state.speed}
            link3d={state.link3d}
            aiBadge
            onPlay={() => drawViewRef.current?.toggle()}
            onStep={() => drawViewRef.current?.step()}
            onReset={() => drawViewRef.current?.reset()}
            onSeek={(v) => {
              scrubbing.current = false;
              drawViewRef.current?.seek01(v);
            }}
            onSpeed={(v) => dispatch({ type: 'set-speed', value: v })}
            onLink3d={(v) => dispatch({ type: 'set-flag', key: 'link3d', value: v })}
            onSeekStep={onSeekStep}
          />
        </div>

        <aside className="wb-inspector" aria-label="属性与助教">
          <section className="card inspector-params glass-surface glass-inspector" data-glass-light>
              <div className="param-panel">
                <div className="source-head">
                  <h2 className="panel-title">参数化探索</h2>
                  <button className="ghost-btn small" type="button" onClick={() => dispatch({ type: 'reset-params' })}>恢复默认</button>
                </div>
                <p className="panel-hint">拖动滑杆，同步更新模型与投影。</p>
                {spec.params.map((p) => {
                  const max = p.clampMax ? Math.min(p.max, p.clampMax(state.params)) : p.max;
                  return (
                    <div className="param-row" key={p.key}>
                      <div className="param-head">
                        <label htmlFor={`param-${p.key}`}>{p.label}</label>
                        <span className="param-val">{state.params[p.key]}</span><span className="param-unit">{p.unit ?? ''}</span>
                      </div>
                      <input
                        id={`param-${p.key}`}
                        type="range"
                        min={p.min}
                        max={max}
                        step={p.step}
                        value={Math.min(state.params[p.key], max)}
                        onChange={(e) => dispatch({ type: 'set-param', key: p.key, value: Number(e.target.value) })}
                      />
                    </div>
                  );
                })}
              </div>
          </section>
          <div id="tutor"><TutorPanel ctx={tutorCtx} openFromNavigation={hash === '#tutor' ? key : undefined} /></div>
        </aside>
      </div>

      {/* ---------- 阶段07：逐笔制图动画（第三视图） ---------- */}
      <section className="card draft-card" id="draft" tabIndex={-1} aria-label="逐笔制图动画">
        <div className="card-head">
          <h2>逐笔制图动画</h2>
        </div>
        <DraftPlayer
          drawing={bundle?.drawing ?? null}
          targetView={draftTarget}
          onTargetView={setDraftTarget}
          onActiveStep={setDraftStep}
          autoPlay={demoAuto}
          suspended={unfolding}
          plan={draftPlan}
        />
      </section>

      {/* ---------- 阶段10：AI 教学助手 ---------- */}
    </div>
  );
}

const workbenchSections = [
  { id: 'drawing', pane: '2d', label: '工程制图' },
  { id: 'model', pane: '3d', label: '三维建模' },
  { id: 'draft', pane: 'teach', label: '逐笔教学' },
  { id: 'tutor', pane: 'practice', label: 'AI 助教' },
] as const;

const toolPaths = {
  unfold: 'M3 3h9v9H3zM12 3h9v9h-9M3 12v9h9v-9M16 16h5v5m0-5-5 5',
  sidebar: 'M3 4.5h18v15H3zM9 4.5v15',
  expand: 'M9 4H4v5m11-5h5v5m0 6v5h-5m-6 0H4v-5',
  help: 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm-2.3-11a2.4 2.4 0 1 1 3.7 2c-.9.55-1.4.9-1.4 2m0 2.6h.01',
};

function ToolIcon({ name }: { name: keyof typeof toolPaths }) {
  return <svg className="glass-tool-icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.6" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true"><path d={toolPaths[name]} /></svg>;
}
