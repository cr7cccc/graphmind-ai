/**
 * 单元复体几何引擎 — 类型定义（阶段03）
 *
 * 设计原则：
 * - 几何以**整数网格占用**为唯一真值（axis-aligned 单位立方体集合），
 *   布尔运算（并/差/开槽）在占用集合上精确进行，天然无浮点误差。
 * - 边界由占用差集提取：实体单元之间不产生面（内部面消除），
 *   共面单位四边形合并为平面面片，面片边界即真实棱边。
 * - 所有输出（顶点/棱边/面/法向/拓扑报告）均为派生视图，
 *   供投影、测试与后续网格化使用；不持有独立“示意图”数据。
 *
 * 坐标约定（与全局一致）：X=长度，Y=宽度，Z=高度，右手系 Z 向上，单位 mm。
 * 网格坐标 (i,j,k) ∈ Z³，世界坐标 p = origin + (i,j,k) × cellSize。
 */

import type { Vec3 } from '../core/types';

export type AxisIndex = 0 | 1 | 2;
export type Sign = 1 | -1;

export interface GridDims {
  nx: number;
  ny: number;
  nz: number;
}

/** 规则网格上的轴对齐实体（占用单元集合） */
export interface CellSolid {
  id: string;
  name: string;
  /** 单元边长 mm；网格坐标 × cellSize = 世界坐标 */
  cellSize: number;
  /** 网格原点世界坐标 mm */
  origin: Vec3;
  /** 网格边界（每轴单元数，半开区间 [0, n)） */
  dims: GridDims;
  /** 占用单元，键 "i,j,k"（整数） */
  cells: Set<string>;
}

export interface CellVertex {
  id: number;
  /** 整数网格坐标（精确） */
  grid: [number, number, number];
  /** 世界坐标 mm（由 grid × cellSize + origin 派生） */
  p: Vec3;
}

export interface EdgeUse {
  face: number;
  /** 遍历方向是否与规范方向（v0→v1，v0<v1）一致 */
  forward: boolean;
}

/** 真实棱边：两个相邻非共面面片的公共边界（网格坐标去重后唯一） */
export interface CellEdge {
  id: number;
  v0: number;
  v1: number;
  lengthMm: number;
  /** 恰好 2 个使用（闭合流形）；方向相反（一致定向） */
  uses: EdgeUse[];
}

export type LoopKind = 'outer' | 'hole';

export interface FaceLoop {
  kind: LoopKind;
  /** 顶点 id 序列（逆时针=外环，顺时针=孔环，均从外侧看） */
  vertices: number[];
}

export interface CellFace {
  id: number;
  axis: AxisIndex;
  sign: Sign;
  /** 所在网格平面坐标（沿 axis 的整数平面） */
  plane: number;
  /** 外法向（世界轴向单位向量） */
  normal: Vec3;
  /** 合并的单位四边形数量 */
  quadCount: number;
  /** 面积 mm² = quadCount × cellSize² */
  areaMm2: number;
  /** 第一个为外环，其后为孔环 */
  loops: FaceLoop[];
}

export interface AuditIssue {
  code: string;
  severity: 'error' | 'warning';
  message: string;
}

/** 拓扑审计报告（真实计算结果，非声明） */
export interface TopologyReport {
  ok: boolean;
  vertexCount: number;
  edgeCount: number;
  faceCount: number;
  holeCount: number;
  /** V − E + F − h（h 为孔环总数；含孔面片按 χ(面)=1−h 计） */
  eulerCharacteristic: number;
  /** (2·C − χ)/2，C 为边界曲面连通分量数（闭合可定向曲面） */
  genus: number;
  surfaceComponents: number;
  solidComponents: number;
  /** 每条棱边恰被 2 个面使用 */
  closedManifold: boolean;
  /** 共享棱边在两面中方向相反 */
  consistentlyOriented: boolean;
  /** 体积：占用单元计数 × cellSize³ */
  volumeCellsMm3: number;
  /** 体积：散度定理对边界单位四边形求和 */
  volumeBoundaryMm3: number;
  /** 相对误差 |ΔV| / max(1, V) */
  volumeError: number;
  /** 面积：单位四边形计数 × cellSize² */
  areaFromQuadsMm2: number;
  /** 面积：面环 shoelace 有向面积之和（孔环为负） */
  areaFromLoopsMm2: number;
  /** 相对误差 */
  areaError: number;
  issues: AuditIssue[];
}

export interface CellModelResult {
  solid: CellSolid;
  vertices: CellVertex[];
  edges: CellEdge[];
  faces: CellFace[];
  report: TopologyReport;
}