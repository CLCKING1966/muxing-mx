'use strict';
/* 多端同步：每个端既是客户端也是服务器，通过邀请码互相访问并合并数据 */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const identity = require('./identity');
const listenTime = require('./listen-time');
const watchTime = require('./watch-time');
const FILE = path.join(store.DATA_DIR, 'sync.json');
const CLIENT_FILE = path.join(store.DATA_DIR, 'client-sync.json');
const DEFAULT_ITEMS = { favorites: true, playlists: true, history: true, musicFav: true, musicHistory: true, listenTime: true, watchTime: true, settings: true, prefs: true };
const SETTINGS_SYNC_KEYS = ['slogans', 'profile', '_prefs'];

const defaultCfg = () => ({ peers: [], autoSync: true, intervalMin: 5, items: { ...DEFAULT_ITEMS }, lastSyncAt: '', log: [] });
function config() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return { ...defaultCfg(), ...d, peers: Array.isArray(d.peers) ? d.peers : [], items: { ...DEFAULT_ITEMS, ...(d.items || {}) }, log: Array.isArray(d.log) ? d.log : [] };
  } catch { return defaultCfg(); }
}
function saveCfg(c) {
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(c, null, 2), 'utf8');
}
function readData(name, fb) { try { return JSON.parse(fs.readFileSync(path.join(store.DATA_DIR, name), 'utf8')); } catch { return fb; } }
function writeData(name, val) { fs.mkdirSync(store.DATA_DIR, { recursive: true }); fs.writeFileSync(path.join(store.DATA_DIR, name), JSON.stringify(val, null, 2), 'utf8'); }
function checkCode(code) { return String(code || '').trim().toUpperCase() === identity.read().code.toUpperCase(); }
/* 端到端一次性验证码：10 分钟有效，配对时必须由另一端填入并核验 */
const CHALLENGE_TTL = 10 * 60 * 1000;
const challenges = new Map();
function createChallenge() {
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[b[i] % chars.length];
  const now = Date.now();
  for (const [k, v] of challenges) if (now - v.at > CHALLENGE_TTL) challenges.delete(k);
  challenges.set(code, { at: now });
  return code;
}
function verifyChallenge(code) {
  const c = String(code || '').trim().toUpperCase();
  const v = challenges.get(c);
  if (!v || Date.now() - v.at > CHALLENGE_TTL) return false;
  challenges.delete(c); // 一次性
  return true;
}
function localIps() {
  const os = require('os');
  const out = [];
  for (const [name, list] of Object.entries(os.networkInterfaces())) {
    for (const it of (list || [])) {
      if (it.family !== 'IPv4' || it.internal) continue;
      if (String(it.address).startsWith('169.254.')) continue;
      out.push({ name, address: it.address });
    }
  }
  return out;
}
function safeUrl(u) {
  try { const x = new URL(String(u || '')); if (!['http:', 'https:'].includes(x.protocol)) throw new Error('bad'); return x.origin.replace(/\/$/, ''); }
  catch { throw new Error('设备地址格式不对，应形如 http://192.168.1.10:8787'); }
}
async function httpJson(url, opts = {}) {
  const r = await fetch(url, { ...opts, signal: AbortSignal.timeout(opts.timeout || 8000) });
  const j = await r.json().catch(() => ({}));
  if (!r.ok || j.ok === false) throw new Error(j.error || ('HTTP ' + r.status));
  return j;
}
function mergeArrayByKey(cur, inc, keyFn) {
  const out = Array.isArray(cur) ? cur.slice() : [];
  const idx = new Map(out.map((x, i) => [keyFn(x), i]));
  for (const x of (Array.isArray(inc) ? inc : [])) {
    const k = keyFn(x);
    if (!k) continue;
    if (idx.has(k)) {
      const old = out[idx.get(k)];
      const ot = Date.parse(old.updatedAt || old.addedAt || old.ts || 0) || 0;
      const nt = Date.parse(x.updatedAt || x.addedAt || x.ts || 0) || 0;
      out[idx.get(k)] = nt >= ot ? { ...old, ...x } : { ...x, ...old };
    } else { idx.set(k, out.length); out.push(x); }
  }
  return out;
}
function buildPayload(items = config().items) {
  const p = {};
  if (items.favorites) p.favorites = readData('favorites.json', []);
  if (items.playlists) p.playlists = readData('playlists.json', []);
  if (items.history) p.history = readData('history.json', []);
  if (items.listenTime) p.listenTime = listenTime.allShards();
  if (items.watchTime) p.watchTime = watchTime.allShards();
  if (items.settings) {
    const s = store.loadSettings() || {}, pick = {};
    for (const k of SETTINGS_SYNC_KEYS) if (s[k] !== undefined) pick[k] = s[k];
    p.settings = pick;
  }
  const cs = readData('client-sync.json', {});
  if (items.musicFav && cs['vh-music-fav'] !== undefined) p.musicFav = cs['vh-music-fav'];
  if (items.musicHistory && cs['vh-music-history'] !== undefined) p.musicHistory = cs['vh-music-history'];
  if (items.prefs && cs['vh-prefs'] !== undefined) p.prefs = cs['vh-prefs'];
  return p;
}
function mergePayload(p, items = config().items) {
  if (!p || typeof p !== 'object') return [];
  const applied = [];
  const myId = identity.read().deviceId;
  if (items.favorites && Array.isArray(p.favorites)) {
    writeData('favorites.json', mergeArrayByKey(readData('favorites.json', []), p.favorites, x => String(x.key || x.link || x.title || x.id || '')));
    applied.push('影视收藏');
  }
  if (items.playlists && Array.isArray(p.playlists)) {
    writeData('playlists.json', mergeArrayByKey(readData('playlists.json', []), p.playlists, x => String(x.id || x.name || '')));
    applied.push('歌单');
  }
  if (items.history && Array.isArray(p.history)) {
    writeData('history.json', mergeArrayByKey(readData('history.json', []), p.history, x => String(x.key || x.link || x.title || '')));
    applied.push('观看历史');
  }
  if (items.listenTime && p.listenTime && typeof p.listenTime === 'object') {
    for (const [id, sh] of Object.entries(p.listenTime)) {
      if (id !== myId) listenTime.replaceShard(id, sh);
    }
    applied.push('听歌时间');
  }
  if (items.watchTime && p.watchTime && typeof p.watchTime === 'object') {
    for (const [id, sh] of Object.entries(p.watchTime)) {
      if (id !== myId) watchTime.replaceShard(id, sh);
    }
    applied.push('观影时间');
  }
  if (items.settings && p.settings && typeof p.settings === 'object') {
    const cur = store.loadSettings() || {};
    for (const k of SETTINGS_SYNC_KEYS) {
      if (p.settings[k] === undefined) continue;
      if (k === '_prefs' && typeof p.settings[k] === 'object' && typeof cur[k] === 'object') cur[k] = { ...cur[k], ...p.settings[k] };
      else cur[k] = p.settings[k];
    }
    store.saveSettings(cur);
    applied.push('设置');
  }
  const cs = readData('client-sync.json', {});
  let csChanged = false;
  for (const [k, field, label] of [['musicFav', 'vh-music-fav', '音乐收藏'], ['musicHistory', 'vh-music-history', '音乐历史'], ['prefs', 'vh-prefs', '偏好']]) {
    const inc = p[k];
    if (inc === undefined) continue;
    if (field === 'vh-prefs') {
      if (inc && typeof inc === 'object' && !Array.isArray(inc) && cs[field] && typeof cs[field] === 'object') cs[field] = { ...cs[field], ...inc };
      else cs[field] = inc;
    } else if (Array.isArray(inc)) {
      const seen = new Set((cs[field] || []).map(x => String(x.key || x.songmid || x.id || x.name || '')));
      const merged = (cs[field] || []).slice();
      for (const x of inc) {
        const k = String(x.key || x.songmid || x.id || x.name || '');
        if (!seen.has(k)) { seen.add(k); merged.push(x); }
      }
      cs[field] = merged.slice(0, 300);
    } else cs[field] = inc;
    csChanged = true; applied.push(label);
  }
  if (csChanged) writeData('client-sync.json', cs);
  return applied;
}
function upsertPeer(c, peer) {
  const i = c.peers.findIndex(x => x.deviceId === peer.deviceId);
  if (i >= 0) c.peers[i] = { ...c.peers[i], ...peer };
  else c.peers.push(peer);
  saveCfg(c);
  return c.peers[i >= 0 ? i : c.peers.length - 1];
}
async function pair({ url, code, name, selfUrl, verifyCode }) {
  const base = safeUrl(url);
  const my = identity.read();
  const hello = await httpJson(base + '/api/sync/hello?code=' + encodeURIComponent(code));
  if (hello.deviceId === my.deviceId) throw new Error('不能连接本机，请填另一台设备的地址');
  // 端到端一次性验证码：由对方生成并浮现，本端必须填入且 10 分钟内有效
  if (!verifyCode) throw new Error('请填写对方设备浮现的验证码');
  try {
    await httpJson(base + '/api/sync/verify?code=' + encodeURIComponent(code), {
      method: 'POST', headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ verifyCode })
    });
  } catch { throw new Error('验证码不对、已使用或超过 10 分钟，请让对方重新生成'); }
  const c = config();
  const peer = upsertPeer(c, {
    deviceId: hello.deviceId, name: String(name || hello.deviceName || '未命名设备').slice(0, 24),
    url: base, code: String(code).trim().toUpperCase(), lastSync: ''
  });
  // 反向把本机登记到对方（best-effort，对方不可达时本机仍可主动同步）
  if (selfUrl) {
    try {
      await httpJson(base + '/api/sync/peer-add?code=' + encodeURIComponent(code), {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ deviceId: my.deviceId, deviceName: my.deviceName, url: safeUrl(selfUrl) })
      });
    } catch {}
  }
  let syncResult = null;
  try { syncResult = await syncPeer(peer.deviceId); } catch {}
  return { peer, syncResult, peers: config().peers };
}
async function syncPeer(deviceId) {
  const c = config(), peer = c.peers.find(x => x.deviceId === deviceId);
  if (!peer) throw new Error('设备未配对');
  const my = identity.read();
  const q = 'code=' + encodeURIComponent(peer.code) + '&deviceId=' + encodeURIComponent(my.deviceId);
  const p1 = await httpJson(peer.url + '/api/sync/payload?' + q);
  const a1 = mergePayload(p1.payload || p1, c.items);
  const p2 = await httpJson(peer.url + '/api/sync/push?code=' + encodeURIComponent(peer.code), {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({ deviceId: my.deviceId, deviceName: my.deviceName, payload: buildPayload(c.items) })
  });
  const a2 = mergePayload(p2.payload || {}, c.items);
  const items = [...new Set([...a1, ...a2])];
  const at = new Date().toISOString();
  const cc = config();
  const pp = cc.peers.find(x => x.deviceId === deviceId);
  if (pp) pp.lastSync = at;
  cc.lastSyncAt = at;
  cc.log.unshift({ at, device: peer.name, items });
  cc.log = cc.log.slice(0, 20);
  saveCfg(cc);
  return { device: peer.name, items, at };
}
async function syncAll() {
  const c = config(), results = [], errors = [];
  for (const p of c.peers) {
    try { results.push(await syncPeer(p.deviceId)); } catch (e) { errors.push({ device: p.name, error: e.message }); }
  }
  return { results, errors };
}
function startAutoSync() {
  setInterval(() => {
    const c = config();
    if (c.autoSync && c.peers.length) syncAll().catch(() => {});
  }, Math.max(1, Number(config().intervalMin) || 5) * 60 * 1000);
}
module.exports = {
  config, saveCfg, checkCode, createChallenge, verifyChallenge, localIps, safeUrl, buildPayload, mergePayload,
  pair, syncPeer, syncAll, startAutoSync, upsertPeer,
  readClientState: () => readData('client-sync.json', {}),
  mergeClientState: (obj) => {
    const cs = readData('client-sync.json', {});
    writeData('client-sync.json', { ...cs, ...(obj || {}) });
    return readData('client-sync.json', {});
  }
};
