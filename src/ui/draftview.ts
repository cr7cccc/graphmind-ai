/**
 * DraftView — 阶段07 逐笔制图动画渲染端（真实 SVG 逐段揭示，非图片切换）。
 * 数据唯一来源：DraftPlan（由真实三视图派生）。时间轴归 AnimationEngine。
 * 图层：辅助线层（区域/投影连线/45°/交点，cleanup 步骤淡出）+ 图线层（逐笔 dashoffset 揭示）+ 笔尖。
 */
import type { DraftPlan, DraftStep } from '../core/draftplan';
import type { Point2 } from '../core/types';
import { AnimationEngine } from '../engines/AnimationEngine';

const NS = 'http://www.w3.org/2000/svg';
const DASH: Record<string, string | null> = {
  visible: null,
  hidden: '5 3',
  center: '12 3 2.5 3',
  guide: '3 3',
};

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

function pathD(pts: Point2[]): string {
  if (!pts.length) return '';
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)}`;
  return d;
}

export class DraftView {
  onActiveStep: (s: DraftStep | null) => void = () => {};
  readonly engine = new AnimationEngine();

  private container: HTMLElement;
  private svg: SVGSVGElement | null = null;
  private guideLayer: SVGGElement | null = null;
  private strokeLayer: SVGGElement | null = null;
  private pen: SVGGElement | null = null;
  private plan: DraftPlan | null = null;
  private guidePaths = new Map<number, SVGElement>();
  private strokePaths = new Map<number, SVGPathElement>();
  private lengths = new Map<number, number>();
  private showGuides = true;
  private raf = 0;
  private onVisibility = (): void => {
    if (document.hidden) {
      cancelAnimationFrame(this.raf);
    } else if (this.engine.isPlaying) {
      this.lastTs = performance.now();
      this.raf = requestAnimationFrame(this.tick);
    }
  };
  private lastTs = 0;
  private unsubscribe: () => void = this.engine.onChange(() => this.applyProgress());

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setPlan(plan: DraftPlan, showGuides: boolean): void {
    this.pause();
    this.plan = plan;
    this.showGuides = showGuides;
    this.container.querySelectorAll('svg').forEach((n) => n.remove());
    this.guidePaths.clear();
    this.strokePaths.clear();
    this.lengths.clear();

    // viewBox = 区域 ∪ 辅助线 ∪ 图线
    let x0 = plan.region.x, y0 = plan.region.y, x1 = plan.region.x + plan.region.w, y1 = plan.region.y + plan.region.h;
    const consider = (p: Point2): void => {
      x0 = Math.min(x0, p.x); y0 = Math.min(y0, p.y);
      x1 = Math.max(x1, p.x); y1 = Math.max(y1, p.y);
    };
    for (const g of plan.guides) g.points.forEach(consider);
    for (const s of plan.finalStrokes) s.points.forEach(consider);
    const pad = 8;
    const svg = el('svg', { viewBox: `${x0 - pad} ${y0 - pad} ${x1 - x0 + pad * 2} ${y1 - y0 + pad * 2}`, role: 'img', 'aria-label': '第三视图逐笔制图动画' });
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.style.display = 'block';
    svg.appendChild(el('rect', { x: x0 - pad, y: y0 - pad, width: x1 - x0 + pad * 2, height: y1 - y0 + pad * 2, fill: '#ffffff' }));
    const gid = `gm-draft-grid-${Math.random().toString(36).slice(2, 7)}`;
    const defs = el('defs');
    const mkPat = (id: string, size: number, w: number, color: string) => {
      const pat = el('pattern', { id, width: size, height: size, patternUnits: 'userSpaceOnUse' });
      pat.appendChild(el('path', { d: `M ${size} 0 L 0 0 0 ${size}`, fill: 'none', stroke: color, 'stroke-width': w }));
      return pat;
    };
    defs.appendChild(mkPat(`${gid}-minor`, 10, 0.25, 'rgba(31,111,235,0.10)'));
    defs.appendChild(mkPat(`${gid}-major`, 50, 0.45, 'rgba(31,111,235,0.16)'));
    svg.appendChild(defs);
    const gw = x1 - x0 + pad * 2;
    const gh = y1 - y0 + pad * 2;
    svg.appendChild(el('rect', { x: x0 - pad, y: y0 - pad, width: gw, height: gh, fill: `url(#${gid}-minor)` }));
    svg.appendChild(el('rect', { x: x0 - pad, y: y0 - pad, width: gw, height: gh, fill: `url(#${gid}-major)` }));

    this.guideLayer = el('g', { class: 'draft-guides' });
    this.strokeLayer = el('g', { class: 'draft-strokes' });
    svg.appendChild(this.guideLayer);
    svg.appendChild(this.strokeLayer);

    const pseudo: { id: number; view: DraftStep['view']; type: 'visible'; points: Point2[]; closed: boolean; label: string }[] = [];
    for (const step of plan.steps) {
      pseudo.push({ id: step.index, view: step.view, type: 'visible', points: [step.from, step.to], closed: false, label: step.feature });
      if (step.objectType === 'stroke') {
        const pts = step.segments.flatMap((s, i) => (i === 0 ? [s.from, s.to] : [s.to]));
        if (step.closed && pts.length > 2) pts.pop();
        const p = el('path', { d: pathD(pts) + (step.closed ? ' Z' : ''), class: `lt-${step.lineType} draft-stroke`, 'data-step': step.index, fill: 'none', 'vector-effect': 'non-scaling-stroke' });
        if (DASH[step.lineType]) p.setAttribute('stroke-dasharray', DASH[step.lineType]!);
        p.style.visibility = 'hidden';
        this.strokeLayer.appendChild(p);
        this.strokePaths.set(step.index, p);
        this.lengths.set(step.index, p.getTotalLength());
      } else if (step.objectType === 'point') {
        const c = el('circle', { cx: step.from.x, cy: step.from.y, r: 1.6, class: 'draft-point', 'data-step': step.index });
        c.style.visibility = 'hidden';
        this.guideLayer.appendChild(c);
        this.guidePaths.set(step.index, c);
        this.lengths.set(step.index, 0);
      } else if (step.objectType === 'cleanup') {
        this.lengths.set(step.index, 0);
      } else {
        const pts = step.segments.flatMap((s, i) => (i === 0 ? [s.from, s.to] : [s.to]));
        const p = el('path', { d: pathD(pts), class: `draft-guide${step.objectType === 'miter' ? ' miter' : ''}`, 'data-step': step.index, fill: 'none', 'vector-effect': 'non-scaling-stroke' });
        p.style.visibility = 'hidden';
        this.guideLayer.appendChild(p);
        this.guidePaths.set(step.index, p);
        this.lengths.set(step.index, p.getTotalLength());
      }
    }
    this.pen = el('g', { class: 'pen' });
    this.pen.appendChild(el('circle', { r: 5, class: 'pen-glow' }));
    this.pen.appendChild(el('circle', { r: 2.4, class: 'pen-dot' }));
    this.pen.style.visibility = 'hidden';
    svg.appendChild(this.pen);

    this.container.appendChild(svg);
    this.svg = svg;
    this.engine.setTimeline(pseudo as never, this.lengths);
    this.applyProgress();
  }

  setShowGuides(on: boolean): void {
    this.showGuides = on;
    this.applyProgress();
  }

  private applyProgress(): void {
    if (!this.plan || !this.svg) return;
    const { index, frac, done } = this.engine.locate();
    const steps = this.plan.steps;
    const cleanupIdx = steps.findIndex((s) => s.objectType === 'cleanup');
    const cleanupFrac = done ? 1 : index === cleanupIdx ? frac : index > cleanupIdx ? 1 : 0;
    if (this.guideLayer) {
      this.guideLayer.style.opacity = String(Math.max(0, 1 - cleanupFrac));
      this.guideLayer.style.display = this.showGuides && cleanupFrac < 1 ? '' : 'none';
    }
    for (const step of steps) {
      const state = done || step.index - 1 < index ? 1 : step.index - 1 === index ? frac : 0;
      const sp = this.strokePaths.get(step.index);
      if (sp) {
        const L = this.lengths.get(step.index) ?? 0;
        if (state <= 0) {
          sp.style.visibility = 'hidden';
          sp.classList.remove('draft-active');
        } else {
          sp.style.visibility = 'visible';
          sp.classList.toggle('draft-active', state < 1 && !done);
          if (state >= 1) {
            sp.setAttribute('stroke-dashoffset', '0');
            if (DASH[step.lineType]) sp.setAttribute('stroke-dasharray', DASH[step.lineType]!);
            else sp.removeAttribute('stroke-dasharray');
          } else {
            sp.setAttribute('stroke-dasharray', String(L));
            sp.setAttribute('stroke-dashoffset', String(L * (1 - state)));
          }
        }
        continue;
      }
      const gp = this.guidePaths.get(step.index);
      if (gp) {
        if (step.objectType === 'point') {
          gp.style.visibility = state > 0.4 && cleanupFrac < 1 ? 'visible' : 'hidden';
        } else {
          const L = this.lengths.get(step.index) ?? 0;
          if (state <= 0 || cleanupFrac >= 1) gp.style.visibility = 'hidden';
          else {
            gp.style.visibility = 'visible';
            gp.setAttribute('stroke-dasharray', String(L));
            gp.setAttribute('stroke-dashoffset', String(L * (1 - Math.min(1, state))));
          }
        }
      }
    }
    // 笔尖
    const cur = steps[index];
    if (this.pen && cur && cur.objectType === 'stroke' && !done && frac > 0 && frac < 1) {
      const sp = this.strokePaths.get(cur.index);
      if (sp) {
        const L = this.lengths.get(cur.index) ?? 0;
        const pt = sp.getPointAtLength(L * frac);
        this.pen.setAttribute('transform', `translate(${pt.x} ${pt.y})`);
        this.pen.style.visibility = 'visible';
      }
    } else if (this.pen) {
      this.pen.style.visibility = 'hidden';
    }
    this.onActiveStep(done || this.engine.time <= 0 ? null : cur ?? null);
  }

  /** 末帧图线 d 列表（一致性验证用） */
  finalPaths(): string[] {
    return [...this.strokePaths.values()].map((p) => p.getAttribute('d') ?? '');
  }

  /** 标准投影结果（目标视图）的 d 列表——末帧一致性基准 */
  finalStandardD(): string[] {
    if (!this.plan) return [];
    return this.plan.finalStrokes.map((s) => pathD(s.points) + (s.closed ? ' Z' : ''));
  }

  play(): void {
    if (this.engine.totalTime === 0) return;
    this.engine.play();
    this.lastTs = performance.now();
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    this.engine.pause();
    cancelAnimationFrame(this.raf);
  }

  private tick = (ts: number): void => {
    if (!this.engine.isPlaying) return;
    const dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    if (!this.engine.tick(dt)) return;
    this.raf = requestAnimationFrame(this.tick);
  };

  dispose(): void {
    this.pause();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe();
    this.svg?.remove();
    this.svg = null;
  }
}