/**
 * 三视图装配（第一角投影 GB，阶段05 升级）：
 *   主视图 (x, z) 左上；俯视图 (x, y) 在主视图正下方（长对正）；
 *   左视图 (-y, z) 在主视图正右方（高平齐）；俯视图高 = 左视图宽（宽相等）。
 * 布局偏移、投影连线（含 45° 辅助线）与尺寸标注全部由同一坐标映射/几何尺寸推导。
 *
 * 线段处理（阶段05）：初分可见/隐藏投影线段 → arrange2d 精确排列
 * （相交分割、共线重合区间按 GB 可见优先合并、BVH 深度遮挡复核与二分边界、重链化）。
 * 不再使用采样式重叠修剪，重合/相交区间为精确区间运算。
 */
import type { Dimension2D, Drawing2D, GuideLine, Point2, Stroke2D, Vec3, ViewId, ViewLayout } from './types';
import { VIEW_META, VIEW_ORDER } from './types';
import type { SolidMesh } from './solid';
import { extractViewPolylines, VIEW_DIRS } from './edges';
import { classifyViewPolylines } from './project';
import { arrangeView, type ProjSeg } from './arrange2d';
import { centerFeatures } from './centerlines';

type Mapper = (p: Vec3) => Point2;

/** 第一角投影坐标映射（统一比例 1:1 mm，视图间仅平移偏移） */
function mappers(mesh: SolidMesh): Record<ViewId, Mapper> {
  const { min, max } = mesh.bbox;
  return {
    front: (p) => ({ x: p[0] - min[0], y: max[2] - p[2] }),
    top: (p) => ({ x: p[0] - min[0], y: max[1] - p[1] }),
    left: (p) => ({ x: max[1] - p[1], y: max[2] - p[2] }),
  };
}

function dist2(a: Point2, b: Point2): number {
  return Math.hypot(a.x - b.x, a.y - b.y);
}

const TYPE_LABEL: Record<Stroke2D['type'], string> = {
  visible: '可见轮廓线（粗实线）',
  hidden: '不可见轮廓线（虚线）',
  center: '中心线（细点画线）',
};

export function buildDrawing(mesh: SolidMesh): Drawing2D {
  const { min, max } = mesh.bbox;
  const X = max[0] - min[0];
  const Y = max[1] - min[1];
  const Z = max[2] - min[2];
  const maxDim = Math.max(X, Y, Z, 1);
  const gap = Math.min(76, Math.max(46, maxDim * 0.42));
  const padL = 34, padT = 30, padR = 30, padB = 40;
  const maps = mappers(mesh);

  const offsets: Record<ViewId, Point2> = {
    front: { x: padL, y: padT },
    top: { x: padL, y: padT + Z + gap },
    left: { x: padL + X + gap, y: padT },
  };

  const strokes: Stroke2D[] = [];
  let nextId = 0;
  let edgeCount = 0;

  const addStroke = (
    view: ViewId,
    type: Stroke2D['type'],
    pts: Point2[],
    closed: boolean,
    source3D?: Vec3[],
  ) => {
    const off = offsets[view];
    const moved = pts.map((p) => ({ x: p.x + off.x, y: p.y + off.y }));
    strokes.push({
      id: nextId++,
      view,
      type,
      points: moved,
      closed,
      source3D,
      label: `${VIEW_META[view].title} · ${TYPE_LABEL[type]}`,
    });
  };

  for (const view of VIEW_ORDER) {
    const polylines = extractViewPolylines(mesh, view);
    for (const pl of polylines) edgeCount += pl.closed ? pl.points.length : pl.points.length - 1;
    const { visible, hidden } = classifyViewPolylines(mesh, polylines, view);
    const map = maps[view];

    const segs: ProjSeg[] = [];
    const pushSegs = (pls: typeof visible, type: ProjSeg['type']): void => {
      for (const pl of pls) {
        const n = pl.points.length;
        const segCount = pl.closed ? n : n - 1;
        for (let i = 0; i < segCount; i++) {
          const a3 = pl.points[i];
          const b3 = pl.points[(i + 1) % n];
          segs.push({ a: map(a3), b: map(b3), type, sa: a3, sb: b3 });
        }
      }
    };
    pushSegs(visible, 'visible');
    pushSegs(hidden, 'hidden');
    const arranged = arrangeView(mesh, view, segs);
    for (const pl of arranged.visible) addStroke(view, 'visible', pl.points, pl.closed, pl.source);
    for (const pl of arranged.hidden) addStroke(view, 'hidden', pl.points, pl.closed, pl.source);
  }

  // 中心线：解析图元轴线元数据 + 单元复体占用集合派生的封闭贯通孔轴线（同一几何源）
  const features = [...centerFeatures(mesh.operations), ...(mesh.centerSeeds ?? [])];
  const centerSeen = new Set<string>();
  for (const view of VIEW_ORDER) {
    const map = maps[view];
    const dir = VIEW_DIRS[view];
    for (const f of features) {
      const parallel =
        f.kind === 'sphere' ||
        (f.axis && Math.abs(f.axis[0] * dir[0] + f.axis[1] * dir[1] + f.axis[2] * dir[2]) > 0.99);
      if (parallel) {
        const c = map(f.center);
        const arm = f.radius * 1.22;
        const arms: [Point2, Point2][] = [
          [{ x: c.x - arm, y: c.y }, { x: c.x + arm, y: c.y }],
          [{ x: c.x, y: c.y - arm }, { x: c.x, y: c.y + arm }],
        ];
        for (const [a, b] of arms) {
          const sig = `c_${view}_${Math.round(a.x * 50)}_${Math.round(a.y * 50)}_${Math.round(b.x * 50)}_${Math.round(b.y * 50)}`;
          if (centerSeen.has(sig)) continue;
          centerSeen.add(sig);
          addStroke(view, 'center', [a, b], false, [f.center]);
        }
      } else if (f.a && f.b) {
        const a = map(f.a);
        const b = map(f.b);
        const len = dist2(a, b);
        if (len < 1e-6) continue;
        const ux = (b.x - a.x) / len;
        const uy = (b.y - a.y) / len;
        const ext = Math.max(2, len * 0.1);
        const p = { x: a.x - ux * ext, y: a.y - uy * ext };
        const q = { x: b.x + ux * ext, y: b.y + uy * ext };
        const sig = `c_${view}_${Math.round(p.x * 50)}_${Math.round(p.y * 50)}_${Math.round(q.x * 50)}_${Math.round(q.y * 50)}`;
        if (centerSeen.has(sig)) continue;
        centerSeen.add(sig);
        addStroke(view, 'center', [p, q], false, [f.a, f.b]);
      }
    }
  }

  // 投影连线 + 45° 辅助线（宽相等传递）
  const guides: GuideLine[] = [];
  const fx = padL, fy = padT;
  const tx = padL, ty = padT + Z + gap;
  const lx = padL + X + gap, ly = padT;
  guides.push({ kind: 'align', points: [{ x: fx, y: fy + Z }, { x: tx, y: ty }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy + Z }, { x: tx + X, y: ty }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy }, { x: lx, y: ly }] });
  guides.push({ kind: 'align', points: [{ x: fx + X, y: fy + Z }, { x: lx, y: ly + Z }] });
  const miterExt = Y + 6;
  guides.push({
    kind: 'miter',
    points: [{ x: lx, y: ty }, { x: lx + miterExt, y: ty + miterExt }],
  });
  /**
   * 宽度传递线（45° 转向作图）：只画前后外包络两条（d=0 与 d=Y）。
   * 形体内部棱边的深度按同一 45° 办法转移，但逐条画出会让图面变成线网，
   * 违反 GB 图面清晰要求，也不利于动画节奏（实测会把首个笔画推后十几秒）；
   * 因此内部转移在讲解文字中如实说明“方法相同、本图未逐条画出”。
   */
  for (const d of [0, Y]) {
    guides.push({
      kind: 'transfer',
      points: [{ x: fx + X, y: ty + d }, { x: lx + d, y: ty + d }],
    });
    guides.push({
      kind: 'transfer',
      points: [{ x: lx + d, y: ty + d }, { x: lx + d, y: ly + Z }],
    });
  }

  // 尺寸标注（阶段05）：数值来自几何包围盒（mm），位置由视图布局推导
  const dimensions: Dimension2D[] = [
    { view: 'front', p: { x: fx, y: fy + Z }, q: { x: fx + X, y: fy + Z }, value: X, place: 'below' },
    { view: 'front', p: { x: fx, y: fy }, q: { x: fx, y: fy + Z }, value: Z, place: 'left' },
    { view: 'top', p: { x: tx + X, y: ty }, q: { x: tx + X, y: ty + Y }, value: Y, place: 'right' },
    { view: 'left', p: { x: lx, y: ly + Z }, q: { x: lx + Y, y: ly + Z }, value: Y, place: 'below' },
  ];

  const views: Record<ViewId, ViewLayout> = {
    front: { id: 'front', x: fx, y: fy, w: X, h: Z, ...VIEW_META.front },
    top: { id: 'top', x: tx, y: ty, w: X, h: Y, ...VIEW_META.top },
    left: { id: 'left', x: lx, y: ly, w: Y, h: Z, ...VIEW_META.left },
  };

  // 逐笔顺序：先中心线 → 可见轮廓（先主后俯左，先长后短）→ 虚线
  const lenOf = (s: Stroke2D) => {
    let len = 0;
    const n = s.points.length;
    const segCount = s.closed ? n : n - 1;
    for (let i = 0; i < segCount; i++) len += dist2(s.points[i], s.points[(i + 1) % n]);
    return len;
  };
  const order: number[] = [];
  const byType = (t: Stroke2D['type']) =>
    strokes
      .filter((s) => s.type === t)
      .sort((a, b) => VIEW_ORDER.indexOf(a.view) - VIEW_ORDER.indexOf(b.view) || lenOf(b) - lenOf(a))
      .map((s) => s.id);
  order.push(...byType('center'), ...byType('visible'), ...byType('hidden'));

  return {
    strokes,
    order,
    guides,
    dimensions,
    views,
    width: padL + X + gap + Y + padR + 18,
    height: padT + Z + gap + Y + padB + 14,
    stats: {
      triangles: mesh.triangles.length / 3,
      edges: edgeCount,
      visibleStrokes: strokes.filter((s) => s.type === 'visible').length,
      hiddenStrokes: strokes.filter((s) => s.type === 'hidden').length,
      centerStrokes: strokes.filter((s) => s.type === 'center').length,
    },
  };
}