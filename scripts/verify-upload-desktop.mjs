// Pass the electron.exe extracted by the Windows release launcher, and optionally the previous release runtime.
import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';
import { solveUploadedFixture, verifyUploadComparison } from './verify-upload.mjs';
import { verifyComparison } from './verify-compare.mjs';

const [runtime, previousRuntime] = process.argv.slice(2);
assert.ok(runtime, 'Usage: node scripts/verify-upload-desktop.mjs <electron.exe> [previous electron.exe]');
const local = await mkdtemp(path.join(tmpdir(), 'graphmind-upload-test-'));
const profile = path.join(local, 'GraphMind AI', 'profile');
const requests = [];
let holdNext = false;
const server = createServer(async (req, res) => {
  const chunks = [];
  for await (const chunk of req) chunks.push(chunk);
  const request = { path: req.url, body: JSON.parse(Buffer.concat(chunks)), closed: false };
  requests.push(request);
  if (holdNext) {
    holdNext = false;
    res.on('close', () => { request.closed = true; });
    return;
  }
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ choices: [{ message: { content: '本机测试回执' } }] }));
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');
const endpoint = 'http://127.0.0.1:' + server.address().port + '/v1';

async function withDesktop(executable, test) {
  const portFile = path.join(profile, 'DevToolsActivePort');
  await rm(portFile, { force: true });
  const child = spawn(path.resolve(executable), ['--remote-debugging-port=0', '--enable-unsafe-swiftshader'], {
    env: { ...process.env, LOCALAPPDATA: local }, windowsHide: true, stdio: 'ignore',
  });
  const exited = once(child, 'exit');
  let browser;
  try {
    let port;
    for (let i = 0; i < 120 && !port && child.exitCode === null; i++) {
      port = await readFile(portFile, 'utf8').then(text => text.split(/\r?\n/)[0]).catch(() => '');
      if (!port) await delay(250);
    }
    assert.ok(port, 'Packaged desktop application did not open');
    browser = await puppeteer.connect({ browserURL: 'http://127.0.0.1:' + port });
    const target = await browser.waitForTarget(t => t.type() === 'page' && t.url().startsWith('graphmind://app/'));
    const page = await target.page();
    const errors = [];
    page.on('pageerror', error => errors.push(error.message));
    await page.setViewport({ width: 1440, height: 900 });
    await test(page);
    assert.deepEqual(errors, []);
  } finally {
    if (browser) await browser.close().catch(() => {});
    if (child.exitCode === null && !browser) child.kill();
    await exited;
  }
}

async function clickLabel(page, label) {
  const item = await page.waitForFunction(text => [...document.querySelectorAll('main button')]
    .find(b => b.textContent.trim() === text && !b.disabled), {}, label);
  await item.asElement().click();
}

async function configure(page) {
  await page.goto('graphmind://app/ai-settings');
  await page.waitForSelector('.ai-form button[type=submit]:not(:disabled)');
  await page.click('.ai-form input[type=checkbox]');
  await page.type('.ai-form input[placeholder="https://api.example.com/v1"]', endpoint);
  const [text, vision] = await page.$$('.ai-form input[maxlength="240"]');
  await text.type('local-text');
  await vision.type('local-vision');
  await clickLabel(page, '保存');
  await page.waitForFunction(() => document.querySelector('.ai-form [role=status]')?.textContent.includes('已保存'));
}

async function waitUntil(check) {
  for (let i = 0; i < 200 && !check(); i++) await delay(25);
  assert.ok(check(), 'Expected loopback request or cancellation');
}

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

    holdNext = true;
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
    await (await page.$('input[type=file]')).uploadFile(broken);
    await page.waitForFunction(() => document.querySelector('.rec-canvas')?.getAttribute('aria-label') === '上一张图纸');
    assert.equal(await page.$('.ai-analysis'), null);
    assert.equal(requests.length, 2);
    await clickLabel(page, '继续使用上一张');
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
  server.closeAllConnections();
  await new Promise(resolve => server.close(resolve));
  await rm(local, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
}
