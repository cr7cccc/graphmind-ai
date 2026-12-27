import { useState } from 'react';
import type { RawSeg } from '../../core/normalize2d';
import { storage, type DrawRecord } from '../../engines/StorageService';
import { completionLabels, recordAvailability } from '../practiceRecords';

const PAGE_SIZE = 20;
const reasons = { missing: '缺失', extra: '多余', position: '位置或尺寸', linetype: '线型', projection: '投影对应' };
const kinds = Object.keys(reasons) as (keyof typeof reasons)[];

// History is newest first. A later independent success clears a problem from
// this queue without modifying any of the earlier attempts.
function pending(records: DrawRecord[]) {
  const seen = new Set<string>();
  return records.filter(record => {
    if (recordAvailability(record).warning || seen.has(record.problemId)) return false;
    seen.add(record.problemId);
    const aided = record.assistance !== 'independent' && record.assistance !== 'unknown';
    return aided || record.score < 100 || kinds.some(k => record.counts[k] > 0);
  });
}

export function PracticeHistory({ start }: { start: (id: string, restored?: RawSeg[]) => void }) {
  const [{ records, skipped, unreadable }] = useState(() => storage.readDrawHistory());
  const [retry, setRetry] = useState(false);
  const [kind, setKind] = useState('');
  const [limit, setLimit] = useState(PAGE_SIZE);
  const rows = (retry ? pending(records) : records).filter(r => !kind || r.counts[kind] > 0);
  return (
    <section className="card practice-history" aria-label="绘图练习记录">
      <div className="history-tools">
        <div className="seg-group" role="group" aria-label="记录范围">
          {['全部', '待复练'].map((label, i) => (
            <button className={`seg-btn${retry === !!i ? ' on' : ''}`} key={label} type="button"
              aria-pressed={retry === !!i} onClick={() => { setRetry(!!i); setLimit(PAGE_SIZE); }}>{label}</button>
          ))}
        </div>
        <select aria-label="按错因筛选" value={kind} onChange={e => { setKind(e.target.value); setLimit(PAGE_SIZE); }}>
          <option value="">全部错因</option>
          {kinds.map(k => <option key={k} value={k}>{reasons[k]}</option>)}
        </select>
        <span role="status">{rows.length} {retry ? '题' : '条'} · 仅本机</span>
      </div>
      {retry && <p className="panel-hint">每题看最近一次有效提交。有错线、未满分或使用过辅助的题目可再练。旧记录按分数和错因判断。</p>}
      {unreadable && <p className="tutor-err" role="alert">无法读取本机练习记录，原数据已保留。</p>}
      {skipped > 0 && <p role="status">有 {skipped} 条记录信息不完整，已跳过。</p>}
      {!rows.length && !unreadable && <p className="empty-state">{!records.length ? '暂无记录，提交一次练习后可在此回顾。' :
        kind ? '没有符合此错因的记录。' : '当前没有待复练的题目。'}</p>}
      <ul className="bank-errors">
        {rows.slice(0, limit).map((row, i) => {
          const { warning, known } = recordAvailability(row);
          const mistakes = kinds.filter(k => row.counts[k] > 0).map(k => `${reasons[k]} ${row.counts[k]}`);
          return (
            <li key={`${row.id}-${i}`}>
              <div>
                <strong>{row.problemId} {row.problemName}</strong>　<b>{row.score} 分</b>
                <div>{completionLabels[row.assistance]} · {new Date(row.at).toLocaleString()}</div>
                {mistakes.length > 0 && <div>{mistakes.join('　')}</div>}
                {warning && <div className="tutor-err">{warning}</div>}
              </div>
              <div className="history-actions">
                <button className="chip-btn" type="button" disabled={!!warning}
                  onClick={() => start(row.problemId, row.segments)}>回顾重画</button>
                <button className="ghost-btn small" type="button" disabled={!known}
                  onClick={() => start(row.problemId)}>独立复练</button>
              </div>
            </li>
          );
        })}
      </ul>
      {rows.length > limit && <button className="chip-btn" type="button" onClick={() => setLimit(n => n + PAGE_SIZE)}>显示更多</button>}
    </section>
  );
}
