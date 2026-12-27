import type { ViewGraphic } from '../core/exercise';
import { normalizeDirection, type RawSeg } from '../core/normalize2d';
import type { Point2 } from '../core/types';

export type ComparisonKind = 'shared' | 'a' | 'b' | 'changed';
type Ink = 'visible' | 'hidden';
export interface ComparisonSegment {
  kind: ComparisonKind;
  from: Point2;
  to: Point2;
  aType?: Ink;
  bType?: Ink;
}

// 只消除毫米坐标浮点尾差。与判题、重投影验证容差相互独立。
const EPS = 1e-6;
type Side = 'a' | 'b';
interface Boundary {
  at: number;
  point: Point2;
  side: Side;
  type: Ink;
  delta: 1 | -1;
}
interface Support {
  origin: Point2;
  dx: number;
  dy: number;
  events: Boundary[];
}

function edgesOf(view: ViewGraphic) {
  // extractView 的原点包含中心线外伸，仅扣掉这种留白。保留实体的毫米尺度。
  const ink = { x: Infinity, y: Infinity };
  const center = { x: Infinity, y: Infinity };
  for (const stroke of view.strokes) {
    const min = stroke.type === 'center' ? center : ink;
    for (const p of stroke.points) {
      min.x = Math.min(min.x, p.x);
      min.y = Math.min(min.y, p.y);
    }
  }
  const left = center.x < ink.x ? ink.x - center.x : 0;
  const top = center.y < ink.y ? ink.y - center.y : 0;
  const edges: RawSeg[] = [];
  for (const { points, type, closed } of view.strokes) {
    if (type === 'center' || points.length < 2) continue;
    const local = points.map(p => ({ x: p.x - left, y: p.y - top }));
    for (let i = 1; i < local.length; i++) edges.push({ a: local[i - 1], b: local[i], type });
    if (closed) edges.push({ a: local[local.length - 1], b: local[0], type });
  }
  return normalizeDirection(edges, EPS);
}

const distance = (l: Support, p: Point2) =>
  Math.abs((p.x - l.origin.x) * l.dy - (p.y - l.origin.y) * l.dx);

function addView(lines: Support[], view: ViewGraphic, side: Side) {
  for (const { a, b, type, len } of edgesOf(view)) {
    if (type === 'center' || !Number.isFinite(len)) continue;
    const dx = (b.x - a.x) / len;
    const dy = (b.y - a.y) / len;
    let line = lines.find(l => Math.abs(l.dx * dy - l.dy * dx) < EPS
      && distance(l, a) < EPS && distance(l, b) < EPS);
    if (!line) {
      line = { origin: a, dx, dy, events: [] };
      lines.push(line);
    }
    const { origin, events } = line;
    const at = (a.x - origin.x) * line.dx + (a.y - origin.y) * line.dy;
    const end = (b.x - origin.x) * line.dx + (b.y - origin.y) * line.dy;
    events.push({ at, point: a, side, type, delta: at < end ? 1 : -1 },
      { at: end, point: b, side, type, delta: at < end ? -1 : 1 });
  }
}

function inkType(count: Record<Ink, number>): Ink | undefined {
  return count.visible > 0 ? 'visible' : count.hidden > 0 ? 'hidden' : undefined;
}

// 沿每条共线直线扫描端点，在两端点间统计各方的覆盖。接触于一点不构成共线区间。
function sweep({ events }: Support): ComparisonSegment[] {
  events.sort((a, b) => a.at - b.at);
  const count = { a: { visible: 0, hidden: 0 }, b: { visible: 0, hidden: 0 } };
  const parts: ComparisonSegment[] = [];
  let previous: ComparisonSegment | undefined;
  for (let i = 0; i < events.length;) {
    const start = events[i];
    while (i < events.length && events[i].at - start.at < EPS) {
      const event = events[i++];
      count[event.side][event.type] += event.delta;
    }
    if (i === events.length) break;
    const aType = inkType(count.a);
    const bType = inkType(count.b);
    if (!aType && !bType) {
      previous = undefined;
      continue;
    }
    const to = events[i].point;
    if (previous && previous.aType === aType && previous.bType === bType) {
      previous.to = to;
      continue;
    }
    const kind = !aType ? 'b' : !bType ? 'a' : aType === bType ? 'shared' : 'changed';
    previous = { kind, from: start.point, to, aType, bType };
    parts.push(previous);
  }
  return parts;
}

/** 在共用的局部毫米坐标中比较两个缺失视图，忽略中心线，不改变缓存的原始投影。 */
export function compareViews(a: ViewGraphic, b: ViewGraphic): ComparisonSegment[] {
  const lines: Support[] = [];
  addView(lines, a, 'a');
  addView(lines, b, 'b');
  return lines.flatMap(sweep);
}
