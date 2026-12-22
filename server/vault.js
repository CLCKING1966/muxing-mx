'use strict';
/**
 * 加密私人档案（.mxvault）——跨设备迁移用户全部私人数据
 * 格式（二进制）：magic(8) + salt(16) + iv(12) + authTag(16) + ciphertext
 * 加密：PBKDF2(password, salt, 210000, sha256) → AES-256-GCM
 * 密码不存文件；忘记密码无法恢复（导出界面会警告）
 */
const crypto = require('crypto');
const fs = require('fs');
const path = require('path');
const store = require('./store');

const MAGIC = Buffer.from('MXVAULT1', 'ascii');
const SALT_LEN = 16, IV_LEN = 12, TAG_LEN = 16, ITER = 210000;
const DATA_DIR = store.DATA_DIR;

function deriveKey(password, salt) {
  return crypto.pbkdf2Sync(String(password), salt, ITER, 32, 'sha256');
}
function readJson(name, fallback) {
  try { return JSON.parse(fs.readFileSync(path.join(DATA_DIR, name), 'utf8')); } catch { return fallback; }
}

// 精确到秒的导出时间（本地时间，带时区）
function stampSecond(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}
function fileStamp(d = new Date()) {
  const p = n => String(n).padStart(2, '0');
  return `${d.getFullYear()}${p(d.getMonth() + 1)}${p(d.getDate())}_${p(d.getHours())}${p(d.getMinutes())}${p(d.getSeconds())}`;
}

// 打包全部用户数据（含所有用户改动过的设置）
function collect() {
  const settings = store.loadSettings() || {};
  const pkg = {
    exportedAt: stampSecond(),          // 精确到秒
    appVersion: require('../package.json').version,
    favorites: readJson('favorites.json', []),
    playlists: readJson('playlists.json', []),
    history: readJson('history.json', []),
    profile: settings.profile || { name: '', avatar: '' },
    listenTime: require('./listen-time').read(), // 听歌时间随档案导出（只读、只累加）
    watchTime: require('./watch-time').read(),   // 观影时间随档案导出（只读、只累加）
    settings: settings,                 // 全部设置（用户改动过的都在里面）
    prefs: settings._prefs || null       // 前端偏好若服务端有镜像则带上
  };
  return pkg;
}

function encrypt(pkg, password) {
  if (!password || String(password).length < 4) throw new Error('密码至少 4 位');
  const salt = crypto.randomBytes(SALT_LEN);
  const iv = crypto.randomBytes(IV_LEN);
  const key = deriveKey(password, salt);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  const plain = Buffer.from(JSON.stringify(pkg), 'utf8');
  const ct = Buffer.concat([cipher.update(plain), cipher.final()]);
  const tag = cipher.getAuthTag();
  return Buffer.concat([MAGIC, salt, iv, tag, ct]);
}

function decrypt(buf, password) {
  const b = Buffer.isBuffer(buf) ? buf : Buffer.from(buf);
  const head = SALT_LEN + IV_LEN + TAG_LEN;
  if (b.length < MAGIC.length + head) throw new Error('档案文件损坏或格式不对');
  if (b.subarray(0, MAGIC.length).compare(MAGIC) !== 0) throw new Error('不是幕星私人档案文件');
  const salt = b.subarray(MAGIC.length, MAGIC.length + SALT_LEN);
  const iv = b.subarray(MAGIC.length + SALT_LEN, MAGIC.length + SALT_LEN + IV_LEN);
  const tag = b.subarray(MAGIC.length + SALT_LEN + IV_LEN, MAGIC.length + head);
  const ct = b.subarray(MAGIC.length + head);
  const key = deriveKey(password, salt);
  const decipher = crypto.createDecipheriv('aes-256-gcm', key, iv);
  decipher.setAuthTag(tag);
  let plain;
  try { plain = Buffer.concat([decipher.update(ct), decipher.final()]); }
  catch { throw new Error('密码错误，或档案已被篡改'); }
  try { return JSON.parse(plain.toString('utf8')); }
  catch { throw new Error('档案内容损坏'); }
}

// 预览摘要（不写入）
function summary(pkg) {
  return {
    exportedAt: pkg.exportedAt,
    appVersion: pkg.appVersion,
    profileName: (pkg.profile && pkg.profile.name) || '(未设置)',
    hasAvatar: !!(pkg.profile && pkg.profile.avatar),
    favorites: Array.isArray(pkg.favorites) ? pkg.favorites.length : 0,
    playlists: Array.isArray(pkg.playlists) ? pkg.playlists.length : 0,
    history: Array.isArray(pkg.history) ? pkg.history.length : 0,
    settingsKeys: pkg.settings ? Object.keys(pkg.settings).length : 0,
    clientPrefsKeys: pkg.clientPrefs ? Object.keys(pkg.clientPrefs).length : 0,
    listenTimeMs: (pkg.listenTime && pkg.listenTime.totalMs) || 0,
    watchTimeMs: (pkg.watchTime && pkg.watchTime.totalMs) || 0
  };
}

// 按决策应用（decisions: {favorites:'merge'|'replace'|'skip', playlists:..., history:..., settings:..., profile:...}）
function apply(pkg, decisions = {}) {
  const d = k => decisions[k] || 'merge';
  const applied = {};
  const mergeBy = (cur, incoming, keyFn) => {
    const out = Array.isArray(cur) ? cur.slice() : [];
    const idx = new Map(out.map((x, i) => [keyFn(x), i]));
    for (const x of (incoming || [])) {
      const k = keyFn(x);
      if (idx.has(k)) out[idx.get(k)] = x;   // 同名/同 ID 用档案里的（较新）
      else { idx.set(k, out.length); out.push(x); }
    }
    return out;
  };
  const trackKey = x => String(x.songmid || x.id || x.url || x.name || '');
  const listKey = x => String(x.id || x.name || '');

  if (d('favorites') !== 'skip') {
    const cur = readJson('favorites.json', []);
    const val = d('favorites') === 'replace' ? (pkg.favorites || []) : mergeBy(cur, pkg.favorites, trackKey);
    fs.writeFileSync(path.join(DATA_DIR, 'favorites.json'), JSON.stringify(val.slice(0, 500), null, 2), 'utf8');
    applied.favorites = val.length;
  }
  if (d('playlists') !== 'skip') {
    const cur = readJson('playlists.json', []);
    let val;
    if (d('playlists') === 'replace') val = pkg.playlists || [];
    else {
      val = mergeBy(cur, pkg.playlists, listKey);
      // 歌单内曲目也按 ID 合并（同名歌单）
      const byName = new Map((pkg.playlists || []).map(x => [String(x.id || x.name), x]));
      val = val.map(x => {
        const inc = byName.get(String(x.id || x.name));
        if (inc && Array.isArray(inc.tracks)) x.tracks = mergeBy(x.tracks, inc.tracks, trackKey);
        return x;
      });
    }
    fs.writeFileSync(path.join(DATA_DIR, 'playlists.json'), JSON.stringify(val, null, 2), 'utf8');
    applied.playlists = val.length;
  }
  if (d('history') !== 'skip') {
    const cur = readJson('history.json', []);
    const val = d('history') === 'replace' ? (pkg.history || []) : mergeBy(cur, pkg.history, trackKey);
    fs.writeFileSync(path.join(DATA_DIR, 'history.json'), JSON.stringify(val.slice(0, 200), null, 2), 'utf8');
    applied.history = val.length;
  }
  if (d('settings') !== 'skip' && pkg.settings) {
    const cur = store.loadSettings() || {};
    const val = d('settings') === 'replace' ? pkg.settings : Object.assign({}, cur, pkg.settings);
    // 本机特有路径不覆盖，避免换设备后下载目录指向旧机器
    delete val.downloadDir; delete val.ffmpegPath; delete val.ffprobePath; delete val.wySearchApi;
    store.saveSettings(val);
    applied.settings = Object.keys(val).length;
  }
  if (d('profile') !== 'skip' && pkg.profile) {
    const cur = store.loadSettings() || {};
    cur.profile = pkg.profile;
    store.saveSettings(cur);
    applied.profile = pkg.profile.name || '(未设置)';
  }
  // 听歌时间只读不可篡改：导入档案一律只累加合并，不支持 replace / 清零
  if (pkg.listenTime) {
    const r = require('./listen-time').mergeFromVault(pkg.listenTime);
    applied.listenTimeMs = r.addedMs;
  }
  if (pkg.watchTime) {
    const r = require('./watch-time').mergeFromVault(pkg.watchTime);
    applied.watchTimeMs = r.addedMs;
  }
  return applied;
}

module.exports = { collect, encrypt, decrypt, summary, apply, stampSecond, fileStamp, MAGIC };
