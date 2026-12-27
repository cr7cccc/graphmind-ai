import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANK, loadProblem } from '../src/engines/ProblemBank';
import { judgePractice } from '../src/engines/PracticeJudge';
import { volume } from '../src/engines/GeometryEngine';
import type { ViewGraphic } from '../src/core/exercise';
import { linkedEdge, matchedReference, practiceAdvice, referenceModel, submitPractice } from '../src/app/practiceFeedback';

function strokes(graphic: ViewGraphic) {
  return graphic.strokes.flatMap(s => s.points.slice(0, s.closed ? s.points.length : -1)
    .map((a, i) => ({ a: { ...a }, b: { ...s.points[(i + 1) % s.points.length] }, type: s.type })));
}
const multi = loadProblem(BANK.find(p => p.id === 'GM-11')!);
const solver = multi.solver!;
const cut = solver.candidates.find(c => c.specId === 'cell-corner' && c.params.cw === 10 && c.params.cd === 10)!;
const missingEdge = (s: ReturnType<typeof strokes>[number]) => s.a.y === 10 && s.b.y === 10;

test('GM-11 判分顺序包括重复投影，默认与同投影保持原有择优规则', () => {
  assert.equal(solver.status, 'multiple');
  const submission = submitPractice(multi, strokes(multi.answer));
  assert.equal(submission.answers.length, solver.candidates.length + 1);
  assert.deepEqual(submission.answers.map(r => r.graphic), [multi.answer, ...solver.candidates.map(c => c.missingView)]);
  assert.equal(submission.result.matchedAnswer, 0);
  assert.equal(submission.result.score, 100);
  assert.equal(matchedReference(submission)?.model?.specId, 'cell-cuboid');
});

test('GM-11 全部输入逐一核对，投影重合时按判分返回的下标绑定模型和图线', () => {
  const answers = [multi.answer, ...solver.candidates.map(c => c.missingView)];
  const matched = new Set<number>();
  for (const graphic of answers) {
    const input = strokes(graphic);
    const judged = judgePractice(input, answers, { targetView: multi.problem.targetView, exhaustive: solver.exhausted });
    const snapshot = submitPractice(multi, input);
    assert.equal(judged.score, 100);
    assert.deepEqual(snapshot.result, judged);
    matched.add(judged.matchedAnswer);
    const ref = matchedReference(snapshot)!;
    const model = judged.matchedAnswer === 0
      ? { specId: multi.problem.specId, params: multi.problem.params }
      : solver.candidates[judged.matchedAnswer - 1].load;
    assert.deepEqual(ref.graphic, answers[judged.matchedAnswer]);
    assert.deepEqual(ref.model, model);
    assert.equal(referenceModel(ref)?.specId ?? null, model?.specId ?? null);
  }
  assert.ok(matched.size > 1 && matched.size < answers.length);
});

test('切去 10×10 的立角后模型体积、缺边及三维端点都来自判分候选，原始作答变化不影响快照', () => {
  const input = strokes(cut.missingView).filter(s => !missingEdge(s));
  const snapshot = submitPractice(multi, input);
  const original = judgePractice(input, [multi.answer, ...solver.candidates.map(c => c.missingView)],
    { targetView: 'top', exhaustive: solver.exhausted });
  assert.deepEqual(snapshot.result, original);
  assert.equal(snapshot.result.score, 83);
  assert.equal(snapshot.result.counts.missing, 1);
  const reference = matchedReference(snapshot)!;
  assert.deepEqual(reference.graphic, cut.missingView);
  assert.notEqual(reference.graphic.strokes[0].points, cut.missingView.strokes[0].points);
  assert.notEqual(reference.model?.params, cut.load?.params);
  const model = referenceModel(reference)!;
  assert.equal(model.specId, 'cell-corner');
  assert.ok(Math.abs(volume(model.mesh) - (60 * 50 - 10 * 10) * 30) < 0.001);
  const item = snapshot.result.items.find(i => i.kind === 'missing')!;
  assert.deepEqual(linkedEdge(reference.graphic, item), [[50, 40, 30], [60, 40, 30]]);
  const end = snapshot.result.items.find(i => i.a.x === 0 && i.a.y === 0 && i.b.y === 0)!;
  assert.deepEqual(linkedEdge(reference.graphic, end), [[0, 50, 30], [50, 50, 30]]);
  input[0].a.x = 555;
  input.length = 0;
  assert.equal(snapshot.segments.length, 5);
  assert.equal(snapshot.segments[0].a.x, 0);
  const advice = JSON.parse(practiceAdvice(snapshot).text);
  assert.equal(advice.problemId, multi.problem.id);
  assert.equal(advice.matchedAnswer, original.matchedAnswer);
  assert.deepEqual(advice.model, cut.load);
  assert.deepEqual(advice.errors.map((e: { a: unknown; b: unknown }) => [e.a, e.b]), [[{x:50,y:10},{x:60,y:10}]]);
});

test('无模型、无对应边或模型投影不符时不使用题目默认模型，保留二维结果', () => {
  const snapshot = submitPractice(multi, strokes(cut.missingView).filter(s => !missingEdge(s)));
  const ref = matchedReference(snapshot)!;
  const item = snapshot.result.items.find(i => i.kind === 'missing')!;
  assert.equal(referenceModel({ ...ref, model: null }), null);
  assert.equal(referenceModel({ ...ref, model: snapshot.answers[0].model }), null);
  const graphic = { ...ref.graphic, strokes: ref.graphic.strokes.map(s => ({ ...s, source3D: undefined })) };
  assert.equal(linkedEdge(graphic, item), null);
  assert.equal(linkedEdge(ref.graphic, { ...item, kind: 'extra' }), null);
  assert.equal(linkedEdge(ref.graphic, { ...item, type: 'center' }), null);
  assert.equal(snapshot.result.counts.missing, 1);
});

test('投影相同但高度不同的模型不得关联原棱边，缺失候选数据明确要求重新提交', () => {
  const snapshot = submitPractice(multi, strokes(cut.missingView));
  const ref = matchedReference(snapshot)!;
  const otherHeight = { ...ref.model!, params: { ...ref.model!.params, H: 50 } };
  assert.equal(referenceModel({ ...ref, model: otherHeight })?.specId ?? null, null);
  const broken = { ...multi, answer: { ...multi.answer, strokes: [] } };
  assert.throws(() => submitPractice(broken, strokes(cut.missingView)), /重新提交/);
});

test('无效下标或缺失参考数据拒绝展示及 AI 纠错，未穷尽时保留判分边界', () => {
  const snapshot = submitPractice({ ...multi, solver: { ...solver, exhausted: false } }, strokes(cut.missingView));
  assert.match(snapshot.result.boundaryNote ?? '', /未穷尽/);
  assert.equal(JSON.parse(practiceAdvice(snapshot).text).scope, snapshot.result.boundaryNote);
  for (const matchedAnswer of [-1, 1.5, NaN, snapshot.answers.length]) {
    const invalid = { ...snapshot, result: { ...snapshot.result, matchedAnswer } };
    assert.equal(matchedReference(invalid), null);
    assert.throws(() => practiceAdvice(invalid), /重新提交/);
  }
  const ref = matchedReference(snapshot)!;
  const damaged = { ...ref, graphic: { ...ref.graphic, strokes: [] } };
  snapshot.answers[snapshot.result.matchedAnswer] = damaged;
  assert.equal(matchedReference(snapshot), null);
  assert.throws(() => practiceAdvice(snapshot), /重新提交/);
});

test('单解题中虚线与可见线均保留，判分和联动都使用题目给出的几何体', () => {
  const single = loadProblem(BANK.find(p => p.id === 'GM-03')!);
  assert.equal(single.solver?.status, 'unique');
  const snapshot = submitPractice(single, strokes(single.answer));
  assert.equal(snapshot.answers.length, 1);
  assert.equal(snapshot.result.score, 100);
  const reference = matchedReference(snapshot)!;
  assert.equal(referenceModel(reference)?.specId, single.problem.specId);
  assert.ok(reference.graphic.strokes.some(s => s.type === 'hidden'));
  assert.ok(reference.graphic.strokes.some(s => s.type === 'visible'));
});
