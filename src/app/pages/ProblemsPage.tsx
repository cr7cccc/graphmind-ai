import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { BANK, filterBank, pickBankProblem, type BankProblem, type Tier } from '../../engines/ProblemBank';
import { KnownViews, VIEW_NAME } from '../components/KnownViews';
import type { SolverStatus } from '../../engines/ThirdViewSolver';
import { storage } from '../../engines/StorageService';
import { useBankProblem } from '../useBankProblem';
import { MiniView, commonFrame } from '../components/MiniView';
import './ProblemsPage.css';

const TIERS: Tier[] = ['基础', '进阶', '挑战'];
const distribution = TIERS.map(t => t + ' ' + BANK.filter(p => p.tier === t).length).join(' · ');
const statusText: Record<SolverStatus, string> = {
  unique: '已验证一个候选', multiple: '存在多解', insufficient: '已知信息不足',
  unsupported: '当前范围未找到候选', timeout: '搜索达到上限', contradiction: '条件冲突',
};

type DetailProps = {
  problem: BankProblem;
  onClose: () => void;
  onSolved: () => void;
  onDemo: () => void;
};

function BankDetail({ problem: p, onClose, onSolved, onDemo }: DetailProps) {
  const selected = useBankProblem(p);
  const section = useRef<HTMLElement>(null);
  const [chosen, setChosen] = useState<string | null>(null);
  const [revealed, setRevealed] = useState(false);
  const [assisted, setAssisted] = useState(false);
  const [saveFailed, setSaveFailed] = useState(false);
  const { solver } = selected;
  const navigate = useNavigate();
  const frame = commonFrame(selected.quiz.map(o => o.graphic));
  const right = selected.quiz.find(o => o.correct)!;
  const choice = selected.quiz.find(o => o.key === chosen);
  const target = VIEW_NAME[p.targetView];

  useLayoutEffect(() => {
    const el = section.current!;
    el.focus({ preventScroll: true });
    el.scrollIntoView({ block: 'start', behavior: 'instant' });
  }, []);

  function answer(o: typeof right) {
    if (chosen) return;
    setChosen(o.key);
    const saved = storage.recordBankAnswer({
      problemId: p.id, specId: p.specId, specName: `${p.id} ${p.name}`,
      targetView: p.targetView, correct: o.correct, assistance: assisted ? 'answer' : 'independent',
    }, { problemName: p.name, chosenLabel: o.label, correctLabel: right.label });
    setSaveFailed(!saved);
    if (saved && o.correct) onSolved();
  }

  return <section className="card bank-detail" tabIndex={-1} aria-labelledby="question-title" ref={section}
    onKeyDown={event => { if (event.key === 'Escape') onClose(); }}>
    <div className="card-head">
      <h2 id="question-title">{p.id} · {p.name}</h2>
      <div className="bank-actions">
        <button className="ghost-btn" type="button" onClick={() => navigate('/workbench?problem=' + p.id)}>载入工作台</button>
        <Link className="primary-btn" to={'/practice?problem=' + p.id}>绘图练习</Link>
        {p.demo && <button className="ghost-btn" type="button" onClick={onDemo}>现场演示</button>}
        <button className="ghost-btn" type="button" onClick={onClose}>收起</button>
      </div>
    </div>
    <div className="bank-detail-body">
      <div className="bank-known">
        <h3>已知视图{p.silhouetteOnly && '（仅外轮廓）'}</h3>
        <KnownViews problem={p} drawing={selected.drawing} />
        <p>{p.dims}</p>
        <div className="bank-tags">{p.knowledge.map(k => <span key={k}>{k}</span>)}</div>
        {p.insufficient && <p className="bank-caveat">只给主视图无法确定宽度。自测另设宽度 {p.params.W} mm，缺口沿宽度贯通。</p>}
        {p.silhouetteOnly && <p className="bank-caveat">仅凭轮廓无法确定内部结构。自测按实心长方体作答，绘图练习接受多解。</p>}
      </div>
      <div className="bank-quiz">
        <h3>选出{p.insufficient || p.silhouetteOnly ? '示例的' : '正确的'}{target}</h3>
        <p className="bank-scale">四个选项按相同比例显示</p>
        <div className="quiz-grid" role="group" aria-label="投影自测">
          {selected.quiz.map(o => {
            const mark = chosen && o.correct ? 'correct' : chosen === o.key ? 'wrong' : '';
            return <button key={o.key} type="button" className={`quiz-opt ${mark}`}
              disabled={!!chosen} aria-pressed={chosen === o.key} onClick={() => answer(o)}>
              <MiniView graphic={o.graphic} frame={frame} title={'选项' + o.key} />
              <span>{o.key}{mark === 'correct' ? ' · 正确' : mark === 'wrong' ? ' · 你的选择' : ''}</span>
            </button>;
          })}
        </div>
        <div role="status">
          {choice && <p className="quiz-feedback">
            {choice.correct ? '✓ 回答正确，选项 ' + choice.key + ' 与参考投影一致。'
              : '✗ 选项 ' + choice.key + ' 存在错误（' + choice.label + '）。正确选项为 ' + right.key + '。'}
            {assisted && ' 本次记为查看答案后作答。'}
          </p>}
          {saveFailed && <p className="no-text">本机存储不可用或空间不足，本次记录未能完整保存。</p>}
        </div>
        <div className="bank-actions">
          <button className="ghost-btn bank-reveal" type="button" aria-expanded={revealed}
            onClick={() => { if (!revealed && !chosen) setAssisted(true); setRevealed(!revealed); }}>
            {revealed ? '隐藏标准答案' : '显示标准答案'}
          </button>
        </div>
        {revealed && <figure className="bank-answer">
          <MiniView graphic={selected.answer} frame={frame} title="标准答案" />
          <figcaption>{p.insufficient || p.silhouetteOnly ? '示例' : '标准'}{target}</figcaption>
        </figure>}
      </div>
      <div className="bank-verification" role="status">
        {solver ? <div className={`solve-banner ${solver.status}`}>
          <b>{statusText[solver.status]}</b>
          <p>{solver.message}</p>
        </div> : <p className="bank-scale">正在后台校验投影，可以先作答。</p>}
      </div>
      {(revealed || chosen) && <div className="bank-explanation">
        <h3>解题说明</h3>
        <p className="bank-solution">{p.solution}</p>
        <h3>典型错误</h3>
        <ul className="bank-errors">
          {selected.errors.map(e => <li key={e.id}><b>{e.label}</b>　{e.description}</li>)}
        </ul>
      </div>}
    </div>
  </section>;
}

export function ProblemsPage() {
  const navigate = useNavigate();
  const [params, setParams] = useSearchParams();
  const [tier, setTier] = useState<Tier | null>(null);
  const [query, setQuery] = useState('');
  const [round, setRound] = useState(0);
  const [progress, setProgress] = useState(() => storage.getBankProgress());
  const opener = useRef<HTMLButtonElement | null>(null);
  const search = useRef<HTMLInputElement>(null);
  const list = filterBank({ tier, query });
  const selectedId = params.get('problem');
  const selected = list.find(p => p.id === selectedId);
  const solvedCount = BANK.filter(p => progress[p.id]?.solved).length;

  useEffect(() => {
    if (!selected) return;
    storage.markBankSeen(selected.id);
    setProgress(storage.getBankProgress());
  }, [selected]);

  function open(p: BankProblem | null, trigger: HTMLButtonElement) {
    if (!p) return;
    opener.current = trigger;
    setParams({ problem: p.id }, { replace: true });
    setRound(v => v + 1);
  }
  function close() {
    setParams({}, { replace: true });
    const dest = opener.current?.isConnected ? opener.current : search.current;
    requestAnimationFrame(() => {
      dest?.focus({ preventScroll: true });
      dest?.scrollIntoView({ block: 'center', behavior: 'instant' });
    });
  }
  function filter(nextTier: Tier | null, nextQuery: string) {
    if (selectedId && !filterBank({ tier: nextTier, query: nextQuery }).some(p => p.id === selectedId)) {
      setParams({}, { replace: true });
    }
    setTier(nextTier);
    setQuery(nextQuery);
  }
  const demo = (p: BankProblem) => navigate(`/workbench?demo=1&problem=${p.id}&spec=${p.specId}&target=${p.targetView}`);

  return <div className="page problems-page">
    <div className="page-head">
      <div>
        <h2>交互题库</h2>
        <p className="page-sub">{BANK.length} 道例题　{distribution}</p>
      </div>
      <Link className="bank-progress" to="/records">
        <span>已掌握 <b>{solvedCount} / {BANK.length}</b></span>
        <progress max={BANK.length} value={solvedCount} aria-label="已掌握题数" />
        <span>学习记录 ›</span>
      </Link>
    </div>
    <div className="bank-toolbar">
      <label className="bank-searchbox">
        <svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="10.5" cy="10.5" r="7"/><path d="m16 16 5 5"/></svg>
        <input type="search" className="bank-search" ref={search} value={query}
          onChange={event => filter(tier, event.target.value)} placeholder="搜索题号、名称、知识点或尺寸" aria-label="搜索题库" />
      </label>
      <div className="seg-group" role="group" aria-label="难度筛选">
        {[null, ...TIERS].map(t => (
          <button key={t ?? 'all'} className={`seg-btn${tier === t ? ' on' : ''}`} type="button"
            aria-pressed={tier === t} onClick={() => filter(t, query)}>{t ?? '全部'}</button>
        ))}
      </div>
      <button className="primary-btn bank-random glass-surface glass-action glass-accent" type="button"
        data-glass-light disabled={!list.length} onClick={e => open(pickBankProblem(list, selected?.id), e.currentTarget)}>
        <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 6h2c6 0 8 12 14 12h2m-3-3 3 3-3 3M3 18h2c2 0 3.4-1.5 5-3.5M14 9.5C15.5 7.5 17 6 19 6h2m-3-3 3 3-3 3"/></svg>随机练习
      </button>
    </div>
    {selected && <BankDetail key={selected.id + '-' + round} problem={selected}
      onClose={close} onSolved={() => setProgress(storage.getBankProgress())} onDemo={() => demo(selected)} />}
    {(query || tier) && <div className="bank-count" role="status">
      <span>匹配 {list.length} 道题</span>
      <button type="button" className="text-link bank-reset" onClick={() => {
        filter(null, '');
        search.current?.focus();
      }}>清除筛选</button>
    </div>}
    <div className="bank-grid">
      {list.map(p => {
        const status = progress[p.id];
        return <article key={p.id} className={`bank-card${selected === p ? ' active' : ''}`}>
          <header>
            <b>{p.id}</b>
            <span>{p.tier}</span>
            {status?.seen && <span className={`prog-badge${status.solved ? ' solved' : ''}`}>{status.solved ? '已掌握' : '已学习'}</span>}
          </header>
          <KnownViews problem={p} compact />
          <h3>{p.name}</h3>
          <p className="bank-dims">{p.dims}</p>
          <div className="bank-actions">
            <button className="bank-open" type="button" aria-label={`打开 ${p.id} ${p.name} 自测`}
              aria-expanded={selected === p} onClick={event => open(p, event.currentTarget)}>
              {selected === p ? '重新自测' : '自测' + VIEW_NAME[p.targetView]}<span aria-hidden="true">›</span>
            </button>
            {p.demo && <button className="ghost-btn" type="button" onClick={() => demo(p)}>现场演示</button>}
          </div>
        </article>;
      })}
      {!list.length && <p className="empty-state">没有匹配的题目。请更换关键词或清除筛选。</p>}
    </div>
  </div>;
}
