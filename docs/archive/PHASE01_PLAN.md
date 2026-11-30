# 阶段01 — 需求分析 · 技术可行性验证 · 开发计划

项目：GraphMind AI · 智绘（智能工程图学教学平台）
赛道：2026 Qoder 高校创造力大赛 · StudyHack 学习科研赛道
日期：2026-11-24
状态：阶段01 已实施并在同一站点迭代发布（不重建、不破坏已验收功能）。

---

## 1. 产品定位与目标用户

面向**工科大学生**（机械、土木、近机类等专业工程图学/画法几何课程），解决四个核心痛点：

| # | 痛点 | 平台对策 |
|---|------|----------|
| 1 | 无法根据二维工程图理解三维空间结构 | 三维模型 ↔ 三视图同源联动，逐笔动画回溯三维棱线 |
| 2 | 不知道如何根据已知两视图补全第三视图 | "补画第三视图"练习：已知两视图 → 判断/补全第三视图 |
| 3 | 只能看到标准答案，不理解具体绘制步骤 | 逐笔动画按"中心线→可见轮廓→虚线"教学顺序生成 |
| 4 | 缺少即时反馈与交互练习工具 | 练习模式即时判定 + 解析 + 计分；几何自检即时验证 |

## 2. 第一版功能边界（明确承诺）

**支持**：轴对齐直棱柱、阶梯体、矩形切割体、开槽体（含通孔底板、带孔支座等可由共形轮廓表达的組合体）。
**暂不承诺**：任意复杂曲面、任意机械零件重建、斜切/相贯线的一般情形。

当前模型库（9 个，全部共形水密、参数化）：
正六棱柱、圆柱、圆锥、球、开槽圆柱、带孔底板、带孔支座、三级阶梯体、矩形切割体。

> 圆柱/圆锥/球作为基本体保留用于投影规律教学；组合体/切割体严格限定在轴对齐共形轮廓范围。

## 3. 核心用户流程

```
进入网站
  ├─ 工作台模式：选择例题 → 调参 → 查看三维 + 标准三视图 → 播放逐笔动画 → 理解步骤
  └─ 练习模式：选择例题(或随机) → 确认已知两视图 → 内核生成几何模型与候选第三视图
                → 选择第三视图 → 即时反馈 + 解析 → 下一题（计分）
```

上传题目：第一版提供"选择例题"；**上传题目（图片识别）列为后续阶段**，需真实视觉后端，本阶段不做假识别。

## 4. 平台能力实测结果（真实运行，非假设）

浏览器探针（QoderCN Electron / Chrome 150 内核）+ Sites 工具核对：

| 能力 | 结果 | 证据 |
|------|------|------|
| WebGL2 / WebGL1 | ✓ | 独立 canvas getContext 成功；Three.js 实际渲染 |
| Canvas 2D | ✓ | fillRect + getImageData 像素校验通过 |
| SVG | ✓ | createElementNS instanceof SVGElement；三视图 20+ 路径渲染 |
| JavaScript / 第三方依赖 | ✓ | npm 安装 three / three-mesh-bvh / earcut，Vite 构建通过 |
| requestAnimationFrame / Worker / fetch / WASM / OffscreenCanvas / ResizeObserver / PointerEvents | ✓ | typeof / in 检测均为 true |
| 浏览器存储 | ✓ | localStorage / sessionStorage 读写成功（主题、练习计分） |
| File API（客户端上传） | ✓ | File / FileReader 可用 |
| Clipboard | ✓ | navigator.clipboard 存在（数据源复制） |
| 静态站点输出 | ✓ | Vite → dist/index.html + assets |
| 公网发布 | ✓ | prepare_site → publish_site → published:true（已上线） |
| Sites Function / Storage（服务端） | 可用（未启用） | prepare_site 支持 functionDirectory；本阶段纯静态，无需后端 |
| Cloud Agents（QCA） | 已配置（未启用） | get_context.cloudAgents.configured=true；留待手绘识别阶段，杜绝假 AI |
| 文件上传到服务端 | 需 Function + Storage | 客户端 File API 已验证；服务端上传后续阶段实现 |

**环境限制（如实）**：
- 内置无头浏览器页面 hidden 时暂停 rAF → 自动化中连续动画不前进（同步路径已验证；真实浏览器正常）。
- 内置浏览器无可视表面（viewport 0x0）→ 无法截图视觉走查；已用 DOM/计算样式验证结构与移动布局。
- 新站点默认**私有**访问；公开需单独授权。

## 5. 技术路线（基于实测）

- **前端**：TypeScript + Vite（静态输出）；Three.js（WebGL2 三维）；原生 SVG（三视图/练习图样）；无重型 UI 框架，自研设计系统消费 Nudge 变量。
- **几何内核**：解析共形构建（earcut 约束三角化挤出体 + 结构化壁面）→ 焊接 + BFS 一致定向 + 平滑法线 → three-mesh-bvh 射线可见性。
  - 关键决策：实测通用 CSG（three-bvh-csg / three-csg-ts）在曲-平交线输出非共形网格（开放边 1442 / 850），破坏特征边提取，故弃用，改解析共形。
- **投影**：第一角投影（GB），折痕边+轮廓边提取 → 链化 → 可见性分段 → 共线重合修剪 → 三等关系布局。
- **练习引擎**：正确项=真实投影；干扰项=参数扰动后的真实投影（数学有效但与已知两视图不一致）。
- **存储**：本机 localStorage（主题、计分）；无前端密钥、无敏感信息。
- **发布**：Qoder Sites 静态托管，同站点持续迭代。

## 6. 功能优先级

- **P0（已交付）**：统一几何内核；三视图（GB 线型/三等关系）；三维查看器；逐笔动画；补画第三视图练习（即时反馈/计分）；几何自检；参数化；导出 SVG；响应式+深浅色；公网发布。
- **P1（下一阶段）**：练习"补线"交互（在候选线段中勾选正确线）；更多轴对齐组合体；剖视图（GB 剖面线）；练习错题本与进度持久化（Sites 数据库）。
- **P2（后续）**：上传题目真实识别（QCA 视觉后端）；手绘板绘制与判定；解析圆弧美化；多解问题显式标注。

## 7. 数据结构（统一几何源）

```ts
SolidSpec { id, name, category, difficulty, params: ParamDef[], build(p)=>Operation[], notes }
Operation { op:'add', primitive: Box|Cylinder|Cone|Sphere|Prism|Extrude|SlottedCylinder }
Extrude { profile:{ outer:Vec2[], holes:Vec2[][] }, axis, from, to }   // 共形挤出
SolidMesh { positions, triangles, geometry, bvh, bbox, scale, operations }
Drawing2D { strokes:Stroke2D[], order:number[], guides, views, width, height, stats }
Stroke2D { id, view, type:'visible'|'hidden'|'center', points:Point2[], closed, source3D?, label }
Exercise { specId, targetView, knownViews, known:Record<ViewId,ViewGraphic>, options:ExerciseOption[], explanation }
ExerciseOption { key, graphic:ViewGraphic, correct:boolean }
```

不变量：3D 网格、三视图、动画笔画、标准答案、练习候选**全部由同一 Operation[] 派生**。

## 8. 验收标准

- 数学：体积/水密/三等关系/各模型可见隐藏线/中心线/确定性/动画顺序 单元测试全部通过（当前 25/25）。
- 交互：练习闭环（进入→已知两视图→4 候选→即时反馈→下一题）可重复稳定运行；自检按钮逐项真实判定。
- 兼容：桌面双栏 / 平板单栏 / 手机（≤480px）布局无溢出、无遮挡、控件可达；控制台无运行时错误。
- 部署：同站点 published:true，线上可达。
- 合规：无假按钮/假识别/假数据；无前端密钥；多解不强行唯一。

## 9. 六天开发计划

| 天 | 目标 | 交付 | 验收 |
|----|------|------|------|
| D1 | 需求/可行性/最小站点 | 能力实测、规划文档、可交互几何+SVG+测试按钮、最小发布 | 站点预览+发布可达（已完成） |
| D2 | 统一几何内核+三视图 | 共形网格、GB 投影、三等关系、隐藏线 | 数学单元测试通过（已完成） |
| D3 | 三维+逐笔动画+工作台 | 3D 查看器、动画播放器、联动高亮、模型库 | 浏览器交互验证（已完成） |
| D4 | 练习模式+自检+第一版模型 | 补画第三视图、即时反馈、阶梯体/切割体、自检 | 练习闭环+25 测试（已完成） |
| D5 | 练习深化+剖视图+进度 | 补线交互、剖视图、错题本、数据库持久化 | 新增测试+浏览器验证 |
| D6 | 打磨+真机+公开发布 | 视觉精修、iPhone 真机、性能、公开访问、文档定稿 | 全量回归+线上验收 |

> 说明：D1–D4 的核心内容已在本次迭代中实际完成并验证（项目此前已建立阶段一基础，本轮按阶段01规范补齐能力实测、规划文档、练习闭环与第一版模型）。D5–D6 为后续推进。

## 10. 后续开发方案与风险

- **手绘识别**：必须接 QCA 真实视觉后端（Sites Function + 服务端密钥），禁止模拟；先做"选择题"再做"手绘判定"，降低识别风险。
- **多解问题**：补图补线存在多解时，候选答案集需包含全部合法解并显式标注，不强行唯一。
- **性能**：网格规模小（<2k 三角面），BVH 射线可见性 <100ms；参数重建 debounce 140ms。
- **真机**：iPhone 触控（轨道/捏合）需真机复核；内置浏览器无法替代。