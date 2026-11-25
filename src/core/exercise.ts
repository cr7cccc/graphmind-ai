/**
 * 补画第三视图练习引擎。
 * 题目与全部候选答案均由统一几何内核实时生成：正确项 = 真实投影；
 * 干扰项 = 参数扰动后的真实投影（数学上有效但与已知两视图不一致）。禁止伪造图样。
 */
import type { Drawing2D, Point2, Stroke2D, ViewId } from './types';
import { buildSolid } from './solid';
import { buildDrawing } from './drawing';
import { MODEL_LIBRARY, defaultParams } from './library';
import type { SolidSpec } from './types';

export interface ViewGraphic {
  strokes: Stroke2D[];
  w: number;
  h: number;
}

export interface ExerciseOption {
  key: string;
  graphic: ViewGraphic;
  correct: boolean;
}

export interface Exercise {
  specId: string;
  name: string;
  targetView: ViewId;
  knownViews: ViewId[];
  known: Partial<Record<ViewId, ViewGraphic>>;
  options: ExerciseOption[];
  explanation: string;
}

const clamp = (v: number, lo: number, hi: number) => Math.min(hi, Math.max(lo, v));

/** 从完整三视图中提取单个视图（局部坐标，归零） */
const viewCache = new WeakMap<Drawing2D, Map<ViewId, ViewGraphic>>();

/** 阶段13：同一 Drawing2D 的视图提取结果缓存（避免重复投影后处理） */
export function extractView(d: Drawing2D, view: ViewId): ViewGraphic {
  let m = viewCache.get(d);
  if (!m) { m = new Map(); viewCache.set(d, m); }
  const hit = m.get(view);
  if (hit) return hit;
  const made = extractViewUncached(d, view);
  m.set(view, made);
  return made;
}

function extractViewUncached(d: Drawing2D, view: ViewId): ViewGraphic {
  const off = d.views[view];
  const strokes = d.strokes
    .filter((s) => s.view === view)
    .map((s) => ({ ...s, points: s.points.map((p) => ({ x: p.x - off.x, y: p.y - off.y })) }));
  let minX = Infinity, minY = Infinity, maxX = -Infinity, maxY = -Infinity;
  for (const s of strokes) {
    for (const p of s.points) {
      minX = Math.min(minX, p.x);
      minY = Math.min(minY, p.y);
      maxX = Math.max(maxX, p.x);
      maxY = Math.max(maxY, p.y);
    }
  }
  if (!isFinite(minX)) {
    minX = minY = 0;
    maxX = maxY = 1;
  }
  const norm = strokes.map((s) => ({ ...s, points: s.points.map((p) => ({ x: p.x - minX, y: p.y - minY })) }));
  return { strokes: norm, w: Math.max(1, maxX - minX), h: Math.max(1, maxY - minY) };
}

function graphicSignature(g: ViewGraphic): string {
  const r = (v: number) => Math.round(v * 5) / 5;
  return (
    `${r(g.w)}x${r(g.h)}|` +
    g.strokes
      .map((s) => `${s.type}:${s.points.map((p) => `${r(p.x)},${r(p.y)}`).join(';')}`)
      .join('|')
  );
}

function randomParams(spec: SolidSpec): Record<string, number> {
  const p = defaultParams(spec);
  for (const def of spec.params) {
    const max = def.clampMax ? Math.min(def.max, def.clampMax(p)) : def.max;
    const span = Math.max(0, max - def.min);
    const steps = Math.floor(span / def.step);
    p[def.key] = def.min + Math.floor(Math.random() * (steps + 1)) * def.step;
  }
  return p;
}

function perturb(spec: SolidSpec, base: Record<string, number>, seed: number): Record<string, number> {
  const def = spec.params[seed % spec.params.length];
  const np = { ...base };
  const max = def.clampMax ? Math.min(def.max, def.clampMax(np)) : def.max;
  const span = Math.max(def.step, max - def.min);
  const offset = span * (0.28 + 0.17 * seed);
  let v = def.min + ((base[def.key] - def.min + offset) % span);
  v = clamp(Math.round(v / def.step) * def.step, def.min, max);
  if (Math.abs(v - base[def.key]) < def.step) v = clamp(v + def.step * 2, def.min, max);
  np[def.key] = v;
  return np;
}

export function generateExercise(specId?: string, targetView: ViewId = 'left'): Exercise {
  const spec = specId
    ? MODEL_LIBRARY.find((s) => s.id === specId) ?? MODEL_LIBRARY[0]
    : MODEL_LIBRARY[Math.floor(Math.random() * MODEL_LIBRARY.length)];
  const params = randomParams(spec);
  const knownViews: ViewId[] = (['front', 'top', 'left'] as ViewId[]).filter((v) => v !== targetView);

  const correctDrawing = buildDrawing(buildSolid(spec.build(params)));
  const correctGraphic = extractView(correctDrawing, targetView);
  const correctSig = graphicSignature(correctGraphic);

  const known: Partial<Record<ViewId, ViewGraphic>> = {};
  for (const v of knownViews) known[v] = extractView(correctDrawing, v);

  // 生成互异干扰项（真实扰动投影）
  const distractors: ViewGraphic[] = [];
  const seen = new Set<string>([correctSig]);
  for (let seed = 0; seed < spec.params.length * 3 && distractors.length < 3; seed++) {
    const pp = perturb(spec, params, seed);
    const g = extractView(buildDrawing(buildSolid(spec.build(pp))), targetView);
    const sig = graphicSignature(g);
    if (seen.has(sig)) continue;
    seen.add(sig);
    distractors.push(g);
  }
  // 兜底：用另一视图充当干扰（视图混淆）
  if (distractors.length < 3) {
    const alt = knownViews[0];
    const g = extractView(correctDrawing, alt);
    const sig = graphicSignature(g);
    if (!seen.has(sig)) distractors.push(g);
  }

  const options: ExerciseOption[] = [
    { key: 'correct', graphic: correctGraphic, correct: true },
    ...distractors.map((g, i) => ({ key: `d${i}`, graphic: g, correct: false })),
  ];
  // 洗牌
  for (let i = options.length - 1; i > 0; i--) {
    const j = Math.floor(Math.random() * (i + 1));
    [options[i], options[j]] = [options[j], options[i]];
  }

  const note = spec.notes[0]?.body ?? '';
  const explanation = `依据三等关系：左视图与主视图高平齐、与俯视图宽相等（第一角投影中左视图右方表示物体前方）。${note}`;

  return { specId: spec.id, name: spec.name, targetView, knownViews, known, options, explanation };
}