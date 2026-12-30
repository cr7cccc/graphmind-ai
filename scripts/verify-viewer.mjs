// Dev-only geometry and camera probes. Uses the same Viewer3D instance as verify04.
import assert from 'node:assert/strict';
import { setTimeout as delay } from 'node:timers/promises';
import { verify, button } from './iteration-test.mjs';

await verify(async (page,origin) => {
  await page.goto(origin+'/workbench');
  await page.waitForFunction(()=>window.__GM_VIEWER__?.solid);
  if(await page.$('.wb-guide[open]')) await page.keyboard.press('Escape');
  const show = async (spec) => {
    await page.select('.wb-quick-select select',spec);
    await page.waitForSelector('.wb-unfold:enabled');
    await page.waitForFunction(()=>window.__GM_VIEWER__.solid);
    await page.$eval('.viewer3d canvas',c=>c.scrollIntoView({block:'center',behavior:'instant'}));
    await delay(100);
  };
  const limits = () => page.evaluate(()=>{
    const v=window.__GM_VIEWER__, rect=v.container.getBoundingClientRect(), g=v.solid.geometry;
    const positions=g.getAttribute('position'), normals=g.getAttribute('normal');
    let margin=1, tilted=0;
    for(let i=0;i<positions.count;i++) {
      const {x,y}=v.projectToScreen([positions.getX(i),positions.getY(i),positions.getZ(i)]);
      margin=Math.min(margin,(x-rect.left)/rect.width,(rect.right-x)/rect.width,(y-rect.top)/rect.height,(rect.bottom-y)/rect.height);
      if(Math.max(Math.abs(normals.getX(i)),Math.abs(normals.getY(i)),Math.abs(normals.getZ(i))) < .99999) tilted++;
    }
    return { margin:+margin.toFixed(4), tilted, zoom:v.camera.zoom,
      shift:v.controls.target.distanceTo(v.center), distance:v.camera.position.distanceTo(v.center)/v.fitDistance,
      origin:v.camera.position.clone().sub(v.center).normalize().toArray() };
  });
  await show('cell-notch');
  const before = await limits();
  await button(page,'正交','.viewer-card');
  const {x,y}=await page.$eval('.viewer3d canvas',el=>{
    const r=el.getBoundingClientRect(); return {x:r.x+r.width/2,y:r.y+r.height/2};
  });
  await page.mouse.move(x,y);
  await page.mouse.wheel({deltaY:-920});
  await page.mouse.down({button:'right'});
  await page.mouse.move(x+65,y+40,{steps:8});
  await page.mouse.up({button:'right'});
  await delay(200);
  const zoomed=await limits();
  assert.ok(zoomed.zoom>1.1 && zoomed.shift>0);
  await button(page,'复位','.viewer-card');
  await delay(600);
  const reset=await limits();
  await button(page,'透视','.viewer-card');
  await page.setViewport({width:320,height:920});
  await button(page,'全屏学习','.wb-quickbar');
  await page.$eval('.viewer3d canvas',el=>el.scrollIntoView({block:'center',behavior:'instant'}));
  await delay(300);
  const narrow=await limits();
  await page.keyboard.press('Escape');
  await page.setViewport({width:1366,height:860});
  await show('cell-notch');
  await button(page,'左视','.viewer-card');
  await show('cylinder');
  await delay(500);
  const switched=await limits();
  console.log(JSON.stringify({before,zoomed,reset,narrow,switched}));
  assert.equal(reset.zoom,1,'正交复位必须清除残留缩放');
  assert.ok(reset.shift<1e-5 && Math.abs(reset.distance-1)<1e-5,'复位后相机目标和距离应恢复');
  assert.ok(Math.min(reset.margin,narrow.margin,before.margin)>.025,'窄画布未完整容纳模型');
  assert.equal(before.tilted,0,'直角面法线不能跨棱平滑');
  assert.ok(switched.origin[0]>0 && switched.origin[1]<0 && switched.origin[2]>0 && Math.abs(switched.distance-1)<1e-5,
    '换模型要取消前一个视角动画');
  console.log('PASS hard edges, fit on narrow canvas, ortho pan/zoom reset, quick view/model change');
});
