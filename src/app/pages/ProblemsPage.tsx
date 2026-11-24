/**
 * ProblemsPage — 交互题库：例题列表（加载到工作台）+ 快速练习（补画第三视图）。
 * 例题与练习全部由统一几何内核生成；尚未实现的能力（如上传题目识别）明确标注"开发中"。
 */
import { useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MODEL_LIBRARY } from '../../core/library';
import { PROBLEMS, filterProblems, specOf, type Problem } from '../../engines/ProblemLibrary';
import { useStore, useToast } from '../store';
import { PracticePanel } from '../components/PracticePanel';
import { ErrorBoundary } from '../ErrorBoundary';

const CATEGORIES = [null, '基本体', '切割体', '组合体'] as const;
const DIFFICULTIES = [null, 1, 2, 3] as const;

export function ProblemsPage() {
  const [mode, setMode] = useState<'problems' | 'practice'>('problems');
  const [category, setCategory] = useState<string | null>(null);
  const [difficulty, setDifficulty] = useState<number | null>(null);
  const { dispatch } = useStore();
  const { push } = useToast();
  const navigate = useNavigate();

  const list = useMemo(() => filterProblems(category, difficulty), [category, difficulty]);

  const loadProblem = (p: Problem) => {
    try {
      const spec = specOf(p);
      dispatch({ type: 'load-problem', problemId: p.id, specId: spec.id, params: { ...p.params } });
      navigate('/workbench');
    } catch (err) {
      push(`例题加载失败：${err instanceof Error ? err.message : String(err)}`);
    }
  };

  return (
    <div className="page problems-page">
      <div className="page-head">
        <div className="page-title">
          <h2>交互题库</h2>
          <p>例题由统一几何内核按参数生成；练习题（补画第三视图）实时出题、即时判定。所有图样真实可验证。</p>
        </div>
        <nav className="mode-switch" role="tablist" aria-label="题库模式">
          <button className={`mode-btn${mode === 'problems' ? ' active' : ''}`} role="tab" aria-selected={mode === 'problems'} type="button" onClick={() => setMode('problems')}>例题列表</button>
          <button className={`mode-btn${mode === 'practice' ? ' active' : ''}`} role="tab" aria-selected={mode === 'practice'} type="button" onClick={() => setMode('practice')}>快速练习</button>
        </nav>
      </div>

      {mode === 'problems' ? (
        <>
          <div className="filter-bar" role="group" aria-label="筛选">
            <div className="filter-group">
              <span className="filter-label">类别</span>
              {CATEGORIES.map((c) => (
                <button key={String(c)} className={`chip-btn${category === c ? ' on' : ''}`} type="button" onClick={() => setCategory(c)}>
                  {c ?? '全部'}
                </button>
              ))}
            </div>
            <div className="filter-group">
              <span className="filter-label">难度</span>
              {DIFFICULTIES.map((d) => (
                <button key={String(d)} className={`chip-btn${difficulty === d ? ' on' : ''}`} type="button" onClick={() => setDifficulty(d)}>
                  {d ? '★'.repeat(d) : '全部'}
                </button>
              ))}
            </div>
            <span className="filter-count">{list.length} / {PROBLEMS.length} 题</span>
          </div>

          <div className="problem-grid">
            {list.map((p) => {
              const spec = MODEL_LIBRARY.find((s) => s.id === p.specId)!;
              return (
                <article className="problem-card card" key={p.id}>
                  <div className="problem-card-head">
                    <span className="problem-tag">{spec.category}</span>
                    <span className="difficulty">{'★'.repeat(p.difficulty)}</span>
                  </div>
                  <h3>{p.title}</h3>
                  <p className="problem-task">{p.task}</p>
                  <div className="problem-tags">
                    {p.tags.map((t) => (
                      <span className="tag" key={t}>{t}</span>
                    ))}
                  </div>
                  <div className="problem-card-foot">
                    <span className="muted small">已知：{p.givenViews.map((v) => ({ front: '主视图', top: '俯视图', left: '左视图' }[v])).join(' + ')}</span>
                    <button className="primary-btn" type="button" onClick={() => loadProblem(p)}>加载到工作台</button>
                  </div>
                </article>
              );
            })}
          </div>

          <div className="upload-placeholder card">
            <div className="upload-head">
              <strong>上传题目图片识别</strong>
              <span className="dev-badge">开发中<span className="dev-tag">规划</span></span>
            </div>
            <p className="muted">
              上传工程图照片并自动识别已知视图，需接入真实视觉识别后端（Cloud Agents）。为杜绝虚假识别，
              在后端接入并验证之前，本入口不提供任何"演示效果"，请使用上方真实例题与练习。
            </p>
          </div>
        </>
      ) : (
        <ErrorBoundary label="快速练习">
          <PracticePanel />
        </ErrorBoundary>
      )}
    </div>
  );
}
