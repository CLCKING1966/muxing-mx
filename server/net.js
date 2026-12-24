'use strict';
/**
 * 外部网络加速配置：
 *  - proxyUrl：HTTP/HTTPS/SOCKS5 代理（http://127.0.0.1:7890 / socks5://127.0.0.1:1080）
 *  - githubMirrors：GitHub 下载加速源（按顺序优先，如 https://gh-proxy.com）
 *  - githubToken：GitHub Access Token（提升 API 配额）
 *  - smartFetch：GitHub 链接自动走加速源 / 携带 Token
 *  - githubQuota：读取 GitHub API 配额
 */
const store = require('./store');
const logger = require('./logger');

function settings() {
  const s = store.loadSettings();
  const mirrors = Array.isArray(s.githubMirrors)
    ? s.githubMirrors
    : String(s.githubMirrors || '').split(/\r?\n/);
  return {
    proxyUrl: String(s.proxyUrl || '').trim(),
    githubMirrors: mirrors.map(x => String(x || '').trim()).filter(Boolean),
    githubToken: String(s.githubToken || '').trim()
  };
}

let appliedProxy = '';

async function applyNetwork() {
  const { proxyUrl } = settings();
  if (!proxyUrl) {
    if (appliedProxy) {
      appliedProxy = '';
      try { require('./setup-proxy')(); } catch {}
      logger.info('net', '已清除外部网络代理');
    }
    return;
  }
  try {
    if (/^socks/i.test(proxyUrl)) {
      const { SocksClient } = require('socks');
      const undici = require('./undici-safe')();
      if (!undici) throw new Error('当前 Node 版本不兼容 undici 8.x，代理未启用');
      const { Agent, setGlobalDispatcher } = undici;
      const u = new URL(proxyUrl);
      const type = /^socks4/i.test(proxyUrl) ? 4 : 5;
      const connect = (opts, cb) => {
        const port = Number(opts.port) || (opts.protocol === 'https:' ? 443 : 80);
        SocksClient.createConnection({
          proxy: {
            host: u.hostname,
            port: Number(u.port) || 1080,
            type,
            userId: decodeURIComponent(u.username || ''),
            password: decodeURIComponent(u.password || '')
          },
          command: 'connect',
          destination: { host: opts.hostname, port },
          timeout: opts.timeout || 15000
        }).then(({ socket }) => cb(null, socket)).catch(err => cb(err));
      };
      setGlobalDispatcher(new Agent({ connect }));
    } else {
      const undici = require('./undici-safe')();
      if (!undici) throw new Error('当前 Node 版本不兼容 undici 8.x，代理未启用');
      undici.setGlobalDispatcher(new undici.ProxyAgent(proxyUrl));
    }
    appliedProxy = proxyUrl;
    logger.info('net', '已应用外部网络代理：' + proxyUrl.replace(/\/\/[^@]+@/, '//***@'));
  } catch (e) {
    logger.error('net', '应用代理失败：' + ((e && e.message) || e));
  }
}

function isGithubRaw(u) {
  return /^https?:\/\/(raw\.githubusercontent\.com|github\.com|objects\.githubusercontent\.com|gist\.githubusercontent\.com)\//i.test(u);
}
function isGithubApi(u) {
  return /^https?:\/\/api\.github\.com\//i.test(u);
}

async function smartFetch(url, opts = {}) {
  let options = opts;
  if (isGithubApi(url)) {
    const { githubToken } = settings();
    if (githubToken) {
      const h = { ...(opts.headers || {}) };
      if (!h.Authorization && !h.authorization) h.Authorization = 'Bearer ' + githubToken;
      options = { ...opts, headers: h };
    }
    return fetch(url, options);
  }
  if (!isGithubRaw(url)) return fetch(url, options);
  const { githubMirrors } = settings();
  const targets = [
    ...githubMirrors.map(m => m.replace(/\/+$/, '') + '/' + url),
    url
  ];
  let lastErr = null;
  for (const t of targets) {
    try {
      const r = await fetch(t, options);
      if (r.ok) return r;
      lastErr = new Error('HTTP ' + r.status);
    } catch (e) {
      lastErr = e;
    }
  }
  throw lastErr || new Error('请求失败');
}

async function githubQuota() {
  try {
    const { githubToken } = settings();
    const headers = { 'User-Agent': 'MuxingMX', Accept: 'application/vnd.github+json' };
    if (githubToken) headers.Authorization = 'Bearer ' + githubToken;
    const r = await fetch('https://api.github.com/rate_limit', { headers, signal: AbortSignal.timeout(8000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const c = (j.resources && j.resources.core) || j.rate || {};
    return { limit: Number(c.limit) || 0, remaining: Number(c.remaining) || 0, reset: (Number(c.reset) || 0) * 1000 };
  } catch (e) {
    return { error: (e && e.message) || String(e) };
  }
}

async function testNetwork() {
  const out = { proxyUrl: settings().proxyUrl, mirrors: [] };
  // 1) 代理连通性（请求 GitHub API）
  try {
    const t0 = Date.now();
    const q = await githubQuota();
    out.githubApi = q.error ? { ok: false, error: q.error } : { ok: true, ms: Date.now() - t0, remaining: q.remaining, limit: q.limit };
  } catch (e) { out.githubApi = { ok: false, error: (e && e.message) || String(e) }; }
  // 2) 加速源逐个测试
  const testUrl = 'https://raw.githubusercontent.com/Predidit/KazumiRules/main/index.json';
  for (const m of settings().githubMirrors) {
    const target = m.replace(/\/+$/, '') + '/' + testUrl;
    const t0 = Date.now();
    try {
      const r = await fetch(target, { signal: AbortSignal.timeout(8000) });
      out.mirrors.push({ mirror: m, ok: r.ok, status: r.status, ms: Date.now() - t0 });
    } catch (e) {
      out.mirrors.push({ mirror: m, ok: false, error: (e && e.message) || String(e), ms: Date.now() - t0 });
    }
  }
  return out;
}

// 检测 GitHub 最新版本（仓库 CLCKING1966/muxing-mx 的 Release）
const UPDATE_REPO = 'CLCKING1966/muxing-mx';
async function checkUpdate() {
  const local = require('../package.json').version || '';
  try {
    const headers = { 'User-Agent': 'MuxingMX', Accept: 'application/vnd.github+json' };
    const { githubToken } = settings();
    if (githubToken) headers.Authorization = 'Bearer ' + githubToken;
    const r = await smartFetch('https://api.github.com/repos/' + UPDATE_REPO + '/releases/latest', { headers, signal: AbortSignal.timeout(10000) });
    if (!r.ok) throw new Error('HTTP ' + r.status);
    const j = await r.json();
    const latest = String(j.tag_name || '').replace(/^v/i, '');
    const cmp = (a, b) => {
      const pa = String(a || '').split('.').map(Number), pb = String(b || '').split('.').map(Number);
      for (let i = 0; i < 3; i++) { const x = pa[i] || 0, y = pb[i] || 0; if (x !== y) return x > y ? 1 : -1; }
      return 0;
    };
    const assets = (j.assets || []).map(a => ({ name: a.name, size: a.size, url: a.browser_download_url }));
    return {
      ok: true, local, latest, hasUpdate: cmp(latest, local) > 0,
      publishedAt: j.published_at || '', notes: String(j.body || '').slice(0, 2000),
      pageUrl: 'https://github.com/' + UPDATE_REPO + '/releases/latest',
      assets
    };
  } catch (e) {
    return { ok: false, local, error: (e && e.message) || String(e), pageUrl: 'https://github.com/' + UPDATE_REPO + '/releases' };
  }
}

module.exports = { settings, applyNetwork, smartFetch, githubQuota, testNetwork, checkUpdate, UPDATE_REPO };
