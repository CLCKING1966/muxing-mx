'use strict';
/* 局域网免码配对：自搜索 -> 点连接 -> 对方弹窗同意 -> 双方点对点交换邀请码并立即同步 */
const crypto = require('crypto');
const discovery = require('./lan-discovery');
const identity = require('./identity');
const ASK_TTL = 90 * 1000;

let lan = null;
let syncRef = null;
let portRef = 8787;
const inbox = new Map();  // nonce -> { from, at, status }  收到的连接请求
const outbox = new Map(); // nonce -> { target, at, status } 本端发出的请求
const approvedBox = new Map(); // nonce -> 对方同意时留下的配对信息，供发起端主动取回

function selfUrl() {
  const ip = discovery.lanIp();
  if (!ip) return '';
  return 'http://' + ip + ':' + portRef;
}
function pruneAll() { prune(inbox); prune(outbox); prune(approvedBox); }
function prune(map) {
  const now = Date.now();
  for (const [k, v] of map) if (now - v.at > ASK_TTL) map.delete(k);
}
function validLanUrl(u) {
  try {
    const x = new URL(String(u || ''));
    if (!['http:', 'https:'].includes(x.protocol)) return false;
    const h = String(x.hostname || '').toLowerCase().replace(/^\[|\]$/g, '');
    return !(h === 'localhost' || h === '0.0.0.0' || h === '::1' || /^127\./.test(h));
  } catch { return false; }
}
async function postJson(url, body, timeout = 5000) {
  const r = await fetch(url, {
    method: 'POST', headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify(body), signal: AbortSignal.timeout(timeout)
  });
  return { status: r.status, data: await r.json().catch(() => ({})) };
}
function writePeer(info) {
  if (!syncRef || !info || !info.deviceId || !info.code) return;
  syncRef.upsertPeer(syncRef.config(), {
    deviceId: String(info.deviceId), name: String(info.deviceName || '幕星设备').slice(0, 24),
    url: String(info.url || ''), code: String(info.code).trim().toUpperCase(), lastSync: ''
  });
}

function register(app, sync, port) {
  syncRef = sync;
  portRef = port || Number(process.env.PORT) || 8787;

  app.get('/api/sync/lan-devices', async (req, res) => {
    try { if (req.query.scan === '1' && lan && lan.scan) await lan.scan(portRef); } catch {}
    res.json({ ok: true, devices: lan ? lan.list() : [], selfUrl: selfUrl() });
  });

  // 本端点某设备 -> 向对方发连接请求
  app.post('/api/sync/lan-connect', async (req, res) => {
    const b = req.body || {};
    const target = String(b.url || '').replace(/\/$/, '');
    if (!validLanUrl(target)) return res.status(400).json({ ok: false, error: '请填对方局域网地址（不能用 localhost）' });
    const my = identity.read();
    const nonce = crypto.randomBytes(8).toString('hex');
    prune(outbox);
    outbox.set(nonce, { target, at: Date.now(), status: 'pending' });
    try {
      const r = await postJson(target + '/api/sync/lan-knock', {
        nonce, deviceId: my.deviceId, deviceName: my.deviceName,
        platform: my.platform || 'desktop', url: selfUrl(), code: my.code,
        version: '0.7.3'
      });
      if (!r.data.ok) {
        outbox.set(nonce, { target, at: Date.now(), status: 'rejected', error: r.data.error || '对方拒绝' });
        return res.status(400).json({ ok: false, error: r.data.error || '对方未响应' });
      }
      res.json({ ok: true, nonce });
    } catch (e) {
      outbox.set(nonce, { target, at: Date.now(), status: 'error', error: e.message });
      res.status(400).json({ ok: false, error: /timeout|aborted/i.test(String(e && e.message || '')) ? '对方 8787 未响应；iPhone 前台受限时请改在 iPhone 上点电脑的「连接」' : '无法连接对方：' + e.message });
    }
  });

  // 收到对方的连接请求：只入队，等本机弹窗点同意
  app.post('/api/sync/lan-knock', (req, res) => {
    prune(inbox);
    const b = req.body || {};
    const my = identity.read();
    if (!b.nonce || !b.deviceId || !validLanUrl(b.url) || !/^MX-[A-Z2-9]{6}$/.test(String(b.code || ''))) {
      return res.status(400).json({ ok: false, error: '请求信息不完整' });
    }
    if (b.deviceId === my.deviceId) return res.status(400).json({ ok: false, error: '不能连接本机' });
    inbox.set(String(b.nonce), {
      from: {
        deviceId: String(b.deviceId), deviceName: String(b.deviceName || '幕星设备').slice(0, 24),
        platform: String(b.platform || 'desktop'), url: String(b.url), code: String(b.code).trim().toUpperCase(),
        version: String(b.version || '')
      },
      at: Date.now(), status: 'pending'
    });
    res.json({ ok: true });
  });

  // 本机弹窗轮询待确认请求
  app.get('/api/sync/lan-pending', (req, res) => {
    prune(inbox);
    const requests = [...inbox.entries()]
      .filter(([, v]) => v.status === 'pending')
      .map(([nonce, v]) => ({ nonce, ...v.from, at: v.at }));
    res.json({ ok: true, requests });
  });

  // 本机点同意/拒绝
  app.post('/api/sync/lan-decide', async (req, res) => {
    prune(inbox);
    const b = req.body || {};
    const rec = inbox.get(String(b.nonce || ''));
    if (!rec) return res.status(400).json({ ok: false, error: '连接请求已过期' });
    if (rec.status !== 'pending') return res.json({ ok: true, status: rec.status });
    if (!b.approve) {
      rec.status = 'rejected';
      try { await postJson(rec.from.url + '/api/sync/lan-result', { nonce: rec.from.nonce || b.nonce, status: 'rejected' }); } catch {}
      return res.json({ ok: true, status: 'rejected' });
    }
    // 同意：写入对方为已配对设备，并回传本机邀请码让对方也写入
    writePeer(rec.from);
    const my = identity.read();
    const info = { deviceId: my.deviceId, deviceName: my.deviceName, platform: my.platform || 'desktop',
                   url: selfUrl(), code: my.code, version: '0.7.3' };
    rec.status = 'approved';
    approvedBox.set(String(b.nonce), info);
    // 回传必须带发起端 nonce；knock 里带发起端 nonce，这里用 rec.nonce 保存
    const askNonce = rec.askNonce || b.nonce;
    try { await postJson(rec.from.url + '/api/sync/lan-approved', { nonce: askNonce, ...info }); } catch {}
    res.json({ ok: true, status: 'approved' });
  });

  // 发起端收到对方同意：写入对方配对并立即同步一次
  app.post('/api/sync/lan-approved', (req, res) => {
    prune(outbox);
    const b = req.body || {};
    const rec = outbox.get(String(b.nonce || ''));
    if (!rec) return res.status(400).json({ ok: false, error: '请求已过期' });
    writePeer(b);
    rec.status = 'approved';
    try { syncRef.syncPeer(String(b.deviceId)).catch(() => {}); } catch {}
    res.json({ ok: true });
  });

  app.post('/api/sync/lan-result', (req, res) => {
    prune(outbox);
    const b = req.body || {};
    const rec = outbox.get(String(b.nonce || ''));
    if (rec) rec.status = b.status || 'rejected';
    res.json({ ok: true });
  });

  app.get('/api/sync/lan-status', (req, res) => {
    pruneAll();
    const nonce = String(req.query.nonce || '');
    const rec = outbox.get(nonce);
    res.json({ ok: true, status: rec ? rec.status : 'expired', approval: approvedBox.get(nonce) || null });
  });
}

function start(identityArg, port) {
  lan = discovery.create(identityArg || identity, () => port || portRef);
  lan.start();
  return lan;
}

module.exports = { register, start, selfUrl };
