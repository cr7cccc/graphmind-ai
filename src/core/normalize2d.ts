/**
 * 阶段11 — 学生绘制线段的几何标准化。
 * 端点方向归一化 → 共线合并（重叠/邻接）→ 重复清理 → 误差容限 snap。
 * 目的：绘制顺序/方向/重复笔不影响判题。
 */
import type { Point2 } from './types';

export interface RawSeg {
  a: Point2;
  b: Point2;
  type: 'visible' | 'hidden' | 'center';
}

export interface NormSeg extends RawSeg {
  /** 规范化后长度 */
  len: number;
}

function lex(a: Point2, b: Point2): number {
  if (a.x !== b.x) return a.x - b.x;
  return a.y - b.y;
}

/** 端点方向归一化 + 零长去除 */
export function normalizeDirection(segs: RawSeg[], tol = 0.01): NormSeg[] {
  const out: NormSeg[] = [];
  for (const s of segs) {
    let a = { ...s.a };
    let b = { ...s.b };
    if (lex(b, a) < 0) [a, b] = [b, a];
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    if (len < tol) continue;
    out.push({ a, b, type: s.type, len });
  }
  return out;
}

/** 共线合并：同向、垂直距离 <= tol、投影区间重叠或邻接(gap <= tol) 合并 */
export function mergeCollinearSegs(segs: NormSeg[], tol = 0.6): NormSeg[] {
  const out = segs.slice();
  for (let pass = 0; pass < 6; pass++) {
    let changed = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const A = out[i];
        const B = out[j];
        if (A.type !== B.type) continue;
        const ax = (A.b.x - A.a.x) / A.len;
        const ay = (A.b.y - A.a.y) / A.len;
        const bx = (B.b.x - B.a.x) / B.len;
        const by = (B.b.y - B.a.y) / B.len;
        if (Math.abs(ax * by - ay * bx) > 0.02) continue;
        const dist = Math.abs((B.a.x - A.a.x) * ay - (B.a.y - A.a.y) * ax);
        if (dist > tol) continue;
        const t1 = (B.a.x - A.a.x) * ax + (B.a.y - A.a.y) * ay;
        const t2 = (B.b.x - A.a.x) * ax + (B.b.y - A.a.y) * ay;
        const lo = Math.min(0, t1, t2);
        const hi = Math.max(A.len, t1, t2);
        const gap = Math.max(0, Math.min(t1, t2) - A.len);
        if (gap > tol) continue;
        const na = { x: A.a.x + ax * lo, y: A.a.y + ay * lo };
        const nb = { x: A.a.x + ax * hi, y: A.a.y + ay * hi };
        out[i] = { a: na, b: nb, type: A.type, len: hi - lo };
        out.splice(j, 1);
        changed = true;
        break;
      }
      if (changed) break;
    }
    if (!changed) break;
  }
  return out;
}

/** 重复清理：端点容差内视为同一段 */
export function dedupSegs(segs: NormSeg[], tol = 0.6): NormSeg[] {
  const out: NormSeg[] = [];
  for (const s of segs) {
    const dup = out.some((o) => o.type === s.type && Math.hypot(o.a.x - s.a.x, o.a.y - s.a.y) <= tol && Math.hypot(o.b.x - s.b.x, o.b.y - s.b.y) <= tol);
    if (!dup) out.push(s);
  }
  return out;
}

/** 误差容限：端点吸附到容差网格（减少手绘抖动导致的误判） */
export function snapTolerance(segs: RawSeg[], grid = 0.5): NormSeg[] {
  return segs.map((s) => {
    const a = { x: Math.round(s.a.x / grid) * grid, y: Math.round(s.a.y / grid) * grid };
    const b = { x: Math.round(s.b.x / grid) * grid, y: Math.round(s.b.y / grid) * grid };
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    return { a, b, type: s.type, len };
  }).filter((s) => s.len > 0.01);
}

export function normalizeStudent(segs: RawSeg[], tol = 0.6): NormSeg[] {
  return dedupSegs(mergeCollinearSegs(normalizeDirection(segs, 0.01), tol), tol);
}