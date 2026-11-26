# HANDOFF — 把本项目交给另一个 AI 继续开发

面向"换工具继续做"的交接说明。配套最高约束见 `AGENTS.md`，现状见 `PROJECT_STATE.md`，
发布事实见 `RELEASE.md`，遗留问题见 `REVIEW-15.md` §15 与 `AGENTS.md` §5。

---

## 1. 先做三步，再动手

```bash
# ① 装依赖并确认基线绿
npm ci
npm run typecheck && npm test          # 期望：0 错误；148/148

# ② 确认能跑浏览器验收（需要本机 Chrome/Edge/Chromium）
npm run dev -- --port 5173 --strictPort &
node scripts/verify05.mjs              # 期望：14/14

# ③ 读三份文档：AGENTS.md（规则）、PROJECT_STATE.md（现状）、REVIEW-15.md（缺陷与未修清单）
```

如果 ①② 有任何一项不过，**先修到绿**，不要在其上叠加新功能（这是项目的既有纪律）。

### 换机器后只需要设一个环境变量

所有浏览器验收脚本（`verify04`–`verify15`、`verify-live`、`verify-release`、`perf14`、`make-fixtures`）
的浏览器路径已改为读环境变量，默认值仍是 Windows 上的 Edge：

```bash
# macOS
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
# Linux
export CHROME_PATH="/usr/bin/chromium"
# Windows（默认即可，无需设置；非默认安装路径时同样可设）
```

未设置时脚本会退回默认 Edge 路径；若该路径不存在，puppeteer 会明确报
`Browser was not found at the configured executablePath`，不会静默失败。

---

## 2. 打包内容说明

交给你的压缩包（`graphmind-ai-v1.0.0-source.zip` 或 `graphmind-ai-v1.0.0-full.zip`）包含：

| 内容 | 是否包含 | 说明 |
| --- | --- | --- |
| `src/`、`tests/`、`scripts/`、`index.html`、`vite.config.ts`、`tsconfig.json`、`package*.json` | 是 | 全部源码与验收脚本 |
| 所有 `*.md` 文档与 `ARTIFACTS_*.txt` 原始实测输出 | 是 | 开发证据链，勿删 |
| `public/`（品牌 PNG 图标、`site.webmanifest`） | 是 | 可用 `node scripts/make-icons.mjs` 重新生成 |
| `tests/fixtures/`（识别测试图，约 9 MB） | 否（source 包） | 可再生：`node scripts/make-fixtures.mjs` |
| `node_modules/`、`dist/`、`.tmp/`、`vite-*.log` | 否 | 用 `npm ci` / `npm run build` 重建 |
| `.git/`（30 个提交 + 18 个标签） | 仅 full 包 | 阶段检查点：`phase-1-core` → `phase-13` → `review-15` → `review-15b` → `review-15c` → `v1.0.0` |

标签就是回滚点：`git checkout v1.0.0` 得到当前发布状态；`git checkout review-15c` 得到 0.17.0。

---

## 3. 项目当前事实（不要重复验证已有结论，但要遵守）

- 版本 **V1.0.0**，线上地址 https://graphmind-ai-tfl35528vdc.qoder.zone （`access_mode=public`，无需登录）。
- 内容量：18 个教学模型（9 解析图元 + 9 单元复体）、14 道题库（基础 4 / 进阶 5 / 挑战 5）。
- 验收基线：单元 148/148、浏览器 172 项、公网匿名全流程 42 项、性能 11 项、独立复核各项见 `AGENTS.md` §3 表格。
- 冻结范围（未经完整测试不得改动）见 `AGENTS.md` §4；已知限制与待办见 `AGENTS.md` §5。
- 未启用能力必须保持"明确标注 + 不发起注定失败的请求"：`src/core/version.ts` 的 `CLOUD_TUTOR_ENABLED = false`。

---

## 4. 离开 Qoder 后会失去什么（重要）

| 能力 | 在其他 AI 上 | 处理方式 |
| --- | --- | --- |
| **Qoder Sites 发布**（`prepare_site` / `publish_site` / 访问策略 / 站点状态查询） | **不可用**（Qoder 专属 MCP） | 两种做法：① 继续在 Qoder 里做发布，其他 AI 只负责代码与测试；② 把 `npm run build` 的 `dist/` 部署到别的静态托管（需自行开启 SPA 回退）。**不要在其他工具里声称已发布**。 |
| 站点标识文件 `.GraphMind AI 智绘.qoder.site` | 由 Qoder 维护，**不要手改** | 内含 projectId/siteId/releaseId/artifactSha256（无密钥）。回滚与验收记录引用它，见 `RELEASE.md`。 |
| 公网匿名验收脚本 `verify-live.mjs` / `verify-release.mjs` | 可用（只要站点在线） | 它们直连公网 URL，不依赖 Qoder；改动后请在 Qoder 发布新版本再跑。 |
| Qoder Knowledge / Canvas / 内置浏览器截图 | 不可用 | 项目本来就不依赖；验证一律用 `verify*` 脚本的 DOM/数值断言。 |
| 云端服务（Cloud Agents / Functions / 数据库） | 本来就未开通（`backend.status=disabled`） | 保持离线规则讲解与本地 CV 识别的现状；若要接入，先获得授权再改 `CLOUD_TUTOR_ENABLED`。 |

其他注意点：

- 仓库内**没有任何密钥或用户隐私数据**（`tests/phase16.test.ts` 有断言保护），可以放心上传到外部工具。
- 学习数据只写浏览器 `localStorage`，无服务端存储，迁移不影响用户数据。
- `tests/fixtures/` 与 `dist/` 都可再生，不必版本化。

---

## 5. 推荐给下一个 AI 的开场提示词（可直接复制）

```
你在接手一个已经正式发布（V1.0.0）的项目。请先读仓库根目录的 AGENTS.md（最高约束）、
PROJECT_STATE.md（现状）、REVIEW-15.md（三轮严格复审的缺陷与未修清单）、RELEASE.md（发布事实与回滚）。

必须遵守：
1) 所有功能、算法、数据都必须真实可运行；禁止虚假按钮、模拟结果、伪造测试数据、未经验证的宣传。
2) 三维模型、二维投影、逐笔动画、标准答案必须共享同一几何数据源，不允许第二套数据。
3) 改动前先跑基线：npm ci && npm run typecheck && npm test（期望 148/148），
   再按 AGENTS.md §3 的命令跑相关 verify 脚本；基线不过先修到绿。
4) 不得破坏 AGENTS.md §4 的冻结范围；要动冻结项必须先改/加测试断言，再实现，再全量回归并记录。
5) 多解问题不得强行给唯一答案；不确定的工程图学结论必须验证。
6) 文档里的每个数字都要能复算；无法在本环境验证的项（如真机 iPhone Safari）必须明确标注"未测"。
7) 每完成一个阶段：更新 CHANGELOG.md / PROJECT_STATE.md / TEST_REPORT.md，建立 git 提交与标签。
8) 需要作者决策的事（改变发布范围、开通外部服务、删除已验收功能、重建项目）必须先问我。

本轮任务：<在这里写你要它做的事，例如"实现剖视图与 GB 剖面线"或"把排版收敛到 8 档字号令牌">
```

---

## 6. 建议的下一步（按增益/成本排序，摘自 REVIEW-15.md §15）

1. 真机 iPhone Safari / macOS Safari 验收并回填 `PERFORMANCE.md` §7 清单（唯一能补上"手机正常打开"真证的步骤）。
2. 求解器召回扩展：新增"多挖除体组合"或深度切片族，门槛是 `npx tsx scripts/audit15-recall.ts` 指标提升且伪候选保持 0。
3. 曲面采样/容差带的彻底方案（先解决 `slotted-cylinder` 相切弧的稳定性，再谈自适应步长）。
4. 剖视图与 GB 剖面线（教学价值高，但会改变投影与判题集合，属冻结项，需先加断言）。
5. 排版令牌化收敛（22 档 → 8 档），需回归 `verify12`/`verify13` 的阈值断言。
