import { lazy, Suspense, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { BANK } from '../../engines/ProblemBank';

const Preview = lazy(() => import('./HomePreview'));
const features = [
  ['图纸识别与校正', '上传线稿，逐条校正图线。', '/recognize', '试试识别', 'recognize'],
  ['三视图自动补全', '两图求解，用第三图核对差异。', '/solver', '补全三视图', 'solver'],
  ['三维建模', '调整尺寸，模型与投影同步变化。', '/workbench#model', '打开三维模型', 'model'],
  ['逐笔绘制动画', '从基准到虚线，跟着一步步画。', '/workbench#draft', '观看逐笔动画', 'draft'],
  ['AI 助教', '问清每一步的画法与依据。', '/workbench#tutor', '打开助教', 'tutor'],
  ['绘图练习', '补画第三视图，逐线查错。', '/practice', '开始绘图练习', 'practice'],
] as const;

export function HomePage() {
  const section = useRef<HTMLElement>(null);
  useEffect(() => {
    if (!section.current || !('IntersectionObserver' in window) || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver((entries) => {
      for (const entry of entries) {
        if (!entry.isIntersecting) continue;
        entry.target.classList.add('revealed');
        observer.unobserve(entry.target);
      }
    }, { threshold: 0.08 });
    section.current.querySelectorAll('article').forEach((card) => {
      card.classList.add('reveal');
      observer.observe(card);
    });
    return () => observer.disconnect();
  }, []);

  return (
    <div className="page home-page">
      <section className="hero">
        <div className="hero-text">
          <p className="hero-brand">GraphMind AI · 智绘</p>
          <h2>让工程制图，<br className="hero-break" />变得直观而简单。</h2>
          <p className="hero-sub">转动模型，看懂三视图。跟着 AI 助教逐笔学制图。</p>
          <div className="hero-actions">
            <Link className="primary-btn glass-surface glass-action glass-accent" data-glass-light to="/workbench">立即开始</Link>
            <a className="ghost-btn glass-surface glass-action" data-glass-light href="#features">探索核心功能</a>
          </div>
        </div>
        <Suspense fallback={<div className="hero-stage preview-loading" role="status">正在加载模型与投影…</div>}>
          <Preview kind="hero" />
        </Suspense>
      </section>

      <section className="product-features" id="features" ref={section} aria-label="核心功能">
        {features.map(([title, description, to, cta, kind]) => (
          <article className={`product-story glass-surface story-${kind}`} data-glass-light key={kind}>
            <div className="story-copy">
              <h3>{title}</h3>
              <p>{description}</p>
              <Link className="text-link" to={to}>{cta} <span aria-hidden="true">↗</span></Link>
            </div>
            <Suspense fallback={<div className="story-visual" aria-hidden="true" />}>
              <Preview kind={kind} />
            </Suspense>
          </article>
        ))}
      </section>

      <section className="home-library">
        <div>
          <h3>从一道题开始。</h3>
          <p>{ALL_MODEL_LIBRARY.length} 个教学模型 · {BANK.length} 道例题</p>
        </div>
        <Link className="ghost-btn" to="/problems">浏览完整题库</Link>
        <div className="case-grid">
          {BANK.slice(0, 3).map((problem) => (
            <Link key={problem.id} className="library-link" to={`/practice?problem=${problem.id}`}>
              <strong>{problem.name}</strong><span>{problem.dims}</span>
            </Link>
          ))}
        </div>
      </section>
    </div>
  );
}
