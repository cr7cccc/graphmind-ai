/**
 * 阶段13 复审修复的回归测试（由独立复核脚本 scripts/audit15.ts 发现的两处真实缺陷）。
 *
 * 缺陷 A：arrange2d 共线重合合并时，3D 源端点取自“组内第一个覆盖该参数的原子”，
 *         同一条 2D 线上存在不同深度棱边时，会把不同深度原子的端点拼成空间中不存在的
 *         斜线 → 线型复核被误导、三维联动高亮指向错误棱边、2D/3D 不再同源。
 * 缺陷 B：PracticeJudge 以“平行度 + 60% 重叠”判匹配，短线段在 ±1mm 端点抖动下平行度即
 *         被破坏，正确作答被误判为“缺失 + 多余”；分数按学生线段计数，重复覆盖可超过
 *         参考线数 → 出现 120/125 分。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { VIEW_DIRS } from '../src/core/edges';
import { isPointVisible } from '../src/core/solid';
import { buildDraftPlan } from '../src/core/draftplan';
import type { Stroke2D, Vec3, ViewId } from '../src/core/types';
import { judgePractice, LINE_WEIGHT } from '../src/engines/PracticeJudge';
import { BANK, loadProblem } from '../src/engines/ProblemBank';
import { geoSignature } from '../src/engines/ThirdViewSolver';
import type { RawSeg } from '../src/core/normalize2d';
import { runSelfTest } from '../src/core/selftest';
import { APP_VERSION, SELFTEST_ITEM_COUNT } from '../src/core/version';
import { readFileSync } from 'node:fs';
import { buildCellModel, cellModelToMesh, cellModelToDrawing, cellCount, createSolid, fillBox, carveBox, solidComponentCount } from '../src/cells';
import { solveThirdView } from '../src/engines/ThirdViewSolver';
import { extractView, type ViewGraphic } from '../src/core/exercise';

/* ---------------- 测试用随机单元体（与产品同一管线） ---------------- */
function seeded(seed: number) {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = Math.imul(a ^ (a >>> 15), 1 | a);
    t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

type Case = { name: string; mesh: ReturnType<typeof cellModelToMesh>; drawing: ReturnType<typeof buildBundle>['drawing'] };

function randomCellCases(count: number, seed: number): Case[] {
  const rnd = seeded(seed);
  const list: Case[] = [];
  let guard = 0;
  while (list.length < count && guard++ < count * 200) {
    const s = createSolid('rnd', '随机单元体', { nx: 3, ny: 3, nz: 3 }, 10);
    for (let i = 0; i < 3; i++) for (let j = 0; j < 3; j++) for (let k = 0; k < 3; k++) if (rnd() < 0.55) fillBox(s, [i, j, k], [i + 1, j + 1, k + 1]);
    const c = cellCount(s);
    if (c < 6 || c > 24) continue;
    if (solidComponentCount(s) !== 1) continue;
    const model = buildCellModel(s);
    if (!model.report.ok) continue;
    list.push({ name: `rnd${list.length}(${c}单元)`, mesh: cellModelToMesh(model), drawing: cellModelToDrawing(model) });
  }
  return list;
}

function libraryCases(): Case[] {
  return ALL_MODEL_LIBRARY.map((spec) => {
    const b = buildBundle(spec, defaultParams(spec));
    return { name: b.specName, mesh: b.mesh, drawing: b.drawing };
  });
}

/** 点到网格的最小距离（独立实现，用作“该点是否位于几何表面”护栏） */
function distToMeshSurface(mesh: { positions: Float32Array; triangles: Uint32Array }, p: Vec3): number {
  const pos = mesh.positions, tri = mesh.triangles;
  let best = Infinity;
  for (let i = 0; i < tri.length; i += 3) {
    const a = tri[i] * 3, b = tri[i + 1] * 3, c = tri[i + 2] * 3;
    for (const v of [a, b, c]) best = Math.min(best, Math.hypot(p[0] - pos[v], p[1] - pos[v + 1], p[2] - pos[v + 2]));
    const e1 = [pos[b] - pos[a], pos[b + 1] - pos[a + 1], pos[b + 2] - pos[a + 2]];
    const e2 = [pos[c] - pos[a], pos[c + 1] - pos[a + 1], pos[c + 2] - pos[a + 2]];
    const n = [e1[1] * e2[2] - e1[2] * e2[1], e1[2] * e2[0] - e1[0] * e2[2], e1[0] * e2[1] - e1[1] * e2[0]];
    const nn = Math.hypot(n[0], n[1], n[2]);
    if (nn < 1e-18) continue;
    best = Math.min(best, Math.abs(n[0] * (p[0] - pos[a]) + n[1] * (p[1] - pos[a + 1]) + n[2] * (p[2] - pos[a + 2])) / nn);
  }
  return best;
}

/* ---------------- 缺陷 A 回归 ---------------- */

test('A1 笔画 2D 坐标与 3D 源点在第一角投影映射下一致（≤0.01mm）', () => {
  let checked = 0, worst = 0;
  const ex: string[] = [];
  for (const spec of ALL_MODEL_LIBRARY) {
    const b = buildBundle(spec, defaultParams(spec));
    const { min, max } = b.mesh.bbox;
    for (const st of b.drawing.strokes) {
      if (st.type === 'center' || !st.source3D || st.source3D.length !== st.points.length) continue;
      const off = b.drawing.views[st.view];
      for (let i = 0; i < st.points.length; i++) {
        const q = st.points[i], p3 = st.source3D[i];
        const exp =
          st.view === 'front' ? { x: p3[0] - min[0], y: max[2] - p3[2] }
          : st.view === 'top' ? { x: p3[0] - min[0], y: max[1] - p3[1] }
          : { x: max[1] - p3[1], y: max[2] - p3[2] };
        const d = Math.hypot(q.x - off.x - exp.x, q.y - off.y - exp.y);
        checked++;
        if (d > worst) worst = d;
        if (d > 0.01 && ex.length < 6) ex.push(`${b.specName} ${st.view}#${st.id} 偏差 ${d.toFixed(3)}mm`);
      }
    }
  }
  assert.ok(checked > 800, `覆盖点数=${checked}`);
  assert.equal(ex.length, 0, `2D/3D 同源被破坏（最大偏差 ${worst.toFixed(3)}mm）：${ex.join(' | ')}`);
  assert.ok(worst <= 0.01, `联动精度应 ≤0.01mm，实测 ${worst.toFixed(4)}mm`);
});

test('A2 线型与 3D 源点遮挡状态一致（18 库模型 + 12 随机单元体压力）', () => {
  const cases = [...libraryCases(), ...randomCellCases(12, 20260001)];
  assert.equal(cases.length, 30);
  const bad: string[] = [];
  let evaluated = 0, strokes = 0;
  for (const c of cases) {
    const tol = c.mesh.scale * 1.5e-3;
    for (const st of c.drawing.strokes) {
      if (st.type === 'center' || !st.source3D || st.source3D.length < 2) continue;
      const dir = VIEW_DIRS[st.view as ViewId];
      let ok = 0, n = 0;
      for (const p of st.source3D) {
        // 折线角点之外的弦中点若不在表面上，则不是真实棱边上的点，不参与判定
        if (distToMeshSurface(c.mesh, p) > tol) continue;
        n++;
        if (isPointVisible(c.mesh, p, dir) === (st.type === 'visible')) ok++;
      }
      strokes++;
      evaluated += n;
      // 允许个别采样恰落在遮挡边界上；整体归属必须与线型一致
      if (n >= 3 && ok / n < 0.5) bad.push(`${c.name} ${st.view}#${st.id}(${st.type}) ${ok}/${n}`);
    }
  }
  assert.ok(evaluated > 1500, `有效采样点=${evaluated}，笔画=${strokes}`);
  assert.equal(bad.length, 0, `${bad.length} 条笔画线型与源点遮挡状态矛盾（联动会指向错误棱边）：${bad.slice(0, 8).join(' | ')}`);
});

test('A3 逐笔动画末帧 = 标准投影（12 个随机单元体，目标视图三选一轮测）', () => {
  const cases = randomCellCases(12, 31337);
  assert.ok(cases.length >= 10, `随机单元体=${cases.length}`);
  const targets: ViewId[] = ['left', 'top', 'front'];
  let checked = 0;
  for (let i = 0; i < cases.length; i++) {
    const c = cases[i];
    const target = targets[i % targets.length];
    const plan = buildDraftPlan(c.drawing, target);
    const truth = c.drawing.strokes.filter((s) => s.view === target);
    assert.deepEqual(plan.finalStrokes, truth, `${c.name} 目标 ${target}：末帧基准必须就是标准投影笔画集合`);
    // 覆盖性：每条标准笔画都必须在某个步骤中被真实绘制，且不重复绘制
    const ids = plan.steps.filter((s) => s.objectType === 'stroke').map((s) => s.strokeId!);
    const truthIds = truth.map((s) => s.id).sort((a, b) => a - b);
    assert.deepEqual([...ids].sort((a, b) => a - b), truthIds, `${c.name} 目标 ${target}：步骤笔画覆盖必须与标准投影一一对应`);
    for (const s of truth) {
      checked++;
      const seg = plan.steps.find((x) => x.objectType === 'stroke' && x.strokeId === s.id)!;
      assert.ok(seg, `${c.name} 目标 ${target}：标准笔画 #${s.id}(${s.type}) 未被任何步骤绘制`);
      assert.equal(
        seg.segments.length,
        s.closed ? s.points.length : s.points.length - 1,
        `${c.name} 目标 ${target}：#${s.id} 逐段坐标数与折线不一致`,
      );
    }
  }
  assert.ok(checked > 30, `覆盖标准笔画=${checked}`);
});

/* ---------------- 缺陷 B 回归 ---------------- */

function answerSegs(id: string): RawSeg[] {
  const g = loadProblem(BANK.find((p) => p.id === id)!).answer;
  return graphicSegs(g);
}

function graphicSegs(g: { strokes: Stroke2D[] }): RawSeg[] {
  const out: RawSeg[] = [];
  for (const s of g.strokes) {
    if (s.type !== 'visible' && s.type !== 'hidden' && s.type !== 'center') continue;
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) out.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type });
  }
  return out;
}

test('B4 多解允许集合中的每个候选答案都不得被判为错误', () => {
  let tested = 0;
  for (const p of BANK) {
    const loaded = loadProblem(p);
    const cands = loaded.solver?.candidates ?? [];
    const answers = [loaded.answer, ...cands.map((c) => c.missingView)];
    if (answers.length < 2) continue;
    for (let ai = 0; ai < answers.length; ai++) {
      const r = judgePractice(graphicSegs(answers[ai]), answers, { targetView: p.targetView, exhaustive: true });
      assert.equal(r.score, 100, `${p.id} 第 ${ai + 1}/${answers.length} 个允许答案被判 ${r.score} 分（缺${r.counts.missing} 多${r.counts.extra} 位${r.counts.position}）`);
      assert.equal(r.counts.missing, 0, `${p.id} 允许答案被判缺失`);
      tested++;
    }
  }
  assert.ok(tested >= 2, `多解候选测试数=${tested}（期望 ≥2）`);
});

test('B1 真实手绘变形（±1mm 抖动 / 重复描线 / 抬笔分段 / 乱序）不得误判为缺线或多余', () => {
  for (const p of BANK) {
    const ref = loadProblem(p).answer;
    const base = answerSegs(p.id);
    const rnd = seeded(20261125 + p.id.charCodeAt(4) * 977);
    const jitter = (amp: number): RawSeg[] =>
      base.map((s) => ({
        type: s.type,
        a: { x: s.a.x + (rnd() - 0.5) * amp * 2, y: s.a.y + (rnd() - 0.5) * amp * 2 },
        b: { x: s.b.x + (rnd() - 0.5) * amp * 2, y: s.b.y + (rnd() - 0.5) * amp * 2 },
      }));
    const dupSplitShuffle = (): RawSeg[] => {
      const out: RawSeg[] = [];
      for (const s of base) {
        out.push(s);
        if (rnd() < 0.35) out.push(s);
        if (rnd() < 0.4) {
          const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
          out.push({ ...s, b: m }, { ...s, a: m });
        }
      }
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(rnd() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    };
    const halve = (segs: RawSeg[]): RawSeg[] =>
      segs.flatMap((s) => {
        const m = { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 };
        return [{ ...s, b: m }, { ...s, a: m }];
      });
    const variants: [string, RawSeg[]][] = [
      ['±1mm 端点抖动', jitter(1.0)],
      ['重复描线+抬笔分段+乱序', dupSplitShuffle()],
      ['±0.6mm 抖动+抬笔分段', halve(jitter(0.6))],
    ];
    for (const [label, segs] of variants) {
      const r = judgePractice(segs, [ref], { targetView: p.targetView, exhaustive: true });
      assert.ok(r.score <= 100, `${p.id}「${label}」得分 ${r.score} 超过 100（评分未封顶）`);
      const missList = r.items.filter((i) => i.kind === 'missing').map((i) => `(${i.a.x.toFixed(1)},${i.a.y.toFixed(1)})→(${i.b.x.toFixed(1)},${i.b.y.toFixed(1)})`).slice(0, 3).join(' ');
      assert.equal(r.counts.missing, 0, `${p.id}「${label}」被判缺失 ${r.counts.missing} 条：${missList}`);
      assert.equal(r.counts.extra, 0, `${p.id}「${label}」被判多余 ${r.counts.extra} 条`);
      assert.equal(r.score, 100, `${p.id}「${label}」应满分，实得 ${r.score}`);
    }
  }
});

test('B2 错误作答必须被判出（漏线 / 非答案方向多余线 / 线型 / 8mm 位移 / 长度减半）', () => {
  for (const p of BANK) {
    const ref = loadProblem(p).answer;
    const base = answerSegs(p.id);
    if (base.length < 2) continue;
    const miss = judgePractice(base.slice(1), [ref], { targetView: p.targetView, exhaustive: true });
    assert.ok(miss.counts.missing >= 1 && miss.score < 100, `${p.id} 漏画一条未判出`);
    const extra = judgePractice([...base, { a: { x: 1, y: 1 }, b: { x: ref.w - 1, y: ref.h - 1 }, type: 'visible' }], [ref], { targetView: p.targetView, exhaustive: true });
    assert.ok(extra.counts.extra >= 1, `${p.id} 对角多余线未判为多余`);
    const hi = base.findIndex((s) => s.type === 'hidden');
    if (hi >= 0) {
      const flip = base.map((s, i) => (i === hi ? { ...s, type: 'visible' as const } : s));
      const lt = judgePractice(flip, [ref], { targetView: p.targetView, exhaustive: true });
      assert.ok(lt.counts.linetype >= 1, `${p.id} 虚线误画实线未判出`);
    }
    const shift = base.map((s, i) => (i === 0 ? { ...s, a: { x: s.a.x + 8, y: s.a.y }, b: { x: s.b.x + 8, y: s.b.y } } : s));
    const pos = judgePractice(shift, [ref], { targetView: p.targetView, exhaustive: true });
    assert.ok(pos.counts.position + pos.counts.missing >= 1, `${p.id} 8mm 位移未判出`);
    const half = base.map((s, i) => (i === 0 ? { ...s, b: { x: (s.a.x + s.b.x) / 2, y: (s.a.y + s.b.y) / 2 } } : s));
    const cut = judgePractice(half, [ref], { targetView: p.targetView, exhaustive: true });
    assert.ok(cut.counts.missing + cut.counts.position + cut.counts.extra >= 1 && cut.score < 100, `${p.id} 首笔长度减半未被判出`);
  }
});

test('B3 评分依据公开且不再宣称已被淘汰的“平行度”判据', () => {
  const p = BANK.find((x) => x.id === 'GM-03')!;
  const ref = loadProblem(p).answer;
  const r = judgePractice([{ a: { x: 0, y: 0 }, b: { x: 10, y: 0 }, type: 'visible' }], [ref], { targetView: p.targetView });
  assert.match(r.basis, /评分依据/);
  assert.match(r.basis, /覆盖比例/);
  assert.match(r.basis, /容差/);
  assert.doesNotMatch(r.basis, /平行度/);
  assert.ok(r.referenceCount > 0);
});

/* ============ 界面宣称数字与实际能力一致（防止"表面完成度"失更） ============ */

test('首页宣称的几何自检项数与 runSelfTest 实际返回条数一致', () => {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === 'cell-notch')!;
  const b = buildBundle(spec, defaultParams(spec));
  const rows = runSelfTest(b.mesh, b.drawing);
  assert.equal(rows.length, SELFTEST_ITEM_COUNT, `runSelfTest 实际 ${rows.length} 项，界面常量声明 ${SELFTEST_ITEM_COUNT} 项`);
  assert.ok(rows.every((r) => typeof r.name === 'string' && typeof r.pass === 'boolean'), '自检项必须含名称与结果');
});

test('版本号单一来源且与 CHANGELOG 顶部一致', () => {
  const log = readFileSync(new URL('../CHANGELOG.md', import.meta.url), 'utf8');
  const top = /## \[(\d+\.\d+\.\d+)\]/.exec(log)?.[1];
  assert.ok(top, 'CHANGELOG 顶部应有版本标题');
  assert.equal(APP_VERSION, top, `src/core/version.ts 的 APP_VERSION(${APP_VERSION}) 应等于 CHANGELOG 顶部 ${top}`);
});

/* ============ 第二轮复审：单元复体中心线 + 干扰项错因多样性 ============ */

test('方孔底板（单元复体）三视图含对称中心线，位置可手算核对', () => {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === 'cell-holeplate')!;
  const p = defaultParams(spec); // L=60 W=60 H=20 hw=20
  const b = buildBundle(spec, p);
  const d = b.drawing;
  const centers = d.strokes.filter((s) => s.type === 'center');
  assert.ok(centers.length >= 4, `中心线笔画数=${centers.length}（主/左各 1 条轴线 + 俯视十字 2 条）`);
  for (const view of ['front', 'top', 'left'] as ViewId[]) {
    const off = d.views[view];
    const list = centers.filter((s) => s.view === view);
    assert.ok(list.length >= 1, `${view} 视图应有中心线`);
    if (view === 'front' || view === 'left') {
      const localX = list[0].points[0].x - off.x;
      const expect = view === 'front' ? p.L / 2 : p.W / 2; // 孔居中 → 对称轴线在 L/2（主视）、W/2（左视）
      assert.ok(Math.abs(localX - expect) < 0.01, `${view} 中心线应位于孔的对称面：局部 x=${localX.toFixed(2)}，应为 ${expect}`);
    } else {
      const h = list.find((s) => Math.abs(s.points[0].y - s.points[1].y) < 1e-9);
      const v = list.find((s) => Math.abs(s.points[0].x - s.points[1].x) < 1e-9);
      assert.ok(h && v, '俯视图应为十字中心线');
      assert.ok(Math.abs(h.points[0].y - off.y - p.W / 2) < 0.01, '水平中心线在 W/2');
      assert.ok(Math.abs(v.points[0].x - off.x - p.L / 2) < 0.01, '竖直中心线在 L/2');
    }
  }
});

test('无封闭贯通孔的单元复体不得臆造中心线（保守性）', () => {
  for (const id of ['cell-cuboid', 'cell-notch', 'cell-double', 'cell-corner', 'cell-double-notch', 'cell-slotted', 'cell-lstep']) {
    const spec = ALL_MODEL_LIBRARY.find((s) => s.id === id)!;
    const b = buildBundle(spec, defaultParams(spec));
    const c = b.drawing.strokes.filter((s) => s.type === 'center').length;
    assert.equal(c, 0, `${id} 不含被材料包围的贯通方孔，不应出现中心线（实得 ${c}）`);
  }
});

test('题库干扰项：每题恰一正确 + 3 个互异错因，全库覆盖 ≥6 类错因', () => {
  const labels = new Set<string>();
  for (const p of BANK) {
    const l = loadProblem(p);
    assert.equal(l.errors.length, 3, `${p.id} 干扰项数=${l.errors.length}`);
    assert.equal(l.quiz.filter((o) => o.correct).length, 1, `${p.id} 自测必须恰一正确`);
    const sig = (g: ViewGraphic) => geoSignature(g);
    const sSet = new Set<string>();
    for (const e of l.errors) {
      assert.notEqual(sig(e.graphic), sig(l.answer), `${p.id} 干扰项 ${e.label} 与标准答案同签名`);
      sSet.add(sig(e.graphic));
      labels.add(e.label);
    }
    assert.equal(sSet.size, 3, `${p.id} 干扰项彼此重复`);
  }
  assert.ok(labels.size >= 6, `全库错因类别仅 ${labels.size} 类（要求 ≥6）：${[...labels].join('、')}`);
});

test('中心线判分：GB 对称要素计入评分且权重低于轮廓线', () => {
  const p = BANK.find((x) => x.id === 'GM-06')!; // 带方孔底板：含贯通方孔 → 有对称中心线
  const ref = loadProblem(p).answer;
  const withCenter = ref.strokes.filter((s) => s.type === 'center').length;
  assert.ok(withCenter >= 1, `GM-06 标准答案应含中心线（实得 ${withCenter}）`);
  const all = graphicSegs(ref);
  const full = judgePractice(all, [ref], { targetView: p.targetView, exhaustive: true });
  assert.equal(full.score, 100, '含中心线的完整作答应满分');

  // 去掉中心线：必须被扣分，且扣分不超过中心线权重上限
  const noCenter = all.filter((s) => s.type !== 'center');
  const r2 = judgePractice(noCenter, [ref], { targetView: p.targetView, exhaustive: true });
  assert.ok(r2.score < 100, `漏画中心线未被扣分（仍为 ${r2.score}）`);
  const centerCount = ref.strokes.filter((s) => s.type === 'center').length;
  const maxLoss = (centerCount * LINE_WEIGHT.center) / (centerCount * LINE_WEIGHT.center + (all.length - centerCount)) * 100;
  assert.ok(100 - r2.score <= Math.ceil(maxLoss) + 1, `扣分 ${100 - r2.score} 超过中心线权重上限 ${maxLoss.toFixed(1)}`);
  const missCenter = r2.items.filter((i) => i.kind === 'missing' && i.type === 'center');
  assert.ok(missCenter.length >= 1 && /对称中心线/.test(missCenter[0].reason), '缺失项需点名“对称中心线”并给出依据');

  // 把中心线位置画成粗实线：必须判为线型错误
  const asSolid = all.map((s) => (s.type === 'center' ? { ...s, type: 'visible' as const } : s));
  const r3 = judgePractice(asSolid, [ref], { targetView: p.targetView, exhaustive: true });
  assert.ok(r3.counts.linetype >= 1, '中心线误画粗实线未被判出');
});

/* ============ 第三轮：视觉壳矩形挖除搜索（线坐标反演） ============ */

function carvedSolid(cfg: { nx: number; ny: number; nz: number; box: [number, number, number, number, number, number] }) {
  const s = createSolid('c', '挖除体', { nx: cfg.nx, ny: cfg.ny, nz: cfg.nz }, 10);
  fillBox(s, [0, 0, 0], [cfg.nx, cfg.ny, cfg.nz]);
  const [x0, y0, z0, x1, y1, z1] = cfg.box;
  carveBox(s, [x0, y0, z0], [x1, y1, z1]);
  const model = buildCellModel(s);
  if (!model.report.ok) throw new Error(`审计未通过：${model.report.issues.map((i) => i.message).join('；')}`);
  return cellModelToDrawing(model);
}

function viewEq(a: ViewGraphic, b: ViewGraphic, tol = 0.06): boolean {
  const segs = (g: ViewGraphic) => {
    const out: { a: { x: number; y: number }; b: { x: number; y: number }; type: string }[] = [];
    for (const s of g.strokes) {
      if (s.type === 'center') continue;
      const n = s.points.length, sc = s.closed ? n : n - 1;
      for (let i = 0; i < sc; i++) out.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type });
    }
    return out;
  };
  const d2 = (p: { x: number; y: number }, a: { x: number; y: number }, c: { x: number; y: number }) => {
    const dx = c.x - a.x, dy = c.y - a.y, l2 = dx * dx + dy * dy;
    const t = l2 ? Math.max(0, Math.min(1, ((p.x - a.x) * dx + (p.y - a.y) * dy) / l2)) : 0;
    return Math.hypot(p.x - (a.x + dx * t), p.y - (a.y + dy * t));
  };
  const cov = (A: ReturnType<typeof segs>, B: ReturnType<typeof segs>) => {
    let hit = 0, tot = 0;
    for (const s of A) {
      const len = Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y);
      const n = Math.max(3, Math.ceil(len / 0.2));
      for (let i = 0; i <= n; i++) {
        const t = 0.1 + (0.8 * i) / n;
        const p = { x: s.a.x + (s.b.x - s.a.x) * t, y: s.a.y + (s.b.y - s.a.y) * t };
        tot++;
        if (B.some((o) => o.type === s.type && d2(p, o.a, o.b) <= tol)) hit++;
      }
    }
    return tot ? hit / tot : 1;
  };
  return cov(segs(a), segs(b)) >= 0.97 && cov(segs(b), segs(a)) >= 0.97;
}

test('线坐标反演挖除搜索：能从主+俯重建非中心位置的盲腔/贯通孔（旧参数族做不到）', () => {
  const cases: { name: string; cfg: { nx: number; ny: number; nz: number; box: [number, number, number, number, number, number] } }[] = [
    { name: '偏心盲腔', cfg: { nx: 6, ny: 4, nz: 4, box: [2, 1, 2, 4, 3, 3] } },
    { name: '角部盲腔', cfg: { nx: 5, ny: 4, nz: 3, box: [0, 0, 2, 2, 2, 3] } },
    { name: '偏心贯通方孔', cfg: { nx: 6, ny: 5, nz: 3, box: [3, 1, 0, 5, 3, 3] } },
    { name: '侧向盲槽', cfg: { nx: 6, ny: 4, nz: 4, box: [1, 0, 1, 3, 1, 3] } },
  ];
  let hits = 0;
  const missed: string[] = [];
  for (const c of cases) {
    const drawing = carvedSolid(c.cfg);
    const res = solveThirdView({
      combo: 'front-top',
      views: {
        front: { graphic: extractView(drawing, 'front'), mm: true },
        top: { graphic: extractView(drawing, 'top'), mm: true },
      },
      cellSize: 10,
      constraints: { allowCurved: false },
      budget: { maxCandidates: 4000, maxMs: 20000 },
    });
    const truth = extractView(drawing, 'left');
    const found = res.candidates.some((k) => viewEq(k.missingView, truth));
    if (found) hits++;
    else missed.push(`${c.name}(状态=${res.status} 候选=${res.candidates.length})`);
    // 任何候选都必须真正复现两个已知视图（不得出现伪候选）
    for (const k of res.candidates) {
      assert.ok(viewEq(extractView(k.drawing, 'front'), extractView(drawing, 'front')), `${c.name} 候选未复现主视图`);
      assert.ok(viewEq(extractView(k.drawing, 'top'), extractView(drawing, 'top')), `${c.name} 候选未复现俯视图`);
    }
  }
  assert.ok(hits >= 3, `教材型挖除形体召回 ${hits}/${cases.length}，未召回：${missed.join('，')}`);
});

test('挖除搜索不得改变已验收题的判定（GM-01…GM-10 仍唯一且含真解）', () => {
  for (const id of ['GM-01', 'GM-02', 'GM-03', 'GM-05', 'GM-06', 'GM-08', 'GM-10']) {
    const p = BANK.find((x) => x.id === id)!;
    const l = loadProblem(p);
    assert.equal(l.solver?.status, 'unique', `${id} 状态变为 ${l.solver?.status}（候选 ${l.solver?.candidates.length}）`);
    assert.ok(viewEq(l.solver!.candidates[0].missingView, l.answer), `${id} 求解缺失视图应等于标准答案`);
  }
});

test('视觉壳不得镜像 Y 向：Y 不对称形体在三种视图组合下都能重建出真值视图', () => {
  // 6×5×3 块，靠后侧挖一个 Y 向不对称的盲腔：镜像后视图签名会不同
  const cfg = { nx: 6, ny: 5, nz: 3, box: [2, 0, 2, 4, 2, 3] as [number, number, number, number, number, number] };
  const drawing = carvedSolid(cfg);
  const viewsOf = (ids: readonly ('front' | 'top' | 'left')[]) => {
    const o: Record<string, { graphic: ViewGraphic; mm: boolean }> = {};
    for (const v of ids) o[v] = { graphic: extractView(drawing, v), mm: true };
    return o;
  };
  const combos: { combo: 'front-top' | 'front-left' | 'top-left'; known: readonly ('front' | 'top' | 'left')[]; missing: 'front' | 'top' | 'left' }[] = [
    { combo: 'front-top', known: ['front', 'top'], missing: 'left' },
    { combo: 'front-left', known: ['front', 'left'], missing: 'top' },
    { combo: 'top-left', known: ['top', 'left'], missing: 'front' },
  ];
  let hits = 0;
  const detail: string[] = [];
  for (const c of combos) {
    const res = solveThirdView({
      combo: c.combo,
      views: viewsOf(c.known) as never,
      cellSize: 10,
      constraints: { allowCurved: false },
      budget: { maxCandidates: 4000, maxMs: 20000 },
    });
    const truth = extractView(drawing, c.missing);
    const ok = res.candidates.some((k) => viewEq(k.missingView, truth));
    if (ok) hits++;
    else detail.push(`${c.combo}→${c.missing}(状态=${res.status},候选=${res.candidates.length})`);
    for (const k of res.candidates) {
      for (const kn of c.known) assert.ok(viewEq(extractView(k.drawing, kn), viewsOf([kn])[kn].graphic), `${c.combo} 出现未复现已知视图的伪候选`);
    }
  }
  assert.ok(hits >= 2, `Y 向不对称形体重建命中 ${hits}/3，未命中：${detail.join('，')}`);
});
