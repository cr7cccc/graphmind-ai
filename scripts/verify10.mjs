/**
 * 阶段10 浏览器实测：教学助手上下文/回退/取消/重试/清空/题目切换/逐笔教学不受影响。
 * 运行：node scripts/verify10.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';

const EDGE = 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe';
const sleep = (ms) => new Promise((r) => setTimeout(r, ms));
const results = [];
const check = (name, ok, detail = '') => { results.push({ name, ok: !!ok }); console.log(`${ok ? 'PASS' : 'FAIL'}  ${name}${detail ? '  ' + detail : ''}`); };

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader', '--hide-scrollbars'], defaultViewport: { width: 1600, height: 1000 } });
const page = await browser.newPage();
const errors = [];
page.on('console', (m) => { if (m.type() === 'error' && !/404|ERR_FAILED/.test(m.text())) errors.push(m.text()); }); // 云端未开通 404 与故意模拟的网络失败 ERR_FAILED 均为预期回退信号
page.on('pageerror', (e) => errors.push(String(e)));
await page.goto('http://127.0.0.1:5173/workbench', { waitUntil: 'networkidle0', timeout: 60000 });
await page.waitForFunction(() => !!window.__GM_DRAFT__, { timeout: 30000 });

// 选定 cell-notch 作为当前题
await page.evaluate(() => [...document.querySelectorAll('.model-card')].find((c) => c.textContent.includes('矩形缺口体·单元')).click());
await sleep(900);

// 展开助手
await page.evaluate(() => [...document.querySelectorAll('.tutor-panel button')].find((b) => b.textContent === '展开').click());
await sleep(400);
const badge = await page.evaluate(() => document.querySelector('.mode-badge')?.textContent ?? '');
check('离线时明确显示规则讲解模式', badge.includes('规则讲解'), badge);

// 推荐问题 → 围绕当前题目
await page.evaluate(() => [...document.querySelectorAll('.tutor-rec button')].find((b) => b.textContent.includes('长对正')).click());
await sleep(1200);
let ans = await page.evaluate(() => [...document.querySelectorAll('.tutor-msg.assistant p')].pop()?.textContent ?? '');
check('回答引用当前题目实测尺寸', /60/.test(ans) && /40/.test(ans) && /长对正/.test(ans), ans.slice(0, 40));

// 题目切换 → 历史清空 + 新上下文
await page.evaluate(() => [...document.querySelectorAll('.model-card')].find((c) => c.textContent.includes('带方孔底板')).click());
await sleep(900);
const histAfterSwitch = await page.evaluate(() => document.querySelectorAll('.tutor-msg').length);
check('题目切换清空历史', histAfterSwitch === 0, `n=${histAfterSwitch}`);
await page.evaluate(() => [...document.querySelectorAll('.tutor-rec button')].find((b) => b.textContent.includes('长对正')).click());
await sleep(1200);
ans = await page.evaluate(() => [...document.querySelectorAll('.tutor-msg.assistant p')].pop()?.textContent ?? '');
check('切换后回答围绕新题目', /带方孔底板/.test(ans), ans.slice(0, 30));

// 清空对话
await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].find((b) => b.textContent === '清空').click());
await sleep(300);
check('清空对话', (await page.evaluate(() => document.querySelectorAll('.tutor-msg').length)) === 0);

// 网络失败 → 回退规则 + 重试按钮
let intercept = true;
let delayMode = false;
await page.setRequestInterception(true);
page.on('request', (req) => {
  if (intercept && req.url().includes('/functions/')) {
    if (delayMode) setTimeout(() => req.abort().catch(() => {}), 2500);
    else req.abort().catch(() => {});
  } else req.continue().catch(() => {});
});
await page.evaluate(() => [...document.querySelectorAll('.tutor-rec button')].find((b) => b.textContent.includes('实线或虚线')).click());
await sleep(1500);
const errNote = await page.evaluate(() => document.querySelector('.tutor-err')?.textContent ?? '');
const retryVisible = await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].some((b) => b.textContent === '重试'));
const fallbackAns = await page.evaluate(() => [...document.querySelectorAll('.tutor-msg.assistant p')].pop()?.textContent ?? '');
check('网络失败回退规则讲解并提示', /网络失败|未开通/.test(errNote) && fallbackAns.length > 10, errNote);
check('错误重试按钮可见', retryVisible);
intercept = false;

// 取消操作：延迟响应期间点击取消
intercept = true;
delayMode = true;
await page.evaluate(() => [...document.querySelectorAll('.tutor-rec button')].find((b) => b.textContent.includes('当前这一步')).click());
await sleep(400);
const cancelVisible = await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].some((b) => b.textContent === '取消'));
if (cancelVisible) await page.evaluate(() => [...document.querySelectorAll('.tutor-input button')].find((b) => b.textContent === '取消').click());
await sleep(800);
const afterCancel = await page.evaluate(() => [...document.querySelectorAll('.tutor-msg.assistant p')].pop()?.textContent ?? '');
check('加载态可取消并回退', cancelVisible && afterCancel.length > 10, `cancel=${cancelVisible}`);
intercept = false;
delayMode = false;

// 逐笔教学不受 AI 影响
await page.evaluate(() => [...document.querySelectorAll('.draft-controls button')].find((b) => b.textContent === '播放').click());
await sleep(900);
const prog = await page.evaluate(() => window.__GM_DRAFT__.engine.progress01());
check('AI 不可用时逐笔教学仍正常', prog > 0.01, `progress=${prog.toFixed(3)}`);

check('控制台无错误', errors.length === 0, errors.slice(0, 2).join('|').slice(0, 160));

await browser.close();
const failed = results.filter((r) => !r.ok);
console.log(`\n${results.length - failed.length}/${results.length} passed`);
process.exit(failed.length ? 1 : 0);