/**
 * 阶段12 视觉/可访问性/UX 实测（headless Edge）。
 * 运行：node scripts/verify12.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

function lum(rgb) {
  const [r, g, b] = rgb.map((v) => {
    const c = v / 255;
    return c <= 0.03928 ? c / 12.92 : Math.pow((c + 0.055) / 1.055, 2.4);
  });
  return 0.2126 * r + 0.7152 * g + 0.0722 * b;
}
function ratio(a, b) {
  const l1 = lum(a), l2 = lum(b);
  return (Math.max(l1, l2) + 0.05) / (Math.min(l1, l2) + 0.05);
}
const parse = (s) => (s.match(/[\d.]+/g) || []).slice(0, 3).map(Number);

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

// 首页
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle0', timeout: 60000 });
const hero = await page.evaluate(() => ({
  h2: document.querySelector('.hero h2')?.textContent ?? '',
  brand: document.querySelector('.hero-brand')?.textContent ?? '',
  cta: [...document.querySelectorAll('.hero-actions a')].map((a) => a.textContent + ':' + a.getAttribute('href')),
  cases: document.querySelectorAll('.library-link').length,
}));
check('首页标语与品牌', hero.h2.includes('让工程制图，') && hero.brand.includes('GraphMind'), hero.h2);
check('立即开始入口', hero.cta.some((c) => c.includes('立即开始:/workbench')), hero.cta.join(','));
check('典型案例 3 例', hero.cases === 3, `n=${hero.cases}`);

// 对比度（浅色）
const light = await page.evaluate(() => {
  const cs = getComputedStyle(document.body);
  const muted = getComputedStyle(document.querySelector('.hero-sub'));
  return { bg: cs.backgroundColor, fg: cs.color, muted: muted.color, hero: getComputedStyle(document.querySelector('.hero')).backgroundColor };
});
const rFg = ratio(parse(light.fg), parse(light.bg));
const rMuted = ratio(parse(light.muted), parse(light.hero));
check('正文对比度≥4.5', rFg >= 4.5, rFg.toFixed(2));
check('次要文字对比度≥4.5', rMuted >= 4.5, rMuted.toFixed(2));

// 深色界面的对比度和浅灰工程画布
await page.evaluate(() => { document.documentElement.dataset.theme = 'dark'; });
await sleep(300);
const dark = await page.evaluate(() => {
  const cs = getComputedStyle(document.body);
  return { bg: cs.backgroundColor, fg: cs.color };
});
const rDark = ratio(parse(dark.fg), parse(dark.bg));
check('深色正文对比度≥4.5', rDark >= 4.5, rDark.toFixed(2));
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
// Close the first-visit modal before exercising workbench shortcuts. Escape
// dismisses this visit without marking the introduction as completed.
if (await page.$('.onboard-panel')) {
  await page.keyboard.press('Escape');
  await page.waitForSelector('.onboard-panel', { hidden: true });
}
await page.waitForSelector('.lt-visible', { timeout: 20000 });
await page.evaluate(() => { const sel = document.querySelector('.wb-quick-select select'); const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set; set.call(sel, 'cell-notch'); sel.dispatchEvent(new Event('change', { bubbles: true })); });
await page.waitForSelector('.lt-hidden', { timeout: 20000 });
await sleep(300);
const canvasDark = await page.evaluate(() => {
  const paper = getComputedStyle(document.querySelector('.drawing2d')).backgroundColor;
  const vis = getComputedStyle(document.querySelector('.lt-visible')).stroke;
  const hid = getComputedStyle(document.querySelector('.lt-hidden')).stroke;
  return { paper, vis, hid };
});
check('深色主题画布为浅灰纸色配深色墨线', canvasDark.paper === 'rgb(242, 243, 245)' && canvasDark.vis === 'rgb(16, 20, 24)' && canvasDark.hid === 'rgb(42, 49, 56)', JSON.stringify(canvasDark));
await page.evaluate(() => { document.documentElement.dataset.theme = 'light'; });
await sleep(200);

// 焦点环（键盘 Tab）
await page.keyboard.press('Tab');
await page.keyboard.press('Tab');
const focusRing = await page.evaluate(() => {
  const el = document.activeElement;
  return { tag: el.tagName, shadow: getComputedStyle(el).boxShadow };
});
check('键盘焦点可见环', focusRing.shadow !== 'none', focusRing.tag);

// 工作台 UX：折叠侧栏 / 全屏 / 引导 / 快捷键
const collapse = await page.evaluate(() => [...document.querySelectorAll('.wb-quickbar button')].find((b) => b.textContent.includes('收起侧栏'))?.click());
await sleep(300);
const collapsed = await page.evaluate(() => ({
  cls: document.querySelector('.wb-layout').className,
  leftDisplay: getComputedStyle(document.querySelector('.wb-left')).display,
}));
check('折叠侧栏', collapsed.cls.includes('sidebar-collapsed') && collapsed.leftDisplay === 'none', JSON.stringify(collapsed));
await page.evaluate(() => [...document.querySelectorAll('.wb-quickbar button')].find((b) => b.textContent.includes('展开侧栏'))?.click());
await sleep(200);

await page.evaluate(() => [...document.querySelectorAll('.wb-quickbar button')].find((b) => b.textContent.includes('全屏学习'))?.click());
await sleep(300);
const fs = await page.evaluate(() => ({
  body: document.body.dataset.gmFullscreen,
  topbar: getComputedStyle(document.querySelector('.topbar')).display,
}));
check('全屏学习隐藏顶栏', fs.body === '1' && fs.topbar === 'none', JSON.stringify(fs));
await page.keyboard.press('Escape');
await sleep(300);
check('Esc 退出全屏', (await page.evaluate(() => document.body.dataset.gmFullscreen)) === '0');

// 空格播放/暂停
await page.evaluate(() => document.querySelector('.drawing2d').click());
await page.keyboard.press('Space');
await sleep(400);
const playing = await page.evaluate(() => window.__GM_DRAW__?.engine.isPlaying);
await page.keyboard.press('Space');
await sleep(200);
const paused = await page.evaluate(() => window.__GM_DRAW__?.engine.isPlaying);
check('空格播放/暂停', playing === true && paused === false, `${playing}/${paused}`);

// 引导：新上下文首访显示，dismiss 后不再显示
const page2 = await browser.newPage();
await page2.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
await sleep(600);
const onboardShown = await page2.evaluate(() => !!document.querySelector('.onboard-panel'));
await page2.evaluate(() => [...document.querySelectorAll('.onboard-panel button')].find((b) => b.textContent === '开始学习')?.click());
await sleep(300);
await page2.reload({ waitUntil: 'networkidle0' });
await sleep(600);
const onboardAgain = await page2.evaluate(() => !!document.querySelector('.onboard-panel'));
check('首访引导且dismiss持久', onboardShown === true && onboardAgain === false, `${onboardShown}/${onboardAgain}`);
await page2.close();

check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));
void collapse;
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
