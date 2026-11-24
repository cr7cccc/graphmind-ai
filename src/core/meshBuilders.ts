/**
 * 共形解析网格构建器（水密、共享顶点）。
 * 相比 tessellated CSG，解析构建保证边界离散一致，特征边提取与可见性判定数学正确。
 * 输出三角 soup，边界坐标精确一致，由 solid.ts 焊接 + 定向。
 */
import { BufferAttribute, BufferGeometry } from 'three';
import earcut from 'earcut';
import type { Axis, Profile2D } from './types';

type V2 = [number, number];
type V3 = [number, number, number];

const SEG = 96;

function signedArea(loop: V2[]): number {
  let a = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x1, y1] = loop[i];
    const [x2, y2] = loop[(i + 1) % loop.length];
    a += x1 * y2 - x2 * y1;
  }
  return a / 2;
}

function ensureWinding(loop: V2[], ccw: boolean): V2[] {
  const area = signedArea(loop);
  if ((ccw && area < 0) || (!ccw && area > 0)) return [...loop].reverse();
  return loop;
}

class Soup {
  pos: number[] = [];
  tri(a: V3, b: V3, c: V3): void {
    this.pos.push(...a, ...b, ...c);
  }
  quad(a: V3, b: V3, c: V3, d: V3): void {
    this.tri(a, b, c);
    this.tri(a, c, d);
  }
  geometry(): BufferGeometry {
    const g = new BufferGeometry();
    g.setAttribute('position', new BufferAttribute(new Float32Array(this.pos), 3));
    return g;
  }
}

function mapAxis(u: number, v: number, w: number, axis: Axis): V3 {
  if (axis === 'y') return [u, w, v];
  if (axis === 'x') return [w, u, v];
  return [u, v, w];
}

/** 共形挤出体：轮廓（含孔）沿轴挤出。耳切三角化端盖 + 结构化壁面，边界顶点共享。 */
export function extrudeGeometry(profile: Profile2D, axis: Axis, from: number, to: number): BufferGeometry {
  const outer = ensureWinding(profile.outer, true);
  const holes = profile.holes.map((h) => ensureWinding(h, false));
  const loops = [outer, ...holes];
  const verts2D: V2[] = [];
  const holeIndices: number[] = [];
  for (let li = 0; li < loops.length; li++) {
    if (li > 0) holeIndices.push(verts2D.length);
    verts2D.push(...loops[li]);
  }
  const flat: number[] = [];
  for (const [x, y] of verts2D) flat.push(x, y);
  const capTris = earcut(flat, holeIndices.length ? holeIndices : undefined, 2);

  const P = (i: number, w: number): V3 => mapAxis(verts2D[i][0], verts2D[i][1], w, axis);
  const soup = new Soup();
  for (let t = 0; t < capTris.length; t += 3) {
    const a = capTris[t], b = capTris[t + 1], c = capTris[t + 2];
    soup.tri(P(a, to), P(b, to), P(c, to)); // 顶盖
    soup.tri(P(c, from), P(b, from), P(a, from)); // 底盖
  }
  // 壁面（外环与孔环统一公式；定向由 solid.ts 统一处理）
  let base = 0;
  for (const loop of loops) {
    const n = loop.length;
    for (let i = 0; i < n; i++) {
      const j = (i + 1) % n;
      const bi = base + i, bj = base + j;
      soup.quad(P(bi, from), P(bj, from), P(bj, to), P(bi, to));
    }
    base += n;
  }
  return soup.geometry();
}

interface LoopPt {
  ang: number;
  x: number;
  y: number;
}

/** 开槽圆柱（轴线 Z，顶部矩形通槽沿 Y）：共形构建，槽壁交点精确插入圆环。 */
export function slottedCylinderGeometry(r: number, h: number, w: number, d: number): BufferGeometry {
  const hw = w / 2;
  const a = Math.sqrt(Math.max(1e-9, r * r - hw * hw));
  const alpha = Math.atan2(a, hw);
  const zTop = h;
  const zSlot = h - d;

  //  augmented 圆环：96 边形 + 4 个槽壁交点，按角度排序去重
  const raw: LoopPt[] = [];
  for (let k = 0; k < SEG; k++) {
    const ang = (k * 2 * Math.PI) / SEG;
    raw.push({ ang, x: r * Math.cos(ang), y: r * Math.sin(ang) });
  }
  const slotPts: LoopPt[] = [
    { ang: alpha, x: hw, y: a },
    { ang: Math.PI - alpha, x: -hw, y: a },
    { ang: Math.PI + alpha, x: -hw, y: -a },
    { ang: 2 * Math.PI - alpha, x: hw, y: -a },
  ];
  raw.push(...slotPts);
  raw.sort((p, q) => p.ang - q.ang);
  const loop: LoopPt[] = [];
  for (const p of raw) {
    const last = loop[loop.length - 1];
    if (last && Math.abs(last.ang - p.ang) < 1e-7) {
      // 用精确槽点替换近似多边形点
      if (slotPts.includes(p)) loop[loop.length - 1] = p;
      continue;
    }
    loop.push(p);
  }
  const idxOf = (x: number, y: number) => loop.findIndex((p) => Math.abs(p.x - x) < 1e-9 && Math.abs(p.y - y) < 1e-9);
  const iRa = idxOf(hw, a);
  const iLa = idxOf(-hw, a);
  const iLb = idxOf(-hw, -a);
  const iRb = idxOf(hw, -a);
  const range = (i0: number, i1: number): LoopPt[] => {
    const out: LoopPt[] = [];
    let i = i0;
    for (;;) {
      out.push(loop[i]);
      if (i === i1) break;
      i = (i + 1) % loop.length;
    }
    return out;
  };
  const rightArc = [...range(iRb, loop.length - 1), ...range(0, iRa)]; // Rb → (r,0) → Ra
  const leftArc = range(iLa, iLb); // La → (-r,0) → Lb
  const topArc = range(iRa, iLa); // Ra → (0,r) → La
  const bottomArc = range(iLb, iRb); // Lb → (0,-r) → Rb

  const xy = (p: LoopPt): V2 => [p.x, p.y];
  const soup = new Soup();
  const cap = (poly: V2[], z: number) => {
    const flat: number[] = [];
    for (const [x, y] of poly) flat.push(x, y);
    const tris = earcut(flat, undefined, 2);
    for (let t = 0; t < tris.length; t += 3) {
      const A = poly[tris[t]], B = poly[tris[t + 1]], C = poly[tris[t + 2]];
      soup.tri([A[0], A[1], z], [B[0], B[1], z], [C[0], C[1], z]);
    }
  };
  const wall = (arc: LoopPt[], z0: number, z1: number, closed: boolean) => {
    const n = arc.length;
    const count = closed ? n : n - 1;
    for (let i = 0; i < count; i++) {
      const p = arc[i], q = arc[(i + 1) % n];
      soup.quad([p.x, p.y, z0], [q.x, q.y, z0], [q.x, q.y, z1], [p.x, p.y, z1]);
    }
  };

  // 端盖与槽底
  cap(loop.map(xy), 0); // 底面
  cap(rightArc.map(xy), zTop); // 顶面右段
  cap(leftArc.map(xy), zTop); // 顶面左段
  const Ra: V2 = [hw, a], Rb: V2 = [hw, -a], La: V2 = [-hw, a], Lb: V2 = [-hw, -a];
  const bottomRev = [...bottomArc].reverse(); // Rb → Lb
  const topRev = [...topArc].reverse(); // La → Ra
  const strip: V2[] = [Ra, Rb, ...bottomRev.slice(1, -1).map(xy), Lb, La, ...topRev.slice(1, -1).map(xy)];
  cap(strip, zSlot); // 槽底（朝上）

  // 壁面
  wall(loop, 0, zSlot, true); // 下段外壁
  wall(rightArc, zSlot, zTop, false); // 上段右外壁
  wall(leftArc, zSlot, zTop, false); // 上段左外壁
  soup.quad([hw, -a, zSlot], [hw, a, zSlot], [hw, a, zTop], [hw, -a, zTop]); // 右槽壁
  soup.quad([-hw, -a, zSlot], [-hw, a, zSlot], [-hw, a, zTop], [-hw, -a, zTop]); // 左槽壁

  return soup.geometry();
}

/** 常用轮廓生成 */
export function rectProfile(L: number, W: number): V2[] {
  return [
    [-L / 2, -W / 2],
    [L / 2, -W / 2],
    [L / 2, W / 2],
    [-L / 2, W / 2],
  ];
}

export function circleProfile(r: number, cx = 0, cy = 0, n = SEG): V2[] {
  const out: V2[] = [];
  for (let k = 0; k < n; k++) {
    const ang = (k * 2 * Math.PI) / n;
    out.push([cx + r * Math.cos(ang), cy + r * Math.sin(ang)]);
  }
  return out;
}

/** L 形轮廓（底板 + 左端立板），坐标 (x, z) */
export function lProfile(L: number, W: number, b: number, t: number, ribH: number): V2[] {
  const x0 = -L / 2;
  const x1 = -L / 2 + t;
  const x2 = L / 2;
  const z0 = 0;
  const z1 = b;
  const z2 = b + ribH;
  return [
    [x0, z0],
    [x2, z0],
    [x2, z1],
    [x1, z1],
    [x1, z2],
    [x0, z2],
  ];
}

/** 三级阶梯体轮廓（自右向左升高），坐标 (x, z)，沿 Y 挤出 */
export function steppedProfile(L: number, H: number): V2[] {
  const x0 = -L / 2;
  const x1 = -L / 6;
  const x2 = L / 6;
  const x3 = L / 2;
  const h1 = H / 3;
  const h2 = (2 * H) / 3;
  return [
    [x0, 0],
    [x3, 0],
    [x3, h1],
    [x2, h1],
    [x2, h2],
    [x1, h2],
    [x1, H],
    [x0, H],
  ];
}

/** 矩形切割体轮廓（右上角矩形缺口），坐标 (x, z)，沿 Y 挤出 */
export function notchedProfile(L: number, H: number, nw: number, nd: number): V2[] {
  const x0 = -L / 2;
  const x3 = L / 2;
  return [
    [x0, 0],
    [x3, 0],
    [x3, H - nd],
    [x3 - nw, H - nd],
    [x3 - nw, H],
    [x0, H],
  ];
}