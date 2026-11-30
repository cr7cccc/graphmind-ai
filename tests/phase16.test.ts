/**
 * 阶段15 发布完整性测试（V1.0.0）：把“发布前检查清单”里可自动化的条目固化为断言，
 * 使公开版本与验收版本一致，并防止发布后再引入未经测试的改动。
 */
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFileSync, existsSync } from 'node:fs';
import { fileURLToPath } from 'node:url';
import { APP_VERSION, SELFTEST_ITEM_COUNT, CLOUD_TUTOR_ENABLED } from '../src/core/version';
import { BANK } from '../src/engines/ProblemBank';
import { ALL_MODEL_LIBRARY, CELL_MODEL_LIBRARY } from '../src/core/library';
import { LINE_WEIGHT } from '../src/engines/PracticeJudge';

const root = fileURLToPath(new URL('../', import.meta.url));
const read = (rel: string) => readFileSync(root + rel, 'utf8');

test('发布元数据完整：标题/品牌/描述/主题色/安全区/图标/分享卡片', () => {
  const html = read('index.html');
  assert.match(html, /<title>GraphMind AI · 智绘 — 智能工程图学教学平台<\/title>/);
  assert.match(html, /lang="zh-CN"/);
  assert.match(html, /name="description" content="[^"]{80,}/, '页面描述必须实质说明能力');
  assert.match(html, /viewport-fit=cover/, 'iOS 安全区依赖 viewport-fit=cover');
  assert.match(html, /name="theme-color"/);
  assert.match(html, /property="og:title"/);
  assert.match(html, /property="og:description"/);
  assert.match(html, /property="og:image" content="\.\/icon-512\.png"/);
  assert.match(html, /rel="apple-touch-icon" sizes="180x180" href="\.\/apple-touch-icon\.png"/);
  assert.match(html, /rel="manifest" href="\.\/site\.webmanifest"/);
  assert.match(html, /<noscript>.*本地.*<\/noscript>/s);
  assert.doesNotMatch(html, /127\.0\.0\.1|localhost:\d+/, '模板不得写死开发服务器地址');
});

test('构建产物自洽：入口与全部本地资源存在，不引用开发服务器或源码路径', () => {
  const distDir = root + 'dist/';
  if (!existsSync(distDir + 'index.html')) return; // 未构建时跳过（npm run build 后必查）
  const html = read('dist/index.html');
  assert.doesNotMatch(html, /src="\/src\//, '产物不得引用源码路径');
  assert.doesNotMatch(html, /127\.0\.0\.1|localhost:\d+/, '产物不得引用开发服务器');
  const refs = [...html.matchAll(/(?:src|href)="(\.\/[^"]+)"/g)].map((m) => m[1]);
  assert.ok(refs.length >= 4, `产物引用数 ${refs.length}`);
  for (const r of refs) {
    if (r.startsWith('./assets/') || r.startsWith('./favicon') || r.startsWith('./apple-touch') || r.startsWith('./icon-') || r.startsWith('./site.webmanifest')) {
      assert.ok(existsSync(distDir + r.slice(2)), `产物缺失资源：${r}`);
    }
  }
  // 资源必须全部同源（无 CDN、无第三方域名）
  assert.doesNotMatch(html, /https?:\/\/(?!graphmind-ai)[a-z0-9.-]+\/assets/i);
  const external = [...html.matchAll(/(?:src|href)="(https?:\/\/[^"]+)"/g)].map((m) => m[1]).filter((u) => !u.startsWith('data:'));
  assert.equal(external.length, 0, `存在外部依赖：${external.join(', ')}`);
});

test('静态图标资源真实存在且为合法 PNG', () => {
  const files = [
    ['public/favicon.png', 64, 6],
    ['public/apple-touch-icon.png', 180, 2],
    ['public/icon-512.png', 512, 6],
    ['public/icon-maskable-512.png', 512, 2],
  ] as const;
  for (const [rel, size, colorType] of files) {
    assert.ok(existsSync(root + rel), `${rel} 缺失`);
    const buf = readFileSync(root + rel);
    assert.equal(buf.subarray(0, 8).toString('hex'), '89504e470d0a1a0a', `${rel} 不是 PNG`);
    const w = buf.readUInt32BE(16), h = buf.readUInt32BE(20);
    assert.equal(w, size, `${rel} 宽度 ${w}`);
    assert.equal(h, size, `${rel} 高度 ${h}`);
    assert.equal(buf[25], colorType, `${rel} 的 PNG 色彩类型与平台要求不一致`);
  }
});

test('site.webmanifest 合法且指向存在的图标（start_url 相对，可子路径托管）', () => {
  const raw = read('public/site.webmanifest');
  const m = JSON.parse(raw);
  assert.equal(m.start_url, './');
  assert.equal(m.scope, './');
  assert.equal(m.display, 'standalone');
  assert.equal(m.lang, 'zh-CN');
  assert.ok(m.icons.length >= 3);
  for (const ic of m.icons) assert.ok(existsSync(root + 'public/' + ic.src.replace('./', '')), `manifest 图标缺失：${ic.src}`);
});

test('旧托管服务保持关闭，教学助手仅在已配置文本 API 时请求模型', () => {
  assert.equal(CLOUD_TUTOR_ENABLED, false, 'V1.0.0 冻结项：Cloud Agents 未获授权，必须为 false');
  const src = read('src/app/components/TutorPanel.tsx');
  const gate = src.indexOf('if (!textReady)');
  assert.ok(gate > 0);
  assert.ok(src.indexOf('await requestAi', gate) > gate);
  assert.doesNotMatch(src, /\/functions\/v1/);
  assert.match(src, /离线规则讲解/);
});

test('前端无密钥与隐私信息泄露', () => {
  const patterns = [/sk-[A-Za-z0-9]{16,}/, /Bearer\s+[A-Za-z0-9._-]{20,}/, /-----BEGIN [A-Z ]*PRIVATE KEY-----/, /AKIA[0-9A-Z]{16}/, /ghp_[A-Za-z0-9]{20,}/];
  const files = ['index.html', 'public/site.webmanifest', 'src/app/components/TutorPanel.tsx', 'src/app/store.tsx', 'src/app/main.tsx', 'src/app/App.tsx'];
  for (const f of files) {
    const s = read(f);
    for (const p of patterns) assert.ok(!p.test(s), `${f} 命中敏感模式 ${p}`);
  }
  // 不收集个人身份信息：无表单类字段
  const app = read('src/app/App.tsx') + read('src/app/pages/HelpPage.tsx');
  assert.doesNotMatch(app, /name="(?:email|phone|idnumber)"/i);
});

test('版本单一来源：界面、package.json 与 CHANGELOG 一致', () => {
  const pkg = JSON.parse(read('package.json'));
  assert.equal(pkg.version, APP_VERSION, `package.json ${pkg.version} ≠ APP_VERSION ${APP_VERSION}`);
  const log = read('CHANGELOG.md');
  const top = /## \[(\d+\.\d+\.\d+)\]/.exec(log)?.[1];
  assert.equal(top, APP_VERSION, `CHANGELOG 顶部 ${top} ≠ ${APP_VERSION}`);
});

test('已验收核心功能冻结：题库/模型/判题权重/自检项数', () => {
  assert.equal(BANK.length, 14, '题库题数（V1.0.0 冻结）');
  assert.equal(BANK.filter((p) => p.tier === '基础').length, 4);
  assert.equal(BANK.filter((p) => p.tier === '进阶').length, 5);
  assert.equal(BANK.filter((p) => p.tier === '挑战').length, 5);
  assert.ok(BANK.filter((p) => p.targetView === 'front').length >= 2, '补画主视图题型不得回退');
  assert.equal(ALL_MODEL_LIBRARY.length, CELL_MODEL_LIBRARY.length + 9, '模型库构成（解析 9 + 单元复体）');
  assert.deepEqual(LINE_WEIGHT, { visible: 1, hidden: 1, center: 0.35 }, '判题权重不得随意改动');
  assert.equal(SELFTEST_ITEM_COUNT, 7);
});

test('帮助页限制说明面向使用者且与实现一致（不含测试环境术语）', () => {
  const src = read('src/app/pages/HelpPage.tsx');
  assert.doesNotMatch(src, /requestAnimationFrame|无头浏览器|自动化测试/, '限制说明不得写测试环境细节');
  assert.match(src, /默认使用离线规则讲解/);
  assert.match(src, /保存在本机/);
  assert.match(src, /不做猜测/);
  assert.match(src, /主动使用视觉模型时会发送当前图片预览/);
  assert.doesNotMatch(src, /status: '开发中'/, '发布版不得保留含糊的“开发中”标签');
});
