import assert from 'node:assert/strict';
import { test } from 'node:test';
import { editLines, emptyEdits, stepEdits, enteredLine, type LineFields } from '../src/app/uploadEdits';
import { sameSolverLines, type UploadLine } from '../src/engines/UploadViews';

const fields: LineFields = { ax: '20.5', ay: '40', bx: '90.5', by: '40', view: 'front', kind: 'solid' };
const first: UploadLine = { ...enteredLine(fields, 400, 320), id: 1 };
const spare: UploadLine = { ...first, id: 2, view: 'left' };
test('坐标输入使用图像像素，空白、非有限数、越界与零长线都不能保存', () => {
  assert.deepEqual(first.a, { x: 20.5, y: 40 });
  assert.equal(first.confirmed, true);
  for (const change of [{ ax: ' ' }, { ay: '-5' }, { bx: '1e309' }, { by: '321' }, { ax: '90.5' }]) {
    assert.throws(() => enteredLine({ ...fields, ...change }, 400, 320));
  }
});
test('端点拖动只撤销一步，重做保留待确认，分支修改清空重做', () => {
  const a = editLines(emptyEdits(), [first]);
  const b = editLines(a, [first, spare]);
  const c = editLines(b, [first, { ...spare, confirmed: false }]);
  const end = editLines(c, [first, { ...spare, confirmed: false, b: { x: 140, y: 21 } }], true);
  assert.equal(end.undo.length, 3);
  assert.ok(sameSolverLines('front-top', b.lines, end.lines));
  const undo = stepEdits(end, 'undo');
  assert.equal(undo.lines, b.lines);
  const redo = stepEdits(undo, 'redo');
  assert.equal(redo.lines[1].confirmed, false);
  assert.deepEqual(redo.lines, end.lines);
  assert.equal(editLines(undo, [spare]).redo.length, 0);
});
test('重新识别可撤销，换图清空，历史有上限', () => {
  let edits = editLines(emptyEdits(), [first]);
  const replaced = editLines(edits, [spare]);
  assert.equal(stepEdits(replaced, 'undo').lines, edits.lines);
  for (let i = 0; i < 150; i++) edits = editLines(edits, [{ ...first, id: i + 2 }]);
  assert.equal(edits.undo.length, 80);
  assert.equal(stepEdits(emptyEdits(), 'undo').lines.length, 0);
});
