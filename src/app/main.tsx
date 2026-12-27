/**
 * GraphMind AI 应用入口（React）。
 * 页面路由使用 BrowserRouter（Vite 开发服务器与 Qoder Sites 发布均支持 index.html 回退）。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '../styles.css';
import '../visual.css';
import './components/CandidateComparison.css';
import '../liquid-glass.css';
import { App } from './App';
import { geometryCacheStats, clearGeometryCache } from '../engines/GeometryEngine';
import { StoreProvider, ToastProvider } from './store';
import { AiProvider } from './ai';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('缺少 #root 挂载点');

createRoot(rootEl).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <StoreProvider>
          <AiProvider><App /></AiProvider>
        </StoreProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);

// 几何缓存计数：无敏感数据、只读，生产构建亦保留，供跨页复用验收（见 PERFORMANCE.md）
(window as unknown as { __GM_CACHE__?: () => unknown }).__GM_CACHE__ = () => geometryCacheStats();

// 仅开发环境的性能测量钩子（生产构建不含）
if (import.meta.env.DEV) {
  (window as unknown as { __GM_PERF__?: unknown }).__GM_PERF__ = { geometryCacheStats, clearGeometryCache };
}
