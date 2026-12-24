'use strict';

const { GameSession, W, H } = require('./session.js');
const { CampaignStore, RecordStore, STORAGE, readStorage, writeStorage } = require('./storage.js');
const {
  PALETTE,
  roundedRect,
  drawGlint,
  drawStar,
  drawScreenBackground,
  drawButton,
  ellipsize,
} = require('./drawing.js');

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

/** 微信小游戏 Canvas 触屏运行时与全部页面导航。 */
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
    this.lastResult = null;
    this.lastFrame = 0;
    this.touch = null;
    this.hitRegions = [];
    this.scroll = { modes: 0, campaign: 0, records: 0 };
    this.scrollMeta = {};
    this.recordTab = 'modes';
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
    this.frame = this.frame.bind(this);
  }

  /** 创建画布、适配安全区、注册触摸与生命周期并启动首帧。 */
  start() {
    const info = this.wx.getSystemInfoSync();
    this.width = Math.max(1, info.windowWidth || info.screenWidth || 375);
    this.height = Math.max(1, info.windowHeight || info.screenHeight || 667);
    this.dpr = Math.max(1, Math.min(3, info.pixelRatio || 1));
    const safe = info.safeArea || {};
    this.safeTop = Math.max(0, Math.min(this.height * 0.2, safe.top ?? info.statusBarHeight ?? 0));
    this.safeBottom = Math.max(0, Math.min(this.height * 0.2, this.height - (safe.bottom ?? this.height)));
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

  /** 调度下一帧，并保留画布与全局 RAF 两种实现。 */
  schedule() {
    this.raf(this.frame);
  }

  /**
   * 游戏主循环，非对局页面只绘制，不推进物理。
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
  }

  /** 回到前台时重置帧间隔，避免补算后台时间。 */
  onShow() {
    this.lastFrame = 0;
    this.touch = null;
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

  /** 返回主页，进行中对局会暂停而非继续后台物理。 */
  goHome() {
    this.persistLiveBest();
    if (this.session.phase === 'playing') this.session.pause();
    this.session.phase = 'idle';
    this.overlay = null;
    this.screen = 'home';
    this.touch = null;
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
    this.lastResult = null;
    this.overlay = null;
    this.screen = 'game';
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
    this.lastResult = null;
    this.overlay = null;
    this.screen = 'game';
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

  /** 重开当前自由模式或闯关。 */
  restart() {
    this.persistLiveBest();
    this.session.restart();
    this.lastResult = null;
    this.overlay = null;
    this.lastFrame = 0;
  }

  /** 切换轨迹并同步到当前对局。 */
  toggleTrajectory() {
    const value = !this.settings.showTrajectory;
    this.settings = this.Core.normalizeSettings({ ...this.settings, showTrajectory: value });
    this.session.settings.showTrajectory = value;
    this.saveSettings();
  }

  /**
   * 修改自由玩法难度。
   * @param {string} difficulty 难度键。
   */
  setDifficulty(difficulty) {
    this.settings = this.Core.normalizeSettings({ ...this.settings, difficulty });
    this.saveSettings();
  }

  /** 游戏区在屏幕内的适配矩形。 */
  boardRect() {
    const top = this.safeTop + 100;
    const footerHeight = 64 + this.safeBottom;
    const availableHeight = Math.max(180, this.height - top - footerHeight - 8);
    const scale = Math.max(0.2, Math.min((this.width - 16) / W, availableHeight / H));
    const width = W * scale;
    const height = H * scale;
    return {
      x: (this.width - width) / 2,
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
    return {
      x: (point.x - board.x) / board.scale,
      y: (point.y - board.y) / board.scale,
    };
  }

  /**
   * 注册当帧触摸热区；浮层打开时屏蔽底层按钮。
   * @param {string} id 热区标识。
   * @param {object} rect 热区矩形。
   * @param {Function} action 点击回调。
   * @param {object|null} [clip=null] 滚动视口裁剪。
   * @param {boolean} [modal=false] 是否属于浮层。
   */
  region(id, rect, action, clip = null, modal = false) {
    if (this.screen === 'game' && this.overlay && !modal) return;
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
      || changed[0]
      || touches[0];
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
      const boardPoint = this.boardPoint(point);
      if (boardPoint) {
        if (this.session.mechanics.blastArmed) {
          this.touch.gameGesture = 'blast';
          this.session.aimBlast(boardPoint);
        } else {
          this.touch.gameGesture = 'drop';
          this.session.aim(boardPoint.x);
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
      const boardPoint = this.boardPoint(point);
      if (boardPoint) this.session.aim(boardPoint.x);
    } else if (state.gameGesture === 'blast') {
      const boardPoint = this.boardPoint(point);
      if (boardPoint) this.session.aimBlast(boardPoint);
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
      const boardPoint = this.boardPoint(point);
      if (boardPoint) this.session.aim(boardPoint.x);
      this.session.drop();
      return;
    }
    if (state.gameGesture === 'blast') {
      const boardPoint = this.boardPoint(point);
      if (boardPoint) {
        this.session.aimBlast(boardPoint);
        this.session.detonate();
      }
      return;
    }
    if (!state.moved && state.region && contains(state.region.rect, point)) state.region.action();
  }

  /** 系统取消触摸时不投星也不消耗点爆次数。 */
  onTouchCancel() {
    this.touch = null;
  }

  /** 绘制通用返回标题栏。 */
  drawHeader(title) {
    const y = this.safeTop + 10;
    const back = { x: 12, y, width: 68, height: 42 };
    drawButton(this.ctx, back, '‹ 返回', { fontSize: 15 });
    this.region('back', back, () => this.goHome());
    this.ctx.fillStyle = PALETTE.ink;
    this.ctx.font = '700 23px sans-serif';
    this.ctx.textAlign = 'center';
    this.ctx.textBaseline = 'middle';
    this.ctx.fillText(title, this.width / 2, y + 21);
  }

  /** 按字符宽度绘制多行中文说明。 */
  drawWrapped(text, x, y, maxWidth, lineHeight, maxLines = 2, color = PALETTE.muted, fontSize = 12) {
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
          const rest = chars.slice(index + 1).join('');
          ctx.fillText(ellipsize(ctx, line + rest, maxWidth), x, y + lineIndex * lineHeight);
          return;
        }
      } else {
        line = candidate;
      }
    }
    if (lineIndex < maxLines) ctx.fillText(line, x, y + lineIndex * lineHeight);
  }

  /** 绘制主页、玩法入口与难度设置。 */
  renderHome(now) {
    const ctx = this.ctx;
    const center = this.width / 2;
    const top = this.safeTop;
    drawGlint(ctx, center - 90, top + 67, 18 + Math.sin(now * 0.002) * 2, '#EBC579');
    drawGlint(ctx, center + 94, top + 89, 10, '#E8B6A0');
    drawStar(ctx, this.Core.getStarType('orange', 2), center, top + 66, 45, now * 0.00012);
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '800 34px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText('星光迷路', center, top + 137);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '12px sans-serif';
    ctx.fillText('STARLIGHT MAZE · 五色三级合成', center, top + 169);

    const margin = Math.max(20, (this.width - Math.min(400, this.width - 32)) / 2);
    const width = this.width - margin * 2;
    let y = top + 207;
    const free = { x: margin, y, width, height: 52 };
    drawButton(ctx, free, '自由玩法 · 22 种模式', { primary: true, fontSize: 17 });
    this.region('free', free, () => {
      this.screen = 'modes';
      this.scroll.modes = 0;
    });
    y += 62;
    const campaign = { x: margin, y, width, height: 52 };
    drawButton(ctx, campaign, '星露之旅 · 八关闯关', { fontSize: 17 });
    this.region('campaign', campaign, () => {
      this.campaign.load();
      this.screen = 'campaign';
      this.scroll.campaign = 0;
    });
    y += 62;
    const records = { x: margin, y, width, height: 52 };
    drawButton(ctx, records, '星光档案 · 分模式战绩', { fontSize: 17 });
    this.region('records', records, () => {
      this.screen = 'records';
      this.scroll.records = 0;
    });

    y += 78;
    const settingsBottom = this.height - this.safeBottom - 14;
    const available = settingsBottom - y;
    const compact = available < 155;
    ctx.textAlign = 'left';
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '600 14px sans-serif';
    ctx.fillText('自由玩法难度', margin, y);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '11px sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText(this.Core.getDifficulty(this.settings.difficulty).hint, this.width - margin, y);
    y += 15;
    const gap = 7;
    const keyList = Object.keys(this.Core.DIFFICULTIES);
    const itemWidth = (width - gap * 3) / 4;
    keyList.forEach((key, index) => {
      const rect = { x: margin + index * (itemWidth + gap), y, width: itemWidth, height: 40 };
      drawButton(ctx, rect, this.Core.DIFFICULTIES[key].label, {
        selected: key === this.settings.difficulty,
        fontSize: 14,
      });
      this.region(`difficulty-${key}`, rect, () => this.setDifficulty(key));
    });
    y += 50;
    if (!compact || y < settingsBottom) {
      const trajectory = { x: margin, y, width, height: 42 };
      drawButton(ctx, trajectory, `投掷轨迹：${this.settings.showTrajectory ? '开启' : '关闭'}`, {
        selected: this.settings.showTrajectory,
        fontSize: 14,
      });
      this.region('trajectory', trajectory, () => this.toggleTrajectory());
    }
  }

  /** 更新滚动视口元数据并绘制滚动条。 */
  setScrollMeta(key, viewport, contentHeight) {
    const max = Math.max(0, contentHeight - viewport.height);
    this.scroll[key] = Math.max(0, Math.min(max, this.scroll[key]));
    this.scrollMeta[key] = { viewport, contentHeight };
    if (max > 0) {
      const ctx = this.ctx;
      const trackHeight = viewport.height;
      const thumbHeight = Math.max(32, trackHeight * viewport.height / contentHeight);
      const thumbY = viewport.y + (trackHeight - thumbHeight) * this.scroll[key] / max;
      ctx.fillStyle = 'rgba(185,146,97,.16)';
      roundedRect(ctx, viewport.x + viewport.width - 4, viewport.y, 3, trackHeight, 2);
      ctx.fill();
      ctx.fillStyle = 'rgba(185,146,97,.48)';
      roundedRect(ctx, viewport.x + viewport.width - 4, thumbY, 3, thumbHeight, 2);
      ctx.fill();
    }
  }

  /** 绘制 22 个自由模式的可滚动双列卡片。 */
  renderModes() {
    this.drawHeader('选择自由玩法');
    const ctx = this.ctx;
    const margin = 12;
    const viewport = {
      x: margin,
      y: this.safeTop + 67,
      width: this.width - margin * 2,
      height: this.height - this.safeTop - this.safeBottom - 80,
    };
    const columns = this.width >= 350 ? 2 : 1;
    const gap = 10;
    const cardWidth = (viewport.width - gap * (columns - 1) - 5) / columns;
    const cardHeight = 100;
    const modes = Object.values(this.Core.MODES);
    const rows = Math.ceil(modes.length / columns);
    const contentHeight = rows * (cardHeight + gap) - gap + 8;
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
      ctx.fillStyle = selected ? '#F7E6C7' : '#FFFCF5';
      roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 15);
      ctx.fill();
      ctx.strokeStyle = selected ? '#D6A75D' : '#E8D6B8';
      ctx.lineWidth = selected ? 1.8 : 1;
      ctx.stroke();
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '700 17px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(mode.label, rect.x + 13, rect.y + 12);
      if (selected) {
        ctx.fillStyle = PALETTE.accent;
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('当前', rect.x + rect.width - 12, rect.y + 16);
      }
      this.drawWrapped(mode.hint, rect.x + 13, rect.y + 40, rect.width - 26, 17, 2);
      const tags = [];
      if (mode.timeLimitMs) tags.push(`${Math.round(mode.timeLimitMs / 1000)}秒`);
      if (mode.dropLimit) tags.push(`${mode.dropLimit}次`);
      if (mode.mechanics?.length) tags.push('机关');
      if (mode.key === 'mixed') tags.push('随机机关');
      if (tags.length) {
        ctx.fillStyle = '#B18152';
        ctx.font = '10px sans-serif';
        ctx.textAlign = 'left';
        ctx.fillText(tags.join(' · '), rect.x + 13, rect.y + 82);
      }
      this.region(`mode-${mode.key}`, rect, () => this.startFree(mode.key), viewport);
    });
    ctx.restore();
  }

  /** 绘制八关线性解锁、锁定与最佳分列表。 */
  renderCampaign() {
    this.drawHeader('星露之旅');
    const ctx = this.ctx;
    const progress = this.campaign.progress;
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '12px sans-serif';
    ctx.textAlign = 'right';
    ctx.textBaseline = 'middle';
    ctx.fillText(`已点亮 ${progress.completed.length}/8`, this.width - 18, this.safeTop + 31);
    const margin = 14;
    const viewport = {
      x: margin,
      y: this.safeTop + 70,
      width: this.width - margin * 2,
      height: this.height - this.safeTop - this.safeBottom - 84,
    };
    const cardHeight = 91;
    const gap = 10;
    const contentHeight = this.Mechanics.CAMPAIGN_LEVELS.length * (cardHeight + gap) - gap + 8;
    this.setScrollMeta('campaign', viewport, contentHeight);
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    for (const level of this.Mechanics.CAMPAIGN_LEVELS) {
      const rect = {
        x: viewport.x,
        y: viewport.y + (level.number - 1) * (cardHeight + gap) - this.scroll.campaign,
        width: viewport.width - 5,
        height: cardHeight,
      };
      if (rect.y + rect.height < viewport.y || rect.y > viewport.y + viewport.height) continue;
      const unlocked = level.number <= progress.unlocked;
      const done = progress.completed.includes(level.number);
      ctx.save();
      ctx.globalAlpha = unlocked ? 1 : 0.55;
      ctx.fillStyle = done ? '#F4E7C9' : '#FFFCF5';
      roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 16);
      ctx.fill();
      ctx.strokeStyle = unlocked ? '#DFC497' : '#D7D0C4';
      ctx.lineWidth = 1.2;
      ctx.stroke();
      ctx.fillStyle = unlocked ? '#D7A45D' : '#B5ADA1';
      ctx.beginPath();
      ctx.arc(rect.x + 39, rect.y + 39, 24, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = '#FFFDF7';
      ctx.font = '700 18px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText(unlocked ? String(level.number) : '锁', rect.x + 39, rect.y + 39);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '700 17px sans-serif';
      ctx.textAlign = 'left';
      ctx.fillText(level.name, rect.x + 76, rect.y + 20);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '11px sans-serif';
      const mechanics = level.mechanics.map((key) => this.Mechanics.MECHANICS[key].label).join(' · ');
      ctx.fillText(ellipsize(ctx, mechanics, rect.width - 94), rect.x + 76, rect.y + 46);
      ctx.fillText(
        `${this.Core.getDifficulty(level.difficulty).label} · 目标 ${level.target} · ${done ? `最佳 ${progress.bestScores[level.number] || 0}` : unlocked ? '待挑战' : '未解锁'}`,
        rect.x + 76,
        rect.y + 67,
      );
      if (done) {
        ctx.fillStyle = '#9E8151';
        ctx.font = '11px sans-serif';
        ctx.textAlign = 'right';
        ctx.fillText('已通关 ✓', rect.x + rect.width - 12, rect.y + 20);
      }
      ctx.restore();
      if (unlocked) this.region(`level-${level.number}`, rect, () => this.startCampaign(level.number), viewport);
    }
    ctx.restore();
  }

  /** 格式化最近对局时间。 */
  formatTime(timestamp) {
    const date = new Date(timestamp);
    const pad = (value) => String(value).padStart(2, '0');
    return `${pad(date.getMonth() + 1)}-${pad(date.getDate())} ${pad(date.getHours())}:${pad(date.getMinutes())}`;
  }

  /** 绘制战绩汇总、模式最佳与最近对局。 */
  renderRecords() {
    this.drawHeader('星光档案');
    const ctx = this.ctx;
    const margin = 14;
    const summary = this.records.summary();
    const totalPlays = summary.reduce((sum, item) => sum + item.plays, 0);
    const best = summary.reduce((value, item) => Math.max(value, item.best), 0);
    const statsY = this.safeTop + 66;
    const statsWidth = (this.width - margin * 2 - 14) / 3;
    [['总对局', totalPlays], ['最高分', best], ['有成绩模式', summary.length]].forEach(([label, value], index) => {
      const x = margin + index * (statsWidth + 7);
      ctx.fillStyle = '#FFFCF5';
      roundedRect(ctx, x, statsY, statsWidth, 60, 13);
      ctx.fill();
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'top';
      ctx.fillText(label, x + statsWidth / 2, statsY + 9);
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '700 21px sans-serif';
      ctx.fillText(String(value), x + statsWidth / 2, statsY + 29);
    });
    const tabsY = statsY + 72;
    const tabWidth = (this.width - margin * 2 - 8) / 2;
    [['modes', '模式最佳'], ['recent', '最近对局']].forEach(([key, label], index) => {
      const rect = { x: margin + index * (tabWidth + 8), y: tabsY, width: tabWidth, height: 38 };
      drawButton(ctx, rect, label, { selected: this.recordTab === key, fontSize: 14 });
      this.region(`record-tab-${key}`, rect, () => {
        this.recordTab = key;
        this.scroll.records = 0;
      });
    });
    const clear = { x: this.width - 86, y: this.safeTop + 12, width: 72, height: 38 };
    drawButton(ctx, clear, '清空', { fontSize: 13 });
    this.region('record-clear', clear, () => {
      this.records.clear();
      this.scroll.records = 0;
    });

    const viewport = {
      x: margin,
      y: tabsY + 50,
      width: this.width - margin * 2,
      height: this.height - this.safeBottom - (tabsY + 62),
    };
    const items = this.recordTab === 'modes' ? summary : this.records.history;
    const rowHeight = 62;
    const contentHeight = Math.max(1, items.length * (rowHeight + 8));
    this.setScrollMeta('records', viewport, contentHeight);
    ctx.save();
    ctx.beginPath();
    ctx.rect(viewport.x, viewport.y, viewport.width, viewport.height);
    ctx.clip();
    if (items.length === 0) {
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '14px sans-serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('还没有战绩，去点亮第一颗星光吧', this.width / 2, viewport.y + 70);
    }
    items.forEach((item, index) => {
      const rect = {
        x: viewport.x,
        y: viewport.y + index * (rowHeight + 8) - this.scroll.records,
        width: viewport.width - 5,
        height: rowHeight,
      };
      if (rect.y + rect.height < viewport.y || rect.y > viewport.y + viewport.height) return;
      ctx.fillStyle = '#FFFCF5';
      roundedRect(ctx, rect.x, rect.y, rect.width, rect.height, 13);
      ctx.fill();
      const isMode = this.recordTab === 'modes';
      const label = isMode ? item.label : this.Core.historyRecordLabel(item);
      const plays = isMode ? `${item.plays} 局` : this.Core.getDifficulty(item.difficulty).label;
      const at = isMode ? item.lastAt : item.at;
      const score = isMode ? item.best : item.score;
      ctx.fillStyle = PALETTE.ink;
      ctx.font = '600 15px sans-serif';
      ctx.textAlign = 'left';
      ctx.textBaseline = 'top';
      ctx.fillText(label, rect.x + 13, rect.y + 10);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '11px sans-serif';
      ctx.fillText(`${plays} · ${this.formatTime(at)}`, rect.x + 13, rect.y + 36);
      ctx.fillStyle = PALETTE.accent;
      ctx.font = '700 20px sans-serif';
      ctx.textAlign = 'right';
      ctx.fillText(`${score} 分`, rect.x + rect.width - 13, rect.y + 20);
    });
    ctx.restore();
  }

  /** 绘制游戏顶部 HUD、下一颗预览与暂停按钮。 */
  drawGameHud(now) {
    const ctx = this.ctx;
    const session = this.session;
    const top = this.safeTop + 9;
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '800 22px sans-serif';
    ctx.textAlign = 'left';
    ctx.textBaseline = 'top';
    ctx.fillText('星光迷路', 14, top);
    const level = session.campaignLevel === null ? null : this.Mechanics.getCampaignLevel(session.campaignLevel);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '12px sans-serif';
    ctx.fillText(
      `${session.runMode.label}${level ? ` · ${level.name}` : ` · ${this.Core.getDifficulty(session.difficulty()).label}`}`,
      15,
      top + 30,
    );
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '700 20px sans-serif';
    ctx.fillText(`${session.score} / ${session.target > 0 ? session.target : '∞'}`, 15, top + 51);
    const progressWidth = Math.max(80, this.width - 150);
    const ratio = session.target > 0 ? Math.min(1, session.score / session.target) : Math.min(1, session.score / 300);
    ctx.fillStyle = '#EEDAB7';
    roundedRect(ctx, 15, top + 79, progressWidth, 6, 3);
    ctx.fill();
    if (ratio > 0) {
      ctx.fillStyle = '#D8A052';
      roundedRect(ctx, 15, top + 79, Math.max(6, progressWidth * ratio), 6, 3);
      ctx.fill();
    }
    const pause = { x: this.width - 51, y: top, width: 39, height: 39 };
    drawButton(ctx, pause, session.phase === 'paused' ? '▶' : 'Ⅱ', { fontSize: 16 });
    this.region('pause', pause, () => this.togglePause());

    const previewX = this.width - 91;
    const previewY = top + 47;
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '10px sans-serif';
    ctx.textAlign = 'center';
    ctx.fillText('下一颗', previewX, top + 3);
    if (session.nextIsBomb()) {
      session.mechanics.drawBombPreview(ctx, previewX, previewY, 18, now);
    } else if (session.runMode.blind) {
      ctx.fillStyle = '#F1E2C6';
      ctx.beginPath();
      ctx.arc(previewX, previewY, 22, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '700 23px sans-serif';
      ctx.textBaseline = 'middle';
      ctx.fillText('?', previewX, previewY + 1);
    } else if (session.nextType) {
      drawStar(ctx, session.nextType, previewX, previewY, 22);
    }
    const status = this.runStatus();
    if (status) {
      ctx.fillStyle = '#9C724D';
      ctx.font = '11px sans-serif';
      ctx.textAlign = 'right';
      ctx.textBaseline = 'bottom';
      ctx.fillText(ellipsize(ctx, status, this.width - 30), this.width - 15, top + 92);
    }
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
    if (session.mechanics.blastArmed) parts.push('点爆已瞄准，点击场内引爆');
    return parts.join(' · ');
  }

  /** 绘制游戏底部模式、轨迹、重开和点爆工具。 */
  drawGameFooter() {
    const ctx = this.ctx;
    const session = this.session;
    const y = this.height - this.safeBottom - 54;
    const hasBlast = session.activeMechanics.includes('blast');
    const labels = [
      { id: 'home', text: '主页', action: () => this.goHome() },
      { id: 'trajectory', text: `轨迹${this.settings.showTrajectory ? '开' : '关'}`, action: () => this.toggleTrajectory() },
      { id: 'restart', text: '重开', action: () => this.restart() },
    ];
    if (hasBlast) {
      const charges = session.mechanics.blastCharges;
      labels.push({
        id: 'blast',
        text: `${session.mechanics.blastArmed ? '取消' : '点爆'} ${charges}`,
        action: () => this.session.toggleBlast(),
      });
    }
    const margin = 12;
    const gap = 7;
    const width = (this.width - margin * 2 - gap * (labels.length - 1)) / labels.length;
    labels.forEach((item, index) => {
      const rect = { x: margin + index * (width + gap), y, width, height: 44 };
      drawButton(ctx, rect, item.text, {
        selected: item.id === 'blast' && session.mechanics.blastArmed,
        disabled: item.id === 'blast' && session.mechanics.blastCharges <= 0,
        fontSize: 13,
      });
      if (item.id !== 'blast' || session.mechanics.blastCharges > 0 || session.mechanics.blastArmed) {
        this.region(item.id, rect, item.action);
      }
    });
  }

  /** 绘制暂停、达标和失败结算浮层。 */
  drawOverlay() {
    const ctx = this.ctx;
    ctx.save();
    ctx.fillStyle = 'rgba(80,57,42,.38)';
    ctx.fillRect(0, 0, this.width, this.height);
    const width = Math.min(340, this.width - 36);
    const height = this.overlay === 'paused' ? 380 : 390;
    const x = (this.width - width) / 2;
    const y = Math.max(this.safeTop + 30, (this.height - height) / 2);
    ctx.fillStyle = '#FFFBF1';
    roundedRect(ctx, x, y, width, height, 24);
    ctx.fill();
    ctx.strokeStyle = '#E2C89F';
    ctx.lineWidth = 1.5;
    ctx.stroke();
    drawGlint(ctx, x + 42, y + 42, 12, '#E6B864');
    drawGlint(ctx, x + width - 42, y + 47, 8, '#E8B89B');

    const paused = this.overlay === 'paused';
    const result = this.lastResult || this.session.result();
    const cleared = this.overlay === 'clear';
    const quest = result.reason === 'quest';
    let title = paused ? '星光暂歇' : cleared ? '目标达成' : '本局结算';
    let description = paused ? '物理与计时均已暂停' : `本局收集 ${result.score} 点星光`;
    if (!paused && !cleared) {
      if (result.reason === 'timeup') title = '时间到';
      else if (result.reason === 'drops') title = '投掷用尽';
      else if (quest) title = '集星达成';
      else if (result.mode === 'survival') title = `生存 ${Math.floor(result.gameTime / 1000)} 秒`;
      else title = '星光满溢';
    }
    if (result.level !== null && !paused) {
      const level = this.Mechanics.getCampaignLevel(result.level);
      title = cleared ? `${level.name}完成` : `${level.name}挑战结束`;
      description = cleared ? '最佳分已保存，下一关已解锁' : '重试不会丢失已解锁进度';
    }
    ctx.fillStyle = PALETTE.ink;
    ctx.font = '800 25px sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillText(title, this.width / 2, y + 67);
    ctx.fillStyle = PALETTE.muted;
    ctx.font = '13px sans-serif';
    ctx.fillText(description, this.width / 2, y + 100);
    if (!paused) {
      ctx.fillStyle = PALETTE.accent;
      ctx.font = '800 42px sans-serif';
      ctx.fillText(String(result.score), this.width / 2, y + 151);
      ctx.fillStyle = PALETTE.muted;
      ctx.font = '11px sans-serif';
      ctx.fillText('本局星光', this.width / 2, y + 185);
    } else {
      drawStar(ctx, this.Core.getStarType('blue', 1), this.width / 2, y + 154, 35);
    }

    const buttonX = x + 28;
    const buttonWidth = width - 56;
    let buttonY = y + (paused ? 213 : 215);
    let primaryText = '继续游戏';
    let primaryAction = () => this.togglePause();
    if (!paused && cleared && result.level !== null) {
      if (result.level < this.Mechanics.CAMPAIGN_LEVELS.length) {
        primaryText = '下一关';
        primaryAction = () => this.startCampaign(result.level + 1);
      } else {
        primaryText = '返回闯关';
        primaryAction = () => {
          this.overlay = null;
          this.screen = 'campaign';
        };
      }
    } else if (!paused && cleared) {
      primaryText = '继续收集';
      primaryAction = () => {
        this.session.continueAfterClear();
        this.overlay = null;
        this.lastFrame = 0;
      };
    } else if (!paused) {
      primaryText = result.level !== null ? '重试本关' : '再来一次';
      primaryAction = () => this.restart();
    }
    const primary = { x: buttonX, y: buttonY, width: buttonWidth, height: 46 };
    drawButton(ctx, primary, primaryText, { primary: true, fontSize: 16 });
    this.region('overlay-primary', primary, primaryAction, null, true);
    buttonY += 56;
    const secondary = { x: buttonX, y: buttonY, width: buttonWidth, height: 43 };
    const secondaryText = result.level !== null && !paused ? '返回闯关' : '返回模式';
    drawButton(ctx, secondary, secondaryText, { fontSize: 15 });
    this.region('overlay-secondary', secondary, () => {
      this.persistLiveBest();
      this.overlay = null;
      this.screen = result.level !== null && !paused ? 'campaign' : 'modes';
      this.scroll[this.screen] = 0;
    }, null, true);
    buttonY += 51;
    if (paused || result.level !== null) {
      const home = { x: buttonX, y: buttonY, width: buttonWidth, height: 38 };
      drawButton(ctx, home, '返回主页', { fontSize: 14 });
      this.region('overlay-home', home, () => this.goHome(), null, true);
    }
    ctx.restore();
  }

  /** 绘制对局页与适配后的 420×680 游戏世界。 */
  renderGame(now) {
    this.drawGameHud(now);
    const board = this.boardRect();
    const ctx = this.ctx;
    ctx.save();
    ctx.shadowColor = 'rgba(116,79,43,.14)';
    ctx.shadowBlur = 16;
    ctx.fillStyle = '#FFF9EC';
    roundedRect(ctx, board.x - 2, board.y - 2, board.width + 4, board.height + 4, 12);
    ctx.fill();
    ctx.restore();
    ctx.save();
    ctx.beginPath();
    ctx.rect(board.x, board.y, board.width, board.height);
    ctx.clip();
    ctx.translate(board.x, board.y);
    ctx.scale(board.scale, board.scale);
    this.session.draw(ctx, now);
    ctx.restore();
    this.drawGameFooter();
    if (this.overlay) this.drawOverlay();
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
    if (this.screen === 'modes') this.renderModes();
    else if (this.screen === 'campaign') this.renderCampaign();
    else if (this.screen === 'records') this.renderRecords();
    else if (this.screen === 'game') this.renderGame(now);
    else this.renderHome(now);
  }
}

module.exports = StarlightRuntime;
