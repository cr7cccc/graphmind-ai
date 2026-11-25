/**
 * 单元复体的中心线（细点画线）派生 —— 与轮廓共享同一几何真值（占用集合）。
 *
 * 判定规则（保守、可手算核对）：
 *  对坐标轴 a（0=X，1=Y，2=Z），取材料沿 a 的存在范围 [kMin, kMax]。
 *  若某垂直坐标 (u,v) 在该范围内**每一层都空**，则为一条“贯通空列”；
 *  把这些空列在垂直平面内做 4 邻域连通分组：
 *    - 组内任一分量触到网格边界 → 这是开口槽，不生成中心线（避免臆造对称线）；
 *    - 完全被材料包围 → 贯通孔/腔截面，生成一条轴线特征：
 *        中心 = 截面质心 + 材料沿 a 的中点；端点 a/b = 材料沿 a 的两端；
 *        radius = 截面半宽/半长的较大值（∥ 视线时按 GB 画十字中心线）。
 *  开口槽与封闭内腔不生成中心线，属已声明的未支持范围（见 PROJECTION.md）。
 */
import type { CellSolid } from './types';
import type { Vec3 } from '../core/types';
import type { CenterFeature } from '../core/centerlines';

type AxisIdx = 0 | 1 | 2;

/** 与 a 垂直的两根轴（保持顺序，用于 u/v 坐标） */
const PERP: Record<AxisIdx, [AxisIdx, AxisIdx]> = { 0: [1, 2], 1: [2, 0], 2: [0, 1] };

export function enclosedThroughAxes(solid: CellSolid): CenterFeature[] {
  const n: Vec3 = [solid.dims.nx, solid.dims.ny, solid.dims.nz];
  const size = solid.cellSize;
  const solidAt = (c: number[]): boolean => solid.cells.has(`${c[0]},${c[1]},${c[2]}`);
  const out: CenterFeature[] = [];

  for (const a of [0, 1, 2] as AxisIdx[]) {
    const [ua, va] = PERP[a];
    const nU = n[ua], nV = n[va], nA = n[a];

    // 材料沿 a 轴的存在范围
    let kMin = -1, kMax = -1;
    for (let k = 0; k < nA; k++) {
      let any = false;
      for (let i = 0; i < nU && !any; i++) {
        for (let j = 0; j < nV; j++) {
          const c = [0, 0, 0];
          c[a] = k; c[ua] = i; c[va] = j;
          if (solidAt(c)) { any = true; break; }
        }
      }
      if (any) { if (kMin < 0) kMin = k; kMax = k; }
    }
    if (kMin < 0 || kMax <= kMin) continue;

    // 贯通空列掩码
    const voidCol = (i: number, j: number): boolean => {
      for (let k = kMin; k <= kMax; k++) {
        const c = [0, 0, 0];
        c[a] = k; c[ua] = i; c[va] = j;
        if (solidAt(c)) return false;
      }
      return true;
    };

    const seen = new Set<string>();
    for (let i = 0; i < nU; i++) {
      for (let j = 0; j < nV; j++) {
        if (seen.has(`${i},${j}`) || !voidCol(i, j)) continue;
        // 4 邻域连通分量
        const comp: [number, number][] = [];
        const stack: [number, number][] = [[i, j]];
        const local = new Set<string>();
        let enclosed = true;
        while (stack.length) {
          const [cu, cv] = stack.pop()!;
          if (cu < 0 || cv < 0 || cu >= nU || cv >= nV) { enclosed = false; continue; }
          const key = `${cu},${cv}`;
          if (local.has(key)) continue;
          if (!voidCol(cu, cv)) continue; // 材料壁，停止扩展
          local.add(key);
          comp.push([cu, cv]);
          stack.push([cu + 1, cv], [cu - 1, cv], [cu, cv + 1], [cu, cv - 1]);
        }
        for (const [cu, cv] of comp) seen.add(`${cu},${cv}`);
        if (!enclosed || comp.length === 0) continue;

        const us = comp.map((c) => c[0]);
        const vs = comp.map((c) => c[1]);
        const u0 = Math.min(...us), u1 = Math.max(...us);
        const v0 = Math.min(...vs), v1 = Math.max(...vs);
        // 只用轴对齐矩形截面（教学模型中的方孔）；非矩形截面保守跳过
        if ((u1 - u0 + 1) * (v1 - v0 + 1) !== comp.length) continue;

        const center: Vec3 = [0, 0, 0];
        center[ua] = ((u0 + u1 + 1) / 2) * size + solid.origin[ua];
        center[va] = ((v0 + v1 + 1) / 2) * size + solid.origin[va];
        center[a] = ((kMin + kMax + 1) / 2) * size + solid.origin[a];
        const endA: Vec3 = [...center];
        const endB: Vec3 = [...center];
        endA[a] = kMin * size + solid.origin[a];
        endB[a] = (kMax + 1) * size + solid.origin[a];
        const axisVec: Vec3 = [0, 0, 0];
        axisVec[a] = 1;
        out.push({
          kind: 'axis',
          center,
          a: endA,
          b: endB,
          axis: axisVec,
          radius: Math.max(((u1 - u0 + 1) / 2) * size, ((v1 - v0 + 1) / 2) * size),
        });
      }
    }
  }
  return out;
}
