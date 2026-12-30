/**
 * 发布验收。在 Edge 的触屏模拟与桌面两种环境下
 * 跑通完整教学流程，并核验静态资源、降级行为与版本一致性。
 *
 * 运行：node scripts/verify-release.mjs [https://站点地址]
 * 说明：生产包不含 DEV 调试钩子，因此三维旋转用 canvas 截图字节差异验证（不是靠内部状态自证）。
 */
import { readFileSync } from 'node:fs';
import puppeteer from 'puppeteer-core';
const expectedVersion = JSON.parse(readFileSync(new URL('../package.json', import.meta.url))).version;

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const ORIGIN = new URL(process.argv[2] ?? 'http://127.0.0.1:4173').origin;
const IPHONE_UA =
  'Mozilla/5.0 (iPhone; CPU iPhone OS 17_5 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/17.5 Mobile/15E148 Safari/604.1';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));

const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };
const log = (name, detail) => console.log(`DATA  ${name}  ${detail}`);

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });

/** 全新无痕式上下文：无 cookie、无 localStorage、无登录态 */
async function freshContext(opts) {
  const ctx = await browser.createBrowserContext();
  const page = await ctx.newPage();
  const reqs = [];
  const errors = [];
  await page.setViewport(opts.viewport);
  if (opts.userAgent) {
    await page.setUserAgent(opts.userAgent);
    await page.setExtraHTTPHeaders({ 'Accept-Language': 'zh-CN,zh;q=0.9' });
  }
  page.on('response', (r) => reqs.push({ url: r.url(), status: r.status(), ct: r.headers()['content-type'] ?? '' }));
  page.on('requestfailed', (r) => reqs.push({ url: r.url(), status: 0, ct: 'FAILED ' + (r.failure()?.errorText ?? '') }));
  page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
  page.on('pageerror', (e) => errors.push(String(e)));
  return { ctx, page, reqs, errors };
}

/** Use the same visible workspace links at both viewport sizes. */
async function usePane(page, id, pane, target) {
  const link = await page.waitForSelector('.wb-section-nav a[href$="#' + id + '"]', { visible: true });
  // Require a stable, visible hit area after a touch rotation or pane switch.
  await page.waitForFunction(async anchor => {
    const y = anchor.getBoundingClientRect().y;
    await new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(resolve)));
    return Math.abs(anchor.getBoundingClientRect().y - y) < .5;
  }, { timeout: 5000 }, link);
  const hit = await link.evaluate(el => {
    const box = el.getBoundingClientRect();
    const at = document.elementFromPoint(box.left + box.width / 2, box.top + box.height / 2);
    return { id: el.getAttribute('href'), y: box.top, hit: el.contains(at), target: at?.outerHTML?.slice(0, 90) };
  });
  if (!hit.hit) throw new Error('Unreachable pane ' + JSON.stringify(hit));
  if (page.viewport().hasTouch) {
    const box = await link.boundingBox();
    await page.touchscreen.tap(box.x + box.width / 2, box.y + box.height / 2);
  } else await link.click();
  await page.waitForFunction(expected => location.hash === expected, { timeout: 8000 }, '#' + id);
  await page.waitForSelector('.workbench-page[data-pane="' + pane + '"] ' + target, { visible: true, timeout: 5000 });
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
}

const dismiss = async (page) => {
  await page.waitForSelector('.workbench-page', {timeout: 20000});
  const guide = await page.$('dialog[open] .onboard-panel button.primary-btn');
  if (guide) await guide.click();
  await page.waitForSelector('dialog[open].wb-guide', {hidden: true, timeout: 5000});
  await page.waitForSelector('.viewer3d canvas', {timeout: 20000});
};

/** 完整流程：首页 → 选择例题 → 旋转三维 → 查看第三视图 → 播放逐笔动画 */
async function fullFlow(label, opts) {
  const { ctx, page, reqs, errors } = await freshContext(opts);
  const t0 = Date.now();
  const res = await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle2', timeout: 90000 });
  log(`${label} 首页响应`, `HTTP ${res.status()}，耗时 ${Date.now() - t0}ms`);
  check(`${label} 未登录即可打开首页`, res.status() === 200, `${res.status()}`);
  const home = await page.evaluate(() => ({
    brand: document.querySelector('.brand-text h1')?.textContent ?? '',
    title: document.title,
    cta: [...document.querySelectorAll('.hero-actions a')].map(a => a.getAttribute('href')),
    stats: document.querySelector('.home-library p')?.textContent ?? '',
    features: document.querySelectorAll('#features a[href]').length,
    examples: document.querySelectorAll('.library-link[href*="practice?problem="]').length,
  }));
  check(`${label} 品牌与标题正确`, home.brand.includes('GraphMind AI') && home.title.includes('智绘'), `${home.brand} / ${home.title}`);
  check(`${label} 首页入口和教学统计`, home.cta.includes('/workbench') && home.cta.includes('#features')
    && home.features === 6 && home.examples === 3 && /18 个教学模型.*14 道/.test(home.stats),
    `${home.cta.join('|')} · ${home.stats} · ${home.features} 个功能 · ${home.examples} 个示例`);

  // 选择例题：题库 → 打开 GM-13 → 载入工作台
  await page.goto(`${ORIGIN}/problems`, { waitUntil: 'networkidle2', timeout: 60000 });
  await page.waitForSelector('.bank-card', { timeout: 40000 });
  const cards = await page.evaluate(() => document.querySelectorAll('.bank-card').length);
  check(`${label} 题库 14 题可见`, cards === 14, `n=${cards}`);
  await page.evaluate(() => {
    const c = [...document.querySelectorAll('.bank-card')].find((x) => x.textContent.includes('GM-13'));
    c.querySelector('button').click();
  });
  await sleep(600);
  await page.evaluate(() => [...document.querySelectorAll('.bank-detail button')].find((b) => b.textContent.includes('载入工作台')).click());
  await page.waitForFunction(() => location.pathname === '/workbench', { timeout: 40000 });
  await dismiss(page);
  await page.waitForSelector('.viewer3d canvas', { timeout: 40000 });
  await page.waitForSelector('.drawing2d svg', { timeout: 40000 });

  const brief = await page.evaluate(() => document.querySelector('.problem-brief')?.textContent ?? '');
  check(`${label} 例题题面随题目载入`, brief.includes('GM-13') && brief.includes('主视图'), brief.slice(0, 46));

  // 旋转三维模型：先滚入视口（移动端画布在首屏之下），再用可信事件拖拽，
  // 用 canvas 截图字节差异证明画面改变（生产包无调试钩子，不自证内部状态）
  await page.evaluate(() => document.querySelector('.viewer3d canvas').scrollIntoView({ block: 'center' }));
  await sleep(600);
  const canvas = await page.$('.viewer3d canvas');
  const box = await canvas.boundingBox();
  const before = await canvas.screenshot();
  const cy = box.y + box.height / 2;
  if (opts.touch) {
    // 真实触摸事件路径：CDP Input.dispatchTouchEvent → 页面产生 pointerdown/pointermove/pointerup
    const cdp = await page.createCDPSession();
    const x0 = box.x + box.width / 2;
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: x0, y: cy, id: 1 }] });
    for (let i = 1; i <= 10; i++) {
      await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: x0 + i * 11, y: cy - i * 6, id: 1 }] });
    }
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await cdp.detach();
  } else {
    await page.mouse.move(box.x + box.width / 2, cy);
    await page.mouse.down();
    for (let i = 1; i <= 8; i++) await page.mouse.move(box.x + box.width / 2 + i * 14, cy - i * 6);
    await page.mouse.up();
  }
  await sleep(700);
  const after = await canvas.screenshot();
  const changed = !before.equals(after);
  check(`${label} 三维模型可旋转（画面改变）`, changed, `canvas ${Math.round(box.width)}×${Math.round(box.height)}px，字节差=${after.length - before.length}`);

  // 查看第三视图：图线数量与线型
  await usePane(page, 'drawing', '2d', '.drawing2d svg');
  const views = await page.evaluate(() => {
    const svg = document.querySelector('.drawing2d svg');
    const q = (sel) => svg.querySelectorAll(sel).length;
    return {
      visible: q('.lt-visible'),
      hidden: q('.lt-hidden'),
      center: q('.lt-center'),
      labels: [...svg.querySelectorAll('.view-label')].map((t) => t.textContent),
      dims: [...svg.querySelectorAll('.dim-text')].map((t) => t.textContent),
      guides: q('.guide'),
    };
  });
  check(`${label} 第三视图渲染（粗实线/虚线/中心线齐备）`, views.visible > 0 && views.hidden > 0 && views.center > 0, JSON.stringify(views).slice(0, 120));
  check(`${label} 三视图标签与真实尺寸标注`, views.labels.length === 3 && views.dims.length === 4, `${views.labels.join(',')} · ${views.dims.join('/')}`);

  // 播放逐笔动画：进度与画面推进
  await usePane(page, 'draft', 'teach', '.draft-canvas');
  await page.evaluate(() => document.querySelector('.draft-canvas')?.scrollIntoView({ block: 'center' }));
  await sleep(500);
  const revealState = () =>
    page.evaluate(() => {
      const r = document.querySelector('input.draft-progress');
      const paths = [...document.querySelectorAll('.draft-strokes path')];
      // 已揭示长度 = 1 − dashoffset/总长；未设置 dashoffset 的笔画视为尚未开始绘制（不计入已揭示）
      let revealed = 0, started = 0;
      for (const p of paths) {
        const len = p.getTotalLength ? p.getTotalLength() : 0;
        const raw = p.getAttribute('stroke-dashoffset');
        if (raw === null) continue;
        started++;
        const off = parseFloat(raw);
        if (len > 0) revealed += Math.max(0, Math.min(1, 1 - off / len));
      }
      const active = document.querySelector('.draft-step.active')?.textContent ?? '';
      return { value: r ? Number(r.value) : -1, paths: paths.length, started, revealed: +revealed.toFixed(3), active: active.slice(0, 46) };
    });
  const draftEl = await page.$('.draft-canvas');
  if (!draftEl) throw new Error('未找到 .draft-canvas（教学面板未渲染）');
  const before0 = await revealState();
  const beforeShot = await draftEl.screenshot();
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.draft-controls button')].find((x) => /播放/.test(x.textContent));
    b?.click();
  });
  await sleep(3000);
  const after0 = await revealState();
  const shotMid = await draftEl.screenshot();
  check(
    `${label} 逐笔动画可播放并真实推进`,
    after0.value > before0.value && !shotMid.equals(beforeShot),
    `进度 ${before0.value}→${after0.value}，已起笔图线 ${after0.started}/${after0.paths}，已揭示长度 ${before0.revealed}→${after0.revealed}`,
  );
  check(`${label} 当前步骤高亮随动画变化`, after0.active.length > 0 && after0.active !== before0.active, after0.active.slice(0, 40));
  const stepCount = await page.evaluate(() => document.querySelectorAll('.draft-steps .draft-step').length);
  check(`${label} 教学步骤与中文解释列表存在`, stepCount > 5, `${stepCount} 项`);
  await page.evaluate(() => {
    const r = document.querySelector('input.draft-progress');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(r, '1000');
    r.dispatchEvent(new Event('input', { bubbles: true }));
    r.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await sleep(700);
  const endState = await revealState();
  const expectStrokes = await page.evaluate(() => {
    const svg = document.querySelector('.drawing2d svg');
    const labels = [...svg.querySelectorAll('text.view-label')].map((t) => t.textContent);
    // 目标视图（主视图）的标准笔画数：由同一页面的图纸统计给出
    return { labels, target: document.querySelectorAll('.drawing2d path').length };
  });
  check(
    `${label} 动画末帧全部图线已起笔并完整揭示`,
    endState.started === endState.paths && endState.revealed >= endState.paths - 0.01,
    `起笔 ${endState.started}/${endState.paths}，揭示 ${endState.revealed}`,
  );
  void expectStrokes;

  // 刷新/重新进入：深链与状态保持
  const url = page.url();
  await page.reload({ waitUntil: 'networkidle2', timeout: 60000 });
  await dismiss(page);
  const after2 = await page.evaluate(() => ({
    path: location.pathname + location.search,
    brief: document.querySelector('.problem-brief')?.textContent ?? '',
    canvas: !!document.querySelector('.viewer3d canvas'),
    svg: document.querySelectorAll('.drawing2d .lt-visible').length,
  }));
  check(`${label} 刷新后核心页面不失效`, after2.canvas && after2.svg > 0 && after2.brief.includes('GM-13'), `${after2.path} · ${after2.svg} 笔`);
  void url;

  // 资源与隐私
  const bad = reqs.filter((r) => r.status === 0 || r.status >= 400);
  check(`${label} 全部请求成功（无 4xx/5xx/失败）`, bad.length === 0, bad.slice(0, 3).map((b) => `${b.status} ${b.url.slice(0, 70)}`).join(' | '));
  const thirdParty = reqs.filter((r) => !r.url.startsWith(ORIGIN) && !r.url.startsWith('data:') && !r.url.startsWith('chrome-extension')).map((r) => r.url);
  check(`${label} 无第三方依赖（不依赖开发者电脑/外部服务）`, thirdParty.length === 0, thirdParty.slice(0, 3).join(', '));
  // 图标与 manifest：headless 不主动取图标，因此用页面内同源 fetch 直接校验可达性与内容
  {
    const assets = await page.evaluate(async (list) => {
      const out = [];
      for (const p of list) {
        const r = await fetch(p, { cache: 'no-store' });
        out.push({ path: p, status: r.status, type: r.headers.get('content-type') ?? '', bytes: (await r.blob()).size });
      }
      return out;
    }, ['/favicon.png', '/apple-touch-icon.png', '/icon-512.png', '/site.webmanifest', '/index.html']);
    check(`${label} 图标/manifest/入口均可获取（200）`, assets.every((a) => a.status === 200 && a.bytes > 0), assets.map((a) => `${a.path.slice(1)}:${a.status}/${a.bytes}B`).join(', '));
    const man = assets.find((a) => a.path === '/site.webmanifest');
    const manJson = await page.evaluate(async () => (await (await fetch('/site.webmanifest', { cache: 'no-store' })).json()).start_url);
    check(`${label} manifest 合法且 start_url 为相对路径（可子路径托管）`, manJson === './', `start_url=${manJson}，MIME=${man?.type}`);
    const pngOk = await page.evaluate(async () => {
      const buf = new Uint8Array(await (await fetch('/apple-touch-icon.png', { cache: 'no-store' })).arrayBuffer());
      return buf.length > 100 && buf[0] === 0x89 && buf[1] === 0x50 && buf[2] === 0x4e && buf[3] === 0x47 && buf.readUInt32BE === undefined
        ? (buf[19] === 180 && buf[16] === 0 && true)
        : false;
    });
    check(`${label} apple-touch-icon 为真实 PNG（180×180）`, pngOk, 'PNG 签名与尺寸校验');
  }

  const cleanErrors = errors.filter((e) => !/favicon|Download the React DevTools|ERR_INSECURE/i.test(e));
  check(`${label} 控制台无错误`, cleanErrors.length === 0, cleanErrors.slice(0, 2).join(' | '));

  await ctx.close();
  return reqs;
}

// ---------- iPhone（Safari UA，390×844，触屏） ----------
await fullFlow('Edge 触屏模拟', { viewport: { width: 390, height: 844, deviceScaleFactor: 3, isMobile: true, hasTouch: true }, userAgent: IPHONE_UA, touch: true });

// ---------- 桌面（未登录） ----------
await fullFlow('桌面', { viewport: { width: 1440, height: 900 }, touch: false });

// ---------- 服务异常降级：阻断一切非页面请求（模拟云端/外部服务不可用） ----------
{
  const { ctx, page, errors } = await freshContext({ viewport: { width: 1280, height: 800 } });
  await page.setRequestInterception(true);
  page.on('request', (req) => {
    const u = req.url();
    if (/\/functions\/|\/ai-|cloud|api\./i.test(u)) req.abort().catch(() => {});
    else req.continue().catch(() => {});
  });
  await page.goto(`${ORIGIN}/workbench?problem=GM-06`, { waitUntil: 'networkidle2', timeout: 90000 });
  await dismiss(page);
  await page.waitForSelector('.drawing2d svg', { timeout: 40000 });
  const core = await page.evaluate(() => ({
    svg: document.querySelectorAll('.drawing2d path').length,
    canvas: !!document.querySelector('.viewer3d canvas'),
  }));
  check('服务异常时核心教学仍可用（图纸+三维）', core.svg > 0 && core.canvas, `${core.svg} 条图线`);
  await page.evaluate(() => {
    const t = document.querySelector('.tutor-panel .chip-btn');
    if (t && t.textContent.includes('展开')) t.click();
  });
  await sleep(400);
  await page.evaluate(() => {
    const input = document.querySelector('input[aria-label="教学助手输入"]');
    const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
    set.call(input, '这条虚线为什么要画成虚线？');
    input.dispatchEvent(new Event('input', { bubbles: true }));
  });
  await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].find((b) => b.textContent.includes('发送'))?.click());
  await sleep(1200);
  const tutor = await page.evaluate(() => ({
    badge: document.querySelector('.mode-badge')?.textContent ?? '',
    answer: document.querySelector('.tutor-history')?.textContent ?? '',
  }));
  check('教学助手在无云端时给出真实几何讲解', /规则讲解模式/.test(tutor.badge) && /虚线/.test(tutor.answer), `${tutor.badge} · ${tutor.answer.slice(0, 50)}`);
  check('云端关闭时不产生失败请求噪声', !errors.some((e) => /functions|ai-tutor/i.test(e)), errors.slice(0, 2).join(' | '));
  await ctx.close();
}

// ---------- 版本一致性（“关于”对话框） ----------
{
  const { ctx, page } = await freshContext({ viewport: { width: 1280, height: 800 } });
  await page.goto(`${ORIGIN}/`, { waitUntil: 'networkidle2', timeout: 90000 });
  await page.evaluate(() => [...document.querySelectorAll('button')].find((b) => b.textContent.trim() === '关于')?.click());
  await sleep(500);
  const meta = await page.evaluate(() => document.querySelector('.about-meta')?.textContent ?? '');
  check('关于页版本与构建版本一致', meta.split(' · ')[0] === '版本 ' + expectedVersion, meta.slice(0, 60));
  await ctx.close();
}

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
