/**
 * App — 路由与全局布局（顶栏导航 / 页脚 / 关于对话框）。
 * 页面：首页 / 工作台 / 交互题库 / 学习记录 / 帮助。
 */
import { lazy, Suspense, useEffect, useLayoutEffect, useRef, useState, type ComponentType } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { useGlassLighting } from './useGlassLighting';
import { HomePage } from './pages/HomePage';
import { ProblemsPage } from './pages/ProblemsPage';

/**
 * 页面分块按需加载 + 失败重试一次（400ms 后）。
 * 弱网/瞬时失败时不再因单次分块请求失败而整页不可用；仍失败则交给 ErrorBoundary 显示真实错误。
 */
function lazyRetry(name: string, f: () => Promise<{ default: ComponentType }>) {
  return lazy(async () => {
    try {
      return await f();
    } catch (e) {
      await new Promise((r) => setTimeout(r, 400));
      try {
        return await f();
      } catch {
        throw new Error(`页面分块「${name}」加载失败（已重试 1 次），请检查网络后点击重试`);
      }
    }
  });
}

const importWorkbench = () => import('./pages/WorkbenchPage').then((m) => ({ default: m.WorkbenchPage }));
const importRecords = () => import('./pages/RecordsPage').then((m) => ({ default: m.RecordsPage }));
const importHelp = () => import('./pages/HelpPage').then((m) => ({ default: m.HelpPage }));
const importSolver = () => import('./pages/SolverPage').then((m) => ({ default: m.SolverPage }));
const importRecognize = () => import('./pages/RecognizePage').then((m) => ({ default: m.RecognizePage }));
const importPractice = () => import('./pages/PracticePage').then((m) => ({ default: m.PracticePage }));

const WorkbenchPage = lazyRetry('工作台', importWorkbench);
const RecordsPage = lazyRetry('学习记录', importRecords);
const HelpPage = lazyRetry('帮助', importHelp);
const SolverPage = lazyRetry('求解工作台', importSolver);
const RecognizePage = lazyRetry('识别校正', importRecognize);
const PracticePage = lazyRetry('绘图练习', importPractice);
const AiSettingsPage = lazyRetry('AI API 设置', () => import('./pages/AiSettingsPage').then((module) => ({ default: module.AiSettingsPage })));

/** 导航预取：指针按下即启动分块请求，点击后几乎无等待（已加载则浏览器/模块缓存直接命中） */
const PREFETCH: Record<string, () => void> = {
  '/workbench': () => void importWorkbench().catch(() => {}),
  '/records': () => void importRecords().catch(() => {}),
  '/help': () => void importHelp().catch(() => {}),
  '/solver': () => void importSolver().catch(() => {}),
  '/recognize': () => void importRecognize().catch(() => {}),
  '/practice': () => void importPractice().catch(() => {}),
};
import { ErrorBoundary } from './ErrorBoundary';
import { storage } from '../engines/StorageService';
import { APP_VERSION } from '../core/version';

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/workbench', label: '工作台', end: false },
  { to: '/problems', label: '题库', end: false },
  { to: '/solver', label: '求解', end: false },
  { to: '/recognize', label: '识别校正', end: false },
  { to: '/practice', label: '练习中心', end: false },
  { to: '/ai-settings', label: 'API 设置', end: false },
  { to: '/help', label: '帮助', end: false },
];

function useTheme() {
  const [theme, setTheme] = useState<'light' | 'dark'>(() => {
    const saved = storage.getSettings().theme;
    if (saved === 'light' || saved === 'dark') return saved;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  });
  useEffect(() => {
    document.documentElement.dataset.theme = theme;
  }, [theme]);
  const toggle = () => {
    const next = theme === 'dark' ? 'light' : 'dark';
    storage.updateSettings({ theme: next });
    setTheme(next);
  };
  return { theme, toggle };
}

function AboutDialog({ onDismiss }: { onDismiss: () => void }) {
  const [closing, setClosing] = useState(false);
  const closeButton = useRef<HTMLButtonElement>(null);
  useEffect(() => { closeButton.current?.focus(); }, []);
  useEffect(() => {
    if (!closing) return;
    const timeout = window.setTimeout(onDismiss, 180);
    return () => clearTimeout(timeout);
  }, [closing, onDismiss]);
  const close = () => {
    if (matchMedia('(prefers-reduced-motion: reduce)').matches) onDismiss();
    else setClosing(true);
  };
  return (
    <div className="modal-backdrop" data-closing={closing || undefined} onClick={close} role="presentation">
      <div className="about-dialog-panel glass-surface glass-dialog" role="dialog" aria-modal="true" aria-label="关于" data-glass-light onClick={(e) => e.stopPropagation()} onKeyDown={(e) => {
        if (e.key === 'Escape') { e.stopPropagation(); close(); }
        if (e.key === 'Tab') { e.preventDefault(); closeButton.current?.focus(); }
      }}>
        <h2>关于 GraphMind AI</h2>
        <p>智绘 · 工程制图与三视图学习</p>
        <ul>
          <li>转动模型，对照第一角投影。</li>
          <li>逐笔学制图，定位对应棱线。</li>
          <li>用两图求解，用第三图复核。</li>
        </ul>
        <p className="about-meta">版本 {APP_VERSION} · 学习记录保存在本机</p>
        <div className="modal-actions">
          <button className="primary-btn" type="button" ref={closeButton} onClick={close}>关闭</button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const { theme, toggle } = useTheme();
  const [aboutOpen, setAboutOpen] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const location = useLocation();
  const shell = useRef<HTMLDivElement>(null);
  const topbar = useRef<HTMLElement>(null);
  const menuButton = useRef<HTMLButtonElement>(null);
  const aboutButton = useRef<HTMLButtonElement>(null);
  useGlassLighting(shell);

  useLayoutEffect(() => {
    setMenuOpen(false);
    if (!location.hash && !document.activeElement?.closest('.bank-detail')) {
      window.scrollTo({ top: 0, behavior: 'instant' });
    }
  }, [location.pathname]);

  useEffect(() => {
    if (!menuOpen) return;
    const outside = (event: PointerEvent) => {
      if (event.target instanceof Node && !topbar.current?.contains(event.target)) setMenuOpen(false);
    };
    const escape = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return;
      setMenuOpen(false);
      menuButton.current?.focus();
    };
    document.addEventListener('pointerdown', outside);
    document.addEventListener('keydown', escape);
    return () => {
      document.removeEventListener('pointerdown', outside);
      document.removeEventListener('keydown', escape);
    };
  }, [menuOpen]);

  // 首屏空闲后预热核心学习页分块（仅工作台一个分块，代价可控）：
  // 之后即使网络短暂不可用，进入工作台仍可命中已加载模块。
  useEffect(() => {
    const w = window as unknown as {
      requestIdleCallback?: (cb: () => void, o?: { timeout: number }) => number;
      cancelIdleCallback?: (h: number) => void;
    };
    const fire = () => {
      if (window.location.pathname !== '/workbench') PREFETCH['/workbench']?.();
    };
    const h = w.requestIdleCallback ? w.requestIdleCallback(fire, { timeout: 4000 }) : window.setTimeout(fire, 3000);
    return () => {
      if (w.requestIdleCallback && w.cancelIdleCallback) w.cancelIdleCallback(h as number);
      else clearTimeout(h as number);
    };
  }, []);

  return (
    <div ref={shell} className="app-shell" data-page={location.pathname}>
      <a className="skip-link" href="#main">跳到主要内容</a>
      <header ref={topbar} className="topbar glass-surface glass-dock" data-glass-light>
        <div className="brand">
          <NavLink to="/" className="brand-link" aria-label="返回首页">
            <img className="brand-mark" src={`${import.meta.env.BASE_URL}favicon.png`} alt="" width={28} height={28} />
            <span className="brand-text">
              <h1>GraphMind AI</h1>
              <span>智绘 · 智能工程图学教学平台</span>
            </span>
          </NavLink>
        </div>
        <button ref={menuButton} className="icon-btn mobile-menu" type="button" aria-label={menuOpen ? '收起导航' : '展开导航'} aria-expanded={menuOpen} aria-controls="site-nav" onClick={() => setMenuOpen(!menuOpen)}>
          <svg viewBox="0 0 24 24" className="icon" fill="none" stroke="currentColor" strokeWidth="1.7" aria-hidden="true"><path d={menuOpen ? 'm6 6 12 12M18 6 6 18' : 'M4 8h16M4 16h16'} strokeLinecap="round" /></svg>
        </button>
        <nav id="site-nav" className={`main-nav${menuOpen ? ' menu-open' : ''}`} aria-label="页面导航">
          {NAV.map((n) => (
            <NavLink
              key={n.to}
              to={n.to}
              end={n.end}
              className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}
              onClick={() => setMenuOpen(false)}
              onPointerDown={() => PREFETCH[n.to]?.()}
            >
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="top-actions">
          <NavLink className="icon-btn records-link" to="/records" title="学习记录" aria-label="学习记录">
            <svg className="icon" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" aria-hidden="true"><circle cx="12" cy="8" r="3.5" /><path d="M5 20v-2a5 5 0 0 1 5-5h4a5 5 0 0 1 5 5v2" strokeLinecap="round" /></svg>
          </NavLink>
          <button
            className="icon-btn"
            type="button"
            aria-label="切换深浅色主题"
            title="切换主题"
            onClick={toggle}
          >
            <svg viewBox="0 0 24 24" className="icon">
              {theme === 'dark' ? (
                <path d="M12 3a9 9 0 1 0 9 9 7 7 0 0 1-9-9Z" fill="currentColor" />
              ) : (
                <path d="M12 17a5 5 0 1 0 0-10 5 5 0 0 0 0 10Zm0-13v2m0 18v-2M4.2 4.2l1.4 1.4m12.8 12.8 1.4 1.4M2 12h2m18 0h-2M4.2 19.8l1.4-1.4M18.4 5.6l1.4-1.4" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" />
              )}
            </svg>
          </button>
          <button ref={aboutButton} className="ghost-btn nav-about" aria-label="关于" type="button" onClick={() => { setMenuOpen(false); setAboutOpen(true); }}>
            <svg width="17" height="17" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.65" strokeLinecap="round" aria-hidden="true">
              <circle cx="12" cy="12" r="9" /><path d="M12 11v5m0-9v.3" />
            </svg><span>关于</span>
          </button>
          <NavLink className="primary-btn nav-start glass-surface glass-action glass-accent" data-glass-light to="/workbench">开始使用</NavLink>
        </div>
      </header>

      <main key={location.pathname} id="main" className="page-container page-enter">
        <ErrorBoundary label="路由页面">
          <Suspense fallback={<div className="page"><div className="empty-state"><div className="spinner" aria-hidden="true" />正在加载页面…</div></div>}>
      <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/workbench" element={<WorkbenchPage />} />
            <Route path="/problems" element={<ProblemsPage />} />
            <Route path="/solver" element={<SolverPage />} />
            <Route path="/recognize" element={<RecognizePage />} />
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/ai-settings" element={<AiSettingsPage />} />
            <Route path="/records" element={<RecordsPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<NotFoundPage />} />
      </Routes>
      </Suspense>
        </ErrorBoundary>
      </main>

      <footer className="footer">
        <span>GraphMind AI · 智绘</span>
        <span className="footer-note">第一角投影 · GB/T 17450 线型</span>
      </footer>

      {aboutOpen && <AboutDialog onDismiss={() => { setAboutOpen(false); aboutButton.current?.focus(); }} />}
    </div>
  );
}

function NotFoundPage() {
  return (
    <div className="page narrow">
      <h2>页面不存在</h2>
      <p className="muted">当前地址没有对应页面。请从顶部导航返回。</p>
    </div>
  );
}
