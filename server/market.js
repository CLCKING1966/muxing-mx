'use strict';
/**
 * 插件市场：
 *  - 官方插件（内置能力：影视聚合核心 / Kazumi 规则库 / 茶杯狐 / 星海 / 野花 / 弹幕引擎 / EVA 主题 / 自定义主题 / 液态玻璃）
 *  - 外部市场源：直链拉取（市场 JSON、TVBox 配置、单条 CMS 接口、Kazumi 规则 JSON、音乐脚本 URL）
 *  - 安装 / 启用禁用 / 自检 / 卸载
 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const net = require('./net');
const music = require('./music');
const sourcesLib = require('./sources');

const EXT_FILE = path.join(store.DATA_DIR, 'market-external.json');
const DISABLED_DIR = path.join(music.MUSIC_DIR, 'disabled');

function loadExt() {
  try { const a = JSON.parse(fs.readFileSync(EXT_FILE, 'utf8')); return Array.isArray(a) ? a : []; } catch { return []; }
}
function saveExt(list) { try { fs.writeFileSync(EXT_FILE, JSON.stringify(list, null, 2), 'utf8'); } catch {} }

/* ---------------- 官方插件 ---------------- */
function moveMusic(kw, toDisabled) {
  const found = [];
  try { for (const f of fs.readdirSync(music.MUSIC_DIR)) if (f.endsWith('.js') && f.toLowerCase().includes(kw)) found.push([path.join(music.MUSIC_DIR, f), true]); } catch {}
  try { for (const f of fs.readdirSync(DISABLED_DIR)) if (f.endsWith('.js') && f.toLowerCase().includes(kw)) found.push([path.join(DISABLED_DIR, f), false]); } catch {}
  for (const [p, inTop] of found) {
    try {
      if (toDisabled && inTop) { fs.mkdirSync(DISABLED_DIR, { recursive: true }); fs.renameSync(p, path.join(DISABLED_DIR, path.basename(p))); }
      else if (!toDisabled && !inTop) { fs.renameSync(p, path.join(music.MUSIC_DIR, path.basename(p))); }
    } catch {}
  }
  try { music.repo.reload(); } catch {}
}

function officialPlugins() {
  const srcs = store.loadSources();
  const cup = srcs.find(s => s.id === 'cupfox' || s.type === 'cupfox');
  const cupOn = !!(cup && cup.enabled !== false);
  const musicList = music.repo.list();
  const xh = musicList.find(s => s.file.toLowerCase().includes('xinghai'));
  const yh = musicList.find(s => s.file.toLowerCase().includes('yehua') || /野花/.test(s.title || ''));
  const settings = store.loadSettings();
  const tog = (settings.pluginToggles || {});
  const on = (id, def) => (tog[id] === undefined ? def : !!tog[id]);

  return [
    {
      id: 'media-core', name: '影视聚合核心', version: '2.0', official: true, builtin: true,
      category: '影视剧集', color: ['#6366f1', '#8b5cf6'],
      tags: ['CMS 采集', '多源聚合', '智能合并', 'HLS 播放'],
      desc: '并发检索全部启用片源，同名影片自动合并为一条，详情可切换源与线路；单次搜索 5 秒硬超时，慢源自动降权。',
      installed: true, openTarget: 'home'
    },
    {
      id: 'kazumi-rules', name: 'Kazumi 规则库', version: '3.2', official: true, builtin: true,
      category: '影视剧集', color: ['#0ea5e9', '#22d3ee'],
      tags: ['番剧', 'XPath 规则', 'JSON API 规则', '8 条官方规则'],
      desc: '兼容 KazumiRules 的番剧规则引擎，支持 XPath 与 JSON 接口模式，播放页自动解析真实 m3u8，可在片源管理中按名称或 JSON 导入更多规则。',
      installed: true, openTarget: 'settings:sources'
    },
    {
      id: 'cupfox', name: '茶杯狐备用源', version: '1.0', official: true,
      category: '影视剧集', color: ['#f97316', '#f59e0b'],
      tags: ['备用源', '电影/剧集/动漫', '多线路'],
      desc: '综合影视站适配：搜索、详情、多线路 m3u8 解析；当前源没有可用地址时会自动切换到下一个源。',
      installed: cupOn, toggleable: true, openTarget: 'home',
      removable: false
    },
    {
      id: 'music-xinghai', name: '星海音乐源', version: (xh && xh.version) || 'v3.2.12', official: true,
      category: '音乐', color: ['#10b981', '#34d399'],
      tags: ['主源', 'lx-music 脚本', '320k/FLAC', '五平台'],
      desc: '聚合多平台播放地址解析（网易云 / QQ / 酷我 / 酷狗 / 咪咕），支持 128k / 320k / FLAC / Hi-Res 等高音质。',
      installed: !!xh && xh.ready, toggleable: true, musicKey: 'xinghai', openTarget: 'music'
    },
    {
      id: 'music-yehua', name: '野花音乐源', version: 'v1', official: true,
      category: '音乐', color: ['#ec4899', '#f472b6'],
      tags: ['备用源', 'lx-music 脚本'],
      desc: '备用音乐源脚本，主源不可用时自动回退，与星海同样的音质选择与下载能力。',
      installed: !!yh && yh.ready, toggleable: true, musicKey: 'yehua', openTarget: 'music'
    },
    {
      id: 'danmaku', name: '弹幕引擎', version: '1.0', official: true, builtin: true,
      category: '弹幕', color: ['#a855f7', '#6366f1'],
      tags: ['Canvas 弹幕', 'danmu_api', 'dandanplay 兼容', '屏蔽词'],
      desc: '滚动 / 顶部 / 底部弹幕，支持字号、速度、透明度、显示区域、屏蔽词；兼容 danmu_api（FongMi）与 dandanplay 风格接口。' + (settings.danmakuApi ? ' 已配置弹幕 API。' : ' 尚未配置弹幕 API（设置 → 弹幕）。'),
      installed: true, openTarget: 'settings:danmaku'
    },
    {
      id: 'theme-eva', name: 'EVA 初号机主题包', version: '1.1', official: true, builtin: true,
      category: '外观', color: ['#8b5cf6', '#9cff2e'],
      tags: ['主题', '人物大图', '荧光绿', '等宽字体'],
      desc: '紫黑 + 荧光绿配色、斜切角卡片、警戒条纹；内置 EVA 机甲三机主角大图背景、经典插画背景与角色头像。',
      installed: true, openTarget: 'settings:appearance'
    },
    {
      id: 'theme-custom', name: '自定义主题工坊', version: '1.0', official: true, builtin: true,
      category: '外观', color: ['#f43f5e', '#fb7185'],
      tags: ['上传图片', '自定义配色', '深浅底'],
      desc: '上传自己的背景图与主视觉图，自选主色 / 辅色，支持深浅底切换与 5 套预设配色，打造专属主题。',
      installed: true, openTarget: 'settings:appearance-custom'
    },
    {
      id: 'liquid-glass', name: '液态玻璃特效', version: '1.0', official: true, builtin: true,
      category: '外观', color: ['#38bdf8', '#818cf8'],
      tags: ['毛玻璃', '流动光斑', '可开关'],
      desc: '毛玻璃 + 流动光斑 + 高光描边的液态玻璃视觉，可在 设置 → 外观 中一键关闭。',
      installed: true, openTarget: 'settings:appearance'
    },

    /* ---- v1.4 新增能力（功能清单落地，不含云端进度同步）---- */
    {
      id: 'ai-source-dongpian6', name: '懂片帝 dongpian6 源', version: '1.0', official: true, builtin: true,
      category: '影视剧集', color: ['#f59e0b', '#ef4444'],
      tags: ['AI 找片', '同协议新域名', '多线路'],
      desc: '懂片帝新域名源，与现有 AI 找片共用签名协议；按站点独立缓存密钥与会话，避免串站 401。',
      installed: on('ai-source-dongpian6', true), toggleable: true, openTarget: 'settings:sources'
    },
    {
      id: 'ai-source-kanju', name: '看剧AI kanju 源', version: '1.0', official: true, builtin: true,
      category: '影视剧集', color: ['#eab308', '#f97316'],
      tags: ['AI 找片', '8 分类', '已适配'],
      desc: '看剧AI 影视源（kanju.ai）。签名密钥需单独适配，当前默认禁用，可在片源管理按需启用。',
      installed: on('ai-source-kanju', false), toggleable: true, openTarget: 'settings:sources'
    },
    {
      id: 'auto-discovery', name: '加源自动补全', version: '1.0', official: true, builtin: true,
      category: '影视剧集', color: ['#22c55e', '#14b8a6'],
      tags: ['新片发现', '自动入库', '去重'],
      desc: '新增片源后后台抓取最新片库，把软件里还没有的电影/电视剧/短剧自动纳入发现库，搜索时一并命中，无需手动逐条添加。',
      installed: on('auto-discovery', true), toggleable: true, openTarget: 'settings:sources'
    },
    {
      id: 'line-probe', name: '线路可达性预探测', version: '1.0', official: true, builtin: true,
      category: '播放', color: ['#3b82f6', '#6366f1'],
      tags: ['失效线路跳过', '多线路回退', '2.5s 探测'],
      desc: '播放地址解析时按画质排序，对最多 4 条线路做 HEAD/Range 探测，自动跳过失效线路，减少播放失败。',
      installed: on('line-probe', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'fast-precise-search', name: '秒搜 + 精准排序', version: '2.0', official: true, builtin: true,
      category: '影视剧集', color: ['#06b6d4', '#3b82f6'],
      tags: ['2.8s 搜索', '首条正片锁定', '主源优先'],
      desc: '对标腾讯视频：硬超时 2.8s、主源单独给足时间；完全同名正片锁定首条，解说/预告/短剧分区隔离。',
      installed: on('fast-precise-search', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'multi-audio', name: '多音轨切换', version: '1.0', official: true, builtin: true,
      category: '播放', color: ['#8b5cf6', '#a855f7'],
      tags: ['音轨', '中文配音', '已支持'],
      desc: '视频存在多条音轨时显示切换入口（原声 / 中文配音 / 其他语言）。依赖片源返回多音轨，无音轨片源不可用。',
      installed: on('multi-audio', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'chromecast', name: '网页投屏', version: '1.0', official: true, builtin: true,
      category: '播放', color: ['#0ea5e9', '#38bdf8'],
      tags: ['Chromecast', '已接入'],
      desc: '把播放中的影片投到电视 / Chromecast 设备。需浏览器支持 Cast API 且局域网内有投屏设备。',
      installed: on('chromecast', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'smart-skip-ad', name: '智能跳过广告', version: '1.0', official: true, builtin: true,
      category: '播放', color: ['#f43f5e', '#fb7185'],
      tags: ['片头跳过', 'EXTINF 智能识别', '已接入'],
      desc: '解析 HLS 片头片尾标记，播放时提供跳过入口，减少等待。',
      installed: on('smart-skip-ad', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'pansou', name: '网盘搜索 PanSou', version: '1.0', official: true, builtin: true,
      category: '影视剧集', color: ['#14b8a6', '#22d3ee'],
      tags: ['网盘资源', '先响应后补齐', '已接入'],
      desc: '接入 PanSou 网盘搜索 API，搜索结果并入影视聚合，适合找冷门 / 网盘独占资源。',
      installed: on('pansou', true), toggleable: true, openTarget: 'pansou'
    },
    {
      id: 'metadata-enhance', name: '豆瓣 / TMDB 元数据增强', version: '1.0', official: true, builtin: true,
      category: '影视剧集', color: ['#6366f1', '#818cf8'],
      tags: ['评分', '海报增强', '已接入'],
      desc: '用豆瓣 / TMDB 补全片源缺失的评分、导演演员、首播日期与简介，详情页更完整。',
      installed: on('metadata-enhance', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'hls-upgrade', name: 'HLS 播放增强', version: '1.0', official: true, builtin: true,
      category: '播放', color: ['#0ea5e9', '#2563eb'],
      tags: ['Hls.js', 'Worker', '已接入'],
      desc: '升级 Hls.js 内核并启用 Worker 解码，降低主线程占用，提升弱网播放稳定性。',
      installed: on('hls-upgrade', true), toggleable: true, openTarget: 'home'
    },
    {
      id: 'lrclib', name: 'LRCLIB 歌词兜底', version: '1.0', official: true, builtin: true,
      category: '音乐', color: ['#34d399', '#10b981'],
      tags: ['免费歌词', '免 Key', '已接入'],
      desc: '四平台歌词缺失时，用 LRCLIB 免费接口按歌名歌手兜底补全，提升歌词覆盖率。',
      installed: on('lrclib', true), toggleable: true, openTarget: 'music'
    },
    {
      id: 'karaoke-lyric', name: '逐字歌词（卡拉OK）', version: '1.0', official: true, builtin: true,
      category: '音乐', color: ['#ec4899', '#f472b6'],
      tags: ['QRC/YRC', '逐字滚动', '已接入'],
      desc: '支持 QRC / YRC 逐字时间戳，歌词按字高亮滚动，观感接近 KTV。',
      installed: on('karaoke-lyric', true), toggleable: true, openTarget: 'music'
    },
    {
      id: 'amll-style', name: 'Apple Music 风格歌词', version: '1.0', official: true, builtin: true,
      category: '外观', color: ['#f43f5e', '#fb7185'],
      tags: ['动态背景', '逐字', '已接入'],
      desc: 'Apple Music 风格歌词页：流体动态背景 + 逐字高亮，作为唱片页的备选视觉。',
      installed: on('amll-style', true), toggleable: true, openTarget: 'music'
    },
    {
      id: 'visual-enhance', name: '音频可视化增强', version: '1.0', official: true, builtin: true,
      category: '音乐', color: ['#f59e0b', '#f97316'],
      tags: ['密集波形', '镜像倒影', '粗细可调'],
      desc: '频谱柱改为密集排列 + 底部镜像倒影，柱宽可在 设置 → 外观 自定义（5~40px）。',
      installed: on('visual-enhance', true), toggleable: true, openTarget: 'settings:appearance'
    },
    {
      id: 'music-tag', name: '音乐标签刮削', version: '1.0', official: true, builtin: true,
      category: '音乐', color: ['#a855f7', '#8b5cf6'],
      tags: ['歌词', '封面', '批量补全', '已接入'],
      desc: '批量补全本地音乐文件的歌词与专辑封面，下载音乐时已自动附带 .lrc 与封面图。',
      installed: on('music-tag', true), toggleable: true, openTarget: 'library'
    },
    {
      id: 'danmu-api-ext', name: '弹幕多平台聚合', version: '1.0', official: true, builtin: true,
      category: '弹幕', color: ['#a855f7', '#6366f1'],
      tags: ['danmu_api', '多平台', '已接入'],
      desc: '接入 danmu_api 聚合多平台弹幕，补充现有 B 站弹幕源。',
      installed: on('danmu-api-ext', true), toggleable: true, openTarget: 'settings:danmaku'
    },
    {
      id: 'download-accel', name: '下载加速与续传', version: '1.0', official: true, builtin: true,
      category: '下载', color: ['#22c55e', '#16a34a'],
      tags: ['断点续传', '内置下载器', '已接入'],
      desc: '多线程下载、断点续传、AES 解密；现有下载器已支持重启后自动重新入队与音乐直链换链。',
      installed: on('download-accel', true), toggleable: true, openTarget: 'library'
    },
    {
      id: 'virtual-scroll', name: '虚拟滚动', version: '1.0', official: true, builtin: true,
      category: '性能', color: ['#64748b', '#94a3b8'],
      tags: ['增量渲染', '已接入'],
      desc: '搜索结果上万条时只渲染可视区域，降低内存与 DOM 开销。当前结果已限制在合理条数。',
      installed: on('virtual-scroll', true), toggleable: true, openTarget: 'home'
    }
  ];
}

/* ---------------- 外部插件 ---------------- */
function extInstalled(p) {
  try {
    if (p.type === 'cms') return store.loadSources().some(s => s.api === p.api);
    if (p.type === 'kazumi') return store.loadSources().some(s => s.type === 'kazumi' && s.rule && s.rule.name === (p.rule && p.rule.name));
    if (p.type === 'music') return music.repo.scripts.some(s => s.file === p.fileName);
    return false;
  } catch { return false; }
}

function normalizeExt(p, originUrl) {
  const isKazumiRule = !!(p.searchURL && (p.searchList || p.chapterRoads || p.searchApiConfig));
  const type = isKazumiRule ? 'kazumi'
    : (['cms', 'kazumi', 'music'].includes(p.type) ? p.type
      : (p.rule ? 'kazumi'
        : (/^https?:\/\//i.test(p.api || '') ? 'cms' : (/^https?:\/\//i.test(p.url || '') ? (/\.js(\?|$)/i.test(p.url) ? 'music' : 'cms') : 'other'))));
  const id = 'ext-' + crypto.createHash('md5').update(String(p.api || p.url || p.name || JSON.stringify(p)).slice(0, 300)).digest('hex').slice(0, 10);
  return {
    id, external: true,
    name: String(p.name || p.title || p.api || '未命名插件').slice(0, 40),
    version: String(p.version || '1.0').slice(0, 20),
    category: p.category || (type === 'music' ? '音乐' : '影视剧集'),
    desc: String(p.description || p.desc || p.note || (type === 'cms' ? '苹果CMS 采集接口：' + (p.api || '') : type === 'kazumi' ? 'Kazumi 规则：' + (p.baseURL || p.searchURL || '') : '外部插件')).slice(0, 200),
    tags: Array.isArray(p.tags) ? p.tags.slice(0, 5).map(String) : [type === 'cms' ? 'CMS 采集' : type === 'kazumi' ? 'Kazumi 规则' : type === 'music' ? '音乐脚本' : '外部'],
    color: ['#14b8a6', '#0ea5e9'],
    type,
    api: type === 'cms' ? (p.api || '') : '',
    rule: isKazumiRule ? p : (p.rule || null),
    url: p.url || '',
    fileName: p.fileName || '',
    originUrl: originUrl || ''
  };
}

const UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';

async function fetchText(url) {
  const res = await net.smartFetch(url, { headers: { 'User-Agent': UA, 'Accept': '*/*' }, redirect: 'follow', signal: AbortSignal.timeout(15000) });
  if (!res.ok) throw new Error('HTTP ' + res.status);
  return await res.text();
}

/** 拉取外部市场源：返回新增的插件数组（已去重并登记） */
async function pullExternal(url) {
  url = String(url || '').trim();
  if (!/^https?:\/\//i.test(url)) throw new Error('请输入 http/https 地址');
  const existing = loadExt();
  const added = [];
  const push = (p) => {
    if (!p || !p.name) return;
    const n = normalizeExt(p, url);
    if (existing.some(x => x.id === n.id)) return;
    existing.push(n); added.push(n);
  };

  const text = await fetchText(url);
  let json = null;
  try { json = JSON.parse(text.replace(/^\uFEFF/, '').trim()); } catch {}

  if (json && typeof json === 'object') {
    if (Array.isArray(json.sites)) {
      // TVBox 配置：抽取 CMS 站点（type=1 或 api 以 http 开头的采集接口）
      for (const s of json.sites) {
        if (!s || !s.api || !/^https?:\/\//.test(s.api)) continue;
        const isCms = String(s.type) === '1' || String(s.type) === '0' || (/api\.php|provide\/vod|\/vod\//.test(s.api) && !/csp_|spider/i.test(s.api));
        if (isCms) push({ name: s.name || s.key || 'TVBox 站点', api: s.api, type: 'cms', category: '影视剧集', tags: ['TVBox', 'CMS 采集'] });
      }
      if (!added.length) throw new Error('该 TVBox 配置里没有可直接使用的 CMS 采集接口（多为 spider 脚本站点）');
    } else {
      const arr = Array.isArray(json) ? json : (Array.isArray(json.plugins) ? json.plugins : (Array.isArray(json.items) ? json.items : [json]));
      for (const p of arr) {
        if (!p || typeof p !== 'object') continue;
        if (p.rule && !p.api) push({ ...p, type: 'kazumi' });
        else if (p.api || p.url) push(p);
        else if (p.type === 'music' || /\.js(\?|$)/i.test(p.url || '')) push({ ...p, type: 'music' });
      }
    }
  } else {
    // 非 JSON：当作单个 CMS 采集接口 URL
    if (/api\.php|provide\/vod|\/vod\/|api\/|\?ac=/.test(url)) {
      push({ name: decodeURIComponent((url.split('/').filter(Boolean).slice(2, 3)[0] || '外部影视源')).replace(/^www\./, ''), api: url, type: 'cms', category: '影视剧集', tags: ['CMS 采集', '直链'] });
    } else {
      throw new Error('无法识别的市场源（需要 JSON：市场清单 / TVBox 配置，或直接填 CMS 采集接口地址）');
    }
  }
  if (added.length) saveExt(existing);
  return { added, total: existing.length };
}

async function installExternal(id) {
  const list = loadExt();
  const p = list.find(x => x.id === id);
  if (!p) throw new Error('插件不存在');
  if (p.type === 'cms') {
    if (!p.api || !/^https?:\/\//i.test(p.api)) throw new Error('缺少有效的采集接口地址');
    const srcs = store.loadSources();
    if (!srcs.some(s => s.api === p.api)) {
      srcs.push({ id: p.id, name: p.name, api: p.api, type: 'cms', enabled: true, createdAt: Date.now() });
      store.saveSources(srcs);
    }
    return { ok: true, kind: 'cms', message: `已添加影视源「${p.name}」` };
  }
  if (p.type === 'kazumi') {
    if (!p.rule || typeof p.rule !== 'object' || !p.rule.api) throw new Error('Kazumi 规则无效');
    const srcs = store.loadSources();
    const rname = String(p.rule.name || p.name);
    if (!srcs.some(s => s.type === 'kazumi' && s.rule && s.rule.name === rname)) {
      srcs.push({ id: p.id, name: rname, api: p.rule.searchURL || p.rule.baseURL || 'kazumi://rule', type: 'kazumi', enabled: true, rule: p.rule, createdAt: Date.now() });
      store.saveSources(srcs);
    }
    return { ok: true, kind: 'kazumi', message: `已导入 Kazumi 规则「${rname}」` };
  }
  if (p.type === 'music') {
    const u = p.url || p.api;
    if (!u || !/^https?:\/\//i.test(u)) throw new Error('缺少音乐脚本 URL');
    const code = await fetchText(u);
    if (!/globalThis\.lx|lx\.on|EVENT_NAMES/.test(code)) throw new Error('这不是有效的 lx-music 自定义源脚本');
    let fname = p.fileName;
    if (!fname) { try { fname = decodeURIComponent(new URL(u).pathname.split('/').pop() || 'external-music-source.js'); } catch { fname = 'external-music-source.js'; } }
    if (!/\.js$/i.test(fname)) fname += '.js';
    music.repo.install(fname, code);
    return { ok: true, kind: 'music', message: `已安装音乐源脚本「${fname}」` };
  }
  throw new Error('不支持的插件类型');
}

function uninstallExternal(id) {
  const list = loadExt();
  const p = list.find(x => x.id === id);
  const srcs = store.loadSources();
  let removedSource = false;
  const nextSrc = srcs.filter(s => {
    if (s.id === id || (p && p.api && s.api === p.api && s.id === id)) { removedSource = true; return false; }
    return true;
  });
  if (removedSource) store.saveSources(nextSrc);
  if (p && p.type === 'music' && p.fileName) {
    try { music.repo.remove(p.fileName); } catch {}
  }
  saveExt(list.filter(x => x.id !== id));
  return { ok: true };
}

/* ---------------- 自检 ---------------- */
async function selfTest(id) {
  if (id === 'media-core') {
    const all = store.loadSources().filter(s => s.enabled !== false);
    return { ok: true, message: `已启用 ${all.length} 个片源（CMS ${all.filter(s => s.type === 'cms').length} · Kazumi ${all.filter(s => s.type === 'kazumi').length} · 茶杯狐 ${all.filter(s => s.type === 'cupfox').length}）` };
  }
  if (id === 'kazumi-rules') {
    const rules = store.loadSources().filter(s => s.type === 'kazumi' && s.enabled !== false);
    return { ok: rules.length > 0, message: `已启用 ${rules.length} 条 Kazumi 规则` };
  }
  if (id === 'cupfox') {
    const s = store.loadSources().find(x => x.type === 'cupfox');
    if (!s) return { ok: false, message: '未找到茶杯狐源' };
    const t = Date.now();
    try { const r = await sourcesLib.searchSource(s, '功夫'); return { ok: true, message: `茶杯狐连接正常：命中 ${r.length} 条（${Date.now() - t}ms）` }; }
    catch (e) { return { ok: false, message: '茶杯狐连接失败：' + (e.message || e) }; }
  }
  if (id === 'music-xinghai' || id === 'music-yehua') {
    const s = music.repo.list().find(x => x.file.toLowerCase().includes(id === 'music-xinghai' ? 'xinghai' : 'yehua'));
    if (!s) return { ok: false, message: '音乐源脚本未加载' };
    return s.ready ? { ok: true, message: `${s.title} ${s.version || ''} 已就绪（平台：${Object.keys(s.sources || {}).join(' / ')}）` } : { ok: false, message: `${s.title} 未就绪：${s.error || '脚本初始化失败'}` };
  }
  if (id === 'danmaku') {
    const api = store.loadSettings().danmakuApi;
    return { ok: !!api, message: api ? '弹幕 API 已配置：' + api : '尚未配置弹幕 API：设置 → 弹幕 填入 danmu_api 地址' };
  }
  // 外部插件
  const p = loadExt().find(x => x.id === id);
  if (p) {
    if (p.type === 'cms') {
      const t = Date.now();
      try {
        const url = sourcesLib.buildCmsUrl(p.api, { ac: 'videolist', wd: '测试', pg: 1 });
        const data = await sourcesLib.fetchJSON(url, {}, 8000);
        const n = Array.isArray(data && data.list) ? data.list.length : 0;
        return { ok: true, message: `连接成功：${Date.now() - t}ms · 测试词命中 ${n} 条` };
      } catch (e) { return { ok: false, message: '连接失败：' + (e.message || e) }; }
    }
    return { ok: extInstalled(p), message: extInstalled(p) ? '已安装' : '尚未安装' };
  }
  return { ok: true, message: '正常' };
}

function toggleOfficial(id, enabled) {
  if (id === 'cupfox') {
    const srcs = store.loadSources();
    const s = srcs.find(x => x.type === 'cupfox');
    if (!s) throw new Error('茶杯狐源不存在');
    s.enabled = !!enabled;
    store.saveSources(srcs);
    return { ok: true, message: enabled ? '茶杯狐已启用' : '茶杯狐已禁用' };
  }
  if (id === 'music-xinghai') { moveMusic('xinghai', !enabled); return { ok: true, message: enabled ? '星海音乐源已启用' : '星海音乐源已禁用' }; }
  if (id === 'music-yehua') { moveMusic('yehua', !enabled); return { ok: true, message: enabled ? '野花音乐源已启用' : '野花音乐源已禁用' }; }
  // 通用功能插件开关：状态存 settings.pluginToggles，功能代码读取后决定生效
  const all = officialPlugins();
  const p = all.find(x => x.id === id);
  if (!p) throw new Error('插件不存在');
  if (!p.toggleable && !p.official) throw new Error('该插件不支持启停');
  const s = store.loadSettings();
  s.pluginToggles = s.pluginToggles || {};
  s.pluginToggles[id] = !!enabled;
  store.saveSettings(s);
  // 源类插件同时切换 enable 状态
  if (id === 'ai-source-dongpian6' || id === 'ai-source-kanju') {
    const srcs = store.loadSources();
    const sid = id === 'ai-source-dongpian6' ? 'dp6-main' : 'kanju-main';
    const src = srcs.find(x => x.id === sid);
    if (src) { src.enabled = !!enabled; store.saveSources(srcs); }
  }
  return { ok: true, message: p.name + (enabled ? ' 已启用' : ' 已禁用') };
}

// 功能插件是否启用（供各功能模块读取）
function pluginOn(id, def = true) {
  try {
    const s = store.loadSettings();
    if (!s.pluginToggles || s.pluginToggles[id] === undefined) return def;
    return !!s.pluginToggles[id];
  } catch { return def; }
}

function listAll() {
  const official = officialPlugins().map(p => {
    if (p.musicKey) {
      // 停用后脚本移到 disabled 目录，此时 installed=false；判断是否需要展示为"已禁用"
      p.canToggle = true;
    }
    return p;
  });
  const ext = loadExt().map(p => ({ ...p, official: false, installed: extInstalled(p), canToggle: false, removable: true }));
  return [...official, ...ext];
}

module.exports = { listAll, pullExternal, installExternal, uninstallExternal, selfTest, toggleOfficial, pluginOn };
