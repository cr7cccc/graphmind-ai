/**
 * 阶段06 测试 — 第三视图求解与三维候选重建。
 * 案例：唯一候选 / 多候选 / 矛盾输入 / 尺寸缺失 / 搜索超时 / 仅验证候选 /
 *       三种视图组合 / 约束缩小范围 / 视觉壳可行域。
 * 期望（唯一/多解/缺失视图几何）来自源模型真实几何（ground truth），非求解器自证。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { extractView } from '../src/core/exercise';
import { geoSignature, solveThirdView, type SolverInput, type ViewCombo } from '../src/engines/ThirdViewSolver';
import type { ViewId } from '../src/core/types';

const specOf = (id: string) => ALL_MODEL_LIBRARY.find((s) => s.id === id)!;
const drawingOf = (id: string, params?: Record<string, number>) =>
  buildBundle(specOf(id), params ?? defaultParams(specOf(id))).drawing;

function inputOf(combo: ViewCombo, id: string, params?: Record<string, number>): SolverInput {
  const d = drawingOf(id, params);
  const known: [ViewId, ViewId] = combo === 'front-top' ? ['front', 'top'] : combo === 'front-left' ? ['front', 'left'] : ['top', 'left'];
  return {
    combo,
    views: {
      [known[0]]: { graphic: extractView(d, known[0]), mm: true },
      [known[1]]: { graphic: extractView(d, known[1]), mm: true },
    },
    cellSize: 10,
  };
}

test('唯一候选：主+俯 求 左（矩形缺口体），缺失视图与真实几何一致', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const r = solveThirdView(inp);
  assert.equal(r.status, 'unique');
  assert.equal(r.candidates.length, 1);
  const c = r.candidates[0];
  assert.equal(c.load?.specId, 'cell-notch');
  assert.equal(c.params.nw, 20);
  assert.equal(c.params.nd, 20);
  assert.equal(c.missingViewId, 'left');
  const truth = extractView(drawingOf('cell-notch'), 'left');
  assert.equal(geoSignature(c.missingView), geoSignature(truth));
  assert.ok(r.exhausted, '固定包围盒形状格应被穷尽');
});

test('多候选：主+左 两矩形 → 长方体 与 圆柱 均验证通过，缺失俯视图不同', () => {
  const r = solveThirdView(inputOf('front-left', 'cylinder', { r: 15, h: 30 }));
  assert.equal(r.status, 'multiple');
  const fams = r.candidates.map((c) => c.family);
  assert.ok(fams.includes('长方体（单元）'), fams.join(','));
  assert.ok(fams.includes('圆柱'), fams.join(','));
  const box = r.candidates.find((c) => c.family === '长方体（单元）')!;
  const cyl = r.candidates.find((c) => c.family === '圆柱')!;
  const boxClosed = box.missingView.strokes.filter((s) => s.type === 'visible' && s.closed);
  const cylClosed = cyl.missingView.strokes.filter((s) => s.type === 'visible' && s.closed);
  assert.ok(boxClosed.every((s) => s.points.length === 4), '长方体俯视图应为矩形');
  assert.ok(cylClosed.some((s) => s.points.length >= 30), '圆柱俯视图应为圆');
  assert.notEqual(geoSignature(box.missingView), geoSignature(cyl.missingView));
  assert.match(r.message, /不足以唯一确定|多/);
});

test('多候选可通过特征约束缩小：禁止曲面 → 唯一长方体', () => {
  const inp = inputOf('front-left', 'cylinder', { r: 15, h: 30 });
  const r = solveThirdView({ ...inp, constraints: { allowCurved: false } });
  assert.equal(r.status, 'unique');
  assert.equal(r.candidates[0].family, '长方体（单元）');
});

test('矛盾输入：俯视图长度被拉伸 → contradiction（长对正破坏）', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const top = inp.views.top!.graphic;
  const bad = {
    ...top,
    w: top.w + 10,
    strokes: top.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: p.x * 1.2, y: p.y })) })),
  };
  const r = solveThirdView({ ...inp, views: { ...inp.views, top: { graphic: bad, mm: true } } });
  assert.equal(r.status, 'contradiction');
  assert.equal(r.candidates.length, 0);
});

test('矛盾输入：补充尺寸与视图读数冲突 → contradiction', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const r = solveThirdView({ ...inp, constraints: { H: 50 } });
  assert.equal(r.status, 'contradiction');
});

test('尺寸缺失：无单位坐标且无尺寸 → insufficient', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const r = solveThirdView({
    ...inp,
    views: {
      front: { graphic: inp.views.front!.graphic, mm: false },
      top: { graphic: inp.views.top!.graphic, mm: false },
    },
  });
  assert.equal(r.status, 'insufficient');
  assert.match(r.message, /尺寸|比例/);
});

test('信息不足：已知视图无可见轮廓 → insufficient', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const empty = { w: 0, h: 0, strokes: [] };
  const r = solveThirdView({ ...inp, views: { front: { graphic: empty, mm: true }, top: inp.views.top } });
  assert.equal(r.status, 'insufficient');
});

test('搜索超时：预算 0 → timeout 且声明未穷尽、不宣称唯一', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const r = solveThirdView({ ...inp, budget: { maxCandidates: 0, maxMs: 1 } });
  assert.equal(r.status, 'timeout');
  assert.equal(r.budgetExhausted, true);
  assert.equal(r.exhausted, false);
  assert.match(r.message, /已搜索范围/);
});

test('未穷尽时唯一结论必须带范围声明', () => {
  const inp = inputOf('front-top', 'cell-notch');
  const r = solveThirdView({ ...inp, budget: { maxCandidates: 3, maxMs: 5000 } });
  assert.equal(r.exhausted, false);
  assert.match(r.message, /已搜索范围/);
  assert.ok(!/已穷尽/.test(r.message));
});

test('仅验证候选：所有返回候选重投影后与输入两视图签名一致', () => {
  for (const [combo, id, p] of [
    ['front-top', 'cell-notch', undefined],
    ['front-left', 'cylinder', { r: 15, h: 30 }],
    ['top-left', 'cell-slotted', undefined],
    ['front-top', 'cell-holeplate', undefined],
  ] as [ViewCombo, string, Record<string, number> | undefined][]) {
    const inp = inputOf(combo, id, p);
    const r = solveThirdView(inp);
    const known: [ViewId, ViewId] = combo === 'front-top' ? ['front', 'top'] : combo === 'front-left' ? ['front', 'left'] : ['top', 'left'];
    for (const c of r.candidates) {
      for (const v of known) {
        assert.equal(
          geoSignature(extractView(c.drawing, v)),
          geoSignature(inp.views[v]!.graphic),
          `${id}/${combo}/${c.family} 视图 ${v} 未通过重投影验证`,
        );
      }
    }
  }
});

test('三种组合均可求解：主+左→俯、俯+左→主 的缺失视图与真实几何一致', () => {
  for (const combo of ['front-left', 'top-left'] as ViewCombo[]) {
    const r = solveThirdView(inputOf(combo, 'cell-notch'));
    assert.equal(r.status, 'unique', combo);
    const missing: ViewId = combo === 'front-left' ? 'top' : 'front';
    assert.equal(r.candidates[0].missingViewId, missing);
    assert.equal(geoSignature(r.candidates[0].missingView), geoSignature(extractView(drawingOf('cell-notch'), missing)));
  }
});

test('视觉壳可行域：长方体主+俯 的视觉壳单元数 = nx·ny·nz', () => {
  const r = solveThirdView(inputOf('front-top', 'cell-cuboid'));
  assert.equal(r.hullCells, 6 * 4 * 3);
  assert.equal(r.status, 'unique');
  assert.ok(r.searched >= 1);
});

test('特征约束：必须含孔 用于无孔输入 → 无候选（unsupported），不伪造', () => {
  const r = solveThirdView({ ...inputOf('front-left', 'cylinder', { r: 15, h: 30 }), constraints: { requireHole: true } });
  assert.equal(r.candidates.length, 0);
  assert.ok(r.status === 'unsupported' || r.status === 'timeout');
});