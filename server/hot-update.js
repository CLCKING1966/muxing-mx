'use strict';
/* 电脑端热更新：后台下载 EXE → 完成后提示 → 重启时替换；NAS 端不支持 */
const fs = require('fs');
const path = require('path');
const { spawn } = require('child_process');
const store = require('./store');
const DIR = path.join(store.DATA_DIR, 'updates');
const STATUS_FILE = path.join(DIR, 'status.json');
const READY_FILE = path.join(DIR, 'ready.json');
const CONFIG_FILE = path.join(DIR, 'config.json');
const UPDATER_FILE = path.join(DIR, 'updater.cjs');

const isDesktop = () => process.platform === 'win32';
function ensure() { try { fs.mkdirSync(DIR, { recursive: true }); } catch {} }
function readJson(f, fb) { try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return fb; } }
function writeJson(f, d) { ensure(); fs.writeFileSync(f, JSON.stringify(d, null, 2), 'utf8'); }
function config() { return { autoDownload: false, ...readJson(CONFIG_FILE, {}) }; }
function setConfig(patch) {
  const c = { ...config(), ...(patch || {}) };
  writeJson(CONFIG_FILE, c);
  return c;
}
function status() {
  const st = readJson(STATUS_FILE, {});
  const ready = readJson(READY_FILE, null);
  return {
    desktop: isDesktop(),
    autoDownload: !!config().autoDownload,
    downloading: !!st.downloading,
    progress: Number(st.progress) || 0,
    version: st.version || (ready && ready.version) || '',
    ready: !!(ready && ready.path && fs.existsSync(ready.path)),
    readyVersion: (ready && ready.version) || '',
    readyAt: (ready && ready.at) || '',
    error: st.error || ''
  };
}
function resetStatus() {
  writeJson(STATUS_FILE, { downloading: false, progress: 0, version: '', error: '' });
  try { fs.unlinkSync(READY_FILE); } catch {}
}
async function startDownload(release) {
  if (!isDesktop()) throw new Error('NAS 端不支持热更新，请自行下载 FPK 在官方应用商店更新');
  const assets = (release && release.assets) || [];
  const exe = assets.find(a => a.name && /\.exe$/i.test(a.name));
  if (!exe || !exe.url) throw new Error('该版本没有提供 Windows EXE 更新包');
  const version = String(release.latest || release.version || '').replace(/^v/i, '');
  if (!version) throw new Error('缺少版本号');
  if (status().downloading) throw new Error('更新正在下载中');
  const target = path.join(DIR, `幕星 MX -${version}.exe`);
  const part = target + '.part';
  writeJson(STATUS_FILE, { downloading: true, progress: 0, version, error: '' });
  try {
    const r = await fetch(exe.url, { signal: AbortSignal.timeout(20 * 60 * 1000) });
    if (!r.ok || !r.body) throw new Error('HTTP ' + r.status);
    const total = Number(r.headers.get('content-length')) || exe.size || 0;
    const ws = fs.createWriteStream(part);
    let got = 0, lastPct = -1;
    for await (const chunk of r.body) {
      ws.write(chunk);
      got += chunk.length;
      const pct = total ? Math.min(99, Math.floor(got / total * 100)) : 0;
      if (pct !== lastPct) { lastPct = pct; writeJson(STATUS_FILE, { downloading: true, progress: pct, version, error: '' }); }
    }
    await new Promise((res, rej) => ws.end(err => err ? rej(err) : res()));
    fs.renameSync(part, target);
    writeJson(READY_FILE, { version, path: target, size: got, at: new Date().toISOString() });
    writeJson(STATUS_FILE, { downloading: false, progress: 100, version, error: '' });
    return status();
  } catch (e) {
    try { fs.unlinkSync(part); } catch {}
    writeJson(STATUS_FILE, { downloading: false, progress: 0, version: '', error: e.message || '下载失败' });
    throw e;
  }
}
/* 生成独立 updater：等主进程退出后替换 EXE 并重启 */
function prepareUpdater(targetExe) {
  const script = `
'use strict';
const fs=require('fs'),path=require('path'),{spawn}=require('child_process');
const pid=Number(process.argv[2]),target=process.argv[3],source=process.argv[4];
const sleep=ms=>new Promise(r=>setTimeout(r,ms));
(async()=>{
  for(let i=0;i<60;i++){try{process.kill(pid,0);await sleep(500);}catch{break;}}
  await sleep(600);
  for(let i=0;i<30;i++){
    try{fs.copyFileSync(source,target);break;}catch{await sleep(500);}
  }
  try{spawn(target,[],{detached:true,stdio:'ignore',windowsHide:false}).unref();}catch{}
})();
`;
  fs.writeFileSync(UPDATER_FILE, script, 'utf8');
  return UPDATER_FILE;
}
function applyAndRestart() {
  if (!isDesktop()) throw new Error('仅电脑端支持重启更新');
  const ready = readJson(READY_FILE, null);
  if (!ready || !ready.path || !fs.existsSync(ready.path)) throw new Error('更新包尚未下载完成');
  const exe = process.env.MX_DESKTOP_EXE;
  // 预览/开发模式（直接 node server/index.js）没有桌面 EXE，不执行重启，避免误杀服务
  if (!exe || !fs.existsSync(exe)) return { restarting: false, message: '更新包已就绪，请在桌面版中重启完成更新' };
  const updater = prepareUpdater(exe);
  spawn(process.execPath, [updater, String(process.pid), exe, ready.path], { detached: true, stdio: 'ignore' }).unref();
  setTimeout(() => process.exit(0), 300);
  return { restarting: true };
}
module.exports = { isDesktop, config, setConfig, status, startDownload, resetStatus, applyAndRestart };
