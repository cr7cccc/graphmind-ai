/**
 * HomePage — 产品首页：痛点 → 能力映射、核心流程、平台特性与入口。
 * 全部入口为真实可跳转页面链接；统计数据来自模型库/题库真实计数。
 */
import { Link } from 'react-router-dom';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { BANK } from '../../engines/ProblemBank';
import { storage } from '../../engines/StorageService';
import { SELFTEST_ITEM_COUNT } from '../../core/version';

const PAIN_POINTS = [
  {
    pain: '看着二维工程图想象不出三维结构',
    sol: '统一几何数据源：同一份运算序列同时驱动三维模型与标准三视图，参数一动、两端同步，逐笔动画回溯每条图线对应的棱线。',
    to: '/workbench',
    cta: '进入工作台',
  },
  {
    pain: '不会补画第三视图',
    sol: '读图反求（受限题型）+ 逐笔演示：先看动画如何按三等关系画第三视图，再做判断练习即时反馈。',
    to: '/problems',
    cta: '去练习',
  },
  {
    pain: '只能看标准答案，不理解步骤',
    sol: '教学步骤条：识形 → 基准 → 轮廓 → 虚线 → 检查，每一步可点击定位到对应笔画，讲解文字由真实几何数据（笔画统计、三等关系实测值）生成。',
    to: '/workbench',
    cta: '看逐笔动画',
  },
  {
    pain: '缺少即时反馈的练习工具',
    sol: '交互题库实时出题：正确项与干扰项都是真实投影（参数扰动生成），答错给出三等关系解析，本地记录答题历史。',
    to: '/problems',
    cta: '开始练习',
  },
];

const FLOW = [
  '选择例题或自由探索模型',
  '确认已知视图（主 / 俯 / 左）',
  '生成或参数化调整几何模型',
  '查看第三视图与逐笔动画',
  '完成练习并获得即时反馈',
];

export function HomePage() {
  const score = storage.getScore();
  return (
    <div className="page home-page">
      <section className="hero">
        <div className="hero-text">
          <p className="hero-brand">GraphMind AI · 智绘</p>
          <h2>让每一条线，都有迹可循。</h2>
          <p className="hero-sub">统一几何内核驱动的工程图学交互学习平台：三维模型、GB 三视图、逐笔动画与智能判题同源、可验证。</p>
          <div className="hero-actions">
            <Link className="primary-btn" to="/practice">立即体验</Link>
            <Link className="ghost-btn" to="/workbench">进入工作台</Link>
            <Link className="ghost-btn" to="/problems">交互题库</Link>
          </div>
          <div className="hero-stats">
            <span><b>{ALL_MODEL_LIBRARY.length}</b> 教学模型</span>
            <span><b>{BANK.length}</b> 例题</span>
            <span><b>{SELFTEST_ITEM_COUNT}</b> 项几何自检</span>
            <span><b>{score.total}</b> 次本机作答</span>
            {score.total > 0 && <span><b>{Math.round((score.correct / score.total) * 100)}%</b> 本机正确率</span>}
          </div>
        </div>
        <div className="hero-figure" aria-hidden="true">
          <svg viewBox="0 0 200 170">
            <rect x="8" y="8" width="88" height="64" fill="none" className="hero-stroke thick" />
            <path d="M20 8v64M76 8v64M8 40h88" className="hero-stroke thin-dash" fill="none" />
            <rect x="8" y="88" width="88" height="64" fill="none" className="hero-stroke thick" />
            <path d="M8 88l24-24M96 88l-24-24M8 152l24-24M96 152l-24-24" className="hero-stroke guide" fill="none" />
            <rect x="112" y="8" width="72" height="64" fill="none" className="hero-stroke thick" />
            <path d="M112 20h72M112 60h72" className="hero-stroke hidden-dash" fill="none" />
            <path d="M100 88l70 0M96 84l0 76" className="hero-stroke guide" fill="none" />
            <circle cx="148" cy="120" r="30" fill="none" className="hero-stroke thick" />
            <path d="M118 120h60M148 90v60" className="hero-stroke thin-dash" fill="none" />
            <circle cx="40" cy="120" r="9" fill="var(--pen)" opacity="0.85" />
          </svg>
        </div>
      </section>

      <section className="home-section">
        <h3>典型案例</h3>
        <div className="case-grid">
          {BANK.slice(0, 3).map((c) => (
            <article className="case-card card" key={c.id}>
              <span className={`tier-badge t${c.difficulty}`}>{c.tier}</span>
              <h4>{c.name}</h4>
              <p>{c.dims}</p>
              <Link className="text-link" to={`/practice?problem=${c.id}`}>去画这道题的第三视图 →</Link>
            </article>
          ))}
        </div>
      </section>

      <section className="home-section">
        <h3>针对四大学习痛点</h3>
        <div className="pain-grid">
          {PAIN_POINTS.map((p) => (
            <article className="pain-card card" key={p.pain}>
              <h4>{p.pain}</h4>
              <p>{p.sol}</p>
              <Link className="text-link" to={p.to}>{p.cta} →</Link>
            </article>
          ))}
        </div>
      </section>

      <section className="home-section">
        <h3>核心学习流程</h3>
        <ol className="flow-list">
          {FLOW.map((f, i) => (
            <li key={f}>
              <span className="flow-num">{i + 1}</span>
              {f}
            </li>
          ))}
        </ol>
      </section>

      <section className="home-section">
        <h3>平台特性（均经实际验证）</h3>
        <ul className="feature-list">
          <li>第一角投影（GB/T 14692）与 GB/T 17450 线型：粗实线 / 虚线 / 细点画线由射线可见性判定自动区分。</li>
          <li>长对正 · 高平齐 · 宽相等由坐标映射保证，浏览器内自检 7 项断言可随时复核。</li>
          <li>参数化探索：滑杆拖动后 3D / 三视图 / 动画 / 讲解全链路同步重建。</li>
          <li>Windows / macOS / iPhone 主流浏览器适配（响应式 + 触控手势）。</li>
          <li>无前端密钥；学习记录仅存于本机浏览器。</li>
        </ul>
      </section>
    </div>
  );
}
