import { extractView, type ViewGraphic } from '../core/exercise';
import { findSpec } from '../core/library';
import type { RawSeg } from '../core/normalize2d';
import type { Point2, Vec3 } from '../core/types';
import { buildBundle } from '../engines/GeometryEngine';
import { judgePractice, type JudgeItem, type JudgeResult } from '../engines/PracticeJudge';
import type { LoadedProblem } from '../engines/ProblemBank';
import type { SolvedCandidate } from '../engines/ThirdViewSolver';
import type { AiRequest } from './ai';

export interface PracticeReference {
  graphic: ViewGraphic;
  model: SolvedCandidate['load'];
  name: string;
}

export interface PracticeSubmission {
  problem: Pick<LoadedProblem['problem'], 'id' | 'name' | 'targetView'>;
  segments: RawSeg[];
  answers: PracticeReference[];
  result: JudgeResult;
}

// Keep the judge's exact order, including a repeated default projection. Each
// projection travels with the model which produced it, even when load is null.
export function practiceReferences(loaded: LoadedProblem): PracticeReference[] {
  const { problem, solver } = loaded;
  const references: PracticeReference[] = [{
    graphic: loaded.answer, name: problem.name,
    model: { specId: problem.specId, params: problem.params },
  }];
  if (solver && solver.candidates.length > 1) {
    for (const c of solver.candidates) {
      references.push({ graphic: c.missingView, name: c.family, model: c.load });
    }
  }
  // Dropping even one invalid candidate here would change the judge's indices.
  return references.every(ref => validGraphic(ref.graphic, problem.targetView)) ? references : [];
}

function validGraphic(g: ViewGraphic | undefined, target: LoadedProblem['problem']['targetView']) {
  return !!g && Number.isFinite(g.w) && Number.isFinite(g.h) && g.w > 0 && g.h > 0 &&
    Array.isArray(g.strokes) && g.strokes.length > 0 && g.strokes.every(s => s?.view === target &&
      ['visible', 'hidden', 'center'].includes(s.type) && Array.isArray(s.points) && s.points.length >= 2 &&
      s.points.every(p => Number.isFinite(p?.x) && Number.isFinite(p?.y)));
}

export function submitPractice(loaded: LoadedProblem, strokes: RawSeg[]): PracticeSubmission {
  const { id, name, targetView } = loaded.problem;
  const segments = strokes.map(({ a, b, type }) => ({ a: { ...a }, b: { ...b }, type }));
  const answers = structuredClone(practiceReferences(loaded));
  if (!answers.length) throw new Error('判分参考图不完整，请重新提交判题。');
  const result = judgePractice(segments, answers.map(a => a.graphic), {
    targetView, exhaustive: loaded.solver?.exhausted ?? true,
  });
  return { problem: { id, name, targetView }, segments, answers, result };
}

export function matchedReference(submission: PracticeSubmission) {
  const { matchedAnswer } = submission.result;
  const ref = Number.isInteger(matchedAnswer) && matchedAnswer >= 0 ? submission.answers[matchedAnswer] : null;
  return ref && validGraphic(ref.graphic, submission.problem.targetView) ? ref : null;
}

export function referenceModel(ref: PracticeReference | null) {
  if (!ref?.model) return null;
  const spec = findSpec(ref.model.specId);
  if (!spec) return null;
  try {
    const bundle = buildBundle(spec, ref.model.params);
    // A stale or incompatible model must never receive another answer's highlight.
    const { strokes } = ref.graphic;
    const rebuilt = extractView(bundle.drawing, strokes[0].view).strokes;
    const matches = rebuilt.length === strokes.length && rebuilt.every((s, i) => {
      const source = strokes[i];
      // Identical 2D outlines can still describe edges at different depths.
      if (source.source3D && (s.source3D?.length !== source.source3D.length ||
        !source.source3D.every((pt, j) => pt.length === 3 &&
          pt.every((v, axis) => Math.abs(v - s.source3D![j][axis]) < 0.01)))) return false;
      return s.closed === source.closed && s.type === source.type && s.points.length === source.points.length &&
        s.points.every((p, j) => samePoint(p, source.points[j]));
    });
    return matches ? bundle : null;
  } catch {
    return null;
  }
}

const samePoint = (a: Point2, b: Point2) => Math.hypot(a.x - b.x, a.y - b.y) < 0.01;

/** Only reference edges have an unambiguous source. Never highlight an entire
 * outline for one missing edge, or treat a center mark as a physical edge. */
export function linkedEdge(graphic: ViewGraphic, item: JudgeItem): Vec3[] | null {
  if (item.type === 'center' || !['missing', 'linetype', 'correct'].includes(item.kind)) return null;
  for (const { points, source3D, closed, type } of graphic.strokes) {
    if (type !== item.type || !source3D || source3D.length !== points.length) continue;
    for (let i = 0; i < points.length - (closed ? 0 : 1); i++) {
      const j = (i + 1) % points.length;
      const forward = samePoint(item.a, points[i]) && samePoint(item.b, points[j]);
      const reverse = samePoint(item.a, points[j]) && samePoint(item.b, points[i]);
      if (!forward && !reverse) continue;
      const edge = forward ? [source3D[i], source3D[j]] : [source3D[j], source3D[i]];
      if (edge.every(p => p?.length === 3 && p.every(Number.isFinite))) return edge;
    }
  }
  return null;
}

export function practiceAdvice(submission: PracticeSubmission): AiRequest {
  const reference = matchedReference(submission);
  if (!reference) throw new Error('判分参考图已失效，请重新提交判题。');
  const { problem, result } = submission;
  return {
    feature: 'practice',
    text: JSON.stringify({
      problemId: problem.id, problem: problem.name, target: problem.targetView,
      matchedAnswer: result.matchedAnswer, reference: reference.name, model: reference.model,
      score: result.score, basis: result.basis, scope: result.boundaryNote,
      errors: result.items.filter(item => item.kind !== 'correct').slice(0, 24)
        .map(({ kind, reason, a, b, type }) => ({ kind, reason, a, b, type })),
    }),
  };
}
