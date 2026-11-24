# PROJECT_STATE — GraphMind AI

## 当前阶段：阶段02（系统架构与产品基础框架）— 已完成并验证

站点：`GraphMind AI 智绘`（Qoder Sites，`.GraphMind AI 智绘.qoder.site`）
版本：0.3.0
检查点：git 提交 `phase-02`（前序 `phase-01`、`phase-1-core`）
架构文档：[ARCHITECTURE.md](./ARCHITECTURE.md)（模块地图、数据流、接口契约、后续模块接入方式）

## 已完成（阶段02 增量）

- **九大引擎模块层**（`src/engines/`）：GeometryEngine / ProjectionEngine / ReconstructionEngine / AnimationEngine / ExerciseEngine / AITutor / ProblemLibrary / StorageService + 表现层 ModelViewer；统一坐标/单位/投影方向以 `spec.ts` 为唯一定义点。
- **React 19 + react-router-dom 产品化**：五页面（首页/工作台/题库/学习记录/帮助）+ NotFound；BrowserRouter（发布 spa:true 回退）；useReducer 全局状态 + 140ms 防抖重建；ErrorBoundary + Toast + 构建失败覆盖层。
- **工作台四区布局**：左（题目/知识点/数据源/读图反求 四选项卡 + 模型库 + 参数）· 中（三维）· 右（三视图）· 底（教学步骤条 + 播放控制）；1360px/860px 响应式降级。
- **AnimationEngine 与 DOM 解耦**：纯逻辑时间轴引擎（时长规则/定位/播放/速度/单步/seek），DrawingView 退化为渲染端（onChange 订阅）。
- **读图反求（受限真实求解）**：内容包围盒读数（排除中心线虚高）→ 转角法圆弧检测 → 离散小段合并成完整棱线 → 参数反求 → 统一内核完整重建验证（量化签名比对）；matched/inconclusive/inconsistent 如实报告，多解显式列出。支持：长方体/三级阶梯体/矩形切割体/开槽圆柱/圆柱。
- **AITutor 规则引擎**：五步讲解（识形→基准→轮廓→虚线→检查）由真实几何数据生成，步骤↔笔画联动；标注"AI 增强 开发中"。
- **StorageService v2**：版本化 `gm-*` 键、损坏容错、阶段01 迁移、可注入后端（Node 测试用）。
- **ProblemLibrary**：10 道例题（引用模型库 + 参数覆写 + 已知视图 + 任务描述），题库页筛选/加载到工作台真实路由跳转。
- 练习模式（PracticePanel）、MiniView、自检按钮 React 化迁移；旧 vanilla 入口（src/main.ts 等 3 文件）删除。

## 已验证（真实运行）

- 单元测试 **39/39 通过**（阶段01 25 项 + 阶段02 14 项：存储容错/讲解映射/题库引用/动画时间轴/反求参数精确恢复/练习闭环/统一数据源一致性）。
- `tsc --noEmit` 0 错误；生产构建成功（JS 942 KB / gzip 272 KB）。
- 浏览器验证：五页面渲染与切换、404、例题加载→工作台联动、参数滑杆→三视图/教学步骤同步（R=20 → 主视图 40×28、宽相等 34.6=2R·cos30°）、模型切换、逐笔动画播放到完成（13/13 笔）、读图反求面板（圆柱 matched r=15/h=32）、练习闭环（作答/反馈/计分 2/7 持久化）、学习记录页真实读取 localStorage、525px 单列布局、控制台无错误。详见 TEST_REPORT.md 第五节。

## 已知限制（如实记录）

1. **手绘识别、AI 增强讲解、云同步未实现**：UI 明确标注 `开发中`/`规划`，无虚假按钮与模拟数据。
2. 阶段01 遗留限制继续有效：rAF 在隐藏页暂停（自动化验证用同步路径）；任意 subtract CSG 未支持；曲线为 96 段多边形近似。
3. 读图反求为**受限题型**求解器（解析参数反求 + 重建验证），非通用逆问题求解；超边界如实 inconclusive。

## 下一阶段建议（阶段03 候选）

- 手绘识别：RecognitionEngine + Sites Function 后端（复用 viewSignature 比对，禁止模拟识别）。
- 练习扩展：补图补线 / 三视图互推 / 多解显式判定。
- AITutor 接入模型调用（保持 generateLesson 契约）。
- 解析圆弧 SVG 弧拟合、剖视图（GB 剖面线）、Sites 数据库学习进度（需用户身份）。

## 恢复指引

- 源码在本目录；`npm ci && npm run build` 重建 dist。
- 站点身份与发布数据在 `.GraphMind AI 智绘.qoder.site`（由 Sites 工具维护，勿手改）。
- 历史检查点见 git log（phase-1-core → phase-01 → phase-02）。