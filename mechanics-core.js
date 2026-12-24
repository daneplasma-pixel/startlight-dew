(function attachMechanicsCore(root, factory) {
  const core = factory();
  if (typeof module === 'object' && module.exports) module.exports = core;
  if (root) root.MechanicsCore = core;
})(typeof globalThis !== 'undefined' ? globalThis : this, function createMechanicsCore() {
  'use strict';

  const MECHANICS = Object.freeze({
    blackhole: Object.freeze({ key: 'blackhole', label: '黑洞', icon: 'blackhole', hint: '持续吸附并吞噬星光' }),
    pulse: Object.freeze({ key: 'pulse', label: '脉冲', icon: 'pulse', hint: '引力开启三秒、休眠两秒' }),
    blast: Object.freeze({ key: 'blast', label: '点爆', icon: 'blast', hint: '两次主动范围爆炸' }),
    bomber: Object.freeze({ key: 'bomber', label: '投弹', icon: 'bomb', hint: '每第六次投放炸弹' }),
    mines: Object.freeze({ key: 'mines', label: '地雷', icon: 'mine', hint: '三枚一次性触发地雷' }),
    spinner: Object.freeze({ key: 'spinner', label: '旋阵', icon: 'spinner', hint: '缓慢旋转的长挡板' }),
    bumpers: Object.freeze({ key: 'bumpers', label: '弹柱', icon: 'bumper', hint: '三根高弹圆形星柱' }),
    rocks: Object.freeze({ key: 'rocks', label: '石阵', icon: 'rock', hint: '四块固定圆角石块' }),
    gate: Object.freeze({ key: 'gate', label: '闸门', icon: 'gate', hint: '横向往复的厚挡板' }),
  });

  const BLACK_HOLE = Object.freeze({
    x: 210,
    y: 375,
    coreRadius: 24,
    gravityRadius: 180,
    maxForce: 0.0012,
  });

  function freezePoints(points) {
    return Object.freeze(points.map((point) => Object.freeze({ ...point })));
  }

  const MECHANIC_LAYOUT = Object.freeze({
    spinner: Object.freeze({ x: 210, y: 300, half: 64, height: 12 }),
    gate: Object.freeze({ x: 210, y: 520, half: 55, height: 16, amplitude: 125 }),
    bumpers: freezePoints([
      { x: 55, y: 300, radius: 22 },
      { x: 365, y: 300, radius: 22 },
      { x: 210, y: 455, radius: 22 },
    ]),
    rocks: freezePoints([
      { x: 70, y: 420, radius: 26 },
      { x: 350, y: 420, radius: 26 },
      { x: 70, y: 570, radius: 26 },
      { x: 350, y: 570, radius: 26 },
    ]),
    mines: freezePoints([
      { x: 105, y: 205, radius: 14 },
      { x: 315, y: 205, radius: 14 },
      { x: 210, y: 610, radius: 14 },
    ]),
  });

  function freezePools(pools) {
    return Object.freeze(pools.map((pool) => Object.freeze([...pool])));
  }

  const MIXED_POOLS = Object.freeze({
    2: freezePools([
      ['blackhole', 'spinner'],
      ['pulse', 'gate'],
      ['mines', 'bumpers'],
      ['bomber', 'rocks'],
      ['blast', 'spinner'],
      ['bumpers', 'rocks'],
      ['blackhole', 'gate'],
      ['mines', 'rocks'],
    ]),
    3: freezePools([
      ['blackhole', 'spinner', 'rocks'],
      ['pulse', 'gate', 'bumpers'],
      ['mines', 'spinner', 'gate'],
      ['bomber', 'blackhole', 'bumpers'],
      ['blast', 'pulse', 'rocks'],
      ['mines', 'bumpers', 'rocks'],
    ]),
    4: freezePools([
      ['blackhole', 'mines', 'spinner', 'gate'],
      ['pulse', 'bomber', 'bumpers', 'rocks'],
      ['blackhole', 'spinner', 'bumpers', 'rocks'],
      ['pulse', 'mines', 'gate', 'rocks'],
      ['blast', 'blackhole', 'spinner', 'gate'],
      ['mines', 'spinner', 'bumpers', 'gate'],
    ]),
  });

  const CAMPAIGN_STORAGE_KEY = 'starlight-campaign-v1';

  const CAMPAIGN_LEVELS = Object.freeze([
    ['初试机关', 'easy', ['spinner'], 180],
    ['弹力回廊', 'easy', ['bumpers', 'rocks'], 220],
    ['黑暗引力', 'normal', ['blackhole'], 220],
    ['脉冲闸门', 'normal', ['pulse', 'gate'], 240],
    ['雷区旋阵', 'normal', ['mines', 'spinner'], 260],
    ['轰炸引力', 'hard', ['bomber', 'blackhole'], 280],
    ['连环星阵', 'hard', ['blast', 'pulse', 'gate'], 300],
    ['星渊终局', 'hell', ['blackhole', 'mines', 'spinner', 'bumpers', 'gate'], 340],
  ].map(([name, difficulty, mechanics, target], index) => Object.freeze({
    number: index + 1,
    name,
    difficulty,
    mechanics: Object.freeze([...mechanics]),
    target,
  })));

  /**
   * 取得指定闯关配置，未知关卡回退第一关。
   * @param {number} number 关卡号，范围一到八。
   * @returns {object} 冻结的关卡配置。
   */
  function getCampaignLevel(number) {
    return CAMPAIGN_LEVELS.find((level) => level.number === number) || CAMPAIGN_LEVELS[0];
  }

  /**
   * 将本地闯关数据归一化为安全、线性且不回退的进度。
   * @param {unknown} value 待校验的存档数据。
   * @returns {{unlocked: number, completed: number[], bestScores: Object<string, number>}} 安全进度。
   */
  function normalizeCampaignProgress(value) {
    const input = value && typeof value === 'object' ? value : {};
    const rawUnlocked = Number.isFinite(input.unlocked) ? Math.floor(input.unlocked) : 1;
    const unlockedInput = Math.min(8, Math.max(1, rawUnlocked));
    const completed = Array.isArray(input.completed)
      ? [...new Set(input.completed.filter((number) => (
        Number.isInteger(number) && number >= 1 && number <= 8
      )))].sort((a, b) => a - b)
      : [];
    const highestCompleted = completed.length > 0 ? completed[completed.length - 1] : 0;
    const unlocked = Math.min(8, Math.max(unlockedInput, highestCompleted > 0 ? highestCompleted + 1 : 1));
    const bestScores = {};
    const scores = input.bestScores && typeof input.bestScores === 'object' ? input.bestScores : {};
    for (let number = 1; number <= 8; number += 1) {
      const score = scores[number];
      if (Number.isFinite(score)) bestScores[number] = Math.max(0, Math.floor(score));
    }
    return { unlocked, completed, bestScores };
  }

  /**
   * 记录一个已解锁关卡的通关结果并合并历史最佳成绩。
   * @param {unknown} value 当前闯关进度。
   * @param {number} levelNumber 已通关的关卡号。
   * @param {number} score 本次得分。
   * @returns {{unlocked: number, completed: number[], bestScores: Object<string, number>}} 更新后的新进度。
   */
  function completeCampaignLevel(value, levelNumber, score) {
    const progress = normalizeCampaignProgress(value);
    if (!Number.isInteger(levelNumber) || levelNumber < 1 || levelNumber > 8
      || levelNumber > progress.unlocked) return progress;
    const safeScore = Number.isFinite(score) ? Math.max(0, Math.floor(score)) : 0;
    return normalizeCampaignProgress({
      unlocked: Math.max(progress.unlocked, Math.min(8, levelNumber + 1)),
      completed: [...progress.completed, levelNumber],
      bestScores: {
        ...progress.bestScores,
        [levelNumber]: Math.max(progress.bestScores[levelNumber] || 0, safeScore),
      },
    });
  }

  /**
   * 判断脉冲黑洞在指定本局时间是否开启。
   * @param {number} elapsedMs 本局时间，单位毫秒。
   * @returns {boolean} 是否处于开启阶段。
   */
  function isPulseActive(elapsedMs) {
    const time = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
    return time % 5000 < 3000;
  }

  /**
   * 取得脉冲状态与当前阶段剩余时间。
   * @param {number} elapsedMs 本局时间，单位毫秒。
   * @returns {{active: boolean, remainingMs: number}} 脉冲状态。
   */
  function pulseStatus(elapsedMs) {
    const time = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
    const phase = time % 5000;
    const active = phase < 3000;
    return {
      active,
      remainingMs: active ? 3000 - phase : 5000 - phase,
    };
  }

  /**
   * 计算黑洞对单个星光施加的力，力随接近程度增加并按质量缩放。
   * @param {{x: number, y: number}} point 星光中心坐标。
   * @param {number} [mass=1] 星光质量。
   * @returns {{x: number, y: number}} 有大小上限的引力向量。
   */
  function blackHoleForce(point, mass = 1) {
    if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || !Number.isFinite(mass) || mass <= 0) return { x: 0, y: 0 };
    const dx = BLACK_HOLE.x - point.x;
    const dy = BLACK_HOLE.y - point.y;
    const distance = Math.hypot(dx, dy);
    if (distance === 0 || distance >= BLACK_HOLE.gravityRadius) return { x: 0, y: 0 };
    const magnitude = BLACK_HOLE.maxForce * mass * (1 - distance / BLACK_HOLE.gravityRadius);
    return {
      x: (dx / distance) * magnitude,
      y: (dy / distance) * magnitude,
    };
  }

  /**
   * 判断星光中心是否进入已开启黑洞的核心。
   * @param {{x: number, y: number}} point 星光中心坐标。
   * @param {boolean} active 黑洞是否开启。
   * @returns {boolean} 是否应吞噬星光。
   */
  function isCoreCapture(point, active) {
    if (!active || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return false;
    return Math.hypot(point.x - BLACK_HOLE.x, point.y - BLACK_HOLE.y) <= BLACK_HOLE.coreRadius;
  }

  /**
   * 限制二维向量长度，保留原方向。
   * @param {{x: number, y: number}} vector 输入向量。
   * @param {number} maxLength 最大长度。
   * @returns {{x: number, y: number}} 限制后的向量。
   */
  function limitVector(vector, maxLength) {
    if (!vector || !Number.isFinite(vector.x) || !Number.isFinite(vector.y)
      || !Number.isFinite(maxLength) || maxLength < 0) return { x: 0, y: 0 };
    const length = Math.hypot(vector.x, vector.y);
    if (length === 0) return { x: 0, y: 0 };
    if (length <= maxLength) return { x: vector.x, y: vector.y };
    const scale = maxLength / length;
    return { x: vector.x * scale, y: vector.y * scale };
  }

  /**
   * 判断点是否位于爆炸范围内，边界包含在内。
   * @param {{x: number, y: number}} point 待判断坐标。
   * @param {{x: number, y: number}} center 爆心坐标。
   * @param {number} radius 爆炸半径。
   * @returns {boolean} 是否命中爆炸范围。
   */
  function isInBlast(point, center, radius) {
    if (!point || !center || !Number.isFinite(point.x) || !Number.isFinite(point.y)
      || !Number.isFinite(center.x) || !Number.isFinite(center.y)
      || !Number.isFinite(radius) || radius < 0) return false;
    return Math.hypot(point.x - center.x, point.y - center.y) <= radius;
  }

  /**
   * 判断投放槽位是否应生成炸弹。
   * @param {number} slotNumber 从一开始的投放槽号。
   * @returns {boolean} 是否为每第六槽的炸弹。
   */
  function isBombSlot(slotNumber) {
    return Number.isInteger(slotNumber) && slotNumber > 0 && slotNumber % 6 === 0;
  }

  /**
   * 根据机制数量计算混合玩法目标分数。
   * @param {number} count 生效机制数量。
   * @returns {number} 目标分数。
   */
  function getMixedTarget(count) {
    return count === 4 ? 440 : count === 3 ? 380 : 320;
  }

  /**
   * 从人工校验组合池确定性抽取一局混合机制。
   * @param {string} difficulty 当前难度标识。
   * @param {() => number} [random=Math.random] 可注入随机源。
   * @returns {{mechanics: string[], target: number}} 新数组形式的机制与目标。
   */
  function mixedConfig(difficulty, random = Math.random) {
    const count = difficulty === 'hell' ? 4 : difficulty === 'hard' ? 3 : 2;
    const pool = MIXED_POOLS[count];
    const value = Number(random());
    const unit = Number.isFinite(value) ? Math.min(0.999999999, Math.max(0, value)) : 0;
    const mechanics = pool[Math.floor(unit * pool.length)];
    return { mechanics: [...mechanics], target: getMixedTarget(count) };
  }

  /**
   * 计算旋阵在指定时刻的姿态。
   * @param {number} elapsedMs 本局时间，单位毫秒。
   * @returns {{x: number, y: number, half: number, height: number, angle: number}} 旋阵姿态。
   */
  function spinnerPose(elapsedMs) {
    const time = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
    return {
      ...MECHANIC_LAYOUT.spinner,
      angle: (time * 0.00028) % (Math.PI * 2),
    };
  }

  /**
   * 计算闸门在指定时刻的平滑往复姿态。
   * @param {number} elapsedMs 本局时间，单位毫秒。
   * @returns {{x: number, y: number, half: number, height: number}} 闸门姿态。
   */
  function gatePose(elapsedMs) {
    const time = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
    const gate = MECHANIC_LAYOUT.gate;
    return {
      x: gate.x - gate.amplitude * Math.cos(time * 0.0011),
      y: gate.y,
      half: gate.half,
      height: gate.height,
    };
  }

  return {
    MECHANICS,
    BLACK_HOLE,
    MECHANIC_LAYOUT,
    MIXED_POOLS,
    CAMPAIGN_STORAGE_KEY,
    CAMPAIGN_LEVELS,
    getCampaignLevel,
    normalizeCampaignProgress,
    completeCampaignLevel,
    isPulseActive,
    pulseStatus,
    blackHoleForce,
    isCoreCapture,
    limitVector,
    isInBlast,
    isBombSlot,
    getMixedTarget,
    mixedConfig,
    spinnerPose,
    gatePose,
  };
});
