(function attachCore(root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.NightMarketCore = core;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createCore() {
  'use strict';

  const STAR_COLORS = Object.freeze([
    { colorId: 'blue', name: '蓝', color: '#6FBDF0', light: '#D8EFFF', deep: '#2A7FC4' },
    { colorId: 'pink', name: '粉', color: '#FB85A6', light: '#FFDCE8', deep: '#D94C79' },
    { colorId: 'orange', name: '橘', color: '#FB9C57', light: '#FFE3C2', deep: '#DB6A24' },
    { colorId: 'purple', name: '紫', color: '#B184E2', light: '#EADBFF', deep: '#7448B0' },
    { colorId: 'teal', name: '青', color: '#64CDC2', light: '#D2F7F0', deep: '#27948C' },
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
    planks: false,
    mode: 'classic',
    difficulty: 'easy',
  });

  /**
   * 玩法模式：目标分数、时间/投掷限制、掉落色池与连击倍率。
   */
  const MODES = Object.freeze({
    classic: Object.freeze({
      key: 'classic',
      label: '经典',
      hint: '攒满星光目标，星光溢出即结束',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
    }),
    timed: Object.freeze({
      key: 'timed',
      label: '限时',
      hint: '90 秒冲刺，时间一到立刻结算',
      target: 300,
      timeLimitMs: 90000,
      dropLimit: 0,
      colorPool: null,
      combo: false,
    }),
    precision: Object.freeze({
      key: 'precision',
      label: '精准',
      hint: '只有 24 次投掷，每次都要算好',
      target: 220,
      timeLimitMs: 0,
      dropLimit: 24,
      colorPool: null,
      combo: false,
    }),
    mono: Object.freeze({
      key: 'mono',
      label: '双色',
      hint: '只落蓝粉两色，专拼同色效率',
      target: 260,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: Object.freeze(['blue', 'pink']),
      combo: false,
    }),
    survival: Object.freeze({
      key: 'survival',
      label: '生存',
      hint: '没有目标分数，警戒线随时间不断下压',
      target: 0,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
    }),
    combo: Object.freeze({
      key: 'combo',
      label: '连锁',
      hint: '连续合成叠加倍率，冲 480 分',
      target: 480,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: true,
    }),
    giant: Object.freeze({
      key: 'giant',
      label: '巨星',
      hint: '星光体型放大 1.6 倍，地方更不够用',
      target: 420,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      starScaleMul: 1.6,
    }),
    blind: Object.freeze({
      key: 'blind',
      label: '盲盒',
      hint: '看不到下一颗星光，全凭手感',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      blind: true,
    }),
    rain: Object.freeze({
      key: 'rain',
      label: '落雨',
      hint: '每 1.3 秒自动落星，选位要果断',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      autoDropMs: 1300,
    }),
    rush: Object.freeze({
      key: 'rush',
      label: '疾速',
      hint: '60 秒 + 20 次投掷，双重限制',
      target: 260,
      timeLimitMs: 60000,
      dropLimit: 20,
      colorPool: null,
      combo: false,
    }),
    quest: Object.freeze({
      key: 'quest',
      label: '集星',
      hint: '合成出指定的三级星光即获胜',
      target: 0,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      quest: true,
    }),
    gauntlet: Object.freeze({
      key: 'gauntlet',
      label: '夜巡',
      hint: '木条强制开启，在缝隙里合成',
      target: 360,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      forcesPlanks: true,
    }),
    blackhole: Object.freeze({
      key: 'blackhole',
      label: '黑洞',
      hint: '持续引力吞走靠近核心的星光',
      target: 260,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['blackhole']),
    }),
    pulse: Object.freeze({
      key: 'pulse',
      label: '脉冲',
      hint: '黑洞开启三秒、休眠两秒，把握节奏',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['pulse']),
    }),
    blast: Object.freeze({
      key: 'blast',
      label: '点爆',
      hint: '两次主动爆炸，清除范围内的星光',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['blast']),
    }),
    bomber: Object.freeze({
      key: 'bomber',
      label: '投弹',
      hint: '每第六次投下炸弹，碰撞后清空周围',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['bomber']),
    }),
    mines: Object.freeze({
      key: 'mines',
      label: '地雷',
      hint: '三枚一次性地雷，星光触碰即爆炸',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['mines']),
    }),
    spinner: Object.freeze({
      key: 'spinner',
      label: '旋阵',
      hint: '长挡板缓慢旋转，改变星光滚动路线',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['spinner']),
    }),
    bumpers: Object.freeze({
      key: 'bumpers',
      label: '弹柱',
      hint: '三根星柱高弹碰撞，借反弹寻找空隙',
      target: 300,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['bumpers']),
    }),
    rocks: Object.freeze({
      key: 'rocks',
      label: '石阵',
      hint: '四块圆角岩石，把容器分成狭窄通道',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['rocks']),
    }),
    gate: Object.freeze({
      key: 'gate',
      label: '闸门',
      hint: '厚挡板横向往复，观察空档再投星',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze(['gate']),
    }),
    mixed: Object.freeze({
      key: 'mixed',
      label: '混合',
      hint: '按难度随机组合机关，每局都有新解法',
      target: 320,
      timeLimitMs: 0,
      dropLimit: 0,
      colorPool: null,
      combo: false,
      mechanics: Object.freeze([]),
    }),
  });

  /**
   * 取得玩法配置，未知模式回落到经典。
   * @param {unknown} key 模式标识。
   * @returns {object} 模式配置。
   */
  function getMode(key) {
    return MODES[key] || MODES.classic;
  }

  /**
   * 生存模式的警戒线随时间下压，越久空间越小。
   * @param {number} elapsedMs 本局已进行的时间，单位毫秒。
   * @returns {number} 警戒线纵坐标。
   */
  function survivalDangerY(elapsedMs) {
    const seconds = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0) / 1000;
    return Math.min(470, 118 + seconds * 1.5);
  }

  /**
   * 连锁模式的合成倍率，连击越多倍率越高，最高 5 倍。
   * @param {number} streak 连续合成次数。
   * @returns {number} 本次合成倍率。
   */
  function comboMultiplier(streak) {
    const safe = Number.isFinite(streak) ? Math.max(0, Math.floor(streak)) : 0;
    return Math.min(5, 1 + Math.floor(safe / 2));
  }

  /**
   * 难度档位对应的物理手感、星体尺寸、木条与警戒线压力。
   * 弹性越低星光越难滚到一起，星体越大、木条越多、警戒线越低压，合成越难。
   */
  const DIFFICULTIES = Object.freeze({
    easy: Object.freeze({
      key: 'easy',
      label: '简单',
      hint: '弹性充足，没有木条，堆叠空间最大',
      restitution: 0.16,
      friction: 0.16,
      mergeBoost: 0,
      starScale: 1,
      bars: null,
      danger: Object.freeze({ startY: 118, endY: 118 }),
    }),
    normal: Object.freeze({
      key: 'normal',
      label: '普通',
      hint: '星光放大一成，警戒线开始下压',
      restitution: 0.11,
      friction: 0.2,
      mergeBoost: 1.1,
      starScale: 1.12,
      bars: Object.freeze({
        count: 1,
        widthRatio: 0.1,
        baseY: 246,
        laneGap: 0,
        segmentMs: 2200,
        wanderY: 0,
      }),
      danger: Object.freeze({ startY: 118, endY: 172 }),
    }),
    hard: Object.freeze({
      key: 'hard',
      label: '困难',
      hint: '星光更大，警戒线压得更低',
      restitution: 0.07,
      friction: 0.26,
      mergeBoost: 1.9,
      starScale: 1.24,
      bars: Object.freeze({
        count: 2,
        widthRatio: 0.12,
        baseY: 248,
        laneGap: 62,
        segmentMs: 1900,
        wanderY: 0,
      }),
      danger: Object.freeze({ startY: 118, endY: 226 }),
    }),
    hell: Object.freeze({
      key: 'hell',
      label: '地狱',
      hint: '星光最大，警戒线压到最底',
      restitution: 0.03,
      friction: 0.32,
      mergeBoost: 2.6,
      starScale: 1.36,
      bars: Object.freeze({
        count: 3,
        widthRatio: 0.16,
        baseY: 240,
        laneGap: 58,
        segmentMs: 1600,
        wanderY: 26,
      }),
      danger: Object.freeze({ startY: 118, endY: 286 }),
    }),
  });

  /** 木条碰撞体与视觉共用的厚度。 */
  const BAR_HEIGHT = 10;

  /**
   * 取得难度配置，未知档位回落到简单。
   * @param {unknown} key 难度标识。
   * @returns {object} 难度配置。
   */
  function getDifficulty(key) {
    return DIFFICULTIES[key] || DIFFICULTIES.easy;
  }

  /**
   * 稳定可复现的伪随机数，用于木条的乱走目标点。
   * @param {number} a 主种子，通常为木条序号。
   * @param {number} b 次种子，通常为时间分段序号。
   * @returns {number} 0 到 1 之间的数值。
   */
  function hashUnit(a, b) {
    let hash = Math.imul(a | 0, 374761393) ^ Math.imul(b | 0, 668265263);
    hash = Math.imul(hash ^ (hash >>> 13), 1274126177);
    return ((hash ^ (hash >>> 16)) >>> 0) / 4294967296;
  }

  /**
   * 计算某一时刻所有木条的位置；简单难度或设置中关闭时没有木条。
   * 每段时间随机挑选一个目标点并平滑过去，因此轨迹不循环。
   * @param {unknown} difficultyKey 难度标识。
   * @param {number} elapsedMs 本局已进行的时间，单位毫秒。
   * @param {number} width 游戏区逻辑宽度。
   * @param {boolean} [enabled=true] 设置中是否开启木条。
   * @returns {Array<{x: number, y: number, half: number, height: number}>} 木条姿态列表。
   */
  function sampleBars(difficultyKey, elapsedMs, width, enabled = true) {
    const config = getDifficulty(difficultyKey).bars;
    if (!config || !enabled) return [];
    const half = (width * config.widthRatio) / 2;
    const travel = Math.max(0, width / 2 - half - 6);
    const progress = Math.max(0, elapsedMs) / config.segmentMs;
    const segment = Math.floor(progress);
    const localT = Math.min(0.999, progress - segment);
    const eased = localT * localT * (3 - 2 * localT);
    const poses = [];
    for (let index = 0; index < config.count; index += 1) {
      const lane = index - (config.count - 1) / 2;
      const fromX = (hashUnit(index * 5 + 1, segment - 1) * 2 - 1) * travel;
      const toX = (hashUnit(index * 5 + 1, segment) * 2 - 1) * travel;
      const fromY = config.wanderY
        ? (hashUnit(index * 5 + 3, segment - 1) * 2 - 1) * config.wanderY
        : 0;
      const toY = config.wanderY
        ? (hashUnit(index * 5 + 3, segment) * 2 - 1) * config.wanderY
        : 0;
      poses.push({
        x: width / 2 + fromX + (toX - fromX) * eased,
        y: config.baseY + lane * config.laneGap + fromY + (toY - fromY) * eased,
        half,
        height: BAR_HEIGHT,
      });
    }
    return poses;
  }

  /**
   * 计算警戒线纵坐标，随进度从起始位置压向本档下限。
   * @param {unknown} difficultyKey 难度标识。
   * @param {number} progress 本局进度，0 到 1。
   * @returns {number} 警戒线纵坐标。
   */
  function dangerLineY(difficultyKey, progress) {
    const config = getDifficulty(difficultyKey).danger;
    const ratio = Math.min(1, Math.max(0, Number.isFinite(progress) ? progress : 0));
    return config.startY + (config.endY - config.startY) * ratio;
  }

  /**
   * 计算合成瞬间新星星的上抛速度，等级越高越收敛，简单难度完全不上抛。
   * @param {number} level 合成结果星光的零起始等级。
   * @param {unknown} difficultyKey 难度标识。
   * @returns {number} 向上的初速度大小，0 表示不弹。
   */
  function mergeImpulse(level, difficultyKey) {
    const boost = getDifficulty(difficultyKey).mergeBoost;
    if (boost <= 0) return 0;
    const scale = Math.max(0.34, 1 - level * 0.32);
    return Number((boost * scale).toFixed(2));
  }

  /**
   * 将本地存储中的设置归一化为受支持的配置。
   * @param {unknown} value 待校验的设置数据。
   * @returns {{showTrajectory: boolean, followLastDrop: boolean, difficulty: string}} 安全设置。
   */
  function normalizeSettings(value) {
    return {
      showTrajectory: typeof value?.showTrajectory === 'boolean'
        ? value.showTrajectory
        : DEFAULT_SETTINGS.showTrajectory,
      followLastDrop: typeof value?.followLastDrop === 'boolean'
        ? value.followLastDrop
        : DEFAULT_SETTINGS.followLastDrop,
      planks: typeof value?.planks === 'boolean'
        ? value.planks
        : DEFAULT_SETTINGS.planks,
      mode: MODES[value?.mode] ? value.mode : DEFAULT_SETTINGS.mode,
      difficulty: DIFFICULTIES[value?.difficulty] ? value.difficulty : DEFAULT_SETTINGS.difficulty,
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
   * 随机生成可投下的星光，只会是一级星光；可按模式限定颜色。
   * @param {() => number} random 返回 [0, 1) 数值的随机源。
   * @param {string[]|null} [colorPool] 允许掉落的颜色，留空表示五色都可。
   * @returns {object} 一级星光类型。
   */
  function randomDropStar(random = Math.random, colorPool = null) {
    const pool = Array.isArray(colorPool) && colorPool.length > 0
      ? STAR_COLORS.filter((color) => colorPool.includes(color.colorId))
      : STAR_COLORS;
    const colors = pool.length > 0 ? pool : STAR_COLORS;
    const color = colors[Math.floor(random() * colors.length)];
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

  /**
   * 战绩记录所属的模式键，闯关记录按关卡区分。
   * @param {object} record 单局战绩。
   * @returns {string} 模式键，形如 classic 或 campaign:3。
   */
  function historyRecordKey(record) {
    if (!record || typeof record !== 'object') return MODES.classic.key;
    const level = Number(record.level);
    if (Number.isInteger(level) && level >= 1 && level <= 8) return `campaign:${level}`;
    return getMode(record.mode).key;
  }

  /**
   * 战绩记录的可读标签。
   * @param {object} record 单局战绩。
   * @returns {string} 形如 经典 或 第 3 关。
   */
  function historyRecordLabel(record) {
    const key = historyRecordKey(record);
    if (key.startsWith('campaign:')) return `第 ${key.split(':')[1]} 关`;
    return getMode(key).label;
  }

  /**
   * 归一化模式战绩表，丢弃损坏条目并修正越界数值。
   * @param {unknown} raw 本地保存的模式战绩表。
   * @returns {Object<string, {best: number, plays: number, lastAt: number, bestDifficulty: string}>} 安全的战绩表。
   */
  function normalizeModeRecords(raw) {
    const source = raw && typeof raw === 'object' ? raw : {};
    const records = {};
    for (const [key, value] of Object.entries(source)) {
      if (!value || typeof value !== 'object') continue;
      const isCampaign = /^campaign:[1-8]$/.test(key);
      const isKnownMode = Object.prototype.hasOwnProperty.call(MODES, key);
      if (!isCampaign && !isKnownMode) continue;
      const best = Number.isFinite(value.best) ? Math.max(0, Math.floor(value.best)) : 0;
      const plays = Number.isFinite(value.plays) ? Math.max(1, Math.floor(value.plays)) : 1;
      const lastAt = Number.isFinite(value.lastAt) ? Math.max(0, Math.floor(value.lastAt)) : 0;
      records[key] = {
        best,
        plays,
        lastAt,
        bestDifficulty: getDifficulty(value.bestDifficulty).key,
      };
    }
    return records;
  }

  /**
   * 把一局战绩并入模式战绩表，返回新的战绩表。
   * @param {unknown} raw 现有模式战绩表。
   * @param {{score: number, difficulty?: string, at?: number, mode?: string, level?: number}} record 单局战绩。
   * @returns {Object<string, {best: number, plays: number, lastAt: number, bestDifficulty: string}>} 更新后的战绩表。
   */
  function mergeModeRecord(raw, record) {
    const records = normalizeModeRecords(raw);
    if (!record || typeof record !== 'object' || !Number.isFinite(record.score)) return records;
    const key = historyRecordKey(record);
    const previous = records[key] || {
      best: 0, plays: 0, lastAt: 0, bestDifficulty: getDifficulty(null).key,
    };
    const score = Math.max(0, Math.floor(record.score));
    const at = Number.isFinite(record.at) ? Math.max(0, Math.floor(record.at)) : previous.lastAt;
    const difficulty = getDifficulty(record.difficulty).key;
    const improved = score > previous.best;
    records[key] = {
      best: improved ? score : previous.best,
      plays: previous.plays + 1,
      lastAt: Math.max(previous.lastAt, at),
      bestDifficulty: improved || previous.plays === 0 ? difficulty : previous.bestDifficulty,
    };
    return records;
  }

  /**
   * 把模式战绩表整理成展示用数组，按最佳分和最近时间排序。
   * @param {unknown} raw 模式战绩表。
   * @returns {Array<{key: string, label: string, best: number, plays: number, lastAt: number, bestDifficulty: string}>} 展示数据。
   */
  function summarizeModeRecords(raw) {
    const records = normalizeModeRecords(raw);
    return Object.entries(records)
      .map(([key, value]) => ({
        key,
        label: key.startsWith('campaign:') ? `第 ${key.split(':')[1]} 关` : getMode(key).label,
        ...value,
      }))
      .sort((a, b) => (b.best - a.best) || (b.lastAt - a.lastAt) || a.key.localeCompare(b.key));
  }

  return {
    STAR_TYPES,
    STAR_COLORS,
    MAX_LEVEL,
    FINALE_BONUS,
    SCORE_TARGET,
    DEFAULT_SETTINGS,
    MODES,
    getMode,
    survivalDangerY,
    comboMultiplier,
    DIFFICULTIES,
    getDifficulty,
    mergeImpulse,
    sampleBars,
    dangerLineY,
    BAR_HEIGHT,
    getStarType,
    scoreForMerge,
    randomDropStar,
    clampAim,
    normalizeSettings,
    resolveSpawnAim,
    createMergePlan,
    historyRecordKey,
    historyRecordLabel,
    normalizeModeRecords,
    mergeModeRecord,
    summarizeModeRecords,
    DangerTracker,
  };
});
