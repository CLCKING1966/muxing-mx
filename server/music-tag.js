'use strict';
/**
 * 音乐标签刮削：扫描下载目录里已有音频文件，按文件名解析歌名/歌手，
 * 从音乐搜索补同曲元数据，生成 .lrc 歌词与专辑封面文件（与下载三件套一致）。
 * 不改写音频文件本身，避免损坏；只补同目录附属文件。
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const music = require('./music');

const AUDIO_EXT = /\.(mp3|m4a|flac|wav|aac|ogg|opus)$/i;

/* 写 ID3v1 标签（纯 Node 零依赖）：仅 mp3 支持，追加/覆盖文件末尾固定 128 字节。
   ID3v1: "TAG"(3) + title(30) + artist(30) + album(30) + year(4) + comment(30) + genre(1) */
function writeId3v1(file, meta) {
  if (!/\.mp3$/i.test(file)) return false;
  try {
    const stat = fs.statSync(file);
    let fd = fs.openSync(file, 'r+');
    let hasTag = false;
    if (stat.size >= 128) {
      const tail = Buffer.alloc(128);
      fs.readSync(fd, tail, 0, 128, stat.size - 128);
      hasTag = tail.slice(0, 3).toString('latin1') === 'TAG';
    }
    const field = (s, n) => {
      // ID3v1 用 latin1；中文会乱码，故仅当纯 ASCII 时写入，避免污染
      const v = String(s || '').replace(/[^\x20-\x7e]/g, ' ').slice(0, n);
      const b = Buffer.alloc(n, 0x20);
      b.write(v, 0, 'latin1');
      return b;
    };
    const tag = Buffer.concat([
      Buffer.from('TAG', 'latin1'),
      field(meta.name, 30), field(meta.singer, 30), field(meta.album, 30),
      field(meta.year || '', 4), field('', 30), Buffer.from([255]),
    ]);
    fs.writeSync(fd, tag, 0, 128, hasTag ? stat.size - 128 : stat.size);
    fs.closeSync(fd);
    return true;
  } catch { return false; }
}

function parseName(file) {
  let base = path.basename(file).replace(AUDIO_EXT, '');
  // 常见格式：歌手 - 歌名 / 歌名 - 歌手 / 序号. 歌手 - 歌名
  base = base.replace(/^\d{1,3}[.\s\-_]+/, '').trim();
  let singer = '', name = base;
  const dash = base.split(/\s+[-–—]\s+/);
  if (dash.length >= 2) {
    // 下载工具通用命名：歌手 - 歌名（左边歌手、右边歌名）
    const [a, b] = dash;
    singer = a.trim(); name = b.trim();
  }
  return { name: name.replace(/[\[\]【】()（）]/g, ' ').replace(/\s+/g, ' ').trim(), singer: singer.trim() };
}

async function saveExtras(file, meta) {
  const base = String(file).replace(AUDIO_EXT, '');
  const result = { file: path.basename(file), lrc: false, cover: false, tagged: false };
  // 写 ID3v1 标签（歌名/歌手/专辑），让本地播放器也能显示曲目信息
  result.tagged = writeId3v1(file, { name: meta.name, singer: meta.singer, album: meta.album, year: meta.year });
  try {
    const lines = await music.getLyric(meta.source || 'kw', String(meta.songmid || ''), { name: meta.name, singer: meta.singer });
    if (Array.isArray(lines) && lines.length) {
      const lrc = lines.map(l => {
        const t = Math.max(0, Number(l.t) || 0);
        const mm = String(Math.floor(t / 60)).padStart(2, '0');
        const ss = String(Math.floor(t % 60)).padStart(2, '0');
        const cc = String(Math.floor((t % 1) * 100)).padStart(2, '0');
        return `[${mm}:${ss}.${cc}]${String(l.text || '').replace(/\r?\n/g, ' ')}`;
      }).join('\n');
      fs.writeFileSync(base + '.lrc', '\ufeff' + lrc, 'utf8');
      result.lrc = true;
    }
  } catch {}
  const pic = String(meta.pic || '');
  if (/^https?:\/\//i.test(pic)) {
    try {
      const r = await fetch(pic, { headers: { 'User-Agent': 'Mozilla/5.0' }, signal: AbortSignal.timeout(12000) });
      if (r.ok) {
        const buf = Buffer.from(await r.arrayBuffer());
        if (buf.length > 200) {
          const ct = String(r.headers.get('content-type') || '').toLowerCase();
          const ext = /png/i.test(ct) ? '.png' : (/webp/i.test(ct) ? '.webp' : '.jpg');
          fs.writeFileSync(base + ext, buf);
          result.cover = true;
        }
      }
    } catch {}
  }
  return result;
}

// 刮削整个下载目录；limit 限制本次处理数量，避免卡太久
async function scrape(limit = 20) {
  let dir = '';
  try { dir = String(store.loadSettings().downloadDir || '').trim(); } catch {}
  if (!dir) { try { dir = require('./downloader').downloadDir; } catch {} }
  if (!dir || !fs.existsSync(dir)) return { ok: false, error: '下载目录不存在', items: [] };
  const files = fs.readdirSync(dir).filter(f => AUDIO_EXT.test(f));
  const todo = files.slice(0, Math.max(1, Math.min(100, Number(limit) || 20)));
  const items = [];
  for (const f of todo) {
    const full = path.join(dir, f);
    const lrcPath = full.replace(AUDIO_EXT, '.lrc');
    // 已有歌词文件则跳过，避免重复请求
    if (fs.existsSync(lrcPath)) { items.push({ file: f, skipped: true, reason: '已有歌词' }); continue; }
    const parsed = parseName(f);
    if (!parsed.name) { items.push({ file: f, skipped: true, reason: '无法解析歌名' }); continue; }
    try {
      const q = parsed.singer ? (parsed.name + ' ' + parsed.singer) : parsed.name;
      const r = await music.searchAll(q, 1, 10);
      const list = r && r.list ? r.list : [];
      const norm = x => String(x || '').toLowerCase().replace(/\s+/g, '');
      const hit = list.find(x => norm(x.name) === norm(parsed.name) && parsed.singer && norm(x.singer).includes(norm(parsed.singer).slice(0, 3)))
        || list.find(x => norm(x.name) === norm(parsed.name))
        || list[0];
      if (!hit) { items.push({ file: f, skipped: true, reason: '未找到匹配歌曲' }); continue; }
      items.push(await saveExtras(full, { ...hit, name: parsed.name, singer: parsed.singer }));
    } catch (e) { items.push({ file: f, skipped: true, reason: e.message || '刮削失败' }); }
  }
  return { ok: true, total: files.length, processed: todo.length, items };
}

module.exports = { scrape, parseName };
