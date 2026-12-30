// node scripts/verify-unfold.mjs [http://127.0.0.1:4173 | desktop <electron.exe>]
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { verify, key } from './iteration-test.mjs';
const require = createRequire(import.meta.url);
require('tsx/cjs');
const { ALL_MODEL_LIBRARY, defaultParams } = require('../src/core/library.ts');
const { buildBundle } = require('../src/engines/GeometryEngine.ts');

const open = '.wb-unfold:enabled', root = 'dialog.unfold[open]', slider = '.unfold-slider';
async function checkFinal(page, id, parameters = {}) {
  const spec = ALL_MODEL_LIBRARY.find(m => m.id === id);
  const { drawing } = buildBundle(spec, { ...defaultParams(spec), ...parameters });
  await key(page, slider, 'End');
  const actual = await page.$$eval('.unfold [data-ink]', items => items.map(el => {
    const face = el.closest('[data-face]');
    const matrix = face.transform.baseVal.getItem(0).matrix;
    return { id:Number(el.dataset.ink), view:face.dataset.face, type:el.dataset.type,
      closed:el.tagName === 'polygon',
      points: el.getAttribute('points').trim().split(/\s+/).map(pair => {
        const [x,y] = pair.split(',').map(Number);
        return {x:matrix.a*x+matrix.c*y+matrix.e,y:matrix.b*x+matrix.d*y+matrix.f};
      }),
    };
  }).sort((a,b) => a.id - b.id));
  assert.deepEqual(actual,drawing.strokes.map(({id,view,type,closed,points})=>({id,view,type,closed,points})));
  console.log('PASS',id,parameters,actual.length,'rendered strokes, same mm coordinates, line styles, closure');
}

await verify(async (page, origin, desktop) => {
  await page.goto(origin + '/workbench');
  await page.waitForSelector('.wb-quick-select');
  if (await page.$('.wb-guide[open]')) await page.keyboard.press('Escape');
  assert.ok(await page.$('.wb-unfold'), '工作台缺少投影展开入口');
  const choose = async id => {
    await page.select('.wb-quick-select select',id);
    await page.waitForSelector(open);
    await key(page,open);
    await page.waitForSelector(root);
    await page.waitForFunction(id=>document.querySelector('.unfold')?.dataset.model===id,{},id);
  };
  const close = async () => {
    await page.keyboard.press('Escape');
    await page.waitForSelector('.unfold',{hidden:true});
    assert.ok(await page.evaluate(()=>document.activeElement?.matches('.wb-unfold')));
  };
  const pos = () => page.$eval(slider,el=>Number(el.value));
  await page.setOfflineMode(true);
  await choose('cell-notch');
  await page.waitForSelector('.unfold-solid canvas',{visible:true});
  assert.equal(await pos(),0);
  for (const expected of [18,50,82,100]) {
    await key(page,'.unfold-next');
    assert.equal(await pos(),expected);
  }
  await key(page,'.unfold-prev');
  assert.equal(await pos(),82);
  await key(page,'.unfold-reset');
  assert.equal(await pos(),0);
  await key(page,slider,'ArrowRight');
  assert.equal(await pos(),1);
  await key(page,'.unfold-play','Space');
  await page.waitForFunction(()=>Number(document.querySelector('.unfold-slider').value)>3);
  await key(page,'.unfold-play');
  const paused = await pos();
  await new Promise(r=>setTimeout(r,150));
  assert.equal(await pos(),paused);
  const s = await page.$eval(slider,el=>{const r=el.getBoundingClientRect();return [r.x,r.y,r.width,r.height]});
  await page.mouse.move(s[0]+6,s[1]+s[3]/2);
  await page.mouse.down();
  await page.mouse.move(s[0]+s[2]*.35,s[1]+s[3]/2,{steps:5});
  await page.mouse.up();
  assert.ok((await pos())>25 && (await pos())<45);
  const h = await page.$eval('[data-face=top]',el=>el.transform.baseVal.getItem(0).matrix.d);
  assert.ok(h>0 && h<1);
  console.log('PASS offline 3D, keyboard steps, play/pause, pointer scrubbing');
  await checkFinal(page,'cell-notch');
  for (const [i,total] of [[1,2],[2,5],[0,2]]) {
    await key(page,`.unfold-links button:nth-child(${i+1})`);
    assert.equal((await page.$$('.unfold-guides polyline')).length,total);
  }
  for(const width of [320,390,768,1024,1366,1920]) {
    await page.setViewport({width,height:width <= 390? 660:800});
    await page.evaluate(()=>new Promise(r=>requestAnimationFrame(()=>requestAnimationFrame(()=>r()))));
    const issues = await page.evaluate(()=>{
      const d=document.querySelector('.unfold'), b=d.getBoundingClientRect();
      return { outside:b.x < -1 || b.right>innerWidth+1 || b.bottom>innerHeight+1 || b.top < -1,
        scroll:d.scrollWidth > d.clientWidth+1 || document.documentElement.scrollWidth>innerWidth+1,
        cropped:[...d.querySelectorAll('button, [data-ink]')].filter(el=>{
          const r=el.getBoundingClientRect();
          return r.x < b.x || r.right>b.right || r.bottom>b.bottom || r.top<b.top;
        }).length };
    });
    assert.deepEqual(issues,{outside:false,scroll:false,cropped:0},JSON.stringify({width,issues}));
  }
  console.log('PASS length/height/depth guides, 6 widths, no clipped ink or controls');
  await close();
  await choose('cylinder');
  await checkFinal(page,'cylinder');
  await close();
  await key(page,'.param-row input[type=range]','ArrowRight');
  await key(page,open);
  await checkFinal(page,'cylinder',{r:16});
  await close();
  await choose('slotted-cylinder');
  await checkFinal(page,'slotted-cylinder');
  await close();
  await page.evaluate(()=>{
    const get=HTMLCanvasElement.prototype.getContext;
    HTMLCanvasElement.prototype.getContext=function(context,...args) {
      if (context==='webgl2') return null;
      return get.call(this,context,...args);
    };
  });
  await key(page,open);
  await page.waitForSelector('.unfold-fallback');
  await checkFinal(page,'slotted-cylinder');
  await close();
  if (desktop) assert.equal(desktop.requests.length,0);
  console.log('PASS Escape returns focus, fresh parameters, no-WebGL mode and zero AI calls');
});
