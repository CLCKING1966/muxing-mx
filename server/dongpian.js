'use strict';
/**
 * 懂片帝（dongpian.ai）接口客户端：AI 智能找片 + 分类筛选 + 详情/剧集/播放解析
 * 签名协议移植自 MyDouyin（懂片帝）内置插件 plugin.ts
 */
const crypto = require('crypto');

// 同 API 家族多站点：dongpian16 / dongpian6 / kanju.ai 共用签名协议
const BASE_HOSTS = {
  'dongpian16': 'https://dongpian16.com',
  'dongpian6': 'https://dongpian6.com',
  'kanju': 'https://kanju.ai',
  'kanju3': 'https://kanju3.com'
};
let BASE = BASE_HOSTS.dongpian16;
// 每个站点独立的密钥 / 会话缓存（同协议但密钥不同，混用会 401）
const perSite = new Map();
let currentKey = 'dongpian16';
function siteState() {
  if (!perSite.has(currentKey)) perSite.set(currentKey, { secret: DEFAULT_SECRET, cookie: '', guestId: '', cookieAt: 0, secretTriedAt: 0 });
  return perSite.get(currentKey);
}
function setBase(host) {
  const key = String(host || '').replace(/^https?:\/\//, '').replace(/^www\./, '').split('/')[0].replace(/\.com$|\.ai$/, '');
  currentKey = BASE_HOSTS[key] ? key : 'dongpian16';
  BASE = BASE_HOSTS[key] || (/^https?:\/\//.test(String(host)) ? String(host).replace(/\/$/, '') : BASE_HOSTS.dongpian16);
  return BASE;
}
// 串行锁：BASE 是模块状态，并发切换会串站；用队列保证同一时刻只有一个站点请求在执行
let _chain = Promise.resolve();
function withBase(host, fn) {
  const run = async () => { setBase(host); try { return await fn(); } finally { setBase('dongpian16'); } };
  const out = _chain.then(run, run);
  _chain = out.catch(() => {});
  return out;
}
// 开源：不硬编码站点签名密钥；优先读环境变量，否则留空由 refreshSecret() 从公开源动态获取
const DEFAULT_SECRET = process.env.DP_SECRET || '';
const UA = 'Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const AI_MODEL = 'yingji/movie-agent';

const state = null; // 兼容旧引用（已改为按站点缓存，见 siteState()）

function signedHeaders(method, url, hasBody) {
  const S = siteState();
  const u = new URL(url);
  const ts = String(Date.now());
  const nonce = crypto.randomBytes(16).toString('hex');
  const canonical = `${method.toUpperCase()}\n${u.pathname}${u.search}\n${ts}\n${nonce}`;
  const sig = crypto.createHmac('sha256', S.secret).update(canonical).digest('hex');
  const h = {
    'User-Agent': UA, 'Accept': 'application/json',
    'X-AI-Movie-Site-Host': 'www.' + new URL(BASE).hostname.replace(/^www\./, ''),
    'x-ai-movie-timestamp': ts, 'x-ai-movie-nonce': nonce, 'x-ai-movie-signature': sig,
    'x-ai-movie-client-name': 'movie-search-frontend', 'x-ai-movie-client-version': '1.0.0',
    'x-ai-movie-protocol-version': '2026-07-05.library-v2.playback-v1'
  };
  if (hasBody) h['Content-Type'] = 'application/json';
  if (S.cookie) h['Cookie'] = S.cookie;
  return h;
}

async function rawFetch(method, path, body, extra, timeoutMs = 20000) {
  const S = siteState();
  const url = BASE + path;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const r = await fetch(url, {
        method, headers: { ...signedHeaders(method, url, body !== undefined), ...(extra || {}) },
        body: body !== undefined ? JSON.stringify(body) : undefined,
        redirect: 'follow', signal: AbortSignal.timeout(timeoutMs)
      });
      const sc = r.headers.get('set-cookie') || '';
      const m = sc.match(/ai_movie_session=([^;]+)/);
      if (m) { S.cookie = 'ai_movie_session=' + m[1]; S.cookieAt = Date.now(); }
      return r;
    } catch (e) {
      if (attempt === 1) throw e;
      await new Promise(r => setTimeout(r, 500));
    }
  }
}

function parseErr(status, text) {
  try { const j = JSON.parse(text); return new Error(`懂片帝 HTTP ${status}: ${(j.error && (j.error.message || j.error.code)) || j.message || ''}`.trim()); }
  catch { return new Error('懂片帝 HTTP ' + status); }
}

async function ensureSession() {
  const S = siteState();
  if (S.cookie && Date.now() - S.cookieAt < 30 * 60 * 1000) return;
  if (!S.guestId) S.guestId = 'web_' + crypto.randomBytes(8).toString('hex');
  const r = await rawFetch('POST', '/v1/users/anonymous', { anonymous_id: S.guestId });
  const text = await r.text();
  if (r.status >= 400) throw parseErr(r.status, text);
  if (!S.cookie) {
    try { const j = JSON.parse(text); if (j.session_token) { S.cookie = 'ai_movie_session=' + j.session_token; S.cookieAt = Date.now(); } } catch {}
  }
}

async function signedJson(method, path, body) {
  const r = await rawFetch(method, path, body, null, 25000);
  const text = await r.text();
  if (r.status === 401 && /signature/i.test(text)) { // 密钥轮换：重新从首页 bundle 提取
    try { await refreshSecret(); } catch {}
    const r2 = await rawFetch(method, path, body, null, 25000);
    const t2 = await r2.text();
    if (r2.status >= 400) throw parseErr(r2.status, t2);
    return JSON.parse(t2 || '{}');
  }
  if (r.status >= 400) throw parseErr(r.status, text);
  try { return JSON.parse(text || '{}'); } catch { throw new Error('懂片帝返回非 JSON'); }
}

async function refreshSecret() {
  const S = siteState();
  if (Date.now() - S.secretTriedAt < 60 * 60 * 1000) return;
  S.secretTriedAt = Date.now();
  const root = await rawFetch('GET', '/');
  const html = await root.text();
  const scripts = [...html.matchAll(/src="([^"]+\.js[^"]*)"/g)].map(m => m[1]);
  // 密钥在 movie-card-runtime-*.js chunk 里，不在 main；先扫首页脚本，再深挖它引用的 runtime chunk
  const candidates = [...scripts];
  for (const s of scripts.slice(0, 3)) {
    try {
      const u = s.startsWith('http') ? s : BASE + s;
      const rr = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      const js = await rr.text();
      for (const ck of js.matchAll(/["']([^"']*movie-card-runtime-[^"']+\.js)["']/g)) {
        const cu = new URL(ck[1], u).toString();
        if (!candidates.includes(cu)) candidates.push(cu);
      }
    } catch {}
  }
  for (const s of candidates.slice(0, 12)) {
    try {
      const u = s.startsWith('http') ? s : BASE + s;
      const rr = await fetch(u, { headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(20000) });
      const js = await rr.text();
      const ct = rr.headers.get('content-type') || '';
      if (!/javascript|text\/plain/i.test(ct) && !js.trim().startsWith('/')) continue;  // 跳过 SPA fallback 的 HTML
      const m = js.match(/["'][a-f0-9]{64}["']/) || js.match(/[a-f0-9]{64}/);
      if (m && js.includes('x-ai-movie-signature')) { S.secret = m[0].replace(/["']/g, ''); return; }
    } catch {}
  }
}

function normCard(w) {
  if (!w || typeof w !== 'object') return null;
  const id = String(w.id || w.variant_id || '').trim();
  const title = String(w.title || w.name || '').trim();
  if (!id && !title) return null;
  const heat = Number(w.heat_score || w.heat_value || w.heat || 0) || 0;
  const score = String(w.score || w.douban_score || w.rating || '').trim();
  const genres = Array.isArray(w.genres) ? w.genres.filter(Boolean) : [];
  return {
    id: id || title,
    title,
    content_kind: String(w.content_kind || w.kind || ''),
    year: String(w.year || ''),
    area: String(w.area || ''),
    genres,
    poster_url: String(w.poster_url || w.cover || w.pic || ''),
    remarks: String(w.remarks || w.episode_progress_text || ''),
    description: String(w.description || w.summary || ''),
    heat, score,
    actors: Array.isArray(w.actors) ? w.actors.slice(0, 6) : [],
    directors: Array.isArray(w.directors) ? w.directors.slice(0, 3) : []
  };
}

// ---- 对外：分类浏览（筛选） ----
const FILTER_ALIASES = {
  kind: { '电影': 'movie', '剧集': 'series', '电视剧': 'series', '动漫': 'anime', '综艺': 'variety', '短剧': 'short_drama', '纪录片': 'documentary' },
  sort: { '最热': 'trending', '最新': 'latest', '高分': 'rating', 'trending': 'trending', 'latest': 'latest', 'rating': 'rating' },
  area: { '内地': '中国大陆', '大陆': '中国大陆', '中国香港': '中国香港', '香港': '中国香港', '中国台湾': '中国台湾', '台湾': '中国台湾', '美国': '美国', '日本': '日本', '韩国': '韩国', '英国': '英国', '泰国': '泰国' },
  year: { '更早': 'before_2000', '2020-2016': '2020-2016', '2015-2011': '2015-2011', '2010-2000': '2010-2000', '即将上线': 'upcoming' }
};

function mapFilter(kindKey, val) {
  if (!val || val === '全部') return '';
  return (FILTER_ALIASES[kindKey] && FILTER_ALIASES[kindKey][val]) || val;
}

async function browse(opts = {}) {
  const params = new URLSearchParams();
  params.set('page', String(Math.max(1, Number(opts.page) || 1)));
  params.set('limit', String(Math.min(40, Number(opts.limit) || 24)));
  const kind = mapFilter('kind', opts.kind); if (kind) params.set('kind', kind);
  const genre = opts.genre && opts.genre !== '全部' ? opts.genre : ''; if (genre) params.set('genre', genre);
  const area = mapFilter('area', opts.area); if (area) params.set('area', area);
  const year = mapFilter('year', opts.year); if (year) params.set('year', year);
  const sort = mapFilter('sort', opts.sort || 'trending'); if (sort) { params.set('sort', sort); if (sort === 'trending') params.set('window', 'week'); }
  if (opts.query) { params.set('q', opts.query); params.set('query_mode', 'fast_v3'); params.set('search_fields', 'all'); }
  const raw = await signedJson('GET', '/v1/browse/catalog?' + params.toString());
  const cards = (raw.cards || []).map(normCard).filter(Boolean);
  return { cards, page: (raw.pagination && raw.pagination.page) || Number(opts.page) || 1, hasMore: !!(raw.pagination && raw.pagination.has_more) || !!raw.has_more };
}

async function home() {
  const raw = await signedJson('GET', '/v1/feed/home?scope=public&mode=preview&sections=6&cards=12');
  const sections = (raw.sections || []).map(sec => ({ id: sec.id || '', title: sec.title || '', subtitle: sec.subtitle || '', cards: (sec.cards || []).map(normCard).filter(Boolean) }));
  return { sections };
}

async function detail(id) {
  const env = await signedJson('GET', `/v1/catalog/${encodeURIComponent(id)}/detail`);
  const card = normCard(env.card && (env.card.id || env.card.variant_id || env.card.title) ? env.card : env) || { id, title: '' };
  if (!card.id) card.id = id;
  card.description = String(env.description || card.description || '');
  const variants = (Array.isArray(env.variants) && env.variants.length ? env.variants : (Array.isArray(env.seasons) ? env.seasons : []))
    .map(v => ({ id: String(v.variant_id || v.id || ''), title: String(v.title || v.season || v.season_label || ''), remarks: String(v.remarks || '') })).filter(v => v.id);
  return { card, description: card.description, variants, totalEpisodeCount: Number(env.total_episode_count || env.episode_count || 0) || 0, currentEpisodeCount: Number(env.current_episode_count || env.available_episode_count || 0) || 0 };
}

async function episodes(variantId, offset = 0, limit = 48) {
  const raw = await signedJson('GET', `/v1/catalog/${encodeURIComponent(variantId)}/episodes?limit=${limit}&offset=${offset}&fallback=default`);
  const eps = (raw.episodes || []).map(e => ({
    id: String(e.id || e.token || ''), number: Number(e.number || 0) || 0,
    title: String(e.title || e.track || ''), token: String(e.token || ''),
    playback_count: Number(e.playback_count || 0) || 0
  })).filter(e => e.token || e.id);
  const pg = raw.episode_pagination || {};
  return { episodes: eps, hasMore: !!pg.has_more, total: Number(pg.total_count || raw.available_episode_count || eps.length) || eps.length };
}

async function allEpisodes(variantId) {
  const out = []; let offset = 0, guard = 0;
  while (guard++ < 12) {
    const pg = await episodes(variantId, offset, 48);
    for (const e of pg.episodes) if (!out.some(x => x.token === e.token && x.id === e.id)) out.push(e);
    if (!pg.hasMore || !pg.episodes.length) break;
    offset += pg.episodes.length;
  }
  return out;
}

function scoreLine(l) {
  const s = String(l.quality || l.label || l.name || l.url_kind || '').toLowerCase();
  let n = 0; if (/4k|2160/.test(s)) n += 100; if (/2k|1440/.test(s)) n += 60; if (/1080|蓝光|超清/.test(s)) n += 40; if (/720|高清/.test(s)) n += 10;
  if (l.url) n += 5; return n;
}
function pickLine(lines) { return [...(lines || [])].sort((a, b) => scoreLine(b) - scoreLine(a))[0]; }

// 线路可达性探测：HEAD 失败则 GET Range 0-1023，2.5s 超时
async function probeUrl(url) {
  try {
    let r = await fetch(url, { method: 'HEAD', headers: { 'User-Agent': UA }, signal: AbortSignal.timeout(2500) });
    if (r.ok) return true;
    r = await fetch(url, { headers: { 'User-Agent': UA, Range: 'bytes=0-1023' }, signal: AbortSignal.timeout(2500) });
    return r.ok || r.status === 206;
  } catch { return false; }
}

async function resolveEpisode(token) {
  const raw = await signedJson('GET', `/v1/playback/resolve/${encodeURIComponent(token)}?view=compact`);
  const lines = Array.isArray(raw.line_options) ? raw.line_options : (Array.isArray(raw.lines) ? raw.lines : []);
  const normalized = lines.map(l => ({ url: String(l.url || l.stream_url || ''), ticket: String(l.ticket || l.resolve_ticket || ''), label: String(l.label || l.name || l.quality || l.url_kind || ''), quality: String(l.quality || ''), url_kind: String(l.url_kind || ''), provider_id: String(l.provider_id || '') }));
  // A3：多条直链先探测可达性（最多4条，2.5s 超时），跳过失效线路；可在插件库关闭
  const directs = normalized.filter(l => /^https?:\/\//i.test(l.url)).sort((a, b) => scoreLine(b) - scoreLine(a)).slice(0, 4);
  let probeEnabled = true;
  try { probeEnabled = require('./market').pluginOn('line-probe', true); } catch {}
  if (probeEnabled) {
    for (const l of directs) {
      if (await probeUrl(l.url)) return { url: l.url, kind: l.url_kind || (/\.m3u8/i.test(l.url) ? 'm3u8' : 'mp4'), label: l.label };
    }
  }
  const direct = directs[0];
  if (direct) return { url: direct.url, kind: direct.url_kind || (/\.m3u8/i.test(direct.url) ? 'm3u8' : 'mp4'), label: direct.label };
  const withTicket = normalized.find(l => l.ticket);
  if (withTicket) {
    let ticket = String(withTicket.ticket).replace('resolve://', '');
    const r = await rawFetch('POST', '/v1/playback/resolve-line?view=compact', { ticket });
    const text = await r.text();
    if (r.status >= 400) throw parseErr(r.status, text);
    const j = JSON.parse(text || '{}');
    const line = j.line || j;
    const url = String(line.url || line.stream_url || '');
    if (/^https?:\/\//i.test(url)) return { url, kind: line.url_kind || (/\.m3u8/i.test(url) ? 'm3u8' : 'mp4'), label: String(line.label || line.name || '') };
  }
  throw new Error('懂片帝暂未解析出可用播放地址');
}

// ---- AI 智能找片 ----
function wireTextFromEvent(ev, dataStr) {
  let j; try { j = JSON.parse(dataStr); } catch { return ''; }
  const t = String(j.type || '');
  if (t.endsWith('output_text.delta') || t === 'response.text.delta') return String(j.delta || '');
  if (typeof j.delta === 'string' && /text/.test(t)) return j.delta;
  return '';
}

function collectCards(obj, out, depth = 0) {
  if (!obj || depth > 5) return;
  if (Array.isArray(obj)) { for (const x of obj) collectCards(x, out, depth + 1); return; }
  if (typeof obj !== 'object') return;
  if ((obj.id || obj.variant_id) && (obj.title || obj.name) && (obj.poster_url || obj.cover || obj.content_kind || obj.year)) {
    const c = normCard(obj); if (c && c.id) out.push(c);
  }
  if (Array.isArray(obj.cards)) for (const c of obj.cards) { const n = normCard(c); if (n) out.push(n); }
  for (const k of ['response', 'output', 'item', 'data', 'result', 'results', 'payload', 'target']) {
    if (obj[k] && typeof obj[k] === 'object') collectCards(obj[k], out, depth + 1);
  }
}

async function aiSearch(prompt) {
  const clean = String(prompt || '').trim();
  if (!clean) throw new Error('请输入想找的内容');
  await ensureSession().catch(() => {});
  const body = { model: AI_MODEL, input: clean, stream: true, metadata: { search_mode: 'thinking' } };
  const r = await rawFetch('POST', '/v1/responses', body, { Accept: 'text/event-stream' }, 60000);
  if (r.status >= 400) throw parseErr(r.status, await r.text());
  const ct = (r.headers.get('content-type') || '').toLowerCase();
  let answer = '', cards = [];
  if (ct.includes('application/json')) {
    const j = await r.json();
    collectCards(j, cards);
    try {
      const out = j.output || [];
      for (const o of out) { if (o.content) for (const c of o.content) if (c.text) answer += c.text; if (typeof o.text === 'string') answer += o.text; }
      if (!answer && typeof j.output_text === 'string') answer = j.output_text;
    } catch {}
  } else {
    const reader = r.body.getReader(); const dec = new TextDecoder(); let buf = '';
    const pushCards = () => { const uniq = new Map(); for (const c of cards) uniq.set(c.id, c); cards = [...uniq.values()].slice(0, 30); };
    while (true) {
      const { done, value } = await reader.read(); if (done) break;
      buf += dec.decode(value, { stream: true });
      let idx;
      while ((idx = buf.indexOf('\n\n')) >= 0) {
        const frame = buf.slice(0, idx); buf = buf.slice(idx + 2);
        const ev = (frame.match(/^event: (.+)$/m) || [])[1] || '';
        const dataLines = [...frame.matchAll(/^data: (.*)$/gm)].map(m => m[1]);
        if (!dataLines.length) continue;
        const dataStr = dataLines.join('\n');
        let j; try { j = JSON.parse(dataStr); } catch { continue; }
        const d = wireTextFromEvent(ev, dataStr);
        if (d) answer += d;
        if (j.type === 'response.completed' || j.response) {
          collectCards(j, cards);
          try {
            const out = (j.response && j.response.output) || j.output || [];
            for (const o of out) if (Array.isArray(o.content)) for (const c of o.content) if (c.text && !answer) answer += c.text;
          } catch {}
        }
        if (j.cards) collectCards(j, cards);
        if (j.item) collectCards(j, cards);
      }
    }
    const uniq = new Map(); for (const c of cards) uniq.set(c.id, c); cards = [...uniq.values()].slice(0, 30);
  }
  if (!cards.length) cards = [];
  return { answer: answer.trim(), cards };
}

module.exports = { browse, home, detail, episodes, allEpisodes, resolveEpisode, aiSearch, withBase, setBase, BASE, BASE_HOSTS };
