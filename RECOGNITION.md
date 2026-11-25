# RECOGNITION — 图纸上传·识别·交互式校正（阶段09）

版本：0.10.0 · 日期：2026-11-25
代码：`src/core/imagecv.ts`（确定性 CV）· `src/app/pages/RecognizePage.tsx`（/recognize）
测试：`tests/phase09.test.ts`（5 项）+ `scripts/verify09.mjs`（12 项）+ `scripts/make-fixtures.mjs`（真实测试图生成）
测试图：`tests/fixtures/{scan.png, phone.jpg, scope.png, oversize.png, notes.txt}`

## 1. Cloud Agents 能力核查（如实记录）

- `sites.get_context`：`runtime.cloudAgents.configured=true`，apiOrigin=`https://api.qoder.com.cn`，apiPathPrefix=`/api/v1/cloud`。
- 托管会话契约（sites-build-agent-app/references/api.md、chat-example.md）：发送事件 content-block 示例仅 `{type:'text'}`；
  消息快照仅 `{id,role,text,state}`；**无已验证的图片输入/结构化视觉返回路径**。
- `builtin.list_agents`：仅默认 coding agent，无视觉 agent。
- 后端开通（ensure_backend + PAT）按技能要求需用户明确授权；本阶段未获授权，未开通。
- 结论：平台当前不提供可验证的可靠自动视觉识别 → 按阶段要求实现**本地确定性 CV 候选 + 人工描线/区域/尺寸录入**回退，并在界面如实注明。

## 2. 识别算法（确定性，可复现）

1. 上传校验：仅 JPG/PNG/WebP，≤8MB；失败/格式/体积/解码错误均有反馈横幅。
2. 预处理：Canvas 灰度（0.299/0.587/0.114）→ Otsu 全局阈值二值化；旋转 90° 步进；尺寸上限 1200px（控时）。
3. 直线候选：边界墨迹像素 Hough（180 方向 × 1px rho）→ 峰值非极大抑制 → 贡献像素投影恢复端点 → 共线合并（粗线双峰/断口）。
4. 线型分类：沿线垂直 ±1 邻域采样墨迹占空比与游程：>0.86 实线；长短划交替（内部游程比≥2）点画线；占空比 0.3–0.86 且间隙≥2 虚线。
5. 置信度=沿线墨迹占空比；<0.6 标记 uncertain（红色叠加+列表“待确认”），**必须用户确认或删除后才允许求解**。
6. 交点：候选线段两两真交点（容差 2px）。
7. 不支持：尺寸文字 OCR、圆弧/曲线轮廓 → notes 明示需人工录入/描线；纯曲线图纸识别仅得直线候选，求解拒绝（unsupported/contradiction）。

## 3. 交互流程

上传 → 预览/旋转/缩放 → 划区域（主/俯/左三个可拖矩形）→ 识别候选 → 原图叠加（实线绿/虚线橙/点画蓝/待确认红）→
检查/添加线/移动端点/切换线型/删除 → 尺寸录入（L/W/H 或手动 mm/px）→ 确认并求解 →
求解器（约束+视觉壳+重投影验证）展示候选/缺失视图/判定横幅。
图片仅存本页内存（ObjectURL 用后即 revoke），不上传服务器、不长期保存。

## 4. 真实测试图结果（可复现：make-fixtures + verify09）

| 图片 | 来源 | 识别结果 | 校正/求解 |
|------|------|----------|-----------|
| scan.png | cell-notch 标准三视图矢量光栅化（清晰扫描） | 36 候选，含虚线与点画线，8 条待确认 | 确认后求解给出判定（未校正重复候选时 unsupported，诚实） |
| phone.jpg | 同图旋转 2.5°+噪声+JPEG 0.62（手机拍摄） | 55 候选（旋转直线仍被 Hough 检出） | 可人工校正后求解 |
| scope.png | cylinder 三视图（圆弧，超范围） | 仅直线候选，圆弧丢失；notes 明示曲线不支持 | 求解拒绝（contradiction/unsupported），不伪造 |
| oversize.png | 9MB 伪 PNG | 体积超限反馈 | 拒绝 |
| notes.txt | 文本 | 格式不支持反馈 | 拒绝 |

手动增/删线段、不确定确认、比例录入、求解连接均经浏览器断言（12/12）。

## 5. 局限

CV 为经典确定性方法：对低对比/强透视/手绘抖动的鲁棒性有限；不确定项依赖人工确认；
尺寸文字与曲线不自动识别；识别候选含重复/伪线时需人工清理（界面提供删除/合并后候选）。
识别结果永远只是候选数据，最终答案以几何引擎重投影验证为准。