import type { ComparisonKind, ComparisonSegment } from '../engines/compareViews';

export const reviewLabels: Record<ComparisonKind, string> = {
  shared: '一致', a: '缺线', b: '多线', changed: '线型冲突',
};
const colors: Record<ComparisonKind, string> = {
  shared: '#506176', a: '#bb3e30', b: '#0865bd', changed: '#8326a8',
};
const xml = (text: string) => text.replaceAll('&', '&amp;').replaceAll('<', '&lt;').replaceAll('>', '&gt;');
const rounded = (n: number) => Number(n.toFixed(3));
export function reviewFrame(segments: ComparisonSegment[]) {
  let width = 0, height = 0;
  for (const { from, to } of segments) {
    width = Math.max(width, from.x, to.x);
    height = Math.max(height, from.y, to.y);
  }
  return { width, height };
}

// Export the full extents regardless of the user's current pan, zoom or filter.
// No image data, settings or paths are serialized.
export function reviewSvg(parts: ComparisonSegment[], view: string, candidate: string, source: string, exhausted: boolean) {
  const { width, height } = reviewFrame(parts);
  const scale = Math.min(300 / Math.max(width, 1), 270 / Math.max(height, 1));
  const counts = (kind: ComparisonKind) => parts.filter(s => s.kind === kind).length;
  const legend = (Object.keys(reviewLabels) as ComparisonKind[]).map((kind, i) =>
    `<g transform="translate(${48 + i * 270} 500)"><path d="M0 0H26" stroke="${colors[kind]}" stroke-width="4"/><text x="38" y="6">${reviewLabels[kind]} ${counts(kind)} 段</text></g>`).join('');
  const layers = (['a', 'b', 'both'] as const).map((layer, index) => {
    const x = 206 + index * 370;
    const lines = parts.map(s => {
      const type = layer === 'a' ? s.aType : layer === 'b' ? s.bType : s.aType ?? s.bType;
      if (!type) return '';
      const color = layer === 'both' ? colors[s.kind] : '#182636';
      const dash = type === 'hidden' ? ' stroke-dasharray="7 5"' : '';
      return `<line x1="${rounded(s.from.x * scale)}" y1="${rounded(s.from.y * scale)}" x2="${rounded(s.to.x * scale)}" y2="${rounded(s.to.y * scale)}" stroke="${color}" stroke-width="${type === 'hidden' ? 1.7 : 2.6}"${dash}/>`;
    }).join('');
    return `<text x="${x}" y="135" text-anchor="middle" font-weight="600">${['候选投影', xml(source), '差异叠图'][index]}</text>
    <g transform="translate(${rounded(x - width * scale / 2)} ${rounded(300 - height * scale / 2)})">${lines}</g>`;
  }).join('');
  return `<svg xmlns="http://www.w3.org/2000/svg" width="1152" height="596" viewBox="0 0 1152 596" font-family="Microsoft YaHei, PingFang SC, sans-serif" font-size="17" fill="#172332">
    <title>GraphMind AI · ${xml(view)}独立复核</title>
    <rect width="1152" height="596" fill="#fff"/>
    <text x="48" y="52" font-size="28" font-weight="650">${xml(view)}复核 · ${xml(candidate)}</text>
    <text x="48" y="86" fill="#4c6078">第一角投影　对照范围 ${rounded(width)} × ${rounded(height)} mm　${exhausted ? '已搜索完当前范围' : '搜索未穷尽，仅供对照'}</text>
    <path stroke="#d5dfe8" d="M48 105H1104 M48 468H1104 M391 150V442 M761 150V442"/>
    ${layers}${legend}
    <text x="48" y="560" fill="#4c6078">同一毫米比例 · 左上角对齐 · 忽略中心线 · 冲突处叠图按候选线型绘制</text>
    <text x="1104" y="560" text-anchor="end" font-weight="600">GraphMind AI · 智绘</text>
  </svg>`;
}
