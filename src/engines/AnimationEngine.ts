/**
 * AnimationEngine — 逐步绘制与动画控制（纯逻辑，无 DOM）。
 * 拥有播放时间轴：t（秒）、速度、播放状态；渲染器（DrawingView）订阅变更事件
 * 后按 t 应用到 SVG。时间轴规则：中心线 → 可见轮廓 → 虚线（顺序由 ProjectionEngine
 * 的 drawing.order 给出），每笔时长 = clamp(0.3, 2.4, 0.3 + 长度×0.018) 秒。
 */
import type { Stroke2D } from './spec';

export interface TimelineEntry {
  id: number;
  index: number;
  length: number;
  duration: number;
  start: number; // 累计起始时刻
}

export const MIN_STROKE_DURATION = 0.3;
export const MAX_STROKE_DURATION = 2.4;
export const DURATION_PER_LENGTH = 0.018;

export function durationForLength(len: number): number {
  return Math.min(MAX_STROKE_DURATION, Math.max(MIN_STROKE_DURATION, MIN_STROKE_DURATION + len * DURATION_PER_LENGTH));
}

export interface LocateResult {
  index: number; // 当前笔画序号
  frac: number; // 当前笔画内部进度 0..1
  done: boolean;
}

export class AnimationEngine {
  private entries: TimelineEntry[] = [];
  private total = 0;
  private t = 0;
  private playing = false;
  private speed = 1;
  private listeners = new Set<() => void>();

  /** 依据投影笔画顺序与实测路径长度建立时间轴（渲染器量长后传入） */
  setTimeline(order: Stroke2D[], lengths: Map<number, number>): void {
    this.entries = [];
    let start = 0;
    order.forEach((s, index) => {
      const len = lengths.get(s.id) ?? 0;
      const duration = durationForLength(len);
      this.entries.push({ id: s.id, index, length: len, duration, start });
      start += duration;
    });
    this.total = start;
    this.t = 0;
    this.playing = false;
    this.emit();
  }

  get isPlaying(): boolean {
    return this.playing;
  }

  get time(): number {
    return this.t;
  }

  get totalTime(): number {
    return this.total;
  }

  get entryCount(): number {
    return this.entries.length;
  }

  progress01(): number {
    return this.total > 0 ? this.t / this.total : 0;
  }

  locate(t = this.t): LocateResult {
    const N = this.entries.length;
    if (N === 0) return { index: 0, frac: 0, done: true };
    if (t >= this.total) return { index: N - 1, frac: 1, done: true };
    let i = N - 1;
    for (let k = 0; k < N; k++) {
      if (t < this.entries[k].start + this.entries[k].duration) {
        i = k;
        break;
      }
    }
    const e = this.entries[i];
    const frac = Math.min(1, Math.max(0, (t - e.start) / e.duration));
    return { index: i, frac, done: false };
  }

  /** 当前正在绘制的笔画（完成/未开始时为 null） */
  activeStroke(order: Stroke2D[]): Stroke2D | null {
    if (this.t <= 0 || this.t >= this.total) return null;
    return order[this.locate().index] ?? null;
  }

  /** 前进一帧（渲染器 rAF 驱动）；返回是否仍在播放 */
  tick(dt: number): boolean {
    if (!this.playing) return false;
    this.t = Math.min(this.total, this.t + Math.min(0.1, Math.max(0, dt)) * this.speed);
    this.emit();
    if (this.t >= this.total) {
      this.playing = false;
      this.emit();
      return false;
    }
    return true;
  }

  play(): void {
    if (this.total === 0) return;
    if (this.t >= this.total) this.t = 0;
    this.playing = true;
    this.emit();
  }

  pause(): void {
    this.playing = false;
    this.emit();
  }

  reset(): void {
    this.playing = false;
    this.t = 0;
    this.emit();
  }

  /** 单步：跳到当前笔画的结束时刻 */
  step(): void {
    this.playing = false;
    const N = this.entries.length;
    if (N === 0 || this.t >= this.total) return;
    const { index } = this.locate();
    const e = this.entries[index];
    this.t = e.start + e.duration;
    this.emit();
  }

  /** 上一步：跳到上一笔的结束时刻（反向切步；留 epsilon 使 locate 仍归属该笔） */
  stepBack(): void {
    this.playing = false;
    const N = this.entries.length;
    if (N === 0) return;
    const { index } = this.locate();
    const target = Math.max(0, index - 1);
    const e = this.entries[target];
    this.t = Math.max(e.start, e.start + e.duration - 1e-4);
    this.emit();
  }

  /** 跳到第 index 笔的结束时刻（随机跳转一致性用） */
  seekToStepEnd(index: number): void {
    this.playing = false;
    const e = this.entries[Math.max(0, Math.min(index, this.entries.length - 1))];
    if (e) this.t = e.start + e.duration;
    this.emit();
  }

  setSpeed(v: number): void {
    this.speed = v > 0 ? v : 1;
  }

  get currentSpeed(): number {
    return this.speed;
  }

  seek01(v: number): void {
    this.t = Math.min(1, Math.max(0, v)) * this.total;
    this.emit();
  }

  /** 跳到第 index 笔的起始时刻（步骤条定位用） */
  seekToIndex(index: number): void {
    this.playing = false;
    const e = this.entries[Math.max(0, Math.min(index, this.entries.length - 1))];
    if (e) this.t = e.start + 0.0001;
    this.emit();
  }

  /** 某笔画在时间轴中的序号（找不到返回 null） */
  indexOfStroke(id: number): number | null {
    const e = this.entries.find((x) => x.id === id);
    return e ? e.index : null;
  }

  onChange(fn: () => void): () => void {
    this.listeners.add(fn);
    return () => this.listeners.delete(fn);
  }

  private emit(): void {
    for (const fn of this.listeners) fn();
  }
}
