import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { VIEW_ORDER, type Vec3, type Point2 } from '../src/core/types';
import { unfoldPlan, unfoldFrame, sheetPoint, screenPoint, UNFOLD_STOPS } from '../src/core/unfold';

function near(a: number, b: number, epsilon = 1e-8) {
  assert.ok(Number.isFinite(a) && Math.abs(a - b) < epsilon, `${a} ≠ ${b}`);
}
function check(a: Point2, b: Point2) { near(a.x, b.x); near(a.y, b.y); }
function distance(a: Vec3, b: Vec3) { return Math.hypot(a[0]-b[0], a[1]-b[1], a[2]-b[2]); }
const models = ALL_MODEL_LIBRARY.map(spec => buildBundle(spec, defaultParams(spec)));

test('展开起点逐点对照实体在 V、H、W 上的垂直投影，保留中心线外伸', () => {
  const counts = { front: 0, top: 0, left: 0 };
  for (const bundle of models) {
    const plan = unfoldPlan(bundle);
    const frame = unfoldFrame(plan, 0);
    const { min, max } = bundle.mesh.bbox;
    const point = plan.sample.xyz;
    assert.ok(bundle.mesh.positions.some((p, i, pos) => i%3 === 0 && p+plan.offset[0]===point[0] &&
      pos[i+1]+plan.offset[1]===point[1] && pos[i+2]+plan.offset[2]===point[2]));
    for (const v of VIEW_ORDER) {
      const q = sheetPoint(plan, frame, v, plan.sample[v]);
      q.forEach((n, j) => near(n, j === {front:1, top:2, left:0}[v] ? 0 : point[j]));
    }
    assert.ok(plan.offset[0]+max[0] < 0 && plan.offset[1]+max[1] < 0 && plan.offset[2]+min[2] > 0);
    for (const stroke of bundle.drawing.strokes) {
      if (stroke.type === 'center') continue;
      assert.equal(stroke.source3D?.length, stroke.points.length);
      stroke.points.forEach((point, i) => {
        const xyz = sheetPoint(plan, frame, stroke.view, point);
        const normal = { front: 1, top: 2, left: 0 }[stroke.view];
        const source = stroke.source3D![i];
        const projected: Vec3 = [source[0] + plan.offset[0], source[1] + plan.offset[1], source[2] + plan.offset[2]];
        projected[normal] = 0;
        // 曲线共线合并已有离散误差（phase15 A1）。展开不得对输入误差增加任何位移。
        const local = { x: point.x-bundle.drawing.views[stroke.view].x, y: point.y-bundle.drawing.views[stroke.view].y };
        const u = stroke.view === 'left' ? max[1]-source[1] : source[0]-min[0];
        const v = stroke.view === 'top' ? max[1]-source[1] : max[2]-source[2];
        near(distance(xyz,projected), Math.hypot(u-local.x,v-local.y), 1e-10);
        assert.ok(distance(xyz,projected) <= 0.01);
        counts[stroke.view]++;
      });
    }
  }
  for (const key of VIEW_ORDER) assert.ok(counts[key] > 100);
});

test('展开只绕固定轴转动，运动中各面保持实际毫米长度，正视终帧逐线相等', () => {
  const types = new Set<string>();
  for (const bundle of models) {
    const plan = unfoldPlan(bundle);
    for (const t of [0, 18, 24, 35, 50, 70, 82, 91, 100]) {
      const frame = unfoldFrame(plan,t);
      const { pivot } = plan;
      const h = { x: pivot.x-23, y: pivot.y }, w = { x:pivot.x, y:pivot.y-19 };
      near(distance(sheetPoint(plan, frame, 'top', h), [-23, 0, 0]), 0);
      near(distance(sheetPoint(plan, frame, 'left', w), [0, 0, 19]), 0);
      for (const view of VIEW_ORDER) {
        const rect = plan.faces[view];
        for (const corner of rect.corners) {
          const p = screenPoint(frame, view, corner);
          const { x, y, w, h } = frame.box;
          assert.ok(p.x>x && p.x<x+w && p.y>y && p.y<y+h);
        }
        for (const s of rect.ink) {
          assert.equal(s.view, view);
          assert.equal(s, bundle.drawing.strokes[s.id]);
          types.add(s.type);
          const a = s.points[0], b = s.points.at(-1)!;
          near(distance(sheetPoint(plan,frame,view,a), sheetPoint(plan,frame,view,b)), Math.hypot(a.x-b.x, a.y-b.y));
          if (t === 100) for (const point of s.points) {
            check(screenPoint(frame, view, point), point);
            assert.ok(point.x >= rect.x && point.x <= rect.x+rect.w && point.y >= rect.y && point.y <= rect.y+rect.h);
          }
        }
      }
    }
    assert.deepEqual(VIEW_ORDER.flatMap(v => plan.faces[v].ink).map(s=>s.id).sort((a,b)=>a-b), bundle.drawing.strokes.map(s=>s.id));
    assert.deepEqual(plan.links.flatMap(group=>group.guides), bundle.drawing.guides);
    assert.deepEqual(plan.links.map(l=>l.value), bundle.drawing.dimensions.slice(0,3).map(d=>d.value));
  }
  assert.deepEqual(types, new Set(['visible', 'hidden', 'center']));
});

test('俯视向下、左视向右，最后正视，非有限或越界的进度不破坏相机', () => {
  const plan = unfoldPlan(models[0]);
  assert.deepEqual(UNFOLD_STOPS.map(t => {
    const f = unfoldFrame(plan,t);
    return [f.hAngle,f.wAngle,f.solid];
  }), [[0,0,1],[0,0,0],[90,0,0],[90,90,0],[90,90,0]]);
  for (const t of [-30, NaN, Infinity, 150]) {
    const f = unfoldFrame(plan,t);
    assert.ok(f.box.w > 0 && f.box.h > 0 && f.hAngle <= 90 && f.wAngle >= 0);
  }
  const t = unfoldFrame(plan,35), u = unfoldFrame(plan,67);
  assert.ok(t.hAngle > 0 && t.hAngle < 90 && t.wAngle === 0);
  assert.ok(u.hAngle === 90 && u.wAngle > 0 && u.wAngle < 90);
  const { front, top, left } = models[0].drawing.views, f = unfoldFrame(plan,100);
  assert.ok(screenPoint(f,'top',top).y > front.y + front.h);
  assert.ok(screenPoint(f,'left',left).x > front.x + front.w);
  assert.equal(f.yaw, 0);
  assert.equal(f.pitch, 0);
});

