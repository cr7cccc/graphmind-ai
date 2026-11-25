/**
 * GeometryEngine — 统一几何模型与运算。
 * 唯一入口：SolidSpec + 参数 → 共形水密网格（SolidMesh）。
 * 3D 渲染、特征边提取、投影可见性全部消费同一份网格 —— 统一几何数据源。
 * 内部实现位于 src/core（solid / primitives / meshBuilders），本模块是对外契约。
 */
import { buildSolid, meshVolume, isPointVisible, type SolidMesh } from '../core/solid';
import type { Operation, SolidSpec, Vec3 } from '../core/types';
import type { GeometryBundle } from './spec';
import { buildDrawing } from '../core/drawing';
import { buildCellModel, cellModelToMesh } from '../cells';

export type { SolidMesh };

export interface BuildResult {
  mesh: SolidMesh;
  operations: Operation[];
}

/** 参数校验：越界/缺失返回错误信息（不抛异常，供 UI 即时提示） */
export function validateParams(spec: SolidSpec, params: Record<string, number>): string | null {
  for (const def of spec.params) {
    const v = params[def.key];
    if (typeof v !== 'number' || !isFinite(v)) return `参数 ${def.label} 缺失或非法`;
    const max = def.clampMax ? Math.min(def.max, def.clampMax(params)) : def.max;
    if (v < def.min - 1e-9 || v > max + 1e-9) return `参数 ${def.label} 超出范围 [${def.min}, ${max}] ${def.unit ?? ''}`;
  }
  return null;
}

/** 构建实体（抛出内核错误供上层捕获展示） */
export function build(spec: SolidSpec, params: Record<string, number>): BuildResult {
  // 单元复体规格：几何真值来自阶段03 cells 引擎（占用集合 → B-rep → 共形网格），
  // 与解析图元路径输出同构 SolidMesh，下游渲染/投影/练习无差别消费。
  if (spec.cellBuild) {
    const model = buildCellModel(spec.cellBuild(params));
    if (!model.report.ok) {
      throw new Error(`单元几何审计未通过：${model.report.issues.map((i) => i.message).join('；')}`);
    }
    return { mesh: cellModelToMesh(model), operations: [] };
  }
  const operations = spec.build(params);
  const mesh = buildSolid(operations);
  return { mesh, operations };
}

const CACHE_MAX = 12;
const bundleCache = new Map<string, GeometryBundle>();
const cacheStats = { hits: 0, misses: 0 };

/** 阶段13：几何结果缓存键（规格 + 参数稳定序列化） */
function cacheKey(specId: string, params: Record<string, number>): string {
  return specId + '|' + Object.keys(params).sort().map((k) => `${k}=${params[k]}`).join(',');
}

/** 缓存命中统计（性能实测用） */
export function geometryCacheStats(): { hits: number; misses: number; size: number } {
  return { ...cacheStats, size: bundleCache.size };
}

export function clearGeometryCache(): void {
  bundleCache.clear();
  cacheStats.hits = 0;
  cacheStats.misses = 0;
}

/** 完整重建：网格 + 三视图一次到位（带 LRU 结果缓存，避免同参数重复计算） */
export function buildBundle(spec: SolidSpec, params: Record<string, number>): GeometryBundle {
  const key = cacheKey(spec.id, params);
  const cached = bundleCache.get(key);
  if (cached) {
    cacheStats.hits++;
    bundleCache.delete(key);
    bundleCache.set(key, cached);
    return cached;
  }
  cacheStats.misses++;
  const built = buildBundleUncached(spec, params);
  bundleCache.set(key, built);
  if (bundleCache.size > CACHE_MAX) bundleCache.delete(bundleCache.keys().next().value as string);
  return built;
}

function buildBundleUncached(spec: SolidSpec, params: Record<string, number>): GeometryBundle {
  const { mesh } = build(spec, params);
  return {
    specId: spec.id,
    specName: spec.name,
    params: { ...params },
    mesh,
    drawing: buildDrawing(mesh),
    builtAt: Date.now(),
  };
}

export function volume(mesh: SolidMesh): number {
  return meshVolume(mesh);
}

export function visible(mesh: SolidMesh, point: Vec3, viewDir: Vec3): boolean {
  return isPointVisible(mesh, point, viewDir);
}
