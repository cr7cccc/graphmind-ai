/**
 * 阶段08 测试 — 题库逐题验证（几何/答案/动画/交互数据真实可复现）。
 * 每题：模型审计通过、答案=标准投影、动画末帧=答案、步骤覆盖无遗漏、
 * 典型错误与答案不同、自测恰一正确、难度分层 4/5/5、无曲面题型、几何互不重复。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { BANK, filterBank, loadProblem, randomBank } from '../src/engines/ProblemBank';
import { buildCellModel } from '../src/cells';
import { ALL_MODEL_LIBRARY } from '../src/core/library';
import { geoSignature } from '../src/engines/ThirdViewSolver';
import { extractView } from '../src/core/exercise';
import { StorageService, type StorageBackend } from '../src/engines/StorageService';

function memoryBackend(): StorageBackend {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

test('题库规模与分层：14 题（基础4/进阶5/挑战5），编号唯一，且含“补画主视图”训练', () => {
  assert.equal(BANK.length, 14);
  assert.equal(BANK.filter((p) => p.tier === '基础').length, 4);
  assert.equal(BANK.filter((p) => p.tier === '进阶').length, 5);
  assert.equal(BANK.filter((p) => p.tier === '挑战').length, 5);
  assert.equal(new Set(BANK.map((p) => p.id)).size, 14);
  assert.equal(new Set(BANK.map((p) => p.name)).size, 14);
  // 复审项：原 12 题无一是“补画主视图”，现至少 2 题
  assert.ok(BANK.filter((p) => p.targetView === 'front').length >= 2, '必须有补画主视图的题');
});

test('题型边界：全部为轴对齐单元规格，不含曲面/斜面/圆柱', () => {
  for (const p of BANK) {
    const spec = ALL_MODEL_LIBRARY.find((s) => s.id === p.specId)!;
    assert.ok(spec.cellBuild, `${p.id} 必须使用单元复体引擎`);
    assert.ok(!['cylinder', 'cone', 'sphere', 'hex-prism', 'slotted-cylinder', 'hole-plate'].includes(p.specId), `${p.id} 不得为曲面题型`);
  }
});

test('几何互不重复：所有题目的标准模型签名两两不同（禁止改名换色充数）', () => {
  const sigs = BANK.map((p) => {
    const loaded = loadProblem(p);
    return geoSignature(loaded.answer) + '@' + p.specId + '@' + JSON.stringify(p.params);
  });
  assert.equal(new Set(sigs).size, 14);
  // 同规格不同参数也须几何不同
  const geoOnly = BANK.map((p) => {
    const d = loadProblem(p).drawing;
    return (['front', 'top', 'left'] as const).map((v) => geoSignature(extractView(d, v))).join('|');
  });
  assert.equal(new Set(geoOnly).size, 14);
});

test('逐题验证：模型审计、答案=标准投影、动画末帧=答案、步骤覆盖、自测恰一正确', () => {
  for (const p of BANK) {
    const loaded = loadProblem(p);
    const spec = ALL_MODEL_LIBRARY.find((s) => s.id === p.specId)!;
    const model = buildCellModel(spec.cellBuild!(p.params));
    assert.equal(model.report.ok, true, `${p.id} 几何审计`);
    // 答案 = 标准投影
    assert.deepEqual(loaded.answer, extractView(loaded.drawing, p.targetView), `${p.id} 答案`);
    assert.deepEqual(loaded.plan.finalStrokes, loaded.drawing.strokes.filter((s) => s.view === p.targetView), `${p.id} 末帧=标准笔画`);
    const ids = loaded.plan.steps.filter((s) => s.objectType === 'stroke').map((s) => s.strokeId);
    assert.deepEqual([...ids].sort((a, b) => a! - b!), loaded.plan.finalStrokes.map((s) => s.id).sort((a, b) => a - b), `${p.id} 步骤覆盖`);
    assert.ok(loaded.plan.steps.length >= 5, `${p.id} 步骤数`);
    assert.ok(loaded.plan.steps.every((s) => s.explanation.length > 20), `${p.id} 解释`);
    // 自测恰一正确
    assert.equal(loaded.quiz.filter((q) => q.correct).length, 1, `${p.id} 自测`);
    assert.equal(loaded.quiz.length, 4);
    // 典型错误与答案不同
    for (const e of loaded.errors) {
      assert.notEqual(geoSignature(e.graphic), geoSignature(loaded.answer), `${p.id} 错误 ${e.id} 须不同于答案`);
    }
    // 字段完整
    assert.ok(p.knowledge.length >= 2 && p.solution.length > 20 && p.dims.length > 5);
    assert.ok(p.knownViews.length >= 1 && p.targetView);
  }
});

test('挑战案例：GM-11 多解（multiple）、GM-12 信息不足（insufficient）', () => {
  const multi = loadProblem(BANK.find((p) => p.id === 'GM-11')!);
  assert.equal(multi.solver?.status, 'multiple');
  assert.ok((multi.solver?.candidates.length ?? 0) >= 2);
  assert.ok(multi.solver!.candidates.every((c) => !c.family.includes('圆柱')));
  const insuff = loadProblem(BANK.find((p) => p.id === 'GM-12')!);
  assert.equal(insuff.solver?.status, 'insufficient');
  assert.equal(insuff.solver?.candidates.length, 0);
});

test('其余挑战/进阶题求解器判定唯一（答案一致性交叉验证）', () => {
  for (const id of ['GM-05', 'GM-06', 'GM-07', 'GM-08', 'GM-09', 'GM-10', 'GM-13', 'GM-14']) {
    const loaded = loadProblem(BANK.find((p) => p.id === id)!);
    assert.equal(loaded.solver?.status, 'unique', `${id} 应唯一`);
    const cand = loaded.solver!.candidates[0];
    assert.equal(geoSignature(cand.missingView), geoSignature(loaded.answer), `${id} 求解缺失视图=标准答案`);
  }
});

test('分类/搜索/难度筛选/随机练习', () => {
  assert.equal(filterBank({ tier: '基础' }).length, 4);
  assert.equal(filterBank({ tier: '挑战' }).length, 5);
  assert.ok(filterBank({ query: '隐藏线' }).length >= 3);
  assert.ok(filterBank({ query: 'GM-10' }).length === 1);
  assert.equal(filterBank({ query: '不存在的关键词xyz' }).length, 0);
  assert.ok(filterBank({ tier: '进阶', query: '槽' }).length >= 1);
  for (let i = 0; i < 20; i++) {
    const r = randomBank('GM-01');
    assert.ok(BANK.includes(r));
    assert.notEqual(r.id, 'GM-01');
  }
});

test('学习进度：seen/solved 持久化且可复现', () => {
  const s = new StorageService(memoryBackend());
  assert.deepEqual(s.getBankProgress(), {});
  s.markBankSeen('GM-01');
  s.markBankSolved('GM-02');
  const p = s.getBankProgress();
  assert.equal(p['GM-01'].seen, true);
  assert.equal(p['GM-01'].solved, false);
  assert.equal(p['GM-02'].solved, true);
  const s2 = new StorageService(memoryBackend());
  assert.deepEqual(s2.getBankProgress(), {});
});
