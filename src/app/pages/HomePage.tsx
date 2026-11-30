import { lazy, Suspense, useEffect, useRef } from 'react';
import { Link } from 'react-router-dom';
import { ALL_MODEL_LIBRARY } from '../../core/library';
import { BANK } from '../../engines/ProblemBank';

const Preview = lazy(() => import('./HomePreview'));
const features = [
  ['二维工程图智能识别', '上传线稿，在网格画布上核对和校正识别出的图线。', '/recognize', '试试识别', 'recognize'],
  ['三视图自动补全', '选取两张已知视图，核对通过重投影检验的第三视图候选。', '/solver', '补全三视图', 'solver'],
  ['三维模型实时生成', '调整尺寸，从不同角度观察模型和投影如何同步变化。', '/workbench#model', '打开三维模型', 'model'],
  ['逐笔绘制动画', '沿着基准、轮廓和隐藏线的顺序，看懂每一笔如何落下。', '/workbench#draft', '观看逐笔动画', 'draft'],
  ['AI 工程制图助手', '围绕当前模型和绘制步骤提问，由本地规则给出几何依据。', '/workbench#tutor', '打开助教', 'tutor'],
  ['智能练习与错误纠正', '亲手补画第三视图，逐线检查漏画、错画和线型。', '/practice', '开始绘图练习', 'practice'],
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
          <p className="hero-sub">从二维工程图到三维空间，从第一笔绘制到完整理解。用交互模型、逐笔动画和 AI 助教掌握工程制图。</p>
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
          <p>{ALL_MODEL_LIBRARY.length} 个教学模型 · {BANK.length} 道工程制图例题</p>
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
