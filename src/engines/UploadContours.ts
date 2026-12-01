import type { ViewGraphic } from '../core/exercise';
import { normalizeDirection, type RawSeg } from '../core/normalize2d';
import { VIEW_META, type LineType, type Point2, type Stroke2D } from '../core/types';

// Upload endpoints are already in mm. This is smaller than the solver's 0.5 mm
// signature grid; no length or axis is rounded to make a candidate fit.
const JOIN_MM = 0.12;
const EPS = 1e-8;
const distance = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y);
const cross = (a: Point2, b: Point2, p: Point2) =>
  (b.x - a.x) * (p.y - a.y) - (b.y - a.y) * (p.x - a.x);

function along(a: Point2, b: Point2, p: Point2) {
  return ((p.x - a.x) * (b.x - a.x) + (p.y - a.y) * (b.y - a.y)) / distance(a, b) ** 2;
}

function onSegment(a: Point2, b: Point2, p: Point2) {
  const t = along(a, b, p);
  return t >= 0 && t <= 1 && Math.abs(cross(a, b, p)) <= JOIN_MM * distance(a, b);
}

function insideOrOn(p: Point2, ring: Point2[]) {
  let inside = false;
  for (let i = 0; i < ring.length; i++) {
    const a = ring[i], b = ring[(i + 1) % ring.length];
    if (distance(a, p) <= JOIN_MM || onSegment(a, b, p)) return true;
    if ((a.y > p.y) !== (b.y > p.y) && p.x < (b.x - a.x) * (p.y - a.y) / (b.y - a.y) + a.x) inside = !inside;
  }
  return inside;
}

type Node = number;
type Graph = Map<Node, Set<Node>>;
type Correction = (point: Point2, reason: string) => never;

function connect(graph: Graph, a: Node, b: Node) {
  if (!graph.has(a)) graph.set(a, new Set());
  if (!graph.has(b)) graph.set(b, new Set());
  graph.get(a)!.add(b);
  graph.get(b)!.add(a);
}

function remove(graph: Graph, a: Node, b: Node) {
  graph.get(a)!.delete(b);
  graph.get(b)!.delete(a);
}

function outlineRings(graph: Graph, points: Point2[], correct: Correction): Node[][] {
  // Walk each directed half-edge with its face on the left. Only the unbounded
  // face in each connected component is clockwise. Chords/T junctions inside
  // a silhouette thus never split that silhouette into alternative answers.
  const ordered = new Map<Node, Node[]>();
  for (const [v, neighbors] of graph) {
    const p = points[v];
    const angle = (w: Node) => Math.atan2(points[w].y - p.y, points[w].x - p.x);
    ordered.set(v, [...neighbors].sort((a, b) => angle(a) - angle(b)));
  }
  const seen = new Set<string>();
  const result: Node[][] = [];
  for (const [start, links] of ordered) for (const next of links) {
    if (seen.has(start + ':' + next)) continue;
    const walk: Node[] = [];
    let a = start, b = next;
    do {
      seen.add(a + ':' + b);
      walk.push(a);
      const around = ordered.get(b)!;
      const prev = (around.indexOf(a) + around.length - 1) % around.length;
      a = b;
      b = around[prev];
    } while (a !== start || b !== next);
    let area = 0;
    const boundary = new Map<string, [Node, Node]>();
    for (let i = 0; i < walk.length; i++) {
      const v = walk[i], w = walk[(i + 1) % walk.length];
      area += cross(points[start], points[v], points[w]);
      // A dangling edge is walked in both directions and isn't a boundary.
      const key = Math.min(v, w) + ':' + Math.max(v, w);
      if (!boundary.delete(key)) boundary.set(key, [v, w]);
    }
    if (area >= -EPS) continue;
    const perimeter: Graph = new Map();
    for (const [v, w] of boundary.values()) connect(perimeter, v, w);
    for (const [v, neighbors] of perimeter) {
      if (neighbors.size !== 2) correct(points[v], '轮廓在此处分叉或相触');
    }
    for (const [v, neighbors] of perimeter) {
      if (!neighbors.size) continue;
      const ring: Node[] = [];
      let cur = v;
      do {
        ring.push(cur);
        const w = perimeter.get(cur)!.values().next().value!;
        remove(perimeter, cur, w);
        cur = w;
      } while (cur !== v);
      result.push(ring);
    }
  }
  return result;
}

function simplify(points: Point2[], closed: boolean) {
  // Remove a subdivision only when the point lies between its neighbors.
  const out = [...points];
  for (let i = closed ? 0 : 1; out.length > (closed ? 3 : 2) && i < out.length - (closed ? 0 : 1);) {
    const prev = out[(i + out.length - 1) % out.length], next = out[(i + 1) % out.length];
    if (onSegment(prev, next, out[i])) {
      out.splice(i, 1);
      if (i > 1) i--;
    } else i++;
  }
  return out;
}

function assembleType(raw: RawSeg[], type: LineType, correct: Correction) {
  const segs = normalizeDirection(raw.filter(s => s.type === type), EPS);
  const points: Point2[] = [];
  const vertex = (p: Point2) => {
    const n = points.findIndex(q => distance(p, q) <= JOIN_MM);
    if (n >= 0) return n;
    points.push(p);
    return points.length - 1;
  };
  // Stable representatives make endpoint fusion independent of pen direction
  // and order. Use measured positions, including for non-axis-aligned lines.
  segs.flatMap(s => [s.a, s.b]).sort((a, b) => a.x - b.x || a.y - b.y).forEach(vertex);
  const graph: Graph = new Map();
  for (const s of segs) {
    const first = vertex(s.a), last = vertex(s.b);
    if (first === last) correct(s.a, '线段短于可分辨的端点间距');
    const a = points[first], b = points[last];
    const nodes = points.map((p, i) => ({ p, i }))
      .filter(({ p, i }) => i === first || i === last || onSegment(a, b, p))
      .sort((u, v) => along(a, b, u.p) - along(a, b, v.p));
    for (let i = 1; i < nodes.length; i++) connect(graph, nodes[i - 1].i, nodes[i].i);
  }
  // Crossings without an endpoint cannot safely establish connectivity for a
  // scanned contour. Require a corrected junction instead of guessing a face.
  // Center marks often cross without a material vertex and don't take part
  // in the solver signature.
  const edges = type === 'center' ? [] : [...graph].flatMap(([a, ns]) => [...ns].filter(b => b > a).map(b => [a, b]));
  for (let i = 0; i < edges.length; i++) {
    const [a, b] = edges[i].map(n => points[n]);
    for (let j = i + 1; j < edges.length; j++) {
      const [c, d] = edges[j].map(n => points[n]);
      const u = cross(a, b, c), v = cross(a, b, d);
      if (u * v < -EPS && cross(c, d, a) * cross(c, d, b) < -EPS) {
        const t = u / (u - v);
        correct({ x: c.x + t * (d.x - c.x), y: c.y + t * (d.y - c.y) }, '同线型图线交叉，请确认交点并划分线段');
      }
    }
  }
  const lines: { closed: boolean; points: Point2[] }[] = [];
  for (;;) {
    const rings = outlineRings(graph, points, correct);
    if (!rings.length) break;
    for (const ring of rings) {
      lines.push({ closed: true, points: simplify(ring.map(n => points[n]), true) });
      ring.forEach((v, i) => remove(graph, v, ring[(i + 1) % ring.length]));
    }
  }
  // Remaining edges form open chains. At a T junction the collinear
  // continuation is determined; an unpaired branch needs manual correction.
  const pairs = new Map<Node, Map<Node, Node>>();
  for (const [v, neighbors] of graph) {
    const ns = [...neighbors], pair = new Map<Node, Node>();
    pairs.set(v, pair);
    for (let i = 0; i < ns.length; i++) for (let j = i + 1; j < ns.length; j++) {
      if (ns.length === 2 || onSegment(points[ns[i]], points[ns[j]], points[v])) {
        if (pair.has(ns[i]) || pair.has(ns[j])) correct(points[v], '无法区分相邻分支');
        pair.set(ns[i], ns[j]);
        pair.set(ns[j], ns[i]);
      }
    }
    if (ns.length >= 3 && ns.length - pair.size > 1) correct(points[v], '内部棱线分支需要人工校正');
  }
  for (const [v, neighbors] of graph) for (const w of [...neighbors]) {
    if (pairs.get(v)!.has(w) || !neighbors.has(w)) continue;
    const line = [points[v]];
    let prev = v, next: Node | undefined = w;
    while (next !== undefined && graph.get(prev)!.has(next)) {
      line.push(points[next]);
      remove(graph, prev, next);
      const onward: Node | undefined = pairs.get(next)!.get(prev);
      prev = next;
      next = onward;
    }
    lines.push({ closed: false, points: simplify(line, false) });
  }
  return lines;
}

/** Assemble confirmed upload segments in view-local millimeters without mutating the editor data. */
export function assembleUploadContours(graphic: ViewGraphic): ViewGraphic {
  const view = graphic.strokes[0]?.view;
  if (!view) throw new Error('缺少确认后的视图图线。');
  const correct: Correction = (p, reason) => {
    throw new Error(`${VIEW_META[view].title} (${p.x.toFixed(2)}, ${p.y.toFixed(2)}) mm：${reason}，请检查原图并校正。`);
  };
  const raw: RawSeg[] = [];
  for (const s of graphic.strokes) {
    if (s.points.some(p => !Number.isFinite(p.x) || !Number.isFinite(p.y))) {
      throw new Error(`${VIEW_META[view].title}含无效的毫米坐标，请检查标定比例。`);
    }
    const count = s.closed ? s.points.length : s.points.length - 1;
    for (let i = 0; i < count; i++) raw.push({ a: s.points[i], b: s.points[(i + 1) % s.points.length], type: s.type });
  }
  const strokes: Stroke2D[] = [];
  for (const type of ['visible', 'hidden', 'center'] as const) {
    for (const line of assembleType(raw, type, correct)) strokes.push({ ...line, type, view, id: strokes.length, label: VIEW_META[view].title });
  }
  const visible = strokes.filter(s => s.type === 'visible');
  const rings = visible.filter(s => s.closed);
  for (const s of visible.filter(s => !s.closed)) for (let i = 0; i < s.points.length; i++) {
    const p = s.points[i];
    if (!rings.some(r => insideOrOn(p, r.points))) correct(p, '可见外轮廓未闭合或存在外伸分支');
    if (i > 0) {
      const a = s.points[i - 1], mid = { x: (a.x + p.x) / 2, y: (a.y + p.y) / 2 };
      if (!rings.some(r => insideOrOn(mid, r.points))) correct(mid, '开放棱线伸出外轮廓');
    }
  }
  if (!rings.length) correct(raw[0]?.a ?? { x: 0, y: 0 }, '未找到闭合的可见外轮廓');
  return { ...graphic, strokes };
}
