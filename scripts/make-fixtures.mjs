/**
 * 生成阶段09 真实测试图片（可复现）：
 *  - scan.png   清晰扫描图：cell-notch 标准三视图矢量光栅化（白底黑线，含虚线）
 *  - phone.jpg  手机拍摄图：同图旋转 2.5° + 高斯噪声 + JPEG 压缩 + 轻模糊
 *  - scope.png  超出支持范围：cylinder 三视图（含圆弧轮廓）
 * 运行：node scripts/make-fixtures.mjs （需先 npm run dev）
 */
import puppeteer from 'puppeteer-core';
import fs from 'node:fs';
import path from 'node:path';
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const EDGE = process.env.CHROME_PATH ?? 'C:\\Program Files (x86)\\Microsoft\\Edge\\Application\\msedge.exe'; // 跨机器运行：用 CHROME_PATH 指向本机 Chrome/Edge/Chromium

// 通过 tsx 注册读取 TS 引擎
require('tsx/cjs');
const { buildBundle } = require('../src/engines/GeometryEngine.ts');
const { ALL_MODEL_LIBRARY, defaultParams } = require('../src/core/library.ts');

function svgOf(specId) {
  const spec = ALL_MODEL_LIBRARY.find((s) => s.id === specId);
  const d = buildBundle(spec, defaultParams(spec)).drawing;
  const S = 2;
  const W = Math.ceil(d.width * S);
  const H = Math.ceil(d.height * S);
  let body = '';
  for (const s of d.strokes) {
    const pts = s.points.map((p) => `${(p.x * S).toFixed(1)},${(p.y * S).toFixed(1)}`).join(' ');
    const dash = s.type === 'hidden' ? ' stroke-dasharray="10 6"' : s.type === 'center' ? ' stroke-dasharray="18 6 4 6"' : '';
    const w = s.type === 'visible' ? 3 : 1.6;
    body += `<polyline points="${pts}" fill="none" stroke="#101418" stroke-width="${w}"${dash}/>`;
  }
  return `<svg xmlns="http://www.w3.org/2000/svg" width="${W}" height="${H}" viewBox="0 0 ${W} ${H}"><rect width="${W}" height="${H}" fill="#ffffff"/>${body}</svg>`;
}

const browser = await puppeteer.launch({ executablePath: EDGE, headless: 'new', args: ['--no-sandbox', '--enable-unsafe-swiftshader'] });
const page = await browser.newPage();
await page.goto('about:blank');

async function raster(svg, opts = {}) {
  return page.evaluate(async (svg, opts) => {
    const img = new Image();
    const url = 'data:image/svg+xml;base64,' + btoa(unescape(encodeURIComponent(svg)));
    await new Promise((res, rej) => { img.onload = res; img.onerror = rej; img.src = url; });
    const c = document.createElement('canvas');
    c.width = img.width;
    c.height = img.height;
    const ctx = c.getContext('2d');
    ctx.fillStyle = '#fff';
    ctx.fillRect(0, 0, c.width, c.height);
    if (opts.rotate) {
      ctx.translate(c.width / 2, c.height / 2);
      ctx.rotate((opts.rotate * Math.PI) / 180);
      ctx.drawImage(img, -img.width / 2, -img.height / 2);
      ctx.setTransform(1, 0, 0, 1, 0, 0);
    } else {
      ctx.drawImage(img, 0, 0);
    }
    if (opts.noise) {
      const d = ctx.getImageData(0, 0, c.width, c.height);
      for (let i = 0; i < d.data.length; i += 4) {
        const n = (Math.random() - 0.5) * opts.noise;
        d.data[i] += n; d.data[i + 1] += n; d.data[i + 2] += n;
      }
      ctx.putImageData(d, 0, 0);
    }
    return c.toDataURL(opts.jpeg ? 'image/jpeg' : 'image/png', opts.jpeg ? 0.62 : undefined);
  }, svg, opts);
}

const dir = path.resolve('tests/fixtures');
fs.mkdirSync(dir, { recursive: true });

const scan = await raster(svgOf('cell-notch'));
fs.writeFileSync(path.join(dir, 'scan.png'), Buffer.from(scan.split(',')[1], 'base64'));

const phone = await raster(svgOf('cell-notch'), { rotate: 2.5, noise: 26, jpeg: true });
fs.writeFileSync(path.join(dir, 'phone.jpg'), Buffer.from(phone.split(',')[1], 'base64'));

const scope = await raster(svgOf('cylinder'));
fs.writeFileSync(path.join(dir, 'scope.png'), Buffer.from(scope.split(',')[1], 'base64'));

// 超体积文件（9MB，伪 PNG 头）用于体积限制反馈测试
fs.writeFileSync(path.join(dir, 'oversize.png'), Buffer.concat([Buffer.from([0x89, 0x50, 0x4e, 0x47]), Buffer.alloc(9 * 1024 * 1024 - 4, 7)]));
// 格式不支持文件
fs.writeFileSync(path.join(dir, 'notes.txt'), 'not an image');

console.log('fixtures written:', fs.readdirSync(dir).join(', '));
await browser.close();