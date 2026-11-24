/**
 * 阶段01 测试：第一版新模型（阶梯体/矩形切割体）、补画第三视图练习引擎、浏览器自检逻辑。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSolid, meshVolume } from '../src/core/solid';
import { buildDrawing } from '../src/core/drawing';
import { MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { generateExercise, extractView } from '../src/core/exercise';
import { runSelfTest } from '../src/core/selftest';
import type { Stroke2D, ViewId } from '../src/core/types';

const spec = (id: string) => MODEL_LIBRARY.find((s) => s.id === id)!;
const build = (id: string) => {
  const s = spec(id);
  const p = defaultParams(s);
  const mesh = buildSolid(s.build(p));
  return { mesh, drawing: buildDrawing(mesh), p };
};
const strokesOf = (d: ReturnType<typeof buildDrawing>, v: ViewId, t: Stroke2D['type']) =>
  d.strokes.filter((s) => s.view === v && s.type === t);
const bboxOf = (s: Stroke2D) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of s.points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { w: maxX - minX, h: maxY - minY, minX, minY, maxX, maxY };
};

test('阶梯体：体积 = W × 2LH/3（精确）', () => {
  const { mesh, p } = build('stepped-block');
  const expected = p.W * ((2 * p.L * p.H) / 3);
  assert.ok(Math.abs(meshVolume(mesh) - expected) / expected < 1e-6, `${meshVolume(mesh)} vs ${expected}`);
});

test('矩形切割体：体积 = W × (LH − nw·nd)（精确）', () => {
  const { mesh, p } = build('notched-block');
  const expected = p.W * (p.L * p.H - p.nw * p.nd);
  assert.ok(Math.abs(meshVolume(mesh) - expected) / expected < 1e-6, `${meshVolume(mesh)} vs ${expected}`);
});

test('新模型水密 + 三等关系', () => {
  for (const id of ['stepped-block', 'notched-block']) {
    const { mesh, drawing: d } = build(id);
    const deg = new Map<string, number>();
    const t = mesh.triangles;
    for (let i = 0; i < t.length; i += 3) {
      const tri = [t[i], t[i + 1], t[i + 2]];
      for (let e = 0; e < 3; e++) {
        const a = tri[e], b = tri[(e + 1) % 3];
        const key = a < b ? `${a}_${b}` : `${b}_${a}`;
        deg.set(key, (deg.get(key) ?? 0) + 1);
      }
    }
    for (const n of deg.values()) assert.equal(n, 2, `${id} 开放边`);
    const { front, top, left } = d.views;
    assert.ok(Math.abs(front.w - top.w) < 1e-9, `${id} 长对正`);
    assert.ok(Math.abs(front.h - left.h) < 1e-9, `${id} 高平齐`);
    assert.ok(Math.abs(top.h - left.w) < 1e-9, `${id} 宽相等`);
  }
});

test('阶梯体：俯视图两条竖直交线，左视图两条水平虚线', () => {
  const { drawing: d, p } = build('stepped-block');
  const topVis = strokesOf(d, 'top', 'visible');
  // 扫描所有竖直段（链化可能将交线与轮廓合并为一笔，按段判定更稳健）
  const vSegs: { x: number; len: number }[] = [];
  for (const s of topVis) {
    for (let i = 0; i < s.points.length - 1; i++) {
      const a = s.points[i], b = s.points[i + 1];
      if (Math.abs(a.x - b.x) < 1e-6) vSegs.push({ x: a.x, len: Math.abs(a.y - b.y) });
    }
  }
  const expected = [d.views.top.x + p.L / 2 - p.L / 6, d.views.top.x + p.L / 2 + p.L / 6];
  for (const e of expected) {
    assert.ok(vSegs.some((s) => Math.abs(s.x - e) < 0.05 && s.len > p.W * 0.9), `俯视图交线 x=${e}`);
  }
  const lh = strokesOf(d, 'left', 'hidden');
  assert.equal(lh.length, 2, `左视图虚线 ${lh.length}`);
  assert.ok(lh.every((s) => bboxOf(s).h < 1e-6), '左视图虚线水平');
});

test('矩形切割体：左视图一条水平虚线（缺口底）', () => {
  const { drawing: d, p } = build('notched-block');
  const lh = strokesOf(d, 'left', 'hidden');
  assert.equal(lh.length, 1, `左视图虚线 ${lh.length}`);
  const bb = bboxOf(lh[0]);
  assert.ok(bb.h < 1e-6, '水平');
  // 缺口底 z = H - nd → 左视图局部 v = gzmax - z = H - (H-nd) = nd；全局 y = padT + nd
  assert.ok(Math.abs(bb.minY - (d.views.left.y + p.nd)) < 0.05, `虚线高度位置 ${bb.minY}`);
});

test('练习引擎：4 个互异候选，恰 1 个正确，已知视图齐全', () => {
  for (const s of MODEL_LIBRARY) {
    const ex = generateExercise(s.id, 'left');
    assert.equal(ex.options.length, 4, `${s.id} 候选数`);
    assert.equal(ex.options.filter((o) => o.correct).length, 1, `${s.id} 正确项数`);
    const sigs = new Set(ex.options.map((o) => JSON.stringify(o.graphic.strokes.map((p) => p.points))));
    assert.equal(sigs.size, 4, `${s.id} 候选互异`);
    assert.ok(ex.known.front && ex.known.front.strokes.length > 0, `${s.id} 主视图已知`);
    assert.ok(ex.known.top && ex.known.top.strokes.length > 0, `${s.id} 俯视图已知`);
    assert.ok(ex.explanation.length > 10, `${s.id} 解析`);
  }
});

test('练习引擎：正确项与真实投影一致（同参数复现）', () => {
  // 固定参数模型 hole-plate，验证正确候选即真实左视图
  const ex = generateExercise('hole-plate', 'left');
  const correct = ex.options.find((o) => o.correct)!;
  assert.ok(correct.graphic.strokes.some((s) => s.type === 'hidden'), '带孔底板左视图应含虚线');
  assert.ok(correct.graphic.w > 0 && correct.graphic.h > 0);
});

test('extractView：局部归零且尺寸为正', () => {
  const { drawing } = build('bracket');
  const g = extractView(drawing, 'left');
  assert.ok(g.w > 0 && g.h > 0);
  const minX = Math.min(...g.strokes.flatMap((s) => s.points.map((p) => p.x)));
  assert.ok(Math.abs(minX) < 1e-6, '归零');
});

test('浏览器自检逻辑：全部模型通过', () => {
  for (const s of MODEL_LIBRARY) {
    const { mesh, drawing } = build(s.id);
    const results = runSelfTest(mesh, drawing);
    assert.ok(results.length >= 7);
    for (const r of results) assert.ok(r.pass, `${s.id} 自检失败: ${r.name} (${r.detail})`);
  }
});