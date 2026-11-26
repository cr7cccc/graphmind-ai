# PERFORMANCE — 阶段13 跨设备适配与性能实测

版本：0.14.0 · 日期：2026-11-25 · 测量环境：Windows 11 (10.0.26300) x64 + headless Edge（SwiftShader 软件 WebGL）

## 0. 测量边界（先说清测了什么、没测什么）

- **已测**：模拟视口（390×844 / 844×390 / 768×1024 / 1440×900，deviceScaleFactor 2–3，`isMobile`+`hasTouch`）；本地 `vite preview` 生产包的真实性能计时、真实 HTTP 资源传输、Web Worker 分块、缓存计数、GPU 资源计数。工具：`scripts/perf14.mjs`（生产性能）与 `scripts/verify14.mjs`（跨设备适配）。
- **未测**：**真机 iPhone Safari、macOS Safari、Windows 真机 Chrome/Edge 手感**。本机为 Windows，无 iOS 设备与 Safari 内核，因此不提供任何 Safari 实测数字，iPhone 相关结论均来自 Chromium 移动视口模拟 + 代码能力核查（`env(safe-area-inset)`、`touch-action`、`PointerEvent`、经典 Worker 等标准特性的使用情况）。真机验收清单见本文第 7 节，需参赛队用 iPhone 与 Mac 逐项复核。
- 帧率数值来自 headless 采样，未受浏览器帧率上限约束（headless rAF 可达 164–200fps），因此**只用于判断“是否存在帧瓶颈”，不作为真机流畅度宣传**。未运行 Lighthouse（无该工具链接入），不给出 Lighthouse 分数。

## 1. 分块与传输（生产构建实测）

构建产物（`npm run build`，vite 6.4.6 / target es2020）：

| 分块 | 原始 | gzip | 说明 |
| --- | --- | --- | --- |
| index.html | 1.40 kB | 0.90 kB | — |
| assets/index-*.js | 345.73 kB | 116.46 kB | 应用外壳 + 九大引擎 + 几何内核（0.17.0 含挖除搜索与中心线派生） |
| assets/vendor-three-*.js | 524.66 kB | 135.26 kB | three 0.170 + three-mesh-bvh（内核依赖 BufferGeometry/Ray/BVH） |
| assets/vendor-react-*.js | 51.12 kB | 18.05 kB | react 19 + react-dom + router 7 |
| assets/WorkbenchPage-*.js | 70.70 kB | 24.95 kB | 工作台路由分块（含题库题面与助手错因接线） |
| assets/ModelViewer-*.js | 52.46 kB | 15.05 kB | 三维查看器 UI 分块 |
| assets/RecognizePage-*.js | 18.53 kB | 8.31 kB | 识别校正 |
| assets/PracticePage-*.js | 16.47 kB | 6.67 kB | 绘图练习 |
| assets/SolverPage-*.js | 7.72 kB | 3.20 kB | 求解工作台 |
| assets/RecordsPage-*.js | 8.52 kB | 2.97 kB | 学习记录（0.15.0 并入作画判题与题库进度） |
| assets/HelpPage-*.js | 4.27 kB | 2.21 kB | 帮助 |
| assets/solver.worker-*.js | 207.76 kB | 65.81 kB | 求解 Worker（自带引擎副本，首次求解才请求） |
| assets/index-*.css | 57.36 kB | 11.08 kB | 含 0.15.0 复审视觉修正层 |

与阶段12（单文件 917.07 kB / gzip 267.77 kB）对比：总字节基本不变（三方库无法从首屏移除，因为几何内核 `core/solid.ts`、`meshBuilders.ts`、`cells/mesh.ts` 直接使用 three 的 `BufferGeometry/Ray`），但**分块化后应用代码与三方库分离**：回访时三方分块走 HTTP 缓存，实测二次进入工作台 JS 再传输仅 1 KB（首次 285 KB）。

首屏与导航（本地 preview，冷缓存）：

- 首页冷加载：`DOMContentLoaded` 82ms，`load` 82ms，FCP 784–808ms（headless 记录 FCP 偏晚，真机需复核），传输 296 KB（5 个请求）。
- 首屏**不请求**三维查看器分块与其他页面分块；`networkidle0` 后再等待 800ms 采样，此时仅多出被空闲预热的 `WorkbenchPage(23KB)`（perf14 断言：ModelViewer/Solver/Recognize/Practice/Records/Help 分块 0 命中）。真正进入工作台时才新增 `ModelViewer(15KB)`；若未经过预热，则工作台分块也在进入时才请求。
- 首屏空闲后预热工作台分块（`requestIdleCallback`，超时 4s 兜底 `setTimeout`）；导航链接 `onPointerDown` 预取对应分块——实测在首页指针按下“求解”后、URL 仍为 `/` 时 SolverPage 分块已被请求（perf14）。

## 2. 计算复用

- **几何结果缓存**：`GeometryEngine.buildBundle` 以 `specId|排序后参数` 为键的 LRU（容量 12），计数经 `window.__GM_CACHE__()`（只读、生产保留）实测：进入工作台 `{hits:0,misses:1}` → 切 3 道新题 `{hits:0,misses:3,size:3}` → 回到首题 `{hits:1,misses:3}`，重复参数不再重算网格与投影。
- **投影记忆**：`core/exercise.ts` 的 `extractView` 用 WeakMap 按 drawing 实例缓存视图抽取结果，求解/练习页对同一图纸反复取图不再重复投影。
- **计划复用**：WorkbenchPage 单一 `draftPlan` memo，同时供逐笔播放器与教学助手上下文使用，避免同一几何二次编排。
- **渲染减少**：DrawingPanel / StepsBar / TutorPanel / DraftPlayer / ModelViewer 全部 `memo`；opts 以字段级依赖重设图纸。

## 3. 动画与渲染帧成本

- `visibilitychange` 时 `DrawingView` / `DraftView` 取消 rAF，回前台仅在播放态恢复（隐藏页零帧成本）。
- 逐笔动画 rAF 采样：开发构建 164fps（70 帧）、生产构建 200fps（60 帧）——headless 无帧率上限，结论仅为“动画不阻塞、无长任务”。
- 求解期间主线程帧间隔最大 **5ms**（20 帧采样），`longtask` 观察器 0 条记录：重投影搜索已移出主线程。

## 4. 长任务：Worker 化 + 进度 + 取消 + 超时

- 新增 `src/app/solverRunner.ts` + `src/app/workers/solver.worker.ts`：`ThirdViewSolver`（纯逻辑、无 DOM）在 Worker 中运行，节流回报进度（每 50 候选或 100ms）。
- 取消：`worker.terminate()` 立即中止（实测中断后消息为“求解已取消（已评估 72 个候选）”）；组件卸载自动取消。
- 降级：环境无 Worker、Worker 出错或结果不可结构化克隆时，自动回退主线程按预算求解，界面文案如实显示“本环境无 Worker，已在主线程按预算求解”，不假装后台执行。
- 预算仍由引擎保证：`maxCandidates` / `maxMs` 超限 → `budgetExhausted=true`、`exhausted=false`，结论范围说明随之变化（阶段06 语义不变）。
- 求解工作台与图片识别页共用该封装（verify06 9/9、verify09 12/12 复跑通过）。

## 5. 跨设备适配实测（verify14 13/13）

| 视口 | 横向溢出 | 布局结论 | 实测数据 |
| --- | --- | --- | --- |
| 390×844（dpr3, touch） | 无（sw=cw=390） | 单面板 + `.wb-panes` 分段切换（三维/二维/教学/练习） | 切“二维”后 `{twoD:true, threeD:false, bottom:false}`；触控目标抽查 0 例不达标（≥40 高 / ≥32 宽）；竖向三维视口高 388px |
| 844×390 横屏 | 无（sw=cw=844） | 横屏媒体查询提高三维视口占比 | 三维视口高 242px |
| 768×1024 | 无 | 题库 2 列；工作台仍单列不溢出 | `grid-template-columns` 实测 2 列 |
| 1440×900 | — | 保留多面板工作台 | `.wb-panes` display:none；`wb-layout` 3 列；三维/二维/底部三卡同现 |

练习画布：`＋/−` 按钮实测 viewBox `0 0 40 40 → 0 0 32 32`；双指捏合（两个 touch pointer 拉距）改变 viewBox（本阶段补齐 `onPointerMove` 的捏合分支——原实现只记录不消费，属真实缺陷）；`onPointerCancel/onPointerLeave` 清理指针表，避免残留指针导致误触发。画布 `touch-action: none`，安全区通过 `env(safe-area-inset-*)` 适配顶栏/底部控制条。

## 6. 其他核查

- 图片上传统一降采样至最长边 1200px（`RecognizePage.MAX_DIM`），体积上限 8MB，超限即时反馈（verify09 复跑）；识别为本地 CV，无网络请求。
- 三维资源：切题后 `memoryInfo()` geometries=17 / textures=0，无累积（阶段04 dispose 策略保持）。
- 弱网韧性：路由分块加载失败自动重试一次（间隔 400ms），仍失败由 ErrorBoundary 显示真实错误与“重试”；实测人为中断首次 WorkbenchPage 分块请求后，重试成功且工作台正常渲染。核心学习（题库、投影、动画、判题、规则讲解）全本地计算，网络失败不影响。
- 控制台：perf14 与 verify04–14 均无错误。

## 7. 真机验收清单（本机无法执行，需 iPhone / macOS 复核）

1. iPhone Safari（竖屏/横屏）：切换例题、拖动旋转三维、双指缩放、播放逐笔动画并切步、练习画布双指捏合与提交判题。
2. iPhone Safari：底部安全区不被手势条遮挡；`.wb-panes` 分段控件可点；无横向滚动。
3. macOS Safari：主题切换、SVG 导出、Web Worker 求解（若不支持则应显示主线程回退文案）、`color-mix()` 相关变量在旧版 Safari 的降级观感。
4. 公网 HTTPS 下首屏/切块耗时与帧率（建议真机 + 网络节流实测，不使用模拟数字）。

## 8. 已知性能限制

1. three.js 与 three-mesh-bvh 仍在首屏共享分块中（几何内核直接依赖其 `BufferGeometry/Ray`/BVH），未做“二维学习不加载三维库”的极限拆分。
2. 求解 Worker 分块自带引擎副本（约 66 KB gzip），首次求解才下载。
3. 帧率与加载数据来自 headless 模拟环境，不代表真机；Lighthouse 未运行。
4. 几何缓存容量 12（题库 12 题 + 候选载入），超出后按 LRU 淘汰；跨设备同步仍未实现（需账号体系）。

## 10. 公网 HTTPS 线上实测（0.17.0，站点已按授权切为 public）

工具：`node scripts/verify-live.mjs`（headless Edge 真实浏览器直连线上域名，非本地 preview）。

| 指标 | 实测值 | 说明 |
| --- | --- | --- |
| TTFB（首字节） | 186ms | 线上域名，本机出口带宽；两次运行 229ms / 186ms |
| FCP | 536ms | 首屏内容绘制（含首页真实统计渲染） |
| DOMContentLoaded | 430ms | |
| load | 444ms | |
| 首屏请求数 / 传输量 | 5 个 / 297 KB | index.html + index/css + vendor-react + vendor-three + 空闲预热的 WorkbenchPage |
| 首屏是否加载三维与其他路由分块 | 否 | ModelViewer / Recognize / Practice / Solver / solver.worker 均未出现 |
| 7 个深链（含 `?problem=GM-06`） | 全部 200 且渲染 | 公网 SPA 回退生效；curl 需带 `Accept: text/html`，否则回 404 |
| 线上求解 | status=unique、穷尽 true、走后台线程 | 与本地 perf14 一致，证明 Worker 在公网产物中正常装配 |
| 线上 390×844（dpr3, touch） | 无横向溢出（390/390），四面板切换器可用 | |
| 线上控制台 | 0 错误 | |

未测：真机 iPhone Safari / macOS Safari（本机无该内核），Lighthouse / 慢网节流仍未运行。
