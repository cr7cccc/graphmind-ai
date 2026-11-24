/**
 * GraphMind AI 几何内核数学验证（node:test，真实运行，非模拟）。
 * 覆盖：图元体积、网格封闭性、CSG 体积、三等关系精确断言、
 * 已知模型可见/隐藏线断言、中心线、确定性、逐笔顺序。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildSolid, meshVolume } from '../src/core/solid';
import { buildDrawing } from '../src/core/drawing';
import { MODEL_LIBRARY, defaultParams } from '../src/core/library';
import type { Drawing2D, Stroke2D, ViewId } from '../src/core/types';

const spec = (id: string) => MODEL_LIBRARY.find((s) => s.id === id)!;
const build = (id: string, params?: Record<string, number>) => {
  const s = spec(id);
  const p = params ?? defaultParams(s);
  const mesh = buildSolid(s.build(p));
  return { mesh, drawing: buildDrawing(mesh), p };
};

function edgeDegrees(mesh: ReturnType<typeof buildSolid>): Map<string, number> {
  const deg = new Map<string, number>();
  const t = mesh.triangles;
  for (let i = 0; i < t.length; i += 3) {
    const tri = [t[i], t[i + 1], t[i + 2]];
    for (let e = 0; e < 3; e++) {
      const a = tri[e];
      const b = tri[(e + 1) % 3];
      const key = a < b ? `${a}_${b}` : `${b}_${a}`;
      deg.set(key, (deg.get(key) ?? 0) + 1);
    }
  }
  return deg;
}

const strokesOf = (d: Drawing2D, view: ViewId, type: Stroke2D['type']) =>
  d.strokes.filter((s) => s.view === view && s.type === type);

const bboxOf = (s: Stroke2D) => {
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const p of s.points) {
    minX = Math.min(minX, p.x); maxX = Math.max(maxX, p.x);
    minY = Math.min(minY, p.y); maxY = Math.max(maxY, p.y);
  }
  return { w: maxX - minX, h: maxY - minY, minX, minY, maxX, maxY };
};

test('图元体积：长方体精确', () => {
  const mesh = buildSolid([{ op: 'add', primitive: { kind: 'box', size: [20, 30, 40], center: [0, 0, 20] } }]);
  assert.ok(Math.abs(meshVolume(mesh) - 24000) < 1e-6);
});

test('图元体积：圆柱 / 圆锥 / 球（ tessellation 容差内）', () => {
  const cyl = buildSolid([{ op: 'add', primitive: { kind: 'cylinder', radius: 15, height: 32, axis: 'z', center: [0, 0, 16] } }]);
  const vCyl = Math.PI * 15 * 15 * 32;
  assert.ok(Math.abs(meshVolume(cyl) - vCyl) / vCyl < 0.002, `cyl ${meshVolume(cyl)} vs ${vCyl}`);

  const cone = buildSolid([{ op: 'add', primitive: { kind: 'cone', radius: 16, height: 34, axis: 'z', center: [0, 0, 17] } }]);
  const vCone = (Math.PI * 16 * 16 * 34) / 3;
  assert.ok(Math.abs(meshVolume(cone) - vCone) / vCone < 0.003, `cone ${meshVolume(cone)} vs ${vCone}`);

  const sph = buildSolid([{ op: 'add', primitive: { kind: 'sphere', radius: 16, center: [0, 0, 0] } }]);
  const vSph = (4 / 3) * Math.PI * 16 ** 3;
  assert.ok(Math.abs(meshVolume(sph) - vSph) / vSph < 0.01, `sphere ${meshVolume(sph)} vs ${vSph}`);
});

test('网格封闭性：所有边恰被 2 个三角形共享', () => {
  for (const id of ['hex-prism', 'cylinder', 'cone', 'sphere', 'hole-plate', 'bracket', 'slotted-cylinder']) {
    const { mesh } = build(id);
    const deg = edgeDegrees(mesh);
    for (const [key, n] of deg) {
      assert.equal(n, 2, `${id} 边 ${key} 度数 ${n}（应为 2，封闭流形）`);
    }
  }
});

test('CSG 体积验证：带孔底板 = 板体积 − 孔体积', () => {
  const { mesh, p } = build('hole-plate');
  const expected = p.L * p.W * p.H - Math.PI * p.r * p.r * p.H;
  const got = meshVolume(mesh);
  assert.ok(Math.abs(got - expected) / expected < 0.005, `got ${got} expected ${expected}`);
});

test('CSG 体积验证：开槽圆柱 = 圆柱 − 槽（弦形容差）', () => {
  const { mesh, p } = build('slotted-cylinder');
  // 槽切除体积 = 槽宽 × 圆柱弦长积分 × 槽深；用数值积分参考
  const r = p.r, w = Math.min(p.w, 2 * r - 4), d = Math.min(p.d, p.h - 6);
  let ref = 0;
  const N = 2000;
  for (let i = 0; i < N; i++) {
    const x = -w / 2 + (w * (i + 0.5)) / N;
    ref += 2 * Math.sqrt(Math.max(0, r * r - x * x)) * (w / N);
  }
  const expected = Math.PI * r * r * p.h - ref * d;
  const got = meshVolume(mesh);
  assert.ok(Math.abs(got - expected) / expected < 0.005, `got ${got} expected ${expected}`);
});

test('三等关系：长对正 / 高平齐 / 宽相等（全部模型，精确）', () => {
  for (const s of MODEL_LIBRARY) {
    const { drawing: d } = build(s.id);
    const { front, top, left } = d.views;
    assert.ok(Math.abs(front.w - top.w) < 1e-9, `${s.id} 长对正`);
    assert.ok(Math.abs(front.h - left.h) < 1e-9, `${s.id} 高平齐`);
    assert.ok(Math.abs(top.h - left.w) < 1e-9, `${s.id} 宽相等`);
    assert.ok(Math.abs(front.x - top.x) < 1e-9, `${s.id} 主俯对齐`);
    assert.ok(Math.abs(front.y - left.y) < 1e-9, `${s.id} 主左对齐`);
    assert.ok(top.y > front.y + front.h, `${s.id} 俯视图在主视图下方`);
    assert.ok(left.x > front.x + front.w, `${s.id} 左视图在主视图右方`);
  }
});

test('圆柱 / 圆锥 / 球：三视图均无虚线（光滑外凸曲面）', () => {
  for (const id of ['cylinder', 'cone', 'sphere']) {
    const { drawing: d } = build(id);
    for (const v of ['front', 'top', 'left'] as ViewId[]) {
      assert.equal(strokesOf(d, v, 'hidden').length, 0, `${id} ${v} 不应有虚线`);
    }
  }
});

test('球：每视图恰一个闭合可见圆 + 中心十字', () => {
  const { drawing: d, p } = build('sphere');
  for (const v of ['front', 'top', 'left'] as ViewId[]) {
    const vis = strokesOf(d, v, 'visible');
    assert.equal(vis.length, 1, `sphere ${v} 可见笔数`);
    assert.ok(vis[0].closed, '球投影为闭合圆');
    const bb = bboxOf(vis[0]);
    assert.ok(Math.abs(bb.w - 2 * p.r) / (2 * p.r) < 0.005, `圆宽 ${bb.w} vs ${2 * p.r}`);
    assert.ok(Math.abs(bb.h - 2 * p.r) / (2 * p.r) < 0.005, `圆高 ${bb.h} vs ${2 * p.r}`);
    assert.equal(strokesOf(d, v, 'center').length, 2, `sphere ${v} 中心十字`);
  }
});

test('带孔底板：主视图两条竖直虚线（孔壁），俯视图可见圆孔', () => {
  const { drawing: d, p } = build('hole-plate');
  const hid = strokesOf(d, 'front', 'hidden');
  assert.equal(hid.length, 2, `主视图虚线笔数 ${hid.length}`);
  const padL = d.views.front.x;
  for (const s of hid) {
    const bb = bboxOf(s);
    assert.ok(bb.w < 1e-6, '孔壁虚线应竖直');
    const expectedU = [padL + p.L / 2 - p.r, padL + p.L / 2 + p.r];
    assert.ok(expectedU.some((u) => Math.abs(bb.minX - u) < 0.05), `虚线位置 ${bb.minX}`);
    assert.ok(Math.abs(bb.h - p.H) < 0.05, '虚线高度 = 板厚');
  }
  const topVis = strokesOf(d, 'top', 'visible');
  const circle = topVis.find((s) => s.closed && Math.abs(bboxOf(s).w - 2 * p.r) < 0.1 && Math.abs(bboxOf(s).h - 2 * p.r) < 0.1);
  assert.ok(circle, '俯视图应有直径 2r 的可见圆孔');
  assert.equal(strokesOf(d, 'top', 'hidden').length, 0, '通孔俯视图无虚线');
});

test('带孔底板：中心线（主视图竖直轴线 + 俯视图十字）', () => {
  const { drawing: d, p } = build('hole-plate');
  const fc = strokesOf(d, 'front', 'center');
  assert.equal(fc.length, 1);
  const bb = bboxOf(fc[0]);
  assert.ok(bb.w < 1e-6, '主视图轴线竖直');
  assert.ok(Math.abs(bb.minX - (d.views.front.x + p.L / 2)) < 0.05, '轴线居中');
  assert.equal(strokesOf(d, 'top', 'center').length, 2, '俯视图中心十字');
});

test('开槽圆柱：左视图槽底虚线，主视图无虚线', () => {
  const { drawing: d } = build('slotted-cylinder');
  assert.equal(strokesOf(d, 'front', 'hidden').length, 0, '通槽主视图无虚线');
  const lh = strokesOf(d, 'left', 'hidden');
  assert.ok(lh.length >= 1, '左视图应有槽底虚线');
  assert.ok(lh.every((s) => bboxOf(s).h < 1e-6), '槽底虚线水平');
});

test('正六棱柱：主视图含两条内部侧棱投影', () => {
  const { drawing: d, p } = build('hex-prism');
  const fv = strokesOf(d, 'front', 'visible');
  const internal = fv.filter((s) => {
    const bb = bboxOf(s);
    return bb.w < 1e-6 && bb.minX > d.views.front.x + 0.1 && bb.maxX < d.views.front.x + d.views.front.w - 0.1;
  });
  assert.equal(internal.length, 2, `内部侧棱数 ${internal.length}`);
  const padL = d.views.front.x;
  const expected = [padL + p.R / 2, padL + (3 * p.R) / 2];
  for (const s of internal) {
    const u = bboxOf(s).minX;
    assert.ok(expected.some((e) => Math.abs(u - e) < 0.05), `侧棱位置 ${u}`);
  }
});

test('带孔支座：主视图可见圆孔，左视图 ≥3 条水平虚线', () => {
  const { drawing: d, p } = build('bracket');
  const r = Math.min(p.r, p.t / 2 - 1, p.h * 0.45 - 2);
  const fv = strokesOf(d, 'front', 'visible');
  const circle = fv.find((s) => s.closed && Math.abs(bboxOf(s).w - 2 * r) < 0.1 && Math.abs(bboxOf(s).h - 2 * r) < 0.1);
  assert.ok(circle, '主视图应有可见圆孔（轴线 ⊥ V 面）');
  const lh = strokesOf(d, 'left', 'hidden');
  assert.ok(lh.length >= 3, `左视图虚线数 ${lh.length}（孔壁 2 + 底板顶面交线 1）`);
  assert.ok(lh.every((s) => bboxOf(s).h < 1e-6), '左视图虚线均水平');
});

test('确定性：同一数据源两次生成完全一致', () => {
  const a = build('bracket').drawing;
  const b = build('bracket').drawing;
  assert.equal(JSON.stringify(a), JSON.stringify(b));
});

test('逐笔顺序：中心线 → 可见轮廓 → 虚线', () => {
  const rank = { center: 0, visible: 1, hidden: 2 } as const;
  for (const s of MODEL_LIBRARY) {
    const { drawing: d } = build(s.id);
    const types = d.order.map((id) => d.strokes.find((x) => x.id === id)!.type);
    for (let i = 1; i < types.length; i++) {
      assert.ok(rank[types[i]] >= rank[types[i - 1]], `${s.id} 顺序违规 @${i}`);
    }
    assert.equal(d.order.length, d.strokes.length, '所有笔画均参与动画');
  }
});

test('参数化重建：尺寸变化反映到三视图包围盒', () => {
  const a = build('hole-plate', { L: 50, W: 30, H: 12, r: 6 }).drawing;
  const b = build('hole-plate', { L: 80, W: 50, H: 20, r: 10 }).drawing;
  assert.ok(Math.abs(a.views.front.w - 50) < 1e-9);
  assert.ok(Math.abs(b.views.front.w - 80) < 1e-9);
  assert.ok(Math.abs(a.views.front.h - 12) < 1e-9);
  assert.ok(Math.abs(b.views.front.h - 20) < 1e-9);
});