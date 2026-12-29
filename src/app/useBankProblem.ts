import { useEffect, useMemo, useState } from 'react';
import { prepareProblem, type BankProblem, type LoadedProblem } from '../engines/ProblemBank';
import type { SolverOutcome } from '../engines/ThirdViewSolver';
import { runSolver, SOLVER_CANCELLED } from './solverRunner';

/** Render the real drawing immediately. Only a completed search for this input
 * may provide candidates, even when the same problem is opened again. */
export function useBankProblem(problem: BankProblem): LoadedProblem {
  const prepared = useMemo(() => prepareProblem(problem), [problem]);
  const [verified, setVerified] = useState<{ source: typeof prepared; result: SolverOutcome } | null>(null);
  useEffect(() => {
    let active = true;
    const task = runSolver(prepared.solverInput, () => {});
    void task.promise.then(result => {
      if (active && result !== SOLVER_CANCELLED) setVerified({ source: prepared, result });
    });
    return () => { active = false; task.cancel(); };
  }, [prepared]);
  return useMemo(() => ({ ...prepared, solver: verified?.source === prepared ? verified.result : null }), [prepared, verified]);
}
