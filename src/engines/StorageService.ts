/**
 * StorageService — 本地学习记录与设置（localStorage，版本化，容错）。
 * 仅保存非敏感数据于用户本机浏览器；解析失败返回默认值而不抛异常。
 * 后端可注入以便单元测试（Node 环境无 localStorage）。
 */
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
    if (backend) {
      this.backend = backend;
    } else if (typeof localStorage !== 'undefined') {
      this.backend = localStorage;
    } else {
      this.backend = memoryBackend();
    }
    this.migrate();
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

  // ---- 设置 ----
  getSettings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.readJSON<Partial<Settings>>(KEY.settings, {}) };
  }

  updateSettings(patch: Partial<Settings>): Settings {
    const next = { ...this.getSettings(), ...patch };
    this.writeSettings(next);
    return next;
  }

  private readSettings(): Settings {
    return { ...DEFAULT_SETTINGS, ...this.readJSON<Partial<Settings>>(KEY.settings, {}) };
  }

  private writeSettings(s: Settings): void {
    this.writeJSON(KEY.settings, s);
  }

  // ---- 练习计分与历史 ----
  getScore(): Score {
    const s = this.readJSON<Partial<Score>>(KEY.score, {});
    return {
      correct: typeof s.correct === 'number' && s.correct >= 0 ? s.correct : 0,
      total: typeof s.total === 'number' && s.total >= 0 ? s.total : 0,
    };
  }

  recordAnswer(rec: Omit<AnswerRecord, 'at'>): Score {
    const score = this.getScore();
    const next: Score = { correct: score.correct + (rec.correct ? 1 : 0), total: score.total + 1 };
    this.writeScore(next);
    const history = this.getHistory();
    history.unshift({ ...rec, at: Date.now() });
    this.writeJSON(KEY.history, history.slice(0, 200));
    return next;
  }

  resetScore(): void {
    this.writeScore({ correct: 0, total: 0 });
    this.writeJSON(KEY.history, []);
  }

  getHistory(): AnswerRecord[] {
    const list = this.readJSON<AnswerRecord[]>(KEY.history, []);
    return Array.isArray(list) ? list.filter((r) => r && typeof r.at === 'number' && typeof r.specId === 'string') : [];
  }

  // ---- 自检记录 ----
  recordSelfTest(passed: number, count: number): void {
    this.writeJSON(KEY.selftest, { at: Date.now(), passed, count } satisfies SelfTestRecord);
  }

  getSelfTest(): SelfTestRecord | null {
    const r = this.readJSON<SelfTestRecord | null>(KEY.selftest, null);
    return r && typeof r.at === 'number' ? r : null;
  }

  // ---- 题库学习进度（阶段08） ----
  getBankProgress(): Record<string, { seen: boolean; solved: boolean; at: number }> {
    const r = this.readJSON<Record<string, { seen: boolean; solved: boolean; at: number }> | null>(KEY.bank, null);
    return r && typeof r === 'object' ? r : {};
  }

  markBankSeen(id: string): void {
    const all = this.getBankProgress();
    const cur = all[id] ?? { seen: false, solved: false, at: 0 };
    all[id] = { ...cur, seen: true, at: Date.now() };
    this.writeJSON(KEY.bank, all);
  }

  markBankSolved(id: string): void {
    const all = this.getBankProgress();
    const cur = all[id] ?? { seen: false, solved: false, at: 0 };
    all[id] = { seen: true, solved: true, at: Date.now() };
    this.writeJSON(KEY.bank, all);
  }

  // ---- 自测错因记录（供教学助手“错误分析/学习建议”使用，仅本机） ----
  recordQuizMiss(problemId: string, problemName: string, chosenLabel: string, correctLabel: string): void {
    const list = this.getQuizMisses();
    list.unshift({ problemId, problemName, chosenLabel, correctLabel, at: Date.now() });
    this.writeJSON(KEY.quizMisses, list.slice(0, 40));
  }

  getQuizMisses(): { problemId: string; problemName: string; chosenLabel: string; correctLabel: string; at: number }[] {
    const r = this.readJSON<unknown[]>(KEY.quizMisses, []);
    return Array.isArray(r) ? (r as never[]) : [];
  }

  // ---- 绘图练习历史与进度（阶段11，仅本机，不跨设备同步） ----
  getDrawHistory(): { id: string; problemId: string; problemName: string; at: number; score: number; counts: Record<string, number>; segments: { a: { x: number; y: number }; b: { x: number; y: number }; type: string }[] }[] {
    const r = this.readJSON<unknown[]>(KEY.drawHistory, []);
    return Array.isArray(r) ? (r as never[]) : [];
  }

  addDrawRecord(rec: { problemId: string; problemName: string; score: number; counts: Record<string, number>; segments: { a: { x: number; y: number }; b: { x: number; y: number }; type: string }[] }): void {
    const list = this.getDrawHistory();
    list.unshift({ id: `d${Date.now()}`, at: Date.now(), ...rec });
    this.writeJSON(KEY.drawHistory, list.slice(0, 50));
    const prog = this.readJSON<Record<string, number>>(KEY.drawProgress, {});
    prog[rec.problemId] = Math.max(prog[rec.problemId] ?? 0, rec.score);
    this.writeJSON(KEY.drawProgress, prog);
  }

  getDrawProgress(): Record<string, number> {
    return this.readJSON<Record<string, number>>(KEY.drawProgress, {});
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
  clearAll(): void {
    for (const k of [
      KEY.settings, KEY.score, KEY.history, KEY.selftest, KEY.lastModel,
      KEY.bank, KEY.drawHistory, KEY.drawProgress, KEY.quizMisses,
    ]) {
      try {
        this.backend.removeItem(k);
      } catch {
        /* 忽略 */
      }
    }
  }

  private writeScore(s: Score): void {
    this.writeJSON(KEY.score, s);
  }
}

/** 浏览器默认单例（SSR/Node 测试环境自动退化为内存后端） */
export const storage = new StorageService(typeof localStorage !== 'undefined' ? localStorage : null);
