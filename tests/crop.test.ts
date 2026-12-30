import { test } from 'node:test';
import assert from 'node:assert/strict';
import { emptyEdits, editLines, editRegion, stepEdits } from '../src/app/uploadEdits';
import { buildUploadViews, reviewReference, type UploadRegions, type UploadLine } from '../src/engines/UploadViews';

const regions: UploadRegions = { front: { x: 20, y: 12, w: 200, h: 120 }, left: null, top: null };
const line: UploadLine = { a:{x:30,y:16}, b:{x:130,y:16}, id:3, kind:'solid', view:'front',
  confidence:1, votes:0, uncertain:false, confirmed:true };
const elsewhere = { x:120, y:50, w:80, h:60 };

test('重划区域不能继续用框外旧线求解或复核，报错定位到视图和线号', () => {
  assert.throws(() => buildUploadViews('front-top', { ...regions, front: elsewhere }, [line], 0.5), /主视图.*#3.*框外/);
  assert.deepEqual(reviewReference('front', [line], 0.5, elsewhere), {status:'outside', id:3});
  assert.equal(reviewReference('front', [line], 0.5, regions.front).status,'ready');
  assert.throws(() => buildUploadViews('front-top', regions, [{...line,b:line.a}], 0.5), /#3.*重合/);
});
test('连续拖框只记录一次，区域和图线按先后撤销、重做，换图断开历史', () => {
  const a=editLines(emptyEdits(regions),[line]);
  const b=editRegion(a,'front',elsewhere);
  const c=editRegion(b,'front',{...elsewhere,x:100},true);
  const d=editLines(c,[]);
  assert.equal(d.undo.length,3);
  const restore=stepEdits(d,'undo');
  assert.equal(restore.lines,a.lines);
  assert.equal(restore.regions.front?.x,100);
  const reverted=stepEdits(restore,'undo');
  assert.equal(reverted.regions,a.regions);
  assert.equal(reverted.lines,a.lines);
  assert.deepEqual(stepEdits(reverted,'redo').regions,c.regions);
  assert.equal(editRegion(reverted,'top',elsewhere).redo.length,0);
  assert.equal(emptyEdits().regions.front,null);
});

