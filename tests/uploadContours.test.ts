import assert from 'node:assert/strict';
import { test } from 'node:test';
import { defaultParams, findSpec } from '../src/core/library';
import { extractView, type ViewGraphic } from '../src/core/exercise';
import type { LineType, Point2, Stroke2D } from '../src/core/types';
import { buildBundle } from '../src/engines/GeometryEngine';
import { geoSignature, solveThirdView } from '../src/engines/ThirdViewSolver';

import { assembleUploadContours } from '../src/engines/UploadContours';

function splitGraphic(graphic: ViewGraphic, subdivide = false): ViewGraphic {
  const strokes: Stroke2D[] = [];
  for (const original of graphic.strokes) {
    const count = original.closed ? original.points.length : original.points.length - 1;
    for (let i = 0; i < count; i++) {
      const a = original.points[i];
      const b = original.points[(i + 1) % original.points.length];
      const mid = { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 };
      for (const points of subdivide ? [[a, mid], [mid, b]] : [[a, b]]) {
        strokes.push({ id: strokes.length, view: original.view, type: original.type, label: '', closed: false,
          points: strokes.length % 2 ? points : [...points].reverse() });
      }
    }
  }
  return { ...graphic, strokes: [...strokes.filter((_, i) => i % 2), ...strokes.filter((_, i) => !(i % 2)).reverse()] };
}

function drawingOf(id: string) {
  const spec = findSpec(id)!;
  return buildBundle(spec, defaultParams(spec)).drawing;
}

const notch = drawingOf('cell-notch');
const front = extractView(notch, 'front');
const top = extractView(notch, 'top');

for (const subdivide of [false, true]) {
  test(`上传缺口体：反向、乱序独立线段（共线再分段=${subdivide}）恢复同一候选与左视图`, () => {
    const run = (a: ViewGraphic, b: ViewGraphic) => solveThirdView({
      combo: 'front-top', cellSize: 10, constraints: { allowCurved: false }, budget: { maxCandidates: 1500, maxMs: 20000 },
      views: { front: { mm: true, graphic: a }, top: { mm: true, graphic: b } },
    });
    const baseline = run(front, top);
    assert.equal(baseline.status, 'unique');
    const adapted = run(assembleUploadContours(splitGraphic(front, subdivide)), assembleUploadContours(splitGraphic(top, subdivide)));
    assert.equal(adapted.status, 'unique', adapted.message);
    assert.deepEqual(adapted.candidates.map((c) => c.load), baseline.candidates.map((c) => c.load));
    assert.equal(geoSignature(adapted.candidates[0].missingView), geoSignature(extractView(notch, 'left')));
  });
}

test('缺失外边或外伸歧义分支可定位，内部开放棱线仍保留', () => {
  const broken = splitGraphic(front);
  assert.throws(() => assembleUploadContours({ ...broken, strokes: broken.strokes.slice(1) }), /主视图.*mm/);
  const t = splitGraphic(top, true);
  assert.deepEqual(assembleUploadContours(t).strokes.map((s) => s.closed).sort(), [false, true]);
  const dangling = { ...t, strokes: [...t.strokes, { ...t.strokes[0], points: [{ x: 0, y: 15 }, { x: -8, y: 15 }] }] };
  assert.throws(() => assembleUploadContours(dangling), /俯视图.*mm/);
});

test('可见内环、隐藏闭环和独立中心线保持线型；小幅端点间隙可以拼接', () => {
  const graphic = extractView(drawingOf('cell-cavity'), 'front');
  const edge = (id: number, type: LineType, points: Point2[], closed: boolean): Stroke2D => ({
    id, view: 'front', type, points, closed, label: '',
  });
  const original = { ...graphic, strokes: [...graphic.strokes,
    edge(200, 'visible', [{ x: 5, y: 5 }, { x: 15, y: 5 }, { x: 15, y: 15 }, { x: 5, y: 15 }], true),
    edge(201, 'center', [{ x: -2, y: 15 }, { x: 62, y: 15 }], false)] };
  const split = splitGraphic(original, true);
  const stroke = split.strokes.find((s) => s.type === 'visible' && s.points.some((p) => p.x === 0 && p.y === 0))!;
  stroke.points = stroke.points.map((p) => p.x === 0 && p.y === 0 ? { x: 0.06, y: 0.06 } : p);
  const snapshot = JSON.stringify(split);
  const result = assembleUploadContours(split);
  assert.equal(geoSignature(result), geoSignature(original));
  assert.equal(result.strokes.filter((s) => s.type === 'center').length, 1);
  assert.equal(JSON.stringify(split), snapshot);
});

test('同一直线上分开的内部棱不跨空白拼接，交叉中心线不改变验证签名', () => {
  const contour = extractView(drawingOf('cell-cavity'), 'front');
  const stroke = (id: number, type: LineType, a: Point2, b: Point2): Stroke2D =>
    ({ id, type, view: 'front', points: [a, b], closed: false, label: '' });
  const input = { ...contour, strokes: [...contour.strokes,
    stroke(21, 'visible', { x: 42, y: 5 }, { x: 56, y: 5 }),
    stroke(22, 'visible', { x: 5, y: 5 }, { x: 11, y: 5 }),
    stroke(23, 'center', { x: -5, y: 20 }, { x: 65, y: 20 }),
    stroke(24, 'center', { x: 30, y: -5 }, { x: 30, y: 45 })] };
  const output = assembleUploadContours(splitGraphic(input, true));
  assert.equal(geoSignature(output), geoSignature(input));
  assert.equal(output.strokes.filter(s => s.type === 'center').length, 2);
});

test('超过拼接容差的转角间隙、内部无法判定的 Y 形分支会给出位置', () => {
  const broken = splitGraphic(front);
  const first = broken.strokes[0];
  first.points = [{ x: first.points[0].x + 0.5, y: first.points[0].y + 0.5 }, first.points[1]];
  assert.throws(() => assembleUploadContours(broken), /主视图.*mm/);
  const tee = splitGraphic(top);
  for (const [dx, dy] of [[-2, 3], [2, 3], [0, -3]]) {
    tee.strokes.push({ ...tee.strokes[0], points: [{ x: 12, y: 8 }, { x: 12 + dx, y: 8 + dy }] });
  }
  assert.throws(() => assembleUploadContours(tee), /俯视图.*12\.00, 8\.00.*分支/);
});
