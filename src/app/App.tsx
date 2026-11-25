/**
 * App — 路由与全局布局（顶栏导航 / 页脚 / 关于对话框）。
 * 页面：首页 / 工作台 / 交互题库 / 学习记录 / 帮助。
 */
import { useEffect, useState } from 'react';
import { NavLink, Route, Routes, useLocation } from 'react-router-dom';
import { HomePage } from './pages/HomePage';
import { WorkbenchPage } from './pages/WorkbenchPage';
import { ProblemsPage } from './pages/ProblemsPage';
import { RecordsPage } from './pages/RecordsPage';
import { HelpPage } from './pages/HelpPage';
import { SolverPage } from './pages/SolverPage';
import { RecognizePage } from './pages/RecognizePage';
import { PracticePage } from './pages/PracticePage';
import { ErrorBoundary } from './ErrorBoundary';
import { storage } from '../engines/StorageService';

const NAV = [
  { to: '/', label: '首页', end: true },
  { to: '/workbench', label: '工作台', end: false },
  { to: '/problems', label: '题库', end: false },
  { to: '/solver', label: '求解', end: false },
  { to: '/recognize', label: '识别校正', end: false },
  { to: '/practice', label: '绘图练习', end: false },
  { to: '/records', label: '学习记录', end: false },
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

function AboutDialog({ onClose }: { onClose: () => void }) {
  return (
    <div className="modal-backdrop" onClick={onClose} role="presentation">
      <div className="about-dialog-panel" role="dialog" aria-modal="true" aria-label="关于" onClick={(e) => e.stopPropagation()}>
        <h2>关于 GraphMind AI</h2>
        <p><strong>智绘 · 智能工程图学教学平台</strong>，面向工程图学（画法几何）课程的交互式学习工作台。</p>
        <ul>
          <li><strong>统一几何数据源</strong>：三维网格、标准三视图、逐笔动画与标准答案由同一几何内核生成，参数修改全链路同步。</li>
          <li><strong>数学正确的投影</strong>：第一角投影（GB），BVH 射线可见性判定区分粗实线与虚线，长对正 / 高平齐 / 宽相等由坐标映射保证。</li>
          <li><strong>逐笔动画 + 3D 联动</strong>：每一笔图线可回溯到三维棱线，双向高亮。</li>
        </ul>
        <p className="about-meta">版本 0.3.0 · React + Three.js + TypeScript · 无前端密钥 · 数据仅存于本机浏览器</p>
        <div className="modal-actions">
          <button className="primary-btn" type="button" onClick={onClose}>关闭</button>
        </div>
      </div>
    </div>
  );
}

export function App() {
  const { theme, toggle } = useTheme();
  const [aboutOpen, setAboutOpen] = useState(false);
  const location = useLocation();

  return (
    <div className="app-shell" data-page={location.pathname}>
      <a className="skip-link" href="#main">跳到主要内容</a>
      <header className="topbar">
        <div className="brand">
          <NavLink to="/" className="brand-link" aria-label="返回首页">
            <svg className="brand-mark" viewBox="0 0 32 32" aria-hidden="true">
              <rect width="32" height="32" rx="7" className="mark-bg" />
              <path d="M16 5 26 10.5v11L16 27 6 21.5v-11Z" fill="none" className="mark-cube" strokeWidth={2} />
              <path d="M6 10.5 16 16l10-5.5M16 16v11" fill="none" className="mark-pen" strokeWidth={2} />
            </svg>
            <span className="brand-text">
              <h1>GraphMind AI</h1>
              <span>智绘 · 智能工程图学教学平台</span>
            </span>
          </NavLink>
        </div>
        <nav className="main-nav" aria-label="页面导航">
          {NAV.map((n) => (
            <NavLink key={n.to} to={n.to} end={n.end} className={({ isActive }) => `nav-link${isActive ? ' active' : ''}`}>
              {n.label}
            </NavLink>
          ))}
        </nav>
        <div className="top-actions">
          <span className="badge" title="中国国家标准第一角投影画法">第一角投影 · GB</span>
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
          <button className="ghost-btn" type="button" onClick={() => setAboutOpen(true)}>关于</button>
        </div>
      </header>

      <main id="main" className="page-container">
        <ErrorBoundary label="路由页面">
          <Routes>
            <Route path="/" element={<HomePage />} />
            <Route path="/workbench" element={<WorkbenchPage />} />
            <Route path="/problems" element={<ProblemsPage />} />
            <Route path="/solver" element={<SolverPage />} />
            <Route path="/recognize" element={<RecognizePage />} />
            <Route path="/practice" element={<PracticePage />} />
            <Route path="/records" element={<RecordsPage />} />
            <Route path="/help" element={<HelpPage />} />
            <Route path="*" element={<NotFoundPage />} />
          </Routes>
        </ErrorBoundary>
      </main>

      <footer className="footer">
        <span>GraphMind AI · 2026 Qoder 高校创造力大赛 · StudyHack 学习科研赛道</span>
        <span className="footer-note">图线遵循 GB/T 17450 线型约定 · 第一角投影</span>
      </footer>

      {aboutOpen && <AboutDialog onClose={() => setAboutOpen(false)} />}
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
