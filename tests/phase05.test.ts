/**
 * 阶段05 投影系统测试 — 人工可核对的预期投影。
 *
 * 期望值全部手算（第一角投影映射：主视图 (x, H−z)、俯视图 (x, W−y)、左视图 (W−y, H−z)，
 * 视图局部坐标 = 图纸坐标 − 视图偏移），不调用被测算法生成期望。
 * 覆盖：轮廓/内部棱边/隐藏线/三视图尺寸对应/尺寸标注/重合可见优先/去重/3D-2D 联动同源。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { buildCellModel, cellModelToDrawing, modelCuboid, modelDoubleStep, modelHolePlate, modelSlotted } from '../src/cells';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import type { Drawing2D, Point2, Stroke2D, ViewId } from '../src/core/types';

const VIEWS: ViewId[] = ['front', 'top', 'left'];

function localSegs(d: Drawing2D, view: ViewId, type: Stroke2D['type']): { a: Point2; b: Point2 }[] {
  const off = d.views[view];
  const out: { a: Point2; b: Point2 }[] = [];
  for (const s of d.strokes) {
    if (s.view !== view || s.type !== type) continue;
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) {
      out.push({
        a: { x: s.points[i].x - off.x, y: s.points[i].y - off.y },
        b: { x: s.points[(i + 1) % n].x - off.x, y: s.points[(i + 1) % n].y - off.y },
      });
    }
  }
  return out;
}

function hasSeg(segs: { a: Point2; b: Point2 }[], ax: number, ay: number, bx: number, by: number, tol = 0.05): boolean {
  return segs.some(
    (s) =>
      (Math.hypot(s.a.x - ax, s.a.y - ay) < tol && Math.hypot(s.b.x - bx, s.b.y - by) < tol) ||
      (Math.hypot(s.a.x - bx, s.a.y - by) < tol && Math.hypot(s.b.x - ax, s.b.y - ay) < tol),
  );
}

/** 两平行线段的共线重合长度（>0 表示重合区间） */
function collinearOverlap(p: { a: Point2; b: Point2 }, q: { a: Point2; b: Point2 }): number {
  const dx = p.b.x - p.a.x;
  const dy = p.b.y - p.a.y;
  const l = Math.hypot(dx, dy);
  if (l < 1e-9) return 0;
  const ux = dx / l;
  const uy = dy / l;
  const ex = q.b.x - q.a.x;
  const ey = q.b.y - q.a.y;
  const l2 = Math.hypot(ex, ey);
  if (l2 < 1e-9) return 0;
  if (Math.abs(ux * (ey / l2) - uy * (ex / l2)) > 1e-6) return 0;
  // q 端点到 p 直线的距离
  const d1 = Math.abs((q.a.x - p.a.x) * uy - (q.a.y - p.a.y) * ux);
  const d2 = Math.abs((q.b.x - p.a.x) * uy - (q.b.y - p.a.y) * ux);
  if (d1 > 1e-6 || d2 > 1e-6) return 0;
  const t1 = (q.a.x - p.a.x) * ux + (q.a.y - p.a.y) * uy;
  const t2 = (q.b.x - p.a.x) * ux + (q.b.y - p.a.y) * uy;
  const lo = Math.max(0, Math.min(t1, t2));
  const hi = Math.min(l, Math.max(t1, t2));
  return Math.max(0, hi - lo);
}

const drawingOf = (make: () => ReturnType<typeof modelCuboid>): Drawing2D => cellModelToDrawing(buildCellModel(make()));

test('长方体：三视图各为唯一可见矩形，无虚线/中心线，尺寸标注=真实尺寸', () => {
  const d = drawingOf(modelCuboid);
  const fv = localSegs(d, 'front', 'visible');
  assert.equal(fv.length, 4);
  assert.ok(hasSeg(fv, 0, 0, 60, 0) && hasSeg(fv, 60, 0, 60, 30) && hasSeg(fv, 60, 30, 0, 30) && hasSeg(fv, 0, 30, 0, 0));
  assert.equal(localSegs(d, 'front', 'hidden').length, 0);
  assert.equal(d.strokes.filter((s) => s.view === 'front' && s.type === 'center').length, 0);
  const tv = localSegs(d, 'top', 'visible');
  assert.equal(tv.length, 4);
  assert.ok(hasSeg(tv, 0, 0, 60, 0) && hasSeg(tv, 60, 0, 60, 40) && hasSeg(tv, 60, 40, 0, 40) && hasSeg(tv, 0, 40, 0, 0));
  const lv = localSegs(d, 'left', 'visible');
  assert.equal(lv.length, 4);
  assert.ok(hasSeg(lv, 0, 0, 40, 0) && hasSeg(lv, 40, 0, 40, 30) && hasSeg(lv, 40, 30, 0, 30) && hasSeg(lv, 0, 30, 0, 0));
  assert.equal(localSegs(d, 'top', 'hidden').length, 0);
  assert.equal(localSegs(d, 'left', 'hidden').length, 0);
  // 尺寸标注（手算：L=60, H=30, W=40）
  assert.deepEqual(d.dimensions.map((x) => x.value), [60, 30, 40, 40]);
  assert.deepEqual(d.dimensions.map((x) => x.view), ['front', 'front', 'top', 'left']);
});

test('双阶梯体：主视图阶梯实形 8 角点；左视图恰 2 条水平虚线；俯视图 2 条内部竖直交线', () => {
  const d = drawingOf(modelDoubleStep);
  const fv = localSegs(d, 'front', 'visible');
  // 手算阶梯轮廓（x, y=60−z）：(0,0)(20,0)(20,20)(40,20)(40,40)(60,40)(60,60)(0,60)
  const corners: [number, number][] = [[0, 0], [20, 0], [20, 20], [40, 20], [40, 40], [60, 40], [60, 60], [0, 60]];
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % corners.length];
    assert.ok(hasSeg(fv, ax, ay, bx, by), `主视图阶梯边 (${ax},${ay})-(${bx},${by})`);
  }
  assert.equal(fv.length, 8);
  const lh = localSegs(d, 'left', 'hidden');
  assert.equal(lh.length, 2);
  assert.ok(hasSeg(lh, 0, 20, 40, 20), '左视图虚线 z=40');
  assert.ok(hasSeg(lh, 0, 40, 40, 40), '左视图虚线 z=20');
  const tv = localSegs(d, 'top', 'visible');
  assert.ok(hasSeg(tv, 20, 0, 20, 40), '俯视图交线 x=20');
  assert.ok(hasSeg(tv, 40, 0, 40, 40), '俯视图交线 x=40');
  assert.equal(localSegs(d, 'top', 'hidden').length, 0);
  assert.equal(localSegs(d, 'front', 'hidden').length, 0);
});

test('开槽体：主视图 U 形 8 角点；左视图 1 条槽底虚线；俯视图无虚线（槽口敞开）', () => {
  const d = drawingOf(modelSlotted);
  const fv = localSegs(d, 'front', 'visible');
  const corners: [number, number][] = [[0, 0], [20, 0], [20, 20], [40, 20], [40, 0], [60, 0], [60, 40], [0, 40]];
  for (let i = 0; i < corners.length; i++) {
    const [ax, ay] = corners[i];
    const [bx, by] = corners[(i + 1) % corners.length];
    assert.ok(hasSeg(fv, ax, ay, bx, by), `主视图 U 形边 (${ax},${ay})-(${bx},${by})`);
  }
  assert.equal(fv.length, 8);
  const lh = localSegs(d, 'left', 'hidden');
  assert.equal(lh.length, 1);
  assert.ok(hasSeg(lh, 0, 20, 40, 20));
  assert.equal(localSegs(d, 'top', 'hidden').length, 0);
  const tv = localSegs(d, 'top', 'visible');
  assert.ok(hasSeg(tv, 20, 0, 20, 40) && hasSeg(tv, 40, 0, 40, 40), '俯视图槽壁交线');
});

test('带方孔底板：主/左视图各 2 条孔壁竖直虚线；俯视图孔为可见闭合正方形', () => {
  const d = drawingOf(modelHolePlate);
  const fh = localSegs(d, 'front', 'hidden');
  assert.equal(fh.length, 2);
  assert.ok(hasSeg(fh, 20, 0, 20, 20) && hasSeg(fh, 40, 0, 40, 20));
  const lh = localSegs(d, 'left', 'hidden');
  assert.equal(lh.length, 2);
  assert.ok(hasSeg(lh, 20, 0, 20, 20) && hasSeg(lh, 40, 0, 40, 20));
  const hole = d.strokes.find((s) => {
    if (s.view !== 'top' || s.type !== 'visible' || !s.closed || s.points.length !== 4) return false;
    const xs = s.points.map((p) => p.x);
    const ys = s.points.map((p) => p.y);
    return Math.max(...xs) - Math.min(...xs) < 21 && Math.max(...ys) - Math.min(...ys) < 21;
  });
  assert.ok(hole, '俯视图应有闭合正方形孔');
  const off = d.views.top;
  const pts = hole!.points.map((p) => [Math.round(p.x - off.x), Math.round(p.y - off.y)]).sort();
  assert.deepEqual(pts, [[20, 20], [20, 40], [40, 20], [40, 40]]);
  assert.equal(localSegs(d, 'top', 'hidden').length, 0);
});

test('全模型不变量：隐藏线不得与可见线共线重合；同类型不得重复重合；三等关系；标注=包围盒', () => {
  for (const spec of ALL_MODEL_LIBRARY) {
    const d = buildBundle(spec, defaultParams(spec)).drawing;
    for (const view of VIEWS) {
      const vis = localSegs(d, view, 'visible');
      const hid = localSegs(d, view, 'hidden');
      for (const h of hid) {
        for (const v of vis) {
          assert.ok(collinearOverlap(h, v) < 1e-6, `${spec.id}/${view}: 隐藏线与可见线重合（GB 可见优先失效）`);
        }
      }
      for (const group of [vis, hid]) {
        for (let i = 0; i < group.length; i++) {
          for (let j = i + 1; j < group.length; j++) {
            assert.ok(collinearOverlap(group[i], group[j]) < 1e-6, `${spec.id}/${view}: 同类型重合线段未去重`);
          }
        }
      }
      for (const s of [...vis, ...hid]) {
        assert.ok(Math.hypot(s.b.x - s.a.x, s.b.y - s.a.y) > 0.05, `${spec.id}/${view}: 零长线段`);
      }
    }
    assert.ok(Math.abs(d.views.front.w - d.views.top.w) < 1e-9, `${spec.id} 长对正`);
    assert.ok(Math.abs(d.views.front.h - d.views.left.h) < 1e-9, `${spec.id} 高平齐`);
    assert.ok(Math.abs(d.views.top.h - d.views.left.w) < 1e-9, `${spec.id} 宽相等`);
    const { min, max } = buildBundle(spec, defaultParams(spec)).mesh.bbox;
    assert.deepEqual(d.dimensions.map((x) => x.value), [max[0] - min[0], max[2] - min[2], max[1] - min[1], max[1] - min[1]]);
  }
});

test('3D-2D 联动同源：每条笔画 source3D 与二维点一一对应且投影一致', () => {
  for (const spec of ALL_MODEL_LIBRARY) {
    const bundle = buildBundle(spec, defaultParams(spec));
    const d = bundle.drawing;
    const { min, max } = bundle.mesh.bbox;
    const map = (view: ViewId, p: [number, number, number]): Point2 => {
      if (view === 'front') return { x: p[0] - min[0], y: max[2] - p[2] };
      if (view === 'top') return { x: p[0] - min[0], y: max[1] - p[1] };
      return { x: max[1] - p[1], y: max[2] - p[2] };
    };
    for (const s of d.strokes) {
      if (s.type === 'center') continue;
      assert.ok(s.source3D, `${spec.id} 笔画 ${s.id} 缺少 3D 源`);
      assert.equal(s.source3D!.length, s.points.length, `${spec.id} 笔画 ${s.id} 源点数≠二维点数`);
      const off = d.views[s.view];
      for (let i = 0; i < s.points.length; i++) {
        const m = map(s.view, s.source3D![i]);
        // 联动精度 ≤ 0.01 mm（10 µm，排列容差带内；远小于 GB 线宽 0.5 mm）
        assert.ok(Math.abs(m.x + off.x - s.points[i].x) < 0.01 && Math.abs(m.y + off.y - s.points[i].y) < 0.01, `${spec.id} 笔画 ${s.id} 点 ${i} 投影不一致`);
      }
    }
  }
});

test('投影连线与 45° 辅助线：长对正/高平齐/宽相等传递几何正确', () => {
  const d = drawingOf(modelDoubleStep);
  const align = d.guides.filter((g) => g.kind === 'align');
  assert.equal(align.length, 4);
  const miter = d.guides.filter((g) => g.kind === 'miter');
  assert.equal(miter.length, 1);
  const [a, b] = miter[0].points;
  assert.ok(Math.abs(Math.abs(b.x - a.x) - Math.abs(b.y - a.y)) < 1e-9, '45° 辅助线斜率=1');
  const transfer = d.guides.filter((g) => g.kind === 'transfer');
  assert.equal(transfer.length, 4);
  // 宽相等：俯视图高 = 左视图宽 = 40
  assert.equal(d.views.top.h, 40);
  assert.equal(d.views.left.w, 40);
});