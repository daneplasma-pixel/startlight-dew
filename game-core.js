(function attachCore(root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.NightMarketCore = core;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCore() {
  'use strict';

  const STAR_COLORS = Object.freeze([
    { colorId: 'blue', name: '蓝', color: '#68B9EE', light: '#DDF4FF', deep: '#3285C5' },
    { colorId: 'pink', name: '粉', color: '#F486AC', light: '#FFE0EC', deep: '#D95783' },
    { colorId: 'orange', name: '橘', color: '#F79A55', light: '#FFE5C7', deep: '#DA6E2E' },
    { colorId: 'teal', name: '青', color: '#55C8BB', light: '#D4F8F1', deep: '#279A8D' },
  ]);
  const LEVEL_RADII = Object.freeze([22, 36, 52]);
  const MAX_LEVEL = LEVEL_RADII.length - 1;
  const STAR_TYPES = Object.freeze(STAR_COLORS.flatMap((color) => (
    LEVEL_RADII.map((radius, level) => Object.freeze({
      ...color,
      id: `${color.colorId}-${level + 1}`,
      name: `${level + 1}级${color.name}星`,
      level,
      displayLevel: level + 1,
      radius,
    }))
  )));

  const FINALE_BONUS = 40;
  const SCORE_TARGET = 300;
  const DEFAULT_SETTINGS = Object.freeze({
    showTrajectory: false,
    followLastDrop: false,
  });

  /**
   * 将本地存储中的设置归一化为受支持的布尔配置。
   * @param {unknown} value 待校验的设置数据。
   * @returns {{showTrajectory: boolean, followLastDrop: boolean}} 安全设置。
   */
  function normalizeSettings(value) {
    return {
      showTrajectory: typeof value?.showTrajectory === 'boolean'
        ? value.showTrajectory
        : DEFAULT_SETTINGS.showTrajectory,
      followLastDrop: typeof value?.followLastDrop === 'boolean'
        ? value.followLastDrop
        : DEFAULT_SETTINGS.followLastDrop,
    };
  }

  /**
   * 根据跟随设置计算下一颗星光的出生横坐标。
   * @param {boolean} followLastDrop 是否沿用上次落点。
   * @param {number} lastAimX 上次瞄准横坐标。
   * @param {number} radius 下一颗星光半径。
   * @param {number} width 游戏区逻辑宽度。
   * @returns {number} 安全的出生横坐标。
   */
  function resolveSpawnAim(followLastDrop, lastAimX, radius, width) {
    if (!followLastDrop) return width / 2;
    return clampAim(lastAimX, radius, width);
  }

  /**
   * 按颜色和零起始等级取得唯一的星光类型。
   * @param {string} colorId 星光颜色标识。
   * @param {number} level 零起始等级，范围为 0 到 2。
   * @returns {object|undefined} 对应的星光类型。
   */
  function getStarType(colorId, level) {
    return STAR_TYPES.find((type) => type.colorId === colorId && type.level === level);
  }

  /**
   * 计算同级同色星光合成后获得的分数。
   * @param {number} level 被消耗星光的零起始等级。
   * @returns {number} 合成得分；三级不参与普通合成时返回零。
   */
  function scoreForMerge(level) {
    if (!Number.isInteger(level) || level < 0 || level >= MAX_LEVEL) return 0;
    return 2 ** (level + 1);
  }

  /**
   * 随机生成可投下的星光，只会是一级四色之一。
   * @param {() => number} random 返回 [0, 1) 数值的随机源。
   * @returns {object} 一级星光类型。
   */
  function randomDropStar(random = Math.random) {
    const color = STAR_COLORS[Math.floor(random() * STAR_COLORS.length)];
    return getStarType(color.colorId, 0);
  }

  /**
   * 限制掉落横坐标，使圆形碰撞体完整留在摊位内。
   * @param {number} x 请求的横坐标。
   * @param {number} radius 当前星光半径。
   * @param {number} width 游戏区逻辑宽度。
   * @returns {number} 安全的横坐标。
   */
  function clampAim(x, radius, width) {
    const gutter = 14;
    return Math.max(radius + gutter, Math.min(width - radius - gutter, x));
  }

  /**
   * 创建同级同色合成事务，且不修改任何一个物理刚体。
   * @param {object} bodyA 带游戏元数据的第一个 Matter 刚体。
   * @param {object} bodyB 带游戏元数据的第二个 Matter 刚体。
   * @returns {{colorId: string, level: number, x: number, y: number, score: number, finale: boolean}|null} 合成数据。
   */
  function createMergePlan(bodyA, bodyB) {
    if (!bodyA || !bodyB || bodyA.label !== 'fruit' || bodyB.label !== 'fruit') return null;
    if (bodyA.mergeLock || bodyB.mergeLock) return null;
    if (bodyA.level !== bodyB.level) return null;
    if (bodyA.colorId !== bodyB.colorId) return null;
    const x = (bodyA.position.x + bodyB.position.x) / 2;
    const y = (bodyA.position.y + bodyB.position.y) / 2;

    if (bodyA.level >= MAX_LEVEL) {
      return { colorId: bodyA.colorId, level: MAX_LEVEL, x, y, score: FINALE_BONUS, finale: true };
    }
    return {
      colorId: bodyA.colorId,
      level: bodyA.level + 1,
      x,
      y,
      score: scoreForMerge(bodyA.level),
      finale: false,
    };
  }

  /** 跟踪一局游戏中保护期后的持续越线状态。 */
  class DangerTracker {
    /**
     * @param {object} [options] 越线计时配置。
     * @param {number} [options.graceMs=2200] 生成保护时间，单位毫秒。
     * @param {number} [options.durationMs=4500] 允许的持续越线时间。
     */
    constructor({ graceMs = 2200, durationMs = 4500 } = {}) {
      this.graceMs = graceMs;
      this.durationMs = durationMs;
      this.dangerSince = null;
      this.gameOver = false;
    }

    /** 清空计时状态以开始新一局。 */
    reset() {
      this.dangerSince = null;
      this.gameOver = false;
    }

    /**
     * 根据当前星光刚体推进越线状态。
     * @param {object[]} bodies 活跃的物理刚体。
     * @param {number} now 当前单调递增时间戳。
     * @param {number} [lineY=120] 警戒线纵坐标。
     * @returns {{active: boolean, remainingMs: number, gameOver: boolean}} 当前状态。
     */
    update(bodies, now, lineY = 120) {
      if (this.gameOver) return this.snapshot(now);

      const occupied = bodies.some((body) => (
        body.label === 'fruit'
        && !body.mergeLock
        && now - body.bornAt >= this.graceMs
        && body.position.y - body.circleRadius < lineY
      ));

      if (!occupied) {
        this.dangerSince = null;
        return this.snapshot(now);
      }

      if (this.dangerSince === null) this.dangerSince = now;
      if (now - this.dangerSince >= this.durationMs) this.gameOver = true;
      return this.snapshot(now);
    }

    /**
     * 返回可序列化的计时器状态快照。
     * @param {number} [now] 当前单调递增时间戳。
     * @returns {{active: boolean, remainingMs: number, gameOver: boolean}} 当前状态。
     */
    snapshot(now = this.dangerSince) {
      const remainingMs = this.dangerSince === null
        ? this.durationMs
        : Math.max(0, this.durationMs - (now - this.dangerSince));
      return {
        active: this.dangerSince !== null,
        remainingMs: this.gameOver ? 0 : remainingMs,
        gameOver: this.gameOver,
      };
    }
  }

  return {
    STAR_TYPES,
    STAR_COLORS,
    MAX_LEVEL,
    FINALE_BONUS,
    SCORE_TARGET,
    DEFAULT_SETTINGS,
    getStarType,
    scoreForMerge,
    randomDropStar,
    clampAim,
    normalizeSettings,
    resolveSpawnAim,
    createMergePlan,
    DangerTracker,
  };
});
