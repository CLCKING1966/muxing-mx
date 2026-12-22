'use strict';
/* 听歌时间：毫秒级精确累计，按设备分片存储（同步幂等、不重复累加），无编辑/清零接口 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const identity = require('./identity');
const FILE = path.join(store.DATA_DIR, 'listen-time.json');
const MAX_ADD_MS = 30000;
const MAX_ITEM_MS = 24 * 3600 * 1000;
const empty = () => ({ totalMs: 0, tracks: {}, daily: {}, imports: [], shards: {}, updatedAt: '' });
const localId = () => identity.read().deviceId;

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...empty(), ...d, tracks: d.tracks || {}, daily: d.daily || {}, imports: d.imports || [], shards: d.shards || {} };
  } catch { return empty(); }
}
function write(d) {
  d.updatedAt = new Date().toISOString();
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
}
function dayKey(date = new Date()) {
  return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}`;
}
function keyOf(t) {
  return String((t && t.key) || `${(t && t.singer) || ''}|${(t && t.name) || ''}`).trim().toLowerCase();
}
function newShard() { return { totalMs: 0, tracks: {}, daily: {}, imports: [] }; }
/* 把各设备分片汇总到顶层，保证现有 summary / 档案 / UI 完全兼容 */
function recalc(d) {
  if (!d.shards || !Object.keys(d.shards).length) {
    d.shards = { [localId()]: { totalMs: d.totalMs || 0, tracks: d.tracks || {}, daily: d.daily || {}, imports: d.imports || [] } };
  }
  let total = 0;
  const tracks = {}, daily = {}, imports = [];
  for (const sh of Object.values(d.shards)) {
    total += Number(sh.totalMs) || 0;
    for (const [k, t] of Object.entries(sh.tracks || {})) {
      const ms = Number(t && t.ms) || 0;
      if (ms <= 0) continue;
      const cur = tracks[k] || { ms: 0, name: '', singer: '', album: '' };
      cur.ms += ms;
      cur.name = cur.name || t.name || '';
      cur.singer = cur.singer || t.singer || '';
      cur.album = cur.album || t.album || '';
      tracks[k] = cur;
    }
    for (const [day, v] of Object.entries(sh.daily || {})) daily[day] = (daily[day] || 0) + (Number(v) || 0);
    for (const im of (sh.imports || [])) imports.push(im);
  }
  d.totalMs = total; d.tracks = tracks; d.daily = daily;
  d.imports = imports.sort((a, b) => String(a.at || '').localeCompare(String(b.at || ''))).slice(-20);
  return d;
}
function add(ms, track) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_ADD_MS) throw new Error('无效听歌时长');
  const k = keyOf(track);
  if (!k || k === '|') throw new Error('缺少歌曲信息');
  const d = recalc(read());
  const id = localId();
  const sh = d.shards[id] ||= newShard();
  const t = sh.tracks[k] || { ms: 0, name: '', singer: '', album: '' };
  t.ms += n;
  if (track.name) t.name = String(track.name);
  if (track.singer) t.singer = String(track.singer);
  if (track.album) t.album = String(track.album);
  sh.tracks[k] = t;
  sh.totalMs = (sh.totalMs || 0) + n;
  const day = dayKey();
  sh.daily[day] = (sh.daily[day] || 0) + n;
  write(recalc(d));
  return { totalMs: d.totalMs, todayMs: d.daily[day], trackMs: t.ms };
}
function importRecords(items, source) {
  const d = recalc(read());
  const sh = d.shards[localId()] ||= newShard();
  let added = 0, count = 0;
  for (const it of (Array.isArray(items) ? items : [])) {
    const n = Math.round(Number(it && it.ms));
    if (!Number.isFinite(n) || n <= 0) continue;
    const capped = Math.min(n, MAX_ITEM_MS);
    const k = keyOf(it);
    if (!k || k === '|') continue;
    const t = sh.tracks[k] || { ms: 0, name: '', singer: '', album: '' };
    t.ms += capped;
    if (it.name) t.name = String(it.name);
    if (it.singer) t.singer = String(it.singer);
    sh.tracks[k] = t;
    sh.totalMs = (sh.totalMs || 0) + capped;
    added += capped; count++;
    if (it.playedAt && !Number.isNaN(new Date(it.playedAt).getTime())) {
      const day = dayKey(new Date(it.playedAt));
      sh.daily[day] = (sh.daily[day] || 0) + capped;
    }
  }
  if (count) {
    sh.imports.push({ at: new Date().toISOString(), source: String(source || 'import').slice(0, 40), count, ms: added });
    write(recalc(d));
  }
  return { count, addedMs: added, totalMs: d.totalMs };
}
/* 档案迁移：把档案数据作为独立导入分片，避免与本机重复累加 */
function mergeFromVault(pkg) {
  if (!pkg || typeof pkg !== 'object') return { count: 0, addedMs: 0 };
  const d = recalc(read());
  const parts = (pkg.shards && Object.keys(pkg.shards).length) ? Object.entries(pkg.shards)
    : [['legacy', { totalMs: pkg.totalMs || 0, tracks: pkg.tracks || {}, daily: {}, imports: [] }]];
  let added = 0;
  for (const [k, sh] of parts) {
    const total = Math.round(Number(sh && sh.totalMs) || 0);
    if (total <= 0 && !Object.keys((sh && sh.tracks) || {}).length) continue;
    const id = 'vault-' + String(k).slice(0, 40) + '-' + Date.now();
    d.shards[id] = {
      totalMs: total,
      tracks: (sh && sh.tracks) || {},
      daily: (sh && sh.daily) || {},
      imports: [{ at: new Date().toISOString(), source: 'vault', count: Object.keys((sh && sh.tracks) || {}).length, ms: total }]
    };
    added += total;
  }
  if (added) write(recalc(d));
  return { count: parts.length, addedMs: added };
}
/* 同步用：按设备 ID 幂等替换分片 */
function replaceShard(deviceId, shard) {
  const d = recalc(read());
  const id = String(deviceId || '').slice(0, 80);
  if (!id) throw new Error('缺少设备 ID');
  d.shards[id] = {
    totalMs: Math.max(0, Number(shard && shard.totalMs) || 0),
    tracks: (shard && shard.tracks) || {},
    daily: (shard && shard.daily) || {},
    imports: (shard && shard.imports) || []
  };
  write(recalc(d));
  return summary();
}
function getShard(deviceId) { return recalc(read()).shards[String(deviceId || '')] || null; }
function allShards() { return recalc(read()).shards; }
function summary() {
  const d = recalc(read());
  const top = Object.entries(d.tracks)
    .map(([k, t]) => ({ key: k, name: t.name || k, singer: t.singer || '', album: t.album || '', ms: t.ms || 0 }))
    .filter(x => x.ms > 0).sort((a, b) => b.ms - a.ms).slice(0, 10);
  return {
    totalMs: d.totalMs,
    todayMs: d.daily[dayKey()] || 0,
    trackCount: Object.values(d.tracks).filter(t => t.ms > 0).length,
    top,
    imports: d.imports.slice(-10),
    updatedAt: d.updatedAt
  };
}
module.exports = { read, write, recalc, add, importRecords, mergeFromVault, replaceShard, getShard, allShards, summary, keyOf, dayKey, MAX_ADD_MS };
