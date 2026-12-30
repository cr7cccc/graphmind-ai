import type { BufferGeometry } from 'three';
import { toCreasedNormals } from 'three/addons/utils/BufferGeometryUtils.js';

/** 只调整显示法线。相邻面夹角超过 25° 时分开计算，避免直角零件看似倒圆。
 * 与 Viewer3D 面分组用同一阈值。返回独立几何，三角次序不变，拾取仍可回查原面。 */
export const CREASE_ANGLE = 25 * Math.PI / 180;
export function displayGeometry(geometry: BufferGeometry) {
  // toCreasedNormals 仅在输入带索引时自动复制。
  return toCreasedNormals(geometry.index ? geometry : geometry.clone(), CREASE_ANGLE);
}
