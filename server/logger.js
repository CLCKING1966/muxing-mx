'use strict';
/**
 * 运行日志：记录崩溃、播放失败、下载失败、源异常等，供界面「设置 → 日志」查看
 * 文件位置：data/logs/app.log（超过 1.5MB 自动轮转为 app.log.1）
 */
const fs = require('fs');
const path = require('path');
const store = require('./store');

const LOG_DIR = path.join(store.DATA_DIR, 'logs');
const LOG_FILE = path.join(LOG_DIR, 'app.log');
const MAX_SIZE = 1.5 * 1024 * 1024;
const MAX_MEM = 400;
const mem = [];
let seq = 0;

function ensure() {
  try { fs.mkdirSync(LOG_DIR, { recursive: true }); } catch {}
}

function rotate() {
  try {
    if (!fs.existsSync(LOG_FILE)) return;
    if (fs.statSync(LOG_FILE).size > MAX_SIZE) {
      const old = LOG_FILE + '.1';
      try { if (fs.existsSync(old)) fs.unlinkSync(old); } catch {}
      fs.renameSync(LOG_FILE, old);
    }
  } catch {}
}

function fmtTime(ts) {
  const d = new Date(ts);
  const p = (n) => String(n).padStart(2, '0');
  return `${d.getFullYear()}-${p(d.getMonth() + 1)}-${p(d.getDate())} ${p(d.getHours())}:${p(d.getMinutes())}:${p(d.getSeconds())}`;
}

function write(level, tag, msg) {
  let text = msg;
  if (text && typeof text === 'object') {
    try { text = text.message || JSON.stringify(text); } catch { text = String(text); }
  }
  text = String(text == null ? '' : text).replace(/\r?\n/g, ' ').slice(0, 2000);
  const entry = { id: ++seq, t: Date.now(), time: fmtTime(Date.now()), level, tag: String(tag || 'app'), msg: text };
  mem.push(entry);
  if (mem.length > MAX_MEM) mem.shift();
  try {
    ensure();
    rotate();
    fs.appendFile(LOG_FILE, `${entry.time} [${level}] [${entry.tag}] ${entry.msg}\n`, () => {});
  } catch {}
  if (level === 'ERROR') console.error(`[${entry.tag}] ${entry.msg}`);
}

module.exports = {
  info: (tag, msg) => write('INFO', tag, msg),
  warn: (tag, msg) => write('WARN', tag, msg),
  error: (tag, msg) => write('ERROR', tag, msg),
  recent(n) {
    const k = Math.max(1, Math.min(MAX_MEM, Number(n) || 200));
    return mem.slice(-k).reverse();
  },
  filePath: LOG_FILE,
  readFile() {
    try { return fs.readFileSync(LOG_FILE, 'utf8'); } catch { return ''; }
  },
  clear() {
    mem.length = 0;
    try { ensure(); fs.writeFileSync(LOG_FILE, ''); } catch {}
  }
};
