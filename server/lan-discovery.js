'use strict';
/* 局域网自搜索：UDP 8789 广播/监听，只发设备通告，不含用户数据与验证码 */
const dgram = require('dgram');
const os = require('os');
const PORT = 8789;
const APP = 'muxing-mx';
const INTERVAL = 3000;
const STALE_MS = 10000;

function lanIp() {
  for (const list of Object.values(os.networkInterfaces())) {
    for (const it of (list || [])) {
      if (it.family !== 'IPv4' || it.internal) continue;
      if (String(it.address).startsWith('169.254.')) continue;
      return it.address;
    }
  }
  if (/^\d+\.\d+\.\d+\.\d+$/.test(process.env.MX_LAN_IP || '')) return process.env.MX_LAN_IP;
  return '';
}

function create(identity, getPort) {
  const devices = new Map();
  let sock = null, timer = null;

  function packet() {
    const id = identity.read();
    const ip = lanIp();
    if (!ip) return null;
    return JSON.stringify({
      app: APP, v: 1, ver: '0.7.3',
      deviceId: id.deviceId, deviceName: id.deviceName,
      platform: id.platform || 'desktop',
      url: 'http://' + ip + ':' + (getPort() || 8787),
      ts: Date.now()
    });
  }
  function send() {
    const pkt = packet();
    if (!pkt || !sock) return;
    const buf = Buffer.from(pkt);
    const targets = ['255.255.255.255'];
    const ip = lanIp();
    const m = ip && ip.match(/^(\d+\.\d+\.\d+)\.\d+$/);
    if (m) targets.push(m[1] + '.255');
    for (const t of targets) try { sock.send(buf, PORT, t, () => {}); } catch {}
  }
  function sweep() {
    const now = Date.now();
    for (const [k, v] of devices) if (now - v.seenAt > STALE_MS) devices.delete(k);
  }
  function start() {
    try {
      sock = dgram.createSocket({ type: 'udp4', reuseAddr: true });
      sock.on('message', (msg) => {
        let d;
        try { d = JSON.parse(msg.toString('utf8')); } catch { return; }
        if (!d || d.app !== APP || !d.deviceId || !d.url) return;
        if (d.deviceId === identity.read().deviceId) return;
        try {
          const u = new URL(d.url);
          const h = String(u.hostname || '').toLowerCase();
          if (h === 'localhost' || h === '0.0.0.0' || h === '::1' || /^127\./.test(h)) return;
        } catch { return; }
        if (Math.abs(Date.now() - (Number(d.ts) || 0)) > STALE_MS) return;
        devices.set(d.deviceId, {
          deviceId: d.deviceId, deviceName: String(d.deviceName || '幕星设备').slice(0, 24),
          platform: String(d.platform || 'desktop'), ver: String(d.ver || ''),
          url: d.url, seenAt: Date.now()
        });
      });
      sock.on('error', () => {});
      sock.bind(PORT, '0.0.0.0', () => {
        try { sock.setBroadcast(true); } catch {}
        send();
      });
      timer = setInterval(() => { sweep(); send(); }, INTERVAL);
      timer.unref && timer.unref();
    } catch (e) {
      try { console.warn('[lan-discovery]', e && e.message); } catch {}
    }
  }
  function list() { sweep(); return [...devices.values()].map(({ seenAt, ...d }) => d); }
  // 广播被防火墙/路由器/系统拦时的可靠兜底：主动扫描同网段 8787 的 /api/sync/state
  async function scan(port) {
    const ip = lanIp();
    const m = ip && ip.match(/^(\d+\.\d+\.\d+)\.\d+$/);
    if (!m) return list();
    const prefix = m[1], myIp = ip, myId = identity.read().deviceId, p = port || getPort() || 8787;
    const nums = [];
    for (let i = 1; i <= 254; i++) if (prefix + '.' + i !== myIp) nums.push(i);
    async function worker() {
      while (nums.length) {
        const i = nums.shift();
        const host = prefix + '.' + i;
        try {
          const r = await fetch('http://' + host + ':' + p + '/api/sync/state', { signal: AbortSignal.timeout(700) });
          if (!r.ok) continue;
          const j = await r.json();
          const id = j && j.identity && j.identity.deviceId;
          if (!id || id === myId) continue;
          devices.set(id, {
            deviceId: id, deviceName: String(j.identity.deviceName || '幕星设备').slice(0, 24),
            platform: String(j.identity.platform || 'desktop'), ver: '',
            url: 'http://' + host + ':' + p, seenAt: Date.now()
          });
        } catch {}
      }
    }
    await Promise.all(Array.from({ length: 40 }, worker));
    return list();
  }
  function stop() { try { clearInterval(timer); } catch {} try { sock && sock.close(); } catch {} sock = null; }
  return { start, stop, list, scan, PORT };
}

module.exports = { create, PORT, APP, lanIp };
