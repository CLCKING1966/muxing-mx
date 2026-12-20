'use strict';
/**
 * 性能档位：根据 CPU 线程数自动判断（NAS 双核双线程 → lite；Windows/桌面 → full）
 * 可用环境变量 VH_PERF=lite|full 强制指定
 */
const os = require('os');
const threads = (typeof os.availableParallelism === 'function' ? os.availableParallelism() : os.cpus().length) || 2;
const envMode = String(process.env.VH_PERF || '').toLowerCase();
const mode = envMode === 'lite' || envMode === 'full' ? envMode : (threads <= 2 ? 'lite' : 'full');
module.exports = {
  mode, threads, lite: mode === 'lite',
  // 低配：更短的搜索硬超时、更少的分片并发与下载任务数
  // 搜索硬超时：对标腾讯视频式「秒出」，2.8s 足够主源返回，慢源不再拖全局
  searchTimeoutMs: Number(process.env.VH_SEARCH_TIMEOUT) || (mode === 'lite' ? 2600 : 2800),
  hlsConcurrency: Number(process.env.VH_HLS_CONCURRENCY) || (mode === 'lite' ? 4 : 8),
  maxTasks: mode === 'lite' ? 1 : 2
};
