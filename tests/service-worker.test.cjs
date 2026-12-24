const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');
const assert = require('node:assert/strict');

const rootDir = path.join(__dirname, '..');
const ORIGIN = 'https://maze.test';
const swCode = fs.readFileSync(path.join(rootDir, 'sw.js'), 'utf8');

function absolute(input) {
  return new URL(String(input), `${ORIGIN}/`).href;
}

/**
 * 在 Node 中执行 sw.js，用最小替身模拟缓存与网络。
 * @param {{cached?: Array<string>, cacheKeys?: string[], network?: boolean}} options 初始环境。
 * @returns {{handlers: object, store: Map, deleted: string[], claimed: boolean}} 可断言的环境。
 */
function createWorkerHarness(options = {}) {
  const handlers = {};
  const store = new Map();
  const deleted = [];
  const state = { claimed: false, puts: [] };
  const cacheKeys = options.cacheKeys || [];

  const responseOf = (url) => ({
    ok: true,
    type: 'basic',
    url: absolute(url),
    clone: () => responseOf(url),
  });

  for (const url of options.cached || []) store.set(absolute(url), responseOf(url));

  const cache = {
    async put(key, value) {
      state.puts.push(String(key));
      store.set(absolute(key), value);
    },
  };

  const caches = {
    async open() { return cache; },
    async match(request) {
      const key = absolute(request?.url || request);
      return store.get(key) || null;
    },
    async keys() { return [...cacheKeys]; },
    async delete(key) { deleted.push(key); return true; },
  };

  const fetchMock = async (request) => {
    if (options.network === false) throw new Error('offline');
    return responseOf(request?.url || request);
  };

  class RequestStub {
    constructor(url, init = {}) {
      this.url = absolute(url);
      this.method = init.method || 'GET';
      this.mode = init.mode || 'cors';
    }
  }

  class ResponseStub {
    constructor(body, init = {}) {
      this.body = body;
      this.status = init.status || 200;
      this.ok = this.status < 400;
      this.type = 'basic';
    }

    clone() { return this; }
  }

  const self = {
    location: { origin: ORIGIN, href: `${ORIGIN}/sw.js` },
    addEventListener(type, handler) { handlers[type] = handler; },
    skipWaiting: async () => {},
    clients: { claim: async () => { state.claimed = true; } },
  };

  const context = vm.createContext({
    self,
    caches,
    fetch: fetchMock,
    Request: RequestStub,
    Response: ResponseStub,
    URL,
    console,
  });
  vm.runInContext(swCode, context);
  return { handlers, store, deleted, claimed: () => state.claimed, puts: state.puts };
}

async function runLifecycle(handler) {
  let pending = null;
  handler({ waitUntil: (promise) => { pending = promise; } });
  await pending;
}

test('安装阶段预缓存首屏资源', async () => {
  const worker = createWorkerHarness();
  await runLifecycle(worker.handlers.install);
  for (const url of ['./index.html', './game.js', './styles.css', './register-sw.js']) {
    assert.ok(worker.store.has(absolute(url)), `应缓存 ${url}`);
  }
});

test('激活阶段只清理本应用的旧版本缓存', async () => {
  const worker = createWorkerHarness({
    cacheKeys: ['starlight-maze-v0', 'starlight-maze-v1', 'other-cache'],
  });
  await runLifecycle(worker.handlers.activate);
  assert.deepEqual(worker.deleted, ['starlight-maze-v0']);
  assert.equal(worker.claimed(), true);
});

test('已缓存资源直接返回，同时后台刷新缓存', async () => {
  const worker = createWorkerHarness({ cached: ['./styles.css'] });
  let responded = null;
  worker.handlers.fetch({
    request: { url: `${ORIGIN}/styles.css`, method: 'GET', mode: 'no-cors' },
    respondWith: (promise) => { responded = promise; },
  });
  const response = await responded;
  assert.equal(response.url, `${ORIGIN}/styles.css`);
  assert.ok(worker.store.has(absolute('./styles.css')));
});

test('断网时导航请求回退到已缓存的首页', async () => {
  const worker = createWorkerHarness({ cached: ['./index.html'], network: false });
  let responded = null;
  worker.handlers.fetch({
    request: { url: `${ORIGIN}/deep/link`, method: 'GET', mode: 'navigate' },
    respondWith: (promise) => { responded = promise; },
  });
  const response = await responded;
  assert.equal(response.url, `${ORIGIN}/index.html`);
});

test('断网且未缓存时返回可读的离线提示', async () => {
  const worker = createWorkerHarness({ network: false });
  let responded = null;
  worker.handlers.fetch({
    request: { url: `${ORIGIN}/extra.js`, method: 'GET', mode: 'no-cors' },
    respondWith: (promise) => { responded = promise; },
  });
  const response = await responded;
  assert.equal(response.status, 503);
});

test('非 GET 与跨域请求不介入缓存', () => {
  const worker = createWorkerHarness();
  let called = 0;
  const respondWith = () => { called += 1; };
  worker.handlers.fetch({ request: { url: `${ORIGIN}/api`, method: 'POST', mode: 'cors' }, respondWith });
  worker.handlers.fetch({ request: { url: 'https://cdn.other.test/x.js', method: 'GET', mode: 'cors' }, respondWith });
  assert.equal(called, 0);
});

const indexPath = path.join(rootDir, 'index.html');
const swPath = path.join(rootDir, 'sw.js');

test('离线缓存覆盖页面引用的全部本地脚本与样式', () => {
  const html = fs.readFileSync(indexPath, 'utf8');
  const sw = fs.readFileSync(swPath, 'utf8');
  const refs = [...html.matchAll(/(?:src|href)="([^":]+\.(?:js|css))"/g)].map((match) => match[1]);

  assert.ok(refs.length >= 7, `页面应引用至少 7 个本地资源，实际 ${refs.length}`);
  for (const ref of refs) {
    assert.ok(sw.includes(`'./${ref}'`), `sw.js 预缓存缺少 ${ref}`);
    assert.ok(fs.existsSync(path.join(rootDir, ref)), `页面引用的 ${ref} 不存在`);
  }
  assert.ok(sw.includes("'./index.html'"), 'sw.js 必须预缓存 index.html');
  assert.ok(sw.includes("'./'"), 'sw.js 必须预缓存根路径');
});

test('缓存带版本前缀，发版后可清理旧缓存', () => {
  const sw = fs.readFileSync(swPath, 'utf8');
  const version = sw.match(/CACHE_VERSION\s*=\s*'([^']+)'/);
  assert.ok(version, 'sw.js 需要 CACHE_VERSION');
  assert.ok(version[1].length > 0);
  assert.match(sw, /CACHE_PREFIX\s*=\s*'[^']+'/);
  assert.match(sw, /caches\.delete\(key\)/);
  assert.match(sw, /self\.clients\.claim\(\)/);
});

test('注册脚本只在 http 环境注册并声明更新入口', () => {
  const script = fs.readFileSync(path.join(rootDir, 'register-sw.js'), 'utf8');
  assert.match(script, /navigator\.serviceWorker\.register\('sw\.js'/);
  assert.ok(script.includes('/^https?:$/'), '注册脚本需要限制在 http 环境');
  assert.match(script, /update-toast/);
  assert.match(script, /SKIP_WAITING/);
});
