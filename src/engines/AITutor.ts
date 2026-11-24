/**
 * AITutor — 智能讲解引擎（规则式，数据驱动，非伪造 AI）。
 * 讲解步骤由统一几何源的真实数据推导：模型构成、中心线/轮廓/虚线笔画统计、
 * 三等关系数值、模型自带知识点。每步可关联时间轴笔画（点击定位动画）。
 * 大模型增强讲解为后续阶段（UI 明确标注"规则引擎 · AI 增强 开发中"）。
 */
import type { Drawing2D, SolidSpec, Stroke2D, ViewId } from './spec';
import { VIEW_ORDER, VIEW_META } from './spec';

export interface TutorStep {
  key: string;
  title: string;
  body: string;
  /** 该步骤对应的笔画筛选条件（用于点击定位与高亮联动）；null = 概述步 */
  match: ((s: Stroke2D) => boolean) | null;
}

const VIEW_NAME: Record<ViewId, string> = { front: '主视图', top: '俯视图', left: '左视图' };

function viewStats(drawing: Drawing2D, view: ViewId) {
  const strokes = drawing.strokes.filter((s) => s.view === view);
  return {
    visible: strokes.filter((s) => s.type === 'visible').length,
    hidden: strokes.filter((s) => s.type === 'hidden').length,
    center: strokes.filter((s) => s.type === 'center').length,
  };
}

export function generateLesson(spec: SolidSpec, params: Record<string, number>, drawing: Drawing2D): TutorStep[] {
  const steps: TutorStep[] = [];
  const v = drawing.views;
  const f = viewStats(drawing, 'front');
  const t = viewStats(drawing, 'top');
  const l = viewStats(drawing, 'left');

  // 1. 识形：由运算序列说明模型构成
  const paramText = spec.params.map((p) => `${p.label.replace(/\s+/g, '')}=${params[p.key]}${p.unit ?? ''}`).join('，');
  steps.push({
    key: 'identify',
    title: '识形：分析几何构成',
    body: `${spec.name}（${spec.category}，难度${'★'.repeat(spec.difficulty)}）。当前参数：${paramText}。${spec.description}读图先从反映形状特征最明显的视图入手。`,
    match: null,
  });

  // 2. 基准：中心线（对应时间轴第一批笔画）
  const centerTotal = f.center + t.center + l.center;
  steps.push({
    key: 'datum',
    title: '画基准：中心线与轴线',
    body:
      centerTotal > 0
        ? `先布置基准。本图共 ${centerTotal} 条细点画线（主${f.center}/俯${t.center}/左${l.center}）：圆的对称中心十字、回转体轴线。中心线超出轮廓约 2–5 mm，是后续量取尺寸的基准。`
        : '本模型无圆与回转结构，不画中心线，直接从主要轮廓开始。',
    match: (s) => s.type === 'center',
  });

  // 3. 逐视图轮廓
  const visText = VIEW_ORDER.map((view) => {
    const st = viewStats(drawing, view);
    const lay = v[view];
    return `${VIEW_NAME[view]}（${lay.w.toFixed(0)}×${lay.h.toFixed(0)} mm，粗实线 ${st.visible} 笔）`;
  }).join('；');
  steps.push({
    key: 'outline',
    title: '画主要可见轮廓（先整体后细节）',
    body: `按三等关系布图：${visText}。${'长对正：主俯长度相等；高平齐：主左高度相等；宽相等：俯左宽度经 45° 辅助线传递。'}`,
    match: (s) => s.type === 'visible',
  });

  // 4. 虚线
  const hiddenTotal = f.hidden + t.hidden + l.hidden;
  const hiddenDetail = VIEW_ORDER.filter((view) => viewStats(drawing, view).hidden > 0)
    .map((view) => `${VIEW_NAME[view]}${viewStats(drawing, view).hidden} 笔`)
    .join('、');
  steps.push({
    key: 'hidden',
    title: '补虚线：不可见轮廓',
    body:
      hiddenTotal > 0
        ? `被遮挡的轮廓画虚线（GB 线型 5:3 短画）：共 ${hiddenTotal} 笔（${hiddenDetail}）。虚线同样满足三等关系；与粗实线重合时按可见优先省略。`
        : '本模型各方向轮廓均可见，无虚线（光滑曲面或全部外凸结构）。',
    match: (s) => s.type === 'hidden',
  });

  // 5. 检查：三等关系实测数值
  steps.push({
    key: 'check',
    title: '检查：三等关系实测',
    body: `长对正：主视图宽 ${v.front.w.toFixed(1)} = 俯视图宽 ${v.top.w.toFixed(1)} mm；高平齐：主视图高 ${v.front.h.toFixed(1)} = 左视图高 ${v.left.h.toFixed(1)} mm；宽相等：俯视图高 ${v.top.h.toFixed(1)} = 左视图宽 ${v.left.w.toFixed(1)} mm。逐笔动画即按此流程演示。`,
    match: null,
  });

  return steps;
}

/** 当前绘制笔画对应的讲解步骤序号（无匹配返回 null） */
export function stepIndexForStroke(steps: TutorStep[], stroke: Stroke2D | null): number | null {
  if (!stroke) return null;
  for (let i = 0; i < steps.length; i++) {
    if (steps[i].match?.(stroke)) return i;
  }
  return null;
}
