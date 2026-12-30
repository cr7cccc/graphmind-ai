import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { verify, key } from './iteration-test.mjs';

// Compare real screen-space interactions to the browser's own SVG transform.
await verify(async (page,origin,desktop) => {
  await page.goto(origin+'/workbench#drawing');
  const svg='.drawing2d svg';
  await page.waitForSelector('.wb-quick-select');
  if(await page.$('.wb-guide[open]')) await page.keyboard.press('Escape');
  await page.select('.wb-quick-select select','cell-notch');
  await page.waitForSelector('.wb-unfold:enabled');
  await page.waitForSelector(svg);
  await pause(460);
  const cd = await page.createCDPSession();
  const touch = (type,pairs=[])=>cd.send('Input.dispatchTouchEvent',{ type,
    touchPoints:pairs.map(([x,y],id)=>({x,y,id:id+1,radiusX:2,radiusY:2})) });
  const toPaper = (x,y)=>page.$eval(svg,(n,x,y)=>{
    const p=new DOMPoint(x,y).matrixTransform(n.getScreenCTM().inverse());return [p.x,p.y];
  },x,y);
  const drift = (p,x,y)=>page.$eval(svg,(n,p,x,y)=>{
    const q=new DOMPoint(...p).matrixTransform(n.getScreenCTM());return +Math.hypot(q.x-x,q.y-y).toFixed(3);
  },p,x,y);
  const fit = ()=>key(page,'[aria-label="适配窗口"]');
  const measures=[];
  const frame=async()=>{
    await page.$eval(svg,s=>s.parentElement.scrollIntoView({block:'center',behavior:'instant'}));
    await pause(70);
    return page.$eval(svg,n=>{
      const {x,y,width:w,height:h}=n.getBoundingClientRect(), b=n.parentElement;
      return {x:Math.round(x+w*.32),y:Math.round(y+h*.34),unused:Math.max(0,b.clientHeight-h,b.clientWidth-w),
        transparent:getComputedStyle(n).backgroundColor==='rgba(0, 0, 0, 0)' &&
          getComputedStyle(b).backgroundImage!=='none' && getComputedStyle(n).backdropFilter==='none'};
    });
  };
  for(const width of [320,390,768,1024,1366,1920]) {
    await page.setViewport({width,height:960});
    await fit();
    const {x,y,unused,transparent}=await frame();
    const anchor=await toPaper(x,y);
    await page.mouse.move(x,y);
    await page.mouse.wheel({deltaY:-65});
    await pause(90);
    const wheel=await drift(anchor,x,y);
    const drag=await toPaper(x,y);
    await page.mouse.down();
    await page.mouse.move(x+46,y+52,{steps:5});
    await page.mouse.up();
    const pan=await drift(drag,x+46,y+52);
    await fit();
    const mid=await toPaper(x,y);
    await touch('touchStart',[[x-30,y],[x+30,y]]);
    await touch('touchMove',[[x-31,y+26],[x+69,y+26]]);
    await touch('touchEnd');
    await pause(80);
    const pinch=await drift(mid,x+19,y+26);
    measures.push({width,unused,wheel,pan,pinch,transparent});
    console.log('canvas',JSON.stringify(measures.at(-1)));
  }
  const viewBox = () => page.$eval(svg,n=>n.getAttribute('viewBox'));
  const zoomed = await viewBox();
  await key(page,'.drawing-card .tool-group .chip-btn');
  assert.equal(await viewBox(),zoomed,'图线开关不应重置缩放或平移');
  await key(page,'.drawing-card .tool-group .chip-btn');
  await fit();
  await frame();
  const hit = await page.$eval(svg,n=>{
    for(const el of n.querySelectorAll('.strokes path.lt-visible')) {
      for(let i=1;i<40;i++) {
        const p=el.getPointAtLength(el.getTotalLength()*i/40).matrixTransform(el.getScreenCTM());
        if (document.elementFromPoint(Math.floor(p.x),Math.floor(p.y))!==el) continue;
        el.addEventListener('click',()=>el.dataset.clicked='yes',{once:true,capture:true});
        return [p.x,p.y];
      }
    }
  });
  assert.ok(hit);
  await page.mouse.click(...hit);
  assert.ok(await page.$('.strokes path[data-clicked=yes]'),'原生单击要到达图线');
  await cd.detach();
  assert.ok(measures.every(m=>m.transparent && m.unused<=1),'grid must be visible and touchable to the edge');
  assert.ok(measures.every(m=>m.wheel<1 && m.pan<1 && m.pinch<1),'anchor moved while zooming or panning');
  if (desktop) assert.equal(desktop.requests.length,0);
  console.log('PASS full paper, continuous grid, wheel and pinch anchors, 1:1 panning, six widths');
});
