import { useState } from 'react';
import { Link } from 'react-router-dom';
import { GENERAL_NOTES } from '../../core/library';
import './HelpPage.css';

interface Topic {
  title: string;
  steps: string[];
  link?: [string, string];
}

const topics: Topic[] = [
  {
    title: '怎样看懂模型与三视图？',
    steps: [
      '按名称或特征搜索模型，按回车选择。拖动尺寸滑杆，同步查看三维模型和投影。',
      '拖动旋转，双指或滚轮缩放，右键或双指平移。单击选面，按住 Shift 单击选棱。X、Y、Z 对应长、宽、高。',
      '点“投影展开”看主、俯、左三面。拖动进度，或点“长对正、高平齐、宽相等”查看对应关系。',
      '点图线查看对应棱线，点教学步骤跳到相应笔画。空格播放或暂停，F 全屏，Esc 退出。',
      '“数据源”提供几何自检和 JSON 导出。没有 WebGL 时仍可查看二维图纸和逐笔动画。',
    ],
    link: ['/workbench', '打开工作台'],
  },
  {
    title: '如何标定和校正图纸？',
    steps: [
      '载入 JPG、PNG 或 WebP（≤ 8 MB）。在“划区域”中逐一框选视图，或直接试用示例。',
      '推荐用两点标定。点选已知长度的两端，输入毫米数。选框估算需对齐工件，不能含留白。透视图不适用统一比例。',
      '识别直线后，检查端点和线型。可按图像像素坐标添加或编辑，原点在左上角。改线后确认待审项。',
      '图线和选框可用 Ctrl+Z 撤销、Ctrl+Y 重做。换图或旋转前先保存项目。',
    ],
    link: ['/recognize', '校正图纸'],
  },
  {
    title: '怎样保存校正项目？',
    steps: [
      '在识别校正页点“保存项目”或按 Ctrl+S。下次打开或拖入 .gmproj 文件即可继续。',
      '文件含当前方向的图像预览（长边最多 1200 像素）、选框、尺寸、标定、线段及确认状态。分享前请检查图像。',
      '项目仅在本地处理。不保存 API 设置、对话、求解结果或撤销历史。打开后请重新求解。',
    ],
    link: ['/recognize', '打开项目'],
  },
  {
    title: '如何用第三张图独立复核？',
    steps: [
      '选两张已确认的视图求解。第三张仅作对照，修改它的图线不会改变求解候选。',
      '缺线和多线均指对照图相对候选的差异。点图例逐段定位，按加减键缩放、方向键平移、Home 复位。',
      '两图按图线范围左上角对齐，不缩放。中心线不参与比较。导出的 SVG 包含两图和叠图，不含上传原图。',
      '使用内置模型时，求解后展开“用原模型复核”，可切换候选核对投影。',
    ],
    link: ['/recognize', '试用复核'],
  },
  {
    title: '为什么会有多个候选？',
    steps: [
      '两张投影可能对应不同形体。求解只列出重投影验证通过的候选。未穷尽时，结论限于已搜索的范围。',
      '试选主视图和左视图，来源选圆柱，允许曲面后求解俯视图。用 A/B 叠图查看差别，或补充尺寸缩小范围。',
    ],
    link: ['/solver', '打开求解'],
  },
  {
    title: '自测和绘图练习如何判分？',
    steps: [
      '题库可按难度、题号、名称、知识点或尺寸筛选。随机练习从筛选结果抽题。自测按示例条件作答，Esc 收起。',
      '绘图练习按匹配的参考解反馈。默认采样覆盖率至少 85%，垂直容差 1.5 mm，位置容差 6 mm，中心线权重 0.35。',
      '学习记录区分独立完成和看答案后完成，可筛选错题或按错因复练。',
    ],
    link: ['/practice', '补画视图'],
  },
  {
    title: '哪些数据会发给 AI？',
    steps: [
      '助教默认使用离线规则讲解。识别、求解和练习均可离线使用。记录与偏好保存在本机，不跨设备同步。',
      'Windows 桌面版可配置外部模型。主动提问、解释或纠错时会发送相关数据。主动使用视觉模型时会发送当前图片预览。请自行核对建议。',
    ],
    link: ['/ai-settings', 'API 设置'],
  },
  {
    title: '支持哪些零件和图线？',
    steps: [
      '支持轴对齐矩形实体的并、差，以及圆柱、圆锥、球和正棱柱等。圆与圆弧用折线近似。',
      '工作台反求主要支持直棱柱、三级阶梯体、矩形切割体和开槽圆柱。超出范围时不做猜测。',
      '暂不支持任意曲面、斜切面、相贯线、剖视图及专用手绘板输入。',
    ],
  },
];

const sections: { name: string; topics: Topic[] }[] = [
  { name: '使用指南', topics },
  { name: '投影速查', topics: GENERAL_NOTES.map(n => ({ title: n.title, steps: [n.body] })) },
];

export function HelpPage() {
  const [filter, setFilter] = useState('');
  const query = filter.trim().toLowerCase();
  const matches = sections.map(group => ({
    ...group,
    topics: group.topics.filter(t => [group.name, t.title, ...t.steps, t.link?.[1]].join(' ').toLowerCase().includes(query)),
  }));
  const count = matches.reduce((sum, group) => sum + group.topics.length, 0);
  return (
    <div className="page help-page narrow">
      <header className="page-head">
        <h2>帮助</h2>
        <div role="search">
          <input type="search" aria-label="搜索帮助" placeholder="搜索帮助，如标定、复核" value={filter}
            onChange={e => setFilter(e.target.value)} onKeyDown={e => {
              if (e.key === 'Escape' && !e.nativeEvent.isComposing) setFilter('');
            }} />
        </div>
      </header>
      <div role="status" className={count ? 'sr-only' : 'empty-state'}>
        {count ? `找到 ${count} 个主题` : '没有匹配的主题，请换个关键词。'}
      </div>
      {matches.map(group => group.topics.length ? (
        <section className="help-section" key={group.name}>
          <h3>{group.name}</h3>
          <div className="help-topics">
            {group.topics.map(topic => (
              <details key={topic.title}>
                <summary>{topic.title}</summary>
                {topic.steps.map(step => <p key={step}>{step}</p>)}
                {topic.link && <Link to={topic.link[0]} className="text-link">{topic.link[1]} →</Link>}
              </details>
            ))}
          </div>
        </section>
      ) : null)}
    </div>
  );
}
