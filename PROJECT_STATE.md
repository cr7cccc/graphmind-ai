# PROJECT_STATE — GraphMind AI

## 当前阶段：阶段04（三维模型渲染与交互系统）— 已完成并验证；发布待连接器恢复

站点：`GraphMind AI 智绘`（Qoder Sites，`.GraphMind AI 智绘.qoder.site`；当前线上仍为 0.3.0 发布态）
版本：0.5.0
检查点：git 提交 `phase-04`（前序 `phase-03`、`phase-02`、`phase-01`、`phase-1-core`）
算法文档：[CELL_ENGINE.md](./CELL_ENGINE.md) · 架构文档：[ARCHITECTURE.md](./ARCHITECTURE.md)
交互实测脚本：`scripts/verify04.mjs`（puppeteer-core + 系统 Edge headless + SwiftShader 真实 WebGL，23 项断言）

## 已完成（阶段04 增量）

- **cells 引擎接入统一管线**：`SolidSpec.cellBuild` + `CELL_MODEL_LIBRARY`（6 个参数化单元模型）+ `ALL_MODEL_LIBRARY/findSpec`；`GeometryEngine.build` 分支走阶段03 引擎并强制拓扑审计通过；工作台模型库/首页统计/状态解析统一使用全库（15 模型）。
- **Viewer3D 重写**：拖动旋转、滚轮/双指捏合缩放、右键/双指平移、四视角+复位、实体/线框/透明、透视/正交切换、网格/坐标轴开关、角落三轴方向指示器、Line2 可见棱边强调、单击选面/Shift+单击选棱边高亮与清除、模型切换 GPU 资源释放、ResizeObserver 自适应、WebGL 上下文丢失回调。
- **工作台工具条与选中面板**：显示模式/相机分段控件、网格/轴/旋转开关、选中面/棱边信息（法向/面积/长度/端点）+ 清除。
- **WebGL 降级**：明确提示 + “查看二维三视图与逐笔动画”入口（滚动定位图纸区）。
- **资源生命周期**：store 旧 bundle 几何在新 bundle 提交后 dispose；Viewer3D 折痕/选中/网格/轴/材质逐项释放；实测连续加载 9 模型 GPU 几何计数无累积。
- **DEV-only QA 钩子**：`window.__GM_VIEWER__` + `debugState()/memoryInfo()/projectToScreen()`（仅开发构建）。

## 已验证（真实运行）

- 单元测试 **66/66 通过**（39 旧 + 21 阶段03 + 6 阶段04 集成）。
- 浏览器实测 **23/23 通过**（真实 headless Edge + SwiftShader WebGL，非截图推断）：旋转 Δq=0.590；滚轮 153→135→173；俯/正/左视相机坐标断言与等轴测复位；正交 OrthographicCamera/透视 PerspectiveCamera；透明 opacity=0.32；线框 wireframe=true；网格/轴开关；面拾取“平面·法向 X·面积 800mm²”；棱边拾取“长 20.0mm (60,0,0)→(60,0,20)”；清除选中；连续加载 9 模型均真实渲染；GPU 几何 17→16 无泄漏；窗口缩放 canvas 912→632；420px 单列；控制台无错误；WebGL 不可用提示与二维入口跳转。
- `tsc --noEmit` 0 错误；构建通过（JS gzip 283.75 KB）。
- 集成测试：cellBuild 规格 bundle 与直接 cells 路径**逐笔同源**（笔画/视图布局/包围盒/三角数/体积一致）。

## 发布状态（如实记录）

- 会话中途 **Sites MCP 连接器与 browser-use 连接器断开**；浏览器实测改用 puppeteer-core + 系统 Edge 完成（真实渲染）。
- 按 sites-hosting 规范：Sites 工具不可用时报告宿主/插件加载失败并**保留发布请求待重试**。dist 已构建并验证；未创建新草稿、未改动站点身份。连接器恢复后以新 actionId 对既有 projectId 重新 prepare/publish。

## 已知限制（如实记录）

1. 单元模型为轴对齐整数网格（斜面/曲面由解析内核负责）；最小特征 1 单元。
2. 投影管线共线重合笔线未去重（既有行为，不影响几何正确性）。
3. 面拾取对曲面返回 smooth 连通曲面片（球为整球面），属合理 B-rep 面定义；棱边拾取对解析曲面返回离散折线段。
4. 阶段02 遗留：手绘识别/AI 讲解/云同步为开发中。
5. 发布待 Sites 连接器恢复（见上）。

## 下一阶段建议（阶段05 候选）

- 连接器恢复后立即发布 0.5.0 并做线上验收。
- 投影重合笔线去重、解析圆弧 SVG 美化。
- 手绘识别 RecognitionEngine（复用 viewSignature 比对）。
- 自适应网格/通用 B-rep 适配器扩展斜面曲面。

## 阶段03 存档摘要

- **单元复体几何引擎**（`src/cells/`）：`CellSolid` 整数网格占用为唯一真值；并/差/开槽为集合运算（幂等、精确）。
- **边界构造链**：六向边界四边形发射（内部面消除）→ 共面连通分量合并（非凸/带孔面片）→ 定向环追踪（内部在左、最右转）→ 共线顶点折叠（度数=2 且两侧面片对相同）→ 极大棱边；整数键顶点/棱边去重；重复顶点/线段清理。
- **拓扑审计**：闭合流形、一致定向、χ=V−E+F−h（孔环修正）、亏格、体积双路径（单元计数 vs 散度定理）、面积双路径（四边形 vs 环 shoelace）、断开分量/内腔、面环平面一致性；非法几何（空/越界/非整数/非法尺寸/NaN）抛错。
- **统一投影接口**：`cellModelToMesh()`（earcut+孔环+定向校正+共享顶点 → 共形水密 SolidMesh）与 `cellModelToDrawing()`（复用阶段01 第一角投影），任何模型变化同步反映到三视图；无独立示意图数据。
- **五种确定性模型**（+带方孔底板）：长方体 / L形阶梯体 / 双阶梯体 / 矩形缺口体 / 开槽体；仅定义占用输入。
- **独立验证**：21 项新测试，期望值全部手算；V/E/F、χ、亏格、体积三路径、面积三路径、面签名、顶点坐标、网格共形、投影轮廓与隐藏线位置全部通过。

### 阶段03 验证摘要

- 单元测试 60/60（含阶段03 21 项手算独立验证）；六模型 V/E/F、χ、亏格、体积/面积三路径一致（相对误差 ≤ 7.6e-16）；投影三等关系与内棱线/隐藏线位置与手算一致。
- 阶段03 限制：轴对齐整数网格、最小特征 1 单元；投影重合笔线未去重（延续至阶段04 记录）。

## 恢复指引

- 源码在本目录；`npm ci && npm run build` 重建 dist；`npm test` 66 项；`node scripts/verify04.mjs` 浏览器交互实测（需 dev server）。
- 站点身份与发布数据在 `.GraphMind AI 智绘.qoder.site`（由 Sites 工具维护，勿手改）。
- 历史检查点见 git log（phase-1-core → phase-01 → phase-02 → phase-03 → phase-04）。
- 发布重试：Sites 连接器恢复后，对既有 projectId `01a20cf9-9bc0-744b-af26-33c5412965f7` 以新 actionId、webDirectory=dist、spa=true 执行 prepare → publish → 验证 published:true。
