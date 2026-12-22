'use strict';
/**
 * 音乐模块：
 *  - 在 Node vm 沙箱内运行 lx-music 自定义源脚本（星海 / 野花 等）
 *  - 统一搜索（酷我公开搜索接口）+ 播放地址获取（多脚本按优先级回退）
 */
const fs = require('fs');
const path = require('path');
const vm = require('vm');
const crypto = require('crypto');
const store = require('./store');

// 本地自建 API（127.0.0.1）必须用原生 http 直连，绕开 undici 全局代理（否则假性超时/fetch failed）
const http = require('http');
// 星海官方 API 必须直连（走全局代理会超时），沙箱 request 对 star sea 域名用独立 dispatcher
let DIRECT_AGENT = null;
try { const { Agent } = require('undici'); DIRECT_AGENT = new Agent(); } catch {}
function directFetchOpts() { return DIRECT_AGENT ? { dispatcher: DIRECT_AGENT } : {}; }
function localJson(url, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const req = http.get(url, { headers: { 'User-Agent': UA } }, res => {
      let buf = '';
      res.setEncoding('utf8');
      res.on('data', c => { buf += c; });
      res.on('end', () => { try { resolve(parseLooseJson(buf)); } catch (e) { reject(e); } });
    });
    req.setTimeout(timeoutMs, () => req.destroy(new Error('本地 API 超时')));
    req.on('error', reject);
  });
}

const MUSIC_DIR = process.env.VH_MUSIC_DIR || path.join(store.ROOT, 'music-sources');
if (!fs.existsSync(MUSIC_DIR)) fs.mkdirSync(MUSIC_DIR, { recursive: true });

// 源脚本内部常有更新检查等未捕获 Promise；不让其拖垮服务
process.on('unhandledRejection', (reason) => {
  const msg = (reason && (reason.message || String(reason))) || 'unknown';
  if (/zh-CN|music|flower|script|fetch|HTTP/i.test(msg) || true) {
    console.warn('[music] 忽略未处理的异步错误:', String(msg).slice(0, 140));
  }
});

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const SCRIPT_ORDER = ['xinghai', 'yehua', '野花']; // 越靠前优先级越高

/* ---------------- 单个 lx 脚本实例 ---------------- */
class MusicScript {
  constructor(file) {
    this.file = file;
    this.id = path.basename(file);
    this.title = this.id;
    this.version = '';
    this.sources = {};
    this.handlers = {};
    this.ready = false;
    this.error = null;
    this.loadedAt = 0;
    this.updateUrl = '';
    this.updateLog = '';
  }

  onUpdateAlert(data) {
    if (!data || typeof data !== 'object') return;
    if (data.updateUrl && /^https?:\/\//i.test(String(data.updateUrl))) this.updateUrl = String(data.updateUrl).trim();
    if (data.log) this.updateLog = String(data.log).slice(0, 300);
    if (this.updateUrl) repo.onUpdateAlert(this);
  }

  load() {
    this.ready = false; this.error = null; this.sources = {}; this.handlers = {};
    let code;
    try { code = fs.readFileSync(this.file, 'utf8'); }
    catch (e) { this.error = '读取脚本失败: ' + e.message; return; }

    const pick = (re) => { const m = code.match(re); return m ? m[1].trim() : ''; };
    this.title = pick(/@name\s+(.+)/) || this.id;
    this.version = pick(/@version\s+(.+)/) || '';

    const handlers = {};
    const self = this;

    const lx = {
      EVENT_NAMES: {
        request: 'request', inited: 'inited', updateInfo: 'updateInfo', updateAlert: 'updateAlert',
        musicUrl: 'musicUrl', lyric: 'lyric', pic: 'pic'
      },
      env: 'desktop',
      version: '2.0.0',
      currentScriptInfo: { name: this.title, description: '', version: this.version, author: '', homepage: '', rawScript: '' },
      request(urlOrOpts, options, callback) {
        let url, opts, cb;
        if (urlOrOpts && typeof urlOrOpts === 'object') {
          url = urlOrOpts.url; opts = { ...urlOrOpts, ...(options && typeof options === 'object' ? options : {}) };
          cb = callback || urlOrOpts.callback;
        } else {
          url = urlOrOpts;
          if (typeof options === 'function') { cb = options; opts = {}; }
          else { opts = options || {}; cb = callback; }
        }
        self._http(url, opts || {}, cb);
      },
      on(evt, fn) { if (typeof fn === 'function') handlers[evt] = fn; },
      send(evt, data) {
        if (evt === 'inited' && data && data.sources) {
          self.sources = data.sources;
          self.ready = true;
          self.loadedAt = Date.now();
        } else if (evt === 'updateAlert') {
          self.onUpdateAlert(data);
        }
      },
      utils: {
        crypto: {
          md5: (s) => crypto.createHash('md5').update(typeof s === 'string' ? s : Buffer.from(s)).digest('hex'),
          sha1: (s) => crypto.createHash('sha1').update(typeof s === 'string' ? s : Buffer.from(s)).digest('hex'),
          sha256: (s) => crypto.createHash('sha256').update(typeof s === 'string' ? s : Buffer.from(s)).digest('hex'),
          randomBytes: (n) => crypto.randomBytes(n),
          aesEncrypt: (buf, mode, key, iv) => {
            try {
              const c = crypto.createCipheriv('aes-128-' + String(mode || 'cbc').toLowerCase(), key, iv);
              return Buffer.concat([c.update(Buffer.from(buf)), c.final()]);
            } catch { return Buffer.alloc(0); }
          },
          aesDecrypt: (buf, mode, key, iv) => {
            try {
              const c = crypto.createDecipheriv('aes-128-' + String(mode || 'cbc').toLowerCase(), key, iv);
              return Buffer.concat([c.update(Buffer.from(buf)), c.final()]);
            } catch { return Buffer.alloc(0); }
          },
          rsaEncrypt: () => ''
        },
        buffer: {
          from: (...a) => Buffer.from(...a),
          bufToString: (buf, format) => Buffer.from(buf).toString(format === 'base64' ? 'base64' : 'utf8'),
          concat: (arr) => Buffer.concat(arr.map(b => Buffer.isBuffer(b) ? b : Buffer.from(b)))
        },
        zlib: {
          inflate: (buf) => { try { return require('zlib').inflateSync(Buffer.from(buf)); } catch { return Buffer.alloc(0); } },
          deflate: (buf) => { try { return require('zlib').deflateSync(Buffer.from(buf)); } catch { return Buffer.alloc(0); } }
        }
      }
    };

    const sandbox = {
      console: { log: () => {}, warn: () => {}, error: (...a) => console.warn('[music-script]', ...a.map(String)) },
      setTimeout, clearTimeout, setInterval, clearInterval,
      URL, URLSearchParams, TextEncoder, TextDecoder, Buffer, Promise, Math, Date, JSON,
      parseInt, parseFloat, isNaN, isFinite, encodeURIComponent, decodeURIComponent, escape, unescape,
      atob: (s) => Buffer.from(String(s), 'base64').toString('binary'),
      btoa: (s) => Buffer.from(String(s), 'binary').toString('base64'),
      lx
    };
    sandbox.globalThis = sandbox; sandbox.window = sandbox; sandbox.self = sandbox;

    try {
      vm.createContext(sandbox);
      vm.runInContext(code, sandbox, { timeout: 6000, filename: this.id });
      this.handlers = handlers;
    } catch (e) {
      this.error = '脚本执行失败: ' + (e.message || e);
    }
  }

  _http(url, opts, cb) {
    const done = (err, resp, body) => {
      if (typeof cb !== 'function') return;
      try { cb(err, resp, body); } catch (e) { console.warn('[music] 回调异常:', e.message); }
    };
    (async () => {
      try {
        const method = String(opts.method || 'GET').toUpperCase();
        const headers = {};
        for (const [k, v] of Object.entries(opts.headers || {})) {
          if (v === undefined || v === null) continue;
          let val = Array.isArray(v) ? v.map(x => (x && typeof x === 'object') ? JSON.stringify(x) : String(x)).join(', ') : (typeof v === 'object' ? JSON.stringify(v) : String(v));
          val = val.replace(/[\r\n]+/g, ' ').trim();
          headers[k] = val;
        }
        if (!headers['User-Agent'] && !headers['user-agent']) headers['User-Agent'] = UA;
        let body;
        if (opts.form && typeof opts.form === 'object') {
          body = new URLSearchParams(opts.form).toString();
          headers['Content-Type'] = headers['Content-Type'] || 'application/x-www-form-urlencoded';
        } else if (opts.formData && typeof opts.formData === 'object') {
          const fd = new FormData();
          for (const [k, v] of Object.entries(opts.formData)) fd.append(k, typeof v === 'object' && v !== null ? new Blob([v.buffer || v]) : String(v));
          body = fd;
        } else if (opts.body !== undefined && opts.body !== null) {
          if (typeof opts.body === 'object' && !Buffer.isBuffer(opts.body) && !(opts.body instanceof Uint8Array)) {
            body = JSON.stringify(opts.body);
            headers['Content-Type'] = headers['Content-Type'] || 'application/json';
          } else body = opts.body;
        }
        // 脚本内部超时（常为 3~8 秒）偏紧，这里放宽到至少 18 秒，避免中转服务器波动时误判失败
        const timeout = Math.min(60000, Math.max(18000, Number(opts.timeout) || 15000));
        // 星海 API 沿全局网络出口（本机环境代理才是可用出口，直连反而失败）
        const res = await fetch(url, { method, headers, body, redirect: 'follow', signal: AbortSignal.timeout(timeout) });
        const text = await res.text();
        const resp = { statusCode: res.status, statusMessage: res.statusText, headers: Object.fromEntries(res.headers), body: text, url: res.url || url };
        done(null, resp, text);
      } catch (e) {
        done(e, null, null);
      }
    })();
  }

  async call(action, source, info, timeoutMs = 25000) {
    if (!this.handlers.request) throw new Error('脚本未就绪（没有 request 处理器）');
    let timer;
    try {
      return await Promise.race([
        Promise.resolve().then(() => this.handlers.request({ action, source, info })),
        new Promise((_, rej) => { timer = setTimeout(() => rej(new Error('音乐源响应超时')), timeoutMs); })
      ]);
    } finally { clearTimeout(timer); }
  }

  info() {
    const src = {};
    for (const [k, v] of Object.entries(this.sources || {})) {
      src[k] = { name: (v && v.name) || k, qualitys: (v && v.qualitys) || [], actions: (v && v.actions) || [] };
    }
    return { id: this.id, file: this.id, title: this.title, version: this.version, ready: this.ready, error: this.error, sources: src, updateUrl: this.updateUrl || '', updateLog: this.updateLog || '' };
  }
}

/* ---------------- 管理 + 对外接口 ---------------- */
const searchCache = new Map();
const urlCache = new Map();
// 内置酷我直链解析（不依赖外部音乐源脚本，作为最终兜底）
async function kwDirectUrl(songmid, quality) {
  const rid = String(songmid || '').replace(/^MUSIC_/i, '').trim();
  if (!rid) throw new Error('缺少歌曲 ID');
  const q = String(quality || '320k').toLowerCase();
  const brs = q === 'flac' ? ['2000kflac', '320kmp3', '128kmp3'] : (q === '128k' ? ['128kmp3'] : ['320kmp3', '128kmp3']);
  const headers = { 'User-Agent': UA, 'Referer': 'https://www.kuwo.cn/' };
  for (const br of brs) {
    try {
      const r = await fetch(`https://mobi.kuwo.cn/mobi.s?f=web&source=jiakong&type=convert_url_with_sign&br=${br}&rid=${rid}&network=WIFI`, { headers, signal: AbortSignal.timeout(8000) });
      if (!r.ok) continue;
      const j = parseLooseJson(await r.text());
      const u = j && j.data && j.data.url;
      if (u && /^https?:\/\//i.test(u)) {
        return { url: String(u).trim(), quality: br.includes('flac') ? 'flac' : (br.includes('320') ? '320k' : '128k') };
      }
    } catch {}
  }
  try {
    const r = await fetch(`https://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_${rid}`, { headers, signal: AbortSignal.timeout(8000) });
    if (r.ok) {
      const u = (await r.text()).trim();
      if (/^https?:\/\//i.test(u)) return { url: u, quality: '128k' };
    }
  } catch {}
  throw new Error('直链解析失败');
}

const repo = {
  scripts: [],
  initialized: false,

  init() {
    if (this.initialized) return;
    this.initialized = true;
    this.meta = this.loadMeta();
    this.reload();
    this.autoTimer = setInterval(() => { this.checkUpdates(false).catch(() => {}); }, 3 * 60 * 60 * 1000);
    setTimeout(() => { this.checkUpdates(false).catch(() => {}); }, 8000);
    if (this.autoTimer.unref) this.autoTimer.unref();
  },

  metaPath() { return path.join(MUSIC_DIR, '.updates.json'); },
  loadMeta() {
    try { return JSON.parse(fs.readFileSync(this.metaPath(), 'utf8')) || {}; } catch { return {}; }
  },
  saveMeta() {
    try { fs.writeFileSync(this.metaPath(), JSON.stringify(this.meta || {}, null, 2), 'utf8'); } catch {}
  },

  onUpdateAlert(script) {
    if (!script || !script.updateUrl) return;
    const meta = this.meta || (this.meta = this.loadMeta());
    const key = script.id;
    if (meta[key] && meta[key].updateUrl !== script.updateUrl) {
      meta[key].updateUrl = script.updateUrl; meta[key].log = script.updateLog || ''; this.saveMeta();
    } else if (!meta[key]) {
      meta[key] = { updateUrl: script.updateUrl, log: script.updateLog || '', savedAt: Date.now() };
      this.saveMeta();
    }
    // 脚本运行中上报了更新地址：限频自动拉取（10 分钟内最多一次）
    const last = repo._alertUpdateAt || 0;
    if (Date.now() - last > 10 * 60 * 1000) {
      repo._alertUpdateAt = Date.now();
      setTimeout(() => { this.checkUpdates(false).catch(() => {}); }, 1500);
    }
  },

  setUpdateUrl(file, url) {
    const safe = path.basename(String(file || ''));
    if (!safe) throw new Error('缺少脚本文件名');
    const u = String(url || '').trim();
    if (u && !/^https?:\/\//i.test(u)) throw new Error('更新地址必须是 http(s) 链接');
    const meta = this.meta || (this.meta = this.loadMeta());
    meta[safe] = { ...(meta[safe] || {}), updateUrl: u, savedAt: Date.now() };
    this.saveMeta();
    const sc = this.scripts.find(x => x.id === safe);
    if (sc) sc.updateUrl = u;
    return true;
  },

  // 把更新地址解析成真正的脚本源码：
  //  - 更新地址直接就是 .js 源码 → 直接返回
  //  - 更新地址是下载页（如星海 vers.php）→ 从页面链接里挑出最新版本 .js 再下载
  async resolveScriptSource(updateUrl, currentFile) {
    const UA_H = { 'User-Agent': UA, 'Cache-Control': 'no-cache' };
    const looksJs = (t) => {
      const s = String(t || '').replace(/^\uFEFF/, '').trim();
      if (s.length < 800 || s.length > 4 * 1024 * 1024) return false;
      if (/^<(!doctype|html|\?xml)/i.test(s)) return false;
      return /@name|globalThis\.lx|lx\.EVENT_NAMES|EVENT_NAMES/.test(s);
    };
    const r = await fetch(updateUrl, { headers: UA_H, redirect: 'follow', signal: AbortSignal.timeout(25000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const text = await r.text();
    if (looksJs(text)) return { code: text, from: updateUrl };
    if (!/^\s*</.test(text)) throw new Error('更新地址既不是脚本也不是下载页');
    // HTML 下载页：抽取所有 .js 链接
    const links = [];
    const re = /href=["']([^"']+\.js(?:\?[^"']*)?)["']/gi;
    let m;
    while ((m = re.exec(text))) {
      let u = m[1].replace(/&amp;/g, '&');
      try { u = new URL(u, updateUrl).toString(); } catch { continue; }
      links.push(u);
    }
    const uniq = [...new Set(links)];
    if (!uniq.length) throw new Error('下载页里没有 .js 下载链接');
    const stem = path.basename(currentFile || '', '.js').toLowerCase().replace(/[-_ ](v[\d.]+)?$/, '');
    const key = stem.split(/[-_]/)[0] || 'music';
    const verOf = (u) => {
      const b = path.basename(String(u).split('?')[0]);
      const mm = b.match(/v?(\d+(?:\.\d+){1,3})/);
      return mm ? mm[1].split('.').map(Number).reduce((a, n) => a * 1000 + n, 0) : 0;
    };
    const scored = uniq.map(u => {
      const b = path.basename(String(u).split('?')[0]).toLowerCase();
      let score = 0;
      if (b.includes(key)) score += 100;
      if (/music-source|custom-?source|source/.test(b)) score += 20;
      if (/musicfree|\/qs\/|\/wy\/|\/kg\/|\/tx\/|\/kw\/|-qs-/.test(u.toLowerCase())) score -= 80;
      if (!/\.js$/.test(b)) score -= 10;
      return { u, score, ver: verOf(u) };
    }).filter(x => x.score >= 0).sort((a, b) => (b.ver - a.ver) || (b.score - a.score));
    if (!scored.length) throw new Error('没能从下载页识别出对应脚本');
    for (const cand of scored.slice(0, 4)) {
      try {
        const r2 = await fetch(cand.u, { headers: UA_H, redirect: 'follow', signal: AbortSignal.timeout(25000) });
        if (!r2.ok) continue;
        const code = await r2.text();
        if (looksJs(code)) return { code, from: cand.u };
      } catch {}
    }
    throw new Error('下载页中的脚本链接均不可用');
  },

  // 在沙箱里试跑新脚本，确认可用才替换（避免把源更坏）
  tryLoadCandidate(code) {
    const tmp = path.join(require('os').tmpdir(), `mx-music-cand-${process.pid}-${Date.now()}.js`);
    try {
      fs.writeFileSync(tmp, code, 'utf8');
      const sc = new MusicScript(tmp);
      sc.load();
      if (!sc.ready || !Object.keys(sc.sources || {}).length) throw new Error(sc.error || '新脚本未就绪');
      return { title: sc.title, version: sc.version, sources: Object.keys(sc.sources) };
    } finally { try { fs.unlinkSync(tmp); } catch {} }
  },

  async checkUpdates(force = false) {
    let autoOn = true;
    try { autoOn = store.loadSettings().musicAutoUpdate !== false; } catch {}
    if (!force && !autoOn) return { ok: true, skipped: true, checked: 0, updated: [], errors: [] };
    const meta = this.meta || (this.meta = this.loadMeta());
    const updated = [], errors = [];
    let checked = 0;
    for (const sc of [...this.scripts]) {
      const m = meta[sc.id] || {};
      const url = sc.updateUrl || m.updateUrl || '';
      if (!url) continue;
      if (sc.updateUrl && m.updateUrl !== sc.updateUrl) { meta[sc.id] = { ...m, updateUrl: sc.updateUrl, log: sc.updateLog || '', savedAt: Date.now() }; this.saveMeta(); }
      checked++;
      try {
        const { code, from } = await this.resolveScriptSource(url, sc.file);
        let oldText = '';
        try { oldText = fs.readFileSync(sc.file, 'utf8'); } catch {}
        if (code === oldText) continue;
        const cand = this.tryLoadCandidate(code); // 校验通过才替换
        try { if (oldText) fs.writeFileSync(sc.file + '.bak', oldText, 'utf8'); } catch {}
        fs.writeFileSync(sc.file, code, 'utf8');
        meta[sc.id] = { ...(meta[sc.id] || {}), updateUrl: url, resolvedUrl: from, hash: crypto.createHash('md5').update(code).digest('hex'), updatedAt: Date.now(), version: cand.version || '' };
        this.saveMeta();
        updated.push({ file: sc.id, title: sc.title, from: sc.version || '', to: cand.version || '' });
      } catch (e) {
        errors.push({ file: sc.id, error: String((e && e.message) || e).slice(0, 140) });
      }
    }
    if (updated.length) {
      this.reload();
      try { require('./logger').info('music', '音乐源已自动更新：' + updated.map(u => `${u.title} ${u.from ? u.from + ' → ' : ''}${u.to || '新版本'}`).join('；')); } catch {}
    }
    this.lastUpdateCheck = { at: Date.now(), checked, updated, errors, manual: !!force };
    return { ok: true, checked, updated, errors, at: this.lastUpdateCheck.at };
  },

  reload() {
    this.scripts = [];
    let files = [];
    try { files = fs.readdirSync(MUSIC_DIR).filter(f => f.endsWith('.js')); } catch {}
    files.sort((a, b) => {
      const rank = (f) => { const i = SCRIPT_ORDER.findIndex(s => f.toLowerCase().includes(s.toLowerCase())); return i === -1 ? 99 : i; };
      return rank(a) - rank(b);
    });
    const meta = this.meta || (this.meta = this.loadMeta());
    for (const f of files) {
      const sc = new MusicScript(path.join(MUSIC_DIR, f));
      sc.load();
      const m = meta[f];
      if (m && m.updateUrl) sc.updateUrl = sc.updateUrl || m.updateUrl;
      if (m && m.log) sc.updateLog = sc.updateLog || m.log;
      this.scripts.push(sc);
    }
    console.log(`[music] 已加载 ${this.scripts.length} 个音乐源脚本：` + this.scripts.map(s => `${s.title}${s.ready ? '' : '(未就绪)'}`).join(' / '));
    return this.list();
  },

  list() { return this.scripts.map(s => s.info()); },

  install(fileName, code) {
    const safe = String(fileName || '').replace(/[^A-Za-z0-9_.\-]/g, '_');
    if (!/\.js$/i.test(safe)) throw new Error('音乐源文件必须是 .js');
    if (!code || String(code).length < 50) throw new Error('脚本内容为空');
    fs.writeFileSync(path.join(MUSIC_DIR, safe), String(code), 'utf8');
    return this.reload();
  },

  remove(fileName) {
    const safe = path.basename(String(fileName || ''));
    const p = path.join(MUSIC_DIR, safe);
    if (!fs.existsSync(p)) throw new Error('脚本不存在');
    fs.unlinkSync(p);
    return this.reload();
  },

  platformSupport(source) {
    const out = [];
    for (const s of this.scripts) {
      if (s.ready && s.sources[source]) out.push({ script: s.title, qualitys: s.sources[source].qualitys || [] });
    }
    return out;
  },

  async getMusicUrl({ source = 'kw', quality = '320k', musicInfo }) {
    if (!musicInfo || !musicInfo.songmid) throw new Error('缺少歌曲信息');
    const ck = `${source}|${quality}|${musicInfo.songmid}`;
    const hit = urlCache.get(ck);
    if (hit && Date.now() - hit.t < 8 * 60 * 1000) return { ...hit.v, cached: true };
    const candidates = this.scripts.filter(s => s.ready && s.sources[source]);
    const errors = [];
    for (const sc of candidates) {
      const qs = (sc.sources[source].qualitys || []);
      let useQ = quality;
      if (qs.length && !qs.includes(useQ)) {
        useQ = ['320k', '128k', 'flac', 'hires'].find(q => qs.includes(q)) || qs[0];
      }
      try {
        let url = null, lastErr = null;
        for (let attempt = 0; attempt < 2; attempt++) {
          try { url = await sc.call('musicUrl', source, { type: useQ, musicInfo }); lastErr = null; break; }
          catch (e) { lastErr = e; await new Promise(r => setTimeout(r, 350)); }
        }
        if (lastErr) throw lastErr;
        // 兼容两种返回：纯 URL 字符串，或 {url, quality, fallback} 对象（星海官方 API 分支）
        const gotUrl = (url && typeof url === 'object') ? url.url : url;
        if (typeof gotUrl === 'string' && /^https?:\/\//i.test(gotUrl)) {
          const viaXinghai = !!(url && typeof url === 'object' && url.viaXinghai);
          const res = {
            url: gotUrl.trim(),
            quality: (url && typeof url === 'object' && url.quality) ? url.quality : useQ,
            script: sc.title, source,
            ...(viaXinghai ? { viaXinghai: true, directPlay: true } : {})
          };
          // 星海直链带时效签名，不进缓存（文档规范：不要长期缓存 url）
          if (!viaXinghai) {
            urlCache.set(ck, { t: Date.now(), v: res });
            if (urlCache.size > 300) { const first = urlCache.keys().next().value; urlCache.delete(first); }
          }
          return res;
        }
        errors.push(`${sc.title}: 未返回有效地址`);
      } catch (e) {
        errors.push(`${sc.title}: ${(e && e.message) || e}`);
      }
    }
    if (source === 'kw') {
      try {
        const d = await kwDirectUrl(musicInfo.songmid, quality);
        const res = { ...d, script: '酷我直连', source };
        urlCache.set(ck, { t: Date.now(), v: res });
        if (urlCache.size > 300) { const first = urlCache.keys().next().value; urlCache.delete(first); }
        return res;
      } catch (e) {
        errors.push('酷我直连: ' + ((e && e.message) || e));
      }
    }
    if (source === 'wy' && musicInfo.name) {
      // 网易云 VIP / 版权歌曲脚本解析失败时：到酷我找同名同歌手歌曲兜底播放
      try {
        const norm = (x) => String(x || '').toLowerCase().replace(/\s+/g, '');
        const wantName = norm(musicInfo.name);
        const wantSinger = norm(musicInfo.singer);
        const sr = await searchKw(String(musicInfo.name) + ' ' + String(musicInfo.singer || ''), 1, 10);
        const cands = (sr.list || []).filter(x => norm(x.name) === wantName);
        const pick = cands.find(x => norm(x.singer).includes(wantSinger.slice(0, 4)) || wantSinger.includes(norm(x.singer).slice(0, 4))) || cands[0];
        if (pick) {
          const d = await kwDirectUrl(pick.songmid, quality);
          const res = { ...d, script: '酷我直连(网易云跨平台兜底)', source: 'kw', fallbackFrom: 'wy', matched: pick.name + ' - ' + pick.singer };
          urlCache.set(ck, { t: Date.now(), v: res });
          if (urlCache.size > 300) { const first = urlCache.keys().next().value; urlCache.delete(first); }
          return res;
        }
        errors.push('网易云跨平台兜底：酷我未找到同曲');
      } catch (e) {
        errors.push('网易云跨平台兜底：' + ((e && e.message) || e));
      }
    }
    throw new Error(errors.join('；') || '所有音乐源都未能获取播放地址');
  }
};

/* ---------------- 搜索：酷我公开接口 ---------------- */
function cleanText(s) {
  return String(s == null ? '' : s)
    .replace(/&nbsp;/gi, ' ')
    .replace(/&amp;/gi, '&')
    .replace(/&quot;/gi, '"')
    .replace(/&#39;/g, "'")
    .replace(/&lt;/gi, '<')
    .replace(/&gt;/gi, '>')
    .replace(/\s+/g, ' ')
    .trim();
}

function parseLooseJson(text) {
  const t = String(text || '').trim();
  if (!t) return null;
  try { return JSON.parse(t); } catch {}
  try {
    // 宽松 JS 字面量求值（隔离上下文）
    return vm.runInNewContext('(' + t + ')', Object.create(null), { timeout: 1500 });
  } catch {}
  return null;
}

let kwCookie = '';
function parseMinfo(m) {
  const info = { hasFlac: false, has320: false, has128: false };
  String(m || '').split(';').forEach(seg => {
    const f = ((seg.match(/format:([a-z0-9]+)/i) || [])[1] || '').toLowerCase();
    const b = Number((seg.match(/bitrate:(\d+)/i) || [])[1]) || 0;
    if (!f) return;
    if (f === 'flac' || f === 'mflac' || f === 'dtsx') info.hasFlac = true;
    if (f === 'mp3' && b >= 320) info.has320 = true;
    if (f === 'mp3' && b >= 128) info.has128 = true;
  });
  return info;
}

function kwPic(it) {
  // 封面高清化：酷我 short 字段带 /120/ 缩略图路径，换成 /500/ 拿 500px 大图
  const hd = (p) => String(p || '').replace(/^\/?(120|150)\//, '500/').replace(/\/(120|150)\//, '/500/');
  const alb = hd(String(it.web_albumpic_short || '').trim());
  if (alb) return 'https://img4.kuwo.cn/star/albumcover/' + alb;
  const art = hd(String(it.web_artistpic_short || '').trim());
  if (art) return 'https://img4.kuwo.cn/star/artist/' + art;
  return '';
}

// DJ / 翻唱 / Live / 伴奏 / 片段等非正式版本：不删除，统一排到正式曲目之后
const KW_LOW_PRIORITY = /(dj|remix|伴奏|翻唱|原声|片段|试听|铃声|纯音乐|cover|live|现场|弹唱|改编|加速|降速)/i;

async function searchKw(wd, page = 1, limit = 30) {
  const ck = `${wd}|${page}|${limit}`;
  const hit = searchCache.get(ck);
  if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.v;
  const pn = Math.max(0, (Number(page) || 1) - 1);
  const size = Math.min(50, Math.max(10, Number(limit) || 30));
  // 与 LX Music 同源的搜索参数：返回专辑、真实时长、封面与正式曲目排序
  const url = `https://search.kuwo.cn/r.s?client=kt&all=${encodeURIComponent(wd)}&pn=${pn * size}&rn=${size}&uid=0&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1`;
  const headers = { 'User-Agent': UA, 'Referer': 'https://www.kuwo.cn/' };
  const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
  if (!res.ok) throw new Error('酷我搜索接口 HTTP ' + res.status);
  const text = await res.text();
  const data = parseLooseJson(text);
  if (!data) throw new Error('酷我搜索接口返回无法解析');
  const raw = (data.abslist || []).map(it => {
    const minfo = parseMinfo(it.MINFO);
    return {
      songmid: String(it.MUSICRID || it.DC_TARGETID || '').replace(/^MUSIC_/i, ''),
      name: cleanText(it.SONGNAME),
      singer: cleanText(it.ARTIST),
      album: cleanText(it.ALBUM),
      duration: Number(it.DURATION) || 0,
      pic: kwPic(it),
      quality: minfo.hasFlac ? 'flac' : (minfo.has320 ? '320k' : (minfo.has128 ? '128k' : '')),
      source: 'kw'
    };
  }).filter(x => x.songmid && x.name);
  const askShort = /片段|试听|原声|铃声/.test(wd);
  const list = raw
    .filter(x => askShort || x.duration >= 40)
    .map((x, i) => ({ x, i, low: KW_LOW_PRIORITY.test(x.name) ? 1 : 0 }))
    .sort((a, b) => a.low - b.low || a.i - b.i)
    .map(o => o.x);
  const out = { list, total: Number(data.TOTAL) || list.length, page: pn + 1, source: 'kw' };
  searchCache.set(ck, { t: Date.now(), v: out });
  if (searchCache.size > 80) searchCache.delete(searchCache.keys().next().value);
  return out;
}

/* ---------------- 网易云音乐搜索（与酷我分平台） ---------------- */
function normTrackKey(x) {
  return (String(x.name || '') + '|' + String(x.singer || '')).toLowerCase().replace(/\s+/g, '');
}

async function searchWy(wd, page = 1, limit = 30) {
  const ck = `wy|${wd}|${page}|${limit}`;
  const hit = searchCache.get(ck);
  if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.v;
  const pn = Math.max(0, (Number(page) || 1) - 1);
  const size = Math.min(50, Math.max(10, Number(limit) || 30));
  const headers = { 'User-Agent': UA, 'Referer': 'https://music.163.com/' };
  let songs = [], note = '';
  // 1) 用户自建 NeteaseCloudMusicApi（设置 → 音乐源 可填），最稳的上游
  let api = '';
  try { api = String(store.loadSettings().wySearchApi || '').trim().replace(/\/+$/, ''); } catch {}
  if (/^https?:\/\//i.test(api)) {
    const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(api);
    const getJson = isLocal
      ? (u) => localJson(u)
      : async (u) => parseLooseJson(await (await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) })).text());
    try {
      const q = new URLSearchParams({ keywords: wd, limit: String(size), offset: String(pn * size) });
      const j = await getJson(api + '/search?' + q.toString());
      songs = (j && j.result && j.result.songs) || [];
      // 增强 API 的 search 结果 album 只有 picId、没有 picUrl；用 song/detail 批量补全封面
      const needCover = songs.length && songs.some(s => !(s.al && s.al.picUrl) && !(s.album && s.album.picUrl));
      if (needCover) {
        try {
          const ids = songs.map(s => s.id).filter(Boolean).slice(0, 40);
          const dj = await getJson(api + '/song/detail?ids=' + ids.join(','));
          const detailed = (dj && dj.songs) || [];
          const byId = new Map(detailed.map(s => [String(s.id), s]));
          songs = songs.map(s => {
            const d = byId.get(String(s.id));
            if (!d) return s;
            return { ...s, al: (s.al && s.al.picUrl) ? s.al : (d.al || s.al), album: (s.album && s.album.picUrl) ? s.album : (d.al || s.album) };
          });
        } catch {}
      }
      // 主搜索被 -462 风控时，suggest 接口通常仍可用；用 suggest 取 id，再走 song/detail 补全封面/歌手/时长
      if (!songs.length) {
        try {
          const sq = new URLSearchParams({ keywords: wd, limit: String(size) });
          const sj = await getJson(api + '/search/suggest?' + sq.toString());
          const ids = ((sj && sj.result && sj.result.songs) || []).map(x => x.id).filter(Boolean).slice(pn * size, pn * size + size);
          if (ids.length) {
            const dj = await getJson(api + '/song/detail?ids=' + ids.join(','));
            songs = (dj && dj.songs) || [];
          }
        } catch {}
      }
      if (!songs.length) note = '自建网易云 API 没有返回结果，请确认服务地址正确且服务在运行';
    } catch (e) { note = '自建网易云 API 连接失败：' + (e.message || '超时'); }
  }
  // 2) 官方接口：风控按接口下发 -462，多路径 + 重试尽量抓到可用窗口
  if (!songs.length) {
    const s = encodeURIComponent(wd), off = pn * size;
    const urls = [
      `https://music.163.com/api/cloudsearch/pc?s=${s}&type=1&limit=${size}&offset=${off}`,
      `https://music.163.com/api/search/get/web?s=${s}&type=1&limit=${size}&offset=${off}`,
      `https://music.163.com/api/cloudsearch/pc?s=${s}&type=1&limit=${size}&offset=${off}&r=${Date.now()}`
    ];
    for (const url of urls) {
      try {
        const res = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
        if (!res.ok) continue;
        const data = parseLooseJson(await res.text());
        if (data && data.result && Array.isArray(data.result.songs) && data.result.songs.length) { songs = data.result.songs; note = ''; break; }
      } catch {}
    }
  }
  if (process.env.VH_DEBUG_WY) console.log('[wy-debug] api=', api, 'songs=', songs.length, 'note=', note, 'first=', songs[0] && songs[0].name);
  if (!songs.length && !note) note = '网易云官方搜索暂时被风控（code=-462）。可在「设置 → 音乐源」填入自建 API，或先切换到酷我 / QQ / 酷狗平台';
  const raw = songs.map(s => {
    // 兼容两套字段：官方接口 ar/al/dt；本地增强 API 的 search 为 artists/album/duration
    const artists = Array.isArray(s.ar) && s.ar.length ? s.ar : (s.artists || []);
    const alb = s.al || s.album || {};
    const durMs = Number(s.dt) || Number(s.duration) || 0;
    return {
      songmid: String(s.id || ''),
      name: cleanText(s.name),
      singer: cleanText(artists.map(a => a && a.name).filter(Boolean).join(' / ')),
      album: cleanText(alb.name),
      duration: Math.round(durMs / 1000),
      pic: (() => { const u = String(alb.picUrl || '').replace(/^http:\/\//i, 'https://'); return u ? (u.includes('?') ? u + '&param=500y500' : u + '?param=500y500') : ''; })(),
      quality: (s.sq || s.hr) ? 'flac' : '320k',
      source: 'wy'
    };
  }).filter(x => x.songmid && x.name);
  const askShort = /片段|试听|原声|铃声/.test(wd);
  const list = raw
    .filter(x => askShort || x.duration >= 40)
    .map((x, i) => ({ x, i, low: KW_LOW_PRIORITY.test(x.name) ? 1 : 0 }))
    .sort((a, b) => a.low - b.low || a.i - b.i)
    .map(o => o.x);
  const out = { list, total: list.length, page: pn + 1, source: 'wy', note };
  // 空结果不缓存，风控恢复或填好自建 API 后能立刻生效
  if (list.length) searchCache.set(ck, { t: Date.now(), v: out });
  if (searchCache.size > 80) searchCache.delete(searchCache.keys().next().value);
  return out;
}

async function searchAll(wd, page = 1, limit = 30) {
  const [a, b, c, d] = await Promise.allSettled([searchKw(wd, page, limit), searchWy(wd, page, limit), searchTx(wd, page, limit), searchKg(wd, page, limit)]);
  const kwList = a.status === 'fulfilled' ? a.value.list : [];
  const wyList = b.status === 'fulfilled' ? b.value.list : [];
  const extraList = [...(c.status === 'fulfilled' ? c.value.list : []), ...(d.status === 'fulfilled' ? d.value.list : [])];
  const seen = new Set();
  const merged = [];
  const maxLen = Math.max(kwList.length, wyList.length);
  for (let i = 0; i < maxLen; i++) {
    for (const x of [kwList[i], wyList[i]]) {
      if (!x) continue;
      const k = normTrackKey(x);
      if (seen.has(k)) continue;
      seen.add(k); merged.push(x);
    }
  }
  for (const x of extraList) {
    const k = normTrackKey(x);
    if (seen.has(k)) continue;
    seen.add(k); merged.push(x);
  }
  const errors = [];
  if (a.status === 'rejected') errors.push('酷我: ' + ((a.reason && a.reason.message) || a.reason));
  if (b.status === 'rejected') errors.push('网易云: ' + ((b.reason && b.reason.message) || b.reason));
  if (c.status === 'rejected') errors.push('QQ: ' + ((c.reason && c.reason.message) || c.reason));
  if (d.status === 'rejected') errors.push('酷狗: ' + ((d.reason && d.reason.message) || d.reason));
  return {
    list: merged,
    total: ['a', 'b', 'c', 'd'].reduce((n, k) => n + ({ a: a, b: b, c: c, d: d }[k].status === 'fulfilled' ? ({ a: a, b: b, c: c, d: d }[k].value.total || 0) : 0), 0),
    page,
    source: 'all',
    errors
  };
}


/* ---------------- 歌词 ---------------- */
function parseLrcText(txt) {
  const out = [];
  String(txt || '').split(/\r?\n/).forEach(line => {
    const m = line.match(/\[(\d{1,3}):(\d{1,2})(?:[.:](\d{1,3}))?\]\s*(.*)$/);
    if (!m) return;
    const t = Number(m[1]) * 60 + Number(m[2]) + (m[3] ? Number(('0.' + m[3]).slice(0, 4)) : 0);
    const text = String(m[4] || '').trim();
    if (text) out.push({ t: Math.round(t * 100) / 100, text });
  });
  out.sort((a, b) => a.t - b.t);
  return out;
}

async function fetchKwLyricLines(id) {
  const headers = { 'User-Agent': UA, 'Referer': 'https://www.kuwo.cn/' };
  // httpsStatus=1 会让酷我直接返回「音乐查询失败」(status 301)，不能用
  const urls = [
    `https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(id)}`,
    `http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=${encodeURIComponent(id)}`
  ];
  for (let attempt = 0; attempt < 2; attempt++) {
    for (const url of urls) {
      try {
        const r = await fetch(url, { headers, signal: AbortSignal.timeout(10000) });
        if (!r.ok) continue;
        const j = parseLooseJson(await r.text());
        const list = (j && j.data && j.data.lrclist) || [];
        const lines = list.map(x => ({ t: Number(x.time) || 0, text: cleanText(x.lineLyric) })).filter(x => x.text).sort((a, b) => a.t - b.t);
        if (lines.length) return lines;
      } catch {}
    }
    await new Promise(r => setTimeout(r, 350));
  }
  return [];
}

/* 把翻译 LRC 按时间合并到原文每行（±0.8s 容差），保持 lines 结构向后兼容 */
function mergeTrans(lines, transTxt) {
  const tr = parseLrcText(transTxt);
  if (!tr.length || !lines.length) return lines;
  let j = 0;
  for (const l of lines) {
    while (j < tr.length - 1 && tr[j + 1].t < l.t - 0.8) j++;
    let best = j, bestD = Math.abs(tr[j].t - l.t);
    for (let k = j + 1; k < tr.length && tr[k].t <= l.t + 0.8; k++) {
      const d = Math.abs(tr[k].t - l.t);
      if (d < bestD) { bestD = d; best = k; }
    }
    if (bestD <= 0.8 && tr[best].text) l.trans = tr[best].text;
  }
  return lines;
}

async function fetchWyLyricLines(id) {
  const headers = { 'User-Agent': UA, 'Referer': 'https://music.163.com/' };
  for (const q of [`os=pc&id=${encodeURIComponent(id)}&lv=-1&kv=-1&tv=-1`, `id=${encodeURIComponent(id)}&lv=1&tv=-1`]) {
    try {
      const r = await fetch(`https://music.163.com/api/song/lyric?${q}`, { headers, signal: AbortSignal.timeout(10000) });
      if (!r.ok) continue;
      const j = parseLooseJson(await r.text());
      const raw = (j && j.lrc && j.lrc.lyric) || '';
      const trans = (j && j.tlyric && j.tlyric.lyric) || '';
      const lines = parseLrcText(raw);
      if (lines.length) return mergeTrans(lines, trans);
    } catch {}
  }
  return [];
}

/* QQ 音乐歌词：官方公开接口，稳定返回 LRC 文本，作为各平台歌词失效时的通用兜底 */
async function fetchTxLyricLines(songmid) {
  const mid = String(songmid || '').trim();
  if (!mid) return [];
  try {
    const url = 'https://c.y.qq.com/lyric/fcgi-bin/fcg_query_lyric_new.fcg?format=json&inCharset=utf8&outCharset=utf-8&songmid=' + encodeURIComponent(mid) + '&platform=yqq.json&nobase64=1';
    const r = await fetch(url, { headers: { 'User-Agent': UA, Referer: 'https://y.qq.com/' }, signal: AbortSignal.timeout(10000) });
    if (!r.ok) return [];
    const j = parseLooseJson(await r.text());
    let raw = (j && j.lyric) || '';
    if (!raw && j && j.lyric_base64) { try { raw = Buffer.from(String(j.lyric_base64), 'base64').toString('utf8'); } catch {} }
    let trans = (j && j.trans) || (j && j.translation) || '';
    if (!trans && j && j.trans_base64) { try { trans = Buffer.from(String(j.trans_base64), 'base64').toString('utf8'); } catch {} }
    if (!trans && j && j.translation_base64) { try { trans = Buffer.from(String(j.translation_base64), 'base64').toString('utf8'); } catch {} }
    return mergeTrans(parseLrcText(raw), trans);
  } catch { return []; }
}

async function getLyric(source, songmid, fallback) {
  source = String(source || 'kw').toLowerCase();
  const id = String(songmid || '').replace(/^MUSIC_/i, '').trim();
  if (!id) throw new Error('缺少歌曲 ID');
  let lines = source === 'wy' ? await fetchWyLyricLines(id) : (source === 'tx' ? await fetchTxLyricLines(id) : await fetchKwLyricLines(id));
  if (lines.length) {
    // 主平台无中文翻译：优先从网易云 tlyric 补译文，再试 QQ trans；保留原平台歌词不替换
    if (!lines.some(l => l.trans) && fallback && fallback.name) {
      const q0 = `${fallback.name} ${fallback.singer || ''}`.trim();
      const toLrc = arr => arr.filter(x => x.trans).map(x => {
        const mm = String(Math.floor(x.t / 60)).padStart(2, '0');
        const ss = String(Math.floor(x.t % 60)).padStart(2, '0');
        const cs = String(Math.round((x.t % 1) * 100)).padStart(2, '0');
        return `[${mm}:${ss}.${cs}]${x.trans}`;
      }).join('\n');
      try {
        const wy0 = await searchWy(q0, 1, 3);
        const hitWy = ((wy0 && wy0.list) || []).find(x => x && x.songmid);
        if (hitWy) {
          const trTxt = toLrc(await fetchWyLyricLines(String(hitWy.songmid)));
          if (trTxt) lines = mergeTrans(lines, trTxt);
        }
      } catch {}
      if (!lines.some(l => l.trans)) {
        try {
          const tx0 = await searchTx(q0, 1, 3);
          const hitTx = ((tx0 && tx0.list) || []).find(x => x && x.songmid);
          if (hitTx) {
            const trTxt = toLrc(await fetchTxLyricLines(String(hitTx.songmid)));
            if (trTxt) lines = mergeTrans(lines, trTxt);
          }
        } catch {}
      }
    }
    return lines;
  }
  // 主平台无歌词：按「歌名 + 歌手」到其它平台找同名歌的歌词（LX 多平台歌词回退思路）
  const name = String((fallback && fallback.name) || '').trim();
  if (!name) return lines;
  const q = `${name} ${(fallback && fallback.singer) || ''}`.trim();
  // 1) QQ 音乐歌词最稳，先试
  try {
    const tx = await searchTx(q, 1, 5);
    const hit = ((tx && tx.list) || []).find(x => x && x.songmid);
    if (hit) { lines = await fetchTxLyricLines(String(hit.songmid)); if (lines.length) return lines; }
  } catch {}
  // 2) 酷我 / 网易云互补
  try {
    if (source === 'wy') {
      const kw = await searchKw(q, 1, 3);
      const hit = ((kw && kw.list) || []).find(x => x && x.songmid);
      if (hit) lines = await fetchKwLyricLines(String(hit.songmid));
    } else {
      const wy = await searchWy(q, 1, 3);
      const hit = ((wy && wy.list) || []).find(x => x && x.songmid);
      if (hit) lines = await fetchWyLyricLines(String(hit.songmid));
    }
  } catch {}
  // 3) LRCLIB 免费歌词兜底（无 Key，网络可达时生效；插件库可开关）
  if (!lines.length && name) {
    try {
      if (require('./market').pluginOn('lrclib', true)) {
        const q2 = new URLSearchParams({ track_name: name, artist_name: String((fallback && fallback.singer) || '') });
        const r = await fetch('https://api.lrclib.net/track?' + q2.toString(), { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(6000) });
        if (r.ok) {
          const j = await r.json();
          const lrc = String(j.syncedLyrics || j.plainLyrics || '');
          if (lrc) lines = parseLrcText(lrc);
        }
      }
    } catch {}
  }
  return lines;
}


/* ---------------- QQ 音乐搜索 ---------------- */
async function searchTx(wd, page = 1, limit = 30) {
  const ck = `tx|${wd}|${page}|${limit}`;
  const hit = searchCache.get(ck);
  if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.v;
  const headers = { 'User-Agent': UA, 'Referer': 'https://y.qq.com/' };
  let items = [];
  // 1) QQ 音乐官方搜索（桌面端 musicu，直连可用时返回完整列表）
  try {
    const body = {
      comm: { ct: 19, cv: 1859, uin: '0' },
      req: { module: 'music.search.SearchCgiService', method: 'DoSearchForQQMusicDesktop', param: { grp: 1, num_per_page: Math.min(30, Number(limit) || 20), page_num: Math.max(1, Number(page) || 1), query: wd, search_type: 0 } }
    };
    const data = await httpsJson('POST', 'https://u.y.qq.com/cgi-bin/musicu.fcg', JSON.stringify(body), headers, 12000);
    items = (data && data.req && data.req.code === 0 && data.req.data && data.req.data.body && data.req.data.body.song && data.req.data.body.song.list) || [];
  } catch {}
  // 2) 兜底：smartbox（总能返回单曲结果）
  if (!items.length) {
    try {
      const r = await fetch(`https://c.y.qq.com/splcloud/fcgi-bin/smartbox_new.fcg?key=${encodeURIComponent(wd)}&format=json`, { headers, signal: AbortSignal.timeout(10000) });
      if (r.ok) {
        const j = parseLooseJson(await r.text());
        const arr = (j && j.data && j.data.song && j.data.song.itemlist) || [];
        items = arr.map(x => ({ mid: x.mid, name: x.name, singer: [{ name: x.singer || '' }], album: { name: '', mid: '' }, interval: 0, file: {} }));
      }
    } catch {}
  }
  const raw = items.map(s => {
    const singers = (s.singer || []).map(x => (typeof x === 'string' ? x : x.name)).filter(Boolean).join(' / ');
    const albumMid = (s.album && s.album.mid) || '';
    const file = s.file || {};
    const hasFlac = Number(file.size_flac || 0) > 0 || Number(file.size_hires || 0) > 0;
    return {
      songmid: String(s.mid || s.songmid || ''),
      name: cleanText(s.name || s.title || ''),
      singer: cleanText(singers),
      album: cleanText((s.album && s.album.name) || ''),
      duration: Number(s.interval) || 0,
      pic: albumMid ? `https://y.gtimg.cn/music/photo_new/T002R500x500M000${albumMid}.jpg` : '',
      quality: hasFlac ? 'flac' : '320k',
      source: 'tx',
      hash: '', albumId: String((s.album && s.album.id) || ''), albumMid,
      strMediaMid: String(s.strMediaMid || s.mid || '')
    };
  }).filter(x => x.songmid && x.name);
  const askShort = /片段|试听|原声|铃声/.test(wd);
  const list = raw.filter(x => askShort || x.duration >= 40 || x.duration === 0)
    .map((x, i) => ({ x, i, low: KW_LOW_PRIORITY.test(x.name) ? 1 : 0 }))
    .sort((a, b) => a.low - b.low || a.i - b.i).map(o => o.x);
  const out = { list, total: list.length, page: Math.max(1, Number(page) || 1), source: 'tx' };
  searchCache.set(ck, { t: Date.now(), v: out });
  if (searchCache.size > 120) searchCache.delete(searchCache.keys().next().value);
  return out;
}

// 直连 HTTPS 小工具（绕过本机代理时用于 QQ 官方接口；失败自动走全局 fetch）
function httpsJson(method, url, body, headers = {}, timeoutMs = 12000) {
  return new Promise((resolve, reject) => {
    const https = require('https');
    let u; try { u = new URL(url); } catch (e) { return reject(e); }
    const req = https.request({ hostname: u.hostname, port: 443, path: u.pathname + u.search, method, headers: { ...headers, ...(body ? { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(body) } : {}) }, timeout: timeoutMs }, res => {
      let data = ''; res.setEncoding('utf8'); res.on('data', c => data += c); res.on('end', () => { try { resolve(parseLooseJson(data)); } catch (e) { reject(e); } });
    });
    req.on('timeout', () => { req.destroy(new Error('超时')); });
    req.on('error', reject);
    if (body) req.write(body);
    req.end();
  });
}

/* ---------------- 酷狗音乐搜索 ---------------- */
async function searchKg(wd, page = 1, limit = 30) {
  const ck = `kg|${wd}|${page}|${limit}`;
  const hit = searchCache.get(ck);
  if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.v;
  const size = Math.min(30, Math.max(5, Number(limit) || 30));
  const pageNum = Math.max(1, Number(page) || 1);
  const url = `https://mobiles.kugou.com/api/v3/search/song?format=json&keyword=${encodeURIComponent(wd)}&page=${pageNum}&pagesize=${size}&showtype=1`;
  const res = await fetch(url, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(12000) });
  if (!res.ok) throw new Error('酷狗搜索接口 HTTP ' + res.status);
  const data = parseLooseJson(await res.text());
  const info = (data && data.data && data.data.info) || [];
  const raw = info.map(it => {
    let singer = cleanText(it.singername || '');
    let name = cleanText(it.songname || '');
    if (!singer && !name && it.filename) {
      const parts = String(it.filename).split(' - ');
      if (parts.length >= 2) { singer = cleanText(parts[0]); name = cleanText(parts.slice(1).join(' - ')); }
    }
    const img = String(it.imgurl || '').replace('{size}', '400');
    const sq = String(it.sqhash || it.sqhash_high || '');
    const has320 = !!String(it['320hash'] || '');
    return {
      songmid: String(it.hash || ''),
      name, singer,
      album: cleanText(it.album_name || ''),
      duration: Number(it.duration) || 0,
      pic: img,
      quality: sq ? 'flac' : (has320 ? '320k' : '128k'),
      source: 'kg',
      hash: String(it.hash || ''), sqhash: sq, hash320: String(it['320hash'] || ''),
      albumId: String(it.album_id || '')
    };
  }).filter(x => x.songmid && x.name);
  const askShort = /片段|试听|原声|铃声/.test(wd);
  const list = raw.filter(x => askShort || x.duration >= 40 || x.duration === 0)
    .map((x, i) => ({ x, i, low: KW_LOW_PRIORITY.test(x.name) ? 1 : 0 }))
    .sort((a, b) => a.low - b.low || a.i - b.i).map(o => o.x);
  const total = Number((data && data.data && data.data.total) || list.length) || list.length;
  const out = { list, total, page: pageNum, source: 'kg' };
  searchCache.set(ck, { t: Date.now(), v: out });
  if (searchCache.size > 120) searchCache.delete(searchCache.keys().next().value);
  return out;
}

// 通过已加载的音乐源脚本搜索（支持 mg/bili/qs 等官方接口未覆盖的平台）
async function searchViaScripts(src, wd, page, limit) {
  const scripts = (repo.scripts || []).filter(s => s.ready && s.handlers && s.handlers.request);
  for (const sc of scripts) {
    const meta = (sc.sources || {})[src];
    if (!meta || !(meta.actions || []).includes('search')) continue;
    try {
      const res = await sc.call('search', src, { keyword: wd, page, limit });
      const list = Array.isArray(res) ? res : ((res && res.list) || []);
      const normalized = list.map(x => ({
        songmid: String(x.songmid || x.id || x.mid || ''), name: String(x.name || x.title || ''),
        singer: String(x.singer || x.artist || (Array.isArray(x.artists) ? x.artists.map(a => a.name).join(' / ') : '') || ''),
        album: String(x.album || ''), duration: Number(x.duration || x.interval || 0),
        pic: String(x.pic || x.picUrl || ''), source: src, quality: x.quality || ''
      })).filter(x => x.name);
      if (normalized.length) return { list: normalized, total: normalized.length, page, source: src, script: sc.title };
    } catch {}
  }
  throw new Error('没有可用的 ' + src.toUpperCase() + ' 音源');
}

// 星海专栏：聚合星海播放 API 支持的三个平台（网易云/酷我/酷狗），播放统一走星海首选通道
async function searchXinghai(wd, page = 1, limit = 30) {
  const [a, b, c] = await Promise.allSettled([
    searchWy(wd, page, limit), searchKw(wd, page, limit), searchKg(wd, page, limit)
  ]);
  const lists = [a, b, c].map(r => r.status === 'fulfilled' ? (r.value.list || []) : []);
  const seen = new Set();
  const merged = [];
  // 三平台交错合并，网易云优先（星海 API 对 wy 音质上限最高）
  const maxLen = Math.max(...lists.map(l => l.length));
  for (let i = 0; i < maxLen; i++) {
    for (const l of lists) {
      const x = l[i]; if (!x) continue;
      const k = normTrackKey(x);
      if (seen.has(k)) continue;
      seen.add(k); merged.push({ ...x, source: x.source || 'wy', _xinghai: true });
    }
  }
  const errors = [];
  const names = ['网易云', '酷我', '酷狗'];
  [a, b, c].forEach((r, i) => { if (r.status === 'rejected') errors.push(names[i] + ': ' + ((r.reason && r.reason.message) || r.reason)); });
  return { list: merged, total: merged.length, page, source: 'xinghai', errors, note: '音乐数据来自 星海音乐 · LX Music' };
}

async function searchPlatform(src, wd, page, limit) {
  src = String(src || 'kw').toLowerCase();
  if (src === 'xinghai') return searchXinghai(wd, page, limit);
  if (src === 'wy') return searchWy(wd, page, limit);
  if (src === 'tx' || src === 'qq') return searchTx(wd, page, limit);
  if (src === 'kg' || src === 'kugou') return searchKg(wd, page, limit);
  if (src === 'all') return searchAll(wd, page, limit);
  // mg 咪咕 / bili 哔哩 / qs 汽水 / km 酷米：走已加载的音乐源脚本
  if (['mg', 'bili', 'qs', 'km'].includes(src)) return searchViaScripts(src, wd, page, limit);
  return searchKw(wd, page, limit);
}

module.exports = { repo, searchKw, searchWy, searchTx, searchKg, searchAll, searchPlatform, searchViaScripts, getLyric, MUSIC_DIR };
