const { app, BrowserWindow, ipcMain, net, protocol, safeStorage } = require('electron');
const fs = require('node:fs');
const path = require('node:path');
const { pathToFileURL } = require('node:url');
const { registerAiProvider } = require('./ai-provider.cjs');

const scheme = 'graphmind';
const start = 'graphmind://app/';
const content = path.join(__dirname, 'dist');
const profile = path.join(process.env.LOCALAPPDATA || app.getPath('appData'), 'GraphMind AI', 'profile');
fs.mkdirSync(profile, { recursive: true });
app.setPath('userData', profile);
app.setName('GraphMind AI');
protocol.registerSchemesAsPrivileged([
  { scheme, privileges: { standard: true, secure: true, supportFetchAPI: true, corsEnabled: true } }
]);

async function serve(request) {
  const url = new URL(request.url);
  if (url.host !== 'app' || !['GET', 'HEAD'].includes(request.method)) {
    return new Response(null, { status: 403 });
  }
  let pathname;
  try {
    pathname = decodeURIComponent(url.pathname);
  } catch {
    return new Response(null, { status: 400 });
  }
  if (/[\\:\x00]/.test(pathname)) {
    return new Response(null, { status: 400 });
  }
  const relative = pathname === '/' || !path.extname(pathname) ? 'index.html' : pathname.slice(1);
  const file = path.resolve(content, relative);
  if (!file.startsWith(content + path.sep) || !fs.existsSync(file)) {
    return new Response(null, { status: 404 });
  }
  const response = await net.fetch(pathToFileURL(file).href, { method: request.method });
  if (relative !== 'index.html') return response;
  const headers = new Headers(response.headers);
  headers.set('Content-Security-Policy', [
    "default-src 'self'",
    "style-src 'self' 'unsafe-inline'",
    "img-src 'self' data: blob:",
    "worker-src 'self' blob:",
    "object-src 'none'",
    "base-uri 'none'",
    "frame-ancestors 'none'"
  ].join('; '));
  return new Response(response.body, { status: response.status, headers });
}

let window;
if (!app.requestSingleInstanceLock()) {
  app.quit();
} else {
  app.on('second-instance', () => {
    if (window?.isMinimized()) window.restore();
    window?.focus();
  });
  app.whenReady().then(async () => {
    protocol.handle(scheme, serve);
    await registerAiProvider({ ipcMain, safeStorage, userData: profile, fetchRequest: (url, options) => net.fetch(url, options) });
    window = new BrowserWindow({
      title: 'GraphMind AI',
      width: 1440,
      height: 960,
      minWidth: 740,
      minHeight: 540,
      backgroundColor: '#0f1b2d',
      autoHideMenuBar: true,
      icon: path.join(content, 'icon-512.png'),
      webPreferences: { sandbox: true, contextIsolation: true, nodeIntegration: false, preload: path.join(__dirname, 'ai-preload.cjs') }
    });
    window.webContents.setWindowOpenHandler(() => ({ action: 'deny' }));
    window.webContents.on('will-navigate', (event, url) => {
      if (!url.startsWith(start)) event.preventDefault();
    });
    window.loadURL(start);
  });
  app.on('window-all-closed', () => app.quit());
}
