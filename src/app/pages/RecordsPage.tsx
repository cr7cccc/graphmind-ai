/**
 * RecordsPage — 学习记录：本地计分、答题历史、自检记录与设置。
 * 数据全部来自 StorageService（本机 localStorage），无数据时如实显示空状态，
 * 不虚构示例记录。
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { storage, type AnswerRecord } from '../../engines/StorageService';
import { MODEL_LIBRARY } from '../../core/library';
import { useStore, useToast } from '../store';

function fmtTime(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

export function RecordsPage() {
  const { state, dispatch } = useStore();
  const { push } = useToast();
  const [refresh, setRefresh] = useState(0);
  // 重新挂载时读取（答题发生在题库页，返回本页时刷新）
  const data = useMemo(() => {
    void refresh;
    return {
      score: storage.getScore(),
      history: storage.getHistory(),
      selftest: storage.getSelfTest(),
    };
  }, [refresh]);

  const perModel = useMemo(() => {
    const map = new Map<string, { correct: number; total: number }>();
    for (const r of data.history) {
      const cur = map.get(r.specId) ?? { correct: 0, total: 0 };
      map.set(r.specId, { correct: cur.correct + (r.correct ? 1 : 0), total: cur.total + 1 });
    }
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [data.history]);

  const rate = data.score.total ? Math.round((data.score.correct / data.score.total) * 100) : null;
  const recentCorrect = data.history.slice(0, 20).filter((r: AnswerRecord) => r.correct).length;
  const recentTotal = Math.min(20, data.history.length);

  const clearAll = () => {
    storage.clearAll();
    setRefresh((v) => v + 1);
    push('本机学习记录已清除');
    window.location.reload();
  };

  return (
    <div className="page records-page">
      <div className="page-head">
        <div className="page-title">
          <h2>学习记录</h2>
          <p>数据仅保存在本机浏览器（localStorage），不上传任何服务器。</p>
        </div>
      </div>

      <div className="records-grid">
        <section className="card records-card">
          <div className="card-head"><h2>练习总览</h2></div>
          <div className="records-body">
            <div className="score-hero">
              <div className="score-ring" style={{ '--rate': String(rate ?? 0) } as React.CSSProperties}>
                <span className="score-num">{rate === null ? '—' : `${rate}%`}</span>
              </div>
              <div className="score-detail">
                <p>累计答题 <b>{data.score.total}</b> 次 · 答对 <b>{data.score.correct}</b> 次</p>
                {recentTotal > 0 && (
                  <p>最近 {recentTotal} 题：{recentCorrect} 对 {recentTotal - recentCorrect} 错{recentCorrect / recentTotal < 0.6 ? '（建议降低难度巩固基础）' : '（保持！）'}</p>
                )}
                {data.selftest && (
                  <p>上次几何自检：{data.selftest.passed}/{data.selftest.count} 项通过（{fmtTime(data.selftest.at)}）</p>
                )}
              </div>
            </div>
            {perModel.length > 0 && (
              <>
                <h3 className="panel-title">分模型正确率</h3>
                <div className="model-rates">
                  {perModel.map(([specId, s]) => {
                    const spec = MODEL_LIBRARY.find((m) => m.id === specId);
                    const r = Math.round((s.correct / s.total) * 100);
                    return (
                      <div className="model-rate-row" key={specId}>
                        <span className="mr-name">{spec?.name ?? specId}</span>
                        <span className="mr-bar"><i style={{ width: `${r}%` }} /></span>
                        <span className="mr-val">{s.correct}/{s.total}</span>
                      </div>
                    );
                  })}
                </div>
              </>
            )}
            {data.score.total === 0 && (
              <p className="empty-state">还没有练习记录。前往<Link className="text-link" to="/problems">题库</Link>开始第一题。</p>
            )}
          </div>
        </section>

        <section className="card records-card">
          <div className="card-head"><h2>答题历史</h2><span className="sub">最近 50 条</span></div>
          <div className="records-body">
            {data.history.length === 0 ? (
              <p className="empty-state">暂无历史记录。</p>
            ) : (
              <table className="history-table">
                <thead>
                  <tr><th>时间</th><th>模型</th><th>目标视图</th><th>结果</th></tr>
                </thead>
                <tbody>
                  {data.history.slice(0, 50).map((r, i) => (
                    <tr key={`${r.at}-${i}`}>
                      <td>{fmtTime(r.at)}</td>
                      <td>{r.specName}</td>
                      <td>{{ front: '主视图', top: '俯视图', left: '左视图' }[r.targetView] ?? r.targetView}</td>
                      <td><span className={r.correct ? 'ok-text' : 'no-text'}>{r.correct ? '✓ 正确' : '✗ 错误'}</span></td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </div>
        </section>

        <section className="card records-card">
          <div className="card-head"><h2>偏好设置</h2><span className="sub">即时保存于本机</span></div>
          <div className="records-body settings-body">
            <div className="setting-row">
              <span>动画速度</span>
              <select
                aria-label="动画速度"
                value={state.speed}
                onChange={(e) => dispatch({ type: 'set-speed', value: Number(e.target.value) })}
              >
                <option value={0.5}>0.5×</option>
                <option value={1}>1×</option>
                <option value={2}>2×</option>
                <option value={4}>4×</option>
              </select>
            </div>
            {([
              ['showHidden', '显示虚线'],
              ['showCenter', '显示中心线'],
              ['showGuides', '显示投影连线'],
              ['showLabels', '显示视图标签'],
              ['showDims', '显示尺寸标注'],
              ['link3d', '3D 联动高亮'],
            ] as const).map(([key, label]) => {
              const on = key === 'link3d' ? state.link3d : state.drawOpts[key];
              const setter = (v: boolean) =>
                key === 'link3d'
                  ? dispatch({ type: 'set-flag', key: 'link3d', value: v })
                  : dispatch({ type: 'set-drawopt', key, value: v });
              return (
                <label className="setting-row" key={key}>
                  <span>{label}</span>
                  <input type="checkbox" checked={on} onChange={(e) => setter(e.target.checked)} />
                </label>
              );
            })}
            <div className="danger-zone">
              <button className="ghost-btn danger" type="button" onClick={clearAll}>清除全部本机记录</button>
              <p className="muted small">将删除练习计分、答题历史与偏好设置（不可恢复）。</p>
            </div>
          </div>
        </section>
      </div>
    </div>
  );
}
