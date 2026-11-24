# CHANGELOG — GraphMind AI

本项目遵循阶段检查点制度，每阶段建立可恢复 git 提交。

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