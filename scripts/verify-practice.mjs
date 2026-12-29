/** Real Edge/Electron regression. Only run with a disposable profile.
 * node scripts/verify-practice.mjs [origin] (default: isolated Vite preview of dist).
 */
import assert from 'node:assert/strict';
import { createRequire } from 'node:module';
import { mkdir } from 'node:fs/promises';
import { resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const require = createRequire(import.meta.url);
require('tsx/cjs');
const { BANK, loadProblem } = require('../src/engines/ProblemBank.ts');
const { judgePractice } = require('../src/engines/PracticeJudge.ts');
const { compareViews } = require('../src/engines/compareViews.ts');
const { preview } = await import('vite');

const raw = graphic => graphic.strokes.flatMap(s => s.points
  .slice(0, s.closed ? s.points.length : -1)
  .map((a, i) => ({ a, b: s.points[(i + 1) % s.points.length], type: s.type })));

// Direction and order don't matter. Include the closing edge and all line types.
const lines = segments => segments.map(({ a, b, type }) => {
  const pair = [a, b].map(p => [Number(p.x.toFixed(2)), Number(p.y.toFixed(2))].join(',')).sort();
  return type + ' ' + pair.join('–');
}).sort();

export function examples() {
  const problem = BANK.find(p => p.id === 'GM-11');
  const loaded = loadProblem(problem);
  assert.equal(loaded.solver.status, 'multiple');
  const candidates = loaded.solver.candidates;
  const answers = [loaded.answer, ...candidates.map(c => c.missingView)];
  const judge = segments => judgePractice(segments, answers, {
    targetView: problem.targetView, exhaustive: loaded.solver.exhausted,
  });
  const make = (segments, id) => {
    const result = judge(segments);
    const expected = answers[result.matchedAnswer];
    const record = { id, at: Date.now(), problemId: problem.id, problemName: problem.name,
      score: result.score, counts: result.counts, segments };
    const matched = candidates[result.matchedAnswer - 1];
    return { record, result, expected, model: matched?.load, family: matched?.family };
  };
  // Find a full-mark solution with a real notch/cutout. No fixed candidate ordinal.
  for (const c of candidates) {
    const segs = raw(c.missingView);
    if (!c.load || segs.some(s => s.type === 'center')) continue;
    const full = make(segs, 'legacy-full');
    const diff = compareViews(loaded.answer, full.expected).filter(s => s.kind !== 'shared');
    if (!diff.length || full.result.score !== 100 || !full.model) continue;
    for (const [i, { a, b }] of segs.entries()) {
      if (!diff.some(s => s.kind === 'b' && lines([{ a, b, type: s.bType }])[0] ===
        lines([{ a: s.from, b: s.to, type: s.bType }])[0])) continue;
      const partial = make(segs.toSpliced(i, 1), 'legacy-missing');
      if (partial.result.matchedAnswer !== full.result.matchedAnswer || partial.result.counts.missing !== 1) continue;
      const missing = partial.result.items.find(it => it.kind === 'missing');
      assert.deepEqual(lines([missing]), lines([segs[i]]));
      console.log('GM-11', JSON.stringify({ answersIncludingDefault: answers.length, status: loaded.solver.status,
        matchedAnswer: full.result.matchedAnswer, score: full.result.score, differenceSegments: diff.length,
        missing: lines([missing])[0], partialScore: partial.result.score }));
      const centered = candidates.map(c => c.missingView).find(v => v.strokes.some(s => s.type === 'center'));
      assert.ok(centered, 'real reference with center lines');
      return { full, partial, missing, centered: make(raw(centered), 'legacy-center'),
        original: make(raw(loaded.answer), 'legacy-default') };
    }
  }
  assert.fail('No full-mark, non-default candidate with a removable distinct edge');
}

export async function press(page, label, scope = '.practice-page') {
  const button = await page.evaluateHandle((text, root) =>
    [...document.querySelectorAll(root + ' button')].find(b => b.textContent.trim() === text && !b.disabled), label, scope);
  assert.ok(button.asElement(), 'Enabled control: ' + label);
  await button.asElement().focus();
  await page.keyboard.press('Enter');
  await button.dispose();
}

async function start(page, url, records) {
  const root = new URL('/', url).href;
  if (!page.url().startsWith(root)) await page.goto(root);
  await page.evaluate(rows => {
    localStorage.setItem('gm-draw-history', JSON.stringify(rows));
    localStorage.setItem('gm-draw-progress', JSON.stringify({ 'GM-11': 100 }));
  }, records);
  await page.goto(url);
  await page.waitForSelector('.practice-canvas');
}

async function review(page) {
  await press(page, '错题记录');
  await press(page, '回顾重画');
  await page.waitForSelector('.practice-canvas');
}

async function score(page, expected) {
  await press(page, '提交判题');
  await page.waitForFunction(() => [...document.querySelectorAll('.practice-right .panel-title')]
    .some(el => el.textContent.includes('评分')));
  const value = await page.$$eval('.practice-right .panel-title', nodes =>
    nodes.map(n => n.textContent.match(/评分\s*(\d+)/)?.[1]).find(Boolean));
  assert.equal(Number(value), expected);
}

export async function enterEdge(page, seg) {
  const summary = await page.$('.practice-tools details summary');
  assert.ok(summary, 'keyboard coordinate entry available');
  if (!await summary.evaluate(s => s.parentElement.open)) {
    await summary.focus();
    await page.keyboard.press('Enter');
  }
  await summary.focus();
  for (const n of [seg.a.x, seg.a.y, seg.b.x, seg.b.y]) {
    await page.keyboard.press('Tab');
    await page.keyboard.down('Control');
    await page.keyboard.press('a');
    await page.keyboard.up('Control');
    await page.keyboard.type(String(n));
  }
  await page.keyboard.press('Tab');
  await page.keyboard.press('Enter');
}

async function checkReference(page, sample) {
  await press(page, '答案对照');
  const mini = await page.waitForSelector('.practice-right svg.mini-view');
  const read = await mini.evaluate(svg => {
    const sheet = document.querySelector('svg.practice-canvas');
    const strokes = [...svg.querySelectorAll('path')].map(path => {
      const d = path.getAttribute('d');
      const numbers = d.match(/-?\d+(?:\.\d+)?/g).map(Number);
      const points = [];
      // MiniView adds 7 mm of paper on every side.
      for (let i = 0; i < numbers.length; i += 2) points.push({ x: numbers[i] - 7, y: numbers[i + 1] - 7 });
      return { type: path.getAttribute('class').replace('lt-', ''), points, closed: /Z$/i.test(d) };
    });
    const overlay = [...sheet.querySelectorAll('polyline,polygon')].map(el => {
      const dash = el.getAttribute('stroke-dasharray')?.split(/[ ,]+/);
      const points = [...el.points].map(p => ({ x: p.x, y: p.y }));
      return { type: !dash ? 'visible' : dash.length > 2 ? 'center' : 'hidden',
        points, closed: el.tagName === 'polygon' };
    });
    const { x, y, width, height } = sheet.viewBox.baseVal;
    return { strokes, overlay, x, y, width, height };
  });
  const expected = lines(raw(sample.expected));
  const thumbnail = lines(raw(read));
  const overlay = lines(raw({ strokes: read.overlay }));
  console.log('Rendered mm', JSON.stringify({ expected, thumbnail, overlay }));
  assert.deepEqual(thumbnail, expected, 'thumbnail must show the scored answer');
  assert.deepEqual(overlay, expected, 'overlay must preserve scored mm, closure and line types');
  assert.ok(read.x <= 0 && read.y <= 0 && read.x + read.width >= sample.expected.w &&
    read.y + read.height >= sample.expected.h, 'complete drawing extent including center lines');
}

export async function verifyPractice(page, origin) {
  const { full, partial, missing, centered, original } = examples();
  const url = origin + '/practice?problem=GM-03';
  const failures = [];
  const capture = async name => {
    if (!process.env.PRACTICE_SHOTS) return;
    const dir = resolve(process.env.PRACTICE_SHOTS);
    await mkdir(dir, { recursive: true });
    // A full-page capture anchors fixed navigation at the current scroll offset.
    // Finish any pending keyboard scroll before taking it from the page origin.
    await page.evaluate(() => {
      window.scrollTo({ top: 0, behavior: 'instant' });
      return new Promise(r => requestAnimationFrame(() => requestAnimationFrame(() => r())));
    });
    await page.screenshot({ path: resolve(dir, name + '.png'), fullPage: true });
  };
  const run = async (name, fn) => {
    try { await fn(); console.log('PASS', name); }
    catch (e) { failures.push(name); console.error('FAIL', name, e.stack); }
  };
  await run('non-default full score and same displayed answer', async () => {
    await start(page, url, [full.record]);
    await review(page);
    await score(page, full.result.score);
    await checkReference(page, full);
    await page.waitForSelector('.practice-link canvas');
    await capture('GM-11-100');
  });
  await run('missing line on the matched 3D model, no stale highlights', async () => {
    await start(page, url, [partial.record]);
    await review(page);
    await score(page, partial.result.score);
    const feedback = await page.$('.practice-right .bank-errors li button');
    assert.ok(feedback, 'missing line can be located by keyboard');
    await feedback.focus();
    await page.keyboard.press('Enter');
    const link = await page.$eval('.practice-link', el => el.innerText);
    assert.ok(link.includes('已定位') && link.includes(partial.family), link);
    const selected = await page.$$eval('.practice-canvas line[aria-pressed=true]', els =>
      els.map(el => ({ a: {x: el.x1.baseVal.value, y: el.y1.baseVal.value},
        b: {x: el.x2.baseVal.value, y: el.y2.baseVal.value}, type: 'visible' })));
    assert.deepEqual(lines(selected), lines([missing]));
    await checkReference(page, partial);
    await page.waitForSelector('.practice-link canvas');
    await capture('GM-11-83');
    await press(page, '清空');
    assert.equal(await page.$('.practice-right .mini-view, .practice-canvas polygon, .practice-canvas polyline, .practice-canvas [aria-pressed=true], .practice-right .ai-analysis'), null);
    await press(page, '撤销');
    assert.equal(await page.$('.practice-right .mini-view, .practice-canvas polygon, .practice-canvas polyline, .practice-canvas [aria-pressed=true]'), null);
    await press(page, '重做');
    assert.equal(await page.$('.practice-evaluation, .practice-reference, .practice-canvas [aria-pressed=true]'), null);
  });
  await run('incomplete search keeps its boundary; hints and unfinished strokes reset on review', async () => {
    const problem = BANK.find(p => p.id === 'GM-12');
    const { answer, solver } = loadProblem(problem);
    assert.equal(solver.exhausted, false);
    await start(page, origin + '/practice?problem=' + problem.id, [partial.record]);
    assert.equal(await page.$('.practice-reference, .practice-canvas polyline, .practice-canvas polygon'), null);
    await press(page, '分步提示');
    for (const edge of raw(answer).filter(s => s.type === 'visible')) await enterEdge(page, edge);
    await press(page, '提交判题');
    await page.waitForSelector('.practice-evaluation');
    assert.match(await page.$eval('.practice-evaluation', el => el.innerText), /未穷尽.*集合外/);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('gm-draw-history'))[0].assistance), 'hint');
    const svg = await page.$('.practice-canvas');
    await svg.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = await svg.boundingBox();
    await page.mouse.move(box.x + box.width * 0.4, box.y + box.height * 0.4);
    await page.mouse.down();
    try {
      await page.mouse.move(box.x + box.width * 0.6, box.y + box.height * 0.4, {steps: 5});
      assert.ok(await page.$('.practice-canvas line[stroke="#3b6fd4"]'));
      assert.equal(await page.$('.practice-evaluation'), null);
      await press(page, '错题记录');
      const rows = await page.$$('.history-actions .chip-btn');
      await rows[1].focus();
      await page.keyboard.press('Enter');
    } finally { await page.mouse.up(); }
    assert.equal(await page.$eval('.practice-toolbar select', el => el.value), partial.record.problemId);
    assert.equal(await page.$('.practice-canvas line[stroke="#3b6fd4"]'), null);
    assert.equal((await page.$$('.practice-canvas line')).length, partial.record.segments.length);
  });
  await run('center lines participate in the overlay, no invented 3D edge', async () => {
    await start(page, url, [centered.record]);
    await review(page);
    await score(page, 100);
    await checkReference(page, centered);
    const center = await page.$('.practice-canvas [role=button][aria-label*="中心线"]');
    assert.ok(center);
    await center.evaluate(el => el.focus());
    assert.ok(await center.evaluate(el => el === document.activeElement));
    await page.keyboard.press('Space');
    assert.match(await page.$eval('.practice-link', el => el.innerText), /无法联动/);
  });
  await run('equal projections keep the original reference, including the closing edge', async () => {
    assert.equal(original.result.matchedAnswer, 0);
    await start(page, url, [original.record]);
    await review(page);
    await score(page, 100);
    await checkReference(page, original);
  });
  await run('single answer, hidden lines and 2 mm center extensions; dark-mode contrast', async () => {
    const problem = BANK.find(p => p.id === 'GM-06');
    const { answer } = loadProblem(problem);
    const record = { ...original.record, problemId: problem.id, problemName: problem.name, segments: raw(answer) };
    await start(page, url, [record]);
    await review(page);
    await score(page, 100);
    await checkReference(page, { expected: answer });
    const toggle = await page.$('[aria-label="切换深浅色主题"]');
    const light = await page.evaluate(() => document.documentElement.dataset.theme === 'light');
    if (light) await toggle.click();
    try {
      await page.waitForFunction(() => document.documentElement.dataset.theme === 'dark');
      const contrast = await page.$$eval('.practice-page .mini-view', sheets => {
        const luminance = color => {
          const [r, g, b] = color.match(/[\d.]+/g).slice(0, 3).map(n => {
            const x = Number(n) / 255;
            return x <= 0.04045 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
          });
          return r * 0.2126 + g * 0.7152 + b * 0.0722;
        };
        return sheets.map(sheet => {
          let node = sheet;
          while (node.parentElement && getComputedStyle(node).backgroundColor === 'rgba(0, 0, 0, 0)') node = node.parentElement;
          const paper = luminance(getComputedStyle(node).backgroundColor);
          const ink = luminance(getComputedStyle(sheet.querySelector('path.lt-visible')).stroke);
          return (Math.max(paper, ink) + 0.05) / (Math.min(paper, ink) + 0.05);
        });
      });
      console.log('Dark drawing contrast', contrast.map(c => c.toFixed(2)));
      assert.ok(contrast.length === 3 && contrast.every(c => c >= 3), 'low contrast on dark paper');
      await capture('GM-06-dark');
    } finally {
      if (light) await toggle.click();
    }
  });
  await run('undo and redo do not cross into another problem', async () => {
    await start(page, url, [partial.record]);
    const svg = await page.$('.practice-canvas');
    await svg.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
    const box = await svg.boundingBox();
    for (const row of [0.38, 0.60]) {
      await page.mouse.move(box.x + box.width * 0.3, box.y + box.height * row);
      await page.mouse.down();
      await page.mouse.move(box.x + box.width * 0.65, box.y + box.height * row, { steps: 3 });
      await page.mouse.up();
    }
    assert.equal((await page.$$('.practice-canvas line')).length, 2);
    await press(page, '分步提示');
    await press(page, '下一步提示');
    await press(page, '答案对照');
    await review(page);
    assert.equal(await page.$eval('.practice-toolbar select', el => el.value), partial.record.problemId);
    assert.equal(await page.$('.practice-reference, .practice-canvas polygon, .practice-canvas polyline'), null);
    assert.equal((await page.$$('.practice-canvas line')).length, partial.record.segments.length);
    await press(page, '分步提示');
    assert.match(await page.$eval('.practice-right', el => el.innerText), /分步提示（1\//);
    assert.equal(await page.$$eval('.practice-tools button', els => els.find(b => b.textContent === '撤销').disabled), true);
    await page.select('.practice-toolbar select', 'GM-03');
    for (const y of [0, 5]) await enterEdge(page, { a: {x: 0,y}, b: {x: 10,y} });
    await press(page, '撤销');
    await review(page);
    const enabled = await page.$$eval('.practice-tools button', nodes => nodes
      .filter(b => ['撤销', '重做'].includes(b.textContent) && !b.disabled).map(b => b.textContent));
    assert.deepEqual(enabled, [], 'review must reset both stacks');
  });
  await run('only Tab, Shift+Tab and keyboard entry through drawing, submitting and history', async () => {
    await start(page, url, []);
    const tabTo = async (selector, reverse = false) => {
      for (let i = 0; i < 60; i++) {
        if (await page.evaluate(s => document.activeElement.matches(s), selector)) return;
        if (reverse) await page.keyboard.down('Shift');
        await page.keyboard.press('Tab');
        if (reverse) await page.keyboard.up('Shift');
      }
      assert.fail('Keyboard focus could not reach ' + selector);
    };
    await tabTo('.practice-entry summary');
    await page.keyboard.press('Enter');
    for (const n of [0,0,20,0]) {
      await page.keyboard.press('Tab');
      await page.keyboard.type(String(n));
    }
    await page.keyboard.press('Tab');
    await page.keyboard.press('Enter');
    await tabTo('.practice-tools .primary-btn', true);
    await page.keyboard.press('Enter');
    await page.waitForSelector('.practice-evaluation');
    await tabTo('.practice-toolbar .seg-group button:last-child', true);
    await page.keyboard.press('Space');
    await tabTo('.practice-history .history-actions .chip-btn');
    await page.keyboard.press('Enter');
    assert.equal((await page.$$('.practice-canvas line')).length, 1);
    assert.equal(await page.$('.practice-evaluation'), null);
  });
  await run('same submission cannot accumulate history twice', async () => {
    await start(page, url, [partial.record]);
    await review(page);
    await score(page, partial.result.score);
    await score(page, partial.result.score);
    await press(page, '清空');
    await press(page, '撤销');
    await score(page, partial.result.score);
    const saved = await page.evaluate(() => JSON.parse(localStorage.getItem('gm-draw-history')));
    assert.equal(saved.length, 2, 'one old entry plus one new submission');
  });
  await run('long history remains accessible and the records page disables a removed problem', async () => {
    const records = Array.from({length: 51}, (_, i) => ({ ...partial.record, id: 'attempt-' + i }));
    records[0].problemId = 'gone';
    records[1].segments = [];
    await start(page, url, records);
    await press(page, '错题记录');
    const countRows = () => page.$$eval('.practice-history li', rows => rows.length);
    assert.equal(await countRows(), 20);
    await press(page, '显示更多');
    assert.equal(await countRows(), 40);
    await press(page, '显示更多');
    assert.equal(await countRows(), 51);
    await page.goto(origin + '/records');
    await page.waitForSelector('table tbody tr');
    const history = await page.$eval('main', el => el.innerText);
    assert.match(history, /题目已不存在/);
    assert.match(history, /线段损坏/);
    assert.match(history, /旧记录/);
    assert.equal(await page.$('a[href*="problem=gone"]'), null);
  });
  await run('review filters distinguish missing edges, invalid records and unknown legacy help', async () => {
    const retired = { ...partial.record, id: 'retired', problemId: 'missing-problem' };
    const damaged = { ...full.record, id: 'damaged', segments: [{ type: 'visible' }] };
    await start(page, url, [partial.record, full.record, retired, damaged]);
    await press(page, '错题记录');
    const history = await page.$eval('.practice-page', el => el.innerText);
    assert.ok(history.includes('旧记录') && history.includes('未知'), 'old assistance is unknown');
    assert.match(history, /线段损坏/);
    assert.match(history, /题目已不存在/);
    await press(page, '待复练');
    const rows = () => page.$$eval('.practice-page .bank-errors li', items => items.map(el => el.innerText));
    assert.equal((await rows()).length, 1);
    await page.select('[aria-label="按错因筛选"]', 'extra');
    assert.equal((await rows()).length, 0);
    await page.select('[aria-label="按错因筛选"]', 'missing');
    assert.equal((await rows()).length, 1);
    await press(page, '独立复练');
    assert.equal(await page.$eval('.practice-tools .primary-btn', b => b.disabled), true);
    assert.equal(await page.$('.practice-right .mini-view'), null);
  });
  await run('failed local save is explicit and retryable', async () => {
    await start(page, url, [partial.record]);
    await review(page);
    await page.evaluate(() => {
      const set = Storage.prototype.setItem;
      Storage.prototype.setItem = function(key, value) {
        if (key === 'gm-draw-history') throw new DOMException('QA quota', 'QuotaExceededError');
        return set.call(this, key, value);
      };
      window.restoreDrawWrites = () => { Storage.prototype.setItem = set; };
    });
    await score(page, partial.result.score);
    assert.match(await page.$eval('.practice-page', el => el.innerText), /未能保存|保存失败/);
    await page.evaluate(() => window.restoreDrawWrites());
    await score(page, partial.result.score);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('gm-draw-history')).length), 2);
    assert.equal(await page.evaluate(() => JSON.parse(localStorage.getItem('gm-draw-progress'))['GM-11']), 100);
  });
  await run('390px keyboard entry, offline judging, assisted and fresh practice', async () => {
    const viewport = page.viewport();
    try {
      await page.setViewport({ width: 390, height: 844 });
      await start(page, origin + '/practice?problem=GM-11', []);
      await page.setOfflineMode(true);
      await press(page, '错题记录');
      assert.match(await page.$eval('.practice-page', el => el.innerText), /暂无记录/);
      await press(page, '答案对照');
      await press(page, '自主练习');
      for (const edge of full.record.segments) await enterEdge(page, edge);
      await score(page, 100);
      await press(page, '错题记录');
      await press(page, '待复练');
      assert.match(await page.$eval('.practice-page .bank-errors li', el => el.innerText), /查看答案后完成/);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      await press(page, '独立复练');
      for (const edge of full.record.segments) await enterEdge(page, edge);
      await score(page, 100);
      await checkReference(page, full);
      assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1));
      // The mobile viewer starts below the fold. Check its rendered center,
      // excluding the orientation widget, after it actually enters the viewport.
      await page.waitForSelector('.practice-link canvas');
      await page.$eval('.practice-link canvas', el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await page.waitForFunction(() => {
        const canvas = document.querySelector('.practice-link canvas');
        const box = canvas.getBoundingClientRect();
        if (!canvas.width || !canvas.height || box.top < 0 || box.bottom > innerHeight) return false;
        const sample = document.createElement('canvas');
        sample.width = sample.height = 32;
        const ctx = sample.getContext('2d');
        ctx.drawImage(canvas, 0, 0, 32, 32);
        const pixels = ctx.getImageData(8, 8, 16, 16).data;
        return pixels.filter((v, i) => i % 4 === 3 && v > 50).length > 32;
      }, { polling: 'raf', timeout: 7000 });
      assert.ok((await page.$eval('.practice-link', el => el.innerText)).includes(full.family));
      if (process.env.PRACTICE_SHOTS) {
        const dir = resolve(process.env.PRACTICE_SHOTS);
        await mkdir(dir, { recursive: true });
        await page.screenshot({ path: resolve(dir, 'GM-11-390-model.png') });
      }
      await capture('GM-11-390');
      await press(page, '错题记录');
      assert.match(await page.$eval('.practice-page .bank-errors li', el => el.innerText), /独立完成/);
      assert.equal((await page.$$('.practice-page .bank-errors li')).length, 2);
      await capture('history-390');
      await press(page, '待复练');
      assert.equal((await page.$$('.practice-page .bank-errors li')).length, 0);
    } finally {
      await page.setOfflineMode(false);
      if (viewport) await page.setViewport(viewport);
    }
  });
  assert.deepEqual(failures, []);
}

if (resolve(process.argv[1] ?? '') === fileURLToPath(import.meta.url)) {
  const server = process.argv[2] ? null : await preview({
    build: { outDir: process.env.PRACTICE_DIST || 'dist' },
    preview: { host: '127.0.0.1', port: 55108 },
  });
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    args: ['--enable-unsafe-swiftshader'], defaultViewport: { width: 1440, height: 960 },
  });
  try {
    const page = await browser.newPage();
    const errors = [];
    page.on('pageerror', e => errors.push(e.message));
    console.log(await browser.version());
    await verifyPractice(page, process.argv[2] || new URL(server.resolvedUrls.local[0]).origin);
    assert.deepEqual(errors, []);
  } finally {
    await browser.close();
    server?.httpServer.close();
  }
}
