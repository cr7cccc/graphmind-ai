/**
 * 边界提取（阶段03）— 从占用单元集合构造真实 B-rep 边界。
 *
 * 算法（全部整数精确运算）：
 *  1. 边界单位四边形：对每个占用单元的 6 个方向，若邻接单元为空则发射 1×1 边界四边形。
 *     —— 相邻占用单元之间的面不发射（**内部面消除**，由占用差集定义保证）。
 *  2. 共面合并：按（轴, 符号, 平面）分组；组内以 4 邻接连通分量合并为**平面面片**
 *     （连通但可呈非凸/带孔形状）。
 *  3. 环追踪：对每个面片的二维单元集合追踪定向边界（内部在左侧 → 逆时针=外环，
 *     顺时针=孔环；对角接触以“最右转”保持同一环）。单位正方形内部的公共边
 *     不进入边界 —— 即**同面内无伪棱边**。
 *  4. 共线顶点折叠：追踪得到的环在直线棱上含单位细分点；对“全局度数=2 且两侧
 *     面片对相同且方向共线”的顶点做折叠 —— 得到**极大棱边**（仅保留真实角点），
 *     且两侧面片同步更新，保持流形一致。
 *  5. 顶点/棱边：改为按整数网格坐标全局去重（**重复顶点清理**）；棱边按端点对
 *     去重（**重复线段清理**），每条真实棱边恰有两个面使用。
 *
 * 坐标系：每个（axis, sign）平面配有右手基 (u,v)（u × v = 外法向），
 * 因此 (u,v) 内逆时针 ⇔ 从外侧看逆时针 ⇔ 面法向朝外。
 * 平面坐标恒为 `plane`（整数网格平面位置），符号只决定法向方向。
 */
import type { AxisIndex, CellEdge, CellFace, CellSolid, CellVertex, EdgeUse, FaceLoop, Sign } from './types';
import { cellKey, parseCellKey } from './grid';

/** 面片二维基：u × v = 外法向（右手系） */
const BASIS: Record<string, { u: AxisIndex; v: AxisIndex }> = {
  '0,1': { u: 1, v: 2 }, // +X: u=Y, v=Z（Y×Z=X）
  '0,-1': { u: 2, v: 1 }, // -X: u=Z, v=Y（Z×Y=-X）
  '1,1': { u: 2, v: 0 }, // +Y: u=Z, v=X（Z×X=Y）
  '1,-1': { u: 0, v: 2 }, // -Y: u=X, v=Z（X×Z=-Y）
  '2,1': { u: 0, v: 1 }, // +Z: u=X, v=Y（X×Y=Z）
  '2,-1': { u: 1, v: 0 }, // -Z: u=Y, v=X（Y×X=-Z）
};

export function planeBasis(axis: AxisIndex, sign: Sign): { u: AxisIndex; v: AxisIndex } {
  return BASIS[`${axis},${sign}`];
}

/** (axis 网格平面坐标 plane, 面内坐标 u,v) → 整数网格坐标（平面坐标恒为 plane） */
export function planeToGrid(axis: AxisIndex, sign: Sign, plane: number, u: number, v: number): [number, number, number] {
  switch (axis) {
    case 0:
      return sign > 0 ? [plane, u, v] : [plane, v, u];
    case 1:
      return sign > 0 ? [v, plane, u] : [u, plane, v];
    default:
      return sign > 0 ? [u, v, plane] : [v, u, plane];
  }
}

export function axisNormal(axis: AxisIndex, sign: Sign): [number, number, number] {
  if (axis === 0) return [sign, 0, 0];
  if (axis === 1) return [0, sign, 0];
  return [0, 0, sign];
}

/** 边界单位四边形（面内以 (u,v) 标识其左下角单元） */
export interface BoundaryQuad {
  axis: AxisIndex;
  sign: Sign;
  plane: number;
  u: number;
  v: number;
}

export interface ExtractedBoundary {
  quads: BoundaryQuad[];
  vertices: CellVertex[];
  edges: CellEdge[];
  faces: CellFace[];
  /** 面环结构异常（如外环数 ≠ 1）——供审计报告 */
  loopIssues: string[];
}

const key2 = (u: number, v: number): string => `${u},${v}`;

function parse2(key: string): [number, number] {
  const [u, v] = key.split(',').map(Number);
  return [u, v];
}

/** 阶段1：边界单位四边形（内部面消除） */
export function boundaryQuads(solid: CellSolid): BoundaryQuad[] {
  const dims = [solid.dims.nx, solid.dims.ny, solid.dims.nz];
  const quads: BoundaryQuad[] = [];
  for (const key of solid.cells) {
    const g = parseCellKey(key);
    for (const axis of [0, 1, 2] as AxisIndex[]) {
      for (const sign of [1, -1] as Sign[]) {
        const nb: [number, number, number] = [g[0], g[1], g[2]];
        nb[axis] += sign;
        const inRange = nb[axis] >= 0 && nb[axis] < dims[axis];
        if (inRange && solid.cells.has(cellKey(nb[0], nb[1], nb[2]))) continue; // 内部面：不发射
        const plane = sign > 0 ? g[axis] + 1 : g[axis];
        const basis = planeBasis(axis, sign);
        quads.push({ axis, sign, plane, u: g[basis.u], v: g[basis.v] });
      }
    }
  }
  return quads;
}

/** 2D 4 邻接连通分量（确定性：按字典序种子） */
function components2D(cells: Set<string>): Set<string>[] {
  const visited = new Set<string>();
  const comps: Set<string>[] = [];
  const sorted = [...cells].sort((a, b) => {
    const [au, av] = parse2(a);
    const [bu, bv] = parse2(b);
    return au - bu || av - bv;
  });
  for (const seed of sorted) {
    if (visited.has(seed)) continue;
    const comp = new Set<string>();
    const stack = [seed];
    visited.add(seed);
    comp.add(seed);
    while (stack.length) {
      const [u, v] = parse2(stack.pop()!);
      for (const [du, dv] of [[1, 0], [-1, 0], [0, 1], [0, -1]] as const) {
        const nb = key2(u + du, v + dv);
        if (cells.has(nb) && !visited.has(nb)) {
          visited.add(nb);
          comp.add(nb);
          stack.push(nb);
        }
      }
    }
    comps.push(comp);
  }
  return comps;
}

type P2 = [number, number];

/**
 * 阶段3：追踪面片边界环。
 * 单位正方形按逆时针发四边（内部在左）；相邻单元共享的内边自动缺席。
 * 角点分叉（对角接触）时选择“最右转”以保持同一环。
 */
function traceLoops(comp: Set<string>): P2[][] {
  const out = new Map<string, P2[]>();
  const add = (a: P2, b: P2): void => {
    const k = key2(a[0], a[1]);
    const arr = out.get(k);
    if (arr) arr.push(b);
    else out.set(k, [b]);
  };
  for (const key of comp) {
    const [u, v] = parse2(key);
    if (!comp.has(key2(u, v - 1))) add([u, v], [u + 1, v]);
    if (!comp.has(key2(u + 1, v))) add([u + 1, v], [u + 1, v + 1]);
    if (!comp.has(key2(u, v + 1))) add([u + 1, v + 1], [u, v + 1]);
    if (!comp.has(key2(u - 1, v))) add([u, v + 1], [u, v]);
  }
  const loops: P2[][] = [];
  const starts = [...out.keys()].sort((a, b) => {
    const [au, av] = parse2(a);
    const [bu, bv] = parse2(b);
    return au - bu || av - bv;
  });
  let guard = 0;
  for (const startKey of starts) {
    for (;;) {
      const startList = out.get(startKey);
      if (!startList || startList.length === 0) break;
      const start = parse2(startKey);
      const loop: P2[] = [start];
      let cur = start;
      let prev: P2 | null = null;
      let closed = false;
      while (!closed) {
        if (++guard > 1_000_000) throw new Error('边界追踪超过上限：几何数据异常');
        const list = out.get(key2(cur[0], cur[1]));
        if (!list || list.length === 0) {
          throw new Error('边界追踪失败：开放轮廓（几何不自洽）');
        }
        let idx = 0;
        if (list.length > 1 && prev) {
          // 最右转优先（atan2 ∈ (-π, π]，取最小转角）
          const dx = cur[0] - prev[0];
          const dy = cur[1] - prev[1];
          let best = Infinity;
          for (let i = 0; i < list.length; i++) {
            const ex = list[i][0] - cur[0];
            const ey = list[i][1] - cur[1];
            const turn = Math.atan2(dx * ey - dy * ex, dx * ex + dy * ey);
            if (turn < best) {
              best = turn;
              idx = i;
            }
          }
        }
        const next = list.splice(idx, 1)[0];
        if (next[0] === start[0] && next[1] === start[1]) {
          closed = true;
        } else {
          prev = cur;
          cur = next;
          loop.push(cur);
        }
      }
      loops.push(loop);
    }
  }
  return loops;
}

/** 有向面积（逆时针为正，单位=网格²） */
function signedArea2(loop: P2[]): number {
  let s = 0;
  for (let i = 0; i < loop.length; i++) {
    const [x0, y0] = loop[i];
    const [x1, y1] = loop[(i + 1) % loop.length];
    s += x0 * y1 - x1 * y0;
  }
  return s / 2;
}

/** 将环旋转到字典序最小顶点起始（确定性输出） */
function rotateP2ToMin(loop: P2[]): P2[] {
  let best = 0;
  for (let i = 1; i < loop.length; i++) {
    const a = loop[i];
    const b = loop[best];
    if (a[0] < b[0] || (a[0] === b[0] && a[1] < b[1])) best = i;
  }
  if (best === 0) return loop;
  return [...loop.slice(best), ...loop.slice(0, best)];
}

interface FaceCandidate {
  axis: AxisIndex;
  sign: Sign;
  plane: number;
  quadCount: number;
  /** 环的顶点为全局网格键（可能含直线细分点，稍后折叠） */
  loopsKeys: { kind: 'outer' | 'hole'; keys: string[] }[];
  sortU: number;
  sortV: number;
}

/** 网格键的确定性数值排序 */
function compareGridKeys(a: string, b: string): number {
  const ga = parseCellKey(a);
  const gb = parseCellKey(b);
  return ga[0] - gb[0] || ga[1] - gb[1] || ga[2] - gb[2];
}

function rotateKeysToMin(keys: string[]): string[] {
  let best = 0;
  for (let i = 1; i < keys.length; i++) {
    if (compareGridKeys(keys[i], keys[best]) < 0) best = i;
  }
  if (best === 0) return keys;
  return [...keys.slice(best), ...keys.slice(0, best)];
}

/** 两点对第三点是否共线（整数精确判断；方向一致） */
function isCollinearSameDirection(a: [number, number, number], v: [number, number, number], b: [number, number, number]): boolean {
  const dv1 = [v[0] - a[0], v[1] - a[1], v[2] - a[2]];
  const dv2 = [b[0] - v[0], b[1] - v[1], b[2] - v[2]];
  const cross = [
    dv1[1] * dv2[2] - dv1[2] * dv2[1],
    dv1[2] * dv2[0] - dv1[0] * dv2[2],
    dv1[0] * dv2[1] - dv1[1] * dv2[0],
  ];
  if (cross[0] !== 0 || cross[1] !== 0 || cross[2] !== 0) return false;
  return dv1[0] * dv2[0] + dv1[1] * dv2[1] + dv1[2] * dv2[2] > 0;
}

/** 边界总入口：四边形 → 分组 → 连通分量 → 环 → 共线折叠 → 顶点/面/棱边 */
export function extractBoundary(solid: CellSolid): ExtractedBoundary {
  const quads = boundaryQuads(solid);
  const loopIssues: string[] = [];

  // 阶段2：按（轴, 符号, 平面）分组
  const groups = new Map<string, { axis: AxisIndex; sign: Sign; plane: number; cells: Set<string> }>();
  for (const q of quads) {
    const key = `${q.axis}:${q.sign}:${q.plane}`;
    let group = groups.get(key);
    if (!group) {
      group = { axis: q.axis, sign: q.sign, plane: q.plane, cells: new Set() };
      groups.set(key, group);
    }
    group.cells.add(key2(q.u, q.v));
  }

  const candidates: FaceCandidate[] = [];
  for (const group of groups.values()) {
    for (const comp of components2D(group.cells)) {
      const loops2D = traceLoops(comp).map((pts) => {
        const area = signedArea2(pts);
        return { kind: area > 0 ? ('outer' as const) : ('hole' as const), pts: rotateP2ToMin(pts), area };
      });
      const outerCount = loops2D.filter((l) => l.kind === 'outer').length;
      if (outerCount !== 1) {
        loopIssues.push(`面片 ${'XYZ'[group.axis]}${group.sign > 0 ? '+' : '-'}@${group.plane} 外环数=${outerCount}（应为 1）`);
      }
      if (loops2D.some((l) => Math.abs(l.area) < 0.5)) {
        loopIssues.push(`面片 ${'XYZ'[group.axis]}${group.sign > 0 ? '+' : '-'}@${group.plane} 存在退化环（面积≈0）`);
      }
      const ordered = loops2D
        .slice()
        .sort((a, b) => {
          if (a.kind !== b.kind) return a.kind === 'outer' ? -1 : 1;
          return a.pts[0][0] - b.pts[0][0] || a.pts[0][1] - b.pts[0][1];
        });
      const outer = ordered.find((l) => l.kind === 'outer') ?? ordered[0];
      candidates.push({
        axis: group.axis,
        sign: group.sign,
        plane: group.plane,
        quadCount: comp.size,
        loopsKeys: ordered.map((l) => ({
          kind: l.kind,
          keys: l.pts.map(([u, v]) => {
            const g = planeToGrid(group.axis, group.sign, group.plane, u, v);
            const basis = planeBasis(group.axis, group.sign);
            if (g[basis.u] !== u || g[basis.v] !== v) throw new Error('内部错误：平面基映射不自洽');
            return cellKey(g[0], g[1], g[2]);
          }),
        })),
        sortU: outer.pts[0][0],
        sortV: outer.pts[0][1],
      });
    }
  }

  // 面片确定性排序与编号
  candidates.sort((a, b) => a.axis - b.axis || b.sign - a.sign || a.plane - b.plane || a.sortU - b.sortU || a.sortV - b.sortV);

  // 阶段4：共线细分顶点折叠（仅当全局度数=2、两侧面片对相同、方向共线）
  const incident = new Map<string, Set<string>>();
  const edgeFaces = new Map<string, { a: string; b: string; faces: Set<number> }>();
  const addProvisionalEdge = (ka: string, kb: string, face: number): void => {
    const [lo, hi] = compareGridKeys(ka, kb) < 0 ? [ka, kb] : [kb, ka];
    const ek = `${lo}|${hi}`;
    let rec = edgeFaces.get(ek);
    if (!rec) {
      rec = { a: lo, b: hi, faces: new Set() };
      edgeFaces.set(ek, rec);
    }
    rec.faces.add(face);
    if (!incident.has(lo)) incident.set(lo, new Set());
    if (!incident.has(hi)) incident.set(hi, new Set());
    incident.get(lo)!.add(ek);
    incident.get(hi)!.add(ek);
  };
  candidates.forEach((f, faceIdx) => {
    for (const loop of f.loopsKeys) {
      const n = loop.keys.length;
      for (let i = 0; i < n; i++) addProvisionalEdge(loop.keys[i], loop.keys[(i + 1) % n], faceIdx);
    }
  });

  const removable = new Set<string>();
  for (const [vKey, edgeKeys] of incident) {
    if (edgeKeys.size !== 2) continue;
    const [e1, e2] = [...edgeKeys].map((k) => edgeFaces.get(k)!);
    const f1 = [...e1.faces].sort().join(',');
    const f2 = [...e2.faces].sort().join(',');
    if (f1 !== f2) continue; // 两侧面片对不同（T 形交汇）→ 保留
    const a = e1.a === vKey ? e1.b : e1.a;
    const b = e2.a === vKey ? e2.b : e2.a;
    if (a === b) continue;
    if (!isCollinearSameDirection(parseCellKey(a), parseCellKey(vKey), parseCellKey(b))) continue;
    removable.add(vKey);
  }

  // 过滤环顶点（同步作用于所有面，保持共享棱边端点一致）
  const filteredLoops: string[][][] = candidates.map((f) =>
    f.loopsKeys.map((loop) => {
      const kept = loop.keys.filter((k) => !removable.has(k));
      return rotateKeysToMin(kept);
    }),
  );

  // 最终顶点表：仅保留被引用的顶点，按 (x,y,z) 排序编号（重复顶点清理）
  const usedKeys = new Set<string>();
  for (const faceLoops of filteredLoops) for (const loop of faceLoops) for (const k of loop) usedKeys.add(k);
  const usedSorted = [...usedKeys].sort(compareGridKeys);
  const vertexIds = new Map<string, number>();
  const vertices: CellVertex[] = usedSorted.map((k, id) => {
    const g = parseCellKey(k);
    vertexIds.set(k, id);
    return {
      id,
      grid: [g[0], g[1], g[2]],
      p: [
        solid.origin[0] + g[0] * solid.cellSize,
        solid.origin[1] + g[1] * solid.cellSize,
        solid.origin[2] + g[2] * solid.cellSize,
      ],
    };
  });

  // 组装面
  const faces: CellFace[] = candidates.map((f, id) => {
    const loops: FaceLoop[] = filteredLoops[id].map((keys, li) => {
      if (keys.length < 3) loopIssues.push(`面 ${id} 的第 ${li} 环折叠后顶点数 ${keys.length} < 3`);
      return {
        kind: f.loopsKeys[li].kind,
        vertices: keys.map((k) => vertexIds.get(k)!),
      };
    });
    return {
      id,
      axis: f.axis,
      sign: f.sign,
      plane: f.plane,
      normal: axisNormal(f.axis, f.sign),
      quadCount: f.quadCount,
      areaMm2: f.quadCount * solid.cellSize * solid.cellSize,
      loops,
    };
  });

  // 棱边：环的相邻顶点对，全局按端点去重；记录每个面的使用方向（重复线段清理）
  const edgeMap = new Map<string, { v0: number; v1: number; uses: EdgeUse[] }>();
  for (const face of faces) {
    for (const loop of face.loops) {
      const n = loop.vertices.length;
      if (n < 3) continue;
      for (let i = 0; i < n; i++) {
        const a = loop.vertices[i];
        const b = loop.vertices[(i + 1) % n];
        if (a === b) {
          loopIssues.push(`面 ${face.id} 的环含相邻重复顶点`);
          continue;
        }
        const lo = Math.min(a, b);
        const hi = Math.max(a, b);
        const key = `${lo}_${hi}`;
        let rec = edgeMap.get(key);
        if (!rec) {
          rec = { v0: lo, v1: hi, uses: [] };
          edgeMap.set(key, rec);
        }
        rec.uses.push({ face: face.id, forward: a === lo });
      }
    }
  }
  const edgeRecs = [...edgeMap.values()].sort((a, b) => a.v0 - b.v0 || a.v1 - b.v1);
  const edges: CellEdge[] = edgeRecs.map((r, id) => {
    const pa = vertices[r.v0].p;
    const pb = vertices[r.v1].p;
    return {
      id,
      v0: r.v0,
      v1: r.v1,
      lengthMm: Math.hypot(pb[0] - pa[0], pb[1] - pa[1], pb[2] - pa[2]),
      uses: r.uses,
    };
  });

  return { quads, vertices, edges, faces, loopIssues };
}