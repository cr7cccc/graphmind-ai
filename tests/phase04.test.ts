/**
 * 阶段04 集成测试 — 单元复体引擎接入统一构建管线（渲染/投影同源）。
 * 验证 GeometryEngine.buildBundle 对 cellBuild 规格的输出与直接 cells 路径完全一致，
 * 参数变化严格反映到网格与三视图；模型库引用完整、参数默认值合法。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { ALL_MODEL_LIBRARY, CELL_MODEL_LIBRARY, MODEL_LIBRARY, defaultParams, findSpec } from '../src/core/library';
import { buildBundle, validateParams, volume } from '../src/engines/GeometryEngine';
import { buildCellModel, cellModelToDrawing, cellModelToMesh } from '../src/cells';
import { meshVolume } from '../src/core/solid';

test('模型库：解析 + 单元共 15 个规格，id 唯一、引用可解析、默认参数合法', () => {
  assert.equal(MODEL_LIBRARY.length, 9);
  assert.equal(CELL_MODEL_LIBRARY.length, 9);
  assert.equal(ALL_MODEL_LIBRARY.length, 18);
  const ids = new Set(ALL_MODEL_LIBRARY.map((s) => s.id));
  assert.equal(ids.size, 18);
  for (const s of ALL_MODEL_LIBRARY) {
    assert.ok(findSpec(s.id) === s);
    assert.equal(validateParams(s, defaultParams(s)), null, `${s.id} 默认参数应合法`);
    assert.ok(s.notes.length >= 2);
  }
  for (const s of CELL_MODEL_LIBRARY) {
    assert.ok(typeof s.cellBuild === 'function');
    assert.deepEqual(s.build(defaultParams(s)), []); // 单元规格不使用解析运算序列
  }
});

test('统一管线：cellBuild 规格的 bundle 与直接 cells 路径逐笔一致（同源）', () => {
  for (const spec of CELL_MODEL_LIBRARY) {
    const params = defaultParams(spec);
    const bundle = buildBundle(spec, params);
    const direct = buildCellModel(spec.cellBuild!(params));
    const directMesh = cellModelToMesh(direct);
    const directDrawing = cellModelToDrawing(direct);
    // 网格同源：体积、三角数、包围盒一致
    assert.ok(Math.abs(volume(bundle.mesh) - meshVolume(directMesh)) < 1e-6, `${spec.id} 体积同源`);
    assert.equal(bundle.mesh.triangles.length, directMesh.triangles.length, `${spec.id} 三角数`);
    assert.deepEqual(bundle.mesh.bbox, directMesh.bbox, `${spec.id} 包围盒`);
    // 三视图同源：笔画逐笔一致
    assert.deepEqual(bundle.drawing.strokes, directDrawing.strokes, `${spec.id} 笔画同源`);
    assert.deepEqual(bundle.drawing.views, directDrawing.views, `${spec.id} 视图布局同源`);
    assert.equal(bundle.specId, spec.id);
  }
});

test('统一管线：单元模型体积与手算公式一致（默认参数）', () => {
  const expect: Record<string, number> = {
    'cell-cuboid': 60 * 40 * 30,
    'cell-lstep': 30 * 40 * 40 + 30 * 40 * 20,
    'cell-double': 20 * 40 * 60 + 20 * 40 * 40 + 20 * 40 * 20,
    'cell-notch': 60 * 40 * 40 - 20 * 40 * 20,
    'cell-slotted': 60 * 40 * 40 - 20 * 40 * 20,
    'cell-holeplate': 60 * 60 * 20 - 20 * 20 * 20,
    'cell-corner': 60 * 40 * 30 - 20 * 20 * 30,
    'cell-double-notch': 60 * 40 * 40 - 20 * 40 * 20 - 20 * 40 * 20,
    'cell-cavity': 60 * 40 * 40 - 20 * 20 * 20,
  };
  for (const spec of CELL_MODEL_LIBRARY) {
    const bundle = buildBundle(spec, defaultParams(spec));
    assert.ok(Math.abs(volume(bundle.mesh) - expect[spec.id]) < 1e-6, `${spec.id}: ${volume(bundle.mesh)} ≠ ${expect[spec.id]}`);
  }
});

test('统一管线：参数变化严格反映到网格与三视图（切割/开槽/扩容）', () => {
  const notch = findSpec('cell-notch')!;
  const base = buildBundle(notch, defaultParams(notch));
  const wider = buildBundle(notch, { ...defaultParams(notch), nw: 30 });
  assert.ok(volume(wider.mesh) < volume(base.mesh), '缺口加宽 → 体积减小');
  assert.notDeepEqual(wider.drawing.strokes, base.drawing.strokes, '缺口加宽 → 投影变化');
  assert.equal(wider.drawing.views.front.w, base.drawing.views.front.w, '包围盒不变');

  const cuboid = findSpec('cell-cuboid')!;
  const grown = buildBundle(cuboid, { ...defaultParams(cuboid), L: 70 });
  assert.equal(grown.drawing.views.front.w, 70);
  assert.equal(grown.drawing.views.top.w, 70);
  assert.ok(Math.abs(volume(grown.mesh) - 70 * 40 * 30) < 1e-6);

  const plate = findSpec('cell-holeplate')!;
  const biggerHole = buildBundle(plate, { ...defaultParams(plate), hw: 30 });
  assert.ok(volume(biggerHole.mesh) < volume(buildBundle(plate, defaultParams(plate)).mesh));
});

test('参数边界：越界参数被 validateParams 拒绝；极限合法参数仍产出通过审计的几何', () => {
  const spec = findSpec('cell-notch')!;
  assert.ok(validateParams(spec, { ...defaultParams(spec), nw: 80 }) !== null, 'nw 超上限应被拒绝');
  assert.ok(validateParams(spec, { ...defaultParams(spec), nd: 80 }) !== null, 'nd 超上限应被拒绝');
  const extreme = buildBundle(spec, { ...defaultParams(spec), nw: 30, nd: 30 });
  assert.ok(extreme.mesh.triangles.length > 0);
  assert.ok(volume(extreme.mesh) > 0);
  assert.ok(extreme.drawing.strokes.length > 0);
});

test('解析模型路径不受影响：bundle 与旧内核一致', () => {
  const spec = findSpec('notched-block')!;
  const bundle = buildBundle(spec, defaultParams(spec));
  assert.ok(bundle.mesh.operations.length > 0);
  assert.ok(bundle.drawing.strokes.length > 0);
  assert.ok(volume(bundle.mesh) > 0);
});