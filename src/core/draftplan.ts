/**
 * 阶段07 — 结构化逐笔绘图计划（可解释动画的唯一数据源）。
 *
 * 计划完全由真实三视图（统一几何源 + 正投影 + 验证结果）派生：
 * 目标视图的每条标准图线 → 一个绘图步骤；辅助线/45°/交点/清理步骤来自
 * drawing.guides 与视图布局的实算交点。不存在与计算结果无关的固定动画。
 *
 * 教学顺序：确定绘图区域 → 投影辅助线 → 45°转向线转移宽度 → 关键交点 →
 * 中心线基准 → 主要轮廓 → 内部棱边 → 隐藏线 → 清理辅助线形成标准视图。
 */
import type { Drawing2D, Point2, Stroke2D, Vec3, ViewId } from './types';
import { VIEW_META } from './types';
import { VIEW_DIRS } from './edges';
import type { GuideLine } from './types';

export type DraftPhase = 'layout' | 'guides' | 'miter' | 'points' | 'center' | 'outline' | 'internal' | 'hidden' | 'cleanup';
export type DraftObjectType = 'region' | 'guide' | 'miter' | 'point' | 'stroke' | 'cleanup';

export interface DraftStep {
  index: number;
  phase: DraftPhase;
  objectType: DraftObjectType;
  /** 起点/终点（图纸绝对坐标 mm） */
  from: Point2;
  to: Point2;
  /** 逐段坐标（stroke 步骤为折线各段；其余为单段） */
  segments: { from: Point2; to: Point2 }[];
  view: ViewId;
  projectionDir: Vec3;
  sourceView: ViewId | null;
  feature: string;
  intersections: Point2[];
  lineType: 'visible' | 'hidden' | 'center' | 'guide';
  visibility: 'visible' | 'hidden' | 'aux';
  explanation: string;
  source3D: Vec3[] | null;
  strokeId: number | null;
  closed: boolean;
  lengthMm: number;
}

export interface DraftPlan {
  targetView: ViewId;
  knownViews: ViewId[];
  steps: DraftStep[];
  /** 标准投影结果（目标视图全部图线）——末帧一致性基准 */
  finalStrokes: Stroke2D[];
  region: { x: number; y: number; w: number; h: number };
  guides: GuideLine[];
}

const VIEW_POS: Record<ViewId, string> = {
  front: '图纸左上方',
  top: '主视图正下方',
  left: '主视图正右方',
};

function dirWord(dx: number, dy: number): string {
  if (Math.abs(dx) >= Math.abs(dy)) return dx >= 0 ? '右' : '左';
  return dy >= 0 ? '下' : '上';
}

function segLen(a: Point2, b: Point2): number {
  return Math.hypot(b.x - a.x, b.y - a.y);
}

function polyLen(pts: Point2[], closed: boolean): number {
  let l = 0;
  const n = pts.length;
  const sc = closed ? n : n - 1;
  for (let i = 0; i < sc; i++) l += segLen(pts[i], pts[(i + 1) % n]);
  return l;
}

/** 线段交点（含端点接触），返回交点或 null */
function intersect(p1: Point2, p2: Point2, p3: Point2, p4: Point2): Point2 | null {
  const d1x = p2.x - p1.x, d1y = p2.y - p1.y;
  const d2x = p4.x - p3.x, d2y = p4.y - p3.y;
  const den = d1x * d2y - d1y * d2x;
  if (Math.abs(den) < 1e-9) return null;
  const t = ((p3.x - p1.x) * d2y - (p3.y - p1.y) * d2x) / den;
  const u = ((p3.x - p1.x) * d1y - (p3.y - p1.y) * d1x) / den;
  if (t < -1e-6 || t > 1 + 1e-6 || u < -1e-6 || u > 1 + 1e-6) return null;
  return { x: p1.x + t * d1x, y: p1.y + t * d1y };
}

function guideSegs(g: GuideLine): { from: Point2; to: Point2 }[] {
  const out: { from: Point2; to: Point2 }[] = [];
  for (let i = 0; i + 1 < g.points.length; i++) out.push({ from: g.points[i], to: g.points[i + 1] });
  return out;
}

function near(a: Point2, b: Point2, tol = 0.05): boolean {
  return Math.hypot(a.x - b.x, a.y - b.y) < tol;
}

function source3DDesc(s: Stroke2D): string {
  if (!s.source3D || s.source3D.length === 0) return '投影轮廓';
  const xs = s.source3D.map((p) => p[0]);
  const ys = s.source3D.map((p) => p[1]);
  const zs = s.source3D.map((p) => p[2]);
  const span = (v: number[]): string => {
    const lo = Math.min(...v), hi = Math.max(...v);
    return hi - lo < 1e-6 ? `${lo.toFixed(0)}` : `${lo.toFixed(0)}→${hi.toFixed(0)}`;
  };
  return `三维棱边/面边界（x:${span(xs)}, y:${span(ys)}, z:${span(zs)} mm）`;
}

/** 目标视图线段对应的已知视图参考与投影关系 */
function referenceFor(target: ViewId, a: Point2, b: Point2, region: { x: number; y: number; w: number; h: number }): { sourceView: ViewId | null; relation: string; ref: string } {
  const horizontal = Math.abs(b.y - a.y) < 1e-6;
  const vertical = Math.abs(b.x - a.x) < 1e-6;
  if (target === 'left') {
    if (horizontal) {
      const z = region.h - (a.y - region.y);
      return { sourceView: 'front', relation: '高平齐', ref: `主视图高度 z=${z.toFixed(0)} mm 处的水平线` };
    }
    if (vertical) {
      const y = region.w - (a.x - region.x);
      return { sourceView: 'top', relation: '宽相等（经45°转向线）', ref: `俯视图宽度 y=${y.toFixed(0)} mm 处的竖直线` };
    }
    return { sourceView: 'front', relation: '高平齐/宽相等', ref: '主视图与俯视图的对应轮廓' };
  }
  if (target === 'top') {
    if (horizontal) {
      const y = region.h - (a.y - region.y);
      return { sourceView: 'left', relation: '宽相等（经45°转向线）', ref: `左视图宽度 y=${y.toFixed(0)} mm 处的竖直线` };
    }
    if (vertical) {
      const x = a.x - region.x;
      return { sourceView: 'front', relation: '长对正', ref: `主视图长度 x=${x.toFixed(0)} mm 处的竖直线` };
    }
    return { sourceView: 'front', relation: '长对正', ref: '主视图对应轮廓' };
  }
  // front
  if (horizontal) {
    const z = region.h - (a.y - region.y);
    return { sourceView: 'left', relation: '高平齐', ref: `左视图高度 z=${z.toFixed(0)} mm 处的水平线` };
  }
  if (vertical) {
    const x = a.x - region.x;
    return { sourceView: 'top', relation: '长对正', ref: `俯视图长度 x=${x.toFixed(0)} mm 处的竖直线` };
  }
  return { sourceView: 'top', relation: '长对正', ref: '俯视图对应轮廓' };
}

const PHASE_LABEL: Record<DraftPhase, string> = {
  layout: '确定绘图区域',
  guides: '建立投影辅助线',
  miter: '45°转向线转移宽度',
  points: '确定关键交点',
  center: '画中心线基准',
  outline: '绘制主要轮廓',
  internal: '绘制内部棱边',
  hidden: '补充隐藏线',
  cleanup: '清理辅助线',
};

export function buildDraftPlan(drawing: Drawing2D, targetView: ViewId): DraftPlan {
  const region = drawing.views[targetView];
  const knownViews = (['front', 'top', 'left'] as ViewId[]).filter((v) => v !== targetView);
  const targetStrokes = drawing.strokes.filter((s) => s.view === targetView);
  const steps: DraftStep[] = [];
  const push = (s: Omit<DraftStep, 'index'>): void => {
    steps.push({ ...s, index: steps.length + 1 });
  };
  const dir = VIEW_DIRS[targetView];
  const tName = VIEW_META[targetView].title;

  // 1 绘图区域
  push({
    phase: 'layout', objectType: 'region',
    from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h },
    segments: [{ from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h } }],
    view: targetView, projectionDir: dir, sourceView: null,
    feature: `${tName}绘图区域 ${region.w.toFixed(0)}×${region.h.toFixed(0)} mm`,
    intersections: [], lineType: 'guide', visibility: 'aux',
    explanation: `第1步·确定绘图区域：${tName}画在${VIEW_POS[targetView]}，宽 ${region.w.toFixed(0)} mm、高 ${region.h.toFixed(0)} mm。位置不是随便放的：它与主视图高平齐、与俯视图宽相等（长对正由主俯保证）。先框出这块区域，后面每一笔都落在里面。`,
    source3D: null, strokeId: null, closed: false, lengthMm: 2 * (region.w + region.h),
  });

  // 2/3 辅助线与45°
  const relevant = drawing.guides.filter((g) =>
    g.points.some((p) => p.x >= region.x - 0.5 && p.x <= region.x + region.w + 0.5 && p.y >= region.y - 0.5 && p.y <= region.y + region.h + 0.5),
  );
  const aligns = relevant.filter((g) => g.kind === 'align');
  const miters = drawing.guides.filter((g) => g.kind === 'miter');
  const transfers = relevant.filter((g) => g.kind === 'transfer');
  for (const g of aligns) {
    const segs = guideSegs(g);
    const a = segs[0].from, b = segs[segs.length - 1].to;
    push({
      phase: 'guides', objectType: 'guide', from: a, to: b, segments: segs,
      view: targetView, projectionDir: dir, sourceView: knownViews[0],
      feature: '投影辅助线（对齐已知视图）', intersections: [], lineType: 'guide', visibility: 'aux',
      explanation: `第${steps.length + 1}步·建立投影辅助线：从已知视图向${tName}引一条细辅助线（${dirWord(b.x - a.x, b.y - a.y)}方向），把已知视图的尺寸“对”过来，保证三等关系。辅助线是脚手架，最后一步会擦掉。`,
      source3D: null, strokeId: null, closed: false, lengthMm: polyLen(g.points, false),
    });
  }
  for (const g of [...miters, ...transfers]) {
    const segs = guideSegs(g);
    const a = segs[0].from, b = segs[segs.length - 1].to;
    const isMiter = g.kind === 'miter';
    push({
      phase: 'miter', objectType: isMiter ? 'miter' : 'guide', from: a, to: b, segments: segs,
      view: targetView, projectionDir: dir, sourceView: 'top',
      feature: isMiter ? '45°转向线' : '宽度转移线', intersections: [], lineType: 'guide', visibility: 'aux',
      explanation: isMiter
        ? `第${steps.length + 1}步·45°转向线：俯视图的宽度是水平方向量的，${tName}的宽度却是竖直方向，不能直接搬。画一条45°斜线当“镜子”，把水平宽度转成竖直宽度，这就是宽相等的作图办法。`
        : `第${steps.length + 1}步·宽度转移：沿45°线把俯视图量到的宽度水平/竖直引到${tName}，交点就是轮廓该到的位置。`,
      source3D: null, strokeId: null, closed: false, lengthMm: polyLen(g.points, false),
    });
  }

  // 4 关键交点：辅助线之间 & 辅助线与区域边界
  const allGuideSegs = [...aligns, ...miters, ...transfers].flatMap(guideSegs);
  const boundary: { from: Point2; to: Point2 }[] = [
    { from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y } },
    { from: { x: region.x + region.w, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h } },
    { from: { x: region.x + region.w, y: region.y + region.h }, to: { x: region.x, y: region.y + region.h } },
    { from: { x: region.x, y: region.y + region.h }, to: { x: region.x, y: region.y } },
  ];
  const pts: Point2[] = [];
  const addPt = (p: Point2 | null): void => {
    if (!p) return;
    if (p.x < region.x - 0.5 || p.x > region.x + region.w + 0.5 || p.y < region.y - 0.5 || p.y > region.y + region.h + 0.5) return;
    if (pts.some((q) => near(q, p))) return;
    pts.push(p);
  };
  for (let i = 0; i < allGuideSegs.length; i++) {
    for (let j = i + 1; j < allGuideSegs.length; j++) addPt(intersect(allGuideSegs[i].from, allGuideSegs[i].to, allGuideSegs[j].from, allGuideSegs[j].to));
    for (const b of boundary) addPt(intersect(allGuideSegs[i].from, allGuideSegs[i].to, b.from, b.to));
  }
  for (const p of pts.slice(0, 12)) {
    push({
      phase: 'points', objectType: 'point', from: p, to: p, segments: [{ from: p, to: p }],
      view: targetView, projectionDir: dir, sourceView: knownViews[0],
      feature: `关键交点 (${(p.x - region.x).toFixed(0)}, ${(p.y - region.y).toFixed(0)})`,
      intersections: [p], lineType: 'guide', visibility: 'aux',
      explanation: `第${steps.length + 1}步·定关键交点：辅助线相交于 (${(p.x - region.x).toFixed(0)}, ${(p.y - region.y).toFixed(0)})（相对${tName}左上角）。这个点是轮廓线的起笔或收笔位置，先点出来，后面连线就不会画偏。`,
      source3D: null, strokeId: null, closed: false, lengthMm: 0,
    });
  }

  // 5-8 图线步骤：中心线 → 主要轮廓（闭合可见）→ 内部棱边（开放可见）→ 隐藏线
  const ordered: { s: Stroke2D; phase: DraftPhase }[] = [
    ...targetStrokes.filter((s) => s.type === 'center').map((s) => ({ s, phase: 'center' as DraftPhase })),
    ...targetStrokes.filter((s) => s.type === 'visible' && s.closed).map((s) => ({ s, phase: 'outline' as DraftPhase })),
    ...targetStrokes.filter((s) => s.type === 'visible' && !s.closed).map((s) => ({ s, phase: 'internal' as DraftPhase })),
    ...targetStrokes.filter((s) => s.type === 'hidden').map((s) => ({ s, phase: 'hidden' as DraftPhase })),
  ];
  for (const { s, phase } of ordered) {
    const segs: { from: Point2; to: Point2 }[] = [];
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) segs.push({ from: s.points[i], to: s.points[(i + 1) % n] });
    const a = s.points[0], b = s.points[n - 1];
    const ref = referenceFor(targetView, a, b, region);
    const inter = s.points.filter((p) => pts.some((q) => near(q, p)));
    const lineWord = s.type === 'hidden' ? '虚线（短画+间隔）' : s.type === 'center' ? '细点画线' : '粗实线';
    const why = s.type === 'hidden'
      ? '从观察方向看它被前面的实体挡住，看不见，所以按国标画虚线'
      : s.type === 'center'
        ? '它不是物体轮廓，而是对称轴/轴线的基准线，所以画细点画线'
        : '从观察方向看它没有被遮挡，是可见轮廓，所以画粗实线';
    const phaseWord = PHASE_LABEL[phase];
    const explanation = s.type === 'center'
      ? `第${steps.length + 1}步·${phaseWord}：从 (${(a.x - region.x).toFixed(0)}, ${(a.y - region.y).toFixed(0)}) 起笔，向${dirWord(b.x - a.x, b.y - a.y)}画到 (${(b.x - region.x).toFixed(0)}, ${(b.y - region.y).toFixed(0)})。这是${s.label.replace(`${tName} · `, '')}，对应${source3DDesc(s)}。${why}。`
      : `第${steps.length + 1}步·${phaseWord}：从 (${(a.x - region.x).toFixed(0)}, ${(a.y - region.y).toFixed(0)}) 起笔，向${dirWord(b.x - a.x, b.y - a.y)}画到 (${(b.x - region.x).toFixed(0)}, ${(b.y - region.y).toFixed(0)})（坐标相对${tName}左上角）。这条线是${source3DDesc(s)}在${tName}上的正投影；它对应已知${ref.sourceView ? VIEW_META[ref.sourceView].title : ''}的${ref.ref}，靠“${ref.relation}”定位。${why}，最终线型为${lineWord}。`;
    push({
      phase, objectType: 'stroke', from: a, to: b, segments: segs,
      view: targetView, projectionDir: dir, sourceView: ref.sourceView,
      feature: `${s.label.replace(`${tName} · `, '')} · ${source3DDesc(s)}`,
      intersections: inter, lineType: s.type, visibility: s.type === 'hidden' ? 'hidden' : 'visible',
      explanation, source3D: s.source3D ?? null, strokeId: s.id, closed: s.closed, lengthMm: polyLen(s.points, s.closed),
    });
  }

  // 9 清理
  push({
    phase: 'cleanup', objectType: 'cleanup',
    from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h },
    segments: [], view: targetView, projectionDir: dir, sourceView: null,
    feature: '擦除辅助线，保留标准图线', intersections: [], lineType: 'guide', visibility: 'aux',
    explanation: `第${steps.length + 1}步·清理辅助线：擦掉投影连线、45°转向线和交点标记，只保留标准图线——粗实线=可见轮廓、虚线=不可见轮廓、细点画线=中心线。擦完后的图样与标准投影逐线一致，可以照着检查自己画的每一笔。`,
    source3D: null, strokeId: null, closed: false, lengthMm: 0,
  });

  return {
    targetView,
    knownViews,
    steps,
    finalStrokes: targetStrokes,
    region: { x: region.x, y: region.y, w: region.w, h: region.h },
    guides: drawing.guides,
  };
}

export { PHASE_LABEL };