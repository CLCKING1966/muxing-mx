'use strict';
/* 免责声明确认记录：签署一次永久免弹；CONFIG_DIR 持久目录与主数据目录双写防清空 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const identity = require('./identity');
const FILE = path.join(store.CONFIG_DIR, 'agreement.json');
const LEGACY = path.join(store.DATA_DIR, 'agreement.json');
const AGREEMENT_VERSION = 'v1.0';

function loadOne(f) {
  try { return JSON.parse(fs.readFileSync(f, 'utf8')); } catch { return null; }
}
function read() {
  const d = loadOne(FILE) || loadOne(LEGACY) || {};
  return {
    signed: !!(d && d.signed && (!d.version || d.version === AGREEMENT_VERSION)),
    version: (d && d.version) || '',
    at: (d && d.at) || '',
    lastAt: (d && d.lastAt) || d.at || '',
    confirmCount: Number(d && d.confirmCount) || 0,
    appVersion: (d && d.appVersion) || '',
    deviceId: (d && d.deviceId) || ''
  };
}
function sign() {
  const cur = read();
  const now = new Date().toISOString();
  const d = {
    signed: true,
    version: AGREEMENT_VERSION,
    at: cur.at || now,
    lastAt: now,
    confirmCount: cur.confirmCount + 1,
    appVersion: require('../package.json').version,
    deviceId: identity.read().deviceId
  };
  for (const f of [FILE, LEGACY]) {
    try {
      fs.mkdirSync(path.dirname(f), { recursive: true });
      fs.writeFileSync(f, JSON.stringify(d, null, 2), 'utf8');
    } catch {}
  }
  return d;
}
module.exports = { read, sign, AGREEMENT_VERSION };
