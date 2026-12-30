/** Exercise all four workbench tabs, including the loaded self-test and reconstruction results. */
import assert from 'node:assert/strict';
import { verify, key } from './iteration-test.mjs';

await verify(async (page, origin, desktop) => {
  await page.goto(origin + '/workbench');
  await page.waitForSelector('.wb-unfold:enabled');
  if (await page.$('.wb-guide[open]')) await page.keyboard.press('Escape');
  await page.select('.wb-quick-select select', 'cell-notch');
  await page.waitForFunction(() => !!document.querySelector('#param-nw') &&
    !document.querySelector('.wb-unfold').disabled);
  const issues = [];
  for (const [name, index] of [['知识点', 2], ['统一几何数据源', 3], ['读图反求', 4]]) {
    await key(page, '.wb-left [role="tab"]:nth-child(' + index + ')');
    const root = '.wb-left [role="tabpanel"]';
    assert.equal(await page.$eval(root, el => el.getAttribute('aria-label')), name);
    if (index === 3) {
      await page.setViewport({ width: 390, height: 844 });
      await key(page, '.source-actions button');
      await page.waitForSelector('.selftest .st-row');
      assert.equal(await page.$('.st-row.fail'), null);
      const source = JSON.parse(await page.$eval('.source-json', el => el.textContent));
      assert.equal(source.spec, 'cell-notch');
      // Capture the clipboard boundary without modifying the user's clipboard.
      await page.evaluate(() => {
        Object.defineProperty(navigator, 'clipboard', { configurable: true, value: {
          async writeText(text) { window.lastCopied = text; }
        } });
      });
      await key(page, '.source-actions button:last-child');
      await page.waitForFunction(() => document.querySelectorAll('.toast-stack .toast').length === 2);
      assert.deepEqual(JSON.parse(await page.evaluate(() => window.lastCopied)), source);
      const alerts = await page.$$eval('.toast-stack .toast', nodes => nodes.map(el => {
        const r = el.getBoundingClientRect();
        return { top: r.top, bottom: r.bottom, height: r.height, width: r.width };
      }));
      console.log('Status messages at 390px', JSON.stringify(alerts));
      assert.ok(alerts[0].bottom <= alerts[1].top && alerts.every(r => r.height < 55 && r.width <= 358),
        'self-test and copy notifications should each occupy one separate line');
      await key(page, '.source-actions button:last-child');
      assert.equal((await page.$$('.toast-stack .toast')).length, 2, 'coalesce repeated notifications');
    } else if (index === 4) {
      await key(page, root + ' .primary-btn');
      await page.waitForSelector(root + ' .candidate-head');
      assert.ok(await page.$(root + ' .solve-status.matched'));
    }
    for (const width of [320, 390, 768, 1024, 1121, 1320, 1366, 1920]) {
      await page.setViewport({ width, height: 844 });
      const problems = await page.evaluate(async () => {
        await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
        const out = [];
        const panel = document.querySelector('.wb-left [role="tabpanel"]');
        const fits = el => !el.clientWidth || el.scrollWidth <= el.clientWidth + 1;
        for (const el of [panel, ...panel.querySelectorAll('*')]) {
          if (!fits(el)) out.push('overflows ' + (el.className || el.tagName));
        }
        for (const el of panel.querySelectorAll('.source-head h2,.source-actions button,.primary-btn,.candidate-head strong,.score-badge')) {
          const range = document.createRange();
          range.selectNodeContents(el);
          const lines = new Set(Array.from(range.getClientRects(), r => Math.round(r.y)));
          if (lines.size > 1) out.push('wrapped ' + el.textContent);
        }
        if (document.documentElement.scrollWidth > innerWidth + 1) out.push('page overflow');
        if (/开发中/.test(panel.textContent + document.querySelector('.steps-title')?.textContent)) out.push('ambiguous feature status');
        return [...new Set(out)];
      });
      if (problems.length) issues.push({name, width, problems});
    }
  }
  if (desktop) assert.equal(desktop.requests.length, 0);
  console.log('Panel layout issues', JSON.stringify(issues));
  assert.deepEqual(issues, []);
  console.log('PASS self-test, copyable JSON, reconstruction and compact workbench panels at 8 widths');
});
