/**
 * 独立复核（比赛复审用）：所有关键判定均使用本脚本自写的实现，不复用被测代码的
 * BVH/射线/签名/判题路径，以独立验证下列声称是否成立：
 *   ① 可见/隐藏线分类（第一角投影 + 面遮挡）
 *   ② 2D 笔画与其 3D 源棱边的联动对应（可见线的源点必须真的在最前表面）
 *   ③ 三等关系与视图布局、图线退化/虚实重合不变量
 *   ④ 两视图求解器：仅输出经重投影复核的候选 + 是否包含真解
 *   ⑤ 练习判题器：真实学生作答变形（乱序/重复描线/抬笔分段/手绘抖动）不被误判
 *   ⑥ 随机单元复体压力：拓扑审计 + 上述不变量
 *
 * 运行：npx tsx scripts/audit15.ts [--heavy]
 */
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { VIEW_DIRS } from '../src/core/edges';
import { extractView, type ViewGraphic } from '../src/core/exercise';
import type { Drawing2D, Point2, Stroke2D, Vec3, ViewId } from '../src/core/types';
import { solveThirdView, type ViewCombo } from '../src/engines/ThirdViewSolver';
import { BANK, loadProblem } from '../src/engines/ProblemBank';
import { judgePractice } from '../src/engines/PracticeJudge';
import type { RawSeg } from '../src/core/normalize2d';
import { writeFileSync } from 'node:fs';
import { buildCellModel, cellModelToMesh, cellModelToDrawing, cellCount, createSolid, fillBox, carveBox, solidComponentCount } from '../src/cells';

type MeshLike = { positions: Float32Array; triangles: Uint32Array; scale: number };

const HEAVY = process.argv.includes('--heavy');
const VIEWS: ViewId[] = ['front', 'top', 'left'];
const lines: string[] = [];
const out = (s: string) => {
  lines.push(s);
  console.log(s);
};

function mulberry32(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* ============ 独立三角求交 / 点到三角形距离（暴力，无 BVH、无 three.Ray） ============ */
function rayHit(mesh: MeshLike, o: Vec3, d: Vec3, tMin: number): number {
  const pos = mesh.positions, tri = mesh.triangles;
  let best = Infinity;
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
    const ax = pos[a], ay = pos[a + 1], az = pos[a + 2];
    const e1x = pos[b] - ax, e1y = pos[b + 1] - ay, e1z = pos[b + 2] - az;
    const e2x = pos[c] - ax, e2y = pos[c + 1] - ay, e2z = pos[c + 2] - az;
    const px = d[1] * e2z - d[2] * e2y, py = d[2] * e2x - d[0] * e2z, pz = d[0] * e2y - d[1] * e2x;
    const det = e1x * px + e1y * py + e1z * pz;
    if (Math.abs(det) < 1e-13) continue;
    const inv = 1 / det;
    const tx = o[0] - ax, ty = o[1] - ay, tz = o[2] - az;
    const u = (tx * px + ty * py + tz * pz) * inv;
    if (u < -1e-9 || u > 1 + 1e-9) continue;
    const qx = ty * e1z - tz * e1y, qy = tz * e1x - tx * e1z, qz = tx * e1y - ty * e1x;
    const v = (d[0] * qx + d[1] * qy + d[2] * qz) * inv;
    if (v < -1e-9 || u + v > 1 + 1e-9) continue;
    const t = (e2x * qx + e2y * qy + e2z * qz) * inv;
    if (t > tMin && t < best) best = t;
  }
  return best;
}

function distPointTri(px: number, py: number, pz: number, pos: Float32Array, i: number, j: number, k: number): number {
  const ax = pos[i], ay = pos[i + 1], az = pos[i + 2];
  const bx = pos[j], by = pos[j + 1], bz = pos[j + 2];
  const cx = pos[k], cy = pos[k + 1], cz = pos[k + 2];
  const abx = bx - ax, aby = by - ay, abz = bz - az;
  const acx = cx - ax, acy = cy - ay, acz = cz - az;
  const nx = aby * acz - abz * acy, ny = abz * acx - abx * acz, nz = abx * acy - aby * acx;
  const n2 = nx * nx + ny * ny + nz * nz;
  const pax = px - ax, pay = py - ay, paz = pz - az;
  if (n2 < 1e-24) {
    const t = Math.max(0, Math.min(1, (pax * abx + pay * aby + paz * abz) / (abx * abx + aby * aby + abz * abz || 1)));
    return Math.hypot(pax - abx * t, pay - aby * t, paz - abz * t);
  }
  const dist = (pax * nx + pay * ny + paz * nz) / Math.sqrt(n2);
  // 重心坐标投影，再夹到三角形内
  const d00 = abx * abx + aby * aby + abz * abz, d01 = abx * acx + aby * acy + abz * acz, d11 = acx * acx + acy * acy + acz * acz;
  const d02 = pax * abx + pay * aby + paz * abz, d12 = pax * acx + pay * acy + paz * acz;
  const den = d00 * d11 - d01 * d01 || 1e-24;
  let u = (d11 * d02 - d01 * d12) / den;
  let v = (d00 * d12 - d01 * d02) / den;
  if (u < 0) u = 0;
  if (v < 0) v = 0;
  if (u + v > 1) {
    const s = (d02 / (d00 || 1e-24));
    const t = Math.max(0, Math.min(1, s));
    u = t; v = 0;
  }
  const qx = ax + abx * u + acx * v - px;
  const qy = ay + aby * u + acy * v - py;
  const qz = az + abz * u + acz * v - pz;
  return Math.hypot(qx, qy, qz, Math.abs(dist) * 0);
}

function distToMesh(mesh: MeshLike, p: Vec3): number {
  const pos = mesh.positions, tri = mesh.triangles;
  let best = Infinity;
  for (let i = 0; i < tri.length; i += 3) {
    const d = distPointTri(p[0], p[1], p[2], pos, tri[i] * 3, tri[i + 1] * 3, tri[i + 2] * 3);
    if (d < best) best = d;
  }
  return best;
}

/**
 * 独立可见性判定：给定点 p 位于网格表面附近（否则返回 null 表示该点不可评估，
 * 例如曲面 96 段折线的弦中点落在实体内部），从观察者一侧沿视线发射，
 * 若最近的第一个交点比 p 更靠近观察者 → p 被遮挡。
 */
function oracleVisible(mesh: MeshLike, p: Vec3, dir: Vec3): boolean | null {
  const tolSurf = mesh.scale * 1.5e-3;
  if (distToMesh(mesh, p) > tolSurf) return null;
  const L = mesh.scale * 3;
  const o: Vec3 = [p[0] + dir[0] * L, p[1] + dir[1] * L, p[2] + dir[2] * L];
  const d: Vec3 = [-dir[0], -dir[1], -dir[2]];
  const t = rayHit(mesh, o, d, 1e-6);
  if (!isFinite(t)) return true; // 射线上根本碰不到模型（含 p 自身）→ 视为可见
  return t >= L - mesh.scale * 2.5e-3;
}

/* ============ 独立 2D 线段比对（采样覆盖，不复用 geoSignature 量化） ============ */
type Seg = { a: Point2; b: Point2; type: 'visible' | 'hidden' | 'center' };

function segsOf(g: ViewGraphic, off: Point2 = { x: 0, y: 0 }): Seg[] {
  const s: Seg[] = [];
  for (const st of g.strokes) {
    // 0.17.0 起中心线按权重计入判题，故复核脚本也必须把中心线视为“规范作答的一部分”
    if (st.type !== 'visible' && st.type !== 'hidden' && st.type !== 'center') continue;
    const n = st.points.length;
    const sc = st.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) {
      s.push({
        a: { x: st.points[i].x - off.x, y: st.points[i].y - off.y },
        b: { x: st.points[(i + 1) % n].x - off.x, y: st.points[(i + 1) % n].y - off.y },
        type: st.type as Seg['type'],
      });
    }
  }
  return s;
}

function distPointSeg(p: Point2, a: Point2, b: Point2): number {
  const dx = b.x - a.x, dy = b.y - a.y;
  const l2 = dx * dx + dy * dy;
  if (l2 === 0) return Math.hypot(p.x - a.x, p.y - a.y);
  const t = Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2));
  return Math.hypot(p.x - (a.x + t * dx), p.y - (a.y + t * dy));
}

function coverage(A: Seg[], B: Seg[], tol: number): number {
  let hit = 0, total = 0;
  for (const s of A) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    if (len < tol) continue;
    const n = Math.max(4, Math.ceil(len / Math.max(0.2, tol / 4)));
    for (let i = 0; i <= n; i++) {
      const t = 0.08 + (0.84 * i) / n;
      const p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
      total++;
      if (B.some((o) => o.type === s.type && distPointSeg(p, o.a, o.b) <= tol)) hit++;
    }
  }
  return total === 0 ? 1 : hit / total;
}

function matchViews(A: ViewGraphic, B: ViewGraphic, tol = 0.06) {
  const a = segsOf(A), b = segsOf(B);
  return { forward: coverage(a, b, tol), backward: coverage(b, a, tol) };
}

function overlapLen(a: Seg, b: Seg): number {
  const ax = a.b.x - a.a.x, ay = a.b.y - a.a.y, bx = b.b.x - b.a.x, by = b.b.y - b.a.y;
  const la = Math.hypot(ax, ay), lb = Math.hypot(bx, by);
  if (la < 1e-9 || lb < 1e-9) return 0;
  if (Math.abs((ax * by - ay * bx) / (la * lb)) > 1e-6) return 0;
  const ux = ax / la, uy = ay / la;
  const proj = (p: Point2) => (p.x - a.a.x) * ux + (p.y - a.a.y) * uy;
  const b0 = proj(b.a), b1 = proj(b.b);
  const lo = Math.max(0, Math.min(b0, b1)), hi = Math.min(la, Math.max(b0, b1));
  if (hi - lo <= 0) return 0;
  const perp = Math.abs((b.a.x - a.a.x) * -uy + (b.a.y - a.a.y) * ux);
  return perp <= 1e-4 ? hi - lo : 0;
}

/* ============ 复核 ①②：可见性分类 + 联动源点对应 ============ */
type VisResult = {
  model: string;
  samples: number; evaluated: number; agree: number; skipped: number;
  disagree: { view: ViewId; stroke: number; type: string; ok: number; n: number }[];
  linkageBad: { view: ViewId; stroke: number; depthErr: string }[];
};

function auditVisibility(model: string, mesh: MeshLike, drawing: Drawing2D): VisResult {
  const res: VisResult = { model, samples: 0, evaluated: 0, agree: 0, skipped: 0, disagree: [], linkageBad: [] };
  for (const st of drawing.strokes) {
    if (st.type === 'center') continue;
    const src = st.source3D;
    if (!src || src.length < 2 || src.length !== st.points.length) continue;
    const dir = VIEW_DIRS[st.view];
    const nc = st.closed ? src.length : src.length - 1;
    const pts: Vec3[] = [];
    for (let i = 0; i < nc; i++) {
      const a = src[i], b = src[(i + 1) % src.length];
      pts.push(a);
      pts.push([(a[0] + b[0]) / 2, (a[1] + b[1]) / 2, (a[2] + b[2]) / 2]);
    }
    pts.push(src[src.length - 1]);
    let ok = 0, n = 0, skipped = 0;
    for (const p of pts) {
      res.samples++;
      const v = oracleVisible(mesh, p, dir);
      if (v === null) { skipped++; res.skipped++; continue; }
      res.evaluated++;
      n++;
      const expectVisible = st.type === 'visible';
      if (v === expectVisible) { ok++; res.agree++; }
    }
    if (n > 0 && ok / n < 0.5) res.disagree.push({ view: st.view, stroke: st.id, type: st.type, ok, n });
    // 联动：可见线自己的源顶点（不含弦中点）应位于最前表面
    if (st.type === 'visible') {
      let occludedVerts = 0, verts = 0;
      for (const p of src) {
        const v = oracleVisible(mesh, p, dir);
        if (v === null) continue;
        verts++;
        if (!v) occludedVerts++;
      }
      if (verts > 0 && occludedVerts === verts) {
        res.linkageBad.push({ view: st.view, stroke: st.id, depthErr: `${occludedVerts}/${verts} 个源顶点实际被遮挡` });
      }
    }
  }
  return res;
}

/* ============ 复核 ③：布局与不变量 ============ */
function auditLayout(mesh: MeshLike & { bbox: { min: Vec3; max: Vec3 } }, d: Drawing2D): string[] {
  const errs: string[] = [];
  const { min, max } = mesh.bbox;
  const X = max[0] - min[0], Y = max[1] - min[1], Z = max[2] - min[2];
  const v = d.views;
  if (Math.abs(v.front.w - X) > 1e-6 || Math.abs(v.front.h - Z) > 1e-6) errs.push(`主视图 ${v.front.w}×${v.front.h} ≠ X×Z ${X}×${Z}`);
  if (Math.abs(v.top.w - X) > 1e-6 || Math.abs(v.top.h - Y) > 1e-6) errs.push(`俯视图 ${v.top.w}×${v.top.h} ≠ X×Y`);
  if (Math.abs(v.left.w - Y) > 1e-6 || Math.abs(v.left.h - Z) > 1e-6) errs.push(`左视图 ${v.left.w}×${v.left.h} ≠ Y×Z`);
  if (Math.abs(v.front.x - v.top.x) > 1e-6) errs.push('长对正失效');
  if (Math.abs(v.front.y - v.left.y) > 1e-6) errs.push('高平齐失效');
  if (Math.abs(v.top.h - v.left.w) > 1e-6) errs.push('宽相等失效');
  for (const st of d.strokes) {
    if (st.type === 'center') continue;
    const lay = v[st.view];
    for (const p of st.points) {
      if (p.x < lay.x - 1e-6 || p.x > lay.x + lay.w + 1e-6 || p.y < lay.y - 1e-6 || p.y > lay.y + lay.h + 1e-6) {
        errs.push(`笔画#${st.id}(${st.type}) 超出 ${st.view} 图框`);
        break;
      }
    }
  }
  return errs;
}

function auditStrokeInvariants(d: Drawing2D): string[] {
  const errs: string[] = [];
  const byView = new Map<ViewId, Seg[]>();
  for (const st of d.strokes) {
    if (st.type === 'center') continue;
    const off = d.views[st.view];
    const segs = segsOf({ strokes: [st] as Stroke2D[], w: 0, h: 0 }, off);
    for (const s of segs) if (Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) < 1e-9) errs.push(`零长线段 stroke#${st.id}`);
    byView.set(st.view, [...(byView.get(st.view) ?? []), ...segs]);
  }
  for (const [view, segs] of byView) {
    const vis = segs.filter((s) => s.type === 'visible');
    const hid = segs.filter((s) => s.type === 'hidden');
    let worst = 0;
    for (const a of vis) for (const b of hid) worst = Math.max(worst, overlapLen(a, b));
    if (worst > 0.05) errs.push(`${view} 可见/隐藏共线重合 ${worst.toFixed(2)}mm`);
  }
  return errs;
}

/* ============ 复核 ④：求解器 ============ */
function auditSolver(truths: { name: string; drawing: Drawing2D }[], combo: ViewCombo) {
  const known: ViewId[] = combo === 'front-top' ? ['front', 'top'] : combo === 'front-left' ? ['front', 'left'] : ['top', 'left'];
  const missing: ViewId = combo === 'front-top' ? 'left' : combo === 'front-left' ? 'top' : 'front';
  const rows: string[] = [];
  let sound = 0, unsound = 0, recall = 0;
  for (const t of truths) {
    const views: Partial<Record<ViewId, { graphic: ViewGraphic; mm: boolean }>> = {};
    for (const k of known) views[k] = { graphic: extractView(t.drawing, k), mm: true };
    const res = solveThirdView({
      combo,
      views,
      cellSize: 10,
      constraints: {},
      budget: { maxCandidates: HEAVY ? 6000 : 3000, maxMs: HEAVY ? 60000 : 25000 },
    });
    let allSound = true, hitTruth = false;
    for (const c of res.candidates) {
      for (const k of known) {
        const cmp = matchViews(extractView(c.drawing, k), views[k]!.graphic);
        if (cmp.forward < 0.97 || cmp.backward < 0.97) { allSound = false; unsound++; } else sound++;
      }
      const cmpM = matchViews(c.missingView, extractView(t.drawing, missing));
      if (cmpM.forward >= 0.98 && cmpM.backward >= 0.98) hitTruth = true;
    }
    if (hitTruth) recall++;
    rows.push(
      `  ${t.name.padEnd(20, ' ')} 状态=${res.status.padEnd(10)} 候选=${res.candidates.length} 搜索=${res.searched} ` +
        `穷尽=${res.exhausted} 耗时=${res.elapsedMs}ms 含真解=${hitTruth ? '是' : '否'}`,
    );
  }
  return { rows, sound, unsound, recall, total: truths.length };
}

/* ============ 复核 ⑤：判题器（逐项隔离变形） ============ */
function auditJudge() {
  const rnd = mulberry32(20261125);
  const cases: { id: string; label: string; segs: RawSeg[] }[] = [];
  const results: { id: string; label: string; score: number; counts: string; bad: boolean }[] = [];
  const errs: string[] = [];
  for (const p of BANK) {
    const loaded = loadProblem(p);
    const ans = loaded.answer;
    const base = segsOf({ strokes: ans.strokes, w: ans.w, h: ans.h });
    const asSegs = (arr: Seg[]): RawSeg[] => arr.map((s) => ({ a: s.a, b: s.b, type: s.type }));
    const jitter = (arr: Seg[], amp: number): Seg[] =>
      arr.map((s) => ({ type: s.type, a: { x: s.a.x + (rnd() - 0.5) * amp * 2, y: s.a.y + (rnd() - 0.5) * amp * 2 }, b: { x: s.b.x + (rnd() - 0.5) * amp * 2, y: s.b.y + (rnd() - 0.5) * amp * 2 } }));
    const dup = (arr: Seg[]): Seg[] => {
      const o: Seg[] = [];
      for (const s of arr) { o.push(s); if (rnd() < 0.35) o.push(s); }
      return o;
    };
    const split = (arr: Seg[]): Seg[] => {
      const o: Seg[] = [];
      for (const s of arr) {
        if (rnd() < 0.4) {
          const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          o.push({ ...s, b: m }, { ...s, a: m });
        } else o.push(s);
      }
      return o;
    };
    const variants: [string, Seg[]][] = [
      ['标准原样', base],
      ['乱序+重复描线', asOrdered(dup(base), rnd)],
      ['抬笔分段', split(base)],
      ['抖动0.5mm', jitter(base, 0.5)],
      ['抖动1.0mm', jitter(base, 1.0)],
      ['乱序+重复+分段+抖动0.6', jitter(split(dup(asOrdered(base, rnd))), 0.6)],
    ];
    for (const [label, arr] of variants) {
      const r = judgePractice(asSegs(arr as Seg[]), [ans], { targetView: p.targetView, exhaustive: true });
      const bad = r.counts.missing > 0 || r.counts.extra > 0 || r.counts.position > 0 || r.counts.linetype > 0 || r.counts.projection > 0 || r.score < 100;
      results.push({ id: p.id, label, score: r.score, counts: `缺${r.counts.missing} 多${r.counts.extra} 位${r.counts.position} 型${r.counts.linetype} 投${r.counts.projection}`, bad });
      if (bad) errs.push(`${p.id}「${label}」被扣为 ${r.score}（${results.at(-1)!.counts}）`);
      if (r.score > 100) errs.push(`${p.id}「${label}」得分 ${r.score} > 100（评分未封顶）`);
    }
    // 负例：必须被发现
    const dropOne = base.slice(1);
    const r2 = judgePractice(asSegs(dropOne), [ans], { targetView: p.targetView, exhaustive: true });
    if (!(r2.counts.missing >= 1 && r2.score < 100)) errs.push(`${p.id} 漏画一条线未被判出（分=${r2.score}）`);
    const extra = [...base, { a: { x: 1, y: 1 }, b: { x: ans.w - 1, y: ans.h - 1 }, type: 'visible' as const }];
    const r3 = judgePractice(asSegs(extra), [ans], { targetView: p.targetView, exhaustive: true });
    if (r3.counts.extra < 1) errs.push(`${p.id} 多余无关线未被判出`);
    const hi = base.findIndex((s) => s.type === 'hidden');
    if (hi >= 0) {
      const flip = base.map((s, i) => (i === hi ? { ...s, type: 'visible' as const } : s));
      const r4 = judgePractice(asSegs(flip), [ans], { targetView: p.targetView, exhaustive: true });
      if (r4.counts.linetype < 1) errs.push(`${p.id} 虚线误画实线未被判出`);
    }
    const shift = base.map((s, i) => (i === 0 ? { ...s, a: { x: s.a.x + 8, y: s.a.y }, b: { x: s.b.x + 8, y: s.b.y } } : s));
    const r5 = judgePractice(asSegs(shift), [ans], { targetView: p.targetView, exhaustive: true });
    if (r5.counts.position + r5.counts.projection + r5.counts.missing + r5.counts.extra < 1) {
      errs.push(`${p.id} 8mm 位移未被判出`);
    }
  }
  return { errs, results };
}

function asOrdered(arr: Seg[], rnd: () => number): Seg[] {
  const o = [...arr];
  for (let i = o.length - 1; i > 0; i--) {
    const j = Math.floor(rnd() * (i + 1));
    [o[i], o[j]] = [o[j], o[i]];
  }
  return o;
}

/* ============ 复核 ⑥：随机单元复体 ============ */
function randomSolids(n: number) {
  const rnd = mulberry32(20260001);
  const list: { name: string; mesh: ReturnType<typeof cellModelToMesh>; drawing: Drawing2D }[] = [];
  let guard = 0;
  while (list.length < n && guard++ < n * 60) {
    const s = createSolid('rnd', '随机单元体', { nx: 3, ny: 3, nz: 3 }, 10);
    for (let i = 0; i < 3; i++)
      for (let j = 0; j < 3; j++)
        for (let k = 0; k < 3; k++) if (rnd() < 0.55) fillBox(s, [i, j, k], [i + 1, j + 1, k + 1]);
    const c = cellCount(s);
    if (c < 6 || c > 24) continue;
    if (solidComponentCount(s) !== 1) continue;
    const model = buildCellModel(s);
    if (!model.report.ok) continue;
    list.push({ name: `rnd${String(list.length).padStart(2, '0')}(${c}单元)`, mesh: cellModelToMesh(model), drawing: cellModelToDrawing(model) });
  }
  return list;
}

/* ============ 主流程 ============ */
function main() {
  out(`# GraphMind AI 独立复核报告（${HEAVY ? 'heavy' : 'standard'}）`);
  out('');

  // ⓪ 复核工具自身的正确性：长方体（60×40×30，原点 (0,0,0)）手工已知答案
  {
    const spec = ALL_MODEL_LIBRARY.find((s) => s.id === 'cell-cuboid')!;
    const b = buildBundle(spec, defaultParams(spec));
    const { min, max } = b.mesh.bbox;
    const cx = (min[0] + max[0]) / 2, cy = (min[1] + max[1]) / 2, cz = (min[2] + max[2]) / 2;
    const probes: { p: Vec3; view: ViewId; expect: boolean; why: string }[] = [
      { p: [cx, min[1], cz], view: 'front', expect: true, why: '前面中心（朝向观察者）' },
      { p: [cx, max[1], cz], view: 'front', expect: false, why: '背面中心（被实体遮挡）' },
      { p: [cx, cy, max[2]], view: 'top', expect: true, why: '顶面中心' },
      { p: [cx, cy, min[2]], view: 'top', expect: false, why: '底面中心' },
      { p: [min[0], cy, cz], view: 'left', expect: true, why: '左端面中心（第一角左视由 −X 侧观察）' },
      { p: [max[0], cy, cz], view: 'left', expect: false, why: '右端面中心' },
      { p: [cx, cy, max[2] + 15], view: 'front', expect: true, why: '实体外空点（应判为不可评估：该点不在网格表面）', nan: true },
    ];
    let ok = 0;
    const det: string[] = [];
    for (const pr of probes) {
      const v = oracleVisible(b.mesh, pr.p, VIEW_DIRS[pr.view]);
      const want = (pr as { nan?: boolean }).nan ? v === null : v === pr.expect;
      if (want) ok++;
      else det.push(`✗ ${pr.why} ${pr.view} 期望${pr.expect ? '可见' : '遮挡'}，独立判定${v === null ? '不可评估' : v ? '可见' : '遮挡'}`);
    }
    out(`## ⓪ 复核工具自检（长方体 7 个手算点位）：${ok}/7 通过`);
    for (const d of det) out(`  - ${d}`);
    out('');
  }

  const visAll: VisResult[] = [];
  const layoutErrs: string[] = [];
  const strokeErrs: string[] = [];
  for (const spec of ALL_MODEL_LIBRARY) {
    const b = buildBundle(spec, defaultParams(spec));
    const r = auditVisibility(b.specName, b.mesh, b.drawing);
    visAll.push(r);
    layoutErrs.push(...auditLayout(b.mesh, b.drawing).map((e) => `[${b.specName}] ${e}`));
    strokeErrs.push(...auditStrokeInvariants(b.drawing).map((e) => `[${b.specName}] ${e}`));
  }
  const totEval = visAll.reduce((s, r) => s + r.evaluated, 0);
  const totAgree = visAll.reduce((s, r) => s + r.agree, 0);
  const badStrokes = visAll.flatMap((r) => r.disagree.map((d) => ({ ...d, model: r.model })));
  const linkBad = visAll.flatMap((r) => r.linkageBad.map((d) => ({ ...d, model: r.model })));

  out(`## ① 可见/隐藏线分类 vs 独立暴力射线求交`);
  out(`- 模型 ${ALL_MODEL_LIBRARY.length} 个；可评估采样点 ${totEval}（曲面折线弦中点等不在表面的点已判为不可评估 ${visAll.reduce((s, r) => s + r.skipped, 0)} 个）`);
  out(`- 独立判定一致率 = ${(100 * totAgree / Math.max(1, totEval)).toFixed(2)}%；单笔画一致率 <50% 的疑似错判 ${badStrokes.length} 条`);
  for (const s of badStrokes.slice(0, 15)) out(`  - ${s.model} / ${s.view} / #${s.stroke} (${s.type})：独立判定 ${s.ok}/${s.n} 与分类相符`);
  out('');
  out(`## ② 2D 笔画 → 3D 源棱边联动对应（可见线的源顶点必须真的在最前表面）`);
  out(`- 疑似“画线正确但联动指向被遮挡棱边”的可见笔画：${linkBad.length} 条`);
  for (const s of linkBad.slice(0, 20)) out(`  - ${s.model} / ${s.view} / #${s.stroke}：${s.depthErr}`);
  out('');

  out(`## ③ 三等关系 / 视图布局 / 图线退化与虚实重合`);
  out(`- 布局违规 ${layoutErrs.length} 条${layoutErrs.length ? '：' + layoutErrs.slice(0, 6).join('；') : ''}`);
  out(`- 退化/重合违规 ${strokeErrs.length} 条${strokeErrs.length ? '：' + strokeErrs.slice(0, 6).join('；') : ''}`);
  out('');

  const cells = ALL_MODEL_LIBRARY.filter((s) => s.id.startsWith('cell-'));
  out(`## ④ 求解器可靠性（主+俯 → 左；真值来自同一几何管线，候选独立重投影复核）`);
  const s1 = auditSolver(cells.map((spec) => {
    const b = buildBundle(spec, defaultParams(spec));
    return { name: b.specName, drawing: b.drawing };
  }), 'front-top');
  for (const r of s1.rows) out(r);
  out(`  小计：独立重投影复核 通过 ${s1.sound} / 未通过 ${s1.unsound}；含真解 ${s1.recall}/${s1.total}`);
  out('');

  out(`## ⑤ 判题器稳健性（${BANK.length} 题 × 6 种规范作答 + 4 类必判错变形）`);
  const j = auditJudge();
  out(`- 规范作答被误判：${j.errs.filter((e) => /被扣为|> 100/.test(e)).length} 条`);
  out(`- 必判错变形未被判出：${j.errs.filter((e) => /未被判出/.test(e)).length} 条`);
  for (const e of j.errs.slice(0, 25)) out(`  - ${e}`);
  out('');

  const N = HEAVY ? 120 : 40;
  out(`## ⑥ 随机单元复体压力（3×3×3 占用、单连通、拓扑审计通过，${N} 个）`);
  const rs = randomSolids(N);
  const rv = rs.map((x) => auditVisibility(x.name, x.mesh, x.drawing));
  const rEval = rv.reduce((s, r) => s + r.evaluated, 0);
  const rAgree = rv.reduce((s, r) => s + r.agree, 0);
  const rBad = rv.flatMap((r) => r.disagree.map((d) => `${r.model} ${d.view}#${d.stroke}(${d.type}) ${d.ok}/${d.n}`));
  const rLink = rv.flatMap((r) => r.linkageBad.map((d) => `${r.model} ${d.view}#${d.stroke}`));
  const rLayout = rs.reduce((s, x) => s + auditLayout(x.mesh, x.drawing).length, 0);
  const rStroke = rs.reduce((s, x) => s + auditStrokeInvariants(x.drawing).length, 0);
  out(`- 生成 ${rs.length} 个；独立可见性采样 ${rEval} 点，一致率 ${(100 * rAgree / Math.max(1, rEval)).toFixed(2)}%`);
  out(`- 疑似错判笔画 ${rBad.length}；联动指向被遮挡棱边 ${rLink.length}`);
  for (const s of rBad.slice(0, 10)) out(`  - ${s}`);
  for (const s of rLink.slice(0, 10)) out(`  - 联动 ${s}`);
  out(`- 布局违规 ${rLayout}；退化/重合违规 ${rStroke}`);
  out('');

  out(`## ⑦ 求解器对随机占用多胞体的召回（前 6 个；**超出受支持范围的压力测试**，教材型基准见 scripts/audit15-recall.ts）`);
  const s2 = auditSolver(rs.slice(0, 6).map((x) => ({ name: x.name, drawing: x.drawing })), 'front-top');
  for (const r of s2.rows) out(r);
  out(`  小计：通过独立复核 ${s2.sound} / 未通过 ${s2.unsound}；含真解 ${s2.recall}/6`);

  writeFileSync('docs/quality/results/ARTIFACTS_audit15.txt', lines.join('\n') + '\n');
  out('');
  out('原始输出：docs/quality/results/ARTIFACTS_audit15.txt');
}

main();
