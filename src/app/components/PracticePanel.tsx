/**
 * PracticePanel — 交互题库的快速练习（补画第三视图判断题）。
 * 题干与四个候选由 ExerciseEngine 实时生成（真实投影），作答判定与计分经
 * StorageService 落盘。与阶段01的练习模式同一内核，UI 迁移至 React。
 */
import { useCallback, useEffect, useMemo, useState } from 'react';
import { useNavigate } from 'react-router-dom';
import { MODEL_LIBRARY } from '../../core/library';
import { ExerciseEngine } from '../../engines/ExerciseEngine';
import type { Exercise, ViewId } from '../../engines/spec';
import { MiniView } from '../components/MiniView';
import { useStore, useToast } from '../store';

const VIEW_NAME: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };
const engine = new ExerciseEngine();

export function PracticePanel() {
  const { dispatch } = useStore();
  const { push } = useToast();
  const navigate = useNavigate();
  const [specId, setSpecId] = useState<string>('random');
  const [exercise, setExercise] = useState<Exercise | null>(null);
  const [selected, setSelected] = useState<string | null>(null);
  const [score, setScore] = useState(engine.score());
  const [building, setBuilding] = useState(false);

  const generate = useCallback(() => {
    setBuilding(true);
    // 生成在下一帧执行，让"出题中"状态先行渲染
    window.setTimeout(() => {
      try {
        setExercise(engine.generate(specId === 'random' ? undefined : specId));
        setSelected(null);
      } catch (err) {
        push(`出题失败：${err instanceof Error ? err.message : String(err)}`);
      } finally {
        setBuilding(false);
      }
    }, 30);
  }, [specId, push]);

  useEffect(() => {
    generate();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const knownList = useMemo(() => (exercise ? exercise.knownViews.map((v) => ({ v, g: exercise.known[v]! })) : []), [exercise]);

  const answer = useCallback(
    (key: string) => {
      if (!exercise || selected) return;
      const outcome = engine.answer(exercise, key);
      setSelected(key);
      setScore(engine.score());
      push(outcome.correct ? '回答正确' : '回答错误，看解析');
    },
    [exercise, selected, push],
  );

  const goWorkbench = useCallback(() => {
    if (exercise) dispatch({ type: 'select-model', specId: exercise.specId });
    navigate('/workbench');
  }, [exercise, dispatch, navigate]);

  if (!exercise) {
    return (
      <div className="practice-body">
        <div className="card known-panel">
          <div className="card-head"><h2>已知视图</h2></div>
          <div className="practice-prompt">{building ? '正在由几何内核出题…' : '尚未开始练习'}</div>
        </div>
      </div>
    );
  }

  const answered = selected !== null;

  return (
    <div className="practice" data-testid="practice">
      <div className="practice-head">
        <div className="practice-title">
          <h2>补画第三视图 · 判断练习</h2>
          <p>已知两个视图，选出正确的第三视图。题目与全部候选均由几何内核实时生成，即时反馈。</p>
        </div>
        <div className="practice-controls">
          <label className="speed-label">
            模型
            <select aria-label="练习模型" value={specId} onChange={(e) => setSpecId(e.target.value)}>
              <option value="random">随机</option>
              {MODEL_LIBRARY.map((m) => (
                <option key={m.id} value={m.id}>{m.name}</option>
              ))}
            </select>
          </label>
          <button className="ghost-btn small" type="button" onClick={generate}>换一题</button>
          <div className="practice-score">
            <span>答对 <b>{score.correct}</b></span>
            <span>共 <b>{score.total}</b></span>
            <span>正确率 <b>{score.total ? `${Math.round((score.correct / score.total) * 100)}%` : '—'}</b></span>
            <button
              className="ghost-btn small"
              type="button"
              onClick={() => {
                engine.reset();
                setScore(engine.score());
                push('本地练习记录已重置');
              }}
            >
              重置
            </button>
          </div>
        </div>
      </div>

      <div className="practice-body">
        <div className="card known-panel">
          <div className="card-head"><h2>已知视图</h2><span className="sub">读图依据 · {exercise.name}</span></div>
          <div className="known-views">
            {knownList.map(({ v, g }) => (
              <figure className="known-fig" key={v}>
                <MiniView graphic={g} title={VIEW_NAME[v]} />
                <figcaption>{VIEW_NAME[v]}</figcaption>
              </figure>
            ))}
          </div>
          <p className="practice-prompt">
            根据已知的 <strong>{knownList.map(({ v }) => VIEW_NAME[v]).join('与')}</strong>，
            选出正确的 <strong className="hl">{VIEW_NAME[exercise.targetView]}</strong>。
            <button className="text-link" type="button" onClick={goWorkbench}>在工作台打开该模型 →</button>
          </p>
        </div>

        <div className="card options-panel">
          <div className="card-head"><h2>选择正确的{VIEW_NAME[exercise.targetView]}</h2><span className="sub">单击作答</span></div>
          <div className="options-grid">
            {exercise.options.map((o, i) => (
              <button
                key={o.key}
                type="button"
                className={`option-card${answered ? (o.correct ? ' correct' : o.key === selected ? ' wrong' : ' dim') : ''}`}
                disabled={answered}
                data-option={o.key}
                onClick={() => answer(o.key)}
              >
                <span className="option-letter">{String.fromCharCode(65 + i)}</span>
                <MiniView graphic={o.graphic} title={`候选 ${String.fromCharCode(65 + i)}`} />
              </button>
            ))}
          </div>
        </div>
      </div>

      <div className={`feedback${answered ? (exercise.options.find((o) => o.key === selected)?.correct ? ' ok' : ' no') : ''}`} hidden={!answered}>
        <div className="feedback-icon">{exercise.options.find((o) => o.key === selected)?.correct ? '✓' : '✗'}</div>
        <div className="feedback-text">
          <strong>{exercise.options.find((o) => o.key === selected)?.correct ? '回答正确' : '回答错误'}</strong>
          <p>{answered && exercise.options.find((o) => o.key === selected) ? (exercise.options.find((o) => o.key === selected)!.correct ? exercise.explanation : `所选视图与已知两视图不满足三等关系。${exercise.explanation}`) : ''}</p>
        </div>
        <div className="feedback-actions">
          <button className="primary-btn" type="button" onClick={generate}>下一题</button>
        </div>
      </div>
    </div>
  );
}
