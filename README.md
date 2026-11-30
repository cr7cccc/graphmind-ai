# GraphMind AI · 智绘 — 智能工程图学教学平台

GraphMind AI 智绘面向工程制图的学习与教学。上传图纸后可进行本地识别与校正、第三视图求解、3D 对照和绘图练习。AI 辅助讲解可在 Windows 桌面版中按需启用。

- [下载 Windows x64 免安装版](https://github.com/cr7cccc/graphmind-ai/releases/latest)
- [历次发布](https://github.com/cr7cccc/graphmind-ai/releases) · [版本变更](CHANGELOG.md)

## 源码与发布

运行 `npm ci` 安装依赖，运行 `npm run dev` 启动开发服务。发布前运行 `npm run typecheck`、`npm test` 和 `npm run build`。

在 Windows 上准备解压后的 Electron 45.0.0 Windows x64 运行时，以及 Node.js、Python 和 .NET Framework 编译器。从仓库根目录执行：

```powershell
pwsh -File scripts/build-windows.ps1 -ElectronRuntime 'C:\path\to\electron'
```

构建的 EXE 位于 `releases/`。把版本变更提交到 `main`，然后发布：

```powershell
pwsh -File scripts/publish-windows.ps1 -Executable 'releases/GraphMind-AI-v1.0.5-win-x64.exe' -Latest
```

发布脚本从 `package.json` 读取版本，以 Git 标签归档源码，并把 EXE 附在同名 GitHub Release。Git 推送使用本机配置的凭据。Release 上传可使用 Git Credential Manager 或当前进程的 `GH_TOKEN`。

v1.0.0 保留原始源码历史，v1.0.5 保留完整的桌面源码快照。v1.0.1 至 v1.0.4 的标签指向归档说明，对应 Release 附原版 EXE。[历史桌面运行代码](archive/windows-shell/README.md)收录了从原程序包提取的 Electron 文件。早期标记为 v1.1.0 的 EXE 单独保存为历史预览。

面向工程图学（画法几何）课程的交互式学习工作台，参加 **2026 Qoder 高校创造力大赛 · StudyHack 学习科研赛道**。

## Windows 版 AI API 设置

从顶部 **API 设置** 填写 OpenAI 兼容的基础地址或完整的 `/chat/completions` 地址。填写文本模型用于助教、求解解释和练习纠错，填写支持图像输入的视觉模型用于图纸校正。启用并保存后可分别测试两个模型。HTTPS 用于远程服务，本机回环地址可使用 HTTP。密钥在 Windows 本机加密保存。

外部接口默认关闭。图纸预览只在主动点击视觉分析时发送，正式求解和评分由本地引擎完成。接口不可用时，教学助教回到离线规则讲解。

## 核心理念：统一几何数据源

三维模型、标准三视图、逐笔绘图动画、标准答案**全部由同一份几何运算序列（`Operation[]`）派生**。修改任一参数，全链路同步重建——不存在各自为政的假数据。

```
SolidSpec.build(params) → Operation[]
        │
        ├─ 共形水密三角网格（解析构建 + 焊接 + 一致定向）
        │       ├─ Three.js 三维渲染
        │       └─ BVH 射线可见性判定
        ├─ 特征边提取（折痕边 + 轮廓边）→ 折线链化
        │       └─ 正交投影 + 可见/隐藏分段 + 共线重合修剪
        │               └─ Drawing2D（统一笔画数据）
        │                       ├─ SVG 三视图（GB 线型）
        │                       ├─ 逐笔动画（笔画顺序 + 笔尖）
        │                       └─ 3D-2D 联动高亮（笔画 ↔ 三维棱线）
        └─ 中心线（图元轴线元数据）
```

## 产品结构（阶段02）

React 单页应用（BrowserRouter），六个页面：

- **首页**：痛点→能力映射、核心学习流程、真实统计。
- **智能绘图工作台**：左（题目/知识点/数据源/读图反求）· 中（三维模型）· 右（标准三视图）· 底（教学步骤条 + 播放控制）四区布局。
- **交互题库（阶段08，0.17.0 扩至 14 题）**：14 道原创例题（基础 4 / 进阶 5 / 挑战 5，含 2 道补画主视图），模型·视图·答案·动画统一引擎实时生成；分类/搜索/难度筛选/随机练习/自测与学习进度；含多解与信息不足挑战案例；GM-10 内腔为现场演示案例。
- **学习记录**：本机计分环、分模型正确率、答题历史、偏好设置。
- **帮助**：使用指南、工程图学速查、限制如实说明与路线图。
- **求解工作台**：已知两视图 → 视觉壳可行域 + 受限候选搜索 + 重投影验证 → 第三视图与三维候选；多解显式列出、可补充尺寸/特征约束缩小范围；未穷尽不宣称唯一。
- **图纸上传·识别·校正（阶段09）**：JPG/PNG/WebP ≤8MB；预览/旋转/裁剪区域/缩放；确定性 CV 候选直线/虚线/点画/交点叠加检查；手动增删移改与尺寸录入；不确定项必须确认；确认后接求解引擎；图片仅内存不长期保存；平台无可靠视觉服务时如实注明人工回退。
- **AI 教学助手**：围绕真实几何数据解释步骤、线型、三等关系和多解。可选文本 API 提供辅助讲解，本地规则引擎提供默认与回退讲解。
- **绘图练习与智能纠错（阶段11）**：真实二维画布自绘第三视图（直线/吸附/约束/三线型/橡皮/撤销重做）；标准化后确定性六类判题与公开评分依据；多解按已验证候选集合判断并提示边界；反馈颜色线型+三维联动；自主/提示/对照/错题四模式；进度本机存储不跨设备。

底层为**九大引擎模块**（`src/engines/`，见 [ARCHITECTURE.md](./ARCHITECTURE.md)）：GeometryEngine / ProjectionEngine / ReconstructionEngine / AnimationEngine / ExerciseEngine / AITutor / ProblemLibrary / StorageService + 表现层 ModelViewer，坐标、单位、投影方向以 `spec.ts` 为唯一定义点。

## 已实现功能

- **读图反求（受限题型）**：已知主视图 + 俯视图 → 候选三维模型。参数反求 + 统一几何内核完整重建验证；结果如实报告（唯一解 / 多解 / 不确定 / 视图不自洽），不做猜测。当前支持：长方体、三级阶梯体、矩形切割体、圆柱、开槽圆柱。
- **补画第三视图练习**：已知两视图 → 从 4 个候选第三视图（1 正确 + 3 真实几何扰动干扰）中选择，即时反馈、解析、计分、模型选择。全部由几何内核实时生成。
- **三维查看器（阶段04 专业交互）**：拖动旋转、滚轮/双指捏合缩放、右键/双指平移、主视/俯视/左视/等轴测切换与复位、实体/线框/透明显示、透视/正交相机切换、坐标轴/网格开关、角落三轴方向指示器、可见棱边强调、单击选面/Shift+单击选棱边高亮；模型切换自动更新并释放 GPU 资源；WebGL 不可用时明确提示并提供二维学习入口。
- **单元复体模型库（阶段04 接入）**：6 个参数化整数网格模型（长方体/L形阶梯/双阶梯/矩形缺口/开槽/带方孔底板）与 9 个解析模型共 15 个，全部经统一几何引擎派生，渲染与投影同源。
- **标准三视图（阶段05 精确投影）**：第一角投影（GB）；相交分割 + 深度遮挡复核 + 共线重合可见优先的精确线段排列；粗实线/虚线/细点画线自动区分；长对正/高平齐/宽相等由坐标映射保证并以投影连线/45° 辅助线展示；真实尺寸标注（可开关）；SVG 导出与非缩放描边清晰缩放。
- **逐笔动画**：中心线 → 可见轮廓 → 虚线的教学顺序，播放/暂停/单步/重置/速度/进度拖动，笔尖指示，笔画与三维棱线双向联动高亮；时间轴逻辑（AnimationEngine）与 DOM 渲染解耦，可独立测试。
- **可解释逐笔制图动画（阶段07）**：按“区域→辅助线→45°→交点→中心线→轮廓→内部棱边→隐藏线→清理”的真实 SVG 逐段动画教学生画第三视图；每步含起终点/方向/投影关系/线型理由的零基础中文解释；当前笔与三维棱边、已知视图参考线联动；末帧与标准投影逐线一致。
- **教学步骤条**：识形→基准→轮廓→虚线→检查五步，讲解文字由真实几何数据（笔画统计、三等关系实测值）生成，步骤可点击定位笔画。
- **参数化探索**：9 个教学模型（正六棱柱、圆柱、圆锥、球、开槽圆柱、带孔底板、带孔支座、三级阶梯体、矩形切割体），滑杆实时重建全链路。
- **几何自检**：浏览器内真实运行水密/体积/三等关系/可见轮廓/动画顺序 7 项断言。
- **学习记录持久化**：localStorage（版本化 schema，损坏容错），无服务器上传。
- **导出 SVG**：内联 GB 线型的独立矢量图样。
- **响应式 + 深浅色**：Windows / macOS / iPhone 主流浏览器；移动端工作台可切换三维/二维/教学/练习四面板，桌面保留多面板布局；`env(safe-area-inset)` 安全区与 ≥40px 触控目标；练习画布支持按钮缩放与双指捏合（阶段13）。
- **性能与韧性（阶段13）**：几何结果 LRU 缓存、投影抽取记忆、路由/三维分块按需加载与空闲预热、求解移出主线程（Web Worker + 进度回报 + 即时取消 + 主线程回退）、后台页暂停动画帧、分块加载失败自动重试；核心学习功能全部本地计算，网络失败不影响题目切换与逐笔动画。实测数据与未测项见 [PERFORMANCE.md](./PERFORMANCE.md)。
- **单元复体几何引擎（阶段03）**：整数网格占用为唯一真值，支持矩形实体并/差/开槽、内部面消除、共面合并、真实棱边、拓扑审计（χ/亏格/体积与面积双路径）与共形网格化；与解析图元内核并列、共享投影管线。任何模型变化严格同步到三视图。见 [CELL_ENGINE.md](./CELL_ENGINE.md)。
- 未实现能力（手绘识别、AI 增强讲解、云同步）在 UI 中明确标注 `开发中`，无虚假按钮。

## 技术栈

- React 19 + react-router-dom + TypeScript + Vite（静态输出，SPA 路由）
- Three.js（三维渲染）+ three-mesh-bvh（可见性射线加速）
- earcut（约束三角化，共形挤出体端盖）
- 自研共形解析几何内核（`src/core/`）

> 几何内核采用**解析共形构建**而非 tessellated CSG：实验验证通用 CSG 库（three-bvh-csg / three-csg-ts）在弯曲面与平面交线处输出非共形网格（T 型接头），会破坏特征边提取的数学正确性。解析构建保证水密、边界离散一致，投影更精确。

## 开发与测试

```bash
npm install
npm run dev        # 开发服务器 http://127.0.0.1:5173
npm run build      # 类型检查 + 生产构建 → dist/
npm test           # 引擎与几何内核数学验证（node:test，148 项）
npm run typecheck  # tsc --noEmit
node scripts/verify04.mjs  # 三维交互浏览器实测（需 dev server；headless Edge + SwiftShader，23 项）
node scripts/verify05.mjs  # 三视图投影浏览器实测（14 项：标注/线型/SVG/联动/同步）
node scripts/verify06.mjs  # 两视图求解流程浏览器实测（9 项）
node scripts/verify07.mjs  # 逐笔制图动画浏览器实测（12 项）
node scripts/verify08.mjs  # 题库与演示浏览器实测（12 项）
node scripts/make-fixtures.mjs  # 生成识别测试图（扫描/手机/超范围）
node scripts/verify09.mjs  # 上传识别校正端到端实测（12 项）
node scripts/verify10.mjs  # 教学助手与离线降级实测（12 项）
node scripts/verify11.mjs  # 绘图练习与纠错实测（12 项，含物理鼠标）
node scripts/verify12.mjs  # 视觉/可访问性/UX 实测（14 项）
node scripts/verify13.mjs  # 首页 Hero 与工程图网格画布专项验收（16 项）
node scripts/verify14.mjs  # 跨设备视口矩阵实测（13 项：390/横屏/768/1440 + 触控/缩放）
node scripts/verify15.mjs  # 学习闭环·讲解真实性·导出规范专项实测（20 项）
npx tsx scripts/audit15.ts # 独立复核：自写射线求交 oracle + 随机压力 + 求解 soundness + 判题变形
npx tsx scripts/audit15-recall.ts # 求解器教材型召回基准（三种视图组合，含伪候选检查）
npm run build && npm run preview &  # 生产包服务
node scripts/perf14.mjs    # 生产构建性能实测（11 项：分块/传输/缓存/帧率/Worker/弱网重试）
node scripts/verify-live.mjs      # 公网 HTTPS 线上验收（19 项：深链/功能/移动端/控制台）
node scripts/verify-release.mjs # V1.0.0 发布验收（42 项：匿名 iPhone UA + 桌面全流程、云端降级、版本一致性）
```

### 跨设备验收状态

| 项目 | 状态 |
| --- | --- |
| Windows（Chromium/Edge，1440×900 桌面） | 已实测（verify04–14 + perf14） |
| 移动视口模拟（390×844、844×390、768×1024，触控与缩放） | 已实测（verify14） |
| 生产包传输/缓存/分块/主线程阻塞 | 已实测（perf14，本地 preview） |
| 算法正确性独立复核（自写射线求交 oracle + 随机多胞体压力 + 求解 soundness/召回） | 已实测（`audit15.ts` / `audit15-recall.ts`，原始输出 ARTIFACTS_audit15.txt、ARTIFACTS_recall.txt） |
| 公网 HTTPS 线上功能验收（深链、Worker、中心线、移动端、控制台） | 已实测（`node scripts/verify-live.mjs` 19/19，站点已按授权切为 public） |
| 严格复审报告（缺陷-证据-严重度-成本-风险 + 未修清单） | 见 REVIEW-15.md |
| **真机 iPhone Safari** | **未测**（本机为 Windows，无 iOS 设备）；需真机复核 PERFORMANCE.md §7 清单 |
| **真机 macOS Safari** | **未测**；同上 |
| Lighthouse / 慢网节流 | 未运行，不提供相关分数与耗时宣称 |

## 正式发布（V1.0.0）

- 地址：https://graphmind-ai-tfl35528vdc.qoder.zone —— 无需登录、无需安装，手机与电脑浏览器直接打开。
- 匿名可完成的完整示例：首页 → 交互题库选 GM-13（带方孔底板补主视图）→ 载入工作台 → 拖动旋转三维 →
  查看第一角三视图（粗实线/虚线/中心线/真实尺寸）→ 播放逐笔制图动画（末帧与标准投影逐线一致）。
- 发布记录、验收清单、冻结范围与回滚方式：[RELEASE.md](./RELEASE.md)。
- 未启用的能力（云端大模型讲解、视觉识别后端、跨设备同步）在“帮助”页与界面中明确标注为未启用/未支持，
  不提供任何模拟结果或假按钮。

## 项目记录

- [ARCHITECTURE.md](./ARCHITECTURE.md) — 模块地图、数据流、接口契约、后续模块接入方式（含阶段03 单元复体层）
- [CELL_ENGINE.md](./CELL_ENGINE.md) — 单元复体几何引擎：算法原理、复杂度、适用范围、局限与修复记录
- [PROJECTION.md](./PROJECTION.md) — 三视图正投影：映射、排列/遮挡算法、GB 可见优先、标注、不支持类型
- [SOLVER.md](./SOLVER.md) — 两视图求第三视图：约束/视觉壳/搜索预算/重投影验证/多解处理
- [DRAFTING.md](./DRAFTING.md) — 可解释逐笔制图动画：步骤结构/教学顺序/解释生成/末帧一致性
- [PROBLEMS.md](./PROBLEMS.md) — 12 题交互题库：分层/生成一致性/典型错误/多解与不足/进度/演示
- [RECOGNITION.md](./RECOGNITION.md) — 上传识别校正：Cloud Agents 核查/确定性 CV/交互流程/真实图片结果/局限
- [TUTOR.md](./TUTOR.md) — 教学助手：Cloud Agents 核查与用户决策/八类上下文能力/只读约束/回退机制
- [PRACTICE.md](./PRACTICE.md) — 绘图练习：画布工具/标准化/六类判题/公开评分/多解边界/四模式/本机进度
- [DESIGN.md](./DESIGN.md) — 设计系统：令牌/iOS 组件/高对比画布/可访问性/微交互/UX
- [PERFORMANCE.md](./PERFORMANCE.md) — 阶段13：分块与传输实测、缓存/帧率/Worker 数据、视口矩阵、真机未测清单与限制
- [REVIEW-15.md](./REVIEW-15.md) — 参赛候选版本严格复审：缺陷-证据-严重度-价值-成本-风险表、已修/未修与理由、现场演示脚本
- [AGENTS.md](./AGENTS.md) — 给 AI 编码助手的项目规则：不可协商约束、架构不变量、验收命令与基线、冻结范围
- [HANDOFF.md](./HANDOFF.md) — 跨工具交接说明：恢复三步、打包清单、离开 Qoder 后失去的能力、开场提示词
- [RELEASE.md](./RELEASE.md) — V1.0.0 发布记录：版本标识、发布时间、真实地址、部署状态、验收清单、冻结范围与回滚方式
- [PHASE01_PLAN.md](./PHASE01_PLAN.md) — 阶段01 需求分析、平台能力实测、技术路线、数据结构、验收标准、六天计划
- [PROJECT_STATE.md](./PROJECT_STATE.md) — 阶段状态、已验证项、限制、下一阶段建议
- [CHANGELOG.md](./CHANGELOG.md) — 版本变更
- [TEST_REPORT.md](./TEST_REPORT.md) — 测试与浏览器验证明细

## 合规

- 无前端 API 密钥、无用户敏感信息收集；主题偏好仅存于本机 localStorage。
- 无虚假按钮/模拟识别/伪造数据：所有图线均由几何内核实时计算。
- 多解问题（如后续补图补线练习）将明确标注多解，不强行输出唯一答案。
