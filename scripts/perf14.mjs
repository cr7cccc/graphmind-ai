/**
 * 阶段13 生产构建性能实测（真实压缩产物 + 真实 HTTP 传输，非 dev 数字）。
 * 运行：npm run build && npm run preview（另一进程）→ node scripts/perf14.mjs
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const BASE = 'http://127.0.0.1:4173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const log = (name, detail) => console.log(`DATA  ${name}  ${detail}`);
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.setViewport({ width: 1366, height: 840 });
// Count WebGL calls from the test context only. Production exports no render hooks.
await page.evaluateOnNewDocument(() => {
  const clear = WebGL2RenderingContext.prototype.clear;
  WebGL2RenderingContext.prototype.clear = function (...args) {
    this.canvas.dataset.clears = String(Number(this.canvas.dataset.clears || 0) + 1);
    return clear.apply(this, args);
  };
});
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

const snap = () =>
  page.evaluate(() => {
    const n = performance.getEntriesByType('navigation')[0];
    const res = performance.getEntriesByType('resource');
    const fcp = performance.getEntriesByType('paint').find((p) => p.name === 'first-contentful-paint');
    const js = res.filter((x) => x.name.endsWith('.js'));
    const kb = (arr) => Math.round(arr.reduce((s, x) => s + (x.transferSize || x.encodedBodySize), 0) / 1024);
    return {
      fcp: fcp ? Math.round(fcp.startTime) : -1,
      domContentLoaded: Math.round(n.domContentLoadedEventEnd - n.startTime),
      load: Math.round(n.loadEventEnd - n.startTime),
      requests: res.length,
      js: js.map((x) => ({ f: x.name.split('/').pop(), t: x.transferSize })),
      jsBytes: kb(js),
      totalBytes: kb(res),
      cache: (window).__GM_CACHE__ ? (window).__GM_CACHE__() : null,
    };
  });

// ---------- 1) 首页冷加载（浏览器全新缓存） ----------
await page.goto(`${BASE}/`, { waitUntil: 'networkidle0', timeout: 60000 });
await sleep(800);
const cold = await snap();
log('首页冷加载', `FCP ${cold.fcp}ms / DOMContentLoaded ${cold.domContentLoaded}ms / load ${cold.load}ms / 请求 ${cold.requests} / JS ${cold.js.length} 个 ${cold.jsBytes} KB / 全部 ${cold.totalBytes} KB`);
const routeChunksCold = cold.js.map(x => x.f).filter(f => /ProblemsPage|SolverPage|RecognizePage|PracticePage|RecordsPage|HelpPage|AiSettingsPage/.test(f));
const viewerFiles = snap => snap.js.map(x => x.f).filter(f => /^ModelViewer-/.test(f));
const clears = selector => page.$eval(selector + ' canvas', c => Number(c.dataset.clears || 0));
const firstViewer = viewerFiles(cold);
check('首屏仅使用一个真实三维渲染器，未加载其他业务页（工作台可预热）',
  routeChunksCold.length === 0 && firstViewer.length === 1 && await clears('.hero-stage') > 0 &&
  await page.$('.visual-model canvas') === null, firstViewer.concat(routeChunksCold).join(','));
const prefetched = cold.js.map((x) => x.f).filter((f) => /WorkbenchPage/.test(f));
log('空闲预热', prefetched.length ? `${prefetched.join(',')} 在首屏空闲后被预取（核心学习页弱网韧性）` : '(本次未触发空闲预热)');
log('首页 JS 分块清单', cold.js.map((x) => `${x.f}:${Math.round((x.t || x.t === 0 ? x.t : 0) / 1024)}KB`).join(', '));

await page.$eval('.visual-model', el => el.scrollIntoView({ behavior: 'instant', block: 'center' }));
await page.waitForSelector('.visual-model canvas');
await sleep(500);
const paused = await clears('.hero-stage'), active = await clears('.visual-model');
await sleep(600);
const still = await clears('.hero-stage'), rendering = await clears('.visual-model');
await page.evaluate(() => window.scrollTo({ top: 0, behavior: 'instant' }));
await sleep(600);
const resumed = await clears('.hero-stage');
check('离屏暂停渲染，滚回原位后恢复同一个模型',
  paused === still && rendering > active && resumed > still,
  JSON.stringify({ paused, still, resumed, active, rendering }));

// ---------- 2) SPA 内进入工作台：复用首页交互模型所用分块 ----------
await page.evaluate(() => {
  const a = [...document.querySelectorAll('.main-nav a')].find((x) => x.textContent.includes('工作台'));
  a.click();
});
await sleep(3000);
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习');
  if (b) b.click();
});
await sleep(800);
const afterNav = await snap();
const added = afterNav.js.filter((x) => !cold.js.some((y) => y.f === x.f)).map((x) => `${x.f}(${Math.round(x.t / 1024)}KB)`);
log('进入工作台后新增分块', added.join(', ') || '(无新增)');
check('进入工作台复用同一三维分块且真实渲染', firstViewer.length === 1 &&
  viewerFiles(afterNav).length === 1 && viewerFiles(afterNav)[0] === firstViewer[0] &&
  await clears('.viewer-card') > 0, viewerFiles(afterNav).join(','));

// ---------- 3) 几何结果缓存：切题命中统计（生产构建） ----------
const ids = await page.evaluate(() => [...document.querySelectorAll('.wb-quick-select option')].map((o) => o.value).slice(0, 4));
if (ids.length >= 3) {
  const pick = async (v) => {
    await page.evaluate((val) => {
      const s = document.querySelector('.wb-quick-select select');
      s.value = val;
      s.dispatchEvent(new Event('change', { bubbles: true }));
    }, v);
    await sleep(1400);
  };
  const c0 = (await snap()).cache;
  for (const v of ids.slice(0, 3)) await pick(v);
  const c1 = (await snap()).cache;
  await pick(ids[0]);
  const c2 = (await snap()).cache;
  log('切题缓存计数', `进入时 ${JSON.stringify(c0)} → 三题后 ${JSON.stringify(c1)} → 回到首题 ${JSON.stringify(c2)}`);
  check('重复参数不重算（回到已构建题命中缓存）', c2.hits > c1.hits, `hits ${c1.hits} → ${c2.hits}`);
}

// ---------- 4) 动画帧成本（生产包，rAF 采样 60 帧） ----------
const fps = await page.evaluate(
  () =>
    new Promise((res) => {
      const ts = [];
      const step = (t) => {
        ts.push(t);
        if (ts.length < 60) requestAnimationFrame(step);
        else {
          const span = (ts[ts.length - 1] - ts[0]) / 1000;
          res({ fps: span > 0 ? Math.round((ts.length - 1) / span) : 0, long: performance.getEntriesByType('measure').length });
        }
      };
      requestAnimationFrame(step);
    }),
);
log('rAF 帧间隔采样（headless SwiftShader，未受真机帧率上限约束）', `${fps.fps} fps（60 帧）`);
check('动画帧率 ≥30fps（模拟视口）', fps.fps >= 30, String(fps.fps));

// ---------- 5) 暖加载（HTTP 缓存命中） ----------
const t0 = Date.now();
await page.reload({ waitUntil: 'networkidle0' });
const warmMs = Date.now() - t0;
const warm = await snap();
const warmTransfer = Math.round(warm.js.reduce((s, x) => s + x.t, 0) / 1024);
log('工作台暖加载（同一浏览器二次进入）', `FCP ${warm.fcp}ms / load ${warm.load}ms / JS 再传输 ${warmTransfer} KB（${warm.js.length} 个分块，${warm.js.filter((x) => x.t === 0).length} 个命中缓存） / 墙钟 ${warmMs}ms`);
check('回访再传输远低于首次', warmTransfer < cold.jsBytes, `再传输 ${warmTransfer} KB vs 首次 ${cold.jsBytes} KB`);

// ---------- 6) 求解：后台线程 + 进度 + 取消（生产包） ----------
await page.goto(`${BASE}/solver`, { waitUntil: 'networkidle0' });
await sleep(1200);
await page.evaluate(() => {
  const set = (label, v) => {
    const el = [...document.querySelectorAll('.solver-dims label')].find((l) => l.textContent.includes(label));
    const input = el.querySelector('input');
    Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set.call(input, String(v));
    input.dispatchEvent(new Event('input', { bubbles: true }));
  };
  set('毫秒上限', 30000);
  set('候选上限', 30000);
});
await sleep(300);
const solve = await page.evaluate(async () => {
  const long = [];
  try {
    const po = new PerformanceObserver((l) => {
      for (const e of l.getEntries()) long.push(Math.round(e.duration));
    });
    po.observe({ entryTypes: ['longtask'] });
  } catch { /* 不支持则仅用帧间隔判断 */ }
  const run = [...document.querySelectorAll('button')].find((b) => /求解(左|主|俯|视图|$)/.test(b.textContent.trim()) || b.textContent.trim().startsWith('求解'));
  run.click();
  await new Promise((r) => setTimeout(r, 500));
  // 求解期间主线程帧间隔
  const gaps = [];
  let prev = performance.now();
  await new Promise((res) => {
    let n = 0;
    const step = (t) => {
      gaps.push(Math.round(t - prev));
      prev = t;
      if (++n < 20) requestAnimationFrame(step);
      else res();
    };
    requestAnimationFrame(step);
  });
  const note = document.body.innerText.match(/(后台线程求解[^\n]*|本环境无 Worker[^\n]*)/)?.[0] || '';
  const cancel = [...document.querySelectorAll('button')].find((b) => b.textContent.includes('取消求解'));
  if (!cancel) return { cancelled: false, note, gaps, long, msg: document.body.innerText.match(/已评估[^\n]*/)?.[0] || '' };
  cancel.click();
  await new Promise((r) => setTimeout(r, 800));
  return {
    cancelled: true,
    note,
    gaps,
    long,
    msg: document.body.innerText.match(/求解已取消[^\n]*/)?.[0] || document.body.innerText.match(/选择组合与来源[^\n]*/)?.[0] || '',
  };
});
const maxGap = Math.max(...solve.gaps);
log('求解执行线程', solve.note);
log('求解期间主线程帧间隔', `最大 ${maxGap}ms（20 帧），longtask ${solve.long.join('/')} ms`);
log('求解取消', JSON.stringify({ cancelled: solve.cancelled, msg: solve.msg }));
check('求解在后台线程执行（Worker）', /后台线程/.test(solve.note), solve.note);
check('求解期间主线程不阻塞（最大帧间隔 <120ms）', maxGap < 120, `max ${maxGap}ms`);
check('长任务可取消并给出反馈', solve.cancelled && /取消/.test(solve.msg), solve.msg);

check('生产构建控制台无错误', errors.length === 0, errors.slice(0, 3).join('|'));

// ---------- 7) 导航预取 + 分块加载失败重试（弱网韧性） ----------
{
  const p2 = await browser.newPage();
  await p2.setViewport({ width: 1280, height: 800 });
  let blockWorkbench = false;
  let aborted = 0;
  await p2.setRequestInterception(true);
  p2.on('request', (req) => {
    const u = req.url();
    if (/WorkbenchPage[-.]/.test(u) && blockWorkbench) {
      blockWorkbench = false;
      aborted++;
      req.abort();
      return;
    }
    req.continue();
  });
  await p2.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
  await sleep(1500);
  const beforePrefetch = await p2.evaluate(() =>
    performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((n) => /SolverPage/.test(n)).length);
  await p2.evaluate(() => {
    const a = [...document.querySelectorAll('.main-nav a')].find((x) => x.textContent.includes('求解'));
    a.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
  });
  await sleep(900);
  const afterPrefetch = await p2.evaluate(() => ({
    solver: performance.getEntriesByType('resource').map((x) => x.name.split('/').pop()).filter((n) => /SolverPage/.test(n)).length,
    path: location.pathname,
  }));
  log('导航预取', `按下前 SolverPage 分块请求 ${beforePrefetch} 次 → 指针按下后 ${afterPrefetch.solver} 次（仍在 ${afterPrefetch.path}）`);
  check('导航指针按下即预取分块（未提前导航）', beforePrefetch === 0 && afterPrefetch.solver >= 1, `${beforePrefetch} → ${afterPrefetch.solver}`);

  // 渲染期分块请求被中断 → lazyRetry 400ms 后重试并成功渲染
  blockWorkbench = true;
  aborted = 0;
  await p2.reload({ waitUntil: 'domcontentloaded' });
  await p2.evaluate(() => {
    [...document.querySelectorAll('.main-nav a')].find((x) => x.textContent.includes('工作台')).click();
  });
  await sleep(5000);
  const recovered = await p2.evaluate(() => ({
    path: location.pathname,
    rendered: !!document.querySelector('.wb-quick-select'),
    text: document.body.innerText.slice(0, 40),
  }));
  log('工作台分块首请求被中断后', `中断 ${aborted} 次 → ${JSON.stringify(recovered)}`);
  check('分块加载失败自动重试并成功渲染（弱网韧性）', aborted === 1 && recovered.rendered, recovered.text);
  await p2.close();

}

console.log(`\n${results.filter((r) => r.ok).length}/${results.length} passed`);
await browser.close();
process.exit(results.some((r) => !r.ok) ? 1 : 0);
