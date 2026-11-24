/**
 * 阶段03 独立验证测试 — 单元复体几何引擎（src/cells）
 *
 * 独立性声明：
 * 本文件的**全部期望值均为手算**（由模型定义中的已知尺寸直接推导，
 * 不调用被测引擎的任何计算函数生成）：
 *   - 顶点坐标：按模型定义手工列举；
 *   - 面结构：按“每个法向方向上的平面/四边形数”手工枚举；
 *   - 体积/面积：按几何公式手算（与引擎的两条内部路径均无关）；
 *   - V/E/F/χ/亏格：按多面体组合公式手算；
 *   - 投影期望：按第一角投影的坐标映射手算（视图局部坐标）。
 * 引擎输出只用于与这些期望值比较。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import {
  buildCellModel,
  carveBox,
  cellCount,
  cellModelToDrawing,
  cellModelToMesh,
  createSolid,
  dimsMm,
  fillBox,
  modelCuboid,
  modelDoubleStep,
  modelHolePlate,
  modelLStep,
  modelNotch,
  modelSlotted,
  normalizeToMaxDim,
  solidComponentCount,
  withTransform,
} from '../src/cells';
import type { CellModelResult, CellSolid } from '../src/cells';
import { meshVolume } from '../src/core/solid';
import type { SolidMesh } from '../src/core/solid';
import type { Drawing2D, LineType, ViewId } from '../src/core/types';

const EPS = 1e-9;
const CS = 10;

// ---------- 手算期望表 ----------

interface FaceSig {
  /** 法向标签 → 每面 "plan/quadCount" 排序列表 */
  [tag: string]: string[];
}

interface Expect {
  name: string;
  cells: number;
  volume: number;
  area: number;
  V: number;
  E: number;
  F: number;
  holes: number;
  chi: number;
  genus: number;
  faceSig: FaceSig;
  verts: string[]; // 手算世界坐标 "x,y,z"
  make: () => CellSolid;
}

/** 六个模型的手算期望（体积/面积均按 mm² 与 mm³，单元边长 10 mm） */
const EXPECT: Record<string, Expect> = {
  cuboid: {
    name: '长方体',
    cells: 72,
    volume: 60 * 40 * 30, // 72000
    area: 2 * (60 * 40 + 60 * 30 + 40 * 30), // 10800
    V: 8, E: 12, F: 6, holes: 0, chi: 2, genus: 0,
    faceSig: { '+x': ['6/12'], '-x': ['0/12'], '+y': ['4/18'], '-y': ['0/18'], '+z': ['3/24'], '-z': ['0/24'] },
    verts: [
      '0,0,0', '60,0,0', '0,40,0', '60,40,0',
      '0,0,30', '60,0,30', '0,40,30', '60,40,30',
    ],
    make: modelCuboid,
  },
  lstep: {
    name: 'L形阶梯体',
    cells: 48 + 24, // 72
    volume: 30 * 40 * 40 + 30 * 40 * 20, // 72000
    area: 24 * 100 + 12 * 100 + 12 * 100 + 18 * 100 * 2 + 16 * 100 + 8 * 100 + 8 * 100, // 11600
    V: 12, E: 18, F: 8, holes: 0, chi: 2, genus: 0,
    faceSig: { '+x': ['3/8', '6/8'], '-x': ['0/16'], '+y': ['4/18'], '-y': ['0/18'], '+z': ['2/12', '4/12'], '-z': ['0/24'] },
    verts: [
      '0,0,0', '0,0,40', '30,0,40', '30,0,20', '60,0,20', '60,0,0',
      '0,40,0', '0,40,40', '30,40,40', '30,40,20', '60,40,20', '60,40,0',
    ],
    make: modelLStep,
  },
  double: {
    name: '双阶梯体',
    cells: 48 + 32 + 16, // 96
    volume: 20 * 40 * 60 + 20 * 40 * 40 + 20 * 40 * 20, // 96000
    area: 24 * 100 + 8 * 100 * 3 + 24 * 100 * 2 + 24 * 100 + 8 * 100 + 8 * 100 * 2, // 14400
    V: 16, E: 24, F: 10, holes: 0, chi: 2, genus: 0,
    faceSig: { '+x': ['2/8', '4/8', '6/8'], '-x': ['0/24'], '+y': ['4/24'], '-y': ['0/24'], '+z': ['2/8', '4/8', '6/8'], '-z': ['0/24'] },
    verts: [
      '0,0,0', '0,0,60', '20,0,60', '20,0,40', '40,0,40', '40,0,20', '60,0,20', '60,0,0',
      '0,40,0', '0,40,60', '20,40,60', '20,40,40', '40,40,40', '40,40,20', '60,40,20', '60,40,0',
    ],
    make: modelDoubleStep,
  },
  notch: {
    name: '矩形缺口体',
    cells: 96 - 16, // 80
    volume: 60 * 40 * 40 - 20 * 40 * 20, // 80000
    area: (24 + 16 + 8 + 20 * 2 + 16 + 8 + 8) * 100, // 12000
    V: 12, E: 18, F: 8, holes: 0, chi: 2, genus: 0,
    faceSig: { '+x': ['4/8', '6/8'], '-x': ['0/16'], '+y': ['4/20'], '-y': ['0/20'], '+z': ['2/8', '4/16'], '-z': ['0/24'] },
    verts: [
      '0,0,0', '0,0,40', '40,0,40', '40,0,20', '60,0,20', '60,0,0',
      '0,40,0', '0,40,40', '40,40,40', '40,40,20', '60,40,20', '60,40,0',
    ],
    make: modelNotch,
  },
  slotted: {
    name: '开槽体',
    cells: 96 - 16, // 80
    volume: 60 * 40 * 40 - 20 * 40 * 20, // 80000
    area: (24 + 16 + 8 + 20 * 2 + 16 + 16 + 16) * 100, // 13600
    V: 16, E: 24, F: 10, holes: 0, chi: 2, genus: 0,
    faceSig: { '+x': ['2/8', '6/16'], '-x': ['0/16', '4/8'], '+y': ['4/20'], '-y': ['0/20'], '+z': ['2/8', '4/8', '4/8'], '-z': ['0/24'] },
    verts: [
      '0,0,0', '0,0,40', '20,0,40', '20,0,20', '40,0,20', '40,0,40', '60,0,40', '60,0,0',
      '0,40,0', '0,40,40', '20,40,40', '20,40,20', '40,40,20', '40,40,40', '60,40,40', '60,40,0',
    ],
    make: modelSlotted,
  },
  holePlate: {
    name: '带方孔底板',
    cells: 72 - 8, // 64
    volume: 60 * 60 * 20 - 20 * 20 * 20, // 64000
    area: ((36 - 4) * 2 + 6 * 2 * 4 + 2 * 2 * 4) * 100, // 12800
    V: 16, E: 24, F: 10, holes: 2, chi: 0, genus: 1,
    faceSig: {
      '+x': ['2/4', '6/12'], '-x': ['0/12', '4/4'],
      '+y': ['2/4', '6/12'], '-y': ['0/12', '4/4'],
      '+z': ['2/32'], '-z': ['0/32'],
    },
    verts: [
      '0,0,0', '60,0,0', '60,60,0', '0,60,0',
      '20,20,0', '40,20,0', '40,40,0', '20,40,0',
      '0,0,20', '60,0,20', '60,60,20', '0,60,20',
      '20,20,20', '40,20,20', '40,40,20', '20,40,20',
    ],
    make: modelHolePlate,
  },
};

function normalTag(n: [number, number, number]): string {
  if (n[0] !== 0) return `${n[0] > 0 ? '+' : '-'}x`;
  if (n[1] !== 0) return `${n[1] > 0 ? '+' : '-'}y`;
  return `${n[2] > 0 ? '+' : '-'}z`;
}

function actualFaceSig(model: CellModelResult): FaceSig {
  const sig: FaceSig = {};
  for (const f of model.faces) {
    const tag = normalTag(f.normal as [number, number, number]);
    (sig[tag] ??= []).push(`${f.plane}/${f.quadCount}`);
  }
  for (const k of Object.keys(sig)) sig[k].sort();
  return sig;
}

function sortedVerts(model: CellModelResult): string[] {
  return model.vertices
    .map((v) => v.p.map((x) => String(x)).join(','))
    .sort();
}

function close(a: number, b: number, eps = EPS): boolean {
  return Math.abs(a - b) <= eps * Math.max(1, Math.abs(a), Math.abs(b));
}

/** 视图局部坐标点（减去视图布局偏移） */
function localPoints(drawing: Drawing2D, view: ViewId, type: LineType): { x: number; y: number }[] {
  const off = drawing.views[view];
  return drawing.strokes
    .filter((s) => s.view === view && s.type === type)
    .flatMap((s) => s.points.map((p) => ({ x: p.x - off.x, y: p.y - off.y })));
}

function hasLocalPoint(pts: { x: number; y: number }[], x: number, y: number, tol = 0.01): boolean {
  return pts.some((p) => Math.abs(p.x - x) <= tol && Math.abs(p.y - y) <= tol);
}

// ---------- 1. 六个模型的核心拓扑与几何（手算期望） ----------

for (const [key, exp] of Object.entries(EXPECT)) {
  test(`单元复体/${key}（${exp.name}）：V/E/F/χ/亏格/体积/面积/面结构/顶点坐标 全部与手算一致`, () => {
    const model = buildCellModel(exp.make());
    const r = model.report;

    // 单元计数与包围尺寸（包围尺寸 = 手算顶点坐标各轴最大值）
    assert.equal(cellCount(model.solid), exp.cells);
    assert.deepEqual(dimsMm(model.solid), expectedDims(exp));
    // 体积三路径：手算公式 / 单元计数 / 边界散度 / 三角网格
    assert.ok(close(r.volumeCellsMm3, exp.volume), `单元体积 ${r.volumeCellsMm3} ≠ 手算 ${exp.volume}`);
    assert.ok(close(r.volumeBoundaryMm3, exp.volume), `边界体积 ${r.volumeBoundaryMm3} ≠ 手算 ${exp.volume}`);
    const mesh: SolidMesh = cellModelToMesh(model);
    assert.ok(close(meshVolume(mesh), exp.volume, 1e-6), `网格体积 ≠ 手算 ${exp.volume}`);
    // 面积：手算 / 四边形计数 / 环 shoelace
    assert.ok(close(r.areaFromQuadsMm2, exp.area), `四边形面积 ${r.areaFromQuadsMm2} ≠ 手算 ${exp.area}`);
    assert.ok(close(r.areaFromLoopsMm2, exp.area), `环面积 ${r.areaFromLoopsMm2} ≠ 手算 ${exp.area}`);
    assert.ok(close(dirichletArea(model), exp.area, 1e-9), 'Dirichlet 面积一致性');
    // 拓扑计数
    assert.equal(r.vertexCount, exp.V, 'V');
    assert.equal(r.edgeCount, exp.E, 'E');
    assert.equal(r.faceCount, exp.F, 'F');
    assert.equal(r.holeCount, exp.holes, '孔环数');
    assert.equal(r.eulerCharacteristic, exp.chi, 'χ = V−E+F−h');
    assert.equal(r.genus, exp.genus, '亏格');
    assert.equal(r.surfaceComponents, 1);
    assert.equal(r.solidComponents, 1);
    assert.equal(r.closedManifold, true);
    assert.equal(r.consistentlyOriented, true);
    assert.deepEqual(r.issues, []);
    assert.equal(r.ok, true);

    // 每条棱边恰两个面、方向相反；长度为正
    for (const e of model.edges) {
      assert.equal(e.uses.length, 2, `棱边 ${e.id} 使用数`);
      assert.notEqual(e.uses[0].forward, e.uses[1].forward, `棱边 ${e.id} 定向`);
      assert.ok(e.lengthMm > 0);
    }
    // 面结构（法向/平面/四边形数）与手算完全一致
    assert.deepEqual(actualFaceSig(model), exp.faceSig);
    // 顶点坐标集合与手算完全一致
    assert.deepEqual(sortedVerts(model), [...exp.verts].sort());
    // 面法向必须为轴向单位向量；环方向与法向右手系一致（外环逆时针）
    for (const f of model.faces) {
      const n = f.normal as [number, number, number];
      assert.equal(Math.abs(n[0]) + Math.abs(n[1]) + Math.abs(n[2]), 1);
      assert.ok(f.areaMm2 > 0);
      assert.equal(f.loops.filter((l) => l.kind === 'outer').length, 1);
    }
  });
}

/** 期望模型的包围尺寸（由手算顶点集合各轴最大值推导） */
function expectedDims(exp: Expect): [number, number, number] {
  const dims: [number, number, number] = [0, 0, 0];
  for (const k of exp.verts) {
    const g = k.split(',').map(Number);
    for (let a = 0; a < 3; a++) dims[a] = Math.max(dims[a], g[a]);
  }
  return dims;
}

/** 独立面积校验：面环按平面基投影后 shoelace 求和（外环正、孔环负） */
function dirichletArea(model: CellModelResult): number {
  let area = 0;
  for (const f of model.faces) {
    for (const loop of f.loops) {
      const pts = loop.vertices.map((id) => {
        const g = model.vertices[id].grid;
        if (f.axis === 0) return f.sign > 0 ? [g[1], g[2]] : [g[2], g[1]];
        if (f.axis === 1) return f.sign > 0 ? [g[2], g[0]] : [g[0], g[2]];
        return f.sign > 0 ? [g[0], g[1]] : [g[1], g[0]];
      });
      let s = 0;
      for (let i = 0; i < pts.length; i++) {
        const [u0, v0] = pts[i];
        const [u1, v1] = pts[(i + 1) % pts.length];
        s += u0 * v1 - u1 * v0;
      }
      area += (s / 2) * CS * CS; // 外环逆时针为正，孔环顺时针为负
    }
  }
  return area;
}

// ---------- 2. 三角网格共形与定向 ----------

for (const [key, exp] of Object.entries(EXPECT)) {
  test(`单元复体/${key}：三角网格水密共形（每条网格边恰用 2 次）且与面片 B-rep 同源`, () => {
    const model = buildCellModel(exp.make());
    const mesh = cellModelToMesh(model);
    assert.ok(mesh.geometry.getAttribute('position').count === model.vertices.length);
    assert.ok(mesh.geometry.getAttribute('normal').count === model.vertices.length);

    const useCount = new Map<string, number>();
    for (let i = 0; i < mesh.triangles.length; i += 3) {
      for (let e = 0; e < 3; e++) {
        const a = mesh.triangles[i + e];
        const b = mesh.triangles[i + ((e + 1) % 3)];
        const key2 = a < b ? `${a}_${b}` : `${b}_${a}`;
        useCount.set(key2, (useCount.get(key2) ?? 0) + 1);
      }
    }
    assert.ok(useCount.size > 0);
    for (const [k, count] of useCount) {
      assert.equal(count, 2, `网格边 ${k} 使用 ${count} 次（应 2 次）`);
    }
    // 有向体积为正（外法向一致）
    assert.ok(meshVolume(mesh) > 0);
  });
}

// ---------- 3. 投影接口：任何模型变化同步影响投影 ----------

test('投影接口：五种模型的视图尺寸满足三等关系（手算 mm）', () => {
  const dims: Record<string, [number, number, number]> = {
    cuboid: [60, 40, 30],
    lstep: [60, 40, 40],
    double: [60, 40, 60],
    notch: [60, 40, 40],
    slotted: [60, 40, 40],
    holePlate: [60, 60, 20],
  };
  for (const [key, exp] of Object.entries(EXPECT)) {
    const [L, W, H] = dims[key];
    const drawing = cellModelToDrawing(buildCellModel(exp.make()));
    assert.ok(close(drawing.views.front.w, L), `${key}: 主视图宽`);
    assert.ok(close(drawing.views.front.h, H), `${key}: 主视图高`);
    assert.ok(close(drawing.views.top.w, L), `${key}: 俯视图宽（长对正）`);
    assert.ok(close(drawing.views.top.h, W), `${key}: 俯视图高`);
    assert.ok(close(drawing.views.left.w, W), `${key}: 左视图宽（宽相等）`);
    assert.ok(close(drawing.views.left.h, H), `${key}: 左视图高（高平齐）`);
    assert.ok(drawing.strokes.length > 0);
    assert.ok(drawing.stats.triangles > 0);
  }
});

test('投影接口：缺口/开槽/阶梯的可见轮廓与实体内棱线位置一致（手算视图坐标）', () => {
  // 主视图局部坐标：x = X, y = H − Z（第一角投影，屏幕 y 向下 = 物体上方为 0）
  const notch = cellModelToDrawing(buildCellModel(modelNotch()));
  const notchPts = localPoints(notch, 'front', 'visible');
  assert.ok(hasLocalPoint(notchPts, 40, 20), '缺口内角 (x=40,z=20) 应在主视图可见轮廓上');
  assert.ok(hasLocalPoint(notchPts, 40, 0), '缺口壁与顶边交点 (x=40,z=40)');
  assert.ok(hasLocalPoint(notchPts, 60, 20), '缺口底与右边界交点 (x=60,z=20)');
  assert.ok(!hasLocalPoint(notchPts, 55, 5), '缺口区域（x=55,z=35）不应有可见轮廓点');

  const slot = cellModelToDrawing(buildCellModel(modelSlotted()));
  const slotPts = localPoints(slot, 'front', 'visible');
  assert.ok(hasLocalPoint(slotPts, 20, 20), '槽底左角 (x=20,z=20)');
  assert.ok(hasLocalPoint(slotPts, 40, 20), '槽底右角 (x=40,z=20)');
  assert.ok(hasLocalPoint(slotPts, 20, 0) && hasLocalPoint(slotPts, 40, 0), '槽口两角 (z=40)');

  const lstep = cellModelToDrawing(buildCellModel(modelLStep()));
  const lPts = localPoints(lstep, 'front', 'visible');
  assert.ok(hasLocalPoint(lPts, 30, 20), 'L 形台阶内角 (x=30,z=20)');
  assert.ok(hasLocalPoint(lPts, 30, 0), 'L 形高段顶角 (x=30,z=40)');

  const dbl = cellModelToDrawing(buildCellModel(modelDoubleStep()));
  const dPts = localPoints(dbl, 'front', 'visible');
  assert.ok(hasLocalPoint(dPts, 20, 20) && hasLocalPoint(dPts, 40, 40), '双阶梯两个内角 (x=20,z=40)/(x=40,z=20)');

  // 隐藏线：凹形上部（阶梯/缺口/槽）在左视图产生被遮挡的水平线（局部 y = H − Z）
  const hiddenLevels = (d: Drawing2D): Set<number> => {
    const off = d.views.left;
    const ys = new Set<number>();
    for (const s of d.strokes) {
      if (s.view !== 'left' || s.type !== 'hidden') continue;
      for (const p of s.points) ys.add(Math.round((p.y - off.y) * 10) / 10);
    }
    return ys;
  };
  assert.deepEqual([...hiddenLevels(notch)], [20]);
  assert.deepEqual([...hiddenLevels(slot)], [20]);
  assert.deepEqual([...hiddenLevels(lstep)], [20]);
  assert.deepEqual([...hiddenLevels(dbl)].sort((a, b) => a - b), [20, 40]);
  assert.equal(hiddenLevels(cellModelToDrawing(buildCellModel(modelCuboid()))).size, 0);

  // 带孔底板：主视图两条竖直隐藏线（手算 x=20/40）
  const hole = cellModelToDrawing(buildCellModel(modelHolePlate()));
  const off = hole.views.front;
  const xs = new Set<number>();
  for (const s of hole.strokes) {
    if (s.view !== 'front' || s.type !== 'hidden') continue;
    for (const p of s.points) xs.add(Math.round((p.x - off.x) * 10) / 10);
  }
  assert.deepEqual([...xs].sort((a, b) => a - b), [20, 40]);
});

test('投影接口：模型变化（切割/开槽/尺寸/单元边长）严格反映到投影', () => {
  // 基准块与缺口体同包围盒（60×40×40），仅无切割
  const block = createSolid('cell-block-6x4x4', '基准块', { nx: 6, ny: 4, nz: 4 }, CS);
  fillBox(block, [0, 0, 0], [6, 4, 4]);
  const base = buildCellModel(block);
  const baseDrawing = cellModelToDrawing(base);
  const baseFrontPts = localPoints(baseDrawing, 'front', 'visible');

  // 同一包围盒，切割后投影轮廓必须变化
  const cut = buildCellModel(modelNotch());
  const cutDrawing = cellModelToDrawing(cut);
  const cutPts = localPoints(cutDrawing, 'front', 'visible');
  assert.equal(cutDrawing.views.front.w, baseDrawing.views.front.w);
  assert.equal(cutDrawing.views.front.h, baseDrawing.views.front.h);
  assert.notDeepEqual(cutPts, baseFrontPts); // 轮廓点集变化
  assert.ok(!baseFrontPts.some((p) => Math.abs(p.x - 40) < 0.01 && Math.abs(p.y - 20) < 0.01));

  // 尺寸变化：沿 X 追加一层单元 → 主视图宽 +10 mm
  const grown = modelCuboid();
  grown.dims.nx = 7;
  fillBox(grown, [6, 0, 0], [7, 4, 3]);
  const grownDrawing = cellModelToDrawing(buildCellModel(grown));
  assert.ok(close(grownDrawing.views.front.w, 70));
  assert.ok(close(grownDrawing.views.top.w, 70));

  // 单元边长变化：cellSize 5 → 全部视图尺寸减半
  const scaled = withTransform(modelCuboid(), { cellSize: 5 });
  const scaledDrawing = cellModelToDrawing(buildCellModel(scaled));
  assert.ok(close(scaledDrawing.views.front.w, 30));
  assert.ok(close(scaledDrawing.views.front.h, 15));
  assert.ok(close(scaledDrawing.views.top.h, 20));
});

// ---------- 4. 坐标变换与尺寸归一化 ----------

test('坐标变换：平移不变性（体积/拓扑不变，投影轮廓一致）', () => {
  const original = buildCellModel(modelNotch());
  const movedSolid = withTransform(modelNotch(), { origin: [-500, 200, 100] });
  const moved = buildCellModel(movedSolid);

  assert.deepEqual(
    { V: moved.report.vertexCount, E: moved.report.edgeCount, F: moved.report.faceCount, chi: moved.report.eulerCharacteristic },
    { V: original.report.vertexCount, E: original.report.edgeCount, F: original.report.faceCount, chi: original.report.eulerCharacteristic },
  );
  assert.ok(close(moved.report.volumeCellsMm3, original.report.volumeCellsMm3));
  assert.ok(close(moved.report.volumeBoundaryMm3, original.report.volumeBoundaryMm3), '散度体积应平移不变');
  assert.equal(moved.vertices[0].p[0] - original.vertices[0].p[0], -500);
  assert.equal(moved.vertices[0].p[1] - original.vertices[0].p[1], 200);
  assert.equal(moved.vertices[0].p[2] - original.vertices[0].p[2], 100);

  const d0 = cellModelToDrawing(original);
  const d1 = cellModelToDrawing(moved);
  assert.equal(d0.strokes.length, d1.strokes.length);
  assert.equal(d0.views.front.w, d1.views.front.w);
  for (let i = 0; i < d0.strokes.length; i++) {
    assert.deepEqual(d0.strokes[i].points.length, d1.strokes[i].points.length);
    for (let k = 0; k < d0.strokes[i].points.length; k++) {
      assert.ok(Math.abs(d0.strokes[i].points[k].x - d1.strokes[i].points[k].x) < 1e-6);
      assert.ok(Math.abs(d0.strokes[i].points[k].y - d1.strokes[i].points[k].y) < 1e-6);
    }
  }
});

test('尺寸归一化：最长边缩放到 100 mm，比例与体积按立方缩放', () => {
  const normalized = normalizeToMaxDim(modelDoubleStep(), 100);
  assert.ok(close(normalized.cellSize, 100 / 6), `cellSize=${normalized.cellSize}`);
  const model = buildCellModel(normalized);
  const mm = dimsMm(normalized);
  assert.ok(close(mm[0], 100) && close(mm[1], 200 / 3) && close(mm[2], 100));
  const scale = normalized.cellSize / CS;
  assert.ok(close(model.report.volumeCellsMm3, EXPECT.double.volume * scale ** 3, 1e-9));
  assert.ok(close(
    model.report.volumeBoundaryMm3,
    EXPECT.double.volume * scale ** 3,
    1e-9,
  ), '归一化后边界散度体积一致');
  assert.deepEqual(model.report.issues.filter((i) => i.severity === 'error'), []);
  assert.equal(model.report.vertexCount, EXPECT.double.V);
});

// ---------- 5. 布尔运算、重复输入与非法几何 ----------

test('布尔运算：重复填充/重复切割幂等，重复顶点与重复线段被清理', () => {
  const s = modelCuboid();
  const before = buildCellModel(s);
  fillBox(s, [0, 0, 0], [6, 4, 3]); // 再次填充同一区域
  const after = buildCellModel(s);
  assert.equal(cellCount(s), EXPECT.cuboid.cells);
  assert.equal(after.report.vertexCount, before.report.vertexCount);
  assert.equal(after.report.edgeCount, before.report.edgeCount);
  assert.equal(after.report.faceCount, before.report.faceCount);
  // 边端点对唯一（无重复线段）
  const seen = new Set<string>();
  for (const e of after.edges) {
    const key = `${e.v0}_${e.v1}`;
    assert.ok(!seen.has(key), `重复线段 ${key}`);
    seen.add(key);
  }
  // 重复切割：切割一个本来为空的区域，结果不变
  const s2 = modelNotch();
  carveBox(s2, [4, 0, 2], [6, 4, 4]); // 缺口已切除
  const m2 = buildCellModel(s2);
  assert.equal(m2.report.faceCount, EXPECT.notch.F);
  assert.equal(m2.report.eulerCharacteristic, 2);
});

test('非法几何：空实体/越界/非整数/非法尺寸均被拒绝', () => {
  assert.throws(() => createSolid('x', 'x', { nx: 0, ny: 1, nz: 1 }), /非法几何/);
  assert.throws(() => createSolid('x', 'x', { nx: 2, ny: 2, nz: 2 }, 0), /非法几何/);
  assert.throws(() => createSolid('x', 'x', { nx: 2, ny: 2, nz: 2 }, 10, [NaN, 0, 0]), /非法几何/);
  const s = createSolid('x', 'x', { nx: 2, ny: 2, nz: 2 });
  assert.throws(() => fillBox(s, [0, 0, 0], [3, 2, 2]), /越界/);
  assert.throws(() => fillBox(s, [0.5, 0, 0], [1, 2, 2]), /整数/);
  assert.throws(() => fillBox(s, [1, 0, 0], [1, 2, 2]), /min < max/);
  assert.throws(() => buildCellModel(s), /实体为空/);
  fillBox(s, [0, 0, 0], [2, 2, 2]);
  carveBox(s, [0, 0, 0], [2, 2, 2]);
  assert.throws(() => buildCellModel(s), /实体为空/);
});

test('断开分量与内部空腔：如实计数并保持闭合流形（警告/合法）', () => {
  // 两个分离的小立方体 2×2×2 单元，间隔 ≥1 单元
  const two = createSolid('two', '双立方', { nx: 10, ny: 4, nz: 4 });
  fillBox(two, [0, 0, 0], [2, 4, 4]);
  fillBox(two, [4, 0, 0], [6, 4, 4]);
  const mTwo = buildCellModel(two);
  assert.equal(solidComponentCount(two), 2);
  assert.equal(mTwo.report.solidComponents, 2);
  assert.equal(mTwo.report.surfaceComponents, 2);
  assert.equal(mTwo.report.vertexCount, 16);
  assert.equal(mTwo.report.edgeCount, 24);
  assert.equal(mTwo.report.faceCount, 12);
  assert.equal(mTwo.report.eulerCharacteristic, 4);
  assert.equal(mTwo.report.genus, 0);
  assert.equal(mTwo.report.ok, true);
  assert.ok(mTwo.report.issues.some((i) => i.code === 'W_DISCONNECTED' && i.severity === 'warning'));

  // 内部封闭空腔：5×5×5 实体中心挖去 1×1×1（不外露）
  const cavity = createSolid('cavity', '内部空腔', { nx: 5, ny: 5, nz: 5 });
  fillBox(cavity, [0, 0, 0], [5, 5, 5]);
  carveBox(cavity, [2, 2, 2], [3, 3, 3]);
  const mCav = buildCellModel(cavity);
  assert.equal(mCav.report.solidComponents, 1);
  assert.equal(mCav.report.surfaceComponents, 2);
  assert.equal(mCav.report.vertexCount, 16);
  assert.equal(mCav.report.edgeCount, 24);
  assert.equal(mCav.report.faceCount, 12);
  assert.equal(mCav.report.eulerCharacteristic, 4);
  assert.equal(mCav.report.genus, 0);
  assert.ok(close(mCav.report.volumeCellsMm3, (125 - 1) * 1000), '空腔体积按实体计算');
  assert.ok(close(mCav.report.volumeBoundaryMm3, (125 - 1) * 1000, 1e-9), '内表面法向朝空腔，散度体积扣除空腔');
  assert.equal(mCav.report.closedManifold, true);
  assert.equal(mCav.report.ok, true);
});

// ---------- 6. 确定性 ----------

test('确定性：同一模型两次构建输出逐字节一致（顶点/棱边/面/报告）', () => {
  const a = buildCellModel(modelSlotted());
  const b = buildCellModel(modelSlotted());
  assert.deepEqual(a.vertices, b.vertices);
  assert.deepEqual(a.edges, b.edges);
  assert.deepEqual(a.faces, b.faces);
  assert.deepEqual(a.report, b.report);
  const da = cellModelToDrawing(a);
  const db = cellModelToDrawing(b);
  assert.deepEqual(da.strokes, db.strokes);
});