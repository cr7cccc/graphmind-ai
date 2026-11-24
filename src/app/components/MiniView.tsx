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

export function MiniView({ graphic, pad = 7, title }: { graphic: ViewGraphic; pad?: number; title?: string }) {
  const W = graphic.w + pad * 2;
  const H = graphic.h + pad * 2;
  return (
    <svg className="mini-view" viewBox={`0 0 ${W} ${H}`} preserveAspectRatio="xMidYMid meet" role="img" aria-label={title ?? '视图'}>
      <rect x={0} y={0} width={W} height={H} fill="#ffffff" />
      {graphic.strokes.map((s, i) => (
        <path
          key={i}
          d={pathD(
            s.points.map((q) => ({ x: q.x + pad, y: q.y + pad })),
            s.closed,
          )}
          className={`lt-${s.type}`}
          fill="none"
          vector-effect="non-scaling-stroke"
          strokeDasharray={DASH[s.type]}
        />
      ))}
    </svg>
  );
}
