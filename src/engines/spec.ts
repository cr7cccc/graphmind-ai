/**
 * GraphMind AI — 系统统一约定（唯一事实来源）
 * 所有引擎模块（Geometry / Projection / Reconstruction / Animation / Exercise 等）
 * 必须从这里引用坐标系、单位、投影方向与共享数据类型，禁止在组件中重复定义。
 *
 * 坐标系：右手系，Z 轴向上。X = 长度，Y = 宽度/深度（数值小的一侧为前方），Z = 高度。
 * 长度单位：mm（毫米）。显示层如需换算，只做呈现转换，不改变内核数值。
 * 投影制式：第一角投影（GB/T 14692）。主视图 V(x,z) 左上、俯视图 H(x,y) 其正下方、
 *           左视图 W(-y,z) 其正右方；长对正 / 高平齐 / 宽相等由坐标映射保证。
 */
export type { Vec3, Axis, Primitive, Operation, SolidSpec, ParamDef, KnowledgeNote, ViewId, LineType, Point2, Stroke2D, ViewLayout, GuideLine, DrawingStats, Drawing2D, Profile2D } from '../core/types';
export { VIEW_ORDER, VIEW_META, axisVector, centerOf } from '../core/types';
export type { SolidMesh } from '../core/solid';
export type { Exercise, ViewGraphic, ExerciseOption } from '../core/exercise';

/** 长度单位（呈现用） */
export const LENGTH_UNIT = 'mm' as const;

/** 各视图的投射方向（单位向量，指向观察者一侧的反方向） */
export { VIEW_DIRS } from '../core/edges';

/** 第一角投影三视图布局关系（供校验与讲解引用） */
export const PROJECTION_RULES = {
  frontTop: '长对正：主视图与俯视图 X 向长度相等且对正',
  frontLeft: '高平齐：主视图与左视图 Z 向高度相等且平齐',
  topLeft: '宽相等：俯视图 Y 向宽度与左视图宽度相等（经 45° 辅助线传递）',
} as const;

/** 模块间共享的几何计算结果契约：一次重建的完整产物 */
export interface GeometryBundle {
  specId: string;
  specName: string;
  params: Record<string, number>;
  mesh: import('../core/solid').SolidMesh;
  drawing: import('../core/types').Drawing2D;
  builtAt: number;
}
