/** Run against a local Vite (preview) origin or an extracted portable electron.exe.
 * Uses a disposable profile. Does not access a user's real learning records. */
import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { createDesktopTest } from './desktop-test.mjs';
import { enterEdge, press } from './verify-practice.mjs';

const wait = ms => new Promise(resolve => setTimeout(resolve, ms));
const search = (page, q) => page.$eval('.bank-search', (el, value) => {
  Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(el, value);
  el.dispatchEvent(new Event('input', { bubbles: true }));
}, q);
const text = (page, selector) => page.$eval(selector, el => el.innerText);
const enter = async (page, selector) => {
  await page.focus(selector);
  await page.keyboard.press('Enter');
};
const fit = async (page, step) => {
  await wait(300);
  const issues = await page.evaluate(() => {
    const bad = [...document.querySelectorAll('.mr-name, .bank-card, .bank-detail, .quiz-opt, .history-table td, .rec-drop, dialog[open]')]
      .filter(el => el.clientWidth > 0 && el.scrollWidth > el.clientWidth + 2).map(el => el.className || el.tagName);
    if (document.documentElement.scrollWidth > innerWidth + 1) bad.push('document');
    return bad;
  });
  assert.deepEqual(issues, [], step + ' horizontal overflow');
};

async function run(page, base) {
  const errors = [], traffic = [];
  page.on('pageerror', e => errors.push(e.message));
  page.on('request', r => { if (r.method() === 'POST') traffic.push(r.url()); });
  page.setDefaultTimeout(12000);
  const go = async (path, selector) => {
    await page.goto(base + path, { waitUntil: 'domcontentloaded' });
    await page.waitForSelector(selector);
  };

  await page.setViewport({ width: 390, height: 844 });
  await go('/problems', '.bank-card');
  await enter(page, '.bank-card .bank-actions button');
  await page.waitForSelector('.bank-detail');
  await wait(350);
  const opening = await page.$eval('.bank-detail', el => ({
    y: Math.round(el.getBoundingClientRect().top),
    focused: el.contains(document.activeElement),
    leaked: !!el.querySelector('.bank-solution, .bank-answer, .bank-errors, .quiz-opt.correct'),
    labels: [...el.querySelectorAll('.quiz-opt')].map(b => b.innerText.trim()),
  }));
  console.log('Mobile opening', JSON.stringify(opening));
  assert.ok(opening.y >= 0 && opening.y < 180 && opening.focused && !opening.leaked);
  assert.equal(opening.labels.join(''), 'ABCD');
  const drawings = await page.$$eval('.quiz-opt svg', svgs => svgs.map(s => ({
    w: s.viewBox.baseVal.width, h: s.viewBox.baseVal.height, scale: s.getScreenCTM().a,
    visible: !!s.querySelector('.lt-visible'),
  })));
  assert.ok(drawings.length === 4 && drawings.every(d => d.visible &&
    d.w === drawings[0].w && d.h === drawings[0].h && Math.abs(d.scale - drawings[0].scale) < .03));
  await fit(page, 'mobile quiz');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.bank-detail', { hidden: true });
  assert.ok(await page.evaluate(() => document.activeElement.matches('.bank-card button')));
  console.log('PASS keyboard focus, same-scale drawings, hidden explanation, close and restore focus');

  await search(page, 'gm03');
  await page.waitForFunction(() => document.querySelectorAll('.bank-card').length === 1);
  for (let i = 0; i < 2; i++) {
    await enter(page, '.bank-random');
    await page.waitForSelector('.bank-detail');
    assert.match(await text(page, '.bank-detail h2'), /GM-03/);
  }
  await search(page, 'no-results-404');
  await page.waitForSelector('.bank-detail', { hidden: true });
  assert.ok(await page.$eval('.bank-random', b => b.disabled));
  await enter(page, '.bank-reset');
  await page.waitForFunction(() => document.querySelectorAll('.bank-card').length === 14);
  await search(page, 'GM14');
  await enter(page, '.bank-card button');
  await page.waitForSelector('.bank-detail');
  await search(page, 'GM12');
  await enter(page, '.bank-card button');
  await page.waitForSelector('.bank-detail .solve-banner.insufficient');
  assert.match(await text(page, '.bank-detail h2'), /GM-12/);
  await wait(500);
  assert.ok(await page.$('.bank-detail .solve-banner.insufficient'));
  console.log('PASS random stays filtered, no-match disabled, quick question switch cancels stale results');

  await go('/problems?problem=GM-11', '.bank-detail .solve-banner.multiple');
  assert.match(await text(page, '.bank-detail h2'), /GM-11/);
  assert.match(await text(page, '.bank-detail .solve-banner'), /候选/);
  await enter(page, '.bank-reveal');
  const reference = await page.$eval('.bank-answer svg', svg => [...svg.querySelectorAll('path')].map(p => p.getAttribute('d')));
  const correct = await page.$$eval('.quiz-opt svg', (svgs, expected) => svgs.findIndex(svg =>
    JSON.stringify([...svg.querySelectorAll('path')].map(p => p.getAttribute('d'))) === JSON.stringify(expected)), reference);
  assert.ok(correct >= 0);
  await enter(page, '.bank-reveal');
  await enter(page, '.quiz-opt:nth-child(' + (correct + 1) + ')');
  await page.waitForSelector('.quiz-feedback');
  assert.match(await text(page, '.quiz-feedback'), /✓/);
  assert.ok(await page.evaluate(() => [...document.querySelectorAll('.quiz-opt')].every(b => b.disabled)));
  const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gm-history')));
  assert.equal(saved.length, 1);
  assert.equal(saved[0].assistance, 'answer');
  assert.equal(saved[0].problemId, 'GM-11');
  await enter(page, '.bank-detail a[href="/practice?problem=GM-11"]');
  await page.waitForSelector('.practice-canvas');
  assert.equal(await page.$eval('select[aria-label="练习题"]', el => el.value), 'GM-11');
  assert.ok(await page.evaluate(() => scrollY < 12));
  const scales = await page.$$eval('.practice-page .bank-known-views svg', svgs => svgs.map(s => s.getScreenCTM().a));
  assert.ok(scales.length === 2 && Math.abs(scales[0] - scales[1]) < .01, 'inconsistent scales ' + scales.join('/'));
  assert.match(await text(page, '.practice-page .page-head'), /多解/);
  await page.select('.practice-toolbar select', 'GM-12');
  await page.waitForFunction(() => document.querySelector('.practice-toolbar select')?.value === 'GM-12');
  assert.match(await text(page, '.practice-page .page-head'), /示例.*40\s*mm/);
  await fit(page, 'single-view practice');
  console.log('PASS GM-11 example, multi-solution boundary, explicit reveal, 1 assisted submission, practice link');

  await page.evaluate(() => {
    const rec = JSON.parse(localStorage.getItem('gm-history'))[0];
    localStorage.setItem('gm-history', JSON.stringify([null, { ...rec, specName: {} }, rec,
      { at: 1, specId: 'cell-cuboid', specName: '旧记录', targetView: 'left', correct: false }]));
    localStorage.setItem('gm-draw-history', JSON.stringify([{
      at: Date.now(), score: 93, problemId: 'GM-14', problemName: '封闭内腔补主视图', counts: { missing: 1 },
      segments: [{ a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, type:'visible' }],
    }]));
    localStorage.setItem('gm-settings', JSON.stringify({ ...JSON.parse(localStorage.getItem('gm-settings') || '{}'), theme: 'dark' }));
    localStorage.setItem('sentinel', 'keep');
  });
  await go('/records', '.history-table');
  await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
  const records = await text(page, '.records-page');
  assert.match(records, /查看答案后/);
  assert.match(records, /旧记录/);
  assert.match(records, /封闭内腔补主视图/);
  for (const width of [390, 768, 1366]) {
    await page.setViewport({ width, height: 860 });
    await fit(page, 'records ' + width);
  }
  await enter(page, '.records-page a[href="/problems?problem=GM-11"]');
  await page.waitForSelector('.bank-detail');
  assert.match(await text(page, '.bank-detail h2'), /GM-11/);
  await fit(page, 'desktop quiz');
  console.log('PASS records at 390, 768 and 1366 px, partial corruption, legacy data, resume same problem');

  await go('/records', '.danger-zone button');
  const snapshot = () => page.evaluate(() => localStorage.getItem('gm-history'));
  const before = await snapshot();
  await enter(page, '.danger-zone button');
  await page.waitForSelector('dialog[open]');
  assert.ok(await page.evaluate(() => document.activeElement.textContent.includes('取消')));
  await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden: true });
  assert.equal(await snapshot(), before);
  assert.ok(await page.evaluate(() => document.activeElement.matches('.danger-zone button')));
  await page.evaluate(() => {
    const remove = Storage.prototype.removeItem;
    Storage.prototype.removeItem = function (key) {
      if (key === 'gm-history') throw new Error('blocked');
      remove.call(this, key);
    };
    window.undoFailure = () => { Storage.prototype.removeItem = remove; };
  });
  await enter(page, '.danger-zone button');
  await enter(page, 'dialog[open] .confirm-erase');
  await page.waitForSelector('dialog[open] [role=alert]');
  assert.equal(await snapshot(), before);
  await page.evaluate(() => window.undoFailure());
  await Promise.all([page.waitForNavigation({ waitUntil: 'domcontentloaded' }), enter(page, 'dialog[open] .confirm-erase')]);
  await page.waitForSelector('.records-page');
  assert.equal(await snapshot(), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('sentinel')), 'keep');
  assert.equal(await page.$('.history-table'), null);
  console.log('PASS clear cancel, focus, failed deletion feedback, retry, isolated settings');

  await page.setViewport({ width: 390, height: 844 });
  await go('/solver', '.solver-controls');
  await wait(300);
  const solveBottom = await page.$eval('.solver-controls .primary-btn', el => el.getBoundingClientRect().bottom);
  assert.ok(solveBottom <= 844, 'solve action below the first screen: ' + solveBottom);
  const fillNumber = (i, value) => page.$$eval('.solver-dims input', (list, i, value) => {
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(list[i], value);
    list[i].dispatchEvent(new Event('input', { bubbles: true }));
  }, i, value);
  for (const [i, value] of [[0, 'abc'], [1, '0'], [2, '1e999'], [3, '-1'], [4, '0.3']]) {
    await fillNumber(i, value);
    await wait(60);
    assert.equal(await page.$eval('.solver-controls .primary-btn', el => el.disabled), true, 'invalid value ' + value);
    assert.ok(await page.$('.solver-controls [aria-invalid=true]'));
    await fillNumber(i, i < 3 ? '' : i === 3 ? '2000' : '6000');
  }
  await page.waitForSelector('.solver-controls .primary-btn:enabled');
  await fit(page, 'solver inputs');
  await enter(page, '.solver-controls .primary-btn');
  await page.waitForSelector('.solver-results .candidate-card');
  await fit(page, 'solver result');
  await enter(page, '.solver-jump');
  await page.waitForFunction(() => document.activeElement?.matches('.solver-results') &&
    document.activeElement.getBoundingClientRect().top < innerHeight / 2);
  await fillNumber(1, '999');
  await page.waitForSelector('.candidate-card', { hidden: true });
  assert.equal(await page.$('.solver-jump'), null);
  assert.match(await text(page, '.solver-results'), /输入已修改/);
  assert.equal(await page.$('.solver-results .ai-analysis'), null);
  console.log('PASS invalid dimensions and budget, verified candidate, stale-result invalidation');
  await go('/recognize', '.rec-drop');
  await fit(page, 'upload');
  const drop = valid => page.$eval('.rec-drop', async (el, valid) => {
    const canvas = document.createElement('canvas');
    canvas.width = 360;
    canvas.height = 240;
    const ctx = canvas.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0,0,360,240);
    ctx.strokeRect(20,20,80,60);
    const blob = valid ? await new Promise(r => canvas.toBlob(r)) : 'bad-png';
    const transfer = new DataTransfer();
    transfer.items.add(new File([blob], 'demo.png', {type: 'image/png'}));
    for (const type of ['dragover', 'drop']) {
      const event = new DragEvent(type, { bubbles:true, cancelable: true, dataTransfer: transfer });
      el.dispatchEvent(event);
      if (!event.defaultPrevented) throw new Error(type + ' must prevent browser navigation');
    }
  }, valid);
  await drop(true);
  await page.waitForSelector('.rec-canvas[aria-disabled=false]');
  await page.evaluate(() => window.scrollTo({ top: document.body.scrollHeight, behavior: 'instant' }));
  await drop(false);
  await page.waitForSelector('.rec-canvas[aria-disabled=true]');
  assert.match(await text(page, '.recognize-page'), /继续使用上一张/);
  assert.match(await text(page, '.rec-canvas-wrap'), /上一张图纸.*只读/);
  assert.equal(await page.$('.rec-side :is(input,select,button):enabled, .rec-drop button:enabled:not(.rec-upload)'), null);
  await fit(page, 'invalid replacement');
  assert.ok(await page.evaluate(() => document.activeElement.textContent.includes('上传失败') &&
    document.activeElement.closest('main') && document.activeElement.getBoundingClientRect().top >=
    document.querySelector('.topbar').getBoundingClientRect().bottom), 'focus the failure notice below navigation');
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent), '继续使用上一张');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.rec-canvas[aria-disabled=false]');
  assert.equal(await page.evaluate(() => document.activeElement.matches('.rec-upload')), true);
  assert.doesNotMatch(await text(page, '.rec-canvas-wrap'), /只读/);
  await enter(page, '.mobile-menu');
  await enter(page, '.records-link');
  await page.waitForSelector('.records-page');
  assert.equal(await page.$eval('.mobile-menu', el => el.getAttribute('aria-expanded')), 'false');
  assert.ok(await page.evaluate(() => scrollY < 12));
  assert.deepEqual(traffic, []);
  assert.deepEqual(errors, []);
  console.log('PASS drop and invalid replacement, mobile menu, no page errors, zero POST requests');

  await page.evaluate(() => localStorage.removeItem('gm-onboarded'));
  await go('/problems', '.bank-card');
  await enter(page, '.bank-card .bank-actions .ghost-btn');
  await page.waitForSelector('#draft');
  await page.waitForFunction(() => Number(document.querySelector('.draft-progress')?.value) > 0);
  await wait(850);
  await page.keyboard.press('Tab');
  assert.ok(await page.evaluate(() => document.activeElement.matches('.draft-controls button:first-child')),
    'first Tab from the demonstration reaches the playback control');
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.draft-controls button').textContent === '播放');
  const pausedAt = await page.$eval('.draft-progress', el => el.value);
  await wait(180);
  const demo = await page.evaluate(() => {
    const box = document.querySelector('#draft').getBoundingClientRect();
    return { pane: document.querySelector('.workbench-page').dataset.pane, top: Math.round(box.top),
      height: Math.round(box.height), covered: !!document.querySelector('.onboard-panel'),
      correct: document.querySelector('.problem-brief')?.innerText.includes('GM-10') };
  });
  console.log('Mobile demo', JSON.stringify(demo));
  assert.equal(await page.$eval('.draft-progress', el => el.value), pausedAt);
  await page.keyboard.press('Enter');
  await page.waitForFunction(at => Number(document.querySelector('.draft-progress').value) > Number(at), {}, pausedAt);
  await go('/workbench', '.onboard-panel');
  const guide = await page.evaluate(() => ({
    focused: document.activeElement?.textContent?.trim() === '开始学习',
    cardFraction: document.querySelector('.model-card').offsetWidth / document.querySelector('.model-list').clientWidth,
  }));
  console.log('Workbench guide', JSON.stringify(guide));
  assert.ok(demo.pane === 'teach' && demo.correct && !demo.covered && demo.height > 0 && demo.top >= 110 && demo.top < 210);
  assert.ok(guide.focused && guide.cardFraction < .95);
  await page.keyboard.press('Tab');
  assert.equal(await page.evaluate(() => document.activeElement.textContent.trim()), '跳过');
  await page.keyboard.press('f');
  assert.notEqual(await page.evaluate(() => document.body.dataset.gmFullscreen), '1');
  await page.keyboard.press('Enter');
  await page.waitForSelector('.onboard-panel', { hidden: true });
  await enter(page, '.wb-quickbar button[aria-pressed]');
  await page.waitForFunction(() => document.body.dataset.gmFullscreen === '1');
  await enter(page, '.wb-quickbar button[aria-haspopup=dialog]');
  await page.waitForSelector('.onboard-panel');
  await page.keyboard.press('Escape');
  await page.waitForSelector('.onboard-panel', { hidden: true });
  assert.ok(await page.evaluate(() => document.activeElement.matches('.wb-quickbar button[aria-haspopup=dialog]') &&
    document.body.dataset.gmFullscreen === '1'));
  await page.keyboard.press('Escape');
  await page.waitForFunction(() => document.body.dataset.gmFullscreen === '0');
  for (const width of [390, 768]) {
    await page.setViewport({ width, height: 844 });
    const select = '.wb-quick-select select';
    const key = await page.$eval(select, (el, last) => el.options[last ? el.length - 1 : 0].value, width === 390);
    await page.select(select, key);
    await fit(page, 'model switch');
    assert.ok(await page.$eval('.model-card.active', el => {
      const list = el.parentElement.getBoundingClientRect(), box = el.getBoundingClientRect();
      return box.left >= list.left - 1 && box.right <= list.right + 1 && box.width < list.width * .95 &&
        el.getAttribute('aria-pressed') === 'true';
    }), 'current model should be visible in its own scroll area');
  }
  await page.setViewport({ width: 390, height: 844 });
  console.log('PASS visible demo, keyboard guide, nested Escape and compact model list at 390 and 768 px');

  // Hold the real solver reply, without manufacturing a candidate or its score.
  const hook = await page.evaluateOnNewDocument(() => {
    window.held = [];
    window.Worker = class extends Worker {
      constructor(...args) {
        super(...args);
        this.addEventListener('message', event => {
          if (!event.data.done) return;
          event.stopImmediatePropagation();
          window.held.push(() => this.onmessage(event));
        });
      }
    };
  });
  await go('/practice?problem=GM-11', '.practice-canvas');
  const line = { a: { x: 0, y: 0 }, b: { x: 20, y: 0 }, type: 'visible' };
  const pending = async n => {
    await enterEdge(page, line);
    await press(page, '提交判题');
    assert.equal(await page.$('.practice-evaluation, .practice-right .ai-analysis'), null, 'never grade a partial reference set');
    await page.waitForFunction(n => window.held.length === n, {}, n);
  };
  await pending(1);
  await press(page, '撤销');
  await page.evaluate(() => window.held[0]());
  await wait(150);
  assert.equal(await page.$('.practice-evaluation'), null);
  assert.equal(await page.evaluate(() => localStorage.getItem('gm-draw-history')), null);
  await page.select('.practice-toolbar select', 'GM-03');
  await pending(2);
  await page.select('.practice-toolbar select', 'GM-11');
  await page.evaluate(() => window.held[1]());
  await pending(3);
  await page.evaluate(() => window.held[2]());
  await page.waitForSelector('.practice-evaluation');
  assert.deepEqual(await page.evaluate(() => JSON.parse(localStorage.getItem('gm-draw-history')).map(r => r.problemId)), ['GM-11']);
  await page.removeScriptToEvaluateOnNewDocument(hook.identifier);
  assert.deepEqual(traffic, []);
  assert.deepEqual(errors, []);
  console.log('PASS real delayed worker, no grading until ready, edits and switches discard queued submissions');
}

const target = process.argv[2] || 'http://127.0.0.1:5173';
if (/\.exe$/i.test(target)) {
  const desktop = await createDesktopTest();
  try {
    await desktop.withDesktop(target, async page => {
      await desktop.configure(page);
      await run(page, 'graphmind://app');
      assert.equal(desktop.requests.length, 0);
    });
  } finally { await desktop.close(); }
} else {
  const url = new URL(target);
  assert.ok(['127.0.0.1','localhost','[::1]'].includes(url.hostname), 'Use a loopback test server');
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    headless: true, args: ['--enable-unsafe-swiftshader', '--hide-scrollbars'],
  });
  try { await run(await browser.newPage(), url.origin); } finally { await browser.close(); }
}
