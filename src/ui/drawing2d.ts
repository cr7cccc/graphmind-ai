/**
 * SVG 三视图渲染器（AnimationEngine 的 DOM 渲染端）。
 * 笔画直接来自 Drawing2D（统一几何源）；时间轴与播放控制由 AnimationEngine 持有，
 * 本类只负责：SVG 构建、按 t 应用揭示（粗实线 dashoffset，虚线/点画线 clipPath）、
 * 笔尖指示、缩放/平移/捏合与导出独立 SVG。保留 GB 线型。
 */
import type { Drawing2D, Point2, Stroke2D } from '../core/types';
import { AnimationEngine } from '../engines/AnimationEngine';

export interface DrawOptions {
  showHidden: boolean;
  showCenter: boolean;
  showGuides: boolean;
  showLabels: boolean;
  showDims: boolean;
}

const NS = 'http://www.w3.org/2000/svg';
const DASH: Record<Stroke2D['type'], string | null> = {
  visible: null,
  hidden: '5 3',
  center: '12 3 2.5 3',
};
const EXPORT_STYLE: Record<Stroke2D['type'], { stroke: string; width: number }> = {
  visible: { stroke: '#101418', width: 2.4 },
  hidden: { stroke: '#2a3138', width: 1.3 },
  center: { stroke: '#4a5568', width: 1.1 },
};

function pathD(pts: Point2[], closed: boolean): string {
  if (pts.length === 0) return '';
  let d = `M ${pts[0].x.toFixed(3)} ${pts[0].y.toFixed(3)}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x.toFixed(3)} ${pts[i].y.toFixed(3)}`;
  if (closed) d += ' Z';
  return d;
}

function dist(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function el<K extends keyof SVGElementTagNameMap>(tag: K, attrs: Record<string, string | number> = {}): SVGElementTagNameMap[K] {
  const e = document.createElementNS(NS, tag);
  for (const [k, v] of Object.entries(attrs)) e.setAttribute(k, String(v));
  return e;
}

export class DrawingView {
  onActiveStroke: (s: Stroke2D | null) => void = () => {};
  onHoverStroke: (s: Stroke2D | null) => void = () => {};
  onProgress: (t01: number, label: string) => void = () => {};
  onPlayState: (playing: boolean) => void = () => {};

  /** 时间轴与播放状态引擎（对外只读消费，控制经本类转发） */
  readonly engine = new AnimationEngine();

  private container: HTMLElement;
  private svg: SVGSVGElement | null = null;
  private order: Stroke2D[] = [];
  private allStrokes: Stroke2D[] = [];
  private linkedPath: SVGPathElement | null = null;
  private paths = new Map<number, SVGPathElement>();
  private lengths = new Map<number, number>();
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
  private revealPath: SVGPathElement | null = null;
  private clipId = `gm-clip-${Math.random().toString(36).slice(2, 8)}`;
  private pen: SVGGElement | null = null;
  private vb = { x: 0, y: 0, w: 100, h: 100 };
  private full = { x: 0, y: 0, w: 100, h: 100 };
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private moved = false;
  private unsubscribe: () => void = this.engine.onChange(() => this.applyProgress());

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setDrawing(drawing: Drawing2D, opts: DrawOptions): void {
    this.pause();
    this.clearLinked();
    this.allStrokes = drawing.strokes;
    this.order = drawing.order
      .map((id) => drawing.strokes.find((s) => s.id === id)!)
      .filter((s) => s && (s.type === 'visible' || (s.type === 'hidden' && opts.showHidden) || (s.type === 'center' && opts.showCenter)));

    this.container.querySelectorAll('svg').forEach((n) => n.remove());
    const W = drawing.width;
    const H = drawing.height;
    this.full = { x: -4, y: -4, w: W + 8, h: H + 8 };
    this.vb = { ...this.full };

    const svg = el('svg', { viewBox: `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`, role: 'img', 'aria-label': '标准三视图（第一角投影）' });
    svg.style.width = '100%';
    svg.style.height = '100%';
    svg.style.display = 'block';
    svg.style.touchAction = 'none';
    svg.style.cursor = 'grab';

    svg.appendChild(el('rect', { x: this.full.x, y: this.full.y, width: this.full.w, height: this.full.h, fill: '#ffffff' }));
    // 统一工程网格：10mm 细网 + 50mm 粗网，覆盖整张图纸（含标题/尺寸/辅助线区域）
    const gridMinor = 10, gridMajor = 50;
    const mkPattern = (id: string, size: number, w: number, color: string) => {
      const pat = el('pattern', { id, width: size, height: size, patternUnits: 'userSpaceOnUse' });
      pat.appendChild(el('path', { d: `M ${size} 0 L 0 0 0 ${size}`, fill: 'none', stroke: color, 'stroke-width': w }));
      return pat;
    };
    const gridDefs = el('defs');
    gridDefs.appendChild(mkPattern(`${this.clipId}-minor`, gridMinor, 0.25, 'rgba(31,111,235,0.10)'));
    gridDefs.appendChild(mkPattern(`${this.clipId}-major`, gridMajor, 0.45, 'rgba(31,111,235,0.16)'));
    svg.appendChild(gridDefs);
    svg.appendChild(el('rect', { x: this.full.x, y: this.full.y, width: this.full.w, height: this.full.h, fill: `url(#${this.clipId}-minor)` }));
    svg.appendChild(el('rect', { x: this.full.x, y: this.full.y, width: this.full.w, height: this.full.h, fill: `url(#${this.clipId}-major)` }));
    svg.appendChild(el('rect', { x: this.full.x + 0.5, y: this.full.y + 0.5, width: this.full.w - 1, height: this.full.h - 1, fill: 'none', stroke: 'rgba(11,31,58,0.10)', 'stroke-width': 1, class: 'sheet-border' }));

    if (opts.showGuides) {
      const g = el('g', { class: 'guides' });
      for (const gl of drawing.guides) {
        g.appendChild(el('path', { d: pathD(gl.points, false), class: gl.kind === 'miter' ? 'guide miter' : 'guide' }));
      }
      svg.appendChild(g);
    }

    const defs = el('defs');
    const clip = el('clipPath', { id: this.clipId, clipPathUnits: 'userSpaceOnUse' });
    this.revealPath = el('path', { fill: 'none', stroke: '#fff', 'stroke-width': 14, 'stroke-linecap': 'round', 'stroke-linejoin': 'round' });
    clip.appendChild(this.revealPath);
    defs.appendChild(clip);
    svg.appendChild(defs);

    const sg = el('g', { class: 'strokes' });
    this.paths.clear();
    this.lengths.clear();
    for (const s of this.order) {
      const p = el('path', {
        d: pathD(s.points, s.closed),
        class: `lt-${s.type}`,
        'data-id': s.id,
        'vector-effect': 'non-scaling-stroke',
        fill: 'none',
      });
      if (DASH[s.type]) p.setAttribute('stroke-dasharray', DASH[s.type]!);
      p.style.visibility = 'hidden';
      p.addEventListener('pointerenter', () => this.onHoverStroke(s));
      p.addEventListener('pointerleave', () => this.onHoverStroke(null));
      p.addEventListener('click', (ev) => {
        if (!this.moved) {
          ev.stopPropagation();
          this.onHoverStroke(s);
        }
      });
      sg.appendChild(p);
      this.paths.set(s.id, p);
    }
    svg.appendChild(sg);

    if (opts.showLabels) {
      const lg = el('g', { class: 'labels' });
      for (const v of Object.values(drawing.views)) {
        // 视图名置于图框左上方外侧；俯/左视图外侧正好有投影连线经过，右移避让
        const dx = v.id === 'front' ? 0 : 4;
        const t = el('text', { x: v.x + dx, y: v.y - 9, class: 'view-label', 'text-anchor': 'start' });
        t.textContent = v.title;
        lg.appendChild(t);
      }
      svg.appendChild(lg);
    }

    // 尺寸标注（阶段05；复审按 GB/T 4458.4 修正画法）：
    //  界线从轮廓外留 0.7 空隙起画，并超出尺寸线约 2；箭头为细锐三角形（半角≈4°）；
    //  垂直尺寸数字字头一律向左（rotate -90），不随左右位置翻转。
    if (opts.showDims && drawing.dimensions) {
      const dg = el('g', { class: 'dims' });
      const OFF = 9;
      const GAP = 0.7, OVER = 2;
      const arrow = (at: Point2, dir: { x: number; y: number }): void => {
        const L = 3.2, W = 0.45;
        const bx = at.x - dir.x * L, by = at.y - dir.y * L;
        const px = -dir.y, py = dir.x;
        dg.appendChild(el('path', {
          d: `M ${at.x} ${at.y} L ${bx + px * W} ${by + py * W} L ${bx - px * W} ${by - py * W} Z`,
          class: 'dim-arrow',
        }));
      };
      const extFrom = (from: Point2, to: Point2): string => {
        const ddx = to.x - from.x, ddy = to.y - from.y;
        const l = Math.hypot(ddx, ddy) || 1;
        const ux = ddx / l, uy = ddy / l;
        const s = { x: from.x + ux * GAP, y: from.y + uy * GAP };
        const e = { x: to.x + ux * OVER, y: to.y + uy * OVER };
        return `M ${s.x} ${s.y} L ${e.x} ${e.y}`;
      };
      for (const d of drawing.dimensions) {
        let a: Point2, b: Point2, ea: Point2, eb: Point2, tx: number, ty: number, rot = 0;
        if (d.place === 'below') {
          a = { x: d.p.x, y: d.p.y + OFF };
          b = { x: d.q.x, y: d.q.y + OFF };
          ea = d.p; eb = d.q;
          tx = (a.x + b.x) / 2; ty = a.y - 1.5;
        } else if (d.place === 'left') {
          a = { x: d.p.x - OFF, y: d.p.y };
          b = { x: d.q.x - OFF, y: d.q.y };
          ea = d.p; eb = d.q;
          tx = a.x - 1.5; ty = (a.y + b.y) / 2; rot = -90;
        } else {
          a = { x: d.p.x + OFF, y: d.p.y };
          b = { x: d.q.x + OFF, y: d.q.y };
          ea = d.p; eb = d.q;
          tx = a.x + 1.5; ty = (a.y + b.y) / 2; rot = -90;
        }
        dg.appendChild(el('path', { d: extFrom(ea, a), class: 'dim-ext' }));
        dg.appendChild(el('path', { d: extFrom(eb, b), class: 'dim-ext' }));
        dg.appendChild(el('path', { d: `M ${a.x} ${a.y} L ${b.x} ${b.y}`, class: 'dim-line' }));
        const ux = (b.x - a.x) / (dist(a, b) || 1);
        const uy = (b.y - a.y) / (dist(a, b) || 1);
        arrow(a, { x: -ux, y: -uy });
        arrow(b, { x: ux, y: uy });
        const t = el('text', {
          x: tx, y: ty, class: 'dim-text', 'text-anchor': 'middle',
          transform: rot ? `rotate(${rot} ${tx} ${ty})` : '',
        });
        t.textContent = String(Math.round(d.value * 10) / 10);
        dg.appendChild(t);
      }
      svg.appendChild(dg);
    }

    this.pen = el('g', { class: 'pen' });
    this.pen.appendChild(el('circle', { r: 6, class: 'pen-glow' }));
    this.pen.appendChild(el('circle', { r: 3, class: 'pen-dot' }));
    this.pen.style.visibility = 'hidden';
    svg.appendChild(this.pen);

    this.container.appendChild(svg);
    this.svg = svg;

    for (const s of this.order) {
      this.lengths.set(s.id, this.paths.get(s.id)!.getTotalLength());
    }
    // 时长规则由 AnimationEngine 统一定义（长度 → 秒）
    const lengths = new Map<number, number>();
    for (const s of this.order) lengths.set(s.id, this.lengths.get(s.id) ?? 0);
    this.engine.setTimeline(this.order, lengths);

    this.bindNavigation(svg);
    this.applyProgress();
  }

  private applyProgress(): void {
    const N = this.order.length;
    const t = this.engine.time;
    const total = this.engine.totalTime;
    if (N === 0 || !this.svg) {
      this.onProgress(0, '暂无图线');
      this.onActiveStroke(null);
      return;
    }
    const { index: i, frac } = this.engine.locate(t);
    const done = t >= total;

    for (let k = 0; k < N; k++) {
      const s = this.order[k];
      const p = this.paths.get(s.id)!;
      const L = this.lengths.get(s.id)!;
      if (k < i || done) {
        p.style.visibility = 'visible';
        p.removeAttribute('clip-path');
        p.setAttribute('stroke-dashoffset', '0');
        if (DASH[s.type]) p.setAttribute('stroke-dasharray', DASH[s.type]!);
        else p.removeAttribute('stroke-dasharray');
        p.classList.remove('drawing-active');
      } else if (k === i) {
        p.style.visibility = 'visible';
        p.classList.add('drawing-active');
        if (s.type === 'visible') {
          p.removeAttribute('clip-path');
          p.setAttribute('stroke-dasharray', String(L));
          p.setAttribute('stroke-dashoffset', String(L * (1 - frac)));
        } else {
          p.setAttribute('stroke-dasharray', DASH[s.type]!);
          p.setAttribute('stroke-dashoffset', '0');
          p.setAttribute('clip-path', `url(#${this.clipId})`);
          if (this.revealPath) {
            this.revealPath.setAttribute('d', pathD(s.points, s.closed));
            this.revealPath.setAttribute('stroke-dasharray', String(L));
            this.revealPath.setAttribute('stroke-dashoffset', String(L * (1 - frac)));
          }
        }
        if (this.pen) {
          const pt = p.getPointAtLength(L * frac);
          this.pen.setAttribute('transform', `translate(${pt.x} ${pt.y})`);
          this.pen.style.visibility = frac > 0 && frac < 1 ? 'visible' : 'hidden';
        }
      } else {
        p.style.visibility = 'hidden';
        p.removeAttribute('clip-path');
        p.classList.remove('drawing-active');
      }
    }

    const active = t > 0 && t < total ? this.order[i] : null;
    this.onActiveStroke(active);
    const label =
      t <= 0
        ? '逐笔动画 · 待播放'
        : t >= total
          ? `绘制完成 · 共 ${N} 笔`
          : `第 ${i + 1}/${N} 笔 · ${this.order[i].label}`;
    this.onProgress(total ? t / total : 0, label);
    this.onPlayState(this.engine.isPlaying);
  }

  private tick = (ts: number): void => {
    if (!this.engine.isPlaying) return;
    const dt = (ts - this.lastTs) / 1000;
    this.lastTs = ts;
    const more = this.engine.tick(dt);
    if (!more) {
      this.onPlayState(false);
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  play(): void {
    if (this.engine.totalTime === 0) return;
    this.engine.play();
    this.lastTs = performance.now();
    this.onPlayState(true);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    this.engine.pause();
    cancelAnimationFrame(this.raf);
    this.onPlayState(false);
  }

  toggle(): void {
    if (this.engine.isPlaying) this.pause();
    else this.play();
  }

  step(): void {
    this.pause();
    this.engine.step();
  }

  reset(): void {
    this.pause();
    this.engine.reset();
  }

  setSpeed(v: number): void {
    this.engine.setSpeed(v);
  }

  seek01(v: number): void {
    this.engine.seek01(v);
    this.lastTs = performance.now();
  }

  /** 跳到时间轴第 index 笔（步骤条定位） */
  seekToIndex(index: number): void {
    this.pause();
    this.engine.seekToIndex(index);
  }

  get isPlaying(): boolean {
    return this.engine.isPlaying;
  }

  // ---- 缩放 / 平移 ----
  private applyViewBox(): void {
    this.svg?.setAttribute('viewBox', `${this.vb.x} ${this.vb.y} ${this.vb.w} ${this.vb.h}`);
  }

  private svgPoint(clientX: number, clientY: number): Point2 {
    const rect = this.svg!.getBoundingClientRect();
    return {
      x: ((clientX - rect.left) / rect.width) * this.vb.w + this.vb.x,
      y: ((clientY - rect.top) / rect.height) * this.vb.h + this.vb.y,
    };
  }

  private zoomAt(px: number, py: number, factor: number): void {
    const newW = Math.min(this.full.w * 4, Math.max(this.full.w / 25, this.vb.w * factor));
    const scale = newW / this.vb.w;
    this.vb.x = px - (px - this.vb.x) * scale;
    this.vb.y = py - (py - this.vb.y) * scale;
    this.vb.w = newW;
    this.vb.h *= scale;
    this.applyViewBox();
  }

  zoomIn(): void {
    this.zoomAt(this.vb.x + this.vb.w / 2, this.vb.y + this.vb.h / 2, 1 / 1.3);
  }
  zoomOut(): void {
    this.zoomAt(this.vb.x + this.vb.w / 2, this.vb.y + this.vb.h / 2, 1.3);
  }
  fit(): void {
    this.vb = { ...this.full };
    this.applyViewBox();
  }

  private bindNavigation(svg: SVGSVGElement): void {
    svg.addEventListener('wheel', (e) => {
      e.preventDefault();
      const p = this.svgPoint(e.clientX, e.clientY);
      this.zoomAt(p.x, p.y, e.deltaY > 0 ? 1.12 : 1 / 1.12);
    }, { passive: false });

    svg.addEventListener('pointerdown', (e) => {
      svg.setPointerCapture(e.pointerId);
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      this.moved = false;
      if (this.pointers.size === 2) {
        const [a, b] = [...this.pointers.values()];
        this.pinchDist = Math.hypot(a.x - b.x, a.y - b.y);
      }
      svg.style.cursor = 'grabbing';
    });
    svg.addEventListener('pointermove', (e) => {
      if (!this.pointers.has(e.pointerId)) return;
      const prev = this.pointers.get(e.pointerId)!;
      const rect = svg.getBoundingClientRect();
      if (this.pointers.size === 1) {
        const dx = ((e.clientX - prev.x) / rect.width) * this.vb.w;
        const dy = ((e.clientY - prev.y) / rect.height) * this.vb.h;
        if (Math.abs(e.clientX - prev.x) + Math.abs(e.clientY - prev.y) > 2) this.moved = true;
        this.vb.x -= dx;
        this.vb.y -= dy;
        this.applyViewBox();
      } else if (this.pointers.size === 2) {
        this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
        const [a, b] = [...this.pointers.values()];
        const dist = Math.hypot(a.x - b.x, a.y - b.y);
        if (this.pinchDist > 0 && dist > 0) {
          const mid = this.svgPoint((a.x + b.x) / 2, (a.y + b.y) / 2);
          this.zoomAt(mid.x, mid.y, this.pinchDist / dist);
          this.moved = true;
        }
        this.pinchDist = dist;
        return;
      }
      this.pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
    });
    const up = (e: PointerEvent) => {
      this.pointers.delete(e.pointerId);
      this.pinchDist = 0;
      svg.style.cursor = 'grab';
    };
    svg.addEventListener('pointerup', up);
    svg.addEventListener('pointercancel', up);
    svg.addEventListener('dblclick', () => this.fit());
  }

  /** 阶段07：逐笔动画当前步骤 → 全图对应笔画联动高亮 */
  setLinkedStroke(id: number | null): void {
    this.clearLinked();
    if (id === null || !this.svg) return;
    const s = this.allStrokes.find((x) => x.id === id);
    if (!s) return;
    const p = el('path', { d: pathD(s.points, s.closed), class: 'linked-stroke', fill: 'none', 'vector-effect': 'non-scaling-stroke' });
    this.svg.appendChild(p);
    this.linkedPath = p;
  }

  private clearLinked(): void {
    this.linkedPath?.remove();
    this.linkedPath = null;
  }

  /** 导出独立 SVG（GB 线型内联，去除动画状态） */
  exportSVG(): string {
    if (!this.svg) return '';
    const clone = this.svg.cloneNode(true) as SVGSVGElement;
    clone.querySelector('.pen')?.remove();
    clone.querySelector('.linked-stroke')?.remove();
    clone.querySelectorAll('defs clipPath').forEach((n) => n.remove());
    clone.setAttribute('xmlns', NS);
    clone.setAttribute('viewBox', `${this.full.x} ${this.full.y} ${this.full.w} ${this.full.h}`);
    const outW = 1200;
    clone.setAttribute('width', String(outW));
    clone.setAttribute('height', String(Math.round((outW * this.full.h) / this.full.w)));
    clone.removeAttribute('style');
    clone.querySelectorAll('path').forEach((p) => {
      p.removeAttribute('clip-path');
      p.removeAttribute('style');
      p.classList.remove('drawing-active');
      const cls = p.getAttribute('class') ?? '';
      if (cls.includes('lt-visible')) {
        p.setAttribute('stroke', EXPORT_STYLE.visible.stroke);
        p.setAttribute('stroke-width', String(EXPORT_STYLE.visible.width));
        p.removeAttribute('stroke-dasharray');
        p.removeAttribute('stroke-dashoffset');
      } else if (cls.includes('lt-hidden')) {
        p.setAttribute('stroke', EXPORT_STYLE.hidden.stroke);
        p.setAttribute('stroke-width', String(EXPORT_STYLE.hidden.width));
        p.setAttribute('stroke-dasharray', DASH.hidden!);
        p.removeAttribute('stroke-dashoffset');
      } else if (cls.includes('lt-center')) {
        p.setAttribute('stroke', EXPORT_STYLE.center.stroke);
        p.setAttribute('stroke-width', String(EXPORT_STYLE.center.width));
        p.setAttribute('stroke-dasharray', DASH.center!);
        p.removeAttribute('stroke-dashoffset');
      } else if (cls.includes('guide')) {
        p.setAttribute('stroke', '#9db4d0');
        p.setAttribute('stroke-width', '1');
        p.setAttribute('stroke-dasharray', '2 3');
        p.setAttribute('fill', 'none');
      } else if (cls.includes('dim-arrow')) {
        p.setAttribute('fill', '#3c4a60');
        p.setAttribute('stroke', 'none');
      } else if (cls.includes('dim-line') || cls.includes('dim-ext')) {
        p.setAttribute('stroke', '#3c4a60');
        p.setAttribute('stroke-width', '0.8');
        p.setAttribute('fill', 'none');
      }
      // 仅非填充图元强制 fill=none（箭头为实心填充三角形，不能被覆盖）
      if (!cls.includes('dim-arrow')) p.setAttribute('fill', 'none');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    });
    clone.querySelectorAll('text').forEach((t) => {
      const cls = t.getAttribute('class') ?? '';
      t.setAttribute('font-family', 'sans-serif');
      // 保留文字层级：视图标题 > 尺寸数字 > 说明文字
      const size = cls.includes('view-label') ? 15 : cls.includes('dim-text') ? 12 : 11;
      t.setAttribute('font-size', String(size));
      t.setAttribute('font-weight', cls.includes('view-label') ? '700' : '600');
      t.setAttribute('fill', cls.includes('view-label') ? '#16233a' : '#3c4a60');
    });
    return new XMLSerializer().serializeToString(clone);
  }

  dispose(): void {
    this.pause();
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.unsubscribe();
    this.svg?.remove();
    this.svg = null;
  }
}