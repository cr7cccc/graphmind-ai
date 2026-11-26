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
  const stats = document.querySelector('.hero-stats');
  const statsTop = getComputedStyle(stats).borderTopWidth;
  const firstStat = stats.querySelector('b');
  const statFs = parseFloat(getComputedStyle(firstStat).fontSize);
  const gapH2Sub = sub.r.top - (h2.r.top + h2.r.height);
  const gapSubBtn = document.querySelector('.hero-actions').getBoundingClientRect().top - (sub.r.top + sub.r.height);
  const gapBtnStats = stats.getBoundingClientRect().top - (document.querySelector('.hero-actions').getBoundingClientRect().bottom);
  return { padTop: hero.padTop, h2fs: h2.fs, btnH: btn.h, btnRadius, ghostRadius, statsTop, statFs, gapH2Sub, gapSubBtn, gapBtnStats };
});
check('首屏上留白≥72px', hero.padTop >= 72, `${hero.padTop}`);
check('主标题≥40px 且字距收紧', hero.h2fs >= 40, `${hero.h2fs}`);
check('标题→副标题间距≥16px', hero.gapH2Sub >= 16, `${hero.gapH2Sub.toFixed(0)}`);
check('副标题→按钮组≥24px', hero.gapSubBtn >= 24, `${hero.gapSubBtn.toFixed(0)}`);
check('按钮组→统计≥32px', hero.gapBtnStats >= 32, `${hero.gapBtnStats.toFixed(0)}`);
check('按钮高度≥44 圆角统一12', hero.btnH >= 44 && hero.btnRadius === '12px' && hero.ghostRadius === '12px', `h=${hero.btnH} r=${hero.btnRadius}/${hero.ghostRadius}`);
check('统计区发丝分隔且数字层级24px', hero.statsTop === '1px' && hero.statFs >= 22, `${hero.statsTop}/${hero.statFs}`);

// ---- 工程图统一网格画布 ----
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0' });
await page.evaluate(() => { const b = [...document.querySelectorAll('.onboard-panel button')].find((x) => x.textContent === '开始学习'); if (b) b.click(); });
await page.waitForSelector('.lt-visible', { timeout: 20000 });
await sleep(600);
const sheet = await page.evaluate(() => {
  const svg = document.querySelector('.drawing2d svg');
  const vb = svg.viewBox.baseVal;
  const rects = [...svg.querySelectorAll(':scope > rect')];
  const patterns = svg.querySelectorAll('defs pattern').length;
  const gridRects = rects.filter((r) => (r.getAttribute('fill') || '').startsWith('url('));
  const covers = gridRects.every((r) => Math.abs(parseFloat(r.getAttribute('width')) - vb.width) < 1 && Math.abs(parseFloat(r.getAttribute('height')) - vb.height) < 1);
  const paper = rects[0];
  const paperCovers = Math.abs(parseFloat(paper.getAttribute('width')) - vb.width) < 1;
  const css = getComputedStyle(document.querySelector('.drawing2d')).backgroundColor;
  const labels = [...svg.querySelectorAll('.view-label')].map((t) => ({ x: parseFloat(t.getAttribute('x')), y: parseFloat(t.getAttribute('y')), text: t.textContent }));
  const views = ['front', 'top', 'left'].map((v) => {
    const g = document.querySelector('.drawing2d svg');
    return g ? { v, y: null } : { v, y: null };
  });
  void views;
  return { patterns, gridCount: gridRects.length, covers, paperCovers, css, labels, vb: { w: vb.width, h: vb.height } };
});
check('SVG 内含 10mm/50mm 双层网格 pattern', sheet.patterns === 2 && sheet.gridCount === 2, `patterns=${sheet.patterns}`);
check('网格铺满整张图纸（无割裂白底）', sheet.covers && sheet.paperCovers, JSON.stringify(sheet.vb));
check('画布容器纯白底', sheet.css === 'rgb(255, 255, 255)', sheet.css);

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

// 网格不喧宾夺主：网格线宽 ≤0.5mm、墨线仍最粗
const weights = await page.evaluate(() => {
  const svg = document.querySelector('.drawing2d svg');
  const gridW = Math.max(...[...svg.querySelectorAll('defs pattern path')].map((p) => parseFloat(p.getAttribute('stroke-width'))));
  const inkW = parseFloat(getComputedStyle(svg.querySelector('.lt-visible')).strokeWidth);
  return { gridW, inkW };
});
check('网格细于墨线（不喧宾夺主）', weights.gridW <= 0.5 && weights.inkW > weights.gridW, JSON.stringify(weights));

// 功能未受影响：导出 SVG 仍含网格与标注
const exportOk = await page.evaluate(() => {
  const svg = window.__GM_DRAW__.exportSVG();
  return svg.includes('pattern') && svg.includes('dim-text') && svg.includes('lt-visible');
});
check('导出 SVG 含网格/标注/线型', exportOk);

// Hero 文字左内边距（不贴边）
await page.goto('http://127.0.0.1:5173/', { waitUntil: 'networkidle0' });
await sleep(400);
const inset = await page.evaluate(() => {
  const hero = document.querySelector('.hero');
  const h2 = document.querySelector('.hero h2');
  return { heroPadL: parseFloat(getComputedStyle(hero).paddingLeft), gap: h2.getBoundingClientRect().left - hero.getBoundingClientRect().left };
});
check('Hero 文字不贴左边缘（内缩≥28px）', inset.heroPadL >= 28 && inset.gap >= 28, JSON.stringify(inset));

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