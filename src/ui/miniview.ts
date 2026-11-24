/**
 * 单视图 SVG 渲染：练习模式的已知视图与候选答案共用。
 * 图线来自统一几何内核的 ViewGraphic，GB 线型，非缩放描边。
 */
import type { ViewGraphic } from '../core/exercise';
import type { Point2, Stroke2D } from '../core/types';

const NS = 'http://www.w3.org/2000/svg';
const DASH: Record<Stroke2D['type'], string | null> = {
  visible: null,
  hidden: '4 2.5',
  center: '9 2.5 2 2.5',
};

export function pathD(pts: Point2[], closed: boolean): string {
  if (!pts.length) return '';
  let d = `M ${pts[0].x.toFixed(2)} ${pts[0].y.toFixed(2)}`;
  for (let i = 1; i < pts.length; i++) d += ` L ${pts[i].x.toFixed(2)} ${pts[i].y.toFixed(2)}`;
  if (closed) d += ' Z';
  return d;
}

export function renderViewSVG(g: ViewGraphic, pad = 7): SVGSVGElement {
  const W = g.w + pad * 2;
  const H = g.h + pad * 2;
  const svg = document.createElementNS(NS, 'svg');
  svg.setAttribute('viewBox', `0 0 ${W} ${H}`);
  svg.setAttribute('class', 'mini-view');
  svg.setAttribute('preserveAspectRatio', 'xMidYMid meet');
  const bg = document.createElementNS(NS, 'rect');
  bg.setAttribute('x', '0');
  bg.setAttribute('y', '0');
  bg.setAttribute('width', String(W));
  bg.setAttribute('height', String(H));
  bg.setAttribute('fill', '#ffffff');
  svg.appendChild(bg);
  for (const s of g.strokes) {
    const p = document.createElementNS(NS, 'path');
    const pts = s.points.map((q) => ({ x: q.x + pad, y: q.y + pad }));
    p.setAttribute('d', pathD(pts, s.closed));
    p.setAttribute('class', `lt-${s.type}`);
    p.setAttribute('fill', 'none');
    p.setAttribute('vector-effect', 'non-scaling-stroke');
    if (DASH[s.type]) p.setAttribute('stroke-dasharray', DASH[s.type]!);
    svg.appendChild(p);
  }
  return svg;
}