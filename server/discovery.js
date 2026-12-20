'use strict';
/**
 * 加源自动补全：新增片源后，后台抓取该源最新列表，把软件里还没有的
 * 电影 / 电视剧 / 短剧纳入「发现库」，搜索时并入，避免新源内容搜不到。
 * 数据存 data/discovered.json（跟随 MX_DATA_DIR），升级不丢。
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const S = require('./sources');

const FILE = path.join(store.DATA_DIR, 'discovered.json');
const MAX_PER_SOURCE = 600;   // 单源最多保留
const MAX_TOTAL = 6000;

function load() {
  try { return JSON.parse(fs.readFileSync(FILE, 'utf8')) || {}; } catch { return {}; }
}
function save(db) {
  try { fs.mkdirSync(store.DATA_DIR, { recursive: true }); fs.writeFileSync(FILE, JSON.stringify(db)); } catch {}
}
function norm(t) {
  return String(t == null ? '' : t).toLowerCase().replace(/第[一二三四五六七八九十\d]+[季部]/g, '').replace(/[^\p{L}\p{N}]/gu, '');
}

// 抓一个源的最新 N 页，返回规范化条目
async function fetchLatest(source, pages = 3) {
  const out = [];
  for (let pg = 1; pg <= pages; pg++) {
    try {
      let url;
      if (source.type === 'dongpian') {
        // 懂片帝：browse 首页 feed
        const dp = require('./dongpian');
        const r = await dp.browse({ page: pg, limit: 30 });
        for (const c of (r.cards || [])) {
          out.push({ name: c.title || '', pic: c.poster_url || '', remarks: c.remarks || '',
            year: c.year || '', area: c.area || '', type: (c.genres && c.genres[0]) || '',
            actor: (c.actors || []).join(' / '), director: (c.directors || []).join(' / '),
            score: c.score || '', desc: c.description || '', vodId: String(c.id || ''),
            sourceId: source.id, sourceName: source.name });
        }
        continue;
      }
      if (source.type === 'cupfox' || source.type === 'kazumi') continue; // 这两类无「最新列表」通用接口
      url = S.buildCmsUrl(source.api, { ac: 'videolist', pg });
      const data = await S.fetchJSON(url, source);
      const list = (data && data.list) || [];
      for (const raw of list) {
        const it = S.normalizeItem(raw, source);
        if (it && it.name) out.push(it);
      }
      if (!list.length) break;
    } catch { break; }
  }
  return out;
}

// 把一个源的发现结果并入总库（按归一化标题去重，保留最早来源 + 合并多源）
function merge(sourceId, items) {
  const db = load();
  const bucket = db[sourceId] || (db[sourceId] = { at: 0, items: [] });
  const seen = new Set(bucket.items.map(x => norm(x.name)));
  let added = 0;
  for (const it of items) {
    const k = norm(it.name);
    if (!k || seen.has(k)) continue;
    seen.add(k); added++;
    bucket.items.push({ name: it.name, pic: it.pic || '', year: it.year || '', type: it.type || '',
      area: it.area || '', actor: it.actor || '', director: it.director || '', score: it.score || '',
      remarks: it.remarks || '', desc: String(it.desc || '').slice(0, 300),
      vodId: String(it.vodId || it.id || ''), sourceId, sourceName: it.sourceName || '', at: Date.now() });
    if (bucket.items.length >= MAX_PER_SOURCE) break;
  }
  bucket.at = Date.now();
  // 全局条数上限：按来源时间从旧到新淘汰
  let total = Object.values(db).reduce((n, b) => n + (b.items ? b.items.length : 0), 0);
  if (total > MAX_TOTAL) {
    const keys = Object.keys(db).sort((a, b) => (db[a].at || 0) - (db[b].at || 0));
    for (const k of keys) {
      if (total <= MAX_TOTAL) break;
      const cut = Math.min(db[k].items.length, total - MAX_TOTAL);
      db[k].items.splice(0, cut); total -= cut;
    }
  }
  save(db);
  return added;
}

// 加源后调用：后台发现，不阻塞
function discoverAsync(source) {
  try { if (!require('./market').pluginOn('auto-discovery', true)) return; } catch {}
  setImmediate(async () => {
    try {
      const items = await fetchLatest(source, 3);
      if (items.length) merge(source.id, items);
    } catch {}
  });
}

// 搜索时取回发现库条目（已按标题去重，供聚合搜索并入）
function allItems() {
  const db = load();
  const out = [];
  for (const b of Object.values(db)) for (const it of (b.items || [])) out.push(it);
  return out;
}
function stats() {
  const db = load();
  return Object.entries(db).map(([id, b]) => ({ sourceId: id, count: (b.items || []).length, at: b.at }));
}
function removeSource(sourceId) { const db = load(); delete db[sourceId]; save(db); }

module.exports = { load, save, fetchLatest, merge, discoverAsync, allItems, stats, removeSource, FILE };
