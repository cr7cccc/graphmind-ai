/**
 * 阶段13 复审修复的浏览器验收（学习闭环 / 讲解真实性 / 导出规范 / 记录数据同源）。
 * 运行：node scripts/verify15.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const BASE = 'http://127.0.0.1:5173';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED|favicon/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.setViewport({ width: 1440, height: 900 });

const dismissOnboard = async () => {
  await page.evaluate(() => {
    const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习');
    if (b) b.click();
  });
  await sleep(400);
};

/** 清掉本机记录，避免上一次运行留下的数据让断言变成“历史正确” */
await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
await page.evaluate(() => localStorage.clear());

// ---------- 1) 首页案例卡直达该题练习 ----------
await page.goto(`${BASE}/`, { waitUntil: 'networkidle0' });
await sleep(700);
const caseHref = await page.evaluate(() => document.querySelector('.library-link')?.getAttribute('href') ?? '');
check('首页案例卡带题号直达练习', /^\/practice\?problem=GM-\d\d$/.test(caseHref), caseHref);
await page.evaluate(() => document.querySelector('.library-link').click());
// 练习页为懒加载分块 + 实时几何构建，等待控件出现而不是固定 sleep（避免偶发误判）
await page.waitForFunction(() => !!document.querySelector('select[aria-label="练习题"]'), { timeout: 25000 }).catch(() => {});
await sleep(300);
const pracHead = await page.evaluate(() => ({
  url: location.pathname + location.search,
  sel: document.querySelector('select[aria-label="练习题"]')?.value ?? '',
  title: document.querySelector('.panel-title')?.textContent ?? '',
}));
check('练习页按 URL 选中的题目与案例卡一致', pracHead.url.includes('/practice') && pracHead.sel === caseHref.split('=')[1], JSON.stringify(pracHead));

// ---------- 2) 题库 → 工作台：题面/参数/目标视图同源载入 ----------
await page.goto(`${BASE}/problems`, { waitUntil: 'networkidle0' });
await sleep(800);
await page.evaluate(() => {
  const card = [...document.querySelectorAll('.bank-card')].find((c) => c.textContent.includes('GM-06'));
  card.querySelector('button').click();
});
await sleep(600);
await page.evaluate(() => [...document.querySelectorAll('.bank-detail button')].find((b) => b.textContent.includes('载入工作台')).click());
await page.waitForFunction(() => location.pathname === '/workbench', { timeout: 20000 });
await dismissOnboard();
await sleep(900);
const wb = await page.evaluate(() => ({
  url: location.pathname + location.search,
  brief: document.querySelector('.problem-brief')?.textContent ?? '',
  activeModel: document.querySelector('.model-card.active')?.textContent ?? '',
  target: document.querySelector('select[aria-label="目标视图"]')?.value ?? '',
}));
check('工作台题面来自同一题库（含编号与目标视图）', wb.brief.includes('GM-06') && wb.brief.includes('左视图'), wb.brief.slice(0, 60));
check('载入题目时模型同步', wb.activeModel.includes('带方孔底板'), wb.activeModel.slice(0, 24));
check('目标视图按题目设定（45°与宽度讲解才正确）', wb.target === 'left', wb.target);

// ---------- 3) 讲解内容含真实几何量与线面分析 ----------
const steps = await page.evaluate(() => {
  const d = window.__GM_DRAFT__;
  if (!d) return null;
  return d.plan.steps.map((s) => ({ phase: s.phase, type: s.lineType, text: s.explanation }));
});
check('逐笔计划可读取', Array.isArray(steps) && steps.length > 4, steps ? `${steps.length} 步` : 'null');
const hidden = (steps ?? []).filter((s) => s.type === 'hidden');
check(
  '虚线步骤讲解给出具体深度（非通用套话）',
  hidden.length > 0 && hidden.every((s) => /观察方向 .*?深处/.test(s.text) && /mm/.test(s.text)),
  hidden[0]?.text.slice(0, 90) ?? '无虚线步骤',
);
const acc = (steps ?? []).filter((s) => /积聚|反映实长/.test(s.text));
check('至少若干步骤讲面积聚性/实形性（线面分析）', acc.length >= 2, `${acc.length} 步`);

// 主视图目标不应出现 45° 转向步骤（求主视图不需要宽度转向）
await page.evaluate(() => {
  const sel = document.querySelector('select[aria-label="目标视图"]');
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'front');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(1400);
const frontSteps = await page.evaluate(() => window.__GM_DRAFT__.plan.steps.map((s) => s.phase));
check('求主视图时不画 45° 转向线（讲解与图面一致）', !frontSteps.includes('miter'), frontSteps.join('>'));

// ---------- 4) 导出 SVG：箭头与文字层级不再被覆盖 ----------
const exported = await page.evaluate(async () => {
  const btn = [...document.querySelectorAll('.drawing-head button, .card-head button, button')].find((b) => /导出 SVG|导出/.test(b.textContent));
  if (!btn) return { err: '未找到导出按钮' };
  let captured = null;
  const orig = URL.createObjectURL;
  window.URL.createObjectURL = (blob) => {
    captured = blob.text().then((t) => t);
    return orig.call(URL, blob);
  };
  const click = btn.click();
  await new Promise((r) => setTimeout(r, 400));
  window.URL.createObjectURL = orig;
  if (!captured) return { err: '未捕获下载' };
  const svg = await captured;
  const arrow = (svg.match(/class="dim-arrow"[^/]*/g) ?? [])[0] ?? '';
  const exportedDrawing = new DOMParser().parseFromString(svg, 'image/svg+xml');
  const labelSize = exportedDrawing.querySelector('.view-label')?.getAttribute('font-size');
  const dimensionSize = exportedDrawing.querySelector('.dim-text')?.getAttribute('font-size');
  return {
    ok: true,
    arrows: (svg.match(/dim-arrow/g) ?? []).length,
    arrowFilled: /dim-arrow[^>]*fill="#3c4a60"|fill="#3c4a60"[^>]*dim-arrow/.test(svg) || !/class="dim-arrow"[^>]*fill="none"/.test(arrow),
    hasArrowFillNone: /class="dim-arrow"[^>]*fill="none"/.test(svg),
    labelSize,
    dimensionSize,
    len: svg.length,
  };
});
check('导出 SVG 保留实心箭头填充（复审修复）', exported.ok && exported.arrows >= 8 && !exported.hasArrowFillNone, JSON.stringify(exported).slice(0, 160));
check('导出 SVG 视图标题字号大于尺寸数字（层级未被抹平）', exported.ok && Number(exported.labelSize) > Number(exported.dimensionSize), `label=${exported.labelSize}`);

// ---------- 5) 自测答错 → 教学助手使用真实错因 ----------
await page.goto(`${BASE}/problems`, { waitUntil: 'networkidle0' });
await sleep(800);
let fb = '';
for (let k = 0; k < 4 && !fb.includes('✗'); k++) {
  await page.evaluate(() => {
    const card = [...document.querySelectorAll('.bank-card')].find((c) => c.textContent.includes('GM-06'));
    card.querySelector('button').click();
  });
  await sleep(500);
  const idx = await page.evaluate((kk) => {
    const opts = [...document.querySelectorAll('.quiz-opt')];
    if (!opts.length) return -1;
    opts[Math.min(kk, opts.length - 1)].click();
    return Math.min(kk, opts.length - 1);
  }, k);
  await sleep(700);
  fb = await page.evaluate(() => document.querySelector('.quiz-feedback')?.textContent ?? '');
  if (idx < 0) break;
}
check('题库自测答错给出反馈', fb.includes('✗'), fb.slice(0, 30));
const missStored = await page.evaluate(() => JSON.parse(localStorage.getItem('gm-quiz-misses') ?? '[]'));
check('错因写入本机记录（供助手与记录页使用）', Array.isArray(missStored) && missStored.length > 0 && missStored[0].problemId === 'GM-06', JSON.stringify(missStored).slice(0, 120));

await page.goto(`${BASE}/workbench?problem=GM-06`, { waitUntil: 'networkidle0' });
await dismissOnboard();
await sleep(900);
await page.evaluate(() => {
  const t = document.querySelector('.tutor-panel .chip-btn');
  if (t && t.textContent.includes('展开')) t.click();
});
await sleep(400);
await page.evaluate(() => {
  const input = document.querySelector('input[aria-label="教学助手输入"]') ?? document.querySelector('.tutor-input input');
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(input, '我错在哪里？');
  input.dispatchEvent(new Event('input', { bubbles: true }));
});
await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].find((b) => b.textContent.includes('发送'))?.click());
await sleep(1500);
const answer = await page.evaluate(() => document.querySelector('.tutor-history')?.textContent ?? '');
check(
  '教学助手“错误分析”使用真实错因数据',
  /你此前的错误选项涉及/.test(answer),
  answer.slice(0, 90),
);

// ---------- 6) 学习记录与练习数据同源（真实作画一次） ----------
await page.goto(`${BASE}/practice?problem=GM-06`, { waitUntil: 'networkidle0' });
await sleep(1200);
// Use the SVG transform so that margins and letterboxing do not displace the stroke.
const [p1, p2] = await page.evaluate(() => {
  const svg = document.querySelector('.practice-canvas');
  svg.scrollIntoView({block: 'center', behavior: 'instant'});
  const transform = svg.getScreenCTM();
  return [5, 55].map(mm => {
    const { x, y } = new DOMPoint(mm, 5).matrixTransform(transform);
    if (!svg.contains(document.elementFromPoint(x, y))) throw new Error('Pointer missed the active drawing area');
    return { x, y };
  });
});
// 用真实指针事件画一条水平粗实线（画布自带网格/端点吸附）
await page.mouse.move(p1.x, p1.y);
await page.mouse.down();
await page.mouse.move(p1.x + 20, p1.y, { steps: 4 });
await page.mouse.move(p2.x, p2.y, { steps: 10 });
await page.mouse.up();
await sleep(400);
const drawnSegs = await page.$$eval('.practice-canvas line[stroke="#101418"]', lines =>
  lines.map(l => [l.x1, l.y1, l.x2, l.y2].map(coord => coord.baseVal.value)));
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent.includes('提交判题')).click());
await page.locator('.practice-evaluation summary').click();
const judgeText = await page.evaluate(() => {
  const t = [...document.querySelectorAll('.panel-title')].map((x) => x.textContent).find((x) => /评分 \d+ \/ 100/.test(x)) ?? '';
  const basis = document.querySelector('.practice-evaluation details[open] .bank-solution')?.innerText ?? '';
  return t + ' || ' + basis.replace(/\s+/g, ' ');
});
check('真实作画提交后得到判题反馈与公开依据', /评分 \d+ \/ 100/.test(judgeText) && /覆盖比例/.test(judgeText) && /容差/.test(judgeText), judgeText.slice(0, 110));
check('画布确实产生图线且两端毫米坐标无偏移', JSON.stringify(drawnSegs) === '[[5,5,55,5]]', JSON.stringify(drawnSegs));

await page.goto(`${BASE}/records`, { waitUntil: 'networkidle0' });
await sleep(900);
const rec = await page.evaluate(() => {
  const cards = [...document.querySelectorAll('.records-card')];
  const draw = cards.find((c) => c.textContent.includes('绘图练习'));
  const bank = cards.find((c) => c.textContent.includes('题库进度'));
  return {
    hasDraw: !!draw,
    drawText: draw?.textContent.replace(/\s+/g, ' ').slice(0, 90) ?? '',
    hasBank: !!bank,
    bankText: bank?.textContent.replace(/\s+/g, ' ').slice(0, 90) ?? '',
    links: [...(draw?.querySelectorAll('a') ?? [])].map((a) => a.getAttribute('href')),
  };
});
check('学习记录出现真实“绘图练习”记录（与练习页同一存储）', rec.hasDraw && /1 次提交/.test(rec.drawText), rec.drawText);
check('记录条目可回练习/工作台（闭环）', rec.links.some((h) => /^\/practice\?problem=GM-/.test(h ?? '')) && rec.links.some((h) => /^\/workbench\?problem=GM-/.test(h ?? '')), rec.links.join(','));
check('学习记录含题库进度真实计数', rec.hasBank && /已看 \d+\/\d+ 题/.test(rec.bankText), rec.bankText);

check('控制台无错误', errors.length === 0, errors.slice(0, 3).join(' | '));

const passed = results.filter((r) => r.ok).length;
console.log(`\n${passed}/${results.length} passed`);
await browser.close();
process.exit(passed === results.length ? 0 : 1);
