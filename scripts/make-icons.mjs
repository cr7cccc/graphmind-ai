/**
 * 品牌图标栅格化（正式发布用）：把内联 SVG 品牌标记渲染为真实 PNG 资源。
 * iPhone Safari 的“添加到主屏幕”与标签图标只认 apple-touch-icon.png（不读 SVG 图标），
 * 因此 V1.0.0 必须提供 PNG，而不是只在文档里声称“有图标”。
 *
 * 几何与 index.html / App.tsx 中的品牌标记完全一致（同一组路径坐标）。
 * 运行：node scripts/make-icons.mjs
 */
import { deflateSync } from 'node:zlib';
import { writeFileSync, mkdirSync } from 'node:fs';

const VB = 32; // SVG viewBox 边长
const RADIUS = 7; // 圆角半径（viewBox 单位）
const BG = [0x0f, 0x1b, 0x2d];
const LAYERS = [
  {
    color: [0x4d, 0xa3, 0xff],
    width: 2,
    segs: [
      [[16, 5], [26, 10.5]],
      [[26, 10.5], [26, 21.5]],
      [[26, 21.5], [16, 27]],
      [[16, 27], [6, 21.5]],
      [[6, 21.5], [6, 10.5]],
      [[6, 10.5], [16, 5]],
    ],
  },
  {
    color: [0xff, 0x6b, 0x4a],
    width: 2,
    segs: [
      [[6, 10.5], [16, 16]],
      [[16, 16], [26, 10.5]],
      [[16, 16], [16, 27]],
    ],
  },
];

function distToSeg(px, py, [ax, ay], [bx, by]) {
  const dx = bx - ax, dy = by - ay;
  const l2 = dx * dx + dy * dy;
  const t = l2 ? Math.max(0, Math.min(1, ((px - ax) * dx + (py - ay) * dy) / l2)) : 0;
  return Math.hypot(px - (ax + dx * t), py - (ay + dy * t));
}

/** 圆角矩形覆盖度（1 = 在内，0 = 在外，边缘用 0.5 单位羽化） */
function roundedCoverage(x, y, size, r) {
  if (x < 0 || y < 0 || x > size || y > size) return 0;
  const cx = Math.max(r, Math.min(size - r, x));
  const cy = Math.max(r, Math.min(size - r, y));
  const edge = Math.min(x, y, size - x, size - y);
  if (edge >= r) return 1;
  return Math.max(0, Math.min(1, r + 0.5 - Math.hypot(x - cx, y - cy)));
}

function render(size, ss = 3) {
  const rgba = new Uint8Array(size * size * 4);
  const k = VB / size;
  for (let py = 0; py < size; py++) {
    for (let px = 0; px < size; px++) {
      let aSum = 0, rSum = 0, gSum = 0, bSum = 0;
      for (let sy = 0; sy < ss; sy++) {
        for (let sx = 0; sx < ss; sx++) {
          const vx = (px + (sx + 0.5) / ss) * k;
          const vy = (py + (sy + 0.5) / ss) * k;
          const cov = roundedCoverage(vx, vy, VB, RADIUS);
          aSum += cov;
          if (cov === 0) continue;
          let c = [BG[0], BG[1], BG[2]];
          for (const layer of LAYERS) {
            const half = layer.width / 2;
            let d = Infinity;
            for (const seg of layer.segs) d = Math.min(d, distToSeg(vx, vy, seg[0], seg[1]));
            const a = Math.max(0, Math.min(1, half + 0.35 - d));
            if (a > 0) c = c.map((v, i) => v + (layer.color[i] - v) * a);
          }
          rSum += c[0];
          gSum += c[1];
          bSum += c[2];
        }
      }
      const n = ss * ss;
      const i = (py * size + px) * 4;
      const alpha = aSum / n;
      rgba[i] = Math.round(alpha > 0 ? rSum / aSum : 0);
      rgba[i + 1] = Math.round(alpha > 0 ? gSum / aSum : 0);
      rgba[i + 2] = Math.round(alpha > 0 ? bSum / aSum : 0);
      rgba[i + 3] = Math.round(alpha * 255);
    }
  }
  return rgba;
}

/* ---------- 最小 PNG 编码（RGBA、非交错、每行 filter=0） ---------- */
const CRC_TABLE = (() => {
  const t = new Int32Array(256);
  for (let n = 0; n < 256; n++) {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    t[n] = c;
  }
  return t;
})();

function crc32(buf) {
  let c = 0xffffffff;
  for (let i = 0; i < buf.length; i++) c = CRC_TABLE[(c ^ buf[i]) & 0xff] ^ (c >>> 8);
  return (c ^ 0xffffffff) >>> 0;
}

function chunk(type, data) {
  const len = Buffer.alloc(4);
  len.writeUInt32BE(data.length);
  const body = Buffer.concat([Buffer.from(type, 'ascii'), data]);
  const crc = Buffer.alloc(4);
  crc.writeUInt32BE(crc32(body));
  return Buffer.concat([len, body, crc]);
}

function encodePng(size, rgba) {
  const stride = size * 4 + 1;
  const raw = Buffer.alloc(size * stride);
  for (let y = 0; y < size; y++) {
    raw[y * stride] = 0;
    rgba.copyBytes ? rgba.copyBytes(new Uint8Array(raw.buffer, y * stride + 1, size * 4))
      : Buffer.from(rgba.buffer, y * size * 4, size * 4).copy(raw, y * stride + 1);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(size, 0);
  ihdr.writeUInt32BE(size, 4);
  ihdr[8] = 8;
  ihdr[9] = 6;
  return Buffer.concat([
    Buffer.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]),
    chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw, { level: 9 })),
    chunk('IEND', Buffer.alloc(0)),
  ]);
}

mkdirSync('public', { recursive: true });
for (const [name, size] of [['favicon.png', 64], ['apple-touch-icon.png', 180], ['icon-512.png', 512]]) {
  const png = encodePng(size, render(size));
  writeFileSync(`public/${name}`, png);
  console.log(`public/${name}  ${size}×${size}  ${(png.length / 1024).toFixed(1)} KB`);
}
