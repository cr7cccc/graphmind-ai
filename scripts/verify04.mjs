/**
 * 阶段04 浏览器交互实测（真实 headless Edge + SwiftShader WebGL）。
 * 运行：node scripts/verify04.mjs   （需先 npm run dev，端口 5173）
 * 覆盖：旋转/滚轮缩放/四视角切换/正交透视/实体线框透明/网格坐标轴/
 *       面与棱边拾取高亮/连续加载 9 模型的资源释放/窗口缩放/移动布局/WebGL 降级入口。
 * 所有断言基于真实渲染状态（Viewer3D.debugState / DOM / GPU 计数），非截图推断。
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const URL = 'http://127.0.0.1:5173/workbench';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => {
  results.push({ name, ok: !!ok, detail });
  console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`);
};

const browser = await puppeteer.launch({
  executablePath: EDGE,
  headless: 'new',
  args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars', '--window-size=1280,900'],
  defaultViewport: { width: 1280, height: 900 },
});

const page = await browser.newPage();
const consoleErrors = [];
page.on('console', (m) => {
  if (m.type() === 'error') consoleErrors.push(m.text());
});
page.on('pageerror', (e) => consoleErrors.push(String(e)));

await page.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
await page.evaluate(() => { const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习'); if (b) b.click(); });
await page.waitForFunction(() => !!window.__GM_VIEWER__ && !!document.querySelector('.viewer3d canvas'), { timeout: 30000 });
await page.$eval('.viewer3d canvas', (canvas) => canvas.scrollIntoView({ block: 'center', behavior: 'instant' }));
await sleep(600);

const state = () => page.evaluate(() => window.__GM_VIEWER__.debugState());
const mem = () => page.evaluate(() => window.__GM_VIEWER__.memoryInfo());
const canvasBox = () =>
  page.evaluate(() => {
    const r = document.querySelector('.viewer3d canvas').getBoundingClientRect();
    return { x: r.left, y: r.top, w: r.width, h: r.height };
  });
const clickText = (sel, text) =>
  page.evaluate(
    (sel, text) => {
      const el = [...document.querySelectorAll(sel)].find((b) => b.textContent.trim() === text);
      if (!el) return false;
      el.click();
      return true;
    },
    sel,
    text,
  );
const dist = (s) => Math.hypot(s.position[0] - s.target[0], s.position[1] - s.target[1], s.position[2] - s.target[2]);

// 选择单元缺口体作为主测模型
await page.evaluate(() => {
  const b = [...document.querySelectorAll('.model-card')].find((x) => x.textContent.includes('矩形缺口体·单元'));
  b.click();
});
await sleep(700);
let s0 = await state();
check('WebGL 真实渲染上下文', s0.faceGroupCount > 0 && s0.creaseCount > 0, `faces=${s0.faceGroupCount} creases=${s0.creaseCount}`);

// 1 拖动旋转
let box = await canvasBox();
const q0 = s0.quaternion;
await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
await page.mouse.down();
await page.mouse.move(box.x + box.w / 2 + 90, box.y + box.h / 2 + 45, { steps: 10 });
await page.mouse.up();
await sleep(350);
let s1 = await state();
const dq = Math.hypot(...s1.quaternion.map((v, i) => v - q0[i]));
check('鼠标拖动旋转', dq > 0.02, `Δq=${dq.toFixed(3)}`);

// 2 滚轮缩放
const d0 = dist(s1);
await page.mouse.move(box.x + box.w / 2, box.y + box.h / 2);
await page.mouse.wheel({ deltaY: -240 });
await sleep(250);
const d1 = dist(await state());
await page.mouse.wheel({ deltaY: 480 });
await sleep(250);
const d2 = dist(await state());
check('滚轮缩放（进/退）', d1 < d0 - 1 && d2 > d1 + 1, `${d0.toFixed(0)}→${d1.toFixed(0)}→${d2.toFixed(0)}`);

// 3 四视角切换
const viewExpect = {
  俯视: (s) => Math.abs(s.position[0] - s.target[0]) < 1 && Math.abs(s.position[1] - s.target[1]) < 1 && s.position[2] > s.target[2],
  正视: (s) => Math.abs(s.position[0] - s.target[0]) < 1 && Math.abs(s.position[2] - s.target[2]) < 1 && s.position[1] < s.target[1],
  左视: (s) => Math.abs(s.position[1] - s.target[1]) < 1 && Math.abs(s.position[2] - s.target[2]) < 1 && s.position[0] < s.target[0],
};
for (const [label, pred] of Object.entries(viewExpect)) {
  await clickText('.viewer-card .chip-btn', label);
  await sleep(750);
  const s = await state();
  check(`视角切换·${label}`, pred(s), `pos=${s.position.map((n) => n.toFixed(0)).join(',')}`);
}
await clickText('.viewer-card .chip-btn', '复位');
await sleep(750);
const sIso = await state();
check('视角复位（等轴测）', sIso.position[0] > sIso.target[0] && sIso.position[2] > sIso.target[2] && sIso.position[1] < sIso.target[1]);

// 4 正交 / 透视
await clickText('.seg-btn', '正交');
await sleep(250);
const sOrtho = await state();
check('正交相机切换', sOrtho.cameraType === 'OrthographicCamera' && sOrtho.cameraMode === 'orthographic');
await clickText('.seg-btn', '透视');
await sleep(250);
check('透视相机切换', (await state()).cameraType === 'PerspectiveCamera');

// 5 显示模式
await clickText('.seg-btn', '透明');
await sleep(250);
const sTr = await state();
check('透明显示', sTr.displayMode === 'transparent' && Math.abs(sTr.opacity - 0.32) < 1e-6, `opacity=${sTr.opacity}`);
await clickText('.seg-btn', '线框');
await sleep(250);
check('线框显示', (await state()).wireframe === true);
await clickText('.seg-btn', '实体');
await sleep(250);
const sSolid = await state();
check('实体显示', sSolid.wireframe === false && sSolid.opacity === 1);

// 6 网格 / 坐标轴
await clickText('.viewer-tools .chip-btn', '网格');
await sleep(200);
const gOff = (await state()).gridVisible === false;
await clickText('.viewer-tools .chip-btn', '网格');
await sleep(200);
const gOn = (await state()).gridVisible === true;
await clickText('.viewer-tools .chip-btn', '坐标轴');
await sleep(200);
const aOff = (await state()).axesVisible === false;
await clickText('.viewer-tools .chip-btn', '坐标轴');
await sleep(200);
check('网格/坐标轴开关', gOff && gOn && aOff && (await state()).axesVisible === true);

// 7 面拾取
box = await canvasBox();
await page.mouse.click(box.x + box.w / 2, box.y + box.h / 2);
await sleep(300);
const pickFace = await page.evaluate(() => document.querySelector('.pick-info')?.textContent ?? '');
check('单击拾取几何面并高亮', pickFace.includes('选中面') && (await state()).hasSelection, pickFace.slice(0, 60));

// 8 棱边拾取（Shift+单击已知顶点投影位置）
const pt = await page.evaluate(() => window.__GM_VIEWER__.projectToScreen([60, 0, 20]));
await page.keyboard.down('Shift');
await page.mouse.click(pt.x, pt.y);
await page.keyboard.up('Shift');
await sleep(300);
const pickEdge = await page.evaluate(() => document.querySelector('.pick-info')?.textContent ?? '');
check('Shift+单击拾取棱边并高亮', pickEdge.includes('选中棱边'), pickEdge.slice(0, 60));
await clickText('.pick-info .ghost-btn', '清除');
await sleep(200);
check('清除选中', (await state()).hasSelection === false);

// 9 连续加载 9 个模型 + GPU 资源释放
const memBefore = await mem();
const names = ['长方体·单元', 'L形阶梯体·单元', '双阶梯体·单元', '矩形缺口体·单元', '开槽体·单元', '带方孔底板·单元', '圆柱', '球', '矩形切割体'];
let loadOK = true;
for (const n of names) {
  await page.evaluate((n) => {
    const b = [...document.querySelectorAll('.model-card')].find((x) => x.textContent.includes(n));
    if (b) b.click();
  }, n);
  await sleep(420);
  const st = await state();
  if (!(st.faceGroupCount > 0 && st.creaseCount >= 0)) loadOK = false;
}
await sleep(600);
const memAfter = await mem();
check('连续加载 9 模型均真实渲染', loadOK);
check('模型切换 GPU 几何释放（无累积泄漏）', memAfter.geometries <= memBefore.geometries + 2, `${memBefore.geometries}→${memAfter.geometries}`);

// 10 窗口缩放自适应
const w0 = (await canvasBox()).w;
await page.setViewport({ width: 1000, height: 800 });
await sleep(500);
const w1 = (await canvasBox()).w;
check('窗口缩放 canvas 自适应', Math.abs(w1 - w0) > 20, `${w0.toFixed(0)}→${w1.toFixed(0)}`);

// 11 移动布局（单列）
await page.setViewport({ width: 420, height: 860 });
await sleep(500);
const mobileLayout = await page.$eval('.wb-layout', (layout) => {
  const css = getComputedStyle(layout);
  return css.display === 'flex' && css.flexDirection === 'column';
});
check('移动端单列布局', mobileLayout);
await page.setViewport({ width: 1280, height: 900 });
await sleep(400);

// 12 控制台无错误
check('控制台无错误', consoleErrors.length === 0, consoleErrors.slice(0, 3).join(' | ').slice(0, 200));

// 13 WebGL 不可用降级（新页面注入 getContext 失败）
const page2 = await browser.newPage();
await page2.evaluateOnNewDocument(() => {
  const orig = HTMLCanvasElement.prototype.getContext;
  HTMLCanvasElement.prototype.getContext = function (type, ...rest) {
    if (type === 'webgl' || type === 'webgl2' || type === 'experimental-webgl') return null;
    return orig.call(this, type, ...rest);
  };
});
await page2.goto(URL, { waitUntil: 'networkidle0', timeout: 60000 });
await page2.waitForSelector('.viewer-fallback', { timeout: 20000 });
const fbText = await page2.evaluate(() => document.querySelector('.viewer-fallback').textContent);
check('WebGL 不可用明确提示', fbText.includes('三维渲染不可用') && fbText.includes('二维'));
await page2.evaluate(() => [...document.querySelectorAll('.viewer-fallback button')].find((b) => b.textContent.includes('二维'))?.click());
await sleep(900);
const inView = await page2.evaluate(() => {
  const r = document.querySelector('.drawing-card').getBoundingClientRect();
  return r.top < window.innerHeight && r.bottom > 0;
});
check('降级提供二维学习入口并跳转', inView);
await page2.close();

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);
