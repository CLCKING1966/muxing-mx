/*
 * 网易云 API 自动拉起模块（全端通用）
 * - 幕星主服务启动时调用 ensure()
 * - 依赖：项目 node_modules/@neteasecloudmusicapienhanced/api（npm install 即得，Windows/NAS/打包端一致）
 * - 秒启：内联脚本直接调 server.serveNcmApi()，跳过 app.js 中会卡住的 generateConfig 前置等待
 * - 失败静默降级，绝不阻塞主服务；子进程随主进程退出而关闭
 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');

let child = null;

function localPort(api) {
  const m = String(api || '').match(/^https?:\/\/([^:/]+):(\d+)/i);
  if (!m) return null;
  const host = m[1].toLowerCase();
  if (host !== '127.0.0.1' && host !== 'localhost') return null; // 只管本机，远端自建服务不干预
  return Number(m[2]);
}

function ping(port) {
  return new Promise(resolve => {
    const http = require('http');
    const req = http.get({ host: '127.0.0.1', port, path: '/search/hot', timeout: 1200 }, res => {
      res.resume();
      resolve(true);
    });
    req.on('error', () => resolve(false));
    req.on('timeout', () => { req.destroy(); resolve(false); });
  });
}

// 找包根目录：<root>/node_modules/@neteasecloudmusicapienhanced/api
function findPkgDir() {
  const candidates = [];
  try {
    const configured = String(require('./store').loadSettings().wyApiEntry || '').trim();
    if (configured) candidates.push(configured);
  } catch {}
  candidates.push(path.join(__dirname, '..', 'node_modules', '@neteasecloudmusicapienhanced', 'api'));
  for (const c of candidates) {
    try { if (c && fs.existsSync(path.join(c, 'server.js'))) return c; } catch {}
  }
  return null;
}

// 内联启动脚本：require 包内 server 直接监听端口，跳过 app.js 的 generateConfig 阻塞
function launcherCode(pkgDir, port) {
  return [
    `const path=require('path');`,
    `const API_DIR=${JSON.stringify(pkgDir)};`,
    `const server=require(path.join(API_DIR,'server'));`,
    `server.serveNcmApi({checkVersion:false,port:${port}});`,
    `setTimeout(()=>{try{const gc=require(path.join(API_DIR,'generateConfig'));Promise.resolve(gc()).catch(()=>{});}catch(e){}},300);`
  ].join('\n');
}

async function ensure() {
  let api = '';
  try { api = String(require('./store').loadSettings().wySearchApi || '').trim(); } catch {}
  const port = localPort(api);
  if (!port) return { started: false, reason: '未配置本地网易云 API' };
  if (await ping(port)) return { started: false, reason: '服务已在运行', online: true };
  const pkgDir = findPkgDir();
  if (!pkgDir) return { started: false, reason: '未找到网易云 API 依赖，请执行 npm install' };
  try {
    // 清空代理变量：第三方 API 初始化(token/密钥)需直连网易云，走代理会卡死
    const cleanEnv = { ...process.env, PORT: String(port) };
    delete cleanEnv.HTTP_PROXY; delete cleanEnv.HTTPS_PROXY;
    delete cleanEnv.http_proxy; delete cleanEnv.https_proxy; delete cleanEnv.ALL_PROXY; delete cleanEnv.all_proxy;
    child = spawn(process.execPath, ['-e', launcherCode(pkgDir, port)], {
      cwd: path.dirname(path.dirname(pkgDir)), // 项目根（node_modules 的上一级）
      env: cleanEnv,
      detached: false,
      stdio: 'ignore',
      windowsHide: true
    });
    child.on('error', (e) => { console.log('[wy-api] 子进程错误：' + e.message); child = null; });
    // 等待就绪，最多 ~20 秒
    for (let i = 0; i < 40; i++) {
      await new Promise(r => setTimeout(r, 500));
      if (await ping(port)) return { started: true, online: true, pkgDir };
      if (child && child.exitCode !== null) return { started: false, reason: 'API 进程提前退出，code=' + child.exitCode };
    }
    return { started: false, reason: 'API 进程已启动但端口未就绪', online: false };
  } catch (e) {
    return { started: false, reason: (e && e.message) || '启动失败' };
  }
}

function stop() {
  if (child && !child.killed) { try { child.kill(); } catch {} }
  child = null;
}

process.on('exit', stop);
process.on('SIGTERM', () => { stop(); process.exit(0); });

module.exports = { ensure, stop };
