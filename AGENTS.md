# AGENTS.md — GraphMind AI 智绘（工程图学教学平台）

任何 AI 编码助手（Qoder / Claude Code / Codex / Cursor / Copilot 等）在本仓库继续开发前，**必须先读完本文件**。
本文件是项目的最高约束，与 `README.md`、`docs/archive/PROJECT_STATE.md`、`docs/archive/REVIEW-15.md`、`docs/archive/RELEASE.md` 配套使用。

---

## 0. 30 秒了解项目

- 产品：面向高校工程图学（画法几何）课程的交互式学习平台，参加 2026 Qoder 高校创造力大赛 · StudyHack 赛道。
- 品牌：`GraphMind AI` / 中文 `智绘` / 标语 `让每一条线，都有迹可循`。
- 当前版本：**V1.0.0（已正式发布）**，线上地址 https://graphmind-ai-tfl35528vdc.qoder.zone
- 技术栈：React 19 + TypeScript + Vite 6 + Three.js 0.170 + three-mesh-bvh + earcut；测试用 node:test + tsx + puppeteer-core（系统 Edge headless）。
- 运行环境：Node v24.x / npm 11.x（`package-lock.json` 已锁定，用 `npm ci`）。
- 核心主张：**统一几何数据源**——三维模型、标准三视图、逐笔动画、标准答案、判题反馈全部由同一几何内核算出，禁止第二套数据。

---

## 1. 不可协商的全局规则（作者原话，逐条有效）

1. 所有任务必须在同一项目及站点持续迭代；**未经作者明确授权，不得重建项目**。
2. 不得只输出设计建议，必须实际执行开发、修改、测试或交付任务。
3. **禁止虚假按钮、模拟识别结果、伪造测试数据、虚假功能，以及未经验证的技术宣传。**
4. 三维模型、二维投影、逐笔动画、标准答案必须共享统一几何数据源。
5. 每次修改前检查已有功能、依赖关系和历史开发记录，**不得破坏已通过验收的功能**。
6. 不确定的工程图学结论必须验证；遇到多解问题，**不得强行输出唯一答案**。
7. 优先保证核心功能可用、数学正确、交互稳定、公网部署成功。
8. 网站必须支持 Windows、macOS 及 iPhone 主流浏览器。
9. 禁止在前端暴露 API 密钥或用户敏感信息。
10. 每个阶段完成后实际运行能够执行的测试，记录修改内容、测试结果、未解决问题及下一阶段建议。
11. 在平台能力允许时维护 `README.md`、`docs/archive/PROJECT_STATE.md`、`CHANGELOG.md`、`docs/quality/TEST_REPORT.md`。
12. 每个阶段建立可恢复的版本检查点（git 提交 + 标签），保留真实开发证据。
13. 当前阶段未通过验收时优先修复，不得擅自进入后续阶段。
14. 遇到平台能力限制时，采用**真实可运行的降级方案**，不得假装已经实现。

### 本项目衍生的执行细则

- **数字必须可复算**：界面/文档里出现的任何数量（题数、模型数、测试项数、一致率、性能值）都必须来自真实计数或真实测量；
  写死数字的地方必须有测试断言保护（见 `tests/phase15.test.ts`、`tests/phase16.test.ts`）。
- **未验证就写"未验证"**：真机 iPhone/macOS Safari、Lighthouse、慢网节流等无法在本环境执行的验证，
  必须在文档中明确标注"未测"，不得用模拟结果冒充真机结论。
- **失败尝试也要记录**：改了但导致回归的方案要回退，并在 `CHANGELOG.md` / `docs/archive/REVIEW-15.md` 写明现象与原因
  （先例：可见性采样步长自适应破坏曲面容差带不变量 → 回退）。
- **诚实标注未启用能力**：云端大模型讲解、视觉识别后端、跨设备同步等未获授权/未实现的能力，
  界面必须显示"未启用/未支持"，且不得发起注定失败的请求（`CLOUD_TUTOR_ENABLED = false`）。
- **自我结论也要复核**：评审代理或自己临时脚本给出的结论，必须用源码或独立工具复算后才能写进文档
  （先例：两次错误归因被源码复算推翻，已在 `docs/archive/REVIEW-15.md` §9 撤回更正）。

---

## 2. 架构地图（改哪里、谁依赖谁）

```
src/core/            几何与投影内核（纯逻辑，无 DOM，可在 Node 直接测试）
  types.ts           坐标系与数据结构唯一定义点：X=长、Y=宽/深、Z=高；第一角投影
  primitives.ts      解析图元（长方体/圆柱/圆锥/球/棱柱/开槽圆柱/挤出体）
  meshBuilders.ts    共形网格构建（保证边界离散一致）
  solid.ts           Operation[] → 共形水密 SolidMesh（焊接顶点/一致定向/BVH）
  edges.ts           特征边提取（折痕边 + 轮廓边）与链化
  project.ts         正交投影 + 可见/隐藏分段（采样 + 共线简化）
  arrange2d.ts       精确线段排列：相交分割 / 深度遮挡复核 / 共线重合可见优先合并 / 重链化
  drawing.ts         三视图装配（布局偏移、投影连线、45° 转向、尺寸标注、逐笔顺序）
  centerlines.ts     解析图元的轴线/中心线特征
  cells/             单元复体引擎（整数网格占用为唯一真值 + 拓扑审计 + 中心线派生）
  draftplan.ts       可解释逐笔绘图计划（步骤/解释文本必须由几何量派生）
  exercise.ts        视图抽取与补图选择题数据
  normalize2d.ts     学生线段标准化
  imagecv.ts         本地确定性 CV：Otsu + Hough + 线型判别
  selftest.ts        浏览器内 7 项几何自检
  version.ts         APP_VERSION / SELFTEST_ITEM_COUNT / CLOUD_TUTOR_ENABLED 单一来源

src/engines/         引擎层（业务无关接口，供 UI 与测试共用）
  GeometryEngine.ts  统一构建入口 + LRU 缓存（命中统计可测）
  ProjectionEngine / ReconstructionEngine / AnimationEngine
  ThirdViewSolver.ts 两视图求第三视图：视觉壳 + 参数族 + 线坐标反演挖除 + 重投影验证 + 预算与取消
  PracticeJudge.ts   练习判题（逐点覆盖 + 权重 LINE_WEIGHT + 多解择优）
  ProblemBank.ts     14 道题库（模型/视图/答案/动画/干扰项全部实时派生）
  TutorEngine.ts     离线规则教学助手（八类上下文能力，只读约束）
  StorageService.ts  本机 localStorage 持久化（版本化 schema + 损坏容错）

src/ui/              框架无关渲染层（Viewer3D / DrawingView / DraftView，含 SVG 导出）
src/app/             React 应用（路由、页面、组件、store；页面与 ModelViewer 懒加载）
```

关键不变量（改动时必须保持）：

- 一条二维笔画的 `source3D` 与其 2D 点必须一一对应且投影一致（**≤0.01mm**）。
- 可见线不得与隐藏线共线重合（GB 可见优先）；同类型不得重复重合；不得有零长线。
- 三等关系必须精确：主/俯 `x` 同宽（长对正）、主/左 `h` 同高（高平齐）、俯 `h` = 左 `w`（宽相等）。
- 逐笔动画末帧 = 标准投影笔画集合（逐线一致），步骤覆盖不遗漏、不重复。
- 求解器只展示通过重投影验证的候选；未穷尽必须声明"结论仅在已搜索范围内成立"。
- 生产包不得含 DEV 调试钩子、source map、开发地址、密钥。

---

## 3. 命令与验收（改完必须跑）

```bash
npm ci
npm run typecheck                                   # tsc --noEmit，必须 0 错误
npm test                                            # 单元与集成 148 项
npm run build                                       # 生产构建（dist/）

npm run dev -- --port 5173 --strictPort &           # 下面浏览器脚本需要
node scripts/verify04.mjs   # 三维交互 23 项
node scripts/verify05.mjs   # 三视图投影 14 项
node scripts/verify06.mjs   # 两视图求解 9 项
node scripts/verify07.mjs   # 逐笔动画 12 项
node scripts/verify08.mjs   # 题库与演示 12 项
node scripts/verify09.mjs   # 上传识别校正 12 项（需 fixtures，见下）
node scripts/verify10.mjs   # 教学助手与离线降级 12 项
node scripts/verify11.mjs   # 绘图练习与纠错 12 项（含物理鼠标）
node scripts/verify12.mjs   # 视觉/可访问性/UX 14 项
node scripts/verify13.mjs   # 首页 Hero 与工程图网格 19 项
node scripts/verify14.mjs   # 跨设备视口矩阵 13 项
node scripts/verify15.mjs   # 学习闭环/讲解真实性/导出规范 20 项

npx tsx scripts/audit15.ts          # 独立复核（自写暴力射线求交 oracle + 随机压力 + 判题变形）
npx tsx scripts/audit15-recall.ts   # 求解器教材型召回基准（三种视图组合）
npm run preview -- --port 4173 &    # 生产包服务
node scripts/perf14.mjs             # 生产性能 11 项
node scripts/make-fixtures.mjs      # 重新生成识别测试图（tests/fixtures 可再生，未纳入打包）
python scripts/make-icons.py        # 从品牌主图导出 PNG 和 Windows ICO（需要 Pillow）
```

浏览器脚本依赖 **系统 Edge**（`puppeteer-core`，路径写死在各脚本顶部 `EDGE` 常量）；
在 macOS/Linux 上运行请改成对应浏览器可执行文件路径。headless 用 SwiftShader 跑 WebGL，
真机 GPU 表现不等同于此环境，不要据此宣称真机帧率。

### 当前基线（改动后不得倒退，除非有等价新证据）

| 指标 | 基线值 |
| --- | --- |
| 单元与集成 | 148/148 |
| 浏览器交互 verify04–15 | 172 项全通过 |
| 生产性能 perf14 | 11/11 |
| 独立复核：在库 18 模型可见性一致率 | 98.81%（0 条笔画错判） |
| 独立复核：40 个随机单元复体一致率 | 97.25%（0 错判、0 联动错指） |
| 布局/退化/虚实重合违规 | 0 |
| 求解候选独立复现两视图 | 18/18 通过，伪候选 0，含真解 9/9 |
| 教材型召回（任意位置矩形腔/槽） | 75% / 83% / 83% |
| 判题器规范作答误判 / 必判错漏判 | 0 / 0 |
| 首屏传输 | 5 请求 / 约 297 KB（gzip） |
| 求解期间主线程 | 20 帧最大间隔 5ms，longtask 0 |

---

## 4. V1.0.0 冻结范围（未经完整测试不得改动）

1. 几何内核（解析共形 + 单元复体 B-rep/拓扑审计）与坐标/投影约定。
2. 三视图投影与精确线段排列（含 GB 可见优先合并、容差带处理）。
3. 逐笔动画的教学顺序、步骤字段与末帧一致性。
4. 两视图求解器的验证语义（**只有重投影验证通过的候选才可展示**）、预算/取消、多解与欠约束处理。
5. 练习判题的六类判定 + 中心线 0.35 权重 + 容差（覆盖 ≥85%、1.5mm、6mm）+ 多解择优。
6. 14 道题库题目与分层（基础 4 / 进阶 5 / 挑战 5）。
7. 离线教学助手的只读约束（不得修改坐标/尺寸/答案，回答必须引用真实几何量）。
8. 发布元数据与图标资源、`APP_VERSION` 一致性断言。

要动上面任何一项：先加/改测试断言 → 实现 → 全量回归（§3）→ 在 `CHANGELOG.md`、`docs/quality/TEST_REPORT.md`、
`docs/archive/PROJECT_STATE.md` 记录，并建立 git 标签。

---

## 5. 已知限制与待办（诚实清单）

未解决（按建议优先级）：

1. **真机验证缺失**：iPhone Safari / macOS Safari 未实测（仅有 iPhone UA + CDP 可信触摸事件的模拟层）。
2. **求解召回有底**：随机多腔组合形体 0/6（返回 `unsupported`）；教材型未召回样本属两视图欠约束。
3. **曲面采样边界**：长边上的小特征遮挡切换仍依赖 `scale*0.02` 步长，理论漏检窗口存在（库模型未复现）。
4. **共线合并容差不感知深度**：深度差 <0.1mm 的共线棱边可能被并为一原子（教学模型最小特征 10mm，暂不影响）。
5. **几何范围**：不支持剖视图、相贯线、斜面投影、任意曲面；曲线为 96 段折线离散。
6. **云端能力未开通**：`backend.status=disabled`；教学助手为本地规则讲解，识别为本地 CV。
7. **无账号体系**：学习数据仅本机 localStorage，不跨设备同步。
8. 视觉排版仍有 22 档字号并存（收敛为 8 档令牌需回归 verify12/13 的阈值断言）。

---

## 6. 文档索引

| 文件 | 内容 |
| --- | --- |
| `README.md` | 产品与功能总览、快速开始、跨设备验收状态 |
| `docs/archive/PROJECT_STATE.md` | 阶段状态、已完成、已验证、限制、下一步 |
| `docs/archive/REVIEW-15.md` | 三轮严格复审：缺陷-证据-严重度-价值-成本-风险表 + 未修清单 + 自我更正 |
| `docs/archive/RELEASE.md` | V1.0.0 发布标识、验收清单、冻结范围、回滚方式 |
| `docs/quality/TEST_REPORT.md` | 各阶段测试与浏览器验证明细 |
| `docs/quality/PERFORMANCE.md` | 分块/传输/缓存/Worker/视口矩阵实测与未测边界 |
| `docs/guide/ARCHITECTURE.md` / `docs/guide/CELL_ENGINE.md` / `docs/guide/PROJECTION.md` / `docs/guide/SOLVER.md` / `docs/guide/DRAFTING.md` / `docs/guide/PROBLEMS.md` / `docs/guide/RECOGNITION.md` / `docs/guide/TUTOR.md` / `docs/guide/PRACTICE.md` / `docs/guide/DESIGN.md` | 各算法与设计子系统原理、适用范围、复杂度、局限 |
| `CHANGELOG.md` | 版本变更（0.1→1.0.0） |
| `ARTIFACTS_*.txt` | 原始实测输出留档（audit15 / recall / perf14 / verify14） |
| `docs/archive/HANDOFF.md` | 交接说明（如何恢复上下文、迁移注意事项、开场提示词） |

---

## 7. 工程习惯要求

- 提交信息用中文说明"做了什么 + 为什么 + 如何验证"；每个阶段结束打 git 标签（沿用 `phase-XX` / `review-15x` / `vX.Y.Z` 命名）。
- 不新增无关功能来提高"表面完成度"；不做夸大宣传或过度包装。
- 需要作者决策的事项（改变发布范围、开通外部服务、删除已验收功能、重建项目）**必须先问**，不得自行执行。
- 平台专属能力（Qoder Sites 发布、Knowledge、Canvas 等）在非 Qoder 环境不可用，见 `docs/archive/HANDOFF.md` §4。

## Windows 版本交付

用户要求 GraphMind AI 后续每个交付版本均提供 Windows x64 免安装 EXE。使用项目当前版本号命名为 `GraphMind-AI-v<版本号>-win-x64.exe`，随版本交付到当前任务的输出目录。打包生产构建和桌面运行时，使用户双击即可启动。交付前运行项目测试，并验证最终 EXE 的首次启动和关键功能。现有桌面打包入口、启动器与验证脚本位于本工作区的 work 目录。

后续每次交付默认按补丁号顺序递增（1.0.1、1.0.2、1.0.3……）。仅在用户明确指定时调整主版本号或次版本号。

完成正式版本交付时，同步至公开仓库 `cr7cccc/graphmind-ai`。提交源码、版本号和 CHANGELOG，再用 `scripts/publish-windows.ps1` 推送 `main`、创建版本标签并上传同版本 Windows x64 EXE。核对远端提交、标签与 Release 附件后再报告交付完成。
