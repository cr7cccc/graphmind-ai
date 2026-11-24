/**
 * GraphMind AI 应用入口：状态编排。
 * 任何参数/模型变更 → 同一几何内核重建 → 3D、三视图、动画、数据源检查器全链路同步。
 */
import './styles.css';
import { MODEL_LIBRARY, defaultParams } from './core/library';
import { buildSolid, type SolidMesh } from './core/solid';
import { buildDrawing } from './core/drawing';
import type { Drawing2D, SolidSpec, Stroke2D } from './core/types';
import { Viewer3D } from './ui/viewer3d';
import { DrawingView, type DrawOptions } from './ui/drawing2d';
import { renderModelList, renderParams, updateParamBounds, renderNotes, renderSource, toast } from './ui/panels';
import { Practice } from './ui/practice';
import { runSelfTest } from './core/selftest';

const $ = <T extends HTMLElement = HTMLElement>(id: string): T => document.getElementById(id) as T;

const state = {
  specId: MODEL_LIBRARY[0].id,
  params: defaultParams(MODEL_LIBRARY[0]),
  showHidden: true,
  showCenter: true,
  showGuides: true,
  showLabels: true,
  link3d: true,
  wireframe: false,
  autorotate: false,
};

let mesh: SolidMesh | null = null;
let drawing: Drawing2D | null = null;
let viewer: Viewer3D | null = null;
let rebuildTimer = 0;
let hoverStroke: Stroke2D | null = null;
let activeStroke: Stroke2D | null = null;
let scrubbing = false;

const drawView = new DrawingView($('drawing2d'));

function currentSpec(): SolidSpec {
  return MODEL_LIBRARY.find((s) => s.id === state.specId) ?? MODEL_LIBRARY[0];
}

function drawOpts(): DrawOptions {
  return {
    showHidden: state.showHidden,
    showCenter: state.showCenter,
    showGuides: state.showGuides,
    showLabels: state.showLabels,
  };
}

function updateLink(): void {
  if (!viewer) return;
  if (!state.link3d) {
    viewer.highlight(null);
    return;
  }
  const s = activeStroke ?? hoverStroke;
  if (!s || !s.source3D || s.source3D.length === 0) {
    viewer.highlight(null);
    return;
  }
  const pts = s.closed && s.source3D.length > 2 ? [...s.source3D, s.source3D[0]] : s.source3D;
  viewer.highlight(pts);
}

function showError(err: unknown): void {
  clearError();
  const box = document.createElement('div');
  box.className = 'drawing-error';
  box.id = 'drawing-error';
  const msg = err instanceof Error ? err.message : String(err);
  box.innerHTML = `<strong>几何重建失败</strong><span></span><button type="button" class="chip-btn">重试</button>`;
  box.querySelector('span')!.textContent = msg;
  box.querySelector('button')!.addEventListener('click', () => rebuild(true, false));
  $('drawing2d').appendChild(box);
}

function clearError(): void {
  $('drawing-error')?.remove();
}

function rebuild(preserveView: boolean, showLoading = true): void {
  const spec = currentSpec();
  const loading = $('drawing-loading');
  if (showLoading) loading.classList.remove('hidden');
  window.clearTimeout(rebuildTimer);
  rebuildTimer = window.setTimeout(() => {
    try {
      const ops = spec.build(state.params);
      mesh = buildSolid(ops);
      drawing = buildDrawing(mesh);
      viewer?.setModel(mesh, preserveView);
      viewer?.setWireframe(state.wireframe);
      drawView.setDrawing(drawing, drawOpts());
      renderSource($('source-json'), $('source-stats'), ops, drawing);
      renderNotes($('notes-panel'), spec);
      updateParamBounds($('param-controls'), spec, state.params);
      loading.classList.add('hidden');
      clearError();
    } catch (err) {
      loading.classList.add('hidden');
      showError(err);
      toast(`几何重建失败：${err instanceof Error ? err.message : String(err)}`);
    }
  }, 30);
}

function selectModel(id: string): void {
  const spec = MODEL_LIBRARY.find((s) => s.id === id);
  if (!spec) return;
  state.specId = id;
  state.params = defaultParams(spec);
  hoverStroke = null;
  activeStroke = null;
  renderModelList($('model-list'), MODEL_LIBRARY, id, selectModel);
  renderParams($('param-controls'), spec, state.params, onParamChange);
  rebuild(false);
}

function onParamChange(key: string, value: number): void {
  state.params[key] = value;
  updateParamBounds($('param-controls'), currentSpec(), state.params);
  window.clearTimeout(rebuildTimer);
  rebuildTimer = window.setTimeout(() => rebuild(true, false), 140);
}

function bindToggle(id: string, key: 'showHidden' | 'showCenter' | 'showGuides' | 'showLabels'): void {
  const btn = $<HTMLButtonElement>(id);
  btn.addEventListener('click', () => {
    state[key] = !state[key];
    btn.classList.toggle('on', state[key]);
    btn.setAttribute('aria-pressed', String(state[key]));
    if (drawing) drawView.setDrawing(drawing, drawOpts());
  });
}

function init(): void {
  // 主题
  const savedTheme = localStorage.getItem('gm-theme');
  if (savedTheme === 'dark' || savedTheme === 'light') {
    document.documentElement.dataset.theme = savedTheme;
  }
  $('btn-theme').addEventListener('click', () => {
    const darkNow =
      document.documentElement.dataset.theme === 'dark' ||
      (!document.documentElement.dataset.theme && window.matchMedia('(prefers-color-scheme: dark)').matches);
    const next = darkNow ? 'light' : 'dark';
    document.documentElement.dataset.theme = next;
    localStorage.setItem('gm-theme', next);
  });

  // 3D 查看器（WebGL 不可用时真实降级：仅显示提示，2D 功能不受影响）
  try {
    viewer = new Viewer3D($('viewer3d'));
  } catch {
    viewer = null;
    $('viewer3d').innerHTML = '<div class="viewer-fallback">当前浏览器不支持 WebGL，三维视图不可用；三视图与逐笔动画仍可正常使用。</div>';
  }

  // 侧栏选项卡
  document.querySelectorAll<HTMLButtonElement>('.tab').forEach((tab) => {
    tab.addEventListener('click', () => {
      document.querySelectorAll('.tab').forEach((t) => {
        t.classList.toggle('active', t === tab);
        t.setAttribute('aria-selected', String(t === tab));
      });
      document.querySelectorAll<HTMLElement>('.tabpane').forEach((p) => {
        const active = p.id === `tab-${tab.dataset.tab}`;
        p.classList.toggle('active', active);
        p.hidden = !active;
      });
    });
  });

  renderModelList($('model-list'), MODEL_LIBRARY, state.specId, selectModel);
  renderParams($('param-controls'), currentSpec(), state.params, onParamChange);

  // 显示开关
  bindToggle('tg-hidden', 'showHidden');
  bindToggle('tg-center', 'showCenter');
  bindToggle('tg-guides', 'showGuides');
  bindToggle('tg-labels', 'showLabels');

  // 视角控制
  document.querySelectorAll<HTMLButtonElement>('[data-view]').forEach((btn) => {
    btn.addEventListener('click', () => viewer?.goToView(btn.dataset.view as 'front' | 'top' | 'left'));
  });
  $('btn-reset-view').addEventListener('click', () => viewer?.goToView('iso'));
  const wireBtn = $<HTMLButtonElement>('btn-wireframe');
  wireBtn.addEventListener('click', () => {
    state.wireframe = !state.wireframe;
    wireBtn.setAttribute('aria-pressed', String(state.wireframe));
    viewer?.setWireframe(state.wireframe);
  });
  const rotBtn = $<HTMLButtonElement>('btn-autorotate');
  rotBtn.addEventListener('click', () => {
    state.autorotate = !state.autorotate;
    rotBtn.setAttribute('aria-pressed', String(state.autorotate));
    viewer?.setAutoRotate(state.autorotate);
  });

  // 播放器
  const playBtn = $<HTMLButtonElement>('btn-play');
  const iconPlay = playBtn.querySelector<SVGElement>('.icon-play')!;
  const iconPause = playBtn.querySelector<SVGElement>('.icon-pause')!;
  drawView.onPlayState = (playing) => {
    iconPlay.style.display = playing ? 'none' : 'block';
    iconPause.style.display = playing ? 'block' : 'none';
    playBtn.setAttribute('aria-label', playing ? '暂停逐笔动画' : '播放逐笔动画');
  };
  playBtn.addEventListener('click', () => drawView.toggle());
  $('btn-step').addEventListener('click', () => drawView.step());
  $('btn-anim-reset').addEventListener('click', () => drawView.reset());
  $('sel-speed').addEventListener('change', (e) => drawView.setSpeed(Number((e.target as HTMLSelectElement).value)));

  const progress = $<HTMLInputElement>('anim-progress');
  progress.addEventListener('input', () => {
    scrubbing = true;
    drawView.seek01(Number(progress.value) / 1000);
  });
  progress.addEventListener('change', () => {
    scrubbing = false;
  });
  drawView.onProgress = (t01, label) => {
    if (!scrubbing) progress.value = String(Math.round(t01 * 1000));
    $('stroke-label').textContent = label;
  };
  drawView.onActiveStroke = (s) => {
    activeStroke = s;
    updateLink();
  };
  drawView.onHoverStroke = (s) => {
    hoverStroke = s;
    if (!drawView.isPlaying) updateLink();
  };
  $<HTMLInputElement>('tg-link3d').addEventListener('change', (e) => {
    state.link3d = (e.target as HTMLInputElement).checked;
    updateLink();
  });

  // 缩放
  $('btn-zoom-in').addEventListener('click', () => drawView.zoomIn());
  $('btn-zoom-out').addEventListener('click', () => drawView.zoomOut());
  $('btn-zoom-fit').addEventListener('click', () => drawView.fit());

  // 导出与复制
  $('btn-export').addEventListener('click', () => {
    const svg = drawView.exportSVG();
    if (!svg) {
      toast('暂无可导出的图样');
      return;
    }
    const blob = new Blob([svg], { type: 'image/svg+xml;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `GraphMind-${currentSpec().name}-三视图.svg`;
    document.body.appendChild(a);
    a.click();
    a.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 4000);
    toast('已导出标准三视图 SVG（GB 线型）');
  });
  $('btn-copy-source').addEventListener('click', async () => {
    const text = $('source-json').textContent ?? '';
    try {
      await navigator.clipboard.writeText(text);
      toast('几何数据源 JSON 已复制');
    } catch {
      toast('复制失败：请手动选择文本复制');
    }
  });

  // 关于
  $('btn-about').addEventListener('click', () => $<HTMLDialogElement>('about-dialog').showModal());

  // 模式切换：工作台 / 练习
  const practice = new Practice();
  let practiceStarted = false;
  document.querySelectorAll<HTMLButtonElement>('.mode-btn').forEach((btn) => {
    btn.addEventListener('click', () => {
      const mode = btn.dataset.mode;
      document.querySelectorAll('.mode-btn').forEach((b) => {
        b.classList.toggle('active', b === btn);
        b.setAttribute('aria-selected', String(b === btn));
      });
      const wb = document.querySelector('.workbench') as HTMLElement;
      const pv = $('practice-view');
      if (mode === 'practice') {
        wb.hidden = true;
        pv.hidden = false;
        if (!practiceStarted) {
          practice.start();
          practiceStarted = true;
        }
      } else {
        wb.hidden = false;
        pv.hidden = true;
      }
    });
  });

  // 浏览器内几何自检
  $('btn-selftest').addEventListener('click', () => {
    const box = $('selftest-results');
    if (!mesh || !drawing) {
      box.hidden = false;
      box.innerHTML = '<div class="st-row fail"><span class="st-mark">✗</span><span class="st-name">暂无几何数据</span></div>';
      return;
    }
    const results = runSelfTest(mesh, drawing);
    box.hidden = false;
    box.innerHTML = results
      .map(
        (r) =>
          `<div class="st-row ${r.pass ? 'pass' : 'fail'}"><span class="st-mark">${r.pass ? '✓' : '✗'}</span><span class="st-name">${r.name}</span><span class="st-detail">${r.detail}</span></div>`,
      )
      .join('');
    const passed = results.filter((r) => r.pass).length;
    toast(`几何自检：${passed}/${results.length} 项通过`);
  });

  // 空格播放/暂停
  window.addEventListener('keydown', (e) => {
    if (e.code !== 'Space') return;
    const t = e.target as HTMLElement;
    if (t instanceof HTMLInputElement || t instanceof HTMLSelectElement || t instanceof HTMLButtonElement || t instanceof HTMLTextAreaElement) return;
    e.preventDefault();
    drawView.toggle();
  });

  rebuild(false);
}

init();