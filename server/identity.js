'use strict';
/* 本机设备身份：deviceId + 邀请码（配对令牌） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const FILE = path.join(store.DATA_DIR, 'sync-identity.json');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉 0/O/1/I 等易混字符

function genCode() {
  const b = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[b[i] % ALPHABET.length];
  return 'MX-' + s;
}
function defaultName() {
  try { return require('os').hostname().slice(0, 24) || '幕星设备'; } catch { return '幕星设备'; }
}
function write(d) {
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
}
function read() {
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    // 修复旧版 crypto.randomBytes 无数字索引产生的 MX-undefined 坏身份
    if (d && d.deviceId && d.code && !/undefined|NaN/.test(d.code)) return d;
  } catch {}
  const d = { deviceId: crypto.randomUUID(), deviceName: defaultName(), code: genCode(), createdAt: new Date().toISOString() };
  write(d);
  return d;
}
function resetCode() { const d = read(); d.code = genCode(); write(d); return d; }
function setName(name) {
  const d = read();
  d.deviceName = String(name || '').trim().slice(0, 24) || defaultName();
  write(d);
  return d;
}
module.exports = { read, write, resetCode, setName, genCode };
