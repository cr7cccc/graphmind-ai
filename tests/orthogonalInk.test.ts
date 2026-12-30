import { test } from 'node:test';
import assert from 'node:assert/strict';
import { recognize, type BinaryImage, type DetectedSegment } from '../src/core/imagecv';

function raster(w = 168, h = 134): BinaryImage {
  return { w, h, data: new Uint8Array(w * h) };
}
function bar(image: BinaryImage, x: number, y: number, w: number, h: number, color = 1) {
  for (let i = y; i < y + h; i++) image.data.fill(color, i * image.w + x, i * image.w + x + w);
}
function frame(image: BinaryImage, x: number, y: number, width: number, height: number, t: number) {
  bar(image, x, y, width + t, t);
  bar(image, x, y + height, width + t, t);
  bar(image, x, y, t, height + t);
  bar(image, x + width, y, t, height + t);
}
function edges(segs: DetectedSegment[]) {
  return segs.map(s => [s.a, s.b].map(p => [p.x, p.y].join(',')).sort().join(' → ')).sort();
}

test('清晰轴对齐线稿按笔画中心取边，粗细不同均保留实际宽度，不重复投票', () => {
  for (const thickness of [1, 2, 3, 4]) {
    const image = raster();
    frame(image, 19, 23, 80, 40, thickness);
    const snapshot = image.data.slice();
    const { segments, intersections } = recognize(image);
    const x = 19 + thickness / 2, y = 23 + thickness / 2;
    const corners = [[x, y], [x + 80, y], [x + 80, y + 40], [x, y + 40]];
    const wanted = corners.map((p, i) => [p, corners[(i + 1) % 4]].map(q => q.join(',')).sort().join(' → ')).sort();
    assert.deepEqual(edges(segments), wanted, '线宽 ' + thickness);
    assert.equal(intersections.length, 4);
    assert.ok(segments.every(s => s.kind === 'solid'));
    assert.deepEqual(image.data, snapshot);
  }
});

test('对齐的折角、内环和 T 形棱线保留，不能只识别外接矩形', () => {
  const image = raster(200, 170);
  frame(image, 9, 9, 140, 120, 2);
  frame(image, 39, 39, 40, 30, 2);
  bar(image, 109, 9, 2, 122);
  const { segments } = recognize(image);
  assert.equal(segments.length, 9);
  assert.ok(edges(segments).includes('110,10 → 110,130'));
  assert.ok(edges(segments).includes('40,40 → 80,40'));
  const step = raster();
  for (const [x, y, w, h] of [[10, 12, 42, 2], [50, 12, 2, 22], [50, 32, 62, 2],
    [110, 32, 2, 42], [10, 72, 102, 2], [10, 12, 2, 62]]) bar(step, x, y, w, h);
  assert.equal(recognize(step).segments.length, 6);
});

test('不完整轮廓、虚线和其他未解释墨迹保留 Hough 回退，不臆造闭合矩形', () => {
  const broken = raster();
  frame(broken, 20, 30, 80, 40, 2);
  bar(broken, 45, 30, 28, 2, 0);
  const dashed = raster();
  frame(dashed, 20, 30, 80, 40, 2);
  for (let x = 25; x < 96; x += 10) bar(dashed, x, 49, 6, 2);
  const noise = raster();
  frame(noise, 20, 30, 80, 40, 2);
  bar(noise, 60, 49, 2, 2);
  for (const image of [broken, dashed, noise, raster()]) {
    assert.ok(!recognize(image).notes.some(n => n.includes('正交线稿')));
  }
  assert.ok(recognize(dashed).segments.some(s => s.kind === 'dashed'));
});
