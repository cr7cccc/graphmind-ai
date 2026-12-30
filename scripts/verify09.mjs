/**
 * 阶段09 浏览器实测：上传→识别→校正→求解 端到端（真实 headless Edge + 真实测试图片）。
 * 运行：npm run build，npm run preview，然后 node scripts/verify09.mjs http://127.0.0.1:4173（测试生产 Worker）
 */
import puppeteer from 'puppeteer-core';
import path from 'node:path';
import { verifyUploadRegression, verifyUploadComparison } from './verify-upload.mjs';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const FIX = path.resolve('tests/fixtures');
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => m.type() === 'error' && errors.push(m.text()));
page.on('pageerror', (e) => errors.push(String(e)));
const origin = process.argv[2] ?? 'http://127.0.0.1:5173';
await page.goto(new URL('/recognize', origin).href, { waitUntil: 'networkidle0', timeout: 60000 });

const upload = async (file) => {
  const input = await page.$('input[type=file]');
  await input.uploadFile(path.join(FIX, file));
  await page.waitForFunction(name =>
    document.querySelector('.rec-status')?.textContent.includes(name) ||
    !!document.querySelector('.rec-recovery [role=alert]'), { timeout: 15000 }, file);
};
const segCount = () => page.evaluate(() => document.querySelectorAll('.rec-seg').length);
const recognize = async () => {
  await page.evaluate(() => [...document.querySelectorAll('.rec-toolbar button')].find((b) => b.textContent === '识别候选').click());
  await page.waitForFunction(() => document.querySelector('.rec-status')?.textContent.includes('识别完成') ||
    !!document.querySelector('.rec-error'), { timeout: 12000 });
};

// 1 清晰扫描图
await upload('scan.png');
check('扫描图上传并预览', await page.evaluate(() => !!document.querySelector('.rec-canvas')));
await recognize();
const nScan = await segCount();
check('扫描图识别候选 >=6', nScan >= 6, `n=${nScan}`);
const dashed = await page.evaluate(() => [...document.querySelectorAll('.rec-seg-head')].some((x) => x.textContent.includes('虚线')));
check('扫描图虚线被识别', dashed);

// 2 不确定项确认流程
const unc = await page.evaluate(() => document.querySelectorAll('.rec-seg.uncertain').length);
if (unc > 0) {
  await page.evaluate(() => { [...document.querySelectorAll('.rec-seg.uncertain input[type=checkbox]')].forEach((c) => { if (!c.checked) c.click(); }); });
  await sleep(300);
}
check('不确定项标记并可确认', unc === 0 || (await page.evaluate(() => document.querySelectorAll('.rec-seg.uncertain').length)) === 0, `unc=${unc}`);

// 3 尺寸录入 + 求解连接
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.rec-side .solver-dims input')];
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(inputs[0], '60');
  inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(300);
await page.type('[aria-label="手动比例 mm/px"]', '0.15');
await page.evaluate(() => [...document.querySelectorAll('.rec-side button')].find((b) => b.textContent.includes('确认并求解')).click());
await sleep(2500);
const banner = await page.evaluate(() => document.querySelector('.bank-detail .solve-banner, .recognize-page [role=alert]')?.textContent ?? '');
check('原始扫描候选产生求解判定或具体的轮廓校正提示', /unique|multiple|unsupported|insufficient|timeout|contradiction|(?=.*mm)(?=.*校正)/.test(banner), banner.slice(0, 90));

// 4 手动添加/删除线段
const before = await segCount();
await page.evaluate(() => [...document.querySelectorAll('.rec-toolbar .seg-btn')].find((b) => b.textContent === '添加线').click());
const box = await page.evaluate(() => { const r = document.querySelector('.rec-canvas').getBoundingClientRect(); return { x: r.left, y: r.top, w: r.width, h: r.height }; });
await page.mouse.click(box.x + box.w * 0.2, box.y + box.h * 0.2);
await page.mouse.click(box.x + box.w * 0.35, box.y + box.h * 0.2);
await sleep(400);
const added = await segCount();
check('手动添加线段', added === before + 1, `${before}->${added}`);
await page.evaluate(() => { const rows = [...document.querySelectorAll('.rec-seg')]; rows[rows.length - 1].querySelector('.rec-seg-head').click(); });
await sleep(200);
await page.evaluate(() => { const rows = [...document.querySelectorAll('.rec-seg')]; [...rows[rows.length - 1].querySelectorAll('button')].find((b) => b.textContent === '删除').click(); });
await sleep(300);
check('手动删除线段', (await segCount()) === before);

// 5 手机拍摄图
await upload('phone.jpg');
await recognize();
const nPhone = await segCount();
check('手机拍摄图识别 >=4', nPhone >= 4, `n=${nPhone}`);

// 6 超出支持范围（曲线）：识别仅得直线候选，圆弧丢失 → 求解 unsupported
await upload('scope.png');
await recognize();
const scopeNotes = await page.evaluate(() => [...document.querySelectorAll('.bank-errors li')].map((x) => x.textContent).join('|'));
await page.evaluate(() => { [...document.querySelectorAll('.rec-seg.uncertain input[type=checkbox]')].forEach((c) => { if (!c.checked) c.click(); }); });
await page.evaluate(() => {
  const inputs = [...document.querySelectorAll('.rec-side .solver-dims input')];
  const set = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, 'value').set;
  set.call(inputs[0], '30');
  inputs[0].dispatchEvent(new Event('input', { bubbles: true }));
});
await sleep(300);
await page.type('[aria-label="手动比例 mm/px"]', '0.15');
await page.evaluate(() => [...document.querySelectorAll('.rec-side button')].find((b) => b.textContent.includes('确认并求解')).click());
await sleep(2500);
const scopeBanner = await page.evaluate(() => document.querySelector('.bank-detail .solve-banner, .recognize-page [role=alert]')?.textContent ?? '');
check('超范围图纸明示曲线不支持且求解拒绝', scopeNotes.includes('曲线') && /unsupported|contradiction|insufficient|(?=.*mm)(?=.*校正)/.test(scopeBanner), scopeBanner.slice(0, 90));

// 7 格式不支持反馈
await upload('notes.txt');
const fmtErr = await page.evaluate(() => document.querySelector('.solve-banner.contradiction')?.textContent ?? '');
check('格式不支持反馈', fmtErr.includes('格式不支持'), fmtErr.slice(0, 40));

// 8 体积限制反馈
await upload('oversize.png');
const sizeErr = await page.evaluate(() => document.querySelector('.solve-banner.contradiction')?.textContent ?? '');
check('体积超限反馈', sizeErr.includes('8 MB'), sizeErr.slice(0, 40));

try {
  await verifyUploadRegression(page, check);
} catch (error) {
  check('v1.0.6 上传图纸回归', false, error.stack);
}

try {
  await page.setViewport({width: 1440, height: 900});
  await page.reload();
  await verifyUploadComparison(page);
  check('上传主左视图，启用曲面后可对照方圆，修改约束作废', true);
} catch (error) {
  check('上传多解对照', false, error.stack);
}

// 9 控制台
check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
