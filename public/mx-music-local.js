/* 幕星 MX 手机端内置音乐源（酷我直连，双端共用）
 * 原生桥 MXNative.http 绕过 WebView CORS；无桥时回退 window.fetch。
 */
(function () {
  'use strict';
  var UA = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36';
  var LOW = /(dj|remix|伴奏|翻唱|原声|片段|试听|铃声|纯音乐|cover|live|现场|弹唱|改编|加速|降速)/i;
  var cache = new Map();

  function clean(s) {
    return String(s == null ? '' : s)
      .replace(/&nbsp;/gi, ' ').replace(/&amp;/gi, '&').replace(/&quot;/gi, '"')
      .replace(/&#39;/g, "'").replace(/&lt;/gi, '<').replace(/&gt;/gi, '>')
      .replace(/\s+/g, ' ').trim();
  }
  function parseLoose(t) {
    var s = String(t || '').trim();
    if (!s) return null;
    try { return JSON.parse(s); } catch (e) {}
    try { return Function('"use strict";return (' + s + ')')(); } catch (e) { return null; }
  }
  function minfo(m) {
    var o = { flac: false, k320: false, k128: false };
    String(m || '').split(';').forEach(function (seg) {
      var f = ((seg.match(/format:([a-z0-9]+)/i) || [])[1] || '').toLowerCase();
      var b = Number((seg.match(/bitrate:(\d+)/i) || [])[1]) || 0;
      if (f === 'flac' || f === 'mflac' || f === 'dtsx') o.flac = true;
      if (f === 'mp3' && b >= 320) o.k320 = true;
      if (f === 'mp3' && b >= 128) o.k128 = true;
    });
    return o;
  }
  function pic(it) {
    var hd = function (p) { return String(p || '').replace(/^\/?(120|150)\//, '500/').replace(/\/(120|150)\//, '/500/'); };
    var alb = hd(String(it.web_albumpic_short || '').trim());
    if (alb) return 'https://img4.kuwo.cn/star/albumcover/' + alb;
    var art = hd(String(it.web_artistpic_short || '').trim());
    if (art) return 'https://img4.kuwo.cn/star/artist/' + art;
    return '';
  }
  function http(url, headers, timeoutMs) {
    headers = headers || {};
    if (!headers['User-Agent']) headers['User-Agent'] = UA;
    var init = { method: 'GET', headers: headers };
    if (window.MXHttpBridge) return window.MXHttpBridge.fetch(url, init);
    var ctrl = typeof AbortController !== 'undefined' ? new AbortController() : null;
    var timer = ctrl ? setTimeout(function () { ctrl.abort(); }, timeoutMs || 12000) : null;
    return window.fetch(url, { headers: headers, signal: ctrl ? ctrl.signal : undefined })
      .then(function (r) { if (timer) clearTimeout(timer); return r; },
            function (e) { if (timer) clearTimeout(timer); throw e; });
  }
  async function getText(url, headers, ms) {
    var r = await http(url, headers, ms);
    if (!r.ok) throw new Error('HTTP ' + r.status);
    return await r.text();
  }

  async function searchKw(wd, page, limit) {
    page = Math.max(1, Number(page) || 1);
    limit = Math.min(50, Math.max(10, Number(limit) || 30));
    var ck = 'kw|' + wd + '|' + page + '|' + limit;
    var hit = cache.get(ck);
    if (hit && Date.now() - hit.t < 5 * 60 * 1000) return hit.v;
    var url = 'https://search.kuwo.cn/r.s?client=kt&all=' + encodeURIComponent(wd) +
      '&pn=' + ((page - 1) * limit) + '&rn=' + limit +
      '&uid=0&ver=kwplayer_ar_9.2.2.1&vipver=1&show_copyright_off=1&newver=1&ft=music&cluster=0&strategy=2012&encoding=utf8&rformat=json&vermerge=1&mobi=1';
    var data = parseLoose(await getText(url, { Referer: 'https://www.kuwo.cn/' }, 12000));
    if (!data) throw new Error('酷我搜索接口返回无法解析');
    var raw = (data.abslist || []).map(function (it) {
      var m = minfo(it.MINFO);
      return {
        songmid: String(it.MUSICRID || it.DC_TARGETID || '').replace(/^MUSIC_/i, ''),
        name: clean(it.SONGNAME), singer: clean(it.ARTIST), album: clean(it.ALBUM),
        duration: Number(it.DURATION) || 0, pic: pic(it),
        quality: m.flac ? 'flac' : (m.k320 ? '320k' : (m.k128 ? '128k' : '')),
        qualitys: m.flac ? ['flac', '320k', '128k'] : (m.k320 ? ['320k', '128k'] : ['128k']),
        source: 'kw'
      };
    }).filter(function (x) { return x.songmid && x.name; });
    var askShort = /片段|试听|原声|铃声/.test(wd);
    var list = raw.filter(function (x) { return askShort || x.duration >= 40; })
      .map(function (x, i) { return { x: x, i: i, low: LOW.test(x.name) ? 1 : 0 }; })
      .sort(function (a, b) { return a.low - b.low || a.i - b.i; }).map(function (o) { return o.x; });
    var out = { list: list, total: Number(data.TOTAL) || list.length, page: page, source: 'kw' };
    cache.set(ck, { t: Date.now(), v: out });
    return out;
  }

  async function kwUrl(songmid, quality) {
    var rid = String(songmid || '').replace(/^MUSIC_/i, '').trim();
    if (!rid) throw new Error('缺少歌曲 ID');
    var q = String(quality || '320k').toLowerCase();
    var brs = q.indexOf('flac') >= 0 ? ['2000kflac', '320kmp3', '128kmp3']
      : (q === '128k' ? ['128kmp3'] : ['320kmp3', '128kmp3']);
    var h = { Referer: 'https://www.kuwo.cn/' };
    for (var i = 0; i < brs.length; i++) {
      try {
        var j = parseLoose(await getText('https://mobi.kuwo.cn/mobi.s?f=web&source=jiakong&type=convert_url_with_sign&br=' +
          brs[i] + '&rid=' + rid + '&network=WIFI', h, 9000));
        var u = j && j.data && j.data.url;
        if (u && /^https?:\/\//i.test(u)) {
          return { url: String(u).trim(), quality: brs[i].indexOf('flac') >= 0 ? 'flac' : (brs[i].indexOf('320') >= 0 ? '320k' : '128k') };
        }
      } catch (e) {}
    }
    try {
      var u2 = (await getText('https://antiserver.kuwo.cn/anti.s?type=convert_url&format=mp3&response=url&rid=MUSIC_' + rid, h, 9000)).trim();
      if (/^https?:\/\//i.test(u2)) return { url: u2, quality: '128k' };
    } catch (e) {}
    throw new Error('直链解析失败');
  }

  async function kwLyric(id) {
    var h = { Referer: 'https://www.kuwo.cn/' };
    var urls = [
      'https://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=' + encodeURIComponent(id),
      'http://m.kuwo.cn/newh5/singles/songinfoandlrc?musicId=' + encodeURIComponent(id)
    ];
    for (var a = 0; a < 2; a++) {
      for (var i = 0; i < urls.length; i++) {
        try {
          var j = parseLoose(await getText(urls[i], h, 9000));
          var list = (j && j.data && j.data.lrclist) || [];
          var lines = list.map(function (x) { return { t: Number(x.time) || 0, text: clean(x.lineLyric) }; })
            .filter(function (x) { return x.text; }).sort(function (x, y) { return x.t - y.t; });
          if (lines.length) return lines;
        } catch (e) {}
      }
    }
    return [];
  }

  var QUALITYS = ['128k', '192k', '320k', 'flac', 'flac24bit', 'hires', 'atmos', 'atmos_plus', 'master'];
  var PLATFORMS = {
    kw: { name: '酷我', qualitys: QUALITYS, ready: true }
  };
  var BUILTIN_META = (window.MX_BUILTIN_SCRIPTS || []).map(function (x) {
    return {
      id: x.id, file: x.file, title: x.name, version: x.version, ready: true, builtin: true,
      sources: { kw: { name: '酷我', qualitys: QUALITYS }, wy: { name: '网易云', qualitys: QUALITYS },
                 tx: { name: 'QQ音乐', qualitys: QUALITYS }, kg: { name: '酷狗', qualitys: QUALITYS },
                 mg: { name: '咪咕', qualitys: QUALITYS } }
    };
  });
  // 仅展示随包内置的 12 个真实 lx-music 源；酷我直连仅作底层搜索兜底，不作为独立源展示
  var SCRIPTS = BUILTIN_META;

  function handleMusic(path, method, body, q) {
    if (path === '/api/music/scripts') {
      if (method === 'GET') return Promise.resolve({ ok: true, scripts: SCRIPTS, platforms: PLATFORMS });
      if (method === 'POST') return Promise.resolve({ ok: true, scripts: SCRIPTS });
    }
    if (path === '/api/music/search') {
      var wd = String(q.get('wd') || '').trim();
      if (!wd) return Promise.resolve({ ok: false, error: '请输入搜索关键词' });
      var src = String(q.get('source') || 'kw').toLowerCase();
      var page = Number(q.get('page')) || 1;
      return (src === 'kw' || src === 'all' ? searchKw(wd, page, 30) : searchKw(wd, page, 30))
        .then(function (r) { return Object.assign({ ok: true, wd: wd, supports: PLATFORMS }, r); })
        .catch(function (e) { return { ok: false, error: e.message || '音乐搜索失败' }; });
    }
    if (path === '/api/music/url') {
      var songmid = String(q.get('songmid') || '');
      var quality = String(q.get('quality') || '320k');
      return kwUrl(songmid, quality)
        .then(function (r) {
          if (window.MXNative && window.MXNative.log) window.MXNative.log('MXURL OK ' + r.quality + ' ' + String(r.url).slice(0, 120));
          return Object.assign({ ok: true }, r);
        })
        .catch(function (e) {
          if (window.MXNative && window.MXNative.log) window.MXNative.log('MXURL FAIL ' + (e.message || e));
          return { ok: false, error: e.message || '直链解析失败' };
        });
    }
    if (path === '/api/music/lyric') {
      var id = String(q.get('songmid') || '').replace(/^MUSIC_/i, '');
      if (!id) return Promise.resolve({ ok: false, error: '缺少歌曲 ID' });
      return kwLyric(id).then(function (lines) { return { ok: true, lines: lines }; })
        .catch(function (e) { return { ok: false, error: e.message || '歌词获取失败' }; });
    }
    return null;
  }

  window.MXMusicLocal = { searchKw: searchKw, kwUrl: kwUrl, kwLyric: kwLyric, handle: handleMusic, platforms: PLATFORMS };
})();
