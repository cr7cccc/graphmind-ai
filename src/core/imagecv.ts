/**
 * 阶段09 — 确定性图像识别引擎（纯函数，可在 Node 与浏览器运行）。
 *
 * 能力边界（如实）：
 *  - 候选直线/端点/交点：Otsu 二值化 + 边界像素 Hough 变换 + 峰值非极大抑制 + 共线合并。
 *  - 虚线分类：沿线采样的墨迹占空比与间隙规律性。
 *  - 置信度：峰值票数 / 线段长度（覆盖率）；低覆盖或弱峰标记 uncertain，需用户确认。
 *  - 尺寸文字 OCR 与曲面轮廓：不支持，返回 notes 明示需人工录入/超出范围。
 * 识别结果仅为候选数据，必须经几何约束与求解器重投影验证，不得直接作为答案。
 */

import { readOrthogonalInk } from './orthogonalInk';

export interface Pt {
  x: number;
  y: number;
}

export interface BinaryImage {
  w: number;
  h: number;
  /** 1 = 墨迹（深色线条），0 = 背景 */
  data: Uint8Array;
}

export interface DetectedSegment {
  a: Pt;
  b: Pt;
  kind: 'solid' | 'dashed' | 'center';
  /** 0..1 覆盖率置信度 */
  confidence: number;
  uncertain: boolean;
  votes: number;
}

export interface RecognitionResult {
  segments: DetectedSegment[];
  intersections: Pt[];
  notes: string[];
}

/** Otsu 全局阈值 */
export function otsu(gray: Uint8Array): number {
  const hist = new Array<number>(256).fill(0);
  for (let i = 0; i < gray.length; i++) hist[gray[i]]++;
  const total = gray.length;
  let sum = 0;
  for (let t = 0; t < 256; t++) sum += t * hist[t];
  let sumB = 0;
  let wB = 0;
  let best = 0;
  let bestVar = -1;
  for (let t = 0; t < 256; t++) {
    wB += hist[t];
    if (wB === 0) continue;
    const wF = total - wB;
    if (wF === 0) break;
    sumB += t * hist[t];
    const mB = sumB / wB;
    const mF = (sum - sumB) / wF;
    const between = wB * wF * (mB - mF) * (mB - mF);
    if (between > bestVar) {
      bestVar = between;
      best = t;
    }
  }
  return best;
}

export function binarize(gray: Uint8Array, w: number, h: number, threshold?: number): BinaryImage {
  const t = threshold ?? otsu(gray);
  const data = new Uint8Array(w * h);
  for (let i = 0; i < gray.length; i++) data[i] = gray[i] <= t ? 1 : 0;
  return { w, h, data };
}

/** 边界墨迹像素（至少一个 4 邻域为背景），降低粗线重复投票 */
function edgePixels(bin: BinaryImage): Pt[] {
  const out: Pt[] = [];
  const { w, h, data } = bin;
  for (let y = 1; y < h - 1; y++) {
    for (let x = 1; x < w - 1; x++) {
      const i = y * w + x;
      if (!data[i]) continue;
      if (!data[i - 1] || !data[i + 1] || !data[i - w] || !data[i + w]) out.push({ x, y });
    }
  }
  return out;
}

const THETA_STEPS = 180;

/** Hough 直线检测 + 峰值提取 + 端点恢复 + 共线合并 */
export function detectLines(bin: BinaryImage, opts?: { maxSegments?: number; minVotes?: number }): DetectedSegment[] {
  const { w, h } = bin;
  const px = edgePixels(bin);
  if (px.length < 8) return [];
  const diag = Math.ceil(Math.hypot(w, h));
  const rhoBins = diag * 2 + 1;
  const acc = new Int32Array(THETA_STEPS * rhoBins);
  const cos = new Float64Array(THETA_STEPS);
  const sin = new Float64Array(THETA_STEPS);
  for (let t = 0; t < THETA_STEPS; t++) {
    const ang = (t * Math.PI) / THETA_STEPS;
    cos[t] = Math.cos(ang);
    sin[t] = Math.sin(ang);
  }
  for (const p of px) {
    for (let t = 0; t < THETA_STEPS; t++) {
      const rho = Math.round(p.x * cos[t] + p.y * sin[t]) + diag;
      acc[t * rhoBins + rho]++;
    }
  }
  const minVotes = opts?.minVotes ?? Math.max(14, Math.round(Math.min(w, h) * 0.12));
  // 峰值候选
  interface Peak { t: number; rho: number; votes: number }
  const peaks: Peak[] = [];
  for (let t = 0; t < THETA_STEPS; t++) {
    for (let r = 0; r < rhoBins; r++) {
      const v = acc[t * rhoBins + r];
      if (v < minVotes) continue;
      let isMax = true;
      for (let dt = -2; dt <= 2 && isMax; dt++) {
        for (let dr = -2; dr <= 2; dr++) {
          const tt = t + dt;
          const rr = r + dr;
          if (tt < 0 || tt >= THETA_STEPS || rr < 0 || rr >= rhoBins) continue;
          if (acc[tt * rhoBins + rr] > v) isMax = false;
        }
      }
      if (isMax) peaks.push({ t, rho: r - diag, votes: v });
    }
  }
  peaks.sort((a, b) => b.votes - a.votes);

  const segs: DetectedSegment[] = [];
  for (const peak of peaks) {
    if (segs.length >= (opts?.maxSegments ?? 40)) break;
    const c = cos[peak.t];
    const s = sin[peak.t];
    // 方向向量（沿直线）
    const dx = -s;
    const dy = c;
    // 收集贡献像素并投影求端点
    let minT = Infinity;
    let maxT = -Infinity;
    let count = 0;
    for (const p of px) {
      const rho = p.x * c + p.y * s;
      if (Math.abs(rho - peak.rho) > 1.6) continue;
      const t = p.x * dx + p.y * dy;
      if (t < minT) minT = t;
      if (t > maxT) maxT = t;
      count++;
    }
    if (count < minVotes || maxT - minT < 6) continue;
    const coverageRaw = count / Math.max(1, maxT - minT);
    if (coverageRaw < 0.45) continue; // 抑制 dash 端点对角伪线
    // 直线上的参考点：rho * (c,s)
    const ox = peak.rho * c;
    const oy = peak.rho * s;
    const a = { x: ox + dx * minT, y: oy + dy * minT };
    const b = { x: ox + dx * maxT, y: oy + dy * maxT };
    // 共线合并：与已有段同向且距离近则跳过/扩展
    const len = Math.hypot(b.x - a.x, b.y - a.y);
    const ux = (b.x - a.x) / len;
    const uy = (b.y - a.y) / len;
    let merged = false;
    for (const existing of segs) {
      const el = Math.hypot(existing.b.x - existing.a.x, existing.b.y - existing.a.y);
      const eux = (existing.b.x - existing.a.x) / el;
      const euy = (existing.b.y - existing.a.y) / el;
      if (Math.abs(ux * euy - uy * eux) > 0.02) continue;
      const dist = Math.abs((a.x - existing.a.x) * euy - (a.y - existing.a.y) * eux);
      if (dist > 2.5) continue;
      // 投影区间重叠或邻接 → 扩展
      const t1 = (a.x - existing.a.x) * eux + (a.y - existing.a.y) * euy;
      const t2 = (b.x - existing.a.x) * eux + (b.y - existing.a.y) * euy;
      const lo = Math.min(0, t1, t2);
      const hi = Math.max(el, t1, t2);
      if (hi - lo > el + 4 && Math.min(t1, t2) > el + 4) continue; // 分离的同线不合并
      existing.a = { x: existing.a.x + eux * lo, y: existing.a.y + euy * lo };
      existing.b = { x: existing.a.x + eux * (hi - lo), y: existing.a.y + euy * (hi - lo) };
      existing.votes = Math.max(existing.votes, peak.votes);
      merged = true;
      break;
    }
    if (merged) continue;
    const coverage = inkFraction(bin, a, b);
    const kind = classifyDashed(bin, a, b);
    segs.push({
      a, b, kind,
      confidence: coverage,
      uncertain: coverage < 0.6,
      votes: peak.votes,
    });
  }
  return segs;
}

/** 沿线墨迹占空比（垂直 ±1 邻域，不沿切向扩展） */
export function inkFraction(bin: BinaryImage, a: Pt, b: Pt): number {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(8, Math.round(len));
  const ux = (b.x - a.x) / (len || 1);
  const uy = (b.y - a.y) / (len || 1);
  const px = -uy;
  const py = ux;
  let ink = 0;
  const { w, h, data } = bin;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    let on = false;
    for (let k = -1; k <= 1 && !on; k++) {
      const xx = Math.round(x + px * k);
      const yy = Math.round(y + py * k);
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && data[yy * w + xx]) on = true;
    }
    if (on) ink++;
  }
  return ink / (n + 1);
}

/** 沿线采样墨迹占空比与间隙 → 实线/虚线 */
export function classifyDashed(bin: BinaryImage, a: Pt, b: Pt): 'solid' | 'dashed' | 'center' {
  const len = Math.hypot(b.x - a.x, b.y - a.y);
  const n = Math.max(8, Math.round(len));
  const ux = (b.x - a.x) / (len || 1);
  const uy = (b.y - a.y) / (len || 1);
  // 仅沿垂直方向取 ±1 邻域（抗线宽），不沿切向扩展以免 bridging 虚线间隙
  const px = -uy;
  const py = ux;
  let ink = 0;
  let gaps = 0;
  let prev = false;
  const inkRuns: number[] = [];
  let run = 0;
  const { w, h, data } = bin;
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = a.x + (b.x - a.x) * t;
    const y = a.y + (b.y - a.y) * t;
    let on = false;
    for (let k = -1; k <= 1 && !on; k++) {
      const xx = Math.round(x + px * k);
      const yy = Math.round(y + py * k);
      if (xx >= 0 && yy >= 0 && xx < w && yy < h && data[yy * w + xx]) on = true;
    }
    if (on) { ink++; run++; }
    else if (run > 0) { inkRuns.push(run); run = 0; }
    if (prev && !on) gaps++;
    prev = on;
  }
  if (run > 0) inkRuns.push(run);
  const frac = ink / (n + 1);
  if (frac > 0.86) return 'solid';
  // 点画线：长短划交替（墨迹游程比 >=2）
  const interior = inkRuns.slice(1, -1);
  if (interior.length >= 3 && Math.max(...interior) / Math.max(1, Math.min(...interior)) >= 2) return 'center';
  if (frac >= 0.3 && frac <= 0.86 && gaps >= 2) return 'dashed';
  return frac > 0.5 ? 'solid' : 'dashed';
}

/** 线段真交点（含端点接触容差） */
export function segmentIntersections(segs: DetectedSegment[]): Pt[] {
  const out: Pt[] = [];
  for (let i = 0; i < segs.length; i++) {
    for (let j = i + 1; j < segs.length; j++) {
      const p = intersect(segs[i].a, segs[i].b, segs[j].a, segs[j].b);
      if (p && !out.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 2)) out.push(p);
    }
  }
  return out;
}

function intersect(p1: Pt, p2: Pt, p3: Pt, p4: Pt): Pt | null {
  const d1x = p2.x - p1.x, d1y = p2.y - p1.y;
  const d2x = p4.x - p3.x, d2y = p4.y - p3.y;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / den;
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / den;
  if (t < -0.02 || t > 1.02 || u < -0.02 || u > 1.02) return null;
  return { x: p1.x + t * d1x, y: p1.y + t * d1y };
}

/** 共线重叠/邻接候选合并（粗线双峰、断口 reconnect），减少重复候选 */
export function mergeCollinear(segs: DetectedSegment[]): DetectedSegment[] {
  const out = segs.slice();
  for (let pass = 0; pass < 3; pass++) {
    let changed = false;
    for (let i = 0; i < out.length; i++) {
      for (let j = i + 1; j < out.length; j++) {
        const A = out[i], B = out[j];
        const al = Math.hypot(A.b.x - A.a.x, A.b.y - A.a.y);
        const bl = Math.hypot(B.b.x - B.a.x, B.b.y - B.a.y);
        if (al < 1 || bl < 1) continue;
        const ax = (A.b.x - A.a.x) / al, ay = (A.b.y - A.a.y) / al;
        const bx = (B.b.x - B.a.x) / bl, by = (B.b.y - B.a.y) / bl;
        if (Math.abs(ax * by - ay * bx) > 0.02) continue;
        const dist = Math.abs((B.a.x - A.a.x) * ay - (B.a.y - A.a.y) * ax);
        if (dist > 2.5) continue;
        const t1 = (B.a.x - A.a.x) * ax + (B.a.y - A.a.y) * ay;
        const t2 = (B.b.x - A.a.x) * ax + (B.b.y - A.a.y) * ay;
        const lo = Math.min(0, t1, t2), hi = Math.max(al, t1, t2);
        if (Math.min(t1, t2) > al + 3) continue;
        const na = { x: A.a.x + ax * lo, y: A.a.y + ay * lo };
        const nb = { x: A.a.x + ax * hi, y: A.a.y + ay * hi };
        out[i] = { ...A, a: na, b: nb, votes: Math.max(A.votes, B.votes), confidence: Math.max(A.confidence, B.confidence), kind: A.kind === B.kind ? A.kind : A.kind };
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

export function recognize(bin: BinaryImage): RecognitionResult {
  const clean = readOrthogonalInk(bin);
  const segments = clean ?? mergeCollinear(detectLines(bin));
  const intersections = segmentIntersections(segments);
  const notes: string[] = [
    clean ? '正交线稿按笔画中心提取，候选需核对。' : '候选由本地直线检测提取，请核对。',
    '尺寸文字请手动录入。',
    '暂不识别曲线和圆弧。',
  ];
  if (segments.length === 0) notes.push('未检测到候选直线：可能为空白/纯曲线/曝光异常图纸。');
  const uncertain = segments.filter((s) => s.uncertain).length;
  if (uncertain > 0) notes.push(`${uncertain} 条线段置信度低，已标记待确认。`);
  return { segments, intersections, notes };
}