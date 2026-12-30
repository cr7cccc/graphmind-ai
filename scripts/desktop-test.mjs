import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import path from 'node:path';
import { setTimeout as delay } from 'node:timers/promises';
import puppeteer from 'puppeteer-core';

// A private profile and loopback provider shared across real desktop restarts.
export async function createDesktopTest() {
  const local = await mkdtemp(path.join(tmpdir(), 'graphmind-desktop-test-'));
  const profile = path.join(local, 'GraphMind AI', 'profile');
  const requests = [];
  let holdNext = false;
  let rejectNext = false;
  const server = createServer(async (req, res) => {
    const chunks = [];
    for await (const chunk of req) chunks.push(chunk);
    const request = { path: req.url, body: JSON.parse(Buffer.concat(chunks)), closed: false };
    requests.push(request);
    if (rejectNext) {
      rejectNext = false;
      res.writeHead(503, { 'Content-Type': 'application/json' });
      res.end(JSON.stringify({ error: { message: '模拟服务不可用' } }));
      return;
    }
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
      // Electron exposes the target URL before it commits the real document.
      // Read migration state only after that origin and its preload are ready.
      await page.waitForFunction(() => location.protocol === 'graphmind:' &&
        document.readyState === 'complete' && !!window.graphmindAI && !!document.querySelector('main h2'),
        { timeout: 20000 });
      console.log('Desktop', await browser.version());
      await test(page);
      assert.deepEqual(errors, []);
    } finally {
      if (browser) await browser.close().catch(() => {});
      if (child.exitCode === null && !browser) child.kill();
      await exited;
    }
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

  async function close() {
    server.closeAllConnections();
    await new Promise(resolve => server.close(resolve));
    if (path.dirname(local) !== path.resolve(tmpdir()) || !path.basename(local).startsWith('graphmind-desktop-test-')) {
      throw new Error('Unexpected test profile path');
    }
    await rm(local, { recursive: true, force: true, maxRetries: 4, retryDelay: 250 });
  }

  return {
    local, endpoint, requests, withDesktop, configure, close,
    holdNextRequest() { holdNext = true; },
    failNextRequest() { rejectNext = true; },
  };
}

export async function clickLabel(page, label) {
  const item = await page.waitForFunction(text => [...document.querySelectorAll('main button')]
    .find(b => b.textContent.trim() === text && !b.disabled), {}, label);
  // Finish any viewport movement before a real mouse press. Don't retry a
  // submission or API click. Report a missed click separately from API timeouts.
  const button = item.asElement();
  await button.evaluate(el => el.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' }));
  await page.waitForFunction(async el => {
    const a = el.getBoundingClientRect();
    await new Promise(resolve => requestAnimationFrame(resolve));
    const b = el.getBoundingClientRect();
    const hit = document.elementFromPoint(b.left + b.width / 2, b.top + b.height / 2);
    return !el.disabled && a.left === b.left && a.top === b.top && el.contains(hit);
  }, {timeout: 3500}, button);
  const receipt = await button.evaluateHandle(el => {
    const state = { clicked: false };
    el.addEventListener('click', event => { state.clicked = event.isTrusted; }, {capture: true, once: true});
    return state;
  });
  try {
    await button.click();
    assert.ok(await receipt.evaluate(state => state.clicked), 'Missed desktop click on ' + label);
  } finally {
    await receipt.dispose();
    await item.dispose();
  }
}

export async function waitUntil(check) {
  for (let i = 0; i < 200 && !check(); i++) await delay(25);
  assert.ok(check(), 'Expected loopback request or cancellation');
}
