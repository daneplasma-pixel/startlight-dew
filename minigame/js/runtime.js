'use strict';

const { GameSession, W, H } = require('./session.js');
const { CampaignStore, RecordStore, STORAGE, readStorage, writeStorage } = require('./storage.js');
const {
  PALETTE,
  roundedRect,
  drawGlint,
  drawStar,
  drawScreenBackground,
  drawGlassCard,
  drawIcon,
  drawButton,
  drawSwitch,
  ellipsize,
} = require('./drawing.js');

/** 主页纵向布局预设：先试标准档，空间不足时退到紧凑档。 */
const HOME_PRESETS = Object.freeze({
  roomy: Object.freeze([
    Object.freeze({
      brand: 92, mode: 106, start: 66, entry: 58, entryGap: 10,
      difficulty: 50, trajectory: 34, spacing: 20, hint: true,
    }),
    Object.freeze({
      brand: 72, mode: 90, start: 58, entry: 50, entryGap: 8,
      difficulty: 44, trajectory: 30, spacing: 10, hint: false,
    }),
  ]),
  dense: Object.freeze([
    Object.freeze({
      brand: 62, mode: 76, start: 48, entry: 50, entryGap: 8,
      difficulty: 42, trajectory: 30, spacing: 10, hint: true,
    }),
    Object.freeze({
      brand: 50, mode: 62, start: 44, entry: 40, entryGap: 6,
      difficulty: 36, trajectory: 26, spacing: 6, hint: false,
    }),
  ]),
});

/** 将触摸事件中的点转换为画布逻辑坐标。 */
function touchPoint(touch) {
  if (!touch) return null;
  const x = Number.isFinite(touch.clientX) ? touch.clientX : touch.x;
  const y = Number.isFinite(touch.clientY) ? touch.clientY : touch.y;
  return Number.isFinite(x) && Number.isFinite(y) ? { x, y } : null;
}

/** 判断点是否位于矩形内。 */
function contains(rect, point) {
  return Boolean(rect && point
    && point.x >= rect.x && point.x <= rect.x + rect.width
    && point.y >= rect.y && point.y <= rect.y + rect.height);
}

/** 求两个矩形的可见交集。 */
function intersection(a, b) {
  if (!b) return { ...a };
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const right = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return { x, y, width: Math.max(0, right - x), height: Math.max(0, bottom - y) };
}

/** 微信小游戏 Canvas 触屏运行时与网页风玻璃 UI。 */
class StarlightRuntime {
  /**
   * @param {object} options 运行时依赖。
   * @param {object} options.wx 微信小游戏宿主接口。
   * @param {object} options.Matter Matter.js 命名空间。
   * @param {object} options.Core 合成规则模块。
   * @param {object} options.Mechanics 机关规则模块。
   * @param {Function} options.MechanicsController 机关控制器类。
   */
  constructor({ wx, Matter, Core, Mechanics, MechanicsController }) {
    this.wx = wx;
    this.Core = Core;
    this.Mechanics = Mechanics;
    this.canvas = null;
    this.ctx = null;
    this.screen = 'home';
    this.overlay = null;
    this.panelFrom = null;
    this.panelReturn = null;
    this.statusBar = 0;
    this.capsule = null;
    this.capsuleBottom = 44;
    this.contentTop = 52;
    this.safeBottom = 8;
    this.bottomInset = 34;
    this.lastResult = null;
    this.lastFrame = 0;
    this.touch = null;
    this.aimEdge = null;
    this.hitRegions = [];
    this.scroll = { modes: 0, campaign: 0, records: 0 };
    this.scrollMeta = {};
    this.recordTab = 'modes';
    this.renderingBackground = false;
    this.settings = Core.normalizeSettings(readStorage(wx, STORAGE.settings, null));
    this.campaign = new CampaignStore(wx, Mechanics);
    this.records = new RecordStore(wx, Core);
    this.session = new GameSession({
      Matter,
      Core,
      Mechanics,
      MechanicsController,
      onFinish: (result) => this.handleFinish(result),
      onClear: (result) => {
        this.lastResult = result;
        this.overlay = 'clear';
      },
    });
    this.session.start({
      mode: this.settings.mode,
      difficulty: this.settings.difficulty,
      showTrajectory: this.settings.showTrajectory,
      planks: this.settings.planks,
    });
    this.frame = this.frame.bind(this);
  }

  /** 创建画布、适配状态栏与胶囊、注册触摸与生命周期并启动首帧。 */
  start() {
    const info = this.wx.getSystemInfoSync();
    this.width = Math.max(1, info.windowWidth || info.screenWidth || 375);
    this.height = Math.max(1, info.windowHeight || info.screenHeight || 667);
    this.dpr = Math.max(1, Math.min(3, info.pixelRatio || 1));
    const safe = info.safeArea || {};
    this.statusBar = Math.max(0, info.statusBarHeight || safe.top || 0);
    this.capsule = this.readCapsule();
    this.capsuleBottom = this.capsule ? this.capsule.bottom : this.statusBar + 44;
    this.contentTop = this.capsuleBottom + 8;
    this.safeBottom = Math.max(8, this.height - (Number.isFinite(safe.bottom) ? safe.bottom : this.height));
    this.bottomInset = Math.max(this.safeBottom, 34);
    this.canvas = this.wx.createCanvas();
    this.canvas.width = Math.round(this.width * this.dpr);
    this.canvas.height = Math.round(this.height * this.dpr);
    this.ctx = this.canvas.getContext('2d');
    const globalRaf = globalThis.requestAnimationFrame;
    this.raf = typeof this.canvas.requestAnimationFrame === 'function'
      ? this.canvas.requestAnimationFrame.bind(this.canvas)
      : typeof globalRaf === 'function' ? globalRaf.bind(globalThis) : null;
    if (typeof this.raf !== 'function') throw new Error('当前环境不支持 requestAnimationFrame');
    this.wx.onTouchStart((event) => this.onTouchStart(event));
    this.wx.onTouchMove((event) => this.onTouchMove(event));
    this.wx.onTouchEnd((event) => this.onTouchEnd(event));
    this.wx.onTouchCancel((event) => this.onTouchCancel(event));
    this.wx.onHide(() => this.onHide());
    this.wx.onShow(() => this.onShow());
    this.raf(this.frame);
  }

  /**
   * 读取微信右上角胶囊矩形，接口缺失或数值异常时返回空。
   * @returns {{x:number,y:number,width:number,height:number,right:number,bottom:number}|null} 胶囊矩形。
   */
  readCapsule() {
    try {
      if (typeof this.wx.getMenuButtonBoundingClientRect !== 'function') return null;
      const rect = this.wx.getMenuButtonBoundingClientRect();
      if (!rect || !Number.isFinite(rect.bottom) || !(rect.height > 0)) return null;
      return {
        x: rect.left,
        y: rect.top,
        width: rect.width,
        height: rect.height,
        right: rect.right,
        bottom: rect.bottom,
      };
    } catch {
      return null;
    }
  }

  /** 调度下一帧，并保留画布与全局 RAF 两种实现。 */
  schedule() {
    this.raf(this.frame);
  }

  /**
   * 游戏主循环，面板与浮层打开时不推进物理。
   * @param {number} timestamp RAF 时间戳。
   */
  frame(timestamp) {
    const delta = this.lastFrame ? Math.min(50, Math.max(0, timestamp - this.lastFrame)) : 0;
    this.lastFrame = timestamp;
    if (this.screen === 'game' && !this.overlay) this.session.update(delta);
    this.render(timestamp);
    this.schedule();
  }

  /** 切到后台时保存最佳分并自动暂停。 */
  onHide() {
    if (this.screen === 'game' && this.session.phase === 'playing') {
      this.session.pause();
      this.overlay = 'paused';
    }
    this.persistLiveBest();
    this.touch = null;
    this.aimEdge = null;
  }

  /** 回到前台时重置帧间隔，避免补算后台时间。 */
  onShow() {
    this.lastFrame = 0;
    this.touch = null;
    this.aimEdge = null;
  }

  /** 保存当前对局最佳分但不增加局数。 */
  persistLiveBest() {
    if (this.session.phase === 'idle') return;
    this.records.persistBest(this.session.result().record);
  }

  /** 保存全局设置。 */
  saveSettings() {
    writeStorage(this.wx, STORAGE.settings, this.settings);
  }

  /**
   * 打开玻璃面板，并记录来源页面与进入前的对局状态。
   * @param {'settings'|'modes'|'campaign'|'records'} panel 面板名称。
   */
  openPanel(panel) {
    if (this.screen === panel) return;
    if (this.screen === 'game' || this.screen === 'home') this.panelFrom = this.screen;
    if (this.screen === 'game') {
      this.panelReturn = { phase: this.session.phase, overlay: this.overlay };
      if (this.session.phase === 'playing') this.session.pause();
    }
    this.overlay = null;
    this.screen = panel;
    this.touch = null;
    this.aimEdge = null;
    if (panel === 'campaign') this.campaign.load();
    if (panel === 'records') this.scroll.records = 0;
  }

  /** 关闭面板，回到来源页面；来源为对局时恢复暂停前状态。 */
  closePanel() {
    if (this.panelFrom === 'home') {
      this.panelFrom = null;
      this.panelReturn = null;
      this.overlay = null;
      this.screen = 'home';
      this.touch = null;
      this.lastFrame = 0;
      return;
    }
    this.returnToGame();
  }

  /** 关闭面板并恢复游戏、暂停或结算状态。 */
  returnToGame() {
    const saved = this.panelReturn;
    this.panelReturn = null;
    this.panelFrom = null;
    this.screen = 'game';
    this.touch = null;
    if (saved?.phase === 'playing' && this.session.phase === 'paused') this.session.resume();
    this.overlay = this.session.phase === 'playing' ? null : saved?.overlay || null;
    this.lastFrame = 0;
  }

  /** 回到主页，进行中的对局自动暂停并保留供继续。 */
  goHome() {
    this.persistLiveBest();
    this.panelFrom = null;
    this.panelReturn = null;
    if (this.session.phase === 'playing') this.session.pause();
    this.overlay = null;
    this.screen = 'home';
    this.touch = null;
    this.aimEdge = null;
    this.lastFrame = 0;
  }

  /** 从主页进入对局，清除旧浮层并恢复暂停中的对局。 */
  enterGame() {
    this.panelFrom = null;
    this.panelReturn = null;
    this.overlay = null;
    if (this.session.phase === 'paused') this.session.resume();
    this.screen = 'game';
    this.touch = null;
    this.aimEdge = null;
    this.lastFrame = 0;
  }

  /**
   * 开始指定自由模式。
   * @param {string} modeKey 模式键。
   */
  startFree(modeKey) {
    const mode = this.Core.getMode(modeKey);
    this.settings = this.Core.normalizeSettings({ ...this.settings, mode: mode.key });
    this.saveSettings();
    this.session.start({
      mode: mode.key,
      difficulty: this.settings.difficulty,
      showTrajectory: this.settings.showTrajectory,
      planks: this.settings.planks,
    });
    this.panelReturn = null;
    this.panelFrom = null;
    this.lastResult = null;
    this.overlay = null;
    this.screen = 'game';
    this.aimEdge = null;
    this.lastFrame = 0;
  }

  /**
   * 开始已解锁的闯关关卡。
   * @param {number} levelNumber 关卡号。
   * @returns {boolean} 是否成功进入。
   */
  startCampaign(levelNumber) {
    this.campaign.load();
    if (!this.campaign.isUnlocked(levelNumber)) return false;
    this.session.start({
      mode: 'classic',
      difficulty: this.Mechanics.getCampaignLevel(levelNumber).difficulty,
      campaignLevel: levelNumber,
      showTrajectory: this.settings.showTrajectory,
      planks: false,
    });
    this.panelReturn = null;
    this.panelFrom = null;
    this.lastResult = null;
    this.overlay = null;
    this.screen = 'game';
    this.aimEdge = null;
    this.lastFrame = 0;
    return true;
  }

  /** 记录失败或闯关达标结果。 */
  handleFinish(result) {
    this.records.recordRun(result.record);
    if (result.completed && result.level !== null) {
      this.campaign.complete(result.level, result.score);
    } else {
      this.lastResult = result;
      this.overlay = 'gameover';
    }
  }

  /** 切换暂停与继续状态。 */
  togglePause() {
    if (this.session.phase === 'playing') {
      this.session.pause();
      this.overlay = 'paused';
    } else if (this.session.phase === 'paused') {
      this.session.resume();
      this.overlay = null;
      this.lastFrame = 0;
    }
  }

  /** 重开当前自由模式或闯关，设置面板保持打开。 */
  restart() {
    this.persistLiveBest();
    if (this.session.campaignLevel === null) {
      this.session.start({
        mode: this.session.runMode.key,
        difficulty: this.settings.difficulty,
        showTrajectory: this.settings.showTrajectory,
        planks: this.settings.planks,
      });
    } else {
      this.session.restart();
    }
    if (this.panelReturn) this.panelReturn = { phase: 'playing', overlay: null };
    this.lastResult = null;
    this.overlay = null;
    this.aimEdge = null;
    this.lastFrame = 0;
  }

  /** 切换轨迹并同步到当前对局。 */
  toggleTrajectory() {
    const value = !this.settings.showTrajectory;
    this.settings = this.Core.normalizeSettings({ ...this.settings, showTrajectory: value });
    this.session.settings.showTrajectory = value;
    this.saveSettings();
  }

  /** 切换木条并立即更新当前物理世界。 */
  togglePlanks() {
    const value = !this.settings.planks;
    this.settings = this.Core.normalizeSettings({ ...this.settings, planks: value });
    this.session.settings.planks = value;
    this.session.createBars();
    this.saveSettings();
  }

  /**
   * 修改自由玩法难度，并按网页语义重开本局。
   * @param {string} difficulty 难度键。
   */
  setDifficulty(difficulty) {
    const next = this.Core.normalizeSettings({ ...this.settings, difficulty }).difficulty;
    if (next === this.settings.difficulty) return;
    this.settings = this.Core.normalizeSettings({ ...this.settings, difficulty: next });
    this.saveSettings();
    if (this.session.campaignLevel === null) this.restart();
  }

  /** 圆角玻璃 app 容器区域，顶部避开胶囊、底部留出安全距离。 */
  appRect() {
    const width = Math.min(470, this.width - (this.width >= 520 ? 28 : 12));
    const top = this.capsuleBottom;
    const bottom = this.height - this.bottomInset;
    const height = Math.max(220, bottom - top);
    return {
      x: (this.width - width) / 2,
      y: top,
      width,
      height,
      bottom: top + height,
      radius: this.width >= 520 ? 28 : 24,
    };
  }

  /** 顶部品牌行尺寸，小屏压缩字号与间距。 */
  headMetrics() {
    const app = this.appRect();
    const tight = app.height < 620 || app.width < 340;
    return {
      top: this.contentTop,
      height: tight ? 40 : 48,
      gap: tight ? 3 : 5,
      compact: tight,
      control: tight ? 29 : 34,
    };
  }

  /** 得分进度行尺寸。 */
  progressMetrics() {
    const head = this.headMetrics();
    return { top: head.top + head.height + head.gap, height: 30, compact: head.compact };
  }

  /** 游戏区在玻璃 app 内的适配矩形。 */
  boardRect() {
    const app = this.appRect();
    const progress = this.progressMetrics();
    const dockHeight = app.height < 620 ? 76 : 88;
    const top = progress.top + progress.height + 4;
    const bottom = app.y + app.height - dockHeight - 12;
    const availableHeight = Math.max(120, bottom - top);
    const scale = Math.max(0.18, Math.min((app.width - 20) / W, availableHeight / H));
    const width = W * scale;
    const height = H * scale;
    return {
      x: app.x + (app.width - width) / 2,
      y: top + Math.max(0, (availableHeight - height) / 2),
      width,
      height,
      scale,
    };
  }

  /** 将屏幕触点换算到 420×680 游戏区。 */
  boardPoint(point) {
    const board = this.boardRect();
    if (!contains(board, point)) return null;
    return { x: (point.x - board.x) / board.scale, y: (point.y - board.y) / board.scale };
  }

  /** 左右吸附带的屏幕像素宽度，随屏宽收在 24~28 之间。 */
  edgeBandPx() {
    return Math.max(24, Math.min(28, this.width * 0.066));
  }

  /**
   * 将屏幕触点换算到 420×680 逻辑坐标，允许手指滑出画布。
   * 横坐标夹到 [0, W]，纵向只放宽画布高度的 8%，超出即视为无法判定。
   * @param {{x:number,y:number}} point 屏幕触点。
   * @returns {{x:number,y:number}|null} 逻辑坐标，无法判定时返回空。
   */
  boardPointLoose(point) {
    if (!point) return null;
    const board = this.boardRect();
    const side = this.edgeBandPx() + board.scale * 4;
    const slack = Math.max(16, board.height * 0.08);
    if (point.x < board.x - side || point.x > board.x + board.width + side) return null;
    if (point.y < board.y - slack || point.y > board.y + board.height + slack) return null;
    return {
      x: Math.max(0, Math.min(W, (point.x - board.x) / board.scale)),
      y: Math.max(0, Math.min(H, (point.y - board.y) / board.scale)),
    };
  }

  /** 判断触点是否落在画布左右外扩的吸附带内（纵向须在画布内）。 */
  inEdgeBand(point) {
    const board = this.boardRect();
    if (!point || point.y < board.y || point.y > board.y + board.height) return false;
    const band = this.edgeBandPx();
    const outside = point.x < board.x || point.x > board.x + board.width;
    return outside && point.x >= board.x - band && point.x <= board.x + board.width + band;
  }

  /**
   * 解析触点的投星瞄准点，进入吸附带即吸到最外可投位置。
   * @param {{x:number,y:number}} point 屏幕触点。
   * @returns {{x:number, edge:('left'|'right'|null)}|null} 逻辑瞄准点与吸附方向。
   */
  dropAimAt(point) {
    const loose = this.boardPointLoose(point);
    if (!loose) return null;
    const band = this.edgeBandPx() / this.boardRect().scale;
    if (loose.x <= band) return { x: 0, edge: 'left' };
    if (loose.x >= W - band) return { x: W, edge: 'right' };
    return { x: loose.x, edge: null };
  }

  /**
   * 更新投星瞄准与吸附状态。
   * @param {{x:number,y:number}} point 屏幕触点。
   * @returns {boolean} 是否命中可投区域。
   */
  aimDropAt(point) {
    const aim = this.dropAimAt(point);
    if (!aim) return false;
    this.aimEdge = aim.edge;
    this.session.aim(aim.x);
    return true;
  }

  /**
   * 更新点爆瞄准坐标，同样允许指针滑出画布左右。
   * @param {{x:number,y:number}} point 屏幕触点。
   * @returns {boolean} 是否命中可判定区域。
   */
  aimBlastAt(point) {
    const loose = this.boardPointLoose(point);
    if (!loose) return false;
    this.aimEdge = null;
    this.session.aimBlast(loose);
    return true;
  }

  /** 将游戏区矩形换算为屏幕触摸热区。 */
  boardRegion(rect) {
    const board = this.boardRect();
    return {
      x: board.x + rect.x * board.scale,
      y: board.y + rect.y * board.scale,
      width: rect.width * board.scale,
      height: rect.height * board.scale,
    };
  }

  /**
   * 注册当帧触摸热区；背景、浮层底层均不可误触。
   * @param {string} id 热区标识。
   * @param {object} rect 热区矩形。
   * @param {Function} action 点击回调。
   * @param {object|null} [clip=null] 滚动视口裁剪。
   * @param {boolean} [modal=false] 是否属于浮层。
   */
  region(id, rect, action, clip = null, modal = false) {
    if (this.renderingBackground || (this.screen === 'game' && this.overlay && !modal)) return;
    const visible = intersection(rect, clip);
    if (visible.width <= 0 || visible.height <= 0) return;
    this.hitRegions.push({ id, rect: visible, action, modal, screen: this.screen, overlay: this.overlay });
  }

  /** 查找触点最上层热区。 */
  findRegion(point) {
    for (let index = this.hitRegions.length - 1; index >= 0; index -= 1) {
      const region = this.hitRegions[index];
      if (region.screen !== this.screen || region.overlay !== this.overlay) continue;
      if (contains(region.rect, point)) return region;
    }
    return null;
  }

  /** 从微信触摸事件取当前触点。 */
  eventPoint(event, end = false) {
    const changed = event?.changedTouches || [];
    const touches = event?.touches || [];
    const id = this.touch?.id;
    const touch = changed.find((item) => item.identifier === id)
      || (!end ? touches.find((item) => item.identifier === id) : null)
      || changed[0] || touches[0];
    return touchPoint(touch);
  }

  /** 处理按下，区分按钮、滚动列表和游戏手势。 */
  onTouchStart(event) {
    if (this.touch) return;
    const touch = event?.touches?.[0] || event?.changedTouches?.[0];
    const point = touchPoint(touch);
    if (!point) return;
    const region = this.findRegion(point);
    this.touch = {
      id: touch.identifier ?? 0,
      startX: point.x,
      startY: point.y,
      lastX: point.x,
      lastY: point.y,
      moved: false,
      scrolling: false,
      region,
      gameGesture: null,
    };
    if (this.screen === 'game' && !this.overlay && !region && this.session.phase === 'playing') {
      // 画布左右外扩的吸附带允许起手，否则最边路难以触发
      const startable = Boolean(this.boardPoint(point)) || this.inEdgeBand(point);
      if (startable) {
        if (this.session.mechanics.blastArmed) {
          this.touch.gameGesture = 'blast';
          this.aimBlastAt(point);
        } else {
          this.touch.gameGesture = 'drop';
          this.aimDropAt(point);
        }
      }
    }
  }

  /** 处理拖动，列表纵向滚动与游戏瞄准互斥。 */
  onTouchMove(event) {
    if (!this.touch) return;
    const point = this.eventPoint(event);
    if (!point) return;
    const state = this.touch;
    const dy = point.y - state.lastY;
    if (Math.hypot(point.x - state.startX, point.y - state.startY) > 7) state.moved = true;
    const meta = this.scrollMeta[this.screen];
    if (this.screen !== 'game' && meta && contains(meta.viewport, { x: state.startX, y: state.startY })
      && (state.scrolling || Math.abs(point.y - state.startY) > 7)) {
      state.scrolling = true;
      this.scroll[this.screen] = Math.max(0, Math.min(
        Math.max(0, meta.contentHeight - meta.viewport.height),
        this.scroll[this.screen] - dy,
      ));
    } else if (state.gameGesture === 'drop') {
      this.aimDropAt(point);
    } else if (state.gameGesture === 'blast') {
      this.aimBlastAt(point);
    }
    state.lastX = point.x;
    state.lastY = point.y;
  }

  /** 处理松手，投星、点爆或触发按钮。 */
  onTouchEnd(event) {
    if (!this.touch) return;
    const state = this.touch;
    const point = this.eventPoint(event, true) || { x: state.lastX, y: state.lastY };
    this.touch = null;
    if (state.scrolling) return;
    if (state.gameGesture === 'drop') {
      this.aimDropAt(point);
      this.aimEdge = null;
      this.session.drop();
      return;
    }
    if (state.gameGesture === 'blast') {
      this.aimBlastAt(point);
      this.session.detonate();
      return;
    }
    if (!state.moved && state.region && contains(state.region.rect, point)) state.region.action();
  }

  /** 系统取消触摸时不投星也不消耗点爆次数。 */
  onTouchCancel() {
    this.touch = null;
    this.aimEdge = null;
  }

  /** 绘制网页风艺术标题与金色下划线。 */
  drawArtTitle(text, x, y, maxWidth, compact) {
    const ctx = this.ctx;
    let fontSize = compact ? 19 : 23;
    const setFont = () => { ctx.font = `700 ${fontSize}px "STKaiti","KaiTi",serif`; };
    setFont();
    const chars = [...text];
    let widths = chars.map((char) => ctx.measureText(char).width);
    const spacing = compact ? 1 : 2;
    let total = widths.reduce((sum, value) => sum + value, 0) + spacing * (chars.length - 1);
    if (total > maxWidth) {
      fontSize = Math.max(15, fontSize * maxWidth / total);
      setFont();
      widths = chars.map((char) => ctx.measureText(char).width);
      total = widths.reduce((sum, value) => sum + value, 0) + spacing * (chars.length - 1);
    }
    const ink = ctx.createLinearGradient(x, y, x + total, y);
    ink.addColorStop(0, '#573A20');
    ink.addColorStop(0.42, '#D5A049');
    ink.addColorStop(0.56, '#F6DC9B');
    ink.addColorStop(1, '#4D331C');
    ctx.save();
    ctx.fillStyle = ink;
    ctx.shadowColor = 'rgba(150,101,43,.22)';
    ctx.shadowBlur = 5;
    ctx.shadowOffsetY = 2;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'alphabetic';
    let cursor = x;
    chars.forEach((char, index) => {
      ctx.fillText(char, cursor, y);
      cursor += widths[index] + spacing;
    });
    ctx.restore();
    const line = ctx.createLinearGradient(x, 0, x + total, 0);
    line.addColorStop(0, 'rgba(160,108,50,0)');
    line.addColorStop(0.5, '#F6D691');
    line.addColorStop(1, 'rgba(160,108,50,0)');
    ctx.fillStyle = line;
    roundedRect(ctx, x, y + 4, total, 2, 1);
    ctx.fill();
  }

  /** 绘制头部圆形玻璃按钮。 */
  drawCircleControl(rect, icon, id, action) {
    const ctx = this.ctx;
    const fill = ctx.createLinearGradient(0, rect.y, 0, rect.y + rect.height);
    fill.addColorStop(0, '#FFFEF6');
    fill.addColorStop(1, '#FFF8E9');
    ctx.fillStyle = fill;
    ctx.beginPath();
    ctx.arc(rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#F1E2C6';
    ctx.lineWidth = 1;
    ctx.stroke();
    drawIcon(ctx, icon, rect.x + rect.width / 2, rect.y + rect.height / 2, rect.width * 0.47, '#9A7855');
    if (id) this.region(id, rect, action);
  }

  /** 绘制 app-head、右侧控制与点亮胶囊。 */
  drawGameHeader(now) {
    const ctx = this.ctx;
    const app = this.appRect();
    const head = this.headMetrics();
    const compact = head.compact;
    const top = head.top;
    const centerY = top + head.height / 2;
    const control = head.control;
    const nextSize = compact ? 30 : 36;
    const dexWidth = compact ? 52 : 60;
    const dexHeight = compact ? 26 : 30;
    const gap = compact ? 4 : 6;
    let right = app.x + app.width - 12;
    const dex = { x: right - dexWidth, y: centerY - dexHeight / 2, width: dexWidth, height: dexHeight };
    right = dex.x - gap;
    const next = { x: right - nextSize, y: centerY - nextSize / 2, width: nextSize, height: nextSize };
    right = next.x - gap;
    const pause = { x: right - control, y: centerY - control / 2, width: control, height: control };
    right = pause.x - gap;
    const settings = { x: right - control, y: centerY - control / 2, width: control, height: control };

    const markX = app.x + 22;
    ctx.save();
    ctx.shadowColor = 'rgba(243,200,104,.7)';
    ctx.shadowBlur = 8;
    drawGlint(ctx, markX, centerY, compact ? 9 : 11, '#E0AB45');
    ctx.restore();
    const titleX = markX + (compact ? 14 : 17);
    ctx.fillStyle = '#C3A37C';
    ctx.font = '600 6px Georgia,serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('S T A R L I G H T  M A Z E', titleX, centerY - (compact ? 16 : 19));
    this.drawArtTitle('星光迷路', titleX, centerY + (compact ? 8 : 10), settings.x - titleX - 8, compact);
    this.region('home', {
      x: app.x + 6,
      y: top,
      width: Math.max(70, settings.x - app.x - 12),
      height: head.height,
    }, () => this.goHome());

    this.drawCircleControl(settings, 'settings', 'settings', () => this.openPanel('settings'));
    this.drawCircleControl(pause, this.session.phase === 'paused' ? 'play' : 'pause', 'pause', () => this.togglePause());
    ctx.fillStyle = 'rgba(255,254,246,.84)';
    ctx.beginPath();
    ctx.arc(next.x + nextSize / 2, next.y + nextSize / 2, nextSize / 2, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = '#F1E2C6';
    ctx.stroke();
    const nx = next.x + nextSize / 2;
    const ny = next.y + nextSize / 2;
    if (this.session.nextIsBomb()) {
      this.session.mechanics.drawBombPreview(ctx, nx, ny, nextSize * 0.34, now);
    } else if (this.session.runMode.blind) {
      ctx.fillStyle = '#B08F5E';
      ctx.font = `700 ${compact ? 17 : 20}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', nx, ny + 1);
    } else if (this.session.nextType) {
      drawStar(ctx, this.session.nextType, nx, ny, nextSize * 0.42, 0, true);
    }
    const dexFill = ctx.createLinearGradient(0, dex.y, 0, dex.y + dex.height);
    dexFill.addColorStop(0, '#FBECC8');
    dexFill.addColorStop(1, '#F7E2B1');
    ctx.fillStyle = dexFill;
    roundedRect(ctx, dex.x, dex.y, dex.width, dex.height, dex.height / 2);
    ctx.fill();
    ctx.strokeStyle = '#F0D69C';
    ctx.stroke();
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    let cursor = dex.x + 6;
    ctx.fillStyle = '#AD8556';
    ctx.font = `${compact ? 8 : 9}px sans-serif`;
    ctx.fillText('点亮', cursor, centerY);
    cursor += ctx.measureText('点亮').width + 2;
    ctx.fillStyle = '#6A4626';
    ctx.font = `800 ${compact ? 13 : 15}px sans-serif`;
    const countText = String(this.session.discovered.size);
    ctx.fillText(countText, cursor, centerY);
    cursor += ctx.measureText(countText).width + 1;
    ctx.fillStyle = '#AD8556';
    ctx.font = '7px sans-serif';
    ctx.fillText('/15', cursor, centerY + 1);
  }

  /** 绘制得分、发光进度条和星光目标图标。 */
  drawProgress() {
    const ctx = this.ctx;
    const app = this.appRect();
    const metrics = this.progressMetrics();
    const y = metrics.top;
    const left = app.x + 16;
    drawGlint(ctx, left + 4, y + 10, 4.5, '#E0AB45');
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = '#BB8F57';
    ctx.font = '600 10px sans-serif';
    ctx.fillText('得分', left + 12, y + 10);
    ctx.fillStyle = '#6A4626';
    ctx.font = '700 14px sans-serif';
    ctx.fillText(String(this.session.score), left + 39, y + 10);
    const scoreWidth = ctx.measureText(String(this.session.score)).width;
    ctx.fillStyle = '#BB8F57';
    ctx.font = '10px sans-serif';
    const target = this.session.target > 0 ? this.session.target : '∞';
    ctx.fillText(`/${target}`, left + 43 + scoreWidth, y + 10);
    const labelWidth = 55 + scoreWidth + ctx.measureText(`/${target}`).width;
    const giftX = app.x + app.width - 31;
    const trackX = left + labelWidth + 9;
    const trackWidth = Math.max(26, giftX - 20 - trackX);
    ctx.fillStyle = '#F4E4C2';
    roundedRect(ctx, trackX, y + 6, trackWidth, 9, 5);
    ctx.fill();
    const ratio = this.session.target > 0
      ? Math.min(1, this.session.score / this.session.target)
      : Math.min(1, this.session.score / 300);
    if (ratio > 0) {
      ctx.save();
      ctx.shadowColor = 'rgba(240,190,96,.85)';
      ctx.shadowBlur = 9;
      const fill = ctx.createLinearGradient(trackX, 0, trackX + trackWidth, 0);
      fill.addColorStop(0, '#F7DA93');
      fill.addColorStop(1, '#EEBA50');
      ctx.fillStyle = fill;
      roundedRect(ctx, trackX, y + 6, Math.max(9, trackWidth * ratio), 9, 5);
      ctx.fill();
      ctx.fillStyle = '#FFF7DD';
      ctx.beginPath();
      ctx.arc(trackX + trackWidth * ratio, y + 10.5, 3.5, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }
    const giftFill = ctx.createLinearGradient(0, y - 2, 0, y + 22);
    giftFill.addColorStop(0, '#F7D488');
    giftFill.addColorStop(1, '#E2AC45');
    ctx.fillStyle = giftFill;
    ctx.beginPath();
    ctx.arc(giftX, y + 10, 11, 0, Math.PI * 2);
    ctx.fill();
    drawGlint(ctx, giftX, y + 10, 5, '#FFF8E4');
    ctx.fillStyle = '#BD975F';
    ctx.font = '7px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('星光目标', giftX, y + 22);
  }

  /** 绘制弧形奶油 dock、战绩和玩法入口，整体位于底部安全区之上。 */
  drawDock() {
    const ctx = this.ctx;
    const app = this.appRect();
    const compact = app.height < 620;
    const dockHeight = compact ? 76 : 88;
    const dockBottom = app.y + app.height - 6;
    const waveTop = dockBottom - dockHeight;
    const wave = ctx.createLinearGradient(0, waveTop, 0, dockBottom);
    wave.addColorStop(0, '#FDF2D8');
    wave.addColorStop(1, '#F9E8C3');
    ctx.fillStyle = wave;
    ctx.beginPath();
    ctx.moveTo(app.x, dockBottom);
    ctx.lineTo(app.x, waveTop + 22);
    ctx.quadraticCurveTo(app.x + app.width / 2, waveTop - 10, app.x + app.width, waveTop + 22);
    ctx.lineTo(app.x + app.width, dockBottom);
    ctx.closePath();
    ctx.fill();
    const radius = compact ? 19 : 22;
    const circleTop = waveTop + (compact ? 9 : 12);
    const centerY = circleTop + radius;
    const labelY = centerY + radius + 5;
    const regionBottom = dockBottom - 8;
    const entries = [
      { x: app.x + 44, icon: 'trophy', label: '战绩', id: 'records', panel: 'records' },
      { x: app.x + app.width - 44, icon: 'grid', label: '玩法', id: 'modes', panel: 'modes' },
    ];
    for (const entry of entries) {
      const rect = {
        x: entry.x - radius - 9,
        y: circleTop - 3,
        width: (radius + 9) * 2,
        height: regionBottom - (circleTop - 3),
      };
      const fill = ctx.createLinearGradient(0, circleTop, 0, circleTop + radius * 2);
      fill.addColorStop(0, '#FFFDF3');
      fill.addColorStop(1, '#F8E8C2');
      ctx.save();
      ctx.shadowColor = 'rgba(190,155,100,.18)';
      ctx.shadowBlur = 12;
      ctx.shadowOffsetY = 5;
      ctx.fillStyle = fill;
      ctx.beginPath();
      ctx.arc(entry.x, centerY, radius, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
      ctx.strokeStyle = '#F3E1B6';
      ctx.lineWidth = 2;
      ctx.stroke();
      drawIcon(ctx, entry.icon, entry.x, centerY, compact ? 17 : 20, '#8A6142');
      ctx.fillStyle = '#9C7A55';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(entry.label, entry.x, labelY);
      this.region(entry.id, rect, () => this.openPanel(entry.panel));
    }
    ctx.fillStyle = '#B0916A';
    ctx.font = '600 10px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillText('拖 动 选 位', app.x + app.width / 2, circleTop + (compact ? 4 : 6));
    if (!compact) {
      ctx.fillStyle = '#C6AD8A';
      ctx.font = '8px sans-serif';
      ctx.fillText('松手投下星光', app.x + app.width / 2, circleTop + 22);
    }
  }

  /**
   * 计算主页各区块的纵向布局。
   * 先按可用高度挑选预设档位，空间仍不足时等比压缩并隐藏次要说明。
   * @returns {object} 主页布局、区块矩形与紧凑标记。
   */
  homeLayout() {
    const app = this.appRect();
    const bottom = app.y + app.height - 8;
    const available = Math.max(160, bottom - this.contentTop);
    const dense = app.height < 620 || app.width < 340;
    const presets = dense ? HOME_PRESETS.dense : HOME_PRESETS.roomy;
    const stackHeight = (preset) => preset.brand + preset.mode + preset.start
      + preset.difficulty + preset.trajectory
      + preset.entry * 3 + preset.entryGap * 2 + preset.spacing * 5;
    const fitted = presets.find((preset) => stackHeight(preset) <= available);
    const preset = fitted || presets[presets.length - 1];
    // 没有任何预设放得下时按比例压缩，保证主按钮仍完整可见
    const factor = fitted
      ? 1
      : Math.max(0.3, (available - preset.start - 10) / (stackHeight(preset) - preset.start));
    const sizes = {
      brand: preset.brand * factor,
      mode: preset.mode * factor,
      start: preset.start,
      entry: preset.entry * factor,
      entryGap: preset.entryGap * factor,
      difficulty: preset.difficulty * factor,
      trajectory: preset.trajectory * factor,
    };
    const blocks = [
      ['brand', sizes.brand],
      ['mode', sizes.mode],
      ['start', sizes.start],
      ['entries', sizes.entry * 3 + sizes.entryGap * 2],
      ['difficulty', sizes.difficulty],
      ['trajectory', sizes.trajectory],
    ];
    const totalHeight = blocks.reduce((sum, block) => sum + block[1], 0);
    const spacing = Math.max(2, Math.min(preset.spacing, (available - totalHeight) / 5));
    const stack = totalHeight + spacing * 5;
    const offset = Math.max(0, Math.min(28, (available - stack) / 2));
    const rects = {};
    let y = this.contentTop + offset;
    for (const [key, height] of blocks) {
      rects[key] = { x: app.x + 16, y, width: app.width - 32, height };
      y += height + spacing;
    }
    return {
      app,
      dense,
      hint: preset.hint && factor === 1,
      spacing,
      entryHeight: sizes.entry,
      entryGap: sizes.entryGap,
      rects,
    };
  }

  /**
   * 绘制浅色信息胶囊。
   * @param {string} text 胶囊文字。
   * @param {number} x 左边缘。
   * @param {number} y 顶部。
   * @param {object} [options] 背景与文字颜色。
   * @returns {number} 胶囊宽度。
   */
  drawPill(text, x, y, options = {}) {
    const ctx = this.ctx;
    const { background = '#F7ECD6', color = '#A4814F', fontSize = 9 } = options;
    ctx.font = `${fontSize}px sans-serif`;
    const width = ctx.measureText(text).width + 14;
    ctx.fillStyle = background;
    roundedRect(ctx, x, y, width, 18, 9);
    ctx.fill();
    ctx.fillStyle = color;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText(text, x + 7, y + 9.5);
    return width;
  }

  /**
   * 绘制主页：柔光品牌区、模式信息卡、主行动按钮、次级入口与快捷设置。
   * @param {number} now 当前时间戳。
   */
  renderHome(now) {
    const layout = this.homeLayout();
    this.drawHomeBrand(layout, now);
    this.drawHomeModeCard(layout);
    this.drawHomeStart(layout);
    this.drawHomeEntries(layout);
    this.drawHomeDifficulty(layout);
    this.drawHomeTrajectory(layout);
  }

  /**
   * 绘制品牌区：柔光、星点装饰、艺术字与设置入口。
   * @param {object} layout 主页布局。
   * @param {number} now 当前时间戳。
   */
  drawHomeBrand(layout, now) {
    const ctx = this.ctx;
    const rect = layout.rects.brand;
    const dense = layout.dense;
    const gearSize = dense ? 32 : 36;
    const gear = {
      x: rect.x + rect.width - gearSize,
      y: rect.y + (rect.height - gearSize) / 2,
      width: gearSize,
      height: gearSize,
    };
    const glowX = rect.x + rect.width * 0.3;
    const glowY = rect.y + rect.height * 0.5;
    const glow = ctx.createRadialGradient(glowX, glowY, 4, glowX, glowY, rect.width * 0.46);
    glow.addColorStop(0, 'rgba(255,232,178,.7)');
    glow.addColorStop(0.55, 'rgba(255,238,198,.24)');
    glow.addColorStop(1, 'rgba(255,238,198,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(rect.x, rect.y, Math.max(0, rect.width - gearSize - 8), rect.height);
    const specks = [[0.07, 0.22, 3], [0.18, 0.82, 2.2], [0.4, 0.14, 2.6], [0.62, 0.74, 2], [0.78, 0.22, 2.4]];
    specks.forEach(([tx, ty, size], index) => {
      ctx.globalAlpha = 0.28 + (Math.sin(now * 0.0016 + index * 1.4) + 1) * 0.22;
      drawGlint(ctx, rect.x + rect.width * tx, rect.y + rect.height * ty, size, '#E7BF6E');
    });
    ctx.globalAlpha = 1;
    const markX = rect.x + 8;
    const titleX = markX + (dense ? 12 : 14);
    const kickerY = rect.y + rect.height * (layout.hint ? 0.16 : 0.3);
    const titleY = rect.y + rect.height * (layout.hint ? 0.66 : 0.78);
    ctx.fillStyle = '#C3A37C';
    ctx.font = `600 ${dense ? 6 : 7}px Georgia,serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('S T A R L I G H T   M A Z E', titleX, kickerY);
    ctx.save();
    ctx.shadowColor = 'rgba(243,200,104,.65)';
    ctx.shadowBlur = 9;
    drawGlint(ctx, markX, kickerY + (dense ? 6 : 8), dense ? 8 : 10, '#E0AB45');
    ctx.restore();
    this.drawArtTitle('星光迷路', titleX, titleY, gear.x - titleX - 10, dense);
    if (layout.hint) {
      ctx.fillStyle = '#B59A7A';
      ctx.font = `${dense ? 9 : 10}px sans-serif`;
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText('五色三级 · 同级同色合拢成星', titleX + 1, titleY + 9);
    }
    this.drawCircleControl(gear, 'settings', 'settings', () => this.openPanel('settings'));
  }

  /**
   * 绘制当前模式信息卡：模式名、目标、难度、时限与本模式最佳。
   * @param {object} layout 主页布局。
   */
  drawHomeModeCard(layout) {
    const ctx = this.ctx;
    const rect = layout.rects.mode;
    const dense = layout.dense;
    drawGlassCard(ctx, rect, { radius: 20, border: '#EFDFBD' });
    const mode = this.Core.getMode(this.settings.mode);
    const difficulty = this.Core.getDifficulty(this.settings.difficulty);
    const best = this.records.records[mode.key]?.best || 0;
    const padX = dense ? 14 : 16;
    const labelY = rect.y + (dense ? 7 : 10);
    const titleY = rect.y + (dense ? 17 : 23);
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#B2916C';
    ctx.font = `${dense ? 8 : 9}px sans-serif`;
    ctx.fillText('当前模式', rect.x + padX, labelY);
    ctx.fillStyle = '#6B4A2B';
    ctx.font = `700 ${dense ? 15 : 18}px sans-serif`;
    ctx.fillText(mode.label, rect.x + padX, titleY);
    if (layout.hint) {
      ctx.fillStyle = '#B59A7A';
      ctx.font = '9px sans-serif';
      ctx.fillText(ellipsize(ctx, mode.hint, rect.width - padX * 2 - 76), rect.x + padX, rect.y + (dense ? 32 : 46));
    }
    ctx.textAlign = 'right';
    ctx.fillStyle = '#B2916C';
    ctx.font = '8px sans-serif';
    ctx.fillText('本模式最佳', rect.x + rect.width - padX, labelY);
    ctx.fillStyle = '#8D5F31';
    ctx.font = `${dense ? 16 : 20}px Georgia,serif`;
    ctx.fillText(String(best), rect.x + rect.width - padX, rect.y + (dense ? 16 : 21));
    const limit = mode.timeLimitMs
      ? `${Math.round(mode.timeLimitMs / 1000)} 秒`
      : mode.dropLimit ? `${mode.dropLimit} 次投掷` : '不限时';
    if (!dense) this.drawDivider(rect.x + padX, rect.y + rect.height - 36, rect.width - padX * 2);
    const pills = [`目标 ${mode.target > 0 ? mode.target : '∞'}`, difficulty.label, limit];
    let pillX = rect.x + padX - 4;
    const pillY = rect.y + rect.height - (dense ? 22 : 25);
    for (const text of pills) {
      pillX += this.drawPill(text, pillX, pillY, { fontSize: dense ? 8 : 9 }) + 5;
    }
  }

  /**
   * 绘制主行动按钮与轻量引导文案。
   * @param {object} layout 主页布局。
   */
  drawHomeStart(layout) {
    const ctx = this.ctx;
    const block = layout.rects.start;
    const captionHeight = layout.hint && !layout.dense ? 16 : 0;
    const button = {
      x: block.x + 4,
      y: block.y,
      width: block.width - 8,
      height: block.height - captionHeight,
    };
    const resumable = this.session.phase === 'paused'
      && (this.session.score > 0 || this.session.campaignLevel !== null);
    drawButton(ctx, button, resumable ? '继续对局' : '开始游戏', {
      primary: true,
      fontSize: layout.dense ? 15 : 17,
    });
    this.region('home-start', button, () => {
      if (resumable) this.enterGame();
      else this.startFree(this.settings.mode);
    });
    if (captionHeight > 0) {
      ctx.fillStyle = '#B19675';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText('拖动选位 · 松手投星 · 同级同色合拢',
        block.x + block.width / 2, button.y + button.height + 4);
    }
  }

  /**
   * 绘制三个次级入口：自由玩法、星路闯关与星光档案。
   * @param {object} layout 主页布局。
   */
  drawHomeEntries(layout) {
    const ctx = this.ctx;
    const dense = layout.dense;
    const summary = this.records.summary();
    const bestOverall = summary.reduce((value, item) => Math.max(value, item.best), 0);
    const completed = this.campaign.progress.completed.length;
    const entries = [
      { id: 'home-modes', icon: 'grid', title: '自由玩法', sub: '22 种模式与机关随心切换', panel: 'modes' },
      { id: 'home-campaign', icon: 'star', title: '星路闯关', sub: `已通关 ${completed}/8 关`, panel: 'campaign' },
      {
        id: 'home-records',
        icon: 'trophy',
        title: '星光档案',
        sub: summary.length ? `全域最高 ${bestOverall} 分` : '还没有战绩，先玩一局',
        panel: 'records',
      },
    ];
    entries.forEach((entry, index) => {
      const rect = {
        x: layout.rects.entries.x,
        y: layout.rects.entries.y + index * (layout.entryHeight + layout.entryGap),
        width: layout.rects.entries.width,
        height: layout.entryHeight,
      };
      drawGlassCard(ctx, rect, { radius: 16, shadow: false });
      const iconRadius = Math.max(10, Math.min(dense ? 13 : 16, rect.height / 2 - 5));
      const iconX = rect.x + iconRadius + (dense ? 10 : 12);
      const iconY = rect.y + rect.height / 2;
      ctx.fillStyle = '#F9EBC9';
      ctx.beginPath();
      ctx.arc(iconX, iconY, iconRadius, 0, Math.PI * 2);
      ctx.fill();
      drawIcon(ctx, entry.icon, iconX, iconY, iconRadius * 1.1, '#A87E45');
      const textX = iconX + iconRadius + (dense ? 9 : 11);
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#6B4A2B';
      ctx.font = `600 ${dense ? 12 : 14}px sans-serif`;
      ctx.fillText(entry.title, textX, rect.y + rect.height / 2 - (dense ? 14 : 16));
      ctx.fillStyle = '#B59A7A';
      ctx.font = `${dense ? 8 : 9}px sans-serif`;
      ctx.fillText(ellipsize(ctx, entry.sub, rect.width - (textX - rect.x) - 26), textX, rect.y + rect.height / 2 + 1);
      ctx.fillStyle = '#C9B18C';
      ctx.font = '16px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'middle';
      ctx.fillText('›', rect.x + rect.width - 12, iconY);
      this.region(entry.id, rect, () => this.openPanel(entry.panel));
    });
  }

  /**
   * 绘制难度快捷切换的四段胶囊，选中项为金色。
   * @param {object} layout 主页布局。
   */
  drawHomeDifficulty(layout) {
    const ctx = this.ctx;
    const rect = layout.rects.difficulty;
    const dense = layout.dense;
    const difficulty = this.Core.getDifficulty(this.settings.difficulty);
    const labelHeight = dense ? 15 : 19;
    ctx.fillStyle = '#6B4A2B';
    ctx.font = `600 ${dense ? 11 : 12}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('难度', rect.x, rect.y + 1);
    if (layout.hint) {
      ctx.fillStyle = '#B19675';
      ctx.font = '9px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(ellipsize(ctx, difficulty.hint, rect.width * 0.62), rect.x + rect.width, rect.y + 3);
    }
    const rowTop = rect.y + labelHeight;
    const rowHeight = rect.height - labelHeight;
    const gap = 5;
    const itemWidth = (rect.width - gap * 3) / 4;
    Object.keys(this.Core.DIFFICULTIES).forEach((key, index) => {
      const item = { x: rect.x + index * (itemWidth + gap), y: rowTop, width: itemWidth, height: rowHeight };
      drawButton(ctx, item, this.Core.DIFFICULTIES[key].label, {
        selected: key === this.settings.difficulty,
        fontSize: dense ? 10 : 11,
      });
      this.region(`home-difficulty-${key}`, item, () => this.setDifficulty(key));
    });
  }

  /**
   * 绘制下落轨迹开关的两段胶囊，整行可点。
   * @param {object} layout 主页布局。
   */
  drawHomeTrajectory(layout) {
    const ctx = this.ctx;
    const rect = layout.rects.trajectory;
    const dense = layout.dense;
    const pillWidth = dense ? 70 : 76;
    const pill = {
      x: rect.x + rect.width - pillWidth,
      y: rect.y + (rect.height - 26) / 2,
      width: pillWidth,
      height: 26,
    };
    ctx.fillStyle = '#715035';
    ctx.font = `600 ${dense ? 11 : 12}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'middle';
    ctx.fillText('下落轨迹', rect.x, rect.y + rect.height / 2);
    ctx.fillStyle = '#F1E6D0';
    roundedRect(ctx, pill.x, pill.y, pill.width, pill.height, 13);
    ctx.fill();
    const gap = 2;
    const segWidth = (pill.width - gap * 3) / 2;
    [['开', true], ['关', false]].forEach(([label, value], index) => {
      const seg = {
        x: pill.x + gap + index * (segWidth + gap),
        y: pill.y + gap,
        width: segWidth,
        height: pill.height - gap * 2,
      };
      const active = this.settings.showTrajectory === value;
      ctx.fillStyle = active ? '#F3C971' : 'rgba(255,253,247,.9)';
      roundedRect(ctx, seg.x, seg.y, seg.width, seg.height, seg.height / 2);
      ctx.fill();
      if (active) {
        ctx.strokeStyle = '#E9B95F';
        ctx.lineWidth = 1;
        ctx.stroke();
      }
      ctx.fillStyle = active ? '#6B4A2B' : '#B19675';
      ctx.font = `600 ${dense ? 10 : 11}px sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(label, seg.x + seg.width / 2, seg.y + seg.height / 2 + 0.5);
    });
    this.region('home-trajectory', rect, () => this.toggleTrajectory());
  }

  /** 生成计时、剩余投掷、连击、任务和机关状态文字。 */
  runStatus() {
    const session = this.session;
    const parts = [];
    if (session.runMode.timeLimitMs > 0) {
      const seconds = Math.max(0, Math.ceil(session.timeLeftMs / 1000));
      parts.push(`${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`);
    }
    if (session.runMode.dropLimit > 0) parts.push(`余 ${session.dropsLeft} 颗`);
    if (session.runMode.combo) parts.push(`连击 ×${this.Core.comboMultiplier(session.comboStreak)}`);
    if (session.runMode.quest) parts.push(`目标 ${this.Core.getStarType(session.questColorId, 2).name}`);
    if (session.runMode.autoDropMs) parts.push('自动落星');
    if (session.runMode.key === 'survival') parts.push(`存活 ${Math.floor(session.gameTime / 1000)} 秒`);
    if (session.activeMechanics.length) {
      const status = session.mechanics.getStatus(session.gameTime);
      const labels = session.activeMechanics.map((key) => {
        if (key === 'pulse') return `脉冲${status.pulse.active ? '开' : '休'}${Math.ceil(status.pulse.remainingMs / 1000)}s`;
        return this.Mechanics.MECHANICS[key].label;
      });
      parts.push(labels.join('·'));
    }
    if (session.mechanics.blastArmed) parts.push('点击场内引爆');
    return parts.join(' · ');
  }

  /** 在逻辑游戏区内绘制 run-chip 与点爆工具。 */
  drawStageTools(context) {
    const hasBlast = this.session.activeMechanics.includes('blast');
    const status = this.runStatus();
    const label = this.session.runMode.label;
    context.font = '10px sans-serif';
    const maxWidth = hasBlast ? 270 : 392;
    const text = status ? `${label}  ${status}` : label;
    const visible = ellipsize(context, text, maxWidth - 20);
    const chipWidth = Math.min(maxWidth, context.measureText(visible).width + 20);
    context.fillStyle = 'rgba(255,252,242,.84)';
    roundedRect(context, 12, 10, chipWidth, 26, 13);
    context.fill();
    context.fillStyle = '#6B4A2B';
    context.font = '700 10px sans-serif';
    context.textAlign = 'left';
    context.textBaseline = 'middle';
    context.fillText(visible, 22, 23);
    if (!hasBlast) return;
    const charges = this.session.mechanics.blastCharges;
    const armed = this.session.mechanics.blastArmed;
    context.save();
    context.globalAlpha = charges > 0 || armed ? 1 : 0.48;
    context.fillStyle = armed ? '#FFF0DF' : 'rgba(255,249,235,.96)';
    roundedRect(context, W - 102, 8, 90, 32, 16);
    context.fill();
    context.strokeStyle = armed ? '#D87852' : '#E8C58E';
    context.lineWidth = armed ? 1.8 : 1;
    context.stroke();
    drawIcon(context, 'blast', W - 88, 24, 15, armed ? '#B85638' : '#9B633C');
    context.fillStyle = armed ? '#B85638' : '#9B633C';
    context.font = '10px sans-serif';
    context.textAlign = 'left';
    context.fillText(armed ? '取消' : '点爆', W - 78, 24);
    context.fillStyle = '#C98255';
    context.beginPath();
    context.arc(W - 23, 24, 10, 0, Math.PI * 2);
    context.fill();
    context.fillStyle = '#FFFAF0';
    context.textAlign = 'center';
    context.font = '700 10px sans-serif';
    context.fillText(String(charges), W - 23, 24);
    context.restore();
    if (charges > 0 || armed) {
      this.region('blast', this.boardRegion({ x: W - 102, y: 8, width: 90, height: 32 }), () => this.session.toggleBlast());
    }
  }

  /** 绘制圆角金边舞台与内部游戏世界。 */
  drawStage(now) {
    const ctx = this.ctx;
    const board = this.boardRect();
    ctx.save();
    ctx.shadowColor = 'rgba(196,161,106,.2)';
    ctx.shadowBlur = 26;
    ctx.shadowOffsetY = 10;
    ctx.fillStyle = '#FFFCF3';
    roundedRect(ctx, board.x, board.y, board.width, board.height, 20);
    ctx.fill();
    ctx.restore();
    ctx.save();
    roundedRect(ctx, board.x, board.y, board.width, board.height, 20);
    ctx.clip();
    ctx.translate(board.x, board.y);
    ctx.scale(board.scale, board.scale);
    this.session.draw(ctx, now);
    this.drawEdgeHint(now);
    this.drawStageTools(ctx);
    ctx.restore();
    ctx.strokeStyle = 'rgba(241,227,201,.95)';
    ctx.lineWidth = 1.2;
    roundedRect(ctx, board.x, board.y, board.width, board.height, 20);
    ctx.stroke();
  }

  /**
   * 绘制边缘吸附光带与向内箭头，提示当前瞄准已贴到最外侧。
   * @param {number} now 当前时间戳。
   */
  drawEdgeHint(now) {
    if (!this.aimEdge || !this.session.dropReady || this.session.phase !== 'playing') return;
    const ctx = this.ctx;
    const band = Math.max(18, this.edgeBandPx() / this.boardRect().scale);
    const left = this.aimEdge === 'left';
    const gradient = ctx.createLinearGradient(left ? 0 : W, 0, left ? band : W - band, 0);
    gradient.addColorStop(0, 'rgba(240,186,84,.34)');
    gradient.addColorStop(1, 'rgba(240,186,84,0)');
    ctx.fillStyle = gradient;
    ctx.fillRect(left ? 0 : W - band, 0, band, H);
    ctx.save();
    ctx.globalAlpha = 0.5 + (Math.sin(now * 0.006) + 1) * 0.22;
    ctx.strokeStyle = '#E7B54E';
    ctx.lineWidth = 2.4;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    const center = left ? band * 0.54 : W - band * 0.54;
    const direction = left ? 1 : -1;
    for (let index = 0; index < 2; index += 1) {
      const offset = index * 8;
      ctx.beginPath();
      ctx.moveTo(center - direction * 6 + direction * offset, 300);
      ctx.lineTo(center + direction * 2 + direction * offset, 311);
      ctx.lineTo(center - direction * 6 + direction * offset, 322);
      ctx.stroke();
    }
    ctx.restore();
  }

  /** 绘制网页结构完整的游戏首屏。 */
  renderGame(now) {
    this.drawDock();
    this.drawGameHeader(now);
    this.drawProgress();
    this.drawStage(now);
    if (this.overlay && !this.renderingBackground) this.drawOverlay();
  }

  /** 绘制面板遮罩、玻璃卡片和统一返回按钮。 */
  panelFrame(kicker, title, requestedHeight = 0) {
    const ctx = this.ctx;
    const app = this.appRect();
    ctx.save();
    roundedRect(ctx, app.x, app.y, app.width, app.height, app.radius);
    ctx.clip();
    ctx.fillStyle = 'rgba(91,62,32,.18)';
    ctx.fillRect(app.x, app.y, app.width, app.height);
    ctx.restore();
    const height = requestedHeight > 0 ? Math.min(requestedHeight, app.height - 44) : app.height - 60;
    const card = {
      x: app.x + 14,
      y: requestedHeight > 0 ? app.y + (app.height - height) / 2 : app.y + 30,
      width: app.width - 28,
      height,
    };
    drawGlassCard(ctx, card, { radius: 24 });
    const close = { x: card.x + card.width - 45, y: card.y + 15, width: 32, height: 32 };
    this.drawCircleControl(close, 'close', 'panel-back', () => this.closePanel());
    ctx.fillStyle = '#BD985E';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(kicker, card.x + 20, card.y + 19);
    ctx.fillStyle = PALETTE.brown;
    ctx.font = '700 20px "STKaiti","KaiTi",serif';
    ctx.fillText(title, card.x + 20, card.y + 36);
    return {
      card,
      x: card.x + 20,
      y: card.y + 72,
      width: card.width - 40,
      bottom: card.y + card.height - 16,
    };
  }

  /** 按字符宽度绘制多行中文说明。 */
  drawWrapped(text, x, y, maxWidth, lineHeight, maxLines = 2, color = '#B59A7A', fontSize = 10) {
    const ctx = this.ctx;
    ctx.fillStyle = color;
    ctx.font = `${fontSize}px sans-serif`;
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    const chars = String(text).split('');
    let line = '';
    let lineIndex = 0;
    for (let index = 0; index < chars.length; index += 1) {
      const candidate = line + chars[index];
      if (ctx.measureText(candidate).width > maxWidth && line) {
        ctx.fillText(line, x, y + lineIndex * lineHeight);
        lineIndex += 1;
        line = chars[index];
        if (lineIndex >= maxLines - 1) {
          ctx.fillText(ellipsize(ctx, line + chars.slice(index + 1).join(''), maxWidth), x, y + lineIndex * lineHeight);
          return;
        }
      } else {
        line = candidate;
      }
    }
    if (lineIndex < maxLines) ctx.fillText(line, x, y + lineIndex * lineHeight);
  }

  /** 绘制分隔虚线。 */
  drawDivider(x, y, width) {
    const ctx = this.ctx;
    ctx.save();
    ctx.setLineDash([3, 4]);
    ctx.strokeStyle = '#ECDCBC';
    ctx.lineWidth = 1;
    ctx.beginPath();
    ctx.moveTo(x, y);
    ctx.lineTo(x + width, y);
    ctx.stroke();
    ctx.restore();
  }

  /** 绘制难度、木条、轨迹和重开设置卡片。 */
  renderSettings() {
    const ctx = this.ctx;
    const frame = this.panelFrame('偏好设置', '游戏设置', 480);
    let y = frame.y + 5;
    ctx.fillStyle = '#715035';
    ctx.font = '600 13px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('难度', frame.x, y);
    ctx.fillStyle = '#B19675';
    ctx.font = '9px sans-serif';
    ctx.fillText(this.Core.getDifficulty(this.settings.difficulty).hint, frame.x, y + 21);
    y += 45;
    const gap = 6;
    const width = (frame.width - gap * 3) / 4;
    Object.keys(this.Core.DIFFICULTIES).forEach((key, index) => {
      const rect = { x: frame.x + index * (width + gap), y, width, height: 34 };
      drawButton(ctx, rect, this.Core.DIFFICULTIES[key].label, {
        selected: key === this.settings.difficulty,
        fontSize: 11,
      });
      this.region(`difficulty-${key}`, rect, () => this.setDifficulty(key));
    });
    y += 46;
    this.drawDivider(frame.x, y, frame.width);
    const rows = [
      {
        id: 'setting-planks', title: '显示细木条', hint: '困难以上会多出挡路的木条',
        value: this.settings.planks, action: () => this.togglePlanks(),
      },
      {
        id: 'setting-trajectory', title: '显示下落轨迹', hint: '显示星星下方的虚线与落点',
        value: this.settings.showTrajectory, action: () => this.toggleTrajectory(),
      },
    ];
    for (const row of rows) {
      y += 14;
      ctx.fillStyle = '#715035';
      ctx.font = '600 13px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(row.title, frame.x, y);
      ctx.fillStyle = '#B19675';
      ctx.font = '9px sans-serif';
      ctx.fillText(row.hint, frame.x, y + 22);
      drawSwitch(ctx, frame.x + frame.width - 44, y + 5, row.value);
      this.region(row.id, { x: frame.x, y: y - 8, width: frame.width, height: 58 }, row.action);
      y += 49;
      this.drawDivider(frame.x, y, frame.width);
    }
    y += 22;
    const restart = { x: frame.x + 24, y, width: frame.width - 48, height: 46 };
    drawButton(ctx, restart, '重新开始本局', { primary: true, fontSize: 14 });
    this.region('settings-restart', restart, () => this.restart());
    ctx.fillStyle = '#B59A7A';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('切换难度会重开本局，设置会自动保存', frame.x + frame.width / 2, y + 62);
  }

  /** 更新滚动视口元数据并绘制细滚动条。 */
  setScrollMeta(key, viewport, contentHeight) {
    const max = Math.max(0, contentHeight - viewport.height);
    this.scroll[key] = Math.max(0, Math.min(max, this.scroll[key]));
    this.scrollMeta[key] = { viewport, contentHeight };
    if (max > 0) {
      const ctx = this.ctx;
      const thumbHeight = Math.max(30, viewport.height * viewport.height / contentHeight);
      const thumbY = viewport.y + (viewport.height - thumbHeight) * this.scroll[key] / max;
      ctx.fillStyle = 'rgba(185,146,97,.15)';
      roundedRect(ctx, viewport.x + viewport.width - 4, viewport.y, 3, viewport.height, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(185,146,97,.45)';
      roundedRect(ctx, viewport.x + viewport.width - 4, thumbY, 3, thumbHeight, 2);
      ctx.fill();
    }
  }

  /** 绘制自由/闯关页签。 */
  drawModeTabs(frame) {
    const ctx = this.ctx;
    const gap = 5;
    const width = (frame.width - gap) / 2;
    const free = { x: frame.x, y: frame.y, width, height: 34 };
    const campaign = { x: frame.x + width + gap, y: frame.y, width, height: 34 };
    drawButton(ctx, free, '自由玩法', { selected: true, fontSize: 11 });
    drawButton(ctx, campaign, '闯关星路  8', { fontSize: 11 });
    this.region('mode-campaign', campaign, () => this.openPanel('campaign'));
  }

  /** 绘制 22 个玻璃模式卡片。 */
  renderModes() {
    const ctx = this.ctx;
    const frame = this.panelFrame('二十二种自由玩法', '选择玩法');
    this.drawModeTabs(frame);
    const viewport = {
      x: frame.x,
      y: frame.y + 46,
      width: frame.width,
      height: frame.bottom - (frame.y + 68),
    };
    const columns = frame.width >= 290 ? 2 : 1;
    const gap = 9;
    const cardWidth = (viewport.width - gap * (columns - 1) - 5) / columns;
    const cardHeight = 91;
    const modes = Object.values(this.Core.MODES);
    const contentHeight = Math.ceil(modes.length / columns) * (cardHeight + gap) - gap + 5;
    this.setScrollMeta('modes', viewport, contentHeight);
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    modes.forEach((mode, index) => {
      const column = index % columns;
      const row = Math.floor(index / columns);
      const rect = {
        x: viewport.x + column * (cardWidth + gap),
        y: viewport.y + row * (cardHeight + gap) - this.scroll.modes,
        width: cardWidth,
        height: cardHeight,
      };
      if (rect.y + rect.height < viewport.y || rect.y > viewport.y + viewport.height) return;
      const selected = mode.key === this.settings.mode;
      ctx.fillStyle = selected ? '#FDF3DD' : '#FFFDF6';
      roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 14);
      ctx.fill();
      ctx.strokeStyle = selected ? '#E8B85C' : '#EFDFBD';
      ctx.lineWidth = selected ? 1.8 : 1;
      ctx.stroke();
      ctx.fillStyle = '#6B4A2B';
      ctx.font = '700 14px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(mode.label, rect.x + 11, rect.y + 10);
      if (selected) {
        ctx.fillStyle = '#B3813E';
        ctx.font = '8px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('当前', rect.x + rect.width - 10, rect.y + 13);
      }
      this.drawWrapped(mode.hint, rect.x + 11, rect.y + 34, rect.width - 22, 15, 2);
      const tags = [];
      if (mode.timeLimitMs) tags.push(`${Math.round(mode.timeLimitMs / 1000)}秒`);
      if (mode.dropLimit) tags.push(`${mode.dropLimit}次`);
      if (mode.mechanics?.length || mode.key === 'mixed') tags.push('机关');
      ctx.fillStyle = '#B18D65';
      ctx.font = '8px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(tags.join(' · '), rect.x + 11, rect.y + 75);
      this.region(`mode-${mode.key}`, rect, () => this.startFree(mode.key), viewport);
    });
    ctx.restore();
    ctx.fillStyle = '#B59A7A';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('自由玩法可独立选择机关，闯关沿星路线性解锁', frame.x + frame.width / 2, frame.bottom + 3);
  }

  /** 计算星路节点在当前滚动位置的坐标。 */
  campaignPositions(viewport) {
    const center = viewport.x + viewport.width / 2;
    const spread = Math.min(54, viewport.width * 0.18);
    return this.Mechanics.CAMPAIGN_LEVELS.map((level, index) => ({
      level,
      x: center + (index % 2 === 0 ? -spread : spread),
      y: viewport.y + 52 + index * 92 - this.scroll.campaign,
    }));
  }

  /** 绘制带路线、当前关、锁定节点和进度的闯关星路。 */
  renderCampaign() {
    const ctx = this.ctx;
    const frame = this.panelFrame('STARDEW TRAIL · 第一章', '星露之旅');
    const progress = this.campaign.progress;
    ctx.fillStyle = '#AA8E70';
    ctx.font = '9px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText(`已通关 ${progress.completed.length}/8`, frame.x, frame.y + 2);
    ctx.textAlign = 'right';
    ctx.fillStyle = '#7D5C3E';
    ctx.font = '20px Georgia,serif';
    ctx.fillText(`${progress.completed.length}/8`, frame.x + frame.width, frame.y - 3);
    const trackY = frame.y + 24;
    ctx.fillStyle = 'rgba(210,191,157,.35)';
    roundedRect(ctx, frame.x, trackY, frame.width, 6, 3);
    ctx.fill();
    if (progress.completed.length > 0) {
      const fill = ctx.createLinearGradient(frame.x, 0, frame.x + frame.width, 0);
      fill.addColorStop(0, '#D8AA50');
      fill.addColorStop(1, '#FFE4A0');
      ctx.fillStyle = fill;
      roundedRect(ctx, frame.x, trackY, frame.width * progress.completed.length / 8, 6, 3);
      ctx.fill();
    }
    const viewport = {
      x: frame.x,
      y: frame.y + 43,
      width: frame.width,
      height: frame.bottom - (frame.y + 47),
    };
    const contentHeight = this.Mechanics.CAMPAIGN_LEVELS.length * 92 + 20;
    this.setScrollMeta('campaign', viewport, contentHeight);
    const positions = this.campaignPositions(viewport);
    const current = this.Mechanics.CAMPAIGN_LEVELS.find((level) => (
      level.number <= progress.unlocked && !progress.completed.includes(level.number)
    ))?.number;
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    ctx.lineCap = 'round';
    for (let index = 0; index < positions.length - 1; index += 1) {
      const from = positions[index];
      const to = positions[index + 1];
      const lit = progress.completed.includes(from.level.number);
      ctx.save();
      if (!lit) ctx.setLineDash([2, 8]);
      ctx.strokeStyle = lit ? '#E7B84F' : '#D2C1A5';
      ctx.lineWidth = lit ? 3.5 : 2;
      if (lit) {
        ctx.shadowColor = 'rgba(241,197,91,.85)';
        ctx.shadowBlur = 6;
      }
      ctx.beginPath();
      ctx.moveTo(from.x, from.y);
      ctx.quadraticCurveTo((from.x + to.x) / 2, (from.y + to.y) / 2, to.x, to.y);
      ctx.stroke();
      ctx.restore();
    }
    for (const point of positions) {
      const { level, x, y } = point;
      if (y + 45 < viewport.y || y - 45 > viewport.y + viewport.height) continue;
      const unlocked = level.number <= progress.unlocked;
      const done = progress.completed.includes(level.number);
      const isCurrent = level.number === current;
      const row = { x: viewport.x, y: y - 39, width: viewport.width - 5, height: 80 };
      ctx.save();
      ctx.globalAlpha = unlocked ? 1 : 0.5;
      if (isCurrent) {
        ctx.strokeStyle = 'rgba(226,174,67,.55)';
        ctx.lineWidth = 1.2;
        ctx.beginPath();
        ctx.arc(x, y, 34, 0, Math.PI * 2);
        ctx.stroke();
      }
      const fill = ctx.createLinearGradient(x - 25, y - 25, x + 25, y + 25);
      if (done) {
        fill.addColorStop(0, '#FFE8A3');
        fill.addColorStop(1, '#DBA53E');
      } else if (isCurrent) {
        fill.addColorStop(0, '#FFFEF5');
        fill.addColorStop(1, '#F8D987');
      } else if (unlocked) {
        fill.addColorStop(0, '#FFFFFF');
        fill.addColorStop(1, '#E7DDEC');
      } else {
        fill.addColorStop(0, '#FFFDF7');
        fill.addColorStop(1, '#E8DECE');
      }
      ctx.fillStyle = fill;
      if (isCurrent || done) {
        ctx.shadowColor = 'rgba(228,175,66,.55)';
        ctx.shadowBlur = 20;
      }
      ctx.beginPath();
      ctx.arc(x, y, isCurrent ? 28 : 25, 0, Math.PI * 2);
      ctx.fill();
      ctx.shadowColor = 'transparent';
      ctx.strokeStyle = done || isCurrent ? '#E0AA3C' : unlocked ? '#B7A2C7' : '#C6B59A';
      ctx.lineWidth = isCurrent ? 3 : 2;
      ctx.stroke();
      drawIcon(ctx, done ? 'check' : unlocked ? 'star' : 'lock', x, y, 21,
        done ? '#FFF8DF' : unlocked ? '#725C82' : '#8C7D69');
      if (unlocked && !done) {
        ctx.fillStyle = '#6B472A';
        ctx.font = '700 12px Georgia,serif';
        ctx.textAlign = 'center';
        ctx.textBaseline = 'top';
        ctx.fillText(String(level.number), x, y + 9);
      }
      const leftSide = x < viewport.x + viewport.width / 2;
      const textX = leftSide ? x + 42 : x - 42;
      const maxText = viewport.width / 2 - 50;
      ctx.textAlign = leftSide ? 'left' : 'right';
      ctx.textBaseline = 'top';
      ctx.fillStyle = '#65503F';
      ctx.font = '700 12px sans-serif';
      ctx.fillText(ellipsize(ctx, level.name, maxText), textX, y - 24);
      ctx.fillStyle = '#AE9579';
      ctx.font = '8px sans-serif';
      ctx.fillText(`第 ${level.number} 关 · ${this.Core.getDifficulty(level.difficulty).label} · 目标 ${level.target}`, textX, y - 5);
      const status = done ? `最佳 ${progress.bestScores[level.number] || 0}` : isCurrent ? '当前关卡' : unlocked ? '已解锁' : '尚未解锁';
      ctx.fillStyle = done ? '#AD792B' : '#AE9579';
      ctx.fillText(status, textX, y + 12);
      if (isCurrent) {
        ctx.fillStyle = '#725039';
        roundedRect(ctx, x - 20, y - 45, 40, 14, 7);
        ctx.fill();
        ctx.fillStyle = '#FFF7DF';
        ctx.font = '7px sans-serif';
        ctx.textAlign = 'center';
        ctx.fillText('当前', x, y - 42);
      }
      ctx.restore();
      if (unlocked) this.region(`level-${level.number}`, row, () => this.startCampaign(level.number), viewport);
    }
    ctx.restore();
  }

  /** 格式化最近对局时间。 */
  formatTime(timestamp) {
    const date = new Date(timestamp);
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /** 绘制玻璃战绩卡片、汇总与两类列表。 */
  renderRecords() {
    const ctx = this.ctx;
    const frame = this.panelFrame('星夜留痕', '战绩档案');
    const summary = this.records.summary();
    const totalPlays = summary.reduce((sum, item) => sum + item.plays, 0);
    const best = summary.reduce((value, item) => Math.max(value, item.best), 0);
    const stats = { x: frame.x, y: frame.y, width: frame.width, height: 62 };
    const statsFill = ctx.createLinearGradient(frame.x, frame.y, frame.x + frame.width, frame.y + 62);
    statsFill.addColorStop(0, '#FFFDF6');
    statsFill.addColorStop(1, '#FAF0DC');
    ctx.fillStyle = statsFill;
    roundedRect(ctx, stats.x, stats.y, stats.width, stats.height, 16);
    ctx.fill();
    ctx.strokeStyle = '#F0E1C6';
    ctx.stroke();
    const statWidth = frame.width / 3;
    [['总对局', totalPlays], ['全域最高', best], ['上榜模式', summary.length]].forEach(([label, value], index) => {
      const x = frame.x + statWidth * (index + 0.5);
      ctx.fillStyle = '#B1936F';
      ctx.font = '8px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, x, frame.y + 11);
      ctx.fillStyle = '#7C5533';
      ctx.font = '20px Georgia,serif';
      ctx.fillText(String(value), x, frame.y + 30);
    });
    const tabsY = frame.y + 74;
    const tabWidth = (frame.width - 6) / 2;
    [['modes', '模式最佳'], ['recent', '最近对局']].forEach(([key, label], index) => {
      const rect = { x: frame.x + index * (tabWidth + 6), y: tabsY, width: tabWidth, height: 34 };
      drawButton(ctx, rect, label, { selected: this.recordTab === key, fontSize: 11 });
      this.region(`record-tab-${key}`, rect, () => {
        this.recordTab = key;
        this.scroll.records = 0;
      });
    });
    const viewport = {
      x: frame.x,
      y: tabsY + 46,
      width: frame.width,
      height: frame.bottom - (tabsY + 82),
    };
    const items = this.recordTab === 'modes' ? summary : this.records.history;
    const rowHeight = 56;
    this.setScrollMeta('records', viewport, Math.max(1, items.length * (rowHeight + 7)));
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    if (items.length === 0) {
      ctx.fillStyle = '#B59A7A';
      ctx.font = '10px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('还没有战绩，先玩一局吧', frame.x + frame.width / 2, viewport.y + 55);
    }
    items.forEach((item, index) => {
      const rect = {
        x: viewport.x,
        y: viewport.y + index * (rowHeight + 7) - this.scroll.records,
        width: viewport.width - 5,
        height: rowHeight,
      };
      if (rect.y + rect.height < viewport.y || rect.y > viewport.y + viewport.height) return;
      ctx.fillStyle = index === 0 ? '#FDF1D8' : '#FFFDF7';
      roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 12);
      ctx.fill();
      ctx.strokeStyle = index === 0 ? '#EED49C' : '#F1E4CC';
      ctx.stroke();
      const isMode = this.recordTab === 'modes';
      const label = isMode ? item.label : this.Core.historyRecordLabel(item);
      const meta = isMode ? `${item.plays} 局` : this.Core.getDifficulty(item.difficulty).label;
      const score = isMode ? item.best : item.score;
      ctx.fillStyle = '#715035';
      ctx.font = '700 12px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, rect.x + 11, rect.y + 9);
      ctx.fillStyle = '#B19675';
      ctx.font = '8px sans-serif';
      ctx.fillText(`${meta} · ${this.formatTime(isMode ? item.lastAt : item.at)}`, rect.x + 11, rect.y + 33);
      ctx.fillStyle = '#8D5F31';
      ctx.font = '17px Georgia,serif';
      ctx.textAlign = 'right';
      ctx.fillText(String(score), rect.x + rect.width - 11, rect.y + 19);
    });
    ctx.restore();
    const footY = frame.bottom - 18;
    this.drawDivider(frame.x, footY - 8, frame.width);
    ctx.fillStyle = '#B59A7A';
    ctx.font = '8px sans-serif';
    ctx.textAlign = 'left';
    ctx.fillText('战绩只保存在本机', frame.x, footY + 4);
    const clear = { x: frame.x + frame.width - 70, y: footY - 2, width: 70, height: 26 };
    drawButton(ctx, clear, '清空战绩', { fontSize: 9 });
    this.region('record-clear', clear, () => {
      this.records.clear();
      this.scroll.records = 0;
    });
  }

  /** 绘制浅色玻璃暂停与结算卡片。 */
  drawOverlay() {
    const ctx = this.ctx;
    const board = this.boardRect();
    ctx.save();
    roundedRect(ctx, board.x, board.y, board.width, board.height, 20);
    ctx.clip();
    ctx.fillStyle = 'rgba(255,250,238,.8)';
    ctx.fillRect(board.x, board.y, board.width, board.height);
    ctx.restore();
    const width = Math.min(300, board.width - 26);
    const height = Math.min(350, board.height - 24);
    const x = board.x + (board.width - width) / 2;
    const y = board.y + (board.height - height) / 2;
    drawGlassCard(ctx, { x, y, width, height }, { radius: 26, border: '#F5E7C9' });
    const colors = ['#9ED3F2', '#F7A9BD', '#7FD0C2'];
    colors.forEach((color, index) => {
      ctx.fillStyle = color;
      ctx.beginPath();
      ctx.arc(this.appRect().x + this.appRect().width / 2 + (index - 1) * 17, y + 28 - (index === 1 ? 3 : 0), index === 1 ? 7 : 5, 0, Math.PI * 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(255,255,255,.7)';
      ctx.lineWidth = 2;
      ctx.stroke();
    });
    const paused = this.overlay === 'paused';
    const result = this.lastResult || this.session.result();
    const cleared = this.overlay === 'clear';
    let kicker = paused ? '小憩片刻' : cleared ? '星光膨胀' : '星光满溢';
    let title = paused ? '摊位先歇一会儿' : cleared ? `攒够 ${result.target} 星光` : '摊位装不下啦';
    let description = paused ? '星光和物理都暂停了' : '把同色星光合在一起，就能腾出位置';
    if (!paused && !cleared) {
      if (result.reason === 'timeup') {
        kicker = '时间到'; title = '本局时间到了'; description = `${this.session.runMode.label}模式结算`;
      } else if (result.reason === 'drops') {
        kicker = '投掷用尽'; title = '最后一次也投完了'; description = '看看这次攒了多少星光';
      } else if (result.reason === 'quest') {
        kicker = '心愿已了'; title = '集星达成'; description = '指定三级星光已经合成';
      } else if (result.mode === 'survival') {
        kicker = '星夜收摊'; title = `撑住了 ${Math.floor(result.gameTime / 1000)} 秒`; description = '警戒线终于追上了星光';
      }
    }
    if (result.level !== null && !paused) {
      const level = this.Mechanics.getCampaignLevel(result.level);
      kicker = cleared ? '关卡达成' : '挑战未竟';
      title = cleared ? `${level.name}完成` : `${level.name}挑战失败`;
      description = cleared ? '节点已点亮，下一关已经解锁' : '重试不会丢失星路进度';
    }
    ctx.textAlign = 'center';
    ctx.textBaseline = 'top';
    ctx.fillStyle = '#C79B5C';
    ctx.font = '700 9px sans-serif';
    ctx.fillText(kicker, x + width / 2, y + 49);
    ctx.fillStyle = '#3B2A22';
    ctx.font = '800 20px sans-serif';
    ctx.fillText(title, x + width / 2, y + 70);
    ctx.fillStyle = '#A98F76';
    ctx.font = '10px sans-serif';
    ctx.fillText(ellipsize(ctx, description, width - 30), x + width / 2, y + 103);
    if (!paused) {
      ctx.fillStyle = '#B2916C';
      ctx.font = '9px sans-serif';
      ctx.fillText('本局星光', x + width / 2, y + 132);
      ctx.fillStyle = '#6A4626';
      ctx.font = '34px Georgia,serif';
      ctx.fillText(String(result.score), x + width / 2, y + 146);
    } else {
      drawStar(ctx, this.Core.getStarType('blue', 1), x + width / 2, y + 155, 28, 0, true);
    }
    const buttonX = x + 24;
    const buttonWidth = width - 48;
    const primaryY = y + height - 102;
    let primaryText = '继续收集';
    let primaryAction = () => this.togglePause();
    if (!paused && cleared && result.level !== null) {
      if (result.level < 8) {
        primaryText = '下一关';
        primaryAction = () => this.startCampaign(result.level + 1);
      } else {
        primaryText = '返回星路';
        primaryAction = () => this.openPanel('campaign');
      }
    } else if (!paused && cleared) {
      primaryAction = () => {
        this.session.continueAfterClear();
        this.overlay = null;
        this.lastFrame = 0;
      };
    } else if (!paused) {
      primaryText = result.level !== null ? '重试本关' : '再来一次';
      primaryAction = () => this.restart();
    }
    const primary = { x: buttonX, y: primaryY, width: buttonWidth, height: 44 };
    drawButton(ctx, primary, primaryText, { primary: true, fontSize: 14 });
    this.region('overlay-primary', primary, primaryAction, null, true);
    const secondary = { x: buttonX, y: primaryY + 55, width: buttonWidth, height: 30 };
    const secondaryText = paused ? '返回主页' : result.level !== null && !paused ? '返回星路' : '选择玩法';
    drawButton(ctx, secondary, secondaryText, { ghost: true, fontSize: 10 });
    this.region(paused ? 'overlay-home' : 'overlay-secondary', secondary, () => {
      this.persistLiveBest();
      if (paused) {
        this.goHome();
        return;
      }
      this.openPanel(result.level !== null ? 'campaign' : 'modes');
    }, null, true);
  }

  /** 绘制外层背景与圆角玻璃 app 容器。 */
  drawAppShell() {
    const app = this.appRect();
    drawGlassCard(this.ctx, app, { radius: app.radius, border: 'rgba(255,255,255,.75)' });
    const ctx = this.ctx;
    ctx.save();
    roundedRect(ctx, app.x, app.y, app.width, app.height, app.radius);
    ctx.clip();
    const glow = ctx.createRadialGradient(
      app.x + app.width / 2, app.y + app.height * 0.25, 10,
      app.x + app.width / 2, app.y + app.height * 0.25, app.height * 0.58,
    );
    glow.addColorStop(0, 'rgba(255,254,249,.8)');
    glow.addColorStop(1, 'rgba(255,254,249,0)');
    ctx.fillStyle = glow;
    ctx.fillRect(app.x, app.y, app.width, app.height);
    ctx.restore();
  }

  /** 按当前页面重绘整屏并刷新触摸热区。 */
  render(now) {
    const ctx = this.ctx;
    ctx.setTransform(this.dpr, 0, 0, this.dpr, 0, 0);
    ctx.globalAlpha = 1;
    ctx.clearRect(0, 0, this.width, this.height);
    this.hitRegions = [];
    this.scrollMeta = {};
    drawScreenBackground(ctx, this.width, this.height, now);
    this.drawAppShell();
    if (this.screen === 'home') {
      this.renderHome(now);
      return;
    }
    if (this.screen === 'game') {
      this.renderGame(now);
      return;
    }
    this.renderingBackground = true;
    if (this.panelFrom === 'home') this.renderHome(now);
    else this.renderGame(now);
    this.renderingBackground = false;
    if (this.screen === 'settings') this.renderSettings();
    else if (this.screen === 'modes') this.renderModes();
    else if (this.screen === 'campaign') this.renderCampaign();
    else if (this.screen === 'records') this.renderRecords();
  }
}

module.exports = StarlightRuntime;
