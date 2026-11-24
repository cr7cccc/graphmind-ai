/**
 * 中心线（细点画线）生成：来自图元元数据（回转轴线、孔轴线、球心），
 * 与轮廓线共享同一几何数据源。轴线 ∥ 视线时画中心十字，否则画轴线投影。
 */
import type { Operation, Vec3 } from './types';
import { axisVector, centerOf } from './types';

export interface CenterFeature {
  kind: 'axis' | 'sphere';
  center: Vec3;
  a?: Vec3;
  b?: Vec3;
  axis?: Vec3;
  radius: number;
}

function mapCenter(cx: number, cy: number, w: number, axis: 'x' | 'y' | 'z'): Vec3 {
  if (axis === 'y') return [cx, w, cy];
  if (axis === 'x') return [w, cx, cy];
  return [cx, cy, w];
}

export function centerFeatures(operations: Operation[]): CenterFeature[] {
  const out: CenterFeature[] = [];
  for (const op of operations) {
    const p = op.primitive;
    if (p.kind === 'sphere') {
      out.push({ kind: 'sphere', center: centerOf(p), radius: p.radius });
    } else if (p.kind === 'cylinder' || p.kind === 'cone' || p.kind === 'prism') {
      const c = centerOf(p);
      const ax = axisVector(p.axis);
      const h = p.height / 2;
      out.push({
        kind: 'axis',
        center: c,
        a: [c[0] - ax[0] * h, c[1] - ax[1] * h, c[2] - ax[2] * h],
        b: [c[0] + ax[0] * h, c[1] + ax[1] * h, c[2] + ax[2] * h],
        axis: ax,
        radius: p.radius,
      });
    } else if (p.kind === 'slottedCylinder') {
      out.push({
        kind: 'axis',
        center: [0, 0, p.height / 2],
        a: [0, 0, 0],
        b: [0, 0, p.height],
        axis: [0, 0, 1],
        radius: p.radius,
      });
    } else if (p.kind === 'extrude') {
      const axis = p.axis ?? 'z';
      const ax = axisVector(axis);
      for (const hole of p.profile.holes) {
        let cx = 0, cy = 0;
        for (const [x, y] of hole) {
          cx += x;
          cy += y;
        }
        cx /= hole.length;
        cy /= hole.length;
        let rMean = 0;
        for (const [x, y] of hole) rMean += Math.hypot(x - cx, y - cy);
        rMean /= hole.length;
        // 仅圆形孔生成轴线中心线
        let variance = 0;
        for (const [x, y] of hole) variance += (Math.hypot(x - cx, y - cy) - rMean) ** 2;
        if (Math.sqrt(variance / hole.length) > rMean * 0.02) continue;
        out.push({
          kind: 'axis',
          center: mapCenter(cx, cy, (p.from + p.to) / 2, axis),
          a: mapCenter(cx, cy, p.from, axis),
          b: mapCenter(cx, cy, p.to, axis),
          axis: ax,
          radius: rMean,
        });
      }
    }
  }
  return out;
}