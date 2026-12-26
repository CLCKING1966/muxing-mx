'use strict';
require('./undici-safe'); // 最早装载：补齐 Node 22.12 缺失的 zlib.createZstdDecompress，避免 jsdom/undici 连锁崩溃
require('./setup-proxy')();
const path = require('path');
const fs = require('fs');
const crypto = require('crypto');
const express = require('express');
const store = require('./store');
const sourcesLib = require('./sources');
const { Downloader } = require('./downloader');
const music = require('./music');
const market = require('./market');
const perf = require('./perf');
const hwaccel = require('./hwaccel');
const logger = require('./logger');
const rank = require('./rank');
const net = require('./net');
const dp = require('./dongpian');
const listenTime = require('./listen-time');
const watchTime = require('./watch-time');
const sync = require('./sync');
const lanPair = require('./lan-pair');
const agreement = require('./agreement');
const hotUpdate = require('./hot-update');

process.on('uncaughtException', (err) => {
  logger.error('crash', '未捕获异常：' + ((err && (err.stack || err.message)) || err));
});
process.on('unhandledRejection', (reason) => {
  const msg = String((reason && (reason.message || reason)) || reason);
  // 音乐源脚本 / 上游请求超时属已知网络噪声，记到 music 而不是 crash，避免误报为服务崩溃
  if (/timeout|aborted|All promises were rejected|ECONNRESET|ENOTFOUND|fetch failed/i.test(msg)) {
    logger.warn('music', '上游请求超时（已忽略）：' + msg.slice(0, 140));
    return;
  }
  logger.warn('crash', '未处理的异步错误：' + ((reason && (reason.stack || reason.message)) || reason));
});

const app = express();
const downloader = new Downloader();
const PORT = Number(process.env.PORT) || 8787;
const HOST = process.env.HOST || '0.0.0.0';

app.disable('x-powered-by');
app.use(express.json({ limit: '16mb' }));

// 简单请求日志
app.use((req, res, next) => {
  if (req.path.startsWith('/api/')) {
    const t0 = Date.now();
    res.on('finish', () => {
      if (res.statusCode >= 400) console.log(`[api] ${req.method} ${req.originalUrl} -> ${res.statusCode} (${Date.now() - t0}ms)`);
    });
  }
  next();
});

const CUSTOM_THEME_DIR = process.env.MX_THEME_DIR || path.join(__dirname, '..', 'public', 'theme', 'custom');

// ---------------- 静态资源 ----------------
app.use(express.static(path.join(__dirname, '..', 'public'), {
  index: 'index.html',
  setHeaders(res, filePath) {
    // 升级后必须立即生效：HTML 与 JS/CSS 不做长时间强缓存，避免新旧资源混用导致按钮失灵/布局错乱
    if (/\.html?$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache, no-store, must-revalidate');
    else if (/\.(js|css)$/i.test(filePath)) res.setHeader('Cache-Control', 'no-cache, must-revalidate');
    else if (/\.(svg|woff2|png|jpg)$/i.test(filePath)) res.setHeader('Cache-Control', 'public, max-age=86400');
  }
}));
app.use('/vendor', express.static(path.join(__dirname, '..', 'node_modules', 'hls.js', 'dist'), { maxAge: '7d' }));
app.use('/theme/custom', express.static(CUSTOM_THEME_DIR, { maxAge: '7d' }));

const APP_VERSION = (() => { try { return require('../package.json').version || '1.3.0'; } catch { return '1.3.0'; } })();

// ---------------- 工具 ----------------
function validUrl(u) {
  try { const x = new URL(u); return x.protocol === 'http:' || x.protocol === 'https:'; } catch { return false; }
}

function parseHeaders(input) {
  if (!input) return undefined;
  if (typeof input === 'object') return input;
  try {
    const obj = JSON.parse(input);
    if (obj && typeof obj === 'object') return obj;
  } catch {}
  const out = {};
  String(input).split(/\r?\n/).forEach(line => {
    const i = line.indexOf(':');
    if (i > 0) out[line.slice(0, i).trim()] = line.slice(i + 1).trim();
  });
  return Object.keys(out).length ? out : undefined;
}

function apiErr(res, code, msg) {
  res.status(code).json({ ok: false, error: msg });
}

/* Mac 风格窗口按钮：最小化 / 最大化 / 关闭当前前台窗口（仅 Windows 桌面端） */
app.get('/api/window/action', (req, res) => {
  if (process.platform !== 'win32') return apiErr(res, 400, '仅 Windows 桌面端支持窗口控制');
  const act = String(req.query.act || '');
  const map = { minimize: 6, maximize: 3, restore: 9 };
  if (!map[act] && act !== 'close') return apiErr(res, 400, '不支持的窗口操作');
  const call = act === 'close'
    ? '[W.MXWin]::PostMessage($h, 0x0010, [IntPtr]::Zero, [IntPtr]::Zero)'
    : `[W.MXWin]::ShowWindow($h, ${map[act]})`;
  const ps = `Add-Type -Name MXWin -Namespace W -MemberDefinition '[DllImport("user32.dll")] public static extern IntPtr GetForegroundWindow(); [DllImport("user32.dll")] public static extern bool ShowWindow(IntPtr h, int c); [DllImport("user32.dll")] public static extern bool PostMessage(IntPtr h, uint m, IntPtr w, IntPtr l);'; $h = [W.MXWin]::GetForegroundWindow(); ${call}`;
  try {
    const { execFile } = require('child_process');
    execFile('powershell', ['-NoProfile', '-NonInteractive', '-WindowStyle', 'Hidden', '-Command', ps], { timeout: 6000, windowsHide: true }, err => {
      if (err) require('./logger').warn('window', '窗口操作失败：' + err.message);
    });
    res.json({ ok: true, act });
  } catch (e) { apiErr(res, 500, e.message); }
});

// ---------------- 基础 ----------------
app.get('/api/health', (req, res) => {
  res.json({
    ok: true,
    name: '幕星 MX',
    ffmpeg: downloader.detectFfmpeg(),
    node: process.version,
    version: APP_VERSION,
    env: process.platform === 'win32' ? 'windows' : 'server',
    downloadDir: downloader.downloadDir,
    perf: { mode: perf.mode, threads: perf.threads, searchTimeoutMs: perf.searchTimeoutMs, hlsConcurrency: perf.hlsConcurrency },
    memory: { rssMB: Math.round(process.memoryUsage().rss / 1048576), limitMB: typeof process.constrainedMemory === 'function' ? Math.round((process.constrainedMemory() || 0) / 1048576) : 0 },
    hwaccel: hwaccel.detect(downloader.ffmpegPath)
  });
});

// ---------------- 源管理 ----------------
app.get('/api/sources', (req, res) => {
  res.json({ ok: true, sources: store.loadSources().map(s => ({
    id: s.id, name: s.name, api: s.api, type: s.type || 'cms', enabled: s.enabled !== false, headers: s.headers || null,
    rule: s.type === 'kazumi' ? { name: s.rule?.name, version: s.rule?.version, api: s.rule?.api } : undefined
  })) });
});

app.post('/api/sources', (req, res) => {
  const { id, name, api, type, enabled, headers, rule } = req.body || {};
  if (!name || !String(name).trim()) return apiErr(res, 400, '请填写源名称');
  if (type === 'kazumi') {
    if (!rule || typeof rule !== 'object' || !rule.api) return apiErr(res, 400, 'Kazumi 规则内容无效');
  } else if (!api || !validUrl(String(api).trim())) return apiErr(res, 400, 'API 地址必须是 http/https 链接');
  const list = store.loadSources();
  const headersObj = parseHeaders(headers);
  if (id) {
    const idx = list.findIndex(s => s.id === id);
    if (idx === -1) return apiErr(res, 404, '源不存在');
    list[idx] = { ...list[idx], name: String(name).trim(), api: api !== undefined ? String(api).trim() : list[idx].api, type: type || list[idx].type || 'cms', enabled: enabled !== false, headers: headersObj || null };
    store.saveSources(list);
    return res.json({ ok: true, source: list[idx] });
  }
  if (type !== 'kazumi' && list.some(s => s.api === String(api).trim())) return apiErr(res, 409, '该 API 地址已存在');
  const source = {
    id: crypto.randomUUID(),
    name: String(name).trim(),
    api: type === 'kazumi' ? (rule.searchURL || rule.baseURL || 'kazumi://rule') : String(api).trim(),
    type: type || 'cms',
    enabled: enabled !== false,
    headers: headersObj || undefined,
    rule: type === 'kazumi' ? rule : undefined,
    createdAt: Date.now()
  };
  list.push(source);
  store.saveSources(list);
  res.json({ ok: true, source });
  // 后台发现该源的新片（电影/电视剧/短剧），自动补入发现库
  try { require('./discovery').discoverAsync(source); } catch {}
});

app.delete('/api/sources/:id', (req, res) => {
  const list = store.loadSources();
  const next = list.filter(s => s.id !== req.params.id);
  if (next.length === list.length) return apiErr(res, 404, '源不存在');
  store.saveSources(next);
  try { require('./discovery').removeSource(req.params.id); } catch {}
  res.json({ ok: true });
});

// 发现库：加源时自动抓取的新片（电影/电视剧/短剧）
app.get('/api/discovered', (req, res) => {
  const d = require('./discovery');
  res.json({ ok: true, stats: d.stats(), count: d.allItems().length });
});
// 手动重建发现库（对所有已启用源重新抓取）
app.post('/api/discovered/rebuild', async (req, res) => {
  const d = require('./discovery');
  const list = store.loadSources().filter(s => s.enabled !== false);
  // 立即返回、后台并行重建；43 源串行会卡死请求
  res.json({ ok: true, started: true, sources: list.length, stats: d.stats() });
  setImmediate(async () => {
    let total = 0;
    const batch = async (s) => {
      try {
        const items = await Promise.race([
          d.fetchLatest(s, 2),
          new Promise((_, rej) => setTimeout(() => rej(new Error('超时')), 12000))
        ]);
        total += d.merge(s.id, items || []);
      } catch {}
    };
    // 并发 8 个源
    for (let i = 0; i < list.length; i += 8) await Promise.all(list.slice(i, i + 8).map(batch));
    try { require('./logger').info('discovery', `发现库重建完成：新增 ${total} 部，来源 ${list.length} 个`); } catch {}
  });
});

// 测试源连通性
app.post('/api/sources/test', async (req, res) => {
  const { api, headers } = req.body || {};
  if (!api || !validUrl(api)) return apiErr(res, 400, 'API 地址无效');
  const t0 = Date.now();
  try {
    const url = sourcesLib.buildCmsUrl(api, { ac: 'videolist', wd: '测试', pg: 1 });
    const data = await sourcesLib.fetchJSON(url, { headers: parseHeaders(headers) }, 15000);
    const list = Array.isArray(data?.list) ? data.list : [];
    // 也测一下接口正常性（返回 list 即认为可用）
    res.json({ ok: true, ms: Date.now() - t0, count: list.length, sample: list.slice(0, 3).map(x => x.vod_name).filter(Boolean) });
  } catch (e) {
    res.json({ ok: false, ms: Date.now() - t0, error: e.name === 'AbortError' ? '连接超时' : (e.message || '连接失败') });
  }
});

// ---------------- 搜索与详情 ----------------
app.get('/api/search', async (req, res) => {
  const wd = String(req.query.wd || '').trim();
  if (!wd) return apiErr(res, 400, '请输入搜索关键词');
  if (wd.length > 80) return apiErr(res, 400, '关键词过长');
  const sourceIds = req.query.sources ? String(req.query.sources).split(',').filter(Boolean) : null;
  try {
    const result = await sourcesLib.aggregateSearch(wd, sourceIds);
    res.json({ ok: true, wd, ...result });
  } catch (e) {
    apiErr(res, 500, e.message || '搜索失败');
  }
});

const detailCache = new Map();
app.get('/api/detail', async (req, res) => {
  const sourceId = String(req.query.sourceId || '');
  const vodId = String(req.query.vodId || '');
  if (!sourceId || !vodId) return apiErr(res, 400, '缺少参数');
  const ck = sourceId + ':' + vodId;
  const hit = detailCache.get(ck);
  if (hit && Date.now() - hit.t < 8 * 60 * 1000) return res.json({ ok: true, detail: hit.v, cached: true });
  if (sourceId === 'dongpian') {
    try {
      const info = await dp.detail(vodId);
      const variants = info.variants && info.variants.length ? info.variants.slice(0, 4) : [{ id: vodId, title: '' }];
      const groups = [];
      for (const v of variants) {
        try {
          const eps = await dp.allEpisodes(v.id);
          if (!eps.length) continue;
          groups.push({ from: (v.title || (variants.length > 1 ? '线路' : '懂片帝 · 高清')) + ' (懂片帝)', episodes: eps.map((e, i) => ({ name: e.title || ('第' + (e.number || i + 1) + '集'), url: 'dp:' + (e.token || e.id), playable: true })) });
        } catch {}
      }
      const c = info.card || {};
      const detail = {
        id: vodId, vodId, name: c.title || '', pic: c.poster_url || '', year: c.year || '', area: c.area || '',
        type: (c.genres || []).join(' / '), score: c.score || '', remarks: c.remarks || '',
        desc: info.description || c.description || '', actor: (c.actors || []).join(' / '), director: (c.directors || []).join(' / '),
        updatedAt: '', sourceId: 'dongpian', sourceName: '懂片帝', groups
      };
      return res.json({ ok: true, detail });
    } catch (e) { return apiErr(res, 502, (e && e.message) || '懂片帝详情获取失败'); }
  }
  const source = store.loadSources().find(s => s.id === sourceId);
  if (!source) return apiErr(res, 404, '源不存在或已删除');
  try {
    const detail = await sourcesLib.getDetail(source, vodId);
    detailCache.set(ck, { t: Date.now(), v: detail });
    if (detailCache.size > 150) detailCache.delete(detailCache.keys().next().value);
    res.json({ ok: true, detail });
  } catch (e) {
    apiErr(res, 502, e.name === 'AbortError' ? '源响应超时' : (e.message || '获取详情失败'));
  }
});

// 豆瓣元数据增强：给片源缺失的评分/海报/年份补全（插件库可关）
app.get('/api/meta/douban', async (req, res) => {
  if (!require('./market').pluginOn('metadata-enhance', true)) return res.json({ ok: false, disabled: true, list: [] });
  const q = String(req.query.q || '').trim();
  if (!q) return apiErr(res, 400, '缺少片名');
  try {
    const r = await fetch('https://movie.douban.com/j/subject_suggest?q=' + encodeURIComponent(q), {
      headers: { 'User-Agent': store.loadSettings().defaultUA, Referer: 'https://movie.douban.com/' },
      signal: AbortSignal.timeout(8000)
    });
    if (!r.ok) throw new Error('豆瓣 HTTP ' + r.status);
    const arr = await r.json();
    res.json({ ok: true, list: (Array.isArray(arr) ? arr : []).slice(0, 5).map(x => ({
      title: x.title || '', year: x.year || '', img: x.img || '', url: x.url || '',
      type: x.type || '', id: x.id || ''
    })) });
  } catch (e) { res.json({ ok: false, list: [], note: e.message }); }
});

// ---------------- 下载任务 ----------------
app.get('/api/tasks', (req, res) => {
  res.json({ ok: true, tasks: downloader.list(), maxConcurrent: downloader.maxConcurrent, ffmpeg: downloader.ffmpegOk, downloadDir: downloader.downloadDir });
});

// 打开下载文件夹（Windows 版直接弹出资源管理器；NAS 返回真实路径提示）
app.post('/api/tasks/open-dir', (req, res) => {
  const dir = downloader.downloadDir;
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  if (process.platform === 'win32') {
    try {
      const { spawn } = require('child_process');
      const p = spawn('explorer', [dir], { detached: true, stdio: 'ignore', windowsHide: false });
      p.unref();
      return res.json({ ok: true, dir, opened: true });
    } catch (e) {}
  }
  res.json({ ok: true, dir, opened: false, message: '下载文件保存在：' + dir });
});

// 把已下载文件（含歌词/封面）复制到 NAS 共享目录，飞牛文件管理里直接可见
app.post('/api/tasks/copy-to-share', async (req, res) => {
  const target = String((req.body && req.body.target) || '').trim();
  if (!target) return apiErr(res, 400, '请填写共享目录，例如 /vol1/1000/幕星MX下载');
  const dest = path.resolve(target);
  const srcDir = path.resolve(downloader.downloadDir);
  if (dest === srcDir || dest.startsWith(srcDir + path.sep)) return apiErr(res, 400, '目标目录不能是软件内部下载目录本身');
  try {
    fs.mkdirSync(dest, { recursive: true });
  } catch (e) {
    return apiErr(res, 500, '无法创建目录（检查路径是否正确、是否有写权限）：' + e.message);
  }
  let copied = 0, failed = 0; const names = [];
  const done = (downloader.tasks || []).filter(t => t.status === 'done' && t.file && fs.existsSync(t.file));
  for (const t of done) {
    try {
      const base = path.basename(t.file);
      fs.copyFileSync(t.file, path.join(dest, base));
      names.push(base); copied++;
      // 音乐附带的 .lrc 与封面图一起复制
      const stem = t.file.replace(/\.[^.\\/]+$/, '');
      for (const ext of ['.lrc', '.jpg', '.png', '.webp']) {
        const side = stem + ext;
        if (fs.existsSync(side)) { fs.copyFileSync(side, path.join(dest, path.basename(side))); names.push(path.basename(side)); }
      }
    } catch { failed++; }
  }
  res.json({ ok: true, target: dest, copied, failed, files: names.slice(0, 50), message: `已复制 ${copied} 个文件到 ${dest}${failed ? '，' + failed + ' 个失败' : ''}` });
});

// 把已完成文件通过浏览器另存到本机（NAS 上找不到目录时的兜底）
app.get('/api/tasks/:id/file', (req, res) => {
  const t = (downloader.tasks || []).find(x => x.id === req.params.id);
  if (!t || !t.file) return apiErr(res, 404, '任务不存在或文件未生成');
  const dir = downloader.downloadDir;
  const full = path.resolve(t.file);
  if (!full.startsWith(path.resolve(dir) + path.sep)) return apiErr(res, 400, '文件路径非法');
  if (!fs.existsSync(full)) return apiErr(res, 404, '文件已被移动或删除，请到下载目录查看：' + dir);
  res.download(full, path.basename(full));
});

// ---------------- 解析播放页 → 真实视频地址 ----------------
app.get('/api/resolve', async (req, res) => {
  const url = String(req.query.url || '');
  if (!validUrl(url)) return apiErr(res, 400, '地址无效');
  const source = req.query.sourceId ? store.loadSources().find(s => s.id === String(req.query.sourceId)) : null;
  const headers = {};
  if (source && source.headers) Object.assign(headers, source.headers);
  if (source && source.rule && source.rule.userAgent) headers['User-Agent'] = source.rule.userAgent;
  const ref = req.query.ref ? String(req.query.ref) : '';
  if (ref && validUrl(ref) && !headers['Referer'] && !headers['referer']) headers['Referer'] = ref;
  try {
    const resolved = await sourcesLib.resolveStream(url, headers);
    if (!resolved) return apiErr(res, 422, '无法从播放页解析出视频地址');
    res.json({ ok: true, url: resolved, resolvedFrom: url });
  } catch (e) {
    logger.warn('play', `播放地址解析失败：${url.slice(0, 140)} - ${(e && e.message) || e}`);
    apiErr(res, 500, e.message || '解析失败');
  }
});

// ---------------- 下载任务（入队前解析真实地址） ----------------
app.post('/api/download', async (req, res) => {
  const { title, sourceId, ref, direct } = req.body || {};
  let { url } = req.body || {};
  if (!url || !validUrl(url)) return apiErr(res, 400, '下载地址无效');
  // 音频直链/中转地址：direct=true 时跳过播放页解析
  if (!direct && !sourcesLib.isMediaUrl(url)) {
    const source = sourceId ? store.loadSources().find(s => s.id === sourceId) : null;
    const headers = {};
    if (source && source.headers) Object.assign(headers, source.headers);
    if (source && source.rule && source.rule.userAgent) headers['User-Agent'] = source.rule.userAgent;
    if (ref && validUrl(ref) && !headers['Referer'] && !headers['referer']) headers['Referer'] = ref;
    try {
      const resolved = await sourcesLib.resolveStream(url, headers);
      if (!resolved) return apiErr(res, 422, '无法从播放页解析出视频地址（该源可能需要浏览器环境）');
      url = resolved;
    } catch (e) { return apiErr(res, 502, '解析播放地址失败：' + e.message); }
  }
  try {
    const task = downloader.add({ url, title, sourceId, ref, direct: !!direct, extras: req.body && req.body.extras });
    res.json({ ok: true, task: { id: task.id, title: task.title, status: task.status } });
  } catch (e) { apiErr(res, 400, e.message); }
});

// ---------------- 音乐（lx-music 自定义源 + 酷我搜索） ----------------
// 音乐标签刮削：扫描下载目录已有音频，补歌词与封面
app.post('/api/music/scrape-tags', async (req, res) => {
  try {
    const r = await require('./music-tag').scrape(Number(req.body && req.body.limit) || 20);
    res.json({ ok: true, ...r });
  } catch (e) { apiErr(res, 502, (e && e.message) || '刮削失败'); }
});

app.get('/api/music/scripts', (req, res) => {
  const list = music.repo.list();
  const platforms = {};
  for (const s of list) {
    if (!s.ready) continue;
    for (const [k, v] of Object.entries(s.sources || {})) {
      platforms[k] = platforms[k] || { name: v.name, qualitys: [] };
      for (const q of v.qualitys || []) if (!platforms[k].qualitys.includes(q)) platforms[k].qualitys.push(q);
    }
  }
  res.json({ ok: true, scripts: list, platforms });
});

app.post('/api/music/scripts/reload', (req, res) => {
  res.json({ ok: true, scripts: music.repo.reload() });
});

// 立即检查更新（也支持前端手动触发）
app.post('/api/music/scripts/check-updates', async (req, res) => {
  try {
    const r = await music.repo.checkUpdates(true);
    res.json({ ...r, scripts: music.repo.list() });
  } catch (e) { apiErr(res, 500, '检查更新失败：' + ((e && e.message) || e)); }
});

// 手动设置某个音乐源的自动更新地址
app.post('/api/music/scripts/update-url', (req, res) => {
  try {
    const { file, url } = req.body || {};
    music.repo.setUpdateUrl(file, url);
    res.json({ ok: true, scripts: music.repo.list() });
  } catch (e) { apiErr(res, 400, (e && e.message) || '保存失败'); }
});

app.post('/api/music/scripts', async (req, res) => {
  try {
    const { file, code, url } = req.body || {};
    let scriptCode = code;
    if (!scriptCode && url) {
      if (!validUrl(String(url))) return apiErr(res, 400, '脚本地址无效');
      const r = await fetch(String(url), { signal: AbortSignal.timeout(20000) });
      if (!r.ok) throw new Error('下载脚本失败 HTTP ' + r.status);
      scriptCode = await r.text();
    }
    let name = file;
    if (!name && url) {
      try { name = decodeURIComponent(new URL(String(url)).pathname.split('/').pop() || 'music-source.js'); } catch { name = 'music-source.js'; }
    }
    const list = music.repo.install(name || 'music-source.js', scriptCode);
    res.json({ ok: true, scripts: list });
  } catch (e) { apiErr(res, 400, e.message || '安装失败'); }
});

app.delete('/api/music/scripts/:file', (req, res) => {
  try { res.json({ ok: true, scripts: music.repo.remove(req.params.file) }); }
  catch (e) { apiErr(res, 400, e.message || '删除失败'); }
});

/* ================= 免责声明签署（首次启动必须签署） ================= */
app.get('/api/agreement', (req, res) => res.json({ ok: true, ...agreement.read() }));
app.post('/api/agreement', (req, res) => res.json({ ok: true, ...agreement.sign() }));

/* ================= 多端同步（邀请码配对，互为服务器） ================= */
app.get('/api/sync/state', (req, res) => {
  res.json({ ok: true, identity: require('./identity').read(), config: sync.config(), ips: sync.localIps(), port: PORT });
});
app.post('/api/sync/identity', (req, res) => {
  const b = req.body || {};
  let id = require('./identity').read();
  if (b.deviceName) id = require('./identity').setName(b.deviceName);
  res.json({ ok: true, identity: id });
});
app.get('/api/sync/hello', (req, res) => {
  if (!sync.checkCode(req.query.code)) return apiErr(res, 403, '邀请码不对');
  const id = require('./identity').read();
  res.json({ ok: true, deviceId: id.deviceId, deviceName: id.deviceName });
});
app.post('/api/sync/challenge', (req, res) => {
  res.json({ ok: true, code: sync.createChallenge(), ttlMin: 10 });
});
app.post('/api/sync/verify', (req, res) => {
  if (!sync.checkCode(req.query.code)) return apiErr(res, 403, '邀请码不对');
  if (!sync.verifyChallenge((req.body || {}).verifyCode)) return apiErr(res, 400, '验证码不对、已使用或已超过 10 分钟');
  res.json({ ok: true });
});
app.post('/api/sync/peer-add', (req, res) => {
  if (!sync.checkCode(req.query.code)) return apiErr(res, 403, '邀请码不对');
  const b = req.body || {};
  if (!b.deviceId) return apiErr(res, 400, '缺少设备 ID');
  let url = '';
  try { if (b.url) url = sync.safeUrl(b.url); } catch {}
  const peerCode = String(b.code || '').trim().toUpperCase();
  if (!peerCode) return apiErr(res, 400, '缺少对方邀请码，请重新配对');
  const c = sync.config();
  sync.upsertPeer(c, { deviceId: String(b.deviceId), name: String(b.deviceName || '未命名设备').slice(0, 24), url, code: peerCode, lastSync: '' });
  res.json({ ok: true, peers: sync.config().peers });
});
app.get('/api/sync/payload', (req, res) => {
  if (!sync.checkCode(req.query.code)) return apiErr(res, 403, '邀请码不对');
  res.json({ ok: true, payload: sync.buildPayload() });
});
app.post('/api/sync/push', (req, res) => {
  if (!sync.checkCode(req.query.code)) return apiErr(res, 403, '邀请码不对');
  const b = req.body || {};
  const items = sync.mergePayload(b.payload, sync.config().items);
  // 兜底登记推过来的设备：iOS 没有 http 地址（mxapp://），也必须出现在「已连接设备」里
  if (b.deviceId && b.deviceId !== require('./identity').read().deviceId) {
    const cc = sync.config();
    const old = cc.peers.find(x => x.deviceId === String(b.deviceId));
    const peerCode = String(b.code || '').trim().toUpperCase() || (old && old.code) || '';
    sync.upsertPeer(cc, {
      deviceId: String(b.deviceId), name: String(b.deviceName || '未命名设备').slice(0, 24),
      url: String(b.url || ''), code: peerCode, lastSync: new Date().toISOString()
    });
  }
  res.json({ ok: true, items, payload: sync.buildPayload() });
});
app.post('/api/sync/pair', async (req, res) => {
  try { res.json({ ok: true, ...(await sync.pair(req.body || {})) }); }
  catch (e) { apiErr(res, 400, e.message || '配对失败'); }
});
app.post('/api/sync/run', async (req, res) => {
  try {
    const id = (req.body || {}).deviceId;
    if (id) res.json({ ok: true, result: await sync.syncPeer(id) });
    else res.json({ ok: true, ...(await sync.syncAll()) });
  } catch (e) { apiErr(res, 400, e.message || '同步失败'); }
});
app.post('/api/sync/peers/remove', (req, res) => {
  const c = sync.config();
  c.peers = c.peers.filter(x => x.deviceId !== (req.body || {}).deviceId);
  sync.saveCfg(c);
  res.json({ ok: true, peers: c.peers });
});
app.post('/api/sync/config', (req, res) => {
  const c = sync.config(), b = req.body || {};
  if (b.autoSync !== undefined) c.autoSync = !!b.autoSync;
  if (b.intervalMin !== undefined) c.intervalMin = Math.max(1, Math.min(60, Number(b.intervalMin) || 5));
  if (b.items && typeof b.items === 'object') c.items = { ...c.items, ...b.items };
  sync.saveCfg(c);
  res.json({ ok: true, config: c });
});
app.get('/api/sync/client-state', (req, res) => {
  res.json({ ok: true, state: sync.readClientState() });
});
app.put('/api/sync/client-state', (req, res) => {
  res.json({ ok: true, state: sync.mergeClientState((req.body || {}).state) });
});
sync.startAutoSync();
lanPair.register(app, sync, PORT);

/* ================= 听歌时间（毫秒级精确累计，只累加不覆盖，无编辑/清零入口） ================= */
app.get('/api/listen-time', (req, res) => {
  res.json({ ok: true, ...listenTime.summary() });
});
app.get('/api/watch-time', (req, res) => {
  res.json({ ok: true, ...watchTime.summary() });
});
app.post('/api/watch-time/add', (req, res) => {
  try {
    const r = watchTime.add((req.body || {}).ms);
    res.json({ ok: true, ...r });
  } catch (e) { apiErr(res, 400, e.message || '记录失败'); }
});
app.post('/api/listen-time/add', (req, res) => {
  try {
    const b = req.body || {};
    const r = listenTime.add(b.ms, { key: b.key, name: b.name, singer: b.singer, album: b.album });
    res.json({ ok: true, ...r });
  } catch (e) { apiErr(res, 400, e.message || '记录失败'); }
});
function parseListenImport(text) {
  const s = String(text || '').trim();
  if (!s) return [];
  let arr = null;
  if (s.startsWith('[') || s.startsWith('{')) {
    try {
      const j = JSON.parse(s);
      if (Array.isArray(j)) arr = j;
      else if (Array.isArray(j.items)) arr = j.items;
      else if (Array.isArray(j.data)) arr = j.data;
      else if (Array.isArray(j.tracks && j.tracks.track)) arr = j.tracks.track;
    } catch {}
  }
  if (!arr) {
    const lines = s.split(/\r?\n/).filter(Boolean);
    const head = lines[0].split(',').map(x => x.trim().toLowerCase());
    const ci = (...keys) => head.findIndex(h => keys.some(k => h.includes(k)));
    const iName = ci('歌名', '歌曲', 'name', 'track', 'title');
    const iSinger = ci('歌手', '艺术家', 'singer', 'artist');
    const iMs = ci('ms', '毫秒');
    const iSec = ci('秒', 'second', 'sec');
    const iMin = ci('分', 'minute', 'min');
    if (iName < 0) return [];
    arr = lines.slice(1).map(line => {
      const c = line.split(',').map(x => x.trim().replace(/^"|"$/g, ''));
      const ms = iMs >= 0 ? Number(c[iMs]) : (iSec >= 0 ? Number(c[iSec]) * 1000 : (iMin >= 0 ? Number(c[iMin]) * 60000 : 0));
      return { name: c[iName], singer: iSinger >= 0 ? c[iSinger] : '', ms };
    });
  }
  return (arr || []).map(x => {
    if (!x || typeof x !== 'object') return null;
    const meta = (x.track_metadata && typeof x.track_metadata === 'object') ? x.track_metadata
      : (x.track && typeof x.track === 'object') ? x.track : x;
    const name = x.name || x.title || x.track_name || meta.track_name || meta.name;
    let singer = x.singer || x.artist || x.artist_name || meta.artist_name || meta.singer || meta.artist;
    if (singer && typeof singer === 'object') singer = singer['#text'] || singer.name || '';
    const ms = x.ms != null ? Number(x.ms)
      : x.ms_played != null ? Number(x.ms_played)
      : x.seconds != null ? Number(x.seconds) * 1000
      : x.minutes != null ? Number(x.minutes) * 60000
      : x.duration != null ? Number(x.duration) * 1000 : 0;
    const playedAt = x.playedAt || x.endTime || x.date || x.ts;
    return name && Number.isFinite(ms) && ms > 0 ? { name: String(name), singer: String(singer || ''), ms, playedAt } : null;
  }).filter(Boolean);
}
app.post('/api/listen-time/import', (req, res) => {
  try {
    const b = req.body || {};
    const items = Array.isArray(b.items) ? b.items : parseListenImport(b.text);
    if (!items.length) return apiErr(res, 400, '没有识别到有效的听歌记录（需含歌名与明确时长）');
    const r = listenTime.importRecords(items, b.source || 'import');
    res.json({ ok: true, ...r, ...listenTime.summary() });
  } catch (e) { apiErr(res, 400, e.message || '导入失败'); }
});

app.get('/api/music/suggest', async (req, res) => {
  const wd = String(req.query.wd || '').trim();
  if (!wd || wd.length > 60) return res.json({ ok: true, items: [] });
  try {
    const url = 'https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?format=json&inCharset=utf-8&outCharset=utf-8&platform=yqq.json&key=' + encodeURIComponent(wd);
    const r = await fetch(url, { headers: { 'User-Agent': 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 Chrome/120.0 Safari/537.36', Referer: 'https://y.qq.com/' }, signal: AbortSignal.timeout(6000) });
    const j = await r.json();
    const list = (j && j.data && j.data.song && j.data.song.itemlist) || [];
    const items = list.slice(0, 8).map(x => ({
      name: String(x.name || '').replace(/<[^>]+>/g, ''),
      singer: String(x.singer || '').replace(/<[^>]+>/g, ''),
      mid: String(x.mid || ''),
      source: 'tx'
    })).filter(x => x.name);
    res.json({ ok: true, items });
  } catch { res.json({ ok: true, items: [] }); }
});

app.get('/api/music/search', async (req, res) => {
  const wd = String(req.query.wd || '').trim();
  if (!wd) return apiErr(res, 400, '请输入搜索关键词');
  if (wd.length > 80) return apiErr(res, 400, '关键词过长');
  const page = Math.max(1, Number(req.query.page) || 1);
  const src = String(req.query.source || 'kw').toLowerCase();
  try {
    const r = await music.searchPlatform(src, wd, page, 30);
    res.json({ ok: true, wd, ...r, supports: music.repo.platformSupport(src === 'all' ? 'kw' : src) });
  } catch (e) {
    require('./logger').warn('music', `搜索失败 [${wd}]：${(e && e.message) || e}`);
    apiErr(res, 502, (e && (e.name === 'TimeoutError' || e.name === 'AbortError')) ? '音乐搜索超时' : (e.message || '搜索失败'));
  }
});

app.get('/api/music/lyric', async (req, res) => {
  const source = String(req.query.source || 'kw').toLowerCase();
  const songmid = String(req.query.songmid || '');
  if (!songmid) return apiErr(res, 400, '缺少歌曲 ID');
  try {
    const lines = await music.getLyric(source, songmid, { name: String(req.query.name || ''), singer: String(req.query.singer || '') });
    res.json({ ok: true, lines });
  } catch (e) {
    apiErr(res, 502, (e && e.message) || '获取歌词失败');
  }
});

app.get('/api/music/comments', async (req, res) => {
  const q = req.query;
  try {
    const r = await require('./comments').getComments({
      source: String(q.source || 'kw'), songmid: String(q.songmid || ''),
      page: Number(q.page) || 1, limit: Number(q.limit) || 20
    });
    res.json({ ok: true, ...r });
  } catch (e) {
    apiErr(res, 502, (e && e.message) || '获取评论失败');
  }
});

app.get('/api/music/url', async (req, res) => {
  const q = req.query;
  const source = String(q.source || 'kw');
  const quality = String(q.quality || '320k');
  const musicInfo = {
    songmid: String(q.songmid || ''), name: String(q.name || ''), singer: String(q.singer || ''),
    albumName: String(q.album || ''), interval: String(q.interval || ''), source,
    hash: String(q.hash || ''), albumId: String(q.albumId || ''),
    strMediaMid: String(q.strMediaMid || ''), sqhash: String(q.sqhash || ''), hash320: String(q.hash320 || '')
  };
  try {
    // 星海模式：强制走星海官方播放 API（不经 LX 脚本竞赛），失败才明确降级
    if (String(q.via || '') === 'xinghai') {
      try {
        const xh = require('./xinghai-api');
        const r = await xh.getUrl(source, musicInfo.songmid, quality);
        return res.json({ ok: true, ...r, via: 'xinghai' });
      } catch (xe) {
        // 官方 API 失败才降级到脚本竞赛，并明确告知前端，避免"假装走星海"
        const r = await music.repo.getMusicUrl({ source, quality, musicInfo });
        return res.json({ ok: true, ...r, via: 'fallback', xinghaiError: (xe && xe.message) || '星海官方API不可用' });
      }
    }
    const r = await music.repo.getMusicUrl({ source, quality, musicInfo });
    res.json({ ok: true, ...r, via: 'lx' });
  } catch (e) { apiErr(res, 502, (e && e.message) || '获取播放地址失败'); }
});

// ---------------- 自定义主题素材（用户上传背景图 / 主视觉图） ----------------

app.get('/api/theme/custom', (req, res) => {
  const out = {};
  try {
    for (const f of fs.readdirSync(CUSTOM_THEME_DIR)) {
      const m = f.match(/^(bg|hero)\.(png|jpe?g|webp|gif)$/i);
      if (m) out[m[1]] = '/theme/custom/' + f + '?v=' + Math.round(fs.statSync(path.join(CUSTOM_THEME_DIR, f)).mtimeMs);
    }
  } catch {}
  res.json({ ok: true, files: out });
});

app.post('/api/theme/custom', (req, res) => {
  try {
    const { kind, dataUrl } = req.body || {};
    if (!['bg', 'hero'].includes(kind)) return apiErr(res, 400, 'kind 必须是 bg 或 hero');
    const m = String(dataUrl || '').match(/^data:image\/(png|jpe?g|webp|gif);base64,([\s\S]+)$/i);
    if (!m) return apiErr(res, 400, '请上传 PNG / JPG / WEBP / GIF 图片');
    const buf = Buffer.from(m[2], 'base64');
    if (!buf.length) return apiErr(res, 400, '图片内容为空');
    if (buf.length > 8 * 1024 * 1024) return apiErr(res, 413, '图片不能超过 8MB');
    fs.mkdirSync(CUSTOM_THEME_DIR, { recursive: true });
    const ext = m[1].toLowerCase() === 'jpeg' ? 'jpg' : m[1].toLowerCase();
    for (const f of fs.readdirSync(CUSTOM_THEME_DIR)) {
      if (/^(bg|hero)\./i.test(f)) fs.unlinkSync(path.join(CUSTOM_THEME_DIR, f));
    }
    const file = `${kind}.${ext}`;
    fs.writeFileSync(path.join(CUSTOM_THEME_DIR, file), buf);
    res.json({ ok: true, url: `/theme/custom/${file}?v=${Date.now()}` });
  } catch (e) { apiErr(res, 400, e.message || '上传失败'); }
});

app.delete('/api/theme/custom/:kind', (req, res) => {
  const kind = String(req.params.kind || '');
  if (!['bg', 'hero'].includes(kind)) return apiErr(res, 400, '参数无效');
  try {
    for (const f of fs.readdirSync(CUSTOM_THEME_DIR)) {
      if (new RegExp('^' + kind + '\\.', 'i').test(f)) fs.unlinkSync(path.join(CUSTOM_THEME_DIR, f));
    }
    res.json({ ok: true });
  } catch (e) { apiErr(res, 400, e.message); }
});

// ---------------- 弹幕（兼容 danmu_api：FongMi / dandanplay 接口） ----------------
function normalizeDanmaku(j) {
  const arr = Array.isArray(j) ? j : (j && (j.comments || j.danmaku || j.data)) || [];
  const out = [];
  for (const it of arr) {
    if (!it) continue;
    let t = 0, mode = 0, color = 0, text = '';
    if (typeof it.p === 'string') {
      const ps = it.p.split(',');
      t = parseFloat(ps[0]) || 0; mode = parseInt(ps[1], 10) || 0; color = parseInt(ps[2], 10) || 0;
      text = String(it.m || it.text || '');
    } else {
      t = parseFloat(it.time ?? it.t ?? it.progress) || 0;
      mode = parseInt(it.mode ?? it.type ?? it.mtype ?? 0, 10) || 0;
      const c = it.color ?? it.c ?? 0;
      color = typeof c === 'string' ? parseInt(String(c).replace('#', ''), 16) || 0 : (parseInt(c, 10) || 0);
      text = String(it.text ?? it.m ?? it.msg ?? it.content ?? '');
    }
    if (!text) continue;
    out.push({ t: Math.max(0, t), m: (mode === 4 || mode === 5) ? 'bottom' : (mode === 1) ? 'top' : 'scroll', c: '#' + (color >>> 0).toString(16).padStart(6, '0'), x: text });
  }
  out.sort((a, b) => a.t - b.t);
  return out;
}

// 内置公开弹幕源兜底（kazumi/danmu_api 兼容；用户自建优先）
const PUBLIC_DANMAKU_APIS = [
  'https://danmu.api.tangbai.cc'
];
let danmakuCache = new Map();

// 从单个 danmu_api 服务取弹幕：依次尝试 fongmi → danmu_api 原生(search/anime→bangumi→comment) → dandanplay episodes
async function fetchDanmakuFromBase(base, name, episode) {
  const get = async (path) => {
    try {
      const r = await fetch(base + path, { signal: AbortSignal.timeout(8000), headers: { 'User-Agent': 'Mozilla/5.0' } });
      return r.ok ? await r.json() : null;
    } catch { return null; }
  };
  // 1) FongMi / danmu_api 快捷接口
  const fm = await get(`/api/v2/fongmi/danmaku?name=${encodeURIComponent(name)}&episode=${episode}&format=json`);
  if (fm) { const l = normalizeDanmaku(fm); if (l.length) return l; }
  // 2) danmu_api 原生：search/anime → bangumi/{animeId} → comment/{episodeId}
  const sa = await get(`/api/v2/search/anime?keyword=${encodeURIComponent(name)}`);
  if (sa) {
    const animes = Array.isArray(sa.animes) ? sa.animes : [];
    // 优先标题最匹配的：完全包含 name 的排前面，去掉年份后缀再比
    const clean = String(name).replace(/\(.*?\)|（.*?）|\d{4}/g, '').trim().toLowerCase();
    animes.sort((a, b) => {
      const score = x => { const t = String(x.animeTitle || x.title || '').toLowerCase(); return t.includes(clean) ? (t.length) : 9999 + t.length; };
      return score(a) - score(b);
    });
    for (const anime of animes.slice(0, 3)) {
      const aid = anime.animeId || anime.id || anime.bangumiId;
      if (!aid) continue;
      const bg = await get(`/api/v2/bangumi/${encodeURIComponent(String(aid))}`);
      // danmu_api 原生：episodes 在 bg.bangumi.episodes；dandanplay：在顶层 bg.episodes
      const eps = bg && (Array.isArray(bg.bangumi?.episodes) ? bg.bangumi.episodes
        : Array.isArray(bg.episodes) ? bg.episodes : []);
      if (!eps || !eps.length) continue;
      const ep = eps.find(e => {
        const n = Number(String(e.episodeNumber ?? e.episode ?? '').match(/\d+/)?.[0]);
        return n === episode;
      }) || eps[Math.min(episode - 1, eps.length - 1)];
      const eid = ep && (ep.episodeId || ep.id);
      if (!eid) continue;
      const cm = await get(`/api/v2/comment/${encodeURIComponent(String(eid))}?format=json&withRelated=true`);
      if (cm) { const l = normalizeDanmaku(cm); if (l.length) return l; }
    }
  }
  // 3) dandanplay 兼容：search/episodes → comment/{episodeId}
  const se = await get(`/api/v2/search/episodes?anime=${encodeURIComponent(name)}&episode=${episode}`);
  if (se) {
    const eps = Array.isArray(se.episodes) ? se.episodes : [];
    const ep = eps.find(e => Number(String(e.episode || '').match(/\d+/)?.[0]) === episode) || eps[0];
    const eid = ep && (ep.episodeId || ep.id);
    if (eid) {
      const cm = await get(`/api/v2/comment/${encodeURIComponent(String(eid))}?format=json&withRelated=true`);
      if (cm) { const l = normalizeDanmaku(cm); if (l.length) return l; }
    }
  }
  return [];
}

app.get('/api/danmaku', async (req, res) => {
  const name = String(req.query.name || '').trim();
  const episode = Math.max(1, parseInt(req.query.episode, 10) || 1);
  if (!name) return apiErr(res, 400, '缺少名称');
  const userBase = String(req.query.api || store.loadSettings().danmakuApi || '').trim().replace(/\/+$/, '');
  // 用户配置源优先，其次内置公开源，全部去重
  const bases = [];
  for (const b of [userBase, ...PUBLIC_DANMAKU_APIS]) {
    if (b && validUrl(b) && !bases.includes(b)) bases.push(b);
  }
  if (!bases.length) return apiErr(res, 400, '未配置弹幕 API 地址（设置 → 弹幕）');
  const ck = bases.join('|') + '|' + name + '|' + episode;
  const hit = danmakuCache.get(ck);
  if (hit && Date.now() - hit.t < (hit.ttl || 10 * 60 * 1000)) return res.json({ ok: true, count: hit.v.length, comments: hit.v, cached: true, source: hit.source });
  try {
    let list = [], used = '';
    for (const base of bases) {
      list = await fetchDanmakuFromBase(base, name, episode);
      if (list.length) { used = base; break; }
    }
    // 空结果只缓存 1 分钟（公开源偶发超时，避免一次失败卡住 10 分钟）；有结果缓存 10 分钟
    danmakuCache.set(ck, { t: Date.now(), v: list, source: used, ttl: list.length ? 10 * 60 * 1000 : 60 * 1000 });
    if (danmakuCache.size > 60) danmakuCache.delete(danmakuCache.keys().next().value);
    res.json({ ok: true, count: list.length, comments: list, source: used });
  } catch (e) {
    apiErr(res, 502, '弹幕获取失败：' + (e.message || '未知错误'));
  }
});

// ---------------- 插件市场 ----------------
app.get('/api/market', (req, res) => {
  res.json({ ok: true, plugins: market.listAll(), perf: { mode: perf.mode, threads: perf.threads } });
});
app.post('/api/market/pull', async (req, res) => {
  try {
    const r = await market.pullExternal(req.body && req.body.url);
    res.json({ ok: true, added: r.added, total: r.total, plugins: market.listAll() });
  } catch (e) { apiErr(res, 400, (e && e.message) || '拉取失败'); }
});
app.post('/api/market/install', async (req, res) => {
  try {
    const r = await market.installExternal(req.body && req.body.id);
    res.json({ ...r, plugins: market.listAll() });
  } catch (e) { apiErr(res, 400, (e && e.message) || '安装失败'); }
});
app.post('/api/market/toggle', (req, res) => {
  try {
    const r = market.toggleOfficial(req.body && req.body.id, !!(req.body && req.body.enabled));
    res.json({ ...r, plugins: market.listAll() });
  } catch (e) { apiErr(res, 400, (e && e.message) || '操作失败'); }
});
app.post('/api/market/test', async (req, res) => {
  try { res.json(await market.selfTest(req.body && req.body.id)); }
  catch (e) { apiErr(res, 500, (e && e.message) || '自检失败'); }
});
app.delete('/api/market/plugin/:id', (req, res) => {
  try { res.json({ ...market.uninstallExternal(req.params.id), plugins: market.listAll() }); }
  catch (e) { apiErr(res, 400, (e && e.message) || '卸载失败'); }
});

// ---------------- Kazumi 规则库 ----------------
const KAZUMI_CDN = [
  p => `https://cdn.jsdelivr.net/gh/Predidit/KazumiRules@main/${p}`,
  p => `https://raw.githubusercontent.com/Predidit/KazumiRules/main/${p}`,
  p => `https://ghfast.top/https://raw.githubusercontent.com/Predidit/KazumiRules/main/${p}`,
  p => `https://gh-proxy.com/https://raw.githubusercontent.com/Predidit/KazumiRules/main/${p}`
];

async function fetchKazumiFile(path) {
  let lastErr;
  for (const build of KAZUMI_CDN) {
    try {
      const r = await fetch(build(path), { signal: AbortSignal.timeout(9000) });
      if (!r.ok) { lastErr = new Error('HTTP ' + r.status); continue; }
      return await r.json();
    } catch (e) { lastErr = e; }
  }
  throw lastErr || new Error('规则库连接失败');
}

app.get('/api/kazumi/registry', async (req, res) => {
  try {
    const idx = await fetchKazumiFile('index.json');
    const list = Array.isArray(idx) ? idx : [];
    res.json({ ok: true, rules: list.map(x => ({ name: x.name, version: x.version, lastUpdate: x.lastUpdate })).filter(x => x.name) });
  } catch (e) {
    res.json({ ok: false, error: e.message || '规则库连接失败', rules: [] });
  }
});

app.post('/api/kazumi/import', async (req, res) => {
  const { name, rule, raw } = req.body || {};
  let r = rule;
  try {
    if (!r && raw) { try { r = JSON.parse(String(raw)); } catch { throw new Error('规则内容不是合法 JSON'); } }
    if (!r && name) {
      const clean = String(name).replace(/[^A-Za-z0-9_\-]/g, '');
      if (!clean) throw new Error('规则名无效');
      r = await fetchKazumiFile(`${clean}.json`);
    }
    if (!r || typeof r !== 'object' || !r.api) throw new Error('规则内容无效');
    if (r.api && Number(r.api) > 5 && r.searchMode !== 'api' && !r.searchURL) throw new Error('该规则版本较新，暂不支持');
  } catch (e) {
    return apiErr(res, 400, e.message || '导入失败');
  }
  const list = store.loadSources();
  const ruleName = String(r.name || name || 'Kazumi 规则');
  const exist = list.find(s => s.type === 'kazumi' && s.rule && (s.rule.name === ruleName || s.name === ruleName));
  if (exist) {
    exist.rule = r;
    exist.name = ruleName;
    exist.enabled = true;
    store.saveSources(list);
    return res.json({ ok: true, updated: true, source: { id: exist.id, name: exist.name } });
  }
  const source = {
    id: crypto.randomUUID(),
    name: ruleName,
    api: r.searchURL || r.baseURL || 'kazumi://rule',
    type: 'kazumi',
    enabled: true,
    rule: r,
    createdAt: Date.now()
  };
  list.push(source);
  store.saveSources(list);
  res.json({ ok: true, updated: false, source: { id: source.id, name: source.name } });
});

app.post('/api/tasks/:id/cancel', (req, res) => {
  downloader.cancel(req.params.id);
  res.json({ ok: true });
});
app.post('/api/tasks/:id/retry', (req, res) => {
  const t = downloader.retry(req.params.id);
  if (!t) return apiErr(res, 400, '当前状态无法重试');
  res.json({ ok: true });
});
app.delete('/api/tasks/:id', (req, res) => {
  const ok = downloader.remove(req.params.id);
  if (!ok) return apiErr(res, 404, '任务不存在');
  res.json({ ok: true });
});


/* ================= 懂片帝：AI 智能找片 + 分类筛选 ================= */
function dpToItem(c) {
  const kindName = ({ movie: '电影', series: '剧集', anime: '动漫', variety: '综艺', short_drama: '短剧', documentary: '纪录片' })[c.content_kind] || '';
  const type = (c.genres && c.genres[0]) || kindName || '';
  return {
    id: 'dp:' + c.id, vodId: c.id, name: c.title || '', pic: c.poster_url || '',
    remarks: c.remarks || '', year: c.year || '', area: c.area || '', type,
    score: c.score || '', hits: c.heat || 0,
    desc: c.description || '', actor: (c.actors || []).join(' / '), director: (c.directors || []).join(' / '), updatedAt: '',
    sourceId: 'dongpian', sourceName: '懂片帝',
    sources: [{ sourceId: 'dongpian', sourceName: '懂片帝', vodId: c.id }]
  };
}

app.get('/api/discover/meta', (req, res) => {
  res.json({
    ok: true,
    sorts: [{ key: 'trending', label: '最热' }, { key: 'latest', label: '最新上映' }, { key: 'rating', label: '高分好评' }],
    kinds: [{ key: 'movie', label: '电影' }, { key: 'series', label: '剧集' }, { key: 'anime', label: '动漫' }, { key: 'variety', label: '综艺' }, { key: 'short_drama', label: '短剧' }, { key: 'documentary', label: '纪录片' }],
    genres: ['全部', '爱情', '都市', '青春', '奇幻', '武侠', '古装', '科幻', '悬疑', '犯罪', '动作', '喜剧', '战争', '恐怖', '剧情', '动画', '纪录', '真人秀', '家庭', '历史', '冒险', '惊悚', '犯罪', '音乐', '运动', '灾难', '短片', '儿童', '传记'],
    areas: ['全部', '内地', '中国香港', '中国台湾', '美国', '日本', '韩国', '英国', '泰国'],
    years: ['全部', '2026', '2025', '2024', '2023', '2022', '2021', '2020-2016', '2015-2011', '2010-2000', '更早']
  });
});

const discoverCache = new Map();
app.get('/api/discover', async (req, res) => {
  const q = req.query || {};
  const key = ['kind', 'genre', 'area', 'year', 'sort', 'page'].map(k => String(q[k] || '')).join('|');
  const hit = discoverCache.get(key);
  if (hit && Date.now() - hit.t < 3 * 60 * 1000) return res.json({ ok: true, ...hit.v, cached: true });
  try {
    const r = await dp.browse({ kind: q.kind, genre: q.genre, area: q.area, year: q.year, sort: q.sort, page: q.page || 1, limit: 24 });
    const out = { items: r.cards.map(dpToItem), page: r.page, hasMore: r.hasMore };
    discoverCache.set(key, { t: Date.now(), v: out });
    if (discoverCache.size > 60) discoverCache.delete(discoverCache.keys().next().value);
    res.json({ ok: true, ...out });
  } catch (e) {
    apiErr(res, 502, '分类数据加载失败：' + ((e && e.message) || e));
  }
});

app.get('/api/discover/home', async (req, res) => {
  try {
    const r = await dp.home();
    res.json({ ok: true, sections: r.sections.map(sec => ({ id: sec.id, title: sec.title, subtitle: sec.subtitle, items: sec.cards.map(dpToItem) })) });
  } catch (e) { apiErr(res, 502, '推荐数据加载失败：' + ((e && e.message) || e)); }
});

app.post('/api/ai/search', async (req, res) => {
  const prompt = String((req.body && (req.body.q || req.body.prompt)) || '').trim();
  if (!prompt) return apiErr(res, 400, '请输入想找什么（例如：推荐几部高分科幻电影）');
  if (prompt.length > 300) return apiErr(res, 400, '描述太长了，请精简到 300 字以内');
  try {
    const r = await dp.aiSearch(prompt);
    res.json({ ok: true, answer: r.answer || '', items: (r.cards || []).map(dpToItem) });
  } catch (e) {
    apiErr(res, 502, 'AI 找片失败：' + ((e && e.message) || e));
  }
});

app.post('/api/dp/resolve', async (req, res) => {
  const token = String((req.body && req.body.token) || '');
  if (!token) return apiErr(res, 400, '缺少剧集凭证');
  try {
    const r = await dp.resolveEpisode(token);
    res.json({ ok: true, ...r });
  } catch (e) { apiErr(res, 502, (e && e.message) || '播放地址解析失败'); }
});

/* ================= 收藏夹 / 观看历史 / 音乐歌单（服务端持久化） ================= */
function readData(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(store.DATA_DIR, name), 'utf8')); } catch { return fallback; }
}
function writeData(name, val) {
  try { fs.writeFileSync(path.join(store.DATA_DIR, name), JSON.stringify(val, null, 2), 'utf8'); } catch (e) { logger.warn('data', '写入失败 ' + name + ': ' + e.message); }
}

// 后台托盘偏好：Electron 主进程需同步读取，故持久化到服务端文件（readData 定义在上方）
app.get('/api/prefs/close-action', (req, res) => {
  res.json({ ok: true, action: readData('close-action.json', { action: 'tray' }).action || 'tray' });
});
app.post('/api/prefs/close-action', (req, res) => {
  const action = (req.body && req.body.action) === 'quit' ? 'quit' : 'tray';
  writeData('close-action.json', { action });
  res.json({ ok: true, action });
});

app.get('/api/favorites', (req, res) => {
  res.json({ ok: true, items: readData('favorites.json', []) });
});
app.post('/api/favorites', (req, res) => {
  const { item, remove } = req.body || {};
  let list = readData('favorites.json', []);
  if (!item || !item.sourceId || !item.vodId) return apiErr(res, 400, '缺少影片信息');
  const key = String(item.sourceId) + ':' + String(item.vodId);
  const exists = list.some(x => x.key === key);
  if (remove) list = list.filter(x => x.key !== key);
  else if (!exists) {
    list.unshift({
      key, sourceId: item.sourceId, vodId: item.vodId, sourceName: item.sourceName || '', name: item.name || '', pic: item.pic || '',
      year: item.year || '', type: item.type || '', area: item.area || '', remarks: item.remarks || '', score: item.score || '',
      sources: item.sources || [{ sourceId: item.sourceId, sourceName: item.sourceName || '', vodId: item.vodId }],
      addedAt: Date.now()
    });
  } else list = list.filter(x => x.key !== key).concat(list.filter(x => x.key === key)).map((x, i) => x); // keep
  writeData('favorites.json', list.slice(0, 500));
  res.json({ ok: true, items: list.slice(0, 500), favorited: !remove && !exists });
});

app.get('/api/history', (req, res) => {
  res.json({ ok: true, items: readData('history.json', []) });
});
app.post('/api/history', (req, res) => {
  const { item, episode, epIdx, progress, duration, remove, clear } = req.body || {};
  let list = readData('history.json', []);
  if (clear) { writeData('history.json', []); return res.json({ ok: true, items: [] }); }
  if (remove || !item) {
    const key = item ? String(item.sourceId) + ':' + String(item.vodId) : String((req.body || {}).key || '');
    list = list.filter(x => x.key !== key);
    writeData('history.json', list);
    return res.json({ ok: true, items: list });
  }
  if (!item.sourceId || !item.vodId) return apiErr(res, 400, '缺少影片信息');
  const key = String(item.sourceId) + ':' + String(item.vodId);
  const old = list.find(x => x.key === key);
  list = list.filter(x => x.key !== key);
  list.unshift({
    key, sourceId: item.sourceId, vodId: item.vodId, sourceName: item.sourceName || '', name: item.name || '', pic: item.pic || '',
    year: item.year || '', type: item.type || '', remarks: item.remarks || '',
    sources: item.sources || [{ sourceId: item.sourceId, sourceName: item.sourceName || '', vodId: item.vodId }],
    episode: episode || (old && old.episode) || '', epIdx: epIdx != null ? Number(epIdx) : ((old && old.epIdx) || 0),
    progress: progress != null ? Number(progress) : ((old && old.progress) || 0), duration: duration != null ? Number(duration) : ((old && old.duration) || 0),
    at: Date.now()
  });
  writeData('history.json', list.slice(0, 200));
  res.json({ ok: true, items: list.slice(0, 200) });
});

/* ---- 音乐歌单：新建 / 改名 / 加歌 / 移出 / 删除 ---- */
function loadPlaylists() { return readData('playlists.json', []); }
function savePlaylists(list) { writeData('playlists.json', list); }
app.get('/api/music/playlists', (req, res) => res.json({ ok: true, playlists: loadPlaylists() }));
app.post('/api/music/playlists', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 40);
  if (!name) return apiErr(res, 400, '请输入歌单名称');
  const list = loadPlaylists();
  const pl = { id: crypto.randomUUID(), name, tracks: [], createdAt: Date.now(), updatedAt: Date.now() };
  list.unshift(pl); savePlaylists(list);
  res.json({ ok: true, playlist: pl, playlists: list });
});
app.post('/api/music/playlists/:id/rename', (req, res) => {
  const name = String((req.body && req.body.name) || '').trim().slice(0, 40);
  if (!name) return apiErr(res, 400, '请输入歌单名称');
  const list = loadPlaylists();
  const pl = list.find(x => x.id === req.params.id);
  if (!pl) return apiErr(res, 404, '歌单不存在');
  pl.name = name; pl.updatedAt = Date.now(); savePlaylists(list);
  res.json({ ok: true, playlist: pl, playlists: list });
});
app.delete('/api/music/playlists/:id', (req, res) => {
  const list = loadPlaylists();
  const next = list.filter(x => x.id !== req.params.id);
  if (next.length === list.length) return apiErr(res, 404, '歌单不存在');
  savePlaylists(next);
  res.json({ ok: true, playlists: next });
});
app.post('/api/music/playlists/:id/tracks', (req, res) => {
  const track = (req.body || {}).track;
  if (!track || !track.songmid || !track.name) return apiErr(res, 400, '歌曲信息不完整');
  const list = loadPlaylists();
  const pl = list.find(x => x.id === req.params.id);
  if (!pl) return apiErr(res, 404, '歌单不存在');
  const key = (track.source || 'kw') + ':' + track.songmid;
  if (pl.tracks.some(t => ((t.source || 'kw') + ':' + t.songmid) === key)) {
    return apiErr(res, 409, '该歌单已有歌曲 不可重复加入');
  }
  if (!pl.tracks.some(t => ((t.source || 'kw') + ':' + t.songmid) === key)) {
    // 保存播放解析所需的完整字段（不再只存 8 个精简字段）：
    // hash/hash320/sqhash/albumId/strMediaMid 是 /api/music/url 重新解析地址的关键，酷狗源尤其依赖 hash
    const full = {};
    for (const k of ['songmid', 'name', 'singer', 'album', 'duration', 'pic', 'quality', 'source',
                     'hash', 'hash320', 'sqhash', 'albumId', 'strMediaMid', 'musicKey', 'interval', 'mid', 'albumMid', 'artists']) {
      if (track[k] !== undefined && track[k] !== null) full[k] = track[k];
    }
    full.source = full.source || 'kw';
    pl.tracks.push(full);
    pl.updatedAt = Date.now(); savePlaylists(list);
  }
  res.json({ ok: true, playlist: pl, playlists: list });
});
app.delete('/api/music/playlists/:id/tracks', (req, res) => {
  const { songmid, source } = req.query;
  const list = loadPlaylists();
  const pl = list.find(x => x.id === req.params.id);
  if (!pl) return apiErr(res, 404, '歌单不存在');
  pl.tracks = pl.tracks.filter(t => !(String(t.songmid) === String(songmid) && (source ? String(t.source || 'kw') === String(source) : true)));
  pl.updatedAt = Date.now(); savePlaylists(list);
  res.json({ ok: true, playlist: pl, playlists: list });
});
// 调整歌曲位置：把 from 位置的歌移到 to 位置（都是 1 起的序号）
app.post('/api/music/playlists/:id/reorder', (req, res) => {
  const from = parseInt((req.body || {}).from, 10);
  const to = parseInt((req.body || {}).to, 10);
  const list = loadPlaylists();
  const pl = list.find(x => x.id === req.params.id);
  if (!pl) return apiErr(res, 404, '歌单不存在');
  const arr = pl.tracks || [];
  if (!Number.isInteger(from) || !Number.isInteger(to) || from < 1 || from > arr.length || to < 1 || to > arr.length) {
    return apiErr(res, 400, '位置超出范围（1~' + arr.length + '）');
  }
  const [moved] = arr.splice(from - 1, 1);
  arr.splice(to - 1, 0, moved);
  pl.updatedAt = Date.now(); savePlaylists(list);
  res.json({ ok: true, playlist: pl, playlists: list });
});

/* ================= 下载专栏：软件内直接观看已下载的视频/音乐 ================= */
const MEDIA_EXT = /\.(mp4|mkv|webm|mov|m4v|ts|flv|avi|mp3|flac|m4a|aac|ogg|wav)$/i;
app.get('/api/library/files', (req, res) => {
  const dir = downloader.downloadDir;
  const files = [];
  const tasks = downloader.tasks || [];
  try { fs.mkdirSync(dir, { recursive: true }); } catch {}
  const scan = (d, relBase, depth) => {
    let entries = [];
    try { entries = fs.readdirSync(d, { withFileTypes: true }); } catch { return; }
    for (const ent of entries) {
      if (ent.name.startsWith('.')) continue;
      const full = path.join(d, ent.name);
      const rel = relBase ? relBase + '/' + ent.name : ent.name;
      if (ent.isDirectory()) { if (depth < 2) scan(full, rel, depth + 1); continue; }
      if (!MEDIA_EXT.test(ent.name)) continue;
      let st; try { st = fs.statSync(full); } catch { continue; }
      const isAudio = /\.(mp3|flac|m4a|aac|ogg|wav)$/i.test(ent.name);
      const matched = tasks.find(t => t.fileName === ent.name || (t.file && path.basename(t.file) === ent.name));
      const item = { file: rel, name: ent.name, title: matched && matched.title ? matched.title : ent.name.replace(/\.[^.]+$/, ''), size: st.size, mtime: st.mtimeMs, type: isAudio ? 'audio' : 'video' };
      if (isAudio) {
        // 同名 .lrc / 封面（下载时由 writeMusicExtras 保存到同目录）
        const baseNoExt = rel.replace(/\.[^.\/]+$/, '');
        const dirRel = rel.includes('/') ? rel.slice(0, rel.lastIndexOf('/') + 1) : '';
        const baseName = ent.name.replace(/\.[^.]+$/, '');
        try {
          const siblings = fs.readdirSync(path.dirname(full));
          const lrcName = siblings.find(n => n === baseName + '.lrc');
          const coverName = siblings.find(n => n === baseName + '.jpg' || n === baseName + '.png' || n === baseName + '.webp');
          if (lrcName) item.lrc = (dirRel + lrcName);
          if (coverName) item.cover = (dirRel + coverName);
        } catch {}
        if (matched && matched.extras) {
          item.singer = matched.extras.singer || '';
          item.album = matched.extras.album || '';
          item.source = matched.extras.source || '';
          item.songmid = matched.extras.songmid || '';
        }
      }
      files.push(item);
    }
  };
  scan(dir, '', 0);
  files.sort((a, b) => b.mtime - a.mtime);
  res.json({ ok: true, dir, files });
});
app.get('/api/library/stream', (req, res) => {
  const rel = String(req.query.file || '').replace(/\\/g, '/');
  const dir = path.resolve(downloader.downloadDir);
  const full = path.resolve(dir, rel);
  if (!full.startsWith(dir + path.sep)) return apiErr(res, 400, '文件路径非法');
  if (!fs.existsSync(full)) return apiErr(res, 404, '文件不存在');
  res.sendFile(full);
});
// 读取下载库音乐的同名本地歌词（.lrc），返回统一 lines:[{t,text}] 结构
app.get('/api/library/lrc', (req, res) => {
  const rel = String(req.query.file || '').replace(/\\/g, '/');
  const dir = path.resolve(downloader.downloadDir);
  const full = path.resolve(dir, rel);
  if (!full.startsWith(dir + path.sep)) return apiErr(res, 400, '文件路径非法');
  if (!fs.existsSync(full)) return res.json({ lines: [] });
  try {
    let text = fs.readFileSync(full, 'utf8').replace(/^\uFEFF/, '');
    const lines = [];
    // 支持 [mm:ss.xx] 与 [mm:ss:xx]，一行多时间戳取第一个
    const tagRe = /\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]/g;
    for (const raw of text.split(/\r?\n/)) {
      const m = tagRe.exec(raw);
      if (!m) continue;
      const mm = Number(m[1]) || 0, ss = Number(m[2]) || 0, frac = m[3] || '0';
      const t = mm * 60 + ss + Number('0.' + frac);
      const content = raw.replace(tagRe, '').trim();
      lines.push({ t, text: content });
      tagRe.lastIndex = 0;
    }
    lines.sort((a, b) => a.t - b.t);
    res.json({ lines });
  } catch (e) { res.json({ lines: [] }); }
});
app.delete('/api/library/file', (req, res) => {
  const rel = String(req.query.file || '').replace(/\\/g, '/');
  const dir = path.resolve(downloader.downloadDir);
  const full = path.resolve(dir, rel);
  if (!full.startsWith(dir + path.sep)) return apiErr(res, 400, '文件路径非法');
  try { if (fs.existsSync(full)) fs.unlinkSync(full); res.json({ ok: true }); } catch (e) { apiErr(res, 500, '删除失败：' + e.message); }
});

/* ================= 直播：央视直播 + 网络电台 ================= */
let liveCache = { at: 0, list: [] };
app.get('/api/live/cctv', async (req, res) => {
  if (liveCache.list.length && Date.now() - liveCache.at < 6 * 60 * 60 * 1000) return res.json({ ok: true, channels: liveCache.list, cached: true });
  try {
    const r = await fetch('https://raw.githubusercontent.com/iptv-org/iptv/master/streams/cn.m3u', { signal: AbortSignal.timeout(20000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    const lines = text.split(/\r?\n/);
    const channels = [];
    let cur = null;
    for (const line of lines) {
      if (line.startsWith('#EXTINF')) {
        const name = (line.match(/,(.*)$/) || [])[1] || '';
        const tvg = (line.match(/tvg-logo="([^"]*)"/) || [])[1] || '';
        const group = (line.match(/group-title="([^"]*)"/) || [])[1] || '';
        cur = { name: name.trim(), logo: tvg, group };
      } else if (/^https?:\/\//.test(line.trim()) && cur) {
        if (/CCTV|央视|CGTN/i.test(cur.name + ' ' + cur.group)) channels.push({ id: 'cctv-' + channels.length, name: cur.name, logo: cur.logo, group: cur.group || '央视', url: line.trim(), type: 'cctv' });
        cur = null;
      }
    }
    const seen = new Set();
    const uniq = channels.filter(c => { const k = c.name; if (seen.has(k)) return false; seen.add(k); return true; });
    // 只保留真正能拉到 m3u8 的线路：https 优先、同域名限量，避免列表里全是失效的国外 IP
    uniq.sort((a, b) => (/^https/i.test(b.url) ? 1 : 0) - (/^https/i.test(a.url) ? 1 : 0));
    const hostCount = {};
    const candidates = [];
    for (const c of uniq) {
      let host = ''; try { host = new URL(c.url).hostname; } catch {}
      hostCount[host] = (hostCount[host] || 0) + 1;
      if (hostCount[host] > 3) continue;
      candidates.push(c);
      if (candidates.length >= 26) break;
    }
    const probe = async c => {
      try {
        const r = await fetch(c.url, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(6000) });
        if (!r.ok) return null;
        const t = await r.text();
        return /#EXTM3U|#EXTINF/.test(t.slice(0, 600)) ? c : null;
      } catch { return null; }
    };
    const ok = (await Promise.all(candidates.map(probe))).filter(Boolean).slice(0, 24);
    const fallback = [{ id: 'cctv-builtin-1', name: 'CCTV-1 综合', logo: '', group: '央视', url: 'https://liveplay-srs.voc.com.cn/hls/tv/134_180adf.m3u8', type: 'cctv' }];
    const final = ok.length ? ok : fallback;
    liveCache = { at: Date.now(), list: final };
    res.json({ ok: true, channels: final, probed: candidates.length });
  } catch (e) { apiErr(res, 502, '直播源加载失败：' + ((e && e.message) || e)); }
});

let radioCache = { at: 0, list: [] };
app.get('/api/live/radio', async (req, res) => {
  const kw = String(req.query.q || '').trim();
  if (!kw && radioCache.list.length && Date.now() - radioCache.at < 3 * 60 * 60 * 1000) return res.json({ ok: true, stations: radioCache.list, cached: true });
  const hosts = ['https://de1.api.radio-browser.info', 'https://at1.api.radio-browser.info', 'https://fi1.api.radio-browser.info'];
  let lastErr;
  for (const host of hosts) {
    try {
      const params = new URLSearchParams({ limit: '60', hidebroken: 'true', order: 'clickcount', reverse: 'true' });
      if (kw) { params.set('name', kw); params.set('countrycode', 'CN'); }
      else { params.set('countrycode', 'CN'); }
      const r = await fetch(host + '/json/stations/search?' + params.toString(), { headers: { 'User-Agent': 'MuxingMX/1.3' }, signal: AbortSignal.timeout(15000) });
      if (!r.ok) throw new Error('HTTP ' + r.status);
      const list = await r.json();
      const stations = (Array.isArray(list) ? list : []).filter(s => s && s.url_resolved && /^https?:\/\//.test(s.url_resolved)).map(s => ({
        id: s.stationuuid, name: String(s.name || '').trim(), logo: s.favicon || '', url: s.url_resolved, tags: String(s.tags || '').split(',').slice(0, 3).join(' / '), codec: s.codec || '', bitrate: s.bitrate || 0, homepage: s.homepage || ''
      })).filter(s => s.name);
      if (!kw) radioCache = { at: Date.now(), list: stations };
      return res.json({ ok: true, stations });
    } catch (e) { lastErr = e; }
  }
  apiErr(res, 502, '电台数据加载失败：' + ((lastErr && lastErr.message) || lastErr));
});

/* ================= 懂片帝 PC 启动器（MyDouyin.exe 一键打开） ================= */
app.get('/api/tools/douyin-status', (req, res) => {
  const candidates = [
    store.loadSettings().myDouyinPath,
    process.env.MX_DOUYIN_PATH,
    path.join(store.ROOT, 'MyDouyin.exe'), path.join(store.ROOT, '..', 'MyDouyin.exe'),
    path.join(store.ROOT, 'tools', 'MyDouyin.exe')
  ].filter(Boolean);
  const found = candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } }) || '';
  res.json({ ok: true, found: !!found, path: found, platform: process.platform });
});
app.post('/api/tools/douyin-launch', (req, res) => {
  if (process.platform !== 'win32') return apiErr(res, 400, '懂片帝客户端仅支持 Windows，本机（NAS）无法启动');
  const custom = String((req.body && req.body.path) || store.loadSettings().myDouyinPath || '').trim();
  const candidates = [custom, process.env.MX_DOUYIN_PATH, path.join(store.ROOT, 'MyDouyin.exe'), path.join(store.ROOT, '..', 'MyDouyin.exe'), path.join(store.ROOT, 'tools', 'MyDouyin.exe')].filter(Boolean);
  const exe = candidates.find(p => { try { return fs.existsSync(p); } catch { return false; } });
  if (!exe) return apiErr(res, 404, '未找到 MyDouyin.exe：把它放到幕星安装目录或设置路径后重试');
  try {
    const { spawn } = require('child_process');
    const child = spawn(exe, [], { detached: true, stdio: 'ignore', cwd: path.dirname(exe) });
    child.unref();
    res.json({ ok: true, path: exe });
  } catch (e) { apiErr(res, 500, '启动失败：' + e.message); }
});


// 切换软件图标（标准 / 毛玻璃字体 / 液态玻璃字体）：同步 Windows 快捷方式图标文件
app.post('/api/icon/apply', (req, res) => {
  const style = ['default', 'frost', 'liquid'].includes(req.body && req.body.style) ? req.body.style : 'default';
  const pub = path.join(__dirname, '..', 'public');
  const srcFile = path.join(pub, style === 'default' ? 'favicon.ico' : `favicon-${style}.ico`);
  let applied = false;
  if (process.platform === 'win32' && fs.existsSync(srcFile)) {
    try {
      fs.copyFileSync(srcFile, path.join(store.ROOT, 'icon.ico'));
      applied = true;
      try { require('child_process').spawn('ie4uinit.exe', ['-show'], { detached: true, stdio: 'ignore' }).unref(); } catch {}
    } catch (e) { logger.warn('icon', '写入 icon.ico 失败：' + e.message); }
  }
  res.json({ ok: true, style, applied });
});

// ---------------- 设置 ----------------
app.get('/api/settings', (req, res) => {
  const s = store.loadSettings();
  res.json({ ok: true, settings: { ...s, defaultUA: undefined, githubToken: undefined, githubTokenSet: !!s.githubToken }, downloadDirResolved: downloader.downloadDir, ffmpeg: downloader.detectFfmpeg() });
});

app.post('/api/settings', (req, res) => {
  const cur = store.loadSettings();
  const body = req.body || {};
  const next = { ...cur };
  if (body.downloadDir !== undefined && String(body.downloadDir).trim()) next.downloadDir = String(body.downloadDir).trim();
  if (body.maxConcurrent !== undefined) next.maxConcurrent = Math.max(1, Math.min(6, Number(body.maxConcurrent) || 2));
  if (body.ffmpegPath !== undefined && String(body.ffmpegPath).trim()) next.ffmpegPath = String(body.ffmpegPath).trim();
  if (body.ffprobePath !== undefined && String(body.ffprobePath).trim()) next.ffprobePath = String(body.ffprobePath).trim();
  if (body.danmakuApi !== undefined) next.danmakuApi = String(body.danmakuApi).trim();
  if (body.pansouApi !== undefined) next.pansouApi = String(body.pansouApi).trim();
  if (body.wySearchApi !== undefined) next.wySearchApi = String(body.wySearchApi).trim();
  if (body.proxyUrl !== undefined) next.proxyUrl = String(body.proxyUrl || '').trim();
  if (body.githubToken !== undefined) next.githubToken = String(body.githubToken || '').trim();
  if (body.githubMirrors !== undefined) {
    next.githubMirrors = Array.isArray(body.githubMirrors)
      ? body.githubMirrors.map(x => String(x || '').trim()).filter(Boolean).slice(0, 12)
      : String(body.githubMirrors || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 12);
  }
  if (body.musicAutoUpdate !== undefined) next.musicAutoUpdate = body.musicAutoUpdate !== false;
  if (body.kugouCommentApi !== undefined) next.kugouCommentApi = String(body.kugouCommentApi || '').trim().slice(0, 300);
  if (body.wySearchApi !== undefined) next.wySearchApi = String(body.wySearchApi || '').trim().slice(0, 300);
  if (body.myDouyinPath !== undefined) next.myDouyinPath = String(body.myDouyinPath || '').trim();
  // 用户资料（名称 + 头像）：头像限制 2MB base64，防止档案/设置膨胀
  if (body.profile !== undefined) {
    const pf = body.profile || {};
    const name = String(pf.name || '').trim().slice(0, 24);
    let avatar = String(pf.avatar || '');
    if (avatar.length > 2 * 1024 * 1024) avatar = '';
    next.profile = { name, avatar };
  }
  if (body.slogans !== undefined) {
    const arr = Array.isArray(body.slogans) ? body.slogans : String(body.slogans || '').split(/\r?\n/);
    next.slogans = arr.map(x => String(x || '').trim()).filter(Boolean).slice(0, 30).map(x => x.slice(0, 80));
  }
  // 全量外观/偏好设置（主题色、辅助色、文字颜色、歌词高亮、歌词字号等）随多端同步落盘
  if (body._prefs !== undefined && body._prefs && typeof body._prefs === 'object' && !Array.isArray(body._prefs)) {
    next._prefs = { ...(cur._prefs || {}), ...body._prefs };
  }
  if (body.theme !== undefined && ['dark', 'light', 'eva', 'custom'].includes(String(body.theme))) {
    next.theme = String(body.theme);
  }
  store.saveSettings(next);
  downloader.reloadSettings();
  if (body.proxyUrl !== undefined) { try { net.applyNetwork(); } catch (e) {} }
  res.json({ ok: true, settings: { ...next, defaultUA: undefined, githubToken: undefined, githubTokenSet: !!next.githubToken }, ffmpeg: downloader.detectFfmpeg() });
});

// ---------------- 网盘搜索 PanSou（独立入口）----------------
app.get('/api/pansou', async (req, res) => {
  const q = String(req.query.q || '').trim().slice(0, 80);
  if (!q) return res.json({ ok: true, items: [], reason: 'empty' });
  try {
    const pansou = require('./pansou');
    const enabled = pansou.enabled(), base = pansou.apiBase();
    if (!enabled || !base) return res.json({ ok: true, items: [], reason: 'disabled', hint: '请在设置→音乐源/插件启用「网盘搜索 PanSou」并填写服务地址（如 https://pansou.app 或自建）' });
    const items = await pansou.search(q, 12000);
    res.json({ ok: true, items: items || [] });
  } catch (e) { res.json({ ok: true, items: [], reason: 'error', hint: (e && e.message) || '搜索失败' }); }
});

// ---------------- 加密私人档案（.mxvault）跨设备迁移 ----------------
app.get('/api/vault/stats', (req, res) => {
  const s = store.loadSettings() || {};
  res.json({ ok: true, stats: {
    favorites: (readData('favorites.json', []) || []).length,
    playlists: (readData('playlists.json', []) || []).length,
    history: (readData('history.json', []) || []).length,
    settings: Object.keys(s).length
  }});
});
app.post('/api/vault/export', (req, res) => {
  try {
    const vault = require('./vault');
    const password = String((req.body && req.body.password) || '');
    const pkg = vault.collect();
    // 前端偏好（localStorage）随档案一起打包，实现全量迁移
    if (req.body && req.body.clientPrefs && typeof req.body.clientPrefs === 'object') {
      pkg.clientPrefs = req.body.clientPrefs;
    }
    const buf = vault.encrypt(pkg, password);
    res.json({ ok: true, base64: buf.toString('base64'), filename: `幕星私人档案_${vault.fileStamp()}.mxvault`, exportedAt: pkg.exportedAt, bytes: buf.length });
  } catch (e) { apiErr(res, 400, (e && e.message) || '导出失败'); }
});
app.post('/api/vault/inspect', (req, res) => {
  try {
    const vault = require('./vault');
    const b64 = String((req.body && req.body.base64) || '');
    const password = String((req.body && req.body.password) || '');
    const buf = Buffer.from(b64, 'base64');
    const pkg = vault.decrypt(buf, password);
    res.json({ ok: true, summary: vault.summary(pkg), clientPrefs: pkg.clientPrefs || null });
  } catch (e) { apiErr(res, 400, (e && e.message) || '读取档案失败'); }
});
app.post('/api/vault/import', (req, res) => {
  try {
    const vault = require('./vault');
    const b64 = String((req.body && req.body.base64) || '');
    const password = String((req.body && req.body.password) || '');
    const decisions = (req.body && req.body.decisions) || {};
    const pkg = vault.decrypt(Buffer.from(b64, 'base64'), password);
    const applied = vault.apply(pkg, decisions);
    // 前端偏好随导入返回，由前端写回 localStorage 并刷新界面（本机特有项前端会过滤）
    res.json({ ok: true, applied, summary: vault.summary(pkg), clientPrefs: pkg.clientPrefs || null });
  } catch (e) { apiErr(res, 400, (e && e.message) || '导入失败'); }
});

// ---------------- 代理（图片 / HLS / 流） ----------------
function proxyHeaders(req, extra = {}) {
  const ua = store.loadSettings().defaultUA;
  const h = { 'User-Agent': ua, ...extra };
  const ref = req.query.ref ? String(req.query.ref) : '';
  if (ref && validUrl(ref)) {
    h['Referer'] = ref;
    try { h['Origin'] = new URL(ref).origin; } catch {}
  }
  if (req.headers.range) h['Range'] = req.headers.range;
  return h;
}

app.get('/api/proxy/image', async (req, res) => {
  const url = String(req.query.url || '');
  if (!validUrl(url)) return res.status(400).end();
  try {
    const r = await fetch(url, { headers: { 'User-Agent': store.loadSettings().defaultUA, 'Referer': req.query.ref ? String(req.query.ref) : new URL(url).origin + '/' }, signal: AbortSignal.timeout(12000) });
    if (!r.ok) return res.status(r.status).end();
    const ct = r.headers.get('content-type') || 'image/jpeg';
    if (!/^image\//i.test(ct)) return res.status(415).end();
    res.set('Content-Type', ct);
    res.set('Cache-Control', 'public, max-age=86400');
    const buf = Buffer.from(await r.arrayBuffer());
    res.end(buf);
  } catch { res.status(502).end(); }
});

function rewriteM3u8(text, base, ref) {
  const refParam = ref ? `&ref=${encodeURIComponent(ref)}` : '';
  const prox = (u, isPlaylist) => `/api/proxy/${isPlaylist ? 'hls' : 'stream'}?url=${encodeURIComponent(new URL(u, base).toString())}${refParam}`;
  return text.split(/\r?\n/).map(line => {
    const t = line.trim();
    if (!t) return line;
    if (t.startsWith('#')) {
      // 改写属性中的 URI="..."
      return t.replace(/URI="([^"]+)"/g, (m, uri) => {
        const abs = new URL(uri, base).toString();
        const isPl = /\.m3u8(\?|$)/i.test(abs);
        return `URI="${prox(abs, isPl)}"`;
      });
    }
    const abs = new URL(t, base).toString();
    const isPl = /\.m3u8(\?|$)/i.test(abs);
    return prox(abs, isPl);
  }).join('\n');
}

app.get('/api/proxy/hls', async (req, res) => {
  const url = String(req.query.url || '');
  if (!validUrl(url)) return res.status(400).end();
  const ref = req.query.ref ? String(req.query.ref) : '';
  try {
    const r = await fetch(url, { headers: proxyHeaders(req), signal: AbortSignal.timeout(15000) });
    if (!r.ok) {
      logger.warn('play', `m3u8 代理失败 HTTP ${r.status}：${url.slice(0, 140)}`);
      return res.status(r.status).end();
    }
    const ct = (r.headers.get('content-type') || '').toLowerCase();
    const text = await r.text();
    if (ct.includes('mpegurl') || text.trimStart().startsWith('#EXTM3U')) {
      res.set('Content-Type', 'application/vnd.apple.mpegurl; charset=utf-8');
      res.set('Cache-Control', 'no-store');
      res.send(rewriteM3u8(text, url, ref));
    } else {
      res.status(415).json({ ok: false, error: '不是有效的 m3u8 播放列表' });
    }
  } catch (e) {
    logger.warn('play', `m3u8 代理异常：${url.slice(0, 140)} - ${(e && e.message) || e}`);
    res.status(502).end();
  }
});

app.get('/api/proxy/stream', async (req, res) => {
  const url = String(req.query.url || '');
  if (!validUrl(url)) return res.status(400).end();
  try {
    const r = await fetch(url, { headers: proxyHeaders(req), signal: AbortSignal.timeout(60000) });
    if (!r.ok && r.status !== 206) {
      logger.warn('play', `流代理失败 HTTP ${r.status}：${url.slice(0, 140)}`);
      return res.status(r.status).end();
    }
    const passHeaders = ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag'];
    for (const h of passHeaders) {
      const v = r.headers.get(h);
      if (v) res.set(h, v);
    }
    res.status(r.status);
    if (r.body) {
      const reader = r.body.getReader();
      res.on('close', () => { try { reader.cancel(); } catch {} });
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        if (!res.write(Buffer.from(value))) await new Promise(r2 => res.once('drain', r2));
      }
    }
    res.end();
  } catch (e) {
    logger.warn('play', `流代理异常：${url.slice(0, 140)} - ${(e && e.message) || e}`);
    if (!res.headersSent) res.status(502).end(); else res.end();
  }
});

// ---------------- 排行榜（豆瓣评分 / 腾讯 / 爱奇艺 / 优酷 / 院线上映，5 分钟自动更新） ----------------
app.get('/api/rank/sources', (req, res) => {
  res.json({ ok: true, sources: rank.SOURCES });
});

app.get('/api/rank', async (req, res) => {
  const source = String(req.query.source || 'douban').toLowerCase();
  const type = String(req.query.type || 'tv').toLowerCase();
  const limit = Math.max(5, Math.min(50, Number(req.query.limit) || 20));
  try {
    const r = await rank.getRank(source, type, limit);
    res.json({ ok: true, ...r, updatedAt: Date.now(), ttlMs: 5 * 60 * 1000 });
  } catch (e) {
    apiErr(res, 502, '获取榜单失败：' + ((e && e.message) || e));
  }
});

// ---------------- 外部网络加速（代理 / GitHub 加速源 / Token / 配额） ----------------
app.get('/api/net/status', async (req, res) => {
  const s = net.settings();
  const quota = await net.githubQuota();
  res.json({
    ok: true,
    proxyUrl: s.proxyUrl,
    githubMirrors: s.githubMirrors,
    githubTokenSet: !!s.githubToken,
    quota
  });
});

app.get('/api/net/test', async (req, res) => {
  try {
    const r = await net.testNetwork();
    res.json({ ok: true, ...r });
  } catch (e) { apiErr(res, 502, (e && e.message) || '测试失败'); }
});

// 检测 GitHub 最新版本（设置 → 检测更新）
app.get('/api/update/check', async (req, res) => {
  try {
    const r = await net.checkUpdate();
    res.json(r);
  } catch (e) { res.json({ ok: false, error: (e && e.message) || String(e) }); }
});
app.get('/api/update/status', (req, res) => res.json({ ok: true, ...hotUpdate.status() }));
app.post('/api/update/config', (req, res) => {
  res.json({ ok: true, ...hotUpdate.setConfig({ autoDownload: !!(req.body || {}).autoDownload }) });
});
app.post('/api/update/reset', (req, res) => { hotUpdate.resetStatus(); res.json({ ok: true, ...hotUpdate.status() }); });
app.post('/api/update/download', async (req, res) => {
  try {
    const s = hotUpdate.status();
    if (s.ready && (!req.body || !req.body.force)) return res.json({ ok: true, ...s });
    const r = await net.checkUpdate();
    if (!r.ok) throw new Error(r.error || '检测更新失败');
    if (!r.hasUpdate && !(req.body || {}).force) return res.json({ ok: true, noUpdate: true, ...s });
    const st = await hotUpdate.startDownload(r);
    res.json({ ok: true, ...st });
  } catch (e) { apiErr(res, 400, e.message || '下载失败'); }
});
app.post('/api/update/apply-restart', (req, res) => {
  try { res.json({ ok: true, ...hotUpdate.applyAndRestart() }); }
  catch (e) { apiErr(res, 400, e.message || '重启更新失败'); }
});

// ---------------- 运行日志 ----------------
app.get('/api/logs', (req, res) => {
  const limit = Math.max(10, Math.min(400, Number(req.query.limit) || 200));
  res.json({ ok: true, logs: logger.recent(limit), file: logger.filePath });
});

app.delete('/api/logs', (req, res) => {
  logger.clear();
  res.json({ ok: true });
});

// ---------------- 启动 ----------------
downloader.init();
music.repo.init();
// 网易云 API 自动拉起（独立执行，失败静默降级，不影响主服务）
setTimeout(async () => {
  try {
    const wy = require('./wy-api');
    const r = await wy.ensure();
    console.log('[wy-api] ' + (r.started ? '已自动拉起，网易云搜索风控兜底生效' : '跳过：' + (r.reason || '未知')));
  } catch (e) { console.log('[wy-api] 异常：' + ((e && e.message) || e)); }
}, 300);
app.listen(PORT, HOST, () => {
  net.applyNetwork();
  lanPair.start(require('./identity'), PORT);
  logger.info('app', `幕星 MX 已启动：http://localhost:${PORT}，性能档位 ${perf.mode}，ffmpeg=${downloader.detectFfmpeg() ? '可用' : '无'}`);
  console.log(`\n  幕星 MX 已启动`);
  console.log(`  → http://localhost:${PORT}`);
  console.log(`  → ffmpeg: ${downloader.detectFfmpeg() ? '已就绪' : '未检测到（使用内置下载器）'}`);
  console.log(`  → 下载目录: ${downloader.downloadDir}\n`);
});
