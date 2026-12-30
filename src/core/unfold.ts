/** 第一角展开。纸面坐标以 mm 计，V 在 y=0，H 在 z=0，W 在 x=0。
 *  每张投影面只做刚性旋转。用同一正交相机投射网格实体与原图笔画，末帧为原图坐标。 */
import type { GeometryBundle } from '../engines/spec';
import { VIEW_ORDER, type Point2, type Vec3, type ViewId, type Stroke2D } from './types';

export const UNFOLD_STOPS = [0, 18, 50, 82, 100] as const;
type Matrix = [number,number,number,number,number,number];
type Rect = { x: number; y: number; w: number; h: number };
const radians = Math.PI / 180;

function face(x: number, y: number, w: number, h: number, ink: Stroke2D[]) {
  return { x, y, w, h, ink, corners: [{x,y}, {x:x+w,y}, {x:x+w,y:y+h}, {x,y:y+h}] };
}

export function unfoldPlan({ drawing, mesh }: GeometryBundle) {
  const { front, top, left } = drawing.views;
  const { min, max } = mesh.bbox;
  const x = (front.x + front.w + left.x) / 2;
  const y = (front.y + front.h + top.y) / 2;
  const offset: Vec3 = [front.x - x - min[0], y - top.y - max[1], y - front.y - max[2]];
  // 共用三条铰线。面板外缘同时包住中心线外伸与 45° 转向线。
  const ink: Record<ViewId, Stroke2D[]> = { front: [], top: [], left: [] };
  let x0 = front.x, y0 = front.y, depth = top.y + top.h - y;
  for (const line of drawing.strokes) {
    ink[line.view].push(line);
    for (const p of line.points) {
      x0 = Math.min(x0, p.x);
      y0 = Math.min(y0, p.y);
      depth = Math.max(depth, p.x - x, p.y - y);
    }
  }
  x0 -= 9;
  y0 -= 9;
  depth += 9;
  const faces = {
    front: face(x0, y0, x-x0, y-y0, ink.front),
    top: face(x0, y, x-x0, depth, ink.top),
    left: face(x, y0, depth, y-y0, ink.left),
  };
  const align = drawing.guides.filter(g => g.kind === 'align');
  const links = [
    { label: '长对正', value: front.w, guides: align.filter(g => g.points[0].x === g.points[1].x) },
    { label: '高平齐', value: front.h, guides: align.filter(g => g.points[0].y === g.points[1].y) },
    { label: '宽相等', value: top.h, guides: drawing.guides.filter(g => g.kind !== 'align') },
  ];
  // 取最靠近观察者的真实网格顶点。三条投射线共用此顶点，不假定包围盒角点在实体上。
  const pos = mesh.positions;
  let best = -Infinity, index = 0;
  const eye = eyeVector(1);
  for (let i = 0; i < pos.length; i += 3) {
    const d = pos[i]*eye[0] + pos[i+1]*eye[1] + pos[i+2]*eye[2];
    if (d > best) { index = i; best = d; }
  }
  const xyz: Vec3 = [pos[index]+offset[0], pos[index+1]+offset[1], pos[index+2]+offset[2]];
  const sample = {
    xyz, front: { x:x+xyz[0], y:y-xyz[2] }, top: { x:x+xyz[0], y:y-xyz[1] }, left: { x:x-xyz[1], y:y-xyz[2] },
  };
  return { pivot: {x,y}, offset, faces, links, sample };
}
export type UnfoldPlan = ReturnType<typeof unfoldPlan>;

function ease(t: number, start: number, end: number) {
  const f = Math.min(1, Math.max(0, (t - start) / (end - start)));
  return f * f * (3 - 2*f);
}

function axes(hAngle: number, wAngle: number): Record<ViewId,[Vec3,Vec3]> {
  const h = hAngle * radians, w = wAngle * radians;
  const right: Vec3 = [1,0,0], down: Vec3 = [0,0,-1];
  return {
    front: [right, down],
    top: [right, hAngle === 90 ? down : [0, -Math.cos(h), -Math.sin(h)]],
    left: [wAngle === 90 ? right : [Math.sin(w), -Math.cos(w), 0], down],
  };
}

export function sheetPoint(plan: UnfoldPlan, frame: UnfoldFrame, view: ViewId, p: Point2): Vec3 {
  const [u,v] = frame.basis[view];
  const a = p.x - plan.pivot.x, b = p.y - plan.pivot.y;
  return [u[0]*a + v[0]*b, u[1]*a + v[1]*b, u[2]*a + v[2]*b];
}

export function screenPoint(frame: Pick<UnfoldFrame,'matrix'>, view: ViewId, p: Point2): Point2 {
  const [a,b,c,d,e,f] = frame.matrix[view];
  return { x:a*p.x + c*p.y + e, y:b*p.x + d*p.y + f };
}

export interface UnfoldFrame {
  hAngle: number; wAngle: number; solid: number;
  yaw: number; pitch: number; eye: Vec3;
  basis: ReturnType<typeof axes>;
  matrix: Record<ViewId, Matrix>;
  box: Rect;
}

function eyeVector(turn: number): Vec3 {
  const yaw = 36*radians*turn, pitch = 28*radians*turn;
  return [-Math.sin(yaw)*Math.cos(pitch), -Math.cos(yaw)*Math.cos(pitch), Math.sin(pitch)];
}

export function unfoldFrame(plan: UnfoldPlan, progress: number): UnfoldFrame {
  const t = Number.isFinite(progress) ? progress : 0;
  const [start, hide, hEnd, wEnd, finish] = UNFOLD_STOPS;
  const hAngle = 90 * ease(t, hide, hEnd), wAngle = 90 * ease(t, hEnd, wEnd);
  const solid = 1 - ease(t, start, hide);
  const turn = 1 - ease(t, wEnd, finish);
  const yaw = 36 * radians * turn, pitch = 28 * radians * turn;
  const cy = Math.cos(yaw), sy = Math.sin(yaw), cp = Math.cos(pitch), sp = Math.sin(pitch);
  const eye = eyeVector(turn);
  const project = ([x,y,z]: Vec3) => [cy*x - sy*y, -sp*(sy*x + cy*y) - cp*z];
  const basis = axes(hAngle,wAngle);
  const matrix = {} as Record<ViewId, Matrix>;
  const { x, y } = plan.pivot;
  let l=x, r=x, top=y, bottom=y;
  for (const view of VIEW_ORDER) {
    // 一帧只计算三组矩阵，原始 SVG 图线、线型、闭合性不随播放重新采样。
    const [a,b] = project(basis[view][0]), [c,d] = project(basis[view][1]);
    matrix[view] = [a,b,c,d, x-a*x-c*y, y-b*x-d*y];
    for (const p of plan.faces[view].corners) {
      const q = screenPoint({matrix},view,p);
      l = Math.min(l,q.x); r = Math.max(r,q.x);
      top = Math.min(top,q.y); bottom = Math.max(bottom,q.y);
    }
  }
  const pad = Math.max(4, .035 * Math.max(r-l,bottom-top));
  return { hAngle, wAngle, solid, yaw, pitch, eye, basis, matrix,
    box: { x:l-pad, y:top-pad, w:r-l+2*pad, h:bottom-top+2*pad } };
}
