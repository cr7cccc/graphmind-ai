/**
 * StorageService — 本地学习记录与设置（localStorage，版本化，容错）。
 * 仅保存非敏感数据于用户本机浏览器；解析失败返回默认值而不抛异常。
 * 后端可注入以便单元测试（Node 环境无 localStorage）。
 */
import type { RawSeg } from '../core/normalize2d';

export type DrawAssistance = 'independent' | 'hint' | 'answer' | 'review' | 'unknown';
export type DrawSave = 'saved' | 'history-failed' | 'progress-failed';
export interface DrawRecord {
  id: string;
  at: number;
  problemId: string;
  problemName: string;
  score: number;
  counts: Record<string, number>;
  segments: RawSeg[];
  assistance: DrawAssistance;
}

const isObject = (v: unknown): v is Record<string, unknown> => !!v && typeof v === 'object' && !Array.isArray(v);
const isTime = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(new Date(v).getTime());
const isCount = (v: unknown): v is number => typeof v === 'number' && Number.isSafeInteger(v) && v >= 0;
const isScore = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v) && v >= 0 && v <= 100;
const isPoint = (v: unknown): v is RawSeg['a'] => isObject(v) && Number.isFinite(v.x) && Number.isFinite(v.y);

// A partially corrupted drawing must never be silently restored as a different answer.
function readDrawRecord(row: unknown, index: number): DrawRecord | null {
  if (!isObject(row) || typeof row.problemId !== 'string' || !isScore(row.score) ||
    !isTime(row.at)) return null;
  const segments = Array.isArray(row.segments) && row.segments.every(seg =>
    isObject(seg) && isPoint(seg.a) && isPoint(seg.b) && (seg.a.x !== seg.b.x || seg.a.y !== seg.b.y) &&
    (seg.type === 'visible' || seg.type === 'hidden' || seg.type === 'center')) ? row.segments : [];
  const counts: Record<string, number> = {};
  if (isObject(row.counts)) {
    for (const key of ['correct', 'missing', 'extra', 'position', 'linetype', 'projection']) {
      const count = row.counts[key];
      if (typeof count === 'number' && Number.isSafeInteger(count) && count >= 0) counts[key] = count;
    }
  }
  const aid = row.assistance;
  return {
    id: typeof row.id === 'string' ? row.id : `legacy-${index}`,
    problemId: row.problemId, problemName: typeof row.problemName === 'string' ? row.problemName : '',
    score: row.score, at: row.at, counts, segments,
    assistance: aid === 'independent' || aid === 'review' || aid === 'hint' || aid === 'answer' ? aid : 'unknown',
  };
}

function drawBest(stored: unknown, history: DrawRecord[]): Record<string, number> {
  const best = new Map<string, number>();
  if (isObject(stored)) {
    for (const [id, score] of Object.entries(stored)) if (isScore(score)) best.set(id, score);
  }
  // A quota error can leave a newer result in history than in the summary.
  for (const row of history) best.set(row.problemId, Math.max(best.get(row.problemId) ?? 0, row.score));
  return Object.fromEntries(best);
}

function drawRecords(rows: unknown[]) {
  return rows.map(readDrawRecord).filter((r): r is DrawRecord => r !== null);
}

export interface Settings {
  theme: 'light' | 'dark' | 'auto';
  speed: number;
  showHidden: boolean;
  showCenter: boolean;
  showGuides: boolean;
  showLabels: boolean;
  showDims: boolean;
  link3d: boolean;
}

export interface AnswerRecord {
  at: number; // 时间戳 ms
  specId: string;
  specName: string;
  targetView: string;
  correct: boolean;
  problemId?: string;
  assistance?: 'independent' | 'answer';
}

interface QuizMiss {
  problemId: string;
  problemName: string;
  chosenLabel: string;
  correctLabel: string;
  at: number;
}

export interface Score {
  correct: number;
  total: number;
}

export interface SelfTestRecord {
  at: number;
  passed: number;
  count: number;
}

const SCHEMA_VERSION = 2;
const KEY = {
  version: 'gm-version',
  theme: 'gm-theme',
  settings: 'gm-settings',
  score: 'gm-practice-score',
  history: 'gm-history',
  selftest: 'gm-selftest',
  lastModel: 'gm-last-model',
  bank: 'gm-bank-progress',
  drawHistory: 'gm-draw-history',
  drawProgress: 'gm-draw-progress',
  quizMisses: 'gm-quiz-misses',
} as const;

export interface StorageBackend {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function memoryBackend(): StorageBackend {
  const map = new Map<string, string>();
  return {
    getItem: (k) => (map.has(k) ? map.get(k)! : null),
    setItem: (k, v) => void map.set(k, v),
    removeItem: (k) => void map.delete(k),
  };
}

const DEFAULT_SETTINGS: Settings = {
  theme: 'auto',
  speed: 1,
  showHidden: true,
  showCenter: true,
  showGuides: true,
  showLabels: true,
  showDims: true,
  link3d: true,
};

export class StorageService {
  private backend: StorageBackend;

  constructor(backend?: StorageBackend | null) {
    try {
      this.backend = backend ?? (typeof localStorage === 'undefined' ? memoryBackend() : localStorage);
    } catch {
      // A browser may block access to the storage object itself.
      const blocked = () => { throw new Error('本机存储不可用'); };
      this.backend = { ...memoryBackend(), setItem: blocked, removeItem: blocked };
    }
    try { this.migrate(); } catch { /* 隐私模式下仍允许本次练习与判题。 */ }
  }

  /** 一次性迁移：旧 schema（阶段01 仅 gm-theme / gm-practice-score）→ v2 */
  private migrate(): void {
    const v = this.backend.getItem(KEY.version);
    if (v === String(SCHEMA_VERSION)) return;
    // 旧主题值迁移为 settings.theme
    const legacyTheme = this.backend.getItem(KEY.theme);
    const settings = this.readSettings();
    if (legacyTheme === 'dark' || legacyTheme === 'light') settings.theme = legacyTheme;
    this.writeSettings(settings);
    if (this.backend.getItem(KEY.score) === null) {
      this.writeScore({ correct: 0, total: 0 });
    }
    this.backend.setItem(KEY.version, String(SCHEMA_VERSION));
  }

  private readJSON<T>(key: string, fallback: T): T {
    try {
      const raw = this.backend.getItem(key);
      if (!raw) return fallback;
      return JSON.parse(raw) as T;
    } catch {
      return fallback; // 损坏数据静默回退默认值（不虚构数据）
    }
  }

  private writeJSON(key: string, value: unknown): void {
    try {
      this.backend.setItem(key, JSON.stringify(value));
    } catch {
      // 写入失败（隐私模式/容量满）：忽略，读操作仍安全
    }
  }

  /** localStorage 没有事务。批量操作出错时按相反顺序尽力还原已写入的键。 */
  private writeBatch(changes: [string, string | null][]): boolean {
    const prior: [string, string | null][] = [];
    const apply = (key: string, value: string | null) => value === null
      ? this.backend.removeItem(key) : this.backend.setItem(key, value);
    try {
      for (const [key, value] of changes) {
        const old = this.backend.getItem(key);
        apply(key, value);
        prior.push([key, old]);
      }
      return true;
    } catch {
      for (const [key, value] of prior.reverse()) {
        try { apply(key, value); } catch { /* 权限可能已撤销，仍需尝试还原其他键。 */ }
      }
      return false;
    }
  }

  // ---- 设置 ----
  getSettings(): Settings {
    return this.readSettings();
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    this.writeSettings(next);
    return next;
  }

  private readSettings(): Settings {
    const raw = this.readJSON<unknown>(KEY.settings, null);
    const next = { ...DEFAULT_SETTINGS };
    if (!isObject(raw)) return next;
    if (raw.theme === 'light' || raw.theme === 'dark' || raw.theme === 'auto') next.theme = raw.theme;
    if (typeof raw.speed === 'number' && [0.5, 1, 2, 4].includes(raw.speed)) next.speed = raw.speed;
    for (const k of ['showHidden', 'showCenter', 'showGuides', 'showLabels', 'showDims', 'link3d'] as const) {
      if (typeof raw[k] === 'boolean') next[k] = raw[k];
    }
    return next;
  }

  private writeSettings(s: Settings): void {
    this.writeJSON(KEY.settings, s);
  }

  // ---- 练习计分与历史 ----
  getScore(): Score {
    const s = this.readJSON<unknown>(KEY.score, null);
    if (isObject(s) && isCount(s.correct) && isCount(s.total) && s.correct <= s.total) {
      return { correct: s.correct, total: s.total };
    }
    return { correct: 0, total: 0 };
  }

  private answerChanges(rec: Omit<AnswerRecord, 'at'>, at: number) {
    const score = this.getScore();
    const next: Score = { correct: score.correct + (rec.correct ? 1 : 0), total: score.total + 1 };
    const history = [{ ...rec, at }, ...this.getHistory()].slice(0, 200);
    const changes: [string, string][] = [
      [KEY.score, JSON.stringify(next)], [KEY.history, JSON.stringify(history)],
    ];
    return { next, changes };
  }

  recordAnswer(rec: Omit<AnswerRecord, 'at'>): Score {
    const { next, changes } = this.answerChanges(rec, Date.now());
    return this.writeBatch(changes) ? next : this.getScore();
  }

  recordBankAnswer(rec: Omit<AnswerRecord, 'at'> & { problemId: string }, miss?: Omit<QuizMiss, 'at' | 'problemId'>): boolean {
    const at = Date.now();
    const { changes } = this.answerChanges(rec, at);
    const progress = this.getBankProgress();
    const solved = rec.correct || !!progress[rec.problemId]?.solved;
    progress[rec.problemId] = { seen: true, solved, at };
    changes.push([KEY.bank, JSON.stringify(progress)]);
    if (!rec.correct && miss) {
      const misses = [{ ...miss, problemId: rec.problemId, at }, ...this.getQuizMisses()];
      changes.push([KEY.quizMisses, JSON.stringify(misses.slice(0, 40))]);
    }
    return this.writeBatch(changes);
  }

  resetScore(): void {
    this.writeScore({ correct: 0, total: 0 });
    this.writeJSON(KEY.history, []);
  }

  getHistory(): AnswerRecord[] {
    const list = this.readJSON<AnswerRecord[]>(KEY.history, []);
    return Array.isArray(list) ? list.filter(r => isObject(r) && isTime(r.at) &&
      typeof r.specId === 'string' && typeof r.specName === 'string' && typeof r.targetView === 'string' &&
      typeof r.correct === 'boolean') : [];
  }

  // ---- 自检记录 ----
  recordSelfTest(passed: number, count: number): void {
    this.writeJSON(KEY.selftest, { at: Date.now(), passed, count } satisfies SelfTestRecord);
  }

  getSelfTest(): SelfTestRecord | null {
    const r = this.readJSON<SelfTestRecord | null>(KEY.selftest, null);
    return r && isTime(r.at) && isCount(r.passed) && isCount(r.count) && r.passed <= r.count ? r : null;
  }

  // ---- 题库学习进度（阶段08） ----
  getBankProgress(): Record<string, { seen: boolean; solved: boolean; at: number }> {
    const r = this.readJSON<Record<string, { seen: boolean; solved: boolean; at: number }> | null>(KEY.bank, null);
    if (!isObject(r)) return {};
    return Object.fromEntries(Object.entries(r).filter(([, row]) => isObject(row) && isTime(row.at) &&
      typeof row.seen === 'boolean' && typeof row.solved === 'boolean'));
  }

  markBankSeen(id: string): void {
    const all = this.getBankProgress();
    const cur = all[id] ?? { seen: false, solved: false, at: 0 };
    all[id] = { ...cur, seen: true, at: Date.now() };
    this.writeJSON(KEY.bank, all);
  }

  markBankSolved(id: string): void {
    const all = this.getBankProgress();
    all[id] = { seen: true, solved: true, at: Date.now() };
    this.writeJSON(KEY.bank, all);
  }

  // ---- 自测错因记录（供教学助手“错误分析/学习建议”使用，仅本机） ----
  recordQuizMiss(problemId: string, problemName: string, chosenLabel: string, correctLabel: string): void {
    const list = this.getQuizMisses();
    list.unshift({ problemId, problemName, chosenLabel, correctLabel, at: Date.now() });
    this.writeJSON(KEY.quizMisses, list.slice(0, 40));
  }

  getQuizMisses(): QuizMiss[] {
    const r = this.readJSON<QuizMiss[]>(KEY.quizMisses, []);
    return Array.isArray(r) ? r.filter(row => isObject(row) && isTime(row.at) &&
      typeof row.problemId === 'string' && typeof row.problemName === 'string' &&
      typeof row.chosenLabel === 'string' && typeof row.correctLabel === 'string') : [];
  }

  // ---- 绘图练习历史与进度（阶段11，仅本机，不跨设备同步） ----
  private drawRows(): unknown[] | null {
    try {
      const rows: unknown = JSON.parse(this.backend.getItem(KEY.drawHistory) ?? '[]');
      return Array.isArray(rows) ? rows : null;
    } catch { return null; }
  }

  readDrawHistory() {
    const rows = this.drawRows();
    const records = drawRecords(rows ?? []);
    return { records, unreadable: rows === null, skipped: (rows?.length ?? 0) - records.length };
  }

  getDrawHistory(): DrawRecord[] {
    return this.readDrawHistory().records;
  }

  addDrawRecord(rec: Omit<DrawRecord, 'at' | 'id' | 'assistance'> & Partial<Pick<DrawRecord, 'id' | 'assistance'>>): DrawSave {
    const rows = this.drawRows();
    if (!rows) return 'history-failed';
    const id = rec.id ?? `d${Date.now()}-${Math.random().toString(36).slice(2)}`;
    // Retry the progress write without duplicating a successfully saved attempt.
    if (!rows.some(r => isObject(r) && r.id === id)) {
      try {
        rows.unshift({ ...rec, id, at: Date.now() });
        this.backend.setItem(KEY.drawHistory, JSON.stringify(rows));
      } catch { return 'history-failed'; }
    }
    try {
      const stored: unknown = JSON.parse(this.backend.getItem(KEY.drawProgress) ?? '{}');
      if (!isObject(stored)) return 'progress-failed';
      this.backend.setItem(KEY.drawProgress, JSON.stringify(drawBest(stored, drawRecords(rows))));
      return 'saved';
    } catch { return 'progress-failed'; }
  }

  getDrawProgress(history = this.getDrawHistory()): Record<string, number> {
    return drawBest(this.readJSON<unknown>(KEY.drawProgress, {}), history);
  }

  // ---- 最近模型 ----
  setLastModel(specId: string): void {
    try {
      this.backend.setItem(KEY.lastModel, specId);
    } catch {
      /* 忽略 */
    }
  }

  getLastModel(): string | null {
    try {
      return this.backend.getItem(KEY.lastModel);
    } catch {
      return null;
    }
  }

  // ---- 全量清除（学习记录页提供，需用户点击） ----
  clearAll(): boolean {
    return this.writeBatch([
      KEY.settings, KEY.theme, KEY.score, KEY.history, KEY.selftest, KEY.lastModel,
      KEY.bank, KEY.drawHistory, KEY.drawProgress, KEY.quizMisses,
    ].map(k => [k, null]));
  }

  private writeScore(s: Score): void {
    this.writeJSON(KEY.score, s);
  }
}

/** 浏览器默认单例（SSR/Node 测试环境自动退化为内存后端） */
export const storage = new StorageService();
