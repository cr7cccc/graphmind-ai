/**
 * SVG 三视图渲染器 + 逐笔动画播放器。
 * 笔画直接来自 Drawing2D（统一几何源）；粗实线用 dashoffset 揭示，
 * 虚线/点画线用 clipPath 沿路径揭示，保留 GB 线型；笔尖指示 + 进度/单步/速度控制。
 * 支持滚轮缩放、拖拽平移、双指捏合（iPhone）、导出独立 SVG。
 */
import type { Drawing2D, Point2, Stroke2D } from '../core/types';

export interface DrawOptions {
  showHidden: boolean;
  showCenter: boolean;
  showGuides: boolean;
  showLabels: boolean;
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

  private container: HTMLElement;
  private svg: SVGSVGElement | null = null;
  private order: Stroke2D[] = [];
  private paths = new Map<number, SVGPathElement>();
  private lengths = new Map<number, number>();
  private cum: number[] = [];
  private total = 0;
  private t = 0;
  private playing = false;
  private speed = 1;
  private raf = 0;
  private lastTs = 0;
  private revealPath: SVGPathElement | null = null;
  private clipId = `gm-clip-${Math.random().toString(36).slice(2, 8)}`;
  private pen: SVGGElement | null = null;
  private vb = { x: 0, y: 0, w: 100, h: 100 };
  private full = { x: 0, y: 0, w: 100, h: 100 };
  private pointers = new Map<number, { x: number; y: number }>();
  private pinchDist = 0;
  private moved = false;

  constructor(container: HTMLElement) {
    this.container = container;
  }

  setDrawing(drawing: Drawing2D, opts: DrawOptions): void {
    this.pause();
    this.t = 0;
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
        const below = v.id === 'top';
        const ty = below ? v.y + v.h + 14 : v.y - 7;
        const t = el('text', { x: v.x + v.w / 2, y: ty, class: 'view-label', 'text-anchor': 'middle' });
        t.textContent = `${v.title} · ${v.subtitle.split(' · ')[0]}`;
        lg.appendChild(t);
      }
      svg.appendChild(lg);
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
    this.cum = [0];
    for (const s of this.order) {
      const len = this.lengths.get(s.id)!;
      const dur = Math.min(2.4, Math.max(0.3, 0.3 + len * 0.018));
      this.cum.push(this.cum[this.cum.length - 1] + dur);
    }
    this.total = this.cum[this.cum.length - 1] || 0;

    this.bindNavigation(svg);
    this.applyProgress();
  }

  private applyProgress(): void {
    const N = this.order.length;
    if (N === 0 || !this.svg) {
      this.onProgress(0, '暂无图线');
      this.onActiveStroke(null);
      return;
    }
    let i = N;
    for (let k = 0; k < N; k++) {
      if (this.t < this.cum[k + 1]) {
        i = k;
        break;
      }
    }
    const frac = i < N ? Math.min(1, Math.max(0, (this.t - this.cum[i]) / (this.cum[i + 1] - this.cum[i]))) : 1;

    for (let k = 0; k < N; k++) {
      const s = this.order[k];
      const p = this.paths.get(s.id)!;
      const L = this.lengths.get(s.id)!;
      if (k < i || this.t >= this.total) {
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

    const active = this.t > 0 && this.t < this.total ? this.order[i] : null;
    this.onActiveStroke(active);
    const label =
      this.t <= 0
        ? '逐笔动画 · 待播放'
        : this.t >= this.total
          ? `绘制完成 · 共 ${N} 笔`
          : `第 ${i + 1}/${N} 笔 · ${this.order[i].label}`;
    this.onProgress(this.total ? this.t / this.total : 0, label);
  }

  private tick = (ts: number): void => {
    if (!this.playing) return;
    const dt = Math.min(0.1, (ts - this.lastTs) / 1000);
    this.lastTs = ts;
    this.t = Math.min(this.total, this.t + dt * this.speed);
    this.applyProgress();
    if (this.t >= this.total) {
      this.playing = false;
      this.onPlayState(false);
      return;
    }
    this.raf = requestAnimationFrame(this.tick);
  };

  play(): void {
    if (this.total === 0) return;
    if (this.t >= this.total) this.t = 0;
    this.playing = true;
    this.lastTs = performance.now();
    this.onPlayState(true);
    this.raf = requestAnimationFrame(this.tick);
  }

  pause(): void {
    this.playing = false;
    cancelAnimationFrame(this.raf);
    this.onPlayState(false);
  }

  toggle(): void {
    if (this.playing) this.pause();
    else this.play();
  }

  step(): void {
    this.pause();
    const N = this.order.length;
    if (N === 0 || this.t >= this.total) return;
    let i = 0;
    for (let k = 0; k < N; k++) {
      if (this.t < this.cum[k + 1]) {
        i = k;
        break;
      }
    }
    this.t = this.cum[i + 1];
    this.applyProgress();
  }

  reset(): void {
    this.pause();
    this.t = 0;
    this.applyProgress();
  }

  setSpeed(v: number): void {
    this.speed = v;
  }

  seek01(v: number): void {
    this.t = Math.min(1, Math.max(0, v)) * this.total;
    this.lastTs = performance.now();
    this.applyProgress();
  }

  get isPlaying(): boolean {
    return this.playing;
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

  /** 导出独立 SVG（GB 线型内联，去除动画状态） */
  exportSVG(): string {
    if (!this.svg) return '';
    const clone = this.svg.cloneNode(true) as SVGSVGElement;
    clone.querySelector('.pen')?.remove();
    clone.querySelector('defs')?.remove();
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
      }
      p.setAttribute('fill', 'none');
      p.setAttribute('stroke-linecap', 'round');
      p.setAttribute('stroke-linejoin', 'round');
    });
    clone.querySelectorAll('text').forEach((t) => {
      t.setAttribute('font-family', 'sans-serif');
      t.setAttribute('font-size', '12');
      t.setAttribute('font-weight', '600');
      t.setAttribute('fill', '#3c4a60');
    });
    return new XMLSerializer().serializeToString(clone);
  }

  dispose(): void {
    this.pause();
    this.svg?.remove();
    this.svg = null;
  }
}