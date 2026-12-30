/** Exercise real pointer input as well as browser cancellation and pinch sequences. */
import assert from 'node:assert/strict';
import { verify, key, button, sample } from './iteration-test.mjs';

async function practice(page, origin) {
  await page.goto(origin + '/practice?problem=GM-03');
  await page.waitForSelector('.practice-canvas');
  const canvas = '.practice-canvas';
  const point = (x, y) => page.$eval(canvas, (svg, x, y) => {
    svg.scrollIntoView({block:'center', behavior:'instant'});
    const p = new DOMPoint(x, y).matrixTransform(svg.getScreenCTM());
    return [p.x, p.y];
  }, x, y);
  const lines = () => page.$$eval(canvas + ' > line:not([role])', els => els.map(l =>
    ['x1','y1','x2','y2'].map(key => Number(l.getAttribute(key)))));
  const drag = async which => {
    const a = await point(5,10), b = await point(25,10);
    await page.mouse.move(...a);
    await page.mouse.down({button:which});
    await page.mouse.move(...b, { steps:5 });
    await page.mouse.up({button:which});
  };
  await drag('right');
  const rightDrew = (await lines()).length;
  if (rightDrew) await button(page,'清空');
  await drag('left');
  assert.deepEqual(await lines(), [[5,10,25,10]]);
  await button(page, '橡皮');
  await page.mouse.click(...await point(15,10), { button:'right' });
  const rightErased = !(await lines()).length;
  if (rightErased) await button(page,'撤销');
  const dispatch = async events => page.$eval(canvas, (svg, events) => {
    for (const [type,id,x,y] of events) {
      const p = new DOMPoint(x,y).matrixTransform(svg.getScreenCTM());
      svg.dispatchEvent(new PointerEvent('pointer'+type, {bubbles:true, pointerId:id, pointerType:'touch',
        button:0, buttons:type==='up'?0:1, isPrimary:id===11, clientX:p.x,clientY:p.y}));
    }
  }, events);
  await dispatch([['down',11,15,10],['cancel',11,15,10]]);
  const cancelledErase = !(await lines()).length;
  if (cancelledErase) await button(page,'撤销');
  await dispatch([['down',11,15,10],['down',12,25,20],['move',12,35,25],['up',12,35,25],['up',11,15,10]]);
  const pinchErased = !(await lines()).length;
  if (pinchErased) await button(page,'撤销');
  await button(page,'复位视图');
  await button(page,'直线');
  await dispatch([['down',11,5,20],['up',11,25,20]]);
  const fastLine = await lines();
  console.log('Pointer checks', JSON.stringify({rightDrew,rightErased,cancelledErase,pinchErased,fastLine}));
  assert.deepEqual({rightDrew,rightErased,cancelledErase,pinchErased,fastLine},
    {rightDrew:0,rightErased:false,cancelledErase:false,pinchErased:false,fastLine:[[5,10,25,10],[5,20,25,20]]});
  await button(page,'橡皮');
  await page.mouse.click(...await point(15,10));
  assert.deepEqual(await lines(),[[5,20,25,20]]);
  await button(page,'撤销');
  assert.equal((await lines()).length,2);
  await button(page,'重做');
  assert.deepEqual(await lines(),[[5,20,25,20]]);
  console.log('PASS right mouse, cancelled eraser, pinch, quick stroke, real eraser and undo/redo');
}

async function regions(page, origin) {
  await sample(page, origin);
  const solve = '.rec-side .primary-btn';
  await button(page, '划区域');
  const area = await page.$eval('.rec-canvas', el => {
    el.scrollIntoView({block:'center',behavior:'instant'});
    const b=el.getBoundingClientRect();
    return [b.left,b.top,b.width/el.width,b.height/el.height];
  });
  const pos = (x,y) => [area[0]+x*area[2],area[1]+y*area[3]];
  // Move the front box onto blank paper; the original 4 edges are outside.
  await page.mouse.move(...pos(36,34));
  await page.mouse.down();
  await page.mouse.move(...pos(132,72),{steps:5});
  await page.mouse.up();
  const front = await page.$eval('.rec-overlay rect', r => [r.x.baseVal.value,r.y.baseVal.value,r.width.baseVal.value,r.height.baseVal.value]);
  assert.ok(Math.abs(front[2]-96)<3 && Math.abs(front[3]-38)<3, JSON.stringify(front));
  await key(page,solve);
  await page.waitForSelector('.rec-error,.rec-results');
  const message = await page.$eval('.rec-error,.rec-results', e=>e.textContent.slice(0,90));
  console.log('After moving the crop off the drawing:',message);
  assert.match(message,/主视图.*框外/);
  assert.equal(await page.$('.rec-results'),null);
  assert.equal((await page.$$('.rec-seg')).length,12);
  await button(page,'撤销','.rec-history');
  await key(page,solve);
  await page.waitForSelector('.third-review output[data-match=true]');
  await button(page,'重做','.rec-history');
  assert.equal(await page.$('.rec-results'),null);
  console.log('PASS no stale solving outside crop, region undo recovers original solve; redo clears it');
}

await verify(async (page, origin, desktop) => {
  const errors=[];
  for (const check of [practice,regions]) {
    try { await check(page, origin); } catch (e) { errors.push(check.name); console.error(e); }
  }
  if (desktop) assert.equal(desktop.requests.length,0);
  assert.deepEqual(errors,[]);
});
