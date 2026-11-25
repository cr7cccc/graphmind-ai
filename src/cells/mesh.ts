/**
 * 网格化适配器（阶段03）— 把单元复体 B-rep 转为统一投影管线所需的 SolidMesh，
 * 并提供 Drawing2D 便捷入口。任何单元模型变化都会经同一三角网格改变投影结果，
 * 不存在独立的“三维示意图”或预制二维图片。
 *
 * 三角化：逐面片在 (u,v) 平面基内 earcut（支持孔环），三角形定向校正为
 * 与面外法向一致；顶点全局共享（网格参考），相邻面片边界顶点索引一致，
 * 因而三角网格天然共形、水密（审计另行验证每条网格边恰用 2 次）。
 */
import { BufferAttribute, BufferGeometry } from 'three';
import { MeshBVH } from 'three-mesh-bvh';
import earcut from 'earcut';
import type { SolidMesh } from '../core/solid';
import { buildDrawing } from '../core/drawing';
import type { Drawing2D, Vec3 } from '../core/types';
import { enclosedThroughAxes } from './centerlines';
import type { CellModelResult, CellFace } from './types';
import { planeBasis } from './boundary';

interface TriangulatedFace {
  /** 局部序号（面内顶点序）→ 全局顶点 id */
  ids: number[];
  tris: number[];
}

function triangulateFace(face: CellFace, model: CellModelResult): TriangulatedFace {
  const basis = planeBasis(face.axis, face.sign);
  const outer = face.loops.find((l) => l.kind === 'outer');
  if (!outer) throw new Error(`面 ${face.id} 缺少外环，无法三角化`);
  const outerCount = face.loops.filter((l) => l.kind === 'outer').length;
  if (outerCount !== 1) throw new Error(`面 ${face.id} 外环数 ${outerCount} ≠ 1，无法三角化`);

  const loops = [outer, ...face.loops.filter((l) => l.kind === 'hole')];
  const flat: number[] = [];
  const holeStarts: number[] = [];
  const ids: number[] = [];
  const uv: [number, number][] = [];
  for (let li = 0; li < loops.length; li++) {
    if (li > 0) holeStarts.push(ids.length);
    for (const vid of loops[li].vertices) {
      const g = model.vertices[vid].grid;
      const u = g[basis.u];
      const v = g[basis.v];
      flat.push(u, v);
      uv.push([u, v]);
      ids.push(vid);
    }
  }
  const raw = earcut(flat, holeStarts.length ? holeStarts : undefined, 2);
  const tris: number[] = [];
  for (let i = 0; i < raw.length; i += 3) {
    let a = raw[i];
    let b = raw[i + 1];
    let c = raw[i + 2];
    const [au, av] = uv[a];
    const [bu, bv] = uv[b];
    const [cu, cv] = uv[c];
    const area2 = (bu - au) * (cv - av) - (cu - au) * (bv - av);
    if (Math.abs(area2) < 1e-12) continue; // 退化三角形跳过（不应出现）
    if (area2 < 0) [b, c] = [c, b]; // 统一为与外法向一致的逆时针
    tris.push(ids[a], ids[b], ids[c]);
  }
  return { ids, tris };
}

/** 单元复体 → 共形三角网格（统一投影/渲染数据源） */
export function cellModelToMesh(model: CellModelResult): SolidMesh {
  const { solid, vertices, faces } = model;
  if (vertices.length === 0 || faces.length === 0) {
    throw new Error('非法几何：边界为空，无法网格化');
  }
  const positions = new Float32Array(vertices.length * 3);
  for (const vtx of vertices) {
    positions[vtx.id * 3] = vtx.p[0];
    positions[vtx.id * 3 + 1] = vtx.p[1];
    positions[vtx.id * 3 + 2] = vtx.p[2];
  }

  const tris: number[] = [];
  for (const face of faces) {
    const t = triangulateFace(face, model);
    tris.push(...t.tris);
  }
  const triangles = new Uint32Array(tris);

  // 顶点法向：按相邻面片面积加权的面法向平均（渲染用；投影可见性用三角形法向独立计算）
  const normals = new Float32Array(vertices.length * 3);
  for (const face of faces) {
    const w = Math.max(face.areaMm2, 1e-9);
    for (const loop of face.loops) {
      for (const vid of loop.vertices) {
        normals[vid * 3] += face.normal[0] * w;
        normals[vid * 3 + 1] += face.normal[1] * w;
        normals[vid * 3 + 2] += face.normal[2] * w;
      }
    }
  }
  for (let i = 0; i < normals.length; i += 3) {
    const len = Math.hypot(normals[i], normals[i + 1], normals[i + 2]) || 1;
    normals[i] /= len;
    normals[i + 1] /= len;
    normals[i + 2] /= len;
  }

  const min: Vec3 = [Infinity, Infinity, Infinity];
  const max: Vec3 = [-Infinity, -Infinity, -Infinity];
  for (let i = 0; i < positions.length; i += 3) {
    for (let k = 0; k < 3; k++) {
      const val = positions[i + k];
      if (val < min[k]) min[k] = val;
      if (val > max[k]) max[k] = val;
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

  return {
    positions,
    triangles,
    geometry,
    bvh,
    bvhGeometry,
    bbox: { min, max },
    scale,
    // 单元复体不是解析图元序列，故 operations 为空；几何真值是 CellSolid 本身
    operations: [],
    // 中心线由同一占用集合派生（贯通且被材料包围的方孔），不引入第二套数据
    centerSeeds: enclosedThroughAxes(solid),
  };
}

/** 单元复体 → 三视图（同一网格经既有投影管线，验证投影随模型同步） */
export function cellModelToDrawing(model: CellModelResult): Drawing2D {
  return buildDrawing(cellModelToMesh(model));
}

/** 导出单元边长供测试/文档引用 */
export function modelDimsMm(model: CellModelResult): Vec3 {
  const { dims, cellSize } = model.solid;
  return [dims.nx * cellSize, dims.ny * cellSize, dims.nz * cellSize];
}