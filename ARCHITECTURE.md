# ARCHITECTURE — GraphMind AI（阶段02：系统架构与产品基础框架；阶段03 增补单元复体引擎）

版本：0.4.0 · 日期：2026-11-24
本文记录阶段02建立的模块化架构、数据流、接口契约与后续模块接入方式。阶段01 已有结论（统一几何数据源、解析共形构建、第一角投影 GB 线型）继续有效，本文不重复。
阶段03 新增的**单元复体几何引擎**（`src/cells/`）见第九节与 [CELL_ENGINE.md](./CELL_ENGINE.md)。

## 一、总体架构：三层 + 单向数据流

```
┌────────────────────────────────────────────────────────────┐
│  表现层（React 19 + react-router-dom，src/app/）             │
│  App（路由/主题/Toast/ErrorBoundary）                        │
│  5 页面：HomePage / WorkbenchPage / ProblemsPage /           │
│          RecordsPage / HelpPage（+ NotFound）                │
│  组件：ModelViewer / DrawingPanel / StepsBar /               │
│        PracticePanel / MiniView                              │
├────────────────────────────────────────────────────────────┤
│  引擎层（src/engines/，九大模块，无 DOM 依赖）                │
│  GeometryEngine   统一几何模型与运算（门面）                  │
│  ProjectionEngine 正投影与可见性计算                          │
│  ReconstructionEngine 受限题型候选求解（读图反求）            │
│  AnimationEngine  逐步绘制时间轴与播放控制（纯逻辑）          │
│  ExerciseEngine   练习生成与答案判定                          │
│  AITutor          规则式智能讲解生成                          │
│  ProblemLibrary   工程图学题库（10 例题）                     │
│  StorageService   本地学习记录与设置（版本化 localStorage）   │
├────────────────────────────────────────────────────────────┤
│  内核层（src/core/，阶段01 已验收）                           │
│  types/primitives/meshBuilders/solid/edges/project/          │
│  centerlines/drawing/library/exercise/selftest               │
└────────────────────────────────────────────────────────────┘
```

数据流**单向**：store 持有 `SolidSpec + params` →（140ms 防抖）`GeometryEngine.buildBundle` → `GeometryBundle` → 各组件消费。组件回调（作答、播放控制）经 action 回到 store 或直达引擎，不做反向推导。

## 二、统一约定（spec.ts 为唯一定义点）

- 坐标系：右手系，**Z 轴向上**；X=长度，Y=宽度，Z=高度。
- 单位：**mm**（`LENGTH_UNIT`）。
- 投影方向：`VIEW_DIRS`（front/top/left 观察向量，与 Three.js 相机和投影管线共用同一常量源）。
- 第一角投影（GB/T 14692），三等关系由坐标映射保证。
- 数据契约：`GeometryBundle { specId, specName, params, mesh, drawing, builtAt }` —— 三维、二维、动画、讲解、练习的**唯一共同祖先**。

## 三、九大引擎模块职责与接口

| 模块 | 输入 | 输出 | 关键设计 |
|------|------|------|---------|
| GeometryEngine | SolidSpec + params | SolidMesh / GeometryBundle / 体积 | 门面模式包 `core/solid`；`buildBundle` 是全应用唯一重建入口 |
| ProjectionEngine | SolidMesh | Drawing2D / ViewGraphic / 棱线折线 | 门面包 `core/project`；`extractViewGraphic` 供练习候选与反求复用 |
| ReconstructionEngine | 主视图 + 俯视图 ViewGraphic | SolveResult{status, candidates, message} | 见下文"读图反求" |
| AnimationEngine | Stroke2D[] + 笔画长度 | 时间轴定位/播放状态 | **纯逻辑无 DOM**；时长规则 `clamp(0.3, 2.4, 0.3 + len×0.018)` 秒；onChange 订阅 |
| ExerciseEngine | specId + 目标视图 | Exercise / Outcome / Score | 判定即落盘（注入 StorageService）；4 候选 1 正确 + 真实扰动干扰 |
| AITutor | spec + params + drawing | TutorStep[]（五步）| 规则引擎：讲解数字（笔画数、三等实测值）由真实几何数据填充；`stepIndexForStroke` 做步骤↔笔画映射。UI 标注"AI 增强 开发中" |
| ProblemLibrary | — | PROBLEMS（10 例题）| 数据驱动；`specOf` 引用 MODEL_LIBRARY，引用完整性有测试 |
| StorageService | —（构造注入 StorageBackend）| 设置/计分/历史/自检记录 | schema v2（`gm-*` 前缀）；损坏 JSON 容错；从阶段01 键迁移；Node 测试注入内存后端 |
| （ModelViewer） | GeometryBundle.mesh | 3D 交互 | 归属表现层 `src/app/components/ModelViewer.tsx`，包 `src/ui/viewer3d.ts`（Three.js）。命名按阶段规划保留 |

### 读图反求（ReconstructionEngine）算法

1. 一致性检查：两视图 X 向长度差 > 0.75mm → `inconsistent`（长对正破坏）。
2. 读数取**内容包围盒**（排除伸出轮廓外的中心点画线，避免虚高）。
3. 圆弧检测：离散折线**累计转角**判定（闭合圆首尾相邻，不能用首末弦）——总转角 > 30° 且单段转角 < 20°。
4. 轴向棱线提取：把 ~1mm 间距离散小段**合并成完整棱线**（共线相邻段合并），再取内部水平棱线反求缺口/槽参数（相对内容包围盒坐标，消除视图偏移）。
5. 候选验证：每个候选参数用统一几何内核**完整重建 + 投影**，与已知视图做量化签名（0.5mm 栅格，类型|包围盒|长度|点数|闭合）比对。两视图全一致 = 1 分（唯一解）；仅一视图相似 = 0.5（多解/不确定）。
6. 状态如实报告：`matched`（含多解显式列出）/ `inconclusive`（超边界不做猜测）/ `inconsistent`。

当前受限族：轴对齐直棱柱（长方体）、三级阶梯体、矩形切割体、开槽圆柱、圆柱（无切割）。球/圆锥等如实返回 inconclusive。

## 四、React 应用结构

- 入口：`src/app/main.tsx`（StrictMode + BrowserRouter + ToastProvider + StoreProvider）。
- 路由（BrowserRouter，Sites 发布以 `spa: true` 保证 index.html 回退）：
  `/`（首页）· `/workbench`（工作台）· `/problems`（题库）· `/records`（学习记录）· `/help`（帮助）· `*`（NotFound）。
- 状态：`useReducer` + Context（`src/app/store.tsx`）；防抖重建期间保留旧 bundle，构建异常捕获后降级 Toast + 错误覆盖层。
- 动画时间轴：`DrawingView`（`src/ui/drawing2d.ts`）持有 `AnimationEngine` 实例，只做 DOM 渲染（订阅 onChange），播放控制全部转发给引擎——时间轴逻辑与 DOM 解耦，可独立单测。
- 错误处理：页面级 ErrorBoundary（重试）+ 全局 Toast + 构建失败覆盖层。
- 未实现能力（手绘识别上传、AI 增强讲解、云同步）一律标注 `开发中`/`规划`，不放假按钮。

## 五、工作台四区布局

```
.wb-layout（grid）
┌──────────┬──────────────┬──────────────┐
│ 左 312px │  中 5fr       │  右 7fr       │  题目/操作 · 三维模型 · 标准三视图
│          │              │              │
├──────────┴──────────────┴──────────────┤
│ 底部 .wb-bottom：教学步骤条 + 播放控制   │
└─────────────────────────────────────────┘
1360px 以下：中+右两行；860px 以下：单列堆叠
```

## 六、后续模块接入方式

- **手绘识别（阶段三候选）**：在 `src/engines/` 新增 `RecognitionEngine`，输入归一化笔画序列，输出与 `ViewGraphic` 签名可比对的候选；判定复用 ReconstructionEngine 的 `viewSignature` 量化比对，避免重复实现比对算法。UI 在 ProblemsPage 的 `upload-placeholder` 处替换，标注随之移除。
- **AI 增强讲解**：AITutor 保持 `generateLesson` 接口不变，内部从规则引擎替换/叠加模型调用；`TutorStep.match`（步骤↔笔画映射）契约不变，StepsBar 无需改动。
- **题库扩充**：向 `ProblemLibrary.PROBLEMS` 追加数据即可，卡片/筛选/加载链路零代码；引用完整性由现有测试守护。
- **云同步/用户身份**：StorageService 的 `StorageBackend` 注入点即扩展点——换为远端实现，其余代码不动。
- **剖视图/更多组合体**：扩展 `core/meshBuilders` + `core/centerlines`，引擎层与 UI 自动继承（统一数据源约束）。

## 七、防回归保障

- 39 项单元测试（阶段01 25 项 + 阶段02 14 项）覆盖：引擎接口契约、反求参数精确恢复、动画时长/定位/速度/单步、存储容错、练习闭环、bundle 与手绘管线一致性。
- 阶段03 再增 21 项手算独立验证（单元复体引擎），当前合计 60/60。
- `tsc --noEmit` + 生产构建为每次提交门槛。
- 浏览器验证清单见 TEST_REPORT.md 第五节（页面切换/组件通信/读图反求/练习闭环/移动布局/控制台）。

## 八、阶段03 增补：单元复体几何引擎（src/cells/）

与核心层（解析图元）**并列**的第二套几何真值表示：轴对齐整数网格占用（`CellSolid`），
为受限题型（阶梯/切割/开槽）提供可直接手算验证的 B-rep。模块与职责：

| 文件 | 职责 |
|------|------|
| `types.ts` | CellSolid / CellVertex / CellEdge / CellFace / TopologyReport 契约 |
| `grid.ts` | 占用集合布尔运算（fill/carve，幂等）、越界/非法检测、连通分量、坐标变换、尺寸归一化 |
| `boundary.ts` | 六向边界四边形（内部面消除）→ 共面连通分量合并（含孔面片）→ 定向环追踪 → 共线折叠 → 巨大棱边/顶点去重 |
| `topology.ts` | 闭合/定向/χ（孔环修正）/亏格/体积与面积双路径/分量与内腔审计 |
| `mesh.ts` | earcut（含孔）→ 共形水密 `SolidMesh`；`cellModelToDrawing()` 复用阶段01 投影管线 |
| `models.ts` | 六个确定性模型（长方体/L形阶梯/双阶梯/矩形缺口/开槽/带方孔底板），仅定义占用输入 |
| `index.ts` | `buildCellModel()` 唯一构造入口（校验→边界→审计） |

数据流：`CellSolid`（唯一真值）→ 边界提取 → B-rep + 审计报告 → `cellModelToMesh()` → 既有投影/渲染/练习管线。
任何模型变化必须先改变占用集合，投影随之变化（测试覆盖切割、扩容、改 cellSize）。

后续接入方式：
- **工作台接入**：新增 `CellSpec`（参数化 fill/carve 序列）→ `GeometryEngine` 旁路构建 `CellModelResult`；3D 用 `cellModelToMesh()`，三视图用 `cellModelToDrawing()`，动画/练习无需改动。
- **扩展几何**：`boundary.ts` 的平面分组/环追踪与网格化对任意轴对齐复体成立；斜/曲面需在新适配器中生成共形网格，审计接口（TopologyReport）可复用。
- **投影去重**：共线重合笔线合并可在 `project.ts`/`drawing.ts` 层做，与 cells 无关。

## 九、阶段04 增补：渲染与交互系统（src/ui/viewer3d.ts + 工作台）

**接入（已落地）**：`SolidSpec.cellBuild` 为单元规格的唯一真值入口；`CELL_MODEL_LIBRARY`（6 模型）并入 `ALL_MODEL_LIBRARY`；`GeometryEngine.build` 分支调用 `buildCellModel` + `cellModelToMesh`，审计未通过即抛错。渲染、投影、动画、练习消费同一 `SolidMesh`，不存在第二套模型数据。

**Viewer3D 能力矩阵**：

| 能力 | 实现 |
|------|------|
| 旋转/缩放/平移 | OrbitControls：左键旋转、滚轮 dolly、右键 pan；触控 ONE=ROTATE、TWO=DOLLY_PAN |
| 视角 | front/top/left/iso 方向常量 + 420ms 缓动 tween；复位=iso |
| 相机 | PerspectiveCamera ↔ OrthographicCamera（正交半高=距离×tan(fov/2)，切换保持位姿与 target） |
| 显示 | solid / wireframe / transparent（opacity 0.32、DoubleSide、depthWrite off） |
| 参考 | GridHelper + AxesHelper 开关；角落三轴方向指示器（独立 scissor 视口，姿态同步主相机） |
| 棱边强调 | extractCreasePolylines → Line2（linewidth 2）叠加 |
| 拾取 | Raycaster → triangle → smooth 连通面片分组（法向夹角<25°）；单击=面高亮+法向/面积报告；Shift+单击=最近单条棱边段高亮+长度/端点报告 |
| 资源 | setModel 释放折痕/选中/网格/轴/材质；store 旧 bundle geometry/bvhGeometry 在新 bundle 提交后 dispose；dispose() 全量释放 |
| 自适应 | ResizeObserver 更新双相机/LineMaterial resolution/scissor |
| 降级 | webglcontextlost 回调 + 构造失败 → UI 提示与二维学习入口 |

**QA 钩子（仅 DEV）**：`window.__GM_VIEWER__`、`window.__GM_DRAW__`、`debugState()`、`memoryInfo()`、`projectToScreen()`；生产构建不含。实测脚本 `scripts/verify04.mjs`、`scripts/verify05.mjs`（puppeteer-core + 系统 Edge headless + SwiftShader）。

## 十、阶段05 增补：精确投影排列（src/core/arrange2d.ts）

投影管线：特征边 → 正交映射 → 可见性初分（project.ts 采样射线）→ **arrange2d 精确排列**（相交分割 → 逐原子深度复核+二分边界 → 共线重合 GB 可见优先合并/去重 → 容差带重合抑制 → 重链化）→ drawing.ts 装配（中心线/连线/45°/尺寸标注/逐笔顺序）→ drawing2d.ts SVG 渲染与导出。
数据契约新增 `Drawing2D.dimensions`（真实尺寸线性标注）与 `DrawOptions.showDims`。算法原理/复杂度/不支持类型见 PROJECTION.md。

## 十一、阶段06 增补：两视图求解（src/engines/ThirdViewSolver.ts + /solver）

流程：输入两视图+可选尺寸 → 跨视图约束校验 → 视觉壳（silhouette 拉伸交集）→ 受限族固定包围盒形状格搜索 → 重投影规范化全几何签名验证（仅验证候选入结果）→ 缺失视图生成与同立体去重。状态机 unique/multiple/contradiction/insufficient/unsupported/timeout；预算 maxCandidates/maxMs 与穷尽声明。UI 为第六页面 /solver，候选可载入工作台。详见 SOLVER.md。

## 十二、阶段07 增补：可解释逐笔动画（draftplan + DraftView + DraftPlayer）

`buildDraftPlan(drawing, targetView)` 从真实三视图派生结构化步骤（含交点实算与解释模板）；`DraftView` 以 dashoffset 逐段揭示 + 辅助线 cleanup 淡出 + 笔尖；`DraftPlayer` 提供完整控制与步骤解释列表；当前步骤经 source3D/strokeId 联动三维与全图。末帧一致性由 finalPaths vs finalStandardD 与步骤覆盖断言保证。详见 DRAFTING.md。

## 十三、阶段08 增补：交互题库（ProblemBank + ProblemsPage）

`BANK` 12 题元数据 + `loadProblem` 实时派生（bundle/答案/plan/自适应典型错误/自测/求解判定）；进度经 StorageService gm-bank-progress；UI 分类/搜索/筛选/随机/详情/演示。求解器新增 silhouetteOnly 模式与三个轴对齐族。详见 PROBLEMS.md。

## 十四、阶段09 增补：上传识别校正（imagecv + RecognizePage）

Cloud Agents 核查结论：文本块契约、无已验证视觉路径 → 本地确定性 CV（Otsu+Hough+游程线型分类+置信度）生成候选；/recognize 提供区域标记/叠加检查/手动校正/确认门禁/尺寸比例，确认后交 ThirdViewSolver。图片仅内存。详见 RECOGNITION.md。

## 十五、阶段10 增补：教学助手（TutorEngine + TutorPanel）

TutorContext 只读聚合 Drawing2D/DraftPlan/用户状态/求解判定；TutorEngine 八类规则讲解与错误前提纠正；TutorPanel 提供推荐/历史/取消/重试/清空与模式徽章；云端代理客户端就绪（/functions/v1/app?action=ai-tutor），失败/超额/权限/超时回退规则模式。用户决策仅离线，未开通 PAT。详见 TUTOR.md。

## 十六、阶段11 增补：绘图练习与纠错（normalize2d + PracticeJudge + PracticePage）

学生线段经 normalize2d 标准化后由 PracticeJudge 与允许答案集合（标准+多解候选）做确定性六类比对，评分依据公开；多解未穷尽提示判断边界。PracticePage 提供真实画布与四模式，反馈与三维联动，进度本机。详见 PRACTICE.md。

## 十七、阶段12 增补：视觉层（styles.css 覆盖层 + UX 外壳）

仅追加设计令牌覆盖与新增 UX 类（wb-quickbar/折叠侧栏/全屏/引导/案例/焦点环），不改动功能选择器与算法模块；画布恒白纸墨色保证主题无关辨认。详见 DESIGN.md。

## 十八、阶段13 增补：跨设备适配与性能层

- **数据流不变**：统一几何源与九大引擎契约未改动，阶段13 只在表现层与调度层做优化。
- **缓存层**：`GeometryEngine` 以 `specId|参数` 为键的 LRU（12）返回共享 bundle 引用；`core/exercise.extractView` WeakMap 记忆；`WorkbenchPage` 单一 `draftPlan` 同时供播放器与 TutorContext。
- **调度层**：`src/app/solverRunner.ts` + `src/app/workers/solver.worker.ts` 把重投影搜索移出主线程（进度/取消/降级回退），求解页与识别页共用同一封装。
- **加载层**：路由与 ModelViewer 代码分割、three/react vendor 分块、空闲预热工作台分块、导航指针按下预取、分块失败重试一次（`lazyRetry`）。
- **表现层**：`<1024px` 的 `data-pane` 四面板切换（仅 CSS 隐藏非活动面板，组件树与状态不变）、`env(safe-area-inset)`、44px 触控目标、练习画布 viewBox 缩放（按钮 + 双指捏合）。
详见 PERFORMANCE.md。

## 二十、阶段13 复审增补：独立复核层与判题/排列修正

- `scripts/audit15.ts`：与产品实现相互独立的复核层（自写暴力射线求交、采样覆盖比对、随机单元体生成与压力、求解 soundness/recall、判题变形测试），
  用于回答“数学是否真的正确”，其结果不构成产品运行时依赖。
- `core/arrange2d.mergeCollinear`：合并区间的 3D 源端点改为取自该区间**胜出原子**（可见优先）自身的参数化，
  保证“画出的线型 ↔ 源棱边深度 ↔ 三维联动”三者一致。
- `engines/PracticeJudge`：判题改为逐点覆盖模型 + 参考线计分的封顶评分 + 多解集合三级择优；导出接口与判定类别不变。
- `core/draftplan`：讲解文本由几何量派生（深度差、积聚性判定、按目标视图条件化的 45° 文案）。
- `app/solverRunner`：Worker 单例复用；`app/pages/*`：题库↔工作台↔练习↔记录以 `?problem=` 与 `load-problem` 串联，
  自测错因写入 `gm-quiz-misses` 并驱动教学助手的错误分析/学习建议分支。
详见 REVIEW-15.md。

## 二十一、阶段13 第三轮增补（0.17.0）

- `engines/PracticeJudge`：参考线集合纳入中心线，评分改为加权覆盖（`LINE_WEIGHT` 常量对外导出，界面与测试共用）。
- `engines/ProblemBank`：14 题（新增 GM-13 / GM-14 两个 `targetView=front` 案例，均由 top+left 反求）。
- `core/arrange2d`：深度复核探针数随原子长度自适应（3–9）。
- 组件层：删除未挂载的 `PracticePanel`；`ExerciseEngine` 作为阶段02 遗留的补图选择题生成器保留（仍由
  `tests/phase02` 回归覆盖），当前 UI 的自测由 `ProblemBank.loadProblem` 的 quiz 提供，二者互不重复挂载。
