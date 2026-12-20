'use strict';
/**
 * 排行榜聚合：豆瓣评分榜 / 腾讯视频 / 爱奇艺 / 优酷 热度榜
 * 接口实现参考开源项目 xiaoqin333/media-rank-api，统一输出字段：
 * { rank, title, year, poster, desc, score, popularity, source, sourceName, type, url }
 */
const logger = require('./logger');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
const TTL = 5 * 60 * 1000; // 5 分钟自动刷新（实时更新）
const cache = new Map();

const SOURCES = {
  douban: { name: '豆瓣', desc: '豆瓣评分榜', types: { movie: '电影', tv: '剧集', variety: '综艺', anime: '动漫' } },
  tencent: { name: '腾讯视频', desc: '腾讯视频热度榜', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
  iqiyi: { name: '爱奇艺', desc: '爱奇艺热度榜', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
  youku: { name: '优酷', desc: '优酷热度榜', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
  maoyan: { name: '院线上映', desc: '猫眼实时热映', types: { movie: '正在热映' } }
};

async function fetchText(url, opts = {}, ms = 12000) {
  const res = await fetch(url, {
    ...opts,
    headers: { 'User-Agent': UA, ...(opts.headers || {}) },
    signal: AbortSignal.timeout(ms)
  });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return res.text();
}

function toHttps(u) {
  const s = String(u || '').trim();
  return s.replace(/^http:\/\//i, 'https://');
}

/* ---------------- 豆瓣（最近热门 + 评分） ---------------- */
async function fetchDouban(type, limit) {
  const path = type === 'movie' ? 'movie' : 'tv';
  let extra = '';
  if (type === 'tv') extra = '&category=tv&type=tv';
  else if (type === 'variety') extra = '&category=show&type=show';
  else if (type === 'anime') extra = '&category=tv&type=tv_animation';
  const url = `https://m.douban.com/rexxar/api/v2/subject/recent_hot/${path}?start=0&limit=${limit}${extra}`;
  const data = JSON.parse(await fetchText(url, { headers: { Referer: 'https://m.douban.com/', Accept: 'application/json, text/plain, */*' } }));
  const items = data.items || data.subjects || [];
  return items.slice(0, limit).map((it, i) => {
    const pic = it.pic || {};
    const rating = it.rating || {};
    return {
      rank: i + 1,
      title: String(it.title || '').trim(),
      year: String(it.year || '').trim(),
      poster: toHttps(pic.large || pic.normal || ''),
      desc: String(it.card_subtitle || '').trim(),
      score: (rating.value != null && Number(rating.value) > 0) ? Number(rating.value) : null,
      popularity: rating.count != null ? String(rating.count) : '',
      source: 'douban',
      sourceName: '豆瓣',
      type,
      url: it.id ? `https://movie.douban.com/subject/${it.id}/` : ''
    };
  }).filter(x => x.title);
}

/* ---------------- 爱奇艺（实时热度） ---------------- */
const IQIYI_CHANNELS = { movie: '1', tv: '2', anime: '4', variety: '6' };
async function fetchIqiyi(type, limit) {
  const url = `https://mesh.if.iqiyi.com/portal/pcw/rankList/comSecRankList?v=1&page_st=0&tag=0&category_id=${IQIYI_CHANNELS[type] || '2'}&date=&pg_num=1`;
  const data = JSON.parse(await fetchText(url, { headers: { Referer: 'https://www.iqiyi.com/' } }));
  const groups = (data.data && data.data.items) || [];
  const contents = (groups[0] && groups[0].contents) || [];
  return contents.slice(0, limit).map((it, i) => ({
    rank: Number(it.order) || i + 1,
    title: String(it.title || '').trim(),
    year: String(it.tags || '').trim(),
    poster: toHttps(it.img || it.imageCover || ''),
    desc: String(it.desc || it.promptDesc || '').trim(),
    score: null,
    popularity: String(it.mainIndex || it.recIndex || '').trim(),
    source: 'iqiyi',
    sourceName: '爱奇艺',
    type,
    url: toHttps(it.pageUrl || '')
  })).filter(x => x.title).sort((a, b) => a.rank - b.rank);
}

/* ---------------- 腾讯视频（热度榜） ---------------- */
const TENCENT_CHANNELS = { tv: '100113', movie: '100173', variety: '100109', anime: '100119' };
async function fetchTencent(type, limit) {
  const url = 'https://pbaccess.video.qq.com/trpc.universal_backend_service.page_server_rpc.PageServer/GetPageData?video_appid=1000005&vplatform=2&vversion_name=8.9.10&new_mark_label_enabled=1';
  const body = JSON.stringify({
    page_params: {
      channel_id: TENCENT_CHANNELS[type] || '100113',
      page_type: 'channel_operation',
      page_id: 'channel_list_second_page',
      filter_params: 'sort=75'
    }
  });
  const data = JSON.parse(await fetchText(url, {
    method: 'POST',
    headers: { Referer: 'https://v.qq.com/', 'Content-Type': 'application/json' },
    body
  }, 15000));
  const root = data.data || {};
  let items = [];
  for (const ml of root.module_list_datas || []) {
    for (const md of ml.module_datas || []) {
      const entries = (md.item_data_lists && md.item_data_lists.item_datas) || [];
      const hit = entries.filter(e => String(e.item_type) === '2' && e.item_params);
      if (hit.length) { items = hit; break; }
    }
    if (items.length) break;
  }
  return items.slice(0, limit).map((e, i) => {
    const it = e.item_params || {};
    const cid = it.cid || '';
    return {
      rank: i + 1,
      title: String(it.title || it.series_name || '').trim(),
      year: String(it.year || it.publish_date || '').trim(),
      poster: toHttps(it.new_pic_vt || it.new_pic_hz || ''),
      desc: String(it.sub_title || it.second_title || '').trim(),
      score: null,
      popularity: String(it.third_title || '').trim(),
      source: 'tencent',
      sourceName: '腾讯视频',
      type,
      url: cid ? `https://v.qq.com/x/cover/${cid}.html` : ''
    };
  }).filter(x => x.title);
}

/* ---------------- 优酷（首页热度榜，页面内嵌 JSON 解析） ---------------- */
function youkuTypeMatches(label, type) {
  if (type === 'tv') return label.includes('电视剧');
  if (type === 'movie') return label.includes('电影');
  if (type === 'anime') return label.includes('动漫');
  return label.includes('综艺') || label.includes('相声');
}
function decodeJsonString(v) {
  try { return JSON.parse('"' + v + '"'); } catch { return String(v).replace(/\\u002F/g, '/'); }
}
async function fetchYouku(type, limit) {
  const html = await fetchText('https://www.youku.com/ku/webhome', {
    headers: { Referer: 'https://www.youku.com/', 'Accept-Encoding': 'identity' }
  }, 15000);
  const results = [];
  const seen = new Set();
  const re = /"title":"([^"]*热度榜·TOP(\d+))"/g;
  let m;
  while ((m = re.exec(html)) && results.length < limit) {
    const label = m[1];
    if (!youkuTypeMatches(label, type)) continue;
    const prefix = html.slice(Math.max(0, m.index - 9000), m.index);
    const titles = [...prefix.matchAll(/"title":"([^"]+)"/g)];
    if (!titles.length) continue;
    const title = decodeJsonString(titles[titles.length - 1][1]).trim();
    if (!title || seen.has(title)) continue;
    seen.add(title);
    const posterM = [...prefix.matchAll(/"img":"([^"]+)"/g)];
    const descM = [...prefix.matchAll(/"desc":"([^"]+)"/g)];
    const actionM = [...prefix.matchAll(/"action":\{"type":"JUMP_TO_SHOW","value":"([^"]+)"/g)];
    const sid = actionM.length ? decodeJsonString(actionM[actionM.length - 1][1]) : title;
    const poster = posterM.length ? toHttps(decodeJsonString(posterM[posterM.length - 1][1])) : '';
    const desc = descM.length ? decodeJsonString(descM[descM.length - 1][1]) : label;
    results.push({
      rank: parseInt(m[2], 10) || results.length + 1,
      title,
      year: '',
      poster,
      desc,
      score: null,
      popularity: label,
      source: 'youku',
      sourceName: '优酷',
      type,
      url: sid && sid !== title ? `https://v.youku.com/video?s=${encodeURIComponent(sid)}` : `https://so.youku.com/search_video/q_${encodeURIComponent(title)}`
    });
  }
  return results.sort((a, b) => a.rank - b.rank).slice(0, limit);
}

/* ---------------- 院线上映（猫眼实时热映） ---------------- */
async function fetchMaoyan(type, limit) {
  const url = 'https://api.maoyan.com/mmdb/movie/v2/list/hot.json?ct=beijing&limit=' + Math.max(20, limit);
  const data = JSON.parse(await fetchText(url, {
    headers: {
      'User-Agent': 'Mozilla/5.0 (iPhone; CPU iPhone OS 16_0 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) Version/16.0 Mobile/15E148 Safari/604.1',
      Referer: 'https://m.maoyan.com/'
    }
  }));
  const hot = (data.data && data.data.hot) || [];
  return hot.slice(0, limit).map((it, i) => ({
    rank: i + 1,
    title: String(it.nm || '').trim(),
    year: String(it.pubDate || '').slice(0, 4),
    poster: toHttps(it.img || ''),
    desc: [it.cat, it.dir ? '导演 ' + it.dir : '', it.showInfo || ''].filter(Boolean).join(' · ').slice(0, 120),
    score: Number(it.sc) > 0 ? Number(it.sc) : null,
    popularity: it.wish ? (Number(it.wish) >= 10000 ? (Number(it.wish) / 10000).toFixed(1) + ' 万人想看' : it.wish + ' 人想看') : '',
    source: 'maoyan',
    sourceName: '院线上映',
    type: 'movie',
    url: it.id ? 'https://maoyan.com/films/' + it.id : ''
  })).filter(x => x.title);
}

const FETCHERS = { douban: fetchDouban, iqiyi: fetchIqiyi, tencent: fetchTencent, youku: fetchYouku, maoyan: fetchMaoyan };

async function getRank(source, type = 'tv', limit = 20) {
  source = String(source || 'douban').toLowerCase();
  type = String(type || 'tv').toLowerCase();
  limit = Math.max(5, Math.min(50, Number(limit) || 20));
  const meta = SOURCES[source];
  if (!meta) throw new Error('不支持的榜单来源：' + source);
  if (!meta.types[type]) type = 'tv';
  const key = `${source}|${type}|${limit}`;
  const hit = cache.get(key);
  if (hit && Date.now() - hit.t < TTL) return { ...hit.v, cached: true };
  try {
    const list = await FETCHERS[source](type, limit);
    const out = { source, sourceName: meta.name, type, list };
    cache.set(key, { t: Date.now(), v: out });
    if (cache.size > 40) cache.delete(cache.keys().next().value);
    return out;
  } catch (e) {
    logger.warn('rank', `榜单抓取失败 [${source}/${type}]：${(e && e.message) || e}`);
    throw e;
  }
}

module.exports = { SOURCES, getRank };
