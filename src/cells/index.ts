/**
 * 单元复体几何引擎（阶段03）公共入口。
 *
 * buildCellModel(solid) 是唯一构造入口：
 *   校验（非法几何/越界） → 边界提取（内部面消除/共面合并/真实棱边）
 *   → 拓扑审计（闭合/定向/欧拉/亏格/体积与面积双路径）。
 *
 * 投影接口：cellModelToMesh / cellModelToDrawing —— 任何模型变化先改变
 * 占用单元，再经同一网格化与投影管线反映到三视图，不存在独立示意图数据。
 */
import type { CellModelResult, CellSolid } from './types';
import { outOfBoundsCells } from './grid';
import { extractBoundary } from './boundary';
import { auditTopology } from './topology';

export type {
  AxisIndex,
  AuditIssue,
  CellEdge,
  CellFace,
  CellModelResult,
  CellSolid,
  CellVertex,
  EdgeUse,
  FaceLoop,
  GridDims,
  LoopKind,
  Sign,
  TopologyReport,
} from './types';
export {
  cellKey,
  cellCount,
  createSolid,
  dimsMm,
  fillBox,
  carveBox,
  normalizeToMaxDim,
  outOfBoundsCells,
  parseCellKey,
  solidComponentCount,
  withTransform,
  type CellBox,
} from './grid';
export { axisNormal, boundaryQuads, extractBoundary, planeBasis, planeToGrid, type BoundaryQuad, type ExtractedBoundary } from './boundary';
export { auditTopology, boundaryVolumeMm3, loopSignedAreaMm2 } from './topology';
export { cellModelToDrawing, cellModelToMesh, modelDimsMm } from './mesh';
export { modelCuboid, modelDoubleStep, modelHolePlate, modelLStep, modelNotch, modelSlotted } from './models';

/** 构造并审计单元复体模型（非法几何立即抛错，成功返回完整 B-rep + 审计报告） */
export function buildCellModel(solid: CellSolid): CellModelResult {
  const oob = outOfBoundsCells(solid);
  if (oob.length > 0) {
    throw new Error(`非法几何：${oob.length} 个占用单元越出网格边界（如 ${oob[0]}）`);
  }
  if (solid.cells.size === 0) {
    throw new Error('非法几何：实体为空（无占用单元）');
  }
  const boundary = extractBoundary(solid);
  if (boundary.faces.length === 0) {
    throw new Error('非法几何：未提取到任何边界面');
  }
  const report = auditTopology({
    solid,
    vertices: boundary.vertices,
    edges: boundary.edges,
    faces: boundary.faces,
    quads: boundary.quads,
    loopIssues: boundary.loopIssues,
  });
  return {
    solid,
    vertices: boundary.vertices,
    edges: boundary.edges,
    faces: boundary.faces,
    report,
  };
}