// Pass the electron.exe extracted by the Windows release launcher, and optionally the previous release runtime.
import assert from 'node:assert/strict';
import { readFile, writeFile } from 'node:fs/promises';
import path from 'node:path';
import { createDesktopTest, clickLabel, waitUntil } from './desktop-test.mjs';
import { solveUploadedFixture, verifyUploadComparison } from './verify-upload.mjs';
import { verifyComparison } from './verify-compare.mjs';

const [runtime, previousRuntime] = process.argv.slice(2);
assert.ok(runtime, 'Usage: node scripts/verify-upload-desktop.mjs <electron.exe> [previous electron.exe]');
const { local, requests, endpoint, withDesktop, configure, holdNextRequest, close } = await createDesktopTest();

try {
  let previousRecord;
  if (previousRuntime) {
    await withDesktop(previousRuntime, async page => {
      await configure(page);
      await page.goto('graphmind://app/practice?problem=GM-06');
      const canvas = await page.waitForSelector('.practice-canvas');
      await canvas.scrollIntoView();
      const box = await canvas.boundingBox();
      await page.mouse.move(box.x + box.width * 0.2, box.y + box.height * 0.4);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4);
      await page.mouse.up();
      await clickLabel(page, '提交判题');
      await page.waitForFunction(() => !!localStorage.getItem('gm-draw-history'));
      previousRecord = await page.evaluate(() => localStorage.getItem('gm-draw-history'));
      assert.equal(JSON.parse(previousRecord)[0].problemId, 'GM-06');
    });
  }
  await withDesktop(runtime, async page => {
    if (previousRuntime) {
      assert.equal(await page.evaluate(() => localStorage.getItem('gm-draw-history')), previousRecord);
      const settings = await page.evaluate(() => window.graphmindAI.get());
      assert.equal(settings.enabled, true);
      assert.equal(settings.endpoint, endpoint + '/chat/completions');
      console.log('PASS previous release drawing record and API settings survive the upgrade');
    } else await configure(page);

    await verifyComparison(page, 'graphmind://app/solver');
    await page.goto('graphmind://app/recognize');
    await verifyUploadComparison(page);
    assert.equal(requests.length, 0);
    console.log('PASS uploaded elevations compare without API traffic');
    await page.goto('graphmind://app/recognize');
    await page.waitForSelector('.rec-upload');
    assert.equal(await page.$('.candidate-card'), null);
    await solveUploadedFixture(page);
    assert.ok(await page.$('.candidate-card'), 'Expected a verified candidate');
    assert.equal(requests.length, 0);
    console.log('PASS packaged offline upload → confirmed drawing → verified cuboid without AI traffic');

    holdNextRequest();
    await clickLabel(page, 'AI 解释求解结果');
    await waitUntil(() => requests.length === 1);
    const snapshot = JSON.parse(requests[0].body.messages[1].content);
    assert.equal(snapshot.status, 'unique');
    assert.equal(snapshot.input.constraints.W, 30);
    assert.equal(requests[0].body.model, 'local-text');
    const width = (await page.$$('.rec-side .solver-dims input'))[1];
    await width.focus();
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.press('Backspace');
    await width.type('999');
    await page.waitForFunction(() => !document.querySelector('.candidate-card') &&
      ![...document.querySelectorAll('button')].some(b => b.textContent.trim() === 'AI 解释求解结果' && !b.disabled));
    await waitUntil(() => requests[0].closed);
    assert.equal(requests.length, 1);
    await clickLabel(page, '确认并求解第三视图');
    await page.waitForSelector('.bank-detail .solve-banner.contradiction');
    assert.equal(requests.length, 1);
    await clickLabel(page, 'AI 解释求解结果');
    await page.waitForSelector('.ai-result');
    const fresh = JSON.parse(requests[1].body.messages[1].content);
    assert.equal(fresh.input.constraints.W, 999);
    assert.equal(fresh.status, 'contradiction');
    console.log('PASS edit cancels active AI, removes stale result and new explanation carries W=999');

    const broken = path.join(local, 'broken.png');
    await writeFile(broken, 'not an image');
    await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
    await (await page.$('input[type=file]')).uploadFile(broken);
    await page.waitForFunction(() => document.querySelector('.rec-canvas')?.getAttribute('aria-label') === '上一张图纸');
    assert.equal(await page.$('.ai-analysis'), null);
    assert.equal(requests.length, 2);
    await page.waitForFunction(() => [...document.querySelectorAll('button')].some(el => el.textContent === '继续使用上一张'));
    const recovery = await page.evaluate(() => {
      const el = [...document.querySelectorAll('button')].find(b => b.textContent === '继续使用上一张');
      const r = el.getBoundingClientRect();
      const hit = document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2);
      return { y: Math.round(r.top), hit: hit?.tagName, visible: el.contains(hit) &&
        r.top >= document.querySelector('.topbar').getBoundingClientRect().bottom && r.bottom <= innerHeight };
    });
    console.log('Recovery control after failed replacement', JSON.stringify(recovery));
    assert.ok(recovery.visible, 'the app must reveal the recovery button without a test scroll');
    await clickLabel(page, '继续使用上一张');
    await page.waitForSelector('.rec-canvas[aria-disabled=false]');
    assert.equal(requests.length, 2);
    await clickLabel(page, 'AI 分析当前图片');
    await waitUntil(() => requests.length === 3);
    const image = requests[2].body.messages[1].content.find(part => part.type === 'image_url').image_url.url;
    const expected = await page.evaluate(async data => {
      const bitmap = new Image();
      bitmap.src = 'data:image/png;base64,' + data;
      await bitmap.decode();
      const surface = document.createElement('canvas');
      surface.width = bitmap.width;
      surface.height = bitmap.height;
      surface.getContext('2d').drawImage(bitmap, 0, 0);
      return surface.toDataURL('image/jpeg', 0.82);
    }, (await readFile(new URL('../tests/fixtures/cuboid-40x30x20.png', import.meta.url))).toString('base64'));
    assert.equal(image, expected);
    assert.equal(requests[2].body.model, 'local-vision');
    assert.ok(requests.every(request => request.path === '/v1/chat/completions'));
    console.log('PASS failed replacement sends nothing; explicit vision request sends the exact restored drawing');
  });
} finally {
  await close();
}
