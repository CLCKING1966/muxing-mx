'use strict';
/* 本机设备身份：deviceId + 邀请码（配对令牌） */
const fs = require('fs');
const path = require('path');
const crypto = require('crypto');
const store = require('./store');
const FILE = path.join(store.DATA_DIR, 'sync-identity.json');
const INVITE_FILE = path.join(store.DATA_DIR, 'sync-invite.json');
const ALPHABET = 'ABCDEFGHJKLMNPQRSTUVWXYZ23456789'; // 去掉 0/O/1/I 等易混字符

function genCode() {
  const b = crypto.randomBytes(6);
  let s = '';
  for (let i = 0; i < 6; i++) s += ALPHABET[b[i] % ALPHABET.length];
  return 'MX-' + s;
}
function saveInvite(code) {
  try { fs.mkdirSync(store.DATA_DIR, { recursive: true }); fs.writeFileSync(INVITE_FILE, JSON.stringify({ code }, null, 2), 'utf8'); } catch {}
}
// 邀请码独立持久化：升级/重装/同步绝不重置，只有用户主动点「重置邀请码」才换
function readInvite() {
  try {
    const d = JSON.parse(fs.readFileSync(INVITE_FILE, 'utf8'));
    if (d && /^MX-[A-Z2-9]{6}$/.test(d.code)) return d.code;
  } catch {}
  // 仅桌面端把旧版 sync-identity.json 的码迁移为永久固定码；
  // 移动端绝不继承打包时拷入的其它端邀请码，每台机器首次启动生成唯一且不可更换的码
  if (runtimeTag() === 'desktop') {
    try {
      const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
      if (d && /^MX-[A-Z2-9]{6}$/.test(d.code)) { saveInvite(d.code); return d.code; }
    } catch {}
  }
  const c = genCode(); saveInvite(c); return c;
}
function defaultName() {
  try { return require('os').hostname().slice(0, 24) || '幕星设备'; } catch { return '幕星设备'; }
}
function write(d) {
  fs.mkdirSync(store.DATA_DIR, { recursive: true });
  fs.writeFileSync(FILE, JSON.stringify(d, null, 2), 'utf8');
  if (d && /^MX-[A-Z2-9]{6}$/.test(d.code)) saveInvite(d.code);
}
function runtimeTag() {
  if (typeof window !== 'undefined' && window.__mxNativeGlass) return 'ios';
  if (typeof window !== 'undefined' && window.MXNative) return 'android';
  return 'desktop';
}
function read() {
  const tag = runtimeTag();
  try {
    const d = JSON.parse(fs.readFileSync(FILE, 'utf8'));
    // 身份有效 = 同一台机器：沿用本机身份与专属邀请码；顺手修复邀请码镜像
    if (d && d.deviceId && /^MX-[A-Z2-9]{6}$/.test(d.code)
        && (tag === 'desktop' ? (!d.platform || d.platform === 'desktop') : d.platform === tag)) {
      saveInvite(d.code);
      return d;
    }
  } catch {}
  // 换机 / 首次启动 / 打包拷入或旧包残留的异机身份：清掉旧身份与旧码，自动生成全新专属码
  try { fs.unlinkSync(FILE); } catch {}
  try { fs.unlinkSync(INVITE_FILE); } catch {}
  const nm = tag === 'ios' ? 'iPhone' : tag === 'android' ? 'Android' : defaultName();
  const d = { deviceId: crypto.randomUUID(), deviceName: nm, code: genCode(), platform: tag, createdAt: new Date().toISOString() };
  write(d);
  return d;
}
function resetCode() { return read(); } /* 邀请码永久固定，禁止自动或手动重置 */
function setName(name) {
  const d = read();
  d.deviceName = String(name || '').trim().slice(0, 24) || defaultName();
  write(d);
  return d;
}
module.exports = { read, write, resetCode, setName, genCode };
