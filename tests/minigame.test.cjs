const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');

const ROOT = path.join(__dirname, '..', 'minigame');

function readJson(name) {
  return JSON.parse(fs.readFileSync(path.join(ROOT, name), 'utf8'));
}

function sourceFiles(directory) {
  return fs.readdirSync(directory, { withFileTypes: true }).flatMap((entry) => {
    const target = path.join(directory, entry.name);
    return entry.isDirectory() ? sourceFiles(target) : [target];
  });
}

function createCanvasMock(frameCallbacks) {
  const calls = [];
  const gradient = { addColorStop() {} };
  const context = new Proxy({
    calls,
    canvas: null,
    createLinearGradient() { return gradient; },
    createRadialGradient() { return gradient; },
    measureText(text) { return { width: String(text).length * 12 }; },
    getLineDash() { return []; },
  }, {
    get(target, key) {
      if (key in target) return target[key];
      if (typeof key === 'symbol') return target[key];
      return (...args) => { calls.push([key, args]); };
    },
    set(target, key, value) {
      target[key] = value;
      return true;
    },
  });
  const canvas = {
    width: 0,
    height: 0,
    getContext(type) {
      assert.equal(type, '2d');
      return context;
    },
  };
  context.canvas = canvas;
  return { canvas, context, calls, frames: frameCallbacks };
}

function createWxMock(storage = {}) {
  const handlers = {};
  const frames = [];
  const view = createCanvasMock(frames);
  const wx = {
    storage: { ...storage },
    handlers,
    frames,
    createCanvas() { return view.canvas; },
    getSystemInfoSync() {
      return {
        windowWidth: 390,
        windowHeight: 844,
        screenWidth: 390,
        screenHeight: 844,
        pixelRatio: 3,
        statusBarHeight: 47,
        safeArea: { top: 47, bottom: 834, left: 0, right: 390, width: 390, height: 787 },
      };
    },
    onTouchStart(handler) { handlers.touchStart = handler; },
    onTouchMove(handler) { handlers.touchMove = handler; },
    onTouchEnd(handler) { handlers.touchEnd = handler; },
    onTouchCancel(handler) { handlers.touchCancel = handler; },
    onHide(handler) { handlers.hide = handler; },
    onShow(handler) { handlers.show = handler; },
    getStorageSync(key) { return Object.prototype.hasOwnProperty.call(this.storage, key) ? this.storage[key] : ''; },
    setStorageSync(key, value) { this.storage[key] = value; },
  };
  return { wx, handlers, ...view };
}

test('小游戏配置为竖屏游戏工程且核心资源自包含', () => {
  assert.equal(readJson('game.json').deviceOrientation, 'portrait');
  const project = readJson('project.config.json');
  assert.equal(project.compileType, 'game');
  assert.equal(project.appid, 'touristappid');
  assert.ok(project.projectname);
  assert.ok(project.libVersion);
  for (const file of [
    'game.js', 'js/game-core.js', 'js/mechanics-core.js', 'js/mechanics.js',
    'js/runtime.js', 'vendor/matter.min.js',
  ]) {
    assert.ok(fs.statSync(path.join(ROOT, file)).isFile(), `缺少 ${file}`);
  }

  const sources = sourceFiles(ROOT).filter((file) => /\.(?:js|json)$/.test(file));
  for (const file of sources) {
    const source = fs.readFileSync(file, 'utf8');
    for (const match of source.matchAll(/require\(['"]([^'"]+)['"]\)/g)) {
      const request = match[1];
      if (!request.startsWith('.')) continue;
      assert.ok(!request.includes('..'), `${file} 引用了工程外模块 ${request}`);
      const resolved = path.resolve(path.dirname(file), request);
      assert.ok(resolved.startsWith(`${ROOT}${path.sep}`), `${file} 越界引用 ${request}`);
    }
    if (file.endsWith('.js') && !file.includes(`${path.sep}vendor${path.sep}`)) {
      assert.doesNotMatch(source, /\b(?:window|document|localStorage|serviceWorker)\b/, `${file} 含网页专用依赖`);
    }
  }
});

test('机关控制器同时提供全局对象与 CommonJS 导出', () => {
  const Mechanics = require(path.join(ROOT, 'js/mechanics-core.js'));
  globalThis.MechanicsCore = Mechanics;
  const Controller = require(path.join(ROOT, 'js/mechanics.js'));
  assert.equal(typeof Controller, 'function');
  assert.equal(globalThis.MechanicsController, Controller);
});

test('Node 微信与画布 mock 可真实启动、跑一帧并处理触摸和生命周期', () => {
  const mock = createWxMock();
  const oldWx = globalThis.wx;
  const oldRaf = globalThis.requestAnimationFrame;
  globalThis.wx = mock.wx;
  globalThis.requestAnimationFrame = (callback) => {
    mock.frames.push(callback);
    return mock.frames.length;
  };
  const entry = path.join(ROOT, 'game.js');
  let app;
  try {
    assert.doesNotThrow(() => { app = require(entry); });
    for (const name of ['touchStart', 'touchMove', 'touchEnd', 'touchCancel', 'hide', 'show']) {
      assert.equal(typeof mock.handlers[name], 'function', `未注册 ${name}`);
    }
    assert.ok(mock.canvas.width > 0);
    assert.ok(mock.canvas.height > 0);
    assert.equal(mock.frames.length, 1);
    assert.doesNotThrow(() => mock.frames.shift()(16));
    assert.ok(mock.calls.length > 0, '首帧没有实际绘制');
    assert.equal(mock.frames.length, 1, '首帧后应继续调度');

    const Core = require(path.join(ROOT, 'js/game-core.js'));
    for (const key of Object.keys(Core.MODES)) {
      assert.doesNotThrow(() => {
        app.startFree(key);
        app.session.update(20);
        app.render(32);
      }, `${key} 模式无法启动或绘制`);
      assert.equal(app.session.runMode.key, key);
      if (key === 'classic') {
        assert.equal(app.session.drop(), true);
        assert.doesNotThrow(() => {
          for (let frame = 0; frame < 8; frame += 1) app.session.update(16.7);
        });
      }
      if (key === 'blast') {
        assert.equal(app.session.mechanics.blastCharges, 2);
        assert.equal(app.session.toggleBlast(), true);
        assert.equal(app.session.detonate(), true);
        assert.equal(app.session.toggleBlast(), true);
        assert.equal(app.session.detonate(), true);
        assert.equal(app.session.mechanics.blastCharges, 0);
        assert.equal(app.session.toggleBlast(), false);
      }
    }
    app.goHome();
    app.screen = 'modes';
    app.render(40);
    const modeView = app.scrollMeta.modes.viewport;
    const scrollTouch = {
      identifier: 9,
      clientX: app.width / 2,
      clientY: modeView.y + modeView.height - 24,
    };
    const scrolledTouch = { ...scrollTouch, clientY: modeView.y + 24 };
    mock.handlers.touchStart({ touches: [scrollTouch], changedTouches: [scrollTouch] });
    mock.handlers.touchMove({ touches: [scrolledTouch], changedTouches: [scrolledTouch] });
    mock.handlers.touchEnd({ touches: [], changedTouches: [scrolledTouch] });
    app.render(48);
    assert.ok(app.scroll.modes > 0, '模式列表没有响应滚动');
    assert.ok(app.hitRegions.some((region) => region.id === 'mode-mixed'), '滚动后仍无法到达最后一个模式');
    app.goHome();
    app.render(50);

    const touch = { identifier: 0, clientX: 180, clientY: 300, x: 180, y: 300 };
    assert.doesNotThrow(() => mock.handlers.touchStart({ touches: [touch], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchMove({ touches: [{ ...touch, clientY: 340 }], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchEnd({ touches: [], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchCancel({ touches: [], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.hide());
    assert.doesNotThrow(() => mock.handlers.show());
    assert.doesNotThrow(() => mock.frames.shift()(32));
  } finally {
    delete require.cache[entry];
    if (oldWx === undefined) delete globalThis.wx;
    else globalThis.wx = oldWx;
    if (oldRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = oldRaf;
  }
});

test('小游戏核心保留全部二十二种自由玩法', () => {
  const Core = require(path.join(ROOT, 'js/game-core.js'));
  assert.deepEqual(Object.keys(Core.MODES), [
    'classic', 'timed', 'precision', 'mono', 'survival', 'combo',
    'giant', 'blind', 'rain', 'rush', 'quest', 'gauntlet',
    'blackhole', 'pulse', 'blast', 'bomber', 'mines',
    'spinner', 'bumpers', 'rocks', 'gate', 'mixed',
  ]);
  const record = Core.mergeModeRecord({}, { mode: 'timed', score: 88, difficulty: 'hard', at: 100 });
  assert.equal(Core.summarizeModeRecords(record)[0].label, '限时');
});

test('小游戏八关存档保持线性解锁、锁定保护和最佳分', () => {
  const Mechanics = require(path.join(ROOT, 'js/mechanics-core.js'));
  assert.equal(Mechanics.CAMPAIGN_LEVELS.length, 8);
  assert.equal(Mechanics.CAMPAIGN_STORAGE_KEY, 'starlight-campaign-v1');
  const initial = Mechanics.normalizeCampaignProgress(null);
  assert.deepEqual(Mechanics.completeCampaignLevel(initial, 2, 999), initial);
  const first = Mechanics.completeCampaignLevel(initial, 1, 120);
  assert.equal(first.unlocked, 2);
  const replay = Mechanics.completeCampaignLevel(first, 1, 80);
  assert.equal(replay.bestScores['1'], 120);
  const second = Mechanics.completeCampaignLevel(replay, 2, 220);
  assert.equal(second.unlocked, 3);
  assert.deepEqual(second.completed, [1, 2]);
});
