/**
 * ProblemLibrary — 工程图学题库。
 * 例题 = 模型库规格 + 固定参数 + 任务描述 + 读图要点，全部基于真实几何源；
 * 练习（补画第三视图）由 ExerciseEngine 实时生成。禁止虚构无法生成的题目。
 */
import { MODEL_LIBRARY, defaultParams } from '../core/library';
import type { SolidSpec, ViewId } from './spec';

export interface Problem {
  id: string;
  title: string;
  specId: string;
  params: Record<string, number>;
  /** 题目给出的已知视图（练习/讲解从这些视图出发） */
  givenViews: ViewId[];
  task: string;
  tags: string[];
  difficulty: 1 | 2 | 3;
  knowledge: string[];
}

const P = (
  id: string,
  specId: string,
  paramPatch: Partial<Record<string, number>>,
  title: string,
  task: string,
  tags: string[],
  givenViews: ViewId[] = ['front', 'top'],
): Problem => {
  const spec = MODEL_LIBRARY.find((s) => s.id === specId);
  if (!spec) throw new Error(`题库引用了不存在的模型 ${specId}`);
  const params: Record<string, number> = { ...defaultParams(spec) };
  for (const [k, v] of Object.entries(paramPatch)) {
    if (typeof v === 'number') params[k] = v;
  }
  return {
    id,
    title,
    specId,
    params,
    givenViews,
    task,
    tags,
    difficulty: spec.difficulty,
    knowledge: spec.notes.map((n) => n.title),
  };
};

export const PROBLEMS: Problem[] = [
  P('p-cylinder-basic', 'cylinder', { r: 15, h: 32 }, '圆柱三视图 · 轮廓素线', '读懂圆柱的积聚性与轮廓素线：俯视图为圆，主、左视图为全等矩形，分析矩形两边的含义。', ['积聚性', '轮廓素线', '中心线']),
  P('p-hex-prism', 'hex-prism', { R: 16, H: 28 }, '正六棱柱 · 侧棱投影', '分析六棱柱侧棱在主视图中的两条竖直实线与左视图中的重合投影，练习棱柱类读图。', ['侧棱', '实形', '对称']),
  P('p-cone', 'cone', { r: 16, h: 34 }, '圆锥 · 锥顶与轮廓', '俯视图圆心即锥顶投影；主左视图为等腰三角形。理解曲面轮廓素线与中心线画法。', ['素线', '锥顶']),
  p_sphere(),
  P('p-slotted', 'slotted-cylinder', { r: 16, h: 30, w: 10, d: 10 }, '开槽圆柱 · 截交线与虚线', '圆柱顶部开矩形通槽：分析主视图缺口实形、俯视图槽壁投影、左视图槽底虚线。', ['截交线', '虚线', '切割体']),
  P('p-notched', 'notched-block', { L: 64, W: 36, H: 32, nw: 18, nd: 14 }, '矩形切割体 · 补画左视图', '已知主视图与俯视图：右上角切去矩形缺口（沿宽度贯通）。先想象切割过程，再补画左视图并确认缺口底面的虚线。', ['切割体', '虚线', '补第三视图']),
  P('p-stepped', 'stepped-block', { L: 60, W: 36, H: 36 }, '三级阶梯体 · 台阶交线', '轴对齐三级台阶：主视图反映阶梯实形；俯视图两条粗实线为台阶交线；左视图两条虚线为被遮挡的交线。', ['叠加体', '交线可见性', '补第三视图']),
  P('p-hole-plate', 'hole-plate', { L: 60, W: 40, H: 16, r: 9 }, '带孔底板 · 通孔虚线', '长方体底板钻竖直通孔：俯视图圆为孔口实形；主、左视图孔壁为两条竖直虚线。经典虚线练习。', ['通孔', '虚线', '积聚性']),
  P('p-bracket', 'bracket', { L: 56, W: 36, b: 12, t: 14, h: 30, r: 5 }, '带孔支座 · 综合读图', '底板 + 立板叠加并钻水平通孔：判断平齐表面为何无线、孔在哪个视图为圆实形，综合训练组合体读图。', ['叠加', '平齐无线', '综合'], ['front', 'left']),
  P('p-stepped-advanced', 'stepped-block', { L: 84, W: 48, H: 54 }, '阶梯体 · 参数变化读图', '改变总长/总高后的阶梯体：验证三等关系如何随尺寸变化保持，练习尺寸标注意识。', ['参数化', '三等关系']),
];

function p_sphere(): Problem {
  return P('p-sphere', 'sphere', { r: 16 }, '球 · 三个等径轮廓圆', '球的三视图均为等径圆，但分别是三个不同方向的轮廓圆。掌握中心十字画法与"无虚线"的原因。', ['轮廓圆', '中心十字']);
}

export function findProblem(id: string): Problem | undefined {
  return PROBLEMS.find((p) => p.id === id);
}

export function specOf(problem: Problem): SolidSpec {
  const spec = MODEL_LIBRARY.find((s) => s.id === problem.specId);
  if (!spec) throw new Error(`模型 ${problem.specId} 不存在`);
  return spec;
}

/** 按类别/难度过滤 */
export function filterProblems(category: string | null, difficulty: number | null): Problem[] {
  return PROBLEMS.filter((p) => {
    const spec = MODEL_LIBRARY.find((s) => s.id === p.specId)!;
    if (category && spec.category !== category) return false;
    if (difficulty && p.difficulty !== difficulty) return false;
    return true;
  });
}
