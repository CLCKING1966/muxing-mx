'use strict';
/**
 * Kazumi 规则引擎（兼容 KazumiRules：xpath / api 两种模式）
 * 规则来源：https://github.com/Predidit/KazumiRules
 */
const { JSDOM } = require('jsdom');
const xpath = require('xpath');
const { DOMParser } = require('@xmldom/xmldom');

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

/* ---------------- HTML → XML ---------------- */
const NAMED_ENTITIES = {
  nbsp: '&#160;', copy: '&#169;', reg: '&#174;', trade: '&#8482;', hellip: '&#8230;',
  mdash: '&#8212;', ndash: '&#8211;', ldquo: '&#8220;', rdquo: '&#8221;', lsquo: '&#8216;', rsquo: '&#8217;',
  laquo: '&#171;', raquo: '&#187;', middot: '&#183;', bull: '&#8226;', times: '&#215;', divide: '&#247;',
  deg: '&#176;', plusmn: '&#177;', yen: '&#165;', euro: '&#8364;', pound: '&#163;', sect: '&#167;',
  para: '&#182;', larr: '&#8592;', rarr: '&#8594;', mdash2: '&#8212;'
};
const VOID_TAGS = 'area|base|br|col|embed|hr|img|input|link|meta|param|source|track|wbr';

function htmlToXml(html) {
  let raw = String(html || '')
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, '')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, '')
    .replace(/<!--[\s\S]*?-->/g, '')
    .replace(/<!DOCTYPE[^>]*>/gi, '');
  let outer;
  try {
    const dom = new JSDOM(raw);
    outer = dom.window.document.documentElement ? dom.window.document.documentElement.outerHTML : raw;
    dom.window.close();
  } catch {
    outer = raw;
  }
  // 命名实体 → 数字实体（XML 只认 &amp; &lt; &gt; &quot; &apos; 与数字实体）
  outer = outer.replace(/&([a-zA-Z][a-zA-Z0-9]+);/g, (m, name) => {
    if (name === 'amp' || name === 'lt' || name === 'gt' || name === 'quot' || name === 'apos') return m;
    return NAMED_ENTITIES[name] || ' ';
  });
  // 游离的 & 转义
  outer = outer.replace(/&(?![a-zA-Z#][a-zA-Z0-9]*;)/g, '&amp;');
  // void 元素自闭合
  const re = new RegExp('<(' + VOID_TAGS + ')(\\b[^<>]*?)(?<!/)>', 'gi');
  outer = outer.replace(re, '<$1$2/>');
  return '<?xml version="1.0" encoding="UTF-8"?>' + outer;
}

function loadDoc(html) {
  const xml = htmlToXml(html);
  let doc;
  try {
    doc = new DOMParser({ onError: () => {} }).parseFromString(xml, 'text/xml');
  } catch {
    doc = new DOMParser().parseFromString(xml, 'text/xml');
  }
  return doc;
}

/* ---------------- XPath 工具 ---------------- */
function toRel(expr) {
  const e = String(expr || '').trim();
  if (!e) return '';
  if (e.startsWith('/')) return '.' + e;      // //a → .//a ; /html → ./html
  if (e.startsWith('.')) return e;
  return './/' + e;
}

function xpAll(expr, node, relative = true) {
  if (!expr) return [];
  try {
    const e = relative ? toRel(expr) : String(expr).trim();
    const r = xpath.select(e, node);
    if (Array.isArray(r)) return r;
    return r === null || r === undefined ? [] : [r];
  } catch { return []; }
}

function nodeText(n) {
  if (n == null) return '';
  if (typeof n === 'string' || typeof n === 'number') return String(n).trim();
  if (n.nodeType === 2) return String(n.nodeValue || '').trim();
  return String(n.textContent || '').replace(/\s+/g, ' ').trim();
}

function nodeAttr(n, name) {
  if (n == null) return '';
  if (typeof n === 'string') return n.trim();
  if (n.nodeType === 2) return String(n.nodeValue || '').trim();
  if (n.nodeType === 1) return String(n.getAttribute(name) || '').trim();
  return '';
}

function firstText(expr, node) {
  const r = xpAll(expr, node, true);
  return r.length ? nodeText(r[0]) : '';
}

function firstHref(expr, node, baseUrl) {
  const r = xpAll(expr, node, true);
  if (!r.length) return '';
  let href = nodeAttr(r[0], 'href');
  if (!href) href = nodeText(r[0]);
  if (!href || /^javascript:/i.test(href) || href === '#' || /^mailto:/i.test(href)) return '';
  try {
    const u = new URL(href, baseUrl);
    // 搜索页是 https、但链接写成 http 的同域地址时，统一升级为 https（部分源站的 http 入口已 502）
    if (u.protocol === 'http:' && String(baseUrl).startsWith('https:')) {
      try { if (new URL(baseUrl).host === u.host) u.protocol = 'https:'; } catch {}
    }
    return u.toString();
  } catch { return ''; }
}

function firstImg(node, baseUrl) {
  const imgs = xpAll('.//img', node, true);
  for (const img of imgs) {
    const src = nodeAttr(img, 'data-src') || nodeAttr(img, 'data-original') || nodeAttr(img, 'data-lazy') || nodeAttr(img, 'src');
    if (!src || src.startsWith('data:')) continue;
    try { return new URL(src, baseUrl).toString(); } catch {}
  }
  return '';
}

/* ---------------- 网络 ---------------- */
function buildHeaders(rule, extra = {}) {
  const h = {
    'User-Agent': rule.userAgent || UA,
    'Accept': 'text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8',
    'Accept-Language': 'zh-CN,zh;q=0.9,ja;q=0.8'
  };
  if (rule.referer) h['Referer'] = rule.referer;
  return { ...h, ...extra };
}

async function fetchText(url, rule, opts = {}) {
  let lastErr;
  for (let attempt = 0; attempt < 2; attempt++) {
    const ctrl = new AbortController();
    const timer = setTimeout(() => ctrl.abort(), opts.timeout || 15000);
    try {
      const res = await fetch(url, {
        method: opts.method || 'GET',
        headers: buildHeaders(rule, opts.headers || {}),
        body: opts.body,
        redirect: 'follow',
        signal: ctrl.signal
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const buf = await res.arrayBuffer();
      // 简单处理 GBK 页面
      let text = new TextDecoder('utf-8').decode(buf);
      const ct = (res.headers.get('content-type') || '').toLowerCase();
      if (!ct.includes('utf-8') && (ct.includes('gbk') || ct.includes('gb2312') || text.includes('\uFFFD'))) {
        try { text = new TextDecoder('gbk').decode(buf); } catch {}
      }
      return { text, url: res.url || url };
    } catch (e) {
      lastErr = e;
      if (attempt === 0) await new Promise(r => setTimeout(r, 350));
    } finally { clearTimeout(timer); }
  }
  throw lastErr;
}

function buildRequestUrl(baseUrl, query, vars) {
  const u = new URL(baseUrl);
  if (query && typeof query === 'object') {
    for (const [k, v] of Object.entries(query)) {
      if (v === undefined || v === null) continue;
      const val = String(v).replace(/@keyword/g, String(vars.keyword ?? '')).replace(/@source/g, String(vars.source ?? '')).replace(/@episode/g, String(vars.episode ?? '')).replace(/@road/g, String(vars.road ?? ''));
      u.searchParams.set(k, val);
    }
  }
  return u.toString();
}

/* ---------------- JSONPath 极简实现 ---------------- */
function jp(obj, path) {
  const results = [];
  for (const one of String(path || '').split(/[;,]/).map(s => s.trim()).filter(Boolean)) {
    let cur = [obj];
    const steps = one.replace(/^\$\.?/, '').replace(/\[\*\]/g, '[*]').split('.').filter(Boolean);
    for (const rawStep of steps) {
      const isArr = rawStep.endsWith('[*]');
      const key = isArr ? rawStep.slice(0, -3) : rawStep;
      const next = [];
      for (const item of cur) {
        if (item == null) continue;
        const v = key === '' || key === '[*]' ? item : item[key];
        if (isArr) { if (Array.isArray(v)) next.push(...v); }
        else next.push(v);
      }
      cur = next;
    }
    results.push(...cur);
  }
  return results;
}

/* ---------------- 搜索 ---------------- */
async function search(rule, keyword) {
  if (!rule || typeof rule !== 'object') throw new Error('规则无效');
  if (rule.searchMode === 'api' && rule.searchApiConfig) return searchApi(rule, keyword);
  return searchXpath(rule, keyword);
}

async function searchXpath(rule, keyword) {
  let url = String(rule.searchURL || '').replace(/@keyword/g, encodeURIComponent(keyword));
  if (!url) throw new Error('规则缺少 searchURL');
  const { text, url: finalUrl } = await fetchText(url, rule);
  const doc = loadDoc(text);
  const listNodes = xpAll(rule.searchList, doc, false);
  const out = [];
  for (const node of listNodes) {
    const name = firstText(rule.searchName, node);
    const href = firstHref(rule.searchResult, node, finalUrl);
    if (!name || !href) continue;
    out.push({ name, url: href, pic: firstImg(node, finalUrl) });
  }
  return out;
}

async function searchApi(rule, keyword) {
  const cfg = rule.searchApiConfig || {};
  const req = cfg.request || {};
  let url = req.url || rule.baseURL || '';
  if (!/^https?:\/\//i.test(url)) url = new URL(url, rule.baseURL || 'https://localhost/').toString();
  const finalUrl = buildRequestUrl(url, req.query, { keyword });
  const method = (req.method || 'GET').toUpperCase();
  const { text } = await fetchText(finalUrl, rule, { method });
  let data;
  try { data = JSON.parse(text); } catch { throw new Error('搜索接口返回的不是 JSON'); }
  const list = jp(data, cfg.listPath || '$.list[*]');
  const out = [];
  for (const item of list) {
    const name = String(jp(item, cfg.namePath || '$.name')[0] ?? '').trim();
    const source = jp(item, cfg.sourcePath || '$.id')[0];
    if (!name || source === undefined || source === null) continue;
    let pageUrl = '';
    if (cfg.sourceTemplate) {
      pageUrl = String(cfg.sourceTemplate).split('@source').join(encodeURIComponent(String(source)));
      if (!/^https?:\/\//i.test(pageUrl)) pageUrl = new URL(pageUrl, rule.baseURL || finalUrl).toString();
    }
    out.push({ name, id: String(source), url: pageUrl, pic: '' });
  }
  return out;
}

/* ---------------- 章节 ---------------- */
async function getDetail(rule, vodId) {
  if (!rule || typeof rule !== 'object') throw new Error('规则无效');
  // vodId 可能是详情页 URL（xpath 模式）或 source id（api 模式）
  if (/^https?:\/\//i.test(vodId)) {
    return detailFromPage(rule, vodId, vodId);
  }
  if (rule.searchMode === 'api') return detailApi(rule, String(vodId));
  // 兜底：用 searchResult 模板拼
  if (rule.baseURL) return detailFromPage(rule, new URL(String(vodId), rule.baseURL).toString(), String(vodId));
  throw new Error('无法解析该条目的详情地址');
}

async function detailFromPage(rule, pageUrl, vodId) {
  const { text, url: finalUrl } = await fetchText(pageUrl, rule);
  const doc = loadDoc(text);
  const title = firstText('//h1', doc) || firstText('//title', doc);
  const pic = firstImg(xpAll('//body', doc, false)[0] || doc, finalUrl);
  const groups = parseChaptersXpath(rule, doc, finalUrl);
  return { title, pic, groups };
}

function parseChaptersXpath(rule, doc, pageUrl) {
  if (!rule.chapterRoads || !rule.chapterResult) return [];
  let roads = xpAll(rule.chapterRoads, doc, false);
  if (!roads.length) roads = [doc];
  const groups = [];
  const seen = new Set();
  roads.forEach((road, ri) => {
    const links = xpAll(rule.chapterResult, road, true);
    const episodes = [];
    const epSeen = new Set();
    for (const link of links) {
      const name = nodeText(link);
      let href = nodeAttr(link, 'href') || '';
      if (!href || /^javascript:/i.test(href) || href === '#') continue;
      try { href = new URL(href, pageUrl).toString(); } catch { continue; }
      if (!name || epSeen.has(href)) continue;
      epSeen.add(href);
      episodes.push({ name, url: href, ref: pageUrl });
    }
    if (!episodes.length) return;
    // 去重同名线路内容
    const sig = episodes.map(e => e.url).join('|');
    if (seen.has(sig)) return;
    seen.add(sig);
    const from = nodeText(road).slice(0, 0) || `线路 ${ri + 1}`;
    groups.push({ from, episodes });
  });
  return groups;
}

async function detailApi(rule, id) {
  const cfg = rule.chapterApiConfig;
  if (cfg) {
    const req = cfg.request || {};
    let url = req.url || rule.baseURL || '';
    const finalUrl = buildRequestUrl(url, req.query, { source: id });
    const method = (req.method || 'GET').toUpperCase();
    const { text } = await fetchText(finalUrl, rule, { method });
    let data;
    try { data = JSON.parse(text); } catch { throw new Error('章节接口返回的不是 JSON'); }
    const title = String(jp(data, '$.data.vod_name')[0] ?? jp(data, '$.name')[0] ?? '').trim();
    const picRaw = jp(data, '$.data.vod_pic')[0] || jp(data, '$.pic')[0] || '';
    const pic = picRaw ? (String(picRaw).startsWith('//') ? 'https:' + picRaw : String(picRaw)) : '';
    const groups = [];
    if (cfg.format === 'delimited' && cfg.roadEpisodesPath) {
      const namesRaw = jp(data, cfg.roadNamesPath || '')[0];
      const epsRaw = jp(data, cfg.roadEpisodesPath)[0];
      const roadSep = cfg.roadSeparator || '$$$';
      const epSep = cfg.episodeSeparator || '#';
      const fieldSep = cfg.fieldSeparator || '$';
      if (epsRaw) {
        const blocks = String(epsRaw).split(roadSep);
        const names = String(namesRaw || '').split(roadSep);
        blocks.forEach((block, i) => {
          const episodes = [];
          block.split(epSep).forEach((seg, j) => {
            seg = seg.trim();
            if (!seg) return;
            const idx = seg.indexOf(fieldSep);
            let name, u;
            if (idx === -1) { name = `第${j + 1}集`; u = seg; }
            else { name = seg.slice(0, idx).trim() || `第${j + 1}集`; u = seg.slice(idx + fieldSep.length).trim(); }
            if (!u) return;
            episodes.push({ name, url: u });
          });
          if (episodes.length) groups.push({ from: (names[i] || `线路 ${i + 1}`).trim(), episodes });
        });
      }
    } else if (cfg.format && cfg.format !== 'delimited') {
      throw new Error(`暂不支持该规则的章节格式：${cfg.format}`);
    }
    if (groups.length) return { title, pic, groups };
  }
  // 退回网页解析
  if (rule.chapterMode === 'xpath' && rule.searchApiConfig && rule.searchApiConfig.sourceTemplate) {
    const pageUrl = String(rule.searchApiConfig.sourceTemplate).split('@source').join(encodeURIComponent(id));
    const abs = /^https?:\/\//i.test(pageUrl) ? pageUrl : new URL(pageUrl, rule.baseURL || '').toString();
    return detailFromPage(rule, abs, id);
  }
  throw new Error('该规则没有可用的章节解析配置');
}

module.exports = { search, getDetail, htmlToXml, loadDoc, jp };
