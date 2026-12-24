'use strict';
/**
 * PanSou 网盘搜索接入
 * - 用户自建 PanSou 服务地址填在 settings.pansouApi（与网易云 API 同思路，不强依赖公开演示站）
 * - GET /api/search?kw=xxx&res=all，返回 results / merged_by_type
 * - 转成幕星影视卡片格式，并入聚合搜索；失败静默跳过，不拖慢主搜索
 */
const store = require('./store');

const CLOUD_LABEL = {
  baidu: '百度网盘', aliyun: '阿里云盘', quark: '夸克网盘', tianyi: '天翼云盘',
  uc: 'UC网盘', mobile: '移动云盘', '115': '115网盘', pikpak: 'PikPak',
  xunlei: '迅雷网盘', '123': '123网盘', magnet: '磁力', ed2k: '电驴', others: '其他'
};

function apiBase() {
  try {
    const v = String(store.loadSettings().pansouApi || '').trim().replace(/\/+$/, '');
    return v || 'https://pansou.app';
  } catch { return 'https://pansou.app'; }
}
function enabled() {
  try { return require('./market').pluginOn('pansou', true); } catch { return true; }
}

// 从一条结果提取标题/链接/网盘类型（兼容 PanSou / yunso 两种协议）
function normalize(item) {
  if (!item || typeof item !== 'object') return null;
  let title = String(item.title || item.name || item.file_name || item.ScrName || '').trim();
  const url = String(item.url || item.link || item.download_url || item.Scrurl || '').trim();
  // 源站（yunso 等）常把长标题截断并加 … / ...，去掉这些省略号，交给前端滚动显示全部已给文字
  title = title.replace(/[…]+$/, '').replace(/\.{2,}$/, '').trim();
  if (!title || !url) return null;
  const type = String(item.type || item.cloud_type || item.pan || item.Scrurlname || '').toLowerCase();
  return {
    title,
    url,
    type,
    typeLabel: CLOUD_LABEL[type] || (type ? type.toUpperCase() : '网盘'),
    time: item.time || item.date || item.publish_time || item.addtime || '',
    size: item.size || ''
  };
}

// 把 PanSou 结果转成影视卡片（网盘资源按片名聚合，链接作为备注挂在详情入口）
function toCards(items) {
  const cards = [];
  const seen = new Set();
  for (const it of items) {
    const n = normalize(it);
    if (!n) continue;
    // 去掉常见网盘资源后缀，提取片名
    let name = n.title
      .replace(/\.(mp4|mkv|avi|mov|rmvb|ts|webm|flac|mp3)\s*$/i, '')
      .replace(/[【\[]*(HD|BD|4K|1080P|720P|蓝光|高清|国语|粤语|中字)[】\]]*/gi, '')
      .replace(/[（(]?\d{4}[)）]?\s*(全集|全\d+集|完结)/g, '')
      .trim();
    if (!name || seen.has(name)) continue;
    seen.add(name);
    cards.push({
      id: 'pansou:' + Buffer.from(n.url).toString('base64url').slice(0, 40),
      vodId: n.url,
      name,
      pic: '',
      year: (name.match(/(19|20)\d{2}/) || [''])[0],
      type: '',
      area: '',
      score: '',
      remarks: n.typeLabel + ' · 网盘资源',
      desc: n.typeLabel + (n.size ? ' · ' + n.size : '') + ' · 点击查看详情',
      actor: '', director: '',
      sourceId: 'pansou', sourceName: 'PanSou 网盘',
      _panUrl: n.url, _panType: n.typeLabel
    });
  }
  return cards.slice(0, 30);
}

// 公开兜底盘搜源：PanSou 协议（pansou.app 常被 Cloudflare 拦）+ yunso 协议
const FALLBACKS = [
  { name: 'yunso', url: wd => 'https://www.yunso.net/api/opensearch.php?' + new URLSearchParams({ wd, mode: '90001' }), parse: j => (Array.isArray(j && j.Data) ? j.Data : []) },
  { name: 'pansou252', url: wd => 'https://so.252035.xyz/api/search?' + new URLSearchParams({ kw: wd, res: 'all' }), parse: j => [...(Array.isArray(j && j.results) ? j.results : []), ...(j && j.merged_by_type && typeof j.merged_by_type === 'object' ? Object.values(j.merged_by_type).flat() : [])] }
];

async function fetchOne(url, timeoutMs, isLocal) {
  const opts = { signal: AbortSignal.timeout(timeoutMs), headers: { 'User-Agent': 'Mozilla/5.0' } };
  if (isLocal) { try { const u = require('./undici-safe')(); if (u) opts.dispatcher = new u.Agent(); } catch {} }
  const r = await fetch(url, opts);
  if (!r.ok) throw new Error('HTTP ' + r.status);
  const txt = await r.text();
  if (/error code|cloudflare|captcha/i.test(txt)) throw new Error('风控拦截');
  return JSON.parse(txt);
}

async function search(wd, timeoutMs = 9000) {
  if (!enabled()) return [];
  const base = apiBase();
  const isLocal = /^https?:\/\/(127\.0\.0\.1|localhost|\[::1\])/i.test(base);
  const sources = [];
  // 自建/指定 PanSou 服务优先
  if (/^https?:\/\//i.test(base)) {
    sources.push({ name: 'pansou', url: () => base + '/api/search?' + new URLSearchParams({ kw: wd, res: 'all' }), parse: j => [...(Array.isArray(j && j.results) ? j.results : []), ...(j && j.merged_by_type && typeof j.merged_by_type === 'object' ? Object.values(j.merged_by_type).flat() : [])] });
  }
  // 公开兜底源（自建失败或为空时逐个尝试）
  for (const f of FALLBACKS) sources.push({ name: f.name, url: f.url, parse: f.parse, fallback: true });

  // 并行请求所有源，谁先拿到结果就用谁（公开站不稳定，串行会累积超时）
  const tasks = sources.map(async s => {
    try {
      const j = await fetchOne(s.url(wd), timeoutMs, isLocal);
      const items = s.parse(j);
      return items.length ? { name: s.name, items, fallback: s.fallback } : null;
    } catch { return null; }
  });
  const settled = await Promise.all(tasks);
  const ok = settled.filter(Boolean);
  if (!ok.length) return [];
  // 优先用自建源的结果；否则把所有兜底结果合并，提高命中率
  const primary = ok.find(x => !x.fallback);
  const chosen = primary ? [primary] : ok;
  const all = chosen.flatMap(x => x.items);
  const used = chosen.map(x => x.name);
  const cards = toCards(all);
  cards.forEach(c => { c._panSources = used; });
  return cards;
}

module.exports = { search, apiBase, enabled };
