'use strict';
const fs = require('fs');
const path = require('path');
const { spawn, spawnSync } = require('child_process');
const crypto = require('crypto');
const store = require('./store');
const sourcesLib = require('./sources');
const perf = require('./perf');

function sanitizeName(name) {
  return String(name || 'video')
    .replace(/[\\/:*?"<>|\r\n\t]/g, '_')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120) || 'video';
}

function uniquePath(dir, base, ext) {
  let p = path.join(dir, base + ext);
  let i = 2;
  while (fs.existsSync(p) || fs.existsSync(p + '.part')) {
    p = path.join(dir, `${base} (${i})${ext}`);
    i++;
  }
  return p;
}

function sleep(ms) { return new Promise(r => setTimeout(r, ms)); }

class Downloader {
  constructor() {
    this.tasks = [];
    this.maxConcurrent = 2;
    this.ffmpegOk = null;
    this.running = new Set();
    this.initialized = false;
  }

  init() {
    if (this.initialized) return;
    this.initialized = true;
    const settings = store.loadSettings();
    this.maxConcurrent = Math.max(1, Math.min(6, Number(settings.maxConcurrent) || 2));
    this.tasks = store.loadTasks();
    // 服务重启：中断的下载自动重新入队，保证「关窗口/重启后仍继续下载」
    // 直链是整段写入，重启后从头重试；失败会自动换链（见 downloadDirect）
    let resumed = 0;
    for (const t of this.tasks) {
      if (t.status === 'downloading' || t.status === 'queued') {
        t.status = 'queued';
        t.error = null;
        t.speed = 0;
        resumed++;
      }
    }
    if (resumed) store.saveTasks(this.tasks);
    this.detectFfmpeg();
    this.pump();
  }

  reloadSettings() {
    const s = store.loadSettings();
    this.maxConcurrent = Math.max(1, Math.min(6, Number(s.maxConcurrent) || 2));
    this.ffmpegOk = null;
    this.detectFfmpeg();
    this.pump();
  }

  get ffmpegPath() { return store.loadSettings().ffmpegPath || 'ffmpeg'; }
  get ffprobePath() { return store.loadSettings().ffprobePath || 'ffprobe'; }
  get downloadDir() {
    const s = store.loadSettings();
    const dir = s.downloadDir || path.join(store.ROOT, 'downloads');
    return path.isAbsolute(dir) ? dir : path.join(store.ROOT, dir);
  }

  detectFfmpeg() {
    if (this.ffmpegOk !== null) return this.ffmpegOk;
    try {
      const r = spawnSync(this.ffmpegPath, ['-version'], { timeout: 8000, windowsHide: true });
      this.ffmpegOk = r.status === 0;
    } catch { this.ffmpegOk = false; }
    return this.ffmpegOk;
  }

  list() {
    return this.tasks.map(t => ({
      id: t.id, title: t.title, url: t.url, status: t.status, progress: t.progress || 0,
      size: t.size || 0, speed: t.speed || 0, file: t.file || null, fileName: t.fileName || null,
      error: t.error || null, engine: t.engine || null, createdAt: t.createdAt, updatedAt: t.updatedAt
    }));
  }

  add({ url, title, sourceId, ref, direct, extras }) {
    if (!/^https?:\/\//i.test(url || '')) throw new Error('下载地址无效');
    // 同名任务已在队列/下载中：直接复用，避免重复点击产生一堆一模一样的条目
    const dup = this.tasks.find(t => t.title === (title || '未命名视频') && (t.status === 'queued' || t.status === 'downloading'));
    if (dup) return dup;
    const task = {
      id: crypto.randomUUID(),
      title: title || '未命名视频',
      url,
      ref: ref || null,
      direct: !!direct,
      extras: extras && typeof extras === 'object' ? extras : null,
      sourceId: sourceId || null,
      status: 'queued',
      progress: 0,
      size: 0,
      speed: 0,
      file: null,
      fileName: null,
      error: null,
      engine: null,
      createdAt: Date.now(),
      updatedAt: Date.now()
    };
    this.tasks.unshift(task);
    store.saveTasks(this.tasks);
    this.pump();
    return task;
  }

  retry(id) {
    const t = this.tasks.find(x => x.id === id);
    if (!t || t.status === 'downloading' || t.status === 'queued') return null;
    t.status = 'queued'; t.progress = 0; t.error = null; t.speed = 0; t.updatedAt = Date.now();
    store.saveTasks(this.tasks);
    this.pump();
    return t;
  }

  remove(id) {
    const idx = this.tasks.findIndex(x => x.id === id);
    if (idx === -1) return false;
    const t = this.tasks[idx];
    if (t.status === 'downloading' || t.status === 'queued') this.cancel(id);
    this.tasks.splice(idx, 1);
    store.saveTasks(this.tasks);
    return true;
  }

  cancel(id) {
    const t = this.tasks.find(x => x.id === id);
    if (!t) return;
    if (t._abort) { try { t._abort.abort(); } catch {} }
    if (t._proc) {
      try {
        if (process.platform === 'win32') spawnSync('taskkill', ['/pid', String(t._proc.pid), '/T', '/F'], { windowsHide: true });
        else t._proc.kill('SIGKILL');
      } catch {}
    }
    if (t.status === 'queued' || t.status === 'downloading') {
      t.status = 'canceled'; t.speed = 0; t.updatedAt = Date.now();
      if (t.file && fs.existsSync(t.file)) { try { fs.unlinkSync(t.file); } catch {} }
      if (t._part && fs.existsSync(t._part)) { try { fs.unlinkSync(t._part); } catch {} }
      store.saveTasks(this.tasks);
    }
  }

  pump() {
    while (this.running.size < this.maxConcurrent) {
      const next = [...this.tasks].reverse().find(t => t.status === 'queued' && !this.running.has(t.id));
      if (!next) break;
      this.running.add(next.id);
      this.run(next).catch(e => {
        next.status = 'error'; next.error = e.message || String(e); next.speed = 0; next.updatedAt = Date.now();
        store.saveTasks(this.tasks);
        try { require('./logger').error('download', `下载失败 [${next.title}]：${next.error}（地址 ${String(next.url).slice(0, 140)}）`); } catch {}
      }).finally(() => {
        this.running.delete(next.id);
        if (next.status === 'done') {
          try { require('./logger').info('download', `下载完成 [${next.title}] -> ${next.fileName || ''}（${Math.round((next.size || 0) / 1048576)}MB，引擎 ${next.engine || '-'}）`); } catch {}
        }
        this.pump();
      });
    }
  }

  touch(t) {
    t.updatedAt = Date.now();
    store.saveTasks(this.tasks);
  }

  async run(task) {
    fs.mkdirSync(this.downloadDir, { recursive: true });
    task.status = 'downloading';
    task.progress = 0; task.error = null; task.speed = 0;
    this.touch(task);

    const source = task.sourceId ? store.loadSources().find(s => s.id === task.sourceId) : null;
    const headers = {};
    if (source && source.headers) Object.assign(headers, source.headers);
    if (!headers['User-Agent'] && !headers['user-agent']) {
      headers['User-Agent'] = (source && source.rule && source.rule.userAgent) || store.loadSettings().defaultUA;
    }
    if (task.ref && !headers['Referer'] && !headers['referer']) headers['Referer'] = task.ref;

    const baseName = sanitizeName(task.title);

    // 非直链（播放页）→ 解析出真实媒体地址
    let dlUrl = task.url;
    if (!task.direct && !sourcesLib.isMediaUrl(dlUrl)) {
      const resolved = await sourcesLib.resolveStream(dlUrl, headers);
      if (!resolved) throw new Error('无法从播放页解析出视频地址');
      dlUrl = resolved;
    }

    // 判断是否 HLS
    let isHls = /\.m3u8(\?|#|$)/i.test(dlUrl);
    if (!isHls) {
      try {
        const r = await fetch(dlUrl, { headers, signal: AbortSignal.timeout(10000) });
        const ct = (r.headers.get('content-type') || '').toLowerCase();
        if (r.body) { try { await r.body.cancel(); } catch {} }
        if (ct.includes('mpegurl') || ct.includes('x-mpegurl')) isHls = true;
      } catch {}
    }

    if (isHls) {
      // 优先内置并发下载（多分片并发，速度远快于 ffmpeg 单连接顺序拉流）
      task.engine = 'hls-parallel';
      try {
        await this.downloadHls(task, dlUrl, headers, baseName);
      } catch (e) {
        // 内置下载失败（如特殊加密/结构）且有 ffmpeg → 回退 ffmpeg 直连下载
        if (this.detectFfmpeg()) {
          try { if (task.file && fs.existsSync(task.file)) fs.unlinkSync(task.file); } catch {}
          const out = uniquePath(this.downloadDir, baseName, '.mp4');
          task.engine = 'ffmpeg'; task.file = out; task.fileName = path.basename(out);
          task.progress = 0; task.error = null; task.status = 'downloading'; this.touch(task);
          await this.runFfmpeg(task, dlUrl, out, headers, true);
          const st = fs.statSync(out);
          task.size = st.size; task.progress = 100; task.speed = 0; task.status = 'done'; this.touch(task);
          return;
        }
        throw e;
      }
      // 已有 .ts：若 ffmpeg 可用，无损转封装为 MP4（不重新编码，几秒完成）
      if (this.detectFfmpeg() && task.file && fs.existsSync(task.file)) {
        const tsPath = task.file;
        const mp4 = uniquePath(this.downloadDir, baseName, '.mp4');
        try {
          await this.remuxToMp4(tsPath, mp4);
          try { fs.unlinkSync(tsPath); } catch {}
          task.file = mp4; task.fileName = path.basename(mp4);
          task.size = fs.statSync(mp4).size;
          task.engine = 'hls-parallel + ffmpeg';
        } catch (e) {
          console.warn('[downloader] 转封装 MP4 失败，保留 .ts:', e.message);
        }
      }
      task.progress = 100; task.speed = 0; task.status = 'done'; this.touch(task);
      return;
    }

    // 音乐等音频直链：按原始格式直存（mp3/flac/m4a…），绝不能走 ffmpeg 转 MP4 的流程
    if (task.direct) {
      task.engine = 'node-http';
      try {
        await this.downloadDirect(task, dlUrl, headers, baseName);
      } catch (e) {
        // 音源直链常几分钟就过期（HTTP 410）：用音源元数据重新解析一次再下
        const isGone = /HTTP 410|410/.test(String(e && e.message || e));
        const ex = task.extras;
        if (isGone && ex && ex.songmid) {
          try {
            const music = require('./music');
            const j = await Promise.race([
              music.repo.getMusicUrl({
                source: ex.source || 'kw', quality: '128k',
                musicInfo: { songmid: String(ex.songmid), name: ex.name || '', singer: ex.singer || '', album: '' }
              }),
              new Promise((_, rej) => setTimeout(() => rej(new Error('换链超时')), 20000))
            ]);
            if (j && j.url) {
              try { require('./logger').info('download', `直链过期，已自动换链重试：${task.title}`); } catch {}
              task.progress = 0; task.error = null; task.status = 'downloading'; this.touch(task);
              await this.downloadDirect(task, j.url, headers, baseName);
              return;
            }
          } catch (e2) { /* 换链失败则保留原错误 */ }
        }
        throw e;
      }
      return;
    }

    if (this.detectFfmpeg()) {
      task.engine = 'ffmpeg';
      const out = uniquePath(this.downloadDir, baseName, '.mp4');
      task.file = out; task._part = null;
      task.fileName = path.basename(out);
      this.touch(task);
      try {
        await this.runFfmpeg(task, dlUrl, out, headers, false);
      } catch (e) {
        // 重试一次：去掉 bsf（不同源封装差异）
        try { if (fs.existsSync(out)) fs.unlinkSync(out); } catch {}
        task.progress = 0; this.touch(task);
        await this.runFfmpeg(task, dlUrl, out, headers, false, true);
      }
      const st = fs.statSync(out);
      task.size = st.size; task.progress = 100; task.speed = 0; task.engine = 'ffmpeg';
      task.status = 'done'; this.touch(task);
      return;
    }

    task.engine = 'node-http';
    await this.downloadDirect(task, dlUrl, headers, baseName);
  }

  remuxToMp4(tsPath, outMp4) {
    return new Promise((resolve, reject) => {
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-i', tsPath, '-c', 'copy', '-bsf:a', 'aac_adtstoasc', '-movflags', '+faststart', '-f', 'mp4', outMp4];
      let proc;
      try { proc = spawn(this.ffmpegPath, args, { windowsHide: true }); } catch (e) { return reject(e); }
      let err = '';
      proc.stderr.on('data', d => { err += String(d); if (err.length > 3000) err = err.slice(-1500); });
      proc.on('error', reject);
      proc.on('close', code => {
        if (code === 0 && fs.existsSync(outMp4) && fs.statSync(outMp4).size > 0) resolve(outMp4);
        else reject(new Error('转封装失败(' + code + '): ' + err.trim().split(/\r?\n/).slice(-2).join(' ')));
      });
    });
  }

  async probeDuration(url, headers) {
    try {
      const args = ['-v', 'error', '-show_entries', 'format=duration', '-of', 'default=nw=1:nk=1', '-user_agent', headers['User-Agent'] || headers['user-agent'] || store.loadSettings().defaultUA];
      if (headers.Referer || headers.referer) args.push('-referer', headers.Referer || headers.referer);
      args.push(url);
      const r = spawnSync(this.ffprobePath, args, { timeout: 15000, windowsHide: true, encoding: 'utf8' });
      const d = parseFloat((r.stdout || '').trim());
      return Number.isFinite(d) && d > 0 ? d : 0;
    } catch { return 0; }
  }

  runFfmpeg(task, url, out, headers, isHls, plain = false) {
    return new Promise((resolve, reject) => {
      const duration = 0; // 异步探测后再更新
      const args = ['-y', '-hide_banner', '-loglevel', 'error', '-progress', 'pipe:1', '-nostats'];
      if (isHls) args.push('-protocol_whitelist', 'file,http,https,tcp,tls,crypto');
      const ua = headers['User-Agent'] || headers['user-agent'];
      if (ua) args.push('-user_agent', ua);
      const hdrLines = [];
      for (const [k, v] of Object.entries(headers)) {
        if (/user-agent/i.test(k)) continue;
        hdrLines.push(`${k}: ${v}`);
      }
      if (hdrLines.length) args.push('-headers', hdrLines.join('\r\n') + '\r\n');
      args.push('-i', url);
      if (plain) args.push('-c', 'copy');
      else args.push('-c', 'copy', '-bsf:a', 'aac_adtstoasc');
      args.push('-movflags', '+faststart', '-f', 'mp4', out);

      let proc;
      try { proc = spawn(this.ffmpegPath, args, { windowsHide: true }); }
      catch (e) { return reject(e); }
      task._proc = proc;
      const abort = () => { try { proc.kill('SIGKILL'); } catch {} };
      task._abort = { abort };

      let totalDur = 0;
      let stderr = '';
      let lastBytes = 0, lastTime = Date.now();

      this.probeDuration(url, headers).then(d => { totalDur = d; }).catch(() => {});

      const onData = (chunk) => {
        const lines = String(chunk).split(/\r?\n/);
        for (const line of lines) {
          const i = line.indexOf('=');
          if (i === -1) continue;
          const k = line.slice(0, i).trim(), v = line.slice(i + 1).trim();
          if (k === 'out_time_us' || k === 'out_time_ms') {
            // 注意：ffmpeg 的 out_time_ms 实际单位是微秒
            const us = parseFloat(v);
            if (Number.isFinite(us) && totalDur > 0 && us >= 0) {
              const p = Math.min(99, Math.floor(us / 1e6 / totalDur * 100));
              if (p > (task.progress || 0)) { task.progress = p; this.touch(task); }
            }
          } else if (k === 'total_size') {
            const bytes = parseFloat(v);
            if (Number.isFinite(bytes) && bytes >= 0) {
              const now = Date.now();
              if (now - lastTime >= 1000) {
                task.speed = Math.max(0, bytes - lastBytes);
                lastBytes = bytes; lastTime = now;
                task.size = bytes;
                this.touch(task);
              } else task.size = bytes;
            }
          }
        }
      };
      proc.stdout.on('data', onData);
      proc.stderr.on('data', d => { stderr += String(d); if (stderr.length > 8000) stderr = stderr.slice(-4000); });

      proc.on('error', (e) => reject(e));
      proc.on('close', (code) => {
        task._proc = null; task._abort = null;
        if (task.status === 'canceled') return reject(new Error('已取消'));
        if (code === 0 && fs.existsSync(out) && fs.statSync(out).size > 0) return resolve();
        reject(new Error('ffmpeg 退出码 ' + code + (stderr ? '：' + stderr.trim().split(/\r?\n/).slice(-2).join(' ') : '')));
      });
    });
  }

  async fetchText(url, headers, signal, timeoutMs = 20000) {
    const sig = signal && AbortSignal.any ? AbortSignal.any([signal, AbortSignal.timeout(timeoutMs)]) : (signal || AbortSignal.timeout(timeoutMs));
    const res = await fetch(url, { headers, signal: sig });
    if (!res.ok) throw new Error(`HTTP ${res.status} (${url.slice(0, 80)})`);
    return res.text();
  }

  resolveUrl(base, ref) {
    try { return new URL(ref, base).toString(); } catch { return ref; }
  }

  async pickVariant(playlistUrl, text, headers, signal) {
    if (!text.includes('#EXT-X-STREAM-INF')) return { url: playlistUrl, text };
    const lines = text.split(/\r?\n/);
    let best = null, bestBw = -1;
    for (let i = 0; i < lines.length; i++) {
      const m = lines[i].match(/#EXT-X-STREAM-INF:.*BANDWIDTH=(\d+)/);
      if (m) {
        for (let j = i + 1; j < lines.length; j++) {
          const l = lines[j].trim();
          if (!l || l.startsWith('#')) continue;
          const bw = parseInt(m[1], 10);
          if (bw > bestBw) { bestBw = bw; best = this.resolveUrl(playlistUrl, l); }
          break;
        }
      }
    }
    if (!best) throw new Error('无法解析清晰度列表');
    const t = await this.fetchText(best, headers, signal);
    return { url: best, text: t };
  }

  async downloadHls(task, url, headers, baseName) {
    const logger = require('./logger');
    const signal = task._abortSignal = new AbortController();
    task._abort = signal;
    headers = { ...headers, 'Accept': '*/*' };

    let { url: plUrl, text } = await this.pickVariant(url, await this.fetchText(url, headers, signal.signal), headers, signal.signal);
    if (text.includes('#EXT-X-STREAM-INF')) {
      const r = await this.pickVariant(plUrl, text, headers, signal.signal);
      plUrl = r.url; text = r.text;
    }

    const lines = text.split(/\r?\n/);
    const segments = [];
    let key = null, seq = 0, mapUrl = null;
    const keyCache = new Map();
    for (let i = 0; i < lines.length; i++) {
      const line = lines[i].trim();
      if (line.startsWith('#EXT-X-MEDIA-SEQUENCE:')) seq = parseInt(line.split(':')[1], 10) || 0;
      else if (line.startsWith('#EXT-X-KEY:')) {
        const attrs = line.slice(11);
        const method = (attrs.match(/METHOD=([^,]+)/) || [])[1];
        const uri = (attrs.match(/URI="([^"]+)"/) || [])[1];
        const iv = (attrs.match(/IV=0x([0-9a-fA-F]+)/) || [])[1];
        key = { method, uri: uri ? this.resolveUrl(plUrl, uri) : null, iv };
      } else if (line.startsWith('#EXT-X-MAP:')) {
        const uri = (line.match(/URI="([^"]+)"/) || [])[1];
        if (uri) mapUrl = this.resolveUrl(plUrl, uri);
      } else if (line && !line.startsWith('#')) {
        segments.push({ url: this.resolveUrl(plUrl, line), key: key ? { ...key } : null, seq: segments.length });
      }
    }
    if (!segments.length) throw new Error('m3u8 中没有可下载的分片');
    if (segments[0].key && segments[0].key.method && segments[0].key.method !== 'NONE' && segments[0].key.method !== 'AES-128') {
      throw new Error('不支持的加密方式: ' + segments[0].key.method + '（请安装 ffmpeg）');
    }

    const out = uniquePath(this.downloadDir, baseName, '.ts');
    const part = out + '.part';
    task.file = out; task.fileName = path.basename(out); task.size = 0;
    this.touch(task);

    const getKey = async (k) => {
      if (!k || k.method === 'NONE' || !k.uri) return null;
      if (keyCache.has(k.uri)) return keyCache.get(k.uri);
      const sig = signal.signal && AbortSignal.any ? AbortSignal.any([signal.signal, AbortSignal.timeout(20000)]) : signal.signal;
      const r = await fetch(k.uri, { headers: { ...headers, Range: undefined }, signal: sig });
      if (!r.ok) throw new Error('获取解密密钥失败 HTTP ' + r.status);
      const buf = Buffer.from(await r.arrayBuffer());
      keyCache.set(k.uri, buf);
      return buf;
    };

    const decrypt = (buf, k, seqNo) => {
      if (!k || k.method !== 'AES-128' || !k.uri) return buf;
      const keyBuf = keyCache.get(k.uri);
      let iv;
      if (k.iv) iv = Buffer.from(k.iv.padStart(32, '0'), 'hex');
      else { iv = Buffer.alloc(16); iv.writeUInt32BE(seqNo, 12); }
      const d = crypto.createDecipheriv('aes-128-cbc', keyBuf, iv);
      return Buffer.concat([d.update(buf), d.final()]);
    };

    const fetchSeg = async (seg) => {
      await getKey(seg.key);
      let lastErr;
      for (let attempt = 0; attempt < 4; attempt++) {
        try {
          const sig = AbortSignal.any ? AbortSignal.any([signal.signal, AbortSignal.timeout(30000)]) : signal.signal;
          const r = await fetch(seg.url, { headers, signal: sig });
          if (!r.ok) throw new Error('HTTP ' + r.status);
          let buf = Buffer.from(await r.arrayBuffer());
          if (!buf.length) throw new Error('分片为空');
          if (seg.key) buf = decrypt(buf, seg.key, seg.seq);
          return buf;
        } catch (e) {
          lastErr = e;
          if (task.status === 'canceled') throw e;
          await sleep(300 * (attempt + 1));
        }
      }
      throw new Error(`分片 #${seg.seq + 1} 下载失败：${(lastErr && lastErr.message) || lastErr}`);
    };

    // 分批并发下载 + 严格顺序写入：不会出现背压死循环，失败分片重试 4 次
    const concurrency = Math.max(1, perf.hlsConcurrency || 4);
    const total = segments.length;
    const ws = fs.createWriteStream(part);
    let written = 0, lastTime = Date.now(), lastBytes = 0;
    const writeBuf = (buf) => new Promise((res, rej) => {
      if (ws.destroyed) return rej(new Error('写入流已关闭'));
      const ok = ws.write(buf, (err) => { if (err) rej(err); });
      if (ok) res(); else ws.once('drain', res);
    });

    try {
      if (mapUrl) {
        try {
          const r = await fetch(mapUrl, { headers, signal: signal.signal });
          if (r.ok) await writeBuf(Buffer.from(await r.arrayBuffer()));
        } catch {}
      }
      for (let i = 0; i < total; i += concurrency) {
        if (task.status === 'canceled') throw new Error('已取消');
        const batch = segments.slice(i, i + concurrency);
        const bufs = await Promise.all(batch.map((s) => fetchSeg(s)));
        for (const b of bufs) {
          await writeBuf(b);
          written++;
          task.size = (task.size || 0) + b.length;
          task.progress = Math.min(99, Math.floor(written / total * 100));
          const now = Date.now();
          if (now - lastTime >= 700) {
            task.speed = Math.max(0, Math.round((task.size - lastBytes) / ((now - lastTime) / 1000)));
            lastTime = now; lastBytes = task.size;
            this.touch(task);
          }
        }
      }
      await new Promise((res, rej) => ws.end((err) => (err ? rej(err) : res())));
      fs.renameSync(part, out);
      task.status = 'done'; task.progress = 100; task.speed = 0;
      this.touch(task);
    } catch (e) {
      try { ws.destroy(); } catch {}
      try { fs.unlinkSync(part); } catch {}
      try { fs.unlinkSync(out); } catch {}
      if (task.status !== 'canceled') {
        logger.error('download', `HLS 下载失败 [${task.title}]：${(e && e.message) || e}（已写入 ${written}/${total} 个分片，播放列表 ${String(plUrl).slice(0, 140)}）`);
      }
      throw e;
    }
  }

  async downloadDirect(task, url, headers, baseName) {
    const ctrl = new AbortController();
    task._abort = ctrl;
    const res = await fetch(url, { headers, signal: ctrl.signal, redirect: 'follow' });
    if (!res.ok) throw new Error('HTTP ' + res.status);
    const ctRaw = (res.headers.get('content-type') || '').toLowerCase();
    const ct = ctRaw.split(';')[0].trim();
    const MIME_EXT = {
      'audio/mpeg': '.mp3', 'audio/mp3': '.mp3', 'audio/flac': '.flac', 'audio/x-flac': '.flac',
      'audio/mp4': '.m4a', 'audio/x-m4a': '.m4a', 'audio/aac': '.aac', 'audio/ogg': '.ogg',
      'audio/wav': '.wav', 'audio/x-wav': '.wav', 'audio/webm': '.weba', 'audio/x-mpeg': '.mp3',
      'audio/mpeg3': '.mp3', 'audio/x-aac': '.aac', 'application/ogg': '.ogg', 'audio/mp4a-latm': '.m4a',
      'video/mp4': '.mp4', 'video/webm': '.webm', 'video/x-matroska': '.mkv', 'video/quicktime': '.mov',
      'video/x-flv': '.flv', 'video/mp2t': '.ts', 'video/x-msvideo': '.avi'
    };
    let ext = MIME_EXT[ct] || '.mp4';
    if (ct.includes('mpegurl')) ext = '.m3u8';
    let urlExt = '';
    try {
      const m = new URL(url).pathname.match(/\.(mp4|mkv|webm|mov|flv|avi|ts|m4v|mp3|flac|m4a|aac|ogg|wav)$/i);
      if (m) urlExt = '.' + m[1].toLowerCase();
    } catch {}
    if (urlExt && (!MIME_EXT[ct] || /^(audio|video)\//.test(ct))) ext = urlExt;
    // 音频直链且服务器未给类型、URL 也无后缀：按 mp3 存，绝不落成 .mp4
    if (task.direct && !MIME_EXT[ct] && !urlExt) ext = '.mp3';
    const total = parseInt(res.headers.get('content-length') || '0', 10) || 0;
    const out = uniquePath(this.downloadDir, baseName, ext);
    task.file = out; task.fileName = path.basename(out);
    this.touch(task);

    const ws = fs.createWriteStream(out);
    let received = 0, lastTime = Date.now(), lastBytes = 0;
    const reader = res.body.getReader();
    try {
      while (true) {
        const { done, value } = await reader.read();
        if (done) break;
        const buf = Buffer.from(value);
        received += buf.length;
        if (!ws.write(buf)) await new Promise(r => ws.once('drain', r));
        const now = Date.now();
        if (now - lastTime >= 500) {
          task.speed = Math.round((received - lastBytes) * 1000 / (now - lastTime));
          lastTime = now; lastBytes = received;
          task.size = received;
          if (total > 0) task.progress = Math.min(99, Math.floor(received / total * 100));
          this.touch(task);
        }
      }
      await new Promise((res2, rej2) => ws.end(err => err ? rej2(err) : res2()));
      task.size = received; task.progress = 100; task.speed = 0; task.status = 'done';
      this.touch(task);
      // 音乐下载：同目录一并保存歌词(.lrc) 与专辑封面
      try { await this.writeMusicExtras(task); } catch (e) {
        try { require('./logger').warn('download', `歌词/封面保存失败：${e.message}`); } catch {}
      }
    } catch (e) {
      try { ws.destroy(); } catch {}
      if (task.status !== 'canceled') { try { fs.unlinkSync(out); } catch {} }
      throw e;
    }
  }

  async writeMusicExtras(task) {
    const ex = task.extras;
    if (!ex || !task.file) return;
    const base = String(task.file).replace(/\.[^.\\/]+$/, '');
    // 1) LRC 歌词
    try {
      const lines = await require('./music').getLyric(ex.source || 'kw', String(ex.songmid || ''), { name: ex.name || '', singer: ex.singer || '' });
      if (Array.isArray(lines) && lines.length) {
        const lrc = lines.map(l => {
          const t = Math.max(0, Number(l.t) || 0);
          const mm = String(Math.floor(t / 60)).padStart(2, '0');
          const ss = String(Math.floor(t % 60)).padStart(2, '0');
          const cc = String(Math.floor((t % 1) * 100)).padStart(2, '0');
          return `[${mm}:${ss}.${cc}]${String(l.text || '').replace(/\r?\n/g, ' ')}`;
        }).join('\n');
        fs.writeFileSync(base + '.lrc', '\ufeff' + lrc, 'utf8');
      }
    } catch {}
    // 2) 专辑封面
    const pic = String(ex.pic || '');
    if (/^https?:\/\//i.test(pic)) {
      try {
        const r = await fetch(pic, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
        if (r.ok) {
          const buf = Buffer.from(await r.arrayBuffer());
          if (buf.length > 200) {
            const ct = String(r.headers.get('content-type') || '').toLowerCase();
            const ext = /png/i.test(ct) ? '.png' : (/webp/i.test(ct) ? '.webp' : '.jpg');
            fs.writeFileSync(base + ext, buf);
          }
        }
      } catch {}
    }
  }
}

module.exports = { Downloader, sanitizeName };
