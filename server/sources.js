'use strict';
const fs = require('fs');
const path = require('path');
const store = require('./store');
const perf = require('./perf');

const searchCache = new Map();
const UA_FALLBACK = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

function buildCmsUrl(api, params) {
  let u;
  try { u = new URL(api); } catch { throw new Error('源地址不是合法 URL'); }
  for (const [k, v] of Object.entries(params)) {
    if (v === undefined || v === null || v === '') continue;
    u.searchParams.set(k, String(v));
  }
  return u.toString();
}

function headersFor(source) {
  const h = {
    'User-Agent': (store.loadSettings() || {}).defaultUA || UA_FALLBACK,
    'Accept': 'application/json, text/plain, */*',
    'Accept-Language': 'zh-CN,zh;q=0.9'
  };
  if (source && source.headers && typeof source.headers === 'object') {
    for (const [k, v] of Object.entries(source.headers)) if (v) h[k] = String(v);
  }
  return h;
}

async function fetchWithTimeout(url, opts = {}, ms = 8000) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), ms);
  try {
    return await fetch(url, { ...opts, signal: ctrl.signal, redirect: 'follow' });
  } finally {
    clearTimeout(timer);
  }
}

async function fetchJSON(url, source, ms) {
  const res = await fetch(url, { headers: headersFor(source), redirect: 'follow', signal: AbortSignal.timeout(Number(ms) || 8000) });
  if (!res.ok) throw new Error(`HTTP ${res.status}`);
  const text = await res.text();
  try {
    return JSON.parse(text);
  } catch {
    // 有些接口返回 JSONP 或带 BOM
    const cleaned = text.replace(/^\uFEFF/, '').trim();
    const m = cleaned.match(/^[\w$]+\(([\s\S]*)\)\s*;?$/);
    if (m) return JSON.parse(m[1]);
    throw new Error('返回内容不是 JSON');
  }
}

function pickList(data) {
  if (Array.isArray(data)) return data;
  if (!data || typeof data !== 'object') return [];
  if (Array.isArray(data.list)) return data.list;
  if (data.data && Array.isArray(data.data.list)) return data.data.list;
  if (data.data && Array.isArray(data.data)) return data.data;
  if (data.result && Array.isArray(data.result.list)) return data.result.list;
  if (Array.isArray(data.videos)) return data.videos;
  return [];
}

function absPic(p) {
  if (!p) return '';
  p = String(p).trim();
  if (p.startsWith('//')) return 'https:' + p;
  return p;
}

function normalizeItem(item, source) {
  const id = item.vod_id ?? item.id ?? item.vid ?? '';
  return {
    id: String(id),
    vodId: String(id),
    name: String(item.vod_name ?? item.name ?? item.title ?? '').trim(),
    pic: absPic(item.vod_pic ?? item.pic ?? item.cover ?? ''),
    remarks: String(item.vod_remarks ?? item.remarks ?? item.note ?? '').trim(),
    year: String(item.vod_year ?? item.year ?? '').trim(),
    area: String(item.vod_area ?? item.area ?? '').trim(),
    type: String(item.type_name ?? item.vod_class ?? item.type ?? '').trim(),
    actor: String(item.vod_actor ?? item.actor ?? '').trim(),
    director: String(item.vod_director ?? item.director ?? '').trim(),
    lang: String(item.vod_lang ?? '').trim(),
    score: String(item.vod_score ?? item.score ?? '').trim(),
    hits: Number(item.vod_hits ?? item.vod_hits_day ?? item.hits ?? 0) || 0,
    desc: String(item.vod_blurb ?? item.vod_content ?? item.desc ?? item.description ?? '').replace(/<[^>]+>/g, '').trim(),
    updatedAt: String(item.vod_time ?? item.last ?? '').trim(),
    sourceId: source.id,
    sourceName: source.name
  };
}

function parsePlayGroups(item) {
  const raw = String(item.vod_play_url || item.play_url || '');
  const froms = String(item.vod_play_from || '').split('$$$');
  const groups = [];
  if (!raw) return groups;
  raw.split('$$$').forEach((block, gi) => {
    const episodes = block.split('#').map((seg, i) => {
      seg = seg.trim();
      if (!seg) return null;
      const idx = seg.indexOf('$');
      let name, url;
      if (idx === -1) { name = `第${i + 1}集`; url = seg; }
      else { name = seg.slice(0, idx).trim() || `第${i + 1}集`; url = seg.slice(idx + 1).trim(); }
      if (!url) return null;
      const playable = /^https?:\/\//i.test(url);
      return { name, url, playable };
    }).filter(Boolean);
    if (!episodes.length) return;
    groups.push({
      from: (froms[gi] || `线路${gi + 1}`).replace(/^\s+|\s+$/g, ''),
      episodes
    });
  });
  return groups;
}

async function searchSource(source, wd, page = 1) {
  if (source.type === 'dongpian') {
    const dp = require('./dongpian');
    // 懂片帝的关键词入口是 AI 找片（browse 的 q 只做分类过滤，结果不相关）
    // 按源配置的 api 域名切站（dongpian16 / dongpian6 / kanju.ai 同协议）
    const r = await dp.withBase(source.api, () => dp.aiSearch(wd));
    return (r.cards || []).map(c => ({
      id: String(c.id), vodId: String(c.id), name: c.title || '', pic: c.poster_url || '',
      remarks: c.remarks || '', year: c.year || '', area: c.area || '',
      type: (c.genres && c.genres[0]) || '', actor: (c.actors || []).join(' / '),
      director: (c.directors || []).join(' / '), lang: '', score: c.score || '',
      desc: c.description || '', updatedAt: '',
      sourceId: source.id, sourceName: source.name
    })).filter(x => x.name);
  }
  if (source.type === 'cupfox') {
    const cf = require('./cupfox');
    const hits = await cf.search(wd);
    return hits.map(h => ({
      id: String(h.id), vodId: String(h.id), name: h.name, pic: h.pic || '',
      remarks: h.score ? `评分 ${h.score}` : '', year: '', area: '', type: '影视',
      actor: '', director: '', lang: '', score: h.score || '', desc: '', updatedAt: '',
      sourceId: source.id, sourceName: source.name
    }));
  }
  if (source.type === 'kazumi') {
    const kz = require('./kazumi');
    const hits = await kz.search(source.rule, wd);
    return hits.map(h => ({
      id: String(h.id || h.url),
      vodId: String(h.id || h.url),
      name: h.name,
      pic: h.pic || '',
      remarks: '', year: '', area: '', type: source.rule && source.rule.type === 'anime' ? '番剧' : '',
      actor: '', director: '', lang: '', score: '', desc: '', updatedAt: '',
      sourceId: source.id, sourceName: source.name
    }));
  }
  let url;
  if (source.type === 'cms' || !source.type) {
    url = buildCmsUrl(source.api, { ac: 'videolist', wd, pg: page });
  } else if (source.type === 'json') {
    // 通用 JSON 接口：{api}?wd=xxx&pg=n 或 api 内含 {wd}
    url = source.api.includes('{wd}')
      ? source.api.replace('{wd}', encodeURIComponent(wd)).replace('{pg}', String(page))
      : buildCmsUrl(source.api, { wd, pg: page, q: wd, keyword: wd });
  } else {
    throw new Error('不支持的源类型: ' + source.type);
  }
  const data = await fetchJSON(url, source);
  const list = pickList(data).map(it => normalizeItem(it, source)).filter(it => it.name);
  return list;
}

async function getDetail(source, vodId) {
  if (source.type === 'dongpian') {
    const dp = require('./dongpian');
    return await dp.withBase(source.api, async () => {
    const d = await dp.detail(String(vodId));
    const groups = [];
    const variants = d.variants && d.variants.length ? d.variants : [{ id: String(vodId), title: '正片' }];
    for (const v of variants) {
      let eps = [];
      try { eps = await dp.allEpisodes(v.id); } catch {}
      if (!eps.length) continue;
      groups.push({
        from: v.title || '默认线路',
        episodes: eps.map(e => ({
          name: e.title || (e.number ? `第${e.number}集` : '正片'),
          url: 'dp:' + (e.token || e.id),
          playable: true, needResolve: false, ref: ''
        }))
      });
    }
    return {
      id: String(vodId), vodId: String(vodId),
      name: d.card && d.card.title ? d.card.title : String(vodId),
      pic: (d.card && d.card.poster_url) || '',
      remarks: (d.card && d.card.remarks) || '',
      year: (d.card && d.card.year) || '', area: (d.card && d.card.area) || '',
      type: ((d.card && d.card.genres && d.card.genres[0]) || '影视'),
      actor: ((d.card && d.card.actors) || []).join(' / '),
      director: ((d.card && d.card.directors) || []).join(' / '),
      lang: '', score: (d.card && d.card.score) || '',
      desc: d.description || '', updatedAt: '',
      sourceId: source.id, sourceName: source.name, groups
    };
    });
  }
  if (source.type === 'cupfox') {
    const cf = require('./cupfox');
    const d = await cf.getDetail(vodId);
    const groups = (d.groups || []).map(g => ({
      from: g.from,
      episodes: g.episodes.map(ep => ({
        name: ep.name, url: ep.url, playable: /^https?:\/\//i.test(ep.url),
        needResolve: false, ref: ep.ref || ''
      }))
    }));
    return {
      id: d.id, vodId: d.id, name: d.name, pic: d.pic || '',
      remarks: '', year: d.year || '', area: d.area || '', type: d.type || '影视',
      actor: d.actor || '', director: d.director || '', lang: '', score: d.score || '',
      desc: d.desc || '', updatedAt: '', sourceId: source.id, sourceName: source.name, groups
    };
  }
  if (source.type === 'kazumi') {
    const kz = require('./kazumi');
    const d = await kz.getDetail(source.rule, vodId);
    const groups = (d.groups || []).map(g => ({
      from: g.from,
      episodes: g.episodes.map(ep => ({
        name: ep.name,
        url: ep.url,
        playable: /^https?:\/\//i.test(ep.url),
        needResolve: /^https?:\/\//i.test(ep.url) && !isMediaUrl(ep.url),
        ref: ep.ref || ''
      }))
    }));
    return {
      id: String(vodId), vodId: String(vodId),
      name: d.title || String(vodId),
      pic: d.pic || '',
      remarks: '', year: '', area: '', type: source.rule && source.rule.type === 'anime' ? '番剧' : '',
      actor: '', director: '', lang: '', score: '', desc: '', updatedAt: '',
      sourceId: source.id, sourceName: source.name,
      groups
    };
  }
  let url;
  if (source.type === 'cms' || !source.type) {
    url = buildCmsUrl(source.api, { ac: 'videolist', ids: vodId });
  } else {
    url = buildCmsUrl(source.api, { ac: 'videolist', ids: vodId });
  }
  const data = await fetchJSON(url, source);
  const list = pickList(data);
  const raw = list.find(x => String(x.vod_id ?? x.id ?? '') === String(vodId)) || list[0];
  if (!raw) throw new Error('源未返回该视频详情');
  const item = normalizeItem(raw, source);
  const groups = parsePlayGroups(raw);
  if (!groups.length && raw.vod_play_url == null && raw.vod_url) {
    // 兜底：单地址
    const u = String(raw.vod_url);
    if (/^https?:\/\//i.test(u)) groups.push({ from: '默认线路', episodes: [{ name: '正片', url: u, playable: true }] });
  }
  return { ...item, groups };
}

/* ---------------- 播放页 → 真实媒体地址 ---------------- */
const MEDIA_EXT_RE = /\.(m3u8|mp4|mkv|webm|flv|m4v)(?=$|[?#&])/i;

function isMediaUrl(u) {
  try {
    const x = new URL(u);
    return MEDIA_EXT_RE.test(x.pathname) || MEDIA_EXT_RE.test(x.pathname + x.search);
  } catch {
    return MEDIA_EXT_RE.test(String(u));
  }
}

function extractMediaFromHtml(html, pageUrl) {
  const found = [];
  const seen = new Set();
  const add = (raw) => {
    if (!raw) return;
    let u = String(raw).trim().replace(/&amp;/g, '&').replace(/\\\//g, '/');
    if (u.startsWith('//')) u = 'https:' + u;
    try { u = new URL(u, pageUrl).toString(); } catch { return; }
    if (!/^https?:\/\//i.test(u)) return;
    if (!MEDIA_EXT_RE.test(u)) return;
    if (seen.has(u)) return;
    seen.add(u);
    found.push(u);
  };
  const text = String(html || '').replace(/\\u002F/gi, '/').replace(/\\\//g, '/');
  // 1) 绝对地址（含查询串）
  (text.match(/https?:\/\/[^\s"'<>\\]+?\.(?:m3u8|mp4|mkv|webm|flv|m4v)(?:\?[^\s"'<>\\]*)?/gi) || []).forEach(add);
  // 2) 引号内的相对地址
  (text.match(/["']([^"'\s<>]+?\.(?:m3u8|mp4|mkv|webm|flv|m4v)(?:\?[^"'\s<>]*)?)["']/gi) || []).forEach(s => add(s.slice(1, -1)));
  // m3u8 优先
  found.sort((a, b) => (Number(/\.m3u8/i.test(b)) - Number(/\.m3u8/i.test(a))));
  return found;
}

/**
 * 解析播放页，拿到真实的 m3u8 / mp4 地址（最多跟进 2 层 iframe）
 */
async function resolveStream(url, headers = {}, depth = 0) {
  if (!/^https?:\/\//i.test(url)) return null;
  if (isMediaUrl(url)) return url;
  if (depth > 2) return null;
  const h = { ...headers };
  if (!h['User-Agent'] && !h['user-agent']) h['User-Agent'] = headersFor({})['User-Agent'];
  let res;
  try {
    res = await fetchWithTimeout(url, { headers: h }, 15000);
  } catch { return null; }
  if (!res.ok) return null;
  const ct = (res.headers.get('content-type') || '').toLowerCase();
  if (ct.includes('mpegurl')) return res.url || url;
  const html = await res.text();
  const pageUrl = res.url || url;
  if (html.trimStart().startsWith('#EXTM3U')) return pageUrl;
  const candidates = extractMediaFromHtml(html, pageUrl);
  if (candidates.length) return candidates[0];
  // 跟进 iframe
  const ifr = html.match(/<iframe[^>]+src=["']([^"']+)["']/i);
  if (ifr && !/^about:blank/i.test(ifr[1])) {
    let next;
    try { next = new URL(ifr[1], pageUrl).toString(); } catch { next = ''; }
    if (next) {
      const h2 = { ...h, 'Referer': pageUrl };
      return resolveStream(next, h2, depth + 1);
    }
  }
  return null;
}

/* ---------------- 源健康度（慢源自动降权） ---------------- */
const HEALTH_FILE = path.join(store.DATA_DIR, 'source-health.json');
const HARD_TIMEOUT_MS = perf.searchTimeoutMs;
let sourceHealth = {};
let healthSaveTimer = null;
try { sourceHealth = JSON.parse(fs.readFileSync(HEALTH_FILE, 'utf8')) || {}; } catch { sourceHealth = {}; }
function saveHealth() {
  if (healthSaveTimer) return;
  healthSaveTimer = setTimeout(() => {
    healthSaveTimer = null;
    try { fs.writeFileSync(HEALTH_FILE, JSON.stringify(sourceHealth), 'utf8'); } catch {}
  }, 800);
}
function isUnhealthy(id) {
  const h = sourceHealth[id];
  if (!h) return false;
  if (h.until && h.until > Date.now()) return true;
  return false;
}
function recordHealth(id, ok, ms, weight = 1) {
  const h = sourceHealth[id] || (sourceHealth[id] = { avgMs: 0, fails: 0, until: 0 });
  if (ok) {
    h.avgMs = h.avgMs ? Math.round(h.avgMs * 0.6 + ms * 0.4) : ms;
    h.fails = 0; h.until = 0;
  } else {
    h.fails = (h.fails || 0) + weight;
    if (h.fails >= 3) h.until = Date.now() + 30 * 60 * 1000; // 连续失败 3 次：静默 30 分钟
  }
  saveHealth();
}
function withTimeout(p, ms) {
  let timer;
  const timeout = new Promise((_, rej) => { timer = setTimeout(() => { const err = new Error('超时'); err.timeout = true; rej(err); }, ms); });
  return Promise.race([p, timeout]).finally(() => clearTimeout(timer));
}

// 搜索归一化：去标点/空格，并把「第一季/第1季/第1部」等统一，避免同一部剧拆成多张卡
function normTitle(s) {
  return String(s == null ? '' : s)
    .toLowerCase()
    .replace(/第[一二三四五六七八九十\d]+[季部]/g, '')
    .replace(/[^\p{L}\p{N}]/gu, '');
}
// 解说/预告/花絮/预告片等非正片版本：搜索结果里一律降到后面
const JUNK_VERSION_RE = /解说|预告|花絮|片段|剪辑|混剪|盘点|测评|吐槽|反应|reaction|幕后|花絮|MV|mv|原声|铃声|试看|样片|纯享|独家爆料/gi;

/* ---------------- 结果相关度排序 ---------------- */
const SHORT_DRAMA_TYPE = /短剧|爽剧|微短剧|竖屏/;
const NORMAL_TYPE = /电影|电视剧|国产剧|欧美剧|日剧|韩剧|港剧|台湾剧|日本动漫|国产动漫|欧美动漫|动漫|综艺|纪录片|动画|番剧|少儿|体育/;

const SHORT_TITLE_RE = /(神兽|异兽|哥斯拉|金刚|秘境|三角洲|调解室|本草堂|传说$|奇闻|重生|穿越|开局|系统|签到|满级|无敌|神豪|赘婿|神医|医仙|战神|龙王|镇国|御兽|灵兽|兽世|末世|修仙|宗门|掌门|师尊|师姐|师妹|王爷|王妃|太子|公主|皇后|娘娘|嫡女|庶女|真千金|假千金|闪婚|隐婚|甜宠|虐恋|复仇|逆袭|打脸|下山|归来|退婚|上门女婿|神算|风水|天师|诡异|怪谈|副本|我在.{0,8}(养|当|成|开局))/;
// 按先生要求：不主动过滤成人内容（视而不见），仅保留结构不完整的结果过滤
function isShortDrama(it) {
  const type = String(it.type || '');
  const remarks = String(it.remarks || '');
  const name = String(it.name || '');
  const y = parseInt(it.year, 10) || 0;
  if (SHORT_DRAMA_TYPE.test(type) || /短剧/.test(remarks)) return true;
  // 标题特征：短剧 / AI 动画短剧常见题材词（如「我在秘境养神兽」「超级异兽金刚哥斯拉」「三角洲日常」）
  if (SHORT_TITLE_RE.test(name) && (y >= 2023 || y === 0)) return true;
  if (/三角洲日常/.test(name)) return true;
  // 短剧平台常见题材标签 + 新上线 + 完结状态（这类源不标"短剧"分类）
  if (/现代都市|穿越年代|古装言情|豪门|逆袭|重生|战神|都市脑洞|女频|男频|爽文|甜宠|虐恋|虐渣|悬疑脑洞|总裁|神豪|赘婿|神医|萌宝/.test(type) && /全集|完结/.test(remarks) && y >= 2024) return true;
  if (/^全集完结$/.test(remarks.trim()) && y >= 2025 && !NORMAL_TYPE.test(type)) return true;
  return false;
}

function relevanceScore(it, kw, kwNorm) {
  const nameNorm = normTitle(it.name);
  const len = nameNorm.length;
  const exact = nameNorm === kwNorm;
  const type = String(it.type || '');
  const srcN = it.sources ? it.sources.length : 1;
  let s = 0;
  // 对标腾讯视频：完全同名 + 正片 + 多源 = 首条锁定
  if (exact) s += 3000;
  else if (nameNorm.startsWith(kwNorm)) s += 320 - Math.min(140, (len - kwNorm.length) * 14);
  else if (nameNorm.includes(kwNorm)) s += 90 - Math.min(70, (len - kwNorm.length) * 8);
  s -= Math.min(80, Math.abs(len - kwNorm.length) * 2);
  // 非完全同名：明显降权，避免「狂飙人生 / 狂飙支队」挤在正片后面
  if (!exact) s -= 120;
  // 正片类型加权；解说 / 预告 / 花絮 / 短剧 = 垃圾区
  if (isShortDrama(it) || /解说|预告|花絮|片段|mix|剪辑/i.test(type + it.name)) s -= 1400;
  else if (NORMAL_TYPE.test(type)) s += (exact ? 260 : 90);
  // 多源命中 = 热度代理（片源越多越火），完全同名时权重更大
  s += Math.min(180, srcN * (exact ? 40 : 18));
  const hits = Number(it.hits) || 0;
  if (hits > 0) s += Math.min(200, Math.log10(hits + 1) * 34);
  const sc = parseFloat(it.score);
  if (sc > 0) s += Math.min(80, sc * 8);
  const y = parseInt(it.year, 10) || 0;
  // 完全同名的经典老片（如 2012 狂飙支队非同名）不额外降；新片无信息略降
  if (!exact && y >= 2025 && !it.actor && !(sc > 0)) s -= 60;
  return s;
}

async function aggregateSearch(wd, sourceIds) {
  const cacheKey = wd + '|' + (sourceIds && sourceIds.length ? sourceIds.slice().sort().join(',') : '');
  const cached = searchCache.get(cacheKey);
  if (cached && Date.now() - cached.t < 10 * 60 * 1000) { const r = JSON.parse(JSON.stringify(cached.v)); r.cached = true; return r; }
  const all = store.loadSources().filter(s => s.enabled !== false);
  const explicit = !!(sourceIds && sourceIds.length);
  const targets = explicit
    ? all.filter(s => sourceIds.includes(s.id))
    : all.filter(s => s.type !== 'dongpian');   // 全源搜索跳过 AI 找片源（慢且已有独立入口），避免拖慢全局

  const stats = [];
  const results = await Promise.all(targets.map(async (s) => {
    const t0 = Date.now();
    const explicit = !!(sourceIds && sourceIds.length);
    if (!explicit && isUnhealthy(s.id)) {
      stats.push({ sourceId: s.id, name: s.name, count: 0, ms: 0, error: null, skipped: true });
      return [];
    }
    try {
      // 主源/AI找片源给足时间（AI 搜索本就慢，短超时会全军覆没）；备用源短超时快速淘汰
      const needLong = s.primary || s.type === 'dongpian';
      const budget = needLong ? Math.max(HARD_TIMEOUT_MS, 9000) : HARD_TIMEOUT_MS;
      const items = await withTimeout(searchSource(s, wd, 1), budget);
      const ms = Date.now() - t0;
      recordHealth(s.id, true, ms);
      stats.push({ sourceId: s.id, name: s.name, count: items.length, ms, error: null });
      return items;
    } catch (e) {
      const ms = Date.now() - t0;
      const timedOut = !!(e && e.timeout) || e.name === 'AbortError' || e.name === 'TimeoutError';
      const msg = timedOut ? '超时' : (e.message || '失败');
      recordHealth(s.id, false, ms, timedOut ? 2 : 1);
      stats.push({ sourceId: s.id, name: s.name, count: 0, ms, error: msg });
      return [];
    }
  }));

  // 并入 PanSou 网盘搜索（插件开关 + 自建地址，未配置则跳过，不拖慢主搜索）
  try {
    const pansou = require('./pansou');
    if (pansou.enabled() && pansou.apiBase()) {
      const panHits = await pansou.search(wd, 6500);
      if (panHits.length) results.push(panHits);
    }
  } catch {}

  // 并入加源时发现库：新源里软件原本没有的片，也能被搜到
  let discoveredHits = [];
  try {
    if (!require('./market').pluginOn('auto-discovery', true)) throw new Error('发现库已禁用');
    const kwNormLocal = normTitle(wd);
    const disc = require('./discovery').allItems();
    discoveredHits = disc.filter(x => {
      const n = normTitle(x.name);
      return n && n.includes(kwNormLocal);
    }).map(x => ({ ...x, id: String(x.vodId || x.name), vodId: x.vodId,
      sourceId: x.sourceId, sourceName: x.sourceName || '发现库', _discovered: true }));
    results.push(discoveredHits);
  } catch {}

  // 合并去重：同名（忽略标点/空格/大小写）+ 年份兼容 → 一条结果，sources 记录各源入口
  const groups = new Map();
  const mergedAll = [];
  for (const list of results) {
    for (const it of list) {
      const nk = normTitle(it.name);
      if (!nk) continue;
      let bucket = groups.get(nk);
      if (!bucket) { bucket = []; groups.set(nk, bucket); }
      const y = parseInt(it.year, 10) || 0;
      let target = bucket.find(g => !g._year || !y || Math.abs(g._year - y) <= 1);
      if (!target) {
        target = { ...it, sources: [{ sourceId: it.sourceId, sourceName: it.sourceName, vodId: it.vodId }], _year: y };
        bucket.push(target);
        mergedAll.push(target);
        continue;
      }
      if (!target._year && y) target._year = y;
      if (!target.year && it.year) target.year = it.year;
      for (const f of ['pic', 'remarks', 'area', 'type', 'actor', 'director', 'score', 'updatedAt']) {
        if (!target[f] && it[f]) target[f] = it[f];
      }
      if (it.hits && it.hits > (target.hits || 0)) target.hits = it.hits;
      if (it.desc && (!target.desc || it.desc.length > target.desc.length)) target.desc = it.desc;
      if (!target.sources.some(x => x.sourceId === it.sourceId && x.vodId === it.vodId)) {
        target.sources.push({ sourceId: it.sourceId, sourceName: it.sourceName, vodId: it.vodId });
      }
    }
  }
  for (const o of mergedAll) delete o._year;
  // PandaTv 主源优先：合并条目里 PandaTv 线路排最前，默认播放自动选它，无需手动换源
  const srcMap = new Map(store.loadSources().map(x => [x.id, x]));
  const tierOf = (src) => {
    if (!src) return 0;
    const nm = String(src.name || '');
    if (src.primary || /PandaTv/i.test(nm)) return 3;
    if (src.type === 'cupfox' || /茶杯狐/.test(nm)) return 2;
    if (src.type === 'kazumi' || /kazumi/i.test(nm)) return 1;
    return 0;
  };
  for (const o of mergedAll) {
    o.sources.sort((a, b) => tierOf(srcMap.get(b.sourceId)) - tierOf(srcMap.get(a.sourceId)));
  }
  // 精准排序插件可关：关闭时用原始源顺序，不再锁定首条 / 分区
  let precise = true;
  try { precise = require('./market').pluginOn('fast-precise-search', true); } catch {}
  const kw = String(wd || '').trim();
  const kwNorm = normTitle(kw);
  if (precise) {
    for (const o of mergedAll) o._score = relevanceScore(o, kw, kwNorm);
    mergedAll.sort((a, b) => (b._score - a._score) || ((b.hits || 0) - (a.hits || 0)) || (b.sources.length - a.sources.length));
    for (const o of mergedAll) delete o._score;
  }
  // 短剧 / 解说 / 预告 / 花絮单独分区
  const isJunk = o => isShortDrama(o) || /解说|预告|花絮|片段|剪辑|mix/i.test(String(o.type || '') + String(o.name || ''));
  const items = precise ? mergedAll.filter(o => !isJunk(o)) : mergedAll;
  const shorts = precise ? mergedAll.filter(isJunk).slice(0, 30) : [];
  const out = { items, shorts, stats };
  searchCache.set(cacheKey, { t: Date.now(), v: out });
  if (searchCache.size > 60) searchCache.delete(searchCache.keys().next().value);
  return out;
}

module.exports = {
  buildCmsUrl, headersFor, fetchWithTimeout, fetchJSON,
  normalizeItem, parsePlayGroups,
  searchSource, getDetail, aggregateSearch,
  isMediaUrl, extractMediaFromHtml, resolveStream
};
