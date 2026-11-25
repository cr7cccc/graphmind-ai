/**
 * runSolver — 第三视图求解的调度封装。
 * 优先在 Web Worker 中执行（重型搜索不阻塞主线程，取消即 terminate）；
 * 无 Worker、Worker 出错或结果不可结构化克隆时回退主线程同步求解（仍受预算约束），保证功能可用。
 *
 * Worker 为进程内单例并复用：首启动开销（经典脚本 + 自带引擎副本）只付一次，
 * 之后的求解立即开工。取消/出错时销毁实例，下一次求解再重建。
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

interface Job {
  resolve: (v: SolverOutcome | typeof SOLVER_CANCELLED) => void;
  onProgress: (searched: number) => void;
  cancelled: boolean;
  /** Worker 内部异常时改由主线程重跑同一输入 */
  fallback?: () => void;
}

let seq = 0;
let worker: Worker | null = null;
const jobs = new Map<number, Job>();

/** 复用（或惰性创建）Worker；失败返回 null 表示需回退主线程 */
function getWorker(): Worker | null {
  if (worker) return worker;
  if (typeof Worker === 'undefined') return null;
  try {
    const w = new Worker(new URL('./workers/solver.worker.ts', import.meta.url));
    w.onmessage = (e: MessageEvent) => {
      const d = e.data as { id: number; progress?: number; done?: boolean; res?: SolverOutcome };
      const job = jobs.get(d.id);
      if (!job) return;
      if (typeof d.progress === 'number') job.onProgress(d.progress);
      if (d.done) {
        jobs.delete(d.id);
        job.resolve(job.cancelled ? SOLVER_CANCELLED : (d.res as SolverOutcome));
      }
    };
    w.onerror = () => {
      // Worker 异常（构建产物缺失、脚本解析失败等）：当前任务改主线程重跑，后续同样回退
      const pending = [...jobs.entries()];
      jobs.clear();
      worker?.terminate();
      worker = null;
      for (const [, job] of pending) {
        if (job.cancelled) job.resolve(SOLVER_CANCELLED);
        else job.fallback?.();
      }
    };
    worker = w;
    return worker;
  } catch {
    worker = null;
    return null;
  }
}

/** 主线程回退：让 spinner 先绘制一帧，再按预算同步求解 */
function runSync(job: Job, input: SolverInput): void {
  window.setTimeout(() => {
    const res = solveThirdView({ ...input, onProgress: job.onProgress, shouldContinue: () => !job.cancelled });
    job.resolve(job.cancelled ? SOLVER_CANCELLED : res);
  }, 30);
}

export function runSolver(input: SolverInput, onProgress: (searched: number) => void): SolverHandle {
  let mode: 'worker' | 'main' = 'main';
  const job: Job = {
    onProgress,
    cancelled: false,
    resolve: () => {},
    fallback: () => runSync(job, input),
  };
  const promise = new Promise<SolverOutcome | typeof SOLVER_CANCELLED>((r) => {
    job.resolve = r;
  });

  const id = ++seq;
  const w = getWorker();
  if (!w) {
    runSync(job, input);
    return {
      promise,
      get mode() {
        return mode;
      },
      cancel: () => {
        job.cancelled = true;
      },
    };
  }

  jobs.set(id, job);
  try {
    // 回调字段不可克隆，Worker 内重建
    const { onProgress: _p, shouldContinue: _c, ...plain } = input;
    w.postMessage({ id, input: plain });
    mode = 'worker';
  } catch {
    jobs.delete(id);
    runSync(job, input);
  }

  return {
    promise,
    get mode() {
      return mode;
    },
    cancel: () => {
      job.cancelled = true;
      jobs.delete(id);
      job.resolve(SOLVER_CANCELLED);
    },
  };
}
