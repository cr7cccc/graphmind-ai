import { BANK } from '../engines/ProblemBank';
import type { DrawAssistance, DrawRecord } from '../engines/StorageService';

export const completionLabels: Record<DrawAssistance, string> = {
  independent: '独立完成', hint: '使用提示后完成', answer: '查看答案后完成',
  review: '回顾重画后完成', unknown: '旧记录 · 辅助情况未知',
};

const problemIds = new Set(BANK.map(p => p.id));
export function recordAvailability(record: DrawRecord) {
  const known = problemIds.has(record.problemId);
  const warning = !known ? '题目已不存在，无法恢复。' :
    !record.segments.length ? '线段损坏，无法恢复。可独立复练。' : null;
  return { known, warning };
}
