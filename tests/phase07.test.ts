/**
 * 阶段07 测试 — 可解释逐笔制图动画。
 * 验证：计划结构完整（编号/类型/起终点/投影方向/已知视图/交点/线型/解释/3D 关联）、
 * 教学顺序、末帧=标准投影（无遗漏/重复/错误）、≥5 几何体完整动画、
 * 暂停恢复/反向切步/随机跳转一致性。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildBundle } from '../src/engines/GeometryEngine';
import { buildDraftPlan, PHASE_LABEL, type DraftPhase } from '../src/core/draftplan';
import { AnimationEngine } from '../src/engines/AnimationEngine';
import { VIEW_DIRS } from '../src/core/edges';
import type { ViewId } from '../src/core/types';

const PHASE_ORDER: DraftPhase[] = ['layout', 'guides', 'miter', 'points', 'center', 'outline', 'internal', 'hidden', 'cleanup'];
const MODELS = ['cell-cuboid', 'cell-double', 'cell-slotted', 'cell-notch', 'cell-holeplate', 'cylinder'];

const drawingOf = (id: string) => {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === id)!;
  return buildBundle(spec, defaultParams(spec)).drawing;
};

function pseudoTimeline(plan: ReturnType<typeof buildDraftPlan>) {
  const engine = new AnimationEngine();
  const pseudo = plan.steps.map((s) => ({ id: s.index, view: s.view, type: 'visible' as const, points: [s.from, s.to], closed: false, label: s.feature }));
  const lengths = new Map(plan.steps.map((s) => [s.index, s.lengthMm]));
  engine.setTimeline(pseudo as never, lengths);
  return engine;
}

test('计划结构：六种几何体 × 目标左视图，步骤字段完整且教学顺序正确', () => {
  for (const id of MODELS) {
    const d = drawingOf(id);
    const plan = buildDraftPlan(d, 'left');
    assert.ok(plan.steps.length >= 5, `${id} 步骤数`);
    assert.equal(plan.steps[0].phase, 'layout');
    assert.equal(plan.steps[plan.steps.length - 1].phase, 'cleanup');
    let last = -1;
    for (const s of plan.steps) {
      assert.equal(s.index, plan.steps.indexOf(s) + 1, '步骤编号连续');
      const pi = PHASE_ORDER.indexOf(s.phase);
      assert.ok(pi >= last, `${id} 教学顺序回退：${s.phase}`);
      last = pi;
      assert.ok(Number.isFinite(s.from.x) && Number.isFinite(s.from.y) && Number.isFinite(s.to.x) && Number.isFinite(s.to.y), '起终点坐标');
      assert.deepEqual(s.projectionDir, VIEW_DIRS.left, '投影方向');
      assert.ok(s.explanation.length > 20 && s.explanation.includes('第'), '中文解释');
      assert.ok(['visible', 'hidden', 'center', 'guide'].includes(s.lineType));
      assert.ok(['visible', 'hidden', 'aux'].includes(s.visibility));
      assert.ok(PHASE_LABEL[s.phase].length > 0);
      if (s.objectType === 'stroke') {
        assert.ok(s.strokeId !== null && s.source3D && s.source3D.length > 0, '3D 关联');
        const stroke = d.strokes.find((x) => x.id === s.strokeId)!;
        assert.equal(s.source3D!.length, stroke.points.length, '3D 源点与二维点一一对应');
        assert.equal(s.segments.length, stroke.closed ? stroke.points.length : stroke.points.length - 1, '逐段坐标');
        assert.ok(/起笔/.test(s.explanation) && /(粗实线|虚线|点画线)/.test(s.explanation), '解释含起笔与线型');
        assert.ok(s.sourceView === 'front' || s.sourceView === 'top', '已知视图参考');
      }
    }
    // 覆盖：无遗漏/无重复
    const ids = plan.steps.filter((s) => s.objectType === 'stroke').map((s) => s.strokeId);
    const targetIds = d.strokes.filter((s) => s.view === 'left').map((s) => s.id);
    assert.deepEqual([...ids].sort((a, b) => a! - b!), [...targetIds].sort((a, b) => a - b), `${id} 笔画覆盖`);
    // 末帧基准 = 标准投影
    assert.deepEqual(plan.finalStrokes, d.strokes.filter((s) => s.view === 'left'));
  }
});

test('关键交点：步骤交点来自辅助线实算，且轮廓步骤交点为其子集', () => {
  const plan = buildDraftPlan(drawingOf('cell-notch'), 'left');
  const pointPts = plan.steps.filter((s) => s.objectType === 'point').map((s) => s.from);
  assert.ok(pointPts.length > 0, '应有关键交点步骤');
  for (const s of plan.steps.filter((x) => x.objectType === 'stroke')) {
    for (const p of s.intersections) {
      assert.ok(pointPts.some((q) => Math.hypot(q.x - p.x, q.y - p.y) < 0.05), '交点须为已定关键点');
    }
  }
});

test('三组合目标视图均可生成计划（左/俯/主）', () => {
  const d = drawingOf('cell-slotted');
  for (const target of ['left', 'top', 'front'] as ViewId[]) {
    const plan = buildDraftPlan(d, target);
    assert.deepEqual(plan.knownViews, (['front', 'top', 'left'] as ViewId[]).filter((v) => v !== target));
    assert.deepEqual(plan.finalStrokes, d.strokes.filter((s) => s.view === target));
    assert.ok(plan.steps.every((s) => s.view === target));
  }
});

test('完整动画：六种几何体播放到末帧，时间轴收敛且末帧索引正确', () => {
  for (const id of MODELS) {
    const plan = buildDraftPlan(drawingOf(id), 'left');
    const engine = pseudoTimeline(plan);
    engine.play();
    for (let i = 0; i < 4000 && engine.isPlaying; i++) engine.tick(0.1);
    assert.ok(!engine.isPlaying, `${id} 应播放结束`);
    assert.ok(Math.abs(engine.time - engine.totalTime) < 1e-9, `${id} 末帧时刻`);
    assert.equal(engine.locate().index, plan.steps.length - 1);
    assert.equal(engine.locate().done, true);
  }
});

test('暂停恢复一致性：暂停期间 tick 不推进，恢复后继续', () => {
  const plan = buildDraftPlan(drawingOf('cell-double'), 'left');
  const engine = pseudoTimeline(plan);
  engine.play();
  engine.tick(0.1);
  engine.tick(0.1);
  const t0 = engine.time;
  engine.pause();
  engine.tick(0.1);
  engine.tick(0.1);
  assert.equal(engine.time, t0, '暂停不推进');
  engine.play();
  engine.tick(0.1);
  assert.ok(engine.time > t0, '恢复推进');
});

test('反向切步一致性：step 后 stepBack 回到上一步末帧', () => {
  const plan = buildDraftPlan(drawingOf('cell-notch'), 'left');
  const engine = pseudoTimeline(plan);
  engine.seekToIndex(4);
  const before = engine.locate().index;
  engine.step();
  const afterStep = engine.locate().index;
  assert.ok(afterStep >= before);
  engine.stepBack();
  assert.equal(engine.locate().index, Math.max(0, afterStep - 1), '反向切步');
});

test('随机跳转一致性：seek01 与 seekToStepEnd+seek01 到达同一状态', () => {
  const plan = buildDraftPlan(drawingOf('cell-holeplate'), 'left');
  const engine = pseudoTimeline(plan);
  for (const r of [0.13, 0.47, 0.82, 1]) {
    engine.seek01(r);
    const a = engine.locate();
    const t = engine.time;
    engine.seekToStepEnd(Math.min(plan.steps.length - 1, a.index));
    engine.seek01(t / engine.totalTime);
    const b = engine.locate();
    assert.equal(b.index, a.index);
    assert.ok(Math.abs(b.frac - a.frac) < 1e-9);
    assert.ok(Math.abs(engine.time - t) < 1e-9);
  }
});

test('速度范围：0.5× 与 2× 推进比例正确', () => {
  const plan = buildDraftPlan(drawingOf('cell-cuboid'), 'left');
  const engine = pseudoTimeline(plan);
  engine.setSpeed(0.5);
  engine.play();
  engine.tick(0.1);
  const slow = engine.time;
  engine.reset();
  engine.setSpeed(2);
  engine.play();
  engine.tick(0.1);
  const fast = engine.time;
  assert.ok(Math.abs(fast - 4 * slow) < 1e-9, `0.5×=${slow} 2×=${fast}`);
});