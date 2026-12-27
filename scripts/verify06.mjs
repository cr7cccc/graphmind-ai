/**
 * 阶段06 浏览器实测：求解工作台完整交互流程（真实 headless Edge）。
 * 运行：node scripts/verify06.mjs （需先 npm run dev，端口 5173）
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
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
await page.goto(new URL('/solver', process.argv[2] ?? 'http://127.0.0.1:5173').href, { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForSelector('.solver-controls', { timeout: 20000 });


/** 等待求解结束：按钮不再显示“求解中”，且结果横幅已出现（Worker 异步，不再依赖固定 sleep） */
const waitSolved = async (timeout = 25000) => {
  await page.waitForFunction(
    () => {
      const btn = [...document.querySelectorAll('.solver-controls button')].find((b) => /求解/.test(b.textContent));
      const busy = btn && /求解中/.test(btn.textContent);
      const done = !!document.querySelector('.solve-banner') || !!document.querySelector('.empty-state');
      return !busy && done;
    },
    { timeout, polling: 200 },
  ).catch(() => {});
  await sleep(150);
};

const clickSolve = () => page.evaluate(() => [...document.querySelectorAll('.solver-controls button')].find((b) => b.textContent.includes('求解')).click());
const banner = () => page.evaluate(() => document.querySelector('.solve-banner')?.textContent ?? '');
const cards = () => page.evaluate(() => [...document.querySelectorAll('.candidate-card')].map((c) => c.querySelector('header b').textContent));

// 1 默认：主+俯 cell-notch → 唯一
await clickSolve();
await waitSolved();
let b = await banner();
check('主+俯→左 唯一验证候选', b.includes('唯一验证候选') && b.includes('矩形缺口体'), b.slice(0, 60));
let cs = await cards();
check('候选卡片含缺失视图 SVG', cs.length === 1 && (await page.evaluate(() => !!document.querySelector('.candidate-card .mini-view'))));
check('穷尽声明', b.includes('已穷尽'));

// 2 组合切换：主+左 + 来源圆柱 → 多解
await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.solver-controls select')];
  const combo = sel[0];
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(combo, 'front-left');
  combo.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(300);
await page.evaluate(() => {
  const sel = [...document.querySelectorAll('.solver-controls select')][1];
  const setter = Object.getOwnPropertyDescriptor(HTMLSelectElement.prototype, 'value').set;
  setter.call(sel, 'cylinder');
  sel.dispatchEvent(new Event('change', { bubbles: true }));
});
await sleep(300);
await clickSolve();
await waitSolved();
b = await banner();
cs = await cards();
check('主+左 圆柱 → 多解显式列出', b.includes('多解') && cs.length >= 2, cs.join(','));
check('多解提示补充约束', b.includes('补充') || (await page.evaluate(() => document.body.textContent.includes('缩小范围'))));

// 3 特征约束缩小：禁止曲面 → 唯一
await page.evaluate(() => {
  const cb = [...document.querySelectorAll('.check-row input')][0];
  cb.click();
});
await sleep(200);
await clickSolve();
await waitSolved();
b = await banner();
cs = await cards();
check('禁止曲面 → 唯一长方体', b.includes('唯一') && cs.length === 1 && cs[0].includes('长方体'), cs.join(','));

// 4 矛盾输入：补充 H=50
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.solver-dims input')];
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inputs[2], '50');
  inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(200);
await clickSolve();
await waitSolved();
b = await banner();
check('补充尺寸矛盾 → 矛盾横幅', b.includes('输入矛盾'), b.slice(0, 50));
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.solver-dims input')];
  const setter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  setter.call(inputs[2], '');
  inputs[2].dispatchEvent(new Event('input', { bubbles: true }));
});

// 5 载入候选 → 工作台
await clickSolve();
await waitSolved();
await page.evaluate(() => document.querySelector('.candidate-card button').click());
await sleep(900);
const url = page.url();
const model = await page.evaluate(() => document.querySelector('.model-card.active')?.textContent ?? '');
check('载入候选跳转工作台并选中模型', url.includes('/workbench') && model.includes('长方体'), `${url} ${model.slice(0, 20)}`);

// 6 控制台
check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
