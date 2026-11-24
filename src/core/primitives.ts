/**
 * 图元 → 共形三角网格。基本体用 three 内置几何（共形）；
 * 组合体/切割体用解析共形构建器（meshBuilders），边界离散精确一致。
 */
import {
  BoxGeometry,
  BufferGeometry,
  ConeGeometry,
  CylinderGeometry,
  SphereGeometry,
} from 'three';
import type { Primitive } from './types';
import { centerOf } from './types';
import { extrudeGeometry, slottedCylinderGeometry } from './meshBuilders';

const CURVED_SEGMENTS = 96;

export function primitiveGeometry(p: Primitive): BufferGeometry {
  switch (p.kind) {
    case 'extrude':
      return extrudeGeometry(p.profile, p.axis ?? 'z', p.from, p.to);
    case 'slottedCylinder':
      return slottedCylinderGeometry(p.radius, p.height, p.slotWidth, p.slotDepth);
    default:
      break;
  }
  const c = centerOf(p);
  let g: BufferGeometry;
  switch (p.kind) {
    case 'box':
      g = new BoxGeometry(p.size[0], p.size[1], p.size[2]);
      break;
    case 'cylinder':
      g = new CylinderGeometry(p.radius, p.radius, p.height, CURVED_SEGMENTS, 1, false);
      orientAxis(g, p.axis);
      break;
    case 'cone':
      g = new ConeGeometry(p.radius, p.height, CURVED_SEGMENTS, 1, false);
      orientAxis(g, p.axis);
      break;
    case 'sphere':
      g = new SphereGeometry(p.radius, CURVED_SEGMENTS, 64);
      break;
    case 'prism':
      g = new CylinderGeometry(p.radius, p.radius, p.height, p.sides, 1, false, Math.PI / 2);
      orientAxis(g, p.axis);
      break;
    default:
      throw new Error(`未知图元: ${(p as { kind: string }).kind}`);
  }
  g.translate(c[0], c[1], c[2]);
  return g;
}

function orientAxis(g: BufferGeometry, axis: 'x' | 'y' | 'z' | undefined): void {
  if (axis === 'z') g.rotateX(Math.PI / 2);
  else if (axis === 'x') g.rotateZ(-Math.PI / 2);
}