/**
 * ThirdViewSolver — 阶段06：已知两视图 → 第三视图求解与三维候选重建。
 *
 * 严格约束流程（不让模型猜测唯一立体）：
 *  1. 输入两个已知正投影视图（ViewGraphic，mm 或无单位）+ 可选尺寸；统一比例到整数网格 cellSize。
 *  2. 二维投影约束：跨视图包围盒一致性（长对正/高平齐/宽相等，按组合）；不一致 → contradiction。
 *  3. 三维可行域：视觉壳 = 两视图 silhouette 沿各自观察方向拉伸后的交集（整数网格占用）。
 *  4. 候选实体 = 视觉壳 + 受限参数族在**固定包围盒**下的形状参数格（步长 = cellSize）。
 *  5. 筛选：尺寸约束、特征约束（曲面/槽/孔/阶梯）、轮廓与内部棱边/可见/隐藏线签名。
 *  6. 一致性验证：候选完整重建 → 重新投影 → 与原始两视图做几何签名（可见+隐藏，0.5mm 量化）比对；
 *     **只有通过重投影验证的候选才进入结果**。
 *  7. 对验证候选生成缺失视图（第三视图）与差异说明。
 *
 * 搜索边界与预算（显式声明）：
 *  - 空间 = 视觉壳(1) + 15 个受支持规格在输入包围盒下的形状参数格；不支持任意 CSG/曲面自由造型。
 *  - 预算 = maxCandidates 次重投影 与 maxMs 毫秒；超出 → budgetExhausted=true、exhausted=false，
 *    结果**仅在已搜索范围内成立**，不得宣称证明唯一解。
 *  - 穷尽（exhausted=true）仅当全部格点与视觉壳均被评估。
 *
 * 多解：返回全部验证候选并说明差异；用户可补充尺寸/特征约束缩小范围（重新求解）。
 */
import type { Drawing2D, ViewId } from '../core/types';
import { extractView, type ViewGraphic } from '../core/exercise';
import { buildDrawing } from '../core/drawing';
import { buildSolid } from '../core/solid';
import { buildCellModel, cellModelToMesh, createSolid, fillBox, parseCellKey, solidComponentCount, type CellSolid } from '../cells';
import { ALL_MODEL_LIBRARY, defaultParams } from '../core/library';
import type { SolidSpec } from '../core/types';

export type ViewCombo = 'front-top' | 'front-left' | 'top-left';

export const COMBO_META: Record<ViewCombo, { known: [ViewId, ViewId]; missing: ViewId; label: string }> = {
  'front-top': { known: ['front', 'top'], missing: 'left', label: '主视图 + 俯视图 → 左视图' },
  'front-left': { known: ['front', 'left'], missing: 'top', label: '主视图 + 左视图 → 俯视图' },
  'top-left': { known: ['top', 'left'], missing: 'front', label: '俯视图 + 左视图 → 主视图' },
};

export interface SolverViewInput {
  graphic: ViewGraphic;
  /** 坐标是否带 mm 单位；false 且无尺寸时无法统一比例 → insufficient */
  mm: boolean;
}

export interface SolverConstraints {
  /** 可选总体尺寸约束 mm */
  L?: number;
  W?: number;
  H?: number;
  /** 特征约束：是否允许曲面候选 / 必须含槽 / 必须含孔 / 必须含阶梯 */
  allowCurved?: boolean;
  requireSlot?: boolean;
  requireHole?: boolean;
  requireStep?: boolean;
}

export interface SolverBudget {
  maxCandidates?: number;
  maxMs?: number;
}

export interface SolverInput {
  combo: ViewCombo;
  views: Partial<Record<ViewId, SolverViewInput>>;
  cellSize?: number;
  constraints?: SolverConstraints;
  budget?: SolverBudget;
  /** 仅轮廓模式：已知视图未提供虚线时，只比对可见线（多解教学案例） */
  silhouetteOnly?: boolean;
  /** 阶段13：长任务进度回调与取消令牌（返回 false 立即停止） */
  onProgress?: (searched: number) => void;
  shouldContinue?: () => boolean;
}

export interface SolvedCandidate {
  id: string;
  family: string;
  specId: string | null;
  params: Record<string, number>;
  kind: 'hull' | 'parametric';
  /** 缺失视图（重投影验证后生成） */
  missingView: ViewGraphic;
  missingViewId: ViewId;
  /** 完整三视图（供对照/加载） */
  drawing: Drawing2D;
  /** 与首个候选的差异说明 */
  difference: string;
  /** 可加载到工作台的规格（视觉壳候选为 null） */
  load: { specId: string; params: Record<string, number> } | null;
  volumeMm3: number;
}

export type SolverStatus = 'unique' | 'multiple' | 'contradiction' | 'insufficient' | 'unsupported' | 'timeout';

export interface SolverOutcome {
  status: SolverStatus;
  candidates: SolvedCandidate[];
  message: string;
  searched: number;
  budgetExhausted: boolean;
  /** 搜索空间是否被穷尽（未穷尽时结论仅在已搜索范围内成立） */
  exhausted: boolean;
  elapsedMs: number;
  cellSize: number;
  hullCells: number;
  constraintsUsed: string[];
  bbox: { L: number; W: number; H: number };
}

const Q = 2;
const round = (v: number): number => Math.round(v * Q) / Q;

/** 规范化点列：闭合环旋转到字典序最小点并取字典序较小方向；开放线按端点字典序定向 */
function canonPoints(pts: { x: number; y: number }[], closed: boolean): string {
  let seq = pts.map((p) => [round(p.x), round(p.y)] as [number, number]);
  const lex = (a: [number, number][], b: [number, number][]): number => {
    for (let i = 0; i < Math.min(a.length, b.length); i++) {
      if (a[i][0] !== b[i][0]) return a[i][0] - b[i][0];
      if (a[i][1] !== b[i][1]) return a[i][1] - b[i][1];
    }
    return a.length - b.length;
  };
  if (closed && seq.length > 1) {
    const rot = (s: [number, number][]): [number, number][] => {
      let mi = 0;
      for (let i = 1; i < s.length; i++) if (lex([s[i]], [s[mi]]) < 0) mi = i;
      return [...s.slice(mi), ...s.slice(0, mi)];
    };
    seq = rot(seq);
    const rev = rot([...seq].reverse());
    if (lex(rev, seq) < 0) seq = rev;
  } else if (seq.length > 1 && lex([seq[seq.length - 1]], [seq[0]]) < 0) {
    seq = [...seq].reverse();
  }
  return seq.map((p) => `${p[0]},${p[1]}`).join(';');
}

/** 几何签名：仅可见+隐藏（中心线为标注不参与），平移到内容包围盒原点 + 规范化全几何点列 */
export function geoSignature(g: ViewGraphic, visibleOnly = false): string {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of g.strokes) {
    if (s.type === 'center' || (visibleOnly && s.type === 'hidden')) continue;
    for (const p of s.points) {
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
  }
  if (minX === Infinity) return 'empty';
  const parts: string[] = [];
  for (const s of g.strokes) {
    if (s.type === 'center' || (visibleOnly && s.type === 'hidden')) continue;
    const shifted = s.points.map((p) => ({ x: p.x - minX, y: p.y - minY }));
    parts.push(`${s.type}:${s.closed ? 1 : 0}:${canonPoints(shifted, s.closed)}`);
  }
  return `${round(maxX - minX)}x${round(maxY - minY)}|${parts.sort().join('|')}`;
}

function contentBox(g: ViewGraphic): { w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of g.strokes) {
    if (s.type === 'center') continue;
    for (const p of s.points) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  if (x0 === Infinity) return { w: 0, h: 0 };
  return { w: x1 - x0, h: y1 - y0 };
}

/** 视图 silhouette 的整数网格占用（closed 可见环 even-odd 填充；先平移到内容原点） */
function silhouette(g: ViewGraphic, nu: number, nv: number, cell: number): boolean[][] {
  let minX = Infinity, minY = Infinity;
  for (const s of g.strokes) {
    if (s.type === 'center') continue;
    for (const p of s.points) { minX = Math.min(minX, p.x); minY = Math.min(minY, p.y); }
  }
  if (minX === Infinity) return Array.from({ length: nu }, () => new Array<boolean>(nv).fill(false));
  const loops = g.strokes
    .filter((s) => s.type === 'visible' && s.closed)
    .map((s) => s.points.map((p) => ({ x: p.x - minX, y: p.y - minY })));
  const grid: boolean[][] = Array.from({ length: nu }, () => new Array<boolean>(nv).fill(false));
  const inside = (x: number, y: number): boolean => {
    let cnt = 0;
    for (const loop of loops) {
      const n = loop.length;
      for (let i = 0; i < n; i++) {
        const a = loop[i];
        const b = loop[(i + 1) % n];
        if (a.y > y !== b.y > y) {
          const t = (y - a.y) / (b.y - a.y);
          if (x < a.x + t * (b.x - a.x)) cnt++;
        }
      }
    }
    return cnt % 2 === 1;
  };
  for (let u = 0; u < nu; u++) {
    for (let v = 0; v < nv; v++) {
      grid[u][v] = inside((u + 0.5) * cell, (v + 0.5) * cell);
    }
  }
  return grid;
}

interface FamilyGen {
  specId: string;
  family: string;
  curved: boolean;
  tags: { slot?: boolean; hole?: boolean; step?: boolean };
  /** 固定包围盒下的形状参数格（mm） */
  lattice: (b: { L: number; W: number; H: number }, cell: number) => Record<string, number>[];
}

/* ------------------------------------------------------------------ */
/* 视觉壳上的“矩形挖除体”搜索（阶段13 第三轮）                          */
/*                                                                    */
/* 动机：14 个受限参数族的孔/槽位置是写死的（中心方孔、角部缺口等），对   */
/* “长方体在任意位置挖一个矩形腔/槽”这类教材常见形体，召回实测为 0。本搜索 */
/* 不引入新规格，而是从两个已知视图的**真实线坐标**反演切割平面：视图里的 */
/* 每条竖直线/水平线都是形体表面可能所在的位置，只有当挖除体的每个面都落在 */
/* 这些坐标上时它的投影才不会新增视图线，于是候选从“全部子集”压缩到几十盒。 */
/* 每个候选仍走同一道严复验：两个已知视图的完整几何签名逐线相等，不放宽。  */
/* ------------------------------------------------------------------ */

/** 视图局部坐标 → 世界网格下标（第一角映射：x 正向；y、z 在视图内反向） */
function viewGridAxes(view: ViewId): { uAxis: 0 | 1 | 2; uFlip: boolean; vAxis: 0 | 1 | 2; vFlip: boolean } {
  if (view === 'front') return { uAxis: 0, uFlip: false, vAxis: 2, vFlip: true };
  if (view === 'top') return { uAxis: 0, uFlip: false, vAxis: 1, vFlip: true };
  return { uAxis: 1, uFlip: true, vAxis: 2, vFlip: true };
}

/** 提取视图中竖直线（u 轴）与水平线（v 轴）所在的网格下标 */
function lineGridCoords(
  g: ViewGraphic,
  view: ViewId,
  cell: number,
  n: [number, number, number],
): [Set<number>, Set<number>] {
  const { uAxis, uFlip, vAxis, vFlip } = viewGridAxes(view);
  const u = new Set<number>([0, n[uAxis]]);
  const v = new Set<number>([0, n[vAxis]]);
  const idx = (local: number, axis: 0 | 1 | 2, flip: boolean) => {
    const raw = Math.round(local / cell);
    const clamped = Math.min(n[axis], Math.max(0, raw));
    return flip ? n[axis] - clamped : clamped;
  };
  for (const st of g.strokes) {
    const len = st.points.length;
    const sc = st.closed ? len : len - 1;
    for (let i = 0; i < sc; i++) {
      const a = st.points[i], b = st.points[(i + 1) % len];
      const dx = Math.abs(b.x - a.x), dy = Math.abs(b.y - a.y);
      if (dx <= 0.02 && dy > 0.02) u.add(idx(a.x, uAxis, uFlip));
      else if (dy <= 0.02 && dx > 0.02) v.add(idx(a.y, vAxis, vFlip));
    }
  }
  return [u, v];
}

/** 由坐标集合枚举区间（升序、至少 1 格）；始终包含整域以便表示“无挖除” */
function gridIntervals(coords: Set<number>, n: number): [number, number][] {
  const c = [...coords].filter((x) => x >= 0 && x <= n).sort((a, b) => a - b).slice(0, 9);
  const out: [number, number][] = [];
  for (let i = 0; i < c.length; i++) for (let j = i + 1; j < c.length; j++) out.push([c[i], c[j]]);
  if (!out.some(([a, b]) => a === 0 && b === n)) out.push([0, n]);
  return out;
}

const range = (lo: number, hi: number, step: number): number[] => {
  const out: number[] = [];
  for (let v = lo; v <= hi + 1e-9; v += step) out.push(Math.round(v));
  return out;
};

const FAMILIES: FamilyGen[] = [
  {
    specId: 'cell-cuboid', family: '长方体（单元）', curved: false, tags: {},
    lattice: (b) => [{ L: b.L, W: b.W, H: b.H }],
  },
  {
    specId: 'cell-lstep', family: 'L形阶梯体', curved: false, tags: { step: true },
    lattice: (b, c) => range(c, b.H - c, c).map((h2) => ({ L: b.L, W: b.W, H: b.H, h2 })),
  },
  {
    specId: 'cell-double', family: '双阶梯体', curved: false, tags: { step: true },
    lattice: (b) => [{ L: b.L, W: b.W, H: b.H, h2: Math.round((2 * b.H) / 3), h3: Math.round(b.H / 3) }],
  },
  {
    specId: 'cell-notch', family: '矩形缺口体', curved: false, tags: { slot: true },
    lattice: (b, c) => range(c, b.L - c, c).flatMap((nw) => range(c, b.H - c, c).map((nd) => ({ L: b.L, W: b.W, H: b.H, nw, nd }))),
  },
  {
    specId: 'cell-slotted', family: '开槽体', curved: false, tags: { slot: true },
    lattice: (b, c) => range(c, b.L - 2 * c, c).flatMap((sw) => range(c, b.H - c, c).map((sd) => ({ L: b.L, W: b.W, H: b.H, sw, sd }))),
  },
  {
    specId: 'cell-holeplate', family: '带方孔底板', curved: false, tags: { hole: true },
    lattice: (b, c) => range(c, Math.min(b.L, b.W) - 2 * c, c).map((hw) => ({ L: b.L, W: b.W, H: b.H, hw })),
  },
  {
    specId: 'notched-block', family: '矩形切割体（解析）', curved: false, tags: { slot: true },
    lattice: (b, c) => range(c, b.L / 2, c).flatMap((nw) => range(c, b.H - c, c).map((nd) => ({ L: b.L, W: b.W, H: b.H, nw, nd }))),
  },
  {
    specId: 'stepped-block', family: '三级阶梯体（解析）', curved: false, tags: { step: true },
    lattice: (b) => [{ L: b.L, W: b.W, H: b.H }],
  },
  {
    specId: 'cylinder', family: '圆柱', curved: true, tags: {},
    lattice: (b) => [{ r: b.L / 2, h: b.H }],
  },
  {
    specId: 'cone', family: '圆锥', curved: true, tags: {},
    lattice: (b) => [{ r: b.L / 2, h: b.H }],
  },
  {
    specId: 'sphere', family: '球', curved: true, tags: {},
    lattice: (b) => [{ r: b.L / 2 }],
  },
  {
    specId: 'hex-prism', family: '正六棱柱', curved: false, tags: {},
    lattice: (b) => [{ R: b.L / 2, H: b.H }],
  },
  {
    specId: 'slotted-cylinder', family: '开槽圆柱', curved: true, tags: { slot: true },
    lattice: (b, c) => range(c, b.L - 2 * c, c).flatMap((w) => range(c, b.H - c, c).map((d) => ({ r: b.L / 2, h: b.H, w, d }))),
  },
  {
    specId: 'cell-corner', family: '立角切块', curved: false, tags: { slot: true },
    lattice: (b, c) => range(c, b.L - c, c).flatMap((cw) => range(c, b.W - c, c).map((cd) => ({ L: b.L, W: b.W, H: b.H, cw, cd }))),
  },
  {
    specId: 'cell-double-notch', family: '双层缺口体', curved: false, tags: { slot: true },
    lattice: (b, c) => range(c, b.L / 2, c).flatMap((nw) => range(c, b.H - c, c).flatMap((nd) => range(c, b.L / 2, c).flatMap((nw2) => range(c, b.H - c, c).map((nd2) => ({ L: b.L, W: b.W, H: b.H, nw, nd, nw2, nd2 }))))),
  },
  {
    specId: 'cell-cavity', family: '内腔体', curved: false, tags: { hole: true },
    lattice: (b, c) => range(c, b.L - 2 * c, c).flatMap((cw) => range(c, b.W - 2 * c, c).flatMap((cd) => range(c, b.H - 2 * c, c).map((ch) => ({ L: b.L, W: b.W, H: b.H, cw, cd, ch })))),
  },
  {
    specId: 'hole-plate', family: '带圆孔底板', curved: true, tags: { hole: true },
    lattice: (b, c) => range(c, Math.min(b.L, b.W) / 2 - c, c).map((r) => ({ L: b.L, W: b.W, H: b.H, r })),
  },
];

function specOf(id: string): SolidSpec | undefined {
  return ALL_MODEL_LIBRARY.find((s) => s.id === id);
}

function drawingOfSpec(spec: SolidSpec, params: Record<string, number>): Drawing2D {
  if (spec.cellBuild) {
    const model = buildCellModel(spec.cellBuild(params));
    return buildDrawing(cellModelToMesh(model));
  }
  return buildDrawing(buildSolid(spec.build(params)));
}

function volumeOfSpec(spec: SolidSpec, params: Record<string, number>): number {
  if (spec.cellBuild) {
    const m = buildCellModel(spec.cellBuild(params));
    return m.report.volumeCellsMm3;
  }
  const mesh = buildSolid(spec.build(params));
  let vol = 0;
  const p = mesh.positions;
  const t = mesh.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const a = t[i] * 3, b = t[i + 1] * 3, c = t[i + 2] * 3;
    vol += (p[a] * (p[b + 1] * p[c + 2] - p[b + 2] * p[c + 1]) - p[a + 1] * (p[b] * p[c + 2] - p[b + 2] * p[c]) + p[a + 2] * (p[b] * p[c + 1] - p[b + 1] * p[c])) / 6;
  }
  return Math.abs(vol);
}

function describeView(g: ViewGraphic): string {
  const closed = g.strokes.filter((s) => s.type === 'visible' && s.closed);
  const circle = closed.some((s) => s.points.length >= 30);
  const hidden = g.strokes.filter((s) => s.type === 'hidden').length;
  const box = contentBox(g);
  if (circle) return `含圆轮廓（回转体），${box.w.toFixed(0)}×${box.h.toFixed(0)} mm，隐藏线 ${hidden} 笔`;
  return `矩形/多边形轮廓 ${box.w.toFixed(0)}×${box.h.toFixed(0)} mm，可见闭合环 ${closed.length}，隐藏线 ${hidden} 笔`;
}

export function solveThirdView(input: SolverInput): SolverOutcome {
  const t0 = Date.now();
  const cell = input.cellSize ?? 10;
  const maxCandidates = input.budget?.maxCandidates ?? 4000;
  const maxMs = input.budget?.maxMs ?? 8000;
  const cons = input.constraints ?? {};
  const meta = COMBO_META[input.combo];
  const [vA, vB] = meta.known;
  const inA = input.views[vA];
  const inB = input.views[vB];
  const constraintsUsed: string[] = [`组合=${meta.label}`, `网格=${cell} mm`];

  const base: Omit<SolverOutcome, 'status' | 'candidates' | 'message'> = {
    searched: 0, budgetExhausted: false, exhausted: false, elapsedMs: 0,
    cellSize: cell, hullCells: 0, constraintsUsed, bbox: { L: 0, W: 0, H: 0 },
  };
  const fail = (status: SolverStatus, message: string): SolverOutcome => ({
    ...base, status, candidates: [], message, elapsedMs: Date.now() - t0,
  });

  if (!inA || !inB) return fail('insufficient', `缺少已知视图：需要 ${vA} 与 ${vB} 两个正投影视图。`);
  const gA = inA.graphic;
  const gB = inB.graphic;
  const visA = gA.strokes.filter((s) => s.type === 'visible').length;
  const visB = gB.strokes.filter((s) => s.type === 'visible').length;
  if (visA === 0 || visB === 0) return fail('insufficient', '已知视图不含可见轮廓，信息不足，无法建立投影约束。');
  if ((!inA.mm || !inB.mm) && cons.L === undefined && cons.W === undefined && cons.H === undefined) {
    return fail('insufficient', '视图坐标无单位且未提供尺寸，无法统一坐标比例；请补充总体尺寸（L/W/H）。');
  }

  const bA = contentBox(gA);
  const bB = contentBox(gB);
  // 统一比例后的包围盒（mm）：由组合决定各轴来源
  let L = 0, W = 0, H = 0;
  if (input.combo === 'front-top') { L = bA.w; H = bA.h; W = bB.h; }
  else if (input.combo === 'front-left') { L = bA.w; H = bA.h; W = bB.w; }
  else { L = bA.w; W = bA.h; H = bB.h; }
  if (cons.L !== undefined) { L = cons.L; constraintsUsed.push(`L=${cons.L}`); }
  if (cons.W !== undefined) { W = cons.W; constraintsUsed.push(`W=${cons.W}`); }
  if (cons.H !== undefined) { H = cons.H; constraintsUsed.push(`H=${cons.H}`); }
  if (L <= 0 || W <= 0 || H <= 0) return fail('insufficient', '推导的总体尺寸非正，输入视图可能为空或比例错误。');

  // 跨视图一致性（长对正/高平齐/宽相等）
  const tol = 0.75;
  if (input.combo === 'front-top' && Math.abs(bA.w - bB.w) > tol) {
    return fail('contradiction', `长对正破坏：主视图长 ${bA.w.toFixed(1)} ≠ 俯视图长 ${bB.w.toFixed(1)} mm，两视图不可能来自同一物体。`);
  }
  if (input.combo === 'front-left' && Math.abs(bA.h - bB.h) > tol) {
    return fail('contradiction', `高平齐破坏：主视图高 ${bA.h.toFixed(1)} ≠ 左视图高 ${bB.h.toFixed(1)} mm。`);
  }
  if (input.combo === 'top-left' && Math.abs(bA.h - bB.w) > tol) {
    return fail('contradiction', `宽相等破坏：俯视图宽 ${bA.h.toFixed(1)} ≠ 左视图宽 ${bB.w.toFixed(1)} mm。`);
  }
  if (cons.L !== undefined && Math.abs(bA.w - cons.L) > tol && input.combo !== 'top-left') {
    return fail('contradiction', `补充尺寸 L=${cons.L} 与视图读数 ${bA.w.toFixed(1)} 矛盾。`);
  }
  // 其余补充尺寸与视图读数交叉校验
  const reading: Record<'L' | 'W' | 'H', number> =
    input.combo === 'front-top' ? { L: bA.w, W: bB.h, H: bA.h }
      : input.combo === 'front-left' ? { L: bA.w, W: bB.w, H: bA.h }
        : { L: bA.w, W: bA.h, H: bB.h };
  for (const k of ['L', 'W', 'H'] as const) {
    const v = cons[k];
    if (v !== undefined && Math.abs(reading[k] - v) > tol) {
      return fail('contradiction', `补充尺寸 ${k}=${v} 与视图读数 ${reading[k].toFixed(1)} mm 矛盾。`);
    }
  }

  const bbox = { L, W, H };
  const nx = Math.max(1, Math.round(L / cell));
  const ny = Math.max(1, Math.round(W / cell));
  const nz = Math.max(1, Math.round(H / cell));

  // 视觉壳（三维可行域）
  const sigTargetA = geoSignature(gA, input.silhouetteOnly);
  const sigTargetB = geoSignature(gB, input.silhouetteOnly);
  let hullCells = 0;
  let hullSolid: CellSolid | null = null;
  {
    let fG: ViewGraphic, sG: ViewGraphic;
    let fNu: number, fNv: number, sNu: number, sNv: number;
    if (input.combo === 'front-top') { fG = gA; sG = gB; fNu = nx; fNv = nz; sNu = nx; sNv = ny; }
    else if (input.combo === 'front-left') { fG = gA; sG = gB; fNu = nx; fNv = nz; sNu = ny; sNv = nz; }
    else { fG = gA; sG = gB; fNu = nx; fNv = ny; sNu = ny; sNv = nz; }
    const F = silhouette(fG, fNu, fNv, cell);
    const S = silhouette(sG, sNu, sNv, cell);
    const solid = createSolid('hull', '视觉壳', { nx, ny, nz }, cell);
    for (let i = 0; i < nx; i++) {
      for (let j = 0; j < ny; j++) {
        for (let k = 0; k < nz; k++) {
          let ok = false;
          // 第一角映射中，俯视图的纵向与左视图的横向都是 (max − 世界坐标)，即相对世界 Y 反向：
          // 因此凡是用 Y 下标 j 去索引视图网格处，都必须做 ny−1−j 翻转（复审修正：此前 front-top
          // 直接用 S[i][j]、top-left 直接用 F[i][j]，使 Y 向不对称形体的视觉壳被镜像，
          // 导致这类真值被判为“超出支持范围”）。
          // 视图局部坐标与世界坐标的对应（第一角映射）：
          //   主视图 (x, H−z) → 纵向索引须用 nz−1−k；俯视图 (x, W−y) → ny−1−j；
          //   左视图 (W−y, H−z) → 横向 ny−1−j、纵向 nz−1−k。
          // 此前这些翻转缺失/不一致，使 Y 或 Z 向不对称形体的视觉壳被镜像，
          // 真值因此被误判为“超出支持范围”（候选仍经严复验，不会产生伪候选）。
          if (input.combo === 'front-top') ok = F[i][nz - 1 - k] && S[i][ny - 1 - j];
          else if (input.combo === 'front-left') ok = F[i][nz - 1 - k] && S[ny - 1 - j][nz - 1 - k];
          else ok = F[i][ny - 1 - j] && S[ny - 1 - j][nz - 1 - k];
          if (ok) { solid.cells.add(`${i},${j},${k}`); hullCells++; }
        }
      }
    }
    hullSolid = solid.cells.size > 0 ? solid : null;
  }

  const candidates: SolvedCandidate[] = [];
  const seenSolid = new Map<string, number>();
  let searched = 0;
  let budgetExhausted = false;
  let cancelled = false;
  const outOfBudget = (): boolean => {
    if (input.shouldContinue && !input.shouldContinue()) { cancelled = true; return true; }
    if (searched % 8 === 0) input.onProgress?.(searched);
    return searched >= maxCandidates || Date.now() - t0 > maxMs;
  };

  const tryCandidate = (
    kind: 'hull' | 'parametric',
    family: string,
    specId: string | null,
    params: Record<string, number>,
    drawing: Drawing2D,
    volume: number,
    load: { specId: string; params: Record<string, number> } | null,
  ): void => {
    searched++;
    const cA = extractView(drawing, vA);
    const cB = extractView(drawing, vB);
    if (geoSignature(cA, input.silhouetteOnly) !== sigTargetA || geoSignature(cB, input.silhouetteOnly) !== sigTargetB) return;
    const missing = extractView(drawing, meta.missing);
    // 同一立体的不同表示（视觉壳/单元/解析）去重：缺失视图几何 + 体积；优先保留可加载表示
    const solidKey = `${geoSignature(missing)}@${round(volume)}`;
    const prevIdx = seenSolid.get(solidKey);
    const entry: SolvedCandidate = {
      id: `c${candidates.length}`,
      family, specId, params, kind,
      missingView: missing,
      missingViewId: meta.missing,
      drawing,
      difference: '',
      load,
      volumeMm3: volume,
    };
    if (prevIdx !== undefined) {
      if (load && !candidates[prevIdx].load) candidates[prevIdx] = { ...entry, id: candidates[prevIdx].id };
      return;
    }
    seenSolid.set(solidKey, candidates.length);
    candidates.push(entry);
  };

  // 1) 视觉壳候选（特征约束要求槽/孔/阶梯时，maximal solid 不满足该断言，跳过）
  const featureAssert = cons.requireSlot || cons.requireHole || cons.requireStep;
  if (hullSolid && !featureAssert && !outOfBudget()) {
    try {
      const model = buildCellModel(hullSolid);
      if (model.report.ok) {
        const drawing = buildDrawing(cellModelToMesh(model));
        tryCandidate('hull', `视觉壳（${hullCells} 单元 maximal solid）`, null, { cells: hullCells }, drawing, model.report.volumeCellsMm3, null);
      }
    } catch {
      /* 视觉壳非法（空/断开等）时跳过，不伪造 */
    }
  }

  // 2) 受限参数族格搜索（固定包围盒）
  outer: for (const fam of FAMILIES) {
    if (fam.curved && cons.allowCurved === false) continue;
    if (cons.requireSlot && !fam.tags.slot) continue;
    if (cons.requireHole && !fam.tags.hole) continue;
    if (cons.requireStep && !fam.tags.step) continue;
    const spec = specOf(fam.specId);
    if (!spec) continue;
    for (const params of fam.lattice(bbox, cell)) {
      if (outOfBudget()) { budgetExhausted = true; break outer; }
      // 尺寸约束复核（候选自身包围盒）
      const cL = params.L ?? (params.r !== undefined ? params.r * 2 : params.R !== undefined ? params.R * 2 : bbox.L);
      const cW = params.W ?? (params.r !== undefined ? params.r * 2 : bbox.W);
      const cH = params.H ?? params.h ?? params.t ?? (params.r !== undefined ? params.r * 2 : bbox.H);
      if (cons.L !== undefined && Math.abs(cL - cons.L) > tol) continue;
      if (cons.W !== undefined && Math.abs(cW - cons.W) > tol) continue;
      if (cons.H !== undefined && Math.abs(cH - cons.H) > tol) continue;
      try {
        const drawing = drawingOfSpec(spec, params);
        const volume = volumeOfSpec(spec, params);
        tryCandidate('parametric', fam.family, fam.specId, params, drawing, volume, { specId: fam.specId, params });
      } catch {
        searched++;
      }
    }
  }
  // 3) 视觉壳上的矩形挖除体：切割面取自两个已知视图的真实线坐标（阶段13 第三轮）
  if (hullSolid && !budgetExhausted) {
    const n3: [number, number, number] = [nx, ny, nz];
    const per: [Set<number>, Set<number>, Set<number>] = [new Set([0, nx]), new Set([0, ny]), new Set([0, nz])];
    for (const pair of [[vA, gA] as const, [vB, gB] as const]) {
      const [su, sv] = lineGridCoords(pair[1], pair[0], cell, n3);
      const ax = viewGridAxes(pair[0]);
      for (const c of su) per[ax.uAxis].add(c);
      for (const c of sv) per[ax.vAxis].add(c);
    }
    const II = gridIntervals(per[0], nx), JJ = gridIntervals(per[1], ny), KK = gridIntervals(per[2], nz);
    carve: for (const [x0, x1] of II) {
      for (const [y0, y1] of JJ) {
        for (const [z0, z1] of KK) {
          if (outOfBudget()) { budgetExhausted = true; break carve; }
          if (x0 === 0 && x1 === nx && y0 === 0 && y1 === ny && z0 === 0 && z1 === nz) continue;
          const cells = new Set<string>();
          let removed = 0;
          for (const key of hullSolid.cells) {
            const [i, j, k] = parseCellKey(key);
            if (i >= x0 && i < x1 && j >= y0 && j < y1 && k >= z0 && k < z1) { removed++; continue; }
            cells.add(key);
          }
          if (removed === 0 || cells.size === 0) continue;
          const carved: CellSolid = { ...hullSolid, cells };
          if (solidComponentCount(carved) !== 1) continue; // 不产生分离体
          searched++;
          if (outOfBudget()) { budgetExhausted = true; break carve; }
          try {
            const model = buildCellModel(carved);
            if (!model.report.ok) continue;
            const drawing = buildDrawing(cellModelToMesh(model));
            tryCandidate(
              'hull',
              `视觉壳挖除盒（单元格 x ${x0}–${x1}, y ${y0}–${y1}, z ${z0}–${z1}）`,
              null,
              { x0, x1, y0, y1, z0, z1 },
              drawing,
              model.report.volumeCellsMm3,
              null,
            );
          } catch {
            /* 挖除后非法（空/非流形等）：跳过，不伪造候选 */
          }
        }
      }
    }
  }

  const exhausted = !budgetExhausted;

  // 差异说明（相对首个候选）
  if (candidates.length > 0) {
    const firstDesc = describeView(candidates[0].missingView);
    for (const c of candidates) {
      c.difference = candidates.length === 1
        ? '唯一验证候选（在已搜索范围内）。'
        : `缺失视图：${describeView(c.missingView)}；体积 ${c.volumeMm3.toFixed(0)} mm³。与候选1差异：${describeView(c.missingView) === firstDesc ? '轮廓同类，参数/体积不同' : '轮廓类型不同'}。`;
    }
  }

  const elapsedMs = Date.now() - t0;
  const scopeNote = exhausted
    ? '搜索空间（视觉壳 + 受支持规格形状参数格）已穷尽。'
    : `搜索未穷尽（已评估 ${searched} 个候选，预算 ${maxCandidates} 次 / ${maxMs} ms）：结论仅在已搜索范围内成立，不构成唯一性证明。`;
  if (cancelled) {
    return { ...base, status: 'timeout', candidates: [], message: `求解已取消（已评估 ${searched} 个候选）。可缩小网格步长范围或放宽特征约束后重试。`, searched, budgetExhausted: false, exhausted: false, elapsedMs: Date.now() - t0, hullCells, bbox };
  }
  if (candidates.length === 0) {
    if (budgetExhausted) {
      return { ...base, status: 'timeout', candidates: [], message: `搜索超时/超预算，未找到通过重投影验证的候选。${scopeNote}`, searched, budgetExhausted, exhausted, elapsedMs, hullCells, bbox };
    }
    return { ...base, status: 'unsupported', candidates: [], message: `在受支持范围（轴对齐整数网格 + 受限参数族）内无候选通过两视图重投影验证：可能信息不足、输入错误或超出支持范围。${scopeNote}`, searched, budgetExhausted, exhausted, elapsedMs, hullCells, bbox };
  }
  if (candidates.length === 1) {
    return { ...base, status: 'unique', candidates, message: `唯一通过重投影验证的候选：${candidates[0].family}。${scopeNote}`, searched, budgetExhausted, exhausted, elapsedMs, hullCells, bbox };
  }
  return { ...base, status: 'multiple', candidates, message: `两视图不足以唯一确定立体：${candidates.length} 个候选均通过重投影验证。请补充尺寸或几何特征约束缩小范围。${scopeNote}`, searched, budgetExhausted, exhausted, elapsedMs, hullCells, bbox };
}