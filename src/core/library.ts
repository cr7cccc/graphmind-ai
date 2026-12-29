/**
 * 教学模型库：每个模型 = 参数定义 + 运算序列构造函数 + 知识点。
 * 运算序列是统一几何数据源的直接内容；切割工具略超出被切表面以保证 CSG 稳健。
 */
import type { KnowledgeNote, SolidSpec } from './types';
import { rectProfile, circleProfile, lProfile, steppedProfile, notchedProfile } from './meshBuilders';

export const GENERAL_NOTES: KnowledgeNote[] = [
  {
    title: '三等关系（投影规律）',
    body: '主、俯视图长对正（X 向）；主、左视图高平齐（Z 向）；俯、左视图宽相等（Y 向）。第一角投影中，俯视图位于主视图正下方，左视图位于主视图正右方；俯视图的下方与左视图的右方表示物体的前方。',
  },
  {
    title: '图线线型（GB/T 17450 / GB/T 4457.4）',
    body: '粗实线：可见轮廓线；虚线：不可见轮廓线；细点画线：轴线、对称中心线。当可见轮廓与不可见轮廓投影重合时，按可见优先绘制粗实线。本平台线型由几何内核的可见性判定自动区分。',
  },
  {
    title: '第一角投影（GB/T 14692）',
    body: '观察者 → 物体 → 投影面。主视图由前向后投射到 V 面，俯视图由上向下投射到 H 面，左视图由左向右投射到 W 面；H 面绕 X 轴向下旋转、W 面绕 Z 轴向右旋转展开到同一图纸平面。',
  },
  {
    title: '推荐绘图顺序',
    body: '先画基准线与中心线，再画主要可见轮廓（先大后小、先外后内），然后画细节与虚线，最后用三等关系检查三视图对应关系。平台逐笔动画即按此顺序生成。',
  },
];

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

export const MODEL_LIBRARY: SolidSpec[] = [
  {
    id: 'hex-prism',
    name: '正六棱柱',
    category: '基本体',
    difficulty: 1,
    description: '轴线垂直 H 面的正六棱柱，观察棱线在三视图中的投影。',
    params: [
      { key: 'R', label: '外接圆半径 R', min: 10, max: 24, step: 1, value: 16, unit: 'mm' },
      { key: 'H', label: '高度 H', min: 12, max: 44, step: 1, value: 28, unit: 'mm' },
    ],
    build: (p) => [
      { op: 'add', primitive: { kind: 'prism', sides: 6, radius: p.R, height: p.H, axis: 'z', center: [0, 0, p.H / 2] } },
    ],
    notes: [
      { title: '俯视图反映实形', body: '轴线垂直 H 面时，俯视图为正六边形，反映底面实形；主视图与左视图均为矩形。' },
      { title: '侧棱的投影', body: '本摆放（顶点朝 ±X）下，主视图矩形内部有两条竖直粗实线，是位于 x = ±R/2 处侧棱的投影；左视图宽度为对边距 √3·R，中间竖线是前后两条侧棱的重合投影。' },
      { title: '中心线', body: '俯视图用细点画线画中心十字确定六边形中心；主、左视图画竖直轴线。' },
    ],
  },
  {
    id: 'cylinder',
    name: '圆柱',
    category: '基本体',
    difficulty: 1,
    description: '轴线垂直 H 面的圆柱，理解轮廓素线与积聚性。',
    params: [
      { key: 'r', label: '半径 r', min: 8, max: 24, step: 1, value: 15, unit: 'mm' },
      { key: 'h', label: '高度 h', min: 12, max: 48, step: 1, value: 30, unit: 'mm' },
    ],
    build: (p) => [
      { op: 'add', primitive: { kind: 'cylinder', radius: p.r, height: p.h, axis: 'z', center: [0, 0, p.h / 2] } },
    ],
    notes: [
      { title: '积聚性', body: '圆柱面垂直 H 面，水平投影积聚为圆；俯视图的圆反映圆柱面与上下底面的投影。' },
      { title: '轮廓素线', body: '主、左视图为全等矩形（2r × h）。矩形左右两边是圆柱面最左、最右轮廓素线的投影，不是棱线，不要与棱柱混淆。' },
      { title: '中心线', body: '俯视图画中心十字；主、左视图画竖直细点画线轴线，超出轮廓约 2–5 mm。' },
    ],
  },
  {
    id: 'cone',
    name: '圆锥',
    category: '基本体',
    difficulty: 1,
    description: '轴线垂直 H 面的圆锥，锥顶投影到圆心。',
    params: [
      { key: 'r', label: '底圆半径 r', min: 8, max: 24, step: 1, value: 16, unit: 'mm' },
      { key: 'h', label: '高度 h', min: 16, max: 48, step: 1, value: 34, unit: 'mm' },
    ],
    build: (p) => [
      { op: 'add', primitive: { kind: 'cone', radius: p.r, height: p.h, axis: 'z', center: [0, 0, p.h / 2] } },
    ],
    notes: [
      { title: '锥顶投影', body: '俯视图为圆（底面实形），锥顶的水平投影落在圆心，用中心十字标记。' },
      { title: '轮廓素线', body: '主、左视图为全等等腰三角形，两腰是圆锥面最左、最右轮廓素线的投影；底边是底面的积聚投影。' },
      { title: '可见性', body: '圆锥面在三个视图中均无不可见轮廓线（光滑曲面），因此三视图不出现虚线。' },
    ],
  },
  {
    id: 'sphere',
    name: '球',
    category: '基本体',
    difficulty: 1,
    description: '三视图均为等径圆，理解轮廓圆的方向性。',
    params: [{ key: 'r', label: '半径 r', min: 8, max: 24, step: 1, value: 16, unit: 'mm' }],
    build: (p) => [{ op: 'add', primitive: { kind: 'sphere', radius: p.r, center: [0, 0, 0] } }],
    notes: [
      { title: '三个等径圆', body: '球的三视图都是直径相同的圆，但它们分别是球面对 V、H、W 面的最大轮廓圆的投影，不是同一个圆。' },
      { title: '中心十字', body: '三个视图均需绘制细点画线中心十字，确定球心位置。' },
      { title: '无虚线', body: '球面光滑且处处外凸，三视图均无不可见轮廓线。' },
    ],
  },
  {
    id: 'slotted-cylinder',
    name: '开槽圆柱',
    category: '切割体',
    difficulty: 2,
    description: '圆柱顶部开矩形通槽，观察截交线与虚线。',
    params: [
      { key: 'r', label: '圆柱半径 r', min: 10, max: 24, step: 1, value: 16, unit: 'mm' },
      { key: 'h', label: '圆柱高度 h', min: 16, max: 44, step: 1, value: 30, unit: 'mm' },
      { key: 'w', label: '槽宽 w', min: 4, max: 20, step: 1, value: 10, unit: 'mm', clampMax: (p) => 2 * p.r - 4 },
      { key: 'd', label: '槽深 d', min: 4, max: 24, step: 1, value: 10, unit: 'mm', clampMax: (p) => p.h - 6 },
    ],
    build: (p) => {
      const w = clamp(p.w, 4, 2 * p.r - 4);
      const d = clamp(p.d, 4, p.h - 6);
      return [
        { op: 'add', primitive: { kind: 'slottedCylinder', radius: p.r, height: p.h, slotWidth: w, slotDepth: d } },
      ];
    },
    notes: [
      { title: '截交线形状', body: '槽侧平面平行于轴线，与圆柱面交线为直线（素线方向）；槽底平面垂直于轴线，交线为圆弧，其水平投影与外圆重合。' },
      { title: '主视图缺口', body: '通槽沿 Y 向贯通，主视图缺口反映槽宽 w 与槽深 d 的实形。' },
      { title: '左视图虚线', body: '槽底平面在左视图积聚为水平线，被圆柱前部遮挡，画虚线；俯视图两条竖直粗实线是槽壁面的投影。' },
    ],
  },
  {
    id: 'hole-plate',
    name: '带孔底板',
    category: '组合体',
    difficulty: 2,
    description: '长方体底板钻竖直通孔，经典虚线练习。',
    params: [
      { key: 'L', label: '长度 L', min: 30, max: 90, step: 1, value: 60, unit: 'mm' },
      { key: 'W', label: '宽度 W', min: 20, max: 70, step: 1, value: 40, unit: 'mm' },
      { key: 'H', label: '厚度 H', min: 8, max: 30, step: 1, value: 16, unit: 'mm' },
      { key: 'r', label: '孔半径 r', min: 4, max: 18, step: 1, value: 9, unit: 'mm', clampMax: (p) => Math.min(p.L, p.W) / 2 - 3 },
    ],
    build: (p) => {
      const r = clamp(p.r, 4, Math.min(p.L, p.W) / 2 - 3);
      return [
        {
          op: 'add',
          primitive: {
            kind: 'extrude',
            axis: 'z',
            from: 0,
            to: p.H,
            profile: { outer: rectProfile(p.L, p.W), holes: [circleProfile(r)] },
          },
        },
      ];
    },
    notes: [
      { title: '孔的投影', body: '俯视图孔口为圆（可见，反映实形）；主、左视图孔壁投影为两条竖直虚线，间距等于孔径 2r。' },
      { title: '重合线处理', body: '孔口上下边在主、左视图与板外形投影重合，按 GB 可见优先原则省略虚线，只画粗实线。' },
      { title: '中心线', body: '俯视图画孔的中心十字；主、左视图画竖直轴线（细点画线），即使孔不可见也要绘制。' },
    ],
  },
  {
    id: 'bracket',
    name: '带孔支座',
    category: '组合体',
    difficulty: 3,
    description: '底板 + 立板叠加，立板钻水平通孔，综合练习。',
    params: [
      { key: 'L', label: '底板长 L', min: 36, max: 80, step: 1, value: 56, unit: 'mm' },
      { key: 'W', label: '宽度 W', min: 24, max: 56, step: 1, value: 36, unit: 'mm' },
      { key: 'b', label: '底板厚 b', min: 8, max: 20, step: 1, value: 12, unit: 'mm' },
      { key: 't', label: '立板厚 t', min: 8, max: 22, step: 1, value: 14, unit: 'mm' },
      { key: 'h', label: '立板高 h', min: 18, max: 44, step: 1, value: 30, unit: 'mm' },
      { key: 'r', label: '孔半径 r', min: 3, max: 10, step: 1, value: 5, unit: 'mm', clampMax: (p) => Math.min(p.t / 2 - 1, p.h * 0.45 - 2) },
    ],
    build: (p) => {
      const r = clamp(p.r, 3, Math.min(p.t / 2 - 1, p.h * 0.45 - 2));
      const xc = -p.L / 2 + p.t / 2;
      const z0 = p.b + p.h * 0.55;
      return [
        {
          op: 'add',
          primitive: {
            kind: 'extrude',
            axis: 'y',
            from: -p.W / 2,
            to: p.W / 2,
            profile: { outer: lProfile(p.L, p.W, p.b, p.t, p.h), holes: [circleProfile(r, xc, z0)] },
          },
        },
      ];
    },
    notes: [
      { title: '平齐表面无线', body: '立板左侧面与底板左侧面平齐（共面），左视图为完整矩形，平齐处不画分界线；这是组合体读图的关键规则。' },
      { title: '孔的实形', body: '孔轴线垂直 V 面，主视图投影为圆（可见实形）；俯、左视图孔壁投影为虚线。' },
      { title: '左视图虚线', body: '左视图中除孔壁两条水平虚线外，底板顶面与立板右侧面交线也被左侧平齐面遮挡，同样画虚线。' },
      { title: '主视图 L 形', body: '主视图外轮廓为 L 形，反映底板与立板的叠加关系；注意各转折点的长对正、高平齐。' },
    ],
  },
  {
    id: 'stepped-block',
    name: '三级阶梯体',
    category: '组合体',
    difficulty: 2,
    description: '轴对齐三级台阶，叠加式组合体，练习台阶交线的可见性。',
    params: [
      { key: 'L', label: '总长 L', min: 36, max: 90, step: 1, value: 60, unit: 'mm' },
      { key: 'W', label: '宽度 W', min: 20, max: 60, step: 1, value: 36, unit: 'mm' },
      { key: 'H', label: '总高 H', min: 18, max: 60, step: 1, value: 36, unit: 'mm' },
    ],
    build: (p) => [
      {
        op: 'add',
        primitive: {
          kind: 'extrude',
          axis: 'y',
          from: -p.W / 2,
          to: p.W / 2,
          profile: { outer: steppedProfile(p.L, p.H), holes: [] },
        },
      },
    ],
    notes: [
      { title: '主视图实形', body: '台阶轮廓平行 V 面，主视图反映阶梯形实形；三级台阶自右向左升高，每级宽 L/3、高 H/3。' },
      { title: '俯视图交线', body: '俯视图为矩形，内部两条竖直粗实线是各级台阶顶面交线（可见）的投影，位置在 x = ±L/6。' },
      { title: '左视图虚线', body: '从左向右看，最高的左侧面遮挡其余台阶，左视图为矩形，两条水平台阶交线不可见，画虚线（高平齐对应主视图）。' },
    ],
  },
  {
    id: 'notched-block',
    name: '矩形切割体',
    category: '切割体',
    difficulty: 2,
    description: '长方体右上角切去矩形缺口（沿宽度贯通），练习切割体三视图。',
    params: [
      { key: 'L', label: '长度 L', min: 40, max: 90, step: 1, value: 64, unit: 'mm' },
      { key: 'W', label: '宽度 W', min: 20, max: 60, step: 1, value: 36, unit: 'mm' },
      { key: 'H', label: '高度 H', min: 20, max: 50, step: 1, value: 32, unit: 'mm' },
      { key: 'nw', label: '缺口宽 nw', min: 8, max: 30, step: 1, value: 18, unit: 'mm', clampMax: (p) => p.L / 2 - 4 },
      { key: 'nd', label: '缺口深 nd', min: 8, max: 24, step: 1, value: 14, unit: 'mm', clampMax: (p) => p.H - 6 },
    ],
    build: (p) => {
      const nw = clamp(p.nw, 8, p.L / 2 - 4);
      const nd = clamp(p.nd, 8, p.H - 6);
      return [
        {
          op: 'add',
          primitive: {
            kind: 'extrude',
            axis: 'y',
            from: -p.W / 2,
            to: p.W / 2,
            profile: { outer: notchedProfile(p.L, p.H, nw, nd), holes: [] },
          },
        },
      ];
    },
    notes: [
      { title: '主视图缺口', body: '缺口沿 Y 向贯通，主视图反映 L 形缺口实形，缺口宽 nw、深 nd 可直接量取。' },
      { title: '俯视图', body: '俯视图为矩形，缺口壁面投影为一条竖直粗实线（x = L/2 − nw），缺口区域顶面降低但仍可见。' },
      { title: '左视图虚线', body: '左视图为矩形，缺口底面（z = H − nd）被左侧完整部分遮挡，积聚为一条水平虚线。' },
    ],
  },
];

export function defaultParams(spec: SolidSpec): Record<string, number> {
  const out: Record<string, number> = {};
  for (const p of spec.params) out[p.key] = p.value;
  return out;
}

// ---------- 阶段04：单元复体模型（几何真值 = 阶段03 cells 引擎） ----------
// 参数步长 10 mm = 1 个单元，保证整数网格；cellBuild 为唯一几何源，
// build 返回空序列（不被 GeometryEngine 使用）。渲染/投影/动画/练习共享同一派生网格。
import { carveBox, createSolid, fillBox } from '../cells/grid';
import type { CellSolid } from '../cells/types';

const CELL = 10;
const cellsOf = (mm: number): number => Math.max(1, Math.round(mm / CELL));

function cellSpec(
  id: string,
  name: string,
  category: SolidSpec['category'],
  difficulty: SolidSpec['difficulty'],
  description: string,
  params: SolidSpec['params'],
  cellBuild: (p: Record<string, number>) => CellSolid,
  notes: KnowledgeNote[],
): SolidSpec {
  return { id, name, category, difficulty, description, params, build: () => [], cellBuild, notes };
}

export const CELL_MODEL_LIBRARY: SolidSpec[] = [
  cellSpec(
    'cell-cuboid', '长方体·单元', '基本体', 1,
    '整数网格长方体：6 个平面、12 条棱、8 个顶点，拓扑可手算验证。',
    [
      { key: 'L', label: '长 L', min: 30, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 20, max: 60, step: 10, value: 30, unit: 'mm' },
    ],
    (p) => fillBox(createSolid('cell-cuboid', '长方体·单元', { nx: cellsOf(p.L), ny: cellsOf(p.W), nz: cellsOf(p.H) }, CELL), [0, 0, 0], [cellsOf(p.L), cellsOf(p.W), cellsOf(p.H)]),
    [
      { title: '拓扑基准', body: 'V−E+F = 8−12+6 = 2（球面拓扑）。体积 = L·W·H，表面积 = 2(LW+LH+WH)，可直接手算核对。' },
      { title: '三等关系', body: '主视图 L×H、俯视图 L×W、左视图 W×H；三视图均为矩形，无虚线。' },
    ],
  ),
  cellSpec(
    'cell-lstep', 'L形阶梯体·单元', '组合体', 2,
    '高低两段叠加的 L 形阶梯：8 个平面面片（含 L 形前后端面）。',
    [
      { key: 'L', label: '长 L', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高段高 H', min: 30, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'h2', label: '低段高 h₂', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H), n2 = cellsOf(p.h2);
      const half = Math.max(1, Math.floor(nx / 2));
      const s = createSolid('cell-lstep', 'L形阶梯体·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [half, ny, nz]);
      fillBox(s, [half, 0, 0], [nx, ny, Math.min(n2, nz - 1)]);
      return s;
    },
    [
      { title: '台阶交线', body: '高低段交界处产生一条竖直棱线（主视图）与一条水平棱线（俯视图）；台阶立面在左视图被高段遮挡，画水平虚线。' },
      { title: '面片合并', body: '前后端面为 L 形非凸面片，由共面单元合并而成；引擎不产生面内伪棱边。' },
    ],
  ),
  cellSpec(
    'cell-double', '双阶梯体·单元', '组合体', 2,
    '三级高度递减的两级台阶：10 个平面面片、24 条棱。',
    [
      { key: 'L', label: '长 L', min: 60, max: 90, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '一级高 H', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'h2', label: '二级高 h₂', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'h3', label: '三级高 h₃', min: 10, max: 40, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W);
      const a = Math.max(1, Math.floor(nx / 3));
      const b = Math.max(a + 1, Math.floor((2 * nx) / 3));
      const s = createSolid('cell-double', '双阶梯体·单元', { nx, ny, nz: cellsOf(p.H) }, CELL);
      fillBox(s, [0, 0, 0], [a, ny, cellsOf(p.H)]);
      fillBox(s, [a, 0, 0], [b, ny, Math.min(cellsOf(p.h2), cellsOf(p.H) - 1)]);
      fillBox(s, [b, 0, 0], [nx, ny, Math.min(cellsOf(p.h3), cellsOf(p.h2) - 1)]);
      return s;
    },
    [
      { title: '两条隐藏线', body: '左视图中二、三级顶面被一级遮挡，积聚为两条水平虚线（z = h₂ 与 z = h₃）。' },
      { title: '主视图阶梯实形', body: '主视图反映三级台阶实形，两个内角坐标可直接量取。' },
    ],
  ),
  cellSpec(
    'cell-notch', '矩形缺口体·单元', '切割体', 2,
    '长方体右上角切去矩形缺口（沿宽度贯通），8 个面片。',
    [
      { key: 'L', label: '长 L', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 30, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'nw', label: '缺口宽 nw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'nd', label: '缺口深 nd', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const s = createSolid('cell-notch', '矩形缺口体·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [Math.max(1, nx - cellsOf(p.nw)), 0, Math.max(1, nz - cellsOf(p.nd))], [nx, ny, nz]);
      return s;
    },
    [
      { title: '切割即差集', body: '缺口 = 占用集合减去一个轴对齐单元块；内部面自动消除，不产生重合面。' },
      { title: '左视图虚线', body: '缺口底面被左侧实体遮挡，左视图积聚为一条水平虚线（z = H − nd）。' },
    ],
  ),
  cellSpec(
    'cell-slotted', '开槽体·单元', '切割体', 2,
    '长方体顶部中央开矩形通槽（沿宽度贯通），10 个面片。',
    [
      { key: 'L', label: '长 L', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 30, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'sw', label: '槽宽 sw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'sd', label: '槽深 sd', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const side = Math.min(nx - 2, Math.max(1, cellsOf(p.sw)));
      const x0 = Math.max(1, Math.floor(nx / 2) - Math.floor(side / 2));
      const x1 = Math.min(nx - 1, x0 + side);
      const s = createSolid('cell-slotted', '开槽体·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [x0, 0, Math.max(1, nz - cellsOf(p.sd))], [x1, ny, nz]);
      return s;
    },
    [
      { title: '通槽投影', body: '主视图为 U 形实形；俯视图顶面分裂为左右两个矩形面片（同一平面、不相连）。' },
      { title: '槽壁可见性', body: '槽壁为竖直平面，主视图反映槽宽实形；左视图槽底积聚为水平虚线。' },
    ],
  ),
  cellSpec(
    'cell-holeplate', '带方孔底板·单元', '切割体', 3,
    '方孔沿板厚方向贯通，顶面和底面均带有孔环。孔的位置可从俯视图读取。',
    [
      { key: 'L', label: '长 L', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'H', label: '板厚 H', min: 10, max: 40, step: 10, value: 20, unit: 'mm' },
      { key: 'hw', label: '方孔边长 hw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const sx = Math.min(nx - 2, Math.max(1, cellsOf(p.hw)));
      const sy = Math.min(ny - 2, Math.max(1, cellsOf(p.hw)));
      const cx = Math.floor(nx / 2), cy = Math.floor(ny / 2);
      const x0 = Math.max(1, cx - Math.floor(sx / 2));
      const y0 = Math.max(1, cy - Math.floor(sy / 2));
      const s = createSolid('cell-holeplate', '带方孔底板·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [x0, y0, 0], [Math.min(nx - 1, x0 + sx), Math.min(ny - 1, y0 + sy), nz]);
      return s;
    },
    [
      { title: '带孔面片', body: '顶/底面为环面（外环+孔环），欧拉特征 χ = V−E+F−h = 0，亏格 1；孔壁法向朝孔内。' },
      { title: '孔的投影', body: '俯视图孔为可见正方形；主/左视图孔壁积聚为两条竖直虚线。' },
    ],
  ),
  cellSpec(
    'cell-corner', '立角切块·单元', '切割体', 1,
    '长方体切去一个贯通高度的立角（竖直角柱），俯视图为 L 形。',
    [
      { key: 'L', label: '长 L', min: 40, max: 80, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 30, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 20, max: 60, step: 10, value: 30, unit: 'mm' },
      { key: 'cw', label: '切角长 cw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'cd', label: '切角宽 cd', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const s = createSolid('cell-corner', '立角切块·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [Math.max(1, nx - cellsOf(p.cw)), Math.max(1, ny - cellsOf(p.cd)), 0], [nx, ny, nz]);
      return s;
    },
    [
      { title: '贯通立角', body: '切角沿高度贯通，俯视图为 L 形，主视图和左视图的外轮廓仍为矩形。' },
      { title: '隐藏棱边', body: '从前方和左侧观察，切口都被剩余实体遮挡。根据俯视图的切角位置，在主视图和左视图各画一条竖直虚线。' },
    ],
  ),
  cellSpec(
    'cell-double-notch', '双层缺口体·单元', '切割体', 2,
    '长方体右上与左下各切一个贯通宽度的矩形缺口，主视图呈 Z 形轮廓。',
    [
      { key: 'L', label: '长 L', min: 60, max: 90, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 20, max: 60, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 40, max: 70, step: 10, value: 40, unit: 'mm' },
      { key: 'nw', label: '右上缺口宽 nw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'nd', label: '右上缺口深 nd', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'nw2', label: '左下缺口宽 nw₂', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'nd2', label: '左下缺口深 nd₂', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const s = createSolid('cell-double-notch', '双层缺口体·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [Math.max(1, nx - cellsOf(p.nw)), 0, Math.max(1, nz - cellsOf(p.nd))], [nx, ny, nz]);
      carveBox(s, [0, 0, 0], [Math.min(nx - 1, cellsOf(p.nw2)), ny, Math.min(nz - 1, cellsOf(p.nd2))]);
      return s;
    },
    [
      { title: '重合线判断', body: '从主视图量取两个缺口的转折高度。左视图中左下缺口的棱边可见，右上缺口的棱边被遮挡。若两者等高，重合处只画一条水平实线。' },
      { title: '多层切割', body: '两次差集运算叠加，内部面自动消除；可用于练习“切割顺序不影响结果”的集合语义。' },
    ],
  ),
  cellSpec(
    'cell-cavity', '内腔体·单元', '切割体', 3,
    '长方体内部封闭矩形空腔（不触及任何外表面），三视图均出现隐藏线框。',
    [
      { key: 'L', label: '长 L', min: 60, max: 90, step: 10, value: 60, unit: 'mm' },
      { key: 'W', label: '宽 W', min: 40, max: 70, step: 10, value: 40, unit: 'mm' },
      { key: 'H', label: '高 H', min: 40, max: 70, step: 10, value: 40, unit: 'mm' },
      { key: 'cw', label: '腔长 cw', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'cd', label: '腔宽 cd', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
      { key: 'ch', label: '腔高 ch', min: 10, max: 30, step: 10, value: 20, unit: 'mm' },
    ],
    (p) => {
      const nx = cellsOf(p.L), ny = cellsOf(p.W), nz = cellsOf(p.H);
      const cx = Math.floor(nx / 2), cy = Math.floor(ny / 2), cz = Math.floor(nz / 2);
      const hx = Math.max(1, Math.floor(cellsOf(p.cw) / 2));
      const hy = Math.max(1, Math.floor(cellsOf(p.cd) / 2));
      const hz = Math.max(1, Math.floor(cellsOf(p.ch) / 2));
      const s = createSolid('cell-cavity', '内腔体·单元', { nx, ny, nz }, CELL);
      fillBox(s, [0, 0, 0], [nx, ny, nz]);
      carveBox(s, [Math.max(1, cx - hx), Math.max(1, cy - hy), Math.max(1, cz - hz)], [Math.min(nx - 1, cx + hx), Math.min(ny - 1, cy + hy), Math.min(nz - 1, cz + hz)]);
      return s;
    },
    [
      { title: '封闭空腔', body: '空腔不触及外表面，边界曲面含内外两层（surfaceComponents=2），体积=外盒−空腔。' },
      { title: '隐藏线框', body: '空腔六个面在三个视图均被外壁遮挡，积聚为矩形虚线框——隐藏线判断的典型挑战。' },
    ],
  ),
];

/** 全模型库（解析图元 + 单元复体），供工作台/首页/状态解析统一使用 */
export const ALL_MODEL_LIBRARY: SolidSpec[] = [...MODEL_LIBRARY, ...CELL_MODEL_LIBRARY];

export function findSpec(id: string): SolidSpec | undefined {
  return ALL_MODEL_LIBRARY.find((s) => s.id === id);
}
