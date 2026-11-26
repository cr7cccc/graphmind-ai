/**
 * 阶段11 测试 — 标准化与智能判题（七类绘制情况 + 多解边界 + 可解释评分）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { dedupSegs, mergeCollinearSegs, normalizeDirection, normalizeStudent, snapTolerance } from '../src/core/normalize2d';
import { judgePractice } from '../src/engines/PracticeJudge';
import { BANK, loadProblem } from '../src/engines/ProblemBank';
import type { RawSeg } from '../src/core/normalize2d';

const V = (x0: number, y0: number, x1: number, y1: number, type: 'visible' | 'hidden' | 'center' = 'visible'): RawSeg => ({ a: { x: x0, y: y0 }, b: { x: x1, y: y1 }, type });

function refOf(id: string) {
  return loadProblem(BANK.find((p) => p.id === id)!).answer;
}

test('标准化：方向归一/共线合并/去重/容差', () => {
  const segs = [V(40, 0, 0, 0), V(0, 0, 20, 0), V(20, 0, 40, 0), V(0, 0, 40, 0), V(0, 0, 0.2, 0)];
  const norm = normalizeStudent(segs, 0.6);
  assert.equal(norm.length, 1, '共线+重复应合并为一段');
  assert.ok(Math.abs(norm[0].a.x - 0) < 0.01 && Math.abs(norm[0].b.x - 40) < 0.01);
  const dir = normalizeDirection([V(40, 0, 0, 0)]);
  assert.ok(dir[0].a.x === 0 && dir[0].b.x === 40, '方向归一');
  const snapped = snapTolerance([V(0.2, 0.2, 39.8, 0.2)], 0.5);
  assert.ok(Math.abs(snapped[0].a.x - 0) < 0.01 && Math.abs(snapped[0].b.x - 40) < 0.01);
  assert.equal(dedupSegs(normalizeDirection([V(0, 0, 10, 0), V(0, 0, 10, 0)])).length, 1);
  assert.equal(mergeCollinearSegs(normalizeDirection([V(0, 0, 10, 0), V(10, 0, 20, 0)])).length, 1);
});

test('完全正确：score=100 且无错误项', () => {
  const ref = refOf('GM-03');
  const student: RawSeg[] = [];
  for (const s of ref.strokes) {
    if (s.type === 'center') continue;
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) student.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type === 'hidden' ? 'hidden' : 'visible' });
  }
  const r = judgePractice(student, [ref], { targetView: 'left' });
  assert.equal(r.score, 100, 'GM-03 无中心线，轮廓+虚线完整即应满分');
  assert.equal(r.counts.missing, 0);
  assert.equal(r.counts.extra, 0);
  assert.equal(r.counts.linetype, 0);
  assert.match(r.basis, /评分依据/);
});

test('部分正确/缺线/多余/线型/位置/轻微偏差', () => {
  const ref = refOf('GM-03');
  const all: RawSeg[] = [];
  for (const s of ref.strokes) {
    if (s.type === 'center') continue;
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) all.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type === 'hidden' ? 'hidden' : 'visible' });
  }
  // 缺一条线
  const missing = judgePractice(all.slice(1), [ref], { targetView: 'left' });
  assert.ok(missing.counts.missing >= 1);
  assert.ok(missing.score < 100);
  // 多余线
  const extra = judgePractice([...all, V(5, 5, 35, 35)], [ref], { targetView: 'left' });
  assert.ok(extra.counts.extra >= 1);
  // 线型错误：把虚线画成实线
  const hi = all.findIndex((s) => s.type === 'hidden');
  const wrongType = all.slice();
  wrongType[hi] = { ...wrongType[hi], type: 'visible' };
  const lt = judgePractice(wrongType, [ref], { targetView: 'left' });
  assert.ok(lt.counts.linetype >= 1);
  // 位置偏差 3mm（>tol 1.5, <=posTol 6）
  const pos = all.map((s) => (s.type === 'hidden' ? { ...s, a: { x: s.a.x, y: s.a.y + 3 }, b: { x: s.b.x, y: s.b.y + 3 } } : s));
  const pr = judgePractice(pos, [ref], { targetView: 'left' });
  assert.ok(pr.counts.position >= 1);
  // 轻微偏差 0.8mm（<=tol）→ 仍正确
  const slight = all.map((s) => ({ ...s, a: { x: s.a.x + 0.8, y: s.a.y + 0.8 }, b: { x: s.b.x + 0.8, y: s.b.y + 0.8 } }));
  const sl = judgePractice(slight, [ref], { targetView: 'left' });
  assert.equal(sl.score, 100, '容差内轻微偏差应判正确');
  // 重复线段不影响
  const dup = judgePractice([...all, ...all], [ref], { targetView: 'left' });
  assert.equal(dup.score, 100);
});

test('投影对应错误：整体尺寸不符被标记', () => {
  const ref = refOf('GM-01');
  const student: RawSeg[] = [V(0, 0, 50, 0), V(50, 0, 50, 30), V(50, 30, 0, 30), V(0, 30, 0, 0)];
  const r = judgePractice(student, [ref], { targetView: 'left' });
  assert.ok(r.counts.projection >= 1);
  assert.match(r.items.find((i) => i.kind === 'projection')!.reason, /长对正|高平齐|宽相等/);
});

test('多解边界：未穷尽时提示判断边界且不直接否定集合外结构', () => {
  const loaded = loadProblem(BANK.find((p) => p.id === 'GM-11')!);
  const answers = [loaded.answer, ...loaded.solver!.candidates.map((c) => c.missingView)];
  const outsider: RawSeg[] = [V(0, 0, 60, 0), V(60, 0, 60, 50), V(60, 50, 0, 50), V(0, 50, 0, 0), V(20, 20, 40, 20), V(40, 20, 40, 40), V(40, 40, 20, 40), V(20, 40, 20, 20)];
  const r = judgePractice(outsider, answers, { targetView: 'top', exhaustive: false });
  assert.ok(r.boundaryNote && /判断边界/.test(r.boundaryNote));
  assert.match(r.boundaryNote!, /不被直接否定/);
});

test('评分可解释：basis 公开各类计数与容差', () => {
  const ref = refOf('GM-03');
  const r = judgePractice([V(0, 0, 40, 0)], [ref], { targetView: 'left' });
  assert.match(r.basis, /加权覆盖 [\d.]+ \/ 总权重 [\d.]+ = \d+ 分/);
  assert.match(r.basis, /容差/);
  assert.match(r.basis, /缺失/);
  assert.match(r.basis, /覆盖比例/);
  assert.ok(r.referenceCount > 0);
  assert.ok(r.score <= 100, '评分不得高于 100');
});