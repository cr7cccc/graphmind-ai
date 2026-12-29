import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANK, filterBank, prepareProblem, pickBankProblem } from '../src/engines/ProblemBank';
import { compareViews } from '../src/engines/compareViews';
import { StorageService } from '../src/engines/StorageService';
import { runSolver, SOLVER_CANCELLED } from '../src/app/solverRunner';

const cases = BANK.map(prepareProblem);

test('选项按显示次序编号，标准答案不会固定在一个字母或位置', () => {
  const keys = cases.map(c => c.quiz.find(o => o.correct)?.key);
  assert.deepEqual([...new Set(keys)].sort(), ['A', 'B', 'C', 'D'], keys.join(' '));
  for (const { quiz, problem } of cases) assert.equal(quiz.map(o => o.key).join(''), 'ABCD', problem.id);
});

test('每个选项都能看见轮廓，缺边题只少一条边，干扰线不会超出图框', () => {
  const violations: string[] = [];
  for (const { problem, answer, quiz, errors } of cases) {
    for (const { key, graphic: g } of quiz) {
      if (!g.strokes.some(s => s.type === 'visible' && s.points.length > 1)) violations.push(problem.id + key + ' 无可见线');
      if (g.strokes.some(s => s.points.some(p => !(p.x >= 0 && p.x <= g.w && p.y >= 0 && p.y <= g.h)))) {
        violations.push(problem.id + key + ' 越界');
      }
    }
    for (const omission of errors.filter(e => e.id === 'e6' || e.id.startsWith('e8'))) {
      const diff = compareViews(answer, omission.graphic).filter(s => s.kind !== 'shared');
      if (diff.length !== 1) violations.push(problem.id + ' 实际遗漏 ' + diff.length + ' 段');
    }
  }
  assert.deepEqual(violations, []);
});

test('自测四张图投影逐段互异，正确项保留原始投影与线型', () => {
  for (const { problem, answer, quiz } of cases) {
    assert.deepEqual(quiz.filter(o => o.correct).map(o => o.graphic), [answer]);
    for (const [i, a] of quiz.entries()) for (const b of quiz.slice(i + 1)) {
      assert.ok(compareViews(a.graphic, b.graphic).some(s => s.kind !== 'shared'), problem.id + a.key + b.key);
    }
  }
});

test('镜像和变尺寸的干扰线不携带已失效的三维联动坐标', () => {
  for (const { problem, errors } of cases) {
    for (const e of errors.filter(e => ['e3', 'e4', 'e5'].includes(e.id))) {
      assert.ok(e.graphic.strokes.every(s => s.source3D === undefined), problem.id + ' ' + e.id);
    }
  }
});

test('题面及遮挡讲解与投影核对，包含重合线、偏心孔和内腔尺寸', () => {
  const find = (id: string) => cases.find(c => c.problem.id === id)!;
  const corner = find('GM-04');
  assert.deepEqual(corner.answer.strokes.filter(s => s.type === 'hidden').map(s => s.points.map(q => q.x)), [[20, 20]]);
  assert.match(corner.problem.solution, /竖直虚线/);
  for (const id of ['GM-07', 'GM-09']) {
    const { answer, problem } = find(id);
    const edges = answer.strokes.filter(s => !s.closed);
    assert.equal(edges.length, 1);
    assert.equal(edges[0].type, 'visible');
    assert.deepEqual(edges[0].points.map(q => problem.params.H - q.y), [problem.params.nd2, problem.params.nd2]);
    assert.match(problem.solution, /水平实线/);
  }
  const plate = find('GM-13');
  assert.ok(plate.answer.strokes.some(s => s.type === 'center' && s.points.every(q => q.x === 30)));
  assert.doesNotMatch(plate.problem.dims + plate.problem.solution, /中心方孔|前后方向贯通/);
  const cavity = find('GM-14');
  const xs = cavity.answer.strokes.find(s => s.type === 'hidden')!.points.map(q => q.x);
  assert.equal(cavity.problem.params.cw, Math.max(...xs) - Math.min(...xs));
  assert.match(cavity.problem.dims, /20×20×20/);
});

test('题库支持简写题号和尺寸，难度仍与检索交叉生效', () => {
  assert.deepEqual(filterBank({ query: ' gm03 ' }).map(p => p.id), ['GM-03']);
  assert.ok(filterBank({ query: '60 x 40 × 40' }).some(p => p.id === 'GM-03'));
  assert.deepEqual(filterBank({ query: 'GM03', tier: '挑战' }), []);
  assert.equal(pickBankProblem([], 'GM-01'), null);
  assert.equal(pickBankProblem(BANK.slice(0, 1), 'GM-01'), BANK[0]);
  assert.equal(pickBankProblem(BANK.slice(0, 2), 'GM-01'), BANK[1]);
});

function local() {
  const rows = new Map<string, string>();
  const backend = {
    getItem: (k: string) => rows.get(k) ?? null,
    setItem: (k: string, v: string) => { rows.set(k, v); },
    removeItem: (k: string) => { rows.delete(k); },
  };
  return { rows, backend, service: new StorageService(backend) };
}

test('异常分数、设置和记录逐项容错，保留同一列表里的健康旧记录', () => {
  const { rows, service } = local();
  for (const bad of [null, { correct: 4, total: 2 }, { correct: 0.5, total: 1 }]) {
    rows.set('gm-practice-score', JSON.stringify(bad));
    assert.deepEqual(service.getScore(), { correct: 0, total: 0 });
  }
  const legacy = { specId: 'cell-cuboid', specName: '长方体', targetView: 'left', correct: true, at: 1 };
  rows.set('gm-history', JSON.stringify([null, { ...legacy, specName: {} }, legacy, { ...legacy, correct: 'false' }]));
  assert.deepEqual(service.getHistory(), [legacy]);
  const ok = { seen: true, solved: false, at: 1 };
  rows.set('gm-bank-progress', JSON.stringify({ a: ok, b: null, c: { ...ok, solved: 'no' } }));
  assert.deepEqual(service.getBankProgress(), { a: ok });
  rows.set('gm-quiz-misses', '[null,{}]');
  assert.deepEqual(service.getQuizMisses(), []);
  rows.set('gm-settings', '{"showHidden":false,"theme":{},"speed":-20,"showCenter":"no"}');
  const settings = service.getSettings();
  assert.equal(settings.showHidden, false);
  assert.equal(settings.showCenter, true);
  assert.equal(settings.theme, 'auto');
  assert.equal(settings.speed, 1);
  rows.set('gm-selftest', '{"at":2,"passed":{},"count":10}');
  assert.equal(service.getSelfTest(), null);
});

test('删除失败不能报告成功，重试可清除学习记录且不碰其他键', () => {
  const { rows, service, backend } = local();
  service.markBankSolved('GM-01');
  rows.set('unrelated', 'keep');
  const before = new Map(rows);
  const remove = backend.removeItem;
  backend.removeItem = k => { if (k === 'gm-bank-progress') throw new Error('blocked'); remove(k); };
  assert.equal(service.clearAll(), false);
  assert.deepEqual(rows, before);
  assert.ok(service.getBankProgress()['GM-01'].solved);
  backend.removeItem = remove;
  assert.equal(service.clearAll(), true);
  assert.deepEqual(service.getBankProgress(), {});
  assert.equal(rows.get('unrelated'), 'keep');
});

test('自测写入失败时恢复原计分、历史、错因和题库进度', () => {
  const { rows, backend, service } = local();
  const answer = { problemId: 'GM-01', specId: 'cell-cuboid', specName: '长方体', targetView: 'left', correct: false };
  service.markBankSeen(answer.problemId);
  const before = new Map(rows);
  const set = backend.setItem;
  backend.setItem = (k, v) => { if (k === 'gm-quiz-misses') throw new Error('quota'); set(k, v); };
  assert.equal(service.recordBankAnswer(answer, { problemName: '长方体', chosenLabel: '缺线', correctLabel: '标准投影' }), false);
  assert.deepEqual(rows, before);
  backend.setItem = set;
  assert.equal(service.recordBankAnswer({ ...answer, correct: true }), true);
  assert.deepEqual(service.getScore(), { total: 1, correct: 1 });
  assert.equal(service.getHistory().length, 1);
  assert.equal(service.getBankProgress()['GM-01'].solved, true);
});

test('最后一个任务取消即停止旧 Worker，过期消息不能影响新题或并行任务', async () => {
  const instances: Stub[] = [];
  class Stub {
    stopped = false;
    id = 0;
    onerror?: () => void;
    onmessage?: (e: unknown) => void;
    constructor() { instances.push(this); }
    postMessage({ id }: { id: number }) { this.id = id; }
    terminate() { this.stopped = true; }
  }
  const original = globalThis.Worker;
  globalThis.Worker = Stub as unknown as typeof Worker;
  try {
    const start = () => runSolver({ combo: 'front-top', views: {} }, () => {});
    const a = start(), b = start();
    a.cancel();
    assert.equal(await a.promise, SOLVER_CANCELLED);
    assert.equal(instances[0].stopped, false);
    b.cancel();
    assert.equal(await b.promise, SOLVER_CANCELLED);
    assert.ok(instances[0].stopped);
    const c = start();
    assert.equal(instances.length, 2);
    instances[0].onerror?.();
    assert.equal(instances[1].stopped, false);
    instances[1].onmessage?.({ data: { id: instances[1].id, done: true, res: { status: 'insufficient' } } });
    assert.deepEqual(await c.promise, { status: 'insufficient' });
    const d = start();
    d.cancel();
    assert.ok(instances[1].stopped);
  } finally { globalThis.Worker = original; }
});
