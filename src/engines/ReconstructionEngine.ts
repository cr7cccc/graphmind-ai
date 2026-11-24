/**
 * ReconstructionEngine — 受限题型的候选模型求解（读图反求）。
 * 输入：已知两个视图（主视图 + 俯视图）的 ViewGraphic（来自 ProjectionEngine）。
 * 输出：候选 SolidSpec 参数列表 + 置信评分。当前支持第一版边界内的受限题型：
 *   轴对齐直棱柱（长方体）、三级阶梯体、矩形切割体、开槽圆柱（开槽体）。
 * 算法（真实求解，非模板匹配）：
 *   1) 由视图包围盒反求 L / W / H（长对正 / 宽相等直接读数）；
 *   2) 由主视图内部水平/垂直棱线位置反求缺口/槽的参数（nw、nd、槽宽、槽深）；
 *   3) 对每个候选按统一几何内核完整重建 + 投影，与已知视图做量化签名比对验证；
 *   4) 多个候选同分时显式报告多解；无法验证时如实返回 inconclusive。
 * 任意复杂曲面 / 回转体组合等超出边界的情况不做猜测（阶段02 UI 标注"开发中"）。
 */
import { buildSolid } from '../core/solid';
import { buildDrawing } from '../core/drawing';
import { extractView } from '../core/exercise';
import { rectProfile, notchedProfile, steppedProfile } from '../core/meshBuilders';
import type { Operation, Stroke2D } from './spec';
import type { ViewGraphic } from './ProjectionEngine';

export interface SolveInput {
  front: ViewGraphic;
  top: ViewGraphic;
}

export interface ReconstructionCandidate {
  family: string;
  /** 命中模型库时的 specId（box 家族不在库中，为 null） */
  specId: string | null;
  params: Record<string, number>;
  /** 1 = 两视图签名完全一致；0.5 = 仅结构相似 */
  score: number;
  note: string;
}

export interface SolveResult {
  status: 'matched' | 'inconclusive' | 'inconsistent';
  candidates: ReconstructionCandidate[];
  message: string;
  elapsedMs: number;
}

const Q = 2; // 量化精度 0.5 mm
const round = (v: number) => Math.round(v * Q) / Q;

interface SegInfo {
  kind: 'h' | 'v';
  a: number; // h: y；v: x
  from: number;
  to: number;
  length: number;
  nPoints: number;
}

/** 视图签名：类型 + 笔画包围盒 + 长度 + 点数 + 闭合性（顺序无关） */
function viewSignature(g: ViewGraphic): string {
  const parts = g.strokes.map((s) => {
    let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity, len = 0;
    const n = s.points.length;
    const segCount = s.closed ? n : n - 1;
    for (let i = 0; i < n; i++) {
      const p = s.points[i];
      minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
      minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
    }
    for (let i = 0; i < segCount; i++) {
      const a = s.points[i];
      const b = s.points[(i + 1) % n];
      len += Math.hypot(b.x - a.x, b.y - a.y);
    }
    return `${s.type}:${round(minX)},${round(minY)},${round(maxX)},${round(maxY)}:${round(len)}:${n}:${s.closed ? 1 : 0}`;
  });
  return `${round(g.w)}x${round(g.h)}|` + parts.sort().join('|');
}

/**
 * 从可见笔画中提取轴向棱线（用于缺口/槽参数反求）。
 * 投影笔画按 ~1 mm 间距离散化，因此先把共线相邻小段合并成完整棱线，
 * 再过滤过短残余（≤1 mm）。
 */
function axisSegments(strokes: Stroke2D[]): SegInfo[] {
  const out: SegInfo[] = [];
  for (const s of strokes) {
    if (s.type !== 'visible') continue;
    const n = s.points.length;
    const segCount = s.closed ? n : n - 1;
    let cur: { kind: 'h' | 'v'; a: number; from: number; to: number } | null = null;
    const flush = () => {
      if (cur && cur.to - cur.from > 1) {
        out.push({ kind: cur.kind, a: round(cur.a), from: cur.from, to: cur.to, length: cur.to - cur.from, nPoints: n });
      }
      cur = null;
    };
    for (let i = 0; i < segCount; i++) {
      const a = s.points[i];
      const b = s.points[(i + 1) % n];
      const dx = Math.abs(b.x - a.x);
      const dy = Math.abs(b.y - a.y);
      if (dx < 0.5 && dy > 0.25) {
        // 竖直小段
        const line = (a.x + b.x) / 2;
        const from = Math.min(a.y, b.y);
        const to = Math.max(a.y, b.y);
        if (cur && cur.kind === 'v' && Math.abs(cur.a - line) < 0.5 && from - cur.to < 1 && cur.from - to < 1) {
          cur.from = Math.min(cur.from, from);
          cur.to = Math.max(cur.to, to);
        } else {
          flush();
          cur = { kind: 'v', a: line, from, to };
        }
      } else if (dy < 0.5 && dx > 0.25) {
        // 水平小段
        const line = (a.y + b.y) / 2;
        const from = Math.min(a.x, b.x);
        const to = Math.max(a.x, b.x);
        if (cur && cur.kind === 'h' && Math.abs(cur.a - line) < 0.5 && from - cur.to < 1 && cur.from - to < 1) {
          cur.from = Math.min(cur.from, from);
          cur.to = Math.max(cur.to, to);
        } else {
          flush();
          cur = { kind: 'h', a: line, from, to };
        }
      } else {
        flush();
      }
    }
    flush();
  }
  return out;
}

/**
 * 是否出现圆弧：离散折线点数多、转角总量大但单次转角极小（圆的等角离散特征）。
 * 区别于矩形/多边形轮廓（少数大转角）与多点共线直边（转角总量≈0）。
 * 闭合圆的首尾点相邻，不能用首末弦长判断，必须逐段累计转角。
 */
function hasCircle(g: ViewGraphic): boolean {
  const MAX_TURN = (20 * Math.PI) / 180; // 单段最大转角：圆离散 ≈ 360°/96 ≈ 3.8°，矩形角 90°
  const MIN_TOTAL = Math.PI / 6; // 总转角下限 30°（足够长的弧）
  return g.strokes.some((s) => {
    if (s.type === 'center' || s.points.length < 30) return false;
    const n = s.points.length;
    // 闭合折线在所有顶点处计算转角（含首尾环绕）；开放折线只算内部顶点
    const start = s.closed ? 0 : 1;
    const end = s.closed ? n : n - 1;
    let total = 0;
    let maxTurn = 0;
    for (let i = start; i < end; i++) {
      const p0 = s.points[(i - 1 + n) % n];
      const p1 = s.points[i];
      const p2 = s.points[(i + 1) % n];
      const a0 = Math.atan2(p1.y - p0.y, p1.x - p0.x);
      const a1 = Math.atan2(p2.y - p1.y, p2.x - p1.x);
      let d = Math.abs(a1 - a0);
      if (d > Math.PI) d = 2 * Math.PI - d;
      total += d;
      if (d > maxTurn) maxTurn = d;
    }
    return maxTurn < MAX_TURN && total > MIN_TOTAL;
  });
}

/**
 * 内容包围盒（排除中心点画线——点画线按制图惯例伸出轮廓外 2~3 mm，
 * 会污染 w/h 读数；虚线是真实几何，保留）。
 */
function contentBBox(g: ViewGraphic): { x0: number; y0: number; w: number; h: number } {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of g.strokes) {
    if (s.type === 'center') continue;
    for (const p of s.points) {
      if (p.x < minX) minX = p.x;
      if (p.x > maxX) maxX = p.x;
      if (p.y < minY) minY = p.y;
      if (p.y > maxY) maxY = p.y;
    }
  }
  if (minX === Infinity) return { x0: 0, y0: 0, w: g.w, h: g.h };
  return { x0: minX, y0: minY, w: maxX - minX, h: maxY - minY };
}

function projectOps(ops: Operation[]): { front: ViewGraphic; top: ViewGraphic } {
  const drawing = buildDrawing(buildSolid(ops));
  return { front: extractView(drawing, 'front'), top: extractView(drawing, 'top') };
}

/** 候选验证：完整重建投影后与已知两视图比对签名 */
function verify(ops: Operation[], input: SolveInput): number {
  const { front, top } = projectOps(ops);
  const sigF = viewSignature(front);
  const sigT = viewSignature(top);
  const matchF = sigF === viewSignature(input.front);
  const matchT = sigT === viewSignature(input.top);
  if (matchF && matchT) return 1;
  if (matchF || matchT) return 0.5;
  return 0;
}

function roundStep(v: number, step: number, lo: number, hi: number): number {
  const r = Math.round(v / step) * step;
  return Math.min(hi, Math.max(lo, r));
}

export function solve(input: SolveInput): SolveResult {
  const t0 = Date.now();
  // 读数一律取内容包围盒（排除伸出轮廓外的中心点画线）
  const cbF = contentBBox(input.front);
  const cbT = contentBBox(input.top);
  const L = cbF.w;
  const H = cbF.h;
  const W = cbT.h;

  // 一致性检查：长对正（两视图 X 向长度必须一致）
  if (Math.abs(cbT.w - L) > 0.75) {
    return {
      status: 'inconsistent',
      candidates: [],
      message: `已知两视图长度不一致（主视图 ${L.toFixed(1)} mm ≠ 俯视图 ${cbT.w.toFixed(1)} mm），不满足长对正，无法构成同一物体。`,
      elapsedMs: Date.now() - t0,
    };
  }

  const candidates: ReconstructionCandidate[] = [];
  const frontSegs = axisSegments(input.front.strokes);

  // 内部水平棱线（不在视图上/下边界）：缺口底边或槽底（a 取内容坐标）
  const internalH = frontSegs.filter((s) => s.kind === 'h' && s.a > cbF.y0 + 0.75 && s.a < cbF.y0 + H - 0.75);

  const tryCandidate = (family: string, specId: string | null, params: Record<string, number>, ops: Operation[], note: string) => {
    const score = verify(ops, input);
    if (score > 0) candidates.push({ family, specId, params: { ...params }, score, note });
  };

  if (!hasCircle(input.top)) {
    // ---- 平面体族 ----
    // 1) 轴对齐直棱柱（长方体）
    tryCandidate(
      '直棱柱（长方体）',
      null,
      { L: round(L), W: round(W), H: round(H) },
      [{ op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -W / 2, to: W / 2, profile: { outer: rectProfile(L, H), holes: [] } } }],
      '由包围盒直接反求 L×W×H，无内部棱线',
    );

    // 2) 三级阶梯体
    tryCandidate(
      '三级阶梯体',
      'stepped-block',
      { L: round(L), W: round(W), H: round(H) },
      [{ op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -W / 2, to: W / 2, profile: { outer: steppedProfile(L, H), holes: [] } } }],
      '三级等分台阶，L/W/H 由包围盒反求',
    );

    // 3) 矩形切割体：缺口参数由主视图内部水平棱线反求（缺口底边距顶 nd，右端距右 nw）
    const notchEdge = internalH.find((s) => s.to >= cbF.x0 + L - 0.75);
    if (notchEdge) {
      const nd = roundStep(notchEdge.a - cbF.y0, 1, 8, H - 6);
      const nw = roundStep(cbF.x0 + L - notchEdge.from, 1, 8, Math.max(9, L / 2 - 4));
      tryCandidate(
        '矩形切割体',
        'notched-block',
        { L: round(L), W: round(W), H: round(H), nw, nd },
        [{ op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -W / 2, to: W / 2, profile: { outer: notchedProfile(L, H, nw, nd), holes: [] } } }],
        '缺口宽 nw、深 nd 由主视图缺口底边位置读出',
      );
    }
  } else {
    // ---- 回转体族（受限：开槽圆柱 / 圆柱） ----
    const r = round(L / 2);
    const h = round(H);
    // 槽口底边：位于主视图顶部区域、以轴线为中心的水平棱线
    const slotEdge = internalH.find((s) => s.a <= cbF.y0 + h / 2 && s.from >= cbF.x0 + L / 2 - s.length - 1.25 && s.to <= cbF.x0 + L / 2 + s.length + 1.25 && Math.abs((s.from + s.to) / 2 - (cbF.x0 + L / 2)) < 1.25);
    if (slotEdge) {
      const w = roundStep(slotEdge.to - slotEdge.from, 1, 4, 2 * r - 4);
      const d = roundStep(slotEdge.a - cbF.y0, 1, 4, h - 6);
      tryCandidate(
        '开槽圆柱（开槽体）',
        'slotted-cylinder',
        { r, h, w, d },
        [{ op: 'add', primitive: { kind: 'slottedCylinder', radius: r, height: h, slotWidth: w, slotDepth: d } }],
        '俯视图圆 + 主视图槽口：r、h 由包围盒反求，槽宽/槽深由槽口读出',
      );
    } else {
      // 无槽口特征：验证纯圆柱（球/圆锥等超边界形体投影不匹配 → 如实 inconclusive）
      tryCandidate(
        '圆柱（无切割）',
        'cylinder',
        { r, h },
        [{ op: 'add', primitive: { kind: 'cylinder', radius: r, height: h, axis: 'z', center: [0, 0, h / 2] } }],
        '检测到回转轮廓但无槽口特征，按纯圆柱重建验证',
      );
    }
  }

  candidates.sort((a, b) => b.score - a.score);
  const exact = candidates.filter((c) => c.score === 1);

  let status: SolveResult['status'];
  let message: string;
  if (exact.length === 1) {
    status = 'matched';
    message = `唯一候选：${exact[0].family}。已用统一几何内核完整重建并验证两视图投影一致。`;
  } else if (exact.length > 1) {
    status = 'matched';
    message = `存在 ${exact.length} 个同分候选（${exact.map((c) => c.family).join('、')}）——本题在此视图组合下为多解，需第三视图或尺寸约束区分。`;
  } else if (candidates.length > 0) {
    status = 'inconclusive';
    message = `未找到完全一致的候选（最佳相似：${candidates[0].family}）。可能是：参数不在受限栅格上、题型超出第一版边界（任意曲面/复杂组合体），或视图本身不自洽。`;
  } else {
    status = 'inconclusive';
    message = '受限题型（轴对齐直棱柱、阶梯体、矩形切割体、开槽体）内无候选匹配。更一般的读图反求为开发中能力。';
  }
  return { status, candidates, message, elapsedMs: Date.now() - t0 };
}

/** 工作台"读图反求"入口：以当前投影的已知两视图为输入（当前支持主视图 + 俯视图） */
export function solveFromDrawing(drawing: import('./spec').Drawing2D): SolveResult {
  return solve({ front: extractView(drawing, 'front'), top: extractView(drawing, 'top') });
}
