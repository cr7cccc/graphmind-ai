/**
 * 实体构建：Operation[] → 共形水密三角网格（焊接顶点 + 一致定向 + 平滑法线）。
 * 几何内核采用解析共形构建（见 meshBuilders / primitives），保证特征边提取数学正确。
 * 同一份网格同时供 3D 渲染、特征边提取与 BVH 可见性射线 —— 统一几何数据源。
 */
import { BufferAttribute, BufferGeometry, DoubleSide, Ray, Vector3 } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import type { Operation, Vec3 } from './types';
import type { CenterFeature } from './centerlines';
import { primitiveGeometry } from './primitives';

export interface SolidMesh {
  positions: Float32Array;
  triangles: Uint32Array;
  geometry: BufferGeometry;
  bvh: MeshBVH;
  bvhGeometry: BufferGeometry;
  bbox: { min: Vec3; max: Vec3 };
  scale: number;
  operations: Operation[];
  /** 单元复体等“非解析图元序列”的几何，由占用集合派生的中心线特征（与轮廓同源） */
  centerSeeds?: CenterFeature[];
}

const WELD_PRECISION = 1e4;

/** 收集所有 add 图元的三角 soup（共形构建器输出边界精确一致） */
function collectSoup(operations: Operation[]): Float32Array {
  const chunks: number[] = [];
  for (const op of operations) {
    if (op.op !== 'add') {
      throw new Error('共形几何内核当前支持 add 运算（孔/槽已在轮廓中表达）；subtract 暂不支持');
    }
    const g = primitiveGeometry(op.primitive);
    const pos = g.getAttribute('position') as BufferAttribute;
    const idx = g.getIndex();
    if (idx) {
      for (let i = 0; i < idx.count; i++) {
        const vi = idx.getX(i);
        chunks.push(pos.getX(vi), pos.getY(vi), pos.getZ(vi));
      }
    } else {
      for (let i = 0; i < pos.count; i++) chunks.push(pos.getX(i), pos.getY(i), pos.getZ(i));
    }
    g.dispose();
  }
  return new Float32Array(chunks);
}

function weld(soup: Float32Array): { positions: Float32Array; triangles: Uint32Array } {
  const map = new Map<string, number>();
  const verts: number[] = [];
  const tris: number[] = [];
  const remap = (vi: number): number => {
    const x = soup[vi * 3], y = soup[vi * 3 + 1], z = soup[vi * 3 + 2];
    const key = `${Math.round(x * WELD_PRECISION)},${Math.round(y * WELD_PRECISION)},${Math.round(z * WELD_PRECISION)}`;
    let id = map.get(key);
    if (id === undefined) {
      id = verts.length / 3;
      map.set(key, id);
      verts.push(x, y, z);
    }
    return id;
  };
  for (let t = 0; t < soup.length / 9; t++) {
    const ia = remap(t * 3);
    const ib = remap(t * 3 + 1);
    const ic = remap(t * 3 + 2);
    if (ia === ib || ib === ic || ia === ic) continue;
    tris.push(ia, ib, ic);
  }
  return { positions: new Float32Array(verts), triangles: new Uint32Array(tris) };
}

function signedVolume(p: Float32Array, t: Uint32Array): number {
  let vol = 0;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ax = p[a], ay = p[a + 1], az = p[a + 2];
    const bx = p[b], by = p[b + 1], bz = p[b + 2];
    const cx = p[c], cy = p[c + 1], cz = p[c + 2];
    vol += (ax * (by * cz - bz * cy) - ay * (bx * cz - bz * cx) + az * (bx * cy - by * cx)) / 6;
  }
  return vol;
}

/** BFS 统一定向：共享边两侧遍历方向相反；再按体积符号保证外法线朝外。 */
function makeOrientable(p: Float32Array, t: Uint32Array): void {
  const faceCount = t.length / 3;
  const edgeMap = new Map<string, { f: number; forward: boolean }[]>();
  for (let f = 0; f < faceCount; f++) {
    for (let e = 0; e < 3; e++) {
      const u = t[f * 3 + e];
      const v = t[f * 3 + ((e + 1) % 3)];
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      if (!edgeMap.has(key)) edgeMap.set(key, []);
      edgeMap.get(key)!.push({ f, forward: u < v });
    }
  }
  const sign = new Int8Array(faceCount);
  const stack = [0];
  sign[0] = 1;
  while (stack.length) {
    const f = stack.pop()!;
    for (let e = 0; e < 3; e++) {
      const u = t[f * 3 + e];
      const v = t[f * 3 + ((e + 1) % 3)];
      const key = u < v ? `${u}_${v}` : `${v}_${u}`;
      const ff = u < v;
      for (const nb of edgeMap.get(key) ?? []) {
        if (nb.f === f || sign[nb.f] !== 0) continue;
        sign[nb.f] = ff === nb.forward ? -sign[f] : sign[f];
        stack.push(nb.f);
      }
    }
  }
  for (let f = 0; f < faceCount; f++) {
    if (sign[f] < 0) {
      const tmp = t[f * 3 + 1];
      t[f * 3 + 1] = t[f * 3 + 2];
      t[f * 3 + 2] = tmp;
    }
  }
  if (signedVolume(p, t) < 0) {
    for (let f = 0; f < faceCount; f++) {
      const tmp = t[f * 3 + 1];
      t[f * 3 + 1] = t[f * 3 + 2];
      t[f * 3 + 2] = tmp;
    }
  }
}

function smoothNormals(p: Float32Array, t: Uint32Array): Float32Array {
  const n = new Float32Array(p.length);
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    const ux = p[b] - p[a], uy = p[b + 1] - p[a + 1], uz = p[b + 2] - p[a + 2];
    const vx = p[c] - p[a], vy = p[c + 1] - p[a + 1], vz = p[c + 2] - p[a + 2];
    const nx = uy * vz - uz * vy, ny = uz * vx - ux * vz, nz = ux * vy - uy * vx;
    for (const k of [a, b, c]) {
      n[k] += nx;
      n[k + 1] += ny;
      n[k + 2] += nz;
    }
  }
  for (let i = 0; i < n.length; i += 3) {
    const len = Math.hypot(n[i], n[i + 1], n[i + 2]) || 1;
    n[i] /= len;
    n[i + 1] /= len;
    n[i + 2] /= len;
  }
  return n;
}

export function buildSolid(operations: Operation[]): SolidMesh {
  if (operations.length === 0) throw new Error('几何数据源为空：至少需要一个 add 运算');
  const soup = collectSoup(operations);
  const { positions, triangles } = weld(soup);
  makeOrientable(positions, triangles);
  const normals = smoothNormals(positions, triangles);

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const v = positions[i + k];
      if (v < min[k]) min[k] = v;
      if (v > max[k]) max[k] = v;
    }
  }
  const scale = Math.hypot(max[0] - min[0], max[1] - min[1], max[2] - min[2]) || 1;

  const geometry = new BufferGeometry();
  geometry.setAttribute('position', new BufferAttribute(positions, 3));
  geometry.setAttribute('normal', new BufferAttribute(normals, 3));
  geometry.setIndex(new BufferAttribute(triangles, 1));

  const bvhGeometry = new BufferGeometry();
  bvhGeometry.setAttribute('position', new BufferAttribute(positions, 3));
  bvhGeometry.setIndex(new BufferAttribute(triangles, 1));
  const bvh = new MeshBVH(bvhGeometry);

  return { positions, triangles, geometry, bvh, bvhGeometry, bbox: { min, max }, scale, operations };
}

export function meshVolume(mesh: SolidMesh): number {
  return Math.abs(signedVolume(mesh.positions, mesh.triangles));
}

const _origin = new Vector3();
const _dir = new Vector3();
const _ray = new Ray();

/** 可见性判定：表面点沿视线偏移 eps 发射射线，命中其他表面则被遮挡。 */
export function isPointVisible(mesh: SolidMesh, point: Vec3, viewDir: Vec3): boolean {
  const eps = mesh.scale * 1e-3;
  _origin.set(point[0] + viewDir[0] * eps, point[1] + viewDir[1] * eps, point[2] + viewDir[2] * eps);
  _dir.set(viewDir[0], viewDir[1], viewDir[2]);
  _ray.set(_origin, _dir);
  const hit = mesh.bvh.raycastFirst(_ray, DoubleSide);
  return !(hit && hit.distance > eps * 2);
}