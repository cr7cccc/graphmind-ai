/**
 * 占用网格与布尔运算（阶段03）
 *
 * 实体 = 规则网格上的整数单元占用集合。并（fillBox）/ 差（carveBox）/
 * 开槽均为集合运算，结果严格精确、与浮点无关。
 * 重复填充/重复切割幂等（Set 语义）；越界与非整数输入立即抛错（非法几何检测）。
 */
import type { Vec3 } from '../core/types';
import type { CellSolid, GridDims } from './types';

export type CellBox = [number, number, number];

export function cellKey(i: number, j: number, k: number): string {
  return `${i},${j},${k}`;
}

export function parseCellKey(key: string): [number, number, number] {
  const parts = key.split(',');
  return [Number(parts[0]), Number(parts[1]), Number(parts[2])];
}

const isInt = (v: number): boolean => Number.isInteger(v);

const isFiniteVec = (v: readonly number[]): boolean => v.length === 3 && v.every((x) => Number.isFinite(x));

/** 创建空实体（尚无占用单元）。dims 为每轴单元数（正整数） */
export function createSolid(
  id: string,
  name: string,
  dims: GridDims,
  cellSize = 10,
  origin: Vec3 = [0, 0, 0],
): CellSolid {
  for (const [axis, v] of [['nx', dims.nx], ['ny', dims.ny], ['nz', dims.nz]] as const) {
    if (!isInt(v) || v <= 0) throw new Error(`非法几何：dims.${axis} = ${v}（必须为正整数单元数）`);
  }
  if (!Number.isFinite(cellSize) || cellSize <= 0) {
    throw new Error(`非法几何：cellSize = ${cellSize}（必须为有限正数）`);
  }
  if (!isFiniteVec(origin)) throw new Error('非法几何：origin 必须为三元有限实数');
  return {
    id,
    name,
    cellSize,
    origin: [origin[0], origin[1], origin[2]],
    dims: { ...dims },
    cells: new Set(),
  };
}

function assertBox(solid: CellSolid, min: CellBox, max: CellBox, op: string): void {
  const dims = [solid.dims.nx, solid.dims.ny, solid.dims.nz];
  for (let a = 0; a < 3; a++) {
    if (!isInt(min[a]) || !isInt(max[a])) {
      throw new Error(`非法几何：${op} 坐标必须为整数（收到 min=[${min}] max=[${max}]）`);
    }
    if (min[a] < 0 || max[a] > dims[a]) {
      throw new Error(`非法几何：${op} 越界（轴 ${'xyz'[a]}：[${min[a]},${max[a]}) ∉ [0,${dims[a]})）`);
    }
    if (min[a] >= max[a]) {
      throw new Error(`非法几何：${op} 每个轴要求 min < max（轴 ${'xyz'[a]}：${min[a]} ≥ ${max[a]}）`);
    }
  }
}

/** 并操作：填充轴对齐单元块 [min, max)（半开区间，整数网格坐标） */
export function fillBox(solid: CellSolid, min: CellBox, max: CellBox): CellSolid {
  assertBox(solid, min, max, 'fillBox');
  for (let i = min[0]; i < max[0]; i++) {
    for (let j = min[1]; j < max[1]; j++) {
      for (let k = min[2]; k < max[2]; k++) {
        solid.cells.add(cellKey(i, j, k)); // Set 语义：重复填充幂等
      }
    }
  }
  return solid;
}

/** 差操作：切除轴对齐单元块 [min, max)（切割/开槽；未占用区域为空操作） */
export function carveBox(solid: CellSolid, min: CellBox, max: CellBox): CellSolid {
  assertBox(solid, min, max, 'carveBox');
  for (let i = min[0]; i < max[0]; i++) {
    for (let j = min[1]; j < max[1]; j++) {
      for (let k = min[2]; k < max[2]; k++) {
        solid.cells.delete(cellKey(i, j, k));
      }
    }
  }
  return solid;
}

export function cellCount(solid: CellSolid): number {
  return solid.cells.size;
}

/** 世界尺寸（mm）：网格单元数 × 单元边长 */
export function dimsMm(solid: CellSolid): Vec3 {
  return [solid.dims.nx * solid.cellSize, solid.dims.ny * solid.cellSize, solid.dims.nz * solid.cellSize];
}

/** 占用单元是否越出网格边界（构建前自检用） */
export function outOfBoundsCells(solid: CellSolid): string[] {
  const out: string[] = [];
  for (const key of solid.cells) {
    const [i, j, k] = parseCellKey(key);
    if (!isInt(i) || !isInt(j) || !isInt(k) || i < 0 || j < 0 || k < 0 || i >= solid.dims.nx || j >= solid.dims.ny || k >= solid.dims.nz) {
      out.push(key);
    }
  }
  return out;
}

/** 6 邻域连通分量数（断开的实体如实计入） */
export function solidComponentCount(solid: CellSolid): number {
  const visited = new Set<string>();
  let count = 0;
  for (const seed of solid.cells) {
    if (visited.has(seed)) continue;
    count++;
    const stack = [seed];
    visited.add(seed);
    while (stack.length) {
      const key = stack.pop()!;
      const [i, j, k] = parseCellKey(key);
      const neighbors: [number, number, number][] = [
        [i + 1, j, k],
        [i - 1, j, k],
        [i, j + 1, k],
        [i, j - 1, k],
        [i, j, k + 1],
        [i, j, k - 1],
      ];
      for (const [x, y, z] of neighbors) {
        if (x < 0 || y < 0 || z < 0 || x >= solid.dims.nx || y >= solid.dims.ny || z >= solid.dims.nz) continue;
        const nb = cellKey(x, y, z);
        if (solid.cells.has(nb) && !visited.has(nb)) {
          visited.add(nb);
          stack.push(nb);
        }
      }
    }
  }
  return count;
}

/** 坐标变换：替换单元边长 / 原点（拓扑与占用完全不变，仅世界尺寸变化） */
export function withTransform(solid: CellSolid, patch: { cellSize?: number; origin?: Vec3 }): CellSolid {
  const cellSize = patch.cellSize ?? solid.cellSize;
  const origin = patch.origin ?? solid.origin;
  if (!Number.isFinite(cellSize) || cellSize <= 0) throw new Error(`非法几何：cellSize = ${cellSize}`);
  if (!isFiniteVec(origin)) throw new Error('非法几何：origin 必须为三元有限实数');
  return { ...solid, cellSize, origin: [origin[0], origin[1], origin[2]], cells: new Set(solid.cells) };
}

/** 尺寸归一化：缩放单元边长使最长世界尺寸恰为 maxDimMm（原点归零） */
export function normalizeToMaxDim(solid: CellSolid, maxDimMm: number): CellSolid {
  if (!Number.isFinite(maxDimMm) || maxDimMm <= 0) throw new Error(`非法几何：maxDimMm = ${maxDimMm}`);
  const maxCells = Math.max(solid.dims.nx, solid.dims.ny, solid.dims.nz);
  return withTransform(solid, { cellSize: maxDimMm / maxCells, origin: [0, 0, 0] });
}