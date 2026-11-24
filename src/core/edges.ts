/**
 * 特征边提取：折痕边（二面角 > 阈值）+ 轮廓边（相邻面相对视线一正一反）。
 * 将离散边链化为连续折线，供投影、可见性分段与逐笔动画使用。
 */
import type { Vec3, ViewId } from './types';
import type { SolidMesh } from './solid';

export interface Polyline3D {
  points: Vec3[];
  closed: boolean;
}

export const VIEW_DIRS: Record<ViewId, Vec3> = {
  front: [0, -1, 0],
  top: [0, 0, 1],
  left: [-1, 0, 0],
};

const CREASE_COS = Math.cos((25 * Math.PI) / 180);

interface EdgeRec {
  a: number;
  b: number;
  faces: number[];
}

function faceNormals(mesh: SolidMesh): Float32Array {
  const p = mesh.positions;
  const t = mesh.triangles;
  const n = new Float32Array(t.length); // 每三角形 3 分量
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    let nx = uy * vz - uz * vy;
    let ny = uz * vx - ux * vz;
    let nz = ux * vy - uy * vx;
    const len = Math.hypot(nx, ny, nz) || 1;
    n[i] = nx / len;
    n[i + 1] = ny / len;
    n[i + 2] = nz / len;
  }
  return n;
}

function edgeTable(mesh: SolidMesh): EdgeRec[] {
  const map = new Map<string, EdgeRec>();
  const t = mesh.triangles;
  for (let f = 0; f < t.length; f += 3) {
    const tri = [t[f], t[f + 1], t[f + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      let rec = map.get(key);
      if (!rec) {
        rec = { a: Math.min(a, b), b: Math.max(a, b), faces: [] };
        map.set(key, rec);
      }
      rec.faces.push(f / 3);
    }
  }
  return [...map.values()].sort((r1, r2) => r1.a - r2.a || r1.b - r2.b);
}

function dot3(n: Float32Array, f: number, d: Vec3): number {
  return n[f * 3] * d[0] + n[f * 3 + 1] * d[1] + n[f * 3 + 2] * d[2];
}

/** 选取某视图需要绘制的边：折痕边 ∪ 轮廓边 */
function selectEdges(mesh: SolidMesh, normals: Float32Array, edges: EdgeRec[], dir: Vec3): Set<number> {
  const selected = new Set<number>();
  const EPS = 1e-9;
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.faces.length === 1) {
      selected.add(i); // 开放边界（理论上封闭实体不存在）
      continue;
    }
    const n1 = e.faces[0];
    const n2 = e.faces[1];
    const d1 = dot3(normals, n1, dir);
    const d2 = dot3(normals, n2, dir);
    const silhouette = (d1 > EPS && d2 < -EPS) || (d1 < -EPS && d2 > EPS);
    let crease = false;
    if (e.faces.length === 2) {
      const cos =
        normals[n1 * 3] * normals[n2 * 3] +
        normals[n1 * 3 + 1] * normals[n2 * 3 + 1] +
        normals[n1 * 3 + 2] * normals[n2 * 3 + 2];
      crease = cos < CREASE_COS;
    } else {
      crease = true; // 非流形边，保守绘制
    }
    if (silhouette || crease) selected.add(i);
  }
  return selected;
}

/** 将选中的边链化为折线；在分叉点优先选择最平直的延续方向 */
function chain(mesh: SolidMesh, edges: EdgeRec[], selected: Set<number>): Polyline3D[] {
  const adj = new Map<number, number[]>();
  for (const i of selected) {
    const e = edges[i];
    if (!adj.has(e.a)) adj.set(e.a, []);
    if (!adj.has(e.b)) adj.set(e.b, []);
    adj.get(e.a)!.push(i);
    adj.get(e.b)!.push(i);
  }
  const unused = new Set(selected);
  const polylines: Polyline3D[] = [];
  const pt = (v: number): Vec3 => [
    mesh.positions[v * 3],
    mesh.positions[v * 3 + 1],
    mesh.positions[v * 3 + 2],
  ];

  const dirTo = (from: number, edgeIdx: number): { next: number; dx: number; dy: number; dz: number } => {
    const e = edges[edgeIdx];
    const next = e.a === from ? e.b : e.a;
    const f = pt(from);
    const t = pt(next);
    const dx = t[0] - f[0], dy = t[1] - f[1], dz = t[2] - f[2];
    const len = Math.hypot(dx, dy, dz) || 1;
    return { next, dx: dx / len, dy: dy / len, dz: dz / len };
  };

  const extend = (verts: number[], forward: boolean): boolean => {
    // 返回是否闭合
    for (;;) {
      const end = forward ? verts[verts.length - 1] : verts[0];
      const prev = forward ? verts[verts.length - 2] : verts[1];
      const pe = pt(prev);
      const ee = pt(end);
      let ix = ee[0] - pe[0], iy = ee[1] - pe[1], iz = ee[2] - pe[2];
      const il = Math.hypot(ix, iy, iz) || 1;
      ix /= il; iy /= il; iz /= il;
      const candidates = (adj.get(end) ?? []).filter((i) => unused.has(i));
      if (candidates.length === 0) return false;
      // 闭合检测
      const start = forward ? verts[0] : verts[verts.length - 1];
      if (verts.length >= 3) {
        const closeEdge = candidates.find((i) => {
          const e = edges[i];
          return (e.a === end && e.b === start) || (e.b === end && e.a === start);
        });
        if (closeEdge !== undefined) {
          unused.delete(closeEdge);
          return true;
        }
      }
      let best = candidates[0];
      let bestDot = -Infinity;
      for (const i of candidates) {
        const d = dirTo(end, i);
        const dot = d.dx * ix + d.dy * iy + d.dz * iz;
        if (dot > bestDot) {
          bestDot = dot;
          best = i;
        }
      }
      unused.delete(best);
      const { next } = dirTo(end, best);
      if (forward) verts.push(next);
      else verts.unshift(next);
    }
  };

  const sorted = [...selected].sort((a, b) => a - b);
  for (const seed of sorted) {
    if (!unused.has(seed)) continue;
    unused.delete(seed);
    const e = edges[seed];
    const verts = [e.a, e.b];
    const closedF = extend(verts, true);
    const closedB = closedF ? false : extend(verts, false);
    const closed = closedF || closedB;
    const points = verts.map(pt);
    if (points.length >= 2) polylines.push({ points, closed });
  }
  return polylines;
}

export interface ViewEdges {
  creases: Polyline3D[];
  outline: Polyline3D[];
}

const _normalsCache = new WeakMap<SolidMesh, Float32Array>();
const _edgesCache = new WeakMap<SolidMesh, EdgeRec[]>();

/** 提取某视图的全部特征折线（折痕 + 轮廓合并链化） */
export function extractViewPolylines(mesh: SolidMesh, view: ViewId): Polyline3D[] {
  let normals = _normalsCache.get(mesh);
  if (!normals) {
    normals = faceNormals(mesh);
    _normalsCache.set(mesh, normals);
  }
  let edges = _edgesCache.get(mesh);
  if (!edges) {
    edges = edgeTable(mesh);
    _edgesCache.set(mesh, edges);
  }
  const selected = selectEdges(mesh, normals, edges, VIEW_DIRS[view]);
  return chain(mesh, edges, selected);
}

/** 仅折痕边（用于 3D 棱线叠加显示） */
export function extractCreasePolylines(mesh: SolidMesh): Polyline3D[] {
  let normals = _normalsCache.get(mesh);
  if (!normals) {
    normals = faceNormals(mesh);
    _normalsCache.set(mesh, normals);
  }
  let edges = _edgesCache.get(mesh);
  if (!edges) {
    edges = edgeTable(mesh);
    _edgesCache.set(mesh, edges);
  }
  const selected = new Set<number>();
  for (let i = 0; i < edges.length; i++) {
    const e = edges[i];
    if (e.faces.length !== 2) {
      selected.add(i);
      continue;
    }
    const n1 = e.faces[0] * 3;
    const n2 = e.faces[1] * 3;
    const cos = normals[n1] * normals[n2] + normals[n1 + 1] * normals[n2 + 1] + normals[n1 + 2] * normals[n2 + 2];
    if (cos < CREASE_COS) selected.add(i);
  }
  return chain(mesh, edges, selected);
}