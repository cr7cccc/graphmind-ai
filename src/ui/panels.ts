/**
 * 侧栏面板渲染：模型库、参数滑杆、知识点、统一数据源检查器。
 */
import type { Drawing2D, Operation, SolidSpec } from '../core/types';
import { GENERAL_NOTES } from '../core/library';

const CATEGORY_ICON: Record<SolidSpec['category'], string> = {
  基本体: '<svg viewBox="0 0 24 24" class="m-icon"><path d="M12 3 20 7.5v9L12 21 4 16.5v-9Z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M4 7.5 12 12l8-4.5M12 12v9" fill="none" stroke="currentColor" stroke-width="1.6"/></svg>',
  切割体: '<svg viewBox="0 0 24 24" class="m-icon"><path d="M12 3 20 7.5v9L12 21 4 16.5v-9Z" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M9 5.2 15 8.6v4l-6-3.4Z" fill="currentColor" opacity=".45"/></svg>',
  组合体: '<svg viewBox="0 0 24 24" class="m-icon"><path d="M8 4 15 8v7l-7 4-7-4V8Z" fill="none" stroke="currentColor" stroke-width="1.5" transform="translate(3 1)"/><path d="M14 9l6 3.4v6L14 22l-6-3.4v-6Z" fill="none" stroke="currentColor" stroke-width="1.5" opacity=".6"/></svg>',
};

export function renderModelList(
  container: HTMLElement,
  specs: SolidSpec[],
  activeId: string,
  onSelect: (id: string) => void,
): void {
  container.innerHTML = '';
  for (const spec of specs) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = `model-card${spec.id === activeId ? ' active' : ''}`;
    btn.setAttribute('aria-pressed', String(spec.id === activeId));
    const dots = '●'.repeat(spec.difficulty) + '○'.repeat(3 - spec.difficulty);
    btn.innerHTML = `
      <span class="m-cat">${CATEGORY_ICON[spec.category]}</span>
      <span class="m-body">
        <span class="m-name">${spec.name}</span>
        <span class="m-desc">${spec.category} · <span class="m-dots" aria-label="难度 ${spec.difficulty}/3">${dots}</span></span>
      </span>`;
    btn.title = spec.description;
    btn.addEventListener('click', () => onSelect(spec.id));
    container.appendChild(btn);
  }
}

export function renderParams(
  container: HTMLElement,
  spec: SolidSpec,
  params: Record<string, number>,
  onChange: (key: string, value: number) => void,
): void {
  container.innerHTML = '';
  if (spec.params.length === 0) {
    container.innerHTML = '<p class="panel-hint">该模型无可调参数。</p>';
    return;
  }
  for (const def of spec.params) {
    const row = document.createElement('div');
    row.className = 'param-row';
    row.dataset.key = def.key;
    const max = effectiveMax(def, params);
    const val = Math.min(params[def.key], max);
    row.innerHTML = `
      <div class="param-head">
        <label for="param-${def.key}">${def.label}</label>
        <span class="param-val"><span class="pv-num">${val}</span>${def.unit ? ` ${def.unit}` : ''}</span>
      </div>
      <input type="range" id="param-${def.key}" min="${def.min}" max="${max}" step="${def.step}" value="${val}" />`;
    const input = row.querySelector('input')!;
    const num = row.querySelector('.pv-num')!;
    input.addEventListener('input', () => {
      const v = Number(input.value);
      num.textContent = String(v);
      onChange(def.key, v);
    });
    container.appendChild(row);
  }
}

function effectiveMax(def: { min: number; max: number; clampMax?: (p: Record<string, number>) => number }, params: Record<string, number>): number {
  return def.clampMax ? Math.max(def.min, Math.min(def.max, def.clampMax(params))) : def.max;
}

/** 参数联动后就地更新滑杆上限与数值（不重建 DOM，避免打断拖拽） */
export function updateParamBounds(container: HTMLElement, spec: SolidSpec, params: Record<string, number>): void {
  for (const def of spec.params) {
    const row = container.querySelector(`.param-row[data-key="${def.key}"]`) as HTMLElement | null;
    if (!row) continue;
    const input = row.querySelector('input')!;
    const num = row.querySelector('.pv-num')!;
    const max = effectiveMax(def, params);
    input.max = String(max);
    if (Number(input.value) > max) {
      input.value = String(max);
      num.textContent = String(max);
      params[def.key] = max;
    }
  }
}

export function renderNotes(container: HTMLElement, spec: SolidSpec): void {
  container.innerHTML = '';
  const mk = (title: string, notes: { title: string; body: string }[]) => {
    const h = document.createElement('h2');
    h.className = 'panel-title';
    h.textContent = title;
    container.appendChild(h);
    for (const n of notes) {
      const card = document.createElement('article');
      card.className = 'note-card';
      card.innerHTML = `<h3>${n.title}</h3><p>${n.body}</p>`;
      container.appendChild(card);
    }
  };
  mk(`${spec.name} · 投影要点`, spec.notes);
  mk('通用规则', GENERAL_NOTES);
}

export function renderSource(
  jsonEl: HTMLElement,
  statsEl: HTMLElement,
  operations: Operation[],
  drawing: Drawing2D,
): void {
  const s = drawing.stats;
  statsEl.innerHTML = `
    <span class="stat">三角面 <b>${s.triangles}</b></span>
    <span class="stat">特征边 <b>${s.edges}</b></span>
    <span class="stat">粗实线 <b>${s.visibleStrokes}</b> 笔</span>
    <span class="stat">虚线 <b>${s.hiddenStrokes}</b> 笔</span>
    <span class="stat">中心线 <b>${s.centerStrokes}</b> 笔</span>`;
  jsonEl.textContent = JSON.stringify(operations, null, 2);
}

let toastTimer = 0;
export function toast(msg: string): void {
  const el = document.getElementById('toast');
  if (!el) return;
  el.textContent = msg;
  el.classList.add('show');
  window.clearTimeout(toastTimer);
  toastTimer = window.setTimeout(() => el.classList.remove('show'), 2400);
}