/**
 * 五种（+1 附加）确定性测试模型的输入定义（阶段03）。
 *
 * 这些函数只定义**占用单元集合**（输入数据），不包含任何期望答案。
 * 期望的顶点/面/边/体积/面积数值全部在测试中手工推导，独立于引擎实现。
 * 默认单元边长 10 mm，原点 (0,0,0)，全部为轴对齐整数网格实体。
 */
import type { CellSolid } from './types';
import { carveBox, createSolid, fillBox } from './grid';

const CS = 10;

/** 1. 长方体 60×40×30 mm（6×4×3 单元） */
export function modelCuboid(): CellSolid {
  const s = createSolid('cell-cuboid', '长方体', { nx: 6, ny: 4, nz: 3 }, CS);
  return fillBox(s, [0, 0, 0], [6, 4, 3]);
}

/** 2. L 形阶梯体：高段 30×40×40 + 低段 30×40×20（6×4×4 单元） */
export function modelLStep(): CellSolid {
  const s = createSolid('cell-l-step', 'L形阶梯体', { nx: 6, ny: 4, nz: 4 }, CS);
  fillBox(s, [0, 0, 0], [3, 4, 4]); // 高段 x∈[0,3)
  fillBox(s, [3, 0, 0], [6, 4, 2]); // 低段 x∈[3,6)
  return s;
}

/** 3. 双阶梯体：三级高度 60/40/20 mm 的两级台阶（6×4×6 单元） */
export function modelDoubleStep(): CellSolid {
  const s = createSolid('cell-double-step', '双阶梯体', { nx: 6, ny: 4, nz: 6 }, CS);
  fillBox(s, [0, 0, 0], [2, 4, 6]); // 第一级 高 60
  fillBox(s, [2, 0, 0], [4, 4, 4]); // 第二级 高 40
  fillBox(s, [4, 0, 0], [6, 4, 2]); // 第三级 高 20
  return s;
}

/** 4. 矩形缺口体：60×40×40 长方体右上切去 20×40×20 缺口（6×4×4 单元） */
export function modelNotch(): CellSolid {
  const s = createSolid('cell-notch', '矩形缺口体', { nx: 6, ny: 4, nz: 4 }, CS);
  fillBox(s, [0, 0, 0], [6, 4, 4]);
  carveBox(s, [4, 0, 2], [6, 4, 4]); // 缺口 x∈[4,6), z∈[2,4)
  return s;
}

/** 5. 开槽体：60×40×40 长方体顶部中央开 20×40×20 通槽（6×4×4 单元） */
export function modelSlotted(): CellSolid {
  const s = createSolid('cell-slotted', '开槽体', { nx: 6, ny: 4, nz: 4 }, CS);
  fillBox(s, [0, 0, 0], [6, 4, 4]);
  carveBox(s, [2, 0, 2], [4, 4, 4]); // 槽 x∈[2,4), z∈[2,4)，沿 Y 贯通
  return s;
}

/**
 * 6.（附加）带方孔底板：60×60×20 板中心 20×20 贯穿孔（6×6×2 单元）。
 * 用于验证**带孔面片**（顶/底为含孔环的面片）与亏格 1 的欧拉特征。
 */
export function modelHolePlate(): CellSolid {
  const s = createSolid('cell-hole-plate', '带方孔底板', { nx: 6, ny: 6, nz: 2 }, CS);
  fillBox(s, [0, 0, 0], [6, 6, 2]);
  carveBox(s, [2, 2, 0], [4, 4, 2]); // 贯穿方孔
  return s;
}