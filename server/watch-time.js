'use strict';
/* 观影时间：毫秒级精确累计，按设备分片存储（同步幂等、不重复累加），无编辑/清零接口 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const identity = require('./identity');
const FILE = path.join(store.DATA_DIR, 'watch-time.json');
const MAX_ADD_MS = 30000;
const empty = () => ({ totalMs: 0, daily: {}, shards: {}, updatedAt: '' });
const localId = () => identity.read().deviceId;

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...empty(), ...d, daily: d.daily || {}, shards: d.shards || {} };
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
function recalc(d) {
  if (!d.shards || !Object.keys(d.shards).length) {
    d.shards = { [localId()]: { totalMs: d.totalMs || 0, daily: d.daily || {} } };
  }
  let total = 0; const daily = {};
  for (const sh of Object.values(d.shards)) {
    total += Number(sh && sh.totalMs) || 0;
    for (const [day, v] of Object.entries((sh && sh.daily) || {})) daily[day] = (daily[day] || 0) + (Number(v) || 0);
  }
  d.totalMs = total; d.daily = daily;
  return d;
}
function add(ms) {
  const n = Math.round(Number(ms));
  if (!Number.isFinite(n) || n <= 0 || n > MAX_ADD_MS) throw new Error('无效观影时长');
  const d = recalc(read());
  const sh = d.shards[localId()] ||= { totalMs: 0, daily: {} };
  sh.totalMs = (sh.totalMs || 0) + n;
  const day = dayKey();
  sh.daily[day] = (sh.daily[day] || 0) + n;
  write(recalc(d));
  return { totalMs: d.totalMs, todayMs: d.daily[day] };
}
function mergeFromVault(pkg) {
  const total = Math.round(Number(pkg && pkg.totalMs) || 0);
  if (total <= 0) return { addedMs: 0 };
  const d = recalc(read());
  d.shards['vault-' + Date.now()] = { totalMs: total, daily: (pkg && pkg.daily) || {} };
  write(recalc(d));
  return { addedMs: total };
}
function replaceShard(deviceId, shard) {
  const d = recalc(read());
  const id = String(deviceId || '').slice(0, 80);
  if (!id) throw new Error('缺少设备 ID');
  d.shards[id] = { totalMs: Math.max(0, Number(shard && shard.totalMs) || 0), daily: (shard && shard.daily) || {} };
  write(recalc(d));
  return summary();
}
function getShard(deviceId) { return recalc(read()).shards[String(deviceId || '')] || null; }
function allShards() { return recalc(read()).shards; }
function summary() {
  const d = recalc(read());
  return { totalMs: d.totalMs, todayMs: d.daily[dayKey()] || 0, updatedAt: d.updatedAt };
}
module.exports = { read, write, recalc, add, mergeFromVault, replaceShard, getShard, allShards, summary, dayKey, MAX_ADD_MS };
