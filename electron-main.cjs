'use strict';
/* 幕星 MX 独立应用外壳
 * 完全独立于浏览器：自己的进程、自己的原生窗口、无地址栏/标签页。
 * 内置启动 Node 服务，退出时自动结束服务；单实例；最小化可隐藏到托盘。
 */
const { app, BrowserWindow, Tray, Menu, nativeImage, dialog, shell } = require('electron');
// 性能：关掉不需要的 Chromium 后台服务，降低空闲占用
app.commandLine.appendSwitch('disable-background-networking');
app.commandLine.appendSwitch('disable-default-apps');
app.commandLine.appendSwitch('disable-extensions');
app.commandLine.appendSwitch('disable-sync');
app.commandLine.appendSwitch('metrics-recording-only');
app.commandLine.appendSwitch('no-first-run');
app.commandLine.appendSwitch('disable-features', 'TranslateUI,MediaRouter,OptimizationHints,InterestFeedContentSuggestions');
// 自适应高刷：仅高配机解除 Chromium 默认 60FPS 锁，跟随显示器刷新率（120/144/165Hz）；
// 低配机（≤4线程 / ≤8GB / VH_PERF=lite）保持垂直同步，避免 HD630 等核显被全速特效吃到 100%
const os = require('os');
const lowHost = String(process.env.VH_PERF || '').toLowerCase() === 'lite'
  || (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) <= 4
  || (os.totalmem() || 0) < 8 * 1024 * 1024 * 1024;
if (!lowHost) {
  app.commandLine.appendSwitch('disable-frame-rate-limit');
  app.commandLine.appendSwitch('disable-gpu-vsync');
}
const path = require('path');
const fs = require('fs');
const http = require('http');
const { spawn } = require('child_process');

const PORT = Number(process.env.MX_PORT || 8787);
const URL = `http://127.0.0.1:${PORT}/`;
const ROOT = __dirname;
// 托盘/窗口诊断日志：写到 data/logs/electron.log，便于排查"关闭窗口后台没运行"
function elog(msg) {
  try {
    const d = path.join(ROOT, 'data', 'logs');
    fs.mkdirSync(d, { recursive: true });
    fs.appendFileSync(path.join(d, 'electron.log'), '[' + new Date().toISOString() + '] ' + msg + '\n', 'utf8');
  } catch {}
}
let serverProc = null;
let mainWin = null;
let tray = null;
let quitting = false;
// 后台托盘偏好缓存：从服务端持久化的文件同步读取（close 事件必须同步判断，不能 await）
let closeActionCache = 'tray';
function readCloseAction() {
  try {
    const dataDir = path.join(ROOT, 'data');
    const f = path.join(dataDir, 'close-action.json');
    const v = JSON.parse(fs.readFileSync(f, 'utf8'));
    return v && v.action === 'quit' ? 'quit' : 'tray';
  } catch { return 'tray'; }
}
closeActionCache = readCloseAction();

const iconPath = () => {
  for (const f of ['icon-256.png', 'public/icon-256.png', 'public/icon-liquid.png']) {
    const p = path.join(ROOT, f);
    if (fs.existsSync(p)) return p;
  }
  return path.join(ROOT, 'public', 'favicon.ico');
};

function healthSync() {
  return new Promise(res => {
    const req = http.get(URL + 'api/health', r => { r.resume(); res(r.statusCode === 200); });
    req.setTimeout(1200, () => { req.destroy(); res(false); });
    req.on('error', () => res(false));
  });
}

async function ensureServer() {
  if (await healthSync()) return true;
  const node = process.execPath; // Electron 自带 Node 运行时
  const entry = path.join(ROOT, 'server', 'index.js');
  if (!fs.existsSync(entry)) return false;
  serverProc = spawn(node, [entry], {
    cwd: ROOT,
    env: { ...process.env, PORT: String(PORT), HOST: '0.0.0.0', NODE_OPTIONS: '--max-old-space-size=4096' },
    stdio: 'ignore', windowsHide: true
  });
  for (let i = 0; i < 80; i++) {
    await new Promise(r => setTimeout(r, 250));
    if (await healthSync()) return true;
  }
  return false;
}

function createWindow() {
  const icon = nativeImage.createFromPath(iconPath());
  // 任务栏分组显示为“幕星 MX”，不显示 Electron
  try { app.setAppUserModelId('com.muxing.mx'); } catch {}
  mainWin = new BrowserWindow({
    width: 1440, height: 900, minWidth: 900, minHeight: 600,
    title: '幕星 MX', icon,
    backgroundColor: '#0b0d14',
    show: false,
    frame: true,
    autoHideMenuBar: true,
    webPreferences: {
      nodeIntegration: false, contextIsolation: true,
      webviewTag: false, devTools: false,
      spellcheck: false, backgroundThrottling: false
    }
  });
  mainWin.setMenu(null);
  // 渲染加速：无 GPU 的机器上也保持可用；有 GPU 时自动启用
  mainWin.loadURL(URL);
  mainWin.once('ready-to-show', () => { if (mainWin) { mainWin.show(); mainWin.focus(); } });
  // 兜底：某些环境 ready-to-show 不触发，2 秒后强制显示
  setTimeout(() => { if (mainWin && !mainWin.isDestroyed() && !mainWin.isVisible()) { mainWin.show(); mainWin.focus(); } }, 2000);
  // 外链走系统浏览器，应用内不被带走
  mainWin.webContents.setWindowOpenHandler(d => { shell.openExternal(d.url); return { action: 'deny' }; });
  // 修复后台托盘：close 事件必须同步 preventDefault，async/await 会让拦截失效导致直接退出。
  // 偏好由渲染进程通过 IPC 实时同步到主进程缓存，这里只读缓存不 await。
  mainWin.on('close', e => {
    if (quitting) return;
    if (closeActionCache === 'quit') return;   // 用户选了直接退出，不拦截
    // 托盘没创建成功时不拦截，否则会出现"窗口关了但没托盘可恢复"的假死
    if (!tray) { elog('close: 托盘不存在，允许正常退出'); return; }
    e.preventDefault();                        // 同步拦截，必须第一时间调用
    mainWin.hide();                            // 关窗口=隐藏到托盘
    elog('close: 已隐藏到托盘');
  });
  // 定期同步后台偏好，用户在设置里切换后无需重启即生效
  const prefsTimer = setInterval(() => { closeActionCache = readCloseAction(); }, 1500);
  mainWin.on('closed', () => { clearInterval(prefsTimer); mainWin = null; });
  // 托盘：后台常驻，左键显示/隐藏，右键完整菜单
  ensureTray();
}

// tray 图标候选：优先 ico，其次 png，逐个尝试直到成功创建
function ensureTray() {
  if (tray || trayDisabled()) return;
  elog('ensureTray: 开始创建托盘');
  const candidates = [
    path.join(ROOT, 'public', 'favicon.ico'),
    path.join(ROOT, 'icon.ico'),
    path.join(ROOT, 'public', 'icon-256.png'),
    iconPath()
  ];
  let trayIcon = null;
  for (const p of candidates) {
    try {
      if (!fs.existsSync(p)) continue;
      const im = nativeImage.createFromPath(p);
      if (!im.isEmpty()) { trayIcon = im; elog('ensureTray: 用图标 ' + p); break; }
    } catch (e) { elog('ensureTray: 图标失败 ' + p + ' ' + e.message); }
  }
  if (!trayIcon) { elog('ensureTray: 无可用图标，跳过托盘'); return; }
  const toggleWindow = () => {
    if (!mainWin || mainWin.isDestroyed()) { createWindow(); return; }
    if (mainWin.isVisible()) { mainWin.hide(); }
    else { mainWin.show(); mainWin.focus(); }
  };
  try {
    tray = new Tray(trayIcon);
    tray.setToolTip('幕星 MX · 后台运行中');
    tray.setContextMenu(Menu.buildFromTemplate([
      { label: '显示 / 隐藏幕星 MX', click: toggleWindow },
      { label: '打开幕星 MX', click: () => { if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); } else createWindow(); } },
      { type: 'separator' },
      { label: '重启后台服务', click: async () => {
        try { if (serverProc && !serverProc.killed) serverProc.kill(); } catch {}
        serverProc = null;
        const ok = await ensureServer();
        if (mainWin && !mainWin.isDestroyed()) mainWin.reload();
        try { tray.displayBalloon({ title: '幕星 MX', content: ok ? '后台服务已重启' : '服务重启失败，请查看日志' }); } catch {}
      } },
      { label: '打开下载目录', click: () => shell.openPath(path.join(ROOT, 'downloads')).catch(() => {}) },
      { type: 'separator' },
      { label: '退出幕星 MX', click: () => { quitting = true; app.quit(); } }
    ]));
    tray.on('click', toggleWindow);
    tray.on('double-click', () => { if (mainWin && !mainWin.isDestroyed()) { mainWin.show(); mainWin.focus(); } else createWindow(); });
    elog('ensureTray: 托盘创建成功');
  } catch (e) {
    elog('ensureTray: 托盘创建异常 ' + (e && e.message));
    tray = null;
  }
}
function trayDisabled() { return process.env.MX_NO_TRAY === '1'; }

const gotLock = app.requestSingleInstanceLock();
if (!gotLock) {
  app.quit();
} else {
  app.on('second-instance', () => { if (mainWin) { mainWin.show(); mainWin.focus(); } });
  app.whenReady().then(async () => {
    const ok = await ensureServer();
    if (!ok) {
      await dialog.showErrorBox('幕星 MX', '服务启动失败。请检查 server/index.js 与端口 ' + PORT + ' 是否被占用。');
      app.quit(); return;
    }
    createWindow();
  });
  app.on('window-all-closed', () => { /* 常驻托盘，不退出 */ });
  app.on('before-quit', () => {
    quitting = true;
    if (tray) { tray.destroy(); tray = null; }
    if (serverProc && !serverProc.killed) { try { serverProc.kill(); } catch {} }
  });
}
