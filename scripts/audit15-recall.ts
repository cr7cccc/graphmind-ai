/**
 * 求解器召回基准（阶段13 第三轮）：以“长方体在任意位置挖除一个矩形腔/槽”这类
 * 教材常见形体为真值，考察两视图 → 第三视图的实际召回率与候选可靠性。
 *
 * 与 audit15 的区别：audit15 的第⑦组用随机占用多胞体（明显超出受支持范围，
 * 用于说明边界）；本脚本用**受支持范围内但位置不受限**的形体，用于度量算法能力。
 *
 * 运行：npx tsx scripts/audit15-recall.ts
 */
import { buildCellModel, cellModelToDrawing, createSolid, fillBox, carveBox, cellCount, solidComponentCount } from '../src/cells';
import { extractView, type ViewGraphic } from '../src/core/exercise';
import { solveThirdView, type ViewCombo } from '../src/engines/ThirdViewSolver';
import type { ViewId } from '../src/core/types';
import { writeFileSync } from 'node:fs';

const lines: string[] = [];
const out = (s: string) => { lines.push(s); console.log(s); };

function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Seg = { a: { x: number; y: number }; b: { x: number; y: number }; type: string };

function segs(g: ViewGraphic): Seg[] {
  const o: Seg[] = [];
  for (const s of g.strokes) {
    if (s.type === 'center') continue; // 中心线为标注性图线，不参与形体一致性判定
    const n = s.points.length, sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) o.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type });
  }
  return o;
}

function distPS(p: { x: number; y: number }, a: { x: number; y: number }, b: { x: number; y: number }): number {
  const dx = b.x - a.x, dy = b.y - a.y, l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
  return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
}

/** 独立采样覆盖比对（与产品 geoSignature 不同的判据） */
function cover(A: Seg[], B: Seg[], tol = 0.06): number {
  let hit = 0, tot = 0;
  for (const s of A) {
    const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
    const n = Math.max(3, Math.ceil(len / 0.2));
    for (let i = 0; i <= n; i++) {
      const t = 0.1 + (0.8 * i) / n;
      const p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
      tot++;
      if (B.some((o) => o.type === s.type && distPS(p, o.a, o.b) <= tol)) hit++;
    }
  }
  return tot ? hit / tot : 1;
}

function sameView(a: ViewGraphic, b: ViewGraphic): boolean {
  const x = segs(a), y = segs(b);
  return cover(x, y) >= 0.97 && cover(y, x) >= 0.97;
}

out('# 求解器教材型召回基准（长方体 − 任意位置矩形腔/槽）');
out('');

const COMBOS: { combo: ViewCombo; known: ViewId[]; missing: ViewId; seed: number }[] = [
  { combo: 'front-top', known: ['front', 'top'], missing: 'left', seed: 991 },
  { combo: 'front-left', known: ['front', 'left'], missing: 'top', seed: 2024 },
  { combo: 'top-left', known: ['top', 'left'], missing: 'front', seed: 55 },
];

for (const cfg of COMBOS) {
  const rnd = seeded(cfg.seed);
  let shapes = 0, recall = 0, checked = 0, unsound = 0, guard = 0, sumMs = 0, sumSearched = 0;
  const missed: string[] = [];
  while (shapes < 12 && guard++ < 600) {
    const nx = 5 + Math.floor(rnd() * 3), ny = 4 + Math.floor(rnd() * 2), nz = 3 + Math.floor(rnd() * 3);
    const s = createSolid('b', '基准体', { nx, ny, nz }, 10);
    fillBox(s, [0, 0, 0], [nx, ny, nz]);
    const axis = Math.floor(rnd() * 3) as 0 | 1 | 2;
    const cw = 1 + Math.floor(rnd() * 2), cd = 1 + Math.floor(rnd() * 2);
    const limU = axis === 0 ? ny : nx, limV = axis === 2 ? ny : nz;
    const i0 = 1 + Math.floor(rnd() * Math.max(1, limU - cw - 1));
    const j0 = Math.floor(rnd() * Math.max(1, limV - cd));
    const through = rnd() < 0.5;
    const lo = [0, 0, 0], hi = [nx, ny, nz];
    const uu = axis === 0 ? 1 : 0, vv = axis === 2 ? 1 : 2;
    lo[uu] = i0; hi[uu] = i0 + cw; lo[vv] = j0; hi[vv] = j0 + cd;
    if (!through) { lo[axis] = 0; hi[axis] = 1 + Math.floor(rnd() * (nz - 1)); }
    carveBox(s, lo as [number, number, number], hi as [number, number, number]);
    if (cellCount(s) < 8 || solidComponentCount(s) !== 1) continue;
    const model = buildCellModel(s);
    if (!model.report.ok) continue;
    const d = cellModelToDrawing(model);
    const views: Record<string, { graphic: ViewGraphic; mm: boolean }> = {};
    for (const k of cfg.known) views[k] = { graphic: extractView(d, k), mm: true };
    const res = solveThirdView({
      combo: cfg.combo,
      views: views as never,
      cellSize: 10,
      constraints: { allowCurved: false },
      budget: { maxCandidates: 4000, maxMs: 20000 },
    });
    sumMs += res.elapsedMs;
    sumSearched += res.searched;
    const truth = extractView(d, cfg.missing);
    let found = false;
    for (const c of res.candidates) {
      for (const k of cfg.known) {
        checked++;
        if (!sameView(extractView(c.drawing, k), views[k].graphic)) unsound++;
      }
      if (sameView(c.missingView, truth)) found = true;
    }
    if (found) recall++;
    else missed.push(`${nx}×${ny}×${nz}/${['X', 'Y', 'Z'][axis]}${through ? '贯通' : '盲'}腔(${res.status})`);
    shapes++;
  }
  out(`## ${cfg.combo} → ${cfg.missing}`);
  out(`- 样本 ${shapes} 个；召回真解 ${recall}/${shapes} = ${Math.round((100 * recall) / Math.max(1, shapes))}%`);
  out(`- 候选可靠性：已知视图独立复现检查 ${checked} 项，未通过 ${unsound} 项（伪候选必须为 0）`);
  out(`- 平均搜索 ${(sumSearched / Math.max(1, shapes)).toFixed(0)} 个候选，平均耗时 ${(sumMs / Math.max(1, shapes)).toFixed(0)}ms（预算 4000/20000ms）`);
  if (missed.length) out(`- 未召回：${missed.join('，')}`);
  out('');
}

writeFileSync('docs/quality/results/ARTIFACTS_recall.txt', lines.join('\n') + '\n');
out('原始输出：docs/quality/results/ARTIFACTS_recall.txt');
