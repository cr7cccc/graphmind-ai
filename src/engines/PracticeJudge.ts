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
    if (s.type !== 'visible' && s.type !== 'hidden' && s.type !== 'center') continue;
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) raw.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type });
  }
  return normalizeStudent(raw, 0.3);
}

/**
 * 权重（阶段13 复审第二轮）：GB/T 17450 要求孔、槽等对称要素必须画细点画线，
 * 因此中心线参与判分；但它不是形体轮廓，权重低于粗实线/虚线，避免学生因
 * 忘记一条辅助性图线而被大幅扣分。
 */
export const LINE_WEIGHT: Record<'visible' | 'hidden' | 'center', number> = { visible: 1, hidden: 1, center: 0.35 };

/**
 * 判题内核（阶段13 复审后重写为“逐点覆盖”模型）：
 *   参考线是否被画出 = 参考线采样点中 ≥85% 落在某条学生线段的 tol 邻域内；
 *   学生线是否多余/错位 = 该线自身采样点有多少落在任一参考线邻域内。
 * 这样既不受绘制顺序/重复描线/抬笔分段影响，也不依赖“平行度”这一在短线段上
 * 极易被 1mm 级抖动破坏的判据（旧实现在 ±1mm 端点抖动下会把正确作答误判为缺线+多余）。
 * 长度错误仍然会被判出：过长线段未被参考覆盖的部分会进入 位置/尺寸 或 多余 判定。
 */
const SAMPLE_STEP = 0.4; // mm，采样密度
const COVER_FRAC = 0.85; // 参考线判为“已画出”所需覆盖比例
const USED_FRAC = 0.8; // 学生线判为“位于答案上”所需自身覆盖比例

function samplePts(s: NormSeg): Point2[] {
  const n = Math.max(2, Math.ceil(s.len / SAMPLE_STEP));
  const pts: Point2[] = [];
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    pts.push({ x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t });
  }
  return pts;
}

function distToSeg(p: Point2, s: NormSeg): number {
  const dx = s.b.x - s.a.x, dy = s.b.y - s.a.y;
  const l2 = s.len * s.len;
  if (l2 < 1e-12) return Math.hypot(p.x - s.a.x, p.y - s.a.y);
  const t = Math.max(0, Math.min(1, ((p.x - s.a.x) * dx + (p.y - s.a.y) * dy) / l2));
  return Math.hypot(p.x - (s.a.x + dx * t), p.y - (s.a.y + dy * t));
}

function coveredFrac(pts: Point2[], lines: NormSeg[], tol: number): number {
  if (pts.length === 0 || lines.length === 0) return 0;
  let hit = 0;
  for (const p of pts) if (lines.some((l) => distToSeg(p, l) <= tol)) hit++;
  return hit / pts.length;
}

function perpGap(A: NormSeg, B: NormSeg): number {
  const ax = (A.b.x - A.a.x) / (A.len || 1);
  const ay = (A.b.y - A.a.y) / (A.len || 1);
  return Math.abs((B.a.x - A.a.x) * ay - (B.a.y - A.a.y) * ax);
}

function bbox(segs: NormSeg[]): { w: number; h: number } {
  let x0 = Infinity, y0 = Infinity, x1 = -Infinity, y1 = -Infinity;
  for (const s of segs) {
    for (const p of [s.a, s.b]) {
      x0 = Math.min(x0, p.x); x1 = Math.max(x1, p.x);
      y0 = Math.min(y0, p.y); y1 = Math.max(y1, p.y);
    }
  }
  return x0 === Infinity ? { w: 0, h: 0 } : { w: x1 - x0, h: y1 - y0 };
}

interface RefLineStat {
  cov: number;
  same: number;
  diff: number;
  covering: number[];
}



/** 对某个允许答案的整体评价（选出最贴合答案与最终判定共用同一套规则，避免两处标准不一致） */
function evaluateAnswer(ref: NormSeg[], student: NormSeg[], sPts: Point2[][], tol: number) {
  const rPtsAll = ref.map(samplePts);
  const used = new Set<number>();
  student.forEach((_, si) => {
    if (coveredFrac(sPts[si], ref, tol) >= USED_FRAC) used.add(si);
  });
  const stats: RefLineStat[] = ref.map((R, ri) => {
    const covering: number[] = [];
    for (let si = 0; si < student.length; si++) {
      if (!used.has(si) && coveredFrac(sPts[si], [R], tol) >= USED_FRAC) used.add(si);
      let part = 0;
      for (const p of sPts[si]) if (distToSeg(p, R) <= tol) part++;
      if (part / Math.max(1, sPts[si].length) >= 0.5) covering.push(si);
    }
    const cov = coveredFrac(rPtsAll[ri], student, tol);
    let same = 0, diff = 0;
    for (const si of covering) {
      let votes = 0;
      for (const p of sPts[si]) if (distToSeg(p, R) <= tol) votes++;
      if (student[si].type === R.type) same += votes; else diff += votes;
    }
    void ri;
    return { cov, same, diff, covering };
  });
  let correct = 0, linetype = 0, coveredCount = 0, weight = 0, earned = 0;
  stats.forEach((st, ri) => {
    const w = LINE_WEIGHT[ref[ri].type] ?? 1;
    weight += w;
    if (st.cov < COVER_FRAC) return;
    coveredCount++;
    if (st.diff > st.same) linetype++; else { correct++; earned += w; }
  });
  const stray = student.filter((_, si) => !used.has(si)).length;
  return { rPtsAll, used, stats, correct, linetype, coveredCount, stray, weight, earned };
}

export function judgePractice(studentRaw: RawSeg[], answers: ViewGraphic[], opts: JudgeOptions): JudgeResult {
  const tol = opts.tol ?? 1.5;
  const posTol = opts.positionTol ?? 6;
  const student = normalizeStudent(studentRaw, 0.6);
  const sPts = student.map(samplePts);
  const refs = answers.map(segsOf);

  // 选出最贴合的允许答案：先比“线型也正确的覆盖线数”，再比总覆盖线数，最后比多余线数。
  // 多解集合内各候选答案线数/线型可能不同，用绝对数量或忽略线型都会把
  // 完全照某个候选答案画对的学生判成“只对一半”。
  let best = 0;
  let bestKey = [-Infinity, -Infinity, -Infinity];
  const evals = refs.map((r) => evaluateAnswer(r, student, sPts, tol));
  evals.forEach((e, i) => {
    const denom = Math.max(1, refs[i].length);
    const key = [denom ? e.earned / Math.max(1e-9, e.weight) : 0, e.coveredCount / denom, -e.stray / denom];
    const cmp = key[0] - bestKey[0] || key[1] - bestKey[1] || key[2] - bestKey[2];
    if (refs[i].length === 0 || cmp < 0) return;
    if (bestKey[0] === -Infinity || cmp > 0) { bestKey = key; best = i; }
  });
  const ref = refs[best] ?? [];
  const ev = evals[best] ?? evaluateAnswer(ref, student, sPts, tol);
  const { used: usedStudent, stats: refStats } = ev;
  const items: JudgeItem[] = [];

  let correct = 0;
  let linetype = 0;
  ref.forEach((R, ri) => {
    const { cov, same, diff } = refStats[ri];
    if (cov < COVER_FRAC) {
      const name = R.type === 'hidden' ? '虚线（被遮挡棱边）' : R.type === 'center' ? '细点画线（对称中心线）' : '粗实线（可见轮廓）';
      items.push({
        kind: 'missing', a: R.a, b: R.b, type: R.type,
        reason: R.type === 'center'
          ? `缺对称中心线：孔/槽等对称要素按 GB/T 17450 必须画细点画线（你的覆盖仅 ${Math.round(cov * 100)}%）。中心线权重 ${LINE_WEIGHT.center}，不影响轮廓得分主体。`
          : `缺失${name}：该线仅 ${Math.round(cov * 100)}% 长度被你的图线覆盖（需 ≥${Math.round(COVER_FRAC * 100)}%），补画整条线。`,
      });
      return;
    }
    if (diff > same) {
      linetype++;
      items.push({
        kind: 'linetype', a: R.a, b: R.b, type: R.type,
        reason: `几何位置正确但线型错误：应为${R.type === 'hidden' ? '虚线（被遮挡棱边）' : R.type === 'center' ? '细点画线（对称中心线）' : '粗实线（可见轮廓）'}，你画成了另一种线型。`,
      });
    } else {
      correct++;
      items.push({
        kind: 'correct', a: R.a, b: R.b, type: R.type,
        reason: `与参考线重合（垂直偏差 ≤${tol}mm，覆盖 ${Math.round(cov * 100)}%）且线型一致。`,
      });
    }
  });

  // 未被答案覆盖的学生线：位置/尺寸偏差（方向需与某条参考线一致）或 多余
  student.forEach((S, si) => {
    if (usedStudent.has(si)) return;
    // 方向门槛：只有与某条参考线大致平行（夹角 ≤ ~11°）时，才可能被解释为“位置画偏了”；
    // 否则该线在答案中不存在对应方向，属多余线。
    const sameDir = ref.filter((R) => {
      const ax = (S.b.x - S.a.x) / (S.len || 1), ay = (S.b.y - S.a.y) / (S.len || 1);
      const bx = (R.b.x - R.a.x) / (R.len || 1), by = (R.b.y - R.a.y) / (R.len || 1);
      return Math.abs(ax * by - ay * bx) <= 0.19;
    });
    const nearPos = sameDir.length > 0 ? coveredFrac(sPts[si], sameDir, posTol) : 0;
    if (nearPos >= USED_FRAC && ref.length > 0) {
      const partner = sameDir.reduce((bx, R) => (perpGap(R, S) < perpGap(bx, S) ? R : bx), sameDir[0]);
      items.push({
        kind: 'position', a: S.a, b: S.b, type: S.type,
        reason: `方向正确但位置/尺寸偏差约 ${perpGap(partner, S).toFixed(1)}mm（容差 ${tol}mm）：按三等关系（长对正/高平齐/宽相等）重新传递该线位置。`,
      });
    } else {
      items.push({ kind: 'extra', a: S.a, b: S.b, type: S.type, reason: '参考视图中不存在该线：多余线（答案中没有该方向的图线），或位置完全错误。' });
    }
  });

  // 投影对应关系：整体范围（允许 2×容差 与 8% 相对偏差，避免手绘抖动误报）
  const sb = bbox(student);
  const rb = bbox(ref);
  const limW = Math.max(2 * tol, 0.08 * rb.w);
  const limH = Math.max(2 * tol, 0.08 * rb.h);
  if (student.length > 0 && ref.length > 0 && (Math.abs(sb.w - rb.w) > limW || Math.abs(sb.h - rb.h) > limH)) {
    items.push({
      kind: 'projection',
      a: { x: 0, y: 0 }, b: { x: sb.w, y: sb.h }, type: 'visible',
      reason: `投影对应错误：你的范围 ${sb.w.toFixed(1)}×${sb.h.toFixed(1)}mm ≠ 参考 ${rb.w.toFixed(1)}×${rb.h.toFixed(1)}mm（长对正/高平齐/宽相等）。`,
    });
  }

  const counts: Record<JudgeItem['kind'], number> = { correct, missing: 0, extra: 0, position: 0, linetype, projection: 0 };
  for (const it of items) if (it.kind !== 'correct' && it.kind !== 'linetype') counts[it.kind]++;
  const totalWeight = ev.weight || ref.length || 1;
  const earnedWeight = ev.earned;
  const score = ref.length > 0 ? Math.min(100, Math.round((earnedWeight / totalWeight) * 100)) : 0;

  const boundaryNote = opts.exhaustive === false
    ? `判断边界：本题为多解题，评分仅对照已验证的 ${answers.length} 个候选答案集合；搜索未穷尽所有解，集合外的结构不被直接否定，需补充约束或人工复核。`
    : null;

  const centerRefs = ref.filter((R) => R.type === 'center').length;
  const basis = `评分依据（公开）：加权覆盖 ${earnedWeight.toFixed(2)} / 总权重 ${totalWeight.toFixed(2)} = ${score} 分（粗实线与虚线权重 1，中心线权重 ${LINE_WEIGHT.center}）；判为正确的参考线 ${correct}/${ref.length}，其中中心线 ${ref.filter((R) => R.type === 'center').length}/${centerRefs}；线型错误 ${linetype}、缺失 ${counts.missing}、多余 ${counts.extra}、位置尺寸 ${counts.position}、投影对应 ${counts.projection}。判题模型：参考线采样点覆盖比例 ≥${Math.round(COVER_FRAC * 100)}%（垂直容差 ${tol}mm、位置容差 ${posTol}mm）；绘制顺序、重复描线、中途抬笔不影响判定。`;

  return { score, items, counts, matchedAnswer: best, boundaryNote, basis, referenceCount: ref.length, studentCount: student.length };
}