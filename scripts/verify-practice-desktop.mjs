/** Run the packaged application itself, preserving one temporary profile across
 * the upgrade and an offline restart. Pass the extracted electron.exe paths. */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import path from 'node:path';
import { createDesktopTest, clickLabel, waitUntil } from './desktop-test.mjs';
import { enterEdge, examples, press, verifyPractice } from './verify-practice.mjs';

const [runtime, previous] = process.argv.slice(2);
assert.ok(runtime, 'Usage: node scripts/verify-practice-desktop.mjs <electron.exe> [previous electron.exe]');
const origin = 'graphmind://app';
const storageSnapshot = page => page.evaluate(() =>
  ['gm-draw-history', 'gm-draw-progress'].map(key => localStorage.getItem(key)));
const version = async exe => JSON.parse(await readFile(path.join(path.dirname(exe), 'resources/app/package.json'), 'utf8')).version;
const previousVersion = previous && await version(previous);
const legacy = /^1\.0\.[0-7]$/.test(previousVersion ?? '');
const { withDesktop, configure, requests, holdNextRequest, close, endpoint } = await createDesktopTest();

async function saveOldDrawing(page) {
  await configure(page);
  await page.goto(origin + '/practice?problem=GM-03');
  const canvas = await page.waitForSelector('.practice-canvas');
  await canvas.evaluate(el => el.scrollIntoView({block: 'center', behavior: 'instant'}));
  const box = await canvas.boundingBox();
  const y = box.y + box.height * 0.4;
  await page.mouse.move(box.x + box.width * 0.3, y);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width * 0.6, y, { steps: 4 });
  await page.mouse.up();
  await clickLabel(page, '提交判题');
  await page.waitForFunction(() => !!localStorage.getItem('gm-draw-history'));
  const saved = await storageSnapshot(page);
  const [row] = JSON.parse(saved[0]);
  assert.equal(row.problemId, 'GM-03');
  assert.equal(row.segments.length, 1);
  assert.equal(row.assistance, legacy ? undefined : 'independent');
  assert.equal(JSON.parse(saved[1])[row.problemId], row.score);
  return saved;
}

async function checkAdvice(page) {
  const { partial, missing } = examples();
  const ask = async () => {
    const count = requests.length;
    // A fresh question may still be verifying its candidate set in the worker.
    await page.waitForSelector('.practice-evaluation .ai-analysis button:not(:disabled)');
    assert.equal(requests.length, count, 'grading must not trigger an AI request');
    await press(page, 'AI 给出纠错建议');
  };
  const read = i => {
    const { body, path } = requests[i];
    assert.equal(path, '/v1/chat/completions');
    assert.equal(body.model, 'local-text');
    assert.equal(typeof body.messages[1].content, 'string');
    return JSON.parse(body.messages[1].content);
  };
  await page.goto(origin + '/practice?problem=GM-11');
  await page.waitForSelector('.practice-canvas');
  for (const edge of partial.record.segments) await enterEdge(page, edge);
  await press(page, '提交判题');
  await page.waitForSelector('.ai-analysis button:not(:disabled)');
  await press(page, '答案对照');
  assert.equal(requests.length, 0);
  console.log('PASS no API traffic through upgrade, offline practice, grading, answer comparison and restart');
  holdNextRequest();
  await ask();
  await waitUntil(() => requests.length === 1);
  const first = read(0);
  assert.equal(first.problemId, partial.record.problemId);
  assert.equal(first.score, partial.result.score);
  assert.equal(first.matchedAnswer, partial.result.matchedAnswer);
  assert.deepEqual(first.model, partial.model);
  assert.deepEqual(first.errors, [{kind: missing.kind, reason: missing.reason, a: missing.a, b: missing.b, type: missing.type}]);
  await page.select('.practice-toolbar select', 'GM-03');
  await waitUntil(() => requests[0].closed);
  assert.equal(await page.$('.ai-analysis,.practice-reference,.practice-evaluation'), null);
  console.log('PASS switch cancelled GM-11 request', JSON.stringify({matched: first.matchedAnswer, score: first.score,
    model: first.model, error: first.errors[0].kind, a: missing.a, b: missing.b}));

  await enterEdge(page, { a: {x:0,y:0}, b: {x:20,y:0} });
  await press(page, '提交判题');
  assert.equal(requests.length, 1);
  holdNextRequest();
  await ask();
  await waitUntil(() => requests.length === 2);
  assert.equal(read(1).problemId, 'GM-03');
  await press(page, '撤销');
  await waitUntil(() => requests[1].closed);
  await press(page, '重做');
  assert.equal(await page.$('.ai-analysis,.ai-result,.practice-evaluation'), null);
  await enterEdge(page, { a: {x:20,y:0}, b: {x:20,y:20} });
  await press(page, '提交判题');
  assert.equal(requests.length, 2);
  await ask();
  await page.waitForSelector('.ai-result');
  assert.equal(requests.length, 3);
  const current = read(2);
  assert.equal(current.problemId, 'GM-03');
  assert.notDeepEqual(current.errors, read(1).errors);
  assert.equal(current.score, await page.$eval('.practice-evaluation h3', h => Number(h.textContent.match(/\d+/)[0])));
  assert.match(await page.$eval('.ai-result', el => el.textContent), /本机测试回执/);
  await press(page, '清空');
  assert.equal(await page.$('.ai-analysis,.ai-result,.practice-evaluation'), null);
  assert.equal(requests.length, 3);
  console.log('PASS undo cancelled the second request, fresh GM-03 received the only reply; 3 user actions, 3 requests, 2 cancelled');
}

try {
  console.log('Packaged versions', previousVersion ?? '(fresh)', '->', await version(runtime));
  let old;
  let saved;
  if (previous) await withDesktop(previous, async page => { old = await saveOldDrawing(page); });
  await withDesktop(runtime, async page => {
    if (old) {
      assert.deepEqual(await storageSnapshot(page), old);
      assert.equal((await page.evaluate(() => window.graphmindAI.get())).endpoint, endpoint + '/chat/completions');
      await page.goto(origin + '/practice');
      await page.waitForSelector('.practice-canvas');
      await press(page, '错题记录');
      assert.match(await page.$eval('.practice-history', el => el.innerText), legacy ? /旧记录 · 辅助情况未知/ : /独立完成/);
      await press(page, '回顾重画');
      const actual = await page.$eval('.practice-canvas line', line =>
        [line.x1, line.y1, line.x2, line.y2].map(v => v.baseVal.value));
      const [{a, b}] = JSON.parse(old[0])[0].segments;
      assert.deepEqual(actual, [a.x, a.y, b.x, b.y]);
      assert.deepEqual(await storageSnapshot(page), old);
      console.log('PASS previous history and best score unchanged, exact restored endpoints, assistance:', legacy ? 'unknown' : 'independent');
    } else await configure(page);
    await verifyPractice(page, origin);
    saved = await storageSnapshot(page);
    assert.deepEqual(JSON.parse(saved[0]).map(row => row.assistance), ['independent', 'answer']);
    assert.equal(requests.length, 0);
  });
  await withDesktop(runtime, async page => {
    await page.setOfflineMode(true);
    await page.goto(origin + '/practice');
    await page.waitForSelector('.practice-canvas');
    assert.deepEqual(await storageSnapshot(page), saved);
    await press(page, '错题记录');
    assert.equal((await page.$$('.practice-history li')).length, 2);
    await press(page, '待复练');
    assert.equal((await page.$$('.practice-history li')).length, 0);
    await page.setOfflineMode(false);
    console.log('PASS offline desktop restart, assisted and independent attempts and progress preserved');
    await checkAdvice(page);
  });
} finally {
  await close();
}
