/**
 * 阶段02单元测试：引擎模块层（StorageService / AITutor / ProblemLibrary /
 * ReconstructionEngine / AnimationEngine / ExerciseEngine）。
 * 测试在 Node 环境运行（无 DOM / localStorage，使用注入后端）。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { StorageService, type StorageBackend } from '../src/engines/StorageService';
import { generateLesson, stepIndexForStroke } from '../src/engines/AITutor';
import { PROBLEMS, findProblem, filterProblems, specOf } from '../src/engines/ProblemLibrary';
import { solve, solveFromDrawing } from '../src/engines/ReconstructionEngine';
import { AnimationEngine, durationForLength } from '../src/engines/AnimationEngine';
import { ExerciseEngine } from '../src/engines/ExerciseEngine';
import { buildBundle } from '../src/engines/GeometryEngine';
import { extractView } from '../src/core/exercise';
import { MODEL_LIBRARY, defaultParams } from '../src/core/library';
import { buildDrawing } from '../src/core/drawing';
import { buildSolid } from '../src/core/solid';
import { rectProfile, notchedProfile, steppedProfile } from '../src/core/meshBuilders';
import type { SolidSpec } from '../src/core/types';

function memoryBackend(): StorageBackend & { dump(): Map<string, string> } {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
    dump: () => map,
  };
}

// ---------- StorageService ----------
test('StorageService: 设置读写与持久化（注入后端）', () => {
  const backend = memoryBackend();
  const s1 = new StorageService(backend);
  s1.updateSettings({ speed: 2, showGuides: false });
  const s2 = new StorageService(backend);
  const st = s2.getSettings();
  assert.equal(st.speed, 2);
  assert.equal(st.showGuides, false);
  assert.equal(st.showHidden, true); // 默认值
});

test('StorageService: 计分、历史与损坏数据容错', () => {
  const backend = memoryBackend();
  const s = new StorageService(backend);
  assert.deepEqual(s.getScore(), { correct: 0, total: 0 });
  s.recordAnswer({ specId: 'cylinder', specName: '圆柱', targetView: 'left', correct: true });
  s.recordAnswer({ specId: 'cylinder', specName: '圆柱', targetView: 'left', correct: false });
  assert.deepEqual(s.getScore(), { correct: 1, total: 2 });
  const h = s.getHistory();
  assert.equal(h.length, 2);
  assert.equal(h[0].correct, false);
  // 损坏 JSON → 回退默认
  backend.setItem('gm-practice-score', '{broken');
  assert.deepEqual(s.getScore(), { correct: 0, total: 0 });
  s.resetScore();
  assert.equal(s.getHistory().length, 0);
});

test('StorageService: 自检记录与清除', () => {
  const backend = memoryBackend();
  const s = new StorageService(backend);
  s.recordSelfTest(7, 7);
  const r = s.getSelfTest();
  assert.ok(r);
  assert.equal(r!.passed, 7);
  s.clearAll();
  assert.equal(s.getSelfTest(), null);
});

// ---------- AITutor ----------
const steppedSpec = MODEL_LIBRARY.find((s) => s.id === 'stepped-block')!;
const steppedBundle = buildBundle(steppedSpec, defaultParams(steppedSpec));

test('AITutor: 五步讲解由真实几何数据生成', () => {
  const lesson = generateLesson(steppedSpec, defaultParams(steppedSpec), steppedBundle.drawing);
  assert.ok(lesson.length >= 5);
  assert.match(lesson[0].body, /阶梯体/);
  // 三等关系实测数值来自 drawing.views
  const v = steppedBundle.drawing.views;
  assert.match(lesson[4].body, new RegExp(v.front.w.toFixed(1)));
  // 虚线步骤统计与 drawing 一致
  const hiddenCount = steppedBundle.drawing.strokes.filter((s) => s.type === 'hidden').length;
  if (hiddenCount > 0) assert.match(lesson[3].body, new RegExp(`共 ${hiddenCount} 笔`));
  else assert.match(lesson[3].body, /无虚线/);
});

test('AITutor: 步骤↔笔画联动映射正确', () => {
  const lesson = generateLesson(steppedSpec, defaultParams(steppedSpec), steppedBundle.drawing);
  const centerStroke = steppedBundle.drawing.strokes.find((s) => s.type === 'center') ?? null;
  const visibleStroke = steppedBundle.drawing.strokes.find((s) => s.type === 'visible') ?? null;
  const hiddenStroke = steppedBundle.drawing.strokes.find((s) => s.type === 'hidden') ?? null;
  if (centerStroke) assert.equal(stepIndexForStroke(lesson, centerStroke), 1);
  if (visibleStroke) assert.equal(stepIndexForStroke(lesson, visibleStroke), 2);
  if (hiddenStroke) assert.equal(stepIndexForStroke(lesson, hiddenStroke), 3);
  assert.equal(stepIndexForStroke(lesson, null), null);
});

// ---------- ProblemLibrary ----------
test('ProblemLibrary: 题目唯一、引用有效、可加载', () => {
  const ids = new Set(PROBLEMS.map((p) => p.id));
  assert.equal(ids.size, PROBLEMS.length);
  assert.ok(PROBLEMS.length >= 10);
  for (const p of PROBLEMS) {
    const spec = specOf(p); // 不抛异常 = 引用有效
    assert.ok(spec.params.length > 0);
    for (const v of p.givenViews) assert.ok(['front', 'top', 'left'].includes(v));
    assert.ok(p.task.length > 10);
  }
  assert.ok(findProblem('p-notched'));
  assert.equal(filterProblems('切割体', null).length, filterProblems('切割体', null).filter((p) => specOf(p).category === '切割体').length);
  assert.equal(filterProblems(null, 1).every((p) => p.difficulty === 1), true);
});

// ---------- AnimationEngine ----------
test('AnimationEngine: 时长规则与时间轴定位', () => {
  assert.equal(durationForLength(0), 0.3);
  assert.equal(durationForLength(1000), 2.4);
  const e = new AnimationEngine();
  const strokes = [
    { id: 1, type: 'center', points: [{ x: 0, y: 0 }, { x: 10, y: 0 }], closed: false, view: 'front' as const, label: 'a' },
    { id: 2, type: 'visible', points: [{ x: 0, y: 0 }, { x: 100, y: 0 }], closed: false, view: 'front' as const, label: 'b' },
  ];
  e.setTimeline(strokes as never, new Map([[1, 10], [2, 100]]));
  // durationForLength(10)=0.3+0.18=0.48；durationForLength(100)=0.3+1.8=2.1
  const d1 = durationForLength(10);
  const d2 = durationForLength(100);
  assert.ok(Math.abs(e.totalTime - (d1 + d2)) < 1e-9);
  assert.equal(e.locate(0.1).index, 0);
  assert.equal(e.locate(0.5).index, 1);
  assert.ok(Math.abs(e.locate(0.5).frac - ((0.5 - d1) / d2)) < 1e-9);
  assert.equal(e.locate(999).done, true);
});

test('AnimationEngine: 播放推进 / 单步 / 速度 / 查找', () => {
  const e = new AnimationEngine();
  const strokes = Array.from({ length: 4 }, (_, i) => ({
    id: i + 1, type: 'visible', points: [{ x: 0, y: 0 }, { x: 50, y: 0 }], closed: false, view: 'front' as const, label: `s${i}`,
  }));
  e.setTimeline(strokes as never, new Map(strokes.map((s) => [s.id, 50])));
  const per = durationForLength(50);
  e.play();
  assert.ok(e.isPlaying);
  e.tick(0.05); // 0.05 秒
  assert.ok(Math.abs(e.time - 0.05) < 1e-9);
  e.setSpeed(4);
  e.tick(0.05);
  assert.ok(Math.abs(e.time - 0.25) < 1e-9);
  e.step(); // 跳到当前笔结束
  const loc = e.locate();
  assert.ok(Math.abs(e.time - (Math.floor(0.25 / per) * per + per)) < 1e-9);
  assert.equal(loc.done, false);
  e.seek01(1);
  assert.ok(e.locate().done);
  assert.equal(e.progress01(), 1);
  assert.equal(e.indexOfStroke(3), 2);
  e.seekToIndex(1);
  assert.ok(Math.abs(e.time - per - 0.0001) < 1e-6);
  assert.ok(!e.isPlaying);
});

// ---------- ReconstructionEngine ----------
test('ReconstructionEngine: 矩形切割体两视图反求（真实参数恢复）', () => {
  const spec = MODEL_LIBRARY.find((s) => s.id === 'notched-block')!;
  const params = defaultParams(spec); // L=64 W=36 H=32 nw=18 nd=14
  const drawing = buildDrawing(buildSolid(spec.build(params)));
  const res = solve({ front: extractView(drawing, 'front'), top: extractView(drawing, 'top') });
  assert.equal(res.status, 'matched');
  const best = res.candidates[0];
  assert.equal(best.family, '矩形切割体');
  assert.equal(best.score, 1);
  assert.equal(best.params.nw, params.nw);
  assert.equal(best.params.nd, params.nd);
  assert.equal(best.params.L, params.L);
  assert.equal(best.specId, 'notched-block');
});

test('ReconstructionEngine: 三级阶梯体与直棱柱识别', () => {
  const res = solveFromDrawing(steppedBundle.drawing);
  assert.equal(res.status, 'matched');
  assert.equal(res.candidates[0].family, '三级阶梯体');
  assert.equal(res.candidates[0].score, 1);

  // 长方体（无缺口）
  const boxDrawing = buildDrawing(buildSolid([
    { op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -20, to: 20, profile: { outer: rectProfile(50, 40), holes: [] } } },
  ]));
  const resBox = solve({ front: extractView(boxDrawing, 'front'), top: extractView(boxDrawing, 'top') });
  assert.equal(resBox.status, 'matched');
  assert.equal(resBox.candidates[0].family, '直棱柱（长方体）');
});

test('ReconstructionEngine: 开槽圆柱反求与超边界如实报告', () => {
  const spec = MODEL_LIBRARY.find((s) => s.id === 'slotted-cylinder')!;
  const params = defaultParams(spec);
  const drawing = buildDrawing(buildSolid(spec.build(params)));
  const res = solve({ front: extractView(drawing, 'front'), top: extractView(drawing, 'top') });
  assert.equal(res.status, 'matched');
  assert.equal(res.candidates[0].family, '开槽圆柱（开槽体）');
  assert.equal(res.candidates[0].score, 1);
  assert.equal(res.candidates[0].params.r, params.r);

  // 球：不在受限族内 → inconclusive（不做猜测）
  const sphereSpec = MODEL_LIBRARY.find((s) => s.id === 'sphere')!;
  const sphereDrawing = buildDrawing(buildSolid(sphereSpec.build(defaultParams(sphereSpec))));
  const resSphere = solve({ front: extractView(sphereDrawing, 'front'), top: extractView(sphereDrawing, 'top') });
  assert.equal(resSphere.status, 'inconclusive');

  // 纯圆柱：回转族内可验证 → matched
  const cylSpec = MODEL_LIBRARY.find((s) => s.id === 'cylinder')!;
  const cylParams = defaultParams(cylSpec);
  const cylDrawing = buildDrawing(buildSolid(cylSpec.build(cylParams)));
  const resCyl = solve({ front: extractView(cylDrawing, 'front'), top: extractView(cylDrawing, 'top') });
  assert.equal(resCyl.status, 'matched');
  assert.equal(resCyl.candidates[0].family, '圆柱（无切割）');
  assert.equal(resCyl.candidates[0].score, 1);
  assert.equal(resCyl.candidates[0].params.r, cylParams.r);
  assert.equal(resCyl.candidates[0].params.h, cylParams.h);
});

test('ReconstructionEngine: 视图不自洽（长对正破坏）', () => {
  const drawing = buildDrawing(buildSolid([
    { op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -20, to: 20, profile: { outer: rectProfile(50, 40), holes: [] } } },
  ]));
  const front = extractView(drawing, 'front');
  const top = extractView(drawing, 'top');
  // 人为拉伸俯视图 X 向几何（连同标注盒）→ 违反长对正
  const badTop = {
    ...top,
    w: top.w * 1.2,
    strokes: top.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: p.x * 1.2, y: p.y })) })),
  };
  const res = solve({ front, top: badTop });
  assert.equal(res.status, 'inconsistent');
});

// ---------- ExerciseEngine（注入存储后端）----------
test('ExerciseEngine: 生成-判定-落盘闭环', () => {
  const backend = memoryBackend();
  const engineMod = new ExerciseEngine(new StorageService(backend));
  const ex = engineMod.generate('cylinder', 'left');
  assert.equal(ex.options.length, 4);
  assert.equal(ex.options.filter((o) => o.correct).length, 1);
  const correctKey = ex.options.find((o) => o.correct)!.key;
  const outcome = engineMod.answer(ex, correctKey);
  assert.equal(outcome.correct, true);
  assert.deepEqual(engineMod.score(), { correct: 1, total: 1 });
  const wrongOutcome = engineMod.answer(engineMod.generate('cylinder', 'left'), 'no-such-key');
  assert.equal(wrongOutcome.correct, false);
  assert.deepEqual(engineMod.score(), { correct: 1, total: 2 });
});

// ---------- 引擎一致性 ----------
test('GeometryEngine.buildBundle 与手绘管线一致（统一数据源）', () => {
  const spec: SolidSpec = MODEL_LIBRARY.find((s) => s.id === 'notched-block')!;
  const bundle = buildBundle(spec, { L: 50, W: 30, H: 24, nw: 12, nd: 10 });
  const manual = buildDrawing(buildSolid([
    { op: 'add', primitive: { kind: 'extrude', axis: 'y', from: -15, to: 15, profile: { outer: notchedProfile(50, 24, 12, 10), holes: [] } } },
  ]));
  assert.equal(bundle.drawing.strokes.length, manual.strokes.length);
  assert.equal(bundle.drawing.width, manual.width);
  void rectProfile;
  void steppedProfile;
});
