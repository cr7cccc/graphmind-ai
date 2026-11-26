# RELEASE — V1.0.0 正式发布记录（阶段15）

## 1. 版本与发布标识

| 项 | 值 |
| --- | --- |
| 正式版本号 | **V1.0.0**（`src/core/version.ts` 的 `APP_VERSION`，与 `package.json`、`CHANGELOG.md` 顶部一致，由 `tests/phase16.test.ts` 断言） |
| 真实访问地址 | https://graphmind-ai-tfl35528vdc.qoder.zone |
| 发布时间（UTC） | 2026-11-26T10:39:15Z（publish 操作完成；线上资源与封面在 10:39:18Z 就绪） |
| projectId | `01a20cf9-9bc0-744b-af26-33c5412965f7` |
| siteId | `01a20cf9-9bc3-76d7-bd99-b9cac47aeb76` |
| deploymentId | `01a2176f-793c-72e7-bbcb-62e7b37e08ba` |
| releaseId | `01a21770-2672-7694-95ac-8b5679ae0847` |
| publishOperation | `01a21770-2672-76d5-b8df-1d15ff8392f6`（state=succeeded，committed=true） |
| actionId | `fafc8492-c0fd-4aa4-8fb7-ce3c86354600` |
| artifactSha256 | `1312b125d63239acfc6c97832b5999a3f40eee5e6ae2c3cfe640bc50fd1d8934` |
| indexSha256 | `48dacafd2b4af729acee11798d57db9eeca59a7548ad7285b56b8c7c8cd1f606` |
| 部署状态 | `lifecycle=active`，`governance_status=normal`，`access_mode=public`，`auth_integration_status=not_required`，`published:true` |
| 云端服务（Cloud Agents / Functions / 数据库） | `backend.status=disabled`，`capabilities=[]`，`database_access_model=""` → 应用不依赖任何云端服务，教学助手为本地规则讲解（`CLOUD_TUTOR_ENABLED=false`） |
| git 检查点 | 标签 `v1.0.0`（其前为 `review-15c` / `review-15b` / `review-15` / `phase-13`） |

## 2. 发布验收清单（逐项，含证据来源）

| 检查项 | 结论 | 证据 |
| --- | --- | --- |
| 生产环境资源与依赖正常 | 通过 | 线上入口分块 `assets/index-DYZZvonW.js` 与本地 `dist/` 同名同内容；`curl` 首页 200、入口分块 200（传输 115,589 B ≈ 构建报告 gzip 116.46 KB）；`vendor-three`、CSS、图标、manifest 全部 200 |
| 不依赖开发者电脑持续运行 | 通过 | 站点为 Qoder Sites 静态托管；页面加载请求中**无任何第三方域名**（verify-release 断言 third-party 请求数=0）；本机 dev/preview 服务器与线上访问互不影响 |
| 关键页面与静态资源可加载 | 通过 | `verify-live` 19/19：`/`、`/workbench`、`/problems`、`/solver`、`/recognize`、`/practice?problem=GM-06`、`/records`、`/help` 全部 200 且渲染 |
| 无需登录即可进入完整教学示例 | 通过 | `verify-release` 42/42：新建浏览器上下文（cookie 数=0）在 iPhone UA 与桌面 UA 下均完成 首页 → 题库选 GM-13 → 载入工作台 → 触摸/鼠标旋转三维（canvas 截图字节差 37,906 / −25,053）→ 第三视图（粗实线 4、虚线 4、中心线 4、标注 70/20/40/40）→ 逐笔动画播放（进度 0→255、末帧 4/4 条图线全部揭示）|
| 云端服务正式访问权限 | 已核实为未开通 | `get_site`：`backend.status=disabled`。据此在发布版**显式关闭**云端调用路径，界面标注“本版本未启用云端服务（Cloud Agents 未获开通授权）”；`verify-release` 断言云端关闭时不产生失败请求噪声 |
| 服务异常时核心离线教学可用 | 通过 | 拦截并 abort 一切 `functions/api/cloud` 类请求后：图纸 44 条图线、三维 canvas 正常；教学助手仍给出基于真实几何的虚线讲解；主流程无控制台错误 |
| 无前端密钥与私人信息泄露 | 通过 | `tests/phase16.test.ts` 对 index.html、manifest、TutorPanel、store、main、App 扫描密钥模式（sk-、Bearer、私钥头、AKIA、ghp_）为 0；生产分块内无 `127.0.0.1`/`localhost`；无 sourcemap；数据仅写本机 localStorage，无上报请求 |
| 手机与电脑均可正常打开 | 通过（模拟层面） | iPhone UA + 390×844 dpr3 触屏：无横向溢出、四面板切换器可用、触摸拖拽可旋转；桌面 1440×900 全流程同样通过。**真机 iPhone Safari 仍未测**（本机为 Windows，无 iOS 设备与 Safari 内核），见 §4 |
| 刷新与重新进入不失效 | 通过 | 深链 `/workbench?problem=GM-13` 刷新后题面仍为 GM-13、三维画布与图纸正常；线上 SPA 回退按 `Accept: text/html` 生效（注：`curl` 不带该头会拿到 404，浏览器不受影响） |
| 公开版本与最终验收版本一致 | 通过 | 线上“关于”对话框读出“版本 1.0.0”；入口分块文件名与本地构建一致；发布后未再改动 `src/`（仅改测试脚本与文档），故线上产物即验收产物 |

## 3. 冻结范围与发布后纪律

V1.0.0 冻结以下已验收能力，发布后不得做未经测试的重大改动；任何再提交都必须重跑 §5 的回归并把结果写进 TEST_REPORT：

- 几何内核（解析共形 + 单元复体 B-rep/拓扑审计）、第一角投影与线段排列、逐笔动画与末帧一致性、
  两视图求解器（含线坐标反演挖除搜索与轴序修正）、绘图练习判题（含中心线 0.35 权重）、
  14 道题库题目与分层（4/5/5）、图片识别与人工校正、离线教学助手、学习记录（本机）。
- 界面宣称数字（题数/模型数/自检项数/版本号）均由数据或 `src/core/version.ts` 派生，禁止写死。

## 4. 已知限制（公开版如实标注，不伪装）

1. 真机 iPhone Safari / macOS Safari 未实测：本环境无 iOS 设备与 Safari 内核。已用 iPhone UA、
   390×844 dpr3、`hasTouch` 与 CDP 可信触摸事件做等价模拟；`apple-touch-icon.png` 已提供（iOS 主屏幕图标）。
2. 云端 AI 讲解与图片识别后端未开通（`backend.status=disabled`），教学助手为本地规则讲解；
   需要云端能力时必须先获得开通授权，再把 `CLOUD_TUTOR_ENABLED` 置为 true。
3. 求解器召回边界：教材型“任意位置矩形腔/槽”实测 75%–83%；多个空腔组合的随机形体仍返回 `unsupported`。
4. 几何范围：不支持剖视图、相贯线、斜面投影与任意曲面；曲线以 96 段折线离散。
5. 学习数据仅存本机 localStorage，不跨设备同步；清除浏览器数据即丢失。
6. 未运行 Lighthouse 与真机网络节流，因此不提供任何性能评分类宣称；PERFORMANCE.md 只记录本机实测数字。
7. 托管平台会在页面注入 Qoder Sites 水印徽标（约 57 KB 脚本，可手动关闭）：属平台行为，非本作品功能，
   访问者首次打开会看到它。

## 5. 回归与验收命令（可复现）

```bash
npm ci
npm run build                     # 类型检查 + 生产构建
npm test                          # 单元与集成 148 项（含 phase16 发布完整性 9 项）
node scripts/verify04.mjs         # …依次 verify05…verify15（需 npm run dev）
node scripts/perf14.mjs           # 生产包性能（需 npm run preview）
npx tsx scripts/audit15.ts        # 独立复核（自写射线求交 oracle + 随机压力 + 判题变形）
npx tsx scripts/audit15-recall.ts # 求解器教材型召回基准
node scripts/verify-live.mjs      # 公网线上验收（19 项）
node scripts/verify-release.mjs   # 公网匿名全流程验收（42 项：iPhone UA + 桌面 + 降级 + 版本）
```

## 6. 回滚方式

站点历史 draft 不可变，回滚 = 用旧代码重新构建并**发布一次新的 draft**（不是修改线上文件）：

1. `git fetch --tags && git checkout <要回滚到的标签>`（例如 `v1.0.0` 出问题时回到 `review-15c`，即 0.17.0）。
2. `npm ci && npm run build`。
3. 用**新的 actionId** 对同一 projectId `01a20cf9-9bc0-744b-af26-33c5412965f7` 执行
   `prepare_site`（webDirectory=dist、spa=true、不带 functionDirectory）；若返回 `descriptorStatus=pending`，
   保持同一 actionId 与完全相同输入重试至 `written`。
4. `publish_site(actionId)` → `get_publish_status(actionId)` 验证 `published:true` 且
   `operation.state=succeeded`，并核对 `artifactSha256` 变化。
5. 复跑 `node scripts/verify-live.mjs` 与 `node scripts/verify-release.mjs` 确认回滚后功能正常。
6. 在 PROJECT_STATE.md 追加回滚记录（版本号、时间、新旧 releaseId/artifactSha256、原因）。
