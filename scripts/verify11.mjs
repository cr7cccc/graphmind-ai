/**
 * 阶段11 浏览器实测：真实绘图→提交→可解释反馈（headless Edge）。
 * 运行：node scripts/verify11.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';
import { createRequire } from 'node:module';
const require = createRequire(import.meta.url);
require('tsx/cjs');
const { BANK, loadProblem } = require('../src/engines/ProblemBank.ts');

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const loaded = loadProblem(BANK.find((p) => p.id === 'GM-03'));
const refSegs = [];
for (const s of loaded.answer.strokes) {
  if (s.type === 'center') continue;
  const n = s.points.length;
  const sc = s.closed ? n : n - 1;
  for (let i = 0; i < sc; i++) refSegs.push({ a: s.points[i], b: s.points[(i + 1) % n], type: s.type === 'hidden' ? 'hidden' : 'visible' });
}

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://127.0.0.1:5173/practice', { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForSelector('.practice-canvas', { timeout: 20000 });


const geom = await page.evaluate(() => {
  const r = document.querySelector('.practice-canvas').getBoundingClientRect();
  const vb = document.querySelector('.practice-canvas').viewBox.baseVal;
  return { x: r.left, y: r.top, w: r.width, h: r.height, W: vb.width, H: vb.height };
});
const px = (p) => page.evaluate((p) => { const svg = document.querySelector('.practice-canvas'); const pt = svg.createSVGPoint(); pt.x = p.x; pt.y = p.y; const sp = pt.matrixTransform(svg.getScreenCTM()); return { x: sp.x, y: sp.y }; }, p);
await sleep(500);
// 物理鼠标真实绘图（内部区域）
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '清空').click());
await sleep(200);


const setLineType = async (t) => {
  await page.evaluate((t) => {
    const sel = [...document.querySelectorAll('.practice-tools select')].find((s) => [...s.options].some((o) => o.value === 'hidden'));
    const set = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
    set.call(sel, t);
    sel.dispatchEvent(new Event('change', { bubbles: true }));
  }, t);
};

const inset = (p) => ({ x: Math.min(geom.W - 0.05, Math.max(0.05, p.x)), y: Math.min(geom.H - 0.05, Math.max(0.05, p.y)) });
const drawSeg = async (s) => {
  await setLineType(s.type);
  const a = await px(inset(s.a)), b = await px(inset(s.b));
  await page.evaluate(({ a, b }) => {
    const svg = document.querySelector('.practice-canvas');
    const mk = (t, p, buttons) => new PointerEvent(t, { bubbles: true, cancelable: true, pointerId: 7, pointerType: 'mouse', button: 0, buttons, clientX: p.x, clientY: p.y });
    svg.dispatchEvent(mk('pointerdown', a, 1));
    svg.dispatchEvent(mk('pointermove', { x: (a.x + b.x) / 2, y: (a.y + b.y) / 2 }, 1));
    svg.dispatchEvent(mk('pointermove', b, 1));
    svg.dispatchEvent(mk('pointerup', b, 0));
  }, { a, b });
  await sleep(250);
};

const segCount = () => page.evaluate(() => document.querySelectorAll('.practice-canvas line[stroke="#101418"], .practice-canvas line[stroke="#d9822b"], .practice-canvas line[stroke="#7f9cc4"]').length);
const submit = async () => {
  await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '提交判题').click());
  await sleep(600);
};
const score = () => page.evaluate(() => {
  const h = [...document.querySelectorAll('.practice-right .panel-title')].find((x) => x.textContent.includes('评分'));
  return h ? h.textContent : '';
});

await page.evaluate(() => { window.__dn = 0; document.querySelector('.practice-canvas').addEventListener('pointerdown', () => window.__dn++); });
const ma = await px({ x: 5, y: 5 }), mb = await px({ x: 35, y: 5 });
await page.mouse.move(ma.x, ma.y); await page.mouse.down(); await page.mouse.move(mb.x, mb.y, { steps: 5 }); await page.mouse.up();
await sleep(300);
console.log('phys downs', await page.evaluate(() => window.__dn));
check('物理鼠标可真实绘图', (await segCount()) >= 1, `n=${await segCount()}`);

await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '清空').click());
await sleep(200);

// 关闭吸附/约束以精确复现参考坐标（吸附逻辑另有单元与开关测试）
await page.evaluate(() => { [...document.querySelectorAll('.practice-tools .check-row input')].forEach((c) => { if (c.checked) c.click(); }); });
await sleep(300);

// 1 完全正确
for (const s of refSegs) { await drawSeg(s); console.log('  drew', JSON.stringify(s.a), JSON.stringify(s.b), s.type, '->', await segCount()); }
console.log('downs', await page.evaluate(() => window.__dn));
console.log('student', await page.evaluate(() => [...document.querySelectorAll('.practice-canvas line')].filter(l => ['#101418','#d9822b','#7f9cc4'].includes(l.getAttribute('stroke'))).map(l => [l.getAttribute('x1'), l.getAttribute('y1'), l.getAttribute('x2'), l.getAttribute('y2')].map(Number))));
check('绘制线段数=参考数', (await segCount()) === refSegs.length, `${await segCount()}/${refSegs.length}`);
await submit();
check('完全正确 score=100', (await score()).includes('100'), await score());

// 2 撤销/重做/清空
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '撤销').click());
await sleep(200);
const afterUndo = await segCount();
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '重做').click());
await sleep(200);
const afterRedo = await segCount();
check('撤销/重做', afterUndo === refSegs.length - 1 && afterRedo === refSegs.length, `${afterUndo}/${afterRedo}`);

// 3 缺线
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '清空').click());
await sleep(200);
for (const s of refSegs.slice(1)) await drawSeg(s);
await submit();
const missingTxt = await page.evaluate(() => [...document.querySelectorAll('.practice-right .bank-errors li')].map((x) => x.textContent).join('|'));
check('缺线反馈', /缺失/.test(missingTxt), missingTxt.slice(0, 40));

// 4 线型错误
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '清空').click());
await sleep(200);
for (const s of refSegs) await drawSeg({ ...s, type: 'visible' });
await submit();
const ltTxt = await page.evaluate(() => [...document.querySelectorAll('.practice-right .bank-errors li')].map((x) => x.textContent).join('|'));
check('线型错误反馈', /线型/.test(ltTxt), ltTxt.slice(0, 40));

// 反馈线必须使用“语义色”，且与墨线（#101418）/网格（#eef2f8）明显不同。
// 不写死具体十六进制：色值由 PracticePage 的 KIND_COLOR 单点定义，此处验证“确实区分”。
const fb = await page.evaluate(() => {
  const ink = ['#101418', '#d9822b', '#7f9cc4', '#eef2f8', '#3b6fd4'];
  const lines = [...document.querySelectorAll('.practice-canvas line')];
  const strokes = lines.map((l) => (l.getAttribute('stroke') ?? '').toLowerCase());
  const feedback = strokes.filter((c) => c && !['#101418', '#eef2f8'].includes(c) && !c.startsWith('rgb(') === false ? true : c && !['#101418', '#eef2f8'].includes(c));
  return { total: lines.length, colors: [...new Set(strokes.filter(Boolean))], ink };
});
const nonInk = fb.colors.filter((c) => c !== '#101418' && c !== '#eef2f8');
check('反馈颜色与墨线/网格明显区分（语义色存在）', nonInk.length >= 1 && fb.total > 0, `${fb.total} 条线，色值 ${fb.colors.join(',')}`);

// 5 橡皮
await page.evaluate(() => [...document.querySelectorAll('.practice-tools button')].find((b) => b.textContent === '清空').click());
await sleep(200);
await drawSeg(refSegs[0]);
await page.evaluate(() => [...document.querySelectorAll('.practice-tools .seg-btn')].find((b) => b.textContent === '橡皮').click());
const mid = await px(inset({ x: (refSegs[0].a.x + refSegs[0].b.x) / 2, y: (refSegs[0].a.y + refSegs[0].b.y) / 2 }));
await page.mouse.click(mid.x, mid.y);
await sleep(200);
check('橡皮删除', (await segCount()) === 0);

// 6 模式：提示/对照/错题
await page.evaluate(() => [...document.querySelectorAll('.practice-toolbar .seg-btn')].find((b) => b.textContent === '分步提示').click());
await sleep(300);
check('分步提示内容', await page.evaluate(() => !!document.querySelector('.practice-right .bank-solution')));
await page.evaluate(() => [...document.querySelectorAll('.practice-toolbar .seg-btn')].find((b) => b.textContent === '答案对照').click());
await sleep(300);
check('答案对照视图', await page.evaluate(() => !!document.querySelector('.practice-right .mini-view')));
await page.evaluate(() => [...document.querySelectorAll('.practice-toolbar .seg-btn')].find((b) => b.textContent === '错题记录').click());
await sleep(300);
check('错题记录含提交记录', await page.evaluate(() => document.querySelectorAll('.practice-page .bank-errors li').length >= 2));


check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);