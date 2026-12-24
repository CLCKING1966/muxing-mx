'use strict';
/**
 * 如果运行环境设置了 HTTP(S)_PROXY，让 Node 内置 fetch 也走代理。
 * NAS 直连环境没有这些变量时，此模块什么都不做，保留 Node 原生 fetch dispatcher。
 */
const loadUndici = require('./undici-safe');

module.exports = function setupProxy() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!proxy || process.env.VH_NO_PROXY) return;
  const undici = loadUndici();
  if (!undici) {
    console.warn('[proxy] 当前 Node 版本不兼容外部 undici，跳过代理并直连（建议升级 Node 至 22.15+）');
    return;
  }
  try {
    undici.setGlobalDispatcher(new undici.ProxyAgent({ uri: proxy, requestTls: { rejectUnauthorized: false } }));
    console.log('[proxy] fetch 走代理:', proxy);
  } catch (e) {
    console.warn('[proxy] 启用代理失败（可忽略）:', e.message);
  }
};
