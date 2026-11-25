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

  /**
   * 形体三向范围：由全部笔画的 3D 源点求 min/max（真实几何量，非模板）。
   * 用于解释“为什么这条线不可见”——给出该棱边所在深度与形体深度范围。
   */
  const depthRange = (() => {
    const lo: Vec3 = [Infinity, Infinity, Infinity];
    const hi: Vec3 = [-Infinity, -Infinity, -Infinity];
    for (const s of drawing.strokes) {
      for (const p of s.source3D ?? []) {
        for (let k = 0; k < 3; k++) {
          lo[k] = Math.min(lo[k], p[k]);
          hi[k] = Math.max(hi[k], p[k]);
        }
      }
    }
    return [lo.map((v) => (isFinite(v) ? v : 0)), hi.map((v) => (isFinite(v) ? v : 0))] as [Vec3, Vec3];
  })();
  // 观察方向上的“由近及远”轴：前视沿 -Y（y 越大越靠后）、俯视沿 +Z（z 越小越靠后）、左视沿 -X
  const depthAxis: Record<ViewId, { axis: 0 | 1 | 2; near: 'min' | 'max' }> = {
    front: { axis: 1, near: 'min' },
    top: { axis: 2, near: 'max' },
    left: { axis: 0, near: 'min' },
  };
  const depthWord = (v: number) => v.toFixed(0);

  /** 绘图区域位置说明：不同目标视图的三等关系依据不同（避免自我指涉） */
  const layoutRelation: Record<ViewId, string> = {
    front:
      '主视图是表达形体的基准视图：左右反映长度、上下反映高度，先定它，俯视图与左视图再分别按“长对正”“高平齐”对过来',
    top: '俯视图画在主视图正下方，与主视图左右同宽（长对正），上下方向反映形体的前后深度',
    left: '左视图画在主视图正右方，与主视图上下同高（高平齐），左右方向反映形体的前后深度（宽相等，由45°线转向）',
  };

  // 1 绘图区域
  push({
    phase: 'layout', objectType: 'region',
    from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h },
    segments: [{ from: { x: region.x, y: region.y }, to: { x: region.x + region.w, y: region.y + region.h } }],
    view: targetView, projectionDir: dir, sourceView: null,
    feature: `${tName}绘图区域 ${region.w.toFixed(0)}×${region.h.toFixed(0)} mm`,
    intersections: [], lineType: 'guide', visibility: 'aux',
    explanation: `第1步·确定绘图区域：${tName}画在${VIEW_POS[targetView]}，宽 ${region.w.toFixed(0)} mm、高 ${region.h.toFixed(0)} mm。${layoutRelation[targetView]}。先框出这块区域，后面每一笔都落在里面。`,
    source3D: null, strokeId: null, closed: false, lengthMm: 2 * (region.w + region.h),
  });

  // 2/3 辅助线与45°
  const relevant = drawing.guides.filter((g) =>
    g.points.some((p) => p.x >= region.x - 0.5 && p.x <= region.x + region.w + 0.5 && p.y >= region.y - 0.5 && p.y <= region.y + region.h + 0.5),
  );
  const aligns = relevant.filter((g) => g.kind === 'align');
  // 45° 转向线与宽度传递线只在“需要把深度搬到另一视图”的目标视图中出现：
  // 求左视图（由俯视图搬深度）或求俯视图（由左视图搬深度）；主视图不需要，画了反而误导。
  const usesMiter = targetView === 'left' || targetView === 'top';
  const miters = usesMiter ? drawing.guides.filter((g) => g.kind === 'miter') : [];
  const transfers = usesMiter ? relevant.filter((g) => g.kind === 'transfer') : [];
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
    // 该传递线对应的深度：水平段起点在俯视图上距其顶边的距离（外包络为 0 与全宽）
    const depth = Math.abs(a.y - drawing.views.top.y);
    push({
      phase: 'miter', objectType: isMiter ? 'miter' : 'guide', from: a, to: b, segments: segs,
      view: targetView, projectionDir: dir, sourceView: 'top',
      feature: isMiter ? '45°转向线' : '宽度转移线', intersections: [], lineType: 'guide', visibility: 'aux',
      explanation: isMiter
        ? `第${steps.length + 1}步·45°转向线：${tName}要把深度画成水平方向，而${targetView === 'left' ? '俯视图把同一深度画成竖直方向' : '左视图把同一深度画成水平方向'}，两个方向不能直接搬。在两视图之间画一条与水平成 45° 的斜线当“镜子”，竖直量到的深度经它反射就变成水平距离——这就是“宽相等”的作图办法（GB 第一角画法）。`
        : `第${steps.length + 1}步·宽度转移（深度 ${depth.toFixed(0)} mm）：沿水平方向把${targetView === 'left' ? '俯视图' : '左视图'}中该深度的点引到 45° 线上，再从交点向${tName}作垂线，垂线所到位置就是该深度在${tName}中的位置。形体内部各条棱边的深度都按同一办法逐条转移，本图只画出外包络的转向线以免图面混乱。`,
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
  /**
   * 积聚性/实形说明：由该笔画的 3D 源棱边方向与已知视图投影方向的夹角判定。
   * 棱边平行于某视图的投影方向 → 在该视图积聚为一个点；垂直 → 在该视图反映实长。
   * 这是课程里“线面投影规律”的实际应用，不是套话。
   */
  const accumulationNote = (s: Stroke2D, refView: ViewId | null): string => {
    const src = s.source3D;
    if (!src || src.length < 2) return '';
    let vx = 0, vy = 0, vz = 0;
    for (let i = 0; i + 1 < src.length; i++) {
      vx += src[i + 1][0] - src[i][0];
      vy += src[i + 1][1] - src[i][1];
      vz += src[i + 1][2] - src[i][2];
    }
    const len = Math.hypot(vx, vy, vz);
    if (len < 1e-6) return '';
    const ux = vx / len, uy = vy / len, uz = vz / len;
    const hits: string[] = [];
    for (const v of knownViews) {
      const d = VIEW_DIRS[v];
      const c = Math.abs(ux * d[0] + uy * d[1] + uz * d[2]);
      const name = VIEW_META[v].title;
      if (c > 0.99) hits.push(`平行于${name}的投影方向，在${name}上积聚成一个点`);
      else if (c < 0.01) hits.push(`平行于${name}所在投影面，在${name}上反映实长`);
    }
    if (hits.length === 0) return '';
    const primary = hits.find((h, i) => knownViews[i] === refView) ?? hits[0];
    return `（${primary}——这就是积聚性与实形性的体现）`;
  };

  for (const { s, phase } of ordered) {
    const segs: { from: Point2; to: Point2 }[] = [];
    const n = s.points.length;
    const sc = s.closed ? n : n - 1;
    for (let i = 0; i < sc; i++) segs.push({ from: s.points[i], to: s.points[(i + 1) % n] });
    const a = s.points[0], b = s.points[n - 1];
    const ref = referenceFor(targetView, a, b, region);
    const inter = s.points.filter((p) => pts.some((q) => near(q, p)));
    const lineWord = s.type === 'hidden' ? '虚线（短画+间隔）' : s.type === 'center' ? '细点画线' : '粗实线';
    /**
     * 可见性理由：用该笔画自己的 3D 源点深度与形体深度范围作差，
     * 给出“被前方多少 mm 实体材料遮挡”的具体数值（真实几何量，非模板句）。
     */
    const src = s.source3D ?? [];
    const axis = depthAxis[targetView];
    let why: string;
    if (s.type === 'hidden' && src.length > 0) {
      const mid = src.reduce((acc, p) => acc + p[axis.axis], 0) / src.length;
      const nearFace = axis.near === 'min' ? depthRange[0][axis.axis] : depthRange[1][axis.axis];
      const behind = Math.abs(mid - nearFace);
      why =
        behind > 0.05
          ? `它位于观察方向 ${depthWord(mid)} mm 深处，而该形体内沿此方向最靠观察者的表面在 ${depthWord(nearFace)} mm（即它比前表面靠后 ${depthWord(behind)} mm）——视线先碰到形体前部才到达这条棱边，因此它不可见，按国标画虚线`
          : `它与最靠观察者的表面重合，但位于形体背光一侧被相邻表面遮挡，按国标画虚线`;
    } else if (s.type === 'center') {
      why = '它不是物体轮廓，而是对称轴/轴线的基准线，所以画细点画线';
    } else {
      why = '从观察方向看它没有被遮挡，是可见轮廓，所以画粗实线';
    }
    const phaseWord = PHASE_LABEL[phase];
    const explanation = s.type === 'center'
      ? `第${steps.length + 1}步·${phaseWord}：从 (${(a.x - region.x).toFixed(0)}, ${(a.y - region.y).toFixed(0)}) 起笔，向${dirWord(b.x - a.x, b.y - a.y)}画到 (${(b.x - region.x).toFixed(0)}, ${(b.y - region.y).toFixed(0)})。这是${s.label.replace(`${tName} · `, '')}，对应${source3DDesc(s)}。${why}。`
      : `第${steps.length + 1}步·${phaseWord}：从 (${(a.x - region.x).toFixed(0)}, ${(a.y - region.y).toFixed(0)}) 起笔，向${dirWord(b.x - a.x, b.y - a.y)}画到 (${(b.x - region.x).toFixed(0)}, ${(b.y - region.y).toFixed(0)})（坐标相对${tName}左上角）。这条线是${source3DDesc(s)}在${tName}上的正投影${accumulationNote(s, ref.sourceView)}；它对应已知${ref.sourceView ? VIEW_META[ref.sourceView].title : ''}的${ref.ref}，靠“${ref.relation}”定位。${why}，最终线型为${lineWord}。`;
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