/**
 * 阶段13 实测：三视口跨设备适配 + 真实性能数据（headless Edge 模拟视口；真机数据另行记录）。
 * 运行：node scripts/verify14.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const log = (name, detail) => console.log(`DATA  ${name}  ${detail}`);

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'] });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

const overflow = () => page.evaluate(() => ({ sw: document.documentElement.scrollWidth, cw: document.documentElement.clientWidth }));
const tapSizes = (sels) =>
  page.evaluate((sels) => {
    const bad = [];
    for (const sel of sels) {
      for (const el of document.querySelectorAll(sel)) {
        const r = el.getBoundingClientRect();
        if (r.width > 0 && r.height > 0 && (r.height < 40 || r.width < 32)) bad.push(`${sel}:${r.width.toFixed(0)}x${r.height.toFixed(0)}`);
      }
    }
    return bad.slice(0, 6);
  }, sels);

// ---------- 390px iPhone 视口 ----------
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0', timeout: 60000 });
await page.evaluate(() => { const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习'); if (b) b.click(); });
await sleep(900);
let o = await overflow();
check('390px 无横向溢出', o.sw <= o.cw + 1, JSON.stringify(o));
const panesVisible = await page.evaluate(() => getComputedStyle(document.querySelector('.wb-section-nav')).display !== 'none');
check('390px 面板切换器可见', panesVisible);
const paneHide = await page.evaluate(async () => {
  const click = (hash) => document.querySelector(`.wb-section-nav a[href$="${hash}"]`).click();
  const vis = (sel) => { const e = document.querySelector(sel); return e ? getComputedStyle(e).display !== 'none' : false; };
  click('#drawing');
  await new Promise((r) => setTimeout(r, 350));
  return { twoD: vis('.drawing-card'), threeD: vis('.viewer-card'), bottom: vis('.wb-bottom') };
});
check('390px 切到“二维”仅显示图纸面板', paneHide.twoD && !paneHide.threeD && !paneHide.bottom, JSON.stringify(paneHide));
const tapBad = await tapSizes(['.wb-section-nav .seg-btn', '.viewer-card .chip-btn', '.viewer-tools .seg-btn', '.wb-bottom .step-chip']);
check('390px 触控目标达标(≥40h/≥32w)', tapBad.length === 0, tapBad.join('|'));
const landscape = await page.evaluate(async () => {
  document.querySelector('.wb-section-nav a[href$="#model"]')?.click();
  await new Promise((r) => setTimeout(r, 500));
  const el = document.querySelector('.viewer-card .viewer3d');
  return { h: Math.round(el ? el.getBoundingClientRect().height : 0) };
});
log('390px 竖向三维视口高度', `${landscape.h}px`);
await page.setViewport({ width: 844, height: 390, deviceScaleFactor: 3, isMobile: true, hasTouch: true, isLandscape: true });
await sleep(600);
o = await overflow();
const lh = await page.evaluate(() => {
  const el = document.querySelector('.viewer-card .viewer3d');
  return Math.round(el ? el.getBoundingClientRect().height : 0);
});
check('横屏 844×390 无溢出', o.sw <= o.cw + 1, JSON.stringify(o));
log('横屏三维视口高度', `${lh}px`);

// 练习页捏合/缩放按钮
await page.setViewport({ width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true });
await page.goto('http://127.0.0.1:5173/practice', { waitUntil: 'networkidle0' });
await sleep(700);
const vb0 = await page.evaluate(() => document.querySelector('.practice-canvas').getAttribute('viewBox'));
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.getAttribute('aria-label') === '放大画布').click());
await sleep(300);
const vb1 = await page.evaluate(() => document.querySelector('.practice-canvas').getAttribute('viewBox'));
check('练习画布可缩放（viewBox 改变）', vb0 !== vb1, `${vb0} → ${vb1}`);
const pinchOk = await page.evaluate(async () => {
  const svg = document.querySelector('.practice-canvas');
  const r = svg.getBoundingClientRect();
  const before = svg.getAttribute('viewBox');
  const mk = (type, id, x, y) => svg.dispatchEvent(new PointerEvent(type, { bubbles: true, pointerId: id, pointerType: 'touch', clientX: x, clientY: y, isPrimary: id === 11 }));
  mk('pointerdown', 11, r.left + 40, r.top + 40);
  mk('pointerdown', 12, r.left + 120, r.top + 40);
  mk('pointermove', 12, r.left + 220, r.top + 40);
  mk('pointerup', 11, r.left + 40, r.top + 40);
  mk('pointerup', 12, r.left + 220, r.top + 40);
  await new Promise((res) => setTimeout(res, 250));
  return svg.getAttribute('viewBox') !== before;
});
check('双指捏合缩放生效', pinchOk);

// ---------- 768px 平板 ----------
await page.setViewport({ width: 768, height: 1024, deviceScaleFactor: 2, isMobile: true, hasTouch: true });
await page.goto('http://127.0.0.1:5173/problems', { waitUntil: 'networkidle0' });
await sleep(600);
o = await overflow();
check('768px 题库无溢出', o.sw <= o.cw + 1, JSON.stringify(o));
const cols768 = await page.evaluate(() => getComputedStyle(document.querySelector('.bank-grid')).gridTemplateColumns.split(' ').length);
log('768px 题库列数', String(cols768));
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
await sleep(700);
o = await overflow();
check('768px 工作台无溢出', o.sw <= o.cw + 1, JSON.stringify(o));

// ---------- 1440px 桌面多面板 ----------
await page.setViewport({ width: 1440, height: 900 });
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
await sleep(900);
const desktop = await page.evaluate(() => ({
  panes: getComputedStyle(document.querySelector('.wb-section-nav')).display !== 'none',
  cols: getComputedStyle(document.querySelector('.wb-layout')).gridTemplateColumns.split(' ').length,
  three: getComputedStyle(document.querySelector('.viewer-card')).display !== 'none',
  two: getComputedStyle(document.querySelector('.drawing-card')).display !== 'none',
  bottom: getComputedStyle(document.querySelector('.wb-bottom')).display !== 'none',
  inspector: getComputedStyle(document.querySelector('.wb-inspector')).display !== 'none',
}));
check('1440px 四栏并排，图纸、三维、时间轴和属性均可用', desktop.panes && desktop.cols === 4 && desktop.three && desktop.two && desktop.bottom && desktop.inspector, JSON.stringify(desktop));

// ---------- 性能实测 ----------
const cache = await page.evaluate(async () => {
  const { geometryCacheStats, clearGeometryCache } = window.__GM_PERF__;
  clearGeometryCache();
  const t0 = performance.now();
  await new Promise((r) => setTimeout(r, 50));
  // 通过 store 触发两次相同参数重建（切换模型再切回）
  const cards = [...document.querySelectorAll('.model-card')];
  const a = cards.find((c) => c.textContent.includes('矩形缺口体·单元'));
  const b = cards.find((c) => c.textContent.includes('双阶梯体·单元'));
  a.click(); await new Promise((r) => setTimeout(r, 700));
  b.click(); await new Promise((r) => setTimeout(r, 700));
  a.click(); await new Promise((r) => setTimeout(r, 700));
  const s1 = geometryCacheStats();
  a.click(); await new Promise((r) => setTimeout(r, 700));
  const s2 = geometryCacheStats();
  return { s1, s2, ms: Math.round(performance.now() - t0) };
});
check('几何缓存命中（重复参数不重算）', cache.s2.hits > cache.s1.hits || cache.s2.hits >= 1, JSON.stringify(cache.s2));

const fps = await page.evaluate(async () => {
  [...document.querySelectorAll('.draft-controls button')].find((b) => b.textContent === '播放').click();
  const ts = [];
  await new Promise((res) => {
    let n = 0;
    const loop = (t) => { ts.push(t); n++; if (n < 70) requestAnimationFrame(loop); else res(); };
    requestAnimationFrame(loop);
  });
  [...document.querySelectorAll('.draft-controls button')].find((b) => b.textContent === '暂停').click();
  const dt = ts.slice(1).map((t, i) => t - ts[i]).filter((d) => d > 0);
  const avg = dt.reduce((a, b) => a + b, 0) / dt.length;
  return { fps: Math.round(1000 / avg), frames: ts.length };
});
log('逐笔动画实测帧率', `${fps.fps} fps（${fps.frames} 帧采样）`);
check('动画帧率 ≥30fps', fps.fps >= 30, `${fps.fps}`);

const load = await page.evaluate(() => {
  const nav = performance.getEntriesByType('navigation')[0];
  const paint = performance.getEntriesByName('first-contentful-paint')[0];
  return { domContentLoaded: Math.round(nav.domContentLoadedEventEnd), load: Math.round(nav.loadEventEnd), fcp: paint ? Math.round(paint.startTime) : null };
});
log('工作台导航计时（dev 未压缩，生产以构建产物为准）', JSON.stringify(load));

const mem = await page.evaluate(() => window.__GM_VIEWER__.memoryInfo());
log('切换后 GPU 资源计数', JSON.stringify(mem));

check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));
await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
