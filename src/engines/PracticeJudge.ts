/**
 * PracticeJudge — 阶段11 智能纠错判题（确定性几何比对，不依赖语言模型）。
 *
 * 输入：学生线段（已标准化）+ 当前题目允许的有效答案集合（标准答案；多解题为求解器验证候选的缺失视图）。
 * 六类判定：正确 / 缺失 / 多余 / 位置尺寸错误 / 虚实线错误 / 投影对应错误。
 * 评分公开依据：正确数/参考数 + 各类明细坐标与理由。
 * 多解边界：仅对已验证候选集合判断；未穷尽时明确提示判断边界，不直接否定集合外结构。
 */
import type { Point2, ViewId } from '../core/types';
import type { ViewGraphic } from '../core/exercise';
import { normalizeStudent, type NormSeg, type RawSeg } from '../core/normalize2d';

export interface JudgeItem {
  kind: 'correct' | 'missing' | 'extra' | 'position' | 'linetype' | 'projection';
  a: Point2;
  b: Point2;
  type: 'visible' | 'hidden' | 'center';
  reason: string;
  source3D?: [number, number, number][];
}

export interface JudgeResult {
  score: number;
  items: JudgeItem[];
  counts: Record<JudgeItem['kind'], number>;
  matchedAnswer: number;
  boundaryNote: string | null;
  basis: string;
  referenceCount: number;
  studentCount: number;
}

export interface JudgeOptions {
  tol?: number;
  positionTol?: number;
  /** 多解候选集合是否穷尽 */
  exhaustive?: boolean;
  targetView: ViewId;
}

function segsOf(g: ViewGraphic): NormSeg[] {
  const raw: RawSeg[] = [];
  for (const s of g.strokes) {
    if (s.type === 'center') continue; // 中心线为基准标注，不计入绘图判分
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) raw.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type === 'hidden' ? 'hidden' : 'visible' });
  }
  return normalizeStudent(raw, 0.3);
}

function parallel(A: NormSeg, B: NormSeg): boolean {
  const ax = (A.b.x - A.a.x) / A.len;
  const ay = (A.b.y - A.a.y) / A.len;
  const bx = (B.b.x - B.a.x) / B.len;
  const by = (B.b.y - B.a.y) / B.len;
  return Math.abs(ax * by - ay * bx) <= 0.02;
}

function perpDist(A: NormSeg, B: NormSeg): number {
  const ax = (A.b.x - A.a.x) / A.len;
  const ay = (A.b.y - A.a.y) / A.len;
  return Math.abs((B.a.x - A.a.x) * ay - (B.a.y - A.a.y) * ax);
}

function overlap(A: NormSeg, B: NormSeg): number {
  const ax = (A.b.x - A.a.x) / A.len;
  const ay = (A.b.y - A.a.y) / A.len;
  const t1 = (B.a.x - A.a.x) * ax + (B.a.y - A.a.y) * ay;
  const t2 = (B.b.x - A.a.x) * ax + (B.b.y - A.a.y) * ay;
  const lo = Math.max(0, Math.min(t1, t2));
  const hi = Math.min(A.len, Math.max(t1, t2));
  return Math.max(0, hi - lo);
}

function bbox(segs: NormSeg[]): { w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) {
    for (const p of [s.a, s.b]) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  return { w: x1 - x0, h: y1 - y0 };
}

export function judgePractice(studentRaw: RawSeg[], answers: ViewGraphic[], opts: JudgeOptions): JudgeResult {
  const tol = opts.tol ?? 1.5;
  const posTol = opts.positionTol ?? 6;
  const student = normalizeStudent(studentRaw, 0.6);
  const refs = answers.map(segsOf);

  let best = 0;
  let bestScore = -1;
  refs.forEach((r, i) => {
    const s = scoreAgainst(student, r, tol, posTol);
    if (s > bestScore) { bestScore = s; best = i; }
  });
  const ref = refs[best] ?? [];
  const items: JudgeItem[] = [];
  const coveredRef = new Set<number>();

  for (const S of student) {
    let matched = false;
    for (let ri = 0; ri < ref.length; ri++) {
      const R = ref[ri];
      if (!parallel(S, R)) continue;
      const d = perpDist(S, R);
      const ov = overlap(S, R);
      if (d <= tol && ov >= 0.6 * Math.min(S.len, R.len)) {
        coveredRef.add(ri);
        matched = true;
        if (S.type === R.type) {
          items.push({ kind: 'correct', a: S.a, b: S.b, type: S.type, reason: `与参考线重合（偏差≤${tol}mm）且线型一致。` });
        } else {
          items.push({ kind: 'linetype', a: S.a, b: S.b, type: S.type, reason: `几何位置正确但线型错误：应为${R.type === 'hidden' ? '虚线（被遮挡）' : '粗实线（可见）'}，你画了${S.type === 'hidden' ? '虚线' : '粗实线'}。` });
        }
        break;
      }
    }
    if (matched) continue;
    // 位置/尺寸错误：平行、距离稍大或长度明显不符
    let posMatch = false;
    for (let ri = 0; ri < ref.length; ri++) {
      const R = ref[ri];
      if (!parallel(S, R)) continue;
      const d = perpDist(S, R);
      const ov = overlap(S, R);
      if (d <= posTol && ov > 0.2 * Math.min(S.len, R.len)) {
        coveredRef.add(ri);
        posMatch = true;
        items.push({ kind: 'position', a: S.a, b: S.b, type: S.type, reason: `方向正确但位置/尺寸偏差 ${d.toFixed(1)}mm（容差 ${tol}mm）：检查三等关系传递。` });
        break;
      }
    }
    if (!posMatch) {
      items.push({ kind: 'extra', a: S.a, b: S.b, type: S.type, reason: '参考视图中不存在该线：多余线或方向/位置完全错误。' });
    }
  }
  ref.forEach((R, ri) => {
    if (!coveredRef.has(ri)) {
      items.push({ kind: 'missing', a: R.a, b: R.b, type: R.type, reason: `缺失${R.type === 'hidden' ? '虚线（被遮挡棱边）' : '粗实线（可见轮廓）'}：补画该线。` });
    }
  });

  // 投影对应关系：学生整体包围盒 vs 参考
  const sb = bbox(student);
  const rb = bbox(ref);
  if (student.length > 0 && (Math.abs(sb.w - rb.w) > tol || Math.abs(sb.h - rb.h) > tol)) {
    items.push({
      kind: 'projection',
      a: { x: 0, y: 0 }, b: { x: sb.w, y: sb.h }, type: 'visible',
      reason: `投影对应错误：你的范围 ${sb.w.toFixed(1)}×${sb.h.toFixed(1)}mm ≠ 参考 ${rb.w.toFixed(1)}×${rb.h.toFixed(1)}mm（长对正/高平齐/宽相等）。`,
    });
  }

  const counts: Record<JudgeItem['kind'], number> = { correct: 0, missing: 0, extra: 0, position: 0, linetype: 0, projection: 0 };
  for (const it of items) counts[it.kind]++;
  const score = ref.length > 0 ? Math.round((counts.correct / ref.length) * 100) : 0;

  const boundaryNote = opts.exhaustive === false
    ? `判断边界：本题为多解题，评分仅对照已验证的 ${answers.length} 个候选答案集合；搜索未穷尽所有解，集合外的结构不被直接否定，需补充约束或人工复核。`
    : null;

  const basis = `评分依据（公开）：正确线段 ${counts.correct} / 参考线段 ${ref.length} = ${score} 分；缺失 ${counts.missing}、多余 ${counts.extra}、位置尺寸 ${counts.position}、线型 ${counts.linetype}、投影对应 ${counts.projection}。容差 ${tol}mm；学生线段经方向归一/共线合并/去重/容差标准化，绘制顺序不影响判定。`;

  return { score, items, counts, matchedAnswer: best, boundaryNote, basis, referenceCount: ref.length, studentCount: student.length };
}

function scoreAgainst(student: NormSeg[], ref: NormSeg[], tol: number, posTol: number): number {
  let correct = 0;
  for (const R of ref) {
    for (const S of student) {
      if (S.type !== R.type || !parallel(S, R)) continue;
      if (perpDist(S, R) <= tol && overlap(S, R) >= 0.6 * Math.min(S.len, R.len)) { correct++; break; }
    }
  }
  void posTol;
  return correct;
}