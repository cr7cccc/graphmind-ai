import type { UploadLine } from '../engines/UploadViews';

type History = { lines: UploadLine[]; undo: UploadLine[][]; redo: UploadLine[][] };
export const emptyEdits = (): History => ({ lines: [], undo: [], redo: [] });

export function editLines(previous: History, lines: UploadLine[], continueDrag = false): History {
  return { lines, undo: continueDrag ? previous.undo : [...previous.undo.slice(-79), previous.lines], redo: [] };
}

export function stepEdits(previous: History, action: 'undo' | 'redo'): History {
  const list = previous[action];
  if (!list.length) return previous;
  const other = action === 'undo' ? 'redo' : 'undo';
  return { ...previous, lines: list[list.length - 1], [action]: list.slice(0, -1),
    [other]: [...previous[other], previous.lines] };
}

export type LineFields = Pick<UploadLine, 'view' | 'kind'> & { ax: string; ay: string; bx: string; by: string };

export function enteredLine(fields: LineFields, width: number, height: number): Omit<UploadLine, 'id'> {
  const value = (field: string, max: number) => {
    const n = Number(field);
    if (!field.trim() || !Number.isFinite(n) || n < 0 || n > max) throw new Error(`坐标应在图内（${width} × ${height} px）。`);
    return n;
  };
  const a = { x: value(fields.ax, width), y: value(fields.ay, height) };
  const b = { x: value(fields.bx, width), y: value(fields.by, height) };
  if (Math.hypot(a.x - b.x, a.y - b.y) < 0.001) throw new Error('起点和终点不能重合。');
  return { a, b, kind: fields.kind, view: fields.view, confidence: 1, uncertain: false, votes: 0, confirmed: true };
}
