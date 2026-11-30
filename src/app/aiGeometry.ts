import type { SolverInput, SolverOutcome } from '../engines/ThirdViewSolver';
import type { AiRequest } from './ai';

export type SolverContext = Pick<SolverInput, 'combo' | 'cellSize' | 'constraints' | 'budget'> & { sourceId: string };

export function explainSolver(outcome: SolverOutcome, input?: SolverContext): AiRequest {
  return {
    feature: 'solver',
    text: JSON.stringify({
      input,
      status: outcome.status,
      message: outcome.message,
      searched: outcome.searched,
      exhausted: outcome.exhausted,
      limits: outcome.constraintsUsed,
      dimensions: outcome.bbox,
      totalCandidates: outcome.candidates.length,
      verifiedCandidates: outcome.candidates.slice(0, 10).map(({ family, params, volumeMm3 }) => ({ family, params, volumeMm3 })),
    }),
  };
}
