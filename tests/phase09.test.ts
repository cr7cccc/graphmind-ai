/**
 * 阶段09 测试 — 确定性图像识别引擎（合成二值图，Node 可复现）。
 * 真实照片/扫描图端到端见 scripts/verify09.mjs 与 tests/fixtures。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { binarize, classifyDashed, detectLines, otsu, recognize, segmentIntersections, type BinaryImage } from '../src/core/imagecv';

function blank(w: number, h: number): BinaryImage {
  return { w, h, data: new Uint8Array(w * h) };
}

function drawLine(img: BinaryImage, x0: number, y0: number, x1: number, y1: number, thick = 2): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) {
    const t = i / n;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    for (let dy = -thick; dy <= thick; dy++) {
      for (let dx = -thick; dx <= thick; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < img.w && yy < img.h) img.data[yy * img.w + xx] = 1;
      }
    }
  }
}

function drawDashed(img: BinaryImage, x0: number, y0: number, x1: number, y1: number, on = 6, off = 4): void {
  const n = Math.max(Math.abs(x1 - x0), Math.abs(y1 - y0));
  for (let i = 0; i <= n; i++) {
    if (i % (on + off) >= on) continue;
    const t = i / n;
    const x = Math.round(x0 + (x1 - x0) * t);
    const y = Math.round(y0 + (y1 - y0) * t);
    for (let dy = -1; dy <= 1; dy++) {
      for (let dx = -1; dx <= 1; dx++) {
        const xx = x + dx, yy = y + dy;
        if (xx >= 0 && yy >= 0 && xx < img.w && yy < img.h) img.data[yy * img.w + xx] = 1;
      }
    }
  }
}

test('Otsu 与二值化：双峰灰度分离墨迹', () => {
  const gray = new Uint8Array(1000);
  for (let i = 0; i < 1000; i++) gray[i] = i < 300 ? 40 : 220;
  const t = otsu(gray);
  assert.ok(t >= 40 && t < 220, `threshold=${t}`);
  const bin = binarize(gray, 100, 10, t);
  assert.equal(bin.data[0], 1);
  assert.equal(bin.data[999], 0);
});

test('Hough 直线：矩形四边被检测且端点接近真值', () => {
  const img = blank(200, 150);
  drawLine(img, 20, 20, 180, 20);
  drawLine(img, 180, 20, 180, 120);
  drawLine(img, 180, 120, 20, 120);
  drawLine(img, 20, 120, 20, 20);
  const segs = detectLines(img);
  assert.ok(segs.length >= 4, `segs=${segs.length}`);
  const near = (ax: number, ay: number, bx: number, by: number): boolean =>
    segs.some((s) => {
      const d1 = Math.hypot(s.a.x - ax, s.a.y - ay) + Math.hypot(s.b.x - bx, s.b.y - by);
      const d2 = Math.hypot(s.a.x - bx, s.a.y - by) + Math.hypot(s.b.x - ax, s.b.y - ay);
      return Math.min(d1, d2) < 8;
    });
  assert.ok(near(20, 20, 180, 20), '顶边');
  assert.ok(near(180, 20, 180, 120), '右边');
  assert.ok(near(180, 120, 20, 120), '底边');
  assert.ok(near(20, 120, 20, 20), '左边');
  for (const s of segs) assert.equal(s.kind, 'solid');
});

test('虚线分类：间隙规律线判为 dashed，实线判为 solid', () => {
  const img = blank(200, 150);
  drawLine(img, 20, 40, 180, 40);
  drawDashed(img, 20, 90, 180, 90);
  const segs = detectLines(img);
  const solid = segs.find((s) => Math.abs((s.a.y + s.b.y) / 2 - 40) < 4);
  const dashed = segs.find((s) => Math.abs((s.a.y + s.b.y) / 2 - 90) < 4);
  assert.ok(solid && solid.kind === 'solid', '实线');
  assert.ok(dashed && dashed.kind === 'dashed', '虚线');
  assert.equal(classifyDashed(img, { x: 20, y: 90 }, { x: 180, y: 90 }), 'dashed');
  assert.equal(classifyDashed(img, { x: 20, y: 40 }, { x: 180, y: 40 }), 'solid');
});

test('交点与不确定标记：矩形四角交点；弱线标记 uncertain', () => {
  const img = blank(200, 150);
  drawLine(img, 20, 20, 180, 20);
  drawLine(img, 180, 20, 180, 120);
  drawLine(img, 180, 120, 20, 120);
  drawLine(img, 20, 120, 20, 20);
  const segs = detectLines(img);
  const pts = segmentIntersections(segs);
  assert.ok(pts.length >= 4, `intersections=${pts.length}`);
  // 弱断续线 → 低覆盖 uncertain
  const weak = blank(200, 150);
  for (let x = 30; x < 170; x += 9) drawLine(weak, x, 70, x + 2, 70, 1);
  const wsegs = detectLines(weak, { minVotes: 8 });
  const w = wsegs.find((s) => Math.abs((s.a.y + s.b.y) / 2 - 70) < 4);
  if (w) assert.equal(w.uncertain, true, '弱线应标记待确认');
});

test('recognize：候选+交点+如实 notes（尺寸文字/曲线不支持）', () => {
  const img = blank(200, 150);
  drawLine(img, 20, 20, 180, 20);
  drawLine(img, 20, 120, 180, 120);
  const r = recognize(img);
  assert.ok(r.segments.length >= 2);
  assert.ok(r.notes.some((n) => n.includes('尺寸文字')));
  assert.ok(r.notes.some((n) => n.includes('曲线')));
  assert.ok(r.notes.some((n) => n.includes('候选')));
  const empty = recognize(blank(100, 100));
  assert.equal(empty.segments.length, 0);
  assert.ok(empty.notes.some((n) => n.includes('未检测到')));
});