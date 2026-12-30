/** Shared black-box browser/Electron regression for a 40 × 30 × 20 mm cuboid.
 * Fixture coordinates are image pixels. All edits go through the rendered upload UI.
 */
import assert from 'node:assert/strict';
import { fileURLToPath } from 'node:url';

const fixture = fileURLToPath(new URL('../tests/fixtures/cuboid-40x30x20.png', import.meta.url));
const dims = '.rec-side .solver-dims input';
const result = '.bank-detail .solve-banner';
const scaleInput = '.rec-side input[aria-label="手动比例 mm/px"], .rec-side input[placeholder="自动=L/主视图宽"]';
const solveButton = '.rec-side button.primary-btn';

async function replaceValue(page, el, value) {
  await el.focus();
  await page.keyboard.down('Control');
  await page.keyboard.press('a');
  await page.keyboard.up('Control');
  await page.keyboard.press('Backspace');
  if (value !== '') await page.keyboard.type(String(value));
}

async function fill(page, selector, value) {
  await replaceValue(page, await page.waitForSelector(selector), value);
}

async function setDimension(page, index, value) {
  const inputs = await page.$$(dims);
  assert.equal(inputs.length, 3);
  await replaceValue(page, inputs[index], value);
}

async function selectTool(page, text) {
  const handle = await page.evaluateHandle(name => [...document.querySelectorAll('.rec-toolbar button')].find(el => el.textContent.trim() === name), text);
  assert.ok(handle.asElement(), text);
  await handle.asElement().evaluate(button => button.click());
}

async function imagePoint(page, x, y) {
  return page.$eval('.rec-canvas', (canvas, px, py) => {
    canvas.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const box = canvas.getBoundingClientRect();
    return { x: box.x + box.width * px / canvas.width, y: box.y + box.height * py / canvas.height };
  }, x, y);
}

async function loadAndTrace(page) {
  const file = await page.waitForSelector('input[type=file]');
  await file.uploadFile(fixture);
  await page.waitForFunction(() => document.querySelector('.rec-status')?.textContent.includes('cuboid-40x30x20.png'));
  await selectTool(page, '添加线');
  for (const [top, bottom] of [[40, 80], [190, 250]]) {
    const corners = [[40, top], [120, top], [120, bottom], [40, bottom]];
    for (let i = 0; i < corners.length; i++) {
      for (const point of [corners[i], corners[(i + 1) % corners.length]]) {
        const screen = await imagePoint(page, ...point);
        await page.mouse.click(screen.x, screen.y);
      }
    }
  }
  assert.equal(await page.$$eval('.rec-seg', rows => rows.length), 8, 'eight traced edges');
  await fill(page, scaleInput, '0.5');
  for (const [index, value] of [40, 30, 20].entries()) await setDimension(page, index, value);
}

async function getOutcome(page) {
  await page.locator(solveButton).click();
  await page.waitForFunction(() => document.querySelector('.bank-detail .solve-banner') || document.querySelector('.recognize-page [role=alert]'));
  return await page.$eval('.bank-detail .solve-banner, .recognize-page [role=alert]', el => el.textContent);
}

export async function solveUploadedFixture(page) {
  await loadAndTrace(page);
  const message = await getOutcome(page);
  const candidate = await page.$$eval('.solver-cands .candidate-card', cards => {
    const box = cards.find(card => card.querySelector('header')?.textContent.includes('长方体'));
    if (!box) return null;
    const outline = box.querySelector('.mini-view path.lt-visible');
    return { view: box.querySelector('.cand-missing span')?.textContent, width: outline?.getBBox().width, height: outline?.getBBox().height };
  });
  assert.ok(candidate, 'expected a verified cuboid; actual result: ' + message);
  assert.ok(candidate.view.includes('左视图'));
  assert.equal(candidate.width, 30);
  assert.equal(candidate.height, 20);
}

async function waitForScale(page, value) {
  await page.waitForFunction(expected => {
    const readout = document.querySelector('.rec-scale-readout')?.textContent ?? '';
    return Math.abs(Number(readout.match(/([\d.]+)\s*mm\s*\/\s*px/)?.[1]) - expected) < 0.001;
  }, {}, value);
}

async function dragOnDrawing(page, start, end) {
  // Sticky previews can move when scrolled into view a second time. Read
  // both points from the same on-screen rectangle for a single gesture.
  const [a, b] = await page.$eval('.rec-canvas', (canvas, points) => {
    canvas.scrollIntoView({ block: 'center', inline: 'nearest', behavior: 'instant' });
    const box = canvas.getBoundingClientRect();
    return points.map(([px, py]) => {
      const x = box.x + box.width * px / canvas.width, y = box.y + box.height * py / canvas.height;
      if (document.elementFromPoint(x, y) !== canvas) throw new Error('Canvas obscured during drag');
      return { x, y };
    });
  }, [start, end]);
  await page.mouse.move(a.x, a.y);
  await page.mouse.down();
  await page.mouse.move(b.x, b.y, { steps: 4 });
  await page.mouse.up();
}

async function watchSolver(page) {
  await page.evaluate(() => {
    const post = Worker.prototype.postMessage;
    const terminate = Worker.prototype.terminate;
    const stopped = new WeakSet();
    Worker.prototype.terminate = function () {
      stopped.add(this);
      return terminate.call(this);
    };
    window.testUploadJobs = [];
    Worker.prototype.postMessage = function (request, ...rest) {
      if (request.input?.combo) {
        window.testUploadJobs.push(request.input.constraints);
        if (window.testHoldUploadJob) {
          window.testHoldUploadJob = false;
          // Hold an actual completed result. A cancelled Worker can no longer
          // run a request posted to it after terminate().
          const deliver = this.onmessage;
          this.onmessage = event => {
            if (event.data.id !== request.id || !event.data.done) return deliver.call(this, event);
            this.onmessage = deliver;
            window.testDeliverUploadResult = () => {
              deliver.call(this, event);
              return { stopped: stopped.has(this), candidates: event.data.res.candidates.length };
            };
          };
        }
      }
      return post.call(this, request, ...rest);
    };
  });
}

async function assertStale(page) {
  await page.waitForFunction(() => document.querySelector('.recognize-page')?.textContent.includes('输入已修改，请重新求解'));
  assert.equal(await page.$(result), null, 'superseded result was still rendered');
  assert.equal(await page.$('.solver-cands .candidate-card'), null);
}

// Two square elevations. The top view is ambiguous only if the user permits curved solids.
export async function verifyUploadComparison(page) {
  await page.waitForSelector('input[type=file]');
  await page.evaluate(async () => {
    const surface = document.createElement('canvas');
    surface.width = 400;
    surface.height = 320;
    const ctx = surface.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, 400, 320);
    for (const x of [40, 240]) ctx.strokeRect(x, 40, 60, 60);
    const png = await new Promise(resolve => surface.toBlob(resolve, 'image/png'));
    const files = new DataTransfer();
    files.items.add(new File([png], 'two-squares.png', { type: 'image/png' }));
    const input = document.querySelector('input[type=file]');
    input.files = files.files;
    input.dispatchEvent(new Event('change', { bubbles: true }));
  });
  await page.waitForFunction(() => document.querySelector('.rec-status')?.textContent.includes('two-squares.png'));
  await selectTool(page, '添加线');
  for (const x of [40, 240]) {
    const corners = [[x, 40], [x + 60, 40], [x + 60, 100], [x, 100]];
    for (let i = 0; i < corners.length; i++) {
      for (const point of [corners[i], corners[(i + 1) % corners.length]]) {
        const screen = await imagePoint(page, ...point);
        await page.mouse.click(screen.x, screen.y);
      }
    }
  }
  await fill(page, scaleInput, '0.5');
  for (let i = 0; i < 3; i++) await setDimension(page, i, 30);
  assert.match(await getOutcome(page), /unique/);
  const curved = '.rec-side input[name=allowCurved]';
  assert.equal(await page.$eval(curved, box => box.checked), false);
  await page.focus(curved);
  await page.keyboard.press('Space');
  await assertStale(page);
  assert.match(await getOutcome(page), /multiple/);
  assert.match(await page.$eval('.compare-panel h4', el => el.textContent), /俯视图/);
  assert.equal((await page.$$('.compare-plot line[data-kind=a]')).length, 4);
  assert.ok((await page.$$('.compare-plot line[data-kind=b]')).length >= 30);
  await page.locator(curved).click();
  await assertStale(page);
  assert.equal(await page.$('.compare-panel'), null);
}

export async function verifyUploadRegression(page, check) {
  await watchSolver(page);
  await solveUploadedFixture(page);
  check('上传长方体经真实求解得到 30 × 20 mm 左视图', true);
  const sent = () => page.evaluate(() => window.testUploadJobs.at(-1));
  assert.deepEqual(await sent(), { L: 40, W: 30, H: 20, allowCurved: false });
  check('真实 Worker 收到三项毫米尺寸', true);
  for (const [i, axis] of ['L', 'W', 'H'].entries()) {
    await setDimension(page, i, 999);
    await assertStale(page);
    const text = await getOutcome(page);
    assert.equal((await sent())[axis], 999);
    assert.match(text, new RegExp(axis + '=999.*矛盾'));
    await setDimension(page, i, [40, 30, 20][i]);
    await getOutcome(page);
  }
  check('逐项修改 L/W/H 后旧结果失效，矛盾尺寸在求解页报告', true);
  await setDimension(page, 1, '');
  await getOutcome(page);
  assert.equal(Object.hasOwn(await sent(), 'W') && (await sent()).W !== undefined, false);
  const workerCalls = () => page.evaluate(() => window.testUploadJobs.length);
  const count = await workerCalls();
  for (const bad of ['0', '-1', '1e309']) {
    await setDimension(page, 1, bad);
    await page.locator(solveButton).click();
    assert.match(await page.$eval('.recognize-page [role=alert]', el => el.textContent), /正|有限|大于/);
    assert.equal(await workerCalls(), count, 'invalid dimension submitted');
  }
  check('空白尺寸推导，无效尺寸拦截', true);
  await setDimension(page, 1, 30);
  await page.evaluate(() => { window.testHoldUploadJob = true; });
  await page.locator(solveButton).click();
  await page.waitForFunction(() => typeof window.testDeliverUploadResult === 'function', { timeout: 5000 }).catch(async error => { throw new Error(await page.evaluate(() => JSON.stringify({ values: [...document.querySelectorAll('.solver-dims input')].map(el => el.value), error: document.querySelector('[role=alert]')?.textContent, status: document.querySelector('.rec-status')?.textContent, jobs: window.testUploadJobs.slice(-1) })), { cause: error }); });
  await setDimension(page, 1, 28);
  await assertStale(page);
  const late = await page.evaluate(() => window.testDeliverUploadResult());
  assert.ok(late.stopped && late.candidates > 0, 'expected a real verified result from the cancelled worker');
  await page.evaluate(() => new Promise(resolve => requestAnimationFrame(() => requestAnimationFrame(() => resolve()))));
  await assertStale(page);
  check('求解中更改 W，真实 Worker 的迟到结果被丢弃', true);

  await setDimension(page, 1, 30);
  await getOutcome(page);
  await selectTool(page, '移动端点');
  await dragOnDrawing(page, [40, 40], [46, 41]);
  await assertStale(page);
  const moved = await page.$eval('.rec-overlay line[stroke-width="3.5"]', line =>
    [1, 2].map(k => [Number(line.getAttribute('x' + k)), Number(line.getAttribute('y' + k))]));
  assert.ok(moved.some(([x, y]) => Math.abs(x - 46) < 0.01 && Math.abs(y - 41) < 0.01),
    'drag must end at the requested image pixel despite result invalidation: ' + JSON.stringify(moved));
  const dirty = await page.waitForSelector('.rec-seg.uncertain input[type=checkbox]');
  assert.equal(await dirty.evaluate(el => el.checked), false);
  const before = await workerCalls();
  if (!await page.$eval(solveButton, b => b.disabled)) await page.locator(solveButton).click();
  assert.equal(await workerCalls(), before);
  await dirty.click();
  assert.equal(await page.$('.rec-seg.uncertain'), null);
  check('移动端点使既有高置信线待确认并作废结果，可主动再确认', true);

  await page.select('[aria-label="标定方式"]', 'points');
  await fill(page, '[aria-label="已知长度 mm"]', 40);
  for (const coords of [[40, 40], [120, 40]]) {
    const xy = await imagePoint(page, ...coords);
    await page.mouse.click(xy.x, xy.y);
  }
  await waitForScale(page, 0.5);
  await selectTool(page, '划区域');
  await dragOnDrawing(page, [10, 10], [175, 140]);
  await page.focus('.rec-toolbar input[type=range]');
  await page.keyboard.press('ArrowRight');
  await waitForScale(page, 0.5);
  check('80 图像像素标定为 40 mm，改变裁框留白与显示缩放后仍为 0.5 mm/px', true);

  await page.setViewport({ width: 390, height: 844 });
  assert.ok(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth + 1), 'horizontal overflow');
  // Start again from the upload button using only keys for upload and calibration.
  await page.focus('.rec-upload');
  const [chooser] = await Promise.all([page.waitForFileChooser(), page.keyboard.press('Space')]);
  await chooser.accept([fixture]);
  await page.waitForFunction(() => document.querySelectorAll('.rec-seg').length === 0);
  const calibrationMode = '[aria-label="标定方式"]';
  await page.focus(calibrationMode);
  const steps = await page.$eval(calibrationMode, el => [...el.options].findIndex(option => option.value === 'points'));
  assert.ok(steps >= 0);
  await page.keyboard.press('Home');
  for (let i = 0; i < steps; i++) await page.keyboard.press('ArrowDown');
  await page.keyboard.press('Enter');
  for (const [label, v] of [['标定点 A X', 30], ['标定点 A Y', 70], ['标定点 B X', 110], ['标定点 B Y', 70], ['已知长度 mm', 40]]) {
    await fill(page, '[aria-label="' + label + '"]', v);
  }
  await waitForScale(page, 0.5);
  await selectTool(page, '旋转90°');
  await page.waitForFunction(() => document.querySelector('.rec-canvas')?.width === 320);
  assert.ok((await page.$eval('.recognize-page', el => el.textContent)).includes('标定'));
  check('390px 窄屏可用键盘上传、录入两点标定和已知长度', true);
}
