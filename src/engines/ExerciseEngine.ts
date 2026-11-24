/**
 * ExerciseEngine — 练习生成、作答判定与计分。
 * 题干与四个候选第三视图全部由几何内核实时生成（正确项 = 真实投影；
 * 干扰项 = 参数扰动后的真实投影）。判定结果经 StorageService 记入本地历史。
 */
import { generateExercise } from '../core/exercise';
import type { Exercise } from '../core/exercise';
import type { ViewId } from './spec';
import { storage, type StorageService } from './StorageService';

export type { Exercise } from '../core/exercise';

export interface AnswerOutcome {
  correct: boolean;
  explanation: string;
}

export class ExerciseEngine {
  private store: StorageService;

  constructor(store: StorageService = storage) {
    this.store = store;
  }

  /** 生成一题（可选指定模型与目标视图） */
  generate(specId?: string, targetView: ViewId = 'left'): Exercise {
    return generateExercise(specId, targetView);
  }

  /** 作答判定：真实比对选项 correct 标志并落盘记录 */
  answer(exercise: Exercise, optionKey: string): AnswerOutcome {
    const opt = exercise.options.find((o) => o.key === optionKey);
    const correct = opt?.correct === true;
    this.store.recordAnswer({
      specId: exercise.specId,
      specName: exercise.name,
      targetView: exercise.targetView,
      correct,
    });
    return {
      correct,
      explanation: correct
        ? exercise.explanation
        : `所选视图与已知两视图不满足三等关系。${exercise.explanation}`,
    };
  }

  score(): { correct: number; total: number } {
    return this.store.getScore();
  }

  reset(): void {
    this.store.resetScore();
  }
}
