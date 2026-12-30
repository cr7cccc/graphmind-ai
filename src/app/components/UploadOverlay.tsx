import { useLayoutEffect, useRef, useState } from 'react';
import { VIEW_META, type Point2, type ViewId } from '../../core/types';
import type { UploadLine, UploadRegions } from '../../engines/UploadViews';
import { readPoint, type UploadCalibration } from './UploadCalibration';

interface Props {
  width: number;
  height: number;
  regions: UploadRegions;
  active: ViewId;
  lines: UploadLine[];
  selected: number | null;
  start: Point2 | null;
  calibration: UploadCalibration;
}

// The raster remains at calibrated resolution. The overlay is rendered at
// display resolution, even when CSS zoom and device pixel density change.
export function UploadOverlay({ width, height, regions, active, lines, selected, start, calibration }: Props) {
  const ref = useRef<SVGSVGElement>(null);
  const [unit, setUnit] = useState(1);
  useLayoutEffect(() => {
    const node = ref.current!;
    const update = () => { if (node.clientWidth) setUnit(width / node.clientWidth); };
    update();
    if (typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(update);
    observer.observe(node);
    return () => observer.disconnect();
  }, [width]);
  const [a, b] = calibration.method === 'points'
    ? [calibration.a, calibration.b].map(p => readPoint(p, width, height)) : [];
  return (
    <svg className="rec-overlay" ref={ref} viewBox={`0 0 ${width} ${height}`} aria-hidden="true" fontSize={12 * unit}>
      {(Object.keys(regions) as ViewId[]).map(view => {
        const r = regions[view];
        if (!r) return null;
        const current = active === view;
        const size = r.y >= 16 * unit ? 12 : 10;
        return <g key={view}>
          <rect x={r.x} y={r.y} width={r.w} height={r.h} fill="none" stroke={current ? '#0962be' : '#839ab4'}
            strokeDasharray="6 5" strokeWidth={current ? 1.6 : 1.2} vectorEffect="non-scaling-stroke" />
          {r.w >= unit * 34 && r.y >= unit * size && <text fontSize={size * unit} x={r.x} y={r.y - (size - 8) * unit}
            fill={current ? '#004d9c' : '#425b77'}>{VIEW_META[view].title}</text>}
        </g>;
      })}
      {lines.map(s => {
        const focused = s.id === selected;
        const color = !s.confirmed ? '#c83931' : s.kind === 'dashed' ? '#b35109' : s.kind === 'center' ? '#42609a' : '#0f825c';
        return <g key={s.id} opacity={selected && !focused ? 0.42 : 1} stroke={color}>
          <line x1={s.a.x} y1={s.a.y} x2={s.b.x} y2={s.b.y} strokeWidth={focused ? 3.5 : 2}
            vectorEffect="non-scaling-stroke" strokeDasharray={s.kind === 'dashed' ? '6 4' : s.kind === 'center' ? '14 5 3 5' : undefined} />
          {[s.a, s.b].map((p, i) => <circle key={i} cx={p.x} cy={p.y} r={(focused ? 4 : 2.2) * unit}
            fill={focused ? '#fff' : color} strokeWidth={focused ? 2 : 1} vectorEffect="non-scaling-stroke" />)}
        </g>;
      })}
      {a && b && <line x1={a.x} y1={a.y} x2={b.x} y2={b.y} stroke="#005eb5" strokeWidth="2" vectorEffect="non-scaling-stroke" strokeDasharray="5 4" />}
      {[a, b, start].map((p, i) => p && <g key={i}>
        <circle cx={p.x} cy={p.y} r={5 * unit} stroke="#fff" strokeWidth="2" vectorEffect="non-scaling-stroke" fill="#0066d1" />
        {i < 2 && <text fill="#004d9c" fontWeight="bold" x={Math.max(2 * unit, Math.min(p.x + 7 * unit, width - 12 * unit))}
          y={p.y > 19 * unit ? p.y - 7 * unit : p.y + 16 * unit}>{i === 0 ? 'A' : 'B'}</text>}
      </g>)}
    </svg>
  );
}
