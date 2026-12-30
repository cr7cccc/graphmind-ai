import { memo, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { type GeometryBundle, type Point2, VIEW_ORDER, type ViewId } from '../../engines/spec';
import { screenPoint, UNFOLD_STOPS, unfoldFrame, unfoldPlan, type UnfoldFrame, type UnfoldPlan } from '../../core/unfold';
import { mountUnfoldSolid } from '../../ui/unfoldSolid';
import './UnfoldDialog.css';

const icons = {
  close: 'M6 6l12 12M6 18L18 6',
  reset: 'M3 11a9 9 0 1 1 2.7 7.5M3 4v7h7',
  play: 'M7 4l13 8-13 8Z', pause: 'M8 5v14m8-14v14',
  prev: 'M6 5v14M18 5l-9 7 9 7Z', next: 'M18 5v14M6 5l9 7-9 7Z',
};
function Icon({ name }: {name: keyof typeof icons}) {
  return <svg aria-hidden="true" width="18" height="18" viewBox="0 0 24 24" fill="none"
    stroke="currentColor" strokeWidth={name === 'pause' ? 3 : 1.9} strokeLinecap="round" strokeLinejoin="round">
    <path d={icons[name]} fill={name === 'play' ? 'currentColor' : 'none'}/>
  </svg>;
}
const points = (line: Point2[]) => line.map(p => p.x + ',' + p.y).join(' ');
const Paper = memo(function Paper({ plan, view }: { plan: UnfoldPlan; view: ViewId }) {
  const p = plan.faces[view];
  return <>
    <rect className="unfold-paper" x={p.x} y={p.y} width={p.w} height={p.h} />
    {p.ink.map(s => {
      const Line = s.closed ? 'polygon' : 'polyline';
      return <Line key={s.id} data-ink={s.id} data-type={s.type} points={points(s.points)} />;
    })}
  </>;
});

// 空间阶段跟踪同一个顶点。开始翻转后投射线消失，避免把斜连线误读为垂直投影。
function Projectors({ plan, frame }: {plan: UnfoldPlan; frame: UnfoldFrame}) {
  const [x,y,z] = plan.sample.xyz;
  const a = plan.pivot.x + Math.cos(frame.yaw)*x - Math.sin(frame.yaw)*y;
  const b = plan.pivot.y - Math.sin(frame.pitch)*(Math.sin(frame.yaw)*x + Math.cos(frame.yaw)*y) - Math.cos(frame.pitch)*z;
  const r = Math.max(frame.box.w, frame.box.h)*.008;
  return <g className="unfold-rays">
    {VIEW_ORDER.map(view => {
      const p = screenPoint(frame,view,plan.sample[view]);
      return <g key={view} className={view}>
        <line x1={a} y1={b} x2={p.x} y2={p.y} />
        <circle cx={p.x} cy={p.y} r={r} />
      </g>;
    })}
    <circle cx={a} cy={b} r={r*1.2} />
  </g>;
}

function chapter(t: number) {
  if (t === 0) return '向三面垂直投射';
  if (t <= 18) return '隐去实体，观察投影';
  if (t <= 50) return '俯视图向下展开';
  if (t <= 82) return '左视图向右展开';
  return t < 100 ? '转至正视' : '三视图对正';
}
function next(t: number) { return UNFOLD_STOPS.find(n => n > t) ?? 100; }
const previousStops = [...UNFOLD_STOPS].reverse();

export function UnfoldDialog({ bundle, onDismiss }: {bundle: GeometryBundle; onDismiss: () => void}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const solid = useRef<HTMLDivElement>(null);
  const [lost, setLost] = useState(false);
  const [t, setT] = useState(0);
  const [playing, setPlaying] = useState(false);
  const [link, setLink] = useState(0);
  const plan = useMemo(() => unfoldPlan(bundle), [bundle]);
  const frame = unfoldFrame(plan,t);
  const { x,y,w,h } = frame.box;
  const box = [x,y,w,h].join(' ');
  const active = t === 100 ? plan.links[link] : undefined;

  useLayoutEffect(() => {
    const el = dialog.current!;
    el.showModal();
    const release = mountUnfoldSolid(solid.current!,bundle,plan,() => setLost(true));
    return () => { release?.(); el.close(); };
  }, [bundle,plan]);
  useEffect(() => {
    if (!playing) return;
    const pause = () => { if (document.hidden) setPlaying(false); };
    document.addEventListener('visibilitychange',pause);
    const reduced = matchMedia('(prefers-reduced-motion: reduce)').matches;
    let id = 0, last = performance.now();
    const tick = (now: number) => {
      const elapsed = Math.max(0,now-last);
      if (reduced) {
        if (elapsed >= 1500) { setT(next); last = now; }
      } else {
        setT(v => Math.min(100, v + Math.min(elapsed,100)/76));
        last = now;
      }
      id = requestAnimationFrame(tick);
    };
    id = requestAnimationFrame(tick);
    return () => {
      document.removeEventListener('visibilitychange',pause);
      cancelAnimationFrame(id);
    };
  }, [playing]);
  useEffect(() => { if (t === 100) setPlaying(false); }, [t]);
  const seek = (value: number) => { setPlaying(false); setT(value); };
  const toggle = () => { if (t === 100) setT(0); setPlaying(p => !p); };

  return <dialog ref={dialog} className="unfold" data-model={bundle.specId} aria-labelledby="unfold-title"
    onClick={e => { if (e.target === dialog.current) onDismiss(); }}
    onCancel={e => { e.preventDefault(); onDismiss(); }}
    onKeyDown={e => {
      if (e.code === 'Space' && !(e.target as HTMLElement).closest('button')) {
        e.preventDefault();
        if (!e.repeat) toggle();
      }
    }}>
    <div className="unfold-layout">
      <div className="unfold-titlebar">
        <h2 id="unfold-title">第一角投影</h2>
        <span>{bundle.specName}</span>
        <button type="button" aria-label="关闭展开" onClick={onDismiss}><Icon name="close"/></button>
      </div>
      <div className="unfold-stage">
        <div className="unfold-legend">
          <span className="front">V 主视图</span>
          <span className="top">H 俯视图 <b>{Math.round(frame.hAngle)}°</b></span>
          <span className="left">W 左视图 <b>{Math.round(frame.wAngle)}°</b></span>
        </div>
        <div className="unfold-scene">
          <svg className="unfold-paperstack" viewBox={box} role="img" aria-label={chapter(t)}>
            {VIEW_ORDER.map(view => <g key={view} className={view} data-face={view} transform={'matrix('+frame.matrix[view].join(' ')+')'}>
              <Paper plan={plan} view={view} />
            </g>)}
            {active && <g className="unfold-guides">{active.guides.map((g,i) =>
              <polyline key={i} className={g.kind} points={points(g.points)}/>)}</g>}
          </svg>
          <div ref={solid} className="unfold-solid" aria-hidden="true" style={{ opacity: lost ? 0 : frame.solid }} />
          {t <= 18 && !lost && <svg className="unfold-trace" viewBox={box} aria-hidden="true">
            <Projectors plan={plan} frame={frame} />
          </svg>}
        </div>
        {lost && <span role="status" className="unfold-fallback">无 WebGL，仅显示投影面</span>}
        <div className="unfold-caption" aria-live="polite">{chapter(t)}</div>
      </div>
      <div className="unfold-controls">
        <div className="unfold-buttons">
          <button type="button" className="unfold-reset" aria-label="复位" title="复位" onClick={() => seek(0)}><Icon name="reset"/></button>
          <button type="button" className="unfold-prev" aria-label="上一步" title="上一步" disabled={t===0}
            onClick={() => seek(previousStops.find(n => n<t) ?? 0)}><Icon name="prev"/></button>
          <button type="button" className="unfold-play" aria-label={playing ? '暂停' : t === 100 ? '重播' : '播放'}
            title={playing ? '暂停' : '播放'} onClick={toggle}><Icon name={playing ? 'pause' : 'play'}/></button>
          <button type="button" className="unfold-next" aria-label="下一步" title="下一步" disabled={t===100}
            onClick={() => seek(next(t))}><Icon name="next"/></button>
        </div>
        <input className="unfold-slider" type="range" min="0" max="100" step="1" value={Math.round(t)}
          aria-label="展开进度" aria-valuetext={Math.round(t)+'%，'+chapter(t)} onChange={e => seek(e.target.valueAsNumber)}
          onPointerDown={() => setPlaying(false)} />
        <div className="unfold-links" role="group" aria-label="查看投影关系">
          {plan.links.map((item,i) => <button type="button" key={item.label} aria-pressed={active === item}
            onClick={() => { setLink(active === item ? -1 : i); seek(100); }}>
            {item.label}<small>{Number(item.value.toFixed(2))} mm</small></button>)}
        </div>
      </div>
    </div>
  </dialog>;
}
