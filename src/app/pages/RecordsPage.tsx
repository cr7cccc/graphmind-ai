/**
 * RecordsPage — 学习记录：本地计分、答题历史、自检记录与设置。
 * 数据全部来自 StorageService（本机 localStorage），无数据时如实显示空状态，
 * 不虚构示例记录。
 */
import { useMemo, useState } from 'react';
import { Link } from 'react-router-dom';
import { storage, type AnswerRecord } from '../../engines/StorageService';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { BANK } from '../../engines/ProblemBank';
import { completionLabels, recordAvailability } from '../practiceRecords';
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
    const drawHistory = storage.getDrawHistory();
    return {
      score: storage.getScore(),
      history: storage.getHistory(),
      selftest: storage.getSelfTest(),
      drawHistory,
      drawProgress: storage.getDrawProgress(drawHistory),
      bankProgress: storage.getBankProgress(),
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
                    const spec = ALL_MODEL_LIBRARY.find((m) => m.id === specId);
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
          <div className="card-head"><h2>绘图练习（逐笔作画判题）</h2><span className="sub">本机判题记录</span></div>
          <div className="records-body">
            {data.drawHistory.length === 0 ? (
              <p className="empty-state">
                还没有作画记录。前往<Link className="text-link" to="/practice">绘图练习</Link>画一张第三视图，提交后此处显示判题明细。
              </p>
            ) : (
              <>
                <div className="hero-stats">
                  <span><b>{Object.keys(data.drawProgress).length}</b> 题已练</span>
                  <span><b>{Math.round(Object.values(data.drawProgress).reduce((a, b) => a + b, 0) / Math.max(1, Object.values(data.drawProgress).length))}</b> 平均最高分</span>
                  <span><b>{data.drawHistory.length}</b> 次提交</span>
                </div>
                <table className="history-table">
                  <thead>
                    <tr><th>时间</th><th>题目</th><th>得分</th><th>错误构成</th><th>操作</th></tr>
                  </thead>
                  <tbody>
                    {data.drawHistory.slice(0, 12).map((r, i) => {
                      const { warning, known } = recordAvailability(r);
                      return <tr key={`${r.id}-${i}`}>
                        <td>{fmtTime(r.at)}</td>
                        <td>{r.problemId} {r.problemName}<div className="small">{completionLabels[r.assistance]}</div></td>
                        <td><span className={r.score >= 100 ? 'ok-text' : 'no-text'}>{r.score}</span></td>
                        <td className="small">
                          缺{r.counts.missing ?? 0} · 多{r.counts.extra ?? 0} · 位{r.counts.position ?? 0} · 线{r.counts.linetype ?? 0} · 投{r.counts.projection ?? 0}
                        </td>
                        <td>
                          {warning && <div className="small">{warning}</div>}
                          {known && <>
                            <Link className="chip-btn" to={`/practice?problem=${r.problemId}`}>重画此题</Link>
                            <Link className="text-link" to={`/workbench?problem=${r.problemId}`}>看动画</Link>
                          </>}
                        </td>
                      </tr>;
                    })}
                  </tbody>
                </table>
              </>
            )}
          </div>
        </section>

        <section className="card records-card">
          <div className="card-head"><h2>题库进度</h2><span className="sub">看过 / 已掌握</span></div>
          <div className="records-body">
            {BANK.every((p) => !data.bankProgress[p.id]) ? (
              <p className="empty-state">尚未打开过题库例题。前往<Link className="text-link" to="/problems">交互题库</Link>开始。</p>
            ) : (
              <>
                <p className="panel-hint">
                  已看 {BANK.filter((p) => data.bankProgress[p.id]?.seen).length}/{BANK.length} 题 ·
                  已掌握 {BANK.filter((p) => data.bankProgress[p.id]?.solved).length}/{BANK.length} 题
                </p>
                <div className="model-rates">
                  {BANK.map((p) => {
                    const pr = data.bankProgress[p.id];
                    const pct = pr?.solved ? 100 : pr?.seen ? 50 : 0;
                    return (
                      <div className="model-rate-row" key={p.id}>
                        <span className="mr-name">{p.id} {p.name}</span>
                        <span className="mr-bar"><i style={{ width: `${pct}%` }} /></span>
                        <span className="mr-val">{pr?.solved ? '已掌握' : pr?.seen ? '看过' : '未开始'}</span>
                      </div>
                    );
                  })}
                </div>
              </>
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
