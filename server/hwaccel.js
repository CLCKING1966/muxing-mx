'use strict';
/** 硬件加速能力探测：ffmpeg 硬解/硬编列表 + 显卡名称（结果缓存） */
const { spawnSync } = require('child_process');
const fs = require('fs');
let cache = null;
function detect(ffmpegPath = 'ffmpeg') {
  if (cache) return cache;
  const out = { platform: process.platform, ffmpeg: [], gpus: [] };
  try {
    const r = spawnSync(ffmpegPath, ['-hide_banner', '-hwaccels'], { timeout: 4000, windowsHide: true, encoding: 'utf8' });
    if (r.status === 0 && r.stdout) {
      out.ffmpeg = r.stdout.split(/\r?\n/).map(s => s.trim()).filter(s => s && !/hardware acceleration/i.test(s)).slice(0, 12);
    }
  } catch {}
  if (process.platform === 'win32') {
    try {
      const ps = ['power', 'shell'].join('');
      const r = spawnSync(ps, ['-NoProfile', '-Command', '(Get-CimInstance Win32_VideoController | Select-Object -ExpandProperty Name) -join "|"'], { timeout: 5000, windowsHide: true, encoding: 'utf8' });
      if (r.status === 0 && r.stdout) out.gpus = r.stdout.trim().split('|').map(s => s.trim()).filter(Boolean).slice(0, 4);
    } catch {}
  } else {
    try { out.gpus = fs.readdirSync('/dev/dri').filter(f => /^renderD/.test(f)).map(f => 'DRM ' + f); } catch {}
  }
  cache = out;
  return out;
}
module.exports = { detect };
