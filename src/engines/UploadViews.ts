import type { ViewGraphic } from '../core/exercise';
import type { DetectedSegment } from '../core/imagecv';
import { VIEW_META, type Point2, type Stroke2D, type ViewId } from '../core/types';
import { COMBO_META, type SolverInput, type ViewCombo } from './ThirdViewSolver';
import { assembleUploadContours } from './UploadContours';

export interface UploadLine extends DetectedSegment {
  id: number;
  view: ViewId;
  confirmed: boolean;
}
export interface Region { x: number; y: number; w: number; h: number }
export type UploadRegions = Record<ViewId, Region | null>;
export type PairChoice = ViewCombo | 'auto';

export function choosePair(choice: PairChoice, lines: UploadLine[]): ViewCombo | null {
  if (choice !== 'auto') return choice;
  const seen = new Set(lines.filter(s => s.kind !== 'center').map(s => s.view));
  return (Object.keys(COMBO_META) as ViewCombo[]).find(c => COMBO_META[c].known.every(v => seen.has(v))) ?? null;
}

// Editor updates are immutable. Reference edits must not enqueue another search,
// change its budget or invalidate the two confirmed inputs already in flight.
export function sameSolverLines(combo: ViewCombo, before: UploadLine[], after: UploadLine[]) {
  const known = (s: UploadLine) => s.view !== COMBO_META[combo].missing;
  const old = before.filter(known), next = after.filter(known);
  return old.length === next.length && old.every((s, i) => s === next[i]);
}

function toMillimeters(lines: UploadLine[], origin: Point2, scale: number): Stroke2D[] {
  return lines.map(s => ({
    id: s.id, view: s.view, closed: false, label: VIEW_META[s.view].title,
    type: s.kind === 'solid' ? 'visible' : s.kind === 'dashed' ? 'hidden' : 'center',
    points: [s.a, s.b].map(p => ({ x: (p.x - origin.x) * scale, y: (p.y - origin.y) * scale })),
  }));
}

function extent(strokes: Stroke2D[]) {
  let x = Infinity, y = Infinity, right = -Infinity, bottom = -Infinity;
  for (const s of strokes) for (const p of s.points) {
    if (!Number.isFinite(p.x) || !Number.isFinite(p.y)) return null;
    if (s.type === 'center') continue;
    x = Math.min(x, p.x); y = Math.min(y, p.y);
    right = Math.max(right, p.x); bottom = Math.max(bottom, p.y);
  }
  return Number.isFinite(right - x) && Number.isFinite(bottom - y)
    ? { x, y, w: right - x, h: bottom - y } : null;
}

// The detector rounds the crop origin to the nearest bitmap pixel. Only
// allow that raster rounding, never silently translate or trim old edges.
export function outsideRegion(line: UploadLine, region: Region | null) {
  if (!region || !(region.w > 0 && region.h > 0)) return true;
  return [line.a, line.b].some(p => !(p.x >= region.x - 0.5 && p.y >= region.y - 0.5 &&
    p.x <= region.x + region.w + 0.5 && p.y <= region.y + region.h + 0.5));
}

export function buildUploadViews(combo: ViewCombo, regions: UploadRegions, lines: UploadLine[], scale: number): SolverInput['views'] {
  const views: SolverInput['views'] = {};
  const spans = { L: 0, W: 0, H: 0 };
  const axes = { front: ['L', 'H'], top: ['L', 'W'], left: ['W', 'H'] } as const;
  const rangeError = '标定超出范围，请核对单位和端点。';
  if (!Number.isFinite(scale) || scale <= 0) throw new Error(rangeError);
  for (const v of COMBO_META[combo].known) {
    const name = VIEW_META[v].title;
    const r = regions[v], selected = lines.filter(s => s.view === v);
    if (!r || !(r.w > 0 && r.h > 0)) throw new Error(`请重新框选${name}。`);
    for (const line of selected) {
      if (outsideRegion(line, r)) throw new Error(`${name} #${line.id} 在框外，请调整选框或校正图线。`);
      if (Math.hypot(line.a.x - line.b.x, line.a.y - line.b.y) < 0.001) {
        throw new Error(`${name} #${line.id} 端点重合，请校正图线。`);
      }
    }
    const pending = selected.filter(s => !s.confirmed);
    if (pending.length) throw new Error(`${name}还有 ${pending.length} 条线待确认。`);
    if (!selected.some(s => s.kind !== 'center')) throw new Error(`${name}缺少图线。`);
    const strokes = toMillimeters(selected, r, scale);
    const box = extent(strokes);
    if (!box || !Number.isFinite(r.w * scale) || !Number.isFinite(r.h * scale)) throw new Error(rangeError);
    const [u, vAxis] = axes[v];
    spans[u] = Math.max(spans[u], box.w);
    spans[vAxis] = Math.max(spans[vAxis], box.h);
    views[v] = { graphic: { w: r.w * scale, h: r.h * scale, strokes }, mm: true };
  }
  // Guard the visual hull allocation before starting the worker. Do not count
  // the independent view towards the two-view grid.
  const cells = Object.values(spans).reduce((n, side) => n * Math.max(1, Math.ceil(side / 10)), 1);
  if (!Number.isSafeInteger(cells) || cells > 250_000) throw new Error('超过 25 万个网格单元，请核对标定。');
  for (const v of COMBO_META[combo].known) views[v]!.graphic = assembleUploadContours(views[v]!.graphic);
  return views;
}

export type ReviewReference =
  | { status: 'empty' | 'invalid' }
  | { status: 'outside'; id: number }
  | { status: 'pending'; count: number }
  | { status: 'ready'; graphic: ViewGraphic };

/** The independent drawing may be missing edges: compare raw measured lines
 * without closing or rescaling them. Crop margins and centre marks are not ink. */
export function reviewReference(view: ViewId, lines: UploadLine[], scale: number, region?: Region | null): ReviewReference {
  const reference = lines.filter(s => s.view === view);
  const pending = reference.filter(s => !s.confirmed).length;
  if (pending) return { status: 'pending', count: pending };
  const ink = reference.filter(s => s.kind !== 'center');
  if (!ink.length) return { status: 'empty' };
  const outside = region !== undefined && ink.find(line => outsideRegion(line, region));
  if (outside) return { status: 'outside', id: outside.id };
  if (!Number.isFinite(scale) || scale <= 0) return { status: 'invalid' };
  const strokes = toMillimeters(ink, { x: 0, y: 0 }, scale);
  const box = extent(strokes);
  if (!box || strokes.some(({ points: [a, b] }) => Math.hypot(a.x - b.x, a.y - b.y) <= 1e-6)) {
    return { status: 'invalid' };
  }
  for (const s of strokes) for (const p of s.points) {
    p.x -= box.x;
    p.y -= box.y;
  }
  return { status: 'ready', graphic: { w: box.w, h: box.h, strokes } };
}
