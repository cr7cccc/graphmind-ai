/**
 * 阶段08 浏览器实测：题库交互与现场演示（真实 headless Edge）。
 * 运行：node scripts/verify08.mjs （需先 npm run dev，端口 5173）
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
await page.goto('http://127.0.0.1:5173/problems', { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForSelector('.bank-card', { timeout: 20000 });

// 1 14 题
const n = await page.evaluate(() => document.querySelectorAll('.bank-card').length);
check('题库 14 题渲染', n === 14, `n=${n}`);

// 2 难度筛选
await page.evaluate(() => [...document.querySelectorAll('.bank-toolbar .seg-btn')].find((b) => b.textContent === '挑战').click());
await sleep(300);
const n3 = await page.evaluate(() => document.querySelectorAll('.bank-card').length);
check('挑战筛选 5 题', n3 === 5, `n=${n3}`);
await page.evaluate(() => [...document.querySelectorAll('.bank-toolbar .seg-btn')].find((b) => b.textContent === '全部').click());
await sleep(300);

// 3 搜索
await page.evaluate(() => {
  const i = document.querySelector('.bank-search');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(i, '内腔');
  i.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(300);
const ns = await page.evaluate(() => document.querySelectorAll('.bank-card').length);
check('搜索“内腔”命中', ns >= 1, `n=${ns}`);
await page.evaluate(() => {
  const i = document.querySelector('.bank-search');
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(i, '');
  i.dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(300);

// 4 打开 GM-10 并自测正确
await page.evaluate(() => [...document.querySelectorAll('.bank-card')].find((c) => c.textContent.includes('GM-10')).querySelector('button').click());
await sleep(600);
const quizN = await page.evaluate(() => document.querySelectorAll('.quiz-opt').length);
check('自测 4 选项', quizN === 4);
await page.evaluate(() => {
  const opts = [...document.querySelectorAll('.quiz-opt')];
  // 正确选项 = 与标准答案一致者：通过点击后反馈判断；这里直接选含 4 条虚线框者不可靠，改用逐个点击直到正确反馈
  opts[0].click();
});
await sleep(400);
let fb = await page.evaluate(() => document.querySelector('.quiz-feedback')?.textContent ?? '');
if (!fb.includes('✓')) {
  // 重新打开重置后尝试其余选项
  for (let k = 1; k < 4; k++) {
    await page.evaluate(() => [...document.querySelectorAll('.bank-card')].find((c) => c.textContent.includes('GM-10')).querySelector('button').click());
    await sleep(400);
    await page.evaluate((k) => [...document.querySelectorAll('.quiz-opt')][k].click(), k);
    await sleep(600);
    fb = await page.evaluate(() => document.querySelector('.quiz-feedback')?.textContent ?? '');
    console.log('  quiz try', k, fb.slice(0, 12));
    if (fb.includes('✓')) break;
  }
}
check('自测判定与反馈', fb.includes('✓'), fb.slice(0, 30));
const solvedBadge = await page.evaluate(() => [...document.querySelectorAll('.bank-card')].find((c) => c.textContent.includes('GM-10')).textContent.includes('已掌握'));
check('进度记录已掌握', solvedBadge);

// 5 标准答案显示
await page.evaluate(() => [...document.querySelectorAll('.bank-detail button')].find((b) => b.textContent.includes('显示标准答案')).click());
await sleep(300);
check('标准答案可见', await page.evaluate(() => !!document.querySelector('.bank-answer .mini-view')));

// 6 现场演示 → 工作台自动播放 + 联动
await page.evaluate(() => [...document.querySelectorAll('.bank-detail button')].find((b) => b.textContent.includes('现场演示')).click());
await page.waitForFunction(() => !!window.__GM_DRAFT__ && !!window.__GM_VIEWER__, { timeout: 30000 });
await sleep(1500);
const demo = await page.evaluate(() => ({
  url: location.pathname + location.search,
  progress: window.__GM_DRAFT__.engine.progress01(),
  playing: window.__GM_DRAFT__.engine.isPlaying,
  model: document.querySelector('.model-card.active')?.textContent ?? '',
}));
check('演示跳转并自动播放', demo.url.includes('/workbench') && demo.url.includes('demo=1') && demo.progress > 0, JSON.stringify(demo).slice(0, 120));
check('演示模型为内腔体', demo.model.includes('内腔'));
let linked = false;
for (let i = 0; i < 24 && !linked; i++) {
  await sleep(400);
  linked = await page.evaluate(() => !!window.__GM_VIEWER__.highlightLine || !!window.__GM_VIEWER__.highlightDot);
}
check('演示三维联动高亮', linked);

// 7 随机练习
await page.goto('http://127.0.0.1:5173/problems', { waitUntil: 'networkidle0' });
await sleep(400);
await page.evaluate(() => [...document.querySelectorAll('.bank-toolbar button')].find((b) => b.textContent === '随机练习').click());
await sleep(500);
check('随机练习打开详情', await page.evaluate(() => !!document.querySelector('.bank-detail')));

// 8 控制台
check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);