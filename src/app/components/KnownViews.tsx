import { memo } from 'react';
import type { Drawing2D } from '../../core/types';
import { findSpec } from '../../core/library';
import { extractView } from '../../core/exercise';
import { buildBundle } from '../../engines/GeometryEngine';
import type { BankProblem } from '../../engines/ProblemBank';
import { MiniView, commonFrame } from './MiniView';

export const VIEW_NAME = { front: '主视图', top: '俯视图', left: '左视图' } as const;

type Props = { problem: BankProblem; drawing?: Drawing2D; compact?: boolean };

/** Only project known views. Do not start a solver or generate quiz options for a list preview. */
export const KnownViews = memo(function KnownViews({ problem, drawing, compact }: Props) {
  const source = drawing ?? buildBundle(findSpec(problem.specId)!, problem.params).drawing;
  const images = problem.knownViews.map(view => {
    const g = extractView(source, view);
    return problem.silhouetteOnly ? { ...g, strokes: g.strokes.filter(s => s.type !== 'hidden') } : g;
  });
  const frame = commonFrame(images);
  return <div className={compact ? 'bank-preview' : 'bank-known-views'}>
    {images.map((g, i) => {
      const label = VIEW_NAME[problem.knownViews[i]];
      return <figure key={label}>
        <MiniView graphic={g} frame={frame} title={label} />
        <figcaption>{label}</figcaption>
      </figure>;
    })}
  </div>;
});
