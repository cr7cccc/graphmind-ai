/**
 * 补画第三视图练习模式：已知两视图 → 选择正确第三视图 → 即时反馈 → 下一题。
 * 候选题目全部由统一几何内核生成；计分持久化于本机 localStorage。
 */
import { generateExercise, type Exercise } from '../core/exercise';
import { renderViewSVG } from './miniview';
import { MODEL_LIBRARY } from '../core/library';
import { VIEW_META, type ViewId } from '../core/types';

const SCORE_KEY = 'gm-practice-score';
const LETTERS = ['A', 'B', 'C', 'D'];

export class Practice {
  private exercise: Exercise | null = null;
  private answered = false;
  private score = { correct: 0, total: 0 };

  constructor() {
    try {
      const raw = localStorage.getItem(SCORE_KEY);
      if (raw) this.score = JSON.parse(raw);
    } catch {
      /* 忽略损坏数据 */
    }
    const sel = document.getElementById('practice-model') as HTMLSelectElement | null;
    if (sel) {
      sel.innerHTML = '<option value="">随机模型</option>' + MODEL_LIBRARY.map((s) => `<option value="${s.id}">${s.name}</option>`).join('');
      sel.addEventListener('change', () => this.start());
    }
    document.getElementById('btn-next')?.addEventListener('click', () => this.start());
    document.getElementById('btn-reset-score')?.addEventListener('click', () => {
      this.score = { correct: 0, total: 0 };
      this.save();
      this.renderScore();
    });
    this.renderScore();
  }

  private save(): void {
    try {
      localStorage.setItem(SCORE_KEY, JSON.stringify(this.score));
    } catch {
      /* 存储不可用时不影响练习 */
    }
  }

  private renderScore(): void {
    const c = document.getElementById('score-correct');
    const t = document.getElementById('score-total');
    const r = document.getElementById('score-rate');
    if (c) c.textContent = String(this.score.correct);
    if (t) t.textContent = String(this.score.total);
    if (r) r.textContent = this.score.total ? `${Math.round((this.score.correct / this.score.total) * 100)}%` : '—';
  }

  start(): void {
    const sel = document.getElementById('practice-model') as HTMLSelectElement | null;
    const specId = sel?.value || undefined;
    this.exercise = generateExercise(specId, 'left');
    this.answered = false;
    this.render();
  }

  private render(): void {
    const ex = this.exercise;
    if (!ex) return;
    const knownBox = document.getElementById('known-views');
    const prompt = document.getElementById('practice-prompt');
    const grid = document.getElementById('options-grid');
    const feedback = document.getElementById('feedback');
    const targetName = document.getElementById('target-name');
    if (!knownBox || !grid) return;
    if (feedback) feedback.hidden = true;
    if (targetName) targetName.textContent = VIEW_META[ex.targetView].title;

    knownBox.innerHTML = '';
    for (const v of ex.knownViews) {
      const g = ex.known[v];
      if (!g) continue;
      const fig = document.createElement('figure');
      fig.className = 'known-fig';
      fig.appendChild(renderViewSVG(g));
      const cap = document.createElement('figcaption');
      cap.textContent = `${VIEW_META[v].title} · ${VIEW_META[v].subtitle.split(' · ')[0]}`;
      fig.appendChild(cap);
      knownBox.appendChild(fig);
    }
    if (prompt) {
      prompt.innerHTML = `模型：<strong>${ex.name}</strong>。请根据已知两视图，运用<span class="hl">长对正 · 高平齐 · 宽相等</span>选出正确的${VIEW_META[ex.targetView].title}。`;
    }

    grid.innerHTML = '';
    ex.options.forEach((opt, i) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'option-card';
      card.dataset.index = String(i);
      const badge = document.createElement('span');
      badge.className = 'option-letter';
      badge.textContent = LETTERS[i];
      card.appendChild(badge);
      card.appendChild(renderViewSVG(opt.graphic));
      card.addEventListener('click', () => this.answer(i));
      grid.appendChild(card);
    });
  }

  private answer(index: number): void {
    if (this.answered || !this.exercise) return;
    this.answered = true;
    const ex = this.exercise;
    const chosen = ex.options[index];
    const isCorrect = chosen.correct;
    this.score.total++;
    if (isCorrect) this.score.correct++;
    this.save();
    this.renderScore();

    const cards = [...document.querySelectorAll<HTMLButtonElement>('.option-card')];
    cards.forEach((card, i) => {
      card.disabled = true;
      if (ex.options[i].correct) card.classList.add('correct');
      else if (i === index) card.classList.add('wrong');
      else card.classList.add('dim');
    });

    const feedback = document.getElementById('feedback');
    const icon = document.getElementById('feedback-icon');
    const title = document.getElementById('feedback-title');
    const explain = document.getElementById('feedback-explain');
    if (feedback) {
      feedback.hidden = false;
      feedback.classList.toggle('ok', isCorrect);
      feedback.classList.toggle('no', !isCorrect);
    }
    if (icon) icon.textContent = isCorrect ? '✓' : '✗';
    if (title) title.textContent = isCorrect ? '回答正确，空间关系判断准确！' : '正确答案已标出，对照三等关系再理解一遍。';
    if (explain) explain.textContent = ex.explanation;
  }
}