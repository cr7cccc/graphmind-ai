/**
 * 阶段10 测试 — 上下文教学助手（离线规则讲解）。
 * 验证：典型教学问题围绕当前题目真实数据；错误前提被纠正；题目切换上下文更新；
 * 分层提示递进；多解差异；学习建议；推荐问题；引擎数据不被修改。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { answerTutor, recommendedQuestions, type TutorContext } from '../src/engines/TutorEngine';
import { buildBundle } from '../src/engines/GeometryEngine';
import { buildDraftPlan } from '../src/core/draftplan';
import { ALL_MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { solveThirdView } from '../src/engines/ThirdViewSolver';
import { extractView } from '../src/core/exercise';

function ctxOf(specId: string, target: 'left' | 'top' | 'front' = 'left'): TutorContext {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === specId)!;
  const params = defaultParams(spec);
  const bundle = buildBundle(spec, params);
  return {
    problemName: spec.name,
    specId,
    params,
    drawing: bundle.drawing,
    targetView: target,
    knownViews: (['front', 'top', 'left'] as const).filter((v) => v !== target),
    plan: buildDraftPlan(bundle.drawing, target),
    currentStepIndex: 2,
    selectedStrokeId: bundle.drawing.strokes.find((s) => s.view === target && s.type === 'hidden')?.id ?? null,
    quizWrongLabels: [],
    solver: null,
    progress: { seen: true, solved: false },
  };
}

test('典型问题：三等关系回答引用本题实测尺寸', () => {
  const ctx = ctxOf('cell-notch');
  const a = answerTutor(ctx, '长对正、高平齐、宽相等在本题如何体现？');
  assert.match(a.text, /长对正/);
  assert.match(a.text, /60/);
  assert.match(a.text, /40/);
  assert.ok(a.text.includes(ctx.problemName));
});

test('实虚线解释：引用引擎可见性判定与三维范围', () => {
  const ctx = ctxOf('cell-notch');
  const a = answerTutor(ctx, '这条线为什么是虚线？');
  assert.match(a.text, /遮挡/);
  assert.match(a.text, /虚线/);
  assert.ok(a.refs.length > 0);
});

test('错误前提纠正：把虚线问成实线时被引擎数据纠正', () => {
  const ctx = ctxOf('cell-notch');
  const hidden = ctx.drawing.strokes.find((s) => s.view === 'left' && s.type === 'hidden')!;
  ctx.selectedStrokeId = hidden.id;
  const a = answerTutor(ctx, '这条线为什么是实线？');
  assert.match(a.text, /纠正前提/);
  assert.match(a.text, /虚线/);
});

test('当前步骤解释：引用计划步骤与坐标', () => {
  const ctx = ctxOf('cell-double');
  const a = answerTutor(ctx, '当前这一步在画什么？为什么这样画？');
  assert.match(a.text, /第3步/);
  assert.match(a.text, /起笔|收笔/);
});

test('分层提示：三级递进且第三级给出具体坐标', () => {
  const ctx = ctxOf('cell-notch');
  const h1 = answerTutor(ctx, '给我一点提示', 1);
  const h2 = answerTutor(ctx, '给我一点提示', 2);
  const h3 = answerTutor(ctx, '给我一点提示', 3);
  assert.equal(h1.hintLevel, 1);
  assert.equal(h2.hintLevel, 2);
  assert.equal(h3.hintLevel, 3);
  assert.match(h1.text, /先自己观察/);
  assert.match(h3.text, /起笔|第一笔/);
  assert.ok(h3.text.length > h1.text.length * 0.5);
});

test('多解差异：引用求解候选并说明约束不足', () => {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === 'cell-cuboid')!;
  const params = { L: 60, W: 50, H: 30 };
  const bundle = buildBundle(spec, params);
  const strip = (g: ReturnType<typeof extractView>) => ({ ...g, strokes: g.strokes.filter((s) => s.type !== 'hidden') });
  const solver = solveThirdView({
    combo: 'front-left',
    views: { front: { graphic: strip(extractView(bundle.drawing, 'front')), mm: true }, left: { graphic: strip(extractView(bundle.drawing, 'left')), mm: true } },
    silhouetteOnly: true,
    constraints: { allowCurved: false },
  });
  const ctx = ctxOf('cell-cuboid');
  ctx.params = params;
  ctx.solver = solver;
  const a = answerTutor(ctx, '本题为什么有多解？候选模型差异是什么？');
  assert.match(a.text, /不足以唯一确定/);
  assert.match(a.text, /候选1/);
  assert.match(a.text, /候选2/);
  assert.match(a.text, /补充/);
});

test('学习建议：结合进度与错误记录', () => {
  const ctx = ctxOf('cell-notch');
  ctx.quizWrongLabels = ['漏画隐藏线', '宽相等/高平齐错误'];
  const a = answerTutor(ctx, '给我针对本题的学习建议');
  assert.match(a.text, /漏画隐藏线/);
  assert.match(a.text, /尚未标记掌握|已掌握/);
});

test('题目切换：上下文与回答随题目更新', () => {
  const a1 = answerTutor(ctxOf('cell-notch'), '长对正、高平齐、宽相等在本题如何体现？');
  const a2 = answerTutor(ctxOf('cell-holeplate'), '长对正、高平齐、宽相等在本题如何体现？');
  assert.notEqual(a1.text, a2.text);
  assert.match(a2.text, /带方孔底板/);
});

test('推荐问题：覆盖八类能力且多解时追加多解问题', () => {
  const ctx = ctxOf('cell-notch');
  const rec = recommendedQuestions(ctx);
  assert.ok(rec.length >= 7);
  assert.ok(rec.some((r) => /提示/.test(r)));
  ctx.solver = { status: 'multiple', message: '', candidates: [{ id: 'a', family: 'x' }, { id: 'b', family: 'y' }] };
  assert.ok(recommendedQuestions(ctx).some((r) => /多解/.test(r)));
});

test('只读性：回答不修改引擎上下文数据', () => {
  const ctx = ctxOf('cell-notch');
  const before = JSON.stringify({ d: ctx.drawing, p: ctx.plan, params: ctx.params });
  answerTutor(ctx, '这条线为什么是虚线？');
  answerTutor(ctx, '给我一点提示', 3);
  answerTutor(ctx, '给我针对本题的学习建议');
  assert.equal(JSON.stringify({ d: ctx.drawing, p: ctx.plan, params: ctx.params }), before);
});
