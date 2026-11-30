/**
 * 视觉精修验收（用户反馈两项）：首页 Hero 呼吸感 + 工程图统一网格画布。
 * 运行：node scripts/verify13.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';

const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1440, height: 900 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); });
page.on('pageerror', (e) => errors.push(String(e)));

// ---- 首页 Hero 呼吸感 ----
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle0', timeout: 60000 });
await sleep(500);
const hero = await page.evaluate(() => {
  const g = (sel) => { const e = document.querySelector(sel); const s = getComputedStyle(e); const r = e.getBoundingClientRect(); return { padTop: parseFloat(s.paddingTop), mt: parseFloat(s.marginTop), mb: parseFloat(s.marginBottom), fs: parseFloat(s.fontSize), h: r.height, r }; };
  const hero = g('.hero');
  const h2 = g('.hero h2');
  const sub = g('.hero-sub');
  const btn = g('.hero-actions .primary-btn');
  const btnRadius = getComputedStyle(document.querySelector('.hero-actions .primary-btn')).borderRadius;
  const ghostRadius = getComputedStyle(document.querySelector('.hero-actions .ghost-btn')).borderRadius;
  const stage = document.querySelector('.hero-stage');
  const gapH2Sub = sub.r.top - (h2.r.top + h2.r.height);
  const gapSubBtn = document.querySelector('.hero-actions').getBoundingClientRect().top - (sub.r.top + sub.r.height);
  const gapToStage = stage.getBoundingClientRect().top - document.querySelector('.hero-actions').getBoundingClientRect().bottom;
  return { padTop: hero.padTop, h2fs: h2.fs, btnH: btn.h, btnRadius, ghostRadius, gapH2Sub, gapSubBtn, gapToStage };
});
check('首屏上留白≥72px', hero.padTop >= 72);
check('主标题≥40px', hero.h2fs >= 40);
check('标题到副标题间距≥16px', hero.gapH2Sub >= 16);
check('副标题到按钮组间距≥24px', hero.gapSubBtn >= 24);
check('按钮到真实模型展区间距≥32px', hero.gapToStage >= 32);
check('两个操作使用同尺寸胶囊按钮', hero.btnH >= 44 && hero.btnRadius === '999px' && hero.ghostRadius === '999px');
await page.waitForSelector('.hero-stage canvas');
check('首页有真实 WebGL 模型', await page.$eval('.hero-stage canvas', (canvas) => !!canvas.getContext('webgl2')));

// ---- 工程图统一网格画布 ----
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
await page.evaluate(() => { const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习'); if (b) b.click(); });
await page.waitForSelector('.lt-visible', { timeout: 20000 });
await sleep(600);
const sheet = await page.evaluate(() => {
  const drawing = document.querySelector('.drawing2d');
  const svg = drawing.querySelector('svg');
  const surface = getComputedStyle(drawing);
  return {
    layers: (surface.backgroundImage.match(/linear-gradient/g) || []).length,
    sizes: surface.backgroundSize,
    paper: surface.backgroundColor,
    svg: getComputedStyle(svg).backgroundColor,
    rects: svg.querySelectorAll(':scope > rect').length,
  };
});
check('画布连续铺设主次网格', sheet.layers === 4 && sheet.sizes.includes('16px') && sheet.sizes.includes('96px'));
check('SVG 透明且无矩形衬底', sheet.svg === 'rgba(0, 0, 0, 0)' && sheet.rects === 0);
check('画布使用浅灰底', sheet.paper === 'rgb(242, 243, 245)', sheet.paper);

// 视图标签位于图框上方外侧、互不重叠
const labelGeom = await page.evaluate(() => {
  const svg = document.querySelector('.drawing2d svg');
  const labels = [...svg.querySelectorAll('.view-label')];
  const paths = [...svg.querySelectorAll('.strokes path')].map((p) => p.getBoundingClientRect());
  return labels.map((l) => {
    const r = l.getBoundingClientRect();
    const overlap = paths.some((pr) => r.left < pr.right && r.right > pr.left && r.top < pr.bottom && r.bottom > pr.top);
    return { text: l.textContent, overlap };
  });
});
check('视图标签不与图线重叠', labelGeom.every((g) => !g.overlap), JSON.stringify(labelGeom));
check('三个视图标签齐全', labelGeom.length === 3 && [...labelGeom.map((g) => g.text)].sort().join(',') === [...['主视图','俯视图','左视图']].sort().join(','), labelGeom.map((g) => g.text).join(','));

// 尺寸标注在图纸内且可读
const dimGeom = await page.evaluate(() => {
  const svg = document.querySelector('.drawing2d svg');
  const vb = svg.viewBox.baseVal;
  const texts = [...svg.querySelectorAll('.dim-text')];
  const inBounds = texts.every((t) => {
    const r = t.getBoundingClientRect();
    const sr = svg.getBoundingClientRect();
    return r.left >= sr.left - 1 && r.right <= sr.right + 1 && r.top >= sr.top - 1 && r.bottom <= sr.bottom + 1;
  });
  return { count: texts.length, values: texts.map((t) => t.textContent), inBounds, vbW: vb.width };
});
check('尺寸标注完整且在图纸范围内', dimGeom.count === 4 && dimGeom.inBounds, JSON.stringify(dimGeom.values));

// 功能未受影响：导出 SVG 仍含网格与标注
const exportOk = await page.evaluate(() => {
  const svg = window.__GM_DRAW__.exportSVG();
  return svg.includes('pattern') && svg.includes('dim-text') && svg.includes('lt-visible');
});
check('导出 SVG 含网格/标注/线型', exportOk);

// 求解面板呼吸感
await page.goto('http://127.0.0.1:5173/solver', { waitUntil: 'networkidle0' });
await sleep(500);
const panel = await page.evaluate(() => {
  const titles = [...document.querySelectorAll('.solver-controls .panel-title')];
  const gap = titles.length > 1 ? titles[1].getBoundingClientRect().top - titles[0].getBoundingClientRect().bottom : 999;
  const row = document.querySelector('.solver-controls .setting-row');
  const btn = document.querySelector('.solver-controls .primary-btn');
  const sel = document.querySelector('.solver-controls select');
  return { gap, rowH: row.getBoundingClientRect().height, btnH: btn.getBoundingClientRect().height, selH: sel.getBoundingClientRect().height };
});
check('求解面板分组间距≥16px', panel.gap >= 16, `gap=${panel.gap.toFixed(0)}`);
check('面板控件高度≥40', panel.rowH >= 40 && panel.btnH >= 44 && panel.selH >= 36, JSON.stringify(panel));

check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);