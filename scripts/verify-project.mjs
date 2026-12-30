/** Real offline download, chooser, corrupted file, last selection wins, loopback AI. */
import assert from 'node:assert/strict';
import { mkdtemp, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import { verify, key, button, sample, input } from './iteration-test.mjs';
import { waitUntil } from './desktop-test.mjs';

const solve = '.rec-side .primary-btn';
const imageInput = '.rec-drop input[type=file]';
const projectInput = 'input[accept=".gmproj"]';
const status = '.rec-status';
const thumb = '.rec-canvas[aria-disabled=false]';
const snapshot = page => page.evaluate(() => {
  const val = s => document.querySelector(s).value;
  return {
    pixels: document.querySelector('.rec-canvas').toDataURL(),
    boxes: [...document.querySelectorAll('.rec-overlay rect')].map(n=>['x','y','width','height'].map(k=>n.getAttribute(k))),
    lines: [...document.querySelectorAll('.rec-overlay g > line')].map(n=>['x1','y1','x2','y2','stroke-dasharray'].map(k=>n.getAttribute(k))),
    rows: [...document.querySelectorAll('.rec-seg')].map(row=>[row.dataset.id,row.dataset.view,row.querySelector('input').checked,row.querySelector('b').parentElement.textContent]),
    dims: [...document.querySelectorAll('.rec-side .solver-dims input')].map(i=>i.value),
    combo:val('[aria-label="求解视图组合"]'),
    curved:document.querySelector('[name=allowCurved]').checked,
    calibration:[...document.querySelectorAll('.rec-calibration input,.rec-calibration select')].map(i=>i.value),
  };
});
async function download(page,session,local,name,shortcut=false) {
  const out=await mkdtemp(path.join(local,'save-'));
  await session.send('Page.setDownloadBehavior',{behavior:'allow',downloadPath:out});
  if (shortcut) {
    await page.keyboard.down('Control');await page.keyboard.press('s');await page.keyboard.up('Control');
  } else await key(page,'.rec-project-save:enabled');
  let file;
  for (let i=0;i<130&&!file;i++){
    file=(await readdir(out)).find(x=>x.endsWith('.gmproj'));
    if(!file) await delay(40);
  }
  assert.ok(file,'no project was downloaded');
  const src=path.join(out,file);
  const bytes=await readFile(src);
  assert.ok(bytes.length>1000);
  assert.doesNotMatch(bytes.toString('latin1'),/local-vision|local-text|long-secret|\.png|"solver"|"outcome"|"answer"|data:image|chat\/completions|apiKey|endpoint/);
  const dest=path.join(local,name+'.gmproj');
  await writeFile(dest,bytes);
  return dest;
}
async function open(page,file) {
  const chooser=page.waitForFileChooser();
  await key(page,'.rec-project-open','Space');
  await (await chooser).accept([file]);
  await page.waitForFunction(name=>document.querySelector('.rec-status').textContent.includes(name),{},path.basename(file));
  await page.waitForSelector(thumb);
}

await verify(async (page,origin,desktop)=>{
  const local=await mkdtemp(path.join(tmpdir(),'graphmind-check-'));
  const session=await page.createCDPSession();
  try {
    await sample(page,origin);
    assert.ok(await page.$('.rec-project-save'),'missing local save');
    await page.setOfflineMode(true);
    await page.select('[aria-label="标定方式"]','points');
    for(const [label,v] of [['标定点 A X',88],['标定点 A Y',96],['标定点 B X',168],['标定点 B Y',96],['已知长度 mm',20]])
      await input(page,'[aria-label="'+label+'"]',v);
    await page.select('[aria-label="求解视图组合"]','top-left');
    await key(page,'input[name=allowCurved]','Space');
    await input(page,'.solver-dims input',60);
    await key(page,'.rec-seg[data-view=front] input','Space');
    await key(page,solve);
    await page.waitForSelector('.review-pending');
    const initial=await snapshot(page);
    await button(page,'旋转90°');
    assert.ok(await page.$('.rec-rotate[open]'),'cannot discard confirmed work with one click');
    await page.keyboard.press('Escape');
    await page.waitForSelector('.rec-rotate[open]',{hidden:true});
    assert.deepEqual(await snapshot(page),initial);
    assert.ok(await page.$('.review-pending'));
    console.log('PASS rotation warning and Escape preserve corrections and existing results');
    const file=await download(page,session,local,'calibrated');
    await key(page,'.rec-seg[data-view=front] input','Space');
    await page.waitForSelector('.third-review output[data-match=true]');
    const confirmed=await download(page,session,local,'confirmed',true);
    if (desktop) assert.equal(desktop.requests.length,0);
    console.log('PASS offline project file, keyboard save, no original path, settings or stored answers');

    await page.setOfflineMode(false);
    await page.goto(origin+'/recognize');
    await page.waitForSelector('.rec-project-open');
    await page.setOfflineMode(true);
    assert.equal(await page.$('.rec-canvas'),null);
    assert.equal(await page.$('.rec-project-save:enabled'),null);
    await page.setViewport({width:390,height:844});
    await open(page,file);
    assert.deepEqual(await snapshot(page),initial);
    assert.equal(await page.$('.rec-results,.ai-result'),null);
    assert.equal(await page.$('.rec-history button:enabled'),null);
    const chooser=page.waitForFileChooser();
    await key(page,'.rec-project-open');
    await (await chooser).cancel();
    assert.deepEqual(await snapshot(page),initial);
    await key(page,solve);
    await page.waitForSelector('.review-pending');
    await key(page,'.rec-seg[data-view=front] input','Space');
    await page.waitForSelector('.third-review output[data-match=true]');
    await button(page,'撤销','.rec-history');
    await page.waitForSelector('.review-pending');
    await button(page,'重做','.rec-history');
    await page.waitForSelector('.third-review output[data-match=true]');
    console.log('PASS reload and keyboard open preserved exact PNG, lines, confirmation, calibration, dimensions and solver options');

    const broken=path.join(local,'broken.gmproj');
    await writeFile(broken,(await readFile(file)).subarray(0,80));
    await (await page.$(projectInput)).uploadFile(broken);
    await page.waitForSelector('.rec-recovery [role=alert]');
    assert.equal(await page.$('.ai-analysis,.rec-results,.rec-project-save:enabled,.rec-detect:enabled'),null);
    assert.equal(await page.$('.rec-rotate button:enabled, .rec-history button:enabled'),null,
      'invalid replacement must also remove actions from the rotation dialog');
    await button(page,'继续使用上一张');
    await page.waitForSelector(thumb);
    assert.equal((await snapshot(page)).pixels,initial.pixels);
    // Delay only the first project read; a later file always owns the screen.
    await page.evaluate(()=>{
      const original=File.prototype.slice;
      File.prototype.slice=function(...args){
        const blob=original.apply(this,args);
        if(this.name==='calibrated.gmproj' && args[0]===0) {
          const read=blob.arrayBuffer.bind(blob);
          blob.arrayBuffer=async()=>{await new Promise(resolve=>setTimeout(resolve,350));return read();};
        }
        return blob;
      };
    });
    await (await page.$(projectInput)).uploadFile(file);
    await (await page.$(imageInput)).uploadFile(confirmed);
    await page.waitForFunction(()=>document.querySelector('.rec-status').textContent.includes('confirmed.gmproj'));
    await delay(470);
    assert.ok((await snapshot(page)).rows.every(r=>r[2]));
    assert.equal(await page.$('.rec-results'),null);
    console.log('PASS cancelled chooser, broken project lockout, explicit restore, newer file wins over delayed project');
    await button(page,'旋转90°');
    await key(page,'.rec-rotate[open] button[type=submit]');
    await page.waitForFunction(()=>document.querySelector('.rec-canvas')?.width===600);
    const rotated=await snapshot(page);
    assert.deepEqual(rotated.rows,[]);
    assert.deepEqual(rotated.dims,initial.dims);
    assert.equal(await page.$eval('[aria-label="标定点 A X"]',el=>el.value),'504');
    assert.equal(await page.$eval('[aria-label="标定点 B Y"]',el=>el.value),'168');
    assert.match(await page.$eval('.rec-scale-readout',el=>el.textContent),/0\.25 mm\/px/);
    const turn=await download(page,session,local,'turned');
    await open(page,file);
    await open(page,turn);
    assert.deepEqual(await snapshot(page),rotated);
    console.log('PASS 90° rotation preserves scale and moves both points, reopens rotated image with empty line list');
    await open(page,confirmed);
    await page.setOfflineMode(false);
    if(desktop){
      assert.equal(desktop.requests.length,0);
      await input(page,'.solver-dims input','invalid-value');
      await button(page,'AI 分析当前图片');
      await page.waitForSelector('.ai-analysis [role=alert]');
      assert.equal(desktop.requests.length,0,'invalid dimensions were sent to API');
      await input(page,'.solver-dims input',60);
      desktop.holdNextRequest();
      await button(page,'AI 分析当前图片');
      await waitUntil(()=>desktop.requests.length===1);
      const sent=desktop.requests[0].body.messages[1].content;
      const details=JSON.parse(sent.find(p=>p.type==='text').text);
      assert.deepEqual(details.dimensions,{L:60});
      assert.equal(details.calibration.mmPerPixel,0.25);
      assert.equal(details.localSegmentCount,12);
      const jpeg=await page.evaluate(()=>{
        const src=document.querySelector('.rec-canvas');
        const paper=document.createElement('canvas');
        paper.width=src.width;paper.height=src.height;
        const g=paper.getContext('2d');g.fillStyle='white';g.fillRect(0,0,src.width,src.height);g.drawImage(src,0,0);
        return paper.toDataURL('image/jpeg',0.82);
      });
      assert.equal(sent.find(p=>p.type==='image_url').image_url.url,jpeg);
      await open(page,file);
      await waitUntil(()=>desktop.requests[0].closed);
      assert.equal(await page.$('.ai-result'),null);
      assert.equal(desktop.requests.length,1);
      console.log('PASS no implicit requests, precise restored JPEG and metadata on demand, reload cancels AI');
    }
    await page.setOfflineMode(true);
    for(const name of ['scan.png','phone.jpg','cuboid-40x30x20.png']) {
      const fixture=fileURLToPath(new URL('../tests/fixtures/'+name, import.meta.url));
      await (await page.$(imageInput)).uploadFile(fixture);
      await page.waitForFunction(name=>document.querySelector('.rec-status').textContent.includes(name),{},name);
      await key(page,'.rec-detect:enabled');
      await page.waitForFunction(()=>document.querySelector('.rec-status').textContent.includes('识别完成'));
      const scan=await snapshot(page);
      assert.ok(scan.rows.length>=4);
      const project=await download(page,session,local,'detected-'+name.split('.')[0]);
      await open(page,project);
      assert.deepEqual(await snapshot(page),scan);
      console.log('PASS',name,scan.rows.length,'detected segments and preview restored');
    }
    // A failed raster export must not report a completed save or lose edits.
    const before=await snapshot(page);
    await page.evaluate(()=>{
      const original=HTMLCanvasElement.prototype.toBlob;
      HTMLCanvasElement.prototype.toBlob=function(callback){HTMLCanvasElement.prototype.toBlob=original;callback(null);};
    });
    await key(page,'.rec-project-save:enabled');
    await page.waitForFunction(()=>document.querySelector('.rec-status').textContent.includes('保存失败'));
    assert.deepEqual(await snapshot(page),before);
    await download(page,session,local,'after-failure');
    console.log('PASS failed image capture preserves edits and can retry');
  } finally {
    await session.detach();
    if (path.dirname(local)===path.resolve(tmpdir()) && path.basename(local).startsWith('graphmind-check-'))
      await rm(local,{recursive:true,force:true,maxRetries:3});
  }
});
