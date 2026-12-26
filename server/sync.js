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
const SETTINGS_SYNC_KEYS = ['slogans', 'profile', '_prefs', 'theme'];

/* 防御：_prefs 曾被 { ...字符串 } 展开成百万级数字键，导致同步 payload 膨胀到 25MB 并全线超时；
   解析出被拆散的原始偏好 JSON 并自愈落盘，同时杜绝字符串再次被展开 */
function parseFirstJsonObject(str) {
  let depth = 0, inStr = false, esc = false;
  for (let i = 0; i < str.length; i++) {
    const c = str[i];
    if (inStr) { if (esc) esc = false; else if (c === '\\') esc = true; else if (c === '"') inStr = false; continue; }
    if (c === '"') inStr = true;
    else if (c === '{') depth++;
    else if (c === '}' && --depth === 0) { try { return JSON.parse(str.slice(0, i + 1)); } catch { return null; } }
  }
  return null;
}
function sanitizePrefs(v) {
  if (!v) return {};
  if (typeof v === 'string') {
    if (v.length > 200 && v.trim().startsWith('{')) {
      const obj = parseFirstJsonObject(v);
      return obj && typeof obj === 'object' ? sanitizePrefs(obj) : {};
    }
    try { return sanitizePrefs(JSON.parse(v)); } catch { return {}; }
  }
  if (Array.isArray(v) || typeof v !== 'object') return {};
  const keys = Object.keys(v), digits = keys.filter(k => /^\d+$/.test(k));
  const out = {};
  for (const k of keys) if (!/^\d+$/.test(k)) out[k] = v[k];
  if (digits.length >= 100) {
    digits.sort((a, b) => Number(a) - Number(b));
    const restored = parseFirstJsonObject(digits.map(k => String(v[k])).join(''));
    if (restored && typeof restored === 'object' && !Array.isArray(restored)) return { ...restored, ...out };
    return out;
  }
  for (const [k, val] of Object.entries(out)) {
    if (typeof val === 'string' && val.length > 200 && val.trim().startsWith('{')) {
      const obj = sanitizePrefs(val);
      if (Object.keys(obj).length) out[k] = obj;
    }
  }
  return out;
}
function mergePrefsByTime(local, inc) {
  const a = sanitizePrefs(local), b = sanitizePrefs(inc);
  const ta = Number(a._mxPrefsAt) || 0, tb = Number(b._mxPrefsAt) || 0;
  if (tb > ta) return { ...a, ...b };
  if (tb < ta) return { ...b, ...a };
  const out = { ...a };
  for (const [k, v] of Object.entries(b)) {
    if (v === '' || v === null || v === undefined) continue;
    out[k] = (v && typeof v === 'object' && !Array.isArray(v) && out[k] && typeof out[k] === 'object')
      ? { ...out[k], ...v } : v;
  }
  return out;
}
function selfHealPrefs() {
  try {
    const s = store.loadSettings() || {};
    if (!s._prefs) return;
    const dirty = typeof s._prefs === 'string' ||
      (s._prefs && typeof s._prefs === 'object' && Object.keys(s._prefs).filter(k => /^\d+$/.test(k)).length >= 100);
    if (!dirty) return;
    const clean = sanitizePrefs(s._prefs);
    store.saveSettings({ ...s, _prefs: clean });
    console.log('[sync] 已自愈膨胀的 _prefs 设置');
  } catch {}
}


const defaultCfg = () => ({ peers: [], autoSync: true, intervalMin: 1, items: { ...DEFAULT_ITEMS }, lastSyncAt: '', log: [] });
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
const CH_FILE = path.join(store.DATA_DIR, 'sync-challenges.json');
function loadChallenges() {
  const m = new Map();
  try {
    const d = JSON.parse(fs.readFileSync(CH_FILE, 'utf8')) || {};
    const now = Date.now();
    for (const [k, v] of Object.entries(d)) if (v && now - v.at <= CHALLENGE_TTL) m.set(k, v);
  } catch {}
  return m;
}
function saveChallenges(m) {
  try { fs.mkdirSync(store.DATA_DIR, { recursive: true }); fs.writeFileSync(CH_FILE, JSON.stringify(Object.fromEntries(m)), 'utf8'); } catch {}
}
function createChallenge() {
  const m = loadChallenges();
  const chars = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789';
  const b = crypto.randomBytes(6);
  let code = '';
  for (let i = 0; i < 6; i++) code += chars[b[i] % chars.length];
  m.set(code, { at: Date.now() });
  saveChallenges(m);
  return code;
}
function verifyChallenge(code) {
  const c = String(code || '').trim().toUpperCase();
  const m = loadChallenges();
  const v = m.get(c);
  if (!v || Date.now() - v.at > CHALLENGE_TTL) return false;
  m.delete(c); // 一次性
  saveChallenges(m);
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
  // 兜底：网卡只暴露回环/APIPA 时允许 MX_LAN_IP 显式指定，避免同步页空白无从配对
  if (!out.length && /^\d+\.\d+\.\d+\.\d+$/.test(process.env.MX_LAN_IP || '')) {
    out.push({ name: '手动指定', address: process.env.MX_LAN_IP });
  }
  return out;
}
function safeUrl(u) {
  try {
    const x = new URL(String(u || ''));
    if (!['http:', 'https:'].includes(x.protocol)) throw new Error('bad');
    const host = String(x.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    if (host === 'localhost' || host === '0.0.0.0' || host === '::1' || /^127\./.test(host)) {
      throw new Error('不能填本机地址 http://localhost:' + x.port + '，请填对方电脑或 NAS 的局域网 IP（如 http://192.168.1.10:8787）');
    }
    return x.origin.replace(/\/$/, '');
  } catch (e) {
    if (e && /不能填本机地址/.test(e.message)) throw e;
    throw new Error('设备地址格式不对，应形如 http://192.168.1.10:8787');
  }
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
  selfHealPrefs();
  const p = {};
  if (items.favorites) p.favorites = readData('favorites.json', []);
  if (items.playlists) p.playlists = readData('playlists.json', []);
  if (items.history) p.history = readData('history.json', []);
  if (items.listenTime) p.listenTime = listenTime.allShards();
  if (items.watchTime) p.watchTime = watchTime.allShards();
  if (items.settings) {
    const s = store.loadSettings() || {}, pick = {};
    for (const k of SETTINGS_SYNC_KEYS) if (s[k] !== undefined) pick[k] = (k === '_prefs' ? sanitizePrefs(s[k]) : s[k]);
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
    const incAt = Number((p.settings._prefs && p.settings._prefs._mxPrefsAt) || 0);
    const curAt = Number((cur._prefs && cur._prefs._mxPrefsAt) || 0);
    for (const k of SETTINGS_SYNC_KEYS) {
      if (p.settings[k] === undefined) continue;
      if (k === '_prefs') cur[k] = mergePrefsByTime(cur[k], p.settings[k]);
      else if (k === 'theme') { if (incAt >= curAt || !curAt) cur[k] = p.settings[k]; }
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
      cs[field] = mergePrefsByTime(cs[field], inc);
      // 外观偏好同步落盘到 settings._prefs，接收端刷新页面即恢复字体颜色/主题色等全部设置
      try {
        const sv = store.loadSettings() || {};
        store.saveSettings({ ...sv, _prefs: mergePrefsByTime(sv._prefs, cs[field]) });
      } catch {}
      if (!applied.includes('外观设置')) applied.push('外观设置');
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
async function pair({ url, code, name, selfUrl, selfCode, verifyCode }) {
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
        body: JSON.stringify({ deviceId: my.deviceId, deviceName: my.deviceName, url: safeUrl(selfUrl), code: String(selfCode || my.code || '') })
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
  // 被动同步设备（如 iOS）没有可被本机直连的 http 地址，跳过主动请求，由对方定时推送
  if (!peer.url) return { device: peer.name, skipped: true, reason: '由对方主动同步', items: [], at: new Date().toISOString() };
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
    if (!p.url) continue; // 被动同步设备（如 iOS）由对方主动连接，本机无需主动发起
    try { results.push(await syncPeer(p.deviceId)); } catch (e) { errors.push({ device: p.name, deviceId: p.deviceId, error: e.message }); }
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
