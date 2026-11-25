/**
 * runSolver — 第三视图求解的调度封装。
 * 优先在 Web Worker 中执行（重型搜索不阻塞主线程，取消即 terminate）；
 * 无 Worker、Worker 出错或结果不可结构化克隆时回退主线程同步求解（仍受预算约束），保证功能可用。
 */
import { solveThirdView, type SolverInput, type SolverOutcome } from '../engines/ThirdViewSolver';

export const SOLVER_CANCELLED = Symbol('solver-cancelled');

export interface SolverHandle {
  /** 求解结果；SOLVER_CANCELLED 表示用户取消 */
  promise: Promise<SolverOutcome | typeof SOLVER_CANCELLED>;
  cancel: () => void;
  /** 实际执行线程：worker=后台；main=回退主线程（首次回报后确定） */
  mode: 'worker' | 'main';
}

export function runSolver(input: SolverInput, onProgress: (searched: number) => void): SolverHandle {
  let cancelled = false;
  let worker: Worker | null = null;
  let mode: 'worker' | 'main' = 'main';
  let settle: (v: SolverOutcome | typeof SOLVER_CANCELLED) => void = () => {};
  const promise = new Promise<SolverOutcome | typeof SOLVER_CANCELLED>((r) => {
    settle = r;
  });

  const runSyncFallback = () => {
    mode = 'main';
    // 让 spinner 先绘制一帧，再在主线程求解（受 maxMs/maxCandidates 预算约束）
    window.setTimeout(() => {
      const res = solveThirdView({ ...input, onProgress, shouldContinue: () => !cancelled });
      settle(cancelled ? SOLVER_CANCELLED : res);
    }, 30);
  };

  try {
    if (typeof Worker === 'undefined') throw new Error('no-worker');
    worker = new Worker(new URL('./workers/solver.worker.ts', import.meta.url));
  } catch {
    worker = null;
  }

  if (!worker) {
    runSyncFallback();
    return {
      promise,
      get mode() {
        return mode;
      },
      cancel: () => {
        cancelled = true;
      },
    };
  }

  const w = worker;
  w.onmessage = (e: MessageEvent) => {
    const d = e.data as { progress?: number; done?: boolean; res?: SolverOutcome };
    mode = 'worker';
    if (typeof d.progress === 'number') onProgress(d.progress);
    if (d.done) {
      w.terminate();
      settle(cancelled ? SOLVER_CANCELLED : (d.res as SolverOutcome));
    }
  };
  w.onerror = () => {
    w.terminate();
    worker = null;
    if (!cancelled) runSyncFallback();
    else settle(SOLVER_CANCELLED);
  };

  try {
    // 回调字段不可克隆，Worker 内重建
    const { onProgress: _p, shouldContinue: _c, ...plain } = input;
    w.postMessage({ id: 1, input: plain });
  } catch {
    w.terminate();
    worker = null;
    runSyncFallback();
  }

  return {
    promise,
    get mode() {
      return mode;
    },
    cancel: () => {
      cancelled = true;
      worker?.terminate();
      worker = null;
      settle(SOLVER_CANCELLED);
    },
  };
}
