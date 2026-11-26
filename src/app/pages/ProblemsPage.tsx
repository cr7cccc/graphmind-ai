/**
 * ProblemsPage — 阶段08 高质量交互题库。
 * 14 题（基础 4 / 进阶 5 / 挑战 5），全部由统一引擎实时生成模型/视图/答案/动画。
 * 分类、搜索、难度筛选、随机练习、学习进度（本机存储）；每题自测（正确投影 vs 真实派生错误）。
 * 精选演示案例（GM-10 内腔）一键进入工作台联动演示。
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { BANK, filterBank, loadProblem, randomBank, type BankProblem, type LoadedProblem, type Tier } from '../../engines/ProblemBank';
import { extractView } from '../../core/exercise';
import { storage } from '../../engines/StorageService';
import { MiniView } from '../components/MiniView';
import { useStore, useToast } from '../store';

const VIEW_NAME: Record<string, string> = { front: '主视图', top: '俯视图', left: '左视图' };
const TIERS: (Tier | null)[] = [null, '基础', '进阶', '挑战'];

export function ProblemsPage() {
  const { dispatch } = useStore();
  const { push } = useToast();
  const navigate = useNavigate();
  const [tier, setTier] = useState<Tier | null>(null);
  const [query, setQuery] = useState('');
  const [selectedId, setSelectedId] = useState<string | null>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [progress, setProgress] = useState(() => storage.getBankProgress());

  const list = useMemo(() => filterBank({ tier, query }), [tier, query]);
  const selected: LoadedProblem | null = useMemo(() => {
    const p = BANK.find((x) => x.id === selectedId);
    return p ? loadProblem(p) : null;
  }, [selectedId]);

  const open = (p: BankProblem) => {
    setSelectedId(p.id);
    setChosen(null);
    setRevealed(false);
    storage.markBankSeen(p.id);
    setProgress(storage.getBankProgress());
  };

  const answer = (key: string, correct: boolean) => {
    if (chosen || !selected) return;
    setChosen(key);
    const p = selected.problem;
    // 计入本机学习记录（与“学习记录”页同一数据源，不再只写早期练习面板）
    storage.recordAnswer({
      specId: p.specId,
      specName: `${p.id} ${p.name}`,
      targetView: p.targetView,
      correct,
    });
    if (correct) {
      storage.markBankSolved(p.id);
      setProgress(storage.getBankProgress());
      push(`回答正确：${p.name} 已掌握`);
    } else {
      const chosenOpt = selected.quiz.find((o) => o.key === key);
      const rightOpt = selected.quiz.find((o) => o.correct);
      // 记录错因标签（教学助手“错误分析/学习建议”据此给出针对性讲解）
      storage.recordQuizMiss(p.id, p.name, chosenOpt?.label ?? `选项${key}`, rightOpt?.label ?? '标准答案');
      push('回答错误：对照典型错误说明检查可见性与三等关系');
    }
  };

  const loadToWorkbench = (p: BankProblem) => {
    // 连题面一起载入：工作台显示本题题面、参数与目标视图（同一题库数据源）
    dispatch({ type: 'load-problem', problemId: p.id, specId: p.specId, params: p.params });
    navigate(`/workbench?problem=${p.id}`);
  };

  const demo = (p: BankProblem) => {
    navigate(`/workbench?demo=1&spec=${p.specId}&target=${p.targetView}`);
  };

  const solvedCount = BANK.filter((p) => progress[p.id]?.solved).length;

  return (
    <div className="page problems-page">
      <div className="page-head">
        <h2>交互题库</h2>
        <p className="page-sub">
          {BANK.length} 道原创例题（基础4 / 进阶4 / 挑战4），模型·视图·答案·动画全部由统一几何引擎实时生成；
          已掌握 {solvedCount}/{BANK.length}。挑战级含多解与信息不足案例，系统不猜测唯一答案。
        </p>
      </div>

      <div className="bank-toolbar">
        <input
          className="bank-search"
          value={query}
          onChange={(e) => setQuery(e.target.value)}
          placeholder="搜索题号 / 名称 / 知识点 / 尺寸…"
          aria-label="搜索题库"
        />
        <div className="seg-group" role="group" aria-label="难度筛选">
          {TIERS.map((t) => (
            <button key={t ?? 'all'} className={`seg-btn${tier === t ? ' on' : ''}`} type="button" onClick={() => setTier(t)}>
              {t ?? '全部'}
            </button>
          ))}
        </div>
        <button className="ghost-btn" type="button" onClick={() => open(randomBank(selectedId ?? undefined))}>随机练习</button>
      </div>

      <div className="bank-grid">
        {list.map((p) => (
          <article className={`bank-card${selectedId === p.id ? ' active' : ''}`} key={p.id}>
            <header>
              <b>{p.id}</b>
              <span className={`tier-badge t${p.difficulty}`}>{p.tier}</span>
              <span className="difficulty">{'★'.repeat(p.difficulty)}</span>
              {progress[p.id]?.solved && <span className="prog-badge solved">已掌握</span>}
              {!progress[p.id]?.solved && progress[p.id]?.seen && <span className="prog-badge">已学习</span>}
            </header>
            <h3>{p.name}</h3>
            <p className="bank-dims">{p.dims}</p>
            <p className="bank-views">已知 {p.knownViews.map((v) => VIEW_NAME[v]).join('+')} → 求 {VIEW_NAME[p.targetView]}</p>
            <div className="bank-tags">{p.knowledge.map((k) => <span key={k}>{k}</span>)}</div>
            <div className="bank-actions">
              <button className="ghost-btn small" type="button" onClick={() => open(p)}>打开 / 自测</button>
              {p.demo && <button className="primary-btn small" type="button" onClick={() => demo(p)}>现场演示</button>}
            </div>
          </article>
        ))}
        {list.length === 0 && <p className="empty-state">没有匹配的题目，试试清空搜索或切换难度。</p>}
      </div>

      {selected && (
        <section className="card bank-detail">
          <div className="card-head">
            <h2>{selected.problem.id} · {selected.problem.name}</h2>
            <div className="tool-group">
              <button className="ghost-btn small" type="button" onClick={() => loadToWorkbench(selected.problem)}>载入工作台</button>
              {selected.problem.demo && <button className="primary-btn small" type="button" onClick={() => demo(selected.problem)}>现场演示</button>}
              <button className="ghost-btn small" type="button" onClick={() => setSelectedId(null)}>收起</button>
            </div>
          </div>

          <div className="bank-detail-body">
            <div className="bank-known">
              <h3 className="panel-title">已知视图{selected.problem.silhouetteOnly ? '（仅轮廓，虚线缺失）' : ''}</h3>
              <div className="bank-known-views">
                {selected.problem.knownViews.map((v) => (
                  <figure key={v}>
                    <MiniView graphic={knownGraphic(selected, v)} title={VIEW_NAME[v]} />
                    <figcaption>{VIEW_NAME[v]}</figcaption>
                  </figure>
                ))}
              </div>
              <p className="panel-hint">{selected.problem.dims} · 待求：{VIEW_NAME[selected.problem.targetView]}</p>
              <h3 className="panel-title">知识点</h3>
              <div className="bank-tags">{selected.problem.knowledge.map((k) => <span key={k}>{k}</span>)}</div>
              {selected.solver && (
                <div className={`solve-banner ${selected.solver.status}`}>
                  <b>求解器判定：{selected.solver.status}</b>
                  <p>{selected.solver.message}</p>
                </div>
              )}
            </div>

            <div className="bank-quiz">
              <h3 className="panel-title">自测：选出正确的{VIEW_NAME[selected.problem.targetView]}</h3>
              <div className="quiz-grid">
                {selected.quiz.map((o) => (
                  <button
                    key={o.key}
                    type="button"
                    className={`quiz-opt${chosen === o.key ? (o.correct ? ' correct' : ' wrong') : ''}${chosen && o.correct ? ' correct' : ''}`}
                    disabled={!!chosen}
                    onClick={() => answer(o.key, o.correct)}
                  >
                    <MiniView graphic={o.graphic} title={`选项${o.key}`} />
                    <span>{o.key}</span>
                  </button>
                ))}
              </div>
              {chosen && (
                <p className="quiz-feedback">
                  {selected.quiz.find((o) => o.key === chosen)?.correct
                    ? '✓ 正确。该选项与标准投影逐线一致。'
                    : '✗ 错误。正确选项已标出；对照下方典型错误理解差异。'}
                </p>
              )}
              <div className="bank-actions">
                <button className="ghost-btn small" type="button" onClick={() => setRevealed(!revealed)}>
                  {revealed ? '隐藏标准答案' : '显示标准答案'}
                </button>
              </div>
              {revealed && (
                <figure className="bank-answer">
                  <MiniView graphic={selected.answer} title="标准答案" />
                  <figcaption>标准{VIEW_NAME[selected.problem.targetView]}（统一引擎投影）</figcaption>
                </figure>
              )}
              <h3 className="panel-title">解题说明</h3>
              <p className="bank-solution">{selected.problem.solution}</p>
              <h3 className="panel-title">典型错误</h3>
              <ul className="bank-errors">
                {selected.errors.map((e) => (
                  <li key={e.id}><b>{e.label}</b>：{e.description}</li>
                ))}
              </ul>
              <p className="panel-hint">教学动画：载入工作台后在“逐笔制图动画”卡片跟随步骤绘制本题第三视图。</p>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}

function knownGraphic(loaded: LoadedProblem, v: string) {
  const g = extractView(loaded.drawing, v as 'front');
  if (!loaded.problem.silhouetteOnly) return g;
  return { ...g, strokes: g.strokes.filter((s) => s.type !== 'hidden') };
}