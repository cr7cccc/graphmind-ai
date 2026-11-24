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
  '无头浏览器环境下 requestAnimationFrame 被暂停：逐笔动画的连续播放以单步/进度条等同步路径验证，真实浏览器不受影响。',
  '自动化测试无法截取可视截图：视觉排版由真实浏览器人工复核；iPhone 真机的视觉与触控建议用户自行复核一次。',
  '上传题目图片自动识别尚未接入真实视觉后端（Cloud Agents），入口标注"开发中"，不提供任何模拟识别结果。',
  '几何内核当前支持 add 运算（孔/槽在轮廓中表达）；subtract 与任意复杂曲面为后续能力。',
  '曲线以 96 段折线离散（长度误差 < 0.1%），解析圆弧显示为后续优化项。',
  '读图反求为受限题型；遇到多解情况会显式报告多解而非强行给出唯一答案。',
];

const ROADMAP = [
  { item: '补线式练习（在图上补画缺线并判定）', status: '开发中' },
  { item: '剖视图与剖面线（GB）', status: '规划' },
  { item: '错题本与云端学习档案（Sites 数据库）', status: '规划' },
  { item: '上传题目识别（Cloud Agents 视觉后端）', status: '规划' },
  { item: '手绘板绘制与判定', status: '规划' },
  { item: '解析圆弧（非折线逼近）显示', status: '规划' },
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
