/**
 * TutorEngine — 阶段10 上下文教学助手（离线规则讲解模式）。
 *
 * 所有解释均以确定性几何引擎提供的数据为依据：Drawing2D / DraftPlan / SolverOutcome /
 * 用户操作状态（当前步骤、选中笔画、自测错误）。本引擎**只读取**这些数据，
 * 不修改坐标、尺寸、标准答案与可见性判断。
 *
 * 能力：解释当前步骤 / 实虚线理由 / 三等关系 / 第三视图错误分析 / 分层提示 /
 * 2D↔3D 关系 / 多解候选差异 / 针对本题的学习建议。
 * 错误前提（如把虚线说成实线）会被引擎数据纠正。
 */
import type { Drawing2D, Stroke2D, ViewId } from '../core/types';
import type { DraftPlan } from '../core/draftplan';
export interface TutorSolverCandidate {
  id: string;
  family: string;
  volumeMm3?: number;
  missingViewId?: ViewId;
  missingView?: { strokes: { closed: boolean; points: { x: number; y: number }[] }[] };
}

export interface TutorSolverInfo {
  status: string;
  message: string;
  candidates: TutorSolverCandidate[];
}

export interface TutorContext {
  problemName: string;
  specId: string;
  params: Record<string, number>;
  drawing: Drawing2D;
  targetView: ViewId;
  knownViews: ViewId[];
  plan: DraftPlan | null;
  currentStepIndex: number | null;
  selectedStrokeId: number | null;
  quizWrongLabels: string[];
  solver: TutorSolverInfo | null;
  progress: { seen: boolean; solved: boolean };
}

export interface TutorAnswer {
  text: string;
  refs: string[];
  hintLevel?: number;
}

const VIEW_NAME: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };

function fmt(n: number): string {
  return (Math.round(n * 10) / 10).toString();
}

function strokeOf(ctx: TutorContext, id: number | null): Stroke2D | null {
  if (id === null) return null;
  return ctx.drawing.strokes.find((s) => s.id === id) ?? null;
}

function lineReason(s: Stroke2D): string {
  if (s.type === 'hidden') return '被前方实体遮挡、从该观察方向不可见，按 GB 画虚线（短画+间隔）';
  if (s.type === 'center') return '它不是轮廓而是对称轴/轴线基准，按 GB 画细点画线';
  return '从该观察方向未被遮挡、属于可见轮廓，按 GB 画粗实线';
}

function threeRelations(ctx: TutorContext): string {
  const v = ctx.drawing.views;
  return [
    `长对正：主视图长 ${fmt(v.front.w)} = 俯视图长 ${fmt(v.top.w)} mm（X 方向一致）。`,
    `高平齐：主视图高 ${fmt(v.front.h)} = 左视图高 ${fmt(v.left.h)} mm（Z 方向一致）。`,
    `宽相等：俯视图宽 ${fmt(v.top.h)} = 左视图宽 ${fmt(v.left.w)} mm（Y 方向经 45° 转向线传递）。`,
  ].join('\n');
}

/** 短标签用于面板，完整问题用于辅助技术、对话与模型请求。 */
export function tutorPrompts(ctx: TutorContext) {
  const base = [
    { label: '当前步骤', question: '当前这一步在画什么？为什么这样画？' },
    { label: '实线或虚线', question: '选中的这条线为什么是实线或虚线？' },
    { label: '长对正 · 高平齐 · 宽相等', question: '长对正、高平齐、宽相等在本题如何体现？', wide: true },
    { label: '查找错因', question: '我画的第三视图可能错在哪里？' },
    { label: '给点提示', question: '给我一点提示，先不要直接给答案' },
    { label: '视图对应', question: '二维视图和三维形体是怎么对应的？' },
    { label: '学习建议', question: '给我针对本题的学习建议' },
  ];
  if (ctx.solver?.status === 'multiple') {
    base.splice(5, 0, { label: '多解差异', question: '本题为什么有多解？候选模型差异是什么？', wide: true });
  }
  return base;
}

export function recommendedQuestions(ctx: TutorContext): string[] {
  return tutorPrompts(ctx).map(p => p.question);
}

export function answerTutor(ctx: TutorContext, question: string, hintLevel = 1): TutorAnswer {
  const q = question.trim();
  const refs: string[] = [];
  const v = ctx.drawing.views;
  const sel = strokeOf(ctx, ctx.selectedStrokeId);
  const step = ctx.plan && ctx.currentStepIndex !== null ? ctx.plan.steps[ctx.currentStepIndex] ?? null : null;

  // 分层提示
  if (/提示|hint|想一想|引导/.test(q)) {
    const target = ctx.plan?.finalStrokes ?? [];
    if (hintLevel <= 1) {
      return {
        hintLevel: 1,
        refs,
        text: `先自己观察：已知${ctx.knownViews.map((k) => VIEW_NAME[k]).join('、')}中，哪些轮廓在${VIEW_NAME[ctx.targetView]}方向会被遮挡？数一数${VIEW_NAME[ctx.targetView]}应有几条虚线（本题标准答案含 ${target.filter((s) => s.type === 'hidden').length} 条虚线），再对照你的图。`,
      };
    }
    if (hintLevel === 2) {
      return {
        hintLevel: 2,
        refs,
        text: `再进一步：${VIEW_NAME[ctx.targetView]}的外轮廓尺寸应为 ${fmt(ctx.targetView === 'front' ? v.front.w : ctx.targetView === 'top' ? v.top.w : v.left.w)} × ${fmt(ctx.targetView === 'front' ? v.front.h : ctx.targetView === 'top' ? v.top.h : v.left.h)} mm（由三等关系确定）。虚线位置对应被遮挡棱边的高度/宽度，可从已知视图量取后投影过来。`,
      };
    }
    const first = target[0];
    return {
      hintLevel: 3,
      refs: first ? [`stroke#${first.id}`] : [],
      text: `最后一步具体化：${VIEW_NAME[ctx.targetView]}第一笔为${first ? first.label : '轮廓'}，起笔 (${fmt(first?.points[0]?.x ?? 0)}, ${fmt(first?.points[0]?.y ?? 0)})、收笔 (${fmt(first?.points[first.points.length - 1]?.x ?? 0)}, ${fmt(first?.points[first.points.length - 1]?.y ?? 0)})（视图局部坐标），线型${first?.type === 'hidden' ? '虚线' : first?.type === 'center' ? '点画线' : '粗实线'}。照此逐笔核对即可。`,
    };
  }

  // 多解差异
  if (/多解|候选|差异|唯一/.test(q)) {
    if (!ctx.solver || ctx.solver.candidates.length === 0) {
      return { refs, text: `当前求解判定为 ${ctx.solver?.status ?? '未求解'}：${ctx.solver?.message ?? '请先在求解工作台运行求解。'}${ctx.solver?.status === 'unique' ? ' 唯一候选意味着两视图+约束已足够确定立体。' : ''}` };
    }
    const lines = ctx.solver.candidates.map((c, i) => `候选${i + 1}：${c.family}${c.volumeMm3 !== undefined ? `，体积 ${fmt(c.volumeMm3)} mm³` : ''}${c.missingViewId ? `，缺失${VIEW_NAME[c.missingViewId]}为${c.missingView?.strokes.some((s) => s.closed && s.points.length >= 30) ? '含圆轮廓' : '矩形/多边形轮廓'}` : ''}。`);
    return {
      refs: ctx.solver.candidates.map((c) => c.id),
      text: `本题两视图不足以唯一确定立体（${ctx.solver.candidates.length} 个候选均通过重投影验证）：\n${lines.join('\n')}\n差异本质：缺失视图方向上的内部结构（孔/腔/台阶）未被已知视图约束。补充虚线、尺寸或特征约束可缩小候选。`,
    };
  }

  // 实虚线 / 错误前提纠正
  if (/实线|虚线|点画|为什么.*线|线型/.test(q)) {
    const s = sel ?? ctx.plan?.finalStrokes.find((x) => x.type === 'hidden') ?? ctx.plan?.finalStrokes[0] ?? null;
    if (!s) return { refs, text: '当前没有可分析的笔画：请先在图样中选中一条线或播放逐笔动画。' };
    const claimsSolid = /实线/.test(q) && !/虚线/.test(q);
    const claimsDashed = /虚线/.test(q) && !/实线/.test(q);
    const wrongPremise = (claimsSolid && s.type !== 'visible') || (claimsDashed && s.type !== 'hidden');
    refs.push(`stroke#${s.id}`);
    const premise = wrongPremise
      ? `先纠正前提：引擎判定该线为${s.type === 'hidden' ? '虚线' : s.type === 'center' ? '点画线' : '粗实线'}，并非你问题中假设的线型。`
      : '';
    return {
      refs,
      text: `${premise}${s.label}：${lineReason(s)}。${s.source3D && s.source3D.length > 0 ? `对应三维特征 x:${fmt(Math.min(...s.source3D.map((p) => p[0])))}→${fmt(Math.max(...s.source3D.map((p) => p[0])))}, y:${fmt(Math.min(...s.source3D.map((p) => p[1])))}→${fmt(Math.max(...s.source3D.map((p) => p[1])))}, z:${fmt(Math.min(...s.source3D.map((p) => p[2])))}→${fmt(Math.max(...s.source3D.map((p) => p[2])))} mm。` : ''}可见性由几何内核射线遮挡判定给出，不因个人画法改变。`,
    };
  }

  // 三等关系
  if (/长对正|高平齐|宽相等|三等|对齐/.test(q)) {
    return { refs: ['views'], text: `本题（${ctx.problemName}）的三等关系实测：\n${threeRelations(ctx)}\n作图时先画基准与投影连线，再按这三条关系落笔，可避免尺寸传错。` };
  }

  // 当前步骤
  if (/当前|这一步|步骤|在画什么/.test(q)) {
    if (!step) return { refs, text: '尚未定位到绘图步骤：请在逐笔动画中播放或点击某一步，我再解释该步。' };
    refs.push(`step#${step.index}`);
    return {
      refs,
      text: `第${step.index}步（${step.phase}）：${step.explanation}\n几何依据：起笔 (${fmt(step.from.x)}, ${fmt(step.from.y)}) → 收笔 (${fmt(step.to.x)}, ${fmt(step.to.y)})（图纸坐标），投影方向 (${step.projectionDir.join(',')})，线型${step.lineType === 'hidden' ? '虚线' : step.lineType === 'center' ? '点画线' : step.lineType === 'guide' ? '辅助线' : '粗实线'}。`,
    };
  }

  // 错误分析
  if (/错|错误|分析|不对/.test(q)) {
    if (ctx.quizWrongLabels.length === 0) {
      return { refs, text: `目前没有记录到你的自测错误。常见第三视图错误：漏画隐藏线（被遮挡棱边）、虚线误作实线、宽相等/高平齐传错尺寸、缺口方向镜像。本题标准${VIEW_NAME[ctx.targetView]}含 ${ (ctx.plan?.finalStrokes ?? []).filter((s) => s.type === 'hidden').length } 条虚线，可先自查数量与位置。` };
    }
    return {
      refs: ctx.quizWrongLabels,
      text: `你此前的错误选项涉及：${ctx.quizWrongLabels.join('、')}。\n对照标准答案：${VIEW_NAME[ctx.targetView]}应有 ${(ctx.plan?.finalStrokes ?? []).filter((s) => s.type === 'hidden').length} 条虚线、外轮廓 ${fmt(ctx.targetView === 'front' ? v.front.w : ctx.targetView === 'top' ? v.top.w : v.left.w)} × ${fmt(ctx.targetView === 'front' ? v.front.h : ctx.targetView === 'top' ? v.top.h : v.left.h)} mm。漏虚线=遮挡判断遗漏；虚线作实线=可见性误判；尺寸不符=三等关系传错；镜像=左右/前后方向反了。`,
    };
  }

  // 2D↔3D
  if (/三维|3D|立体|对应|关系/.test(q)) {
    const s = sel ?? ctx.plan?.finalStrokes[0] ?? null;
    return {
      refs: s ? [`stroke#${s.id}`] : [],
      text: `二维视图是三维形体沿观察方向的正投影：${VIEW_NAME[ctx.targetView]}沿 (${(ctx.plan?.steps[0]?.projectionDir ?? [0, 0, 1]).join(',')}) 方向投射。每条二维线对应三维的一条棱边或面的积聚：例如${s ? `选中线对应三维范围 x:${fmt(Math.min(...(s.source3D ?? [[0, 0, 0]]).map((p) => p[0])))}→${fmt(Math.max(...(s.source3D ?? [[0, 0, 0]]).map((p) => p[0])))} mm 等` : '选中一条线可查看其三维范围'}。平面平行于投影面时反映实形，垂直时积聚为线——这就是“矩形/圆/直线”背后的形体含义。`,
    };
  }

  // 学习建议
  if (/建议|学习|怎么练|计划/.test(q)) {
    const tips: string[] = [];
    tips.push(ctx.progress.solved ? '本题已掌握：建议换一道挑战级题（多解/内腔）训练约束推理。' : '本题尚未标记掌握：先跟逐笔动画画一遍第三视图，再自测。');
    if (ctx.quizWrongLabels.length > 0) tips.push(`针对你的错误（${ctx.quizWrongLabels.join('、')}）：重点复习遮挡判断与三等关系传递。`);
    if (ctx.solver?.status === 'multiple') tips.push('本题为多解案例：练习“补充哪个约束能唯一确定立体”的推理。');
    tips.push(`当前参数 ${Object.entries(ctx.params).map(([k, val]) => `${k}=${val}`).join(', ')}；改动参数后观察三视图与虚线数量变化，可加深投影理解。`);
    return { refs, text: tips.join('\n') };
  }

  // 兜底：上下文概览
  return {
    refs,
    text: `当前题目：${ctx.problemName}（${ctx.specId}）。已知${ctx.knownViews.map((k) => VIEW_NAME[k]).join('、')}，待求${VIEW_NAME[ctx.targetView]}；标准答案含 ${(ctx.plan?.finalStrokes ?? []).length} 条图线（其中虚线 ${(ctx.plan?.finalStrokes ?? []).filter((s) => s.type === 'hidden').length} 条）。求解判定：${ctx.solver?.status ?? '未求解'}。你可以问我：当前步骤、实虚线理由、三等关系、错误分析、分层提示、2D↔3D 关系、多解差异或学习建议。`,
  };
}