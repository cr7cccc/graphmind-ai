/**
 * 三视图装配（第一角投影 GB）：
 *   主视图 (x, z) 左上；俯视图 (x, y) 在主视图正下方（长对正）；
 *   左视图 (-y, z) 在主视图正右方（高平齐）；俯视图高 = 左视图宽（宽相等）。
 * 布局偏移与投影连线（含 45° 辅助线）全部由同一坐标映射推导。
 */
import type { Drawing2D, GuideLine, Point2, Stroke2D, Vec3, ViewId, ViewLayout } from './types';
import { VIEW_META, VIEW_ORDER } from './types';
import type { SolidMesh } from './solid';
import { extractViewPolylines, VIEW_DIRS, type Polyline3D } from './edges';
import { classifyViewPolylines } from './project';
import { centerFeatures } from './centerlines';

type Mapper = (p: Vec3) => Point2;

function mappers(mesh: SolidMesh): Record<ViewId, Mapper> {
  const { min, max } = mesh.bbox;
  return {
    front: (p) => ({ x: p[0] - min[0], y: max[2] - p[2] }),
    top: (p) => ({ x: p[0] - min[0], y: max[1] - p[1] }),
    left: (p) => ({ x: max[1] - p[1], y: max[2] - p[2] }),
  };
}

function mapPolyline(pl: Polyline3D, map: Mapper): { points: Point2[]; closed: boolean } {
  return { points: pl.points.map(map), closed: pl.closed };
}

function dist2(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

function pointSegDist(p: Point2, a: Point2, b: Point2): number {
  const abx = b.x - a.x;
  const aby = b.y - a.y;
  const len2 = abx * abx + aby * aby;
  if (len2 === 0) return dist2(p, a);
  let t = ((p.x - a.x) * abx + (p.y - a.y) * aby) / len2;
  t = Math.max(0, Math.min(1, t));
  return Math.hypot(p.x - (a.x + abx * t), p.y - (a.y + aby * t));
}

function polylineSignature(pts: Point2[], closed: boolean): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  let cx = 0, cy = 0, len = 0;
  const n = pts.length;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < n; i++) {
    const p = pts[i];
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    cx += p.x; cy += p.y;
  }
  for (let i = 0; i < segCount; i++) len += dist2(pts[i], pts[(i + 1) % n]);
  const r = (v: number) => Math.round(v * 100) / 100;
  return `${r(minX)}_${r(minY)}_${r(maxX)}_${r(maxY)}_${r(cx / n)}_${r(cy / n)}_${r(len)}_${closed ? 1 : 0}`;
}

/** 重采样折线（2D）用于重叠检测 */
function resample2D(pts: Point2[], closed: boolean, spacing: number): Point2[] {
  const out: Point2[] = [];
  const n = pts.length;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = pts[i];
    const b = pts[(i + 1) % n];
    out.push(a);
    const len = dist2(a, b);
    const k = Math.max(0, Math.ceil(len / spacing) - 1);
    for (let j = 1; j <= k; j++) {
      const t = j / (k + 1);
      out.push({ x: a.x + (b.x - a.x) * t, y: a.y + (b.y - a.y) * t });
    }
  }
  if (!closed) out.push(pts[n - 1]);
  return out;
}

function liesOnVisible(pts: Point2[], closed: boolean, visible: { points: Point2[]; closed: boolean }[], tol: number, spacing: number): boolean {
  const samples = resample2D(pts, closed, spacing);
  for (const s of samples) {
    let on = false;
    for (const v of visible) {
      const m = v.points.length;
      const segCount = v.closed ? m : m - 1;
      for (let i = 0; i < segCount; i++) {
        if (pointSegDist(s, v.points[i], v.points[(i + 1) % m]) <= tol) {
          on = true;
          break;
        }
      }
      if (on) break;
    }
    if (!on) return false;
  }
  return true;
}

/** 采样点是否与可见轮廓“共线重合”（距离近且切线平行），用于修剪隐藏线重合段 */
function overlapFlags(
  samples: Point2[],
  closed: boolean,
  visible: { points: Point2[]; closed: boolean }[],
  tol: number,
): boolean[] {
  const n = samples.length;
  const flags = new Array<boolean>(n).fill(false);
  for (let i = 0; i < n; i++) {
    const prev = samples[(i - 1 + n) % n];
    const next = samples[(i + 1) % n];
    let tx = next.x - prev.x;
    let ty = next.y - prev.y;
    const tl = Math.hypot(tx, ty) || 1;
    tx /= tl;
    ty /= tl;
    for (const v of visible) {
      const m = v.points.length;
      const segCount = v.closed ? m : m - 1;
      for (let j = 0; j < segCount; j++) {
        const a = v.points[j];
        const b = v.points[(j + 1) % m];
        if (pointSegDist(samples[i], a, b) > tol) continue;
        let sx = b.x - a.x;
        let sy = b.y - a.y;
        const sl = Math.hypot(sx, sy) || 1;
        sx /= sl;
        sy /= sl;
        if (Math.abs(tx * sy - ty * sx) < 0.25) {
          flags[i] = true;
          break;
        }
      }
      if (flags[i]) break;
    }
  }
  return flags;
}

/** 按重合标记切分隐藏折线，保留非重合段（角点接触不修剪） */
function trimHidden(
  pts: Point2[],
  closed: boolean,
  visible: { points: Point2[]; closed: boolean }[],
  tol: number,
  spacing: number,
): { points: Point2[]; closed: boolean }[] {
  const samples = resample2D(pts, closed, spacing);
  const flags = overlapFlags(samples, closed, visible, tol);
  const m = samples.length;
  const keep = flags.map((f) => !f);
  const segCount = closed ? m : m - 1;
  const segKeep: boolean[] = [];
  for (let i = 0; i < segCount; i++) segKeep.push(keep[i] && keep[(i + 1) % m]);
  if (segKeep.every((k) => k)) return [{ points: pts, closed }];
  if (segKeep.every((k) => !k)) return [];

  const runs: { start: number; len: number }[] = [];
  if (closed) {
    let sw = 0;
    for (let k = 0; k < segCount; k++) {
      if (segKeep[k] !== segKeep[(k + 1) % segCount]) {
        sw = (k + 1) % segCount;
        break;
      }
    }
    let i = sw;
    let covered = 0;
    while (covered < segCount) {
      if (segKeep[i % segCount]) {
        let len = 0;
        while (len < segCount - covered && segKeep[(i + len) % segCount]) len++;
        runs.push({ start: i, len });
        covered += len;
        i += len;
      } else {
        covered++;
        i++;
      }
    }
  } else {
    let i = 0;
    while (i < segCount) {
      if (segKeep[i]) {
        let len = 0;
        while (i + len < segCount && segKeep[i + len]) len++;
        runs.push({ start: i, len });
        i += len;
      } else i++;
    }
  }
  const out: { points: Point2[]; closed: boolean }[] = [];
  for (const run of runs) {
    const piece: Point2[] = [];
    for (let k = 0; k <= run.len; k++) piece.push(samples[(run.start + k) % m]);
    if (piece.length >= 2) out.push({ points: simplify2D(piece, tol), closed: false });
  }
  return out;
}

/** 2D 共线简化 */
function simplify2D(pts: Point2[], tol: number): Point2[] {
  if (pts.length <= 2) return pts;
  const out: Point2[] = [pts[0]];
  for (let i = 1; i < pts.length - 1; i++) {
    const a = out[out.length - 1];
    const b = pts[i];
    const c = pts[i + 1];
    const ax = c.x - a.x, ay = c.y - a.y;
    const bx = b.x - a.x, by = b.y - a.y;
    const base = Math.hypot(ax, ay) || 1;
    if (Math.abs(ax * by - ay * bx) / base > tol) out.push(b);
  }
  out.push(pts[pts.length - 1]);
  return out;
}

const TYPE_LABEL: Record<Stroke2D['type'], string> = {
  visible: '可见轮廓线（粗实线）',
  hidden: '不可见轮廓线（虚线）',
  center: '中心线（细点画线）',
};

export function buildDrawing(mesh: SolidMesh): Drawing2D {
  const { min, max } = mesh.bbox;
  const X = max[0] - min[0];
  const Y = max[1] - min[1];
  const Z = max[2] - min[2];
  const maxDim = Math.max(X, Y, Z, 1);
  const gap = Math.min(40, Math.max(14, maxDim * 0.3));
  const padL = 12, padT = 16, padR = 12, padB = 22;
  const maps = mappers(mesh);

  const offsets: Record<ViewId, Point2> = {
    front: { x: padL, y: padT },
    top: { x: padL, y: padT + Z + gap },
    left: { x: padL + X + gap, y: padT },
  };

  const strokes: Stroke2D[] = [];
  let nextId = 0;
  let edgeCount = 0;
  const tol = mesh.scale * 1e-3;
  const spacing = mesh.scale * 0.02;

  const addStroke = (
    view: ViewId,
    type: Stroke2D['type'],
    pts: Point2[],
    closed: boolean,
    source3D?: Vec3[],
  ) => {
    const off = offsets[view];
    const moved = pts.map((p) => ({ x: p.x + off.x, y: p.y + off.y }));
    strokes.push({
      id: nextId++,
      view,
      type,
      points: moved,
      closed,
      source3D,
      label: `${VIEW_META[view].title} · ${TYPE_LABEL[type]}`,
    });
  };

  for (const view of VIEW_ORDER) {
    const polylines = extractViewPolylines(mesh, view);
    for (const pl of polylines) edgeCount += pl.closed ? pl.points.length : pl.points.length - 1;
    const { visible, hidden } = classifyViewPolylines(mesh, polylines, view);
    const map = maps[view];

    const vis2D = visible.map((pl) => mapPolyline(pl, map));
    const hid2D = hidden.map((pl) => mapPolyline(pl, map));

    // 去重（如通孔上下口投影重合）
    const seen = new Set<string>();
    const visDedup: typeof vis2D = [];
    for (let i = 0; i < vis2D.length; i++) {
      const sig = polylineSignature(vis2D[i].points, vis2D[i].closed);
      if (seen.has(sig)) continue;
      seen.add(sig);
      visDedup.push(vis2D[i]);
      addStroke(view, 'visible', vis2D[i].points, vis2D[i].closed, visible[i].points);
    }
    const hidSeen = new Set<string>();
    for (let i = 0; i < hid2D.length; i++) {
      // 修剪与可见轮廓共线重合的子段（GB 可见优先），保留角点接触
      const pieces = trimHidden(hid2D[i].points, hid2D[i].closed, visDedup, tol, spacing);
      for (const piece of pieces) {
        const sig = polylineSignature(piece.points, piece.closed);
        if (hidSeen.has(sig)) continue;
        hidSeen.add(sig);
        addStroke(view, 'hidden', piece.points, piece.closed, hidden[i].points);
      }
    }
  }

  // 中心线：来自图元元数据
  const features = centerFeatures(mesh.operations);
  const centerSeen = new Set<string>();
  for (const view of VIEW_ORDER) {
    const map = maps[view];
    const dir = VIEW_DIRS[view];
    for (const f of features) {
      const parallel =
        f.kind === 'sphere' ||
        (f.axis && Math.abs(f.axis[0] * dir[0] + f.axis[1] * dir[1] + f.axis[2] * dir[2]) > 0.99);
      if (parallel) {
        const c = map(f.center);
        const arm = f.radius * 1.22;
        const arms: [Point2, Point2][] = [
          [{ x: c.x - arm, y: c.y }, { x: c.x + arm, y: c.y }],
          [{ x: c.x, y: c.y - arm }, { x: c.x, y: c.y + arm }],
        ];
        for (const [a, b] of arms) {
          const sig = `c_${view}_${Math.round(a.x * 50)}_${Math.round(a.y * 50)}_${Math.round(b.x * 50)}_${Math.round(b.y * 50)}`;
          if (centerSeen.has(sig)) continue;
          centerSeen.add(sig);
          addStroke(view, 'center', [a, b], false, [f.center]);
        }
      } else if (f.a && f.b) {
        const a = map(f.a);
        const b = map(f.b);
        const len = dist2(a, b);
        if (len < 1e-6) continue;
        const ux = (b.x - a.x) / len;
        const uy = (b.y - a.y) / len;
        const ext = Math.max(2, len * 0.1);
        const p = { x: a.x - ux * ext, y: a.y - uy * ext };
        const q = { x: b.x + ux * ext, y: b.y + uy * ext };
        const sig = `c_${view}_${Math.round(p.x * 50)}_${Math.round(p.y * 50)}_${Math.round(q.x * 50)}_${Math.round(q.y * 50)}`;
        if (centerSeen.has(sig)) continue;
        centerSeen.add(sig);
        addStroke(view, 'center', [p, q], false, [f.a, f.b]);
      }
    }
  }

  // 投影连线 + 45° 辅助线（宽相等传递）
  const guides: GuideLine[] = [];
  const fx = padL, fy = padT;
  const tx = padL, ty = padT + Z + gap;
  const lx = padL + X + gap, ly = padT;
  guides.push({ kind: 'align', points: [{ x: fx, y: fy + Z }, { x: tx, y: ty }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy + Z }, { x: tx + X, y: ty }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy }, { x: lx, y: ly }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy + Z }, { x: lx, y: ly + Z }] });
  const miterExt = Y + 6;
  guides.push({
    kind: 'miter',
    points: [{ x: lx, y: ty }, { x: lx + miterExt, y: ty + miterExt }],
  });
  for (const d of [0, Y]) {
    guides.push({
      kind: 'transfer',
      points: [{ x: fx + X, y: ty + d }, { x: lx + d, y: ty + d }],
    });
    guides.push({
      kind: 'transfer',
      points: [{ x: lx + d, y: ty + d }, { x: lx + d, y: ly + Z }],
    });
  }

  const views: Record<ViewId, ViewLayout> = {
    front: { id: 'front', x: fx, y: fy, w: X, h: Z, ...VIEW_META.front },
    top: { id: 'top', x: tx, y: ty, w: X, h: Y, ...VIEW_META.top },
    left: { id: 'left', x: lx, y: ly, w: Y, h: Z, ...VIEW_META.left },
  };

  // 逐笔顺序：先中心线 → 可见轮廓（先主后俯左，先长后短）→ 虚线
  const lenOf = (s: Stroke2D) => {
    let len = 0;
    const n = s.points.length;
    const segCount = s.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) len += dist2(s.points[i], s.points[(i + 1) % n]);
    return len;
  };
  const order: number[] = [];
  const byType = (t: Stroke2D['type']) =>
    strokes
      .filter((s) => s.type === t)
      .sort((a, b) => VIEW_ORDER.indexOf(a.view) - VIEW_ORDER.indexOf(b.view) || lenOf(b) - lenOf(a))
      .map((s) => s.id);
  order.push(...byType('center'), ...byType('visible'), ...byType('hidden'));

  return {
    strokes,
    order,
    guides,
    views,
    width: padL + X + gap + Y + padR,
    height: padT + Z + gap + Y + padB,
    stats: {
      triangles: mesh.triangles.length / 3,
      edges: edgeCount,
      visibleStrokes: strokes.filter((s) => s.type === 'visible').length,
      hiddenStrokes: strokes.filter((s) => s.type === 'hidden').length,
      centerStrokes: strokes.filter((s) => s.type === 'center').length,
    },
  };
}