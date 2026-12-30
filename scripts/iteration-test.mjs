import assert from 'node:assert/strict';
import puppeteer from 'puppeteer-core';
import { createDesktopTest } from './desktop-test.mjs';

export async function verify(task) {
  const [target, exe] = process.argv.slice(2);
  const guard = async (page, origin, desktop) => {
    const failures = [];
    page.on('pageerror', e => failures.push(String(e)));
    page.on('request', r => {
      if (r.method() === 'POST' || (/(^https?:)/.test(r.url()) && !r.url().startsWith(origin + '/'))) failures.push(r.url());
    });
    page.setDefaultTimeout(8500);
    await page.setViewport({ width: 1366, height: 900 });
    await task(page, origin, desktop);
    assert.deepEqual(failures, []);
  };
  if (target === 'desktop') {
    const desktop = await createDesktopTest();
    try {
      await desktop.withDesktop(exe, async page => {
        await desktop.configure(page);
        await guard(page, 'graphmind://app', desktop);
      });
    } finally { await desktop.close(); }
  } else {
    const browser = await puppeteer.launch({
      executablePath: process.env.CHROME_PATH ?? 'C:/Program Files (x86)/Microsoft/Edge/Application/msedge.exe',
      headless: true, args: ['--enable-unsafe-swiftshader'],
    });
    try {
      console.log('Edge', await browser.version());
      await guard(await browser.newPage(), target || 'http://127.0.0.1:4173');
    } finally { await browser.close(); }
  }
}

export async function key(page, selector, name = 'Enter') {
  await page.waitForSelector(selector, { visible: true });
  await page.focus(selector);
  await page.keyboard.press(name);
}
export async function button(page, name, scope = 'main') {
  const el = await page.waitForFunction((scope, name) => [...document.querySelectorAll(scope + ' button')]
    .find(b => b.textContent.trim() === name && !b.disabled && b.getClientRects().length), {}, scope, name);
  await el.asElement().focus();
  await page.keyboard.press('Enter');
}
export async function input(page, selector, value) {
  await page.focus(selector);
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  if (value !== '') await page.keyboard.type(String(value));
}
export async function sample(page, origin) {
  await page.goto(origin + '/recognize');
  await key(page, '.rec-example');
  await key(page, '.rec-detect:enabled');
  await page.waitForFunction(() => document.querySelectorAll('.rec-seg').length === 12);
}

