/**
 * HelpPage — 帮助页面：使用指南、投影知识、已知限制与路线图。
 * 限制部分如实说明（无视觉截图验证、iPhone 真机未复核、识别后端未接入等）。
 */
import { GENERAL_NOTES } from '../../core/library';

const GUIDE = [
  {
    title: '工作台：看懂一个模型',
    items: [
      '左侧"题目/操作"选择例题或模型，拖动参数滑杆，观察三维模型与三视图同步变化。',
      '底部"教学步骤"按识形 → 基准 → 轮廓 → 虚线 → 检查组织；点击步骤跳转动画到对应笔画。',
      '点击三视图中的任意图线，三维模型上会高亮对应的棱线（同一几何源派生）。',
      '侧栏"数据源"可运行 7 项几何自检（水密性、体积、三等关系等真实断言）并导出/复制数据源 JSON。',
    ],
  },
  {
    title: '题库：练习与反馈',
    items: [
      '"例题列表"按类别/难度筛选，一键加载到工作台逐笔演示。',
      '"快速练习"实时生成判断题：四个候选第三视图均为真实投影（含参数扰动干扰项），单击作答即时反馈。',
      '答题记录与正确率保存在本机，可在"学习记录"页查看分模型统计。',
    ],
  },
  {
    title: '读图反求（受限）',
    items: [
      '工作台侧栏"读图反求"对当前图样运行：由已知主视图 + 俯视图反求候选三维模型。',
      '当前覆盖第一版边界：轴对齐直棱柱、三级阶梯体、矩形切割体、开槽圆柱；求解结果经完整重建投影验证。',
      '超出边界的图样会如实返回"无法确定"，不做猜测。',
    ],
  },
];

const LIMITS = [
  '几何范围：支持由矩形实体并/差构成的轴对齐单元复体与圆柱/圆锥/球/正棱柱等解析回转体；斜切面、相贯线、剖视图与任意曲面不在支持范围内，遇到时系统显式返回“超出支持范围”，不做猜测。',
  '曲线表示：圆与圆弧以 96 段折线离散绘制与计算（长度误差 < 0.1%），解析圆弧渲染为后续优化项。',
  'AI 教学助手：本版本为离线规则讲解，回答完全由本地几何内核数据与结构化教学规则生成；云端大模型服务未获开通授权，界面不伪装成 AI 调用。',
  '图纸上传识别：使用浏览器本地确定性 CV（Otsu 二值化 + Hough 直线 + 线型判别），只产出“候选图线”，必须人工确认后才交给求解引擎；尺寸文字与曲线不自动识别，识别结果不用于伪造标准答案。',
  '学习数据：答题记录、绘图练习记录、题库进度与偏好设置仅保存在当前浏览器 localStorage，不上传服务器，因此不跨设备同步；清除浏览器数据即丢失。',
  '判题容差：参考线采样覆盖 ≥85%、垂直容差 1.5mm、位置容差 6mm；中心线按 0.35 权重计入。手绘抖动在容差内不影响得分，评分依据随结果公开显示。',
  '多解与欠约束：两视图不足以唯一确定时，系统列出全部通过重投影验证的候选并提示补充约束；搜索未穷尽时明确声明“结论仅在已搜索范围内成立”。',
  '求解召回边界：教材常见的“任意位置矩形腔/槽”已支持（实测召回 75%–83%），但多个空腔组合的随机形体仍超出受支持范围，会如实返回 unsupported。',
  '运行环境：需要启用 JavaScript 与 WebGL；不支持 WebGL 时会自动降级为二维图纸 + 逐笔动画学习路径，核心教学功能不受影响。',
];


const ROADMAP = [
  { item: '剖视图与剖面线（GB）', status: '未支持' },
  { item: '相贯线 / 斜面投影', status: '未支持' },
  { item: '解析圆弧（非折线逼近）显示', status: '未支持' },
  { item: '云端大模型讲解（Cloud Agents）', status: '未启用' },
  { item: '上传题目自动识别（视觉后端）', status: '未启用' },
  { item: '跨设备学习档案同步（需账号体系）', status: '未支持' },
  { item: '手绘板输入', status: '未支持' },
];
export function HelpPage() {
  return (
    <div className="page help-page narrow">
      <div className="page-head">
        <div className="page-title">
          <h2>帮助与说明</h2>
          <p>如何使用智绘，以及当前版本的真实能力边界。</p>
        </div>
      </div>

      {GUIDE.map((g) => (
        <section className="card help-card" key={g.title}>
          <div className="card-head"><h2>{g.title}</h2></div>
          <ul className="help-list">
            {g.items.map((it) => (
              <li key={it}>{it}</li>
            ))}
          </ul>
        </section>
      ))}

      <section className="card help-card">
        <div className="card-head"><h2>工程图学知识速查</h2><span className="sub">平台内置 · 与图线一致</span></div>
        <div className="help-notes">
          {GENERAL_NOTES.map((n) => (
            <div className="note-card" key={n.title}>
              <h3>{n.title}</h3>
              <p>{n.body}</p>
            </div>
          ))}
        </div>
      </section>

      <section className="card help-card">
        <div className="card-head"><h2>当前限制（如实说明）</h2></div>
        <ul className="help-list limits">
          {LIMITS.map((l) => (
            <li key={l}>{l}</li>
          ))}
        </ul>
      </section>

      <section className="card help-card">
        <div className="card-head"><h2>路线图</h2></div>
        <ul className="roadmap">
          {ROADMAP.map((r) => (
            <li key={r.item}>
              <span>{r.item}</span>
              <span className={`dev-badge${r.status === '开发中' ? '' : ' dim'}`}>{r.status === '开发中' ? <><span className="dev-tag">{r.status}</span></> : r.status}</span>
            </li>
          ))}
        </ul>
      </section>
    </div>
  );
}
