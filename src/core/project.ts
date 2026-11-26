/**
 * 正交投影 + 可见性分段。
 * 对每条特征折线采样，用 BVH 射线判定可见/隐藏，切分为粗实线段与虚线段，
 * 再做共线简化与微小段清理。所有输出仍携带 3D 源点，保证 2D/3D 同源。
 */
import type { Vec3, ViewId } from './types';
import { isPointVisible, type SolidMesh } from './solid';
import { VIEW_DIRS, type Polyline3D } from './edges';

export interface ClassifiedPolylines {
  visible: Polyline3D[];
  hidden: Polyline3D[];
}

function samplePolyline(pl: Polyline3D, maxLen: number): Vec3[] {
  const pts: Vec3[] = [];
  const n = pl.points.length;
  const segCount = pl.closed ? n : n - 1;
  for (let s = 0; s < segCount; s++) {
    const a = pl.points[s];
    const b = pl.points[(s + 1) % n];
    pts.push(a);
    const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
    const interior = Math.max(0, Math.ceil(len / maxLen) - 1);
    for (let k = 1; k <= interior; k++) {
      const t = k / (interior + 1);
      pts.push([a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t]);
    }
  }
  if (!pl.closed) pts.push(pl.points[n - 1]);
  return pts;
}

/** 共线简化：移除偏离相邻弦线小于 tol 的点 */
function simplify(points: Vec3[], tol: number, closed: boolean): Vec3[] {
  const n = points.length;
  if (n <= 2) return points.slice();
  const keep = new Array<boolean>(n).fill(true);
  const start = closed ? 0 : 1;
  const end = closed ? n : n - 1;
  for (let i = start; i < end; i++) {
    const prev = points[(i - 1 + n) % n];
    const cur = points[i];
    const next = points[(i + 1) % n];
    const ax = next[0] - prev[0], ay = next[1] - prev[1], az = next[2] - prev[2];
    const bx = cur[0] - prev[0], by = cur[1] - prev[1], bz = cur[2] - prev[2];
    const cx = ay * bz - az * by, cy = az * bx - ax * bz, cz = ax * by - ay * bx;
    const area = Math.hypot(cx, cy, cz);
    const base = Math.hypot(ax, ay, az) || 1;
    if (area / base <= tol) keep[i] = false;
  }
  const out = points.filter((_, i) => keep[i]);
  if (closed && out.length < 3) return points.slice();
  if (!closed && out.length < 2) return [points[0], points[n - 1]];
  return out;
}

function polylineLength(points: Vec3[], closed: boolean): number {
  let len = 0;
  const n = points.length;
  const segCount = closed ? n : n - 1;
  for (let i = 0; i < segCount; i++) {
    const a = points[i];
    const b = points[(i + 1) % n];
    len += Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
  }
  return len;
}

/**
 * 采样步长（阶段13 复审第 3 项）：不再只用包围盒对角线的固定比例。
 * 长边上被小特征切断的可见性区间，步长必须小于一半的最小特征长度，否则
 * 遮挡边界会被“两端点同类”判定吞掉。这里用该视图所有特征折线的最短边长作为
 * 最小特征尺度代理量，并以下限保底，避免极端模型导致采样爆炸。
 */
export function samplingStep(mesh: SolidMesh, polylines: Polyline3D[]): number {
  const coarse = mesh.scale * 0.02;
  let minEdge = Infinity;
  for (const pl of polylines) {
    const n = pl.points.length;
    const segCount = pl.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) {
      const a = pl.points[i];
      const b = pl.points[(i + 1) % n];
      const len = Math.hypot(b[0] - a[0], b[1] - a[1], b[2] - a[2]);
      if (len > 1e-9 && len < minEdge) minEdge = len;
    }
  }
  const fine = isFinite(minEdge) ? minEdge * 0.5 : coarse;
  return Math.min(coarse, Math.max(mesh.scale * 0.004, fine));
}

export function classifyPolyline(mesh: SolidMesh, pl: Polyline3D, view: ViewId, step?: number): ClassifiedPolylines {
  const dir = VIEW_DIRS[view];
  const samples = samplePolyline(pl, step ?? mesh.scale * 0.02);
  const flags = samples.map((p) => isPointVisible(mesh, p, dir));
  const m = samples.length;
  const segCount = pl.closed ? m : m - 1;
  const segVis: boolean[] = [];
  for (let i = 0; i < segCount; i++) {
    segVis.push(flags[i] && flags[(i + 1) % m]);
  }

  const visible: Polyline3D[] = [];
  const hidden: Polyline3D[] = [];
  const tol = mesh.scale * 2e-4;
  const minLen = mesh.scale * 2e-3;

  const emit = (pts: Vec3[], vis: boolean, closed: boolean) => {
    if (pts.length < 2) return;
    const simplified = simplify(pts, tol, closed);
    if (simplified.length < 2) return;
    if (polylineLength(simplified, closed) < minLen) return;
    (vis ? visible : hidden).push({ points: simplified, closed });
  };

  const allSame = segVis.every((v) => v === segVis[0]);
  if (allSame) {
    emit(pl.points, segVis[0] ?? true, pl.closed);
    return { visible, hidden };
  }

  // 切分连续同类段（闭合折线按环形处理）
  const runs: { start: number; len: number; vis: boolean }[] = [];
  let i = 0;
  if (pl.closed) {
    // 找一个切换点作为起点，保证段不被环形边界切断
    let switchIdx = 0;
    for (let k = 0; k < segCount; k++) {
      if (segVis[k] !== segVis[(k + 1) % segCount]) {
        switchIdx = (k + 1) % segCount;
        break;
      }
    }
    i = switchIdx;
    let covered = 0;
    while (covered < segCount) {
      const vis = segVis[i % segCount];
      let len = 0;
      while (len < segCount - covered && segVis[(i + len) % segCount] === vis) len++;
      runs.push({ start: i, len, vis });
      covered += len;
      i += len;
    }
  } else {
    while (i < segCount) {
      const vis = segVis[i];
      let len = 0;
      while (i + len < segCount && segVis[i + len] === vis) len++;
      runs.push({ start: i, len, vis });
      i += len;
    }
  }

  for (const run of runs) {
    const pts: Vec3[] = [];
    for (let k = 0; k <= run.len; k++) {
      pts.push(samples[(run.start + k) % m]);
    }
    emit(pts, run.vis, false);
  }
  return { visible, hidden };
}

export function classifyViewPolylines(mesh: SolidMesh, polylines: Polyline3D[], view: ViewId): ClassifiedPolylines {
  const visible: Polyline3D[] = [];
  const hidden: Polyline3D[] = [];
  for (const pl of polylines) {
    const r = classifyPolyline(mesh, pl, view);
    visible.push(...r.visible);
    hidden.push(...r.hidden);
  }
  return { visible, hidden };
}