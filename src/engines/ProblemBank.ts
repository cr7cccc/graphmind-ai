/**
 * ProblemBank — 阶段08 高质量交互题库（V1.0.0 为 14 题，基础 4 / 进阶 5 / 挑战 5）。
 *
 * 所有题目几何/视图/答案/动画均由统一引擎实时生成：
 *   spec+params → GeometryEngine.buildBundle → Drawing2D → 目标视图=标准答案
 *   → buildDraftPlan = 教学动画；典型错误由正确答案经真实几何/线型扰动派生。
 * 全部为轴对齐整数网格题型（不含曲面/斜面/圆柱）。
 * 挑战级含：复杂轴对齐缺口、封闭内腔隐藏线、多解投影（仅轮廓）、信息不足（单视图）。
 */
import type { Drawing2D, ViewId } from '../core/types';
import { extractView, type ViewGraphic } from '../core/exercise';
import { buildDraftPlan, type DraftPlan } from '../core/draftplan';
import { buildBundle } from './GeometryEngine';
import { ALL_MODEL_LIBRARY } from '../core/library';
import { geoSignature, solveThirdView, type SolverOutcome } from './ThirdViewSolver';

export type Tier = '基础' | '进阶' | '挑战';

export interface TypicalError {
  id: string;
  label: string;
  description: string;
  graphic: ViewGraphic;
}

export interface BankProblem {
  id: string;
  name: string;
  tier: Tier;
  difficulty: 1 | 2 | 3;
  knowledge: string[];
  knownViews: ViewId[];
  targetView: ViewId;
  specId: string;
  params: Record<string, number>;
  dims: string;
  solution: string;
  tags: string[];
  /** 多解案例：已知视图仅轮廓（虚线缺失） */
  silhouetteOnly?: boolean;
  /** 信息不足案例：仅给一个视图 */
  insufficient?: boolean;
  demo?: boolean;
}

export const BANK: BankProblem[] = [
  {
    id: 'GM-01', name: '长方体三视图', tier: '基础', difficulty: 1,
    knowledge: ['三等关系', '矩形轮廓', '无隐藏线'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-cuboid', params: { L: 60, W: 40, H: 30 },
    dims: 'L60 × W40 × H30 mm',
    solution: '长方体六个面均为矩形且全部可见。左视图宽=俯视图宽40（宽相等），高=主视图高30（高平齐），故为40×30矩形，无虚线。先画基准再画轮廓即可。',
    tags: ['长方体', '入门', '三等关系'],
  },
  {
    id: 'GM-02', name: '单阶梯体补左视图', tier: '基础', difficulty: 1,
    knowledge: ['阶梯交线', '高平齐', '隐藏线入门'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-lstep', params: { L: 60, W: 40, H: 40, h2: 20 },
    dims: 'L60 × W40 × H40，低段高20 mm',
    solution: '主视图L形台阶反映高低段；俯视图交线x=30对应台阶立面。左视图外轮廓40×40矩形；低段顶面z=20被高段遮挡，积聚为一条水平虚线（宽相等贯穿）。',
    tags: ['阶梯', '隐藏线', '单阶梯'],
  },
  {
    id: 'GM-03', name: '矩形缺口体补左视图', tier: '基础', difficulty: 1,
    knowledge: ['切割体', '缺口实形', '虚线位置'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-notch', params: { L: 60, W: 40, H: 40, nw: 20, nd: 20 },
    dims: 'L60 × W40 × H40，缺口20×20 mm',
    solution: '缺口沿宽度贯通，主视图反映L形实形。左视图为40×40矩形；缺口底面z=20被左侧实体遮挡，画一条水平虚线；缺口壁投影与外轮廓重合不另画线。',
    tags: ['缺口', '切割', '虚线'],
  },
  {
    id: 'GM-04', name: '立角切块补左视图', tier: '基础', difficulty: 1,
    knowledge: ['贯通切角', 'L形俯视图', '可见性对照'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-corner', params: { L: 60, W: 40, H: 30, cw: 20, cd: 20 },
    dims: 'L60 × W40 × H30，切角20×20 mm',
    solution: '切角沿高度贯通，三个方向都敞开，因此所有棱边可见、三视图均无虚线。左视图外轮廓因切角出现可见缺口（宽40−20=20段），与GM-03的虚线情形对照理解“敞开=可见”。',
    tags: ['切角', '可见性', '对照'],
  },
  {
    id: 'GM-05', name: '双阶梯体补左视图', tier: '进阶', difficulty: 2,
    knowledge: ['两级台阶', '多条隐藏线', '宽相等传递'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-double', params: { L: 60, W: 40, H: 60, h2: 40, h3: 20 },
    dims: 'L60 × W40 × H60，台阶高40/20 mm',
    solution: '三级高度60/40/20。左视图外轮廓40×60；二、三级顶面z=40与z=20均被一级遮挡，积聚为两条水平虚线。用45°转向线把俯视图宽度 transferring 到左视图可核对虚线贯穿范围。',
    tags: ['双阶梯', '多隐藏线', '45度'],
  },
  {
    id: 'GM-06', name: '带方孔底板补左视图', tier: '进阶', difficulty: 2,
    knowledge: ['贯穿孔', '孔壁虚线', '环面投影'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-holeplate', params: { L: 60, W: 60, H: 20, hw: 20 },
    dims: '60 × 60 × 20，方孔20×20 mm',
    solution: '俯视图孔为可见正方形（环面）。主/左视图孔壁被外壁遮挡，各积聚为两条竖直虚线x=20/40（左视图为y=20/40）。虚线间距=孔边长，位置由俯视图长对正/宽相等确定。',
    tags: ['孔', '组合体', '虚线框'],
  },
  {
    id: 'GM-07', name: '双层缺口体补左视图', tier: '进阶', difficulty: 2,
    knowledge: ['多层切割', 'Z形轮廓', '差集叠加'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-double-notch', params: { L: 60, W: 40, H: 40, nw: 20, nd: 20, nw2: 20, nd2: 20 },
    dims: 'L60 × W40 × H40，两缺口各20×20 mm',
    solution: '右上与左下两个贯通缺口使主视图呈Z形。左视图外轮廓40×40；上缺口底z=20与下缺口顶z=20重合为一条水平虚线（两切口同深时重合），注意不要画成两条。',
    tags: ['多层切割', 'Z形', '重合线'],
  },
  {
    id: 'GM-08', name: '矩形开槽体补左视图', tier: '进阶', difficulty: 2,
    knowledge: ['通槽', 'U形实形', '槽底虚线'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-slotted', params: { L: 60, W: 40, H: 40, sw: 20, sd: 20 },
    dims: 'L60 × W40 × H40，槽20×20 mm',
    solution: '槽沿宽度贯通、顶部敞开，主视图U形实形。俯视图槽口敞开故无虚线，槽壁为两条可见竖直线。左视图槽底z=20被侧壁遮挡，画一条水平虚线。',
    tags: ['开槽', 'U形', '敞开'],
  },
  {
    id: 'GM-09', name: '不对称双缺口挑战', tier: '挑战', difficulty: 3,
    knowledge: ['复杂轴对齐缺口', '非对称切割', '虚线分层'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-double-notch', params: { L: 80, W: 40, H: 50, nw: 30, nd: 20, nw2: 20, nd2: 30 },
    dims: 'L80 × W40 × H50，缺口30×20 与 20×30 mm',
    solution: '两缺口深度不同（20与30），左视图出现两条不同高度的水平虚线z=30与z=20，不再重合。先由主视图量取两缺口底/顶高度，再按高平齐落到左视图，避免误画成一条。',
    tags: ['复杂缺口', '非对称', '分层虚线'],
  },
  {
    id: 'GM-10', name: '封闭内腔隐藏线判断', tier: '挑战', difficulty: 3,
    knowledge: ['封闭空腔', '三向隐藏线框', '遮挡推理'],
    knownViews: ['front', 'top'], targetView: 'left',
    specId: 'cell-cavity', params: { L: 60, W: 40, H: 40, cw: 20, cd: 20, ch: 20 },
    dims: 'L60 × W40 × H40，内腔20×20×20 mm',
    solution: '内腔不触及外表面，六个腔面在三个视图都被外壁遮挡。左视图应画矩形虚线框（y=10..30, z=10..30），四条边全为虚线；外轮廓仍为实线矩形。漏画任一边或画成实线均错。',
    tags: ['内腔', '隐藏线框', '遮挡'],
    demo: true,
  },
  {
    id: 'GM-11', name: '仅轮廓的多解投影', tier: '挑战', difficulty: 3,
    knowledge: ['多解性', '虚线的信息量', '约束补充'],
    knownViews: ['front', 'left'], targetView: 'top',
    specId: 'cell-cuboid', params: { L: 60, W: 50, H: 30 },
    dims: 'L60 × W50 × H30 mm（已知视图未给虚线）',
    solution: '已知主/左视图仅外轮廓（虚线缺失）时，长方体与带方孔底板等都满足轮廓约束——两视图不足以唯一确定立体。补充虚线（或注明“无内腔/无孔”）后候选唯一。本题演示多解提示与约束缩小，不猜测唯一答案。',
    tags: ['多解', '信息量', '约束'],
    silhouetteOnly: true,
  },
  {
    id: 'GM-12', name: '信息不足案例', tier: '挑战', difficulty: 3,
    knowledge: ['视图数量下限', '尺寸缺失', '诚实提示'],
    knownViews: ['front'], targetView: 'left',
    specId: 'cell-notch', params: { L: 70, W: 40, H: 40, nw: 20, nd: 20 },
    dims: '仅主视图（宽度与俯视图缺失）',
    solution: '只有一个视图时宽度方向完全自由：任何W都满足主视图。系统应提示“信息不足”而非给出唯一左视图。补充俯视图或宽度尺寸后方可求解。本题训练识别欠约束输入。',
    tags: ['信息不足', '欠约束', '诚实'],
    insufficient: true,
  },
  {
    id: 'GM-13', name: '带方孔底板补主视图', tier: '进阶', difficulty: 2,
    knowledge: ['积聚性', '长对正', '孔壁虚线', '对称中心线'],
    knownViews: ['top', 'left'], targetView: 'front',
    specId: 'cell-holeplate', params: { L: 70, W: 40, H: 20, hw: 20 },
    dims: 'L70 × W40 × 板厚20，中心方孔 20×20（贯通）',
    solution: '俯视图给出长度方向孔壁位置（x=20 与 x=40 两条竖边），左视图给出板厚范围（高 20）。主视图外轮廓为 70×20 矩形；方孔在前后方向贯通，从前方看被前壁遮挡，故两条孔壁画竖直虚线（x=20、x=40）；孔的对称面在 x=30，按 GB 画细点画线。训练点：俯视“长对正”取长度、左视“高平齐”取高度、孔的积聚与可见性判断。',
    tags: ['主视图', '孔', '积聚性'],
  },
  {
    id: 'GM-14', name: '封闭内腔补主视图', tier: '挑战', difficulty: 3,
    knowledge: ['封闭内腔', '三向尺寸对应', '虚线矩形', '主视图方向'],
    knownViews: ['top', 'left'], targetView: 'front',
    specId: 'cell-cavity', params: { L: 70, W: 50, H: 50, cw: 30, cd: 20, ch: 20 },
    dims: 'L70 × W50 × H50，内部封闭腔 30×20×20',
    solution: '外轮廓三视图同为矩形，内腔完全不可见：俯视图与左视图各出现一个虚线矩形，主视图同样要画一个虚线矩形（长 = 腔长 30、高 = 腔高 20，位置由俯视图的 x 范围与左视图的 z 范围共同确定）。注意腔体不贯通，因此不能画成两条分离的直线，必须闭合成矩形；训练点在“看不见的空腔仍是形体的一部分”和主/俯/左三向尺寸互相约束。',
    tags: ['主视图', '内腔', '虚实判断'],
  },
];

export interface LoadedProblem {
  problem: BankProblem;
  drawing: Drawing2D;
  answer: ViewGraphic;
  plan: DraftPlan;
  errors: TypicalError[];
  quiz: { key: string; graphic: ViewGraphic; correct: boolean; label: string }[];
  solver: SolverOutcome | null;
}

function stripHidden(g: ViewGraphic): ViewGraphic {
  return { ...g, strokes: g.strokes.filter((s) => s.type !== 'hidden') };
}
function hiddenAsVisible(g: ViewGraphic): ViewGraphic {
  return { ...g, strokes: g.strokes.map((s) => (s.type === 'hidden' ? { ...s, type: 'visible' as const } : s)) };
}
function scaleAxis(g: ViewGraphic, axis: 'x' | 'y', k: number): ViewGraphic {
  return {
    ...g,
    w: axis === 'x' ? g.w * k : g.w,
    h: axis === 'y' ? g.h * k : g.h,
    strokes: g.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: axis === 'x' ? p.x * k : p.x, y: axis === 'y' ? p.y * k : p.y })) })),
  };
}
function mirrorX(g: ViewGraphic): ViewGraphic {
  return { ...g, strokes: g.strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: g.w - p.x, y: p.y })) })) };
}

/** 加载题目：全部派生数据实时计算（模型/答案/动画/错误/求解） */
export function loadProblem(p: BankProblem): LoadedProblem {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === p.specId)!;
  const drawing = buildBundle(spec, p.params).drawing;
  const answer = extractView(drawing, p.targetView);
  const plan = buildDraftPlan(drawing, p.targetView);

  const answerSig = geoSignature(answer);
  /**
   * 典型错因库（全部由标准答案经真实错误变换派生，无手工绘图）：
   * 前 8 类为常见“整体性”错误，后 4 类为“单条线”级错误——学生真实卷面多数是后者。
   */
  const dropOneHidden = (skip: number): TypicalError | null => {
    const hid = answer.strokes.filter((s) => s.type === 'hidden');
    if (hid.length === 0) return null;
    const victim = hid[skip % hid.length];
    return {
      id: `e8${skip}`,
      label: '漏画一条隐藏线',
      description: `只漏掉其中一条被遮挡棱边（${victim.label}），其余虚线仍在——最常见的“看漏一侧”错误。`,
      graphic: { ...answer, strokes: answer.strokes.filter((s) => s.id !== victim.id) },
    };
  };
  const shiftOneInternal = (skip: number): TypicalError | null => {
    const inner = answer.strokes.filter((s) => s.type === 'visible' && !s.closed);
    if (inner.length === 0) return null;
    const victim = inner[skip % inner.length];
    const step = Math.max(5, Math.round(answer.w / 6));
    return {
      id: `e9${skip}`,
      label: '内部棱边位置错一档',
      description: '把一条内部棱边沿宽度/长度方向平移到相邻特征位置：轮廓仍正确，但棱边所属台阶/槽位置错了。',
      graphic: {
        ...answer,
        strokes: answer.strokes.map((s) =>
          s.id === victim.id
            ? { ...s, points: s.points.map((q) => ({ x: q.x + step, y: q.y })) }
            : s,
        ),
      },
    };
  };
  const poolAll: (TypicalError | null)[] = [
    { id: 'e1', label: '漏画隐藏线', description: '把被遮挡的棱边整体省略，违反“不可见轮廓画虚线”。', graphic: stripHidden(answer) },
    ...[0, 1, 2].map(dropOneHidden),
    { id: 'e2', label: '虚线误作实线', description: '把被遮挡棱边画成粗实线，可见性判断错误。', graphic: hiddenAsVisible(answer) },
    { id: 'e3', label: '宽相等/高平齐错误', description: '目标视图一个方向尺寸未按三等关系传递（放大1.2倍）。', graphic: scaleAxis(answer, p.targetView === 'front' ? 'y' : 'x', 1.2) },
    { id: 'e4', label: '另一方向尺寸错误', description: '目标视图另一方向尺寸放大1.2倍，违反三等关系。', graphic: scaleAxis(answer, p.targetView === 'front' ? 'x' : 'y', 1.2) },
    { id: 'e5', label: '左右镜像', description: '把缺口/台阶方向画反（镜像），与已知视图矛盾。', graphic: mirrorX(answer) },
    { id: 'e6', label: '遗漏轮廓线', description: '少画一条可见轮廓线，轮廓不封闭/不完整。', graphic: { ...answer, strokes: answer.strokes.slice(1) } },
    { id: 'e7', label: '多画线', description: '凭空添加一条不存在的对角线，与几何投影矛盾。', graphic: { ...answer, strokes: [...answer.strokes, { id: 999, view: p.targetView, type: 'visible' as const, closed: false, label: '多余线', points: [{ x: 0, y: 0 }, { x: answer.w, y: answer.h }] }] } },
    ...[0, 1].map(shiftOneInternal),
  ];
  // 每题按题号确定性轮换起点：使各道题的干扰项组合覆盖不同错因，
  // 而不是每题都只考同三类（同时保证“恰一正确 + 干扰项互异”不变）。
  const poolSeed = p.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  const pool: TypicalError[] = [];
  for (let i = 0; i < poolAll.length; i++) {
    const e = poolAll[(i + poolSeed) % poolAll.length];
    if (e) pool.push(e);
  }
  const seen = new Set<string>([answerSig]);
  const errors: TypicalError[] = [];
  for (const e of pool) {
    const sig = geoSignature(e.graphic);
    if (seen.has(sig)) continue;
    seen.add(sig);
    errors.push(e);
    if (errors.length === 3) break;
  }

  //  quiz：正确 + 3 个真实派生错误（确定性洗牌）
  const quizPool = [
    { key: 'A', graphic: answer, correct: true, label: '标准投影' },
    { key: 'B', graphic: errors[0].graphic, correct: false, label: errors[0].label },
    { key: 'C', graphic: errors[1].graphic, correct: false, label: errors[1].label },
    { key: 'D', graphic: errors[2].graphic, correct: false, label: errors[2].label },
  ];
  const seed = p.id.split('').reduce((a, c) => a + c.charCodeAt(0), 0);
  const quiz = quizPool.slice().sort((a, b) => ((a.key.charCodeAt(0) * 31 + seed) % 7) - ((b.key.charCodeAt(0) * 31 + seed) % 7));

  let solver: SolverOutcome | null = null;
  if (p.insufficient) {
    solver = solveThirdView({
      combo: 'front-top',
      views: { front: { graphic: extractView(drawing, 'front'), mm: true } },
    });
  } else {
    const [a, b] = p.knownViews;
    const combo = a === 'front' && b === 'top' ? 'front-top' : a === 'front' && b === 'left' ? 'front-left' : 'top-left';
    const ga = extractView(drawing, a);
    const gb = extractView(drawing, b);
    solver = solveThirdView({
      combo,
      views: {
        [a]: { graphic: p.silhouetteOnly ? stripHidden(ga) : ga, mm: true },
        [b]: { graphic: p.silhouetteOnly ? stripHidden(gb) : gb, mm: true },
      },
      silhouetteOnly: p.silhouetteOnly,
      constraints: { allowCurved: false },
    });
  }

  return { problem: p, drawing, answer, plan, errors, quiz, solver };
}

export function filterBank(opts: { tier?: Tier | null; query?: string }): BankProblem[] {
  const q = (opts.query ?? '').trim().toLowerCase();
  return BANK.filter((p) => {
    if (opts.tier && p.tier !== opts.tier) return false;
    if (!q) return true;
    return [p.id, p.name, p.dims, ...p.knowledge, ...p.tags].join(' ').toLowerCase().includes(q);
  });
}

export function randomBank(excludeId?: string): BankProblem {
  const pool = BANK.filter((p) => p.id !== excludeId);
  return pool[Math.floor(Math.random() * pool.length)];
}