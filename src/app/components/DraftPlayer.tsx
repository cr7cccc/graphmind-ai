/**
 * DraftPlayer — 阶段07 逐笔制图动画播放器（React 封装）。
 * 控制：播放/暂停/上一步/下一步/重新播放/拖动进度/0.5–2×速/当前步骤高亮/辅助线开关。
 * 每一步展示零基础中文解释；当前步骤与三维棱边、已知视图参考线联动（经 onActiveStep 上报）。
 */
import { memo, useEffect, useMemo, useRef, useState } from 'react';
import type { Drawing2D, ViewId } from '../../core/types';
import { buildDraftPlan, PHASE_LABEL, type DraftPlan, type DraftStep } from '../../core/draftplan';
import { DraftView } from '../../ui/draftview';

const SPEEDS = [0.5, 0.75, 1, 1.5, 2];

interface Props {
  drawing: Drawing2D | null;
  targetView: ViewId;
  onTargetView: (v: ViewId) => void;
  onActiveStep: (s: DraftStep | null) => void;
  autoPlay?: boolean;
  suspended?: boolean;
  /** 阶段13：外部传入已计算的绘图计划，避免同一 drawing 重复构建 */
  plan?: DraftPlan | null;
}

function DraftPlayerImpl({ drawing, targetView, onTargetView, onActiveStep, autoPlay, suspended, plan: planProp }: Props) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const viewRef = useRef<DraftView | null>(null);
  const cbRef = useRef(onActiveStep);
  cbRef.current = onActiveStep;
  const [showGuides, setShowGuides] = useState(true);
  const [speed, setSpeed] = useState(1);
  const [playing, setPlaying] = useState(false);
  const [progress, setProgress] = useState(0);
  const [current, setCurrent] = useState<number>(-1);
  const scrubbing = useRef(false);

  const plan = useMemo(() => planProp ?? (drawing ? buildDraftPlan(drawing, targetView) : null), [planProp, drawing, targetView]);

  useEffect(() => {
    if (!containerRef.current) return;
    const view = new DraftView(containerRef.current);
    view.onActiveStep = (s) => {
      cbRef.current(s);
      setCurrent(s ? s.index - 1 : -1);
    };
    viewRef.current = view;
    if (import.meta.env.DEV) {
      (window as unknown as { __GM_DRAFT__?: DraftView }).__GM_DRAFT__ = view;
    }
    const un = view.engine.onChange(() => {
      setPlaying(view.engine.isPlaying);
      setProgress(view.engine.progress01());
    });
    return () => {
      un();
      view.dispose();
      viewRef.current = null;
      if (import.meta.env.DEV) {
        delete (window as unknown as { __GM_DRAFT__?: DraftView }).__GM_DRAFT__;
      }
    };
  }, []);

  useEffect(() => {
    if (plan && viewRef.current) viewRef.current.setPlan(plan, showGuides);
  }, [plan, showGuides]);

  useEffect(() => {
    viewRef.current?.engine.setSpeed(speed);
  }, [speed]);

  const playedPlan = useRef<unknown>(null);
  useEffect(() => {
    if (suspended) { viewRef.current?.pause(); return; }
    if (autoPlay && plan && viewRef.current && playedPlan.current !== plan) {
      playedPlan.current = plan;
      viewRef.current.engine.reset();
      viewRef.current.play();
    }
  }, [autoPlay, plan, suspended]);

  const v = () => viewRef.current;

  return (
    <div className="draft-player">
      <div className="draft-controls">
        <button className="chip-btn" type="button" onClick={() => (playing ? v()?.pause() : v()?.play())}>
          {playing ? '暂停' : '播放'}
        </button>
        <button className="chip-btn" type="button" onClick={() => v()?.engine.stepBack()}>上一步</button>
        <button className="chip-btn" type="button" onClick={() => v()?.engine.step()}>下一步</button>
        <button className="chip-btn" type="button" onClick={() => { v()?.engine.reset(); v()?.play(); }}>重新播放</button>
        <input
          className="draft-progress"
          type="range"
          min={0}
          max={1000}
          value={Math.round(progress * 1000)}
          aria-label="制图动画进度"
          onPointerDown={() => (scrubbing.current = true)}
          onPointerUp={() => (scrubbing.current = false)}
          onChange={(e) => v()?.engine.seek01(Number(e.target.value) / 1000)}
        />
        <label className="draft-speed">
          速度
          <select value={speed} onChange={(e) => setSpeed(Number(e.target.value))} aria-label="动画速度">
            {SPEEDS.map((s) => <option key={s} value={s}>{s}×</option>)}
          </select>
        </label>
        <label className="check-row">
          <input type="checkbox" checked={showGuides} onChange={(e) => setShowGuides(e.target.checked)} />
          辅助线
        </label>
        <label className="draft-speed">
          目标视图
          <select value={targetView} onChange={(e) => onTargetView(e.target.value as ViewId)} aria-label="目标视图">
            <option value="left">左视图</option>
            <option value="top">俯视图</option>
            <option value="front">主视图</option>
          </select>
        </label>
      </div>
      <div className="draft-body">
        <div className="draft-canvas" ref={containerRef} aria-label="逐笔制图动画画布" />
        <ol className="draft-steps" aria-label="绘图步骤与解释">
          {plan?.steps.map((s, i) => (
            <li key={s.index}>
              <button
                type="button"
                className={`draft-step${current === i ? ' active' : ''}${current > i ? ' done' : ''}`}
                onClick={() => v()?.engine.seekToIndex(i)}
              >
                <span className="ds-head">
                  <b>{s.index}</b>
                  <span className="ds-phase">{PHASE_LABEL[s.phase]}</span>
                  <span className={`ds-line lt-${s.lineType}`}>{s.lineType === 'visible' ? '粗实线' : s.lineType === 'hidden' ? '虚线' : s.lineType === 'center' ? '点画线' : '辅助'}</span>
                </span>
                <span className="ds-text">{s.explanation}</span>
              </button>
            </li>
          ))}
        </ol>
      </div>
    </div>
  );
}

export const DraftPlayer = memo(DraftPlayerImpl);
