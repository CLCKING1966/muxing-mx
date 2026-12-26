/* 幕星 MX — 前端逻辑 */
(() => {
  'use strict';

  const $ = (sel, root = document) => root.querySelector(sel);
  const $$ = (sel, root = document) => [...root.querySelectorAll(sel)];
  const enc = encodeURIComponent;

  // ===== 手机端原生适配：等比例缩放基准 420dp + 安全区 + 省电轻量模式 =====
  const IS_MOBILE = /MXShell|Android|iPhone|iPad|Mobile/i.test(navigator.userAgent) || window.innerWidth <= 820;
  const IS_IOS_SHELL = typeof window.__mxSystemGlass !== 'undefined';
  const MOBILE_BASE_W = 420;
  let __mxVpDone = false;
  const applyMobileScale = () => {
    if (!IS_MOBILE) return;
    const root = document.documentElement;
    root.classList.add('mobile');
    // 纯 CSS 紧凑化适配，不使用 zoom/viewport 缩放，避免不同 WebView display 下裁切
    root.style.setProperty('--ui-scale', '1');
    root.style.setProperty('--ui-inv', '1');
    // 刘海屏/挖孔/手势条安全区：原生注入 __mxSafeArea 时优先使用，否则用 env()
    const sa = window.__mxSafeArea || {};
    root.style.setProperty('--sat', (sa.top || 0) + 'px');
    root.style.setProperty('--sab', (sa.bottom || 0) + 'px');
    root.style.setProperty('--sal', (sa.left || 0) + 'px');
    root.style.setProperty('--sar', (sa.right || 0) + 'px');
  };
  applyMobileScale();
  window.addEventListener('resize', applyMobileScale);
  document.addEventListener('mxsafearea', applyMobileScale);

  const STARTUP_MODES = ['video', 'music', 'discover', 'rank', 'live', 'fav', 'history', 'library'];
  const STARTUP_MODE_NAMES = { video: '影视', music: '音乐', discover: '发现', rank: '榜单', live: '直播', fav: '收藏', history: '历史', library: '下载库' };

  // iOS 原生壳桥：底栏切栏 + 音乐切后台保活（仅在 WKWebView 注入 MXNative 时生效）
  const IOS_NATIVE = () => (window.webkit && window.webkit.messageHandlers && window.webkit.messageHandlers.MXNative) || null;
  window.switchTab = (name) => {
    const tabMode = { '影视': 'video', '音乐': 'music', '发现': 'discover', '榜单': 'rank', '直播': 'live', '收藏': 'fav' };
    if (tabMode[name]) setMode(tabMode[name]);
  };
  (() => {
    const a = document.getElementById('musicAudio');
    if (!a) return;
    const nativeAlive = (action) => {
      const h = IOS_NATIVE();
      if (h) { try { h.postMessage({ action, tag: 'music' }); } catch {} }
    };
    a.addEventListener('play', () => nativeAlive('acquire'));
    a.addEventListener('pause', () => nativeAlive('release'));
    a.addEventListener('ended', () => nativeAlive('release'));
  })();
  const DEFAULT_PREFS = { startupMode: 'video', compact: false, noAnim: false, liquidGlass: true, ambientOn: true, pageAmbientOn: true, discBubbleOn: true, discToolsOn: true, iconStyle: 'default', filterColor: '#2f8cff', themeAccent: '', themeAccent2: '', themeText: '', lyricColor: '', lyricSize: 18, closeAction: 'tray', perf: 'auto', autoUpdate: true, hwAccel: true, autoplay: true, resume: true, rememberVol: true, autoSwitchSource: true, autoSwitchScope: 'all', windowButtons: 'win', macWindowDots: false, visualBarWidth: 16, visualOpacity: 30, visualMotion: 'spectrum', skipIntroOn: false, skipIntroSec: 90, hotkeysOn: true, fadeMs: 0, eqOn: false, eqGains: [0,0,0,0,0,0,0,0,0,0], danmakuOn: true, danmakuApi: '', danmakuOpacity: 90, danmakuSize: 25, danmakuSpeed: 100, danmakuArea: 100, danmakuStroke: 'stroke', danmakuAntiBlock: true, danmakuFilter: 'all', danmakuBlock: '', customTheme: { accent: '#7c5cff', accent2: '#22d3ee', base: 'dark', bgImg: '', heroImg: '', bgSize: 100, heroSize: 100, bgPos: 'center', heroPos: 'center' } };
  function loadPrefs() {
    try {
      const p = { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem('vh-prefs') || '{}') || {}) };
      // 音频律动可见度统一：老版本 30% 太淡，抬到柔和的 52%（桌面/手机同源，避免过白刺眼）
      if (Number(p.visualOpacity) < 44 || Number(p.visualOpacity) === 45 || Number(p.visualOpacity) === 56 || Number(p.visualOpacity) === 78) p.visualOpacity = 52;
      p.customTheme = { ...DEFAULT_PREFS.customTheme, ...(p.customTheme || {}) };
      return p;
    } catch { return { ...DEFAULT_PREFS, customTheme: { ...DEFAULT_PREFS.customTheme } }; }
  }
  function savePrefs() {
    state.prefs._mxPrefsAt = Date.now();
    localStorage.setItem('vh-prefs', JSON.stringify(state.prefs));
    applyPrefs();
    // 外观/偏好落服务端 settings._prefs 与 client-sync，保证多端同步能带全字体颜色等设置
    try { api('/api/settings', { method: 'POST', body: { _prefs: state.prefs, theme: state.theme } }).catch(() => {}); } catch {}
    try { uploadClientState(); scheduleAutoSync(); } catch {}
    // 同步后台托盘偏好到服务端文件，供 Electron 主进程同步读取（close 事件不能 await）
    try { api('/api/prefs/close-action', { method: 'POST', body: { action: state.prefs.closeAction === 'quit' ? 'quit' : 'tray' } }).catch(() => {}); } catch {}
  }
  function applyPrefs() {
    const p = state.prefs || DEFAULT_PREFS;
    // 气泡特效默认开，但不再对 iOS 强制覆盖：性能与气泡特效分组里可随时关闭（先生 23:23）
    document.documentElement.classList.toggle('compact', !!p.compact);
    document.documentElement.classList.toggle('no-anim', !!p.noAnim);
    // iOS 26+ 原生底栏用系统 .glassEffect，但网页层必须保留 liquid：否则透明胶囊变主题色、气泡特效全部消失
    document.documentElement.classList.toggle('liquid', p.liquidGlass !== false);
    // 默认/自动/完整一律正常全画质全速（Windows/NAS/安卓/iOS 相同，先生 23:25）；
    // 限帧、降分辨率、简化气泡与减动画只在手动选择「轻量」时启用
    const autoLite = false;
    const effLite = p.perf === 'lite';
    document.documentElement.classList.toggle('perf-lite', effLite);
    state.effLite = effLite;   // 供频谱等 JS 动画降频使用
    window.__MX_PERF_LITE = effLite; // 供 webgl-ambient 在初始化时同步降档
    document.documentElement.classList.toggle('hw-accel', p.hwAccel !== false);
    const wb = p.windowButtons || (p.macWindowDots === true ? 'mac' : 'win');
    document.documentElement.classList.toggle('mac-dots', wb !== 'win');
    document.documentElement.classList.toggle('win-buttons-both', wb === 'both');
    document.documentElement.classList.toggle('win-buttons-win', wb === 'win');
    document.documentElement.style.setProperty('--filter-color', /^#[0-9a-fA-F]{6}$/.test(p.filterColor || '') ? p.filterColor : '#2f8cff');
    applyCustomTheme();
    // 全局主题色 / 文字色：对所有主题生效（放在 applyCustomTheme 之后，优先级更高）
    const root = document.documentElement;
    if (/^#[0-9a-fA-F]{6}$/.test(p.themeAccent || '')) {
      const a = p.themeAccent, a2 = p.themeAccent2 || a;
      root.style.setProperty('--accent', a);
      root.style.setProperty('--accent-2', a2);
      root.style.setProperty('--accent-soft', hexToRgba(a, state.theme === 'light' ? 0.14 : 0.2));
      root.style.setProperty('--accent-ink', isLightColor(a) ? '#0b0d14' : '#ffffff');
    }
    // 歌词高亮色：单独设置时用它，否则跟随当前主题色
    const lyricEl = /^#[0-9a-fA-F]{6}$/.test(p.lyricColor || '')
      ? p.lyricColor
      : (root.style.getPropertyValue('--accent') || getComputedStyle(root).getPropertyValue('--accent').trim() || '#ff6a3d');
    root.style.setProperty('--lyric-color', lyricEl.trim());
    // 歌词字号：用户可调（14~60px），默认18px
    const ls = Math.max(14, Math.min(60, Number(p.lyricSize) || 18));
    root.style.setProperty('--lyric-size', ls + 'px');
    if (/^#[0-9a-fA-F]{6}$/.test(p.themeText || '')) {
      root.style.setProperty('--text', p.themeText);
      root.style.setProperty('--text-2', hexToRgba(p.themeText, 0.78));
      root.style.setProperty('--muted', hexToRgba(p.themeText, 0.55));
    }
    applyIconStyle();
    // 偏好变化（含档案导入）后同步沉浸光景与工具栏显隐；DOM 未就绪时安全跳过
    if (typeof syncAmbient === 'function') try { syncAmbient(); } catch {}
    if (typeof applyDiscTools === 'function') try { applyDiscTools(); } catch {}
  }
  const ICON_STYLES = ['default', 'frost', 'liquid', 'black', 'black-frost', 'black-liquid'];
  const ICON_FILES = {
    'default': '/icon-256.png', 'frost': '/icon-frost.png', 'liquid': '/icon-liquid.png',
    'black': '/icon-black.png', 'black-frost': '/icon-black-frost.png', 'black-liquid': '/icon-black-liquid.png'
  };
  function applyIconStyle() {
    const raw = state.prefs && state.prefs.iconStyle;
    const style = ICON_STYLES.includes(raw) ? raw : 'default';
    const href = (ICON_FILES[style] || ICON_FILES['default']) + '?v=0.6.1';
    document.querySelectorAll('link[rel="icon"], link[rel="apple-touch-icon"]').forEach(l => { l.href = href; });
    document.querySelectorAll('.brand-mark img').forEach(img => { img.src = href; });
    $$('.icon-style-card').forEach(c => c.classList.toggle('active', c.dataset.iconstyle === style));
  }

  const INIT_PREFS = loadPrefs();
  const state = {
    theme: localStorage.getItem('vh-theme') || 'dark',
    prefs: INIT_PREFS,
    health: null,
    // 启动时默认栏位：设置里可自定义，未设置/无效值仍进影视
    mode: STARTUP_MODES.includes(INIT_PREFS.startupMode) ? INIT_PREFS.startupMode : 'video',
    sources: [],
    sourcesExpanded: false,
    primaryExpanded: false,
    selectedSources: new Set(), // 空 = 全部
    wd: '',
    items: [],
    stats: [],
    searching: false,
    detail: null,          // { item, data, sourceIdx, groupIdx }
    tasks: [],
    downloadDir: '',
    shareDir: localStorage.getItem('mx-share-dir') || '',
    maxConcurrent: 2,
    ffmpeg: null,
    playing: null,         // { url, title, sourceId }
    playerSpeed: Number(localStorage.getItem('vh-player-speed')) || 1,
    playerHls: null,
    playToken: 0,          // 每次 playMedia 递增，用于忽略旧播放器的残留错误事件
    autoSwitch: { active: false, tried: new Set(), count: 0, max: 12, timer: null, label: '', notified: false },
    pollTimer: null,
    srcEditId: null,
    rank: { source: 'douban', type: 'tv', list: [], loading: false, updatedAt: 0, sources: null },
    favorites: [], history: [],
    discover: { meta: null, items: [], page: 1, hasMore: false, loading: false, filters: { sort: 'trending', genre: '全部', area: '全部', year: '全部', kind: '全部' }, aiBusy: false, aiMode: false },
    live: { tab: 'cctv', channels: [], stations: [], current: null },
    library: { tab: 'video', files: [], dir: '' },
    pendingResume: null,
    music: {
      wd: '', items: [], total: 0, loading: false,
      scripts: [], platforms: {}, qualitys: ['128k', '320k', 'flac'],
      // iOS WKWebView 通过自定义 scheme 拉 20~55MB 无损流易被 AVFoundation 误判中断；
      // iOS 壳首次默认 320k（仍可手动选 FLAC，代理已按文件魔数修正 MIME），其余端保持 FLAC
      quality: localStorage.getItem('vh-music-quality') || (typeof window.__mxSystemGlass !== 'undefined' ? '320k' : 'flac'),
      platform: (() => { const p = localStorage.getItem('vh-music-platform'); return p && p !== 'all' ? p : 'kw'; })(),
      mode: localStorage.getItem('vh-music-mode') || 'lx',   // lx | xinghai（顶层音乐模式）
      visualOn: localStorage.getItem('mx-visual-on') === '1', // 音频显示开关：记住用户选择，不随关页/切歌关闭
      fav: loadMusicFav(), view: 'search', viewList: null, queue: [], queueIdx: -1, lyric: null,
      karaokeOn: localStorage.getItem('mx-karaoke') !== '0', appleLyric: localStorage.getItem('mx-apple-lyric') === '1',
      playlists: [], playlistId: '', plTracks: [], plName: '',
      playingIdx: -1, playingUrl: '', playingQuality: '', playingTrack: null
    }
  };

  const MUSIC_TAGS = ['晴天', '告白气球', '稻香', '七里香', '起风了', '孤勇者', '演员', '夜曲'];

  const DEFAULT_TAGS = ['庆余年', '流浪地球', '进击的巨人', '三体', '葬送的芙莉莲', '奥本海默', '繁花', '咒术回战'];

  const DEFAULT_SLOGANS = [
    '把片源，收进一个港湾',
    '喝得再醉，太阳还是出来了',
    '夜空中最亮的星',
    '喔  我爱你',
    '你说你不想在这里',
    '我也不想在这里'
  ];
  let sloganTimer = null, sloganIdx = -1;
  function renderSlogan(text) {
    const sub = $('.brand-sub'), title = $('.hero-title');
    if (sub) sub.textContent = text;
    if (title) {
      const m = String(text).match(/^([^，,]+[，,])\s*(.+)$/);
      title.innerHTML = m ? `${esc(m[1])}<em>${esc(m[2])}</em>` : `<em>${esc(text)}</em>`;
    }
  }
  function nextSlogan(fade) {
    const arr = (state.slogans && state.slogans.length) ? state.slogans : DEFAULT_SLOGANS;
    let i = arr.length > 1 ? Math.floor(Math.random() * arr.length) : 0;
    if (arr.length > 1 && i === sloganIdx) i = (i + 1) % arr.length;
    sloganIdx = i;
    renderSlogan(arr[i]);
    if (fade !== false) {
      const t = $('.hero-title');
      if (t) { t.classList.remove('slogan-fade'); void t.offsetWidth; t.classList.add('slogan-fade'); }
    }
  }
  function applySlogans(list) {
    const arr = (Array.isArray(list) ? list : []).map(x => String(x || '').trim()).filter(Boolean).slice(0, 30);
    state.slogans = arr.length ? arr : DEFAULT_SLOGANS.slice();
    if (sloganTimer) { clearInterval(sloganTimer); sloganTimer = null; }
    nextSlogan(false);
    if (state.slogans.length > 1) sloganTimer = setInterval(() => { if (document.visibilityState === 'visible') nextSlogan(true); }, 9000);
  }

  /* ---------------- 工具 ---------------- */
  function esc(s) {
    return String(s == null ? '' : s).replace(/[&<>"']/g, c => ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' }[c]));
  }
  function escAttr(s) { return esc(s).replace(/\n/g, ' '); }
  function fmtSize(n) {
    n = Number(n) || 0;
    if (n < 1024) return n + ' B';
    if (n < 1048576) return (n / 1024).toFixed(1) + ' KB';
    if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB';
    return (n / 1073741824).toFixed(2) + ' GB';
  }
  function fmtSpeed(n) {
    n = Number(n) || 0;
    if (n <= 0) return '';
    return fmtSize(n) + '/s';
  }
  function proxyImg(url) { return url ? '/api/proxy/image?url=' + enc(url) : ''; }

  let toastTimer = null;
  function toast(msg, ms = 2400) {
    const el = $('#toast');
    el.textContent = msg;
    el.hidden = false;
    requestAnimationFrame(() => el.classList.add('show'));
    clearTimeout(toastTimer);
    toastTimer = setTimeout(() => {
      el.classList.remove('show');
      setTimeout(() => { el.hidden = true; }, 300);
    }, ms);
  }

  async function api(path, opts = {}) {
    const res = await fetch(path, {
      headers: { 'Content-Type': 'application/json' },
      ...opts,
      body: opts.body ? JSON.stringify(opts.body) : undefined
    });
    let data = null;
    try { data = await res.json(); } catch {}
    if (!res.ok || (data && data.ok === false)) {
      throw new Error((data && data.error) || `请求失败 (${res.status})`);
    }
    return data;
  }

  /* ---------------- 切页打断：离开栏位立即中止该栏进行中的搜索/加载 ---------------- */
  let navSeq = 0;
  const navAborts = new Set();
  function navTask() {
    const gen = navSeq;
    const ctrl = new AbortController();
    navAborts.add(ctrl);
    return { gen, ctrl, done: () => navAborts.delete(ctrl), stale: () => gen !== navSeq };
  }
  function abortNavTasks() {
    navSeq++;
    for (const c of navAborts) { try { c.abort(); } catch {} }
    navAborts.clear();
    const sug = $('#musicSuggest'); if (sug) sug.hidden = true;
  }
  function isNavStale(e) { return !!(e && (e.navStale || e.name === 'AbortError')); }
  async function navApi(path, opts = {}, mode) {
    const t = navTask();
    try {
      const data = await api(path, { ...opts, signal: t.ctrl.signal });
      if (t.stale() || (mode && state.mode !== mode)) throw Object.assign(new Error('已切换栏位'), { navStale: true });
      return data;
    } finally { t.done(); }
  }

  /* ---------------- 主题 ---------------- */
  function applyTheme(t) {
    if (!['dark', 'light', 'eva', 'custom'].includes(t)) t = 'dark';
    const themeChanged = document.documentElement.getAttribute('data-theme') !== t;
    state.theme = t;
    document.documentElement.setAttribute('data-theme', t);
    localStorage.setItem('vh-theme', t);
    if (themeChanged && window.__mxSyncBooted) {
      try {
        state.prefs._mxPrefsAt = Date.now();
        localStorage.setItem('vh-prefs', JSON.stringify(state.prefs));
        uploadClientState(); scheduleAutoSync();
      } catch {}
    }
    if (t === 'custom' && typeof applyCustomTheme === 'function') applyCustomTheme();
    const ctBox0 = document.getElementById('customThemeBox');
    if (ctBox0) ctBox0.classList.toggle('show', t === 'custom');
    $$('[data-theme-btn]').forEach(b => b.classList.toggle('active', b.dataset.themeBtn === t));
    $$('[data-theme-card]').forEach(b => b.classList.toggle('active', b.dataset.themeCard === t));
    const meta = $('meta[name="theme-color"]');
    if (meta) meta.setAttribute('content', t === 'light' ? '#f3f4f8' : t === 'eva' ? '#0d0817' : '#0a0c11');
  }

  /* ---------------- 图片错误处理 ---------------- */
  window.__imgErr = function (img) {
    const raw = img.dataset.raw;
    if (raw && !img.dataset.retried) {
      img.dataset.retried = '1';
      img.src = proxyImg(raw);
      return;
    }
    img.style.display = 'none';
    const fb = img.parentElement && img.parentElement.querySelector('.p-fallback');
    if (fb) fb.style.display = 'flex';
  };
  window.__imgOk = function (img) {
    img.classList.add('loaded');
    const fb = img.parentElement && img.parentElement.querySelector('.p-fallback');
    if (fb) fb.style.display = 'none';
  };

  /* ---------------- 源 ---------------- */
  async function loadSources() {
    try {
      const data = await api('/api/sources');
      state.sources = data.sources || [];
      renderSourceChips();
      renderSourceList();
    } catch (e) { toast('加载片源失败：' + e.message); }
  }

  function srcTier(s) {
    if (!s) return 0;
    const nm = String(s.name || '');
    if (/PandaTv/i.test(nm)) return 3;
    if (s.type === 'cupfox' || /茶杯狐/.test(nm)) return 2;
    if (s.type === 'kazumi') return 1;
    return 0;
  }
  function renderSourceChips() {
    const bar = $('#sourceBar');
    const wrap = $('#sourceChips');
    if (!state.sources.length || ['music', 'discover', 'live', 'fav', 'history', 'library'].includes(state.mode)) { bar.hidden = true; return; }
    bar.hidden = false;
    const allActive = state.selectedSources.size === 0;
    const primary = state.sources.filter(x => srcTier(x) > 0);
    const backup = state.sources.filter(x => srcTier(x) === 0);
    const backupAll = state.sourcesExpanded;
    const primaryAll = state.primaryExpanded;
    const chipHtml = x => `<button class="chip ${state.selectedSources.has(x.id) ? 'active' : ''}" data-src="${esc(x.id)}" title="${esc(x.name)}"><span class="chip-dot"></span>${esc(x.name)}${x.enabled === false ? ' <span class="chip-count">已停用</span>' : ''}</button>`;
    let html = `<button class="chip all ${allActive ? 'active' : ''}" data-src="__all__">全部片源 <span class="chip-count">${state.sources.filter(x => x.enabled !== false).length}</span></button>`;
    html += `<span class="chip-group-label">主源 · PandaTV / 茶杯狐 / Kazumi（${primary.length}）</span>`;
    const primaryShown = primaryAll ? primary : primary.slice(0, 6);
    for (const x of primaryShown) html += chipHtml(x);
    if (primary.length > 6) {
      html += `<button class="chip src-chip-more" data-src-toggle-primary="1">${primaryAll ? '收起主源 ▲' : '展开全部 ' + primary.length + ' 个主源 ▼'}</button>`;
    }
    html += `<span class="chip-group-label">备用源（${backup.length}）</span>`;
    const showList = backupAll ? backup : backup.slice(0, 6);
    for (const x of showList) {
      const on = state.selectedSources.has(x.id);
      html += `<button class="chip ${on ? 'active' : ''}" data-src="${esc(x.id)}" title="${esc(x.name)}"><span class="chip-dot"></span>${esc(x.name)}${x.enabled === false ? ' <span class="chip-count">已停用</span>' : ''}</button>`;
    }
    if (backup.length > 6) {
      html += `<button class="chip src-chip-more" data-src-toggle="1">${backupAll ? '收起备用源 ▲' : '展开全部 ' + backup.length + ' 个备用源 ▼'}</button>`;
    }
    wrap.innerHTML = html;
  }

  /* ---------------- 搜索 ---------------- */
  function renderSkeletons(n = 12) {
    const grid = $('#grid');
    grid.innerHTML = Array.from({ length: n }).map(() => `
      <div class="card sk-card">
        <div class="poster"></div>
        <div class="sk-line"></div>
        <div class="sk-line short"></div>
      </div>`).join('');
  }

  function posterCard(item, idx) {
    const srcCount = item.sources ? item.sources.length : 1;
    const initial = (item.name || '?').trim().charAt(0);
    return `
      <article class="card" data-idx="${idx}" style="animation-delay:${Math.min(idx, 14) * 26}ms">
        <div class="poster">
          ${item.pic ? `<img src="${escAttr(item.pic)}" data-raw="${escAttr(item.pic)}" loading="lazy" alt="" onload="__imgOk(this)" onerror="__imgErr(this)">` : ''}
          <div class="p-fallback" style="${item.pic ? 'display:none' : ''}">
            <b>${esc(initial)}</b>
            <svg viewBox="0 0 24 24" width="22" height="22"><path d="M4 5h16v14H4z" fill="none" stroke="currentColor" stroke-width="1.5"/><path d="M10 9.5v5l4.5-2.5z" fill="currentColor"/></svg>
            <span>暂无封面</span>
          </div>
          <button type="button" class="p-fav ${isFavorite(item) ? 'on' : ''}" data-cfav="${idx}" title="${isFavorite(item) ? '取消收藏' : '收藏'}">♥</button>
          <div class="p-badges">
            ${srcCount > 1 ? `<span class="p-badge multi">${srcCount}源</span>` : '<span></span>'}
            ${item.year ? `<span class="p-badge">${esc(item.year)}</span>` : ''}
          </div>
          <span class="p-play"><svg viewBox="0 0 24 24" width="22" height="22"><path d="M8 5.5v13l11-6.5z" fill="currentColor"/></svg></span>
          ${item.remarks ? `<span class="p-remarks">${esc(item.remarks)}</span>` : ''}
        </div>
        <div class="card-meta">
          <div class="card-title" title="${escAttr(item.name)}">${esc(item.name)}</div>
          <div class="card-sub">
            <span class="src">${esc(item.sourceName || '')}</span>
            ${item.type ? `<span class="sep">·</span><span>${esc(item.type)}</span>` : ''}
            ${item.area ? `<span class="sep">·</span><span>${esc(item.area)}</span>` : ''}
          </div>
        </div>
      </article>`;
  }

  function renderResults() {
    if (state.mode !== 'video') return; // 已切去其他栏位：绝不让晚到的影视结果顶出来
    const results = $('#results');
    const empty = $('#empty');
    const grid = $('#grid');

    if (!state.items.length) {
      results.hidden = true;
      empty.hidden = false;
      $('#emptyTitle').textContent = `没有找到「${state.wd}」`;
      const errs = state.stats.filter(s => s.error);
      $('#emptyDesc').textContent = errs.length === state.stats.length && state.stats.length
        ? '所有片源都请求失败：' + errs.map(s => `${s.name}（${s.error}）`).join('；')
        : '换个关键词试试，或者去「设置 → 片源管理」添加更多源。';
      return;
    }
    empty.hidden = true;
    results.hidden = false;
    // 增量渲染：首批 60 条，滚动到底部再追加，避免万条结果一次性 innerHTML 卡死
    const PAGE = 60;
    state.renderLimit = Math.min(PAGE, state.items.length);
    grid.innerHTML = state.items.slice(0, state.renderLimit).map(posterCard).join('');
    if (!grid._scrollBound) {
      grid._scrollBound = true;
      window.addEventListener('scroll', () => {
        if (state.mode !== 'video' || !grid._scrollBound) return;
        if ((state.renderLimit || 0) >= (state.items || []).length) return;
        if (window.innerHeight + window.scrollY < document.body.scrollHeight - 600) return;
        state.renderLimit = Math.min((state.renderLimit || 0) + PAGE, state.items.length);
        grid.insertAdjacentHTML('beforeend', state.items.slice((state.renderLimit - PAGE), state.renderLimit).map(posterCard).join(''));
      }, { passive: true });
    }

    const totalMs = state.stats.length ? Math.max(...state.stats.map(s => s.ms || 0)) : 0;
    const shN = (state.shorts || []).length;
    $('#resultInfo').innerHTML = `「<span class="kw">${esc(state.wd)}</span>」找到 <b>${state.items.length}</b> 部影片${shN ? ` <span style="color:var(--muted);font-size:12px">（短剧 ${shN} 部已单独归类，可在「发现 → 频道 → 短剧」查看）</span>` : ''} <span style="color:var(--muted);font-size:12px">· 耗时 ${(totalMs / 1000).toFixed(1)}s</span>`;
    // 源状态默认收起：只显示摘要，点「详情」才展开那一长串标签（先生反馈刷屏）
    const okN = state.stats.filter(s => !s.error).length;
    const errN = state.stats.filter(s => s.error).length;
    const pills = state.stats.map(s => s.error
      ? `<span class="stat-pill err" title="${escAttr(s.error)}"><i></i>${esc(s.name)} · ${esc(s.error)}</span>`
      : `<span class="stat-pill"><i></i>${esc(s.name)} · ${s.count} · ${s.ms}ms</span>`
    ).join('');
    $('#resultStats').innerHTML = `<details class="stats-details">
      <summary class="stats-summary"><span class="stats-ok">● ${okN} 成功</span>${errN ? `<span class="stats-err">● ${errN} 失败</span>` : ''}<span class="stats-more">详情 ▾</span></summary>
      <div class="stats-body">${pills}</div>
    </details>`;
  }

  let searchCtrl = null;
  let searchSeq = 0;
  let searchSlowTimer = null;
  async function doSearch(wd) {
    wd = String(wd || '').trim();
    if (!wd) { toast('请输入关键词'); return; }
    if (state.mode === 'music') { musicSearch(wd); return; }
    if (state.mode === 'rank') setMode('video');
    state.pendingVideoWd = '';
    state.wd = wd;
    $('#searchInput').value = wd;
    updateClearBtn();
    saveHistory(wd);
    $('#hero').hidden = true;
    const results = $('#results');
    const empty = $('#empty');
    empty.hidden = true;
    results.hidden = false;
    $('#resultInfo').innerHTML = `正在搜索「<span class="kw">${esc(wd)}</span>」…`;
    $('#resultStats').innerHTML = '';
    renderSkeletons();
    window.scrollTo({ top: 0, behavior: 'smooth' });

    const q = new URLSearchParams({ wd });
    if (state.selectedSources.size) q.set('sources', [...state.selectedSources].join(','));
    const seq = ++searchSeq;
    if (searchCtrl) { try { searchCtrl.abort(); } catch {} }
    searchCtrl = new AbortController();
    const ctrl = searchCtrl;
    navAborts.add(ctrl);
    clearTimeout(searchSlowTimer);
    searchSlowTimer = setTimeout(() => {
      if (seq === searchSeq && state.mode === 'video') $('#resultInfo').innerHTML = `正在搜索「<span class="kw">${esc(wd)}</span>」… 慢源等待中，即将出结果`;
    }, 3200);
    try {
      const data = await api('/api/search?' + q.toString(), { signal: ctrl.signal });
      clearTimeout(searchSlowTimer);
      navAborts.delete(ctrl);
      if (ctrl === searchCtrl) searchCtrl = null;
      if (seq !== searchSeq || state.mode !== 'video') return;
      state.items = data.items || [];
      state.shorts = data.shorts || [];
      state.stats = data.stats || [];
      renderResults();
    } catch (e) {
      clearTimeout(searchSlowTimer);
      navAborts.delete(ctrl);
      if (ctrl === searchCtrl) searchCtrl = null;
      if (e.name === 'AbortError' || seq !== searchSeq) return;
      if (state.mode !== 'video') return;
      state.items = []; state.stats = [];
      results.hidden = true;
      empty.hidden = false;
      $('#emptyTitle').textContent = '搜索失败';
      $('#emptyDesc').textContent = e.message;
    }
  }

  /* ---------------- 搜索历史 ---------------- */
  function getHistory() {
    try { return JSON.parse(localStorage.getItem('vh-history') || '[]'); } catch { return []; }
  }
  function getHiddenTags() {
    try { return JSON.parse(localStorage.getItem('vh-hidden-tags') || '[]'); } catch { return []; }
  }
  function saveHistory(wd) {
    let h = getHistory().filter(x => x !== wd);
    h.unshift(wd); h = h.slice(0, 10);
    localStorage.setItem('vh-history', JSON.stringify(h));
    // 重新搜索某个词时，把它从隐藏列表移除，让它重新出现
    try { localStorage.setItem('vh-hidden-tags', JSON.stringify(getHiddenTags().filter(x => x !== wd))); } catch {}
    renderHeroTags();
    uploadClientState();
  }
  function renderHeroTags() {
    const h = getHistory();
    const hidden = getHiddenTags();
    // 搜索历史在前、默认热词在后；隐藏过的不再显示；每个词都能 X（先生要求手机端不再只能删几个）
    const tags = [...new Set([...h, ...DEFAULT_TAGS])].filter(t => !hidden.includes(t)).slice(0, 10);
    $('#heroTags').innerHTML = tags.map(t => `<span class="tag-wrap"><button class="tag" data-wd="${escAttr(t)}">${esc(t)}</button><button class="tag-rm" data-rmwd="${escAttr(t)}" title="移除这个词（到设置里可恢复默认热词）" aria-label="移除">×</button></span>`).join('');
  }

  /* ---------------- 详情 ---------------- */
  function openDrawer(id) {
    const el = $('#' + id);
    el.classList.add('open');
    el.setAttribute('aria-hidden', 'false');
  }
  function closeDrawer(id) {
    const el = $('#' + id);
    el.classList.remove('open');
    el.setAttribute('aria-hidden', 'true');
  }

  async function openDetail(item) {
    resetAutoSwitch();          // 打开新影片 = 新一轮，清空上一部片的换源记录
    state.detail = { item, data: null, sourceIdx: 0, groupIdx: 0 };
    openDrawer('detailDrawer');
    renderDetailLoading(item);
    await loadDetailForSource(0);
  }

  function renderDetailLoading(item) {
    $('#detailBody').innerHTML = `
      <div class="detail-hero">
        ${item.pic ? `<div class="detail-bg" style="background-image:url('${escAttr(item.pic)}')"></div>` : ''}
        <div class="detail-poster">${item.pic ? `<img src="${escAttr(item.pic)}" data-raw="${escAttr(item.pic)}" alt="" onload="__imgOk(this)" onerror="__imgErr(this)">` : ''}<div class="p-fallback" style="${item.pic ? 'display:none' : ''}"><b>${esc((item.name || '?').charAt(0))}</b></div></div>
        <div class="detail-info">
          <h2 class="detail-title">${esc(item.name)}</h2>
          <div class="detail-meta">${item.year ? `<span class="meta-pill">${esc(item.year)}</span>` : ''}${item.type ? `<span class="meta-pill">${esc(item.type)}</span>` : ''}${item.area ? `<span class="meta-pill">${esc(item.area)}</span>` : ''}</div>
          <p class="detail-desc">${esc(item.desc || '正在从片源获取详情…')}</p>
        </div>
      </div>
      <div class="detail-loading"><div class="spinner"></div>正在获取播放地址…</div>`;
  }

  async function loadDetailForSource(idx) {
    const d = state.detail;
    if (!d) return;
    const gen = navSeq;
    const src = d.item.sources[idx];
    if (!src) return;
    d.sourceIdx = idx;
    d.groupIdx = 0;
    const body = $('#detailBody');
    const loadingEl = body.querySelector('.detail-loading');
    if (loadingEl) loadingEl.innerHTML = '<div class="spinner"></div>正在获取播放地址…';
    try {
      const data = await navApi(`/api/detail?sourceId=${enc(src.sourceId)}&vodId=${enc(src.vodId)}`);
      const dt = data.detail;
      const noPlay = !dt || !Array.isArray(dt.groups) || !dt.groups.some(g => (g.episodes || []).some(ep => ep.playable));
      if (noPlay && gen === navSeq && idx + 1 < d.item.sources.length) { toast(`「${src.sourceName}」无可用播放地址，自动尝试下一个源…`); return loadDetailForSource(idx + 1); }
      d.data = dt;
      renderDetail();
      enrichDoubanMeta(d.item.name || dt.name);
      const pr = state.pendingResume;
      if (pr && String(pr.vodId) === String(d.item.vodId) && String(pr.sourceId) === String(d.data.sourceId)) {
        state.pendingResume = null;
        const groups = d.data.groups || [];
        if (groups.length) {
          const eps = groups[0].episodes || [];
          const ei = Math.min(Math.max(0, Number(pr.epIdx) || 0), eps.length - 1);
          if (eps[ei]) { state.pendingSeek = Number(pr.progress) || 0; setTimeout(() => { closeDrawer('detailDrawer'); openPlayer(eps[ei], ei); }, 200); }
        }
      }
    } catch (e) {
      if (isNavStale(e) || gen !== navSeq) return; // 已切去其他栏位：不再写详情、不再换源
      // 尝试下一个源
      if (idx + 1 < d.item.sources.length) {
        toast(`「${src.sourceName}」获取失败，尝试下一个源…`);
        return loadDetailForSource(idx + 1);
      }
      body.innerHTML = `
        <div class="detail-hero">
          <div class="detail-poster"><div class="p-fallback"><b>!</b></div></div>
          <div class="detail-info">
            <h2 class="detail-title">${esc(d.item.name)}</h2>
            <p class="detail-desc">获取详情失败：${esc(e.message)}</p>
            <button class="mini-btn" id="detailRetryBtn">重试</button>
          </div>
        </div>`;
      const btn = $('#detailRetryBtn');
      if (btn) btn.onclick = () => loadDetailForSource(idx);
    }
  }

  // 豆瓣元数据增强：评分与年份补进详情页（插件库可关，失败静默）
  async function enrichDoubanMeta(name) {
    if (!name) return;
    try {
      const r = await api('/api/meta/douban?q=' + enc(name));
      if (!r.ok || !r.list || !r.list.length) return;
      const hit = r.list[0];
      const el = $('#doubanMeta');
      if (!el || !state.detail || String(state.detail.item.name || state.detail.data.name) !== String(name)) return;
      el.hidden = false;
      el.textContent = '豆瓣 ' + (hit.title || name) + (hit.year ? ' · ' + hit.year : '');
      el.title = hit.url || '';
    } catch {}
  }

  function renderDetail() {
    const d = state.detail;
    if (!d || !d.data) return;
    const v = d.data;
    const groups = v.groups && v.groups.length ? v.groups : [];
    const group = groups[d.groupIdx];
    const totalEps = groups.reduce((n, g) => n + g.episodes.length, 0);

    const sourceSwitch = d.item.sources.length > 1 ? `
      <div class="detail-source-line">
        <span>片源：</span>
        ${d.item.sources.map((s, i) => `<button class="src-switch-btn ${i === d.sourceIdx ? 'current' : ''}" data-detail-src="${i}">${esc(s.sourceName)}</button>`).join('')}
      </div>` : '';

    const tabs = groups.map((g, i) => `<button class="group-tab ${i === d.groupIdx ? 'active' : ''}" data-group="${i}">${esc(g.from)} <span style="opacity:.65">· ${g.episodes.length}</span></button>`).join('');

    const eps = group ? group.episodes : [];
    const epHtml = eps.map((ep, i) => ep.playable
      ? `<div class="ep-btn" data-ep="${i}" role="button" tabindex="0">
           <span class="ep-name" title="${escAttr(ep.name)}">${esc(ep.name)}</span>
           <button class="ep-dl" data-ep-dl="${i}" title="下载本集">
             <svg viewBox="0 0 24 24" width="14" height="14"><path d="M12 4v10m0 0l-3.5-3.5M12 14l3.5-3.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg>
           </button>
         </div>`
      : `<div class="ep-btn disabled" title="该地址不是可直接播放的链接"><span class="ep-name">${esc(ep.name)}</span></div>`
    ).join('');

    $('#detailBody').innerHTML = `
      <div class="detail-hero">
        ${v.pic ? `<div class="detail-bg" style="background-image:url('${escAttr(v.pic)}')"></div>` : ''}
        <div class="detail-poster">
          ${v.pic ? `<img src="${escAttr(v.pic)}" data-raw="${escAttr(v.pic)}" alt="" onload="__imgOk(this)" onerror="__imgErr(this)">` : ''}
          <div class="p-fallback" style="${v.pic ? 'display:none' : ''}"><b>${esc((v.name || '?').charAt(0))}</b><span>暂无封面</span></div>
        </div>
        <div class="detail-info">
          <h2 class="detail-title">${esc(v.name)}</h2>
          <div class="detail-meta" id="detailMeta">
            <span class="meta-pill accent">${esc(v.sourceName || '')}</span>
            <span class="meta-pill douban-meta" id="doubanMeta" hidden></span>
            ${v.score ? `<span class="meta-pill accent">★ ${esc(v.score)}</span>` : ''}
            ${v.year ? `<span class="meta-pill">${esc(v.year)}</span>` : ''}
            ${v.type ? `<span class="meta-pill">${esc(v.type)}</span>` : ''}
            ${v.area ? `<span class="meta-pill">${esc(v.area)}</span>` : ''}
            ${v.remarks ? `<span class="meta-pill">${esc(v.remarks)}</span>` : ''}
            ${v.updatedAt ? `<span class="meta-pill">${esc(v.updatedAt)}</span>` : ''}
          </div>
          ${v.desc ? `<p class="detail-desc" title="${escAttr(v.desc)}">${esc(v.desc)}</p>` : ''}
          ${v.director ? `<p class="detail-desc" style="-webkit-line-clamp:1;margin-bottom:6px">导演：${esc(v.director)}</p>` : ''}
          ${v.actor ? `<p class="detail-desc" style="-webkit-line-clamp:2">主演：${esc(v.actor)}</p>` : ''}
          <div class="detail-actions">
            <button type="button" class="mini-btn ghost ${isFavorite(d.item) || isFavorite(v) ? 'on fav-btn' : ''}" data-detail-fav="1">♥ ${isFavorite(d.item) || isFavorite(v) ? '已收藏' : '收藏'}</button>
            <button type="button" class="mini-btn ghost" data-detail-hist="1">🕘 观看历史</button>
          </div>
          ${sourceSwitch}
        </div>
      </div>
      ${groups.length ? `
        <div class="group-tabs">${tabs}</div>
        <div class="ep-head">
          <div class="ep-head-title">共 ${eps.length} 集 · 点击剧集在线播放，点右侧 <svg viewBox="0 0 24 24" width="12" height="12" style="vertical-align:-1px"><path d="M12 4v10m0 0l-3.5-3.5M12 14l3.5-3.5M5 19h14" fill="none" stroke="currentColor" stroke-width="2.2" stroke-linecap="round" stroke-linejoin="round"/></svg> 下载</div>
          <button class="mini-btn primary" id="dlGroupBtn">下载本线路全部（${eps.filter(e => e.playable).length}）</button>
        </div>
        <div class="ep-grid">${epHtml}</div>
      ` : `<div class="detail-loading">该片源暂未提供可播放地址（共 ${totalEps} 集）。<br>可以切换上面的其他片源，或在聚合结果里找别的条目。</div>`}
    `;
  }

  function currentEpisode(epIdx) {
    const d = state.detail;
    if (!d || !d.data) return null;
    const g = d.data.groups[d.groupIdx];
    if (!g) return null;
    return g.episodes[epIdx];
  }

  function episodeTitle(ep, epIdx) {
    const d = state.detail;
    const v = d.data;
    const multi = v.groups[d.groupIdx].episodes.length > 1;
    return `${v.name}${multi ? ' - ' + ep.name : ''}`;
  }

  /* ---------------- 播放器 ---------------- */
  function cleanupPlayer() {
    const video = $('#video');
    srStop();
    const a = state.autoSwitch;
    if (a && a.timer) { clearTimeout(a.timer); a.timer = null; }
    state.playToken++;                 // 让旧播放器残留的 error 事件失效
    video.onerror = null; video.oncanplay = null; video.onplaying = null; video.onwaiting = null;
    if (state.playerHls) { try { state.playerHls.destroy(); } catch {} state.playerHls = null; }
    try { video.pause(); } catch {}
    video.removeAttribute('src');
    try { video.load(); } catch {}
  }

  function playMedia(mediaUrl, ref) {
    const video = $('#video');
    cleanupPlayer();
    dmStop();
    video.dataset.volProg = '1';
    try { video.volume = getSavedVolume(); } catch {}
    const token = ++state.playToken;
    const refQ = ref ? '&ref=' + enc(ref) : '';
    // 本地下载库文件走 /api/library/stream?file=...，不是远程 m3u8，必须原生直播
    const looksLikeFile = /\/api\/library\/stream\?/i.test(mediaUrl) || /\.(mp4|mkv|webm|mov|flv|avi|m4v|ts)(\?|#|$)/i.test(mediaUrl);
    const hlsUrl = '/api/proxy/hls?url=' + enc(mediaUrl) + refQ;
    const streamUrl = '/api/proxy/stream?url=' + enc(mediaUrl) + refQ;
    let fellBack = false;

    const onReady = () => $('#playerLoading').classList.add('hide');
    video.oncanplay = () => { onReady(); markPlaySuccess(token); };
    video.onplaying = () => { onReady(); markPlaySuccess(token); };
    video.onwaiting = () => { $('#playerLoading').classList.remove('hide'); $('#playerLoading').textContent = '正在缓冲…'; };
    video.onerror = () => { if (token === state.playToken) handlePlayFailure(token, '视频加载出错'); };
    // 长时间拉不到流（代理挂起 / 源站无响应）也视为失败，交给自动换源
    const a = state.autoSwitch;
    if (a && a.timer) clearTimeout(a.timer);
    // 关闭「打开即可播放」时不启用看门狗，避免用户没点播放就被判定失败
    if ((state.prefs || {}).autoplay !== false) {
      a.timer = setTimeout(() => { if (token === state.playToken) handlePlayFailure(token, '长时间无法缓冲'); }, 16000);
    }

    const startNative = (src) => {
      video.src = src;
      attachPlayerState(video, mediaUrl);
      if ((state.prefs || {}).autoplay !== false) { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
    };

    if (!looksLikeFile && window.Hls && Hls.isSupported()) {
      const hls = new Hls({
        maxBufferLength: 30, enableWorker: true, lowLatencyMode: false,
        capLevelToPlayerSize: false,          // 不按窗口大小砍画质
        abrEwmaDefaultEstimate: 12000000,     // 起步按高速带宽估算，避免从低码率慢慢爬
        abrBandWidthFactor: 0.95,
        abrBandWidthUpFactor: 0.7
      });
      state.playerHls = hls;
      // 多音轨：清单解析后按轨数显示切换按钮
      hls.on(Hls.Events.MANIFEST_PARSED, () => {
        // 默认锁定最高画质档，避免 ABR 保守策略把源站 1080P 降成 720P
        if (hls.levels && hls.levels.length > 1) {
          hls.currentLevel = (state.prefs || {}).videoQuality === 'auto' ? -1 : hls.levels.length - 1;
        }
        const atBtn = $('#biliAudioTrackBtn');
        if (atBtn) atBtn.hidden = !(hls.audioTracks && hls.audioTracks.length > 1);
        const menu = $('#biliAudioTrackMenu'); if (menu) { menu.hidden = true; menu.dataset.built = ''; }
        const skip = $('#biliSkipIntro');
        if (skip) {
          skip.hidden = false; // 常显：现在它是"片头设置"入口，不随开关隐藏
          // 智能识别：识别到片头标记时更新提示 + 同步面板秒数
          detectIntroOutro(hlsUrl).then(r => {
            if (!r.detected) return;
            if (skip) skip.title = r.intro ? ('跳过片头 ' + r.intro + ' 秒（HLS 智能识别）') : '跳过片尾';
            const sec = $('#bspSec'), note = $('#bspNote');
            if (r.intro && sec) sec.value = Math.max(5, Math.min(600, r.intro));
            if (note) note.textContent = r.intro
              ? `HLS 智能识别：片头 ${r.intro} 秒（已自动填入）`
              : '已识别片尾标记，可用「立即跳过片头」按钮';
          });
        }
      });
      hls.on(Hls.Events.ERROR, (evt, data) => {
        if (token !== state.playToken || !data.fatal) return;
        if (data.type === Hls.ErrorTypes.NETWORK_ERROR && !fellBack) {
          fellBack = true;
          try { hls.destroy(); } catch {}
          state.playerHls = null;
          startNative(streamUrl);
        } else {
          try { hls.destroy(); } catch {}
          state.playerHls = null;
          handlePlayFailure(token, '线路解析失败');
        }
      });
      hls.loadSource(hlsUrl);
      hls.attachMedia(video);
    } else if (video.canPlayType('application/vnd.apple.mpegurl') && !looksLikeFile) {
      startNative(hlsUrl);
    } else {
      startNative(streamUrl);
    }
    loadDanmakuForCurrent();
  }

  /* ---------------- 智能片头/片尾识别（解析 HLS EXTINF 标记） ---------------- */
  let introOutro = { intro: 0, outro: 0, detected: false };
  async function detectIntroOutro(url) {
    introOutro = { intro: 0, outro: 0, detected: false };
    if (!url || !/m3u8/i.test(url)) return introOutro;
    try {
      const r = await fetch(url, { signal: AbortSignal.timeout(6000) });
      if (!r.ok) return introOutro;
      const text = await r.text();
      // 显式标记优先：#EXT-X-INTRO-START / INTRO-END / OUTRO-START 等
      const num = (re) => { const m = text.match(re); return m ? Math.max(0, Number(m[1]) || 0) : 0; };
      let intro = num(/#EXT-X-INTRO-START:?([\d.]+)/i) || num(/#EXT-X-INTRO:[\d.]*,?([\d.]+)/i);
      let outro = num(/#EXT-X-OUTRO-START:?([\d.]+)/i);
      // 无显式标记：按 EXTINF 分段累计，片头取前 3 段时长（常见片头 60~120s）
      if (!intro) {
        const durs = [...text.matchAll(/#EXTINF:([\d.]+)/gi)].map(m => Number(m[1]) || 0).filter(d => d > 0);
        if (durs.length >= 3) {
          const head = durs.slice(0, 3).reduce((a, b) => a + b, 0);
          if (head >= 30 && head <= 180) intro = Math.round(head);
          const tail = durs.slice(-2).reduce((a, b) => a + b, 0);
          if (tail >= 20 && tail <= 120) outro = Math.round(tail);
        }
      }
      introOutro = { intro, outro, detected: !!(intro || outro) };
    } catch {}
    return introOutro;
  }

  /* ---------------- 播放失败自动换源（默认开启，设置里可关） ---------------- */
  function resetAutoSwitch() {
    const a = state.autoSwitch;
    if (a.timer) clearTimeout(a.timer);
    state.autoSwitch = { active: false, tried: new Set(), count: 0, max: 12, timer: null, label: '', notified: false };
  }

  function autoSwitchCandidates() {
    const d = state.detail;
    if (!d || !d.data || !d.item) return [];
    const scope = (state.prefs || {}).autoSwitchScope || 'all';
    const srcId = String(d.data.sourceId || d.sourceIdx);
    const out = [];
    const groups = Array.isArray(d.data.groups) ? d.data.groups : [];
    groups.forEach((g, i) => {
      if (i === (d.groupIdx || 0)) return;
      if (!(g.episodes || []).some(e => e.playable)) return;
      out.push({ kind: 'group', idx: i, key: 'grp:' + srcId + ':' + i, label: g.from || ('线路 ' + (i + 1)) });
    });
    if (scope !== 'group') {
      (d.item.sources || []).forEach((s, i) => {
        if (i === d.sourceIdx) return;
        out.push({ kind: 'source', idx: i, key: 'src:' + s.sourceId, label: s.sourceName || ('片源 ' + (i + 1)) });
      });
    }
    return out;
  }

  function markPlaySuccess(token) {
    if (token !== state.playToken) return;
    const a = state.autoSwitch;
    if (a.timer) { clearTimeout(a.timer); a.timer = null; }
    if (a.count > 0 && !a.notified) {
      a.notified = true;
      toast('自动换源成功：' + (a.label || '已恢复播放'), 2800);
    }
  }

  function handlePlayFailure(token, reason) {
    if (token !== state.playToken) return;
    const a = state.autoSwitch;
    if (a.timer) { clearTimeout(a.timer); a.timer = null; }
    if ((state.prefs || {}).autoSwitchSource !== false && runAutoSwitch(reason)) return;
    $('#playerLoading').classList.remove('hide');
    $('#playerLoading').textContent = '播放失败，可尝试下载后观看';
    if (a.count > 0 && (state.prefs || {}).autoSwitchSource !== false) toast('已尝试全部可用线路 / 片源，仍无法播放，可手动换源或下载后观看', 4200);
  }

  function runAutoSwitch(reason) {
    const a = state.autoSwitch;
    if (a.active || a.count >= a.max) return false;
    const cands = autoSwitchCandidates().filter(c => !a.tried.has(c.key));
    if (!cands.length) return false;
    const c = cands[0];
    a.active = true;
    a.tried.add(c.key);
    a.count++;
    a.label = c.label;
    a.notified = false;
    $('#playerLoading').classList.remove('hide');
    $('#playerLoading').textContent = `播放失败，正在自动换源（${a.count}/${a.max}）→ ${c.label}`;
    toast(`播放失败（${reason}），正在自动换源：${c.label}`, 2800);
    (async () => {
      const before = state.playToken;
      try {
        if (c.kind === 'group') {
          switchPlayerGroup(c.idx);
          const d = state.detail;
          const eps = (d.data.groups[c.idx] && d.data.groups[c.idx].episodes) || [];
          const want = Math.min(Math.max(0, (state.playing && state.playing.epIdx) || 0), Math.max(0, eps.length - 1));
          const ei = eps[want] && eps[want].playable ? want : eps.findIndex(e => e.playable);
          if (ei < 0) throw new Error('该线路没有可播放剧集');
          await openPlayer(eps[ei], ei);
        } else {
          await switchPlayerSource(c.idx);
        }
      } catch (e) {
        // 切换本身失败，继续尝试下一个候选
      }
      a.active = false;
      if (state.playToken === before) {
        // 没有真正启动新的播放（解析失败 / 无可用剧集），继续往下找
        if (!runAutoSwitch('切换失败')) {
          $('#playerLoading').classList.remove('hide');
          $('#playerLoading').textContent = '播放失败，可尝试下载后观看';
          toast('已尝试全部可用线路 / 片源，仍无法播放，可手动换源或下载后观看', 4200);
        }
      }
    })();
    return true;
  }

  /* ---------------- B 站风格播放器控制条 ---------------- */
  function fmtClock(sec) {
    sec = Number(sec) || 0;
    const m = Math.floor(sec / 60), s = Math.floor(sec % 60);
    return String(m).padStart(2, '0') + ':' + String(s).padStart(2, '0');
  }
  function biliSetPlayIcon(playing) {
    // 图标几何居中：播放三角重心落在viewBox中心，暂停两根等宽对称竖条，避免视觉歪斜
    const d = playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z';
    ['#biliPlayIcon', '#biliBigIcon'].forEach(sel => { const el = $(sel); if (el) el.setAttribute('d', d); });
  }
  function biliUpdateProgress() {
    const video = $('#video'); if (!video) return;
    const dur = video.duration || 0;
    const cur = video.currentTime || 0;
    const pct = dur > 0 ? Math.min(100, cur / dur * 100) : 0;
    const curEl = $('#bpCur'), dot = $('#bpDot'), timeEl = $('#biliTime');
    if (curEl) curEl.style.width = pct + '%';
    if (dot) dot.style.left = pct + '%';
    if (timeEl) timeEl.textContent = fmtClock(cur) + ' / ' + fmtClock(dur);
    try {
      if (video.buffered && video.buffered.length && dur > 0) {
        const end = video.buffered.end(video.buffered.length - 1);
        const buf = $('#bpBuf'); if (buf) buf.style.width = Math.min(100, end / dur * 100) + '%';
      }
    } catch {}
  }
  function biliSeekFromEvent(e) {
    const video = $('#video'), bar = $('#biliProgress'); if (!video || !bar) return;
    const r = bar.getBoundingClientRect();
    const cx = (e.touches && e.touches[0] ? e.touches[0].clientX : e.clientX) - r.left;
    const ratio = Math.max(0, Math.min(1, cx / r.width));
    if (video.duration && Number.isFinite(video.duration)) {
      try { video.currentTime = ratio * video.duration; } catch {}
      biliUpdateProgress();
    }
  }
  function biliSendDanmaku() {
    const input = $('#biliDmInput'); if (!input) return;
    const text = input.value.trim();
    if (!text) { toast('请输入弹幕内容'); return; }
    const video = $('#video');
    const t = (video && video.currentTime) || 0;
    const p = state.prefs || {};
    if (p.danmakuOn === false) { p.danmakuOn = true; savePrefs(); loadPrefsUI(); updatePlayerUI(); }
    dm.comments.push({ x: text, c: '#ffffff', t, m: 'scroll' });
    dm.comments.sort((x, y) => (x.t || 0) - (y.t || 0));
    dm.idx = 0;
    while (dm.idx < dm.comments.length && (dm.comments[dm.idx].t || 0) < t - 0.2) dm.idx++;
    if (!dm.active) {
      dmEnsureCanvas();
      dm.lastTs = 0; dm.active = true;
      dm.raf = requestAnimationFrame(dmLoop);
    }
    input.value = '';
    const cnt = $('#biliDmCount'); if (cnt) cnt.textContent = '0/40';
    toast('弹幕已发送');
  }
  function biliShowCtrl(show) {
    const stage = $('#playerStage');
    if (stage) stage.classList.toggle('ctrl-hide', !show);
  }
  function bindBiliPlayer() {
    const video = $('#video'), stage = $('#playerStage');
    if (!video || !stage) return;
    video.removeAttribute('controls');
    let hideTimer = 0;
    function scheduleHideCtrl() {
      clearTimeout(hideTimer);
      hideTimer = setTimeout(() => { if (!video.paused && !video.ended) biliShowCtrl(false); }, 3200);
    }
    const togglePlay = () => {
      if (video.paused || video.ended) { const p = video.play(); if (p && p.catch) p.catch(() => {}); }
      else video.pause();
    };
    const playBtn = $('#biliPlay'); if (playBtn) playBtn.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
    const bigBtn = $('#biliBig'); if (bigBtn) bigBtn.addEventListener('click', e => { e.stopPropagation(); togglePlay(); });
    video.addEventListener('click', togglePlay);
    video.addEventListener('play', () => { biliSetPlayIcon(true); stage.classList.remove('paused'); biliShowCtrl(true); scheduleHideCtrl(); });
    video.addEventListener('pause', () => { biliSetPlayIcon(false); stage.classList.add('paused'); biliShowCtrl(true); });
    video.addEventListener('timeupdate', biliUpdateProgress);
    video.addEventListener('progress', biliUpdateProgress);
    video.addEventListener('loadedmetadata', () => {
      biliUpdateProgress();
      const sp = $('#biliVol'); if (sp) sp.value = String(video.muted ? 0 : (video.volume || 1));
    });
    video.addEventListener('volumechange', () => {
      const sp = $('#biliVol'); if (sp) sp.value = String(video.muted ? 0 : (video.volume || 1));
      const m = $('#biliMute'); if (m) m.classList.toggle('off', video.muted || video.volume === 0);
    });
    // 进度条拖动
    const bar = $('#biliProgress');
    if (bar) {
      let dragging = false;
      const down = e => { dragging = true; bar.classList.add('drag'); biliSeekFromEvent(e); e.preventDefault(); e.stopPropagation(); };
      const move = e => { if (dragging) { biliSeekFromEvent(e); e.preventDefault(); } };
      const up = () => { dragging = false; bar.classList.remove('drag'); };
      bar.addEventListener('mousedown', down);
      document.addEventListener('mousemove', move);
      document.addEventListener('mouseup', up);
      bar.addEventListener('touchstart', down, { passive: false });
      bar.addEventListener('touchmove', move, { passive: false });
      bar.addEventListener('touchend', up);
    }
    // 音量
    const vol = $('#biliVol');
    if (vol) {
      vol.addEventListener('input', () => {
        video.muted = false; video.volume = Number(vol.value);
        if ((state.prefs || {}).rememberVol !== false) { try { localStorage.setItem('vh-volume', String(video.volume)); } catch {} }
      });
      vol.addEventListener('click', e => e.stopPropagation());
    }
    const mute = $('#biliMute');
    if (mute) mute.addEventListener('click', e => { e.stopPropagation(); video.muted = !video.muted; });
    // 倍速菜单
    const spBtn = $('#biliSpeedBtn'), spMenu = $('#biliSpeedMenu');
    if (spBtn && spMenu) {
      spBtn.addEventListener('click', e => { e.stopPropagation(); spMenu.hidden = !spMenu.hidden; });
      spMenu.addEventListener('click', e => {
        const b = e.target.closest('[data-rate]'); if (!b) return;
        const rate = Number(b.dataset.rate) || 1;
        state.playerSpeed = rate;
        localStorage.setItem('vh-player-speed', String(rate));
        video.playbackRate = rate;
        spMenu.hidden = true;
        updatePlayerUI();
        toast('倍速：' + rate + 'x', 1200);
      });
      document.addEventListener('click', () => { spMenu.hidden = true; });
    }
    // 多音轨切换（HLS audioTracks）
    const atBtn = $('#biliAudioTrackBtn'), atMenu = $('#biliAudioTrackMenu');
    if (atBtn && atMenu) {
      atBtn.addEventListener('click', e => {
        e.stopPropagation();
        const hls = state.playerHls;
        const tracks = (hls && hls.audioTracks) || [];
        if (!tracks.length) { toast('当前片源没有多音轨'); return; }
        if (!atMenu.dataset.built || atMenu.dataset.built !== String(tracks.length)) {
          atMenu.innerHTML = tracks.map((t, i) => `<button type="button" data-track="${i}" class="${t.enabled ? 'active' : ''}">${esc(t.name || t.lang || ('音轨 ' + (i + 1)))}</button>`).join('');
          atMenu.dataset.built = String(tracks.length);
        }
        atMenu.hidden = !atMenu.hidden;
      });
      atMenu.addEventListener('click', e => {
        const b = e.target.closest('[data-track]'); if (!b) return;
        const hls = state.playerHls, tracks = (hls && hls.audioTracks) || [];
        const i = Number(b.dataset.track);
        if (tracks[i]) { tracks[i].enabled = true; toast('已切换音轨：' + (tracks[i].name || ('音轨 ' + (i + 1))), 1500); }
        atMenu.hidden = true;
      });
      document.addEventListener('click', () => { atMenu.hidden = true; });
    }
    // 跳过片头：点按钮弹出内联面板（开关 + 时长 + 立即跳过）
    const skipBtn = $('#biliSkipIntro');
    const skipPop = $('#biliSkipPop');
    if (skipBtn) skipBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (!skipPop) return;
      const open = skipPop.hidden;
      skipPop.hidden = !open;
      if (open) {
        const p = state.prefs || {};
        const onEl = $('#bspOn'), secEl = $('#bspSec');
        if (onEl) onEl.checked = p.skipIntroOn === true;
        if (secEl) secEl.value = Math.max(5, Math.min(600, Number(p.skipIntroSec) || 90));
      }
    });
    $('#bspClose')?.addEventListener('click', e => { e.stopPropagation(); if (skipPop) skipPop.hidden = true; });
    $('#bspOn')?.addEventListener('change', e => {
      state.prefs.skipIntroOn = !!e.target.checked; savePrefs(); loadPrefsUI();
      toast(state.prefs.skipIntroOn ? '已开启：播放页将显示跳过片头' : '已关闭跳过片头', 1600);
    });
    $('#bspSec')?.addEventListener('input', e => {
      state.prefs.skipIntroSec = Math.max(5, Math.min(600, Number(e.target.value) || 90)); savePrefs();
    });
    $('#bspSkipNow')?.addEventListener('click', e => {
      e.stopPropagation();
      let sec = Math.max(5, Math.min(600, Number(state.prefs.skipIntroSec) || 90));
      const fromTag = introOutro.detected && introOutro.intro;
      if (fromTag) sec = Math.max(5, Math.min(600, introOutro.intro));
      try { video.currentTime = Math.min(sec, (video.duration || sec) - 1); toast('已跳过片头 ' + sec + ' 秒' + (fromTag ? '（智能识别）' : ''), 1500); } catch {}
      if (skipPop) skipPop.hidden = true;
    });
    document.addEventListener('click', e => { if (skipPop && !skipPop.hidden && !skipPop.contains(e.target) && e.target !== skipBtn) skipPop.hidden = true; });
    // 投屏：优先 Chromecast，若不可用提示
    const castBtn = $('#biliCastBtn');
    if (castBtn) castBtn.addEventListener('click', e => {
      e.stopPropagation();
      if (window.chrome && chrome.cast && chrome.cast.ApiConfig) {
        toast('正在搜索投屏设备…');
        try {
          const session = new chrome.cast.SessionRequest(chrome.cast.media.DEFAULT_MEDIA_CONTAINER_ID);
          const api = new chrome.cast.ApiConfig(session, () => {}, s => toast(s === 'available' ? '发现投屏设备，请在浏览器菜单中投屏' : '未发现投屏设备'), 'browser_transient');
          chrome.cast.initialize(api, () => toast('投屏已就绪'), () => toast('投屏初始化失败'));
        } catch { toast('投屏不可用'); }
      } else toast('当前浏览器不支持投屏，请使用 Chrome/Edge 并确保与电视同一网络');
    });
    // 网页全屏 / 全屏
    const wf = $('#biliWebFull');
    if (wf) wf.addEventListener('click', e => { e.stopPropagation(); const box = $('#playerBox'); if (box) box.classList.toggle('web-full'); });
    const fs = $('#biliFs');
    if (fs) fs.addEventListener('click', e => {
      e.stopPropagation();
      if (document.fullscreenElement) { document.exitFullscreen().catch(() => {}); return; }
      // iOS(Safari/微信/WebView) 不支持元素级 requestFullscreen，绝不能走 video.webkitEnterFullscreen——
      // 那会把播放交给 iOS 原生播放器（失去弹幕/倍速/跳过片头等自绘控件）。统一改用网页全屏。
      const isIOS = /iPad|iPhone|iPod/.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
      if (!isIOS && stage.requestFullscreen) stage.requestFullscreen().catch(() => {});
      else { const box = $('#playerBox'); if (box) box.classList.toggle('web-full'); }
    });
    // 弹幕输入
    const dmInput = $('#biliDmInput'), dmSend = $('#biliDmSend'), dmCount = $('#biliDmCount');
    if (dmInput) {
      dmInput.addEventListener('input', () => { if (dmCount) dmCount.textContent = dmInput.value.length + '/40'; });
      dmInput.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); biliSendDanmaku(); } });
      dmInput.addEventListener('click', e => e.stopPropagation());
    }
    if (dmSend) dmSend.addEventListener('click', biliSendDanmaku);
    // 控制条自动隐藏
    stage.addEventListener('mousemove', () => { biliShowCtrl(true); scheduleHideCtrl(); });
    stage.addEventListener('mouseleave', () => { if (!video.paused) biliShowCtrl(false); });
    stage.addEventListener('touchstart', () => { biliShowCtrl(true); scheduleHideCtrl(); }, { passive: true });
  }

  function updatePlayerUI() {
    const p = state.prefs || {};
    const dmBtn = $('#playerDanmaku');
    if (dmBtn) { const on = p.danmakuOn !== false; dmBtn.classList.toggle('off', !on); dmBtn.title = on ? '弹幕开关：开' : '弹幕开关：关'; }
    const sp = $('#biliSpeedBtn'); if (sp) sp.textContent = (Number(state.playerSpeed) || 1).toFixed(1) + 'x';
    const v = $('#video');
    if (v) { try { v.playbackRate = Number(state.playerSpeed) || 1; } catch {} }
    const vol = $('#biliVol'); if (v && vol) vol.value = String(v.muted ? 0 : (v.volume || 1));
    const stage = $('#playerStage'); if (stage) stage.classList.toggle('paused', !v || v.paused);
    biliSetPlayIcon(v && !v.paused);
    biliUpdateProgress();
  }

  async function openPlayer(ep, epIdx) {
    const d = state.detail;
    if (!ep || !ep.playable) { toast('该剧集没有可直接播放的链接'); return; }
    state.playing = { url: ep.url, title: episodeTitle(ep, epIdx), sourceId: d.data.sourceId, ref: ep.ref || '', resolved: null, epIdx, epName: ep.name, groupIdx: d.groupIdx, item: d.item, detail: d.data };
    $('#playerTitle').textContent = state.playing.title;
    $('#playerLoading').textContent = '正在解析播放地址…';
    $('#playerLoading').classList.remove('hide');
    openModal('playerModal');
    const pbox = $('#playerBox');
    if (pbox) pbox.classList.add('web-full');   // 默认全屏化播放，点“退出全屏”回到窗口态
    // 跳过片头设置入口常显（开关/时长在面板内，不随 skipIntroOn 隐藏）
    const skipEntry = $('#biliSkipIntro'); if (skipEntry) skipEntry.hidden = false;
    const skipPopReset = $('#biliSkipPop'); if (skipPopReset) skipPopReset.hidden = true;
    cleanupPlayer();
    updatePlayerUI();
    renderPlayerPanels();

    let mediaUrl = ep.url;
    if (String(ep.url).startsWith('dp:')) {
      try {
        $('#playerLoading').textContent = '正在解析懂片帝高清线路…';
        const r = await api('/api/dp/resolve', { method: 'POST', body: { token: String(ep.url).slice(3) } });
        mediaUrl = r.url;
      } catch (e) {
        $('#playerLoading').textContent = '解析播放地址失败：' + e.message;
        toast('播放失败：' + e.message);
        return;
      }
    } else if (ep.needResolve) {
      try {
        const q = new URLSearchParams({ url: ep.url, sourceId: d.data.sourceId });
        if (ep.ref) q.set('ref', ep.ref);
        const r = await api('/api/resolve?' + q.toString());
        mediaUrl = r.url;
      } catch (e) {
        $('#playerLoading').textContent = '解析播放地址失败：' + e.message;
        toast('播放失败：' + e.message);
        return;
      }
    }
    state.playing.resolved = mediaUrl;
    state.playing.item = d.item; state.playing.detail = d.data; state.playing.epIdx = epIdx; state.playing.epName = ep.name;
    recordWatch(d.item || d.data, d.data, epIdx, ep.name, 0, 0);
    if (state.pendingSeek && state.pendingSeek > 5) {
      const video = $('#video');
      const seekOnce = () => { try { video.currentTime = state.pendingSeek; } catch {} state.pendingSeek = null; video.removeEventListener('loadedmetadata', seekOnce); };
      video.addEventListener('loadedmetadata', seekOnce);
    }
    $('#playerLoading').textContent = '正在缓冲…';
    playMedia(mediaUrl, ep.ref || '');
  }

  /* ---- 播放页：右侧在线换源 / 线路 / 选集，下方影片介绍与演员 ---- */
  function stripHtml(s) {
    return String(s == null ? '' : s)
      .replace(/&amp;/gi, '&').replace(/&nbsp;|&#160;/gi, ' ').replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/&quot;|&#34;/gi, '"').replace(/&#39;|&apos;/gi, "'")
      .replace(/<[^>]*>/g, ' ')
      .replace(/\s+/g, ' ').trim();
  }

  function renderPlayerPanels() {
    const side = $('#playerSide'), info = $('#playerInfo');
    if (!side || !info) return;
    const d = state.detail, v = d && d.data;
    if (!v) { side.innerHTML = '<div class="ps-empty">暂无片源信息</div>'; info.innerHTML = ''; return; }
    const sources = (d.item && d.item.sources) || [];
    const groups = Array.isArray(v.groups) ? v.groups : [];
    const gi = Math.min(Math.max(0, d.groupIdx || 0), Math.max(0, groups.length - 1));
    const group = groups[gi];
    const eps = group && Array.isArray(group.episodes) ? group.episodes : [];
    const playing = state.playing || {};
    const curEp = playing.groupIdx === gi ? playing.epIdx : -1;

    let h = `<div class="ps-title">在线换源 <span>${sources.length} 个片源</span></div>`;
    h += `<div class="ps-hint">播放中直接切换，不用退出播放器。</div>`;
    h += `<div class="ps-src-list">`;
    h += sources.length
      ? sources.map((s, i) => `<button type="button" class="ps-src ${i === d.sourceIdx ? 'current' : ''}" data-ps-src="${i}" title="${escAttr(s.sourceName || '')}">${esc(s.sourceName || ('片源 ' + (i + 1)))}</button>`).join('')
      : '<span class="ps-empty">仅单一片源</span>';
    h += `</div>`;
    h += `<div class="ps-title">播放线路 <span>${groups.length} 条</span></div>`;
    h += `<div class="ps-group-tabs">`;
    h += groups.length
      ? groups.map((g, i) => `<button type="button" class="ps-group ${i === gi ? 'active' : ''}" data-ps-group="${i}" title="${escAttr(g.from || '')}">${esc(g.from || ('线路 ' + (i + 1)))}</button>`).join('')
      : '<span class="ps-empty">暂无线路</span>';
    h += `</div>`;
    h += `<div class="ps-title">选集 <span>${eps.length} 集</span></div>`;
    h += `<div class="ps-ep-grid">`;
    h += eps.length
      ? eps.map((ep, i) => `<button type="button" class="ps-ep ${i === curEp ? 'current' : ''} ${ep.playable ? '' : 'disabled'}" data-ps-ep="${i}" title="${escAttr(ep.name || '')}" ${ep.playable ? '' : 'disabled'}>${esc(ep.name || ('第 ' + (i + 1) + ' 集'))}</button>`).join('')
      : '<span class="ps-empty">该线路暂无剧集</span>';
    h += `</div>`;
    side.innerHTML = h;

    const pic = v.pic ? `<img src="${escAttr(v.pic)}" alt="" onerror="this.style.display='none'">` : `<div class="pi-ph">${esc((v.name || '?').charAt(0))}</div>`;
    const pills = [
      v.sourceName ? `<span class="pi-pill hl">${esc(v.sourceName)}</span>` : '',
      v.score ? `<span class="pi-pill hl">★ ${esc(v.score)}</span>` : '',
      v.year ? `<span class="pi-pill">${esc(v.year)}</span>` : '',
      v.type ? `<span class="pi-pill">${esc(v.type)}</span>` : '',
      v.area ? `<span class="pi-pill">${esc(v.area)}</span>` : '',
      v.remarks ? `<span class="pi-pill">${esc(v.remarks)}</span>` : '',
      v.updatedAt ? `<span class="pi-pill">${esc(v.updatedAt)}</span>` : ''
    ].join('');
    const desc = stripHtml(v.desc);
    info.innerHTML = `
      <div class="pi-poster">${pic}</div>
      <div class="pi-body">
        <h3 class="pi-name">${esc(v.name || d.item?.name || '影片')}</h3>
        <div class="pi-meta">${pills || '<span class="pi-pill">暂无更多信息</span>'}</div>
        ${desc ? `<p class="pi-desc">${esc(desc)}</p>` : '<p class="pi-desc">该片源暂未提供剧情简介。</p>'}
        ${v.director ? `<p class="pi-line"><b>导演：</b>${esc(stripHtml(v.director))}</p>` : ''}
        ${v.actor ? `<p class="pi-line"><b>主演 / 演员：</b>${esc(stripHtml(v.actor))}</p>` : ''}
      </div>`;
  }

  async function switchPlayerSource(idx) {
    const d = state.detail;
    if (!d || !d.item || !d.item.sources[idx]) return;
    const src = d.item.sources[idx];
    if (idx === d.sourceIdx) { toast('当前已经是「' + src.sourceName + '」'); return; }
    const btn = $(`[data-ps-src="${idx}"]`);
    if (btn) btn.classList.add('busy');
    $('#playerLoading').classList.remove('hide');
    $('#playerLoading').textContent = '正在切换片源…';
    try {
      const r = await api(`/api/detail?sourceId=${enc(src.sourceId)}&vodId=${enc(src.vodId)}`);
      const dt = r.detail;
      const ok = dt && Array.isArray(dt.groups) && dt.groups.some(g => (g.episodes || []).some(ep => ep.playable));
      if (!ok) { toast(`「${src.sourceName}」没有可用播放地址`); $('#playerLoading').classList.add('hide'); return; }
      d.sourceIdx = idx; d.groupIdx = 0; d.data = dt;
      try { renderDetail(); } catch {}
      renderPlayerPanels();
      const eps = dt.groups[0].episodes || [];
      const want = Math.min(Math.max(0, (state.playing && state.playing.epIdx) || 0), Math.max(0, eps.length - 1));
      let ei = eps[want] && eps[want].playable ? want : eps.findIndex(e => e.playable);
      if (ei >= 0) { toast('已切换到「' + src.sourceName + '」'); openPlayer(eps[ei], ei); }
      else { toast('该片源没有可播放剧集'); $('#playerLoading').classList.add('hide'); }
    } catch (e) {
      toast('换源失败：' + e.message); $('#playerLoading').classList.add('hide');
    } finally { if (btn) btn.classList.remove('busy'); }
  }

  function switchPlayerGroup(idx) {
    const d = state.detail;
    if (!d || !d.data || !d.data.groups[idx]) return;
    d.groupIdx = idx;
    try { renderDetail(); } catch {}
    renderPlayerPanels();
  }

  function switchPlayerEpisode(idx) {
    const ep = currentEpisode(idx);
    if (!ep) return;
    if (!ep.playable) { toast('该集没有可直接播放的链接'); return; }
    openPlayer(ep, idx);
  }

  function closePlayer() {
    cleanupPlayer();
    dmStop();
    closeModal('playerModal');
  }

  function openModal(id) { const el = $('#' + id); el.classList.add('open'); el.setAttribute('aria-hidden', 'false'); document.body.style.overflow = 'hidden'; }
  function closeModal(id) {
    const el = $('#' + id); el.classList.remove('open'); el.setAttribute('aria-hidden', 'true');
    if (id === 'discModal') { try { syncAmbient(); } catch {} }
    if (!$('.drawer.open') && !$('.modal.open')) document.body.style.overflow = '';
  }

  /* 幕星通用对话框：替代浏览器原生 prompt/confirm/alert（Promise 版）
     opts: { title, body, icon, input:{placeholder,value,type}, input2:{...}, okText, cancelText, danger }
     返回：confirm→true/false；prompt→字符串/null；password→[p1,p2]/null */
  let _dlgResolve = null;
  function mxDialog(opts) {
    opts = opts || {};
    return new Promise(resolve => {
      // 若上一次未关闭则先结算掉，避免卡住
      if (_dlgResolve) { const r = _dlgResolve; _dlgResolve = null; r(null); }
      _dlgResolve = resolve;
      const title = $('#mxDlgTitle'), body = $('#mxDlgBody'), icon = $('#mxDlgIcon');
      const i1 = $('#mxDlgInput'), i2 = $('#mxDlgInput2');
      const ok = $('#mxDlgOk'), cancel = $('#mxDlgCancel');
      if (title) title.textContent = opts.title || '提示';
      if (body) body.textContent = opts.body || '';
      if (icon) icon.textContent = opts.icon || (opts.danger ? '⚠' : '✦');
      const setup = (el, cfg) => {
        if (!el) return;
        if (!cfg) { el.hidden = true; return; }
        el.hidden = false;
        el.type = cfg.type || 'text';
        el.placeholder = cfg.placeholder || '';
        el.value = cfg.value || '';
      };
      setup(i1, opts.input); setup(i2, opts.input2);
      if (ok) { ok.textContent = opts.okText || '确定'; ok.classList.toggle('danger', !!opts.danger); }
      if (cancel) { cancel.hidden = opts.hideCancel === true; cancel.textContent = opts.cancelText || '取消'; }
      openModal('mxDialog');
      setTimeout(() => { const f = (i1 && !i1.hidden) ? i1 : ok; if (f) f.focus(); }, 60);
    });
  }
  function _mxDlgDone(val) {
    if (!_dlgResolve) return;
    const r = _dlgResolve; _dlgResolve = null; r(val);
    closeModal('mxDialog');
  }
  function bindMxDialog() {
    $('#mxDlgOk')?.addEventListener('click', () => {
      const i1 = $('#mxDlgInput'), i2 = $('#mxDlgInput2');
      if (i1 && !i1.hidden && i2 && !i2.hidden) {
        const v1 = i1.value, v2 = i2.value;
        if (!v1) { toast('请输入内容'); return; }
        if (v1 !== v2) { toast('两次输入不一致'); return; }
        _mxDlgDone([v1, v2]);
      } else if (i1 && !i1.hidden) {
        if (!i1.value.trim()) { toast('请输入内容'); return; }
        _mxDlgDone(i1.value.trim());
      } else _mxDlgDone(true);
    });
    $('#mxDlgCancel')?.addEventListener('click', () => _mxDlgDone(null));
    // 回车确认
    ['mxDlgInput', 'mxDlgInput2'].forEach(id => $('#' + id)?.addEventListener('keydown', e => {
      if (e.key === 'Enter') { e.preventDefault(); $('#mxDlgOk')?.click(); }
    }));
  }

  /* ---------------- 下载 ---------------- */
  async function addDownload(url, title, sourceId, ref, direct, extras) {
    try {
      await api('/api/download', { method: 'POST', body: { url, title, sourceId, ref: ref || undefined, direct: direct || undefined, extras: extras || undefined } });
      toast('已加入下载：' + title + (state.downloadDir ? ' · 保存到：' + state.downloadDir : ''), 4200);
      fetchTasks();
      return true;
    } catch (e) {
      toast('下载失败：' + e.message, 3600);
      return false;
    }
  }

  async function downloadEpisodes(list, baseTitle) {
    const items = list.filter(x => x.playable !== false);
    if (!items.length) { toast('没有可下载的剧集'); return; }
    const limit = 60;
    const slice = items.slice(0, limit);
    let ok = 0, fail = 0;
    toast(`正在解析并添加 ${slice.length} 个任务…`);
    for (const ep of slice) {
      try {
        await api('/api/download', { method: 'POST', body: { url: ep.url, title: ep.title, sourceId: ep.sourceId, ref: ep.ref || undefined } });
        ok++;
      } catch (e) { fail++; }
      if (ok % 5 === 0) fetchTasks();
    }
    toast(`已加入 ${ok} 个下载任务${fail ? `，${fail} 个失败` : ''}${items.length > limit ? `（超出 ${limit} 个的部分请手动添加）` : ''}`);
    fetchTasks();
  }

  async function fetchTasks() {
    try {
      const data = await api('/api/tasks');
      state.tasks = data.tasks || [];
      if (data.downloadDir) state.downloadDir = data.downloadDir;
      state.maxConcurrent = data.maxConcurrent || 2;
      if (state.ffmpeg === null) state.ffmpeg = data.ffmpeg;
      const seen = state._doneSeen || (state._doneSeen = new Set());
      const initialized = !!state._doneSeenInit; // 启动时首次拉取只记录历史任务，不再弹「下载完成」（先生 21:05）
      for (const t of state.tasks) {
        if (t.status === 'done' && t.file && !seen.has(t.id)) {
          seen.add(t.id);
          if (initialized) toast(`下载完成：${t.fileName || t.title} · 已保存到：${state.downloadDir || '下载目录'}`, 4500);
        }
      }
      state._doneSeenInit = true;
      renderBadge();
      if ($('#downloadDrawer').classList.contains('open')) renderTaskList();
    } catch (e) { /* 静默 */ }
  }

  function renderBadge() {
    const active = state.tasks.filter(t => t.status === 'downloading' || t.status === 'queued').length;
    const badge = $('#dlBadge');
    if (active > 0) { badge.hidden = false; badge.textContent = active; }
    else badge.hidden = true;
  }

  function renderTaskList() {
    const list = $('#dlList');
    const engine = $('#dlEngine');
    engine.textContent = state.ffmpeg ? '引擎：ffmpeg → MP4' : '引擎：内置下载器';
    engine.title = state.downloadDir || '';
    const bar = $('#dlPathBar');
    if (bar) {
      const realDir = state.downloadDir || '默认下载目录';
      const shareRow = `<div class="dl-share-row"><span class="dl-path-label">${state.env === 'windows' ? '复制到指定目录' : '同步到飞牛共享目录'}</span><input type="text" class="set-input dl-share-input" id="dlShareDir" placeholder="${state.env === 'windows' ? 'D:\\幕星下载' : '/vol1/1000/幕星MX下载'}" value="${escAttr(state.shareDir || '')}"><button type="button" class="mini-btn primary" id="dlCopyShare">复制过去</button></div><div class="dl-share-hint">${state.env === 'windows' ? '批量复制下载文件到任意目录（含歌词封面）。' : 'NAS 内部目录文件管理看不到；填共享路径后点「复制过去」，文件管理立即可见（含歌词封面）。'}</div>`;
      bar.innerHTML = `<div class="dl-path-row"><span class="dl-path-label">下载文件保存在</span><code class="dl-path-text" title="${escAttr(realDir)}">${esc(realDir)}</code></div><div class="dl-path-btns"><button type="button" class="mini-btn primary" id="dlOpenDir">打开文件夹</button><button type="button" class="mini-btn ghost" id="dlCopyDir">复制路径</button></div>${shareRow}`;
    }
    if (!state.tasks.length) {
      list.innerHTML = `<div class="dl-empty"><b>还没有下载任务</b>视频详情页点剧集右侧的下载图标，音乐列表点「下载」，文件会自动保存到上面的文件夹，下载完也能点「保存到本机」。</div>`;
      return;
    }
    const statusText = { queued: '排队中', downloading: '下载中', done: '已完成', error: '失败', canceled: '已取消' };
    list.innerHTML = state.tasks.map(t => {
      const active = t.status === 'downloading' || t.status === 'queued';
      const pct = Math.max(0, Math.min(100, Number(t.progress) || 0));
      return `
        <div class="dl-item ${t.status}" data-task="${esc(t.id)}">
          <div class="dl-top">
            <div class="dl-title">${esc(t.title)}</div>
            <span class="dl-status ${t.status}">${statusText[t.status] || t.status}</span>
          </div>
          <div class="dl-bar"><div class="dl-bar-fill" style="width:${t.status === 'done' ? 100 : pct}%"></div></div>
          <div class="dl-info">
            <span>${t.status === 'done' ? fmtSize(t.size) : (t.size ? fmtSize(t.size) : '—') + (t.status === 'downloading' ? ` / ${pct}%` : '') + (t.speed && t.status === 'downloading' ? ` · ${fmtSpeed(t.speed)}` : '')}</span>
            <span>${t.engine || ''}</span>
          </div>
          ${t.error ? `<div class="dl-err">${esc(t.error)}</div>` : ''}
          ${t.status === 'done' && t.fileName ? `<div class="dl-file">已保存：${esc(t.fileName)}${state.downloadDir ? `（目录：${esc(state.downloadDir)}）` : ''}</div>` : ''}
          <div class="dl-actions">
            ${t.status === 'done' ? `<a class="dl-save" href="/api/tasks/${enc(t.id)}/file" download title="通过浏览器保存到这台电脑">保存到本机</a>` : ''}
            ${active ? `<button data-act="cancel">取消</button>` : `<button data-act="retry">重试</button><button data-act="delete" class="danger">删除记录</button>`}
          </div>
        </div>`;
    }).join('');
  }

  async function taskAction(id, act) {
    try {
      if (act === 'delete') await api('/api/tasks/' + enc(id), { method: 'DELETE' });
      else await api(`/api/tasks/${enc(id)}/${act}`, { method: 'POST' });
      fetchTasks();
    } catch (e) { toast(e.message); }
  }

  /* ---------------- 源管理 ---------------- */
  function renderSourceList() {
    const wrap = $('#srcList');
    if (!wrap) return;
    if (!state.sources.length) {
      wrap.innerHTML = `<div class="src-empty">还没有添加片源。<br>在下方填入片源名称和 API 地址，保存后即可搜索。</div>`;
      return;
    }
    wrap.innerHTML = state.sources.map(s => `
      <div class="src-item ${s.enabled === false ? 'disabled' : ''}" data-src-item="${esc(s.id)}">
        <span class="src-dot"></span>
        <div class="src-main">
          <div class="src-name">${esc(s.name)} <span class="src-type">${esc(s.type || 'cms')}</span></div>
          <div class="src-api" title="${escAttr(s.api)}">${esc(s.api)}</div>
        </div>
        <div class="src-ops">
          <button data-act="toggle">${s.enabled === false ? '启用' : '停用'}</button>
          <button data-act="edit">编辑</button>
          <button data-act="delete" class="danger">删除</button>
        </div>
      </div>`).join('');
  }

  function resetSourceForm() {
    state.srcEditId = null;
    $('#srcId').value = '';
    $('#srcName').value = '';
    $('#srcApi').value = '';
    $('#srcType').value = 'cms';
    $('#srcHeaders').value = '';
    $('#srcFormTitle').textContent = '添加片源';
    $('#srcTestResult').textContent = '';
    $('#srcTestResult').className = 'test-result';
    $('#srcSaveBtn').textContent = '保存片源';
  }

  function editSource(id) {
    const s = state.sources.find(x => x.id === id);
    if (!s) return;
    state.srcEditId = id;
    $('#srcId').value = id;
    $('#srcName').value = s.name || '';
    $('#srcApi').value = s.api || '';
    $('#srcType').value = s.type || 'cms';
    $('#srcHeaders').value = s.headers ? Object.entries(s.headers).map(([k, v]) => `${k}: ${v}`).join('\n') : '';
    $('#srcFormTitle').textContent = '编辑片源';
    $('#srcSaveBtn').textContent = '保存修改';
    $('#srcTestResult').textContent = '';
    $('#srcTestResult').className = 'test-result';
    $('.src-form-wrap').scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  function headersText() {
    const text = $('#srcHeaders').value.trim();
    if (!text) return null;
    const obj = {};
    text.split(/\r?\n/).forEach(line => { const i = line.indexOf(':'); if (i > 0) obj[line.slice(0, i).trim()] = line.slice(i + 1).trim(); });
    return Object.keys(obj).length ? obj : null;
  }

  async function testSource() {
    const apiUrl = $('#srcApi').value.trim();
    const resEl = $('#srcTestResult');
    if (!apiUrl) { toast('先填 API 地址'); return; }
    resEl.textContent = '测试中…'; resEl.className = 'test-result';
    try {
      const r = await api('/api/sources/test', { method: 'POST', body: { api: apiUrl, headers: headersText() } });
      if (r.ok) {
        resEl.textContent = `✓ 连接成功 · ${r.ms}ms · 测试词命中 ${r.count} 条`;
        resEl.className = 'test-result ok';
      } else {
        resEl.textContent = `✗ ${r.error}（${r.ms}ms）`;
        resEl.className = 'test-result err';
      }
    } catch (e) {
      resEl.textContent = '✗ ' + e.message; resEl.className = 'test-result err';
    }
  }

  async function saveSource(ev) {
    ev.preventDefault();
    const body = {
      id: $('#srcId').value || undefined,
      name: $('#srcName').value.trim(),
      api: $('#srcApi').value.trim(),
      type: $('#srcType').value,
      headers: headersText()
    };
    if (!body.name) { toast('请填写名称'); return; }
    if (!body.api) { toast('请填写 API 地址'); return; }
    try {
      await api('/api/sources', { method: 'POST', body });
      toast(body.id ? '片源已更新' : '片源已添加');
      resetSourceForm();
      await loadSources();
    } catch (e) { toast('保存失败：' + e.message); }
  }

  async function onSourceOp(ev) {
    const btn = ev.target.closest('button[data-act]');
    if (!btn) return;
    const item = btn.closest('[data-src-item]');
    if (!item) return;
    const id = item.dataset.srcItem;
    const act = btn.dataset.act;
    const s = state.sources.find(x => x.id === id);
    if (!s) return;
    if (act === 'edit') return editSource(id);
    if (act === 'toggle') {
      try {
        await api('/api/sources', { method: 'POST', body: { ...s, enabled: s.enabled === false } });
        await loadSources();
      } catch (e) { toast(e.message); }
    } else if (act === 'delete') {
      if (!await mxDialog({ title: '删除片源', body: `确定删除片源「${s.name}」？此操作不可撤销。`, danger: true, okText: '删除' })) return;
      try { await api('/api/sources/' + enc(id), { method: 'DELETE' }); await loadSources(); toast('已删除'); }
      catch (e) { toast(e.message); }
    }
  }

  /* ================= 用户资料 + 加密私人档案（.mxvault） ================= */
  function renderProfile() {
    const pf = state.profile || { name: '', avatar: '' };
    const nameEl = $('#vaultUserName'); if (nameEl && document.activeElement !== nameEl) nameEl.value = pf.name || '';
    // 默认头像 = 幕星图标（先生指定）；用户自定义头像优先
    const defaultAvatar = '<img src="/icon-256.png" alt="幕星">';
    // 大头像：始终整体重建，避免「有图→无图」切换后残留空白
    const av = $('#vaultAvatarPreview');
    if (av) av.innerHTML = pf.avatar ? `<img src="${esc(pf.avatar)}" alt="头像">` : defaultAvatar;
    // 顶栏头像：同样同步
    const top = $('#topAvatar');
    if (top) top.innerHTML = pf.avatar ? `<img src="${esc(pf.avatar)}" alt="我的账户">` : defaultAvatar;
    // 数据概览：走后端统计（数据源在服务端 data/ 目录）
    api('/api/vault/stats').then(r => {
      const s = r.stats || {};
      const set = (id, v) => { const e = $(id); if (e) e.textContent = String(v); };
      set('#vaultStatFav', s.favorites || 0);
      set('#vaultStatPl', s.playlists || 0);
      set('#vaultStatHis', s.history || 0);
      set('#vaultStatSet', s.settings || 0);
    }).catch(() => {});
  }
  function vaultMsg(text, cls) { const el = $('#vaultMsg'); if (el) { el.textContent = text || ''; el.className = 'vault-msg' + (cls ? ' ' + cls : ''); } }
  // 前端偏好（localStorage）全量收集：排除本机特有项（窗口最大化状态、本机分享目录）
  const VAULT_CLIENT_EXCLUDE = new Set(['vh-win-maxed', 'mx-share-dir']);
  function collectClientPrefs() {
    const out = {};
    try {
      for (let i = 0; i < localStorage.length; i++) {
        const k = localStorage.key(i);
        if (!k || VAULT_CLIENT_EXCLUDE.has(k)) continue;
        out[k] = localStorage.getItem(k);
      }
    } catch {}
    return out;
  }
  function applyClientPrefs(prefs) {
    if (!prefs || typeof prefs !== 'object') return 0;
    let n = 0;
    try {
      for (const [k, v] of Object.entries(prefs)) {
        if (VAULT_CLIENT_EXCLUDE.has(k) || v == null) continue;
        localStorage.setItem(k, v); n++;
      }
    } catch {}
    return n;
  }
  function readFileB64(file) {
    return new Promise((resolve, reject) => {
      const r = new FileReader();
      r.onload = () => resolve(String(r.result || '').split(',')[1] || '');
      r.onerror = () => reject(new Error('读取文件失败'));
      r.readAsDataURL(file);
    });
  }
  function initVault() {
    // 手机端 WebView 无原生文件选择器：改用纯前端头像选择器，离线可用且立即生效
    const makeAvatar = (text, c1, c2) => {
      const c = document.createElement('canvas'); c.width = c.height = 160;
      const g = c.getContext('2d');
      const grad = g.createLinearGradient(0, 0, 160, 160);
      grad.addColorStop(0, c1); grad.addColorStop(1, c2);
      g.fillStyle = grad; g.fillRect(0, 0, 160, 160);
      g.fillStyle = '#fff'; g.font = 'bold 76px "HarmonyOS Sans SC", sans-serif';
      g.textAlign = 'center'; g.textBaseline = 'middle';
      g.fillText(text || '幕', 80, 84);
      return c.toDataURL('image/jpeg', .9);
    };
    const applyAvatar = (url) => {
      state.profile = state.profile || {};
      state.profile.avatar = url;
      renderProfile();
      try { localStorage.setItem('mx-profile-avatar', url); } catch {}
      const box = $('#mxAvatarPicker'); if (box) box.style.display = 'none';
      api('/api/settings', { method: 'POST', body: { profile: { name: state.profile.name || '', avatar: url } } })
        .then(() => toast('头像已更新'))
        .catch(() => toast('头像已本地保存'));
    };
    const openAvatarPicker = () => {
      let box = $('#mxAvatarPicker');
      if (!box) {
        box = document.createElement('div');
        box.id = 'mxAvatarPicker';
        // 独立 overlay，不用 .modal 的 visibility/opacity 过渡，打开一次绘制到位不闪烁
        box.style.cssText = 'position:fixed;inset:0;z-index:900;display:none;align-items:center;justify-content:center;background:rgba(2,3,6,.88);padding:16px';
        box.innerHTML = '<div class="modal-box avatar-picker-box">'
          + '<div class="ap-head"><b>更换头像</b><button type="button" class="icon-btn ghost" data-close="avpick">×</button></div>'
          + '<div class="ap-grid" id="apGrid"></div>'
          + '<div class="ap-custom"><input id="apText" maxlength="2" placeholder="输入 1~2 个字" value="幕">'
          + '<div class="ap-colors" id="apColors"></div>'
          + '<div style="display:flex;gap:8px">'
          + '<button type="button" class="mini-btn ghost" id="apAlbum" style="flex:1">从相册选择</button>'
          + '<button type="button" class="mini-btn primary" id="apGen" style="flex:1">生成头像</button></div></div>'
          + '</div>';
        document.body.appendChild(box);
        box.addEventListener('click', e => {
          if (e.target === box || e.target.closest('[data-close="avpick"]')) box.style.display = 'none';
        });
        const presets = [
          ['幕', '#7c5cff', '#22d3ee'], ['MX', '#ff7a45', '#ffb56b'],
          ['星', '#10b981', '#34d399'], ['野', '#f43f5e', '#fb7185'],
          ['弹', '#8b5cf6', '#c084fc'], ['海', '#0ea5e9', '#38bdf8'],
          ['夜', '#1e293b', '#475569'], ['光', '#f59e0b', '#fbbf24']
        ];
        const grid = $('#apGrid');
        if (grid) grid.innerHTML = presets.map(([t, c1, c2], i) =>
          `<button type="button" class="ap-item" data-ap="${i}" title="${esc(t)}"><img src="${makeAvatar(t, c1, c2)}" alt="${esc(t)}"></button>`
        ).join('');
        grid?.addEventListener('click', e => {
          const b = e.target.closest('[data-ap]'); if (!b) return;
          const [t, c1, c2] = presets[Number(b.dataset.ap)];
          applyAvatar(makeAvatar(t, c1, c2));
        });
        const colors = ['#7c5cff,#22d3ee', '#ff7a45,#ffb56b', '#10b981,#34d399',
          '#f43f5e,#fb7185', '#0ea5e9,#38bdf8', '#1e293b,#475569'];
        const cs = $('#apColors');
        if (cs) {
          cs.innerHTML = colors.map((c, i) =>
            `<button type="button" class="ap-color${i === 0 ? ' on' : ''}" data-c="${c}" style="background:linear-gradient(135deg,${c.replace(',', ',')})"></button>`
          ).join('');
          cs.addEventListener('click', e => {
            const b = e.target.closest('[data-c]'); if (!b) return;
            cs.querySelectorAll('.ap-color').forEach(x => x.classList.toggle('on', x === b));
          });
        }
        $('#apGen')?.addEventListener('click', () => {
          const t = ($('#apText')?.value || '').trim().slice(0, 2) || '幕';
          const c = cs?.querySelector('.ap-color.on')?.dataset.c || colors[0];
          const [c1, c2] = c.split(',');
          applyAvatar(makeAvatar(t, c1, c2));
        });
        $('#apAlbum')?.addEventListener('click', () => {
          box.style.display = 'none';
          const afEl = $('#vaultAvatarFile');
          if (afEl) { afEl.dataset.allow = '1'; afEl.click(); }
        });
      }
      box.style.display = 'flex';
    };
    const editLabel = $('.vault-avatar-edit');
    if (editLabel && IS_MOBILE) {
      // 去掉 label 的 for 绑定，杜绝原生文件选择器与自定义弹窗双触发闪烁
      editLabel.removeAttribute('for');
      editLabel.addEventListener('click', e => { e.preventDefault(); e.stopPropagation(); openAvatarPicker(); }, true);
    }
    // 用户资料：头像选择 → 压缩到合理尺寸 → 预览
    const af = $('#vaultAvatarFile');
    if (af && IS_MOBILE) {
      // 仅「从相册选择」按钮可触发原生 input，杜绝意外弹文件选择器造成闪烁
      af.addEventListener('click', e => {
        if (af.dataset.allow !== '1') e.preventDefault();
        else af.dataset.allow = '';
      }, true);
    }
    if (af) af.addEventListener('change', () => {
      const f = af.files && af.files[0]; if (!f) return;
      const r = new FileReader();
      r.onload = () => {
        const img = new Image();
        img.onload = () => {
          const size = 160, c = document.createElement('canvas'); c.width = size; c.height = size;
          const ctx = c.getContext('2d');
          const s = Math.min(img.width, img.height);
          ctx.drawImage(img, (img.width - s) / 2, (img.height - s) / 2, s, s, 0, 0, size, size);
          applyAvatar(c.toDataURL('image/jpeg', 0.82));
        };
        img.src = r.result;
      };
      r.readAsDataURL(f);
    });
    const saveBtn = $('#vaultSaveProfile');
    if (saveBtn) saveBtn.addEventListener('click', async () => {
      try {
        const name = String(($('#vaultUserName').value || '').trim()).slice(0, 24);
        await api('/api/settings', { method: 'POST', body: { profile: { name, avatar: (state.profile && state.profile.avatar) || '' } } });
        state.profile = { name, avatar: (state.profile && state.profile.avatar) || '' };
        renderProfile(); toast('资料已保存');
      } catch (e) { toast('保存失败：' + e.message); }
    });
    // 导出
    const expBtn = $('#vaultExportBtn');
    if (expBtn) expBtn.addEventListener('click', async () => {
      const pwds = await mxDialog({
        title: '设置档案密码', icon: '🔒',
        body: '密码至少 4 位，务必记牢——忘记无法找回。\n此档案包含你的全部私人数据，导出后请备份到网盘或 U 盘。',
        input: { placeholder: '设置密码（至少 4 位）', type: 'password' },
        input2: { placeholder: '再输入一次密码确认', type: 'password' },
        okText: '确认导出'
      });
      if (!pwds) return;
      const pwd = pwds[0];
      if (pwd.length < 4) { toast('密码至少 4 位'); return; }
      api('/api/vault/export', { method: 'POST', body: { password: pwd, clientPrefs: collectClientPrefs() } }).then(r => {
        const bytes = Uint8Array.from(atob(r.base64), c => c.charCodeAt(0));
        const blob = new Blob([bytes], { type: 'application/octet-stream' });
        const a = document.createElement('a'); a.href = URL.createObjectURL(blob); a.download = r.filename;
        document.body.appendChild(a); a.click(); a.remove();
        setTimeout(() => URL.revokeObjectURL(a.href), 3000);
        const st = $('#vaultStatus'); if (st) st.textContent = `已导出：${r.filename}（导出时间 ${r.exportedAt}，${(r.bytes / 1024).toFixed(1)} KB）`;
        toast('档案已导出，请务必备份');
      }).catch(e => toast('导出失败：' + e.message));
    });
    // 导入：打开弹窗
    const impBtn = $('#vaultImportBtn');
    if (impBtn) impBtn.addEventListener('click', () => {
      $('#vaultStepFile').hidden = false; $('#vaultStepPreview').hidden = true;
      vaultMsg('');
      const lbl = $('#vaultFileLabel'); if (lbl) lbl.textContent = '点击选择 .mxvault 档案文件';
      const drop = $('#vaultFileDrop'); if (drop) drop.classList.remove('has-file');
      if ($('#vaultPwdInput')) $('#vaultPwdInput').value = '';
      vaultStep(1);
      openModal('vaultImportModal');
    });
    // 文件选中后显示文件名
    const fileInput = $('#vaultFileInput');
    if (fileInput) fileInput.addEventListener('change', () => {
      const f = fileInput.files && fileInput.files[0];
      const lbl = $('#vaultFileLabel'), drop = $('#vaultFileDrop');
      if (f && lbl) { lbl.textContent = f.name; drop && drop.classList.add('has-file'); }
    });
    const vaultStep = (n) => {
      const i1 = $('#vaultInd1'), i2 = $('#vaultInd2');
      if (i1) i1.classList.toggle('active', n === 1);
      if (i2) i2.classList.toggle('active', n === 2);
    };
    // 读取预览
    const inspectBtn = $('#vaultInspectBtn');
    if (inspectBtn) inspectBtn.addEventListener('click', async () => {
      try {
        vaultMsg('正在解密…');
        const file = ($('#vaultFileInput').files || [])[0];
        if (!file) throw new Error('请先选择档案文件');
        const pwd = String(($('#vaultPwdInput').value || ''));
        if (!pwd) throw new Error('请输入密码');
        const b64 = await readFileB64(file);
        const r = await api('/api/vault/inspect', { method: 'POST', body: { base64: b64, password: pwd } });
        window.__vaultCtx = { b64, password: pwd };
        const s = r.summary;
        const pv = $('#vaultPreview');
        if (pv) pv.innerHTML = `<div>档案导出时间：<b>${esc(s.exportedAt)}</b></div><div>来自版本：${esc(s.appVersion || '-')}</div><div>用户：<b>${esc(s.profileName)}</b>${s.hasAvatar ? '（含头像）' : ''}</div><div>收藏 <b>${s.favorites}</b> 首 · 歌单 <b>${s.playlists}</b> 个 · 历史 <b>${s.history}</b> 条 · 设置 <b>${s.settingsKeys}</b> 项 · 界面偏好 <b>${s.clientPrefsKeys || 0}</b> 项</div>`;
        // 逐项决策下拉
        const items = [['favorites','收藏'],['playlists','歌单'],['history','观看历史'],['settings','全部设置'],['profile','用户资料'],['clientPrefs','界面偏好']];
        const dd = $('#vaultDecisions');
        if (dd) dd.innerHTML = items.map(([k,label]) => `<div class="vault-decision-row"><span>${label}</span><select data-vault-key="${k}"><option value="merge">合并（推荐）</option><option value="replace">覆盖</option><option value="skip">跳过</option></select></div>`).join('');
        $('#vaultStepFile').hidden = true; $('#vaultStepPreview').hidden = false;
        if (typeof vaultStep === 'function') vaultStep(2);
        vaultMsg('');
      } catch (e) { vaultMsg('读取失败：' + e.message, 'err'); }
    });
    const backBtn = $('#vaultBackBtn');
    if (backBtn) backBtn.addEventListener('click', () => { $('#vaultStepFile').hidden = false; $('#vaultStepPreview').hidden = true; vaultStep(1); vaultMsg(''); });
    // 确认导入
    const applyBtn = $('#vaultApplyBtn');
    if (applyBtn) applyBtn.addEventListener('click', async () => {
      try {
        const ctx = window.__vaultCtx; if (!ctx) throw new Error('请先读取档案');
        if (!await mxDialog({ title: '确认导入档案', body: '现有数据会按上面选择的方式被合并或覆盖，确认继续？', okText: '确认导入' })) return;
        vaultMsg('正在导入…');
        const decisions = {};
        $$('#vaultDecisions select[data-vault-key]').forEach(sel => { decisions[sel.dataset.vaultKey] = sel.value; });
        const r = await api('/api/vault/import', { method: 'POST', body: { base64: ctx.b64, password: ctx.password, decisions } });
        // 界面偏好写回 localStorage（尊重 skip 决策）并刷新 UI
        let prefN = 0;
        if (decisions.clientPrefs !== 'skip' && r.clientPrefs) {
          prefN = applyClientPrefs(r.clientPrefs);
          try { state.prefs = { ...DEFAULT_PREFS, ...(JSON.parse(localStorage.getItem('vh-prefs') || '{}') || {}) }; } catch {}
          try { applyPrefs(); } catch {}
          try { applyTheme(document.documentElement.dataset.theme || 'dark'); } catch {}
          try { applyIconStyle(); } catch {}
          try { loadPrefsUI(); } catch {}
          try { updateDmLabels(); } catch {}
        }
        vaultMsg(`导入成功：收藏 ${r.applied.favorites || 0} · 歌单 ${r.applied.playlists || 0} · 历史 ${r.applied.history || 0} · 设置 ${r.applied.settings || 0} 项 · 界面偏好 ${prefN} 项`, 'ok');
        await loadSettings(); toast('私人档案已导入');
        setTimeout(() => closeModal('vaultImportModal'), 1500);
      } catch (e) { vaultMsg('导入失败：' + e.message, 'err'); }
    });
  }

  async function loadSettings() {
    try {
      const data = await api('/api/settings');
      const s = data.settings || {};
      const mau = $('#setMusicAutoUpdate'); if (mau) mau.checked = s.musicAutoUpdate !== false;
      const kca = $('#setKugouCommentApi'); if (kca) kca.value = s.kugouCommentApi || '';
      const wsa = $('#setWySearchApi'); if (wsa) wsa.value = s.wySearchApi || '';
      const psa = $('#setPansouApi'); if (psa) psa.value = s.pansouApi || '';
      // 用户资料（名称/头像）
      state.profile = s.profile || { name: '', avatar: '' };
      renderProfile();
      const sg = $('#setSlogans');
      if (sg && !sg.dataset.dirty) sg.value = (Array.isArray(s.slogans) && s.slogans.length ? s.slogans : DEFAULT_SLOGANS).join('\n');
      if (Array.isArray(s.slogans) && s.slogans.length) applySlogans(s.slogans);
      $('#setDir').value = s.downloadDir || '';
      $('#setConcurrent').value = String(s.maxConcurrent || 2);
      $('#setFfmpeg').value = s.ffmpegPath && s.ffmpegPath !== 'ffmpeg' ? s.ffmpegPath : '';
      $('#setFfmpegState').innerHTML = data.ffmpeg
        ? `✓ 已检测到 ffmpeg，下载将自动转封装为 MP4。当前实际保存目录：<b style="color:var(--text-2)">${esc(data.downloadDirResolved || '')}</b>`
        : `⚠ 未检测到 ffmpeg，将使用内置下载器（HLS 保存为 .ts，直链保持原格式）。<br>${state.env === 'windows' ? 'Windows 版无需手动配置，没有 ffmpeg 会自动使用内置下载器，可直接下载。' : 'NAS 上用 Docker 部署时会自带 ffmpeg，无需处理。'}` + (data.downloadDirResolved ? `<br>当前实际保存目录：<b style="color:var(--text-2)">${esc(data.downloadDirResolved)}</b>` : '');
    } catch (e) { toast('读取设置失败：' + e.message); }
    loadNetStatus();
  }

  async function loadNetStatus() {
    const st = $('#netState');
    try {
      const d = await api('/api/net/status');
      const gm = $('#setGhMirrors'); if (gm && !gm.value) gm.value = (d.githubMirrors || []).join('\n');
      const pu = $('#setProxyUrl'); if (pu) pu.value = d.proxyUrl || '';
      const tk = $('#setGhToken'); if (tk) tk.value = '';
      const q = d.quota || {};
      const qText = q.error
        ? `GitHub API 配额读取失败：${esc(q.error)}`
        : `GitHub API 配额：<b style="color:var(--text-2)">${q.remaining} / ${q.limit}</b>${q.reset ? ` · 重置时间 ${new Date(q.reset).toLocaleString()}` : ''}`;
      if (st) st.innerHTML = `${qText}<br>代理：${d.proxyUrl ? '<b style="color:var(--text-2)">' + esc(d.proxyUrl.replace(/\/\/[^@]+@/, '//***@')) + '</b>' : '未设置（直连 / 环境变量）'} · GitHub 加速源：${(d.githubMirrors || []).length} 个 · Token：${d.githubTokenSet ? '已保存' : '未设置'}`;
    } catch (e) {
      if (st) st.textContent = '读取网络状态失败：' + e.message;
    }
  }

  /* ---------------- Kazumi 规则导入 ---------------- */
  async function loadKazumiRegistry() {
    const box = $('#kzRegistry');
    const st = $('#kzStatus');
    st.textContent = '加载中…'; st.className = 'test-result';
    try {
      const r = await api('/api/kazumi/registry');
      if (!r.ok) throw new Error(r.error || '加载失败');
      box.innerHTML = r.rules.map(x => `<button type="button" class="chip" data-kz="${escAttr(x.name)}" title="点击导入 ${escAttr(x.name)} ${escAttr(x.version || '')}"><b>${esc(x.name)}</b> <small>v${esc(x.version || '')}</small></button>`).join('');
      st.textContent = `✓ 共 ${r.rules.length} 条规则，点击名称即可导入`;
      st.className = 'test-result ok';
    } catch (e) {
      st.textContent = '✗ ' + e.message; st.className = 'test-result err';
    }
  }

  async function importKazumi(body, label) {
    const st = $('#kzStatus');
    st.textContent = `正在导入 ${label} …`; st.className = 'test-result';
    try {
      const r = await api('/api/kazumi/import', { method: 'POST', body });
      st.textContent = `✓ 已${r.updated ? '更新' : '导入'}片源：${r.source.name}`;
      st.className = 'test-result ok';
      toast(`已${r.updated ? '更新' : '导入'}片源：${r.source.name}`);
      await loadSources();
    } catch (e) {
      st.textContent = '✗ ' + e.message; st.className = 'test-result err';
      toast('导入失败：' + e.message);
    }
  }

  /* ---------------- 音乐 ---------------- */
  const QUALITY_ORDER = ['128k', '192k', '320k', 'flac', 'flac24bit', 'hires', 'atmos', 'atmos_plus', 'master'];

  function getMusicHistory() { try { return JSON.parse(localStorage.getItem('vh-music-history') || '[]'); } catch { return []; } }
  function saveMusicHistory(wd) {
    let h = getMusicHistory().filter(x => x !== wd);
    h.unshift(wd); h = h.slice(0, 8);
    localStorage.setItem('vh-music-history', JSON.stringify(h));
    renderMusicTags();
  }
  function renderMusicTags() {
    const el = $('#musicTags'); if (!el) return;
    const tags = [...new Set([...getMusicHistory(), ...MUSIC_TAGS])].slice(0, 10);
    el.innerHTML = tags.map(t => `<button type="button" class="tag" data-mwd="${escAttr(t)}">${esc(t)}</button>`).join('');
  }
  function sortQualities(qs) {
    // 恢复全档位（含 192kHz/24bit=FLAC24BIT/HIRES），按 QUALITY_ORDER 排序（先生 22:55）
    return [...new Set(qs)].filter(q => QUALITY_ORDER.indexOf(q) >= 0)
      .sort((a, b) => QUALITY_ORDER.indexOf(a) - QUALITY_ORDER.indexOf(b));
  }
  function renderQualitySel() {
    const sel = $('#musicQualitySel'); if (!sel) return;
    const qs = sortQualities(state.music.qualitys && state.music.qualitys.length ? state.music.qualitys : ['128k', '320k', 'flac']);
    sel.innerHTML = qs.map(q => `<option value="${esc(q)}">${esc(String(q).toUpperCase())}</option>`).join('');
    sel.value = qs.includes(state.music.quality) ? state.music.quality : (qs.includes('320k') ? '320k' : qs[0]);
    state.music.quality = sel.value;
  }
  function applyMusicPlatforms() {
    const kw = state.music.platforms && state.music.platforms.kw;
    if (kw && Array.isArray(kw.qualitys) && kw.qualitys.length) state.music.qualitys = sortQualities(kw.qualitys);
    renderQualitySel();
  }
  async function loadMusicScripts() {
    try {
      // 音乐源状态属全局能力，不参与切页打断：避免安装/刷新源时被中断
      const data = await api('/api/music/scripts');
      state.music.scripts = data.scripts || [];
      state.music.platforms = data.platforms || {};
      renderMusicScriptsLine();
      applyMusicPlatforms();
    } catch (e) {
      const line = $('#musicScriptsLine'); if (line) line.textContent = '音乐源状态读取失败：' + e.message;
    }
  }
  function renderMusicScriptsLine() {
    const line = $('#musicScriptsLine'); if (!line) return;
    const list = state.music.scripts || [];
    if (!list.length) { line.textContent = '未安装音乐源脚本（请在「音乐源管理」中安装 lx-music 自定义源脚本）'; return; }
    line.innerHTML = '音乐源：' + list.map(s => s.ready
      ? `<span class="ok-dot">●</span> ${esc(s.title)} ${esc(s.version || '')}`
      : `<span class="err-dot">●</span> ${esc(s.title)}（未就绪）`
    ).join(' &nbsp;·&nbsp; ');
  }

  function fmtDur(s) {
    s = Number(s) || 0;
    if (!s) return '--:--';
    return Math.floor(s / 60) + ':' + String(Math.floor(s % 60)).padStart(2, '0');
  }

  let musicSearchSeq = 0;   // 防止快速切平台 / 连续搜索时旧结果覆盖新结果
  async function musicSearch(wd) {
    wd = String(wd || '').trim();
    if (!wd) { toast('请输入歌名或歌手'); return; }
    const seq = ++musicSearchSeq;
    const m = state.music;
    m.wd = wd;
    $('#searchInput').value = wd;
    updateClearBtn();
    saveMusicHistory(wd);
    $('#musicHint').hidden = true;
    const listEl = $('#musicList');
    listEl.hidden = false;
    listEl.innerHTML = `<div class="music-loading"><div class="spinner"></div><span>正在搜索「${esc(wd)}」…</span></div>`;
    window.scrollTo({ top: 0, behavior: 'smooth' });
    try {
      // 星海模式只是切换了平台栏选项集合，搜索仍按用户实际选的平台走；
      // 只有明确选「星海」时才走星海聚合（wy/kw/kg）。
      const src = state.music.platform || (state.music.mode === 'xinghai' ? 'xinghai' : 'all');
      const data = await navApi('/api/music/search?wd=' + enc(wd) + '&source=' + enc(src));
      if (seq !== musicSearchSeq) return;   // 已有更新的搜索，丢弃这次结果
      m.items = data.list || data.items || [];
      m.total = data.total || m.items.length;
      m.note = String(data.note || '');
      if (m.view !== 'search') lxSetView('search');
      if (Array.isArray(data.supports) && data.supports.length && !Object.keys(m.platforms || {}).length) {
        const qs = []; data.supports.forEach(s => (s.qualitys || []).forEach(q => qs.push(q)));
        if (qs.length) m.qualitys = sortQualities(qs);
        renderQualitySel();
      }
      renderMusicList();
    } catch (e) {
      if (isNavStale(e) || seq !== musicSearchSeq) return;
      m.items = [];
      listEl.innerHTML = `<div class="music-empty"><b>搜索失败</b><br>${esc(e.message)}</div>`;
    }
  }

  function loadMusicFav() {
    try { const a = JSON.parse(localStorage.getItem('vh-music-fav') || '[]'); return Array.isArray(a) ? a : []; } catch { return []; }
  }
  function saveMusicFav() {
    try { localStorage.setItem('vh-music-fav', JSON.stringify((state.music.fav || []).slice(0, 300))); } catch {}
    uploadClientState(); // 音乐收藏变更实时镜像，供多端同步拉取
  }
  function favKeyOf(it) { return (it.source || 'kw') + ':' + String(it.songmid || '') + ':' + String(it.name || ''); }
  function isFavTrack(it) { return (state.music.fav || []).some(f => favKeyOf(f) === favKeyOf(it)); }
  function toggleFav(idx) {
    const m = state.music;
    const list = m.viewList || m.items;
    const it = list[idx]; if (!it) return;
    const k = favKeyOf(it);
    const i = (m.fav || []).findIndex(f => favKeyOf(f) === k);
    if (i >= 0) { m.fav.splice(i, 1); toast('已取消喜欢：' + it.name); }
    else { m.fav.unshift({ ...it, _quality: it._quality || m.quality }); toast('已喜欢：' + it.name); }
    saveMusicFav();
    if (m.view === 'fav') renderFavList(); else renderMusicList();
  }
  function trackRowHtml(it, i, playingIdx, extra) {
    const m = state.music;
    const qs = sortQualities(m.qualitys && m.qualitys.length ? m.qualitys : ['128k', '320k', 'flac']);
    const curQ = it._quality || m.quality || '320k';
    const q = String(it.quality || '').toLowerCase();
    const qLabel = q === 'flac' || /hires|24bit|sq/.test(q) ? 'SQ' : (q === '320k' ? 'HQ' : (q === '128k' ? '128K' : ''));
    const fav = isFavTrack(it);
    // 原始来源小标签始终保留（网易云/酷我/酷狗…）；星海模式再「额外」加一个星海标签
    const xinghaiMode = state.music.mode === 'xinghai' || it._xinghai;
    const srcName = ({ wy: '网易云', tx: 'QQ音乐', kg: '酷狗', mg: '咪咕', qs: '汽水', kw: '酷我' })[it.source || 'kw'] || '酷我';
    const pic = it.pic ? proxyImg(it.pic) : '';
    return `
      <div class="track ${i === playingIdx ? 'playing' : ''}" data-idx="${i}" style="animation-delay:${Math.min(i, 12) * 18}ms">
        <span class="track-idx">${i === playingIdx ? '♪' : (i + 1)}</span>
        <div class="track-name" title="${escAttr(it.name)}">
          <span class="track-cover">${pic ? `<img src="${escAttr(pic)}" alt="" loading="lazy" onerror="this.style.display='none'">` : `<i>${esc((it.name || '♪').slice(0, 1))}</i>`}</span>
          <span class="tn-text">${esc(it.name)}${qLabel ? `<span class="track-tag">${qLabel}</span>` : ''}<span class="track-src ${it.source || 'kw'}">${srcName}</span>${xinghaiMode ? '<span class="track-src xinghai">星海</span>' : ''}</span>
        </div>
        <div class="track-singer" title="${escAttr(it.singer || '')}">${esc(it.singer || '未知艺术家')}</div>
        <div class="track-album" title="${escAttr(it.album || '')}">${esc(it.album || '—')}</div>
        <div class="track-dur">${fmtDur(it.duration)}</div>
        <div class="track-meta" aria-hidden="true">
          <div class="tm-title">${esc(it.name)}</div>
          <div class="tm-sub">${qLabel ? `<span class="tm-q">${qLabel}</span>` : ''}${esc(it.singer || '未知艺术家')}${it.album && it.album !== '—' ? ' · ' + esc(it.album) : ''}</div>
        </div>
        <div class="track-ops">
          <button type="button" class="track-q" data-q="${i}" title="音质：${escAttr(String(curQ).toUpperCase())}">${esc(String(curQ).toUpperCase())}</button>
          <button class="track-play" data-play="${i}" title="播放" aria-label="播放"><svg viewBox="0 0 24 24" width="13" height="13" aria-hidden="true"><path d="M7 5.5v13l10-6.5z" fill="currentColor"/></svg></button>
          <button class="track-more" data-more="${i}" title="更多操作" aria-label="更多操作"><svg viewBox="0 0 24 24" width="14" height="14" aria-hidden="true"><circle cx="12" cy="6" r="1.4" fill="currentColor"/><circle cx="12" cy="12" r="1.4" fill="currentColor"/><circle cx="12" cy="18" r="1.4" fill="currentColor"/></svg></button>
          ${extra || ''}
        </div>
      </div>`;
  }
  function renderMusicList() {
    const m = state.music;
    const el = $('#musicList');
    if (!el) return;
    m.viewList = m.items;
    const th = $('#lxThead');
    if (!m.items.length) {
      if (th) th.hidden = true;
      el.innerHTML = m.note
        ? `<div class="music-empty"><b>网易云暂时搜不到歌</b><br>${esc(m.note)}</div>`
        : `<div class="music-empty">没有找到「${esc(m.wd)}」相关的歌曲。<br>试试只输入歌名或歌手名。</div>`;
      return;
    }
    if (th) th.hidden = false;
    el.innerHTML = m.items.map((it, i) => trackRowHtml(it, i, m.playingIdx)).join('');
  }
  function renderFavList() {
    const m = state.music;
    const el = $('#lxFavList');
    if (!el) return;
    m.viewList = m.fav || [];
    const th = $('#lxFavThead');
    const empty = $('#lxFavEmpty');
    if (!m.fav.length) {
      el.innerHTML = '';
      if (th) th.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    if (th) th.hidden = false;
    el.innerHTML = m.fav.map((it, i) => trackRowHtml(it, i, m.playingIdx)).join('');
  }
  function renderHistView() {
    const el = $('#lxHistTags'); if (!el) return;
    const hist = getMusicHistory();
    const empty = $('#lxHistEmpty');
    if (empty) empty.hidden = hist.length > 0;
    el.innerHTML = hist.map(t => `<button type="button" class="tag" data-mwd="${escAttr(t)}">${esc(t)}</button>`).join('');
  }
  function renderQueueList() {
    const m = state.music;
    const el = $('#lxQueueList');
    if (!el) return;
    m.viewList = m.queue || [];
    const th = $('#lxQueueThead');
    const empty = $('#lxQueueEmpty');
    if (!m.queue.length) {
      el.innerHTML = '';
      if (th) th.hidden = true;
      if (empty) empty.hidden = false;
      return;
    }
    if (empty) empty.hidden = true;
    if (th) th.hidden = false;
    const playIdx = m.playingTrack ? m.queue.findIndex(x => favKeyOf(x) === favKeyOf(m.playingTrack)) : -1;
    el.innerHTML = m.queue.map((it, i) => trackRowHtml(it, i, playIdx)).join('');
  }

  /* ---------------- 歌词 ---------------- */
  // 过滤 LRC 里的制作人员元信息行（词/曲/编曲/录音/混音…），只留歌词正文。
  // 只匹配「已知制作角色：内容」格式，避免误删正文里含冒号的歌词。
  function isMetaLyricLine(text) {
    const t = String(text || '').trim();
    if (!t) return true;
    const role = t.split(/[：:]/)[0].trim();
    const metaRoles = /^(词|曲|编曲|制作人|合声|合声编写|和声|和声编写|吉他|贝斯|鼓|录音|录音助理|录音工程|混音|混音工程|母带|监制|制作|出品|发行|演唱|歌手|作词|作曲|原唱|LT|LRC|歌词|by|作词者|作曲者)$/i;
    if (metaRoles.test(role)) return true;
    // 首行「歌名 - 歌手」格式
    if (/^(.+?\s+-\s+.+)$/.test(t) && !/[，。！？]/.test(t)) return true;
    return false;
  }
  // 把歌词行渲染到底栏 + 唱片页（在线歌词与本地歌词共用）
  function renderLyricLines(lines) {
    const body = $('#lyricBody'), disc = $('#discLyricBody');
    if (!body) return;
    const rowHtml = lines.map((l, i) => `<div class="lyric-line" data-i="${i}"><span class="lyric-orig">${esc(l.text)}</span>${l.trans ? `<span class="lyric-trans">${esc(l.trans)}</span>` : ''}</div>`).join('');
    body.innerHTML = rowHtml;
    if (disc) disc.innerHTML = rowHtml;
    state.music.lyric = { lines, els: [...body.querySelectorAll('.lyric-line')], discEls: disc ? [...disc.querySelectorAll('.lyric-line')] : [], idx: -1 };
    syncLyric(true);
  }
  async function loadLyric(track) {
    const body = $('#lyricBody'); if (!body) return;
    // 切歌竞态：每次请求带序号，只有最后一次请求能写入，防止旧歌歌词串到新歌
    const seq = (state.music.lyricSeq = (state.music.lyricSeq || 0) + 1);
    const live = () => seq === state.music.lyricSeq && state.music.playingTrack && favKeyOf(state.music.playingTrack) === favKeyOf(track);
    const tt = $('#lyricTitle'), ts = $('#lyricSub');
    if (tt) tt.textContent = track.name || '歌词';
    if (ts) ts.textContent = (track.singer || '') + (track.album ? ' · ' + track.album : '');
    body.innerHTML = '<div class="lx-empty">歌词加载中…</div>';
    const disc = $('#discLyricBody');
    if (disc) disc.innerHTML = '<div class="lx-empty">歌词加载中…</div>';
    state.music.lyric = null;
    mpLyricText('♪ 正在加载歌词…', '');
    try {
      const r = await api('/api/music/lyric?source=' + enc(track.source || 'kw') + '&songmid=' + enc(track.songmid || '') + '&name=' + enc(track.name || '') + '&singer=' + enc(track.singer || ''));
      if (!live()) return;   // 已切歌，丢弃这次结果
      const rawLines = r.lines || [];
      // 过滤制作名单元信息；若过滤后为空则回退原文（避免歌词全丢）
      let lines = rawLines.filter(l => !isMetaLyricLine(l.text));
      if (!lines.length && rawLines.length) lines = rawLines;
      if (!lines.length) {
        body.innerHTML = '<div class="lx-empty">暂无歌词</div>';
        if (disc) disc.innerHTML = '<div class="lx-empty">暂无歌词</div>';
        mpLyricText('♪ 暂无歌词', '');
        return;
      }
      renderLyricLines(lines);
    } catch (e) {
      if (!live()) return;
      body.innerHTML = `<div class="lx-empty">获取歌词失败：${esc(e.message)}</div>`;
      if (disc) disc.innerHTML = `<div class="lx-empty">获取歌词失败：${esc(e.message)}</div>`;
      mpLyricText('♪ 歌词获取失败', '');
    }
  }
  function mpLyricText(cur, next) {
    const a = $('#mpLyricCur'), b = $('#mpLyricNext');
    if (!a || !b) return;
    a.textContent = cur; b.textContent = next;
    a.classList.remove('anim'); b.classList.remove('anim');
    void a.offsetWidth;
    a.classList.add('anim'); b.classList.add('anim');
  }
  function syncLyric(force) {
    const L = state.music.lyric;
    const audio = $('#musicAudio');
    if (!L || !L.lines || !L.lines.length || !audio) return;
    const t = audio.currentTime || 0;
    let idx = -1;
    for (let i = 0; i < L.lines.length; i++) { if (L.lines[i].t <= t + 0.25) idx = i; else break; }
    if (idx === L.idx && !force) return;
    L.idx = idx;
    L.els.forEach((el, i) => el.classList.toggle('active', i === idx));
    (L.discEls || []).forEach((el, i) => el.classList.toggle('active', i === idx));
    const cur = L.els[idx];
    if (cur && cur.scrollIntoView) cur.scrollIntoView({ block: 'center', behavior: 'smooth' });
    const dcur = (L.discEls || [])[idx], box = $('#discLyricBody');
    if (dcur && box && box.offsetParent !== null) {
      box.scrollTo({ top: Math.max(0, dcur.offsetTop - box.clientHeight / 2 + dcur.offsetHeight / 2), behavior: 'smooth' });
    }
    const now = L.lines[idx], nxt = L.lines[idx + 1];
    mpLyricText(now ? now.text : '♪ ' + (state.music.playingTrack?.name || '正在播放'), nxt ? nxt.text : '');
  }

  // 逐字歌词（卡拉OK）：按行时长把字符均分，逐帧推进填充比例；LRC 没有字级时间戳时的近似实现
  let karaokeRaf = 0;
  function karaokeTick() {
    if (document.hidden) { karaokeRaf = 0; return; }
    const L = state.music.lyric, a = $('#musicAudio');
    const on = state.music.karaokeOn && L && L.lines && L.lines.length;
    if (!on) { karaokeRaf = 0; return; }
    const t = a ? (a.currentTime || 0) : 0;
    const idx = L.idx;
    if (idx >= 0 && L.lines[idx]) {
      const cur = L.lines[idx], next = L.lines[idx + 1];
      const end = next ? next.t : (cur.t + 5);
      const span = Math.max(0.1, end - cur.t);
      const p = Math.max(0, Math.min(1, (t - cur.t) / span));
      const el = (L.els || [])[idx], dEl = (L.discEls || [])[idx];
      if (el) el.style.setProperty('--karaoke', (p * 100).toFixed(1) + '%');
      if (dEl) dEl.style.setProperty('--karaoke', (p * 100).toFixed(1) + '%');
    }
    karaokeRaf = requestAnimationFrame(karaokeTick);
  }
  function startKaraoke() { if (!karaokeRaf) karaokeRaf = requestAnimationFrame(karaokeTick); }

  /* ---------------- 网易云风格唱片页 / 工具行 / 音频可视化 ---------------- */
  const MX_DISC_STYLES = ['vinyl', 'square', 'vinyl-spin', 'round'];
  const mxDiscStyle = () => {
    const s = localStorage.getItem('mx-disc-style');
    return MX_DISC_STYLES.includes(s) ? s : 'vinyl';
  };
  // 应用封面样式：同步视觉 class + 三个切换按钮的 active 态
  function applyDiscStyle(style) {
    const vis = $('#discVisual');
    if (vis) vis.className = 'disc-visual mode-' + style + (vis.classList.contains('paused') ? ' paused' : '') + (vis.classList.contains('switching') ? ' switching' : '');
    $$('#discStyleSwitch .dss-btn').forEach(b => b.classList.toggle('active', b.dataset.dstyle === style));
    // 液态球模式气泡永远默认打开，工具栏不再显示「气泡」开关（先生 22:28）
    const bt = document.querySelector('.disc-bubble-toggle');
    if (bt) bt.hidden = (style === 'round');
    // WebGL 球只在 round(液态球) + 液态玻璃开启时激活；方图/黑胶各走自己的 CSS，不能被顶掉
    syncAmbient();
  }
  // 唱片页工具栏显隐（先生要求可开关）
  function applyDiscTools() {
    document.documentElement.classList.toggle('disc-tools-off', state.prefs.discToolsOn === false);
  }
  // 统一的 WebGL 氛围调度：所有入口（初始化/开关/切页/导入档案/切封面）都走这里，保证兼容一致
  // 规则：开关开 + 液态玻璃 + 完整性能 → 启动；唱片页且是液态球(round) → 画球(orb)，否则全站点阵光斑(ambient)
  function syncAmbient() {
    if (!window.MXAmbient) return;
    const root = document.documentElement;
    // 气泡开关独立可控（归在性能与气泡特效分组）：不再因 perf-lite 或手机端绕过开关
    const enabled = state.prefs.ambientOn !== false && root.classList.contains('liquid')
      && !root.classList.contains('no-anim');
    try {
      if (!enabled) { window.MXAmbient.stop(); return; }
      const discOpen = $('#discModal')?.classList.contains('open');
      const style = mxDiscStyle();
      // 液态球模式气泡恒开且隐藏开关；其余唱片样式由工具栏「气泡」开关控制；首页气泡默认开
      const wantOrb = discOpen && style === 'round';
      const wantAmbient = (!discOpen && state.prefs.pageAmbientOn !== false)
        || (discOpen && (style === 'round' || state.prefs.discBubbleOn !== false));
      if (!wantOrb && !wantAmbient) { window.MXAmbient.stop(); return; }
      // 复用主程序频谱：captureStream 影子流，跨域不静音；主页/唱片页气泡均随音乐律动
      try {
        if (ensureAudioGraph()) {
          if (visualCtx && visualCtx.state === 'suspended') visualCtx.resume().catch(() => {});
          attachVisualStream();
        }
      } catch {}
      if (visualAnalyser) window.MXAmbient.setAnalyser(visualAnalyser);
      window.MXAmbient.start(wantOrb ? 'orb' : 'ambient', discOpen && (wantOrb || state.prefs.discBubbleOn !== false));
      if (wantOrb) {
        const cover = ['#discRoundImg', '#discCoverImg', '#discSquareImg', '.mp-cover img']
          .map(s => $(s)).find(el => el && el.complete && el.naturalWidth);
        if (cover) window.MXAmbient.setCover(cover);
        window.MXAmbient.refresh();
      }
    } catch {}
  }
  const mxVisualColor = () => localStorage.getItem('mx-visual-color') || '#ff6a3d';
  const MX_MODES = ['list-order', 'list-loop', 'loop-one', 'shuffle'];
  const MX_MODE_LABEL = { 'list-order': '顺序', 'list-loop': '列表循环', 'loop-one': '单曲', 'shuffle': '随机' };
  let visualCtx = null, visualSrc = null, visualAnalyser = null, visualRaf = 0, visualSilentGain = null;
  // 频谱每柱独立峰值 + 时间平滑：保证每根柱都有各自起伏，不会整排齐平成等高条
  let visualPeaks = [], visualVals = [], visualSens = 0;
  /* 10 段均衡器：只作用于取样副本，绝不接入主音频输出 */
  const EQ_FREQS = [31, 62, 125, 250, 500, 1000, 2000, 4000, 8000, 16000];
  let eqFilters = [];

  /* 关键修复：不再用 createMediaElementSource(a) 劫持主音频。
     劫持后跨域音频（星海官方直链等）会被 Web Audio 按规范静音，AudioContext 挂起也会静音——
     这正是"一开音频显示就没声音"的根因；旧代码只在 play 事件 resume 治标不治本
     （劫持发生在播放中途、不会对跨域生效）。
     改为 captureStream() 取影子流做频谱分析，主播放始终走 <audio> 原生输出，彻底解耦。 */
  function ensureAudioGraph() {
    // iOS 27.3 根治「只响 1 秒就没声音」：WKWebView 内 AudioContext + MediaStreamSource
    // 会抢占系统 AVAudioSession 输出，主 <audio> 随即静音；iOS 不建音频图，只给虚拟
    // analyser（全 0 数据），让频谱走增强版兜底波形，主播放 100% 走原生输出。
    if (IS_IOS_SHELL) {
      if (!visualAnalyser) {
        visualAnalyser = { fftSize: 4096, frequencyBinCount: 2048,
          getByteFrequencyData: function (a) { if (a && a.fill) a.fill(0); } };
      }
      return true;
    }
    if (visualCtx && visualAnalyser) return true;
    try {
      const a = $('#musicAudio');
      const AC = window.AudioContext || window.webkitAudioContext;
      if (!AC || !a) return false;
      visualCtx = new AC();
      eqFilters = EQ_FREQS.map((f, i) => {
        const b = visualCtx.createBiquadFilter();
        b.type = (i === 0) ? 'lowshelf' : (i === EQ_FREQS.length - 1) ? 'highshelf' : 'peaking';
        b.frequency.value = f; b.Q.value = 1; b.gain.value = 0;
        return b;
      });
      visualAnalyser = visualCtx.createAnalyser();
      // 高分辨率 FFT：真实频谱需要足够 bin 才能在低频段分辨出高低错落（对齐 Lume 的做法）
      visualAnalyser.fftSize = 4096; visualAnalyser.smoothingTimeConstant = 0.42;
      // 静音汇聚节点：仅驱动音频图被渲染，gain=0 不会向外发出任何声音
      visualSilentGain = visualCtx.createGain();
      visualSilentGain.gain.value = 0;
      for (let i = 0; i < eqFilters.length - 1; i++) eqFilters[i].connect(eqFilters[i + 1]);
      if (eqFilters.length) eqFilters[eqFilters.length - 1].connect(visualAnalyser);
      visualAnalyser.connect(visualSilentGain);
      visualSilentGain.connect(visualCtx.destination);
      applyEqPrefs();
      return true;
    } catch (e) {
      try { if (visualCtx) visualCtx.close(); } catch {}
      visualCtx = null; visualAnalyser = null;
      return false;
    }
  }

  // 把影子流接到分析链；取样失败只影响频谱显示，绝不影响声音
  function attachVisualStream() {
    if (!visualCtx || !visualAnalyser) return false;
    const a = $('#musicAudio');
    if (!a || typeof a.captureStream !== 'function') return false;
    try {
      const stream = a.captureStream();
      const tracks = (stream && stream.getAudioTracks) ? stream.getAudioTracks() : [];
      if (!tracks.length) return false;
      if (visualSrc) { try { visualSrc.disconnect(); } catch {} visualSrc = null; }
      visualSrc = visualCtx.createMediaStreamSource(stream);
      visualSrc.connect(eqFilters[0] || visualAnalyser);
      return true;
    } catch { return false; }
  }
  // 切歌淡入：用 audio.volume 平滑过渡，不依赖 AudioContext
  let fadeRaf = 0;
  function fadeInAudio(a) {
    const ms = Number(state.prefs.fadeMs) || 0;
    if (!a) return;
    a.dataset.volProg = '1';   // 标记：程序设音量，不写入记忆
    if (ms < 50) { a.volume = getSavedVolume(); a.dataset.volProg = ''; return; }
    if (fadeRaf) cancelAnimationFrame(fadeRaf);
    const target = getSavedVolume(), t0 = performance.now();
    const step = () => {
      const p = Math.min(1, (performance.now() - t0) / ms);
      a.dataset.volProg = '1';
      try { a.volume = Math.max(0, Math.min(1, target * (0.15 + 0.85 * p))); } catch {}
      if (p < 1) fadeRaf = requestAnimationFrame(step);
      else { fadeRaf = 0; a.volume = target; a.dataset.volProg = ''; }  // 结束时精确回到记忆值并释放写入标记
    };
    fadeRaf = requestAnimationFrame(step);
  }

  function applyEqPrefs() {
    if (!eqFilters.length) return;
    const gains = state.prefs.eqOn === false ? [] : (state.prefs.eqGains || []);
    eqFilters.forEach((f, i) => { try { f.gain.value = Number(gains[i]) || 0; } catch {} });
  }
  function eqWrapSync(gains) {
    const wrap = $('#eqSliders'); if (!wrap) return;
    wrap.querySelectorAll('.eq-slider').forEach(el => {
      const i = Number(el.dataset.eqi); el.value = String(gains[i] || 0);
      const b = el.parentElement.querySelector('.eq-val');
      if (b) { const v = Number(gains[i]) || 0; b.textContent = (v > 0 ? '+' : '') + v; }
    });
  }

  function mxMode() { const m = localStorage.getItem('mx-play-mode'); return MX_MODES.includes(m) ? m : 'list-order'; }
  function fmtTime(s) { s = Number(s) || 0; if (!isFinite(s) || s < 0) s = 0; return String(Math.floor(s / 60)).padStart(2, '0') + ':' + String(Math.floor(s % 60)).padStart(2, '0'); }

  let coverSeq = 0;
  async function backfillCover(track) {
    if (!track || track.pic) return;
    const seq = ++coverSeq;
    const name = String(track.name || '').trim(); if (!name) return;
    const src = String(track.source || 'kw').toLowerCase();
    const pickHit = (list) => {
      if (!list || !list.length) return null;
      const withPic = list.filter(x => x.pic);
      if (!withPic.length) return null;
      // 优先同名同歌手，其次同名，否则带封面的第一条
      return withPic.find(x => x.name === name && x.singer && track.singer && x.singer.indexOf(track.singer) >= 0)
        || withPic.find(x => x.name === name)
        || withPic[0];
    };
    try {
      const kw = name + (track.singer ? ' ' + track.singer : '');
      // 先同平台，再跨平台兜底：酷狗/汽水等源搜索不返回封面，统一去酷我找同曲补图
      const sources = src === 'kw' ? ['kw'] : [src, 'kw'];
      for (const s of sources) {
        const r = await api('/api/music/search?source=' + enc(s) + '&wd=' + enc(kw));
        if (seq !== coverSeq || !state.music.playingTrack || favKeyOf(state.music.playingTrack) !== favKeyOf(track)) return;
        const hit = pickHit(r.list || r.items || []);
        if (!hit) continue;
        track.pic = hit.pic;
        if (state.music.playingTrack && favKeyOf(state.music.playingTrack) === favKeyOf(track)) {
          updateDiscInfo(track);
          const cov = $('#mpCover');
          if (cov) cov.innerHTML = `<img src="${esc(proxyImg(track.pic))}" alt="">`;
        }
        return;
      }
    } catch {}
  }

  function updateDiscInfo(track) {
    if (!track) return;
    const set = (id, txt) => { const el = $('#' + id); if (el) el.textContent = txt; };
    set('discHeadTitle', track.name || '正在播放');
    set('discNowName', track.name || '正在播放');
    set('discNowSub', track.singer || '未知艺术家');
    set('discNowAlbum', track.album ? ('专辑：' + track.album) : '');
    set('discLyricTitle', (track.name || '歌词') + (track.singer ? ' · ' + track.singer : ''));
    set('discSqName', track.name || '—');
    set('discSqSinger', track.singer || '未知艺术家');
    set('discSqAlbum', track.album || track.name || '—');
    // 唱片下方歌曲信息（黑胶/圆形模式共用）
    set('discMetaName', track.name || '—');
    set('discMetaSinger', track.singer || '未知艺术家');
    set('discMetaAlbum', track.album || track.name || '—');
    const pic = track.pic ? proxyImg(track.pic) : '';
    ['discCoverImg', 'discSquareImg', 'discRoundImg'].forEach(id => {
      const el = $('#' + id); if (!el) return;
      const holder = el.parentElement;
      if (holder) {
        holder.dataset.fallback = String(track.name || '幕星').trim().charAt(0) || '★';
        holder.classList.toggle('no-pic', !pic);
        // 封面代理拉不到图时显示歌名首字占位，不留一片空白
        if (!el.dataset.fallbackBound) {
          el.dataset.fallbackBound = '1';
          el.addEventListener('error', () => { el.style.display = 'none'; holder.classList.add('no-pic'); backfillCover(track); });
          el.addEventListener('load', () => {
            el.style.display = ''; holder.classList.remove('no-pic');
            // 封面到位后喂给 WebGL 球（跨域图无法作纹理时 shader 自动退回纯球）
            if ((id === 'discRoundImg' || id === 'discCoverImg' || id === 'discSquareImg') && window.MXAmbient && window.MXAmbient.isActive && window.MXAmbient.isActive()) {
              try { window.MXAmbient.setCover(el); } catch {}
            }
          });
        }
      }
      if (pic) { el.src = pic; el.style.display = ''; }
      else { el.removeAttribute('src'); el.style.display = 'none'; }   // 空 src 会被当成页面地址
    });
    if (!pic) backfillCover(track);   // 没有封面：按歌名再搜一次补图
    const fav = $('#discFav');
    if (fav) { const on = isFavTrack(track); fav.classList.toggle('active', on); fav.title = on ? '取消喜欢' : '喜欢这首歌'; }
  }

  // 同步左下角浮动条（歌名/歌手/封面），并在非音乐栏目显示
  function syncMiniDock(track) {
    const dock = $('#miniDock'); if (!dock) return;
    const name = $('#miniDockName'), sub = $('#miniDockSub'), cover = $('#miniDockCover');
    if (name) name.textContent = track.name || '未播放';
    if (sub) sub.textContent = track.singer ? (track.singer + (track.album ? ' · ' + track.album : '')) : '未知歌手';
    if (cover) cover.innerHTML = track.pic
      ? `<img src="${esc(proxyImg(track.pic))}" alt="">`
      : '<svg viewBox="0 0 24 24" width="20" height="20"><path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/><circle cx="7" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="16" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
    // 先生规则：只有「音乐/下载库」用底部条，其它栏位显示左下角 mini-dock
    const showDock = !['music', 'library'].includes(state.mode) && !!state.music.playingTrack;
    dock.hidden = !showDock;
    document.body.classList.toggle('md-active', showDock);
    updatePlayerFloat();
  }
  // ===== 听歌时间：毫秒级精准累计（单调时钟 + 音频进度双校验，排除拖动/卡顿/后台） =====
  const ltState = { lastPerf: 0, lastAudio: 0, pendingMs: 0, key: '', track: null };
  const ltKeyOf = t => String((t && t.key) || `${(t && t.singer) || ''}|${(t && t.name) || ''}`).trim().toLowerCase();
  function ltFlush(force) {
    if (!ltState.pendingMs) return;
    if (!force && ltState.pendingMs < 2000) return;
    const ms = Math.round(ltState.pendingMs);
    const t = ltState.track;
    if (!t || ms <= 0 || ms > 30000) { ltState.pendingMs = 0; return; }
    const k = ltKeyOf(t); if (!k || k === '|') { ltState.pendingMs = 0; return; }
    ltState.pendingMs = 0;
    api('/api/listen-time/add', { method: 'POST', body: { ms, key: k, name: t.name, singer: t.singer, album: t.album } }).catch(() => {});
  }
  function ltTick() {
    const a = $('#musicAudio'), now = performance.now(), t = state.music.playingTrack;
    if (!a || !t || a.paused || a.ended || !a.src || document.hidden) {
      ltState.lastPerf = now; ltState.lastAudio = a ? a.currentTime : 0;
      ltFlush(true); return;
    }
    const k = ltKeyOf(t);
    if (k !== ltState.key || k === '|') {
      ltFlush(true);
      ltState.key = k; ltState.track = t;
      ltState.lastPerf = now; ltState.lastAudio = a.currentTime;
      return;
    }
    const wall = Math.max(0, now - ltState.lastPerf);
    const audioDelta = a.currentTime - ltState.lastAudio;
    ltState.lastPerf = now; ltState.lastAudio = a.currentTime;
    // 拖动/跳转/缓冲重置：音频进度异常直接丢弃本次
    if (audioDelta < -0.15 || audioDelta > 1.5) return;
    // 取墙钟与音频推进的较小值：卡顿不多算、倍速不多算，精确到毫秒
    const valid = Math.min(wall, Math.max(0, audioDelta * 1000));
    if (valid > 0 && valid < 2000) ltState.pendingMs += valid;
    ltFlush(false);
  }
  function fmtListenTime(ms) {
    const s = Math.floor((Number(ms) || 0) / 1000);
    if (s < 60) return s + ' 秒';
    const m = Math.floor(s / 60), ss = s % 60;
    if (m < 60) return ss ? `${m} 分 ${ss} 秒` : `${m} 分钟`;
    const h = Math.floor(m / 60), mm = m % 60;
    return mm ? `${h} 小时 ${mm} 分` : `${h} 小时`;
  }
  async function loadListenTime() {
    try {
      const d = await api('/api/listen-time');
      const total = $('#ltTotal'), today = $('#ltToday'), tracks = $('#ltTracks'), top = $('#ltTop');
      if (total) total.textContent = fmtListenTime(d.totalMs);
      if (today) today.textContent = fmtListenTime(d.todayMs);
      if (tracks) tracks.textContent = String(d.trackCount || 0);
      if (top) top.innerHTML = (d.top || []).slice(0, 5).map((x, i) =>
        `<div class="lt-row"><span class="lt-rank">${i + 1}</span><span class="lt-name" title="${escAttr(x.name)}">${esc(x.name)}</span><span class="lt-artist">${esc(x.singer || '未知歌手')}</span><span class="lt-ms">${fmtListenTime(x.ms)}</span></div>`
      ).join('') || '<div class="lt-empty">还没有听歌记录，播放歌曲后自动累计</div>';
      return d;
    } catch {}
  }
  // ===== 多端同步：本机 localStorage 镜像与合并 =====
  const SYNC_LS_KEYS = ['vh-prefs', 'vh-theme', 'vh-music-fav', 'vh-music-history', 'vh-history', 'vh-hidden-tags', 'mx-spectrum-lyric', 'mx-disc-style', 'mx-karaoke'];
  function collectClientState() {
    const out = {};
    for (const k of SYNC_LS_KEYS) { const v = localStorage.getItem(k); if (v !== null) out[k] = v; }
    if (state && state.prefs) out['vh-prefs'] = JSON.stringify(state.prefs);
    if (state && state.theme) out['vh-theme'] = state.theme;
    return out;
  }
  function uploadClientState() {
    return api('/api/sync/client-state', { method: 'PUT', body: { state: collectClientState() } }).catch(() => null);
  }
  function applyClientState(state) {
    if (!state || typeof state !== 'object') return;
    for (const k of SYNC_LS_KEYS) {
      if (state[k] === undefined) continue;
      const cur = localStorage.getItem(k);
      if (k === 'vh-prefs' && cur && typeof state[k] === 'string') {
        // 外观设置按最后修改时间合并，谁后改谁生效，避免旧默认色覆盖自定义主题色
        try {
          const a = JSON.parse(cur) || {}, b = JSON.parse(state[k]) || {};
          const ta = Number(a._mxPrefsAt) || 0, tb = Number(b._mxPrefsAt) || 0;
          localStorage.setItem(k, JSON.stringify(tb > ta ? { ...a, ...b } : (tb < ta ? { ...b, ...a } : { ...a, ...b })));
        } catch {}
      } else if (k === 'vh-theme') {
        try {
          const pa = JSON.parse(localStorage.getItem('vh-prefs') || '{}') || {};
          const pb = JSON.parse(state['vh-prefs'] || '{}') || {};
          if ((Number(pb._mxPrefsAt) || 0) > (Number(pa._mxPrefsAt) || 0)) localStorage.setItem(k, state[k]);
        } catch {}
      } else if ((k === 'vh-music-fav' || k === 'vh-music-history' || k === 'vh-history') && cur) {
        try {
          const a = JSON.parse(cur), b = JSON.parse(state[k]);
          const seen = new Set((Array.isArray(a) ? a : []).map(x => String(x.key || x.songmid || x.id || x.name || '')));
          const merged = Array.isArray(a) ? a.slice() : [];
          for (const x of (Array.isArray(b) ? b : [])) {
            const kk = String(x.key || x.songmid || x.id || x.name || '');
            if (!seen.has(kk)) { seen.add(kk); merged.push(x); }
          }
          localStorage.setItem(k, JSON.stringify(merged));
        } catch {}
      } else if (cur !== state[k]) localStorage.setItem(k, state[k]);
    }
  }
  async function loadSyncState() {
    try {
      const d = await api('/api/sync/state');
      const id = d.identity, c = d.config;
      const nameEl = $('#syncDeviceName'); if (nameEl && document.activeElement !== nameEl) nameEl.value = id.deviceName || '';
      const codeEl = $('#syncCode'); if (codeEl) codeEl.textContent = id.code;
      const ipEl = $('#syncLocalIp');
      if (ipEl) {
        const port = d.port || 8787;
        const urls = (d.ips || []).map(x => 'http://' + x.address + ':' + port);
        ipEl.textContent = urls.length ? urls.join('  ·  ') : '未检测到局域网 IP，无法跨机配对（请检查网络或设置 MX_LAN_IP）';
        ipEl.dataset.copy = urls[0] || '';
      }
      const autoEl = $('#syncAuto'); if (autoEl) autoEl.checked = c.autoSync !== false;
      const intEl = $('#syncInterval'); if (intEl) intEl.value = c.intervalMin || 5;
      $$('#syncItems [data-syncitem]').forEach(el => { el.checked = c.items[el.dataset.syncitem] !== false; });
      const list = $('#syncPeersList'), empty = $('#syncPeersEmpty');
      if (empty) empty.hidden = c.peers.length > 0;
      if (list) list.innerHTML = c.peers.map(p => `
        <div class="sync-peer">
          <span class="sync-peer-ic">▣</span>
          <div class="sync-peer-info"><b>${esc(p.name || '未命名设备')}</b><small>${esc(p.url || '由对方主动同步')} · ${p.lastSync ? '上次同步 ' + esc(p.lastSync.slice(5, 16).replace('T', ' ')) : '尚未同步'}</small></div>
          <div class="sync-peer-btns">
            <button type="button" class="mini-btn ghost" data-syncgo="${escAttr(p.deviceId)}">同步</button>
            <button type="button" class="mini-btn ghost" data-syncrm="${escAttr(p.deviceId)}">移除</button>
          </div>
        </div>`).join('');
      const log = $('#syncLogCard');
      if (log) log.innerHTML = (c.log || []).length ? c.log.slice(0, 8).map(l =>
        `<div class="sync-log">${esc(String(l.at || '').slice(5, 16).replace('T', ' '))} · ${esc(l.device)}：${esc((l.items || []).join('、') || '无变更')}</div>`
      ).join('') : '<div class="sync-empty">暂无同步记录</div>';
    } catch {}
  }
  async function refreshSyncedProfile() {
    try {
      const d = await api('/api/settings');
      const s = (d && d.settings) || {};
      if (s.profile) { state.profile = s.profile; renderProfile(); }
      if (Array.isArray(s.slogans) && s.slogans.length) applySlogans(s.slogans);
      // 同步服务端权威外观设置：主题色/辅助色/文字颜色/歌词高亮/歌词字号全量恢复
      let themeFromServer = false;
      if (s._prefs && typeof s._prefs === 'object') {
        const a = state.prefs || {}, b = s._prefs;
        const ta = Number(a._mxPrefsAt) || 0, tb = Number(b._mxPrefsAt) || 0;
        state.prefs = tb > ta ? { ...a, ...b } : (tb < ta ? { ...b, ...a } : { ...a, ...b });
        localStorage.setItem('vh-prefs', JSON.stringify(state.prefs));
        themeFromServer = tb >= ta || !ta;
      }
      if (themeFromServer && s.theme && ['dark', 'light', 'eva', 'custom'].includes(s.theme) && (IS_IOS_SHELL ? ['dark', 'light', 'custom'].includes(s.theme) : true)) {
        state.theme = s.theme;
        document.documentElement.setAttribute('data-theme', s.theme);
        localStorage.setItem('vh-theme', s.theme);
      }
      try { loadPrefsUI(); } catch {}
      applyPrefs();
      try { applyTheme(state.theme); } catch {}
      // 同步后刷新听歌/观影时长与等级
      try { loadLevels(); } catch {}
      try { loadListenTime(); } catch {}
    } catch {}
  }
  setTimeout(() => { window.__mxSyncBooted = true; }, 2500);
  let mxSyncDebounce = null;
  function scheduleAutoSync() {
    try {
      const sw = $('#syncAuto');
      if (sw && !sw.checked) return;
      clearTimeout(mxSyncDebounce);
      mxSyncDebounce = setTimeout(() => { runSync().catch(() => {}); }, 1800);
    } catch {}
  }
  async function runSync(deviceId) {
    await uploadClientState();
    let r;
    try {
      r = await api('/api/sync/run', { method: 'POST', body: deviceId ? { deviceId } : {} });
    } catch (e) {
      // 对方换机/重装后邀请码已换新：清除失效配对，提示重新配对，避免每次点同步都报错
      if (deviceId && /邀请码不对/.test(String(e && e.message || ''))) {
        try { await api('/api/sync/peers/remove', { method: 'POST', body: { deviceId } }); } catch {}
        await loadSyncState();
        toast('对方邀请码已更换，旧配对已清除，请重新配对（在对方生成验证码后填入）');
        return;
      }
      throw e;
    }
    if (r && Array.isArray(r.errors) && r.errors.some(x => /邀请码不对/.test(String(x.error || '')))) {
      for (const err of r.errors) {
        if (/邀请码不对/.test(String(err.error || '')) && err.deviceId) {
          try { await api('/api/sync/peers/remove', { method: 'POST', body: { deviceId: err.deviceId } }); } catch {}
        }
      }
      toast('有设备的邀请码已更换，旧配对已清除，请重新配对');
    }
    const cs = await api('/api/sync/client-state').catch(() => null);
    if (cs && cs.state) { applyClientState(cs.state); applyPrefs(); loadFavorites(); renderMusicList(); }
    await refreshSyncedProfile();
    await loadSyncState();
    const n = r.results ? r.results.length : (r.result ? 1 : 0);
    const errs = r.errors || [];
    if (errs.length) toast('同步失败：' + errs.map(x => (x.device || '设备') + ' ' + (x.error || '')).join('；').slice(0, 160));
    else toast(n ? '同步完成：' + n + ' 台设备' : '同步完成');
  }

  // ===== 观影时间：同样毫秒级双校验精准累计 =====
  const vtState = { lastPerf: 0, lastVideo: 0, pendingMs: 0 };
  function vtFlush(force) {
    if (!vtState.pendingMs) return;
    if (!force && vtState.pendingMs < 2000) return;
    const ms = Math.round(vtState.pendingMs);
    if (ms <= 0 || ms > 30000) { vtState.pendingMs = 0; return; }
    vtState.pendingMs = 0;
    api('/api/watch-time/add', { method: 'POST', body: { ms } }).catch(() => {});
  }
  function vtTick() {
    const v = $('#video'), now = performance.now();
    if (!v || v.paused || v.ended || !v.src || document.hidden || v.offsetParent === null) {
      vtState.lastPerf = now; vtState.lastVideo = v ? v.currentTime : 0;
      vtFlush(true); return;
    }
    if (!vtState.lastPerf) { vtState.lastPerf = now; vtState.lastVideo = v.currentTime; return; }
    const wall = Math.max(0, now - vtState.lastPerf);
    const delta = v.currentTime - vtState.lastVideo;
    vtState.lastPerf = now; vtState.lastVideo = v.currentTime;
    if (delta < -0.15 || delta > 1.5) return;
    const valid = Math.min(wall, Math.max(0, delta * 1000));
    if (valid > 0 && valid < 2000) vtState.pendingMs += valid;
    vtFlush(false);
  }
  // ===== 等级制度：Lv.1~10 每级 1 小时，Lv.10~20 每级 10 小时，Lv.20~30 每级 20 小时…依次内推，无最高等级 =====
  const LEVEL_MS = 3600000;
  function levelOf(ms) {
    let hours = Math.max(0, Number(ms) || 0) / LEVEL_MS;
    let need = 1, cur = 0, level = 1;
    if (hours < 9) {
      level = 1 + Math.floor(hours); cur = hours % 1; need = 1;
    } else {
      hours -= 9; level = 10; let k = 1;
      while (true) {
        const step = 10 * k, span = 10 * step;
        if (hours < span) { level += Math.floor(hours / step); cur = hours % step; need = step; break; }
        hours -= span; level += 10; k++;
      }
    }
    const leftMs = Math.max(0, (need - cur) * LEVEL_MS);
    const leftH = Math.floor(leftMs / LEVEL_MS), leftM = Math.ceil((leftMs % LEVEL_MS) / 60000);
    const leftText = leftH > 0 ? (leftM ? `${leftH} 小时 ${leftM} 分` : `${leftH} 小时`) : `${Math.max(1, leftM)} 分钟`;
    return { level, need, cur, pct: (cur / need * 100).toFixed(1), leftText };
  }
  async function loadLevels(lm, wm) {
    const [l, w] = await Promise.all([
      lm ? Promise.resolve(lm) : api('/api/listen-time').catch(() => null),
      wm ? Promise.resolve(wm) : api('/api/watch-time').catch(() => null)
    ]);
    const set = (id, lv) => { const e = $(id); if (e) e.textContent = 'Lv.' + lv.level; };
    const bar = (id, lv) => { const e = $(id); if (e) e.style.width = lv.pct + '%'; };
    const next = (id, lv) => { const e = $(id); if (e) e.textContent = `距下一级还需 ${lv.leftText}（本级需 ${lv.need} 小时）`; };
    if (l) { const lv = levelOf(l.totalMs); set('#lvMusic', lv); bar('#lvMusicBar', lv); next('#lvMusicNext', lv); }
    if (w) { const lv = levelOf(w.totalMs); set('#lvVideo', lv); bar('#lvVideoBar', lv); next('#lvVideoNext', lv); }
  }

  function updateMusicTransport() {
    const a = $('#musicAudio'); if (!a) return;
    const dur = isFinite(a.duration) ? a.duration : 0;
    const t = a.currentTime || 0;
    const ratio = dur ? Math.min(1000, Math.round(t / dur * 1000)) : 0;
    const set = (id, fn) => { const el = $('#' + id); if (el) fn(el); };
    const pct = (ratio / 10).toFixed(2) + '%';
    set('mpSeek', el => { el.style.setProperty('--seek-pct', pct); if (document.activeElement !== el) el.value = ratio; });
    set('discSeek', el => { el.style.setProperty('--seek-pct', pct); if (document.activeElement !== el) el.value = ratio; });
    set('miniDockSeek', el => { if (document.activeElement !== el) el.value = ratio; });
    const tt = fmtTime(t) + ' / ' + fmtTime(dur);
    set('mpTime', el => el.textContent = tt);
    set('discTime', el => el.textContent = tt);
    // 左下角浮动条：显示剩余时长（-M:SS），更直观
    set('miniDockTime', el => el.textContent = dur ? '-' + fmtTime(Math.max(0, dur - t)) : fmtTime(t));
    const playing = !a.paused && !a.ended && !!a.src;
    // 图标几何居中：播放三角重心落在viewBox中心，暂停两根等宽对称竖条，避免视觉歪斜
    const d = playing ? 'M7 5h4v14H7zM13 5h4v14h-4z' : 'M8 5v14l11-7z';
    set('mpPlayIcon', el => el.setAttribute('d', d));
    set('discPlayIcon', el => el.setAttribute('d', d));
    set('miniDockPlayIcon', el => el.setAttribute('d', d));
    const v = $('#discVinyl'); if (v) v.classList.toggle('paused', !playing);
    const vis = $('#discVisual'); if (vis) vis.classList.toggle('paused', !playing);
    if (playing) armDrop();   // 真正开始播放才落针（切歌抬针过场在这里收尾）
  }

  /* ---- 唱针动画：切歌抬针 → 落针；快速连点/中断都能复位 ---- */
  const arm = { timer: null, minUntil: 0 };
  function armLift() {
    const vis = $('#discVisual'); if (!vis) return;
    if (arm.timer) { clearTimeout(arm.timer); arm.timer = null; }
    vis.classList.add('switching');
    arm.minUntil = Date.now() + 360;   // 至少抬针 360ms，避免快速切歌时一闪而过
    arm.timer = setTimeout(() => armDrop(), 1400);   // 兜底：解析失败/无 play 事件也要复位
  }
  function armDrop() {
    const vis = $('#discVisual'); if (!vis) return;
    const wait = Math.max(0, arm.minUntil - Date.now());
    if (wait) {
      if (arm.timer) clearTimeout(arm.timer);
      arm.timer = setTimeout(() => armDrop(), wait);
      return;
    }
    if (arm.timer) { clearTimeout(arm.timer); arm.timer = null; }
    vis.classList.remove('switching');
    // 落针方向跟随真实播放状态，避免暂停时误落
    const a = $('#musicAudio');
    const playing = !!(a && !a.paused && !a.ended && a.src);
    vis.classList.toggle('paused', !playing);
    const v = $('#discVinyl'); if (v) v.classList.toggle('paused', !playing);
  }

  function toggleMusicPlay() {
    const a = $('#musicAudio'); if (!a) return;
    if (!a.src) { toast('先选一首歌'); return; }
    if (a.paused) { const p = a.play(); if (p && p.catch) p.catch(e => toast('播放失败：' + e.message)); }
    else a.pause();
    updateMusicTransport();
  }
  function seekMusic(el) {
    const a = $('#musicAudio'); if (!a || !el) return;
    const dur = isFinite(a.duration) ? a.duration : 0; if (!dur) return;
    try { a.currentTime = (Number(el.value) || 0) / 1000 * dur; } catch {}
    syncLyric(true); updateMusicTransport();
  }
  function playAdjacent(step) {
    const m = state.music, q = m.queue || [];
    if (!q.length) { toast('播放队列还是空的'); return; }
    let i = (typeof m.queueIdx === 'number' && m.queueIdx >= 0) ? m.queueIdx : 0;
    i = (i + step + q.length) % q.length;
    m.viewList = q.slice(); m.view = 'queue'; m.queueIdx = i;
    try { lxSetView('queue'); } catch {}
    const r = playTrack(i);
    if (r && r.then) r.then(() => { try { lxSetView('queue'); } catch {} });
  }
  function onTrackEnded() {
    const a = $('#musicAudio'); if (a) a.loop = false;
    const mode = mxMode(), m = state.music, q = m.queue || [];
    if (mode === 'loop-one') { if (a) { a.currentTime = 0; const p = a.play(); if (p && p.catch) p.catch(() => {}); } return; }
    const idx = (typeof m.queueIdx === 'number') ? m.queueIdx : -1;
    if (mode === 'shuffle' && q.length > 1) {
      let n = idx; while (n === idx) n = Math.floor(Math.random() * q.length);
      m.viewList = q.slice(); m.view = 'queue'; m.queueIdx = n;
      const r = playTrack(n); if (r && r.then) r.then(() => { try { lxSetView('queue'); } catch {} });
      return;
    }
    if (mode === 'list-order' && idx >= q.length - 1) { toast('列表已播放完毕'); updateMusicTransport(); return; }
    playAdjacent(1);
  }

  function setPlayMode(mode) {
    if (!MX_MODES.includes(mode)) return;
    localStorage.setItem('mx-play-mode', mode);
    const btn = $('#discMode');
    if (btn) {
      btn.textContent = MX_MODE_LABEL[mode];
      btn.title = '播放模式：' + ({ 'list-order': '列表顺序播放（放完停止）', 'list-loop': '列表循环播放', 'loop-one': '单曲循环', 'shuffle': '随机播放' })[mode] + '（点击切换）';
      btn.classList.toggle('active', mode !== 'list-order');
    }
    const a = $('#musicAudio'); if (a) a.loop = false;
  }
  function cyclePlayMode() { const i = MX_MODES.indexOf(mxMode()); setPlayMode(MX_MODES[(i + 1) % MX_MODES.length]); toast('播放模式：' + MX_MODE_LABEL[mxMode()]); }

  function setRate(rate) {
    const a = $('#musicAudio'); if (!a) return;
    rate = Math.min(3, Math.max(0.5, Number(rate) || 1));
    try { a.playbackRate = rate; } catch {}
    localStorage.setItem('mx-play-rate', String(rate));
    const b = $('#discRate'); if (b) b.textContent = rate.toFixed(2).replace(/0$/, '') + 'x';
    const v = $('#drmValue'); if (v) v.textContent = rate.toFixed(2) + 'x';
    const s = $('#drmSlider'); if (s) s.value = rate;
    $$('#drmPresets button').forEach(x => x.classList.toggle('active', Math.abs(Number(x.dataset.rate) - rate) < 0.001));
  }
  function setPitchKeep(on) {
    const a = $('#musicAudio'); if (!a) return;
    try { a.preservesPitch = !!on; a.mozPreservesPitch = !!on; a.webkitPreservesPitch = !!on; } catch {}
    localStorage.setItem('mx-pitch-keep', on ? '1' : '0');
    const c = $('#drmPitch'); if (c) c.checked = !!on;
  }

  function applyVisualColor(c) {
    if (!/^#[0-9a-fA-F]{6}$/.test(c)) return;
    localStorage.setItem('mx-visual-color', c);
    const ci = $('#discColor'); if (ci) ci.value = c;
    $$('#discPalette button').forEach(b => b.classList.toggle('active', b.dataset.vcolor.toLowerCase() === c.toLowerCase()));
  }
  let lastVisualDraw = 0, visualBins = null;
  // 把频谱画到指定 canvas（唱片页 / 底部播放条共用）
  function paintSpectrum(cv, arr, dpr) {
    const w = cv.clientWidth, h = cv.clientHeight;
    if (!w || !h) return;
    if (cv.width !== Math.round(w * dpr) || cv.height !== Math.round(h * dpr)) { cv.width = Math.round(w * dpr); cv.height = Math.round(h * dpr); }
    const ctx = cv.getContext('2d'); if (!ctx) return;
    ctx.clearRect(0, 0, cv.width, cv.height);
    // 柱体粗细：从设置读取（档位 5~40），映射到更宽的像素柱，默认明显更粗
    const barW = Math.max(5, Math.min(40, Number(state.prefs.visualBarWidth) || 16));
    const colW = Math.max(3, Math.round(barW * dpr / 2.6));
    const cols = Math.max(48, Math.ceil(cv.width / colW));
    const H = cv.height;

    /* 真实频谱分析：对齐 Lume/cava 的核心算法
       - 对数分频 50Hz~10kHz，每个频段至少占一个 bin（低频不会挤成平顶）
       - 低音倾斜 BassTilt=0.6：1kHz 以下按 f^0.6 加权，低音柱不会过高
       - 自动灵敏度：把最高的柱子顶到接近满格，整体随音量自适应 */
    const sampleRate = visualCtx ? visualCtx.sampleRate : 44100;
    const binHz = sampleRate / (visualAnalyser.fftSize);
    const LOW = 50, HIGH = Math.min(10000, sampleRate / 2);
    const rawBins = arr.length;
    // 每列的对数频段边界 [first,last]，低频每列至少 1 个 bin
    const edges = new Array(cols + 1);
    for (let n = 0; n <= cols; n++) {
      const hz = LOW * Math.pow(HIGH / LOW, n / cols);
      let bin = Math.floor(hz / binHz);
      if (n && bin <= edges[n - 1]) bin = edges[n - 1] + 1;   // 保证递增、不重复
      edges[n] = Math.min(bin, rawBins - 1);
    }
    if (visualPeaks.length !== cols) { visualPeaks = new Array(cols).fill(0); visualVals = new Array(cols).fill(0); }
    const bars = new Array(cols);
    let peakMax = 1;
    for (let i = 0; i < cols; i++) {
      const first = Math.min(edges[i], rawBins - 1);
      const last = Math.max(first, Math.min(edges[i + 1], rawBins - 1));
      let peak = 0, sum = 0, n = 0;
      for (let b = first; b <= last; b++) { const val = arr[b]; if (val > peak) peak = val; sum += val; n++; }
      // 频段补偿：低频轻微提、高频温和补偿，避免右侧高频被放大成一片高墙（左右更均衡）
      const fc = Math.max(LOW, first * binHz);
      const khz = fc / 1000;
      const weight = khz >= 1 ? Math.pow(khz, 0.38) : Math.pow(khz, 0.52);
      let e = (peak * 0.6 + (n ? sum / n : 0) * 0.4) * weight;
      visualVals[i] = e > visualVals[i] ? e * 0.5 + visualVals[i] * 0.5 : visualVals[i] * 0.88 + e * 0.12;
      bars[i] = visualVals[i];
      if (visualVals[i] > peakMax) peakMax = visualVals[i];
    }
    const active = peakMax > 5;
    // 自动灵敏度：把最高柱顶到接近满格；平滑跟随，避免忽大忽小
    if (active) {
      // 自动灵敏度：以中位数为基准把整体拉到合适高度，保留峰谷差异（不把所有柱顶满）
      const sortedVals = bars.slice().sort((a, b) => a - b);
      const median = Math.max(1, sortedVals[Math.floor(sortedVals.length * 0.5)] || peakMax);
      const target = Math.min(0.42, 0.56 / median);   // 摇滚高灵敏度：中位数约 56% 高度，鼓点冲得起来
      visualSens = visualSens ? visualSens * 0.85 + target * 0.15 : target;
    }
    const sens = visualSens || 1;
    for (let i = 0; i < cols; i++) {
      // 软压缩(tanh)替代硬截断：强信号保留峰谷与高频细节，永不触顶成一片平墙
      bars[i] = active ? Math.tanh(bars[i] * sens * 1.85) : 0;
    }

    /* 跨域音源兜底：星海/部分直链被浏览器 taint，captureStream 拿到全 0 → 上面 bars 只有 base 平线。
       检测整段频谱能量，若为静音则按用户选择的律动样式生成波形：
         - bounce（跳动）：柱子固定在各自位置上下脉动，不横向移动
         - wave（波浪）：多频行波横向流动，连绵起伏 */
    const audioEl = $('#musicAudio');
    const isPlaying = audioEl && !audioEl.paused && !audioEl.ended;
    if (!active && isPlaying) {
      const now = Date.now() / 1000;
      const motion = state.prefs.visualMotion || 'bounce';
      // 频谱模式：固定位置的尖峰生成器，造出真实频谱那种高峰+密集小柱错落感（不横向移动）
      const specPeaks = [];
      if (motion === 'spectrum') {
        for (let k = 0; k < 16; k++) {
          specPeaks.push({
            c: ((k * 37 + 11) % 101) / 101,            // 固定中心位置
            w: 0.006 + ((k * 13) % 9) / 620,           // 尖峰宽度
            amp: 0.48 + ((k * 29) % 52) / 100,         // 尖峰高度（摇滚力量感）
            sp: 1.1 + (k % 5) * 0.5                    // 脉动速度
          });
        }
      }
      for (let i = 0; i < cols; i++) {
        const t = i / Math.max(1, cols - 1);
        if (motion === 'spectrum') {
          let v = 0.07 + 0.08 * Math.abs(Math.sin(t * 53 + 1.3));   // 底噪密集小柱
          for (const p of specPeaks) {
            const d = (t - p.c) / p.w;
            const pulse = 0.82 + 0.18 * Math.sin(now * p.sp + p.c * 12);
            v += p.amp * Math.exp(-0.5 * d * d) * pulse;
          }
          bars[i] = Math.min(1, v * 1.15);
        } else if (motion === 'wave') {
          const w1 = Math.sin(t * 9.0 - now * 2.2);
          const w2 = Math.sin(t * 21 + now * 3.1);
          const w3 = Math.sin(t * 4.2 + now * 1.3);
          const env = 0.55 + 0.45 * Math.abs(Math.sin(t * 3.1 - now * 0.9));
          const wave = 0.42 + 0.30 * w1 + 0.18 * w2 + 0.10 * w3;
          bars[i] = Math.min(1, Math.max(0.12, 0.18 + Math.max(0, wave) * env * 0.84));
        } else {
          // 力量感律动：固定频谱尖峰 + 鼓点冲击包络（快起慢落），杜绝平缓山丘
          const beatPhase = (now * 2.15) % 1;
          const kick = Math.exp(-beatPhase * 6.5);
          const snare = Math.exp(-(((now * 2.15 + 0.5) % 1)) * 9);
          let v = 0.05 + 0.06 * Math.abs(Math.sin(t * 61 + 0.7));
          for (let k = 0; k < 14; k++) {
            const c = ((k * 37 + 11) % 101) / 101;
            const w = 0.008 + ((k * 13) % 9) / 700;
            const amp = 0.38 + ((k * 29) % 55) / 100;
            const pulse = 0.55 + 0.45 * Math.sin(now * (1.4 + (k % 5) * 0.45) + c * 11);
            const d = (t - c) / w;
            v += amp * Math.exp(-0.5 * d * d) * pulse;
          }
          const lowBoost = 1 + kick * 0.85 * Math.exp(-t * 4.5) + snare * 0.35 * Math.exp(-Math.pow((t - 0.62) * 4, 2));
          bars[i] = Math.min(1, Math.max(0.05, v * lowBoost * 0.92));
        }
      }
    }
    let op = Number(state.prefs.visualOpacity);
    if (!isFinite(op)) op = 30;
    const alpha = Math.max(0, Math.min(100, op)) / 100;
    // 律动跟随音量但更敏感：用平方根映射，小音量（如 0.12）也有明显起伏；静音仍归零
    const volRaw = audioEl && !audioEl.muted ? Math.max(0, Math.min(1, Number(audioEl.volume) || 0)) : 0;
    let volScale = Math.min(1, Math.sqrt(volRaw) * 1.6);
    // 小音量下律动仍要明显；静音/暂停仍归零
    if (audioEl && !audioEl.paused && !audioEl.muted && volRaw > 0) volScale = Math.max(0.95, volScale);
    const motion = state.prefs.visualMotion || 'bounce';

    const pitch = cv.width / cols;   // 每列实际占位（含间隙），保证铺满整宽
    const bw = Math.max(2, colW);    // 柱子实体宽度
    ctx.globalAlpha = alpha;

    if (motion === 'spectrum') {
      /* 频谱：细柱从基线升起，尖峰高低错落，下方带淡倒影；颜色跟随调色设置 */
      const baseline = Math.floor(H * 0.9);
      const room = Math.max(1, baseline - 3);
      ctx.fillStyle = mxVisualColor();
      for (let i = 0; i < cols; i++) {
        const v = Math.min(1, Math.max(0, (bars[i] || 0) * volScale));
        const lit = Math.min(baseline - 2, Math.round(v * room));
        const x = Math.round(i * pitch);
        if (lit > 0) ctx.fillRect(x, baseline - lit, bw, lit);
        // 底部淡倒影：压低对比，不叠加白色帽，柱体保持柔和单色
        if (lit > 1) { ctx.globalAlpha = alpha * 0.16; ctx.fillRect(x, baseline + 1, bw, Math.min(Math.round(lit * 0.45), H - baseline - 1)); ctx.globalAlpha = alpha; }
      }
    } else if (motion === 'waves' || motion === 'wave') {
      /* Lume waves：绕中线镜像的彩色纺锤体，绿→青→蓝→紫→粉。静止时小胶囊，随音量伸缩 */
      const middle = H / 2, reach = Math.max(2, middle - 2);
      const rest = Math.max(3, bw * 1.4);
      for (let i = 0; i < cols; i++) {
        const t = cols > 1 ? i / (cols - 1) : 0;
        const v = Math.min(1, Math.max(0, (bars[i] || 0) * volScale));
        const span = Math.max(rest * volScale, v * reach * 2);
        if (span <= 0.5) continue;
        ctx.fillStyle = `hsl(${130 + t * 190}, 82%, 60%)`;
        const x = i * pitch;
        ctx.beginPath();
        if (ctx.roundRect) { ctx.roundRect(x, middle - span / 2, bw, span, bw / 2); ctx.fill(); }
        else ctx.fillRect(x, middle - span / 2, bw, span);
      }
    } else if (motion === 'pulse') {
      /* Lume pulse：1px 细线 + 彩虹方块格，安静时只剩线；上方方块随高度切齐，下方淡倒影 */
      const baseline = Math.floor(H * 0.8), line = 1;
      const room = Math.max(0, baseline - line - 2);
      const row = bw + Math.max(1, Math.round((pitch - bw)));
      for (let i = 0; i < cols; i++) {
        const t = cols > 1 ? i / (cols - 1) : 0;
        const hue = 330 - t * 300;   // 粉→紫→蓝→青→绿→黄→橙
        ctx.fillStyle = `hsl(${hue}, 88%, 62%)`;
        const x = Math.round(i * pitch);
        ctx.fillRect(x, baseline - line, bw, line);                 // 固定细线
        const lit = Math.min(1, Math.max(0, (bars[i] || 0) * volScale)) * room;
        if (lit > 0) {
          let y = baseline - line - row;
          let left = lit;
          for (let r = 0; left > 0 && y > -row; r++) {
            const size = Math.min(left, row - 1);
            if (size > 0.5) ctx.fillRect(x, y, bw, size);
            left -= row; y -= row;
          }
          // 倒影：40% 高，逐渐变淡
          ctx.globalAlpha = alpha * 0.28;
          ctx.fillRect(x, baseline + line, bw, Math.min(lit * 0.4, H - baseline - line));
          ctx.globalAlpha = alpha;
        }
      }
    } else if (motion === 'blocks') {
      /* Lume blocks：单色细实心柱，从 70% 基线升起，下方 40% 倒影；主题色 */
      const baseline = Math.floor(H * 0.8);
      const room = Math.max(0, baseline - 2);
      ctx.fillStyle = mxVisualColor();
      for (let i = 0; i < cols; i++) {
        const x = Math.round(i * pitch);
        const lit = Math.min(1, Math.max(0, (bars[i] || 0) * volScale)) * room;
        ctx.fillRect(x, baseline - lit, bw, lit);                    // 实心柱
        if (lit > 0) { ctx.globalAlpha = alpha * 0.3; ctx.fillRect(x, baseline + 1, bw, Math.min(lit * 0.4, H - baseline - 1)); ctx.globalAlpha = alpha; }
      }
    } else {
      // 跳动：柱状从底部升起，颜色跟随调色设置
      ctx.fillStyle = mxVisualColor();
      for (let i = 0; i < cols; i++) {
        const v = Math.min(1, Math.max(0, (bars[i] || 0) * volScale));
        const bh = Math.round(v * H);
        if (bh > 0) ctx.fillRect(Math.round(i * pitch), H - bh, bw, bh);
      }
    }
    ctx.globalAlpha = 1;
  }
  function drawVisual(ts) {
    // 底部播放条律动随音乐播放常驻；唱片页频谱跟随"音频显示"开关
    const audio = $('#musicAudio');
    const mp = $('#mpVisual');
    const disc = $('#visualCanvas');
    const dockVis = $('#miniDockVis');
    const discOn = !!(state.music.visualOn && disc && !disc.hidden && disc.clientWidth);
    const mpOn = !!(mp && mp.clientWidth && audio && !audio.paused);
    const dockOn = !!(dockVis && dockVis.clientWidth && audio && !audio.paused);
    if (document.hidden) { visualRaf = 0; return; }
    if (!visualAnalyser || (!discOn && !mpOn && !dockOn)) { visualRaf = 0; return; }
    // 轻量模式频谱降到 12~15fps，省 CPU（NAS/低配/手机友好）
    if (state.effLite && typeof ts === 'number') {
      if (ts - lastVisualDraw < (IS_MOBILE ? 50 : 50)) { visualRaf = requestAnimationFrame(drawVisual); return; }
      lastVisualDraw = ts;
    }
    const dpr = Math.min(state.effLite ? 1.25 : 2, window.devicePixelRatio || 1);
    if (!visualBins || visualBins.length !== visualAnalyser.frequencyBinCount) visualBins = new Uint8Array(visualAnalyser.frequencyBinCount);
    const arr = visualBins;
    visualAnalyser.getByteFrequencyData(arr);
    if (discOn) paintSpectrum(disc, arr, dpr);
    if (mpOn) paintSpectrum(mp, arr, dpr);
    if (dockOn) paintSpectrum(dockVis, arr, dpr);
    visualRaf = requestAnimationFrame(drawVisual);
  }
  // 底部播放条律动：播放时确保音频图与循环就绪，不改变唱片页"音频显示"开关
  function ensureBottomVisual() {
    if (!ensureAudioGraph()) return;
    if (visualCtx && visualCtx.state === 'suspended') { const p = visualCtx.resume(); if (p && p.catch) p.catch(() => {}); }
    attachVisualStream();
    if (!visualRaf) { cancelAnimationFrame(visualRaf); drawVisual(); }
  }
  function startVisual() {
    const a = $('#musicAudio'), cv = $('#visualCanvas');
    if (!a || !cv) return;
    try {
      if (!ensureAudioGraph()) { toast('当前浏览器不支持音频处理'); return; }
      if (visualCtx.state === 'suspended') { const p = visualCtx.resume(); if (p && p.catch) p.catch(() => {}); }
      attachVisualStream();
      state.music.visualOn = true;
      try { localStorage.setItem('mx-visual-on', '1'); } catch {}
      cv.hidden = false;
      $('#discVisualBtn')?.classList.add('active');
      cancelAnimationFrame(visualRaf); drawVisual();
    } catch (e) { toast('音频可视化启动失败：' + e.message); }
  }
  function stopVisual() {
    state.music.visualOn = false;
    try { localStorage.setItem('mx-visual-on', '0'); } catch {}
    cancelAnimationFrame(visualRaf);
    const cv = $('#visualCanvas'); if (cv) { cv.hidden = true; const c = cv.getContext('2d'); if (c) c.clearRect(0, 0, cv.width, cv.height); }
    $('#discVisualBtn')?.classList.remove('active');
  }

  function openDisc() {
    const tr = state.music.playingTrack;
    if (!tr) { toast('先播放一首歌'); return; }
    openModal('discModal');
    updateDiscInfo(tr);
    applyDiscStyle(mxDiscStyle());
    // 刚启动打开唱片页时，胶囊直接同步到当前所选档位（先生反馈"胶囊停在原地"）
    try { if (window.__refreshGliders) window.__refreshGliders(); } catch {}
    if (!state.music.lyric) loadLyric(tr); else syncLyric(true);
    syncLyricModeButtons();
    if (state.music.karaokeOn) startKaraoke();
    setPlayMode(mxMode());
    setRate(Number(localStorage.getItem('mx-play-rate')) || 1);
    setPitchKeep(localStorage.getItem('mx-pitch-keep') !== '0');
    applyVisualColor(mxVisualColor());
    updateMusicTransport();
    // 音频显示记住用户选择：打开唱片页时若之前开着，自动恢复
    if (state.music.visualOn) { try { startVisual(); } catch {} }
    // 手机端默认开音频律动频谱（与桌面一致），用户可点「音频显示」关闭
    if (IS_MOBILE && localStorage.getItem('mx-visual-on') === null) { try { startVisual(); } catch {} }
    // 启动 RuiC 沉浸式 WebGL 背景（液态球/方球 + 动态点阵，随音乐律动）
    syncAmbient();
  }

  /* ---- 唱片页 Tab：歌词 / 评论 / 标准列表 ---- */
  function switchDiscTab(tab) {
    if (!['lyric', 'comments', 'list'].includes(tab)) tab = 'lyric';
    state.music.discTab = tab;
    $$('.disc-tab').forEach(b => b.classList.toggle('active', b.dataset.dtab === tab));
    const show = (id, on) => { const el = $('#' + id); if (el) el.hidden = !on; };
    show('discLyricBody', tab === 'lyric');
    show('discComments', tab === 'comments');
    show('discList', tab === 'list');
    $('#discModal .disc-box')?.classList.remove('lrc-off');
    $('#discLrc')?.classList.toggle('active', tab === 'lyric');
    if (tab === 'comments') loadDiscComments(1);
    if (tab === 'list') renderDiscList();
  }

  function cmState() {
    if (!state.music.comments) state.music.comments = { key: '', page: 1, seg: 'hot', hot: [], list: [], total: 0, url: '', note: '', platformName: '', color: '', loading: false, loaded: false };
    return state.music.comments;
  }
  async function loadDiscComments(page = 1) {
    const tr = state.music.playingTrack;
    const c = cmState();
    if (!tr) { c.note = '先播放一首歌，再查看该平台的评论。'; renderDiscComments(); return; }
    const key = (tr.source || 'kw') + ':' + String(tr.songmid || '');
    if (page > 1 && c.loading) return;
    if (page === 1 && c.loaded && c.key === key) { renderDiscComments(); return; }
    c.loading = true; renderDiscComments();
    try {
      const q = new URLSearchParams({ source: tr.source || 'kw', songmid: String(tr.songmid || ''), page: String(page), limit: '20' });
      const r = await api('/api/music/comments?' + q.toString());
      if (page === 1) {
        Object.assign(c, { key, page: 1, seg: r.hot?.length ? 'hot' : 'list', hot: r.hot || [], list: r.list || [], total: r.total || 0, url: r.url || '', note: r.note || '', platformName: r.platformName || '', color: r.color || '#2f8cff' });
      } else { c.list = c.list.concat(r.list || []); c.page = page; }
      c.loaded = true;
    } catch (e) { c.note = '评论读取失败：' + e.message; }
    finally { c.loading = false; renderDiscComments(); }
  }
  function cmCard(x, i) {
    const avatar = x.avatar ? `<img src="${escAttr(proxyImg(x.avatar))}" alt="" onerror="this.style.display='none'">` : '';
    return `<div class="cm-card" style="animation-delay:${Math.min(i, 12) * 28}ms">
      <div class="cm-avatar">${avatar}<span>${esc((x.user || '?').charAt(0))}</span></div>
      <div class="cm-main">
        <div class="cm-top"><span class="cm-user">${esc(x.user)}</span><span class="cm-time">${esc(x.time || '')}</span></div>
        <div class="cm-text">${esc(x.content)}</div>
        <div class="cm-foot">
          <span class="cm-like">♥ ${Number(x.liked) || 0}</span>
          ${x.reply ? `<span>💬 ${Number(x.reply) || 0}</span>` : ''}
        </div>
      </div>
    </div>`;
  }
  function renderDiscComments() {
    const el = $('#discComments'); if (!el) return;
    const c = cmState();
    const p = $('#discPlatform');
    if (p) { p.textContent = c.platformName || '评论'; p.style.background = c.color || 'var(--muted)'; }
    const cnt = $('#discCommentCount'); if (cnt) cnt.textContent = c.total ? c.total.toLocaleString() : '';
    const head = `<div class="cm-head">
      <div class="cm-seg"><button type="button" data-cmseg="hot" class="${c.seg === 'hot' ? 'active' : ''}">热门</button><button type="button" data-cmseg="list" class="${c.seg === 'list' ? 'active' : ''}">最新</button></div>
      <span class="cm-total">${c.total ? c.total.toLocaleString() + ' 条评论' : (c.platformName || '')}</span>
    </div>`;
    let body = '';
    if (c.loading && !c.loaded) body = '<div class="cm-empty">正在读取该平台评论…</div>';
    else {
      const arr = c.seg === 'hot' ? c.hot : c.list;
      body = arr.length ? arr.map(cmCard).join('') : '<div class="cm-empty">这个分类暂时没有评论，切换看看另一栏。</div>';
      if (c.note) body += `<div class="cm-note"><p>${esc(c.note)}</p>${c.url ? `<button type="button" class="mini-btn primary" id="cmOpenPlatform">到 ${esc(c.platformName || '平台')} 查看</button>` : ''}</div>`;
      if (c.seg === 'list' && c.list.length >= 20 && !c.note) body += '<button type="button" class="cm-more" id="cmMore">加载更多评论</button>';
    }
    el.innerHTML = head + body;
  }

  /* ---- lx-music 风格标准对齐列表 ---- */
  function dlDuration(t) {
    const n = Number(t && (t.duration || t.interval)) || 0;
    if (!n) return '--:--';
    const sec = n > 1000 ? Math.floor(n / 1000) : Math.floor(n);
    return String(Math.floor(sec / 60)).padStart(2, '0') + ':' + String(sec % 60).padStart(2, '0');
  }
  function dlSourceTag(t) {
    const s = String(t.source || 'kw').toLowerCase();
    const label = { wy: 'wy', tx: 'tx', qq: 'tx', kw: 'kw', kg: 'kg', kugou: 'kg' }[s] || s.slice(0, 3);
    return `<span class="dl-src">${esc(label)}</span>`;
  }
  async function renderDiscList() {
    const side = $('#dlSide'), body = $('#dlBody');
    if (!side || !body) return;
    if (!state.music.playlists || !state.music.playlists.length) { try { await loadPlaylists(); } catch {} }
    const m = state.music;
    const sel = m.discListSel || 'queue';
    const pls = m.playlists || [];
    const items = [
      { id: 'queue', name: '试听列表', cnt: (m.queue || []).length },
      { id: 'fav', name: '我的收藏', cnt: (m.fav || []).length },
      ...pls.map(p => ({ id: 'pl:' + p.id, name: p.name || '未命名歌单', cnt: (p.tracks || []).length }))
    ];
    side.innerHTML = `<div class="dl-side-label">我的列表</div>` + items.map(it => `<button type="button" class="dl-side-item ${it.id === sel ? 'active' : ''}" data-dlsel="${escAttr(it.id)}" title="${escAttr(it.name)}"><span>${esc(it.name)}</span><span class="dl-cnt">${it.cnt}</span></button>`).join('');
    let list = [];
    if (sel === 'queue') list = m.queue || [];
    else if (sel === 'fav') list = m.fav || [];
    else { const p = pls.find(x => ('pl:' + x.id) === sel); list = p ? (p.tracks || []) : []; }
    if (!list.length) { body.innerHTML = '<div class="cm-empty" style="margin:16px">这个列表还是空的，去搜索或收藏几首歌吧。</div>'; return; }
    const cur = m.playingTrack;
    body.innerHTML = list.map((t, i) => {
      const on = cur && favKeyOf(cur) === favKeyOf(t);
      return `<div class="dl-row ${on ? 'playing' : ''}" data-dlplay="${i}">
        <span class="dl-idx">${on ? '♪' : (i + 1)}</span>
        <span class="dl-name">${esc(t.name || '未知歌曲')}${dlSourceTag(t)}</span>
        <span>${esc(t.singer || '未知艺术家')}</span>
        <span>${esc(t.album || '—')}</span>
        <span class="dl-dur">${dlDuration(t)}</span>
      </div>`;
    }).join('');
  }
  function playFromDiscList(idx) {
    const m = state.music, sel = m.discListSel || 'queue';
    let list = sel === 'queue' ? m.queue : (sel === 'fav' ? m.fav : ((m.playlists || []).find(p => ('pl:' + p.id) === sel) || {}).tracks || []);
    list = list || [];
    if (!list[idx]) return;
    m.viewList = list.slice(); m.view = sel === 'queue' ? 'queue' : (sel === 'fav' ? 'fav' : 'playlists');
    m.queueIdx = sel === 'queue' ? idx : Math.max(0, (m.queue || []).findIndex(x => favKeyOf(x) === favKeyOf(list[idx])));
    const r = playTrack(idx, { queue: list });
    if (r && r.then) r.then(() => renderDiscList());
  }

  function bindDiscEvents() {
    ['mpCover', 'mpLyricWrap'].forEach(id => { const el = $('#' + id); if (el) el.addEventListener('click', openDisc); });
    const a = $('#musicAudio');
    if (a) {
      // 应用记忆的音量（先生反馈音乐音量每次重调）——标记程序设置，不写回记忆
      a.dataset.volProg = '1';
      try { a.volume = getSavedVolume(); } catch {}
      const vEl = $('#discVol'); if (vEl) vEl.value = String(a.volume);
      a.addEventListener('timeupdate', () => { syncLyric(false); updateMusicTransport(); });
      a.addEventListener('loadedmetadata', updateMusicTransport);
      a.addEventListener('play', () => {
        // 影子流方案：播放即建立音频图与循环（底部律动常驻），切歌后重挂 captureStream
        ensureBottomVisual();
        updateMusicTransport();
      });
      a.addEventListener('playing', () => {
        ensureBottomVisual();
        state.music.failStreak = 0;
      });
      // 内部重载直链会先触发 pause，不能把「自动重连」误显示成用户按了暂停
      a.addEventListener('pause', () => { if (a.dataset.reloading !== '1') updateMusicTransport(); });
      a.addEventListener('ended', onTrackEnded);
      // 播放中途失败恢复：直链过期/网络抖动/高音质不支持时，重新解析URL换源重试，而不是静默停住。
      // 防重试风暴：同一首最多 2 次且并发加锁；无损档首错直接降 320k；连续 3 首失败全局降 128k 并停住，
      // 杜绝「暂停→播放→暂停→播放」无限抖动。
      a.addEventListener('error', async () => {
        const t = state.music.playingTrack;
        if (!t) { updateMusicTransport(); return; }
        if (a.dataset.retryLock === '1') return;
        const retry = Math.max(0, Number(a.dataset.retry || 0));
        if (retry >= 2) {
          state.music.failStreak = (state.music.failStreak || 0) + 1;
          a.dataset.retry = '0';
          if (state.music.failStreak >= 3) {
            state.music.quality = '128k';
            try { localStorage.setItem('vh-music-quality', '128k'); } catch {}
            toast('网络或音质不稳定，已自动切换到 128K，请继续播放', 3200);
            updateMusicTransport();
            return;
          }
          toast('这首歌播放失败，已跳过', 2400);
          setTimeout(() => { try { playAdjacent(1); } catch {} }, 600);
          return;
        }
        a.dataset.retryLock = '1';
        a.dataset.retry = String(retry + 1);
        const cur = String((state.music.playingQuality || t._quality || state.music.quality) || '').toLowerCase();
        // 无损/高解析首错直接降 320k（无需先原档重解析），再错降 128k
        const isLossless = /flac|24bit|hires|atmos|master/.test(cur);
        const useQ = retry >= 1 ? '128k' : (isLossless ? '320k' : (cur || '320k'));
        try {
          const r = await resolveTrackUrl(t, useQ);
          if (!r || !r.url) throw new Error('无播放地址');
          a.dataset.reloading = '1';
          a.src = trackPlaySrc(r);
          state.music.playingQuality = useQ;
          const qEl = $('#mpQuality'); if (qEl) qEl.textContent = useQ.toUpperCase();
          const p = a.play(); if (p && p.catch) p.catch(() => {});
          setTimeout(() => { a.dataset.reloading = ''; }, 400);
          if (retry === 0) toast(isLossless ? '无损解码受限，已自动切换 320K' : '播放中断，已自动重连', 1800);
        } catch (e) {
          a.dataset.reloading = '';
          if (retry >= 1) updateMusicTransport();
        } finally {
          setTimeout(() => { a.dataset.retryLock = ''; }, 900);
        }
      });
      // 卡住检测：缓冲超过 20 秒没恢复（stalled/waiting），主动重载一次URL
      let stallTimer = null;
      const clearStall = () => { if (stallTimer) { clearTimeout(stallTimer); stallTimer = null; } };
      const armStall = () => {
        clearStall();
        if (!state.music.playingTrack) return;
        stallTimer = setTimeout(() => {
          const t = state.music.playingTrack;
          if (!t || a.paused || a.readyState >= 3) return;
          // 卡住：重新解析URL重载
          resolveTrackUrl(t, state.music.playingQuality || '128k').then(r => {
            if (r && r.url && state.music.playingTrack === t) {
              a.src = trackPlaySrc(r);
              const p = a.play(); if (p && p.catch) p.catch(() => {});
              toast('网络卡顿，已自动重新连接', 1800);
            }
          }).catch(() => {});
        }, 20000);
      };
      a.addEventListener('stalled', armStall);
      a.addEventListener('waiting', armStall);
      a.addEventListener('playing', clearStall);
      a.addEventListener('canplay', clearStall);
      a.addEventListener('volumechange', () => {
        const m = $('#discMute'); if (m) m.textContent = a.muted || a.volume === 0 ? '×' : '♪';
        const v = $('#discVol'); if (v && document.activeElement !== v) v.value = a.volume;
        // 根治「淡入污染音量」：只有用户主动调节才记忆，程序淡入/初始化/换歌应用音量时不写
        // （淡入每帧触发 volumechange，若都写会把中途低音量存进去，打断后锁死低音量）
        if (a.dataset.volProg === '1') { a.dataset.volProg = ''; return; }
        if (!a.muted && state.prefs && state.prefs.rememberVol !== false) {
          try { localStorage.setItem('vh-volume', String(a.volume)); } catch {}
        }
      });
    }
    $('#mpPlay')?.addEventListener('click', toggleMusicPlay);
    $('#discPlay')?.addEventListener('click', toggleMusicPlay);
    $('#discPrev')?.addEventListener('click', () => playAdjacent(-1));
    $('#discNext')?.addEventListener('click', () => playAdjacent(1));
    // 左下角浮动条：暂停、进度拖动、打开唱片页
    $('#miniDockPlay')?.addEventListener('click', toggleMusicPlay);
    $('#miniDockCover')?.addEventListener('click', openDisc);
    ['mpSeek', 'discSeek', 'miniDockSeek'].forEach(id => { const el = $('#' + id); if (el) el.addEventListener('input', () => seekMusic(el)); });
    $$('#discStyleSwitch .dss-btn').forEach(b => b.addEventListener('click', () => {
      // 不 stopPropagation：让 document 的胶囊委托同步冻结文字并触发滑到位再变色
      const next = b.dataset.dstyle;
      if (!MX_DISC_STYLES.includes(next)) return;
      localStorage.setItem('mx-disc-style', next);
      applyDiscStyle(next);
      toast({ vinyl: '已切换为黑胶唱片', square: '已切换为方形专辑封面', 'vinyl-spin': '已切换为旋转唱片', round: '已切换为 RuiC 液态球' }[next]);
    }));
    // 封面切换器支持按住横向滑动，胶囊实时跟随（先生 20:33"为什么我动 胶囊不动"）
    const swEl = $('#discStyleSwitch');
    if (swEl) {
      let swiping = false;
      swEl.addEventListener('pointerdown', () => { swiping = true; });
      window.addEventListener('pointerup', () => { swiping = false; });
      swEl.addEventListener('pointermove', e => {
        if (!swiping || !e.buttons) return;
        const hit = document.elementFromPoint(e.clientX, e.clientY)?.closest('.dss-btn');
        if (hit && hit.dataset.dstyle && hit.dataset.dstyle !== mxDiscStyle()) hit.click();
      });
    }
    // 光谱渐变歌词开关（放在原 LRC 位置，独立于液态玻璃，单独可开关）
    const applySpectrum = (on) => {
      document.documentElement.classList.toggle('spectrum-lyric', !!on);
      $('#discSpectrum')?.classList.toggle('active', !!on);
      // 光谱与逐字/Apple 歌词特效互斥，避免叠加显乱（先生审美要求）
      if (on && state.music.karaokeOn) {
        state.music.karaokeOn = false;
        try { localStorage.setItem('mx-karaoke', '0'); } catch {}
        if (karaokeRaf) { cancelAnimationFrame(karaokeRaf); karaokeRaf = 0; }
        document.documentElement.classList.remove('karaoke-on');
        $('#discKaraoke')?.classList.remove('active');
      }
      if (on) {
        state.music.appleLyric = false;
        try { localStorage.setItem('mx-apple-lyric', '0'); } catch {}
        document.documentElement.classList.remove('apple-lyric');
        $('#discAppleLyric')?.classList.remove('active');
      }
      try { localStorage.setItem('mx-spectrum-lyric', on ? '1' : '0'); } catch {}
    };
    applySpectrum(localStorage.getItem('mx-spectrum-lyric') !== '0');
    $('#discSpectrum')?.addEventListener('click', () => applySpectrum(!document.documentElement.classList.contains('spectrum-lyric')));
    // 网易云式二态切换：手机端点唱片 → 歌词视图，点歌词标题/切换按钮 → 回唱片视图
    const discSwitchView = (toLyric) => {
      const box = document.querySelector('.disc-box');
      if (!box) return;
      box.classList.toggle('disc-view-lyric', !!toLyric);
      if (toLyric) { try { syncLyric(true); } catch {} }
    };
    const discVisual = $('#discVisual');
    if (discVisual) discVisual.addEventListener('click', (e) => {
      // 点唱片/封面区域才切换；点字号控件、样式按钮不触发
      if (e.target.closest('.disc-font-ctl, .disc-style-switch, button')) return;
      discSwitchView(true);
    });
    $('#discViewToggle')?.addEventListener('click', () => {
      const box = document.querySelector('.disc-box');
      discSwitchView(!(box && box.classList.contains('disc-view-lyric')));
    });
    $('#discBackBar')?.addEventListener('click', () => discSwitchView(false));
    // 唱片页头部：歌词字号快捷调节（与设置→外观滑块同步）
    const applyLyricSize = (n) => {
      const v = Math.max(14, Math.min(60, Number(n) || 18));
      state.prefs.lyricSize = v;
      document.documentElement.style.setProperty('--lyric-size', v + 'px');
      savePrefs();
      const set = (id, val) => { const el = $(id); if (el) el.textContent = val; };
      set('#discFontVal', String(v)); set('#valLyricSize', v + 'px');
      const sl = $('#setLyricSize'); if (sl) sl.value = v;
    };
    $('#discFontMinus')?.addEventListener('click', () => applyLyricSize((state.prefs.lyricSize ?? 18) - 2));
    $('#discFontPlus')?.addEventListener('click', () => applyLyricSize((state.prefs.lyricSize ?? 18) + 2));
    { const v = $('#discFontVal'); if (v) v.textContent = String(state.prefs.lyricSize ?? 18); }
    // 逐字歌词 / Apple 歌词：唱片页直接切换，即时生效
    $('#discKaraoke')?.addEventListener('click', () => {
      // 与 Apple 歌词互斥：开逐字则关 Apple
      const next = !state.music.karaokeOn;
      state.music.karaokeOn = next;
      if (next) state.music.appleLyric = false;
      try {
        localStorage.setItem('mx-karaoke', next ? '1' : '0');
        if (next) localStorage.setItem('mx-apple-lyric', '0');
      } catch {}
      syncLyricModeButtons();
      if (next) startKaraoke();
      else if (karaokeRaf) { cancelAnimationFrame(karaokeRaf); karaokeRaf = 0; }
      toast(next ? '逐字歌词已开启（Apple 歌词已关闭）' : '逐字歌词已关闭');
    });
    $('#discAppleLyric')?.addEventListener('click', () => {
      // 与逐字歌词互斥：开 Apple 则关逐字
      const next = !state.music.appleLyric;
      state.music.appleLyric = next;
      if (next) state.music.karaokeOn = false;
      try {
        localStorage.setItem('mx-apple-lyric', next ? '1' : '0');
        if (next) { localStorage.setItem('mx-karaoke', '0'); if (karaokeRaf) { cancelAnimationFrame(karaokeRaf); karaokeRaf = 0; } }
      } catch {}
      syncLyricModeButtons();
      toast(next ? 'Apple Music 风格歌词已开启（逐字歌词已关闭）' : '已恢复普通歌词样式');
    });
    $('#discMode')?.addEventListener('click', cyclePlayMode);
    $('#discRate')?.addEventListener('click', e => { e.stopPropagation(); const m = $('#discRateMenu'); if (m) m.hidden = !m.hidden; });
    $('#drmSlider')?.addEventListener('input', e => setRate(e.target.value));
    $('#drmPresets')?.addEventListener('click', e => { const b = e.target.closest('[data-rate]'); if (b) setRate(b.dataset.rate); });
    $('#drmPitch')?.addEventListener('change', e => setPitchKeep(e.target.checked));
    $('#drmReset')?.addEventListener('click', () => { setRate(1); setPitchKeep(true); });
    document.addEventListener('click', e => { if (!e.target.closest('#discRateMenu') && !e.target.closest('#discRate')) { const m = $('#discRateMenu'); if (m) m.hidden = true; } });
    $('#discQueue')?.addEventListener('click', () => switchDiscTab('list'));
    $('#discFav')?.addEventListener('click', () => {
      const tr = state.music.playingTrack; if (!tr) { toast('先播放一首歌'); return; }
      const m = state.music, i = (m.fav || []).findIndex(f => favKeyOf(f) === favKeyOf(tr));
      if (i >= 0) { m.fav.splice(i, 1); toast('已取消喜欢：' + tr.name); }
      else { m.fav.unshift({ ...tr, _quality: tr._quality || m.quality }); toast('已喜欢：' + tr.name); }
      saveMusicFav(); updateDiscInfo(tr);
      if (m.view === 'fav') renderFavList(); else renderMusicList();
    });
    $('#discMute')?.addEventListener('click', () => { const el = $('#musicAudio'); if (el) el.muted = !el.muted; });
    $('#discVol')?.addEventListener('input', e => {
      const el = $('#musicAudio'); if (!el) return;
      el.volume = Number(e.target.value); el.muted = false;
      // 立即持久化（volumechange 异步，这里直接写更可靠）
      if (state.prefs && state.prefs.rememberVol !== false) { try { localStorage.setItem('vh-volume', String(el.volume)); } catch {} }
    });
    $('#discVisualBtn')?.addEventListener('click', () => state.music.visualOn ? stopVisual() : startVisual());
    $('#discPalette')?.addEventListener('click', e => { const b = e.target.closest('[data-vcolor]'); if (b) applyVisualColor(b.dataset.vcolor); });
    $('#discColor')?.addEventListener('input', e => applyVisualColor(e.target.value));
    // 评论 / 标准列表 Tab
    $$('.disc-tab').forEach(b => b.addEventListener('click', () => switchDiscTab(b.dataset.dtab)));
    $('#discCommentBtn')?.addEventListener('click', () => switchDiscTab('comments'));
    $('#discComments')?.addEventListener('click', e => {
      const seg = e.target.closest('[data-cmseg]');
      if (seg) { cmState().seg = seg.dataset.cmseg; renderDiscComments(); return; }
      if (e.target.closest('#cmMore')) { loadDiscComments(cmState().page + 1); return; }
      if (e.target.closest('#cmOpenPlatform')) { const u = cmState().url; if (u) window.open(u, '_blank', 'noopener'); }
    });
    $('#dlSide')?.addEventListener('click', e => {
      const b = e.target.closest('[data-dlsel]'); if (!b) return;
      state.music.discListSel = b.dataset.dlsel; renderDiscList();
    });
    $('#dlBody')?.addEventListener('click', e => {
      const r = e.target.closest('[data-dlplay]'); if (r) playFromDiscList(Number(r.dataset.dlplay));
    });
    const kcaBtn = $('#saveKugouCommentApi');
    if (kcaBtn) kcaBtn.addEventListener('click', async () => {
      try { await api('/api/settings', { method: 'POST', body: { kugouCommentApi: ($('#setKugouCommentApi').value || '').trim() } }); toast('酷狗评论 API 已保存'); }
      catch (err) { toast('保存失败：' + err.message); }
    });
    const wsaBtn = $('#saveWySearchApi');
    if (wsaBtn) wsaBtn.addEventListener('click', async () => {
      try { await api('/api/settings', { method: 'POST', body: { wySearchApi: ($('#setWySearchApi').value || '').trim() } }); toast('网易云搜索 API 已保存，重新搜一次即可生效'); }
      catch (err) { toast('保存失败：' + err.message); }
    });
    setPlayMode(mxMode());
  }

  function lxSetView(view) {
    const m = state.music;
    if (view === 'scripts') { const b = $('#btnMusicSources'); if (b) b.click(); view = m.view || 'search'; }
    m.view = view;
    $$('.lx-nav').forEach(b => b.classList.toggle('active', b.dataset.lxview === view));
    const titles = { search: '搜索', fav: '喜欢', history: '搜索历史', queue: '播放列表', playlists: '我的歌单' };
    const tt = $('#lxTitle'); if (tt) tt.textContent = titles[view] || '搜索';
    const sv = $('#lxSearchView'), fv = $('#lxFavView'), hv = $('#lxHistView'), qv = $('#lxQueueView'), pv = $('#lxPlaylistView');
    if (sv) sv.hidden = view !== 'search';
    if (fv) fv.hidden = view !== 'fav';
    if (hv) hv.hidden = view !== 'history';
    if (qv) qv.hidden = view !== 'queue';
    if (pv) pv.hidden = view !== 'playlists';
    if (view === 'fav') renderFavList();
    else if (view === 'history') renderHistView();
    else if (view === 'queue') renderQueueList();
    else if (view === 'playlists') loadPlaylists().then(renderPlaylists);
    else {
      const hint = $('#musicHint'), list = $('#musicList'), th = $('#lxThead');
      if (hint) hint.hidden = !!m.items.length;
      if (list) list.hidden = !m.items.length;
      if (th) th.hidden = !m.items.length;
    }
  }

  // 音频统一走同源代理：既保留播放，又让 captureStream 能拿到真实频谱数据驱动律动。
  // 跨域直链会让 Web Audio 因 CORS 拒绝取样（ Cannot capture from element with cross-origin data ），
  // 律动就只能退化为假波形；同源代理后频谱是真实音频驱动的，和 Lume 一样随音乐起伏。
  function trackPlaySrc(r) {
    if (!r || !r.url) return '';
    return '/api/proxy/stream?url=' + enc(r.url);
  }

  async function resolveTrackUrl(track, quality) {
    // 老歌单兼容：歌单里早期只存了精简字段，酷狗源缺 hash 会导致 /api/music/url 解析失败。
    // 缺关键字段时先用歌名+歌手搜索一次，补全 hash/hash320/sqhash/albumId 再解析。
    const src0 = String(track.source || 'kw').toLowerCase();
    const needPatch = !track.hash && (src0 === 'kg' || src0 === 'kugou');
    if (needPatch && track.name) {
      try {
        const kw = String(track.name) + (track.singer ? ' ' + track.singer : '');
        const r = await api('/api/music/search?wd=' + enc(kw) + '&source=' + enc(track.source || 'kg'));
        const list = (r && r.list) || [];
        // 优先 songmid 完全一致，其次歌手+歌名匹配
        const matched = list.find(x => String(x.songmid) === String(track.songmid)) ||
          list.find(x => String(x.name || '').trim() === String(track.name || '').trim() &&
            (!track.singer || String(x.singer || '').includes(String(track.singer).slice(0, 2)))) || list[0];
        if (matched) {
          for (const k of ['hash', 'hash320', 'sqhash', 'albumId', 'strMediaMid', 'musicKey']) {
            if (matched[k] && !track[k]) track[k] = matched[k];
          }
          // 同步回写服务端歌单，避免每次播放都重新搜索
          const plId = state.music.playlistId;
          if (plId) api('/api/music/playlists/' + enc(plId) + '/tracks', { method: 'POST', body: { track } }).catch(() => {});
        }
      } catch {}
    }
    const q = new URLSearchParams({
      source: track.source || 'kw',
      quality: quality || state.music.quality || '320k',
      songmid: track.songmid || '',
      name: track.name || '',
      singer: track.singer || '',
      album: track.album || '',
      interval: String(track.duration || ''),
      hash: track.hash || (String(track.source || '').toLowerCase() === 'kg' || String(track.source || '').toLowerCase() === 'kugou' ? String(track.songmid || '') : ''),
      albumId: track.albumId || '',
      strMediaMid: track.strMediaMid || '',
      sqhash: track.sqhash || '',
      hash320: track.hash320 || ''
    });
    // 星海模式：强制走星海官方播放 API（via=xinghai），不让 LX 脚本竞赛抢先
    if (state.music.mode === 'xinghai') q.set('via', 'xinghai');
    return api('/api/music/url?' + q.toString());
  }

  async function playTrack(idx, opts) {
    // 防止遗留的影视 <video> 与音乐 <audio> 同时活跃抢占 iOS 音频输出
    // （症状：进度条照走、声音播一秒停一会再播、最后彻底静音）
    try { const vv = $('#video'); if (vv && !vv.paused) vv.pause(); } catch {}
    const m = state.music;
    const list = m.viewList || m.items;
    const track = list[idx];
    if (!track) return;
    const row = $$('.track[data-idx="' + idx + '"]').find(el => el.offsetParent !== null);
    const btn = row && row.querySelector('.track-play');
    if (btn) { btn.disabled = true; btn.dataset.loading = '1'; btn.title = '解析中'; }
    armLift();   // 切歌：先抬针，播放真正开始后再落针
    try {
      const r = await resolveTrackUrl(track, track._quality || m.quality);
      const audio = $('#musicAudio');
      // 搜索结果里点「播放」只把这一首加入试听列表（去重），不再把整页结果灌进队列
      if (opts && opts.queue) { m.queue = opts.queue.slice(); m.queueIdx = Math.max(0, m.queue.findIndex(x => favKeyOf(x) === favKeyOf(track))); }
      else if (m.view !== 'queue') {
        const at = m.queue.findIndex(x => favKeyOf(x) === favKeyOf(track));
        if (at >= 0) m.queueIdx = at;
        else { m.queue.push({ ...track, _quality: track._quality || m.quality }); m.queueIdx = m.queue.length - 1; }
        if (m.queue.length > 300) { m.queue.shift(); m.queueIdx = Math.max(0, m.queueIdx - 1); }
      } else { m.queueIdx = idx; }
      m.playingIdx = idx; m.playingUrl = r.url; m.playingQuality = r.quality; m.playingTrack = track;
      $('#mpName').textContent = track.name;
      $('#mpSub').textContent = `${track.singer || '未知歌手'}${track.album ? ' · ' + track.album : ''}`;
      syncMiniDock(track);
      updatePlayerFloat();
      const cov = $('#mpCover');
      if (cov) cov.innerHTML = track.pic ? `<img src="${esc(proxyImg(track.pic))}" alt="">` : '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="16" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
      $('#mpQuality').textContent = String(r.quality || '').toUpperCase();
      audio.src = trackPlaySrc(r);
      audio.dataset.retry = '0';   // 每首歌重置失败重试计数（避免上首的重试次数累积）
      // iOS 原生保活：激活 AVAudioSession(.playback + A2DP) 与后台音频任务，
      // 根治「只响 1 秒就没声音 / 锁屏断声」
      if (IS_IOS_SHELL && !window.__mxAudioAcquired) {
        window.__mxAudioAcquired = true;
        try { window.webkit?.messageHandlers?.MXNative?.postMessage({ action: 'acquire', tag: 'audio' }); } catch {}
      }
      const p = audio.play();
      if (p && p.catch) p.catch(() => {});
      fadeInAudio(audio);
      updateDiscInfo(track);
      loadLyric(track);
      if (m.view === 'fav') renderFavList(); else renderMusicList();
      toast(`正在播放：${track.name}（${String(r.quality || '').toUpperCase()} · ${r.script || '音乐源'}）`);
    } catch (e) {
      armDrop();   // 解析失败也要把唱针放回，不能卡在抬起状态
      toast('获取播放地址失败：' + e.message, 4200);
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = false; delete btn.dataset.loading; btn.title = '播放'; }
    }
  }

  async function downloadTrack(idxOrTrack) {
    const m = state.music;
    const list = m.viewList || m.items;
    const idx = (idxOrTrack && typeof idxOrTrack === 'object') ? list.indexOf(idxOrTrack) : Number(idxOrTrack);
    const track = (idxOrTrack && typeof idxOrTrack === 'object') ? idxOrTrack : list[idx];
    if (!track) return;
    const row = $$('.track[data-idx="' + idx + '"]').find(el => el.offsetParent !== null);
    const btn = row && row.querySelector('.track-dl');
    if (btn) { btn.disabled = true; btn.dataset.loading = '1'; btn.title = '解析中'; }
    try {
      const r = await resolveTrackUrl(track, track._quality || m.quality);
      const title = `${track.singer || '未知歌手'} - ${track.name}`;
      const extras = { source: track.source || 'kw', songmid: track.songmid || '', name: track.name || '', singer: track.singer || '', pic: track.pic || '' };
      const ok = await addDownload(r.url, title, null, null, true, extras);
      if (ok) toast(`已加入下载：${track.name}（含歌词与专辑封面）${state.downloadDir ? ' → ' + state.downloadDir : ''}`, 4200);
    } catch (e) {
      toast('下载失败：' + e.message, 4200);
    } finally {
      if (btn && document.body.contains(btn)) { btn.disabled = false; delete btn.dataset.loading; btn.title = '下载'; }
    }
  }

  function renderMusicSourceList() {
    const wrap = $('#musicSrcList'); if (!wrap) return;
    const list = state.music.scripts || [];
    if (!list.length) {
      wrap.innerHTML = `<div class="src-empty">还没有音乐源脚本。<br>可以从外部 URL 安装 lx-music 自定义源格式的 .js 脚本。</div>`;
      return;
    }
    wrap.innerHTML = list.map(s => {
      const plats = Object.keys(s.sources || {}).map(k => (s.sources[k].name || k)).join(' / ');
      return `
      <div class="src-item ${s.ready ? '' : 'disabled'}" data-mscript="${esc(s.file)}">
        <span class="src-dot"></span>
        <div class="src-main">
          <div class="src-name">${esc(s.title)} <span class="src-type">${s.ready ? '就绪' : '未就绪'}</span> <span class="src-type">${esc(s.version || '')}</span></div>
          <div class="src-api">${esc(plats || (s.error || '无可用平台'))}</div>
        </div>
        <div class="src-ops">
          <button data-msact="update" class="primary">更新</button>
          <button data-msact="delete" class="danger">删除</button>
        </div>
        <div class="src-update">
          <span class="src-auto ${s.updateUrl ? 'on' : ''}">${s.updateUrl ? '自动更新源已就绪' : '未检测到更新地址（可手动填写）'}</span>
          <input class="set-input" data-msurl="${escAttr(s.file)}" value="${escAttr(s.updateUrl || '')}" placeholder="更新地址：https://.../xxx.js（脚本上报后自动填写）" maxlength="500">
          <button data-msact="saveurl" class="mini-btn ghost">保存地址</button>
        </div>
      </div>`;
    }).join('');
  }

  // 本地导入音源：读取 .js 文件内容，逐个安装到服务端 music-sources
  async function installMusicScriptsLocal(files) {
    const msg = $('#musicLocalMsg');
    if (!files || !files.length) return;
    const list = [...files].filter(f => /\.js$/i.test(f.name));
    if (!list.length) { toast('请选择 .js 音源脚本'); return; }
    let okN = 0, failN = 0; const errs = [];
    for (const f of list) {
      try {
        const code = await f.text();
        if (!/@name|globalThis\.lx|EVENT_NAMES/.test(code)) { failN++; errs.push(f.name + '：不是 lx-music 格式'); continue; }
        await api('/api/music/scripts', { method: 'POST', body: { file: f.name.replace(/[^\w\u4e00-\u9fa5.（）()\- ]/g, '_'), code } });
        okN++;
      } catch (e) { failN++; errs.push(f.name + '：' + e.message); }
    }
    state.music.scripts = [];
    await loadMusicScripts();
    renderMusicSourceList(); renderMusicScriptsLine();
    if (msg) {
      msg.textContent = (okN ? `✓ 已导入 ${okN} 个` : '') + (failN ? ` ✗ ${failN} 个失败` : '');
      msg.className = 'test-result ' + (failN ? 'err' : 'ok');
    }
    toast(okN ? `已导入 ${okN} 个音源${failN ? `，${failN} 个失败` : ''}` : '导入失败', 4000);
    if (errs.length) console.warn('音源导入失败：', errs);
  }

  async function installMusicScriptByUrl() {
    const url = $('#musicSrcUrl').value.trim();
    const msg = $('#musicSrcMsg');
    if (!/^https?:\/\//i.test(url)) { toast('请输入 http/https 脚本地址'); return; }
    msg.textContent = '下载中…'; msg.className = 'test-result';
    try {
      const data = await api('/api/music/scripts', { method: 'POST', body: { url } });
      state.music.scripts = data.scripts || []; state.music.platforms = {};
      renderMusicSourceList(); renderMusicScriptsLine(); await loadMusicScripts();
      const ok = (state.music.scripts || []).find(s => s.ready && s.title);
      msg.textContent = '✓ 已安装并加载'; msg.className = 'test-result ok';
      $('#musicSrcUrl').value = '';
      toast('音乐源已安装');
    } catch (e) {
      msg.textContent = '✗ ' + e.message; msg.className = 'test-result err';
      toast('安装失败：' + e.message);
    }
  }

  /* ---------------- 自定义主题（自己放图 + 自己调色） ---------------- */
  function hexToRgb(hex) {
    let h = String(hex || '').replace('#', '').trim();
    if (h.length === 3) h = h.split('').map(c => c + c).join('');
    if (!/^[0-9a-fA-F]{6}$/.test(h)) h = '7c5cff';
    return [parseInt(h.slice(0, 2), 16), parseInt(h.slice(2, 4), 16), parseInt(h.slice(4, 6), 16)];
  }
  function toHexColor(v) {
    const s = String(v || '').trim();
    if (/^#[0-9a-fA-F]{6}$/.test(s)) return s;
    const m = s.match(/(\d+)\s*[, ]\s*(\d+)\s*[, ]\s*(\d+)/);
    if (m) return '#' + [m[1], m[2], m[3]].map(n => Math.max(0, Math.min(255, Number(n))).toString(16).padStart(2, '0')).join('');
    return '#ff6a3d';
  }
  function hexToRgba(hex, a) { const [r, g, b] = hexToRgb(hex); return `rgba(${r},${g},${b},${a})`; }
  function isLightColor(hex) { const [r, g, b] = hexToRgb(hex); return (0.299 * r + 0.587 * g + 0.114 * b) > 176; }

  function applyCustomTheme() {
    const root = document.documentElement;
    // 只有自定义主题才写入内联配色；否则会覆盖深色/白色/EVA 主题的 --accent 等变量
    const CUSTOM_VARS = ['--accent', '--accent-2', '--accent-soft', '--accent-ink', '--custom-bg-layer', '--custom-hero-layer', '--custom-bg-size', '--custom-hero-size', '--custom-bg-pos', '--custom-hero-pos'];
    if (state.theme !== 'custom') {
      CUSTOM_VARS.forEach(k => root.style.removeProperty(k));
      root.classList.remove('custom-light');
      return;
    }
    const c = (state.prefs && state.prefs.customTheme) || {};
    const accent = /^#[0-9a-fA-F]{6}$/.test(c.accent || '') ? c.accent : '#7c5cff';
    const accent2 = /^#[0-9a-fA-F]{6}$/.test(c.accent2 || '') ? c.accent2 : '#22d3ee';
    const light = c.base === 'light';
    root.classList.toggle('custom-light', light);
    root.style.setProperty('--accent', accent);
    root.style.setProperty('--accent-2', accent2);
    root.style.setProperty('--accent-soft', hexToRgba(accent, light ? 0.14 : 0.2));
    root.style.setProperty('--accent-ink', isLightColor(accent) ? '#0b0d14' : '#ffffff');
    root.style.setProperty('--custom-bg-layer', c.bgImg
      ? `linear-gradient(${light ? 'rgba(245,246,250,.74), rgba(245,246,250,.88)' : 'rgba(6,7,11,.6), rgba(6,7,11,.78)'}), url("${c.bgImg}")`
      : 'none');
    root.style.setProperty('--custom-hero-layer', c.heroImg
      ? `linear-gradient(180deg, rgba(0,0,0,0) 60%, rgba(0,0,0,.32)), url("${c.heroImg}")`
      : 'linear-gradient(140deg, var(--accent-soft), rgba(255,255,255,.04))');
    const bgSize = Math.max(60, Math.min(200, Number(c.bgSize) || 100));
    const heroSize = Math.max(40, Math.min(200, Number(c.heroSize) || 100));
    const posOk = (v) => (['top', 'center', 'bottom'].includes(v) ? v : 'center');
    root.style.setProperty('--custom-bg-size', bgSize === 100 ? 'cover' : bgSize + '%');
    root.style.setProperty('--custom-hero-size', heroSize === 100 ? 'cover' : heroSize + '%');
    root.style.setProperty('--custom-bg-pos', posOk(c.bgPos));
    root.style.setProperty('--custom-hero-pos', posOk(c.heroPos));
    const meta = document.querySelector('meta[name="theme-color"]');
    if (meta && state.theme === 'custom') meta.setAttribute('content', light ? '#f3f4f8' : '#0b0d14');
  }

  function loadCustomThemeUI() {
    const c = (state.prefs && state.prefs.customTheme) || {};
    const box = $('#customThemeBox');
    if (box) box.classList.toggle('show', state.theme === 'custom');
    const a1 = $('#ctAccent'), a2 = $('#ctAccent2');
    if (a1) a1.value = /^#[0-9a-fA-F]{6}$/.test(c.accent || '') ? c.accent : '#7c5cff';
    if (a2) a2.value = /^#[0-9a-fA-F]{6}$/.test(c.accent2 || '') ? c.accent2 : '#22d3ee';
    $$('[data-ctbase]').forEach(b => b.classList.toggle('active', b.dataset.ctbase === (c.base || 'dark')));
    const bp = $('#ctBgPrev'), hp = $('#ctHeroPrev');
    if (bp) bp.style.backgroundImage = c.bgImg ? `url("${c.bgImg}")` : '';
    if (hp) hp.style.backgroundImage = c.heroImg ? `url("${c.heroImg}")` : '';
    const setRange = (id, valId, val) => {
      const r = $(id), v = $(valId);
      if (r) r.value = String(val);
      if (v) v.textContent = val + '%';
    };
    setRange('#ctBgSize', '#ctBgSizeVal', Number(c.bgSize) || 100);
    setRange('#ctHeroSize', '#ctHeroSizeVal', Number(c.heroSize) || 100);
    const bpos = $('#ctBgPos'), hpos = $('#ctHeroPos');
    if (bpos) bpos.value = ['top', 'center', 'bottom'].includes(c.bgPos) ? c.bgPos : 'center';
    if (hpos) hpos.value = ['top', 'center', 'bottom'].includes(c.heroPos) ? c.heroPos : 'center';
    $$('.theme-card').forEach(tc => tc.classList.toggle('active', tc.dataset.themeCard === state.theme));
  }

  function readFileAsDataURL(file) {
    return new Promise((resolve, reject) => {
      const fr = new FileReader();
      fr.onload = () => resolve(String(fr.result));
      fr.onerror = () => reject(new Error('读取图片失败'));
      fr.readAsDataURL(file);
    });
  }

  async function uploadCustomTheme(kind, file) {
    if (!file) return;
    if (!/^image\/(png|jpe?g|webp|gif)$/i.test(file.type)) { toast('仅支持 PNG / JPG / WEBP / GIF 图片'); return; }
    if (file.size > 8 * 1024 * 1024) { toast('图片不能超过 8MB'); return; }
    toast('正在上传图片…', 1200);
    try {
      const dataUrl = await readFileAsDataURL(file);
      const r = await api('/api/theme/custom', { method: 'POST', body: { kind, dataUrl } });
      const c = state.prefs.customTheme;
      if (kind === 'bg') c.bgImg = r.url; else c.heroImg = r.url;
      if (state.theme !== 'custom') applyTheme('custom');
      savePrefs();
      loadPrefsUI();
      toast(kind === 'bg' ? '背景图已应用' : '主视觉图已应用');
    } catch (e) {
      toast('上传失败：' + e.message, 3600);
    }
  }

  /* ---------------- 设置（prefs）与弹幕 ---------------- */
  function updateDmLabels() {
    const p = state.prefs || {};
    const set = (id, v) => { const el = $(id); if (el) el.textContent = v; };
    set('#valDmOpacity', (p.danmakuOpacity ?? 90) + '%');
    set('#valDmSize', (p.danmakuSize || 25) + 'px');
    set('#valDmSpeed', ((p.danmakuSpeed || 100) / 100).toFixed(1) + 'x');
    set('#valDmArea', (p.danmakuArea ?? 100) + '%');
    set('#valLyricSize', (p.lyricSize ?? 18) + 'px');
    set('#discFontVal', String(p.lyricSize ?? 18));
  }

  function loadPrefsUI() {
    const p = state.prefs;
    const chk = (id, v) => { const el = $(id); if (el) el.checked = !!v; };
    const sm = $('#setStartupMode'); if (sm) sm.value = STARTUP_MODES.includes(p.startupMode) ? p.startupMode : 'video';
    const ca = $('#setCloseAction'); if (ca) ca.value = p.closeAction === 'quit' ? 'quit' : 'tray';
    chk('#setCompact', p.compact); chk('#setNoAnim', p.noAnim);
    chk('#setAutoplay', p.autoplay !== false); chk('#setResume', p.resume !== false); chk('#setRememberVol', p.rememberVol !== false);
    chk('#setAutoSwitchSource', p.autoSwitchSource !== false);
    const wbSel = $('#setWindowButtons');
    if (wbSel) wbSel.value = state.prefs.windowButtons || (p.macWindowDots === true ? 'mac' : 'win');
    const vbw = $('#setVisualBarWidth'); if (vbw) vbw.value = Math.max(5, Math.min(40, Number(p.visualBarWidth) || 16));
    const vop = $('#setVisualOpacity'); if (vop) vop.value = Math.max(5, Math.min(100, Number(p.visualOpacity) || 30));
    const vm = $('#setVisualMotion'); if (vm) { const mv = p.visualMotion === 'wave' ? 'waves' : p.visualMotion; vm.value = ['spectrum', 'bounce', 'pulse', 'blocks', 'waves'].includes(mv) ? mv : 'spectrum'; }
    chk('#setSkipIntro', p.skipIntroOn === true);
    chk('#setHotkeys', p.hotkeysOn !== false);
    const fm = $('#setFadeMs'); if (fm) fm.value = String(Math.max(0, Math.min(2000, Number(p.fadeMs) || 0)));
    const sis = $('#setSkipIntroSec'); if (sis) sis.value = Math.max(5, Math.min(600, Number(p.skipIntroSec) || 90));
    chk('#setEqOn', p.eqOn === true);
    const eqBox = $('#eqBox'); if (eqBox) eqBox.classList.toggle('off', !p.eqOn);
    const eqWrap = $('#eqSliders');
    if (eqWrap && !eqWrap.dataset.built) {
      eqWrap.dataset.built = '1';
      const gains = p.eqGains || [];
      eqWrap.innerHTML = EQ_FREQS.map((f, i) => `<label class="eq-col"><span>${f >= 1000 ? (f/1000)+'k' : f}</span><input type="range" class="eq-slider" data-eqi="${i}" min="-12" max="12" step="1" value="${Number(gains[i]) || 0}" orient="vertical"><b class="eq-val">0</b></label>`).join('');
      eqWrap.querySelectorAll('.eq-slider').forEach(el => {
        const setVal = () => { const i = Number(el.dataset.eqi), v = Number(el.value) || 0; const b = el.parentElement.querySelector('.eq-val'); if (b) b.textContent = (v > 0 ? '+' : '') + v; };
        setVal();
        el.addEventListener('input', () => {
          setVal();
          const i = Number(el.dataset.eqi), v = Number(el.value) || 0;
          p.eqGains = p.eqGains || EQ_FREQS.map(() => 0); p.eqGains[i] = v;
          savePrefs(); applyEqPrefs();
        });
      });
    }
    const asScope = $('#setAutoSwitchScope'); if (asScope) asScope.value = p.autoSwitchScope === 'group' ? 'group' : 'all';
    chk('#setDanmakuOn', p.danmakuOn !== false);
    const api = $('#setDanmakuApi'); if (api) api.value = p.danmakuApi || '';
    const setVal = (id, v) => { const el = $(id); if (el) el.value = v; };
    setVal('#setDmOpacity', p.danmakuOpacity ?? 90);
    setVal('#setDmSize', p.danmakuSize || 25);
    setVal('#setDmSpeed', p.danmakuSpeed || 100);
    setVal('#setDmArea', p.danmakuArea ?? 100);
    chk('#setDmAntiBlock', p.danmakuAntiBlock !== false);
    const stSel = $('#setDmStroke'); if (stSel) stSel.value = ['stroke', 'shadow', 'none'].includes(p.danmakuStroke) ? p.danmakuStroke : 'stroke';
    const fltSel = $('#setDmFilter'); if (fltSel) fltSel.value = ['all', 'scroll', 'top', 'bottom'].includes(p.danmakuFilter) ? p.danmakuFilter : 'all';
    const blk = $('#setDmBlock'); if (blk) blk.value = p.danmakuBlock || '';
    updateDmLabels();
    $$('.theme-card').forEach(c => c.classList.toggle('active', c.dataset.themeCard === state.theme));
    const net = $('#netState');
    if (net) net.textContent = state.health
      ? `服务在线 · Node ${state.health.node || ''} · ffmpeg：${state.health.ffmpeg ? '已就绪' : '未检测到（使用内置下载器）'} · 弹幕 API：${p.danmakuApi || '未配置'}`
      : '正在读取服务状态…';
    const ap = $('#aboutPort'); if (ap) ap.textContent = location.origin;
    const lq = $('#setLiquid'); if (lq) lq.checked = p.liquidGlass !== false;
    const amb = $('#setAmbient'); if (amb) amb.checked = p.ambientOn !== false;
    const pa = $('#setPageAmbient'); if (pa) pa.checked = p.pageAmbientOn !== false;
    const dpa = $('#discPageAmbient'); if (dpa) dpa.checked = p.discBubbleOn !== false;
    const dto = $('#setDiscTools'); if (dto) dto.checked = p.discToolsOn !== false;
    const fc = $('#setFilterColor'); if (fc) fc.value = /^#[0-9a-fA-F]{6}$/.test(p.filterColor || '') ? p.filterColor : '#2f8cff';
    const curAccent = () => getComputedStyle(document.documentElement).getPropertyValue('--accent').trim() || '#ff6a3d';
    const ta = $('#setThemeAccent'); if (ta) ta.value = /^#[0-9a-fA-F]{6}$/.test(p.themeAccent || '') ? p.themeAccent : toHexColor(curAccent());
    const ta2 = $('#setThemeAccent2'); if (ta2) ta2.value = /^#[0-9a-fA-F]{6}$/.test(p.themeAccent2 || '') ? p.themeAccent2 : toHexColor(getComputedStyle(document.documentElement).getPropertyValue('--accent-2').trim() || curAccent());
    const tt = $('#setThemeText'); if (tt) tt.value = /^#[0-9a-fA-F]{6}$/.test(p.themeText || '') ? p.themeText : toHexColor(getComputedStyle(document.documentElement).getPropertyValue('--text').trim() || '#eef0f6');
    const lc = $('#setLyricColor'); if (lc) lc.value = /^#[0-9a-fA-F]{6}$/.test(p.lyricColor || '') ? p.lyricColor : toHexColor(getComputedStyle(document.documentElement).getPropertyValue('--lyric-color').trim() || curAccent());
    setVal('#setLyricSize', p.lyricSize ?? 18); { const v = $('#valLyricSize'); if (v) v.textContent = (p.lyricSize ?? 18) + 'px'; }
    const ps = $('#setPerf'); if (ps) ps.value = p.perf || 'auto';
    const au2 = $('#setAutoUpdate'); if (au2) au2.checked = p.autoUpdate !== false;
    const hw2 = $('#setHwAccel'); if (hw2) hw2.checked = p.hwAccel !== false;
    const hwSt = $('#hwState');
    if (hwSt) {
      const hw = (state.health && state.health.hwaccel) || {};
      const mem = (state.health && state.health.memory) || {};
      const gpus = (hw.gpus && hw.gpus.length) ? hw.gpus.join(' / ') : '未检测到显卡信息';
      const ff = (hw.ffmpeg && hw.ffmpeg.length) ? hw.ffmpeg.join(' / ') : 'ffmpeg 未就绪（Docker 镜像自带）';
      hwSt.innerHTML = `浏览器 GPU 解码：${p.hwAccel !== false ? '已启用（浏览器自动调用显卡硬解）' : '已关闭'}<br>显卡：${esc(gpus)}<br>ffmpeg 硬件加速：${esc(ff)}${mem.rssMB ? `<br>服务内存：已用 ${mem.rssMB} MB${mem.limitMB ? ' / 上限 ' + mem.limitMB + ' MB' : ''}` : ''}`;
    }
    loadCustomThemeUI();
    // 代码改动 select.value 不触发 change，统一同步仿真按钮文本
    $$('select.mx-hidden-sel').forEach(syncSelBtn);
  }

  function bindPrefsEvents() {
    const p = state.prefs;
    // Mac 风格窗口圆点：红=关闭 / 黄=最小化 / 绿=最大化或还原
    const wdBox = $('#winDots');
    if (wdBox) wdBox.addEventListener('click', async e => {
      const b = e.target.closest('[data-win]'); if (!b) return;
      let act = b.dataset.win;
      if (act === 'maximize') {
        const maxed = localStorage.getItem('vh-win-maxed') === '1';
        act = maxed ? 'restore' : 'maximize';
        localStorage.setItem('vh-win-maxed', maxed ? '0' : '1');
      }
      try {
        await api('/api/window/action?act=' + enc(act));
        if (act === 'close') { try { window.close(); } catch {} }
        else toast(act === 'minimize' ? '已最小化' : (act === 'restore' ? '已还原窗口' : '已最大化'));
      } catch (err) { toast('窗口操作失败：' + err.message, 3200); }
    });
    const chk = (id, key) => { const el = $(id); if (el) el.addEventListener('change', () => { p[key] = el.checked; savePrefs(); }); };
    const smSel = $('#setStartupMode');
    if (smSel) smSel.addEventListener('change', () => {
      const m = STARTUP_MODES.includes(smSel.value) ? smSel.value : 'video';
      state.prefs.startupMode = m;
      savePrefs();
      toast('已设为：下次打开软件直接进入「' + (STARTUP_MODE_NAMES[m] || m) + '」');
    });
    const caSel = $('#setCloseAction');
    if (caSel) caSel.addEventListener('change', () => { state.prefs.closeAction = caSel.value === 'quit' ? 'quit' : 'tray'; savePrefs(); toast('已设为：' + (state.prefs.closeAction === 'quit' ? '关闭窗口直接退出' : '关闭窗口后台托盘运行')); });
    chk('#setCompact', 'compact'); chk('#setNoAnim', 'noAnim');
    chk('#setAutoplay', 'autoplay'); chk('#setResume', 'resume'); chk('#setRememberVol', 'rememberVol');
    chk('#setAutoSwitchSource', 'autoSwitchSource');
    const wbSel2 = $('#setWindowButtons');
    if (wbSel2) wbSel2.addEventListener('change', () => {
      state.prefs.windowButtons = wbSel2.value;
      state.prefs.macWindowDots = wbSel2.value !== 'win';   // 兼容旧字段
      savePrefs();
      toast('窗口按钮：' + (wbSel2.value === 'mac' ? 'Mac 红绿灯' : wbSel2.value === 'win' ? 'Windows 原生' : '两者都要'));
    });
    const vbwEl = $('#setVisualBarWidth');
    if (vbwEl) vbwEl.addEventListener('input', () => { state.prefs.visualBarWidth = Math.max(5, Math.min(40, Number(vbwEl.value) || 16)); savePrefs(); });
    const vopEl = $('#setVisualOpacity');
    if (vopEl) vopEl.addEventListener('input', () => { state.prefs.visualOpacity = Math.max(5, Math.min(100, Number(vopEl.value) || 30)); savePrefs(); });
    const vmEl = $('#setVisualMotion');
    if (vmEl) vmEl.addEventListener('change', () => { state.prefs.visualMotion = ['spectrum', 'pulse', 'blocks', 'waves'].includes(vmEl.value) ? vmEl.value : 'bounce'; savePrefs(); });
    chk('#setSkipIntro', 'skipIntroOn');
    chk('#setHotkeys', 'hotkeysOn');
    const fmEl = $('#setFadeMs');
    if (fmEl) fmEl.addEventListener('input', () => { state.prefs.fadeMs = Math.max(0, Math.min(2000, Number(fmEl.value) || 0)); savePrefs(); });
    const siSec = $('#setSkipIntroSec');
    if (siSec) siSec.addEventListener('input', () => { state.prefs.skipIntroSec = Math.max(5, Math.min(600, Number(siSec.value) || 90)); savePrefs(); });
    chk('#setEqOn', 'eqOn');
    const eqSw = $('#setEqOn');
    if (eqSw) eqSw.addEventListener('change', () => {
      const box = $('#eqBox'); if (box) box.classList.toggle('off', !eqSw.checked);
      if (eqSw.checked) { ensureAudioGraph(); applyEqPrefs(); }
      else { state.prefs.eqGains = EQ_FREQS.map(() => 0); savePrefs(); applyEqPrefs(); }
    });
    const eqPresets = $('#eqPresets');
    if (eqPresets) eqPresets.addEventListener('click', e => {
      const b = e.target.closest('[data-eq]'); if (!b) return;
      const P = {
        flat: [0,0,0,0,0,0,0,0,0,0],
        bass: [9,8,6,3,0,-1,-2,-2,-1,0],
        vocal: [-3,-2,0,2,5,6,5,2,0,-1],
        rock: [6,5,2,-1,-2,1,3,5,5,4],
        pop: [2,3,4,2,0,-1,-1,1,2,2],
        jazz: [4,3,1,2,-1,-1,1,3,4,3]
      };
      const g = P[b.dataset.eq] || P.flat;
      state.prefs.eqGains = g.slice(); state.prefs.eqOn = true; savePrefs();
      const sw = $('#setEqOn'); if (sw) sw.checked = true;
      const box = $('#eqBox'); if (box) box.classList.remove('off');
      eqWrapSync(g); ensureAudioGraph(); applyEqPrefs();
      toast('已应用均衡器预设：' + b.textContent, 1500);
    });
    const asScope = $('#setAutoSwitchScope'); if (asScope) asScope.addEventListener('change', () => { state.prefs.autoSwitchScope = asScope.value === 'group' ? 'group' : 'all'; savePrefs(); toast('自动换源范围已设为：' + (asScope.value === 'group' ? '只换线路' : '线路 + 片源')); });
    chk('#setDanmakuOn', 'danmakuOn');
    chk('#setDmAntiBlock', 'danmakuAntiBlock');
    const stSel = $('#setDmStroke'); if (stSel) stSel.addEventListener('change', () => { p.danmakuStroke = stSel.value; savePrefs(); toast('弹幕描边已切换'); });
    const fltSel = $('#setDmFilter'); if (fltSel) fltSel.addEventListener('change', () => { p.danmakuFilter = fltSel.value; savePrefs(); toast('弹幕类型过滤已切换'); });
    chk('#setLiquid', 'liquidGlass');
    // 沉浸光景开关：关掉后全站停止 WebGL，不影响液态玻璃/其他 CSS
    $('#setAmbient')?.addEventListener('change', (e) => {
      state.prefs.ambientOn = e.target.checked; savePrefs();
      syncAmbient();
      toast(e.target.checked ? '沉浸光景已开启' : '沉浸光景已关闭');
    });
    $('#setPageAmbient')?.addEventListener('change', (e) => {
      state.prefs.pageAmbientOn = e.target.checked; savePrefs();
      syncAmbient();
      toast(e.target.checked ? '首页气泡光景已开启' : '首页气泡光景已关闭');
    });
    $('#discPageAmbient')?.addEventListener('change', (e) => {
      state.prefs.discBubbleOn = e.target.checked; savePrefs();
      syncAmbient();
      toast(e.target.checked ? '唱片页气泡已开启' : '唱片页气泡已关闭');
    });
    $('#setDiscTools')?.addEventListener('change', (e) => {
      state.prefs.discToolsOn = e.target.checked; savePrefs();
      applyDiscTools();
      toast(e.target.checked ? '唱片页工具栏已显示' : '唱片页工具栏已隐藏');
    });
    const fcEl = $('#setFilterColor');
    if (fcEl) fcEl.addEventListener('input', () => { state.prefs.filterColor = fcEl.value; savePrefs(); });
    const ta = $('#setThemeAccent'), ta2 = $('#setThemeAccent2'), tt = $('#setThemeText');
    if (ta) ta.addEventListener('input', () => { state.prefs.themeAccent = ta.value; savePrefs(); });
    if (ta2) ta2.addEventListener('input', () => { state.prefs.themeAccent2 = ta2.value; savePrefs(); });
    if (tt) tt.addEventListener('input', () => { state.prefs.themeText = tt.value; savePrefs(); });
    const lc = $('#setLyricColor'); if (lc) lc.addEventListener('input', () => { state.prefs.lyricColor = lc.value; savePrefs(); });
    $('#themeColorReset')?.addEventListener('click', () => {
      state.prefs.themeAccent = ''; state.prefs.themeAccent2 = ''; state.prefs.themeText = ''; state.prefs.lyricColor = '';
      savePrefs(); loadPrefsUI(); toast('已恢复当前主题默认配色');
    });
    chk('#setHwAccel', 'hwAccel');
    $$('.theme-card').forEach(c => c.addEventListener('click', () => { applyTheme(c.dataset.themeCard); loadPrefsUI(); }));
    $$('.icon-style-card').forEach(c => c.addEventListener('click', async () => {
      const st = ICON_STYLES.includes(c.dataset.iconstyle) ? c.dataset.iconstyle : 'default';
      state.prefs.iconStyle = st; savePrefs(); loadPrefsUI();
      try { await api('/api/icon/apply', { method: 'POST', body: { style: st } }); } catch {}
      const label = { default: '标准', frost: '毛玻璃', liquid: '液态玻璃', black: '纯黑标准', 'black-frost': '纯黑毛玻璃', 'black-liquid': '纯黑液态玻璃' }[st] || '标准';
      toast('图标风格已切换：' + label + '（浏览器标签与页面 Logo 已同步）', 3200);
    }));
    $$('[data-ctbase]').forEach(btn => btn.addEventListener('click', () => {
      const c = state.prefs.customTheme; c.base = btn.dataset.ctbase === 'light' ? 'light' : 'dark';
      if (state.theme !== 'custom') applyTheme('custom');
      savePrefs(); loadPrefsUI();
    }));
    const ctCol = (id, key) => { const el = $(id); if (el) el.addEventListener('input', () => {
      const c = state.prefs.customTheme; c[key] = el.value;
      if (state.theme !== 'custom') applyTheme('custom');
      savePrefs();
    }); };
    ctCol('#ctAccent', 'accent'); ctCol('#ctAccent2', 'accent2');
    const ctPresets = $('#ctPresets'); if (ctPresets) ctPresets.addEventListener('click', e => {
      const b = e.target.closest('.ct-preset'); if (!b) return;
      const c = state.prefs.customTheme; c.accent = b.dataset.accent; c.accent2 = b.dataset.accent2;
      if (state.theme !== 'custom') applyTheme('custom');
      savePrefs(); loadPrefsUI();
    });
    const bindCtRange = (id, valId, key) => {
      const el = $(id); if (!el) return;
      el.addEventListener('input', () => {
        const v = Math.max(40, Math.min(200, Number(el.value) || 100));
        const c = state.prefs.customTheme; c[key] = v;
        const lab = $(valId); if (lab) lab.textContent = v + '%';
        if (state.theme !== 'custom') applyTheme('custom');
        savePrefs();
      });
    };
    bindCtRange('#ctBgSize', '#ctBgSizeVal', 'bgSize');
    bindCtRange('#ctHeroSize', '#ctHeroSizeVal', 'heroSize');
    const bindCtPos = (id, key) => {
      const el = $(id); if (!el) return;
      el.addEventListener('change', () => {
        const c = state.prefs.customTheme; c[key] = ['top', 'center', 'bottom'].includes(el.value) ? el.value : 'center';
        if (state.theme !== 'custom') applyTheme('custom');
        savePrefs();
      });
    };
    bindCtPos('#ctBgPos', 'bgPos'); bindCtPos('#ctHeroPos', 'heroPos');
    const bindCtUp = (id, kind) => { const el = $(id); if (el) el.addEventListener('change', () => { const f = el.files && el.files[0]; el.value = ''; if (f) uploadCustomTheme(kind, f); }); };
    bindCtUp('#ctBgFile', 'bg'); bindCtUp('#ctHeroFile', 'hero');
    const bindCtClear = (id, kind) => { const el = $(id); if (el) el.addEventListener('click', async () => {
      try { await api('/api/theme/custom/' + kind, { method: 'DELETE' }); } catch (e) {}
      const c = state.prefs.customTheme; if (kind === 'bg') c.bgImg = ''; else c.heroImg = '';
      savePrefs(); loadPrefsUI(); toast('已清除');
    }); };
    bindCtClear('#ctBgClear', 'bg'); bindCtClear('#ctHeroClear', 'hero');
    const dmApi = $('#setDanmakuApi'); if (dmApi) dmApi.addEventListener('change', () => { p.danmakuApi = dmApi.value.trim(); savePrefs(); toast('弹幕 API 已保存'); });
    const psaBtn = $('#savePansouApi');
    if (psaBtn) psaBtn.addEventListener('click', async () => {
      try { await api('/api/settings', { method: 'POST', body: { pansouApi: ($('#setPansouApi').value || '').trim() } }); toast('PanSou 地址已保存，重新搜一次即可生效'); }
      catch (err) { toast('保存失败：' + err.message); }
    });
    const scrapeBtn = $('#scrapeMusicTags');
    if (scrapeBtn) scrapeBtn.addEventListener('click', async () => {
      if (scrapeBtn.disabled) return;
      scrapeBtn.disabled = true; const old = scrapeBtn.textContent; scrapeBtn.textContent = '刮削中…';
      try {
        const r = await api('/api/music/scrape-tags', { method: 'POST', body: { limit: 20 } });
        const okLrc = (r.items || []).filter(x => x.lrc).length, okCover = (r.items || []).filter(x => x.cover).length;
        toast(`刮削完成：扫描 ${r.total || 0} 首，补歌词 ${okLrc} 首、封面 ${okCover} 首`, 3500);
      } catch (err) { toast('刮削失败：' + err.message); }
      finally { scrapeBtn.disabled = false; scrapeBtn.textContent = old; }
    });
    const rng = (id, key) => { const el = $(id); if (el) el.addEventListener('input', () => { p[key] = Number(el.value); updateDmLabels(); savePrefs(); }); };
    rng('#setDmOpacity', 'danmakuOpacity'); rng('#setDmSize', 'danmakuSize'); rng('#setDmSpeed', 'danmakuSpeed'); rng('#setDmArea', 'danmakuArea');
    rng('#setLyricSize', 'lyricSize');
    const blk = $('#setDmBlock'); if (blk) blk.addEventListener('change', () => { p.danmakuBlock = blk.value.trim(); savePrefs(); });
    const cvh = $('#clearVideoHistory'); if (cvh) cvh.addEventListener('click', () => { localStorage.removeItem('vh-history'); localStorage.removeItem('vh-hidden-tags'); renderHeroTags(); toast('影视搜索历史已清空，默认热词已恢复'); });
    const cmh = $('#clearMusicHistory'); if (cmh) cmh.addEventListener('click', () => { localStorage.removeItem('vh-music-history'); renderMusicTags(); toast('音乐搜索历史已清空'); });
    const oms = $('#openMusicSourcesFromSettings'); if (oms) oms.addEventListener('click', () => {
      closeModal('settingsModal');
      setMode('music');
      renderMusicSourceList();
      openModal('musicSourceModal');
      loadMusicScripts().then(renderMusicSourceList);
    });
  }

  /* ---- 播放器状态记忆 ---- */
  function getSavedVolume() {
    if (!state.prefs || state.prefs.rememberVol === false) return 1;
    const v = parseFloat(localStorage.getItem('vh-volume'));
    // 钳下限 0.08：记忆里一旦被淡入/异步事件写入 0 或极小值，
    // 表现就是「进度条照走但完全没声音」，且换歌也不恢复
    return Number.isFinite(v) ? Math.max(0.08, Math.min(1, v)) : 1;
  }
  function readProgressMap() { try { return JSON.parse(localStorage.getItem('vh-progress') || '{}') || {}; } catch { return {}; } }
  function saveProgress(key, t, d) {
    if (!key || !Number.isFinite(t) || t < 3) return;
    const map = readProgressMap();
    map[key] = { t: Math.floor(t), d: Math.floor(d || 0), at: Date.now() };
    const keys = Object.keys(map);
    if (keys.length > 120) { keys.sort((a, b) => (map[a].at || 0) - (map[b].at || 0)); for (let i = 0; i < keys.length - 120; i++) delete map[keys[i]]; }
    try { localStorage.setItem('vh-progress', JSON.stringify(map)); } catch {}
  }

  function attachPlayerState(video, mediaUrl) {
    const p = state.prefs || {};
    // 音量记忆
    video.dataset.volProg = '1';
    try { video.volume = getSavedVolume(); } catch {}
    video.onvolumechange = () => {
      if (video.dataset.volProg === '1') { video.dataset.volProg = ''; return; }
      if (p.rememberVol === false) return;
      try { localStorage.setItem('vh-volume', String(video.volume)); } catch {}
    };
    // 进度记忆（断点续播）
    let seeking = false;
    const key = mediaUrl;
    video.onloadedmetadata = () => {
      video.onloadedmetadata = null;
      if (p.resume === false || seeking) return;
      const rec = readProgressMap()[key];
      if (rec && rec.t > 8 && (!rec.d || rec.t < rec.d - 12)) {
        try { video.currentTime = rec.t; toast(`已从上次位置 ${Math.floor(rec.t / 60)}:${String(rec.t % 60).padStart(2, '0')} 继续播放`, 1800); } catch {}
      }
      seeking = true;
    };
    let lastSave = 0;
    video.ontimeupdate = () => {
      const now = Date.now();
      if (now - lastSave > 4000 && video.currentTime > 3) { lastSave = now; saveProgress(key, video.currentTime, video.duration); }
    };
    video.onpause = () => { if (video.currentTime > 3) saveProgress(key, video.currentTime, video.duration); };
  }

  /* ---- 弹幕引擎（Canvas 滚动 / 顶部 / 底部） ---- */
  const dm = { comments: [], idx: 0, raf: 0, canvas: null, ctx: null, items: [], tracks: [], lastTs: 0, active: false };

  function dmStop() {
    dm.active = false; dm.comments = []; dm.idx = 0; dm.items = []; dm.tracks = [];
    if (dm.raf) { cancelAnimationFrame(dm.raf); dm.raf = 0; }
    const c = $('#danmuCanvas');
    if (c) { const g = c.getContext('2d'); if (g) g.clearRect(0, 0, c.width, c.height); }
  }

  function dmEnsureCanvas() {
    const c = $('#danmuCanvas'); if (!c) return null;
    const dpr = window.devicePixelRatio || 1;
    const w = c.clientWidth || 640, h = c.clientHeight || 360;
    if (c.width !== Math.floor(w * dpr) || c.height !== Math.floor(h * dpr)) { c.width = Math.floor(w * dpr); c.height = Math.floor(h * dpr); }
    dm.canvas = c; dm.ctx = c.getContext('2d');
    return c;
  }

  function dmLoop(ts) {
    if (!dm.active || document.hidden) return;
    const c = dm.canvas, ctx = dm.ctx, video = $('#video');
    if (!c || !ctx || !video) return;
    const dpr = window.devicePixelRatio || 1;
    const W = c.width / dpr, H = c.height / dpr;
    const dt = dm.lastTs ? Math.min(0.1, (ts - dm.lastTs) / 1000) : 0;
    dm.lastTs = ts;
    const p = state.prefs || {};
    const fontPx = Math.max(12, (p.danmakuSize || 25)) * (W < 560 ? 0.72 : 1);
    const area = Math.max(0.2, Math.min(1, (p.danmakuArea ?? 100) / 100));
    // 防挡字幕：滚动弹幕只占屏幕上方 area，底部约 20% 留给字幕（B 站默认开启）
    const antiBlock = p.danmakuAntiBlock !== false;
    const scrollArea = antiBlock ? area * 0.8 : area;
    const areaH = H * area;
    const scrollH = H * scrollArea;
    const speedFactor = Math.max(0.5, (p.danmakuSpeed || 100) / 100);
    const alpha = Math.max(0.2, Math.min(1, (p.danmakuOpacity ?? 90) / 100));
    const lineH = Math.round(fontPx * 1.4);
    // 顶部/底部固定弹幕各占一行，滚动弹幕用中间行，避免三类弹幕垂直重叠
    const rows = Math.max(2, Math.floor(scrollH / lineH) - 2);
    const filter = p.danmakuFilter || 'all';
    const strokeMode = p.danmakuStroke || 'stroke';
    const playing = !video.paused && !video.ended;

    ctx.setTransform(dpr, 0, 0, dpr, 0, 0);
    ctx.clearRect(0, 0, W, H);
    ctx.textBaseline = 'middle';
    // B 站风格：常规字重，白色为主
    ctx.font = `500 ${fontPx}px "PingFang SC", "Microsoft YaHei", -apple-system, sans-serif`;
    ctx.globalAlpha = alpha;
    // 三种描边模式：stroke=细黑描边（B站默认）/ shadow=柔和阴影 / none=无
    if (strokeMode === 'shadow') { ctx.shadowColor = 'rgba(0,0,0,.9)'; ctx.shadowBlur = Math.max(3, fontPx / 5); }
    else { ctx.shadowBlur = 0; ctx.shadowColor = 'transparent'; }

    // 发射新弹幕
    const t = video.currentTime || 0;
    while (playing && dm.idx < dm.comments.length && dm.comments[dm.idx].t <= t) {
      const cm = dm.comments[dm.idx++];
      if (t - cm.t > 2) continue; // 落后太多的跳过
      // 类型过滤：all / scroll / top / bottom
      if (filter !== 'all' && cm.m !== filter) continue;
      const w = ctx.measureText(cm.x).width;
      if (cm.m === 'scroll') {
        // 恒定速度（B 站同款）：所有弹幕同速，后发弹幕绝不会追上先发的 → 不重叠
        const speed = (W / 7) * speedFactor;
        const GAP = Math.max(20, fontPx * 0.8); // 同轨道前后弹幕最小水平间距
        let row = -1;
        for (let r = 0; r < rows; r++) {
          const tr = dm.tracks[r];
          if (!tr) { row = r; break; }
          // 轨道最后一条弹幕的尾部已完全进入画面 + 留出间距，才复用该轨道
          const elapsed = (ts - tr.born) / 1000;
          if (elapsed * tr.speed > tr.w + GAP) { row = r; break; }
        }
        if (row === -1) continue; // 无空闲轨道，丢弃（宁可少显示也不重叠）
        dm.tracks[row] = { born: ts, w, speed };
        dm.items.push({ type: 'scroll', x: W + 4, y: (row + 1) * lineH + lineH / 2, w, text: cm.x, color: cm.c, speed });
      } else {
        // top / bottom：同屏最多 3 条，固定在顶部/底部行，不与滚动弹幕重叠
        const stack = dm.items.filter(i => i.type === cm.m).length;
        if (stack > 2) continue;
        dm.items.push({ type: cm.m, x: W / 2, y: 0, text: cm.x, color: cm.c, until: ts + 5000, offset: stack, w: w });
      }
    }

    // 更新与绘制
    ctx.lineWidth = Math.max(2, fontPx / 8);
    ctx.strokeStyle = 'rgba(0,0,0,.75)'; // B 站细黑描边
    const ink = c => { const s = String(c || '').toLowerCase(); return (s === '#000000' || s === '#000' || s === '0') ? '#ffffff' : (c || '#ffffff'); };
    for (let i = dm.items.length - 1; i >= 0; i--) {
      const it = dm.items[i];
      if (it.type === 'scroll') {
        if (playing) it.x -= it.speed * dt;
        if (it.x + it.w < -10) { dm.items.splice(i, 1); continue; }
        ctx.textAlign = 'left';
        ctx.fillStyle = ink(it.color);
        if (strokeMode === 'stroke') ctx.strokeText(it.text, it.x, it.y);
        ctx.fillText(it.text, it.x, it.y);
      } else if (it.type === 'top') {
        if (ts > it.until) { dm.items.splice(i, 1); continue; }
        const y = (it.offset + 0.5) * lineH + 2;
        ctx.textAlign = 'center';
        ctx.fillStyle = ink(it.color);
        if (strokeMode === 'stroke') ctx.strokeText(it.text, it.x, y);
        ctx.fillText(it.text, it.x, y);
      } else {
        if (ts > it.until) { dm.items.splice(i, 1); continue; }
        const y = H - (it.offset + 0.5) * lineH - 6;
        ctx.textAlign = 'center';
        ctx.fillStyle = ink(it.color);
        if (strokeMode === 'stroke') ctx.strokeText(it.text, it.x, y);
        ctx.fillText(it.text, it.x, y);
      }
    }
    dm.raf = requestAnimationFrame(dmLoop);
  }

  async function loadDanmakuForCurrent() {
    dmStop();
    const p = state.prefs || {};
    if (p.danmakuOn === false) return;
    // API 留空也放行：后端已内置公开源兜底（danmu.api.tangbai.cc）
    const apiBase = (p.danmakuApi || '').trim();
    const d = state.detail, playing = state.playing;
    if (!d || !d.data || !playing) return;
    let name = String(d.data.name || '').replace(/\(.*?\)|（.*?）/g, ' ').trim();
    let ep = 1;
    const m = String(playing.title || '').match(/第\s*(\d+)\s*[集话話期]/) || String(playing.title || '').match(/EP\.?\s*(\d+)/i);
    if (m) ep = Number(m[1]);
    try {
      const q = new URLSearchParams({ name, episode: String(ep), api: apiBase });
      const r = await api('/api/danmaku?' + q.toString());
      if (!state.playing || state.playing.url !== playing.url) return; // 已切走
      const block = String(p.danmakuBlock || '').split(/[,，\s]+/).map(x => x.trim()).filter(Boolean);
      let list = r.comments || [];
      if (block.length) list = list.filter(c => !block.some(b => c.x.includes(b)));
      if (!list.length) return;
      dm.comments = list; dm.idx = 0; dm.items = []; dm.tracks = []; dm.lastTs = 0; dm.active = true;
      dmEnsureCanvas();
      const video = $('#video');
      const c = $('#danmuCanvas');
      if (video && c) {
        const fit = () => { const r2 = video.getBoundingClientRect(); if (r2.width && r2.height) { c.width = Math.floor(r2.width * (window.devicePixelRatio || 1)); c.height = Math.floor(r2.height * (window.devicePixelRatio || 1)); } };
        fit();
      }
      dm.raf = requestAnimationFrame(dmLoop);
      toast(`弹幕已加载：${list.length} 条`, 1800);
    } catch (e) {
      toast('弹幕未加载：' + e.message, 3000);
    }
  }

  /* ---------------- 滚动字幕：文本被容器裁切时自动滚动，确保全部文字可见 ----------------
     检测机制：等布局/字体稳定后，用 Range 量出文本真实渲染宽度，与容器可视宽度比较；
     只有真正被遮盖才启动滚动，滚动距离 = 文本宽 - 容器宽（滚到最后一个字正好完整露出）。 */
  function applyMarquees(root) {
    const scope = root || document;
    const measure = () => {
      scope.querySelectorAll('.marquee-wrap').forEach(wrap => {
        const text = wrap.querySelector('.marquee-text');
        if (!text) return;
        text.classList.remove('is-marquee');
        text.style.removeProperty('--marquee-dist');
        text.style.removeProperty('animation-duration');
        wrap.classList.remove('is-marquee');
        // 用 Range 精确测量文本渲染宽度（不受 padding/animation 影响）
        let textW = text.scrollWidth;
        try {
          const range = document.createRange();
          range.selectNodeContents(text);
          textW = range.getBoundingClientRect().width || text.scrollWidth;
        } catch {}
        const boxW = wrap.clientWidth;
        const over = textW - boxW;
        if (over > 2) {
          wrap.classList.add('is-marquee');
          text.classList.add('is-marquee');
          // 滚到最后一个字完整露出：距离 = 溢出宽度 + 6px 余量
          const dist = Math.ceil(over) + 6;
          text.style.setProperty('--marquee-dist', '-' + dist + 'px');
          // 速度恒定约 30px/s，保证长文本滚得完、短文本不拖沓
          text.style.animationDuration = Math.max(3, dist / 30) + 's';
        }
      });
    };
    // 双 rAF 等布局稳定，再补一次延时兜底字体加载
    requestAnimationFrame(() => requestAnimationFrame(measure));
    setTimeout(measure, 260);
  }

  /* ---------------- 插件市场 ---------------- */
  const MARKET_CATS = ['全部', '已安装', '影视剧集', '音乐', '弹幕', '外观', '其他'];
  state.market = { plugins: [], cat: '全部' };
  state.serverLite = false;

  async function loadMarket(force) {
    try {
      const data = await api('/api/market' + (force ? '?t=' + Date.now() : ''));
      state.market.plugins = data.plugins || [];
      renderMarket();
    } catch (e) {
      const el = $('#mkList'); if (el) el.innerHTML = `<div class="mk-empty">加载插件市场失败：${esc(e.message)}</div>`;
    }
  }

  function renderMarket() {
    const catsEl = $('#mkCats'), listEl = $('#mkList'); if (!listEl) return;
    const plugins = state.market.plugins || [];
    const cats = [...MARKET_CATS];
    plugins.forEach(p => { if (p.category && !cats.includes(p.category)) cats.push(p.category); });
    if (catsEl) catsEl.innerHTML = cats.map(c => `<button type="button" class="mk-cat ${c === state.market.cat ? 'active' : ''}" data-mkcat="${escAttr(c)}">${esc(c)}</button>`).join('');
    let list = plugins;
    if (state.market.cat === '已安装') list = plugins.filter(p => p.installed);
    else if (state.market.cat !== '全部') list = plugins.filter(p => p.category === state.market.cat);
    if (!list.length) { listEl.innerHTML = `<div class="mk-empty">该分类下暂无插件</div>`; return; }
    listEl.innerHTML = list.map(p => {
      const c = p.color || ['#6366f1', '#8b5cf6'];
      const pending = !p.installed && !!(p.pending || /待接入|待适配|待升级|规划中/.test(String(p.desc || '') + ' ' + JSON.stringify(p.tags || [])));
      const badges = (p.official ? '<span class="mk-badge official">官方精选</span>' : '<span class="mk-badge off">外部插件</span>') + (p.installed ? '<span class="mk-badge installed">已安装</span>' : (pending ? '<span class="mk-badge off">规划中</span>' : ''));
      const ops = [];
      if (pending) {
        ops.push('<button type="button" disabled title="该功能规划中，暂不可用">规划中</button>');
      } else if (p.installed) {
        if (p.openTarget) ops.push(`<button type="button" data-mk-open="${escAttr(p.id)}">打开</button>`);
        ops.push(`<button type="button" data-mk-test="${escAttr(p.id)}">自检</button>`);
        if (p.toggleable) ops.push(`<button type="button" data-mk-toggle="${escAttr(p.id)}" data-to="0">禁用</button>`);
        else if (p.removable) ops.push(`<button type="button" class="danger" data-mk-uninstall="${escAttr(p.id)}">卸载</button>`);
      } else if (p.toggleable) {
        ops.push(`<button type="button" class="primary" data-mk-toggle="${escAttr(p.id)}" data-to="1">启用</button>`);
        ops.push(`<button type="button" data-mk-test="${escAttr(p.id)}">自检</button>`);
      } else {
        ops.push(`<button type="button" class="primary" data-mk-install="${escAttr(p.id)}">一键安装</button>`);
        if (p.removable) ops.push(`<button type="button" class="danger" data-mk-uninstall="${escAttr(p.id)}">移除</button>`);
      }
      return `<div class="mk-card" style="--mc1:${escAttr(c[0])};--mc2:${escAttr(c[1])}">
        <div class="mk-ico">${esc((p.name || '?').trim().charAt(0))}</div>
        <div class="mk-main">
          <div class="mk-name">${esc(p.name)} <span class="mk-ver">v${esc(String(p.version || '1.0').replace(/^v/i, ''))}</span> ${badges}</div>
          <div class="mk-desc">${esc(p.desc || '')}</div>
          <div class="mk-tags">${(p.tags || []).map(t => `<span>${esc(t)}</span>`).join('')}</div>
        </div>
        <div class="mk-ops">${ops.join('')}</div>
      </div>`;
    }).join('');
  }

  function detectGpuInfo() {
    try {
      const c = document.createElement('canvas');
      const gl = c.getContext('webgl') || c.getContext('experimental-webgl');
      if (!gl) { state.gpuInfo = 'WebGL 不可用'; return; }
      const ext = gl.getExtension('WEBGL_debug_renderer_info');
      state.gpuInfo = ext ? String(gl.getParameter(ext.UNMASKED_RENDERER_WEBGL) || '').slice(0, 80) : 'WebGL 可用';
    } catch (e) { state.gpuInfo = '未知'; }
  }

  // 插件详情面板：说明 + 当前状态 + 可操作开关/跳转，让"已安装"插件真正可被体验
  function showPluginInfo(p) {
    const q = s => document.querySelector(s);
    const ico = q('#piIco'), title = q('#piTitle'), ver = q('#piVer');
    const desc = q('#piDesc'), tags = q('#piTags'), status = q('#piStatus'), actions = q('#piActions');
    if (!ico || !actions) return;
    ico.textContent = (p.name || '?').trim().charAt(0);
    if (title) title.textContent = p.name || '插件';
    if (ver) ver.textContent = 'v' + String(p.version || '1.0').replace(/^v/i, '') + (p.official ? ' · 官方精选' : ' · 外部插件');
    if (desc) desc.textContent = p.desc || '';
    if (tags) tags.innerHTML = (p.tags || []).map(t => `<span>${esc(t)}</span>`).join('');

    const act = [];
    let statusText = '已安装 · 运行中';
    let statusCls = 'ok';
    switch (p.id) {
      case 'smart-skip-ad': {
        const on = !!(state.prefs && state.prefs.skipIntroOn);
        statusText = on ? '已开启：播放时自动显示「跳过片头」按钮' : '未开启：需在设置里打开「智能跳过片头」';
        statusCls = on ? 'ok' : 'warn';
        act.push(`<button class="mini-btn ${on ? '' : 'primary'}" data-pi-act="skip-toggle">${on ? '关闭跳过片头' : '开启跳过片头'}</button>`);
        act.push('<button class="mini-btn" data-pi-act="goto-playback">去播放设置</button>');
        break;
      }
      case 'karaoke-lyric': {
        const on = state.music.karaokeOn !== false;
        statusText = on ? '已开启：播放歌曲时歌词逐字高亮' : '未开启：点下方按钮开启逐字歌词';
        statusCls = on ? 'ok' : 'warn';
        act.push(`<button class="mini-btn ${on ? '' : 'primary'}" data-pi-act="karaoke-toggle">${on ? '关闭逐字歌词' : '开启逐字歌词'}</button>`);
        act.push('<button class="mini-btn" data-pi-act="goto-music">去听歌体验</button>');
        break;
      }
      case 'amll-style': {
        const on = !!state.music.appleLyric;
        statusText = on ? '已开启：唱片页使用 Apple Music 风格歌词' : '未开启：点下方按钮切换到 Apple 风格歌词';
        statusCls = on ? 'ok' : 'warn';
        act.push(`<button class="mini-btn ${on ? '' : 'primary'}" data-pi-act="apple-toggle">${on ? '关闭 Apple 歌词' : '开启 Apple 歌词'}</button>`);
        act.push('<button class="mini-btn" data-pi-act="goto-music">去唱片页体验</button>');
        break;
      }
      case 'danmu-api-ext': {
        const api = (state.prefs && state.prefs.danmakuApi || '').trim();
        statusText = api ? '已配置弹幕 API：' + api : '未配置：需在设置→弹幕填入 danmu_api 地址';
        statusCls = api ? 'ok' : 'warn';
        act.push('<button class="mini-btn primary" data-pi-act="goto-danmaku">去配置弹幕 API</button>');
        break;
      }
      case 'pansou': {
        act.push('<button class="mini-btn primary" data-pi-act="goto-pansou">打开网盘搜索</button>');
        break;
      }
      default:
        statusText = p.installed ? '已安装 · 运行中' : '未安装';
        if (p.openTarget) act.push('<button class="mini-btn primary" data-pi-act="goto-target">打开功能</button>');
    }
    if (status) { status.textContent = statusText; status.className = 'pi-status ' + statusCls; }
    actions.innerHTML = act.join('');
    actions._piPlugin = p;
    openModal('pluginInfoModal');
  }
  // 插件详情面板的操作
  document.addEventListener('click', e => {
    const b = e.target.closest('[data-pi-act]'); if (!b) return;
    const act = b.dataset.piAct;
    const p = $('#piActions')._piPlugin || {};
    if (act === 'skip-toggle') {
      state.prefs.skipIntroOn = !state.prefs.skipIntroOn; savePrefs();
      showPluginInfo(p); toast(state.prefs.skipIntroOn ? '已开启跳过片头' : '已关闭跳过片头');
    } else if (act === 'karaoke-toggle') {
      state.music.karaokeOn = !state.music.karaokeOn;
      try { localStorage.setItem('mx-karaoke', state.music.karaokeOn ? '1' : '0'); } catch {}
      showPluginInfo(p); toast(state.music.karaokeOn ? '已开启逐字歌词' : '已关闭逐字歌词');
    } else if (act === 'apple-toggle') {
      state.music.appleLyric = !state.music.appleLyric;
      try { localStorage.setItem('mx-apple-lyric', state.music.appleLyric ? '1' : '0'); } catch {}
      document.documentElement.classList.toggle('apple-lyric', !!state.music.appleLyric);
      showPluginInfo(p); toast(state.music.appleLyric ? '已开启 Apple 风格歌词' : '已关闭 Apple 风格歌词');
    } else if (act === 'goto-playback') {
      closeModal('pluginInfoModal'); openModal('settingsModal');
      $$('.set-tab').find(t => t.dataset.tab === 'playback')?.click();
    } else if (act === 'goto-danmaku') {
      closeModal('pluginInfoModal'); openModal('settingsModal');
      $$('.set-tab').find(t => t.dataset.tab === 'danmaku')?.click();
    } else if (act === 'goto-music') {
      closeModal('pluginInfoModal'); setMode('music');
    } else if (act === 'goto-pansou') {
      closeModal('pluginInfoModal'); openModal('pansouModal');
    } else if (act === 'goto-target') {
      closeModal('pluginInfoModal'); applyOpenTarget(p.openTarget);
    }
  });

  // 唱片页：逐字歌词 / Apple 歌词 按钮状态同步 + 即时生效
  function syncLyricModeButtons() {
    const k = $('#discKaraoke'), a = $('#discAppleLyric');
    if (k) k.classList.toggle('active', !!state.music.karaokeOn);
    if (a) a.classList.toggle('active', !!state.music.appleLyric);
    document.documentElement.classList.toggle('apple-lyric', !!state.music.appleLyric);
    document.documentElement.classList.toggle('karaoke-on', !!state.music.karaokeOn);
  }
  function applyOpenTarget(target) {
    if (!target) return;
    const tab = (name) => { const b = $$('.set-tab').find(t => t.dataset.tab === name); if (b) b.click(); };
    if (target === 'home') { closeModal('settingsModal'); setMode('video'); backHome(); return; }
    if (target === 'music') { closeModal('settingsModal'); setMode('music'); return; }
    if (target === 'settings:sources') { tab('sources'); return; }
    if (target === 'settings:danmaku') { tab('danmaku'); return; }
    if (target === 'settings:market') { tab('market'); return; }
    if (target === 'pansou') { closeModal('settingsModal'); openModal('pansouModal'); setTimeout(() => $('#pansouInput')?.focus(), 120); return; }
    if (target === 'settings:appearance') { tab('appearance'); return; }
    if (target === 'settings:appearance-custom') { tab('appearance'); if (state.theme !== 'custom') applyTheme('custom'); loadPrefsUI(); return; }
    if (target === 'library') {
      // 音乐标签刮削 / 下载加速 → 跳到下载中心的音乐 tab
      closeModal('settingsModal'); setMode('library');
      const audioTab = document.querySelector('#libraryTabs [data-libtab="audio"]');
      if (audioTab) audioTab.click();
      return;
    }
  }

  function updateMarketPlugins(data) {
    if (data && Array.isArray(data.plugins)) { state.market.plugins = data.plugins; renderMarket(); }
  }

  async function mkAction(kind, id, extra) {
    try {
      if (kind === 'test') {
        toast('正在自检…', 1200);
        const r = await api('/api/market/test', { method: 'POST', body: { id } });
        toast((r.ok ? '✓ ' : '✗ ') + (r.message || ''), 3800);
      } else if (kind === 'install') {
        const r = await api('/api/market/install', { method: 'POST', body: { id } });
        updateMarketPlugins(r); toast(r.message || '安装完成'); loadSources(); loadMusicScripts();
      } else if (kind === 'toggle') {
        const r = await api('/api/market/toggle', { method: 'POST', body: { id, enabled: !!extra } });
        updateMarketPlugins(r); toast(r.message || '已更新'); loadSources(); loadMusicScripts();
      } else if (kind === 'uninstall') {
        if (!await mxDialog({ title: '卸载插件', body: '确定卸载该插件？将移除对应的片源或音乐脚本。', danger: true, okText: '卸载' })) return;
        const r = await api('/api/market/plugin/' + enc(id), { method: 'DELETE' });
        updateMarketPlugins(r); toast('已卸载'); loadSources(); loadMusicScripts();
      }
    } catch (e) { toast('操作失败：' + e.message, 3600); }
  }

  async function mkPull() {
    const el = $('#mkUrl'); const url = el ? el.value.trim() : '';
    if (!url) { toast('请输入插件 / 市场源地址'); return; }
    const btn = $('#mkPullBtn'); if (btn) { btn.disabled = true; btn.textContent = '拉取中…'; }
    try {
      const r = await api('/api/market/pull', { method: 'POST', body: { url } });
      updateMarketPlugins(r);
      const n = (r.added || []).length;
      toast(n ? `发现 ${n} 个插件，点击「一键安装」即可启用` : '该市场源已拉取过，没有新插件', 3200);
      if (el) el.value = '';
    } catch (e) { toast('拉取失败：' + e.message, 4000); }
    finally { if (btn) { btn.disabled = false; btn.textContent = '拉取安装'; } }
  }

  function bindMarketEvents() {
    const mkRef = $('#mkRefresh'); if (mkRef) mkRef.addEventListener('click', () => { loadMarket(true); toast('已刷新插件市场'); });
    const mkPullBtn = $('#mkPullBtn'); if (mkPullBtn) mkPullBtn.addEventListener('click', mkPull);
    const mkUrl = $('#mkUrl'); if (mkUrl) mkUrl.addEventListener('keydown', e => { if (e.key === 'Enter') { e.preventDefault(); mkPull(); } });
    const mkList = $('#mkList'); if (mkList) mkList.addEventListener('click', e => {
      const b = e.target.closest('button'); if (!b) return;
      if (b.dataset.mkInstall) return mkAction('install', b.dataset.mkInstall);
      if (b.dataset.mkTest) return mkAction('test', b.dataset.mkTest);
      if (b.dataset.mkToggle) return mkAction('toggle', b.dataset.mkToggle, b.dataset.to === '1');
      if (b.dataset.mkUninstall) return mkAction('uninstall', b.dataset.mkUninstall);
      if (b.dataset.mkOpen) { const p = (state.market.plugins || []).find(x => x.id === b.dataset.mkOpen); if (p) showPluginInfo(p); }
    });
    const mkCats = $('#mkCats'); if (mkCats) mkCats.addEventListener('click', e => {
      const b = e.target.closest('[data-mkcat]'); if (!b) return;
      state.market.cat = b.dataset.mkcat; renderMarket();
    });
    const autoUpd = $('#setAutoUpdate'); if (autoUpd) autoUpd.addEventListener('change', () => { state.prefs.autoUpdate = autoUpd.checked; savePrefs(); });
    const perfSel = $('#setPerf'); if (perfSel) perfSel.addEventListener('change', () => { state.prefs.perf = perfSel.value; savePrefs(); loadPrefsUI(); });
  }

  /* ---------------- 事件绑定 ---------------- */
  function bindEvents() {
    bindMxDialog();
    // 音质 / 更多操作菜单：点空白处或按 Esc 立即关闭（先生反馈「点了关不掉」）
    const closeTrackMenus = () => {
      if (!document.querySelector('.mx-track-more-menu, .track.ops-open')) return;
      $$('.mx-track-more-menu').forEach(m => m.remove());
      $$('.track.ops-open').forEach(r => r.classList.remove('ops-open'));
    };
    document.addEventListener('click', e => {
      if (!document.querySelector('.mx-track-more-menu')) return;
      if (e.target.closest('.mx-track-more-menu, [data-more], [data-q]')) return;
      closeTrackMenus();
    });
    document.addEventListener('keydown', e => { if (e.key === 'Escape') closeTrackMenus(); });
    // 滑动列表时自动收起更多操作菜单与展开操作条（菜单自身内部滚动除外）
    window.addEventListener('scroll', e => {
      if (e.target && e.target.closest && e.target.closest('.mx-track-more-menu')) return;
      closeTrackMenus();
    }, true);
    let mxTouchStartY = 0;
    window.addEventListener('touchstart', e => {
      mxTouchStartY = (e.touches && e.touches[0] && e.touches[0].clientY) || 0;
    }, { passive: true });
    window.addEventListener('touchmove', e => {
      const y = (e.touches && e.touches[0] && e.touches[0].clientY) || 0;
      if (Math.abs(y - mxTouchStartY) > 6) closeTrackMenus();
    }, { passive: true });
    // 主题
    $$('[data-theme-btn]').forEach(btn => btn.addEventListener('click', () => applyTheme(btn.dataset.themeBtn)));
    $$('[data-theme-card]').forEach(btn => btn.addEventListener('click', () => {
      applyTheme(btn.dataset.themeCard);
      toast('已切换主题：' + (btn.querySelector('b')?.textContent || btn.dataset.themeCard));
    }));

    // 模式切换：影视 / 音乐
    $$('.mode-btn').forEach(b => b.addEventListener('click', () => setMode(b.dataset.mode)));

    // 顶部快捷按钮 & 新页面交互
    const go = (id, mode) => { const b = $(id); if (b) b.addEventListener('click', () => setMode(mode)); };
    go('#heroDiscoverBtn', 'discover'); go('#heroFavBtn', 'fav'); go('#heroHistoryBtn', 'history'); go('#heroLibraryBtn', 'library');
    const aiBtn = $('#heroAiBtn'); if (aiBtn) aiBtn.addEventListener('click', () => { setMode('discover'); setTimeout(() => { const el = $('#aiInput'); if (el) { el.scrollIntoView({ behavior: 'smooth', block: 'center' }); el.focus(); } }, 300); });
    document.addEventListener('click', async e => {
      const t = e.target;
      if (t.closest('[data-src-toggle-primary]')) { state.primaryExpanded = !state.primaryExpanded; renderSourceChips(); return; }
      if (t.closest('[data-src-toggle]')) { state.sourcesExpanded = !state.sourcesExpanded; renderSourceChips(); return; }
      if (t.closest('#aiSearchBtn')) { runAiSearch($('#aiInput').value); return; }
      if (t.closest('#aiExamples [data-ai]')) { const q = t.closest('[data-ai]').dataset.ai; $('#aiInput').value = q; runAiSearch(q); return; }
      const fopt = t.closest('.f-opt');
      if (fopt) { state.discover.filters[fopt.dataset.fkey] = fopt.dataset.fval; renderFilterRows(); loadDiscover(true); return; }
      if (t.closest('#discoverMoreBtn')) { state.discover.page = (state.discover.page || 1) + 1; loadDiscover(false); return; }
      if (t.closest('#radioSearchBtn')) { const q = $('#radioSearchInput').value.trim(); try { const r = await navApi('/api/live/radio?q=' + enc(q)); state.live.stations = r.stations || []; renderLiveGrid(); document.querySelector('#liveGrid').scrollIntoView({ behavior: 'smooth', block: 'start' }); } catch (err) { if (!isNavStale(err)) toast('电台搜索失败：' + err.message); } return; }
      const ltab = t.closest('[data-livetab]');
      if (ltab) { stopLive(); loadLiveTab(ltab.dataset.livetab); return; }
      const lcard = t.closest('[data-live]');
      if (lcard) { playLive(Number(lcard.dataset.live)); return; }
      if (t.closest('#liveStopBtn')) { stopLive(); renderLiveGrid(); return; }
      const ltab2 = t.closest('[data-libtab]');
      if (ltab2) { state.library.tab = ltab2.dataset.libtab; renderLibraryPage(); return; }
      if (t.closest('#libraryRefreshBtn')) { loadLibrary().then(renderLibraryPage); return; }
    });
    const discGrid = $('#discoverGrid');
    if (discGrid) discGrid.addEventListener('click', e => {
      const fav = e.target.closest('[data-cfav]');
      if (fav) { e.stopPropagation(); const it = state.discover.items[Number(fav.dataset.cfav)]; if (it) toggleFavorite(it); return; }
      const c = e.target.closest('[data-didx]');
      if (c) { const it = state.discover.items[Number(c.dataset.didx)]; if (it) openDetail(it); }
    });
    const favGrid = $('#favGrid');
    if (favGrid) favGrid.addEventListener('click', e => {
      const fav = e.target.closest('[data-cfav]');
      if (fav) { e.stopPropagation(); const f = (state.favorites || [])[Number(fav.dataset.cfav)]; if (f) toggleFavorite(itemFromFav(f)); return; }
      const c = e.target.closest('[data-didx]');
      if (c) { const f = (state.favorites || [])[Number(c.dataset.didx)]; if (f) openDetail(itemFromFav(f)); }
    });
    const histList = $('#historyList');
    if (histList) histList.addEventListener('click', async e => {
      const del = e.target.closest('[data-hdel]');
      if (del) { e.stopPropagation(); const h = (state.history || [])[Number(del.dataset.hdel)]; if (!h) return; try { const r = await api('/api/history', { method: 'POST', body: { remove: true, key: h.key } }); state.history = r.items || []; renderHistoryPage(); } catch {} return; }
      const play = e.target.closest('[data-hplay]');
      if (play) { resumeHistory(Number(play.dataset.hplay)); return; }
      const row = e.target.closest('[data-hidx]');
      if (row) resumeHistory(Number(row.dataset.hidx));
    });
    const histClear = $('#historyClearBtn');
    if (histClear) histClear.addEventListener('click', async () => {
      if (!await mxDialog({ title: '清空观看历史', body: '确定清空全部观看历史？此操作不可撤销。', danger: true, okText: '清空' })) return;
      try { const r = await api('/api/history', { method: 'POST', body: { clear: true } }); state.history = r.items || []; renderHistoryPage(); toast('已清空观看历史'); } catch {}
    });
    const libList = $('#libraryList');
    if (libList) libList.addEventListener('click', e => {
      const b = e.target.closest('[data-libplay]');
      const row = e.target.closest('[data-lib]');
      const idx = b ? Number(b.dataset.libplay) : (row ? Number(row.dataset.lib) : -1);
      if (idx >= 0) playLibraryFile((libList._files || [])[idx]);
    });
    // 我的歌单事件
    // 关于页：官方QQ群卡片，点卡片或按钮复制群号
    document.addEventListener('click', async e => {
      const card = e.target.closest('#aboutQQCard');
      if (!card) return;
      const num = '1141113811';
      try { await navigator.clipboard.writeText(num); toast('QQ群号已复制：' + num + '（幕星-MX）'); }
      catch { toast('群号：' + num + '（请手动复制）', 4200); }
    });
    document.addEventListener('click', async e => {
      const plpick = e.target.closest('[data-plpick]');
      if (plpick) { state.music.playlistId = plpick.dataset.plpick; renderPlaylists(); return; }
      const closePick = e.target.closest('[data-close="plpick"]');
      if (closePick) { closeModal('playlistPickModal'); return; }
      const addPick = e.target.closest('[data-pladd]');
      if (addPick) {
        const ok = await addTrackToPlaylist(addPick.dataset.pladd, state._pickTrack);
        if (ok) { toast('已加入歌单'); closeModal('playlistPickModal'); }
        return;
      }
      if (e.target.closest('#plPickNewBtn')) {
        const name = $('#plPickNewName').value.trim();
        if (!name) { toast('请输入歌单名称'); return; }
        const pl = await createPlaylist(name, state._pickTrack);
        if (pl) { toast('已新建歌单并加入'); closeModal('playlistPickModal'); }
        return;
      }
      const mv = e.target.closest('[data-plmove]');
      if (mv) {
        const from = Number(mv.dataset.plmove) + 1;
        const bar = $('#plMoveBar'), info = $('#plMoveInfo'), input = $('#plMoveTo');
        if (bar) { bar.hidden = false; bar.dataset.from = String(from); }
        if (info) info.textContent = `把第 ${from} 首换到第几排？（共 ${(state.music.plTracks || []).length} 首）`;
        if (input) { input.max = String((state.music.plTracks || []).length); input.value = ''; input.focus(); }
        return;
      }
      const rm = e.target.closest('[data-plrm]');
      if (rm) { const tr = (state.music.plTracks || [])[Number(rm.dataset.plrm)]; if (tr) removeTrackFromPlaylist(state.music.playlistId, tr); return; }
      if (e.target.closest('#plNewBtn')) {
        const name = await mxDialog({ title: '新建歌单', body: '给歌单起个名字', input: { placeholder: '例如：通勤路上、深夜单曲循环' }, okText: '创建' });
        if (name) createPlaylist(name);
        return;
      }
      if (e.target.closest('#plRenameBtn')) {
        const cur = (state.music.playlists || []).find(p => p.id === state.music.playlistId);
        if (!cur) { toast('请先选择一个歌单'); return; }
        const name = await mxDialog({ title: '修改歌单名称', body: '输入新的歌单名称', input: { placeholder: '歌单名称', value: cur.name }, okText: '保存' });
        if (name && name.trim() && name.trim() !== cur.name) renamePlaylist(cur.id, name.trim());
        return;
      }
      if (e.target.closest('#plDeleteBtn')) { deletePlaylist(state.music.playlistId); return; }
      if (e.target.closest('#plMoveOk')) {
        const bar = $('#plMoveBar'), input = $('#plMoveTo');
        const from = Number(bar && bar.dataset.from);
        const to = Math.max(1, Math.min((state.music.plTracks || []).length, Number(input && input.value) || 0));
        if (!from || !to) { toast('请输入有效的排号'); return; }
        try {
          const r = await api('/api/music/playlists/' + enc(state.music.playlistId) + '/reorder', { method: 'POST', body: { from, to } });
          state.music.playlists = r.playlists || [];
          if (bar) bar.hidden = true;
          renderPlaylists();
          toast(`已把第 ${from} 首换到第 ${to} 位`);
        } catch (err) { toast('换位失败：' + err.message); }
        return;
      }
      if (e.target.closest('#plMoveCancel')) { const bar = $('#plMoveBar'); if (bar) bar.hidden = true; return; }
    });
    const srBtn = $('#biliSr'); if (srBtn) srBtn.addEventListener('click', e => { e.stopPropagation(); toggleSr(); });

    // 音乐列表交互（委托）
    $('#musicTags').addEventListener('click', e => {
      const t = e.target.closest('[data-mwd]');
      if (t) musicSearch(t.dataset.mwd);
    });
    const listOfBox = box => box && box.id === 'lxFavList' ? (state.music.fav || [])
      : box && box.id === 'lxQueueList' ? (state.music.queue || [])
      : box && box.id === 'plTracks' ? (state.music.plTracks || []) : (state.music.items || []);
    function openTrackMoreMenu(btn, list, idx) {
      const t = list[idx]; if (!t) return;
      $$('.mx-track-more-menu').forEach(x => x.remove());
      const isFav = (state.music.fav || []).some(f => favKeyOf(f) === favKeyOf(t));
      const items = [
        ['dl', '↓', '下载这首歌', ''],
        ['addpl', '＋', '加入我的歌单', ''],
        ['fav', '♥', isFav ? '取消喜欢' : '喜欢', isFav ? 'on' : ''],
        ['queue', '≡', '加入播放队列', ''],
        ['copy', '⧉', '复制歌曲信息', '']
      ];
      if (btn.closest('#plTracks')) items.push(['plrm', '−', '从歌单移除', '']);
      const menu = document.createElement('div');
      menu.className = 'mx-track-more-menu';
      menu.dataset.owner = 'more-' + idx;
      menu.innerHTML = `<div class="mx-mm-title">${esc(t.name || '歌曲')}</div><div class="mx-mm-card">` +
        items.map(x => `<button type="button" class="mx-mm-item ${x[3]}" data-act="${x[0]}"><span class="mx-mm-ic">${x[1]}</span><span>${x[2]}</span></button>`).join('') +
        `</div>`;
      const r = btn.getBoundingClientRect();
      const mw = 188, mh = btn.closest('#plTracks') ? 292 : 250;
      menu.style.left = Math.max(8, Math.min(r.right - mw, window.innerWidth - mw - 8)) + 'px';
      menu.style.top = (r.bottom + 8 + mh > window.innerHeight ? Math.max(8, r.top - mh - 8) : r.bottom + 8) + 'px';
      document.body.appendChild(menu);
      menu.addEventListener('click', ev => {
        const b = ev.target.closest('[data-act]'); if (!b) return;
        const k = b.dataset.act; menu.remove();
        if (k === 'copy') {
          const txt = `${t.singer || '未知歌手'} - ${t.name}`;
          try { navigator.clipboard.writeText(txt).then(() => toast('已复制：' + txt)).catch(() => toast(txt)); } catch { toast(txt); }
        } else if (k === 'queue') {
          state.music.queue.push({ ...t }); toast('已加入播放队列');
        } else if (k === 'dl') { downloadTrack(idx); }
        else if (k === 'addpl') { openPlaylistPicker(t); }
        else if (k === 'fav') { toggleFav(idx); }
        else if (k === 'plrm' && btn.closest('#plTracks')) { removeTrackFromPlaylist(state.music.playlistId, t); }
      });
      setTimeout(() => { if (document.body.contains(menu)) menu.remove(); }, 5000);
    }
    function openQualityMenu(btn, list, idx) {
      const t = list[idx]; if (!t) return;
      $$('.mx-track-more-menu').forEach(x => x.remove());
      const qs = sortQualities(state.music.qualitys && state.music.qualitys.length ? state.music.qualitys : ['128k', '320k', 'flac']);
      const cur = String(t._quality || state.music.quality || '320k').toLowerCase();
      const codeOf = s => ({ '128k': '128', '192k': '192', '320k': '320', 'flac': 'SQ', 'flac24bit': '24', 'hires': 'HR', 'atmos': 'ATM', 'atmos_plus': 'A+', 'master': 'MST' }[String(s).toLowerCase()] || String(s).toUpperCase().slice(0, 4));
      const menu = document.createElement('div');
      menu.className = 'mx-track-more-menu mx-qmenu';
      menu.dataset.owner = 'q-' + idx;
      menu.innerHTML = `<div class="mx-mm-title">选择音质</div><div class="mx-mm-card">` +
        qs.map(x => {
          const on = String(x).toLowerCase() === cur;
          return `<button type="button" class="mx-mm-item ${on ? 'active' : ''}" data-qv="${escAttr(x)}"><span class="mx-mm-qic">${esc(codeOf(x))}</span><span>${esc(String(x).toUpperCase())}</span>${on ? '<span class="mx-mm-check">✓</span>' : ''}</button>`;
        }).join('') + `</div>`;
      const r = btn.getBoundingClientRect();
      const mw = 188, mh = qs.length * 37 + 54;
      menu.style.left = Math.max(8, Math.min(r.left, window.innerWidth - mw - 8)) + 'px';
      menu.style.top = (r.bottom + 8 + mh > window.innerHeight ? Math.max(8, r.top - mh - 8) : r.bottom + 8) + 'px';
      document.body.appendChild(menu);
      menu.addEventListener('click', ev => {
        const b = ev.target.closest('[data-qv]'); if (!b) return;
        const v = b.dataset.qv; menu.remove();
        t._quality = v;
        btn.textContent = String(v).toUpperCase();
        btn.title = '音质：' + String(v).toUpperCase();
        toast('已选择音质：' + String(v).toUpperCase());
      });
      setTimeout(() => { if (document.body.contains(menu)) menu.remove(); }, 5000);
    }
    const onTrackClick = e => {
      state.music.viewList = listOfBox(e.currentTarget);
      const qBtn = e.target.closest('[data-q]');
      if (qBtn) { openQualityMenu(qBtn, state.music.viewList, Number(qBtn.dataset.q)); return; }
      const more = e.target.closest('[data-more]');
      if (more) {
        const row = more.closest('.track');
        const open = document.querySelector('.mx-track-more-menu');
        if (open && open.dataset.owner === 'more-' + more.dataset.more) {
          open.remove(); row?.classList.remove('ops-open'); return;
        }
        row?.classList.add('ops-open');
        openTrackMoreMenu(more, state.music.viewList, Number(more.dataset.more));
        return;
      }
      const fav = e.target.closest('[data-fav]');
      if (fav) { toggleFav(Number(fav.dataset.fav)); return; }
      const play = e.target.closest('[data-play]');
      if (play) { playTrack(Number(play.dataset.play)); return; }
      const dl = e.target.closest('[data-dl]');
      if (dl) { downloadTrack(Number(dl.dataset.dl)); return; }
      const addPl = e.target.closest('[data-addpl]');
      if (addPl) { const list = state.music.viewList || state.music.items; openPlaylistPicker(list[Number(addPl.dataset.addpl)]); return; }
      if (e.target.closest('select')) return;
      const row = e.target.closest('.track[data-idx]');
      if (row) playTrack(Number(row.dataset.idx));
    };
    const onTrackChange = e => {
      const sel = e.target.closest('[data-q]');
      if (!sel) return;
      state.music.viewList = listOfBox(e.currentTarget);
      const list = state.music.viewList || state.music.items;
      const t = list[Number(sel.dataset.q)];
      if (t) t._quality = sel.value;
    };
    ['#musicList', '#lxFavList', '#lxQueueList', '#plTracks'].forEach(sel => {
      const el = $(sel);
      if (el) { el.addEventListener('click', onTrackClick); el.addEventListener('change', onTrackChange); }
    });
    $$('.lx-nav').forEach(b => b.addEventListener('click', () => lxSetView(b.dataset.lxview)));
    const lxHist = $('#lxHistTags');
    if (lxHist) lxHist.addEventListener('click', e => { const t = e.target.closest('[data-mwd]'); if (t) musicSearch(t.dataset.mwd); });
    $('#musicQualitySel').addEventListener('change', e => {
      state.music.quality = e.target.value;
      localStorage.setItem('vh-music-quality', state.music.quality);
    });
    bindDiscEvents();
    $('#mpDownload').addEventListener('click', () => {
      const tr = state.music.playingTrack;
      if (tr) downloadTrack(tr);
      else toast('先播放一首歌');
    });
    $('#btnMusicSources').addEventListener('click', () => {
      renderMusicSourceList();
      const msg = $('#musicSrcMsg'); if (msg) { msg.textContent = ''; msg.className = 'test-result'; }
      openModal('musicSourceModal');
      loadMusicScripts().then(renderMusicSourceList);
    });
    $('#musicSrcUrlBtn').addEventListener('click', installMusicScriptByUrl);
    const localFile = $('#musicLocalFile'), localBtn = $('#musicLocalBtn');
    if (localFile && localBtn) {
      localBtn.addEventListener('click', () => localFile.click());
      localFile.addEventListener('change', () => { installMusicScriptsLocal(localFile.files).finally(() => { localFile.value = ''; }); });
    }
    const checkUpdBtn = $('#musicCheckUpdatesBtn');
    if (checkUpdBtn) checkUpdBtn.addEventListener('click', async () => {
      const msg = $('#musicUpdateMsg');
      checkUpdBtn.disabled = true; if (msg) { msg.textContent = '正在检查更新…'; msg.className = 'test-result'; }
      try {
        const r = await api('/api/music/scripts/check-updates', { method: 'POST' });
        state.music.scripts = r.scripts || state.music.scripts;
        renderMusicSourceList(); renderMusicScriptsLine(); await loadMusicScripts();
        const up = (r.updated || []).map(u => `${u.title}${u.to ? ' → ' + u.to : ''}`).join('、');
        const er = (r.errors || []).map(u => u.file).join('、');
        const text = up ? `✓ 已自动更新：${up}` : (r.checked ? '✓ 已是最新版本' : '没有可检查的音乐源（未检测到更新地址）');
        if (msg) { msg.textContent = text + (er ? `（${er} 检查失败）` : ''); msg.className = 'test-result ' + (up ? 'ok' : ''); }
        toast(up ? `音乐源已更新：${up}` : '音乐源已是最新');
      } catch (err) {
        if (msg) { msg.textContent = '✗ ' + err.message; msg.className = 'test-result err'; }
        toast('检查更新失败：' + err.message);
      } finally { checkUpdBtn.disabled = false; }
    });
    $('#musicSrcList').addEventListener('click', async e => {
      const btn = e.target.closest('[data-msact]');
      if (!btn) return;
      const act = btn.dataset.msact;
      const item = btn.closest('[data-mscript]');
      if (!item) return;
      const file = item.dataset.mscript;
      if (act === 'update') {
        const msg = $('#musicUpdateMsg');
        if (msg) { msg.textContent = `正在检查「${file}」更新…`; msg.className = 'test-result'; }
        try {
          const r = await api('/api/music/scripts/check-updates', { method: 'POST' });
          state.music.scripts = r.scripts || state.music.scripts;
          renderMusicSourceList(); renderMusicScriptsLine(); await loadMusicScripts();
          const hit = (r.updated || []).find(u => u.file === file);
          toast(hit ? `已更新到 ${hit.to || '新版本'}` : '已是最新版本或缺少更新地址');
          if (msg) { msg.textContent = hit ? `✓ ${file} 已更新` : `「${file}」已是最新，或没有可用更新地址`; msg.className = 'test-result'; }
        } catch (err) { toast('更新失败：' + err.message); }
        return;
      }
      if (act === 'saveurl') {
        const inp = item.querySelector('[data-msurl]');
        try {
          const r = await api('/api/music/scripts/update-url', { method: 'POST', body: { file, url: inp ? inp.value.trim() : '' } });
          state.music.scripts = r.scripts || state.music.scripts;
          renderMusicSourceList();
          toast(inp && inp.value.trim() ? '更新地址已保存，将自动检查更新' : '已清除更新地址');
        } catch (err) { toast('保存失败：' + err.message); }
        return;
      }
      if (act !== 'delete') return;
      if (!await mxDialog({ title: '删除音乐源', body: `确定删除音乐源脚本「${file}」？`, danger: true, okText: '删除' })) return;
      try {
        await api('/api/music/scripts/' + enc(file), { method: 'DELETE' });
        await loadMusicScripts();
        renderMusicSourceList();
        toast('已删除');
      } catch (err) { toast('删除失败：' + err.message); }
    });

    // 搜索
    $('#searchForm').addEventListener('submit', e => { e.preventDefault(); doSearch($('#searchInput').value); });
    const input = $('#searchInput');
    // 音乐搜索自动补全：输入时浮现最接近的歌曲建议（先生 IMG_2640）
    const sugg = $('#musicSuggest');
    let suggTimer = null, suggSeq = 0, suggItems = [];
    const closeSugg = () => { if (sugg) { sugg.hidden = true; sugg.innerHTML = ''; } suggItems = []; };
    const pickSugg = x => { if (!x) return; input.value = x.name; closeSugg(); doSearch(x.name); };
    const renderSugg = items => {
      if (!sugg || state.mode !== 'music' || !items.length) return closeSugg();
      suggItems = items;
      sugg.innerHTML = '<div class="ms-title">你可能想听</div>' + items.map((x, i) =>
        `<button type="button" class="ms-item" data-si="${i}"><svg viewBox="0 0 24 24" width="15" height="15"><circle cx="11" cy="11" r="7" fill="none" stroke="currentColor" stroke-width="2"/><path d="M20 20l-3.5-3.5" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg><span class="ms-name">${esc(x.name)}</span>${x.singer ? `<span class="ms-singer">${esc(x.singer)}</span>` : ''}</button>`
      ).join('');
      const sr = $('#searchForm').getBoundingClientRect();
      // 贴合搜索框宽度并严格限制在视口内，杜绝右侧被裁切
      const sw = Math.max(240, Math.min(window.innerWidth - 16, sr.width));
      sugg.style.width = sw + 'px';
      sugg.style.left = Math.max(8, Math.min(sr.left, window.innerWidth - sw - 8)) + 'px';
      sugg.style.top = (sr.bottom + 8) + 'px';
      sugg.hidden = false;
    };
    input.addEventListener('input', () => {
      updateClearBtn();
      clearTimeout(suggTimer);
      const wd = input.value.trim();
      if (state.mode !== 'music' || wd.length < 1) return closeSugg();
      const seq = ++suggSeq;
      suggTimer = setTimeout(async () => {
        try {
          const r = await navApi('/api/music/suggest?wd=' + encodeURIComponent(wd));
          if (seq !== suggSeq || input.value.trim() !== wd || state.mode !== 'music') return;
          renderSugg((r && r.items) || []);
        } catch {}
      }, 220);
    });
    input.addEventListener('keydown', e => {
      if (!sugg || sugg.hidden || !suggItems.length) return;
      const cur = sugg.querySelector('.ms-item.active');
      let idx = cur ? Number(cur.dataset.si) : -1;
      if (e.key === 'ArrowDown') { e.preventDefault(); idx = (idx + 1) % suggItems.length; }
      else if (e.key === 'ArrowUp') { e.preventDefault(); idx = (idx - 1 + suggItems.length) % suggItems.length; }
      else if (e.key === 'Escape') { closeSugg(); return; }
      else if (e.key === 'Enter' && idx >= 0) { e.preventDefault(); pickSugg(suggItems[idx]); return; }
      else return;
      sugg.querySelectorAll('.ms-item').forEach((b, i) => b.classList.toggle('active', i === idx));
    });
    sugg?.addEventListener('click', e => { const b = e.target.closest('[data-si]'); if (b) pickSugg(suggItems[Number(b.dataset.si)]); });
    document.addEventListener('click', e => { if (!e.target.closest('#searchForm') && !e.target.closest('#musicSuggest')) closeSugg(); });
    $('#clearBtn').addEventListener('click', () => { input.value = ''; updateClearBtn(); closeSugg(); input.focus(); });
    $('#brandHome').addEventListener('click', e => { e.preventDefault(); backHome(); });

    // hero 标签
    $('#heroTags').addEventListener('click', e => {
      const rm = e.target.closest('.tag-rm');
      if (rm) {
        e.stopPropagation();
        const word = rm.dataset.rmwd;
        // 同时从搜索历史和显示中移除；加入隐藏列表持久化，X 后不再出现（默认热词也能 X）
        const h = getHistory().filter(x => x !== word);
        localStorage.setItem('vh-history', JSON.stringify(h));
        const hidden = getHiddenTags();
        if (!hidden.includes(word)) hidden.push(word);
        localStorage.setItem('vh-hidden-tags', JSON.stringify(hidden));
        renderHeroTags();
        toast('已移除：' + word + '（设置里可恢复默认热词）');
        return;
      }
      const tag = e.target.closest('.tag');
      if (tag) doSearch(tag.dataset.wd);
    });

    // 源 chips
    $('#sourceChips').addEventListener('click', e => {
      const chip = e.target.closest('.chip');
      if (!chip || chip.classList.contains('src-chip-more')) return;
      const src = chip.dataset.src;
      if (!src) return;
      if (src === '__all__') state.selectedSources.clear();
      else {
        if (state.selectedSources.has(src)) state.selectedSources.delete(src);
        else state.selectedSources.add(src);
      }
      renderSourceChips();
      if (state.wd) doSearch(state.wd);
    });

    // 播放页右侧：在线换源 / 线路 / 选集（手动操作视为新一轮，重置自动换源记录）
    $('#playerSide').addEventListener('click', e => {
      if (e.target.closest('[data-ps-src],[data-ps-group],[data-ps-ep]')) resetAutoSwitch();
      const s = e.target.closest('[data-ps-src]');
      if (s) { switchPlayerSource(Number(s.dataset.psSrc)); return; }
      const g = e.target.closest('[data-ps-group]');
      if (g) { switchPlayerGroup(Number(g.dataset.psGroup)); return; }
      const p = e.target.closest('[data-ps-ep]');
      if (p) { switchPlayerEpisode(Number(p.dataset.psEp)); return; }
    });

    // 结果卡片
    $('#grid').addEventListener('click', e => {
      const fav = e.target.closest('[data-cfav]');
      if (fav) {
        e.stopPropagation();
        const it = state.items[Number(fav.dataset.cfav)];
        if (it) toggleFavorite(it);
        return;
      }
      const card = e.target.closest('.card[data-idx]');
      if (!card) return;
      const item = state.items[Number(card.dataset.idx)];
      if (item) openDetail(item);
    });

    // 详情内交互（委托）
    $('#detailBody').addEventListener('click', e => {
      const d = state.detail;
      if (!d || !d.data) return;
      if (e.target.closest('[data-detail-fav]')) {
        const merged = { ...d.data, sources: (d.item && d.item.sources) || [{ sourceId: d.data.sourceId, sourceName: d.data.sourceName, vodId: d.data.vodId }] };
        toggleFavorite(merged); renderDetail(); return;
      }
      if (e.target.closest('[data-detail-hist]')) { setMode('history'); return; }
      const srcBtn = e.target.closest('[data-detail-src]');
      if (srcBtn) { loadDetailForSource(Number(srcBtn.dataset.detailSrc)); return; }
      const grpBtn = e.target.closest('[data-group]');
      if (grpBtn) { d.groupIdx = Number(grpBtn.dataset.group); renderDetail(); return; }
      const dlBtn = e.target.closest('[data-ep-dl]');
      if (dlBtn) {
        e.stopPropagation();
        const epIdx = Number(dlBtn.dataset.epDl);
        const ep = currentEpisode(epIdx);
        if (ep && ep.playable) addDownload(ep.url, episodeTitle(ep, epIdx), d.data.sourceId, ep.ref);
        return;
      }
      const epBtn = e.target.closest('[data-ep]');
      if (epBtn) {
        const ep = currentEpisode(Number(epBtn.dataset.ep));
        if (ep) openPlayer(ep, Number(epBtn.dataset.ep));
        return;
      }
      if (e.target.closest('#dlGroupBtn')) {
        const g = d.data.groups[d.groupIdx];
        if (!g) return;
        downloadEpisodes(g.episodes.map((ep, i) => ({ url: ep.url, title: episodeTitle(ep, i), playable: ep.playable, ref: ep.ref, sourceId: d.data.sourceId })), d.data.name);
      }
    });

    // 播放器
    bindBiliPlayer();
    const pDm = $('#playerDanmaku');
    if (pDm) pDm.addEventListener('click', () => {
      const p = state.prefs; p.danmakuOn = p.danmakuOn === false;
      savePrefs(); loadPrefsUI(); updatePlayerUI();
      if (p.danmakuOn) { loadDanmakuForCurrent(); }
      else {
        dmStop(); dm.comments = []; dm.items = []; dm.tracks = [];
        const c = $('#danmuCanvas'); if (c) { const ctx = c.getContext('2d'); if (ctx) ctx.clearRect(0, 0, c.width, c.height); }
      }
      toast(p.danmakuOn ? '弹幕已开启' : '弹幕已关闭');
    });
    $('#playerDownload').addEventListener('click', () => {
      if (!state.playing) return;
      addDownload(state.playing.resolved || state.playing.url, state.playing.title, state.playing.sourceId, state.playing.ref);
      toast('已加入下载');
    });

    // 关闭按钮（统一委托）
    document.addEventListener('click', e => {
      const closeEl = e.target.closest('[data-close]');
      if (!closeEl) return;
      const which = closeEl.dataset.close;
      if (which === 'detail') closeDrawer('detailDrawer');
      else if (which === 'download') closeDrawer('downloadDrawer');
      else if (which === 'player') closePlayer();
      else if (which === 'settings') closeModal('settingsModal');
      else if (which === 'lyric') closeModal('lyricModal');
      else if (which === 'disc') { closeModal('discModal'); }  // 音频显示按用户选择保持，不随关页关闭
      else if (which === 'musicSource') closeModal('musicSourceModal');
      else if (which === 'vault') closeModal('vaultImportModal');
      else if (which === 'pansou') closeModal('pansouModal');
      else if (which === 'pluginInfo') closeModal('pluginInfoModal');
      else if (which === 'mxdialog') _mxDlgDone(null);
    });

    // 网盘搜索 PanSou 独立入口
    $('#btnPansou')?.addEventListener('click', () => {
      openModal('pansouModal');
      setTimeout(() => $('#pansouInput')?.focus(), 120);
    });
    $('#pansouForm')?.addEventListener('submit', async e => {
      e.preventDefault();
      const q = ($('#pansouInput')?.value || '').trim(); if (!q) return;
      const status = $('#pansouStatus'), results = $('#pansouResults');
      if (status) status.textContent = '正在搜索网盘资源…';
      if (results) results.innerHTML = '<div class="pansou-empty">搜索中…</div>';
      try {
        const r = await api('/api/pansou?q=' + enc(q));
        if (r.reason === 'disabled') {
          if (status) status.textContent = r.hint || '请先启用盘搜插件';
          if (results) results.innerHTML = '<div class="pansou-empty">请先到「设置 → 音乐源/插件」启用「网盘搜索 PanSou」并填写服务地址</div>';
          return;
        }
        const items = r.items || [];
        if (status) status.textContent = items.length ? `找到 ${items.length} 个网盘资源` : '没有找到相关资源';
        if (!items.length) { results.innerHTML = '<div class="pansou-empty">没有找到相关网盘资源，换个关键词试试</div>'; return; }
        results.innerHTML = items.map((it, i) => {
          const name = it.name || it.title || '未命名资源';
          const url = it.url || it.link || it.vodId || it._panUrl || '';
          const src = it.sourceName || it.source || '网盘';
          const size = it.size || it.fileSize || '';
          return `<div class="pansou-item" data-pidx="${i}">
            <div class="pansou-ico">${esc(String(name).trim().charAt(0))}</div>
            <div class="pansou-main">
              <div class="pansou-name marquee-wrap" title="${escAttr(name)}"><span class="marquee-text">${esc(name)}</span></div>
              <div class="pansou-meta">${esc(src)}${size ? ' · ' + esc(size) : ''}</div>
              ${url ? `<div class="pansou-link marquee-wrap" title="${escAttr(url)}"><span class="marquee-text">${esc(url)}</span></div>` : ''}
            </div>
            ${url ? `<button type="button" class="mini-btn primary" data-pansou-copy="${i}">复制链接</button>` : ''}
          </div>`;
        }).join('');
        results._pansouItems = items;
        applyMarquees(results);
      } catch (err) {
        if (status) status.textContent = '搜索失败：' + (err.message || '未知错误');
        if (results) results.innerHTML = '<div class="pansou-empty">搜索失败，请检查网络或盘搜服务地址</div>';
      }
    });
    $('#pansouResults')?.addEventListener('click', async e => {
      const b = e.target.closest('[data-pansou-copy]'); if (!b) return;
      const items = $('#pansouResults')._pansouItems || [];
      const it = items[Number(b.dataset.pansouCopy)]; if (!it) return;
      const url = it.url || it.link || it.vodId || it._panUrl || '';
      try { await navigator.clipboard.writeText(url); toast('链接已复制'); }
      catch { toast('复制失败，请手动复制链接'); }
    });

    // 下载抽屉
    $('#btnDownloads').addEventListener('click', () => {
      openDrawer('downloadDrawer');
      renderTaskList();
      fetchTasks();
    });
    document.addEventListener('click', async e => {
      if (e.target.closest('#dlOpenDir') || e.target.closest('#setOpenDir')) {
        try {
          const r = await api('/api/tasks/open-dir', { method: 'POST' });
          if (r.opened) toast('已打开下载文件夹');
          else { try { await navigator.clipboard.writeText(r.dir || ''); } catch {} toast((r.message || ('下载目录：' + r.dir)) + '（路径已复制）', 5000); }
        } catch (err) { toast('打开失败：' + err.message); }
        return;
      }
      if (e.target.closest('#dlCopyDir')) {
        try { await navigator.clipboard.writeText(state.downloadDir || ''); toast('已复制下载路径：' + (state.downloadDir || ''), 3200); }
        catch { toast('复制失败，请手动记录路径'); }
      }
      if (e.target.closest('#dlCopyShare')) {
        const inp = $('#dlShareDir');
        const target = (inp && inp.value || '').trim();
        if (!target) { toast('请先填写飞牛共享目录，如 /vol1/1000/幕星MX下载'); return; }
        state.shareDir = target;
        try { localStorage.setItem('mx-share-dir', target); } catch {}
        try {
          const r = await api('/api/tasks/copy-to-share', { method: 'POST', body: { target } });
          toast(r.message || ('已复制 ' + r.copied + ' 个文件'), 5000);
        } catch (err) { toast('复制失败：' + err.message); }
      }
    });
    $('#dlList').addEventListener('click', e => {
      const btn = e.target.closest('button[data-act]');
      if (!btn) return;
      const item = btn.closest('[data-task]');
      if (item) taskAction(item.dataset.task, btn.dataset.act);
    });

    // 设置
    $('#btnSettings').addEventListener('click', () => {
      openModal('settingsModal');
      loadSources();
      loadSettings();
      loadPrefsUI();
      loadMarket();
      loadListenTime().then(d => loadLevels(d));
      requestAnimationFrame(() => { try { window.__refreshGliders && window.__refreshGliders(); } catch {} });
    });
    // 导入其他音乐软件的听歌时间（只累加，不覆盖）
    $('#ltImportBtn')?.addEventListener('click', () => $('#ltImportFile')?.click());
    $('#ltImportFile')?.addEventListener('change', async e => {
      const f = e.target.files && e.target.files[0]; if (!f) return;
      try {
        const text = await f.text();
        const r = await api('/api/listen-time/import', { method: 'POST', body: { text, source: f.name } });
        const d = await loadListenTime(); await loadLevels(d);
        toast(`已导入 ${r.count} 条听歌记录，累计 +${fmtListenTime(r.addedMs)}`);
      } catch (err) { toast('导入失败：' + (err.message || '格式不支持')); }
      e.target.value = '';
    });
    // ===== 多端同步 UI 绑定 =====
    $('#syncNameSave')?.addEventListener('click', async () => {
      try { await api('/api/sync/identity', { method: 'POST', body: { deviceName: $('#syncDeviceName').value } }); await loadSyncState(); toast('设备名已保存'); }
      catch (e) { toast('保存失败：' + e.message); }
    });
    $('#syncCopyCode')?.addEventListener('click', () => {
      const code = $('#syncCode')?.textContent || '';
      try { navigator.clipboard.writeText(code).then(() => toast('邀请码已复制：' + code)).catch(() => toast(code)); } catch { toast(code); }
    });
    $('#syncCopyIp')?.addEventListener('click', () => {
      const addr = $('#syncLocalIp')?.dataset.copy || $('#syncLocalIp')?.textContent || '';
      try { navigator.clipboard.writeText(addr).then(() => toast('本机地址已复制：' + addr)).catch(() => toast(addr)); } catch { toast(addr); }
    });
    $('#syncGenCodeBtn')?.addEventListener('click', async () => {
      try {
        const r = await api('/api/sync/challenge', { method: 'POST', body: {} });
        const modal = $('#syncCodeModal');
        if (modal) {
          $('#syncCodeValue').textContent = r.code;
          modal.hidden = false;
        } else toast('验证码：' + r.code);
      } catch (e) { toast('生成失败：' + e.message); }
    });
    $('#syncCodeClose')?.addEventListener('click', () => { if ($('#syncCodeModal')) $('#syncCodeModal').hidden = true; });
    $('#syncCodeCopy')?.addEventListener('click', () => {
      const code = $('#syncCodeValue')?.textContent || '';
      try { navigator.clipboard.writeText(code).then(() => toast('验证码已复制：' + code)).catch(() => toast(code)); } catch { toast(code); }
    });
  // ===== 局域网自搜索与免码配对（点击连接 -> 对方弹窗同意 -> 直连同步） =====
  const LAN_PLAT_ICON = { ios: '📱', android: '📱', desktop: '💻', nas: '🖥️' };
  const LAN_PLAT_NAME = { ios: 'iPhone', android: '安卓', desktop: '电脑 / NAS', nas: 'NAS' };
  let lanDevices = [], lanAskNonce = '', lanConnectNonce = '', lanTimer = null, lanPoll = null;
  function lanRender() {
    const box = $('#syncLanList'); if (!box) return;
    const st = $('#syncLanStatus');
    if (st) st.innerHTML = '<i class="sync-lan-dot"></i> 已发现 ' + lanDevices.length + ' 台设备';
    box.innerHTML = lanDevices.length ? lanDevices.map(d => {
      const icon = LAN_PLAT_ICON[d.platform] || '💻', plat = LAN_PLAT_NAME[d.platform] || '幕星设备';
      return '<div class="sync-lan-item"><div class="sync-lan-ico">' + icon + '</div><div class="sync-lan-meta"><b>' + esc(d.deviceName || '幕星设备') + '</b><small>' + esc(plat) + (d.ver ? ' · ' + esc(d.ver) : '') + ' · ' + esc(d.url || '') + '</small></div><button type="button" class="mini-btn primary" data-lanconnect="' + escAttr(d.url || '') + '">连接</button></div>';
    }).join('') : '<div class="sync-empty">同一局域网内暂未发现其他幕星设备</div>';
  }
  async function lanRefresh(force) {
    try {
      if (force) { const st = $('#syncLanStatus'); if (st) st.innerHTML = '<i class="sync-lan-dot"></i> 正在扫描同网段设备…'; }
      const r = await api('/api/sync/lan-devices' + (force ? '?scan=1' : ''));
      lanDevices = (r && r.devices) || []; lanRender();
    } catch {}
  }
  function lanShowAsk(a) {
    lanAskNonce = a.nonce;
    const m = $('#syncLanModal'); if (!m) return;
    const txt = $('#syncLanAskText'), meta = $('#syncLanAskMeta');
    if (txt) txt.textContent = (a.deviceName || '幕星设备') + ' 请求连接到本机';
    if (meta) meta.innerHTML = '平台：' + esc(LAN_PLAT_NAME[a.platform] || a.platform || '幕星设备') + '<br>地址：' + esc(a.url || '') + '<br>点「同意连接」后双方立即互相同步，无需输入邀请码。';
    m.classList.add('open'); m.setAttribute('aria-hidden', 'false');
  }
  function lanCloseAsk() { const m = $('#syncLanModal'); if (m) { m.classList.remove('open'); m.setAttribute('aria-hidden', 'true'); } lanAskNonce = ''; }
  async function lanPollPending() {
    try {
      const r = await api('/api/sync/lan-pending');
      const reqs = (r && r.requests) || [];
      if (reqs.length && !lanAskNonce) lanShowAsk(reqs[0]);
      else if (!reqs.length && lanAskNonce) lanCloseAsk();
    } catch {}
  }
  async function lanDecide(approve) {
    if (!lanAskNonce) return;
    const nonce = lanAskNonce;
    try {
      await api('/api/sync/lan-decide', { method: 'POST', body: { nonce, approve: !!approve } });
      toast(approve ? '已同意局域网连接' : '已拒绝连接');
      if (approve) { try { await refreshSyncedProfile(); } catch {} }
      await loadSyncState();
    } catch (e) { toast('操作失败：' + (e.message || '')); }
    lanCloseAsk();
  }
  async function lanConnect(url) {
    try {
      const r = await api('/api/sync/lan-connect', { method: 'POST', body: { url } });
      lanConnectNonce = r.nonce;
      toast('已发起连接，等待对方点同意…');
      if (lanPoll) clearInterval(lanPoll);
      let ticks = 0;
      lanPoll = setInterval(async () => {
        ticks++;
        try {
          const s = await api('/api/sync/lan-status?nonce=' + encodeURIComponent(lanConnectNonce));
          if (s.status === 'approved' || (s.approval && s.approval.deviceId)) {
            clearInterval(lanPoll); lanPoll = null;
            // 对方回传可能因 iPhone 8787 前台受限而失败，这里从自己发起的轮询里主动取回配对信息
            if (s.approval && s.approval.deviceId) {
              try { await api('/api/sync/lan-approved', { method: 'POST', body: { nonce: lanConnectNonce, ...s.approval } }); } catch {}
            }
            toast('已连接，正在同步…');
            await runSync();
          } else if (s.status === 'rejected' || s.status === 'expired' || s.status === 'error' || ticks > 60) {
            clearInterval(lanPoll); lanPoll = null;
            toast(s.status === 'rejected' ? '对方已拒绝连接' : '连接超时或失败');
          }
        } catch {}
      }, 1500);
    } catch (e) { toast('连接失败：' + (e.message || '')); }
  }
  function lanStart() {
    if (lanTimer) return;
    lanRefresh(true); lanPollPending();
    lanTimer = setInterval(() => { lanRefresh(); lanPollPending(); }, 2500);
    $('#syncLanRefresh')?.addEventListener('click', () => { lanRefresh(true); toast('正在扫描同网段设备…'); });
    $('#syncLanApprove')?.addEventListener('click', () => lanDecide(true));
    $('#syncLanReject')?.addEventListener('click', () => lanDecide(false));
    document.addEventListener('click', e => {
      const b = e.target.closest('[data-lanconnect]');
      if (b) lanConnect(b.dataset.lanconnect);
    });
  }
  lanStart();
    $('#syncPairBtn')?.addEventListener('click', async () => {
      const btn = $('#syncPairBtn'); btn.disabled = true;
      try {
        await uploadClientState();
        const selfUrl = /^https?:/.test(location.origin) ? location.origin : (IS_IOS_SHELL ? 'passive' : '');
        const r = await api('/api/sync/pair', {
          method: 'POST', body: {
            url: $('#syncPeerUrl').value.trim(), code: $('#syncPeerCode').value.trim(),
            verifyCode: $('#syncVerifyCode').value.trim(),
            name: $('#syncPeerName').value.trim(), selfUrl,
            selfCode: ($('#syncCode')?.textContent || '').trim()
          }
        });
        $('#syncPeerUrl').value = ''; $('#syncPeerCode').value = ''; $('#syncVerifyCode').value = ''; $('#syncPeerName').value = '';
        const cs = await api('/api/sync/client-state').catch(() => null);
        if (cs && cs.state) { applyClientState(cs.state); applyPrefs(); loadFavorites(); renderMusicList(); }
        await refreshSyncedProfile();
        await loadSyncState();
        toast('已连接 ' + r.peer.name + ' 并完成同步');
      } catch (e) { toast('配对失败：' + (e.message || '请检查地址与邀请码')); }
      finally { btn.disabled = false; }
    });
    $('#syncAllBtn')?.addEventListener('click', async () => {
      try { await runSync(); } catch (e) { toast('同步失败：' + e.message); }
    });
    $('#syncPeersList')?.addEventListener('click', async e => {
      const go = e.target.closest('[data-syncgo]'), rm = e.target.closest('[data-syncrm]');
      if (go) {
        const peer = ((await api('/api/sync/state').catch(() => null)) || {}).config?.peers?.find(x => x.deviceId === go.dataset.syncgo);
        if (peer && !peer.url) { toast('该设备由对方主动同步，请在对方点「同步」或等待自动同步'); return; }
        try { await runSync(go.dataset.syncgo); } catch (err) { toast('同步失败：' + err.message); }
      }
      if (rm) {
        try { await api('/api/sync/peers/remove', { method: 'POST', body: { deviceId: rm.dataset.syncrm } }); await loadSyncState(); toast('已移除设备'); }
        catch (err) { toast('移除失败：' + err.message); }
      }
    });
    const saveSyncCfg = async () => {
      const items = {};
      $$('#syncItems [data-syncitem]').forEach(el => { items[el.dataset.syncitem] = el.checked; });
      try {
        await api('/api/sync/config', { method: 'POST', body: { autoSync: $('#syncAuto').checked, intervalMin: Number($('#syncInterval').value) || 5, items } });
        toast('同步选项已保存');
      } catch (e) { toast('保存失败：' + e.message); }
    };
    $('#syncAuto')?.addEventListener('change', saveSyncCfg);
    $('#syncInterval')?.addEventListener('change', saveSyncCfg);
    $('#syncItems')?.addEventListener('change', saveSyncCfg);
    // 顶栏头像：直接打开设置的「账户与档案」页
    const btnUser = $('#btnUser');
    if (btnUser) btnUser.addEventListener('click', () => {
      openModal('settingsModal');
      loadSettings();
      const accTab = $$('.set-tab').find(t => t.dataset.tab === 'account');
      if (accTab) accTab.click();
    });
    $$('.set-tab').forEach(tab => tab.addEventListener('click', () => {
      $$('.set-tab').forEach(t => t.classList.toggle('active', t === tab));
      $$('.settings-panel').forEach(p => p.classList.toggle('active', p.dataset.panel === tab.dataset.tab));
      if (tab.dataset.tab === 'logs') loadLogs();
      if (tab.dataset.tab === 'update') initUpdatePanel();
      if (tab.dataset.tab === 'sync') { uploadClientState(); loadSyncState(); }
    }));
    // 检测更新面板：显示当前版本 + 从 GitHub 检测 + 电脑端热更新
    // 手机端本地内核无真实 package.json，版本以入口 HTML 的 app.js?v= 为准，避免空版本号或 bundle 假值 1.3.0
    function versionText() {
      if (IS_MOBILE) {
        const m = String(document.querySelector('script[src*="app.js"]')?.getAttribute('src') || '').match(/[?&]v=(\d+\.\d+\.\d+)/);
        return m ? 'v' + m[1] : 'v0.7.3';
      }
      return (state.health && state.health.version) ? 'v' + state.health.version : 'v0.7.3';
    }
    let updPollTimer = null, updReadyShown = false;
    function showUpdateReady() {
      if (updReadyShown) return;
      updReadyShown = true;
      const m = $('#updateReadyModal'); if (m) m.hidden = false;
    }
    function renderHotStatus(s) {
      const hot = $('#updHotArea'), nas = $('#updNasArea');
      if (hot) hot.hidden = !s.desktop;
      if (nas) nas.hidden = !!s.desktop;
      const sw = $('#setAutoDownload'); if (sw) sw.checked = !!s.autoDownload;
      const bar = $('#updDlStatus'), fill = $('#updDlBar'), pct = $('#updDlPct');
      if (bar) bar.hidden = !(s.downloading || s.ready);
      if (fill) fill.style.width = (s.progress || 0) + '%';
      if (pct) pct.textContent = s.downloading ? ('下载中 ' + (s.progress || 0) + '%') : (s.ready ? '已下载完成' : (s.error || ''));
      const rb = $('#updRestartBtn'); if (rb) rb.hidden = !s.ready;
      if (s.ready) showUpdateReady();
    }
    async function pollHotStatus() {
      try {
        const s = await api('/api/update/status');
        renderHotStatus(s);
        if (s.downloading) { updPollTimer = setTimeout(pollHotStatus, 1000); return; }
        updPollTimer = null;
      } catch { updPollTimer = null; }
    }
    async function startHotDownload() {
      if (updPollTimer) { toast('更新正在下载中'); return; }
      try {
        const s = await api('/api/update/download', { method: 'POST', body: {} });
        renderHotStatus(s);
        if (s.ready) { showUpdateReady(); return; }
        if (s.noUpdate) { toast('已是最新版本'); return; }
        toast('已开始后台下载更新…');
        pollHotStatus();
      } catch (e) { toast('下载失败：' + (e.message || '请稍后重试')); }
    }
    async function initUpdatePanel() {
      const l = $('#updLocal'); if (l) l.textContent = versionText();
      try { renderHotStatus(await api('/api/update/status')); } catch {}
    }
    // 更新跳过状态：localStorage + 原生 SharedPreferences 双写，避免 WebView 清缓存后复发
    const skipKeyOf = v => 'mx-skip-update-' + v;
    const isUpdateSkipped = v => {
      if (!v) return false;
      try { const s = localStorage.getItem(skipKeyOf(v)); if (s === '1' || s === 'true') return true; } catch {}
      try { if (window.MXNative?.getPref && window.MXNative.getPref(skipKeyOf(v)) === '1') return true; } catch {}
      return false;
    };
    const markUpdateSkipped = v => {
      if (!v) return;
      try { localStorage.setItem(skipKeyOf(v), '1'); } catch {}
      try { window.MXNative?.savePref && window.MXNative.savePref(skipKeyOf(v), '1'); } catch {}
    };
    // 启动检测更新：30 分钟内复用缓存结果，省电省流量；勾选即永久跳过该版本
    async function checkUpdateOnStart() {
      try {
        const st = await api('/api/update/status');
        renderHotStatus(st);
        if (st.ready) { showUpdateReady(); return; }
        let r = null;
        try {
          const cache = JSON.parse(localStorage.getItem('mx-update-cache') || 'null');
          if (cache && cache.r && cache.r.local && Date.now() - cache.t < 30 * 60 * 1000) r = cache.r;
        } catch {}
        if (!r) {
          r = await api('/api/update/check');
          try { localStorage.setItem('mx-update-cache', JSON.stringify({ t: Date.now(), r })); } catch {}
        }
        if (!r.ok || !r.hasUpdate) return;
        if (st.desktop && st.autoDownload) { startHotDownload(); return; }
        if (isUpdateSkipped(r.latest)) return;
        const modal = $('#updateNoticeModal'); if (!modal) return;
        modal.hidden = false;
        const curVer = r.local || versionText().replace(/^v/, '');
        $('#updNoticeTitle').textContent = '幕星 MX v' + (r.latest || '—');
        $('#updNoticeMeta').textContent = '当前版本 v' + curVer + (r.publishedAt ? ' · 发布于 ' + String(r.publishedAt).slice(0, 10) : '');
        $('#updNoticeNotes').textContent = r.notes || '修复与优化，详见 Release 页面。';
        const skip = $('#updNoticeSkip'); if (skip) { skip.checked = false; skip.dataset.ver = r.latest; }
        const closeNotice = () => {
          if (skip && skip.checked) markUpdateSkipped(r.latest);
          modal.hidden = true;
        };
        // 勾选瞬间即写入，不必等点「暂不更新」/「×」，防止直接退出后重复弹窗
        if (skip) skip.onchange = () => { if (skip.checked) markUpdateSkipped(r.latest); };
        $('#updNoticeX').onclick = closeNotice;
        $('#updNoticeLater').onclick = closeNotice;
        $('#updNoticeGo').onclick = () => {
          closeNotice();
          if (st.desktop) startHotDownload();
          else if (r.pageUrl) window.open(r.pageUrl, '_blank', 'noopener');
        };
      } catch {}
    }
    $('#setAutoDownload')?.addEventListener('change', async e => {
      try { await api('/api/update/config', { method: 'POST', body: { autoDownload: e.target.checked } }); toast(e.target.checked ? '后台下载更新已开启' : '后台下载更新已关闭'); }
      catch (err) { toast('保存失败：' + err.message); }
    });
    $('#updDownloadBtn')?.addEventListener('click', startHotDownload);
    const doRestartUpdate = async () => {
      try {
        const r = await api('/api/update/apply-restart', { method: 'POST', body: {} });
        if (r.restarting) toast('正在重启并完成更新…');
        else toast(r.message || '更新已就绪，请在桌面版中重启完成更新');
      } catch (e) { toast('重启失败：' + e.message); }
    };
    $('#updRestartBtn')?.addEventListener('click', doRestartUpdate);
    $('#updReadyRestart')?.addEventListener('click', doRestartUpdate);
    $('#updReadyLater')?.addEventListener('click', () => { const m = $('#updateReadyModal'); if (m) m.hidden = true; });
    // 装好即用：取消启动自动检查更新/弹窗，仅保留设置页手动检查入口
    const updBtn = $('#updCheckBtn');
    if (updBtn) updBtn.addEventListener('click', async () => {
      const st = $('#updStatus'), res = $('#updResult');
      if (st) st.textContent = '正在连接 GitHub…';
      if (res) { res.hidden = true; res.className = 'upd-result'; }
      updBtn.disabled = true; updBtn.textContent = '检测中…';
      try {
        const r = await api('/api/update/check');
        if (st) st.textContent = r.ok ? '检测完成' : ('检测失败：' + (r.error || '未知错误'));
        if (r.ok) {
          if ($('#updLatest')) {
            // 本地比线上新（如本地已升版本但还没发 Release）要如实标注，避免误导
            const cmpLocal = (() => { const a = String(r.local || '').split('.').map(Number), b = String(r.latest || '').split('.').map(Number); for (let i = 0; i < 3; i++) { const x = a[i] || 0, y = b[i] || 0; if (x !== y) return x > y ? 1 : -1; } return 0; })();
            $('#updLatest').textContent = 'v' + r.latest + (r.hasUpdate ? ' 🎉 有新版本' : (cmpLocal > 0 ? ' （本地版本更新，线上尚未发布）' : ' （已是最新）'));
          }
          if (res) {
            res.hidden = false;
            if (r.hasUpdate) res.className = 'upd-result has-new';
            const assets = (r.assets || []).map(a => {
              const sz = a.size ? ' (' + (a.size / 1024 / 1024).toFixed(1) + 'MB)' : '';
              return `<a href="${escAttr(a.url)}" target="_blank" rel="noopener">${esc(a.name)}${sz} ↗</a>`;
            }).join('');
            const cmpL = (() => { const a = String(r.local || '').split('.').map(Number), b = String(r.latest || '').split('.').map(Number); for (let i = 0; i < 3; i++) { const x = a[i] || 0, y = b[i] || 0; if (x !== y) return x > y ? 1 : -1; } return 0; })();
            const label = r.hasUpdate ? '发现新版本' : (cmpL > 0 ? '本地版本更新' : '已是最新');
            res.innerHTML = `<div><span class="upd-badge">${label}</span>当前 <b>v${esc(r.local)}</b> → 最新 <b>v${esc(r.latest)}</b></div>`
              + (r.publishedAt ? `<div style="color:var(--muted);font-size:12px;margin-top:6px">发布时间：${esc(String(r.publishedAt).slice(0, 10))}</div>` : '')
              + (assets ? `<div class="upd-assets">${assets}</div>` : '')
              + (r.notes ? `<div class="upd-notes">${esc(r.notes)}</div>` : '')
              + (r.pageUrl ? `<div style="margin-top:10px"><a href="${escAttr(r.pageUrl)}" target="_blank" rel="noopener" class="about-feedback">前往 Release 页面下载 ↗</a></div>` : '');
          }
          toast(r.hasUpdate ? '发现新版本 v' + r.latest : '已是最新版本');
        } else if (res) {
          res.hidden = false;
          res.innerHTML = `<div>检测失败：${esc(r.error || '未知错误')}</div><div style="margin-top:8px"><a href="${escAttr(r.pageUrl || 'https://github.com/CLCKING1966/muxing-mx/releases')}" target="_blank" rel="noopener" class="about-feedback">手动打开 Release 页面 ↗</a></div>`;
        }
      } catch (e) {
        if (st) st.textContent = '检测失败';
        if (res) { res.hidden = false; res.innerHTML = '<div>检测失败：' + esc(e.message) + '</div>'; }
        toast('检测失败：' + e.message, 3600);
      } finally { updBtn.disabled = false; updBtn.textContent = '检测更新'; }
    });
    // 网络加速配置
    const netSave = $('#netSaveBtn');
    if (netSave) netSave.addEventListener('click', async () => {
      const mirrors = ($('#setGhMirrors') ? $('#setGhMirrors').value : '').split(/\r?\n/).map(x => x.trim()).filter(Boolean);
      const proxyUrl = $('#setProxyUrl') ? $('#setProxyUrl').value.trim() : '';
      const tokenVal = $('#setGhToken') ? $('#setGhToken').value.trim() : '';
      const body = { githubMirrors: mirrors, proxyUrl };
      if (tokenVal) body.githubToken = tokenVal;
      netSave.disabled = true; netSave.textContent = '保存中…';
      try {
        await api('/api/settings', { method: 'POST', body });
        toast('网络配置已保存并应用');
        await loadNetStatus();
      } catch (e) { toast('保存失败：' + e.message, 3600); }
      finally { netSave.disabled = false; netSave.textContent = '保存并应用'; }
    });
    const netTest = $('#netTestBtn');
    if (netTest) netTest.addEventListener('click', async () => {
      const st = $('#netState'); if (st) st.textContent = '正在测试连通性…';
      netTest.disabled = true;
      try {
        const r = await api('/api/net/test');
        const lines = [];
        lines.push(`GitHub API：${r.githubApi && r.githubApi.ok ? `✓ ${r.githubApi.ms}ms（剩余配额 ${r.githubApi.remaining}/${r.githubApi.limit}）` : '✗ ' + esc((r.githubApi && r.githubApi.error) || '失败')}`);
        (r.mirrors || []).forEach(m => lines.push(`加速源 ${esc(m.mirror)}：${m.ok ? `✓ ${m.ms}ms` : '✗ ' + esc(m.error || ('HTTP ' + m.status))}`));
        if (st) st.innerHTML = lines.join('<br>');
      } catch (e) { if (st) st.textContent = '测试失败：' + e.message; }
      finally { netTest.disabled = false; }
    });
    // 顶层音乐模式切换：LX / 星海
    const mms = $('#musicModeSwitch');
    // 滑动胶囊：按选中按钮的实际位置移动，带 Q 弹水滴回弹（CSS spring 曲线）
    const updateModeGlider = () => {
      const sw = $('#musicModeSwitch'), gl = $('#musicModeGlider');
      if (!sw || !gl || sw.hidden) return;
      const btns = [...sw.querySelectorAll('.music-mode-btn')];
      const idx = btns.findIndex(b => b.classList.contains('active'));
      if (idx < 0) return;
      // 按钮定宽 44px + gap 2px，用索引定位，避免音乐页隐藏时 offsetWidth=0
      const x = idx * 46;
      gl.style.width = '44px';
      gl.style.transform = `translateX(${x}px)`;
      sw.dataset.active = btns[idx].dataset.musicmode || 'lx';
    };

    // ---------- 通用液态玻璃滑动胶囊：顶部主导航 / 音乐平台栏 / 直播 / 下载库 / 榜单 ----------
    // 按钮宽度不一，胶囊尺寸/位置按选中按钮的实际 offsetLeft/offsetWidth 定位；spring 水滴回弹在 CSS 里
    const GLIDER_GROUPS = [
      ['.mode-switch', '.mode-btn'],
      ['#musicPlatforms', '.platform-btn'],
      ['#liveTabs', '.platform-btn'],
      ['#libraryTabs', '.platform-btn'],
      ['#rankSources', '.platform-btn'],
      ['#rankTypes', '.platform-btn'],
      ['#settingsNav', '.set-tab'],   // 设置侧栏也用滑动胶囊（先生要求多栏位一体）
      ['#discStyleSwitch', '.dss-btn'], // 唱片页封面三切换也用滑动胶囊
      ['#lxSide', '.lx-nav']          // 手机音乐左侧栏做滑动胶囊（先生图1要求）
    ];
    // ===== 液态玻璃滑动胶囊（全栏位统一版）=====
    // 所有切换组统一 CSS contain:paint，胶囊与按钮同处滚动内容坐标系；
    // 唯一公式 x = active.offsetLeft，与滚动、动画、渲染帧完全无关。
    const placeGlider = (c, gl, active, animate) => {
      const x = active.offsetLeft, y = active.offsetTop;
      const next = 'translate(' + x + 'px, ' + y + 'px)';
      const prev = gl.dataset.gx !== undefined ? parseFloat(gl.dataset.gx) : x;
      gl.dataset.gx = String(x);
      gl.dataset.pos = next;
      gl.style.width = active.offsetWidth + 'px';
      gl.style.height = active.offsetHeight + 'px';
      gl.style.opacity = '1';
      if (animate && Math.abs(x - prev) > .5) {
        gl.style.transition = 'none';
        gl.style.transform = 'translate(' + prev + 'px, ' + y + 'px)';
        void gl.offsetWidth;
        gl.style.transition = '';
        gl.style.transform = next;
      } else {
        gl.style.transition = 'none';
        gl.style.transform = next;
        gl.style.transition = '';
      }
    };
    const refreshGliders = () => {
      GLIDER_GROUPS.forEach(([sel, btnSel]) => {
        const c = document.querySelector(sel);
        if (!c) return;
        if (!c.classList.contains('has-glider')) c.classList.add('has-glider');
        if (sel !== '#rankTypes' && !c.classList.contains('glass')) c.classList.add('glass');
        let gl = null;
        for (const ch of c.children) { if (ch.classList && ch.classList.contains('ui-glider')) { gl = ch; break; } }
        if (!gl) {
          gl = document.createElement('span'); gl.className = 'ui-glider';
          const core = document.createElement('span'); core.className = 'ui-glider-core';
          gl.appendChild(core);
          c.insertBefore(gl, c.firstChild);
        }
        if (!c.getClientRects().length) { gl.style.opacity = '0'; return; }
        const active = c.querySelector(btnSel + '.active');
        if (!active || !active.offsetWidth) { gl.style.opacity = '0'; return; }
        const first = !gl.dataset.pos;
        const prevPos = gl.dataset.pos;
        placeGlider(c, gl, active, !first);
        if (prevPos && prevPos !== gl.dataset.pos && !first) {
          c.classList.add('glider-moving');
          clearTimeout(c.__gliderTimer);
          c.__gliderTimer = setTimeout(() => c.classList.remove('glider-moving'), 620);
        }
      });
    };
    window.__refreshGliders = refreshGliders;
    GLIDER_GROUPS.forEach(([sel, btnSel]) => {
      const c = document.querySelector(sel); if (!c || c.__gliderMO) return;
      c.__gliderMO = new MutationObserver(() => {
        const hasGl = [...c.children].some(x => x.classList && x.classList.contains('ui-glider'));
        if (!hasGl) requestAnimationFrame(refreshGliders);
      });
      c.__gliderMO.observe(c, { childList: true });
      c.addEventListener('scroll', () => {
        const gl = c.querySelector(':scope > .ui-glider');
        const act = c.querySelector(btnSel + '.active');
        if (gl && act) placeGlider(c, gl, act, false);
      }, { passive: true });
    });
    // 碰撞挤压动画：触发胶囊内层形变（拉伸→压扁→回弹），轻量模式跳过
    const squishGlider = (gl) => {
      if (!gl || (state.effLite && !IS_MOBILE)) return;
      const core = gl.querySelector('.ui-glider-core') || gl;
      core.classList.remove('squashing');
      void core.offsetWidth;            // 强制重排，保证连续点击能重放
      core.classList.add('squashing');
      setTimeout(() => core.classList.remove('squashing'), 580);
    };
    // 点击任一切换组 / 窗口缩放后重定位胶囊
    document.addEventListener('click', e => {
      const group = e.target.closest('.mode-switch, .platform-switch, .music-mode-switch, #settingsNav, #discStyleSwitch, #lxSide');
      if (!group) return;
      // 点击瞬间同步冻结文字颜色并定位胶囊，绝不出现"动画没到字先变白"（先生实机反馈）
      group.classList.remove('glider-scrolling');
      clearTimeout(group.__gliderScrollTimer);
      group.__clicking = true;
      clearTimeout(group.__clickTimer);
      group.__clickTimer = setTimeout(() => { group.__clicking = false; }, 650);
      group.classList.add('glider-moving');
      clearTimeout(group.__gliderTimer);
      group.__gliderTimer = setTimeout(() => group.classList.remove('glider-moving'), 620);
      // 与其它切换组完全统一：只刷新胶囊，不额外改容器 scrollLeft
      refreshGliders();
      // 形变：平台/通用切换组用 ui-glider-core（LX/星海专用 glider 靠按钮 :active 按压，不叠加形变以免破坏 translateX）
      const gl = group.querySelector(':scope > .ui-glider');
      squishGlider(gl);
    });
    window.addEventListener('resize', () => requestAnimationFrame(refreshGliders));

    // 按模式渲染平台栏：LX 原样8个；星海只留 星海/网易云/酷我/酷狗
    const LX_PLATFORMS = [
      ['kw','酷我',''],['wy','网易云',''],['tx','QQ音乐',''],['kg','酷狗',''],
      ['mg','咪咕',''],['bili','哔哩',''],['qs','汽水',''],['all','聚合','']
    ];
    const XH_PLATFORMS = [
      ['xinghai','星海','星海音乐：聚合三平台，播放走星海官方通道'],
      ['wy','网易云',''],['kw','酷我',''],['kg','酷狗','']
    ];
    const renderPlatforms = (mode) => {
      const ps = $('#musicPlatforms'); if (!ps) return;
      const defs = mode === 'xinghai' ? XH_PLATFORMS : LX_PLATFORMS;
      const cur = state.music.platform;
      ps.innerHTML = defs.map(([id,label,title]) =>
        `<button type="button" class="platform-btn${id === cur ? ' active' : ''}" data-platform="${id}" role="tab"${title ? ` title="${escAttr(title)}"` : ''}>${esc(label)}</button>`
      ).join('');
      // 当前选中项若不在新模式列表里，选第一个
      if (!defs.some(d => d[0] === cur) && defs.length) {
        state.music.platform = defs[0][0];
        const first = ps.querySelector('.platform-btn'); if (first) first.classList.add('active');
      }
      // innerHTML 重建会清掉滑动胶囊 span，立即重新注入定位（同步 + 延时双保险）
      if (window.__refreshGliders) { window.__refreshGliders(); requestAnimationFrame(window.__refreshGliders); setTimeout(window.__refreshGliders, 100); }
    };
    const applyMusicMode = (mode, doSearch) => {
      state.music.mode = mode;
      try { localStorage.setItem('vh-music-mode', mode); } catch {}
      $$('#musicModeSwitch .music-mode-btn').forEach(x => x.classList.toggle('active', x.dataset.musicmode === mode));
      updateModeGlider();
      const xinghai = mode === 'xinghai';
      renderPlatforms(mode);
      const srcBtn = $('#btnMusicSources'); if (srcBtn) srcBtn.hidden = xinghai;
      const lxFoot = $('.lx-side-foot'); if (lxFoot) lxFoot.hidden = xinghai;   // 星海模式不显示 LX 标识
      const scriptsLine = $('#musicScriptsLine'); if (scriptsLine) scriptsLine.hidden = xinghai;  // 星海模式不走 LX 音源脚本，隐藏脚本信息行
      const qsel = $('#musicQualitySel'); if (qsel) qsel.parentElement.classList.toggle('xinghai-mode', xinghai);
      const hint = $('#musicHint p');
      if (hint) hint.textContent = xinghai
        ? '星海音乐：聚合网易云/酷我/酷狗，走星海官方通道。'
        : '输入歌名、歌手或专辑开始搜索。可切换「聚合 / 酷我 / 网易云」等分平台搜索；播放与下载地址由 lx-music 兼容的音源脚本解析（星海 / 野花）。右上角可切换 LX / 星海 两套音乐模式。';
      if (doSearch && state.music.wd) musicSearch(state.music.wd);
      requestAnimationFrame(refreshGliders);   // 平台栏重渲染后重定位胶囊
    };
    if (mms) mms.addEventListener('click', e => {
      const b = e.target.closest('[data-musicmode]'); if (!b) return;
      applyMusicMode(b.dataset.musicmode, true);
    });
    // 初始化模式 UI
    (() => {
      const mode = state.music.mode === 'xinghai' ? 'xinghai' : 'lx';
      requestAnimationFrame(updateModeGlider);
      window.addEventListener('resize', () => requestAnimationFrame(updateModeGlider));
      applyMusicMode(mode, false);
    })();
    // 音乐平台切换
    const mpl = $('#musicPlatforms');
    if (mpl) mpl.addEventListener('click', e => {
      const b = e.target.closest('[data-platform]'); if (!b) return;
      const v = b.dataset.platform || 'all';
      state.music.platform = v;
      localStorage.setItem('vh-music-platform', v);
      $$('#musicPlatforms .platform-btn').forEach(x => x.classList.toggle('active', x === b));
      if (state.music.wd) musicSearch(state.music.wd);
    });
    // 榜单：来源 / 类型 / 刷新 / 点击卡片搜索
    const rsEl = $('#rankSources');
    if (rsEl) rsEl.addEventListener('click', e => {
      const b = e.target.closest('[data-rsource]'); if (!b) return;
      state.rank.source = b.dataset.rsource; state.rank.type = '';
      renderRankTabs(); loadRank();
    });
    const rtEl = $('#rankTypes');
    if (rtEl) rtEl.addEventListener('click', e => {
      const b = e.target.closest('[data-rtype]'); if (!b) return;
      state.rank.type = b.dataset.rtype;
      renderRankTabs(); loadRank();
    });
    const rrBtn = $('#rankRefresh');
    if (rrBtn) rrBtn.addEventListener('click', () => loadRank(true));
    const rGrid = $('#rankGrid');
    if (rGrid) rGrid.addEventListener('click', e => {
      const card = e.target.closest('[data-rank-title]'); if (!card) return;
      const t = card.dataset.rankTitle;
      if (t) { setMode('video'); doSearch(t); }
    });
    // 日志
    const lrBtn = $('#logRefresh'); if (lrBtn) lrBtn.addEventListener('click', loadLogs);
    const lcBtn = $('#logClear'); if (lcBtn) lcBtn.addEventListener('click', async () => {
      try { await api('/api/logs', { method: 'DELETE' }); toast('日志已清空'); loadLogs(); } catch (e) { toast('清空失败：' + e.message); }
    });
    bindPrefsEvents();
    bindMarketEvents();
    $('#srcList').addEventListener('click', onSourceOp);
    $('#srcForm').addEventListener('submit', saveSource);
    $('#srcTestBtn').addEventListener('click', testSource);
    $('#srcResetBtn').addEventListener('click', resetSourceForm);
    // Kazumi 规则导入
    $('#kzLoadBtn').addEventListener('click', loadKazumiRegistry);
    $('#kzRegistry').addEventListener('click', e => {
      const chip = e.target.closest('[data-kz]');
      if (chip) importKazumi({ name: chip.dataset.kz }, chip.dataset.kz);
    });
    $('#kzImportNameBtn').addEventListener('click', () => {
      const name = $('#kzName').value.trim();
      if (!name) { toast('请填写规则名，例如 AGE'); return; }
      importKazumi({ name }, name);
    });
    $('#kzImportRawBtn').addEventListener('click', () => {
      const raw = $('#kzRaw').value.trim();
      if (!raw) { toast('请先粘贴规则 JSON'); return; }
      importKazumi({ raw }, 'JSON 规则');
    });
    $('#dlSettingsForm').addEventListener('submit', async e => {
      e.preventDefault();
      try {
        await api('/api/settings', { method: 'POST', body: {
          downloadDir: $('#setDir').value.trim(),
          maxConcurrent: Number($('#setConcurrent').value),
          ffmpegPath: $('#setFfmpeg').value.trim() || 'ffmpeg'
        }});
        toast('设置已保存');
        loadSettings();
        fetchTasks();
      } catch (err) { toast('保存失败：' + err.message); }
    });

    const mauEl = $('#setMusicAutoUpdate');
    if (mauEl) mauEl.addEventListener('change', async () => {
      try { await api('/api/settings', { method: 'POST', body: { musicAutoUpdate: mauEl.checked } }); toast(mauEl.checked ? '音乐源自动更新已开启' : '音乐源自动更新已关闭'); }
      catch (err) { toast('保存失败：' + err.message); }
    });
    const sloganTa = $('#setSlogans');
    if (sloganTa) sloganTa.addEventListener('input', () => { sloganTa.dataset.dirty = '1'; });
    const slogSave = $('#sloganSaveBtn');
    if (slogSave) slogSave.addEventListener('click', async () => {
      const lines = ($('#setSlogans').value || '').split(/\r?\n/).map(x => x.trim()).filter(Boolean).slice(0, 30);
      if (!lines.length) { toast('至少填写一条标语'); return; }
      try {
        await api('/api/settings', { method: 'POST', body: { slogans: lines } });
        delete $('#setSlogans').dataset.dirty;
        applySlogans(lines);
        toast('标语已保存，首页随机轮播生效');
      } catch (err) { toast('保存失败：' + err.message); }
    });
    const slogReset = $('#sloganResetBtn');
    if (slogReset) slogReset.addEventListener('click', async () => {
      try {
        await api('/api/settings', { method: 'POST', body: { slogans: DEFAULT_SLOGANS } });
        const ta = $('#setSlogans'); ta.value = DEFAULT_SLOGANS.join('\n'); delete ta.dataset.dirty;
        applySlogans(DEFAULT_SLOGANS);
        toast('已恢复默认标语');
      } catch (err) { toast('恢复失败：' + err.message); }
    });

    // ESC 关闭
    document.addEventListener('keydown', e => {
      // 可配置快捷键：空格播放/暂停、←/→ 切歌、↑/↓ 音量、F1 聚焦搜索
      if (state.prefs.hotkeysOn !== false && !e.ctrlKey && !e.metaKey && !e.altKey) {
        const tag = (e.target && e.target.tagName || '').toLowerCase();
        const typing = tag === 'input' || tag === 'textarea' || (e.target && e.target.isContentEditable);
        if (!typing) {
          const inMusic = state.mode === 'music';
          if (e.key === ' ' && (inMusic || $('#playerModal').classList.contains('open'))) {
            e.preventDefault();
            if (inMusic) toggleMusicPlay(); else $('#biliPlay')?.click();
            return;
          }
          if (e.key === 'F1') { e.preventDefault(); $('#searchInput')?.focus(); return; }
          if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
            if (inMusic) { e.preventDefault(); (e.key === 'ArrowLeft' ? playAdjacent(-1) : playAdjacent(1)); return; }
          }
          if (e.key === 'ArrowUp' || e.key === 'ArrowDown') {
            const vol = $('#biliVol') || $('#discVol');
            if (vol && (inMusic || $('#playerModal').classList.contains('open'))) {
              e.preventDefault(); vol.value = String(Math.max(0, Math.min(1, Number(vol.value) + (e.key === 'ArrowUp' ? 0.05 : -0.05))));
              vol.dispatchEvent(new Event('input')); return;
            }
          }
        }
      }
      if (e.key !== 'Escape') return;
      if ($('#discRateMenu') && !$('#discRateMenu').hidden) { $('#discRateMenu').hidden = true; return; }
      if ($('#discModal').classList.contains('open')) { closeModal('discModal'); }
      else if ($('#playerModal').classList.contains('open')) closePlayer();
      else if ($('#lyricModal').classList.contains('open')) closeModal('lyricModal');
      else if ($('#musicSourceModal').classList.contains('open')) closeModal('musicSourceModal');
      else if ($('#settingsModal').classList.contains('open')) closeModal('settingsModal');
      else if ($('#detailDrawer').classList.contains('open')) closeDrawer('detailDrawer');
      else if ($('#downloadDrawer').classList.contains('open')) closeDrawer('downloadDrawer');
    });
    // 打开抽屉时锁定背景滚动
    const observer = new MutationObserver(() => {
      if ($('.drawer.open') || $('.modal.open')) document.body.style.overflow = 'hidden';
      else document.body.style.overflow = '';
    });
    $$('.drawer, .modal').forEach(el => observer.observe(el, { attributes: true, attributeFilter: ['class'] }));
  }

  /* ---------------- 榜单 ---------------- */
  const RANK_FALLBACK_SOURCES = {
    douban: { name: '豆瓣', types: { movie: '电影', tv: '剧集', variety: '综艺', anime: '动漫' } },
    tencent: { name: '腾讯视频', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
    iqiyi: { name: '爱奇艺', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
    youku: { name: '优酷', types: { movie: '电影', tv: '电视剧', variety: '综艺', anime: '动漫' } },
    maoyan: { name: '院线上映', types: { movie: '正在热映' } }
  };
  async function loadRankSources() {
    const gen = navSeq;
    try {
      const d = await navApi('/api/rank/sources');
      if (d && d.sources && Object.keys(d.sources).length) state.rank.sources = d.sources;
    } catch (e) { if (isNavStale(e) || gen !== navSeq) return; }
    if (!state.rank.sources || !Object.keys(state.rank.sources).length) state.rank.sources = RANK_FALLBACK_SOURCES;
    renderRankTabs();
  }
  function renderRankTabs() {
    const r = state.rank;
    const sources = r.sources && Object.keys(r.sources).length ? r.sources : RANK_FALLBACK_SOURCES;
    if (!sources[r.source]) r.source = Object.keys(sources)[0];
    const srcEl = $('#rankSources');
    if (srcEl) srcEl.innerHTML = Object.entries(sources).map(([k, v]) => `<button type="button" class="platform-btn ${k === r.source ? 'active' : ''}" data-rsource="${esc(k)}" role="tab">${esc(v.name)}</button>`).join('');
    const meta = sources[r.source] || {};
    const types = meta.types || { movie: '电影', tv: '剧集' };
    if (!types[r.type]) r.type = Object.keys(types)[0];
    const typeEl = $('#rankTypes');
    if (typeEl) typeEl.innerHTML = Object.entries(types).map(([k, v]) => `<button type="button" class="platform-btn ${k === r.type ? 'active' : ''}" data-rtype="${esc(k)}" role="tab">${esc(v)}</button>`).join('');
  }
  async function loadRank(force) {
    const r = state.rank;
    if (r.loading) return;
    const gen = navSeq;
    r.loading = true;
    const grid = $('#rankGrid');
    if (grid) grid.innerHTML = `<div class="rank-loading"><div class="spinner"></div><span>正在获取${esc((r.sources && r.sources[r.source] && r.sources[r.source].name) || '榜单')}…</span></div>`;
    try {
      const d = await navApi(`/api/rank?source=${enc(r.source)}&type=${enc(r.type)}&limit=30${force ? '&_=' + Date.now() : ''}`);
      r.list = d.list || [];
      r.updatedAt = d.updatedAt || Date.now();
      renderRank();
    } catch (e) {
      if (isNavStale(e) || gen !== navSeq) return;
      r.list = [];
      if (grid) grid.innerHTML = `<div class="rank-empty">获取榜单失败：${esc(e.message)}<br>稍后重试或切换其他榜单来源</div>`;
    } finally { if (gen === navSeq) r.loading = false; }
  }
  function renderRank() {
    const r = state.rank;
    const grid = $('#rankGrid');
    if (!grid) return;
    const upd = $('#rankUpdated');
    if (upd && r.updatedAt) {
      const d = new Date(r.updatedAt);
      const p = (n) => String(n).padStart(2, '0');
      upd.textContent = `更新于 ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())} · 每 5 分钟自动刷新`;
    }
    if (!r.list.length) { grid.innerHTML = `<div class="rank-empty">暂无榜单数据</div>`; return; }
    grid.innerHTML = r.list.map((it, i) => {
      const rank = it.rank || (i + 1);
      const noCls = rank === 1 ? 'top1' : rank === 2 ? 'top2' : rank === 3 ? 'top3' : '';
      const badge = it.score ? `<span class="rank-badge score">${esc(String(it.score))}</span>` : '';
      return `
      <div class="rank-card" data-rank-title="${escAttr(it.title || '')}" data-rank-idx="${i}" style="animation-delay:${Math.min(i, 14) * 18}ms">
        <div class="rank-poster">
          ${it.poster ? `<img src="${esc(proxyImg(it.poster))}" alt="" loading="lazy" referrerpolicy="no-referrer" onerror="this.style.display='none'">` : ''}
          <span class="rank-no ${noCls}">${rank}</span>
          ${badge}
        </div>
        <div class="rank-meta">
          <div class="rank-name" title="${escAttr(it.title || '')}">${esc(it.title || '')}</div>
          <div class="rank-desc">${esc(it.desc || it.year || '')}</div>
          ${it.popularity ? `<div class="rank-pop">${esc(String(it.popularity))}</div>` : ''}
        </div>
      </div>`;
    }).join('');
  }

  /* ---------------- 运行日志 ---------------- */
  async function loadLogs() {
    const el = $('#logList');
    if (!el) return;
    el.innerHTML = `<div class="mk-empty">正在读取日志…</div>`;
    try {
      const d = await api('/api/logs?limit=200');
      const pathEl = $('#logPath');
      if (pathEl && d.file) pathEl.textContent = '日志文件：' + d.file;
      const logs = d.logs || [];
      if (!logs.length) { el.innerHTML = `<div class="mk-empty">暂无日志</div>`; return; }
      el.innerHTML = logs.map(l => `
        <div class="log-item">
          <span class="log-time">${esc(l.time || '')}</span>
          <span class="log-level ${esc(l.level || 'INFO')}">${esc(l.level || 'INFO')}</span>
          <span class="log-tag">${esc(l.tag || '')}</span>
          <span class="log-msg">${esc(l.msg || '')}</span>
        </div>`).join('');
    } catch (e) {
      el.innerHTML = `<div class="mk-empty">读取日志失败：${esc(e.message)}</div>`;
    }
  }

  // 播放条：没在放歌一律隐藏；音乐/下载库用底部横贯条，其他栏目用左下角 miniDock
  function updatePlayerFloat() {
    const p = $('#musicPlayer'); if (!p) return;
    const bottomBarModes = ['music', 'library'];
    const useBottomBar = bottomBarModes.includes(state.mode);
    const hasAudio = !!(state.music && state.music.playingTrack) || !!state._libAudioOn;
    p.classList.toggle('floating', !useBottomBar);
    p.hidden = !(useBottomBar && hasAudio);
    const dock = $('#miniDock');
    if (dock) {
      const showDock = !useBottomBar && hasAudio;
      dock.hidden = !showDock;
      document.body.classList.toggle('md-active', showDock);
    }
    document.body.classList.toggle('mp-visible', !p.hidden);
  }
  function setMode(mode) {
    const allowed = ['video', 'music', 'discover', 'rank', 'live', 'fav', 'history', 'library'];
    if (!allowed.includes(mode)) mode = 'video';
    // 切换栏位：立刻打断上一栏所有进行中的搜索/加载，过期回调一律丢弃
    const hadVideoSearch = !!searchCtrl && state.mode === 'video';
    abortNavTasks();
    if (hadVideoSearch) {
      searchCtrl = null;
      searchSeq++;
      clearTimeout(searchSlowTimer);
      if (state.wd) state.pendingVideoWd = state.wd;
    }
    state.mode = mode;
    localStorage.setItem('vh-mode', mode);
    $$('.mode-btn').forEach(b => b.classList.toggle('active', b.dataset.mode === mode));
    const show = (id, on) => { const el = $('#' + id); if (el) el.hidden = !on; };
    show('musicPage', mode === 'music');
    // 播放条显隐统一由 updatePlayerFloat 决定：没放歌不显示，杜绝空播放栏占位
    updatePlayerFloat();
    show('rankPage', mode === 'rank');
    show('discoverPage', mode === 'discover');
    show('livePage', mode === 'live');
    show('favPage', mode === 'fav');
    show('historyPage', mode === 'history');
    show('libraryPage', mode === 'library');
    const isVideoHome = mode === 'video';
    if (!isVideoHome) { ['hero', 'results', 'empty'].forEach(id => show(id, false)); }
    if (mode === 'video') {
      $('#searchInput').placeholder = '搜索电影、剧集、动漫、综艺…';
      $('#searchInput').value = state.wd || '';
      if (state.wd) {
        $('#hero').hidden = true;
        $('#results').hidden = !state.items.length;
        $('#empty').hidden = !!state.items.length;
        if (!state.items.length) { $('#emptyTitle').textContent = `没有找到「${state.wd}」`; $('#emptyDesc').textContent = '换个关键词试试，或者切换片源。'; }
      } else { $('#hero').hidden = false; $('#results').hidden = true; $('#empty').hidden = true; }
      // 之前因切页中断的影视搜索：回到影视页自动重搜，不要求先生再点一次
      if (state.pendingVideoWd) { const pending = state.pendingVideoWd; state.pendingVideoWd = ''; doSearch(pending); }
    } else if (mode === 'music') {
      $('#searchInput').placeholder = '搜索歌曲、歌手、专辑…';
      $('#searchInput').value = state.music.wd || '';
      renderMusicTags();
      loadMusicScripts();
      lxSetView(state.music.view === 'playlists' ? 'playlists' : 'search');
      if (state.music.items.length) renderMusicList();
    } else if (mode === 'discover') {
      $('#searchInput').placeholder = '搜索电影、剧集、动漫、综艺…';
      $('#searchInput').value = '';
      openDiscover();
    } else if (mode === 'rank') {
      $('#searchInput').placeholder = '搜索电影、剧集、动漫、综艺…';
      $('#searchInput').value = '';
      renderRankTabs();
      if (!state.rank.list.length) loadRank(); else renderRank();
    } else if (mode === 'live') {
      $('#searchInput').value = '';
      loadLiveTab(state.live.tab || 'cctv');
    } else if (mode === 'fav') {
      $('#searchInput').value = '';
      loadFavorites().then(renderFavPage);
    } else if (mode === 'history') {
      $('#searchInput').value = '';
      loadHistory().then(renderHistoryPage);
    } else if (mode === 'library') {
      $('#searchInput').value = '';
      loadLibrary().then(renderLibraryPage);
    }
    if (mode !== 'live' && state.live.current) stopLive();
    renderSourceChips();
    updateClearBtn();
    window.scrollTo({ top: 0 });
    // 顶部主导航胶囊：active 已在上面同步更新，这里立即同步重定位（rAF/延时兜底布局变化）
    if (window.__refreshGliders) { window.__refreshGliders(); requestAnimationFrame(window.__refreshGliders); setTimeout(window.__refreshGliders, 150); }
  }

  function updateClearBtn() {
    $('#clearBtn').hidden = !$('#searchInput').value;
  }

  function backHome() {
    if (state.mode === 'rank') { setMode('video'); backHome(); return; }
    if (state.mode === 'music') {
      state.music.wd = '';
      $('#searchInput').value = '';
      updateClearBtn();
      $('#musicList').hidden = true;
      $('#musicHint').hidden = false;
      window.scrollTo({ top: 0, behavior: 'smooth' });
      return;
    }
    state.wd = '';
    $('#searchInput').value = '';
    updateClearBtn();
    $('#results').hidden = true;
    $('#empty').hidden = true;
    $('#hero').hidden = false;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }


  /* ============================================================
     v1.4 新功能：收藏夹 / 观看历史 / 下载专栏 / 发现筛选 / AI找片 / 直播电台 / 歌单 / 超分辨率
     ============================================================ */

  /* ---------------- 收藏夹 ---------------- */
  async function loadFavorites() {
    try { const r = await navApi('/api/favorites'); state.favorites = r.items || []; }
    catch (e) { if (isNavStale(e)) return state.favorites; state.favorites = []; }
    return state.favorites;
  }
  function videoFavKey(item) { return String(item.sourceId || (item.sources && item.sources[0] && item.sources[0].sourceId) || '') + ':' + String(item.vodId || item.id || ''); }
  function isFavorite(item) {
    if (!item) return false;
    const k = videoFavKey(item);
    return (state.favorites || []).some(f => f.key === k);
  }
  function itemFromFav(f) {
    return { id: f.vodId, vodId: f.vodId, name: f.name, pic: f.pic, year: f.year, type: f.type, area: f.area, remarks: f.remarks, score: f.score, sourceId: f.sourceId, sourceName: f.sourceName, sources: f.sources || [{ sourceId: f.sourceId, sourceName: f.sourceName, vodId: f.vodId }] };
  }
  async function toggleFavorite(item) {
    if (!item) return;
    const sourceId = item.sourceId || (item.sources && item.sources[0] && item.sources[0].sourceId) || '';
    const vodId = item.vodId || item.id || '';
    if (!sourceId || !vodId) { toast('该条目暂不支持收藏'); return; }
    const on = isFavorite({ sourceId, vodId });
    try {
      const r = await api('/api/favorites', { method: 'POST', body: { remove: on, item: { ...item, sourceId, vodId } } });
      state.favorites = r.items || [];
      toast(on ? '已取消收藏' : '已加入收藏夹');
      if (state.mode === 'fav') renderFavPage();
      if (state.mode === 'video' && state.items.length) renderResults();
      if (state.detail && state.detail.data && $('#detailDrawer').classList.contains('open')) renderDetail();
    } catch (e) { toast('收藏失败：' + e.message); }
  }
  function renderFavPage() {
    const grid = $('#favGrid'), empty = $('#favEmpty');
    const list = state.favorites || [];
    if (!empty || !grid) return;
    if (!list.length) { grid.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    grid.innerHTML = list.map((f, i) => posterCard(itemFromFav(f), i).replace('data-idx="' + i + '"', 'data-didx="' + i + '"')).join('');
    grid._source = list;
  }

  /* ---------------- 观看历史 ---------------- */
  async function loadHistory() {
    try { const r = await navApi('/api/history'); state.history = r.items || []; }
    catch (e) { if (isNavStale(e)) return state.history; state.history = []; }
    return state.history;
  }
  async function recordWatch(item, detail, epIdx, epName, progress, duration) {
    if (!item) return;
    const sourceId = item.sourceId || (detail && detail.sourceId) || (item.sources && item.sources[0] && item.sources[0].sourceId) || '';
    const vodId = item.vodId || item.id || (detail && detail.vodId) || '';
    if (!sourceId || !vodId) return;
    try {
      const r = await api('/api/history', { method: 'POST', body: { item: { name: item.name || (detail && detail.name) || '', pic: item.pic || (detail && detail.pic) || '', year: item.year || (detail && detail.year) || '', type: item.type || (detail && detail.type) || '', remarks: item.remarks || (detail && detail.remarks) || '', sourceId, sourceName: item.sourceName || (detail && detail.sourceName) || '', vodId, sources: item.sources || [{ sourceId, sourceName: item.sourceName || (detail && detail.sourceName) || '', vodId }] }, episode: epName || '', epIdx: epIdx || 0, progress: progress || 0, duration: duration || 0 } });
      state.history = r.items || [];
    } catch {}
  }
  function fmtTime(sec) { sec = Math.max(0, Math.floor(Number(sec) || 0)); return Math.floor(sec / 60) + ':' + String(sec % 60).padStart(2, '0'); }
  function renderHistoryPage() {
    const wrap = $('#historyList'), empty = $('#historyEmpty');
    const list = state.history || [];
    if (!wrap || !empty) return;
    if (!list.length) { wrap.innerHTML = ''; empty.hidden = false; return; }
    empty.hidden = true;
    wrap.innerHTML = list.map((h, i) => `
      <div class="history-item" data-hidx="${i}">
        <div class="history-thumb">${h.pic ? `<img src="${escAttr(h.pic)}" onerror="this.style.display='none'" alt="">` : esc((h.name || '?').charAt(0))}</div>
        <div class="history-main">
          <div class="history-name">${esc(h.name)}</div>
          <div class="history-sub">${esc(h.sourceName || '')}${h.episode ? ' · ' + esc(h.episode) : ''}${h.progress ? ' · 看到 ' + fmtTime(h.progress) : ''}${h.duration ? ' / ' + fmtTime(h.duration) : ''} · ${new Date(h.at).toLocaleString()}</div>
        </div>
        <div class="history-ops">
          <button type="button" class="mini-btn primary" data-hplay="${i}">继续播放</button>
          <button type="button" class="mini-btn ghost" data-hdel="${i}">删除</button>
        </div>
      </div>`).join('');
  }
  async function resumeHistory(idx) {
    const h = (state.history || [])[idx]; if (!h) return;
    state.pendingResume = { sourceId: h.sourceId, vodId: h.vodId, epIdx: h.epIdx || 0, progress: h.progress || 0 };
    setMode('video');
    openDetail(itemFromFav(h));
  }

  /* ---------------- 下载专栏（软件内直接播放已下载文件） ---------------- */
  async function loadLibrary() {
    try {
      const r = await navApi('/api/library/files');
      state.library.dir = r.dir || '';
      state.library.files = r.files || [];
    } catch (e) { if (isNavStale(e)) return state.library.files; toast('读取下载目录失败：' + e.message); state.library.files = []; }
    return state.library.files;
  }
  function fmtSize(n) { n = Number(n) || 0; if (n < 1024) return n + ' B'; if (n < 1048576) return (n / 1024).toFixed(1) + ' KB'; if (n < 1073741824) return (n / 1048576).toFixed(1) + ' MB'; return (n / 1073741824).toFixed(2) + ' GB'; }
  function renderLibraryPage() {
    const list = $('#libraryList'), empty = $('#libraryEmpty'), bar = $('#libraryPathBar');
    if (!list || !empty) return;
    if (bar) {
      const shareRow = `<div class="dl-share-row"><span class="dl-path-label">${state.env === 'windows' ? '复制到指定目录' : '同步到飞牛共享目录'}</span><input type="text" class="set-input dl-share-input" id="dlShareDir" placeholder="${state.env === 'windows' ? 'D:\\幕星下载' : '/vol1/1000/幕星MX下载'}" value="${escAttr(state.shareDir || '')}"><button type="button" class="mini-btn primary" id="dlCopyShare">复制过去</button></div><div class="dl-share-hint">${state.env === 'windows' ? '批量复制下载文件到任意目录（含歌词封面）。' : 'NAS 内部目录文件管理看不到；填共享路径后点「复制过去」，文件管理立即可见（含歌词封面）。'}</div>`;
      bar.innerHTML = `<div class="dl-path-row"><span class="dl-path-label">下载文件保存在</span><code class="dl-path-text" title="${escAttr(state.library.dir || '')}">${esc(state.library.dir || '')}</code></div><div class="dl-path-btns"><button type="button" class="mini-btn primary" id="dlOpenDir">打开文件夹</button><button type="button" class="mini-btn ghost" id="dlCopyDir">复制路径</button></div>${shareRow}`;
    }
    const tab = state.library.tab || 'video';
    $$('#libraryTabs .platform-btn').forEach(b => b.classList.toggle('active', b.dataset.libtab === tab));
    const files = (state.library.files || []).filter(f => f.type === tab);
    if (!files.length) { list.innerHTML = ''; empty.hidden = false; empty.textContent = tab === 'audio' ? '还没有下载的音乐。在音乐列表点「下载」，完成后会出现在这里。' : '还没有下载的视频。在剧集右侧点下载图标，完成后会出现在这里。'; return; }
    empty.hidden = true;
    list.innerHTML = files.map((f, i) => `
      <div class="lib-item" data-lib="${i}">
        <div class="lib-ico">${f.type === 'audio' ? '♫' : '▶'}</div>
        <div class="lib-main">
          <div class="lib-name" title="${escAttr(f.name)}">${esc(f.title || f.name)}</div>
          <div class="lib-sub">${esc(f.name)} · ${fmtSize(f.size)} · ${new Date(f.mtime).toLocaleString()}</div>
        </div>
        <div class="lib-ops">
          <button type="button" class="mini-btn primary" data-libplay="${i}">${f.type === 'audio' ? '播放' : '播放'}</button>
        </div>
      </div>`).join('');
    list._files = files;
  }
  function playLibraryFile(f) {
    if (!f) return;
    const url = '/api/library/stream?file=' + enc(f.file);
    if (f.type === 'audio') {
      const audio = $('#musicAudio');
      const m = state.music;
      // 构造本地 track：走与普通音乐一致的播放链路，mini-dock / 唱片页 / 歌词全部可用
      const track = {
        name: f.title || f.name,
        singer: f.singer || '本地音乐',
        album: f.album || '下载专栏',
        pic: f.cover ? '/api/library/stream?file=' + enc(f.cover) : '',
        source: f.source || 'kw',
        songmid: f.songmid || '',
        _local: true, _localFile: f.file
      };
      m.playingTrack = track; m.playingUrl = url; m.playingIdx = -1;
      state._libAudioOn = false;   // 关键：不再强制 floating 横条，统一走 mini-dock
      $('#mpName').textContent = track.name;
      $('#mpSub').textContent = `${track.singer}${track.album ? ' · ' + track.album : ''}`;
      $('#mpQuality').textContent = 'LOCAL';
      syncMiniDock(track);
      updatePlayerFloat();
      const cov = $('#mpCover');
      if (cov) cov.innerHTML = track.pic ? `<img src="${esc(track.pic)}" alt="">` : '<svg viewBox="0 0 24 24" width="22" height="22"><path d="M9 18V6l10-2v12" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round" stroke-linejoin="round"/><circle cx="7" cy="18" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/><circle cx="17" cy="16" r="2.4" fill="none" stroke="currentColor" stroke-width="1.8"/></svg>';
      updateDiscInfo(track);
      audio.src = url; audio.dataset.retry = '0';
      audio.play().catch(() => {});
      fadeInAudio(audio);
      // 本地歌词：优先读同名 .lrc
      if (f.lrc) {
        api('/api/library/lrc?file=' + enc(f.lrc)).then(r => {
          if ((r.lines || []).length) renderLyricLines(r.lines);
          else { mpLyricText('♪ 这首本地音乐没有歌词', ''); }
        }).catch(() => mpLyricText('♪ 本地歌词读取失败', ''));
      } else {
        mpLyricText('♪ 这首本地音乐没有歌词文件', '');
      }
      toast('正在播放本地音乐：' + track.name);
      return;
    }
    state.playing = { url, resolved: url, title: f.title || f.name, sourceId: '', ref: '', epName: '' };
    $('#playerTitle').textContent = state.playing.title;
    $('#playerLoading').textContent = '正在读取本地文件…';
    $('#playerLoading').classList.remove('hide');
    openModal('playerModal');
    cleanupPlayer();
    updatePlayerUI();
    playMedia(url, '');
  }

  /* ---------------- 发现：分类筛选 + AI 智能找片 ---------------- */
  async function loadDiscoverMeta() {
    if (state.discover.meta) return state.discover.meta;
    const r = await navApi('/api/discover/meta');
    state.discover.meta = r;
    return r;
  }
  function renderFilterRows() {
    const meta = state.discover.meta; if (!meta) return;
    const fl = state.discover.filters;
    const rows = [
      ['sort', '排序', meta.sorts.map(x => ({ v: x.key, l: x.label }))],
      ['kind', '频道', [{ v: '全部', l: '全部' }].concat((meta.kinds || []).map(x => ({ v: x.key, l: x.label })))],
      ['genre', '类型', (meta.genres || ['全部']).map(g => ({ v: g, l: g }))],
      ['area', '地区', (meta.areas || ['全部']).map(a => ({ v: a, l: a }))],
      ['year', '年份', (meta.years || ['全部']).map(y => ({ v: y, l: y }))]
    ];
    $$('#filterBox .filter-row').forEach(rowEl => {
      const key = rowEl.dataset.filter;
      const def = rows.find(r => r[0] === key); if (!def) return;
      rowEl.innerHTML = `<span class="f-label">${def[1]}</span><div class="f-opts">${def[2].map(o => `<button type="button" class="f-opt ${String(fl[key]) === String(o.v) ? 'active' : ''}" data-fkey="${key}" data-fval="${escAttr(o.v)}">${esc(o.l)}</button>`).join('')}</div>`;
    });
  }
  async function openDiscover(resetAi) {
    try { await loadDiscoverMeta(); } catch (e) { if (isNavStale(e)) return; toast('筛选条件加载失败：' + e.message); return; }
    if (state.discover.aiMode && !resetAi) { /* keep ai results */ }
    else { state.discover.aiMode = false; renderFilterRows(); await loadDiscover(true); }
  }
  async function loadDiscover(reset) {
    const d = state.discover;
    if (d.loading) return;
    const gen = navSeq;
    d.loading = true;
    if (reset) { d.page = 1; d.items = []; }
    const info = $('#discoverInfo'); if (info) info.textContent = '正在加载片库…';
    const grid = $('#discoverGrid'); if (grid && reset) grid.innerHTML = Array.from({ length: 12 }).map(() => `<div class="card sk-card"><div class="poster"></div><div class="sk-line"></div><div class="sk-line short"></div></div>`).join('');
    const fl = d.filters;
    const q = new URLSearchParams({ sort: fl.sort || 'trending', page: String(d.page || 1) });
    if (fl.kind && fl.kind !== '全部') q.set('kind', fl.kind);
    if (fl.genre && fl.genre !== '全部') q.set('genre', fl.genre);
    if (fl.area && fl.area !== '全部') q.set('area', fl.area);
    if (fl.year && fl.year !== '全部') q.set('year', fl.year);
    try {
      const r = await navApi('/api/discover?' + q.toString());
      d.items = reset ? (r.items || []) : d.items.concat(r.items || []);
      d.hasMore = !!r.hasMore;
      d.aiMode = false;
      renderDiscover();
      if (info) info.textContent = `共找到 ${d.items.length} 部${d.hasMore ? '（还有更多）' : ''} · 筛选生效`;
    } catch (e) {
      if (isNavStale(e) || gen !== navSeq) return;
      d.items = []; renderDiscover();
      if (info) { info.innerHTML = ''; }
      const grid2 = $('#discoverGrid');
      if (grid2) {
        const msg = String(e.message || '未知错误').replace(/^分类数据加载失败[：:]\s*/, '');
        grid2.innerHTML = `<div class="lx-empty" style="grid-column:1/-1">分类数据加载失败：${esc(msg)}<br><span style="opacity:.7">可切换片源或稍后重试</span></div>`;
      }
    } finally { if (gen === navSeq) d.loading = false; }
  }
  function renderDiscover() {
    const d = state.discover;
    const grid = $('#discoverGrid'), more = $('#discoverMoreBtn');
    if (!grid) return;
    if (!d.items.length) { grid.innerHTML = `<div class="lx-empty" style="grid-column:1/-1">没有符合筛选条件的影片，换个条件试试。</div>`; if (more) more.hidden = true; return; }
    // 复用海报卡片样式
    grid.innerHTML = d.items.map((it, i) => posterCard(it, i).replace('data-idx="' + i + '"', 'data-didx="' + i + '"')).join('');
    if (more) more.hidden = !d.hasMore;
  }
  async function runAiSearch(prompt) {
    prompt = String(prompt || '').trim();
    if (!prompt) { toast('先说说你想看什么'); return; }
    const gen = navSeq;
    const d = state.discover;
    const btn = $('#aiSearchBtn'), ans = $('#aiAnswer'), info = $('#discoverInfo'), grid = $('#discoverGrid'), more = $('#discoverMoreBtn');
    if (btn) { btn.disabled = true; btn.textContent = '思考中…'; }
    if (ans) { ans.hidden = false; ans.textContent = 'AI 正在为你找片，请稍候（约 5~20 秒）…'; }
    if (grid) grid.innerHTML = Array.from({ length: 8 }).map(() => `<div class="card sk-card"><div class="poster"></div><div class="sk-line"></div><div class="sk-line short"></div></div>`).join('');
    if (more) more.hidden = true;
    try {
      const r = await navApi('/api/ai/search', { method: 'POST', body: { q: prompt } });
      d.items = r.items || [];
      d.aiMode = true; d.hasMore = false;
      if (ans) { ans.hidden = false; ans.textContent = r.answer || (d.items.length ? '根据你的描述，为你找到以下影片：' : '暂时没有找到合适的影片，换个说法试试。'); }
      renderDiscover();
      if (info) info.textContent = d.items.length ? `AI 智能找片 · 为你推荐 ${d.items.length} 部` : 'AI 智能找片 · 没有匹配到结果';
    } catch (e) {
      if (isNavStale(e) || gen !== navSeq) return;
      if (ans) { ans.hidden = false; ans.textContent = 'AI 找片失败：' + e.message; }
      if (grid) grid.innerHTML = '';
      if (info) info.textContent = 'AI 找片失败';
    } finally { if (gen === navSeq && btn) { btn.disabled = false; btn.textContent = 'AI 找片'; } }
  }

  /* ---------------- 直播 & 电台 ---------------- */
  function livePlayHint() {
    toast('浏览器拦住了自动播放，点一下播放器上的播放键即可；若一直没声音，说明这条线路暂时不可用，换一个频道试试', 4200);
  }
  function stopLive() {
    const v = $('#liveVideo'), a = $('#liveAudio'), box = $('#livePlayerBox');
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
    try { a.pause(); a.removeAttribute('src'); a.load(); } catch {}
    if (state.liveHls) { try { state.liveHls.destroy(); } catch {} state.liveHls = null; }
    if (box) box.hidden = true;
    state.live.current = null;
  }
  async function loadLiveTab(tab) {
    const gen = navSeq;
    state.live.tab = tab;
    $$('#liveTabs .platform-btn').forEach(b => b.classList.toggle('active', b.dataset.livetab === tab));
    const wrap = $('#radioSearchWrap'); if (wrap) wrap.hidden = tab !== 'radio';
    const grid = $('#liveGrid'); if (!grid) return;
    grid.innerHTML = '<div class="lx-empty" style="grid-column:1/-1">正在加载…</div>';
    try {
      if (tab === 'cctv') {
        if (!state.live.channels.length) { const r = await navApi('/api/live/cctv'); state.live.channels = r.channels || []; }
        renderLiveGrid();
      } else {
        if (!state.live.stations.length) { const r = await navApi('/api/live/radio'); state.live.stations = r.stations || []; }
        renderLiveGrid();
      }
    } catch (e) {
      if (isNavStale(e) || gen !== navSeq) return;
      grid.innerHTML = `<div class="lx-empty" style="grid-column:1/-1">加载失败：${esc(e.message)}</div>`;
    }
  }
  function renderLiveGrid() {
    const grid = $('#liveGrid'); if (!grid) return;
    const tab = state.live.tab;
    const list = tab === 'cctv' ? state.live.channels : state.live.stations;
    if (!list.length) { grid.innerHTML = `<div class="lx-empty" style="grid-column:1/-1">暂无内容</div>`; return; }
    grid.innerHTML = list.map((c, i) => {
      const active = state.live.current && state.live.current.url === c.url;
      const sub = tab === 'cctv' ? (c.group || '央视直播') : [c.tags, c.bitrate ? c.bitrate + 'kbps' : ''].filter(Boolean).join(' · ');
      return `<button type="button" class="live-card ${active ? 'active' : ''}" data-live="${i}">
        <span class="live-logo">${c.logo ? `<img src="${escAttr(c.logo)}" onerror="this.remove()" alt="">` : ''}<span>${tab === 'cctv' ? 'CCTV' : 'FM'}</span></span>
        <span style="min-width:0;display:flex;flex-direction:column;gap:2px;text-align:left"><span class="live-name">${esc(c.name)}</span><span class="live-tag">${esc(sub || '')}</span></span>
      </button>`;
    }).join('');
  }
  function playLive(idx) {
    const tab = state.live.tab;
    const list = tab === 'cctv' ? state.live.channels : state.live.stations;
    const c = list[idx]; if (!c) return;
    state.live.current = c;
    renderLiveGrid();
    const box = $('#livePlayerBox'), v = $('#liveVideo'), a = $('#liveAudio'), nm = $('#liveNowName');
    if (state.liveHls) { try { state.liveHls.destroy(); } catch {} state.liveHls = null; }
    try { v.pause(); v.removeAttribute('src'); v.load(); } catch {}
    try { a.pause(); a.removeAttribute('src'); a.load(); } catch {}
    box.hidden = false; if (nm) nm.textContent = '正在播放：' + c.name;
    const proxy = '/api/proxy/hls?url=' + enc(c.url);
    if (tab === 'cctv' || /\.m3u8(\?|#|$)/i.test(c.url)) {
      if (/\.m3u8(\?|#|$)/i.test(c.url) && window.Hls && Hls.isSupported()) {
        if (tab === 'cctv') { v.hidden = false; a.hidden = true; state.liveHls = new Hls({ maxBufferLength: 12 }); state.liveHls.loadSource(proxy); state.liveHls.attachMedia(v); v.play().catch(() => livePlayHint()); }
        else { a.hidden = false; v.hidden = true; state.liveHls = new Hls({ maxBufferLength: 12 }); state.liveHls.loadSource(proxy); state.liveHls.attachMedia(a); a.play().catch(() => livePlayHint()); }
      } else {
        if (tab === 'cctv') { v.hidden = false; a.hidden = true; v.src = proxy; v.play().catch(() => livePlayHint()); }
        else { a.hidden = false; v.hidden = true; a.src = proxy; a.play().catch(() => livePlayHint()); }
      }
    } else {
      a.hidden = false; v.hidden = true; a.src = '/api/proxy/stream?url=' + enc(c.url); a.play().catch(() => livePlayHint());
    }
    box.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
  }

  /* ---------------- 我的歌单（服务端持久化：新建/改名/加歌/移除/删除） ---------------- */
  async function loadPlaylists() {
    try { const r = await api('/api/music/playlists'); state.music.playlists = r.playlists || []; } catch { state.music.playlists = []; }
    return state.music.playlists;
  }
  function renderPlaylists() {
    const side = $('#plList'), tracks = $('#plTracks'), empty = $('#plEmpty'), nm = $('#plCurrentName');
    const pls = state.music.playlists || [];
    if (!side) return;
    if (!state.music.playlistId && pls.length) state.music.playlistId = pls[0].id;
    side.innerHTML = pls.map(p => `<button type="button" class="pl-item ${p.id === state.music.playlistId ? 'active' : ''}" data-plpick="${esc(p.id)}"><span>${esc(p.name)}</span><small>${p.tracks ? p.tracks.length : 0} 首</small></button>`).join('') || `<div class="lx-empty" style="padding:14px">还没有歌单<br>点右上角「＋ 新建歌单」</div>`;
    const cur = pls.find(p => p.id === state.music.playlistId);
    if (nm) nm.textContent = cur ? cur.name : '我的歌单';
    state.music.plTracks = cur ? (cur.tracks || []) : [];
    if (!tracks) return;
    if (!cur) { tracks.innerHTML = ''; if (empty) { empty.hidden = false; empty.textContent = '先创建一个歌单，再到搜索页把喜欢的歌加进来。'; } return; }
    if (!cur.tracks || !cur.tracks.length) { tracks.innerHTML = ''; if (empty) { empty.hidden = false; empty.textContent = '这个歌单还没有歌曲。在搜索页点歌曲右侧「＋」就能加入歌单。'; } return; }
    if (empty) empty.hidden = true;
    state.music.viewList = cur.tracks;
    tracks.innerHTML = cur.tracks.map((t, i) => trackRowHtml(t, i, -1,
      `<button type="button" class="track-plmove" data-plmove="${i}" title="更换歌曲位置（当前第${i + 1}位）">${i + 1}·换位</button>` +
      `<button type="button" class="track-plrm" data-plrm="${i}" title="移出歌单">移除</button>`
    )).join('');
  }
  async function createPlaylist(name, addTrack) {
    name = String(name || '').trim();
    if (!name) { toast('请输入歌单名称'); return null; }
    try {
      const r = await api('/api/music/playlists', { method: 'POST', body: { name } });
      state.music.playlists = r.playlists || [];
      const pl = r.playlist;
      if (addTrack && pl) {
        const r2 = await api('/api/music/playlists/' + enc(pl.id) + '/tracks', { method: 'POST', body: { track: addTrack } });
        state.music.playlists = r2.playlists || state.music.playlists;
      }
      state.music.playlistId = pl ? pl.id : state.music.playlistId;
      renderPlaylists();
      toast('已创建歌单：' + name);
      return pl;
    } catch (e) { toast('创建失败：' + e.message); return null; }
  }
  async function renamePlaylist(id, name) {
    name = String(name || '').trim(); if (!id || !name) return;
    try { const r = await api('/api/music/playlists/' + enc(id) + '/rename', { method: 'POST', body: { name } }); state.music.playlists = r.playlists || []; renderPlaylists(); toast('歌单已改名：' + name); }
    catch (e) { toast('改名失败：' + e.message); }
  }
  async function deletePlaylist(id) {
    if (!id) return;
    if (!await mxDialog({ title: '删除歌单', body: '确定删除这个歌单吗？（不会删除已下载的歌曲文件）', danger: true, okText: '删除' })) return;
    try { const r = await api('/api/music/playlists/' + enc(id), { method: 'DELETE' }); state.music.playlists = r.playlists || []; state.music.playlistId = (state.music.playlists[0] || {}).id || ''; renderPlaylists(); toast('歌单已删除'); }
    catch (e) { toast('删除失败：' + e.message); }
  }
  async function addTrackToPlaylist(plId, track) {
    if (!track) return false;
    const key = (track.source || 'kw') + ':' + (track.songmid || '');
    const cur = (state.music.playlists || []).find(p => p.id === plId);
    if (cur && (cur.tracks || []).some(t => ((t.source || 'kw') + ':' + t.songmid) === key)) {
      toast('该歌单已有歌曲 不可重复加入', 3000);
      return false;
    }
    try {
      const r = await api('/api/music/playlists/' + enc(plId) + '/tracks', { method: 'POST', body: { track } });
      state.music.playlists = r.playlists || []; renderPlaylists(); return true;
    } catch (e) {
      if (/不可重复加入|409/.test(String(e && e.message || ''))) toast('该歌单已有歌曲 不可重复加入', 3000);
      else toast('添加失败：' + e.message);
      return false;
    }
  }
  async function removeTrackFromPlaylist(plId, track) {
    try {
      const q = new URLSearchParams({ songmid: track.songmid || '', source: track.source || 'kw' });
      const r = await api('/api/music/playlists/' + enc(plId) + '/tracks?' + q.toString(), { method: 'DELETE' });
      state.music.playlists = r.playlists || []; renderPlaylists(); toast('已移出歌单');
    } catch (e) { toast('移出失败：' + e.message); }
  }
  async function openPlaylistPicker(track) {
    if (!track) return;
    try { await loadPlaylists(); } catch {}
    let modal = $('#playlistPickModal');
    if (!modal) {
      document.body.insertAdjacentHTML('beforeend', `
      <div class="modal" id="playlistPickModal" aria-hidden="true">
        <div class="modal-mask" data-close="plpick"></div>
        <div class="settings-box" style="width:min(430px,100%);height:auto;max-height:80vh">
          <div class="settings-head"><div class="settings-title">加入歌单</div><button class="icon-btn ghost" data-close="plpick" title="关闭"><svg viewBox="0 0 24 24" width="20" height="20"><path d="M6 6l12 12M18 6L6 18" stroke="currentColor" stroke-width="2" stroke-linecap="round"/></svg></button></div>
          <div class="settings-panel active" style="padding:14px 16px 18px">
            <div class="pl-pick-list" id="plPickList"></div>
            <div class="pl-new-row"><input class="set-input" id="plPickNewName" placeholder="新建歌单名称" maxlength="40"><button type="button" class="mini-btn primary" id="plPickNewBtn">新建并加入</button></div>
          </div>
        </div>
      </div>`);
      modal = $('#playlistPickModal');
    }
    state._pickTrack = track;
    const listEl = $('#plPickList');
    const pls = state.music.playlists || [];
    listEl.innerHTML = pls.length ? pls.map(p => `<button type="button" class="pl-pick" data-pladd="${esc(p.id)}"><span>${esc(p.name)}</span><small style="color:var(--muted)">${p.tracks ? p.tracks.length : 0} 首</small></button>`).join('') : '<div class="lx-empty" style="padding:14px">还没有歌单，在下面新建一个</div>';
    openModal('playlistPickModal');
  }

  /* ---------------- 超分辨率（WebGL 实时放大锐化，Kazumi 超分能力移植） ---------------- */
  const sr = { active: false, raf: 0, canvas: null, gl: null, tex: null, prog: null, loc: null, video: null, w: 0, h: 0 };
  const SR_FRAG = `
    precision mediump float;
    varying vec2 vTex;
    uniform sampler2D uTex;
    uniform vec2 uTexel;
    void main() {
      vec3 c = texture2D(uTex, vTex).rgb;
      vec3 n = texture2D(uTex, vTex + vec2(0.0, -uTexel.y)).rgb;
      vec3 s = texture2D(uTex, vTex + vec2(0.0,  uTexel.y)).rgb;
      vec3 w = texture2D(uTex, vTex + vec2(-uTexel.x, 0.0)).rgb;
      vec3 e = texture2D(uTex, vTex + vec2( uTexel.x, 0.0)).rgb;
      vec3 nw = texture2D(uTex, vTex + vec2(-uTexel.x, -uTexel.y)).rgb;
      vec3 ne = texture2D(uTex, vTex + vec2( uTexel.x, -uTexel.y)).rgb;
      vec3 sw = texture2D(uTex, vTex + vec2(-uTexel.x,  uTexel.y)).rgb;
      vec3 se = texture2D(uTex, vTex + vec2( uTexel.x,  uTexel.y)).rgb;
      // 边缘检测 + 自适应锐化（Anime4K 思路的轻量实现）：线条更锐、噪点不放大
      float gx = dot(abs(e - w), vec3(0.3, 0.6, 0.1)) + dot(abs(ne - nw), vec3(0.3, 0.6, 0.1)) * 0.5 + dot(abs(se - sw), vec3(0.3, 0.6, 0.1)) * 0.5;
      float gy = dot(abs(n - s), vec3(0.3, 0.6, 0.1)) + dot(abs(nw - sw), vec3(0.3, 0.6, 0.1)) * 0.5 + dot(abs(ne - se), vec3(0.3, 0.6, 0.1)) * 0.5;
      float edge = clamp((gx + gy) * 2.2, 0.0, 1.0);
      float k = mix(0.55, 1.25, edge);
      vec3 blur = (n + s + w + e) * 0.25;
      vec3 sharp = c + (c - blur) * k * 1.35;
      // 轻微饱和/对比增强，让画面更通透
      float lum = dot(sharp, vec3(0.299, 0.587, 0.114));
      sharp = mix(vec3(lum), sharp, 1.0 + 0.10 * edge);
      sharp = clamp((sharp - 0.5) * 1.03 + 0.5, 0.0, 1.0);
      gl_FragColor = vec4(sharp, 1.0);
    }`;
  const SR_VERT = `attribute vec2 aPos; varying vec2 vTex; void main(){ vTex = vec2(aPos.x * 0.5 + 0.5, 0.5 - aPos.y * 0.5); gl_Position = vec4(aPos, 0.0, 1.0); }`;
  function srStop() {
    sr.active = false;
    if (sr.raf) { cancelAnimationFrame(sr.raf); sr.raf = 0; }
    if (sr.canvas) { sr.canvas.remove(); sr.canvas = null; }
    const v = $('#video'); if (v) v.style.opacity = '';
    const btn = $('#biliSr'); if (btn) btn.classList.remove('off');
  }
  function srStart() {
    if (sr.active) return;
    const video = $('#video');
    const stage = $('#playerStage');
    if (!video || !stage) return;
    const canvas = document.createElement('canvas');
    canvas.className = 'sr-canvas';
    stage.insertBefore(canvas, stage.querySelector('.bili-ctrl'));
    let gl = null;
    try { gl = canvas.getContext('webgl', { alpha: false, antialias: false, preserveDrawingBuffer: false }); } catch {}
    if (!gl) { canvas.remove(); toast('当前设备不支持 WebGL，无法开启超分辨率'); return; }
    const compile = (type, src) => { const sh = gl.createShader(type); gl.shaderSource(sh, src); gl.compileShader(sh); if (!gl.getShaderParameter(sh, gl.COMPILE_STATUS)) throw new Error(gl.getShaderInfoLog(sh) || 'shader'); return sh; };
    let prog;
    try { prog = gl.createProgram(); gl.attachShader(prog, compile(gl.VERTEX_SHADER, SR_VERT)); gl.attachShader(prog, compile(gl.FRAGMENT_SHADER, SR_FRAG)); gl.linkProgram(prog); if (!gl.getProgramParameter(prog, gl.LINK_STATUS)) throw new Error('link'); } catch (e) { canvas.remove(); toast('超分着色器初始化失败'); return; }
    gl.useProgram(prog);
    const buf = gl.createBuffer(); gl.bindBuffer(gl.ARRAY_BUFFER, buf); gl.bufferData(gl.ARRAY_BUFFER, new Float32Array([-1,-1, 1,-1, -1,1, 1,1]), gl.STATIC_DRAW);
    const aPos = gl.getAttribLocation(prog, 'aPos'); gl.enableVertexAttribArray(aPos); gl.vertexAttribPointer(aPos, 2, gl.FLOAT, false, 0, 0);
    const tex = gl.createTexture(); gl.bindTexture(gl.TEXTURE_2D, tex);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_S, gl.CLAMP_TO_EDGE); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_WRAP_T, gl.CLAMP_TO_EDGE);
    gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MIN_FILTER, gl.LINEAR); gl.texParameteri(gl.TEXTURE_2D, gl.TEXTURE_MAG_FILTER, gl.LINEAR);
    Object.assign(sr, { active: true, canvas, gl, prog, tex, video });
    video.style.opacity = '0';
    const btn = $('#biliSr'); if (btn) btn.classList.remove('off');
    const draw = sr.draw = () => {
      if (!sr.active || document.hidden) return;
      if (video.readyState >= 2 && video.videoWidth) {
        const vw = video.videoWidth, vh = video.videoHeight;
        const maxW = Math.min(2560, Math.round(vw * 2));
        const cw = Math.max(2, maxW), ch = Math.max(2, Math.round(cw * vh / vw));
        if (canvas.width !== cw || canvas.height !== ch) { canvas.width = cw; canvas.height = ch; }
        gl.viewport(0, 0, cw, ch);
        gl.bindTexture(gl.TEXTURE_2D, sr.tex);
        try { gl.texImage2D(gl.TEXTURE_2D, 0, gl.RGB, gl.RGB, gl.UNSIGNED_BYTE, video); } catch {}
        gl.uniform2f(gl.getUniformLocation(sr.prog, 'uTexel'), 1 / cw, 1 / ch);
        gl.drawArrays(gl.TRIANGLE_STRIP, 0, 4);
      }
      sr.raf = requestAnimationFrame(draw);
    };
    draw();
    toast('超分辨率已开启：实时放大 2× + 边缘锐化');
  }
  function toggleSr() {
    if (sr.active) { srStop(); toast('超分辨率已关闭'); }
    else srStart();
  }

  /* ---------------- 启动 ---------------- */
  // iOS 27 设置页：把平铺的 .set-row 按语义切分并包进独立圆角卡片
  // 边界：遇到非 .set-row 元素（分组标题/均衡器/自定义主题区等）或单卡满 6 行即另起卡片
  function groupSettingsRows() {
    $$('.settings-panels .settings-panel').forEach(panel => {
      const kids = [...panel.children];
      let card = null, count = 0;
      kids.forEach(el => {
        if (el.classList.contains('set-row')) {
          if (!card || count >= 6) {
            card = document.createElement('div');
            card.className = 'ios-card';
            panel.insertBefore(card, el);
            count = 0;
          }
          card.appendChild(el);
          count++;
        } else {
          card = null; count = 0;
        }
      });
    });
  }

  // ===== 免责声明：签署一次后免弹（CONFIG_DIR 持久 + localStorage + 原生 UserDefaults 三重保险） =====
  let agreementAccepted = false;
  const AGREEMENT_LOCAL_KEY = 'mx_agreement_signed_v1';
  function mxNativePost(action) {
    try { window.webkit?.messageHandlers?.MXNative?.postMessage({ action }); } catch {}
  }
  function nativeAgreementSigned() {
    return new Promise(resolve => {
      if (!window.webkit?.messageHandlers?.MXNative) return resolve(null);
      let done = false;
      const finish = v => { if (done) return; done = true; clearTimeout(timer); resolve(v); };
      const timer = setTimeout(() => finish(null), 400);
      window.__mxAgreementSigned = finish;
      mxNativePost('agreementSigned');
    });
  }
  function persistAgreement() {
    agreementAccepted = true;
    try {
      localStorage.setItem(AGREEMENT_LOCAL_KEY, 'v1.0');
      sessionStorage.setItem(AGREEMENT_LOCAL_KEY, 'v1.0');
    } catch {}
    mxNativePost('signAgreement');
    try { fetch('/api/agreement', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: '{}', keepalive: true }).catch(() => {}); } catch {}
  }
  function hideAgreementModal() {
    const modal = $('#agreementModal');
    if (modal) modal.hidden = true;
    document.body.style.overflow = '';
  }
  async function checkAgreement() {
    if (agreementAccepted) return true;
    // 1) 同步本地优先：签署过立刻放行，不等网络也不闪弹窗
    try {
      if (localStorage.getItem(AGREEMENT_LOCAL_KEY) === 'v1.0' || sessionStorage.getItem(AGREEMENT_LOCAL_KEY) === 'v1.0') {
        agreementAccepted = true;
        api('/api/agreement', { method: 'POST', body: {} }).catch(() => {});
        return true;
      }
    } catch {}
    // 2) 原生 UserDefaults（iOS）
    const nativeSigned = await nativeAgreementSigned();
    if (nativeSigned === true) { persistAgreement(); hideAgreementModal(); return true; }
    // 3) 后端签署记录（电脑端 / NAS / 本地内核）
    let info = null;
    try { info = await api('/api/agreement'); } catch {}
    if (info && info.signed === true) { persistAgreement(); hideAgreementModal(); return true; }
    const modal = $('#agreementModal'); if (!modal) return true;
    modal.hidden = false;
    document.body.style.overflow = 'hidden';
    const cb = $('#agreeCheckbox'), btn = $('#agreeConfirmBtn');
    if (cb) cb.checked = false;
    if (btn) { btn.disabled = true; btn.textContent = '我已阅读并同意，继续使用'; }
    const syncAgreeBtn = () => { if (btn && cb) btn.disabled = !cb.checked; };
    cb?.addEventListener('change', syncAgreeBtn);
    cb?.addEventListener('input', syncAgreeBtn);
    syncAgreeBtn();
    btn?.addEventListener('click', () => {
      if (!cb || !cb.checked) return;
      persistAgreement();
      hideAgreementModal();
      if (btn) btn.disabled = true;
      toast('已确认免责声明，欢迎使用幕星 MX');
    });
    return false;
  }

  async function init() {
    checkAgreement();
    applySlogans(DEFAULT_SLOGANS);
    applyPrefs();
    applyIconStyle();
    applyTheme(state.theme);
    loadPrefsUI(); // 启动即同步所有开关 UI（含唱片页气泡开关），避免与实际偏好不一致
    // 沉浸光景由 applyPrefs 统一调度（此处不重复启动）
    enhanceSelects();
    groupSettingsRows(); // iOS 27：把平铺设置行真正分成多张独立圆角卡片
    bindEvents();
    initVault();
    const curPlat = state.music.platform || 'all';
    $$('#musicPlatforms .platform-btn').forEach(x => x.classList.toggle('active', x.dataset.platform === curPlat));
    setMode(state.mode);
    renderHeroTags();
    loadFavorites().then(() => { if (state.mode === 'video' && state.items.length) renderResults(); });
    loadHistory();
    await loadSources();
    api('/api/settings').then(d => {
      const s = (d && d.settings) || {};
      // 进入软件自动加载自定义头像（先生要求）：不再等打开设置页才渲染
      state.profile = s.profile || { name: '', avatar: '' };
      // 手机端头像本地兜底：后端未持久化时仍保留用户选的头像
      if (!state.profile.avatar) {
        try { state.profile.avatar = localStorage.getItem('mx-profile-avatar') || ''; } catch {}
      }
      renderProfile();
      const sg = s.slogans; if (Array.isArray(sg) && sg.length) applySlogans(sg);
    }).catch(() => {});
    fetchTasks();
    api('/api/health').then(h => {
      state.health = h;
      state.env = h.env || 'server';
      state.serverLite = !!(h.perf && h.perf.mode === 'lite');
      detectGpuInfo();
      applyPrefs();
      state.ffmpeg = h.ffmpeg;
      const isWin = h.env === 'windows';
      // iOS 原生壳启动时无条件注入 window.__mxSystemGlass（true/false），安卓/Windows/NAS 均无此变量
      const isIOS = typeof window.__mxSystemGlass !== 'undefined';
      document.documentElement.classList.toggle('is-win', isWin);
      // 版本优先取前端 index.html 里随 bump 同步的值，后端仅兜底。
      // 避免旧服务进程缓存旧 package.json 导致关于页显示旧版本号。
      const av = $('#aboutVer'), avk = $('#aboutVerKv');
      const frontVer = (av && av.textContent || '').replace(/^v/, '').trim();
      const dispVer = /^\d+\.\d+\.\d+$/.test(frontVer) ? frontVer : (h.version || '0.7.0');
      const fb = $('#footBrand');
      if (fb) fb.textContent = `幕星 MX v${dispVer} · ${isWin ? 'Windows 本地运行' : isIOS ? '运行于您的 iPhone' : '运行于你的 NAS'}`;
      if (av) av.textContent = 'v' + dispVer;
      if (avk) avk.textContent = 'v' + dispVer;
      const hd = $('#heroDesc');
      if (hd) hd.textContent = isWin
        ? '接入你自己的影视采集源，同时检索、去重合并、在线播放与离线下载。数据只存在这台电脑上，不需要 NAS。'
        : isIOS
          ? '接入你自己的影视采集源，同时检索、去重合并、在线播放与离线下载。数据只存在你的 iPhone 上，不需要 NAS。'
          : '接入你自己的影视采集源，同时检索、去重合并、在线播放与离线下载。数据只存在你的 NAS 上。';
      $('#footStatus').textContent = `服务在线 · ${h.ffmpeg ? 'ffmpeg 已就绪' : '内置下载引擎'} · Node ${h.node}`;
      // 手机原生壳后台探测外网：区分「内核正常但设备无外网」与「包内内核缺失」
      if (window.MXNative && window.MXHttpBridge) {
        const probes = ['https://www.baidu.com', 'https://www.qq.com', 'https://music.163.com'];
        (async () => {
          let ok = false;
          for (const u of probes) {
            try { const r = await window.MXHttpBridge.fetch(u, { method: 'GET' }); if (r && r.ok) { ok = true; break; } } catch {}
          }
          const fs = $('#footStatus');
          if (!ok && fs && fs.textContent.startsWith('服务在线')) fs.textContent += ' · 外网不可达';
        })();
      }
    }).catch((e) => {
      const fs = $('#footStatus');
      if (fs) fs.textContent = '无法连接服务（' + ((e && e.message) || '本地内核未就绪') + '）';
    });
    state.pollTimer = setInterval(() => {
      if (document.visibilityState === 'visible' && state.tasks.some(t => t.status === 'downloading' || t.status === 'queued')) fetchTasks();
    }, IS_MOBILE ? 3000 : 1500);
    loadRankSources();
    setInterval(() => {
      if (state.mode === 'rank' && document.visibilityState === 'visible') loadRank(false);
    }, 5 * 60 * 1000);
    // 听歌 / 观影计时：1s 单调时钟 + 音频/视频进度双校验；空闲/后台不空转，省电降发热
    setInterval(() => {
      if (document.hidden) return;
      const a = $('#musicAudio'), v = $('#video');
      const playing = (a && !a.paused && state.music.playingTrack)
        || (v && !v.paused && v.offsetParent !== null)
        || ltState.pendingMs || vtState.pendingMs;
      if (playing) { ltTick(); vtTick(); }
    }, 1000);
    // 设置页「账户与档案」打开时刷新听歌/观影时间与等级
    setInterval(() => {
      if ($('#settingsModal')?.classList.contains('open') && document.visibilityState === 'visible') {
        loadListenTime().then(d => loadLevels(d)).catch(() => {});
      }
    }, IS_MOBILE ? 10000 : 5000);
    // 手机端多端同步提示：手机作为客户端连接电脑端局域网地址
    if (IS_MOBILE) {
      const hint = $('.sync-hint');
      if (hint) hint.textContent = '手机端：在下方「配对地址」填写电脑端局域网地址（如 http://192.168.1.8:8787），并填入电脑端邀请码，即可同步收藏、歌单、历史与设置。';
    }
    // 多端同步：启动即把本机 localStorage 镜像到服务端，并定时刷新
    uploadClientState();
    setInterval(uploadClientState, IS_MOBILE ? 15 * 60 * 1000 : 5 * 60 * 1000);
    // iOS 没有可被对方直连的 http 服务，由 iOS 定时主动同步完成双向数据交换
    if (IS_IOS_SHELL) setInterval(() => { if (document.visibilityState === 'visible') runSync().catch(() => {}); }, 5 * 60 * 1000);
    document.addEventListener('visibilitychange', () => {
      ltFlush(true); vtFlush(true);
      // 回到前台：恢复被后台停掉的动画循环（播放态不变，功能不缺失）
      if (!document.hidden) {
        if (state.music.karaokeOn && !karaokeRaf) startKaraoke();
        if (dm.active && !dm.raf) dm.raf = requestAnimationFrame(dmLoop);
        if (sr.active && !sr.raf) sr.raf = requestAnimationFrame(sr.draw);
        if (!visualRaf) ensureBottomVisual();
      }
    });
    $('#musicAudio')?.addEventListener('pause', () => ltFlush(true));
    $('#musicAudio')?.addEventListener('ended', () => ltFlush(true));
    $('#video')?.addEventListener('pause', () => vtFlush(true));
    window.addEventListener('beforeunload', () => { ltFlush(true); vtFlush(true); });
  }

  // 页面进入后台：停掉所有 CSS 动画/过渡，降低无谓重绘；回来恢复
  /* ---- 自定义下拉：原生 select 视觉隐藏，用仿真按钮驱动，杜绝双层菜单 ---- */
  let mxMenu = null, mxMenuFor = null;
  function closeMxMenu() {
    if (mxMenu) { try { mxMenu.remove(); } catch {} mxMenu = null; mxMenuFor = null; }
    $$('.mx-sel.open').forEach(b => b.classList.remove('open'));
  }
  // 把目标 select 包一层，插入仿真按钮；select 保留在 DOM 供原读写代码用，但永不显示/不接收点击
  function enhanceSelects() {
    $$('select.music-quality-sel, select.ct-select').forEach(sel => {
      if (sel.dataset.mxEnhanced) return;
      sel.dataset.mxEnhanced = '1';
      sel.classList.add('mx-hidden-sel');
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'mx-sel' + (sel.classList.contains('ct-select') ? ' mx-sel-ct' : '');
      btn.dataset.for = sel.id || ('sel_' + Math.random().toString(36).slice(2, 7));
      sel.after(btn);
      syncSelBtn(sel);
      // select 值被代码改动时也同步按钮
      sel.addEventListener('change', () => syncSelBtn(sel));
    });
  }
  function syncSelBtn(sel) {
    const btn = sel.nextElementSibling;
    if (!btn || !btn.classList.contains('mx-sel')) return;
    const o = sel.options[sel.selectedIndex];
    btn.textContent = (o ? o.text : '') + ' ▾';
    btn.title = o ? o.text : '';
  }
  function openMxMenu(sel, btn) {
    closeMxMenu();
    const opts = [...sel.options].map(o => ({ value: o.value, text: o.textContent, disabled: o.disabled }));
    if (!opts.length) return;
    const r = (btn || sel).getBoundingClientRect();
    mxMenu = document.createElement('div');
    mxMenu.className = 'mx-select-menu';
    mxMenu.style.left = Math.max(6, Math.min(window.innerWidth - 180, r.left)) + 'px';
    mxMenu.style.top = (r.bottom + window.innerHeight - r.bottom > 260 ? r.bottom + 4 : Math.max(6, r.top - 8 - Math.min(opts.length * 36, 300))) + 'px';
    opts.forEach(o => {
      const b = document.createElement('button');
      b.type = 'button';
      b.className = 'mx-opt' + (o.value === sel.value ? ' active' : '');
      b.textContent = o.text;
      b.disabled = !!o.disabled;
      b.addEventListener('click', e => {
        e.stopPropagation();
        sel.value = o.value;
        sel.dispatchEvent(new Event('change', { bubbles: true }));
        syncSelBtn(sel);
        closeMxMenu();
      });
      mxMenu.appendChild(b);
    });
    document.body.appendChild(mxMenu);
    mxMenuFor = sel;
    if (btn) btn.classList.add('open');
  }
  // 只响应仿真按钮点击；原生 select 已隐藏，永远不会弹双层
  document.addEventListener('click', e => {
    const btn = e.target.closest('.mx-sel');
    if (btn) {
      e.preventDefault(); e.stopPropagation();
      const sel = btn.previousElementSibling;
      if (!sel || !sel.matches('select')) return;
      if (mxMenuFor === sel) { closeMxMenu(); return; }
      openMxMenu(sel, btn);
      return;
    }
    if (mxMenu && !mxMenu.contains(e.target)) closeMxMenu();
  });
  window.addEventListener('scroll', closeMxMenu, true);
  window.addEventListener('resize', closeMxMenu);

  // iOS 音频会话中断/切后台恢复：原生通知与回前台时拉起播放，避免「放一会没声音」
  window.__mxResumeAudio = () => {
    const a = $('#musicAudio');
    if (!a || a.ended || !state.music || !state.music.playingTrack) return;
    // 系统静默摘掉音频输出时 a.paused 仍为 false，进度条照走却没声音；
    // 无论 paused 与否都重新 play() 申请媒体输出断言，并复位音量/静音
    try { if (a.muted) a.muted = false; if (a.volume < 0.08) a.volume = getSavedVolume(); } catch {}
    const p = a.play(); if (p && p.catch) p.catch(() => {});
  };
  if (IS_IOS_SHELL) {
    setInterval(() => {
      const a = $('#musicAudio');
      if (a && a.dataset.reloading !== '1' && !a.paused && !a.ended && state.music && state.music.playingTrack) window.__mxResumeAudio();
    }, 3000);
  }
  document.addEventListener('visibilitychange', () => {
    const vis = document.visibilityState === 'visible';
    document.documentElement.classList.toggle('page-hidden', !vis);
    const a = $('#musicAudio');
    if (a && !vis && !a.paused) a.dataset.bgPlaying = '1';
    if (vis) {
      if (a && a.dataset.bgPlaying === '1') { delete a.dataset.bgPlaying; window.__mxResumeAudio(); }
      else if (typeof window.__mxSystemGlass !== 'undefined') window.__mxResumeAudio();
    }
  });

  // 手机端替换原生颜色弹窗为自定义调色板；iOS 壳直接用系统原生颜色选择器（先生 23:08 要求）
  if (IS_MOBILE && typeof window.__mxSystemGlass === 'undefined') {
    const PALETTE = ['#ff6a3d','#ffb347','#ff5c7c','#f43f5e','#a855f7','#7c5cff',
      '#3b82f6','#2f8cff','#22d3ee','#10b981','#34d399','#eab308',
      '#eef0f6','#94a3b8','#475569','#1e293b'];
    let cpTarget = null;
    const ensureColorBox = () => {
      let box = $('#mxColorPicker');
      if (box) return box;
      box = document.createElement('div');
      box.id = 'mxColorPicker';
      box.style.cssText = 'position:fixed;inset:0;z-index:900;display:none;align-items:center;justify-content:center;background:rgba(2,3,6,.88);padding:16px';
      box.innerHTML = '<div class="modal-box color-picker-box">'
        + '<div class="ap-head"><b>选择颜色</b><button type="button" class="icon-btn ghost" data-close="cpick">×</button></div>'
        + '<div class="cp-preview" id="cpPreview"></div>'
        + '<div class="cp-grid" id="cpGrid"></div>'
        + '<div class="cp-custom"><input id="cpHex" maxlength="7" placeholder="#ff6a3d" spellcheck="false">'
        + '<button type="button" class="mini-btn ghost" id="cpReset">恢复默认</button>'
        + '<button type="button" class="mini-btn primary" id="cpOk">确定</button></div>'
        + '</div>';
      document.body.appendChild(box);
      const grid = $('#cpGrid');
      grid.innerHTML = PALETTE.map(c => `<button type="button" class="cp-swatch" data-c="${c}" style="background:${c}" title="${c}"></button>`).join('');
      const setVal = (c) => {
        const hex = /^#[0-9a-fA-F]{6}$/.test(c) ? c : null;
        const pv = $('#cpPreview'); if (pv) pv.style.background = hex || 'var(--panel-3)';
        const hx = $('#cpHex'); if (hx) hx.value = hex || '';
        grid.querySelectorAll('.cp-swatch').forEach(s => s.classList.toggle('on', s.dataset.c.toLowerCase() === (hex || '').toLowerCase()));
        return hex;
      };
      box.__setVal = setVal;
      grid.addEventListener('click', e => {
        const b = e.target.closest('[data-c]'); if (b) setVal(b.dataset.c);
      });
      $('#cpHex')?.addEventListener('input', e => setVal(e.target.value.trim()));
      $('#cpOk')?.addEventListener('click', () => {
        const c = setVal($('#cpHex')?.value || '');
        if (c && cpTarget) {
          cpTarget.value = c;
          cpTarget.dispatchEvent(new Event('input', { bubbles: true }));
          cpTarget.dispatchEvent(new Event('change', { bubbles: true }));
          toast('颜色已应用');
        }
        box.style.display = 'none';
      });
      $('#cpReset')?.addEventListener('click', () => {
        setVal('');
        if (cpTarget) {
          cpTarget.value = cpTarget.defaultValue || '#ff6a3d';
          cpTarget.dispatchEvent(new Event('input', { bubbles: true }));
          cpTarget.dispatchEvent(new Event('change', { bubbles: true }));
        }
        box.style.display = 'none';
      });
      box.addEventListener('click', e => { if (e.target === box || e.target.closest('[data-close="cpick"]')) box.style.display = 'none'; });
      return box;
    };
    document.addEventListener('click', e => {
      const inp = e.target.closest('input[type="color"]');
      if (!inp) return;
      e.preventDefault(); e.stopPropagation();
      cpTarget = inp;
      const box = ensureColorBox();
      box.__setVal(inp.value || '#ff6a3d');
      box.style.display = 'flex';
    }, true);
  }
  document.addEventListener('DOMContentLoaded', init);
})();
