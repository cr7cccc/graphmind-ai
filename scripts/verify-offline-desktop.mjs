/** node scripts/verify-offline-desktop.mjs <extracted electron.exe>
 * A clean profile. Exercise local navigation before any endpoint is configured.
 */
import assert from 'node:assert/strict';
import { readFile, mkdir } from 'node:fs/promises';
import path from 'node:path';
import { createDesktopTest } from './desktop-test.mjs';
import { key } from './iteration-test.mjs';

const release=JSON.parse(await readFile(new URL('../package.json',import.meta.url),'utf8')).version;
const desktop=await createDesktopTest();
const shots=process.env.OFFLINE_SHOTS;
try {
  if (shots) await mkdir(shots,{recursive:true});
  await desktop.withDesktop(process.argv[2],async page=>{
    const traffic=[], errors=[];
    page.on('request',req=>{
      if(/^https?:/i.test(req.url())||req.method()==='POST')traffic.push(req.url());
    });
    page.on('console',message=>{ if(message.type()==='error')errors.push(message.text()); });
    await page.setOfflineMode(true);
    await page.reload();
    await page.waitForSelector('.home-page');
    assert.equal(await page.evaluate(()=>navigator.onLine),false);
    await key(page,'.nav-about');
    await page.waitForSelector('.about-meta');
    assert.equal(await page.$eval('.about-meta',el=>el.textContent.split(' · ')[0]),'版本 '+release);
    await page.keyboard.press('Escape');
    console.log('PASS offline home reload and packaged version',release);
    const sizes=[[320,735],[390,844],[768,1024],[1024,820],[1366,840],[1920,1080]];
    for (const route of ['','workbench','problems','solver','recognize','practice','records','ai-settings','help','workbench#tutor']) {
      await page.goto('graphmind://app/'+route);
      await page.waitForSelector('main h2');
      if(await page.$('.wb-guide[open]'))await key(page,'.wb-guide .primary-btn');
      if(route.startsWith('workbench'))await page.waitForSelector('.wb-unfold:enabled');
      if(route==='ai-settings'){
        await page.waitForSelector('.ai-form button[type=submit]:enabled');
        assert.equal(await page.$eval('.ai-form input[type=checkbox]',b=>b.checked),false);
        assert.equal(await page.$eval('.ai-form input[type=password]',b=>b.value),'');
      }
      for(const theme of ['light','dark']){
        if (await page.evaluate(()=>document.documentElement.dataset.theme)!==theme) {
          await key(page,'[aria-label="切换深浅色主题"]');
          await page.waitForFunction(t=>document.documentElement.dataset.theme===t,{},theme);
        }
        for (const [width,height] of sizes) {
          await page.setViewport({width,height});
          await page.evaluate(()=>new Promise(resolve=>requestAnimationFrame(()=>requestAnimationFrame(()=>resolve()))));
          const info=await page.evaluate(()=>({
            w:innerWidth,overflow:document.documentElement.scrollWidth-innerWidth,
            heading:document.querySelector('main h2')?.textContent,online:navigator.onLine,
          }));
          assert.ok(info.w===width && info.overflow<=1 && !info.online && info.heading,JSON.stringify({route,theme,width,info}));
          if (shots && (width===1366 || width===390) && ['workbench','ai-settings','workbench#tutor','recognize'].includes(route)) {
            await page.evaluate(async hash=>{
              if(hash)document.querySelector(hash)?.scrollIntoView({block:'start',behavior:'instant'});
              else scrollTo({top:0,behavior:'instant'});
              await new Promise(r=>setTimeout(r,280));
            },route.includes('#')?'#tutor':null);
            await page.screenshot({path:path.join(shots,[route.replace('#','-'),width,theme].join('-')+'.png')});
          }
        }
      }
      console.log('PASS offline',route||'home','6 sizes × 2 themes');
    }
    assert.deepEqual(traffic,[]);
    assert.deepEqual(errors,[]);
    assert.deepEqual(desktop.requests,[]);
    console.log('PASS 120 screen checks, AI off by default, no external requests or console errors');
  });
} finally { await desktop.close(); }
