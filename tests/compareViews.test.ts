import { test } from 'node:test';
import assert from 'node:assert/strict';
import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { CandidateComparison } from '../src/app/components/CandidateComparison';
import { extractView, type ViewGraphic } from '../src/core/exercise';
import { findSpec } from '../src/core/library';
import type { Stroke2D } from '../src/core/types';
import { buildBundle } from '../src/engines/GeometryEngine';
import { solveThirdView } from '../src/engines/ThirdViewSolver';
import { compareViews } from '../src/engines/compareViews';

function stroke(coords: number[][], type: Stroke2D['type'] = 'visible', closed = false): Stroke2D {
  return { id: 0, view: 'top', label: '', type, closed, points: coords.map(([x, y]) => ({ x, y })) };
}
const graphic = (...strokes: Stroke2D[]): ViewGraphic => ({ strokes, w: 30, h: 30 });

test('真实主左多解：长方体和圆柱的俯视轮廓共用 30 mm 范围，四个切点无共享长度', () => {
  const drawing = buildBundle(findSpec('cylinder')!, { r: 15, h: 30 }).drawing;
  const result = solveThirdView({
    combo: 'front-left', cellSize: 10,
    views: {
      front: { graphic: extractView(drawing, 'front'), mm: true },
      left: { graphic: extractView(drawing, 'left'), mm: true },
    },
  });
  assert.equal(result.status, 'multiple');
  const a = result.candidates.find(c => c.family === '长方体（单元）')!.missingView;
  const b = result.candidates.find(c => c.family === '圆柱')!.missingView;
  const before = structuredClone([a, b]);
  const segments = compareViews(a, b);
  assert.equal(segments.filter(s => s.kind === 'a').length, 4);
  const circle = segments.filter(s => s.kind === 'b');
  assert.ok(circle.length >= 30);
  assert.equal(segments.length, circle.length + 4);
  const points = circle.flatMap(s => [s.from, s.to]);
  for (const axis of ['x', 'y'] as const) {
    const values = points.map(p => p[axis]);
    assert.ok(Math.abs(Math.min(...values)) < 1e-9);
    assert.ok(Math.abs(Math.max(...values) - 30) < 1e-9);
  }
  // 原投影圆经过离散化，顶点到解析圆的径向偏差最大约 0.000074 mm。
  for (const p of points) assert.ok(Math.abs(Math.hypot(p.x - 15, p.y - 15) - 15) < 1e-4);
  assert.ok(compareViews(b, b).every(s => s.kind === 'shared'));
  assert.deepEqual([a, b], before);
});

test('闭环起点、方向、乱序分段、重复笔与零长线不影响相同轮廓', () => {
  const a = graphic(stroke([[0, 0], [10, 0], [10, 10]], 'visible', true));
  const b = graphic(
    stroke([[10, 10], [5, 5], [0, 0]]), stroke([[10, 0], [10, 10]]),
    stroke([[10, 0], [0, 0], [0, 0]]), stroke([[2, 2], [6, 6]]),
  );
  for (const other of [b, graphic(stroke([[10, 10], [10, 0], [0, 0]], 'visible', true))]) {
    const segments = compareViews(a, other);
    assert.equal(segments.length, 3);
    assert.ok(segments.every(s => s.kind === 'shared' && s.aType === 'visible' && s.bType === 'visible'));
  }
});

test('部分重合在每个线型分界处分割，保留毫米位置及双方线型，不缩放拉伸', () => {
  const a = graphic(stroke([[0, 0], [10, 0]]));
  const b = { ...graphic(stroke([[12, 0], [6, 0]], 'hidden'), stroke([[3, 0], [6, 0]])), w: 12 };
  const parts = compareViews(a, b).map(s => [s.from.x, s.to.x, s.kind, s.aType, s.bType]);
  assert.deepEqual(parts, [
    [0, 3, 'a', 'visible', undefined],
    [3, 6, 'shared', 'visible', 'visible'],
    [6, 10, 'changed', 'visible', 'hidden'],
    [10, 12, 'b', undefined, 'hidden'],
  ]);
  const reversed = compareViews(b, a).find(s => s.kind === 'changed')!;
  assert.equal(reversed.aType, 'hidden');
  assert.equal(reversed.bType, 'visible');
});

test('接点、交点、平行细缝及共线断口均不产生虚假的共有线', () => {
  const a = graphic(stroke([[0, 0], [10, 0]]));
  const b = graphic(
    stroke([[10, 0], [20, 0]]), stroke([[3, -2], [3, 2]]),
    stroke([[0, 0.001], [10, 0.001]]), stroke([[22, 0], [23, 0]]),
  );
  const segments = compareViews(a, b);
  assert.equal(segments.filter(s => s.kind === 'a').length, 1);
  assert.equal(segments.filter(s => s.kind === 'b').length, 4);
  assert.equal(segments.length, 5);
});

test('仅中心线等同空视图，共线重叠时可见优先，消除浮点尾差', () => {
  assert.deepEqual(compareViews(graphic(), graphic(stroke([[0, 0], [2, 0]], 'center'))), []);
  const a = graphic(stroke([[0, 0], [10, 0]], 'hidden'), stroke([[2, 0], [8, 0]]));
  const b = graphic(stroke([[10 + 1e-10, 0], [0, 0]], 'hidden'));
  assert.deepEqual(compareViews(a, b).map(s => s.kind), ['shared', 'changed', 'shared']);
  assert.deepEqual(compareViews(graphic(), b).map(s => s.kind), ['b']);
});

test('展示边界：视觉壳可参与、完全重合有提示，单个候选不展示，异型保留 A 的虚线', () => {
  const drawing = buildBundle(findSpec('cylinder')!, { r: 15, h: 30 }).drawing;
  const base = {
    id: 'a', family: '视觉壳', specId: null, params: {}, kind: 'hull' as const,
    missingViewId: 'top' as const, missingView: graphic(stroke([[0, 0], [20, 0]], 'hidden')),
    drawing, difference: '', load: null, volumeMm3: 1,
  };
  const render = (candidates: (typeof base)[]) => renderToStaticMarkup(createElement(CandidateComparison, { candidates }));
  assert.equal(render([base]), '');
  assert.match(render([base, { ...base, id: 'b' }]), /这两个候选在当前视图下无法区分/);
  const html = render([base, { ...base, id: 'b', missingView: graphic(stroke([[20, 0], [0, 0]])) }]);
  assert.match(html, /<line data-kind="changed"[^>]+stroke-dasharray="5 5"/);
  assert.match(html, /线型不同处/);
});
