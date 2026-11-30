/**
 * DrawingPanel — 二维投影区（DrawingView 渲染端封装）。
 * 持有框架无关的 DrawingView 实例；时间轴/播放控制归 AnimationEngine。
 * onReady 把实例交给 WorkbenchPage，供底部步骤与播放控制条共享 —— 组件通信
 * 单向数据流 + 显式实例引用，不绕过 React 状态。
 */
import { memo, useEffect, useRef } from 'react';
import { DrawingView, type DrawOptions } from '../../ui/drawing2d';
import type { Drawing2D, Stroke2D } from '../../engines/spec';

interface Props {
  drawing: Drawing2D | null;
  opts: DrawOptions;
  loading: boolean;
  error: string | null;
  onReady?: (view: DrawingView | null) => void;
  onActiveStroke?: (s: Stroke2D | null) => void;
  onHoverStroke?: (s: Stroke2D | null) => void;
  onProgress?: (t01: number, label: string) => void;
  onPlayState?: (playing: boolean) => void;
  onRetry?: () => void;
}

function DrawingPanelImpl(props: Props) {
  const { drawing, opts, loading, error, onRetry } = props;
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<DrawingView | null>(null);
  const cbRef = useRef(props);
  cbRef.current = props;

  useEffect(() => {
    if (!containerRef.current) return;
    const view = new DrawingView(containerRef.current);
    view.onActiveStroke = (s) => cbRef.current.onActiveStroke?.(s);
    view.onHoverStroke = (s) => cbRef.current.onHoverStroke?.(s);
    view.onProgress = (t, label) => cbRef.current.onProgress?.(t, label);
    view.onPlayState = (p) => cbRef.current.onPlayState?.(p);
    viewRef.current = view;
    // 仅开发环境的 QA 钩子（生产构建不含）：供自动化验证读取/导出图样
    if (import.meta.env.DEV) {
      (window as unknown as { __GM_DRAW__?: DrawingView }).__GM_DRAW__ = view;
    }
    cbRef.current.onReady?.(view);
    return () => {
      view.dispose();
      viewRef.current = null;
      if (import.meta.env.DEV) {
        delete (window as unknown as { __GM_DRAW__?: DrawingView }).__GM_DRAW__;
      }
      cbRef.current.onReady?.(null);
    };
  }, []);

  useEffect(() => {
    if (drawing && viewRef.current) {
      viewRef.current.setDrawing(drawing, opts);
      viewRef.current.seek01(1);
    }
    // opts 变化时同样重设（显隐开关即时生效）
  }, [drawing, opts.showHidden, opts.showCenter, opts.showGuides, opts.showLabels, opts.showDims]);

  return (
    <div className="drawing2d" ref={containerRef} aria-label="标准三视图图样">
      {loading && (
        <div className="drawing-loading">
          <div className="spinner" aria-hidden="true" />
          <span>正在由几何内核生成三视图…</span>
        </div>
      )}
      {error && (
        <div className="drawing-error" role="alert">
          <strong>几何重建失败</strong>
          <span>{error}</span>
          {onRetry && (
            <button className="chip-btn" type="button" onClick={onRetry}>
              重试
            </button>
          )}
        </div>
      )}
    </div>
  );
}


export const DrawingPanel = memo(DrawingPanelImpl);
