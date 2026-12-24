'use strict';

/**
 * 星光迷路离线缓存 Service Worker。
 * 发版时只需修改 CACHE_VERSION，旧缓存会在激活阶段自动清理，
 * 打开过的页面会通过 controllerchange 自动刷新到新版本。
 */

const CACHE_VERSION = 'v1';
const CACHE_PREFIX = 'starlight-maze-';
const CACHE_NAME = `${CACHE_PREFIX}${CACHE_VERSION}`;

/** 首屏离线所需的最小资源集合，新增脚本或样式时必须同步补充。 */
const PRECACHE_URLS = [
  './',
  './index.html',
  './styles.css',
  './vendor/matter.min.js',
  './game-core.js',
  './mechanics-core.js',
  './mechanics.js',
  './campaign.js',
  './game.js',
  './register-sw.js',
];

const INDEX_URL = './index.html';

/**
 * 把缓存响应返回给页面，同时忽略缓存写入失败。
 * @param {Request} request 原始请求。
 * @param {Response} response 网络响应。
 * @returns {Promise<void>} 写入完成。
 */
async function refreshCache(request, response) {
  if (!response || !response.ok || response.type === 'opaque') return;
  try {
    const cache = await caches.open(CACHE_NAME);
    await cache.put(request, response.clone());
  } catch {
    // 缓存已满或被浏览器拒绝时不影响本次请求。
  }
}

/**
 * 先返回缓存，再在后台把网络新内容写回缓存。
 * @param {Event} event fetch 事件。
 */
function serveFromCacheFirst(event) {
  const { request } = event;
  event.respondWith((async () => {
    const cached = await caches.match(request, { ignoreSearch: false });
    const network = fetch(request)
      .then((response) => {
        refreshCache(request, response);
        return response;
      })
      .catch(() => null);

    if (cached) return cached;

    const response = await network;
    if (response) return response;

    if (request.mode === 'navigate') {
      const fallback = await caches.match(INDEX_URL);
      if (fallback) return fallback;
    }
    return new Response('当前处于离线状态，且该资源尚未缓存。', {
      status: 503,
      statusText: 'Offline',
      headers: { 'Content-Type': 'text/plain; charset=utf-8' },
    });
  })());
}

self.addEventListener('install', (event) => {
  event.waitUntil((async () => {
    const cache = await caches.open(CACHE_NAME);
    await Promise.all(PRECACHE_URLS.map(async (url) => {
      try {
        const response = await fetch(new Request(url, { cache: 'reload' }));
        if (response.ok) await cache.put(url, response);
      } catch {
        // 单个资源预缓存失败不阻断整体安装。
      }
    }));
    await self.skipWaiting();
  })());
});

self.addEventListener('activate', (event) => {
  event.waitUntil((async () => {
    const keys = await caches.keys();
    await Promise.all(keys
      .filter((key) => key.startsWith(CACHE_PREFIX) && key !== CACHE_NAME)
      .map((key) => caches.delete(key)));
    await self.clients.claim();
  })());
});

self.addEventListener('message', (event) => {
  if (event.data && event.data.type === 'SKIP_WAITING') self.skipWaiting();
});

self.addEventListener('fetch', (event) => {
  const { request } = event;
  if (request.method !== 'GET') return;
  const url = new URL(request.url);
  if (url.origin !== self.location.origin) return;
  if (url.pathname.endsWith('/sw.js')) return;
  serveFromCacheFirst(event);
});
