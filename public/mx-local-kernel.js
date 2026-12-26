/* 幕星 MX 手机端本地内核 · 安卓/iOS 共用
 * 覆盖 /api/* 请求，全部数据落本地 localStorage，零 NAS、零外部设备。
 * 后续按 server/ 逻辑逐项补齐真实解析与插件。
 */
(function () {
  'use strict';
  // 仅手机端套壳启用：电脑端/NAS 必须直连真实后端，禁止本地空数据拦截所有 /api/* 请求
  if (!window.MXNative && !window.MX_LOCAL_KERNEL) return;
  var P = 'mx_local_';
  function get(k, def) {
    try { var v = localStorage.getItem(P + k); return v ? JSON.parse(v) : def; }
    catch (e) { return def; }
  }
  function set(k, v) {
    try { localStorage.setItem(P + k, JSON.stringify(v)); } catch (e) {}
    return v;
  }
  function day() {
    var d = new Date();
    return d.getFullYear() + '-' + String(d.getMonth() + 1).padStart(2, '0') + '-' + String(d.getDate()).padStart(2, '0');
  }
  function json(data, status) {
    return new Response(JSON.stringify(data), {
      status: status || 200,
      headers: { 'Content-Type': 'application/json; charset=utf-8' }
    });
  }
  function err(msg, status) { return json({ ok: false, error: msg }, status || 400); }
  function parseBody(init) {
    var b = init && init.body;
    if (!b) return {};
    if (typeof b === 'string') { try { return JSON.parse(b); } catch (e) { return {}; } }
    return b;
  }
  function keyOf(item) { return String(item.sourceId) + ':' + String(item.vodId); }

  function listenSummary() {
    var d = get('listen', { totalMs: 0, daily: {}, tracks: {}, imports: [], updatedAt: 0 });
    var top = Object.keys(d.tracks || {}).map(function (k) {
      var t = d.tracks[k];
      return { key: k, name: t.name || k, singer: t.singer || '', album: t.album || '', ms: t.ms || 0 };
    }).filter(function (x) { return x.ms > 0; }).sort(function (a, b) { return b.ms - a.ms; }).slice(0, 10);
    return {
      totalMs: d.totalMs || 0, todayMs: (d.daily || {})[day()] || 0,
      trackCount: top.length, top: top, imports: (d.imports || []).slice(-10),
      updatedAt: d.updatedAt || 0
    };
  }
  function watchSummary() {
    var d = get('watch', { totalMs: 0, daily: {}, updatedAt: 0 });
    return { totalMs: d.totalMs || 0, todayMs: (d.daily || {})[day()] || 0, updatedAt: d.updatedAt || 0 };
  }
  function addListen(ms, b) {
    var d = get('listen', { totalMs: 0, daily: {}, tracks: {}, imports: [], updatedAt: 0 });
    var v = Math.max(0, Math.min(Number(ms) || 0, 24 * 3600 * 1000));
    d.totalMs = (d.totalMs || 0) + v;
    d.daily = d.daily || {};
    d.daily[day()] = (d.daily[day()] || 0) + v;
    if (b && b.key) {
      d.tracks = d.tracks || {};
      var t = d.tracks[b.key] || { ms: 0 };
      t.ms += v; t.name = b.name || t.name; t.singer = b.singer || t.singer; t.album = b.album || t.album;
      d.tracks[b.key] = t;
    }
    d.updatedAt = Date.now();
    set('listen', d);
    return listenSummary();
  }
  function addWatch(ms) {
    var d = get('watch', { totalMs: 0, daily: {}, updatedAt: 0 });
    var v = Math.max(0, Math.min(Number(ms) || 0, 24 * 3600 * 1000));
    d.totalMs = (d.totalMs || 0) + v;
    d.daily = d.daily || {};
    d.daily[day()] = (d.daily[day()] || 0) + v;
    d.updatedAt = Date.now();
    set('watch', d);
    return watchSummary();
  }

  function handle(path, method, body) {
    var q = path.indexOf('?') >= 0 ? path.slice(path.indexOf('?') + 1) : '';
    var p = path.split('?')[0];
    if (p === '/api/health') return json({ ok: true, local: true, mode: 'mobile-local' });
    if (p === '/api/agreement') {
      if (method === 'POST') return json({ ok: true, signed: true, signedAt: Date.now(), set: set('agreement', { signed: true, signedAt: Date.now() }) });
      return json({ ok: true, signed: !!get('agreement', { signed: false }).signed });
    }
    if (p === '/api/favorites') {
      var fav = get('favorites', []);
      if (method === 'POST') {
        var it = body.item;
        if (!it || !it.sourceId || !it.vodId) return err('缺少影片信息');
        var k = keyOf(it);
        fav = body.remove ? fav.filter(function (x) { return x.key !== k; })
          : (fav.some(function (x) { return x.key === k; }) ? fav : [Object.assign({}, it, { key: k, addedAt: Date.now() })].concat(fav));
        set('favorites', fav);
      }
      return json({ ok: true, items: fav });
    }
    if (p === '/api/history') {
      var hist = get('history', []);
      if (method === 'POST') {
        if (body.clear) { set('history', []); return json({ ok: true, items: [] }); }
        var hk = body.item ? keyOf(body.item) : String(body.key || '');
        hist = (body.remove || !body.item) ? hist.filter(function (x) { return x.key !== hk; })
          : [Object.assign({}, body.item, { key: hk, episode: body.episode || '', epIdx: body.epIdx || 0, progress: body.progress || 0, duration: body.duration || 0, updatedAt: Date.now() })].concat(hist.filter(function (x) { return x.key !== hk; })).slice(0, 200);
        set('history', hist);
      }
      return json({ ok: true, items: hist });
    }
    if (p === '/api/listen-time') {
      if (method === 'POST' && p === '/api/listen-time') return json({ ok: true, ...listenSummary() });
      return json(Object.assign({ ok: true }, listenSummary()));
    }
    if (p === '/api/listen-time/add') return json(Object.assign({ ok: true }, addListen(body.ms, body)));
    if (p === '/api/listen-time/import') {
      var rows = body.items || body.records || [];
      rows.forEach(function (r) {
        var ms = Number(r.ms != null ? r.ms : (r.ms_played != null ? r.ms_played : (r.seconds ? r.seconds * 1000 : (r.minutes ? r.minutes * 60000 : 0))));
        var name = r.master_metadata_track_name || r.name || r.title || r.track_name || '';
        if (name && ms > 0) addListen(ms, { key: name + ':' + (r.master_metadata_album_artist_name || r.singer || ''), name: name, singer: r.master_metadata_album_artist_name || r.singer || '' });
      });
      return json(Object.assign({ ok: true, imported: rows.length }, listenSummary()));
    }
    if (p === '/api/watch-time') return json(Object.assign({ ok: true }, watchSummary()));
    if (p === '/api/watch-time/add') return json(Object.assign({ ok: true }, addWatch(body.ms)));
    if (p === '/api/music/playlists') {
      var pls = get('playlists', []);
      if (method === 'POST') {
        var name = String(body.name || '').trim().slice(0, 40);
        if (!name) return err('请输入歌单名称');
        var pl = { id: 'pl_' + Date.now(), name: name, tracks: [], createdAt: Date.now(), updatedAt: Date.now() };
        pls.unshift(pl); set('playlists', pls);
        return json({ ok: true, playlist: pl, playlists: pls });
      }
      return json({ ok: true, playlists: pls });
    }
    if (p.indexOf('/api/music/playlists/') === 0) {
      var pls2 = get('playlists', []);
      var m = p.match(/^\/api\/music\/playlists\/([^/]+)(\/.*)?$/);
      var id = m ? decodeURIComponent(m[1]) : '';
      var sub = m && m[2] ? m[2] : '';
      var pl2 = pls2.find(function (x) { return x.id === id; });
      if (!pl2) return err('歌单不存在', 404);
      if (sub === '/rename' && method === 'POST') { pl2.name = String(body.name || '').slice(0, 40); pl2.updatedAt = Date.now(); }
      else if (sub === '/tracks' && method === 'POST') { pl2.tracks = pl2.tracks || []; pl2.tracks.push(body.track); }
      else if (sub === '/reorder' && method === 'POST') {
        var from = Number(body.from), to = Number(body.to);
        var t = pl2.tracks.splice(from, 1)[0]; if (t) pl2.tracks.splice(to, 0, t);
      } else if (method === 'DELETE') { pls2 = pls2.filter(function (x) { return x.id !== id; }); }
      set('playlists', pls2);
      return json({ ok: true, playlist: pl2, playlists: pls2, tracks: (pl2 && pl2.tracks) || [] });
    }
    if (p === '/api/theme/custom' && method === 'POST') {
      var k2 = 'theme_' + (body.kind === 'bg' ? 'bg' : 'hero');
      set(k2, body.dataUrl || '');
      return json({ ok: true, url: body.dataUrl || '' });
    }
    if (p.indexOf('/api/theme/custom/') === 0 && method === 'DELETE') {
      set('theme_' + (p.endsWith('/bg') ? 'bg' : 'hero'), '');
      return json({ ok: true });
    }
    if (p === '/api/prefs/close-action' || p.indexOf('/api/prefs/') === 0) return json({ ok: true });
    if (p === '/api/sources' || p === '/api/discovered' || p === '/api/market') {
      return json({ ok: true, sources: [], items: [], discovered: [], plugins: [], scripts: [], list: [] });
    }
    if (window.MXNative && window.MXNative.handleApi) {
      var native = window.MXNative.handleApi(path, method, body);
      if (native) return json(native);
    }
    return json({ ok: true, data: [], items: [], list: [], sources: [], playlists: [] });
  }

  var origFetch = window.fetch;
  window.fetch = function (input, init) {
    var url = typeof input === 'string' ? input : (input && input.url) || '';
    if (url.charAt(0) === '/') {
      var method = ((init && init.method) || (input && input.method) || 'GET').toUpperCase();
      var q = url.indexOf('?') >= 0 ? new URLSearchParams(url.slice(url.indexOf('?') + 1)) : new URLSearchParams();
      var p = url.split('?')[0];
      var body = parseBody(init);
      // 视频/音频流必须直连原生 mxapp:// 流式代理（Range、真实响应头、正确 Referer、无 3MB 上限），
      // 禁止走 3MB/12s 的 JSON HTTP 桥或虚拟服务端，否则 iOS/安卓影视全源无法播放、音乐易断流
      if (p === '/api/proxy/hls' || p === '/api/proxy/stream' || p === '/api/proxy/image'
          || p === '/proxy/hls' || p === '/proxy/stream' || p === '/proxy/image') {
        return origFetch.apply(this, arguments);
      }
      // 内置音乐源脚本优先走本地清单，确保 12 个随包源稳定可见
      if (p === '/api/music/scripts' && window.MXMusicLocal) {
        var sr = window.MXMusicLocal.handle(p, method, body, q);
        if (sr) return Promise.resolve(sr).then(function (d) {
          return d instanceof Response ? d : json(d);
        });
      }
      // 全量 server 路由（45 源 / 插件市场 / 音乐源脚本 / 114 个 API）
      if (window.MXServer && window.MXServer.dispatch) {
        return window.MXServer.dispatch(method, url, q, body).then(function (r) {
          var payload = r.body;
          if (typeof payload === 'string' && r.json === false) {
            return new Response(payload, { status: r.status, headers: { 'Content-Type': 'text/plain; charset=utf-8' } });
          }
          return json(payload && typeof payload === 'object' ? payload : { ok: true, data: payload }, r.status);
        }).catch(function (e) {
          return json({ ok: false, error: (e && e.message) || '本地内核异常' }, 500);
        });
      }
      if (window.MXMusicLocal) {
        var mr = window.MXMusicLocal.handle(p, method, body, q);
        if (mr) return Promise.resolve(mr).then(function (d) {
          return d instanceof Response ? d : json(d);
        });
      }
      return Promise.resolve(handle(url, method, body));
    }
    // 外网请求统一走原生桥，绕开 WebView CORS
    return window.MXHttpBridge ? window.MXHttpBridge.fetch(input, init) : origFetch.apply(this, arguments);
  };
  window.MXLocalKernel = { handle: handle, version: '0.1.0' };
})();
