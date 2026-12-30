import type { ReactNode } from 'react';
import type { SolverOutcome } from '../../engines/ThirdViewSolver';

const failures = {
  contradiction: '输入矛盾', insufficient: '信息不足', unsupported: '未找到匹配候选', timeout: '搜索达到上限',
};

export function SolverSummary({ outcome: o, children }: { outcome: SolverOutcome; children?: ReactNode }) {
  const { candidates, status } = o;
  const title = status === 'unique'
    ? `${o.exhausted ? '唯一验证候选' : '已验证 1 个候选'} · ${candidates[0].family}`
    : status === 'multiple' ? `多解 · ${candidates.length} 个候选` : failures[status];
  const searched = o.searched > 0 || o.budgetExhausted;
  return (
    <div className={`solve-banner solve-summary ${status}`} data-status={status}>
      <div role="status">
        <b>{title}</b>
        {children}
        {searched && <span className="solve-meta">{o.exhausted ? '范围内已穷尽' : '搜索未穷尽，仅限已查范围'}</span>}
        {(status === 'contradiction' || status === 'insufficient') && <p>{o.message}</p>}
        {status === 'multiple' && <p>可补充尺寸或特征缩小范围。</p>}
        {status === 'unsupported' && <p>请核对轮廓、比例或模型范围。</p>}
        {status === 'timeout' && <p>请缩小搜索范围或调整预算。</p>}
      </div>
      <details>
        <summary>求解详情</summary>
        {status !== 'contradiction' && status !== 'insufficient' && <p>{o.message}</p>}
        <p className="solve-meta">状态 {status} · 已评估 {o.searched} 个 · {o.elapsedMs} ms · 视觉壳 {o.hullCells} 单元</p>
        {o.bbox.L > 0 && <p className="solve-meta">包围盒 {[o.bbox.L, o.bbox.W, o.bbox.H].map(n => Number(n.toFixed(3))).join(' × ')} mm</p>}
      </details>
    </div>
  );
}
