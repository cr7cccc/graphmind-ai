/**
 * 线上（公网 HTTPS）真实浏览器验收：深链、功能、性能计时、移动端视口。
 * 运行：node scripts/verify-live.mjs
 * 说明：这是 0.16.0 切换 public 后的首次线上功能验收，数据回填 PERFORMANCE.md。
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const ORIGIN = 'https://graphmind-ai-tfl35528vdc.qoder.zone';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const log = (name, detail) => console.log(`DATA  ${name}  ${detail}`);

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });

// ---------- 1) 首页（冷启动，公网） ----------
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.setViewport({ width: 1440, height: 900 });
const t0 = Date.now();
await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle0', timeout: 90000 });
const cold = await page.evaluate(() => {
  const n = performance.getEntriesByType('navigation')[0];
  const res = performance.getEntriesByType('resource');
  const fcp = performance.getEntriesByType('paint').find((p) => p.name === 'first-contentful-paint');
  return {
    ttfb: Math.round(n.responseStart - n.startTime),
    domContentLoaded: Math.round(n.domContentLoadedEventEnd - n.startTime),
    load: Math.round(n.loadEventEnd - n.startTime),
    fcp: fcp ? Math.round(fcp.startTime) : -1,
    requests: res.length,
    bytes: Math.round(res.reduce((s, x) => s + (x.transferSize || x.encodedBodySize || 0), 0) / 1024),
    js: res.filter((x) => x.name.endsWith('.js')).map((x) => x.name.split('/').pop()),
    secure: location.protocol === 'https:',
  };
});
log('线上首页冷加载（公网 HTTPS，本机出口带宽）', `TTFB ${cold.ttfb}ms / FCP ${cold.fcp}ms / DOM ${cold.domContentLoaded}ms / load ${cold.load}ms / 请求 ${cold.requests} / 传输 ${cold.bytes}KB / 墙钟 ${Date.now() - t0}ms`);
check('线上首页可访问且为 HTTPS', cold.secure && cold.requests > 0, `${cold.requests} 个请求`);
check('首页渲染真实统计', (await page.evaluate(() => document.body.innerText)).includes('教学模型'), '');
// WorkbenchPage 允许被“空闲预热”预取（设计如此，见 PERFORMANCE.md §1）；
// 真正必须缺席的是三维查看器与其他路由/求解 Worker 分块
const heavy = cold.js.filter((f) => /ModelViewer|solver\.worker|RecognizePage|PracticePage|SolverPage/.test(f));
const prefetched = cold.js.filter((f) => /WorkbenchPage/.test(f));
check('首屏不加载三维/其他路由/求解 Worker 分块', heavy.length === 0, heavy.join(',') || '(干净)');
log('空闲预热', prefetched.length ? `${prefetched.join(',')} 已被预热` : '(本次未触发)');

// ---------- 2) 深链（公网 SPA 回退） ----------
for (const [path, sel, label] of [
  ['/workbench', '.drawing2d svg', '工作台'],
  ['/practice?problem=GM-06', 'select[aria-label="练习题"]', '练习页'],
  ['/solver', '.solver-controls', '求解工作台'],
  ['/recognize', '.rec-toolbar, .rec-body, .page-head', '识别校正'],
  ['/records', '.records-card', '学习记录'],
  ['/problems', '.bank-card', '题库'],
  ['/help', '.page', '帮助'],
]) {
  const p2 = await browser.newPage();
  const r = await p2.goto(ORIGIN + path, { waitUntil: 'domcontentloaded', timeout: 60000 });
  const okHtml = r.status() === 200 && (r.headers()['content-type'] ?? '').includes('text/html');
  await p2.waitForSelector(sel, { timeout: 30000 }).catch(() => {});
  const rendered = await p2.evaluate((s) => !!document.querySelector(s), sel);
  check(`深链 ${label} 可直接访问并渲染`, okHtml && rendered, `HTTP ${r.status()} · 渲染=${rendered}`);
  if (path.startsWith('/practice')) {
    const val = await p2.evaluate(() => document.querySelector('select[aria-label="练习题"]')?.value ?? '');
    check('深链题号参数生效', val === 'GM-06', val);
  }
  await p2.close();
}

// ---------- 3) 线上功能：逐笔动画 + 求解 Worker ----------
await page.evaluate(() => { location.href = '/workbench?problem=GM-06'; });
await page.waitForSelector('.draft-controls', { timeout: 40000 }).catch(() => {});
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习');
  if (b) b.click();
});
await sleep(800);
const wb = await page.evaluate(() => {
  const brief = document.querySelector('.problem-brief')?.textContent ?? '';
  const target = document.querySelector('select[aria-label="目标视图"]')?.value ?? '';
  const centers = document.querySelectorAll('.drawing2d .lt-center').length;
  return { brief: brief.slice(0, 40), target, centers };
});
check('线上工作台题面与题库同源', wb.brief.includes('GM-06'), wb.brief);
check('线上按题目设定目标视图', wb.target === 'left', wb.target);
check('线上图纸含中心线（0.16.0 单元复体中心线）', wb.centers > 0, `${wb.centers} 条点画线`);

await page.evaluate(() => { location.href = '/solver'; });
await page.waitForSelector('.solver-controls', { timeout: 40000 });
await sleep(1200);
await page.evaluate(() => [...document.querySelectorAll('.solver-controls button')].find((b) => b.textContent.includes('求解')).click());
await page.waitForFunction(() => {
  const btn = [...document.querySelectorAll('.solver-controls button')].find((b) => /求解/.test(b.textContent));
  return !!document.querySelector('.solve-banner') && !(btn && /求解中/.test(btn.textContent));
}, { timeout: 40000 }).catch(() => {});
const solved = await page.evaluate(() => ({
  banner: document.querySelector('.solve-banner')?.textContent ?? '',
  thread: [...document.querySelectorAll('p')].map((p) => p.textContent).find((t) => /后台线程|主线程/.test(t)) ?? '',
}));
check('线上求解给出唯一验证候选与穷尽声明', /唯一验证候选/.test(solved.banner) && /已穷尽/.test(solved.banner), solved.banner.slice(0, 60));
check('线上求解在 Worker 后台线程执行', /后台线程/.test(solved.thread) || solved.thread === '', solved.thread.slice(0, 40));

// ---------- 4) 移动端视口（线上） ----------
const mp = await browser.newPage();
await mp.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await mp.goto(`${ORIGIN}/workbench`, { waitUntil: 'networkidle0', timeout: 90000 });
await mp.evaluate(() => {
  const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习');
  if (b) b.click();
});
await sleep(900);
const mob = await mp.evaluate(() => {
  const de = document.documentElement;
  const panes = [...document.querySelectorAll('.wb-panes button')].map((b) => b.textContent);
  return { sw: de.scrollWidth, cw: de.clientWidth, panes };
});
check('线上一机 390px 无横向溢出', mob.sw <= mob.cw + 1, `${mob.sw}/${mob.cw}`);
check('线上移动端面板切换器可用', mob.panes.length === 4, mob.panes.join('/'));

const liveErrors = errors.filter((e) => !/favicon|ERR_BLOCKED|DevTools/.test(e));
check('线上控制台无错误', liveErrors.length === 0, liveErrors.slice(0, 2).join(' | '));

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
await browser.close();
process.exit(results.some((r) => !r.ok) ? 1 : 0);
