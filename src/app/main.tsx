/**
 * GraphMind AI 应用入口（React）。
 * 页面路由使用 BrowserRouter（Vite 开发服务器与 Qoder Sites 发布均支持 index.html 回退）。
 */
import { StrictMode } from 'react';
import { createRoot } from 'react-dom/client';
import { BrowserRouter } from 'react-router-dom';
import '../styles.css';
import { App } from './App';
import { StoreProvider, ToastProvider } from './store';

const rootEl = document.getElementById('root');
if (!rootEl) throw new Error('缺少 #root 挂载点');

createRoot(rootEl).render(
  <StrictMode>
    <BrowserRouter>
      <ToastProvider>
        <StoreProvider>
          <App />
        </StoreProvider>
      </ToastProvider>
    </BrowserRouter>
  </StrictMode>,
);
