import { useMemo, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { storage, type AnswerRecord, type DrawRecord } from '../../engines/StorageService';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { BANK } from '../../engines/ProblemBank';
import { completionLabels, recordAvailability } from '../practiceRecords';
import { useStore } from '../store';
import './RecordsPage.css';

function fmtTime(at: number): string {
  const d = new Date(at);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${pad(d.getMonth() + 1)}-${pad(d.getDate())} ${pad(d.getHours())}:${pad(d.getMinutes())}`;
}

const views = new Map([['front', '主视图'], ['top', '俯视图'], ['left', '左视图']]);

function QuizHistory({ history }: { history: AnswerRecord[] }) {
  const [mistakes, setMistakes] = useState(false);
  const rows = (mistakes ? history.filter(row => !row.correct) : history).slice(0, 50);
  return <section className="card records-card">
    <div className="card-head">
      <h2>答题历史</h2>
      {history.length > 0 && <button type="button" className="chip-btn toggle" aria-pressed={mistakes}
        onClick={() => setMistakes(!mistakes)}>只看错题</button>}
    </div>
    <div className="records-body">
      {!rows.length ? <p className="empty-state">{mistakes ? '当前历史中没有错题。' : '暂无自测历史。'}</p> : <>
        <p className="records-note">最近 {rows.length} 条{mistakes ? '错题' : '自测'}记录</p>
        <table className="history-table" aria-label="自测答题历史">
          <thead><tr><th>题目</th><th>目标视图</th><th>结果</th><th>时间</th></tr></thead>
          <tbody>{rows.map((r, i) => {
            const p = BANK.find(item => item.id === r.problemId ||
              (!r.problemId && r.specId === item.specId && r.specName.startsWith(item.id + ' ')));
            const aid = r.assistance === 'answer' ? '查看答案后作答' : r.assistance === 'independent' ? '独立作答' : '旧记录 · 辅助情况未知';
            return <tr key={r.at + '-' + i}>
              <td data-label="题目">
                {p ? <Link to={'/problems?problem=' + p.id}>{r.specName}</Link> : r.specName}
                <div className="small">{aid}</div>
              </td>
              <td data-label="目标视图">{views.get(r.targetView) ?? r.targetView}</td>
              <td data-label="结果"><span className={r.correct ? 'ok-text' : 'no-text'}>{r.correct ? '✓ 正确' : '✗ 错误'}</span></td>
              <td data-label="时间">{fmtTime(r.at)}</td>
            </tr>;
          })}</tbody>
        </table>
      </>}
    </div>
  </section>;
}

function drawFeedback(r: DrawRecord) {
  const kinds = { missing: '缺线', extra: '多线', position: '位置', linetype: '线型', projection: '投影' };
  const errors = Object.entries(kinds).filter(([k]) => r.counts[k] > 0).map(([k, label]) => label + ' ' + r.counts[k]);
  return errors.join(' · ') || (r.score === 100 ? '无错线' : '未记录错因');
}

function DrawingHistory() {
  const { records, unreadable, skipped } = useMemo(() => storage.readDrawHistory(), []);
  const scores = useMemo(() => Object.values(storage.getDrawProgress(records)), [records]);
  const average = scores.length ? Math.round(scores.reduce((a, b) => a + b, 0) / scores.length) : null;
  return <section className="card records-card">
    <div className="card-head">
      <h2>绘图练习</h2>
      <Link className="text-link" to="/practice">练习中心 ›</Link>
    </div>
    <div className="records-body">
      {unreadable && <p className="no-text" role="alert">绘图记录暂时无法读取，已保留原数据。</p>}
      {skipped > 0 && <p className="records-note">已跳过 {skipped} 条无法读取的记录。</p>}
      {scores.length > 0 && <div className="draw-stats">
        <span><b>{scores.length}</b> 题已练</span>
        <span><b>{average}</b> 平均最高分</span>
        <span><b>{records.length}</b> 次提交</span>
      </div>}
      {records.length === 0 ? (!unreadable && !skipped &&
        <p className="empty-state">画一张第三视图并提交判题，即可在这里查看得分和错因。</p>) :
        <table className="history-table" aria-label="最近十二次绘图练习">
          <thead><tr><th>题目</th><th>得分</th><th>错因</th><th>操作</th></tr></thead>
          <tbody>{records.slice(0, 12).map((r, i) => {
            const { warning, known } = recordAvailability(r);
            return <tr key={r.id + '-' + i}>
              <td data-label="题目">
                {r.problemId} {r.problemName}
                <div className="small">{completionLabels[r.assistance]}</div>
                <div className="small">{fmtTime(r.at)}</div>
              </td>
              <td data-label="得分"><b className={r.score >= 100 ? 'ok-text' : ''}>{r.score}</b></td>
              <td data-label="错因">{drawFeedback(r)}</td>
              <td data-label="操作">
                {warning && <div className="small">{warning}</div>}
                {known && <div className="record-actions">
                  <Link to={'/practice?problem=' + r.problemId}>重画此题</Link>
                  <Link to={'/workbench?problem=' + r.problemId}>看动画</Link>
                </div>}
              </td>
            </tr>;
          })}</tbody>
        </table>}
    </div>
  </section>;
}

function Preferences({ refresh }: { refresh: () => void }) {
  const { state, dispatch } = useStore();
  const dialog = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState(false);
  function clearAll() {
    if (!storage.clearAll()) {
      setError(true);
      refresh();
      return;
    }
    window.location.reload();
  }
  return <section className="card records-card records-prefs">
    <div className="card-head"><h2>偏好设置</h2><span className="sub">本机设置</span></div>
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
        <button className="ghost-btn danger" type="button" onClick={() => {
          setError(false);
          dialog.current?.showModal();
        }}>清除全部本机记录</button>
        <p className="records-note">包括学习进度、答题记录和偏好设置。</p>
      </div>
      <dialog ref={dialog} aria-labelledby="erase-title" aria-describedby="erase-info"
        onClick={event => { if (event.target === dialog.current) dialog.current?.close(); }}>
        <div className="erase-panel">
          <h2 id="erase-title">清除本机学习记录？</h2>
          <p id="erase-info">将删除题库进度、自测成绩、绘图记录、自检记录、最近模型和偏好设置。此操作无法撤销，API 配置会保留。</p>
          {error && <p role="alert" className="no-text">清除未完成。请检查本机存储权限，核对现有记录后重试。</p>}
          <div className="modal-actions">
            <button className="ghost-btn" type="button" onClick={() => dialog.current?.close()}>取消</button>
            <button className="primary-btn confirm-erase" type="button" onClick={clearAll}>{error ? '重试清除' : '确认清除'}</button>
          </div>
        </div>
      </dialog>
    </div>
  </section>;
}

export function RecordsPage() {
  const [revision, setRevision] = useState(0);
  const data = useMemo(() => ({
    score: storage.getScore(),
    history: storage.getHistory(),
    selftest: storage.getSelfTest(),
    progress: storage.getBankProgress(),
  }), [revision]);
  const perModel = useMemo(() => {
    const map = new Map<string, { correct: number; total: number }>();
    for (const r of data.history) {
      const cur = map.get(r.specId) ?? { correct: 0, total: 0 };
      map.set(r.specId, { correct: cur.correct + (r.correct ? 1 : 0), total: cur.total + 1 });
    }
    return [...map.entries()].sort((a, b) => b[1].total - a[1].total);
  }, [data.history]);

  const rate = data.score.total ? Math.round((data.score.correct / data.score.total) * 100) : null;
  const recent = data.history.slice(0, 20);
  const recentCorrect = recent.filter(r => r.correct).length;
  const seen = BANK.filter(p => data.progress[p.id]?.seen).length;
  const solved = BANK.filter(p => data.progress[p.id]?.solved).length;

  return <div className="page records-page">
    <div className="page-head">
      <div className="page-title">
        <h2>学习记录</h2>
        <p>保存在本机，离线时也能查看和复练。</p>
      </div>
      <Link className="primary-btn" to="/problems">进入题库</Link>
    </div>
    <div className="records-grid">
      <div className="records-column">
        <section className="card records-card records-overview">
          <div className="card-head"><h2>自测总览</h2><span className="sub">累计正确率</span></div>
          <div className="records-body">
            <div className="score-hero">
              <div className="score-ring" style={{ '--rate': String(rate ?? 0) } as React.CSSProperties}>
                <span className="score-num">{rate === null ? '—' : rate + '%'}</span>
              </div>
              <div className="score-detail">
                <p>累计答题 <b>{data.score.total}</b> 次 · 答对 <b>{data.score.correct}</b> 次</p>
                {recent.length > 0 ? <p>最近 {recent.length} 题中，{recentCorrect} 对 {recent.length - recentCorrect} 错</p>
                  : <p>题库自测后显示统计。</p>}
              </div>
            </div>
            {data.selftest && <p className="records-note">上次几何自检通过 {data.selftest.passed}/{data.selftest.count} 项（{fmtTime(data.selftest.at)}）</p>}
            {perModel.length > 0 && <>
              <h3 className="panel-title">分模型正确率</h3>
              <div className="model-rates">
                {perModel.map(([specId, s]) => {
                  const spec = ALL_MODEL_LIBRARY.find(m => m.id === specId);
                  return <div className="model-rate-row" key={specId}>
                    <span className="mr-name">{spec?.name ?? specId}</span>
                    <span className="mr-bar"><i style={{ width: Math.round((s.correct / s.total) * 100) + '%' }} /></span>
                    <span className="mr-val">{s.correct}/{s.total}</span>
                  </div>;
                })}
              </div>
            </>}
          </div>
        </section>

        <section className="card records-card records-progress">
          <div className="card-head"><h2>题库进度</h2><span className="sub">已掌握 {solved}/{BANK.length} 题</span></div>
          <div className="records-body">
            <p className="records-note">已看 {seen}/{BANK.length} 题 · 选择题目重新自测</p>
            <div className="progress-list">
              {BANK.map(p => {
                const pr = data.progress[p.id];
                return <Link key={p.id} to={'/problems?problem=' + p.id}>
                  <span className="mr-name"><span>{p.id}</span> {p.name}</span>
                  <span className={pr?.solved ? 'ok-text' : 'mr-val'}>{pr?.solved ? '已掌握' : pr?.seen ? '看过' : '未开始'}</span>
                </Link>;
              })}
            </div>
          </div>
        </section>
      </div>

      <div className="records-column">
        <DrawingHistory key={revision} />
        <QuizHistory history={data.history} />
        <Preferences refresh={() => setRevision(v => v + 1)} />
      </div>
    </div>
  </div>;
}
