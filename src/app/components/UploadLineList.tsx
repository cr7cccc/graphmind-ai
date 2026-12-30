import { useLayoutEffect, useRef, useState } from 'react';
import { VIEW_META, type ViewId } from '../../core/types';
import type { UploadLine } from '../../engines/UploadViews';
import { enteredLine, type LineFields } from '../uploadEdits';

const names = { solid: '实线', dashed: '虚线', center: '点画线' };
const views = Object.keys(VIEW_META) as ViewId[];
type Filter = ViewId | 'all' | 'pending';
type Editor = { segment?: UploadLine; width: number; height: number; view: ViewId;
  cancel: () => void; save: (line: Omit<UploadLine, 'id'>) => void };

function CoordinateDialog({ width, height, segment, view, cancel, save }: Editor) {
  const ref = useRef<HTMLDialogElement>(null);
  const [error, setError] = useState('');
  const [fields, setFields] = useState<LineFields>(() => ({
    view: segment?.view ?? view, kind: segment?.kind ?? 'solid',
    ax: String(segment?.a.x ?? ''), ay: String(segment?.a.y ?? ''),
    bx: String(segment?.b.x ?? ''), by: String(segment?.b.y ?? ''),
  }));
  useLayoutEffect(() => {
    const dialog = ref.current!;
    const trigger = document.activeElement as HTMLElement | null;
    dialog.showModal();
    dialog.querySelector('input')?.focus();
    return () => {
      dialog.close();
      trigger?.focus({ preventScroll: true });
    };
  }, []);
  return (
    <dialog ref={ref} aria-labelledby="coords-title" className="rec-coordinates" onCancel={cancel}
      onClick={event => { if (event.target === ref.current) cancel(); }}>
      <form onSubmit={event => {
        event.preventDefault();
        try { save(enteredLine(fields, width, height)); }
        catch (e) { setError(e instanceof Error ? e.message : '请检查坐标。'); }
      }}>
        <h3 id="coords-title">{segment ? `编辑线段 #${segment.id}` : '按坐标添加'}</h3>
        <p>图像 {width} × {height} px · 左上角为原点</p>
        <div>
          <label>所属视图<select aria-label="所属视图" value={fields.view}
            onChange={e => setFields({ ...fields, view: e.target.value as ViewId })}>
            {views.map(v => <option value={v} key={v}>{VIEW_META[v].title}</option>)}
          </select></label>
          <label>线型<select aria-label="图纸线型" value={fields.kind}
            onChange={e => setFields({ ...fields, kind: e.target.value as UploadLine['kind'] })}>
            {(Object.keys(names) as UploadLine['kind'][]).map(k => <option value={k} key={k}>{names[k]}</option>)}
          </select></label>
          {(['ax', 'ay', 'bx', 'by'] as const).map(k => {
            const label = (k[0] === 'a' ? '起点' : '终点') + ' ' + k[1].toUpperCase();
            return <label key={k}>{label}<input aria-label={label} inputMode="decimal" value={fields[k]}
              onChange={e => { setFields({ ...fields, [k]: e.target.value }); setError(''); }} /></label>;
          })}
        </div>
        {error && <p className="no-text" role="alert">{error}</p>}
        <footer>
          <button className="chip-btn" type="button" onClick={cancel}>取消</button>
          <button className="primary-btn small" type="submit">{segment ? '确认修改' : '确认添加'}</button>
        </footer>
      </form>
    </dialog>
  );
}

interface Props {
  lines: UploadLine[];
  selected: number | null;
  select: (id: number | null) => void;
  change: (next: UploadLine[]) => void;
  nextId: () => number;
  width: number;
  height: number;
  view: ViewId;
  locked: boolean;
}
export function UploadLineList({ lines, selected, select, change, nextId, width, height, view, locked }: Props) {
  const [filter, setFilter] = useState<Filter>('all');
  const [editing, setEditing] = useState<UploadLine | 'new' | null>(null);
  const list = useRef<HTMLDivElement>(null);
  const shown = lines.filter(s => filter === 'all' || (filter === 'pending' ? !s.confirmed : s.view === filter));
  const pending = lines.filter(s => !s.confirmed).length;
  const update = (s: UploadLine) => change(lines.map(x => x.id === s.id ? s : x));
  useLayoutEffect(() => {
    if (locked) setEditing(null);
  }, [locked]);
  useLayoutEffect(() => {
    if (!lines.length) setFilter('all');
  }, [lines.length]);
  useLayoutEffect(() => {
    if (selected === null || !list.current) return;
    const row = list.current.querySelector<HTMLElement>('.active');
    if (!row) {
      setFilter('all');
      return;
    }
    const box = list.current.getBoundingClientRect(), bounds = row.getBoundingClientRect();
    if (bounds.top < box.top || bounds.bottom > box.bottom) list.current.scrollTop += bounds.top - box.top;
  }, [selected, filter]);
  return (
    <section className="rec-lines" aria-label="校正线段">
      <header>
        <h3 className="panel-title">线段 <span>{lines.length}</span></h3>
        <button className="chip-btn rec-new-line" type="button" onClick={() => setEditing('new')}>按坐标添加</button>
      </header>
      {!!lines.length && <div className="rec-filters" role="group" aria-label="筛选图线">
        {(['all', ...views, 'pending'] as Filter[]).map(key => (
          <button type="button" key={key} aria-pressed={filter === key} onClick={() => { select(null); setFilter(key); }}>
            {key === 'all' ? '全部' : key === 'pending' ? `待确认 ${pending}` : VIEW_META[key].title[0] + '视'}
          </button>
        ))}
      </div>}
      <div className="rec-seglist" ref={list}>
        {shown.map(s => (
          <div key={s.id} data-id={s.id} data-view={s.view} className={`rec-seg${s.id === selected ? ' active' : ''}${!s.confirmed ? ' uncertain' : ''}`}>
            <button type="button" className="rec-seg-head" aria-pressed={s.id === selected}
              onClick={() => select(selected === s.id ? null : s.id)}>
              <b>#{s.id}</b> {VIEW_META[s.view].title} · {names[s.kind]}
              {!s.confirmed ? <span className="warn">待确认</span>
                : <span>{s.votes ? `置信 ${Math.round(s.confidence * 100)}%` : '手动'}</span>}
            </button>
            {s.id === selected && <p className="rec-endpoints">
              {[s.a, s.b].map(p => `(${Number(p.x.toFixed(2))}, ${Number(p.y.toFixed(2))})`).join(' → ')} px
            </p>}
            <div className="rec-seg-ops">
              <button type="button" className="chip-btn" aria-label={`编辑线段 #${s.id}`} onClick={() => setEditing(s)}>编辑</button>
              <button type="button" className="chip-btn" onClick={() => update({ ...s, votes: 0, kind: s.kind === 'solid' ? 'dashed' : s.kind === 'dashed' ? 'center' : 'solid', confirmed: false })}>切换线型</button>
              <label className="check-row"><input type="checkbox" aria-label={`确认线段 #${s.id}`} checked={s.confirmed}
                onChange={e => update({ ...s, confirmed: e.target.checked })} />确认</label>
              <button type="button" className="chip-btn" aria-label={`删除线段 #${s.id}`} onClick={() => {
                change(lines.filter(x => x.id !== s.id));
                if (selected === s.id) select(null);
              }}>删除</button>
            </div>
          </div>
        ))}
        {!shown.length && <p className="empty-state">{!lines.length ? '识别或手动作图' : filter === 'pending' ? '已全部确认' : '此视图暂无图线'}</p>}
      </div>
      {!locked && editing && <CoordinateDialog segment={editing === 'new' ? undefined : editing} width={width} height={height} view={view}
        cancel={() => setEditing(null)} save={line => {
          const id = editing === 'new' ? nextId() : editing.id;
          if (editing === 'new') change([...lines, { ...line, id }]);
          else update({ ...line, id });
          setEditing(null);
          setFilter('all');
          select(id);
        }}/>}
    </section>
  );
}
