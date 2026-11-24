/**
 * ProjectionEngine — 正投影与可见性计算。
 * 消费 GeometryEngine 的 SolidMesh，产出 Drawing2D（GB 线型、三等关系布局、
 * 逐笔顺序）与单个视图 ViewGraphic。所有 2D 图样（工作台图纸、练习选项、
 * 读图反求输入）必须经由本模块，禁止组件自行投影。
 */
import { buildDrawing } from '../core/drawing';
import { extractView, type ViewGraphic, type Exercise } from '../core/exercise';
import { extractViewPolylines, extractCreasePolylines, type Polyline3D } from '../core/edges';
import type { Drawing2D, ViewId } from './spec';
import type { SolidMesh } from '../core/solid';

export type { ViewGraphic };

export { extractView as extractViewGraphic };

/** 全量三视图投影 */
export function project(mesh: SolidMesh): Drawing2D {
  return buildDrawing(mesh);
}

/** 某视图的特征折线（3D 棱线叠加 / 联动高亮复用） */
export function viewPolylines(mesh: SolidMesh, view: ViewId): Polyline3D[] {
  return extractViewPolylines(mesh, view);
}

export function creasePolylines(mesh: SolidMesh): Polyline3D[] {
  return extractCreasePolylines(mesh);
}

/** 视图签名（量化）：用于练习干扰项去重与读图反求比对 */
export { generateExercise as generateExerciseDraft } from '../core/exercise';
export type { Exercise };
