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

function createWxMock(storage = {}, system = {}) {
  const handlers = {};
  const frames = [];
  const view = createCanvasMock(frames);
  const info = {
    windowWidth: 390,
    windowHeight: 844,
    screenWidth: 390,
    screenHeight: 844,
    pixelRatio: 3,
    statusBarHeight: 47,
    safeArea: { top: 47, bottom: 834, left: 0, right: 390, width: 390, height: 787 },
    ...system.info,
  };
  const capsule = system.capsule === undefined
    ? { top: 51, left: 288, width: 87, height: 32, right: 375, bottom: 83 }
    : system.capsule;
  const wx = {
    storage: { ...storage },
    handlers,
    frames,
    createCanvas() { return view.canvas; },
    getSystemInfoSync() { return info; },
    onTouchStart(handler) { handlers.touchStart = handler; },
    onTouchMove(handler) { handlers.touchMove = handler; },
    onTouchEnd(handler) { handlers.touchEnd = handler; },
    onTouchCancel(handler) { handlers.touchCancel = handler; },
    onHide(handler) { handlers.hide = handler; },
    onShow(handler) { handlers.show = handler; },
    getStorageSync(key) { return Object.prototype.hasOwnProperty.call(this.storage, key) ? this.storage[key] : ''; },
    setStorageSync(key, value) { this.storage[key] = value; },
  };
  if (system.menuButton !== false) {
    wx.getMenuButtonBoundingClientRect = () => {
      if (!capsule) throw new Error('胶囊不可用');
      return { ...capsule };
    };
  }
  return { wx, handlers, info, capsule, ...view };
}

/**
 * 在 mock 微信环境中真实加载小游戏入口。
 * @param {object} mock 微信 mock。
 * @param {(app: object) => void} run 断言回调。
 * @returns {*} 回调结果。
 */
function withApp(mock, run) {
  const oldWx = globalThis.wx;
  const oldRaf = globalThis.requestAnimationFrame;
  globalThis.wx = mock.wx;
  globalThis.requestAnimationFrame = (callback) => {
    mock.frames.push(callback);
    return mock.frames.length;
  };
  const entry = path.join(ROOT, 'game.js');
  try {
    delete require.cache[entry];
    return run(require(entry));
  } finally {
    delete require.cache[entry];
    if (oldWx === undefined) delete globalThis.wx;
    else globalThis.wx = oldWx;
    if (oldRaf === undefined) delete globalThis.requestAnimationFrame;
    else globalThis.requestAnimationFrame = oldRaf;
  }
}

function overlaps(a, b) {
  return a.x < b.x + b.width && b.x < a.x + a.width
    && a.y < b.y + b.height && b.y < a.y + a.height;
}

function assertRegionsClear(app, capsule) {
  if (!capsule) return;
  const rect = { x: capsule.left, y: capsule.top, width: capsule.width, height: capsule.height };
  for (const region of app.hitRegions) {
    assert.ok(!overlaps(region.rect, rect), `热区 ${region.id} 与胶囊重叠`);
  }
}

function assertRegionsInside(app) {
  for (const region of app.hitRegions) {
    const { rect } = region;
    assert.ok(rect.y >= -0.001, `${region.id} 越过屏幕顶部`);
    assert.ok(rect.y + rect.height <= app.height + 0.001, `${region.id} 越过屏幕底部`);
    assert.ok(rect.x >= -0.001 && rect.x + rect.width <= app.width + 0.001, `${region.id} 越过屏幕左右边界`);
  }
}

function assertDockSafe(app) {
  const limit = Math.min(app.height - app.safeBottom, app.height - 34);
  for (const id of ['records', 'modes']) {
    const region = app.hitRegions.find((item) => item.id === id);
    if (!region) continue;
    const bottom = region.rect.y + region.rect.height;
    assert.ok(bottom <= limit + 0.001, `${id} 热区侵入底部安全区`);
  }
}

function tapRegion(app, mock, id) {
  const region = app.hitRegions.find((item) => item.id === id);
  assert.ok(region, `缺少可点击热区 ${id}`);
  const touch = {
    identifier: 40,
    clientX: region.rect.x + region.rect.width / 2,
    clientY: region.rect.y + region.rect.height / 2,
  };
  mock.handlers.touchStart({ touches: [touch], changedTouches: [touch] });
  mock.handlers.touchEnd({ touches: [], changedTouches: [touch] });
}

function assertInside(rect, outer, message) {
  assert.ok(rect.x >= outer.x && rect.y >= outer.y
    && rect.x + rect.width <= outer.x + outer.width
    && rect.y + rect.height <= outer.y + outer.height, message);
}

function assertSafeAreas(app, mock) {
  const limit = app.height - app.safeBottom;
  for (const region of app.hitRegions) {
    assert.ok(region.rect.y >= app.capsuleBottom - 0.001, `${region.id} 侵入顶部状态栏`);
    assert.ok(region.rect.y + region.rect.height <= limit + 0.001, `${region.id} 侵入底部安全区`);
  }
  assertRegionsClear(app, mock.capsule);
}

function assertRegionsDisjoint(app) {
  const regions = app.hitRegions;
  for (let outer = 0; outer < regions.length; outer += 1) {
    for (let inner = outer + 1; inner < regions.length; inner += 1) {
      assert.ok(!overlaps(regions[outer].rect, regions[inner].rect),
        `热区 ${regions[outer].id} 与 ${regions[inner].id} 重叠`);
    }
  }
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

test('微信 mock 真实启动：home 首屏避让胶囊、可进入对局并返回', () => {
  const mock = createWxMock({
    'starlight-settings-v1': JSON.stringify({
      mode: 'timed', difficulty: 'hard', showTrajectory: true, planks: true,
    }),
  });
  withApp(mock, (app) => {
    for (const name of ['touchStart', 'touchMove', 'touchEnd', 'touchCancel', 'hide', 'show']) {
      assert.equal(typeof mock.handlers[name], 'function', `未注册 ${name}`);
    }
    assert.ok(mock.canvas.width > 0);
    assert.ok(mock.canvas.height > 0);
    assert.equal(app.screen, 'home', '启动首屏必须是主页');
    assert.equal(app.session.runMode.key, 'timed', '未恢复保存的模式');
    assert.equal(app.session.settings.difficulty, 'hard');
    assert.equal(mock.frames.length, 1);
    assert.doesNotThrow(() => mock.frames.shift()(16));
    assert.ok(mock.calls.length > 0, '首帧没有实际绘制');
    assert.equal(mock.frames.length, 1, '首帧后应继续调度');

    assert.equal(app.capsule.bottom, 83);
    assert.equal(app.contentTop, 91);
    assert.equal(app.safeBottom, 10);
    assert.equal(app.bottomInset, 34);
    assert.ok(app.appRect().y >= 83, 'app 容器侵入了胶囊区域');
    for (const id of [
      'home-start', 'home-modes', 'home-campaign', 'home-records',
      'settings', 'home-trajectory', 'home-difficulty-easy', 'home-difficulty-normal',
    ]) {
      assert.ok(app.hitRegions.some((region) => region.id === id), `主页缺少 ${id} 热区`);
    }
    assertRegionsClear(app, mock.capsule);
    assertRegionsInside(app);
    assertDockSafe(app);
    assertSafeAreas(app, mock);

    tapRegion(app, mock, 'home-start');
    assert.equal(app.screen, 'game', '开始游戏未进入对局');
    assert.equal(app.session.phase, 'playing');
    assert.equal(app.overlay, null, '进入对局残留了旧浮层');
    app.render(20);
    for (const id of ['settings', 'pause', 'records', 'modes', 'home']) {
      assert.ok(app.hitRegions.some((region) => region.id === id), `对局缺少 ${id} 热区`);
    }
    assertRegionsClear(app, mock.capsule);
    assertDockSafe(app);

    tapRegion(app, mock, 'pause');
    assert.equal(app.overlay, 'paused');
    app.render(24);
    tapRegion(app, mock, 'overlay-home');
    assert.equal(app.screen, 'home', '暂停浮层返回主页失败');
    assert.equal(app.overlay, null);

    app.render(28);
    tapRegion(app, mock, 'home-records');
    assert.equal(app.screen, 'records');
    app.render(30);
    tapRegion(app, mock, 'panel-back');
    assert.equal(app.screen, 'home', '主页打开的战绩关闭后应回到主页');

    app.render(32);
    tapRegion(app, mock, 'home-start');
    app.render(34);
    tapRegion(app, mock, 'home');
    assert.equal(app.screen, 'home', '对局左上 logo 未返回主页');

    const Core = require(path.join(ROOT, 'js/game-core.js'));
    for (const key of Object.keys(Core.MODES)) {
      assert.doesNotThrow(() => {
        app.startFree(key);
        app.session.update(20);
        app.render(36);
      }, `${key} 模式无法启动或绘制`);
      assert.equal(app.session.runMode.key, key);
      if (key === 'classic') {
        assert.equal(app.session.drop(), true);
        assert.doesNotThrow(() => {
          for (let frame = 0; frame < 8; frame += 1) app.session.update(16.7);
        });
      }
      if (key === 'blast') {
        const blastRegion = app.hitRegions.find((region) => region.id === 'blast');
        assert.ok(blastRegion, '点爆模式缺少画布内工具');
        assertInside(blastRegion.rect, app.boardRect(), '点爆工具不能放在底栏');
        assert.equal(app.session.mechanics.blastCharges, 2);
        assert.equal(app.session.toggleBlast(), true);
        assert.equal(app.session.detonate(), true);
        assert.equal(app.session.toggleBlast(), true);
        assert.equal(app.session.detonate(), true);
        assert.equal(app.session.mechanics.blastCharges, 0);
        assert.equal(app.session.toggleBlast(), false);
      }
    }
    app.startFree('classic');
    app.openPanel('modes');
    app.render(40);
    const modeView = app.scrollMeta.modes.viewport;
    const dragList = () => {
      const start = {
        identifier: 9,
        clientX: app.width / 2,
        clientY: modeView.y + modeView.height - 24,
      };
      const end = { ...start, clientY: modeView.y + 24 };
      mock.handlers.touchStart({ touches: [start], changedTouches: [start] });
      mock.handlers.touchMove({ touches: [end], changedTouches: [end] });
      mock.handlers.touchEnd({ touches: [], changedTouches: [end] });
    };
    // 单次拖动的位移上限是一屏，列表更长时需要连续两次
    dragList();
    dragList();
    app.render(48);
    assert.ok(app.scroll.modes > 0, '模式列表没有响应滚动');
    assert.ok(app.hitRegions.some((region) => region.id === 'mode-mixed'), '滚动后仍无法到达最后一个模式');
    tapRegion(app, mock, 'mode-mixed');
    assert.equal(app.screen, 'game');
    assert.equal(app.session.runMode.key, 'mixed');

    app.startFree('classic');
    assert.equal(app.session.discovered.size, 0);
    assert.equal(app.session.drop(), true);
    assert.equal(app.session.discovered.size, 1);
    app.render(50);
    tapRegion(app, mock, 'settings');
    assert.equal(app.screen, 'settings');
    app.render(52);
    tapRegion(app, mock, 'difficulty-easy');
    assert.equal(app.settings.difficulty, 'easy');
    assert.equal(app.session.settings.difficulty, 'easy');
    const trajectoryBefore = app.settings.showTrajectory;
    app.render(54);
    tapRegion(app, mock, 'setting-trajectory');
    assert.equal(app.settings.showTrajectory, !trajectoryBefore);
    const planksBefore = app.settings.planks;
    app.render(56);
    tapRegion(app, mock, 'setting-planks');
    assert.equal(app.settings.planks, !planksBefore);
    app.render(58);
    tapRegion(app, mock, 'settings-restart');
    assert.equal(app.session.discovered.size, 0);
    assert.equal(app.screen, 'settings');
    app.render(60);
    tapRegion(app, mock, 'panel-back');
    assert.equal(app.screen, 'game');
    assert.equal(app.session.phase, 'playing');

    app.render(62);
    tapRegion(app, mock, 'modes');
    app.render(64);
    tapRegion(app, mock, 'mode-campaign');
    assert.equal(app.screen, 'campaign');
    app.render(66);
    tapRegion(app, mock, 'panel-back');
    assert.equal(app.screen, 'game');
    app.render(68);
    tapRegion(app, mock, 'records');
    assert.equal(app.screen, 'records');
    app.render(70);
    tapRegion(app, mock, 'panel-back');
    assert.equal(app.screen, 'game');
    app.render(72);

    const touch = { identifier: 0, clientX: 180, clientY: 300, x: 180, y: 300 };
    assert.doesNotThrow(() => mock.handlers.touchStart({ touches: [touch], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchMove({ touches: [{ ...touch, clientY: 340 }], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchEnd({ touches: [], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.touchCancel({ touches: [], changedTouches: [touch] }));
    assert.doesNotThrow(() => mock.handlers.hide());
    assert.doesNotThrow(() => mock.handlers.show());
    assert.doesNotThrow(() => mock.frames.shift()(32));
  });
});

test('667 高小屏首帧无越界热区且顶部避让胶囊', () => {
  const mock = createWxMock({}, {
    info: {
      windowWidth: 375,
      windowHeight: 667,
      screenWidth: 375,
      screenHeight: 667,
      statusBarHeight: 20,
      safeArea: { top: 20, bottom: 667, left: 0, right: 375, width: 375, height: 647 },
    },
    capsule: { top: 24, left: 281, width: 87, height: 32, right: 368, bottom: 56 },
  });
  withApp(mock, (app) => {
    assert.equal(app.contentTop, 64);
    assert.equal(app.safeBottom, 8);
    mock.frames.shift()(16);
    app.render(20);
    assert.ok(app.appRect().y >= 56);
    assert.ok(app.boardRect().y + app.boardRect().height <= app.height - app.bottomInset + 0.001);
    assertRegionsInside(app);
    assertRegionsClear(app, mock.capsule);
    assertDockSafe(app);

    app.startFree('blast');
    app.render(24);
    assertRegionsInside(app);
    assertRegionsClear(app, mock.capsule);
    const blast = app.hitRegions.find((region) => region.id === 'blast');
    assert.ok(blast, '小屏点爆工具缺失');
    assertInside(blast.rect, app.boardRect(), '小屏点爆工具超出画布');
    assert.ok(app.boardRect().height > 120, '小屏游戏区被压缩过度');
  });
});

test('375×667 且底部安全区 34 时主页热区不越界、不重叠', () => {
  const mock = createWxMock({}, {
    info: {
      windowWidth: 375,
      windowHeight: 667,
      screenWidth: 375,
      screenHeight: 667,
      statusBarHeight: 44,
      safeArea: { top: 44, bottom: 633, left: 0, right: 375, width: 375, height: 589 },
    },
    capsule: { top: 51, left: 281, width: 87, height: 32, right: 368, bottom: 83 },
  });
  withApp(mock, (app) => {
    assert.equal(app.capsuleBottom, 83);
    assert.equal(app.safeBottom, 34);
    app.render(16);
    assertSafeAreas(app, mock);
    assertRegionsInside(app);
    assertRegionsDisjoint(app);
    const appBox = app.appRect();
    for (const region of app.hitRegions) {
      assertInside(region.rect, appBox, `${region.id} 超出 app 容器`);
    }
    for (const id of [
      'home-start', 'home-modes', 'home-campaign', 'home-records',
      'settings', 'home-trajectory', 'home-difficulty-easy', 'home-difficulty-hell',
    ]) {
      assert.ok(app.hitRegions.some((region) => region.id === id), `小屏主页缺少 ${id}`);
    }
    const layout = app.homeLayout();
    const lastBottom = layout.rects.trajectory.y + layout.rects.trajectory.height;
    assert.ok(lastBottom <= app.height - app.safeBottom + 0.001, '主页内容被底部安全区裁切');

    app.startFree('classic');
    app.render(20);
    assertSafeAreas(app, mock);
    assertDockSafe(app);
    app.togglePause();
    app.render(22);
    assertSafeAreas(app, mock);
    app.togglePause();
    for (const panel of ['settings', 'modes', 'records', 'campaign']) {
      app.openPanel(panel);
      app.render(24);
      assertSafeAreas(app, mock);
      assertRegionsInside(app);
    }
    app.closePanel();
    assert.ok(app.boardRect().height > 120, '小屏对局画布被压缩过度');
  });
});

test('瞄准吸附带：手指滑出画布左右仍投到最外位置', () => {
  const mock = createWxMock({});
  withApp(mock, (app) => {
    const Core = require(path.join(ROOT, 'js/game-core.js'));
    const { W } = require(path.join(ROOT, 'js/session.js'));
    const board = app.boardRect();
    const band = app.edgeBandPx();
    assert.ok(band >= 24 && band <= 28, '吸附带宽度应在 24~28 屏幕像素之间');
    const drag = (from, to) => {
      mock.handlers.touchStart({ touches: [from], changedTouches: [from] });
      mock.handlers.touchMove({ touches: [to], changedTouches: [to] });
    };

    app.startFree('classic');
    app.render(60);
    const leftRadius = app.session.currentRadius();
    const leftStart = { identifier: 5, clientX: board.x - band / 2, clientY: board.y + 160 };
    const leftOut = { ...leftStart, clientX: board.x - band - 30 };
    drag(leftStart, leftOut);
    assert.equal(app.aimEdge, 'left', '左侧吸附未生效');
    assert.equal(app.session.aimX, Core.clampAim(0, leftRadius, W), '左侧未吸到最外可投位置');
    assert.doesNotThrow(() => app.render(61), '吸附光带绘制失败');
    mock.handlers.touchEnd({ touches: [], changedTouches: [leftOut] });
    assert.equal(app.session.aimX, Core.clampAim(0, leftRadius, W), '松手后投星不在最左侧');
    assert.equal(app.aimEdge, null, '松手后未清除吸附标记');

    app.startFree('classic');
    app.render(62);
    const rightRadius = app.session.currentRadius();
    const rightStart = {
      identifier: 6,
      clientX: board.x + board.width + band / 2,
      clientY: board.y + 180,
    };
    const rightOut = { ...rightStart, clientX: board.x + board.width + band + 30 };
    drag(rightStart, rightOut);
    assert.equal(app.aimEdge, 'right', '右侧吸附未生效');
    assert.equal(app.session.aimX, Core.clampAim(W, rightRadius, W), '右侧未吸到最外可投位置');
    mock.handlers.touchEnd({ touches: [], changedTouches: [rightOut] });
    assert.equal(app.session.aimX, Core.clampAim(W, rightRadius, W), '松手后投星不在最右侧');

    app.startFree('classic');
    app.render(64);
    const midRadius = app.session.currentRadius();
    const midStart = { identifier: 7, clientX: board.x + board.width / 2, clientY: board.y + 170 };
    const midMove = { ...midStart, clientX: midStart.clientX + 24 };
    drag(midStart, midMove);
    const expected = Core.clampAim((midMove.clientX - board.x) / board.scale, midRadius, W);
    assert.equal(app.session.aimX, expected, '中间区域瞄准被吸附带干扰');
    assert.equal(app.aimEdge, null, '中间区域不应标记吸附');

    const before = app.session.aimX;
    const far = { identifier: 8, clientX: midStart.clientX, clientY: board.y + board.height + 240 };
    mock.handlers.touchStart({ touches: [far], changedTouches: [far] });
    mock.handlers.touchEnd({ touches: [], changedTouches: [far] });
    assert.equal(app.session.aimX, before, '画布外过远处仍被换算成瞄准');
  });
});

test('缺少胶囊接口时回退到状态栏下 44px', () => {
  const mock = createWxMock({}, { menuButton: false });
  withApp(mock, (app) => {
    assert.equal(app.capsule, null);
    assert.equal(app.capsuleBottom, app.statusBar + 44);
    assert.equal(app.contentTop, app.statusBar + 52);
    assert.equal(app.appRect().y, app.statusBar + 44);
    mock.frames.shift()(16);
    assertRegionsInside(app);
    assertDockSafe(app);
  });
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
