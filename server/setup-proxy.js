'use strict';
/**
 * 如果运行环境设置了 HTTP(S)_PROXY，让 Node 内置 fetch 也走代理。
 * NAS 直连环境没有这些变量时，此模块什么都不做。
 */
module.exports = function setupProxy() {
  const proxy = process.env.HTTPS_PROXY || process.env.https_proxy || process.env.HTTP_PROXY || process.env.http_proxy;
  if (!proxy || process.env.VH_NO_PROXY) {
    if (!process.env.VH_NO_PROXY) {
      try { const { setGlobalDispatcher, Agent } = require('undici'); setGlobalDispatcher(new Agent()); } catch {}
    }
    return;
  }
  try {
    const { ProxyAgent, setGlobalDispatcher } = require('undici');
    setGlobalDispatcher(new ProxyAgent({ uri: proxy, requestTls: { rejectUnauthorized: false } }));
    console.log('[proxy] fetch 走代理:', proxy);
  } catch (e) {
    console.warn('[proxy] 启用代理失败（可忽略）:', e.message);
  }
};
