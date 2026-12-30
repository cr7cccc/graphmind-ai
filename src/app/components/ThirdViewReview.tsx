import { useMemo, useState } from 'react';
import { VIEW_META } from '../../core/types';
import { compareViews } from '../../engines/compareViews';
import type { SolverOutcome } from '../../engines/ThirdViewSolver';
import type { ReviewReference } from '../../engines/UploadViews';
import { reviewSvg } from '../../ui/reviewSvg';
import { ComparisonPlot } from './CandidateComparison';

interface Props {
  outcome: SolverOutcome;
  reference: ReviewReference;
  source: '校正图' | '原模型';
}

export function ThirdViewReview({ outcome, reference, source }: Props) {
  const [index, setIndex] = useState(0);
  const { candidates } = outcome;
  const candidate = candidates[index] ?? candidates[0];
  const parts = useMemo(() => candidate && reference.status === 'ready'
    ? compareViews(candidate.missingView, reference.graphic) : [], [candidate, reference]);
  // A correction may remove the currently located segment, even when the
  // two solver inputs and the selected candidate are unchanged.
  const plotKey = useMemo(() => JSON.stringify(parts), [parts]);
  if (!candidate || reference.status === 'empty') return null;
  const view = VIEW_META[candidate.missingViewId].title;
  if (reference.status !== 'ready' || !parts.length) {
    return <p className="review-pending" role="status">{view}暂未复核 · {reference.status === 'pending'
      ? `${reference.count} 条线待确认` : reference.status === 'outside' ? `#${reference.id} 在框外` : '请检查图线坐标'}</p>;
  }
  const differences = parts.filter(s => s.kind !== 'shared').length;
  const name = `${index + 1}. ${candidate.family}`;
  const exportReview = () => {
    const svg = reviewSvg(parts, view, name, source, outcome.exhausted);
    const href = URL.createObjectURL(new Blob([svg], { type: 'image/svg+xml;charset=utf-8' }));
    const link = document.createElement('a');
    link.download = `GraphMind-${view}复核-${index + 1}.svg`;
    link.href = href;
    link.click();
    window.setTimeout(() => URL.revokeObjectURL(href), 1500);
  };
  return (
    <section className="compare-panel third-review" aria-label="第三视图独立复核">
      <header>
        <h4>{view}复核</h4>
        <output data-match={!differences}>{differences ? `${differences} 处差异` : '图线一致'}</output>
        <button type="button" className="review-export" onClick={exportReview}>导出 SVG</button>
      </header>
      <div className="review-choice">
        {candidates.length > 1 ? <label>对照候选
          <select aria-label="复核候选" value={index} onChange={e => setIndex(Number(e.target.value))}>
            {candidates.map((c, i) => <option key={c.id} value={i}>{i + 1}. {c.family}</option>)}
          </select>
        </label> : <span>{candidate.family}</span>}
        <span>{source}仅作对照{!outcome.exhausted && ' · 搜索未穷尽'}</span>
      </div>
      <ComparisonPlot key={index + ':' + plotKey} segments={parts} view={view} reference={source} description={`${candidate.family}与${source}`} />
      <details>
        <summary>复核依据</summary>
        <p>按图线左上角对齐，不缩放。比较实线和虚线，曲线按折线计。偏移也会产生差异。</p>
      </details>
    </section>
  );
}
