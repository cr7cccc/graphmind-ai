import assert from 'node:assert/strict';
import { setTimeout as pause } from 'node:timers/promises';
import { verify, key } from './iteration-test.mjs';
import { waitUntil } from './desktop-test.mjs';

await verify(async (page,origin,desktop) => {
  await page.goto(origin+'/workbench#tutor');
  await page.waitForSelector('.wb-unfold:enabled');
  if(await page.$('.wb-guide[open]'))await page.keyboard.press('Escape');
  await page.waitForSelector('.tutor-rec button:enabled');
  const draft = 'draft-only-'+'a'.repeat(160);
  const field='.tutor-input input';
  await page.focus(field);
  await page.keyboard.sendCharacter(draft);
  const ask = await page.waitForFunction(()=>[...document.querySelectorAll('.tutor-rec button')].find(n=>n.textContent.includes('长对正')));
  await ask.asElement().focus();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.tutor-msg.assistant');
  const question=await page.$eval('.tutor-msg.user p',node=>node.textContent);
  assert.equal(question,'长对正、高平齐、宽相等在本题如何体现？');
  assert.equal(await page.$eval(field,node=>node.value),draft,'推荐问题清空了未发送的草稿');
  if (desktop) {
    await waitUntil(()=>desktop.requests.length===1);
    const text=JSON.stringify(desktop.requests[0].body);
    assert.ok(text.includes(question) && !text.includes('draft-only'));
  }
  console.log('PASS quick question keeps private draft and submits only the full selected question');
  await key(page,field);
  await page.waitForFunction(()=>document.querySelectorAll('.tutor-msg.assistant').length===2);
  assert.equal(await page.$eval(field,el=>el.value),'');
  for (const width of [320,390,768,960,1024,1121,1280,1320,1366,1440,1920]){
    await page.setViewport({width,height:844});
    await pause(80);
    const issues=await page.evaluate(()=>{
      const nodes = ['.tutor-panel','.tutor-history','.tutor-msg','.tutor-rec button','.tutor-input button'];
      const bad=[...document.querySelectorAll(nodes.join(','))].filter(e=>e.scrollWidth>e.clientWidth+1).map(n=>n.className);
      if(document.documentElement.scrollWidth>innerWidth+1)bad.push('page');
      if(document.querySelector('.tutor-input input').clientWidth<122)bad.push('input');
      return bad;
    });
    assert.deepEqual(issues,[],'overflow '+width+'px');
  }
  if (desktop) assert.equal(desktop.requests.length,2);
  console.log('PASS no overflow at 11 widths with long text, keyboard submission clears sent draft');
});
