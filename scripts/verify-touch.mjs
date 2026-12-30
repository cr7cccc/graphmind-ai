/** Verify real touch navigation with and without native compatibility clicks. */
import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { verify, key } from './iteration-test.mjs';

await verify(async(page,origin,desktop)=>{
  await page.setViewport({width:390,height:844,hasTouch:true,isMobile:true,deviceScaleFactor:2});
  await page.goto(origin+'/workbench?problem=GM-13');
  await page.waitForSelector('.wb-unfold:enabled');
  if (await page.$('.wb-guide[open]')) await page.keyboard.press('Escape');
  const cd = await page.createCDPSession();
  const finger = (type,points=[])=>cd.send('Input.dispatchTouchEvent',{
    type,touchPoints:points.map(([x,y],i)=>({x,y,id:i+1}))});
  const link=id=>'.wb-section-nav a[href$="#'+id+'"]';
  const point=selector=>page.$eval(selector,el=>{
    const b=el.getBoundingClientRect(),x=b.x+b.width/2,y=b.y+b.height/2;
    if(!el.contains(document.elementFromPoint(x,y)))throw new Error('Covered '+el.tagName);
    return [Math.round(x),Math.round(y)];
  });
  await page.$eval('.viewer3d canvas',el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await pause(440);
  const [x,y]=await point(link('drawing'));
  await finger('touchStart',[[x,y]]);
  await finger('touchCancel');
  await finger('touchStart',[[x,y]]);
  await finger('touchMove',[[x+60,y+2]]);
  await finger('touchEnd');
  await pause(290);
  assert.equal(await page.evaluate(()=>location.hash),'');
  // Reproduce the event sequence seen on Edge after a 3D rotation: down/up arrive
  // but the browser never sends a compatibility mouse click.
  await page.$eval(link('drawing'),el=>{
    const {x,y}=el.getBoundingClientRect();
    const p=new Touch({identifier:1,target:el,clientX:x+8,clientY:y+8});
    for(const type of ['touchstart','touchend']){
      el.dispatchEvent(new TouchEvent(type,{bubbles:true,cancelable:true,
        touches:type==='touchend'?[]:[p],changedTouches:[p]}));
    }
  });
  await pause(350);
  assert.equal(await page.evaluate(()=>location.hash),'#drawing','touch ended with no navigation');
  console.log('PASS no navigation on cancelled or moved touch, single tap works without a synthetic mouse click');
  for(const id of ['model','drawing','draft','tutor','model','drawing']) {
    if(id==='drawing'){
      const [a,b]=await point('.viewer3d canvas');
      await finger('touchStart',[[a,b]]);
      await finger('touchMove',[[a+65,b-30]]);
      await finger('touchEnd');
      await pause(80);
    }
    const before=await page.evaluate(()=>history.length);
    await page.touchscreen.tap(...await point(link(id)));
    await page.waitForFunction(id=>location.hash==='#'+id,{},id);
    await pause(540);
    assert.equal(await page.evaluate(()=>history.length),before+1,'duplicate navigation');
    assert.equal(await page.evaluate(()=>location.search),'?problem=GM-13');
  }
  await key(page,link('model'));
  await page.waitForFunction(()=>location.hash==='#model');
  await cd.detach();
  if(desktop)assert.equal(desktop.requests.length,0);
  console.log('PASS six physical tap sequences including 3D drags, single history entry per tap, keyboard and problem preserved');
});
