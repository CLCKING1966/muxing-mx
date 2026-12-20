'use strict';
/**
 * 星海音乐官方播放链接 API（服务端独立模块）
 * 只做一件事：source + songmid + quality -> 官方播放直链
 *
 * 遵守文档《星海音乐-播放链接API接入文档》八条规范：
 *  ① 同 device_id ≤5 QPS（令牌间隔 200ms）
 *  ② 401/4103 立即重领 token 重试一次；502/503 退避 2 秒重试一次（不循环）
 *  ③ 不长期缓存 url（带时效签名）——本模块不缓存 url，只缓存 token
 *  ④ 不转发音频流：只返回 url，交客户端直连播放
 *  ⑤ 来源标注在前端关于页/鸣谢块
 * token：5 分钟过期、绑 device_id + 签发 IP，>240s 主动重领
 */
const crypto = require('crypto');

const BASE = 'https://yy.kxwa.top/lx/api/';
const TOKEN_URL = 'https://yy.kxwa.top/lx/api/token.php';
const TOKEN_TTL = 240 * 1000;
const deviceId = 'muxing-' + (() => {
  try { return crypto.createHash('md5').update(require('os').hostname() + require('path').join(__dirname, '..')).digest('hex').slice(0, 12); }
  catch { return 'desktop'; }
})();

let token = '', tokenAt = 0, tokenPromise = null;
let lastReqAt = 0;
const slot = () => {
  const wait = Math.max(0, 200 - (Date.now() - lastReqAt));
  lastReqAt = Date.now() + wait;
  return wait ? new Promise(r => setTimeout(r, wait)) : Promise.resolve();
};

async function request(url, timeout = 9000) {
  await slot();
  const r = await fetch(url, { headers: { 'User-Agent': 'lx-music', 'X-Client': 'LX-Music-Mobile' }, signal: AbortSignal.timeout(timeout) });
  let body = {};
  try { body = await r.json(); } catch {}
  return { status: r.status, body };
}

async function ensureToken(force = false) {
  if (!force && token && Date.now() - tokenAt < TOKEN_TTL) return token;
  if (!tokenPromise) {
    tokenPromise = (async () => {
      try {
        const r = await request(TOKEN_URL + '?device_id=' + encodeURIComponent(deviceId), 6000);
        const tk = r.body && r.body.data && r.body.data.token;
        if (typeof tk === 'string' && tk) { token = tk; tokenAt = Date.now(); return tk; }
      } catch {}
      return '';
    })();
  }
  const tk = await tokenPromise; tokenPromise = null;
  return tk;
}

// 各平台音质上限（文档）：wy 全档、kw 最高 flac、kg 最高 hires 等，交给站点自动降级
const QUALITY = { wy: ['master','hires','flac','320k','128k'], kw: ['flac','320k','128k'], kg: ['hires','flac','320k','128k'], tx: ['flac','320k','128k'] };

async function getUrl(source, songmid, quality = '320k', retry = { auth: 0, upstream: 0 }) {
  source = String(source || '').toLowerCase();
  if (!songmid) throw new Error('缺少歌曲ID');
  if (!['wy','kw','kg','tx','mg','bili','qs'].includes(source)) throw new Error('星海不支持该平台: ' + source);
  const tk = await ensureToken();
  const q = new URLSearchParams({ source, songmid: String(songmid), quality: String(quality || '320k'), device_id: deviceId });
  if (tk) q.set('token', tk);
  const r = await request(BASE + '?' + q.toString(), 9000);
  const d = r.body || {};
  // ② 401/4103：立即重领 token 并重试一次
  if (retry.auth < 1 && (r.status === 401 || d.code === 401 || d.code === 4103 || d.err_code === '4103')) {
    token = ''; tokenAt = 0;
    return getUrl(source, songmid, quality, { auth: retry.auth + 1, upstream: retry.upstream });
  }
  // ② 502/503：退避 2 秒重试一次
  if (retry.upstream < 1 && (r.status === 502 || r.status === 503 || d.code === 502 || d.code === 503)) {
    await new Promise(res => setTimeout(res, 2000));
    return getUrl(source, songmid, quality, { auth: retry.auth, upstream: retry.upstream + 1 });
  }
  if (d.code !== 200 || !d.url) {
    const e = new Error(d.msg || ('星海API返回 ' + (d.code || r.status)));
    e.code = d.code || r.status;
    throw e;
  }
  // ③ 不缓存 url；⑤ 标记来源与直连
  return { url: String(d.url), quality: d.quality || quality, fallback: !!d.quality_fallback, viaXinghai: true, directPlay: true };
}

module.exports = { getUrl, ensureToken, QUALITY, deviceId };
