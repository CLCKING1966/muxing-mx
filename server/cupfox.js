'use strict';
/**
 * 茶杯狐（cupfox.in）适配器：备用综合影视源（电影 / 剧集 / 动漫 / 综艺）
 *  - 搜索：GET /search?q= → SSR HTML
 *  - 详情：GET /vod-detail/<id>.html → 剧集/版本按钮(.play-btn[ep_slug])
 *  - 线路：GET /tea/<id>[-<slug>] → JSON video_plays[]（m3u8 直链）
 */
const { JSDOM } = require('jsdom');

const BASE = 'https://www.cupfox.in';
const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

async function fetchText(url, extra = {}) {
  const ctrl = new AbortController();
  const timer = setTimeout(() => ctrl.abort(), 15000);
  try {
    const res = await fetch(url, {
      headers: {
        'User-Agent': UA,
        'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
        'Accept-Language': 'zh-CN,zh;q=0.9',
        'Referer': BASE + '/',
        ...extra.headers
      },
      redirect: 'follow',
      signal: ctrl.signal
    });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    return await res.text();
  } finally { clearTimeout(timer); }
}

function parseDoc(html) {
  const dom = new JSDOM(String(html || ''));
  const doc = dom.window.document;
  return doc;
}

function clean(s) { return String(s || '').replace(/\s+/g, ' ').trim(); }

/* ---------------- 搜索 ---------------- */
async function search(keyword) {
  const url = `${BASE}/search?q=${encodeURIComponent(keyword)}`;
  const html = await fetchText(url);
  const doc = parseDoc(html);
  const seen = new Set();
  const items = [];
  for (const el of doc.querySelectorAll('.movie-list-item')) {
    const a = el.querySelector('a[href*="/vod-detail/"]');
    if (!a) continue;
    const m = a.getAttribute('href').match(/\/vod-detail\/(\d+)\.html/);
    if (!m) continue;
    const id = m[1];
    if (seen.has(id)) continue;
    const name = clean(el.querySelector('.movie-title')?.textContent);
    if (!name) continue;
    seen.add(id);
    const img = el.querySelector('img.movie-post');
    let pic = img ? (img.getAttribute('data-src') || img.getAttribute('src') || '') : '';
    if (pic && pic.startsWith('/')) pic = BASE + pic;
    const score = clean(el.querySelector('.movie-rating')?.textContent);
    items.push({ id, name, pic: /^https?:\/\//.test(pic) ? pic : '', score });
  }
  return items;
}

/* ---------------- 详情 ---------------- */
function extractMeta(text) {
  const pick = (re) => { const m = text.match(re); return m ? clean(m[1]) : ''; };
  return {
    score: pick(/评分[:：]\s*([\d.]+)/),
    actor: pick(/主演[:：]\s*([\s\S]*?)\s*导演[:：]/),
    director: pick(/导演[:：]\s*([\s\S]*?)\s*评分[:：]/),
    alias: pick(/别名[:：]\s*([\s\S]*?)\s*原名[:：]/),
    year: pick(/首播[:：]\s*(\d{4})/),
    desc: pick(/简介[:：]\s*([\s\S]*?)\s*相关推荐/)
  };
}

async function fetchTea(id, slug) {
  const url = slug ? `${BASE}/tea/${id}-${encodeURIComponent(slug)}` : `${BASE}/tea/${id}`;
  try {
    const text = await fetchText(url, {
      headers: {
        'Accept': 'application/json, text/javascript, */*; q=0.01',
        'X-Requested-With': 'XMLHttpRequest',
        'Referer': `${BASE}/vod-detail/${id}.html`
      }
    });
    const data = JSON.parse(text);
    return Array.isArray(data.video_plays) ? data.video_plays : [];
  } catch { return []; }
}

async function mapLimit(list, limit, fn) {
  const out = new Array(list.length);
  let idx = 0;
  const worker = async () => {
    while (true) {
      const i = idx++;
      if (i >= list.length) return;
      try { out[i] = await fn(list[i], i); } catch { out[i] = null; }
    }
  };
  await Promise.all(Array.from({ length: Math.min(limit, list.length) }, worker));
  return out;
}

async function getDetail(vodId) {
  const id = String(vodId || '').replace(/[^\d]/g, '');
  if (!id) throw new Error('无效的茶杯狐 ID');
  const pageUrl = `${BASE}/vod-detail/${id}.html`;
  const html = await fetchText(pageUrl);
  const doc = parseDoc(html);

  // 标题：优先 h1，其次 <title>（xxx 在线观看 - 茶杯狐）
  let name = clean(doc.querySelector('h1')?.textContent);
  if (!name) {
    const t = clean(doc.title);
    const m = t.match(/^(.*?)\s*(?:在线观看|全集|高清)?\s*[-_|]\s*茶杯狐/);
    name = m ? m[1] : t.replace(/茶杯狐.*$/, '').replace(/在线观看.*$/, '').trim();
  }
  if (!name) name = `茶杯狐 #${id}`;

  // 封面：详情页主图 /uimg/<id>.jpg；退路 /simg/<id>.jpg
  const img = doc.querySelector('img.a5-img');
  let pic = img ? (img.getAttribute('data-src') || img.getAttribute('src') || '') : '';
  if (pic && pic.startsWith('/')) pic = BASE + pic;
  if (!pic) pic = `${BASE}/uimg/${id}.jpg`;

  const text = clean(doc.body.textContent);
  const meta = extractMeta(text);

  // 年份 / 地区 / 类型：从" movie-info "区块（详情页文本形如：进击的巨人 电影 日本 2015 主演…）
  let year = meta.year;
  let area = '';
  let type = '';
  const headInfo = doc.querySelector('.movie-info, .movie-info-box, .vod-info');
  if (headInfo) {
    const pills = [...headInfo.querySelectorAll('span, a, div')].map(x => clean(x.textContent)).filter(Boolean);
    // 保守：仅取形如年份
    if (!year) { const y = pills.find(x => /^(19|20)\d{2}$/.test(x)); if (y) year = y; }
  }

  const btns = [...doc.querySelectorAll('.play-btn[ep_slug]')].map(b => ({
    slug: b.getAttribute('ep_slug') || '',
    name: clean(b.textContent) || '正片'
  })).filter(b => b.name);

  const limited = btns.slice(0, 60);
  const plays = limited.length ? await mapLimit(limited, 6, (b) => fetchTea(id, b.slug)) : [];
  const maxLines = plays.reduce((m, p) => Math.max(m, p ? p.length : 0), 0);

  const groups = [];
  for (let li = 0; li < maxLines; li++) {
    const episodes = [];
    let site = '';
    limited.forEach((b, bi) => {
      const p = plays[bi] && plays[bi][li];
      if (!p || !p.play_data) return;
      if (!site) site = p.src_site || '';
      episodes.push({ name: b.name, url: String(p.play_data).trim(), ref: pageUrl, site: p.src_site || '' });
    });
    if (episodes.length) {
      const tag = site ? `${site} ` : '';
      groups.push({ from: `${tag}线路 ${li + 1}`, episodes });
    }
  }

  return {
    id, name, pic, score: meta.score, actor: meta.actor, director: meta.director,
    year, area, type, desc: meta.desc, groups, pageUrl
  };
}

module.exports = { search, getDetail, BASE };
