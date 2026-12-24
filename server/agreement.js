'use strict';
/* 免责声明确认记录：每次启动均需勾选确认；后端累计确认次数与最近确认时间 */
const fs = require('fs');
const path = require('path');
const store = require('./store');
const identity = require('./identity');
const FILE = path.join(store.DATA_DIR, 'agreement.json');
const AGREEMENT_VERSION = 'v1.0';

function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    return {
      signed: !!(d && d.signed && d.version === AGREEMENT_VERSION),
      version: (d && d.version) || '',
      at: (d && d.at) || '',
      lastAt: (d && d.lastAt) || d.at || '',
      confirmCount: Number(d && d.confirmCount) || 0,
      appVersion: (d && d.appVersion) || '',
      deviceId: (d && d.deviceId) || ''
    };
  } catch { return { signed: false, version: '', at: '', lastAt: '', confirmCount: 0, appVersion: '', deviceId: '' }; }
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
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
  return d;
}
module.exports = { read, sign, AGREEMENT_VERSION };
