/**
 * GraphMind AI — 统一几何数据源类型定义
 * 3D 网格、三视图、逐笔动画、标准答案全部由 SolidSpec → Operation[] 派生。
 * 坐标系：X = 长度（主视图向右），Y = 宽度/深度（数值小的一侧为物体前方），Z = 高度（向上）。
 * 投影制式：第一角投影（GB）。主视图 V 面 (x,z)，俯视图 H 面 (x,y)，左视图 W 面 (-y,z)。
 */

export type Vec3 = [number, number, number];
export type Axis = 'x' | 'y' | 'z';

export interface BoxPrim {
  kind: 'box';
  size: Vec3;
  center?: Vec3;
}
export interface CylinderPrim {
  kind: 'cylinder';
  radius: number;
  height: number;
  center?: Vec3;
  axis?: Axis;
}
export interface ConePrim {
  kind: 'cone';
  radius: number;
  height: number;
  center?: Vec3;
  axis?: Axis;
}
export interface SpherePrim {
  kind: 'sphere';
  radius: number;
  center?: Vec3;
}
export interface PrismPrim {
  kind: 'prism';
  sides: number;
  radius: number; // 外接圆半径
  height: number;
  center?: Vec3;
  axis?: Axis;
}
/** 2D 轮廓（外环 + 孔环），用于共形挤出体 */
export interface Profile2D {
  outer: [number, number][];
  holes: [number, number][][];
}
export interface ExtrudePrim {
  kind: 'extrude';
  profile: Profile2D;
  axis: Axis;
  from: number;
  to: number;
}
export interface SlottedCylinderPrim {
  kind: 'slottedCylinder';
  radius: number;
  height: number;
  slotWidth: number;
  slotDepth: number;
}
export type Primitive =
  | BoxPrim
  | CylinderPrim
  | ConePrim
  | SpherePrim
  | PrismPrim
  | ExtrudePrim
  | SlottedCylinderPrim;

export interface Operation {
  op: 'add' | 'subtract';
  primitive: Primitive;
}

export interface ParamDef {
  key: string;
  label: string;
  min: number;
  max: number;
  step: number;
  value: number;
  unit?: string;
  /** 依赖其他参数的动态上限（如孔径受板宽约束） */
  clampMax?: (p: Record<string, number>) => number;
}

export interface KnowledgeNote {
  title: string;
  body: string;
}

export interface SolidSpec {
  id: string;
  name: string;
  category: '基本体' | '切割体' | '组合体';
  difficulty: 1 | 2 | 3;
  description: string;
  params: ParamDef[];
  build: (p: Record<string, number>) => Operation[];
  /**
   * 阶段03 单元复体真值（可选）。存在时 GeometryEngine 以 cells 引擎为唯一几何源
   * （build 返回空序列、不被使用）；渲染/投影/练习全部消费同一份派生网格。
   */
  cellBuild?: (p: Record<string, number>) => import('../cells/types').CellSolid;
  notes: KnowledgeNote[];
}

export type ViewId = 'front' | 'top' | 'left';
export type LineType = 'visible' | 'hidden' | 'center';

export interface Point2 {
  x: number;
  y: number;
}

/** 一笔图线：最终图纸坐标（含视图布局偏移），source3D 用于 3D 联动高亮 */
export interface Stroke2D {
  id: number;
  view: ViewId;
  type: LineType;
  points: Point2[];
  closed: boolean;
  source3D?: Vec3[];
  label: string;
}

export interface ViewLayout {
  id: ViewId;
  x: number;
  y: number;
  w: number;
  h: number;
  title: string;
  subtitle: string;
}

export interface GuideLine {
  points: Point2[];
  kind: 'align' | 'miter' | 'transfer';
}

/** 尺寸标注（阶段05）：真实几何尺寸导出的线性标注，图纸绝对坐标 */
export interface Dimension2D {
  view: ViewId;
  /** 被测量的两个端点（图纸绝对坐标） */
  p: Point2;
  q: Point2;
  /** 标注值 mm（来自几何包围盒，非预设） */
  value: number;
  /** 尺寸线放置侧 */
  place: 'below' | 'left' | 'right';
}

export interface DrawingStats {
  triangles: number;
  edges: number;
  visibleStrokes: number;
  hiddenStrokes: number;
  centerStrokes: number;
}

export interface Drawing2D {
  strokes: Stroke2D[];
  /** 逐笔动画的绘制顺序（笔画 id） */
  order: number[];
  guides: GuideLine[];
  /** 尺寸标注（阶段05，真实尺寸） */
  dimensions: Dimension2D[];
  views: Record<ViewId, ViewLayout>;
  width: number;
  height: number;
  stats: DrawingStats;
}

export const VIEW_ORDER: ViewId[] = ['front', 'top', 'left'];

export const VIEW_META: Record<ViewId, { title: string; subtitle: string }> = {
  front: { title: '主视图', subtitle: 'V 面 · 由前向后' },
  top: { title: '俯视图', subtitle: 'H 面 · 由上向下' },
  left: { title: '左视图', subtitle: 'W 面 · 由左向右' },
};

export function axisVector(axis: Axis | undefined): Vec3 {
  switch (axis) {
    case 'x':
      return [1, 0, 0];
    case 'y':
      return [0, 1, 0];
    default:
      return [0, 0, 1];
  }
}

export function centerOf(p: Primitive): Vec3 {
  return 'center' in p && p.center ? p.center : [0, 0, 0];
}