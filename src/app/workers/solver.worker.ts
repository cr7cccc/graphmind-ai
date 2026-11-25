/**
 * 求解 Worker：在后台线程运行 ThirdViewSolver（纯逻辑引擎，无 DOM 依赖），
 * 使重投影搜索不再阻塞主线程；按 100ms/50 候选节流回报进度。
 * 取消由宿主 terminate() 完成（立即中止，无需等待分片边界）。
 */
import { solveThirdView, type SolverInput } from '../../engines/ThirdViewSolver';

interface InMsg {
  id: number;
  input: SolverInput;
}

self.onmessage = (ev: MessageEvent<InMsg>) => {
  const { id, input } = ev.data;
  let lastN = 0;
  let lastT = 0;
  const res = solveThirdView({
    ...input,
    onProgress: (n: number) => {
      const now = performance.now();
      if (n - lastN >= 50 || now - lastT >= 100) {
        lastN = n;
        lastT = now;
        (self as unknown as Worker).postMessage({ id, progress: n });
      }
    },
    shouldContinue: () => true,
  });
  (self as unknown as Worker).postMessage({ id, done: true, res });
};
