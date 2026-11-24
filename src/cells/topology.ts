/**
 * 拓扑审计（阶段03）— 对派生 B-rep 做独立校验，不信任构造过程。
 *
 * 校验项：
 *  - 闭合流形：每条棱边恰被 2 个面使用；
 *  - 一致定向：共享棱边在两面中遍历方向相反；
 *  - 欧拉特征：χ = V − E + F − h（h 为带孔面片的孔环数；含孔面片按 χ=1−h 计）；
 *  - 亏格：g = (2C − χ)/2（C 为边界曲面连通分量数），要求非负整数；
 *  - 体积双路径：占用单元计数 × cellSize³  vs  散度定理对边界四边形求和；
 *  - 面积双路径：边界四边形计数 × cellSize²  vs  面环 shoelace 有向面积之和；
 *  - 断开的实体分量如实计数（警告级）；
 *  - 面环平面一致性、外环唯一性（错误级，来自构造阶段的 loopIssues）。
 *
 * 浮点处理：几何构造阶段全部为整数运算，仅体积/面积在 mm 世界坐标下累加；
 * 比较使用相对误差（1e-9），实际值在精确网格上应远小于该阈值。
 */
import type { CellEdge, CellFace, CellSolid, CellVertex, TopologyReport, AuditIssue, CellFace as FaceT } from './types';
import { planeBasis, axisNormal, planeToGrid, type BoundaryQuad } from './boundary';
import { solidComponentCount } from './grid';

const REL_EPS = 1e-9;

interface UnionFind {
  find: (x: number) => number;
  union: (a: number, b: number) => void;
}

function makeUnionFind(n: number): UnionFind {
  const parent = Array.from({ length: n }, (_, i) => i);
  const find = (x: number): number => {
    let r = x;
    while (parent[r] !== r) r = parent[r];
    while (parent[x] !== r) {
      const next = parent[x];
      parent[x] = r;
      x = next;
    }
    return r;
  };
  return {
    find,
    union: (a, b) => {
      const ra = find(a);
      const rb = find(b);
      if (ra !== rb) parent[rb] = ra;
    },
  };
}

/** 面环的 shoelace 有向面积（mm²，外环正、孔环负） */
export function loopSignedAreaMm2(face: FaceT, loopVertices: number[], vertices: CellVertex[], cellSize: number): number {
  const basis = planeBasis(face.axis, face.sign);
  let s = 0;
  const n = loopVertices.length;
  for (let i = 0; i < n; i++) {
    const a = vertices[loopVertices[i]].grid;
    const b = vertices[loopVertices[(i + 1) % n]].grid;
    const au = a[basis.u], av = a[basis.v];
    const bu = b[basis.u], bv = b[basis.v];
    s += au * bv - bu * av;
  }
  return (s / 2) * cellSize * cellSize;
}

/** 散度定理体积：V = (1/3) ∮ (r·n) dA（对边界单位四边形求和） */
export function boundaryVolumeMm3(solid: CellSolid, quads: BoundaryQuad[]): number {
  const { cellSize: cs, origin } = solid;
  let vol = 0;
  for (const q of quads) {
    const g = planeToGrid(q.axis, q.sign, q.plane, q.u + 0.5, q.v + 0.5);
    const n = axisNormal(q.axis, q.sign);
    const px = origin[0] + g[0] * cs;
    const py = origin[1] + g[1] * cs;
    const pz = origin[2] + g[2] * cs;
    vol += (px * n[0] + py * n[1] + pz * n[2]) * (cs * cs / 3);
  }
  return vol;
}

export interface AuditInput {
  solid: CellSolid;
  vertices: CellVertex[];
  edges: CellEdge[];
  faces: CellFace[];
  quads: BoundaryQuad[];
  loopIssues: string[];
}

export function auditTopology(input: AuditInput): TopologyReport {
  const { solid, vertices, edges, faces, quads, loopIssues } = input;
  const issues: AuditIssue[] = [];
  const cs = solid.cellSize;

  const holeCount = faces.reduce((acc, f) => acc + f.loops.filter((l) => l.kind === 'hole').length, 0);
  const V = vertices.length;
  const E = edges.length;
  const F = faces.length;
  const chi = V - E + F - holeCount;

  // 闭合流形 + 一致定向
  let closedManifold = true;
  let consistentlyOriented = true;
  const uf = makeUnionFind(Math.max(F, 1));
  for (const e of edges) {
    if (e.uses.length !== 2) {
      closedManifold = false;
      issues.push({
        code: 'E_NON_MANIFOLD',
        severity: 'error',
        message: `棱边 ${e.id}（v${e.v0}-v${e.v1}）被 ${e.uses.length} 个面使用（应为 2）`,
      });
      continue;
    }
    if (e.uses[0].forward === e.uses[1].forward) {
      consistentlyOriented = false;
      issues.push({
        code: 'E_ORIENTATION',
        severity: 'error',
        message: `棱边 ${e.id} 在相邻面中使用方向相同（定向不一致）`,
      });
    }
    uf.union(e.uses[0].face, e.uses[1].face);
  }

  // 面片平面一致性
  for (const f of faces) {
    const axisName = 'xyz'[f.axis];
    for (const loop of f.loops) {
      for (const vid of loop.vertices) {
        const coord = vertices[vid].grid[f.axis];
        if (coord !== f.plane) {
          issues.push({
            code: 'E_PLANE',
            severity: 'error',
            message: `面 ${f.id} 环顶点 ${vid} 的 ${axisName} 坐标 ${coord} ≠ 平面 ${f.plane}`,
          });
        }
      }
    }
  }

  // 外环唯一性等构造期异常
  for (const msg of loopIssues) {
    issues.push({ code: 'E_LOOP', severity: 'error', message: msg });
  }

  // 边界曲面连通分量
  const roots = new Set<number>();
  for (let i = 0; i < F; i++) roots.add(uf.find(i));
  const surfaceComponents = F > 0 ? roots.size : 0;

  const genusRaw = surfaceComponents > 0 ? (2 * surfaceComponents - chi) / 2 : 0;
  if (!Number.isInteger(genusRaw) || genusRaw < 0) {
    issues.push({
      code: 'E_EULER',
      severity: 'error',
      message: `欧拉特征不合法：V=${V}, E=${E}, F=${F}, h=${holeCount}, χ=${chi}（亏格 ${genusRaw} 非非负整数）`,
    });
  }

  // 体积双路径
  const volumeCells = solid.cells.size * cs * cs * cs;
  const volumeBoundary = boundaryVolumeMm3(solid, quads);
  const volumeError = Math.abs(volumeBoundary - volumeCells) / Math.max(1, Math.abs(volumeCells));
  if (volumeError > REL_EPS) {
    issues.push({
      code: 'E_VOLUME',
      severity: 'error',
      message: `体积不一致：单元计数 ${volumeCells.toFixed(6)} mm³ vs 边界散度 ${volumeBoundary.toFixed(6)} mm³（相对误差 ${volumeError.toExponential(2)}）`,
    });
  }

  // 面积双路径
  const areaQuads = quads.length * cs * cs;
  let areaLoops = 0;
  for (const f of faces) {
    for (const loop of f.loops) {
      areaLoops += loopSignedAreaMm2(f, loop.vertices, vertices, cs);
    }
  }
  const areaError = Math.abs(areaLoops - areaQuads) / Math.max(1, Math.abs(areaQuads));
  if (areaError > REL_EPS) {
    issues.push({
      code: 'E_AREA',
      severity: 'error',
      message: `面积不一致：四边形 ${areaQuads.toFixed(6)} mm² vs 环 shoelace ${areaLoops.toFixed(6)} mm²（相对误差 ${areaError.toExponential(2)}）`,
    });
  }

  const solidComponents = solidComponentCount(solid);
  if (solidComponents > 1) {
    issues.push({
      code: 'W_DISCONNECTED',
      severity: 'warning',
      message: `实体由 ${solidComponents} 个互不相连的分量组成（几何合法，按并集报告）`,
    });
  }

  const ok = issues.every((i) => i.severity !== 'error');
  return {
    ok,
    vertexCount: V,
    edgeCount: E,
    faceCount: F,
    holeCount,
    eulerCharacteristic: chi,
    genus: genusRaw,
    surfaceComponents,
    solidComponents,
    closedManifold,
    consistentlyOriented,
    volumeCellsMm3: volumeCells,
    volumeBoundaryMm3: volumeBoundary,
    volumeError,
    areaFromQuadsMm2: areaQuads,
    areaFromLoopsMm2: areaLoops,
    areaError,
    issues,
  };
}