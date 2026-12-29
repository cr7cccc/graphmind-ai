/**
 * HelpPage — 帮助页面：使用指南、投影知识、已知限制与路线图。
 * 说明本地引擎与可选外部 API 的能力范围。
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
      '按难度筛选或用题号、名称、知识点和尺寸搜索。随机练习只从当前列表抽题。按 Esc 收起自测并返回原题卡。',
      '对照同一比例的四个选项，检查轮廓、尺寸与线型。提交或显示标准答案后可查看讲解。多解题的自测按给出的示例条件作答。',
      '选择绘图练习亲手补图，或载入工作台观看逐笔演示。学习记录中的“只看错题”可筛选答错的自测题，点击题名重新作答。',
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
  'AI 教学助手默认使用离线规则讲解。Windows 桌面版可在 API 设置中接入兼容文本模型，用于助教、求解解释与练习纠错。',
  '在识别校正页上传或拖放不超过 8 MB 的 JPG、PNG 或 WebP 图纸。直接在本机识别直线并标定尺寸，确认图线后再求解。主动使用视觉模型时会发送当前图片预览，建议仍需人工核对。',
  '答题记录、绘图练习记录、题库进度和普通偏好保存在本机。调用已启用的外部模型时，对应请求会向服务发送必要的上下文。',
  '判题容差：参考线采样覆盖 ≥85%、垂直容差 1.5mm、位置容差 6mm；中心线按 0.35 权重计入。手绘抖动在容差内不影响得分，评分依据随结果公开显示。',
  '多解与欠约束：两视图不足以唯一确定时，系统列出全部通过重投影验证的候选并提示补充约束；搜索未穷尽时明确声明“结论仅在已搜索范围内成立”。',
  '试用多解对照时，选择主视图和左视图，来源选圆柱，允许曲面后求解俯视图。切换 A、B 或叠图，点击图例逐段查看差异。上传页也能勾选允许曲面，识别和手动描线仍只处理直线段。',
  '求解召回边界：教材常见的“任意位置矩形腔/槽”已支持（实测召回 75%–83%），但多个空腔组合的随机形体仍超出受支持范围，会如实返回 unsupported。',
  '运行环境：需要启用 JavaScript 与 WebGL；不支持 WebGL 时会自动降级为二维图纸 + 逐笔动画学习路径，核心教学功能不受影响。',
];


const ROADMAP = [
  { item: '剖视图与剖面线（GB）', status: '未支持' },
  { item: '相贯线 / 斜面投影', status: '未支持' },
  { item: '解析圆弧（非折线逼近）显示', status: '未支持' },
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
