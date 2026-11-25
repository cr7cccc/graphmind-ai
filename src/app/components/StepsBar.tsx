/**
 * StepsBar — 工作台底部：教学步骤（AITutor）+ 逐笔播放控制。
 * 步骤与动画时间轴双向联动：动画进行中高亮当前步骤；点击步骤跳转到该组第一笔。
 */
import { memo } from 'react';
import type { TutorStep } from '../../engines/AITutor';

interface Props {
  steps: TutorStep[];
  activeStep: number | null;
  stepFirstIndex: (number | null)[];
  playing: boolean;
  progress01: number;
  progressLabel: string;
  speed: number;
  link3d: boolean;
  onPlay: () => void;
  onStep: () => void;
  onReset: () => void;
  onSeek: (t01: number) => void;
  onSpeed: (v: number) => void;
  onLink3d: (v: boolean) => void;
  onSeekStep: (stepIndex: number) => void;
  aiBadge?: boolean;
}

function StepsBarImpl(props: Props) {
  const { steps, activeStep, stepFirstIndex, playing, progress01, progressLabel, speed, link3d } = props;
  return (
    <div className="steps-bar" data-testid="steps-bar">
      <div className="steps-row" role="list" aria-label="教学步骤">
        <span className="steps-title">
          教学步骤
          {props.aiBadge && <span className="dev-badge" title="当前为规则式讲解引擎，由真实几何数据生成；大模型增强为后续阶段">规则引擎 · AI 增强<span className="dev-tag">开发中</span></span>}
        </span>
        <ol className="steps-list">
          {steps.map((s, i) => (
            <li key={s.key}>
              <button
                type="button"
                className={`step-chip${activeStep === i ? ' active' : ''}`}
                title={s.body}
                data-step={i}
                onClick={() => props.onSeekStep(i)}
              >
                <span className="step-num">{i + 1}</span>
                {s.title}
              </button>
            </li>
          ))}
        </ol>
      </div>

      <div className="player-row">
        <button className="play-btn" type="button" aria-label={playing ? '暂停逐笔动画' : '播放逐笔动画'} onClick={props.onPlay}>
          <svg viewBox="0 0 24 24" className="icon icon-play" style={{ display: playing ? 'none' : 'block' }}>
            <path d="M8 5v14l11-7Z" fill="currentColor" />
          </svg>
          <svg viewBox="0 0 24 24" className="icon icon-pause" style={{ display: playing ? 'block' : 'none' }}>
            <path d="M7 5h4v14H7zM13 5h4v14h-4z" fill="currentColor" />
          </svg>
        </button>
        <button className="chip-btn" type="button" title="下一笔" onClick={props.onStep}>单步</button>
        <button className="chip-btn" type="button" title="回到起点" onClick={props.onReset}>重置</button>
        <label className="speed-label">
          速度
          <select aria-label="动画速度" value={speed} onChange={(e) => props.onSpeed(Number(e.target.value))}>
            <option value={0.5}>0.5×</option>
            <option value={1}>1×</option>
            <option value={2}>2×</option>
            <option value={4}>4×</option>
          </select>
        </label>
        <label className="link-toggle" title="动画笔画在三维模型上同步高亮">
          <input type="checkbox" checked={link3d} onChange={(e) => props.onLink3d(e.target.checked)} /> 3D 联动
        </label>
        <span className="stroke-label">{progressLabel}</span>
        <input
          className="anim-progress"
          type="range"
          min={0}
          max={1000}
          value={Math.round(progress01 * 1000)}
          step={1}
          aria-label="动画进度"
          onChange={(e) => props.onSeek(Number(e.target.value) / 1000)}
        />
      </div>
    </div>
  );
}


export const StepsBar = memo(StepsBarImpl);
