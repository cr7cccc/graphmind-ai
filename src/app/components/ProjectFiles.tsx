import { useEffect, useRef, useState } from 'react';
import { encodeProject, type DrawingProject } from '../drawingProject';

interface Props {
  canvas: HTMLCanvasElement | null;
  snapshot: () => DrawingProject;
  open: () => void;
  disabled: boolean;
  report: (message: string) => void;
}

function capture(canvas: HTMLCanvasElement): Promise<Blob> {
  return new Promise((resolve, reject) => canvas.toBlob(
    image => image ? resolve(image) : reject(new Error('无法生成图纸预览。')), 'image/png'));
}

/** Re-encode only the visible raster. A new file selection cancels any
 * in-flight download before the browser receives a URL. */
export function ProjectFiles({ canvas, snapshot, open, disabled, report }: Props) {
  const task = useRef<AbortController | null>(null);
  const [saving, setSaving] = useState(false);
  const button = useRef<HTMLButtonElement>(null);
  useEffect(() => {
    setSaving(false);
    return () => {
      task.current?.abort();
      task.current = null;
    };
  }, [canvas]);
  useEffect(() => {
    const shortcut = (e: KeyboardEvent) => {
      if (!(e.ctrlKey || e.metaKey) || e.key.toLowerCase() !== 's' || e.altKey || e.shiftKey || e.isComposing ||
          !button.current || document.querySelector('dialog[open]')) return;
      e.preventDefault();
      if (!e.repeat) button.current.click();
    };
    window.addEventListener('keydown', shortcut);
    return () => window.removeEventListener('keydown', shortcut);
  }, []);

  const download = async () => {
    if (!canvas || disabled || task.current) return;
    const controller = new AbortController();
    task.current = controller;
    setSaving(true);
    try {
      const data = snapshot();
      const blob = await encodeProject(data, await capture(canvas));
      if (controller.signal.aborted) return;
      const link = document.createElement('a');
      const url = URL.createObjectURL(blob);
      link.href = url;
      link.download = 'GraphMind-' + new Date().toISOString().slice(0,19).replace(/[-:]/g, '').replace('T','-') + '.gmproj';
      try { link.click(); }
      finally { window.setTimeout(() => URL.revokeObjectURL(url), 4000); }
      report('已请求下载项目 · 含当前图像');
    } catch (error) {
      if (!controller.signal.aborted) report('保存失败 · ' + (error instanceof Error ? error.message : '请重试。'));
    } finally {
      if (task.current === controller) {
        task.current = null;
        setSaving(false);
      }
    }
  };
  return <div className="rec-project" role="group" aria-label="本地项目">
    <button type="button" className="chip-btn rec-project-open" aria-label="打开项目" onClick={open} title="打开智绘校正项目 (.gmproj)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M3 18V5a1 1 0 0 1 1-1h5l2 3h8a1 1 0 0 1 1 1v2M3 19l3.5-8H22l-3.5 8H3Z"/></svg>
      <span>打开<span className="rec-project-word">项目</span></span>
    </button>
    {canvas && <button ref={button} type="button" className="chip-btn rec-project-save" aria-label="保存项目"
      disabled={disabled || saving} onClick={download} aria-keyshortcuts="Control+S Meta+S"
      title="保存图纸预览、标定和校正线段到本机 (Ctrl+S)">
      <svg viewBox="0 0 24 24" aria-hidden="true"><path d="M12 3v12m-5-5 5 5 5-5M4 15v4a1 1 0 0 0 1 1h14a1 1 0 0 0 1-1v-4"/></svg>
      <span>{saving ? '保存中…' : <>保存<span className="rec-project-word">项目</span></>}</span>
    </button>}
  </div>;
}

