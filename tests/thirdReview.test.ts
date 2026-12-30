import { test } from 'node:test';
import assert from 'node:assert/strict';
import { COMBO_META, solveThirdView, type ViewCombo } from '../src/engines/ThirdViewSolver';
import { compareViews } from '../src/engines/compareViews';
import { choosePair, buildUploadViews, reviewReference, sameSolverLines, type UploadLine, type UploadRegions } from '../src/engines/UploadViews';
import type { ViewId } from '../src/core/types';

const regions: UploadRegions = {
  front: { x: 20, y: 16, w: 168, h: 134 },
  top: { x: 20, y: 166, w: 168, h: 134 },
  left: { x: 212, y: 16, w: 168, h: 134 },
};
function line(id: number, view: ViewId, ax: number, ay: number, bx: number, by: number): UploadLine {
  return { id, view, a: { x: ax, y: ay }, b: { x: bx, y: by }, kind: 'solid', confirmed: true, uncertain: false, votes: 0, confidence: 1 };
}
function frame(view: ViewId, first: number, x: number, y: number, w: number, h: number) {
  return [
    line(first, view, x, y, x + w, y), line(first + 1, view, x + w, y + h, x + w, y),
    line(first + 2, view, x, y + h, x + w, y + h), line(first + 3, view, x, y + h, x, y),
  ];
}
const input = [...frame('front', 1, 40, 40, 80, 40), ...frame('top', 5, 40, 190, 80, 60), ...frame('left', 9, 240, 40, 60, 40)];
const solve = (combo: ViewCombo, lines = input) => solveThirdView({
  combo, views: buildUploadViews(combo, regions, lines, 0.5), cellSize: 10,
  constraints: { L: 40, W: 30, H: 20, allowCurved: false }, budget: { maxCandidates: 1500, maxMs: 6000 },
});
function graphic(lines: UploadLine[], view: ViewId, scale = 0.5) {
  const ref = reviewReference(view, lines, scale);
  assert.equal(ref.status, 'ready');
  return ref.graphic;
}

test('三种组合只发送两张已知视图，独立的第三张保持毫米坐标和第一角投影', () => {
  const copy = structuredClone(input);
  for (const combo of Object.keys(COMBO_META) as ViewCombo[]) {
    const { known, missing } = COMBO_META[combo];
    const two = input.filter(s => s.view !== missing);
    assert.equal(choosePair('auto', two), combo);
    assert.equal(choosePair(combo, input), combo);
    assert.deepEqual(Object.keys(buildUploadViews(combo, regions, input, 0.5)), known);
    const result = solve(combo);
    assert.equal(result.status, 'unique');
    const candidate = result.candidates[0];
    assert.equal(candidate.missingViewId, missing);
    const segments = compareViews(candidate.missingView, graphic(input, missing));
    assert.equal(segments.length, 4);
    assert.ok(segments.every(s => s.kind === 'shared'));
  }
  assert.deepEqual(input, copy);
});

test('参考图缺边、多线和线型冲突只影响复核，不改变候选、搜索次数和边界', () => {
  const reference = input.filter(s => s.id !== 10).map(s => s.id === 11 ? { ...s, kind: 'dashed' as const } : s);
  reference.push(line(13, 'left', 250, 48, 280, 48));
  reference.push({ ...line(14, 'left', 220, 60, 320, 60), kind: 'center' });
  const original = solve('front-top');
  const altered = solve('front-top', reference);
  assert.deepEqual({ ...altered, elapsedMs: 0 }, { ...original, elapsedMs: 0 });
  assert.ok(sameSolverLines('front-top', input, reference));
  assert.ok(!sameSolverLines('top-left', input, reference));
  const parts = compareViews(original.candidates[0].missingView, graphic(reference, 'left'));
  assert.deepEqual(parts.map(s => s.kind).sort(), ['a', 'b', 'changed', 'shared', 'shared']);
  const conflict = parts.find(s => s.kind === 'changed')!;
  assert.deepEqual([conflict.aType, conflict.bType, conflict.from.y, conflict.to.y], ['visible', 'hidden', 20, 20]);
  const extra = parts.find(s => s.kind === 'b')!;
  assert.deepEqual([extra.from, extra.to], [{ x: 5, y: 4 }, { x: 20, y: 4 }]);
});

test('第三张待确认、仅中心线或无图时不下结论，已知视图待确认则阻止求解', () => {
  const dirty = input.map(s => s.id === 12 ? { ...s, confirmed: false } : s);
  assert.equal(reviewReference('left', dirty, 0.5).status, 'pending');
  assert.equal(reviewReference('left', [], 0.5).status, 'empty');
  assert.equal(reviewReference('left', [{ ...input[9], kind: 'center' }], 0.5).status, 'empty');
  assert.equal(reviewReference('left', [{ ...input[9], b: input[9].a }], 0.5).status, 'invalid');
  assert.equal(reviewReference('left', input, Infinity).status, 'invalid');
  assert.deepEqual(buildUploadViews('front-top', regions, dirty, 0.5), buildUploadViews('front-top', regions, input, 0.5));
  assert.throws(() => buildUploadViews('front-left', regions, dirty, 0.5), /左视图.*确认/);
  assert.throws(() => buildUploadViews('front-left', regions, input.slice(0, 8), 0.5), /左视图/);
  assert.throws(() => buildUploadViews('front-top', regions, input, 10000), /25 万/);
  assert.throws(() => buildUploadViews('front-top', regions, input, 0), /标定/);
});

test('复核只平移，不把错尺寸拉伸成一致，分段和反向不改变结论', () => {
  const expected = graphic(input, 'left');
  const shifted = frame('left', 1, 211, 21, 60, 40);
  shifted.shift();
  shifted.push(line(20, 'left', 271, 21, 253, 21), line(21, 'left', 211, 21, 253, 21));
  const parts = compareViews(expected, graphic(shifted.reverse(), 'left'));
  assert.ok(parts.every(s => s.kind === 'shared') && parts.length === 4);
  const wider = graphic(frame('left', 1, 211, 21, 64, 40), 'left');
  assert.equal(wider.w, 32);
  assert.ok(compareViews(expected, wider).some(s => s.kind === 'b'));
  const two = input.slice(0, 8);
  assert.equal(choosePair('auto', two.slice(4)), null);
  assert.equal(choosePair('front-left', two), 'front-left');
});

import { createElement } from 'react';
import { renderToStaticMarkup } from 'react-dom/server';
import { ThirdViewReview } from '../src/app/components/ThirdViewReview';
import { reviewSvg } from '../src/ui/reviewSvg';

test('独立复核区分无数据、未确认、多线、缺线和线型冲突，不隐藏搜索边界', () => {
  const solved = solve('front-top');
  const html = (lines: UploadLine[]) => renderToStaticMarkup(createElement(ThirdViewReview, {
    outcome: { ...solved, exhausted: false }, reference: reviewReference('left', lines, 0.5), source: '校正图',
  }));
  assert.equal(html([]), '');
  const waiting = html(input.map(s => s.id === 10 ? { ...s, confirmed: false } : s));
  assert.match(waiting, /待确认/);
  assert.doesNotMatch(waiting, /compare-plot|导出 SVG|图线一致/);
  const different = input.slice(0, -1).map(s => s.id === 11 ? { ...s, kind: 'dashed' as const } : s);
  different.push(line(14, 'left', 250, 48, 280, 48));
  const rendered = html(different);
  assert.match(rendered, /缺线/);
  assert.match(rendered, /多线/);
  assert.match(rendered, /线型冲突/);
  assert.match(rendered, /未穷尽/);
  assert.match(rendered, /左视图/);
  assert.match(rendered, /3 处差异/);
  assert.match(html(input), /图线一致/);
});

test('复核 SVG 保留毫米线型、图例与边界，不含外链、用户图片或可执行标记', () => {
  const expected = graphic(input, 'left');
  const parts = compareViews(expected, graphic(input.map(s => s.id === 9 ? { ...s, kind: 'dashed' as const } : s), 'left'));
  const svg = reviewSvg(parts, '左视图', '1. 型号 <script>&', '校正图', false);
  assert.match(svg, /1\. 型号 &lt;script&gt;&amp;/);
  assert.match(svg, /线型冲突/);
  assert.match(svg, /stroke-dasharray/);
  assert.match(svg, /未穷尽/);
  assert.match(svg, /30 × 20 mm/);
  assert.doesNotMatch(svg, /<script|href=|data:image|<image|NaN|Infinity/);
});
