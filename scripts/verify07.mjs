/**
 * 阶段07 浏览器实测：逐笔制图动画（真实 headless Edge）。
 * 运行：node scripts/verify07.mjs （需先 npm run dev，端口 5173）
 */
import puppeteer from 'puppeteer-core';
const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForFunction(() => !!window.__GM_DRAFT__ && !!window.__GM_VIEWER__, { timeout: 30000 });
await sleep(600);
const btn = (t) => page.evaluate((t) => { const b = [...document.querySelectorAll('.draft-controls button')].find((x) => x.textContent === t); if (b) b.click(); return !!b; }, t);
const prog = () => page.evaluate(() => window.__GM_DRAFT__.engine.progress01());

// 1 播放推进
await btn('播放');
await sleep(900);
const p1 = await prog();
check('播放推进', p1 > 0.01, `progress=${p1.toFixed(3)}`);
// 2 暂停冻结
await btn('暂停');
const p2 = await prog();
await sleep(500);
const p3 = await prog();
check('暂停冻结', Math.abs(p3 - p2) < 1e-9);
// 3 恢复
await btn('播放');
await sleep(500);
check('暂停恢复', (await prog()) > p3);
await btn('暂停');
// 4 下一步/上一步
const curIdx = () => page.evaluate(() => [...document.querySelectorAll('.draft-step')].findIndex((x) => x.classList.contains('active')));
await btn('下一步');
await sleep(200);
const i1 = await curIdx();
await btn('上一步');
await sleep(200);
const i2 = await curIdx();
check('下一步/上一步切步', i1 >= 0 && i2 === Math.max(0, i1 - 1), `next=${i1} prev=${i2}`);
// 5 步骤解释与当前高亮
const expl = await page.evaluate(() => document.querySelector('.draft-step.active .ds-text')?.textContent ?? '');
check('当前步骤中文解释', expl.includes('起笔') || expl.includes('步'), expl.slice(0, 40));
// 6 速度 2×
await page.evaluate(() => { const s = document.querySelector('.draft-speed select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(s, '2'); s.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(200);
check('2× 速生效', (await page.evaluate(() => window.__GM_DRAFT__.engine.currentSpeed)) === 2);
// 7 辅助线开关
await page.evaluate(() => { const cb = [...document.querySelectorAll('.draft-controls input[type=checkbox]')][0]; cb.click(); });
await sleep(300);
const gOff = await page.evaluate(() => getComputedStyle(document.querySelector('.draft-guides')).display === 'none');
await page.evaluate(() => { const cb = [...document.querySelectorAll('.draft-controls input[type=checkbox]')][0]; cb.click(); });
await sleep(300);
const gOn = await page.evaluate(() => getComputedStyle(document.querySelector('.draft-guides')).display !== 'none');
check('辅助线开关', gOff && gOn, `off=${gOff} on=${gOn}`);
// 8 联动高亮：定位到首个粗实线步骤后播放
await page.evaluate(() => {
  const items = [...document.querySelectorAll('.draft-step')];
  const i = items.findIndex((x) => x.querySelector('.ds-line').textContent === '粗实线');
  window.__GM_DRAFT__.engine.seekToIndex(Math.max(0, i));
});
await btn('播放');
await sleep(500);
const linked = await page.evaluate(() => ({ three: !!window.__GM_VIEWER__.highlightLine || !!window.__GM_VIEWER__.highlightDot, two: !!document.querySelector('.drawing2d .linked-stroke') }));
check('当前笔→三维+全图联动高亮', linked.three && linked.two, JSON.stringify(linked));
await btn('暂停');
// 9 拖到末帧：末帧=标准投影
await page.evaluate(() => { const r = document.querySelector('.draft-progress'); const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set; set.call(r, '1000'); r.dispatchEvent(new Event('input', { bubbles: true })); r.dispatchEvent(new Event('change', { bubbles: true })); });
await sleep(400);
const eq = await page.evaluate(() => {
  const v = window.__GM_DRAFT__;
  const a = v.finalPaths().slice().sort();
  const b = v.finalStandardD().slice().sort();
  return JSON.stringify(a) === JSON.stringify(b);
});
check('末帧与标准投影逐线一致', eq);
const guidesGone = await page.evaluate(() => getComputedStyle(document.querySelector('.draft-guides')).display === 'none');
check('清理步骤后辅助线消失', guidesGone);
// 10 重新播放
await btn('重新播放');
await sleep(400);
check('重新播放从头开始', (await prog()) < 0.5 && (await prog()) > 0);
// 11 控制台
check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
