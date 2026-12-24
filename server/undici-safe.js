'use strict';
/**
 * 外部 undici 8.x 兼容守卫。
 * Node 22.12 缺少 zlib.createZstdDecompress，undici 加载时会在
 * lib/interceptor/decompress.js 执行 createZstdDecompress.bind(...) 直接抛
 * "Cannot read properties of undefined (reading 'bind')"。
 * jsdom 每次 require 都会拉 undici，异常被 Node require 缓存后连累所有 kazumi/cupfox 源。
 * 这里在首次加载前补齐该 API 占位，使 undici 正常加载；仅在真遇到 zstd 响应时才提示不支持。
 */
try {
  const zlib = require('zlib');
  if (typeof zlib.createZstdDecompress !== 'function') {
    zlib.createZstdDecompress = () => { throw new Error('zstd 解压在当前 Node 版本不可用'); };
  }
} catch {}

let cached;
let checked = false;
module.exports = function loadUndici() {
  if (checked) return cached;
  checked = true;
  try {
    if (typeof require('zlib').createZstdDecompress !== 'function') return (cached = null);
    cached = require('undici');
  } catch {
    cached = null;
  }
  return cached;
};
