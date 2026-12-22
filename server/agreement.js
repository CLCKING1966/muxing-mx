'use strict';
/* 免责声明签署记录：首次启动必须签署，签后永久记录，不提供撤销/修改接口 */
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
      appVersion: (d && d.appVersion) || '',
      deviceId: (d && d.deviceId) || ''
    };
  } catch { return { signed: false, version: '', at: '', appVersion: '', deviceId: '' }; }
}
function sign() {
  const cur = read();
  if (cur.signed) return cur; // 已签署不覆盖，保留首次签署时间
  const d = {
    signed: true,
    version: AGREEMENT_VERSION,
    at: new Date().toISOString(),
    appVersion: require('../package.json').version,
    deviceId: identity.read().deviceId
  };
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
  return d;
}
module.exports = { read, sign, AGREEMENT_VERSION };
