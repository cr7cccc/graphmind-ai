/**
 * MiniView — 单视图 SVG（React 组件，练习/读图反求共用）。
 * 图线来自统一几何内核的 ViewGraphic，GB 线型，非缩放描边。
 */
import type { ViewGraphic } from '../../engines/ProjectionEngine';
import { pathD } from '../../ui/miniview';
import type { Stroke2D } from '../../engines/spec';

const DASH: Record<Stroke2D['type'], string | undefined> = {
  visible: undefined,
  hidden: '4 2.5',
  center: '9 2.5 2 2.5',
};

interface MiniViewProps {
  graphic: ViewGraphic;
  pad?: number;
  title?: string;
  /** 共同比例尺，避免尺寸不同的选项因各自适配视口而看起来一样大。 */
  frame?: Pick<ViewGraphic, 'w' | 'h'>;
}

export function commonFrame(images: ViewGraphic[]) {
  return { w: Math.max(0, ...images.map(g => g.w)), h: Math.max(0, ...images.map(g => g.h)) };
}

export function MiniView({ graphic, pad = 7, title, frame = graphic }: MiniViewProps) {
  const w = Math.max(graphic.w, frame.w), h = Math.max(graphic.h, frame.h);
  const box = [(graphic.w - w) / 2, (graphic.h - h) / 2, w + pad * 2, h + pad * 2];
  return (
    <svg className="mini-view" viewBox={box.join(' ')} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title ?? '视图'}>
      {graphic.strokes.map((s, i) => (
        <path
          key={i}
          d={pathD(
            s.points.map((q) => ({ x: q.x + pad, y: q.y + pad })),
            s.closed,
          )}
          className={`lt-${s.type}`}
          fill="none"
          vectorEffect="non-scaling-stroke"
          strokeDasharray={DASH[s.type]}
        />
      ))}
    </svg>
  );
}
