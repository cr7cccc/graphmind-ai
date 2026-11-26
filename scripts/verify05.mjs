/**
 * 阶段05 浏览器实测：三视图投影系统（真实 headless Edge + SwiftShader）。
 * 运行：node scripts/verify05.mjs （需先 npm run dev，端口 5173）
 * 覆盖：尺寸标注渲染与开关、SVG 导出含标注/非缩放描边、投影连线与45°辅助线、
 *       3D-2D 联动高亮、模型切换投影同步、虚实线 GB 线型、控制台无错误。
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const URL = 'http://127.0.0.1:5173/workbench';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'],
  defaultViewport: { width: 1440, height: 900 },
});
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForFunction(() => !!window.__GM_DRAW__ && !!window.__GM_VIEWER__, { timeout: 30000 });

const select = (name) =>
  page.evaluate((n) => {
    const b = [...document.querySelectorAll('.model-card')].find((x) => x.textContent.includes(n));
    if (b) b.click();
    return !!b;
  }, name);

await select('双阶梯体·单元');
await sleep(800);

// 1 尺寸标注渲染（真实数值 60/60/40/40）
let dims = await page.evaluate(() => [...document.querySelectorAll('.dims .dim-text')].map((t) => t.textContent));
check('尺寸标注渲染且数值=真实几何', JSON.stringify(dims) === JSON.stringify(['60', '60', '40', '40']), dims.join(','));
const dimLines = await page.evaluate(() => document.querySelectorAll('.dims .dim-line').length);
const dimArrows = await page.evaluate(() => document.querySelectorAll('.dims .dim-arrow').length);
check('尺寸线+箭头齐全', dimLines === 4 && dimArrows === 8, `lines=${dimLines} arrows=${dimArrows}`);

// 2 标注开关
await page.evaluate(() => [...document.querySelectorAll('.drawing-card .chip-btn')].find((b) => b.textContent === '标注').click());
await sleep(400);
const offCount = await page.evaluate(() => document.querySelectorAll('.dims').length);
await page.evaluate(() => [...document.querySelectorAll('.drawing-card .chip-btn')].find((b) => b.textContent === '标注').click());
await sleep(400);
const onCount = await page.evaluate(() => document.querySelectorAll('.dims').length);
check('标注开关即时生效', offCount === 0 && onCount === 1);

// 3 投影连线 + 45° 辅助线
const guides = await page.evaluate(() => ({
  align: document.querySelectorAll('.guides .guide:not(.miter)').length,
  miter: document.querySelectorAll('.guides .miter').length,
}));
check('投影连线与45°辅助线', guides.align >= 8 && guides.miter === 1, JSON.stringify(guides));

// 4 GB 线型：粗实线/虚线/点画线 dash 特征
const lineTypes = await page.evaluate(() => {
  const ps = [...document.querySelectorAll('.strokes path')];
  return {
    visible: ps.filter((p) => p.classList.contains('lt-visible')).length,
    hidden: ps.filter((p) => p.classList.contains('lt-hidden')).length,
    hiddenDash: ps.filter((p) => p.classList.contains('lt-hidden')).every((p) => (p.getAttribute('stroke-dasharray') || '').length > 0),
    centerDash: ps.filter((p) => p.classList.contains('lt-center')).every((p) => (p.getAttribute('stroke-dasharray') || '').length > 0),
    nonScaling: ps.every((p) => p.getAttribute('vector-effect') === 'non-scaling-stroke'),
  };
});
check('GB 线型（虚线/点画线 dash）', lineTypes.hiddenDash && lineTypes.centerDash, JSON.stringify(lineTypes));
check('清晰缩放（non-scaling-stroke）', lineTypes.nonScaling);
check('双阶梯左视图恰2条虚线', lineTypes.hidden === 2, `hidden=${lineTypes.hidden}`);

// 5 SVG 导出含标注与线型
const svg = await page.evaluate(() => window.__GM_DRAW__.exportSVG());
check('SVG 导出含尺寸标注', svg.includes('dim-text') && svg.includes('60'));
check('SVG 导出含 GB 线型内联', svg.includes('stroke-dasharray') && svg.includes('xmlns="http://www.w3.org/2000/svg"'));
check('SVG 导出无动画状态残留', !svg.includes('clip-path') && !svg.includes('class="pen"'));

// 6 3D-2D 联动：点击二维笔画 → 三维高亮线出现
await page.evaluate(() => {
  const p = document.querySelector('.strokes path.lt-visible');
  p.dispatchEvent(new MouseEvent('click', { bubbles: true }));
});
await sleep(400);
const linked = await page.evaluate(() => !!window.__GM_VIEWER__.highlightLine || !!window.__GM_VIEWER__.highlightDot);
check('单击二维笔画→三维棱边联动高亮', linked);

// 7 模型切换投影同步（开槽体 U 形 + 1 虚线）
await select('开槽体·单元');
await sleep(800);
const slot = await page.evaluate(() => ({
  hidden: document.querySelectorAll('.strokes path.lt-hidden').length,
  dims: [...document.querySelectorAll('.dims .dim-text')].map((t) => t.textContent),
}));
check('切换开槽体：1条虚线+标注同步', slot.hidden === 1 && slot.dims[0] === '60', JSON.stringify(slot));

// 8 参数变化投影同步（缺口加宽）
await select('矩形缺口体·单元');
await sleep(700);
const before = await page.evaluate(() => [...document.querySelectorAll('.strokes path')].map(p => p.getAttribute('d')).join('|'));
await page.evaluate(() => {
  const slider = [...document.querySelectorAll('.param-row input[type=range]')].find((i) => i.closest('.param-row').textContent.includes('缺口宽'));
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(slider, '30');
  slider.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(800);
const after = await page.evaluate(() => [...document.querySelectorAll('.strokes path')].map(p => p.getAttribute('d')).join('|'));
check('参数变化→投影同步（缺口加宽改变轮廓）', after !== before);

// 9 控制台
check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);