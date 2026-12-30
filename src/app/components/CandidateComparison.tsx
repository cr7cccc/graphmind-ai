import { useId, useMemo, useRef, useState } from 'react';
import { reviewLabels, reviewFrame } from '../../ui/reviewSvg';
import type { SolvedCandidate } from '../../engines/ThirdViewSolver';
import { compareViews, type ComparisonKind, type ComparisonSegment } from '../../engines/compareViews';

const viewNames = { front: '主视图', top: '俯视图', left: '左视图' };
const pairLabels = { shared: '共有', a: '仅 A', b: '仅 B', changed: '线型不同' };
const kinds = Object.keys(pairLabels) as ComparisonKind[];
const ink = (type: ComparisonSegment['aType']) => type === 'hidden' ? '虚线' : type ? '实线' : '无';
const mm = (value: number) => Number(value.toFixed(3));

export function CandidateComparison({ candidates }: { candidates: SolvedCandidate[] }) {
  const [pair, setPair] = useState([0, 1]);
  if (candidates.length < 2) return null;
  const [a, b] = pair;
  const view = viewNames[candidates[a].missingViewId];
  return (
    <section className="compare-panel" aria-label="多解对照">
      <h4>多解对照 <span>{view}</span></h4>
      <div className="compare-choices">
        {pair.map((index, side) => (
          <label key={side}>
            <b data-kind={side ? 'b' : 'a'}>{side ? 'B' : 'A'}</b>
            <select value={index} aria-label={side ? '候选 B' : '候选 A'} onChange={e => {
              const next = Number(e.target.value);
              setPair(next === pair[1 - side] ? [b, a] : side ? [a, next] : [next, b]);
            }}>
              {candidates.map((candidate, i) => (
                <option key={candidate.id} value={i}>{i + 1}. {candidate.family}</option>
              ))}
            </select>
          </label>
        ))}
      </div>
      <CandidatePlot key={pair.join('-')} a={candidates[a]} b={candidates[b]} view={view} />
    </section>
  );
}

function CandidatePlot({ a, b, view }: { a: SolvedCandidate; b: SolvedCandidate; view: string }) {
  const segments = useMemo(() => compareViews(a.missingView, b.missingView), [a, b]);
  return <ComparisonPlot segments={segments} view={view} description={`A 为${a.family}，B 为${b.family}`} />;
}

interface PlotProps {
  segments: ComparisonSegment[];
  view: string;
  description: string;
  reference?: string;
}

export function ComparisonPlot({ segments, view, description, reference }: PlotProps) {
  const grid = useId();
  const labels = reference ? reviewLabels : pairLabels;
  const first = reference ? '候选' : 'A';
  const second = reference ?? 'B';
  const { groups, width, height } = useMemo(() => {
    const groups: Record<ComparisonKind, ComparisonSegment[]> = { shared: [], a: [], b: [], changed: [] };
    for (const s of segments) groups[s.kind].push(s);
    return { groups, ...reviewFrame(segments) };
  }, [segments]);
  const [kind, setKind] = useState<ComparisonKind | null>(null);
  const [index, setIndex] = useState(-1);
  const [layer, setLayer] = useState<'both' | 'a' | 'b'>('both');
  const [scale, setScale] = useState(1);
  const [center, setCenter] = useState({ x: width / 2, y: height / 2 });
  const drag = useRef<{ id: number; x: number; y: number } | null>(null);
  if (!segments.length) return <p role="status">两张视图都没有可比较的实线或虚线。</p>;

  const span = Math.max(width, height, 1);
  const w = (width + span * 0.24) / scale, h = (height + span * 0.24) / scale;
  const target = span / scale / 5;
  const unit = 10 ** Math.floor(Math.log10(target));
  const step = unit * (target >= 5 * unit ? 5 : target >= 2 * unit ? 2 : 1);
  const group = kind ? groups[kind] : [];
  const selected = group[index];
  const identical = segments.length === groups.shared.length;
  const zoom = (factor: number) => setScale(previous => Math.min(12, Math.max(1, previous * factor)));
  const reset = () => {
    setScale(1);
    setCenter({ x: width / 2, y: height / 2 });
  };
  const pan = (dx: number, dy: number) => setCenter(p => ({
    x: Math.max(0, Math.min(width, p.x + dx)), y: Math.max(0, Math.min(height, p.y + dy)),
  }));
  const locate = (i: number) => {
    if (!group[i]) return;
    const { from, to } = group[i];
    setIndex(i);
    setCenter({ x: (from.x + to.x) / 2, y: (from.y + to.y) / 2 });
    setScale(Math.min(8, span / Math.max(Math.abs(from.x - to.x), Math.abs(from.y - to.y))));
  };
  return (
    <>
      <div className="compare-tools">
        <div role="group" aria-label="显示图层">
          {(['both', 'a', 'b'] as const).map(key => (
            <button key={key} type="button" aria-pressed={layer === key} onClick={() => {
              if ((kind === 'a' && key === 'b') || (kind === 'b' && key === 'a')) {
                setIndex(-1);
                setKind(null);
                reset();
              }
              setLayer(key);
            }}>
              {key === 'both' ? '叠图' : key === 'a' ? (reference ? '候选' : '看 A') : (reference ?? '看 B')}
            </button>
          ))}
        </div>
        <div role="group" aria-label="对照图缩放">
          <button type="button" aria-label="缩小对照图" disabled={scale <= 1} onClick={() => zoom(1 / 1.5)}>−</button>
          <button type="button" aria-label="还原对照图" onClick={reset}>{Math.round(scale * 100)}%</button>
          <button type="button" aria-label="放大对照图" disabled={scale >= 12} onClick={() => zoom(1.5)}>+</button>
        </div>
      </div>
      <svg className="compare-plot" role="img" tabIndex={0}
        aria-label={`${view}对照，${description}。拖动或用方向键平移，加减键缩放，Home 还原。`}
        viewBox={`${center.x - w / 2} ${center.y - h / 2} ${w} ${h}`}
        onKeyDown={event => {
          switch (event.key) {
            case 'ArrowLeft': pan(-w / 10, 0); break;
            case 'ArrowRight': pan(w / 10, 0); break;
            case 'ArrowUp': pan(0, -h / 10); break;
            case 'ArrowDown': pan(0, h / 10); break;
            case '+': case '=': zoom(1.5); break;
            case '-': zoom(1 / 1.5); break;
            case 'Home': reset(); break;
            default: return;
          }
          event.preventDefault();
        }}
        onPointerDown={event => {
          if (!event.isPrimary || event.button !== 0) return;
          event.currentTarget.setPointerCapture(event.pointerId);
          drag.current = { id: event.pointerId, x: event.clientX, y: event.clientY };
        }}
        onLostPointerCapture={() => { drag.current = null; }}
        onPointerMove={event => {
          const p = drag.current;
          if (!p || p.id !== event.pointerId) return;
          const pixelsPerMm = event.currentTarget.getScreenCTM()?.a;
          if (!pixelsPerMm) return;
          pan((p.x - event.clientX) / pixelsPerMm, (p.y - event.clientY) / pixelsPerMm);
          p.x = event.clientX;
          p.y = event.clientY;
        }}>
        <defs>
          <pattern id={grid} width={step} height={step} patternUnits="userSpaceOnUse">
            <path d={`M0 ${step}V0H${step}`} fill="none" stroke="#c5cfdf" vectorEffect="non-scaling-stroke" />
          </pattern>
        </defs>
        <rect x={-10 * span} y={-10 * span} width={21 * span} height={21 * span} fill={`url(#${grid})`} />
        {segments.map((s, i) => {
          const type = layer === 'a' ? s.aType : layer === 'b' ? s.bType : s.aType ?? s.bType;
          if (!type) return null;
          const active = selected ? selected === s : !kind || kind === s.kind;
          return <line key={i} data-kind={s.kind} x1={s.from.x} y1={s.from.y} x2={s.to.x} y2={s.to.y}
            stroke="var(--ink)" vectorEffect="non-scaling-stroke" strokeWidth={selected === s ? 4 : 2.3}
            strokeLinecap="round" opacity={active ? 1 : 0.18}
            strokeDasharray={type === 'hidden' ? '5 5' : undefined} />;
        })}
      </svg>
      <div className="compare-legend" role="group" aria-label="按类别定位图线">
        {kinds.map(key => (
          <button type="button" key={key} data-kind={key} disabled={!groups[key].length}
            aria-pressed={kind === key} onClick={() => {
              setKind(kind === key ? null : key);
              setIndex(-1);
              setLayer('both');
              reset();
            }}>
            {labels[key]} <span>{groups[key].length} 段</span>
          </button>
        ))}
      </div>
      {kind && group.length > 0 && <div className="compare-locate">
        <button type="button" onClick={() => locate(index <= 0 ? group.length - 1 : index - 1)}>上一段</button>
        <span aria-live="polite">{selected
          ? `${labels[kind]} ${index + 1}/${group.length}　${first} ${ink(selected.aType)}，${second} ${ink(selected.bType)}　(${mm(selected.from.x)}, ${mm(selected.from.y)}) → (${mm(selected.to.x)}, ${mm(selected.to.y)}) mm`
          : `${labels[kind]}，共 ${group.length} 段`}</span>
        <button type="button" onClick={() => locate((index + 1) % group.length)}>下一段</button>
      </div>}
      <p role="status">{!reference && identical && '这两个候选在当前视图下无法区分。'}
        {!identical && '点图例定位。'}
        {groups.changed.length > 0 && (reference ? '冲突处按候选线型显示。' : '线型不同处按 A 显示。')}
        每格 {mm(step)} mm · 忽略中心线</p>
    </>
  );
}
