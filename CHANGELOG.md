# CHANGELOG — GraphMind AI

本项目遵循阶段检查点制度，每阶段建立可恢复 git 提交。

## [0.3.0] — 阶段02：系统架构与产品基础框架（2026-11-24）

### 新增
- **九大引擎模块层**（`src/engines/`）：GeometryEngine（门面/GeometryBundle）、ProjectionEngine、ReconstructionEngine、AnimationEngine（纯逻辑时间轴）、ExerciseEngine、AITutor（规则讲解）、ProblemLibrary（10 例题）、StorageService（schema v2 可注入后端）；统一约定集中在 `spec.ts`。
- **React 19 产品框架**：BrowserRouter 五页面（首页/工作台/题库/学习记录/帮助）+ 404；useReducer 全局状态 + 140ms 防抖重建；ErrorBoundary、Toast、构建失败覆盖层。
- **工作台四区布局**：左题目/操作（题目·知识点·数据源·读图反求四选项卡）· 中三维 · 右三视图 · 底部教学步骤条 + 播放控制；1360px/860px 响应式。
- **读图反求（受限）**：真实求解器——内容包围盒读数、转角法圆弧检测、离散棱线段合并、参数反求、统一内核重建 + 量化签名验证；matched / inconclusive / inconsistent 如实报告，多解显式列出。
- AITutor 五步讲解 + 步骤↔笔画联动；题库页筛选/加载/练习模式；学习记录页（计分环、分模型正确率、历史表、设置、清除）；帮助页（如实限制说明）。
- 架构文档 ARCHITECTURE.md（含后续模块接入方式）。
- 阶段02 单元测试 14 项（tests/phase02.test.ts）。

### 变更
- `src/ui/drawing2d.ts` 重构：时间轴/播放状态迁入 AnimationEngine，DrawingView 只做渲染（onChange 订阅）；新增 `seekToIndex`。
- 入口改为 `src/app/main.tsx`（React）；删除旧 vanilla 入口 `src/main.ts`、`src/ui/panels.ts`、`src/ui/practice.ts`。
- 发布改为 `spa: true`（BrowserRouter 路由回退）。

### 修复（阶段02 测试发现）
- ReconstructionEngine 三处数学缺陷：① 视图包围盒含伸出轮廓外的中心点画线导致尺寸虚高、长对正误判；② 闭合圆首尾点相邻导致圆弧检测失效（改累计转角法）；③ ~1mm 离散小段未合并导致棱线破碎、槽/缺口参数反求错误（现合并为完整棱线并取内容相对坐标）。
- 长方体候选轮廓参数 `rectProfile(L, W)` → `rectProfile(L, H)`（此前因测试 W=H 巧合掩盖）。
- React 属性警告（stroke-width → strokeWidth）；两处 hash 链接改为路由 Link。

### 验证
- 单元测试 **39/39 通过**（25 旧 + 14 新）。
- `tsc --noEmit` 0 错误；生产构建成功（JS gzip 272 KB）。
- 浏览器验证：五页面切换、例题加载联动、参数通信（R=20 → 40×28 / 34.6）、动画完整播放、读图反求、练习闭环、localStorage 持久化、525px 布局、控制台无错误。详见 TEST_REPORT.md 第五节。
- 同站点重新发布（保留原站点身份）。

### 检查点
- git commit：`phase-02`

## [0.2.0] — 阶段01：需求/可行性/练习闭环（2026-11-24）

### 新增
- 平台能力实测（WebGL2/1、Canvas2D、SVG、第三方依赖、存储、File API、rAF/Worker/fetch/WASM 等）并记录于 PHASE01_PLAN.md。
- 阶段01 规划文档 PHASE01_PLAN.md：痛点、第一版边界、用户流程、优先级、技术路线、数据结构、验收标准、六天计划。
- **补画第三视图练习模式**：已知两视图 → 4 候选第三视图（1 正确 + 3 真实几何扰动干扰）→ 即时反馈 + 解析 + 计分（localStorage）+ 模型选择 + 下一题。
- **浏览器内几何自检按钮**：水密/体积/三等关系/可见轮廓/动画顺序 7 项真实断言。
- 第一版模型扩充：三级阶梯体、矩形切割体（轴对齐共形挤出），模型库增至 9 个。
- 工作台/练习模式切换；调色板自定义滚动条；练习区响应式。
- 单视图 SVG 渲染器（miniview）、练习引擎（exercise）、自检模块（selftest）。

### 验证
- 单元测试 25/25 通过（新增 9 项：新模型体积/水密/投影、练习引擎不变量、自检）。
- 浏览器验证：练习闭环（正确/错误反馈、计分 0→1、下一题重置）、自检 7/7、模型选择、9 模型、525px 移动布局；控制台无错误。
- 构建通过；同站点重新发布。

### 检查点
- git commit：`phase-01`

## [0.1.0] — 阶段一：核心几何工作台（2026-11-24）

### 新增
- 统一几何数据源内核（`src/core/`）：types / primitives / meshBuilders / solid / edges / project / centerlines / drawing / library。
- 共形解析网格构建：earcut 挤出体（含孔）、开槽圆柱结构化构建；网格焊接 + BFS 一致定向 + 平滑法线。
- 第一角投影三视图管线：折痕边 + 轮廓边提取、折线链化、BVH 可见性分段、共线重合修剪、三等关系布局、45° 辅助连线、GB 线型。
- 中心线生成（回转轴线 / 孔轴线 / 球心，图元元数据驱动）。
- Three.js 三维查看器（轨道控制、快速视角、线框、自动旋转、轴/网格）。
- SVG 三视图渲染器 + 逐笔动画播放器（播放/暂停/单步/重置/速度/进度/笔尖）+ 缩放平移捏合 + 导出 SVG。
- 3D-2D 联动高亮（动画笔画 ↔ 三维棱线，Line2 粗线）。
- 工作台 UI：模型库（7 模型）、参数滑杆实时重建、知识点面板、数据源检查器、显示开关、深浅色主题、关于弹层、Toast。
- 响应式布局（桌面/平板/手机）+ Nudge 设计变量消费。
- 数学单元测试 16 项（`tests/core.test.ts`）。
- 项目文档：README / PROJECT_STATE / CHANGELOG / TEST_REPORT。

### 关键决策
- 弃用 tessellated CSG（three-bvh-csg / three-csg-ts）：实验证实二者在曲-平交线处输出非共形网格（开放边 1442 / 850），破坏特征边提取。改用解析共形构建，水密性测试通过，投影数学正确。

### 验证
- `npm test`：16/16 通过。
- `npm run build`：类型检查 + 构建成功（dist，gzip ≈ 167 KB）。
- 浏览器功能验证：见 TEST_REPORT.md。

### 检查点
- git tag/commit：`phase-1-core`