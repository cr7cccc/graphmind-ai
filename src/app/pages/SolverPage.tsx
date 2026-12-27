/**
 * SolverPage — 阶段06 求解工作台：已知两视图 → 第三视图与三维候选重建。
 * 输入为真实几何生成的已知两视图（或无单位坐标+尺寸），求解经
 * ThirdViewSolver：投影约束 → 视觉壳可行域 → 受限参数格搜索 → 重投影验证。
 * 仅展示通过验证的候选；多解显式列出并允许补充尺寸/特征约束缩小范围；
 * 未穷尽时明确“结论仅在已搜索范围内成立”。
 */
import { useEffect, useMemo, useRef, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { ALL_MODEL_LIBRARY, defaultParams } from '../../core/library';
import { buildBundle } from '../../engines/GeometryEngine';
import { extractView } from '../../core/exercise';
import { COMBO_META, type SolverOutcome, type ViewCombo } from '../../engines/ThirdViewSolver';
import { runSolver, SOLVER_CANCELLED, type SolverHandle } from '../solverRunner';
import type { ViewId } from '../../core/types';
import { MiniView } from '../components/MiniView';
import { CandidateComparison } from '../components/CandidateComparison';
import { AiAnalysis } from '../components/AiAnalysis';
import { explainSolver, type SolverContext } from '../aiGeometry';
import { useStore, useToast } from '../store';

const STATUS_LABEL: Record<SolverOutcome['status'], string> = {
  unique: '唯一验证候选',
  multiple: '多解（两视图不足）',
  contradiction: '输入矛盾',
  insufficient: '信息不足',
  unsupported: '超出支持范围',
  timeout: '搜索超时/超预算',
};

const initialInput = {
  combo: 'front-top' as ViewCombo,
  sourceId: 'cell-notch',
  cell: 10,
  dimL: '', dimW: '', dimH: '',
  allowCurved: true, reqSlot: false, reqHole: false, reqStep: false,
  maxCand: 2000, maxMs: 6000,
};

export function SolverPage() {
  const { dispatch } = useStore();
  const { push } = useToast();
  const navigate = useNavigate();

  const [input, setInput] = useState(initialInput);
  const { combo, sourceId, cell, dimL, dimW, dimH, allowCurved, reqSlot, reqHole, reqStep, maxCand, maxMs } = input;
  const [result, setResult] = useState<{ input: SolverContext; outcome: SolverOutcome } | null>(null);
  const outcome = result?.outcome;
  const [running, setRunning] = useState(false);
  const [progress, setProgress] = useState(0);
  const [cancelNote, setCancelNote] = useState('');
  const progressRef = useRef(0);
  const handleRef = useRef<SolverHandle | null>(null);
  useEffect(() => () => {
    const handle = handleRef.current;
    handleRef.current = null;
    handle?.cancel();
  }, []);

  const changeInput = <K extends keyof typeof initialInput,>(key: K, value: (typeof initialInput)[K]) => {
    if (input[key] === value) return;
    const handle = handleRef.current;
    handleRef.current = null;
    handle?.cancel();
    if (handle || outcome) setCancelNote('输入已修改，请重新求解');
    setRunning(false);
    setResult(null);
    setInput((previous) => ({ ...previous, [key]: value }));
  };

  const source = ALL_MODEL_LIBRARY.find((s) => s.id === sourceId) ?? ALL_MODEL_LIBRARY[0];
  const sourceDrawing = useMemo(() => {
    try {
      return buildBundle(source, defaultParams(source)).drawing;
    } catch {
      return null;
    }
  }, [source]);

  const known = COMBO_META[combo].known;
  const missing = COMBO_META[combo].missing;

  const run = () => {
    if (handleRef.current) return;
    if (!sourceDrawing) {
      push('来源模型几何重建失败，无法提供已知视图');
      return;
    }
    setRunning(true);
    setResult(null);
    setProgress(0);
    progressRef.current = 0;
    setCancelNote('');
    const num = (s: string): number | undefined => (s.trim() === '' ? undefined : Number(s));
    const snapshot = {
      combo,
      cellSize: cell,
      constraints: {
        L: num(dimL), W: num(dimW), H: num(dimH),
        allowCurved, requireSlot: reqSlot, requireHole: reqHole, requireStep: reqStep,
      },
      budget: { maxCandidates: maxCand, maxMs },
    };
    const handle = runSolver(
      {
        ...snapshot,
        views: {
          [known[0]]: { graphic: extractView(sourceDrawing, known[0]), mm: true },
          [known[1]]: { graphic: extractView(sourceDrawing, known[1]), mm: true },
        },
      },
      (n) => {
        if (handleRef.current !== handle) return;
        progressRef.current = n;
        setProgress(n);
      },
    );
    handleRef.current = handle;
    void handle.promise.then((res) => {
      if (handleRef.current !== handle) return;
      handleRef.current = null;
      setRunning(false);
      if (res === SOLVER_CANCELLED) {
        setCancelNote(`求解已取消（已评估 ${progressRef.current} 个候选）。可缩小网格步长范围或放宽特征约束后重试。`);
        return;
      }
      setResult({ input: { ...snapshot, sourceId }, outcome: res });
    });
  };

  const loadCandidate = (specId: string, params: Record<string, number>) => {
    dispatch({ type: 'select-model', specId, params });
    push(`已载入候选：${specId}`);
    navigate('/workbench');
  };

  return (
    <div className="page solver-page">
      <div className="page-head">
        <h2>第三视图求解工作台</h2>
        <p className="page-sub">
          已知两视图 → 投影约束 → 三维可行域（视觉壳）→ 受限候选搜索 → <b>重投影一致性验证</b> → 生成缺失视图。
          只有通过验证的候选才会展示；多解显式列出，不猜测唯一立体。
        </p>
      </div>

      <div className="solver-layout">
        <section className="card solver-controls">
          <h3 className="panel-title">输入与约束</h3>
          <label className="setting-row">
            <span>视图组合</span>
            <select value={combo} onChange={(e) => changeInput('combo', e.target.value as ViewCombo)}>
              {(Object.keys(COMBO_META) as ViewCombo[]).map((c) => (
                <option key={c} value={c}>{COMBO_META[c].label}</option>
              ))}
            </select>
          </label>
          <label className="setting-row">
            <span>已知视图来源</span>
            <select value={sourceId} onChange={(e) => changeInput('sourceId', e.target.value)}>
              {ALL_MODEL_LIBRARY.map((s) => <option key={s.id} value={s.id}>{s.name}</option>)}
            </select>
          </label>
          <label className="setting-row">
            <span>网格步长</span>
            <select value={cell} onChange={(e) => changeInput('cell', Number(e.target.value))}>
              {[5, 10, 20].map((c) => <option key={c} value={c}>{c} mm</option>)}
            </select>
          </label>
          <p className="panel-hint">已知两视图（来源模型的第三视图被隐藏）：</p>
          <div className="solver-known">
            {sourceDrawing && known.map((v) => (
              <figure key={v}>
                <MiniView graphic={extractView(sourceDrawing, v)} title={`${v} 已知视图`} />
                <figcaption>{v === 'front' ? '主视图' : v === 'top' ? '俯视图' : '左视图'}</figcaption>
              </figure>
            ))}
          </div>
          <h3 className="panel-title">补充尺寸（可选，mm）</h3>
          <div className="solver-dims">
            <label>L<input value={dimL} onChange={(e) => changeInput('dimL', e.target.value)} placeholder="自动" inputMode="decimal" /></label>
            <label>W<input value={dimW} onChange={(e) => changeInput('dimW', e.target.value)} placeholder="自动" inputMode="decimal" /></label>
            <label>H<input value={dimH} onChange={(e) => changeInput('dimH', e.target.value)} placeholder="自动" inputMode="decimal" /></label>
          </div>
          <h3 className="panel-title">几何特征约束</h3>
          <label className="check-row"><input type="checkbox" checked={allowCurved} onChange={(e) => changeInput('allowCurved', e.target.checked)} />允许曲面候选（圆柱/圆锥/球/开槽圆柱/圆孔）</label>
          <label className="check-row"><input type="checkbox" checked={reqSlot} onChange={(e) => changeInput('reqSlot', e.target.checked)} />必须含槽/缺口</label>
          <label className="check-row"><input type="checkbox" checked={reqHole} onChange={(e) => changeInput('reqHole', e.target.checked)} />必须含孔</label>
          <label className="check-row"><input type="checkbox" checked={reqStep} onChange={(e) => changeInput('reqStep', e.target.checked)} />必须含阶梯</label>
          <h3 className="panel-title">计算预算</h3>
          <div className="solver-dims">
            <label>候选上限<input value={maxCand} onChange={(e) => changeInput('maxCand', Number(e.target.value) || 1)} inputMode="numeric" /></label>
            <label>毫秒上限<input value={maxMs} onChange={(e) => changeInput('maxMs', Number(e.target.value) || 1)} inputMode="numeric" /></label>
          </div>
          <button className="primary-btn" type="button" onClick={run} disabled={running}>
            {running ? `求解中… 已评估 ${progress}` : `求解${COMBO_META[combo].label.split('→')[1] ?? ''}`}
          </button>
          {running && (
            <button className="chip-btn" type="button" onClick={() => handleRef.current?.cancel()}>取消求解</button>
          )}
        </section>

        <section className="card solver-results">
          <h3 className="panel-title">求解结果</h3>
          {result && !running && <AiAnalysis label="AI 解释求解结果" subject={result} build={() => explainSolver(result.outcome, result.input)} />}
          {!outcome && !running && <p className="empty-state" role="status">{cancelNote || '选择组合与来源后点击求解。搜索空间 = 视觉壳 + 受支持规格在固定包围盒下的形状参数格。'}</p>}
          {running && <p className="empty-state">正在建立投影约束、构造视觉壳并逐候选重投影验证…（{handleRef.current?.mode === 'main' ? '本环境无 Worker，已在主线程按预算求解' : '后台线程求解，页面可继续操作'}；已评估 {progress} 个候选，可随时取消）</p>}
          {outcome && (
            <>
              <div className={`solve-banner ${outcome.status}`} role="status">
                <b>{STATUS_LABEL[outcome.status]}</b>
                <p>{outcome.message}</p>
                <span className="solve-meta">
                  已评估 {outcome.searched} 候选 · 耗时 {outcome.elapsedMs} ms · 视觉壳 {outcome.hullCells} 单元 ·
                  包围盒 {outcome.bbox.L.toFixed(0)}×{outcome.bbox.W.toFixed(0)}×{outcome.bbox.H.toFixed(0)} mm ·
                  {outcome.exhausted ? '搜索已穷尽' : '搜索未穷尽（结论限已搜索范围）'}
                </span>
              </div>
              {outcome.status === 'multiple' && (
                <p className="panel-hint">缩小范围：补充总体尺寸、勾选几何特征约束、或减小网格步长后重新求解；也可载入候选到工作台对照第三视图。</p>
              )}
              <CandidateComparison candidates={outcome.candidates} />
              <div className="solver-cands">
                {outcome.candidates.map((c, index) => (
                  <article className="candidate-card" key={c.id}>
                    <header>
                      <b>{outcome.candidates.length > 1 && `${index + 1}. `}{c.family}</b>
                      <span className={`score-badge ${c.kind}`}>{c.kind === 'hull' ? '视觉壳' : '参数族'}</span>
                    </header>
                    <div className="cand-missing">
                      <MiniView graphic={c.missingView} title={`候选缺失视图 ${c.missingViewId}`} />
                      <span>缺失视图：{c.missingViewId === 'front' ? '主视图' : c.missingViewId === 'top' ? '俯视图' : '左视图'}</span>
                    </div>
                    <p className="cand-diff">{c.difference}</p>
                    <p className="cand-params">体积 {c.volumeMm3.toFixed(0)} mm³ · 参数 {JSON.stringify(c.params)}</p>
                    {c.load ? (
                      <button className="ghost-btn small" type="button" onClick={() => loadCandidate(c.load!.specId, c.load!.params)}>
                        载入工作台对照 →
                      </button>
                    ) : (
                      <span className="panel-hint">网格候选仅供对照（不可直接参数化加载）</span>
                    )}
                  </article>
                ))}
              </div>
            </>
          )}
        </section>
      </div>
    </div>
  );
}
