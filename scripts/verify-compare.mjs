/** Browser and packaged desktop smoke test. Run against a built preview on port 5173,
 * or pass the full solver URL as the first argument. Set COMPARE_SCREENSHOT to save a PNG.
 */
import assert from 'node:assert/strict';
import { resolve } from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import { fileURLToPath } from 'node:url';
import puppeteer from 'puppeteer-core';

const plot = 'svg.compare-plot';
const legend = '.compare-panel button[data-kind="a"]';
const picks = '.compare-panel select';

async function clickVisible(button) {
  // Focus changes can still be scrolling the page when a pointer action follows.
  await button.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
  assert.ok(await button.evaluate(el => {
    const r = el.getBoundingClientRect();
    return el.contains(document.elementFromPoint(r.left + r.width / 2, r.top + r.height / 2));
  }), 'comparison control must be unobstructed for a physical click');
  await button.click();
}

async function solve(page) {
  await page.locator('.solver-controls button.primary-btn').click();
  await page.waitForSelector('.solver-results .solve-banner');
}

async function assertOverlay(page, square, circle) {
  const lines = await page.$$eval(`${plot} line[data-kind]`, els => els.map(el => ({
    kind: el.dataset.kind,
    points: [[el.x1.baseVal.value, el.y1.baseVal.value], [el.x2.baseVal.value, el.y2.baseVal.value]],
  })));
  const edges = lines.filter(l => l.kind === square);
  const arcs = lines.filter(l => l.kind === circle);
  assert.equal(edges.length, 4, 'four sides of the square');
  assert.ok(arcs.length > 30, 'cylinder outline');
  assert.equal(lines.length, edges.length + arcs.length, 'tangencies do not create shared edges');
  const corners = edges.flatMap(l => l.points.map(p => p.join(','))).sort();
  assert.deepEqual(corners, ['0,0', '0,0', '0,30', '0,30', '30,0', '30,0', '30,30', '30,30']);
  for (const { points } of arcs) {
    for (const [x, y] of points) assert.ok(Math.abs(Math.hypot(x - 15, y - 15) - 15) < 0.0001, 'aligned circle in mm');
  }
}

export async function verifyComparison(page, url = 'http://127.0.0.1:5173/solver') {
  const originalViewport = page.viewport();
  const errors = [];
  const requests = [];
  const onError = e => errors.push(e.message);
  const onRequest = req => {
    if (req.method() === 'POST' || ['fetch', 'xhr'].includes(req.resourceType())) requests.push(req.method() + ' ' + req.resourceType());
  };
  page.on('pageerror', onError);
  page.on('request', onRequest);
  try {
    await page.goto(url);
    await page.waitForSelector('.solver-controls');
    assert.equal(await page.$('.compare-panel'), null);
    await solve(page);
    assert.ok(await page.$('.solve-banner.unique'));
    assert.equal(await page.$('.compare-panel'), null);
    console.log('PASS empty and unique results have no comparison controls');

    // Keep the existing worker, disconnect after initial load and solve a different problem.
    await page.setOfflineMode(true);
    const [combo, source] = await page.$$('.solver-controls select');
    await combo.select('front-left');
    await source.select('cylinder');
    await solve(page);
    assert.ok(await page.$('.solve-banner.multiple'));
    const cards = () => page.$$eval('.candidate-card', els => els.map(el => el.innerText));
    const before = await cards();
    const box = before.findIndex(text => text.includes('长方体'));
    const cylinder = before.findIndex(text => text.includes('圆柱'));
    assert.ok(box >= 0 && cylinder >= 0 && box !== cylinder);
    assert.equal((await page.$$(picks)).length, 2, 'two candidate selectors for a verified multiple result');
    const selection = () => page.$$eval(picks, els => els.map(el => Number(el.value)));
    const initial = await selection();
    const pick = async (side, index) => (await page.$$(picks))[side].select(String(index));
    await pick(0, box);
    await pick(1, cylinder);
    await assertOverlay(page, 'a', 'b');
    if (process.env.COMPARE_SCREENSHOT) {
      const panel = await page.$('.compare-panel');
      await panel.evaluate(el => el.scrollIntoView({ block: 'center', behavior: 'instant' }));
      await delay(150);
      await panel.screenshot({ path: process.env.COMPARE_SCREENSHOT });
    }
    await pick(0, cylinder);
    assert.deepEqual(await selection(), [cylinder, box]);
    await assertOverlay(page, 'b', 'a');
    const layerButtons = await page.$$('.compare-tools [aria-label="显示图层"] button');
    for (const [i, kind] of [[1, 'a'], [2, 'b']]) {
      await layerButtons[i].click();
      const kinds = await page.$$eval(`${plot} line[data-kind]`, els => [...new Set(els.map(el => el.dataset.kind))]);
      assert.deepEqual(kinds, [kind]);
    }
    await layerButtons[0].click();
    console.log('PASS offline cylinder and cuboid share a 30 mm frame, A/B swap reverses the two outlines');

    const width = () => page.$eval(plot, svg => svg.viewBox.baseVal.width);
    const normal = await width();
    await page.focus(legend);
    await page.keyboard.press('Enter');
    assert.equal(await page.$eval(legend, b => b.getAttribute('aria-pressed')), 'true');
    const [previous, next] = await page.$$('.compare-locate button');
    await next.focus();
    await page.keyboard.press('Enter');
    const firstLine = await page.$eval('.compare-locate span', el => el.textContent);
    assert.match(firstLine, / 1\/\d+.*mm/);
    const count = Number(firstLine.match(/ 1\/(\d+)/)[1]);
    assert.ok(count > 1);
    assert.ok(await width() < normal, 'jump to a short arc');
    assert.equal((await page.$$(`${plot} line[data-kind=a][opacity="1"]`)).length, 1);
    await clickVisible(previous);
    await page.waitForFunction(n => document.querySelector('.compare-locate span')?.textContent.includes(` ${n}/${n}`),
      { timeout: 3000 }, count);
    await page.focus(legend);
    await page.keyboard.press('Space');
    assert.equal(await page.$eval(legend, b => b.getAttribute('aria-pressed')), 'false');
    const zoom = async label => {
      const button = await page.waitForSelector(`.compare-panel button[aria-label="${label}对照图"]`);
      await clickVisible(button);
    };
    assert.equal(await width(), normal);
    await zoom('放大');
    assert.ok(await width() < normal);
    const x = () => page.$eval(plot, svg => svg.viewBox.baseVal.x);
    const left = await x();
    await page.keyboard.press('Tab');
    assert.ok(await page.$eval(plot, svg => svg === document.activeElement));
    await page.keyboard.press('ArrowRight');
    assert.ok(await x() > left, 'keyboard pan');
    await zoom('还原');
    assert.equal(await width(), normal);
    assert.deepEqual(await cards(), before);
    console.log('PASS keyboard legend, zoom, reset and unchanged candidate cards');

    await page.setViewport({ width: 390, height: 844 });
    const layout = await page.$eval('.compare-panel', panel => ({
      width: panel.clientWidth, scroll: panel.scrollWidth, page: document.documentElement.scrollWidth,
      drawing: panel.querySelector('svg.compare-plot').getBoundingClientRect().width,
    }));
    assert.ok(layout.drawing > 100 && layout.scroll <= layout.width + 1 && layout.page <= 391, JSON.stringify(layout));
    await pick(0, initial[1]);
    await solve(page);
    assert.deepEqual(await selection(), initial, 'fresh solve resets the previous pair');
    await page.type('.solver-dims input', '999');
    await page.waitForSelector('.compare-panel', { hidden: true });
    assert.equal(await page.$('.candidate-card, .solver-results .ai-analysis'), null);
    await solve(page);
    assert.ok(await page.$('.solve-banner.contradiction'));
    assert.equal(await page.$('.compare-panel'), null);
    assert.deepEqual(requests, []);
    assert.deepEqual(errors, []);
    console.log('PASS 390px viewport, fresh solve, changed input and contradiction, no API traffic or page errors');
  } finally {
    page.off('request', onRequest);
    page.off('pageerror', onError);
    await page.setOfflineMode(false);
    if (originalViewport) await page.setViewport(originalViewport);
  }
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  const browser = await puppeteer.launch({
    executablePath: process.env.CHROME_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
    defaultViewport: { width: 1440, height: 900 },
    args: ['--enable-unsafe-swiftshader'],
  });
  try {
    await verifyComparison(await browser.newPage(), process.argv[2]);
  } finally {
    await browser.close();
  }
}
