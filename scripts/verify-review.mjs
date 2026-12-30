/** Independent third-view review. Run with preview URL or "desktop <electron.exe>". */
import assert from 'node:assert/strict';
import { mkdir, mkdtemp, readdir, readFile, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { setTimeout as delay } from 'node:timers/promises';
import path from 'node:path';
import puppeteer from 'puppeteer-core';
import { clickLabel, createDesktopTest, waitUntil } from './desktop-test.mjs';

const edge = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const snap = async (page, name) => {
  if (!process.env.REVIEW_SHOTS) return;
  await mkdir(process.env.REVIEW_SHOTS, { recursive: true });
  await page.screenshot({ path: path.join(process.env.REVIEW_SHOTS, name + '.png') });
};
const text = (page, selector) => page.$eval(selector, node => node.textContent);
const press = async (page, selector, key = 'Enter') => {
  await page.focus(selector);
  await page.keyboard.press(key);
};
async function fill(page, selector, value) {
  await page.focus(selector);
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  if (value !== '') await page.keyboard.type(String(value));
}
const solve = '.rec-side .primary-btn';
const scale = '[aria-label="手动比例 mm/px"]';
const combo = '[aria-label="求解视图组合"]';
const count = page => page.$$eval('.rec-seg', rows => rows.length);

// Exactly the same ink on transparent and opaque paper. The first two
// elevations are 40 × 20 and 40 × 30 mm. The left view is 30 × 20 mm.
async function drawing(page, name, transparent, left = true) {
  await page.evaluate(async (name, transparent, left) => {
    const surface = document.createElement('canvas');
    surface.width = 400;
    surface.height = 320;
    const ctx = surface.getContext('2d');
    if (!transparent) {
      ctx.fillStyle = '#fff';
      ctx.fillRect(0, 0, 400, 320);
    }
    ctx.lineWidth = 2;
    ctx.strokeRect(40, 40, 80, 40);
    ctx.strokeRect(40, 190, 80, 60);
    if (left) ctx.strokeRect(240, 40, 60, 40);
    const transfer = new DataTransfer();
    transfer.items.add(new File([await new Promise(resolve => surface.toBlob(resolve))], name, { type: 'image/png' }));
    const input = document.querySelector('input[type=file]');
    input.files = transfer.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  }, name, transparent, left);
  await page.waitForFunction(file => document.querySelector('.rec-status')?.textContent.includes(file), {}, name);
  const detect = await page.waitForFunction(() => [...document.querySelectorAll('.rec-drop button')].find(b => b.textContent === '识别候选'));
  await detect.asElement().focus();
  await page.keyboard.press('Enter');
  await page.waitForFunction(() => document.querySelector('.rec-status')?.textContent.includes('识别完成'));
}
async function withinViewport(page, selector) {
  return page.$eval(selector, node => {
    const r = node.getBoundingClientRect(), bar = document.querySelector('.topbar').getBoundingClientRect();
    return { top: Math.round(r.top), bottom: Math.round(r.bottom), visible: r.top >= bar.bottom && r.bottom <= innerHeight };
  });
}

async function verifyIndependence(page, origin, desktop) {
  const shots = desktop ? 'desktop' : 'edge';
  const output = '.rec-results .solve-summary.unique';
  const review = '.rec-results .third-review';
  const badge = review + ' output';
  const left = '.rec-seg[data-view="left"]';
  const top = '.rec-seg[data-view="top"]';
  const triggers = '.rec-history button';
  const assertBadge = async value => {
    await page.waitForFunction((query, expected) => document.querySelector(query)?.textContent === expected,
      { timeout: 4000 }, badge, value);
  };
  const jobs = () => page.evaluate(() => window.reviewJobs);
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    window.reviewJobs = [];
    Worker.prototype.postMessage = function (request, ...rest) {
      if (request.input?.combo) {
        const { combo, views, budget, constraints, cellSize } = request.input;
        window.reviewJobs.push({ combo, views: Object.keys(views), budget, constraints, cellSize });
        if (window.holdReview) {
          window.holdReview = false;
          const dispatch = this.onmessage;
          this.onmessage = event => {
            if (!event.data.done || event.data.id !== request.id) return dispatch.call(this, event);
            this.onmessage = dispatch;
            window.deliverReview = () => dispatch.call(this, event);
          };
        }
      }
      return post.call(this, request, ...rest);
    };
  });
  await fill(page, scale, '0.5');
  await page.setViewport({ width: 1440, height: 900 });
  const project = async (choice, missing) => {
    await page.select(combo, choice);
    await press(page, solve);
    await page.waitForSelector(output, { timeout: 6000 });
    await assertBadge('图线一致');
    const sent = (await jobs()).at(-1);
    assert.deepEqual(sent.views, choice.split('-'));
    assert.equal(sent.cellSize, 10);
    assert.deepEqual(sent.budget, { maxCandidates: 1500, maxMs: 6000 });
    assert.match(await text(page, review + ' h4'), new RegExp(missing));
    assert.equal((await page.$$(review + ' line[data-kind=shared]')).length, 4);
  };
  await project('front-left', '俯视图');
  await page.setOfflineMode(true);
  await project('top-left', '主视图');
  await project('front-top', '左视图');
  console.log('PASS all three pairs, two solver inputs only, same budgets, offline projection');
  const initial = await text(page, output);
  const original = await text(page, '.solver-cands');
  const calls = (await jobs()).length;
  await press(page, left + ' button[aria-label^="删除线段"]');
  await assertBadge('1 处差异');
  assert.equal((await page.$$(review + ' line[data-kind=a]')).length, 1);
  await press(page, left + ' .rec-seg-ops button:nth-child(2)');
  await page.waitForSelector('.review-pending');
  assert.equal(await page.$(review), null);
  await press(page, left + '.uncertain input[type=checkbox]', 'Space');
  await assertBadge('2 处差异');
  await press(page, '.rec-new-line');
  await page.waitForSelector('dialog[open]');
  await page.select('dialog [aria-label="所属视图"]', 'left');
  await press(page, 'dialog button[type=submit]');
  await page.waitForSelector('dialog [role=alert]');
  for (const [label, value] of [['起点 X',250], ['起点 Y',48], ['终点 X',280], ['终点 Y',48]]) await fill(page, 'dialog [aria-label="' + label + '"]', value);
  await press(page, 'dialog button[type=submit]');
  await assertBadge('3 处差异');
  assert.deepEqual(await page.$$eval('.third-review line[data-kind]', lines => lines.map(l => l.dataset.kind).sort()), ['a','b','changed','shared','shared']);
  assert.equal(await text(page, output), initial);
  assert.equal(await text(page, '.solver-cands'), original);
  assert.equal((await jobs()).length, calls);
  assert.equal(desktop?.requests.length ?? 0, 0);
  console.log('PASS deleting, changing and adding on the third view preserved candidates and worker count');
  await page.$eval('.third-review', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  await snap(page, shots + '-review-1440');
  await press(page, review + ' button[data-kind="b"]');
  await press(page, review + ' .compare-locate button:last-child');
  assert.match(await text(page, review + ' .compare-locate'), /\(5, 4\).*\(20, 4\) mm/);
  await verifyExport(page, shots);
  await page.$eval(review + ' svg', el => el.focus());
  assert.ok(await page.evaluate(() => document.activeElement.matches('svg.compare-plot')));
  await page.keyboard.press('Home');
  await page.setViewport({width:390,height:844});
  await page.$eval('.third-review', el => el.scrollIntoView({block:'start',behavior:'instant'}));
  await snap(page, shots + '-review-390');
  for (const width of [320, 390, 768, 1366]) {
    await page.setViewport({width,height:844});
    assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'review overflow ' + width);
    assert.ok(await page.$$eval('.third-review .compare-tools button', buttons => buttons.every(b =>
      b.offsetHeight <= 43 && b.scrollWidth <= b.clientWidth + 1)), 'layer text should not wrap ' + width);
  }
  await press(page, triggers + ':first-child');
  await assertBadge('2 处差异');
  assert.equal(await page.$('.compare-locate'), null, 'undone extra line must no longer be locatable');
  assert.equal((await page.$$(review + ' button[data-kind][aria-pressed=true]')).length, 0);
  assert.equal(await page.$eval(review + ' button[data-kind=b]', b => b.disabled), true);
  await press(page, triggers + ':last-child');
  await assertBadge('3 处差异');
  await press(page, top + ' button[aria-label^="删除线段"]');
  assert.equal(await page.$('.rec-results'), null);
  await press(page, triggers + ':first-child');
  assert.equal(await page.$('.rec-results'), null);
  console.log('PASS keyboard difference location, responsive layout, undo/redo, known-view invalidation');
  await page.evaluate(() => { window.holdReview = true; });
  await press(page, solve);
  await page.waitForFunction(() => !!window.deliverReview);
  await page.select(combo, 'top-left');
  await page.evaluate(() => window.deliverReview());
  await page.waitForFunction(() => document.querySelector('.rec-status')?.textContent.includes('输入已修改'));
  assert.equal(await page.$('.rec-results'), null);
  await drawing(page, 'two-only.png', true, false);
  assert.equal(await count(page), 8);
  await fill(page, scale, '0.5');
  await press(page, solve);
  await page.waitForSelector(output);
  assert.equal(await page.$('.third-review,.review-pending'), null);
  await press(page, triggers + ':first-child');
  assert.equal(await count(page), 0);
  assert.equal(await page.$('.rec-results'), null);
  assert.equal(await page.$eval(triggers + ':first-child', el => el.disabled), true);
  console.log('PASS ignored late worker after pair change, two-only solve, fresh file resets history');
  await page.setOfflineMode(false);
  await page.goto(origin + '/recognize');
  await page.waitForSelector('.rec-example', {timeout: 3500});
  await press(page, '.rec-example');
  await page.waitForSelector('.rec-canvas');
  assert.equal(await count(page), 0, 'example must not prefill simulated recognition');
  await press(page, '.rec-drop button.rec-detect');
  await page.waitForFunction(() => document.querySelectorAll('.rec-seg').length === 12);
  await press(page, solve);
  await assertBadge('图线一致');
  await press(page, '.rec-edit-again');
  assert.equal(await page.evaluate(() => document.activeElement.matches('.rec-toolbar button.on')), true);
  assert.ok((await withinViewport(page, '.rec-toolbar')).visible);
  console.log('PASS real built-in raster → recognition → verification → edit');
}

async function verifyExport(page, label) {
  const local = await mkdtemp(path.join(tmpdir(), 'gm-review-'));
  const session = await page.createCDPSession();
  try {
    await session.send('Page.setDownloadBehavior', { behavior: 'allow', downloadPath: local });
    await press(page, '.third-review .review-export');
    const name = 'GraphMind-左视图复核-1.svg';
    for (let i = 0; i < 100 && !(await readdir(local)).includes(name); i++) await delay(50);
    const svg = await readFile(path.join(local, name), 'utf8');
    assert.doesNotMatch(svg, /data:image|<image|\.png|local-vision|<script/i);
    assert.match(svg, /30 × 20 mm/);
    for (const category of ['缺线', '多线', '线型冲突']) assert.ok(svg.includes(category + ' 1 段'));
    const parsed = await page.evaluate(content => {
      const doc = new DOMParser().parseFromString(content, 'image/svg+xml');
      return [doc.querySelectorAll('parsererror').length, doc.querySelectorAll('line').length,
        doc.querySelectorAll('line[stroke-dasharray]').length];
    }, svg);
    assert.deepEqual(parsed, [0, 13, 1], 'four candidate lines, four reference lines, five overlay segments');
    if (process.env.REVIEW_SHOTS) await writeFile(path.join(process.env.REVIEW_SHOTS, label + '-review.svg'), svg);
    console.log('PASS actual SVG download, independent of zoom and focus, correct geometry and line types');
  } finally {
    await session.detach();
    if (path.dirname(local) === path.resolve(tmpdir()) && path.basename(local).startsWith('gm-review-')) {
      await rm(local, { recursive: true, force: true, maxRetries: 3 });
    }
  }
}

async function verifyModel(page, origin) {
  await page.goto(origin + '/solver');
  await page.waitForSelector('.solver-controls');
  const [pair, source] = await page.$$('.solver-controls select');
  await pair.select('front-left');
  await source.select('cylinder');
  await press(page, '.solver-controls button.primary-btn');
  await page.waitForSelector('.solve-banner.multiple', { timeout: 8000 });
  assert.equal(await page.$('.third-review'), null);
  const cards = () => page.$$eval('.candidate-card', nodes => nodes.map(n => n.textContent));
  const before = await cards();
  const box = before.findIndex(t => t.includes('长方体'));
  const cylinder = before.findIndex(t => t.includes('圆柱'));
  assert.ok(box >= 0 && cylinder >= 0 && box !== cylinder);
  const previous = await text(page, '.solve-banner');
  await press(page, '.solver-proof > summary');
  await page.waitForSelector('.third-review select');
  await page.select('.third-review select', String(cylinder));
  await page.waitForSelector('.third-review output[data-match=true]');
  assert.ok((await page.$$('.third-review line[data-kind=shared]')).length > 30);
  await page.select('.third-review select', String(box));
  await page.waitForSelector('.third-review output[data-match=false]');
  assert.deepEqual(await cards(), before);
  assert.equal(await text(page, '.solve-banner'), previous);
  assert.equal((await page.$$('.compare-choices select')).length, 2);
  await press(page, '.solver-proof > summary');
  await page.waitForSelector('.third-review', {hidden:true});
  await fill(page, '.solver-dims input', 999);
  assert.equal(await page.$('.solver-proof,.candidate-card,.compare-panel'), null);
  console.log('PASS original model opt-in, cylinder matches, box differs, A/B preserved, edit clears result');
}

async function verifyInterface(page, origin) {
  await page.goto(origin + '/help');
  await page.waitForSelector('input[aria-label="搜索帮助"]');
  await page.setOfflineMode(true);
  const search = 'main input[type=search]';
  const type = async value => {
    await fill(page, search, '');
    await page.keyboard.sendCharacter(value);
  };
  for (const width of [320, 340, 375, 390, 768, 900, 1024, 1280, 1366]) {
    await page.setViewport({width,height:844});
    assert.ok(await page.evaluate(() => {
      const el = document.querySelector('.brand-text h1'), r = el.getBoundingClientRect();
      const next = document.querySelector(document.querySelector('.mobile-menu').offsetWidth ? '.records-link' : '.main-nav');
      return r.left + el.scrollWidth + 4 <= next.getBoundingClientRect().left && document.documentElement.scrollWidth <= innerWidth;
    }), 'navigation overlap ' + width);
  }
  await type('复核');
  assert.equal((await page.$$('.help-section details')).length, 1);
  await press(page, '.help-section summary');
  assert.match(await text(page, 'details[open]'), /第三张仅作对照/);
  await type('notfound');
  assert.ok(await page.$('.help-page .empty-state'));
  await page.keyboard.press('Escape');
  assert.ok((await page.$$('.help-section details')).length >= 10);
  await page.setOfflineMode(false);
  await page.goto(origin + '/workbench');
  await page.waitForSelector('.model-search');
  if (await page.$('dialog[open]')) await page.keyboard.press('Escape');
  await page.waitForSelector('dialog[open]', { hidden:true });
  await page.setOfflineMode(true);
  const total = (await page.$$('.model-card')).length;
  assert.ok(total > 10);
  assert.equal((await page.$$('.m-desc')).length, 1);
  await type('cell-notch');
  assert.equal((await page.$$('.model-card')).length, 1);
  await page.keyboard.press('Enter');
  await page.waitForSelector('.model-card.active');
  assert.equal(await page.$eval('[aria-label="快速切换题目"]', el => el.value), 'cell-notch');
  await type('abcxyz');
  assert.ok(await page.$('.wb-left .empty-state'));
  await page.keyboard.press('Escape');
  assert.equal((await page.$$('.model-card')).length, total);
  await type('圆柱');
  await page.keyboard.press('Enter');
  assert.equal(await page.$eval('[aria-label="快速切换题目"]', el => el.value), 'cylinder');
  await page.setOfflineMode(false);
  console.log('PASS keyboard and offline model and help search, no results, Escape, 320–1366px navigation');
}

async function verifyWorkbench(page, origin) {
  await page.goto(origin + '/workbench#tutor');
  const input = '[aria-label="教学助手输入"]';
  await page.waitForSelector(input, {visible:true});
  await page.waitForSelector('.drawing2d svg');
  await page.waitForSelector('.drawing-loading', {hidden:true});
  assert.equal(await page.$eval('#param-r', el => el.value), '15');
  await press(page, '.wb-left [role=tab]:last-child');
  await press(page, '.wb-left [aria-label="读图反求"] .primary-btn');
  await page.waitForSelector('.solve-result');

  // In the same event turn as the change, before the debounced geometry rebuild.
  const during = await page.evaluate(async input => {
    const slider = document.querySelector('#param-r');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(slider, '18');
    slider.dispatchEvent(new Event('input', { bubbles: true }));
    await Promise.resolve();
    return {
      radius: slider.closest('.param-row').querySelector('.param-val').textContent,
      tutor: document.querySelector(input).disabled,
      solve: document.querySelector('.wb-left .primary-btn').disabled,
      export: [...document.querySelectorAll('#drawing button')].find(b => b.textContent === '导出 SVG').disabled,
      result: !!document.querySelector('.solve-result'),
    };
  }, input);
  assert.deepEqual(during, {radius:'18', tutor:true, solve:true, export:true, result:false});
  await page.waitForSelector(input + ':enabled');
  assert.equal(await page.$('.solve-result'), null);
  await press(page, '.wb-left [role=tab]:nth-child(3)');
  await press(page, '.source-actions button');
  await page.waitForSelector('.selftest');
  assert.equal(JSON.parse(await text(page, '.source-json')).params.r, 18);
  const switched = await page.evaluate(async input => {
    const select = document.querySelector('[aria-label="快速切换题目"]');
    select.value = 'cell-notch';
    select.dispatchEvent(new Event('change', { bubbles: true }));
    await Promise.resolve();
    return {
      tutor: document.querySelector(input).disabled,
      source: !!document.querySelector('.source-json,.selftest'),
      locked: [...document.querySelectorAll('.source-actions button')].every(b => b.disabled),
    };
  }, input);
  assert.deepEqual(switched, {tutor:true, source:false, locked:true});
  await page.waitForSelector('.source-json');
  assert.equal(JSON.parse(await text(page, '.source-json')).spec, 'cell-notch');
  assert.equal(await page.$('.selftest'), null);
  await page.select('[aria-label="快速切换题目"]', 'cylinder');
  await page.waitForSelector(input + ':enabled');
  const ready = JSON.parse(await text(page, '.source-json'));
  assert.equal(ready.spec, 'cylinder');
  assert.deepEqual(ready.params, {r:15, h:30});
  console.log('PASS radius edit and model switch invalidate reconstruction, tutor, export and self-test until ready');
}

async function verifyActiveApi(page, desktop) {
  const { requests, holdNextRequest } = desktop;
  assert.equal(requests.length, 0);
  await clickLabel(page, 'AI 分析当前图片');
  await waitUntil(() => requests.length === 1);
  assert.equal(requests[0].body.model, 'local-vision');
  const url = requests[0].body.messages[1].content.find(part => part.type === 'image_url').image_url.url;
  assert.match(url, /^data:image\/jpeg;base64,/);
  const picture = await page.evaluate(async url => {
    const img = new Image();
    img.src = url;
    await img.decode();
    const cv = document.createElement('canvas');
    cv.width = img.width;
    cv.height = img.height;
    const ctx = cv.getContext('2d');
    ctx.drawImage(img, 0, 0);
    return [cv.width, cv.height, ctx.getImageData(10,10,1,1).data[0], ctx.getImageData(88,120,1,1).data[0]];
  }, url);
  assert.deepEqual(picture.slice(0,2), [800,600]);
  assert.ok(picture[2] > 240 && picture[3] < 90, 'white background with dark ink');
  holdNextRequest();
  await clickLabel(page, 'AI 解释求解结果');
  await waitUntil(() => requests.length === 2);
  assert.equal(requests[1].body.model, 'local-text');
  const snapshot = JSON.parse(requests[1].body.messages[1].content);
  assert.equal(snapshot.input.combo, 'front-top');
  assert.equal(snapshot.input.calibration.mmPerPixel, 0.25);
  assert.equal(snapshot.status, 'unique');
  assert.doesNotMatch(requests[1].body.messages[1].content, /data:image|image_url|校正图|reviewReference/);
  await page.select(combo, 'front-left');
  await waitUntil(() => requests[1].closed);
  assert.equal(await page.$('.rec-results'), null);
  assert.equal(requests.length, 2);
  console.log('PASS loopback only on clicks, confirmed JPEG ink, snapshot, pair change cancels explanation');
}

async function verifyTutor(page, origin, desktop) {
  // Only a button or a non-composing Enter should send a question. Retry
  // belongs to the failed request, never to whatever is now in the text box.
  await page.goto(origin + '/workbench#tutor');
  const box = '[aria-label="教学助手输入"]';
  await page.waitForSelector(box + ':not(:disabled)', {visible:true});
  if (await page.$('dialog[open]')) await page.keyboard.press('Escape');
  const { requests } = desktop;
  const start = requests.length;
  const draft = '未提交的草稿';
  const ask = async value => {
    await fill(page, box, '');
    await page.keyboard.sendCharacter(value);
  };
  await ask('请解释当前尺寸');
  await page.$eval(box, input => input.dispatchEvent(new KeyboardEvent('keydown',
    { key:'Enter', code:'Enter', isComposing:true, bubbles:true })));
  assert.equal(await page.$eval(box, el => el.value), '请解释当前尺寸');
  assert.equal(await page.$('.tutor-msg'), null);
  assert.equal(requests.length, start);
  desktop.failNextRequest();
  await page.keyboard.press('Enter');
  await page.waitForSelector('.tutor-err');
  assert.equal(requests.length, start + 1);
  const asked = JSON.parse(requests[start].body.messages[1].content);
  assert.equal(asked.question, '请解释当前尺寸');
  assert.equal(asked.specId, 'cylinder');
  assert.deepEqual(asked.params, {r:15, h:30});
  for (const view of ['front','top','left']) {
    assert.ok(Math.abs(asked.dimensions[view].width - 30) < 0.01);
    assert.ok(Math.abs(asked.dimensions[view].height - 30) < 0.01);
  }
  assert.match(await text(page, '.tutor-body .panel-hint'), /发送/);
  assert.match(await text(page, '.tutor-msg.assistant'), /规则讲解/);
  await ask(draft);
  await clickLabel(page, '重试');
  await page.waitForFunction(() => document.querySelector('.tutor-history').textContent.includes('本机测试回执'));
  assert.equal(requests.length, start + 2);
  assert.deepEqual(requests[start + 1].body, requests[start].body);
  assert.equal(await page.$eval(box, el => el.value), draft);
  assert.equal((await page.$$('.tutor-msg.user')).length, 1);
  desktop.holdNextRequest();
  await press(page, box);
  await waitUntil(() => requests.length === start + 3);
  const sel = '[aria-label="快速切换题目"]';
  await page.select(sel, await page.$eval(sel, el => el.value === 'cell-notch' ? 'cylinder' : 'cell-notch'));
  await waitUntil(() => requests[start + 2].closed);
  assert.equal(await page.$('.tutor-msg,.tutor-err'), null);
  assert.equal(requests.length, start + 3);
  console.log('PASS composing Enter ignored, 503 retry bound to original data, draft preserved, switch aborts');
}

async function verify(page, origin, desktop) {
  const errors = [], external = [];
  page.on('pageerror', e => errors.push(String(e)));
  page.on('request', req => {
    if (req.method() === 'POST' || ['xhr', 'fetch'].includes(req.resourceType())) external.push(req.resourceType());
  });
  await page.goto(origin + '/recognize');
  await page.waitForSelector('.rec-upload');
  const counts = [];
  for (const transparent of [true, false]) {
    await drawing(page, transparent ? 'clear.png' : 'white.png', transparent);
    counts.push(await count(page));
  }
  console.log('Recognized transparent / opaque pixels', counts);
  await page.setViewport({ width: 390, height: 844 });
  await fill(page, scale, '0');
  await page.locator(solve).click();
  await page.waitForSelector('.recognize-page [role=alert]');
  const alert = await withinViewport(page, '.recognize-page [role=alert]');
  console.log('Validation feedback at 390px', alert);
  await snap(page, 'failure-390');
  assert.deepEqual(counts, [12, 12], 'the two images must produce the same twelve measured edges');
  assert.ok(alert.visible, 'feedback must be visible above or below the solve action');
  assert.ok(await page.$(combo), 'allow selecting the two solver views');
  console.log('PASS transparent ink, orthogonal corners, narrow-screen feedback');
  await verifyIndependence(page, origin, desktop);
  if (desktop) await verifyActiveApi(page, desktop);
  await verifyModel(page, origin);
  await verifyInterface(page, origin);
  await verifyWorkbench(page, origin);
  if (desktop) {
    assert.equal(desktop.requests.length, 2);
    await verifyTutor(page, origin, desktop);
  }
  assert.deepEqual(errors, []);
  assert.deepEqual(external, []);
}

const [mode, runtime] = process.argv.slice(2);
if (mode === 'desktop') {
  assert.ok(runtime, 'Pass the extracted electron.exe');
  const desktop = await createDesktopTest();
  try {
    await desktop.withDesktop(runtime, async page => {
      await desktop.configure(page);
      await verify(page, 'graphmind://app', desktop);
    });
  } finally { await desktop.close(); }
} else {
  const browser = await puppeteer.launch({ executablePath: edge, headless: true, args: ['--enable-unsafe-swiftshader'] });
  try {
    const page = await browser.newPage();
    await page.setViewport({ width: 1440, height: 900 });
    await verify(page, mode || 'http://127.0.0.1:5173');
  } finally { await browser.close(); }
}
