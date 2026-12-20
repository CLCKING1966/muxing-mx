'use strict';
const fs = require('fs');
const path = require('path');
const perf = require('./perf');

const ROOT = path.join(__dirname, '..');
const CONFIG_DIR = process.env.MX_CONFIG_DIR || path.join(ROOT, 'config');
const DATA_DIR = process.env.MX_DATA_DIR || path.join(ROOT, 'data');
for (const d of [CONFIG_DIR, DATA_DIR]) {
  if (!fs.existsSync(d)) fs.mkdirSync(d, { recursive: true });
}

const SOURCES_FILE = path.join(CONFIG_DIR, 'sources.json');
const SETTINGS_FILE = path.join(DATA_DIR, 'settings.json');
const TASKS_FILE = path.join(DATA_DIR, 'tasks.json');

function defaultDownloadDir() {
  if (process.env.DOWNLOAD_DIR) return process.env.DOWNLOAD_DIR;
  if (process.platform === 'win32') {
    // Windows：直接放到「此电脑 → 下载」下的独立文件夹，资源管理器一眼就能找到
    try { return path.join(require('os').homedir(), 'Downloads', '幕星MX'); } catch {}
  }
  if (process.env.MX_DATA_DIR) return path.join(process.env.MX_DATA_DIR, 'downloads');
  return path.join(ROOT, 'downloads');
}

const DEFAULT_SETTINGS = {
  downloadDir: defaultDownloadDir(),
  maxConcurrent: perf.maxTasks,
  ffmpegPath: process.env.FFMPEG_PATH || 'ffmpeg',
  ffprobePath: process.env.FFPROBE_PATH || 'ffprobe',
  danmakuApi: process.env.DANMAKU_API || 'https://danmu.api.tangbai.cc',
  pansouApi: process.env.PANSOU_API || 'https://pansou.app',
  wySearchApi: process.env.WY_SEARCH_API || 'http://127.0.0.1:3100',
  proxyUrl: '',
  githubMirrors: ['https://gh-proxy.com', 'https://gh-proxy.org', 'https://edgeone.gh-proxy.org', 'https://hk.gh-proxy.org'],
  githubToken: '',
  defaultUA: 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0 Safari/537.36'
};

function readJSON(file, fallback) {
  try {
    if (!fs.existsSync(file)) return fallback;
    const text = fs.readFileSync(file, 'utf8').trim();
    if (!text) return fallback;
    return JSON.parse(text);
  } catch (e) {
    console.error('[store] 读取失败', file, e.message);
    return fallback;
  }
}

function writeJSON(file, data) {
  const tmp = file + '.tmp';
  fs.writeFileSync(tmp, JSON.stringify(data, null, 2), 'utf8');
  fs.renameSync(tmp, file);
}

// ---------- sources ----------
function loadSources() {
  const list = readJSON(SOURCES_FILE, []);
  return Array.isArray(list) ? list : [];
}
function saveSources(list) {
  writeJSON(SOURCES_FILE, list);
}

// ---------- settings ----------
function loadSettings() {
  const s = readJSON(SETTINGS_FILE, {});
  const merged = { ...DEFAULT_SETTINGS, ...(s && typeof s === 'object' ? s : {}) };
  if (!merged.wySearchApi) merged.wySearchApi = DEFAULT_SETTINGS.wySearchApi;
  return merged;
}
function saveSettings(s) {
  writeJSON(SETTINGS_FILE, s);
}

// ---------- tasks ----------
function loadTasks() {
  const list = readJSON(TASKS_FILE, []);
  return Array.isArray(list) ? list : [];
}
let saveTimer = null;
function saveTasks(tasks) {
  if (saveTimer) return;
  saveTimer = setTimeout(() => {
    saveTimer = null;
    try { writeJSON(TASKS_FILE, tasks); } catch (e) { console.error('[store] 保存任务失败', e.message); }
  }, 300);
}

module.exports = {
  ROOT, CONFIG_DIR, DATA_DIR,
  SOURCES_FILE, SETTINGS_FILE, TASKS_FILE,
  DEFAULT_SETTINGS,
  loadSources, saveSources,
  loadSettings, saveSettings,
  loadTasks, saveTasks
};
