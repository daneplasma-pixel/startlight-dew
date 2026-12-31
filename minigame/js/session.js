'use strict';

const {
  PALETTE,
  roundedRect,
  drawGlint,
  drawStar,
} = require('./drawing.js');

const W = 420;
const H = 680;
const SPAWN_Y = 70;
const STEP = 1000 / 60;
const REFILL_DELAY = 340;
const FLOOR_BASE = H - 46;
const FLOOR_LIFT = 52;
const BAR_PUSH_DAMPING = 0.35;

/** 圆弧底板在指定横坐标的高度。 */
function floorY(x) {
  const t = (x - W / 2) / (W / 2);
  return FLOOR_BASE - FLOOR_LIFT * t * t;
}

/** 管理单局 Matter 物理、合成规则、机关与结算状态。 */
class GameSession {
  /**
   * @param {object} options 对局依赖。
   * @param {object} options.Matter Matter.js 命名空间。
   * @param {object} options.Core 合成与模式规则。
   * @param {object} options.Mechanics 机关与闯关规则。
   * @param {Function} options.MechanicsController 机关控制器类。
   * @param {(result: object) => void} [options.onFinish] 失败结算回调。
   * @param {(result: object) => void} [options.onClear] 达标回调。
   */
  constructor({ Matter, Core, Mechanics, MechanicsController, onFinish = () => {}, onClear = () => {} }) {
    this.Matter = Matter;
    this.Core = Core;
    this.Mechanics = Mechanics;
    this.onFinish = onFinish;
    this.onClear = onClear;
    const { Engine, Bodies, Composite, Events } = Matter;
    this.engine = Engine.create({ enableSleeping: false });
    this.engine.gravity.y = 1.05;
    this.engine.positionIterations = 10;
    this.engine.velocityIterations = 8;
    this.world = this.engine.world;
    const wallOptions = { isStatic: true, restitution: 0.02, friction: 0.9, label: 'wall' };
    const bowl = [];
    for (let x = -12; x <= W + 12; x += 13) {
      bowl.push(Bodies.circle(x, floorY(x) + 11, 15, {
        isStatic: true,
        restitution: 0.02,
        friction: 0.5,
        label: 'wall',
      }));
    }
    Composite.add(this.world, [
      ...bowl,
      Bodies.rectangle(W / 2, H + 220, W + 240, 80, wallOptions),
      Bodies.rectangle(-40, H / 2, 80, H * 3, wallOptions),
      Bodies.rectangle(W + 40, H / 2, 80, H * 3, wallOptions),
    ]);

    this.mechanics = new MechanicsController({
      Matter,
      world: this.world,
      onRemoveStar: (body, reason) => this.removeSpecialStar(body, reason),
    });
    this.danger = new Core.DangerTracker();
    this.dangerState = { active: false, remainingMs: this.danger.durationMs, gameOver: false };
    this.phase = 'idle';
    this.settings = Core.normalizeSettings(null);
    this.runMode = Core.getMode('classic');
    this.campaignLevel = null;
    this.activeMechanics = [];
    this.mergeQueue = [];
    this.barBodies = [];
    this.sparks = [];
    this.rings = [];
    this.floaters = [];
    this.starsCache = [];
    this.aimX = W / 2;
    this.blastAim = { x: W / 2, y: H / 2 };
    this.dropReady = false;
    this.currentType = null;
    this.nextType = null;
    this.score = 0;
    this.gameTime = 0;
    this.accumulator = 0;
    this.runRecorded = false;
    this.discovered = new Set();

    Events.on(this.engine, 'collisionStart', (event) => {
      for (const pair of event.pairs) {
        this.mechanics.queueCollision(pair);
        if (pair.bodyA.label === 'fruit' && pair.bodyB.label === 'fruit') {
          this.mergeQueue.push([pair.bodyA, pair.bodyB]);
        }
      }
    });
  }

  /**
   * 按自由模式或闯关配置开始新对局。
   * @param {object} options 开局配置。
   * @param {string} [options.mode=classic] 自由模式键。
   * @param {string} [options.difficulty=easy] 难度键。
   * @param {number|null} [options.campaignLevel=null] 闯关关卡号。
   * @param {boolean} [options.showTrajectory=false] 是否显示轨迹。
   * @param {boolean} [options.planks=false] 是否开启木条。
   */
  start({ mode = 'classic', difficulty = 'easy', campaignLevel = null, showTrajectory = false, planks = false } = {}) {
    const { Composite } = this.Matter;
    for (const body of this.stars()) Composite.remove(this.world, body);
    this.mergeQueue = [];
    this.sparks = [];
    this.rings = [];
    this.floaters = [];
    this.settings = this.Core.normalizeSettings({
      ...this.Core.DEFAULT_SETTINGS,
      mode,
      difficulty,
      showTrajectory,
      planks,
    });
    this.campaignLevel = campaignLevel;
    if (campaignLevel !== null) {
      const level = this.Mechanics.getCampaignLevel(campaignLevel);
      this.runMode = {
        key: 'campaign',
        label: `第 ${level.number} 关`,
        target: level.target,
        mechanics: level.mechanics,
        timeLimitMs: 0,
        dropLimit: 0,
        colorPool: null,
        combo: false,
      };
    } else {
      this.runMode = this.Core.getMode(mode);
    }
    this.activeMechanics = [...(this.runMode.mechanics || [])];
    this.target = this.runMode.target;
    if (this.runMode.key === 'mixed') {
      const mixed = this.Mechanics.mixedConfig(difficulty);
      this.activeMechanics = mixed.mechanics;
      this.target = mixed.target;
    }
    this.score = 0;
    this.gameTime = 0;
    this.accumulator = 0;
    this.dropSlot = 1;
    this.timeLeftMs = this.runMode.timeLimitMs;
    this.dropsLeft = this.runMode.dropLimit;
    this.finishAt = 0;
    this.overReason = 'overflow';
    this.comboStreak = 0;
    this.lastMergeAt = -Infinity;
    this.nextAutoDropAt = this.runMode.autoDropMs || 0;
    this.questColorId = this.Core.STAR_COLORS[
      Math.floor(Math.random() * this.Core.STAR_COLORS.length)
    ].colorId;
    this.currentType = this.Core.randomDropStar(Math.random, this.runMode.colorPool);
    this.nextType = this.Core.randomDropStar(Math.random, this.runMode.colorPool);
    this.aimX = W / 2;
    this.blastAim = { x: W / 2, y: H / 2 };
    this.dropReady = true;
    this.nextSpawnAt = 0;
    this.runRecorded = false;
    this.discovered.clear();
    this.phase = 'playing';
    this.danger.reset();
    this.dangerState = { active: false, remainingMs: this.danger.durationMs, gameOver: false };
    this.mechanics.reset(this.activeMechanics);
    this.createBars();
  }

  /** 使用当前配置重新开始。 */
  restart() {
    this.start({
      mode: this.runMode.key === 'campaign' ? 'classic' : this.runMode.key,
      difficulty: this.settings.difficulty,
      campaignLevel: this.campaignLevel,
      showTrajectory: this.settings.showTrajectory,
      planks: this.settings.planks,
    });
  }

  /**
   * 返回当前实际难度。
   * @returns {string} 难度键。
   */
  difficulty() {
    return this.campaignLevel === null
      ? this.settings.difficulty
      : this.Mechanics.getCampaignLevel(this.campaignLevel).difficulty;
  }

  /**
   * 当前全部星光刚体。
   * @returns {object[]} 星光数组。
   */
  stars() {
    return this.Matter.Composite.allBodies(this.world).filter((body) => body.label === 'fruit');
  }

  /**
   * 星光按难度和模式放大后的半径。
   * @param {object} type 星光类型。
   * @returns {number} 绘制与碰撞半径。
   */
  radiusOf(type) {
    const scale = this.Core.getDifficulty(this.difficulty()).starScale * (this.runMode.starScaleMul || 1);
    return Math.round(type.radius * scale);
  }

  /** 当前投放槽是否为炸弹。 */
  currentIsBomb() {
    return this.activeMechanics.includes('bomber') && this.Mechanics.isBombSlot(this.dropSlot);
  }

  /** 下一颗预览是否应显示炸弹。 */
  nextIsBomb() {
    const slot = this.dropReady ? this.dropSlot + 1 : this.dropSlot;
    return this.activeMechanics.includes('bomber') && this.Mechanics.isBombSlot(slot);
  }

  /** 当前待投物的半径。 */
  currentRadius() {
    return this.currentIsBomb() ? 18 : this.currentType ? this.radiusOf(this.currentType) : 22;
  }

  /** 当前难度和玩法下是否启用木条。 */
  planksActive() {
    if (this.campaignLevel !== null) return false;
    return this.settings.planks || Boolean(this.runMode.forcesPlanks);
  }

  /** 建立本局移动木条。 */
  createBars() {
    this.removeBars();
    const poses = this.Core.sampleBars(this.difficulty(), 0, W, this.planksActive());
    this.barBodies = poses.map((pose) => {
      const body = this.Matter.Bodies.rectangle(pose.x, pose.y, pose.half * 2, pose.height, {
        isStatic: true,
        label: 'bar',
        friction: 0.05,
        frictionStatic: 0.1,
        restitution: 0.02,
        chamfer: { radius: pose.height / 2 - 1 },
      });
      this.Matter.Composite.add(this.world, body);
      return { body, lastX: pose.x, lastY: pose.y };
    });
  }

  /** 移除本局移动木条。 */
  removeBars() {
    for (const entry of this.barBodies) this.Matter.Composite.remove(this.world, entry.body);
    this.barBodies = [];
  }

  /** 按阻尼速度更新木条，避免把堆叠星光弹飞。 */
  updateBars() {
    const poses = this.Core.sampleBars(this.difficulty(), this.gameTime, W, this.planksActive());
    if (poses.length !== this.barBodies.length) return;
    this.barBodies.forEach((entry, index) => {
      const pose = poses[index];
      this.Matter.Body.setPosition(entry.body, { x: pose.x, y: pose.y });
      this.Matter.Body.setVelocity(entry.body, {
        x: (pose.x - entry.lastX) * BAR_PUSH_DAMPING,
        y: (pose.y - entry.lastY) * BAR_PUSH_DAMPING,
      });
      entry.lastX = pose.x;
      entry.lastY = pose.y;
    });
  }

  /**
   * 创建一个带游戏元数据的星光刚体。
   * @param {number} x 横坐标。
   * @param {number} y 纵坐标。
   * @param {object} type 星光类型。
   * @param {number} [verticalVelocity=0] 初始纵向速度。
   * @returns {object} 新刚体。
   */
  createStar(x, y, type, verticalVelocity = 0) {
    const tuning = this.Core.getDifficulty(this.difficulty());
    const body = this.Matter.Bodies.circle(x, y, this.radiusOf(type), {
      restitution: tuning.restitution,
      friction: tuning.friction,
      frictionStatic: 0.5,
      frictionAir: 0.012,
      density: 0.0018,
      slop: 0.02,
      label: 'fruit',
    });
    body.level = type.level;
    body.colorId = type.colorId;
    body.starType = type;
    body.mergeLock = false;
    body.bornAt = this.gameTime;
    body.popAt = this.gameTime;
    this.Matter.Body.setVelocity(body, { x: 0, y: verticalVelocity });
    this.Matter.Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.03);
    this.Matter.Composite.add(this.world, body);
    return body;
  }

  /**
   * 拖动待投星光的横坐标。
   * @param {number} x 游戏区逻辑横坐标。
   */
  aim(x) {
    if (this.currentType !== null && this.phase === 'playing') {
      this.aimX = this.Core.clampAim(x, this.currentRadius(), W);
    }
  }

  /** 更新点爆瞄准坐标。 */
  aimBlast(point) {
    this.blastAim = {
      x: Math.max(0, Math.min(W, point.x)),
      y: Math.max(0, Math.min(H, point.y)),
    };
  }

  /**
   * 投下当前星光或炸弹。
   * @returns {boolean} 是否成功投掷。
   */
  drop() {
    if (this.phase !== 'playing' || !this.dropReady || this.currentType === null || this.mechanics.blastArmed) {
      return false;
    }
    if (this.runMode.dropLimit > 0 && this.dropsLeft <= 0) return false;
    if (this.currentIsBomb()) {
      const bomb = this.mechanics.createBomb(this.aimX, SPAWN_Y);
      this.Matter.Body.setVelocity(bomb, { x: 0, y: 0.6 });
    } else {
      this.createStar(this.aimX, SPAWN_Y, this.currentType, 0.6);
      this.discovered.add(this.currentType.id);
    }
    this.currentType = null;
    this.dropReady = false;
    this.dropSlot += 1;
    this.nextSpawnAt = this.gameTime + REFILL_DELAY;
    if (this.runMode.dropLimit > 0) {
      this.dropsLeft = Math.max(0, this.dropsLeft - 1);
      // 最后一颗需要落定，避免截断最终合成得分。
      if (this.dropsLeft === 0) this.finishAt = this.gameTime + 1600;
    }
    if (this.runMode.autoDropMs > 0) this.nextAutoDropAt = this.gameTime + this.runMode.autoDropMs;
    return true;
  }

  /** 补充下一颗待投星光。 */
  refill() {
    this.currentType = this.nextType;
    this.nextType = this.Core.randomDropStar(Math.random, this.runMode.colorPool);
    this.dropReady = true;
  }

  /**
   * 切换点爆瞄准。
   * @returns {boolean} 切换后的瞄准状态。
   */
  toggleBlast() {
    if (this.phase !== 'playing') return false;
    const armed = this.mechanics.toggleBlast();
    if (armed) this.blastAim = { x: this.aimX, y: 360 };
    return armed;
  }

  /**
   * 在当前瞄准点执行点爆。
   * @returns {boolean} 是否消耗次数。
   */
  detonate() {
    return this.mechanics.detonateAt(this.blastAim, this.stars());
  }

  /** 处理排队的同色同级合成事务。 */
  processMerges() {
    if (this.mergeQueue.length === 0) return;
    const pending = this.mergeQueue;
    this.mergeQueue = [];
    for (const [bodyA, bodyB] of pending) {
      const plan = this.Core.createMergePlan(bodyA, bodyB);
      if (!plan) continue;
      bodyA.mergeLock = true;
      bodyB.mergeLock = true;
      this.Matter.Composite.remove(this.world, bodyA);
      this.Matter.Composite.remove(this.world, bodyB);

      if (this.runMode.combo) {
        this.comboStreak = this.gameTime - this.lastMergeAt <= 3500 ? this.comboStreak + 1 : 1;
        this.lastMergeAt = this.gameTime;
      }
      const multiplier = this.runMode.combo ? this.Core.comboMultiplier(this.comboStreak) : 1;
      const gained = plan.score * multiplier;
      const resultType = this.Core.getStarType(plan.colorId, plan.level);
      if (!plan.finale) {
        const mergedRadius = this.radiusOf(resultType);
        const x = Math.max(mergedRadius + 2, Math.min(W - mergedRadius - 2, plan.x));
        const impulse = this.Core.mergeImpulse(plan.level, this.difficulty());
        const merged = this.createStar(x, plan.y - 4, resultType, -impulse);
        this.Matter.Body.setAngularVelocity(merged, (Math.random() - 0.5) * 0.08);
        this.discovered.add(resultType.id);
      }
      this.score += gained;
      this.addBurst(plan.x, plan.y, resultType, plan.finale, gained);
      this.checkTarget();
      if (this.runMode.quest && plan.level === 2 && plan.colorId === this.questColorId) {
        this.finish('quest');
      }
      if (this.phase !== 'playing') break;
    }
  }

  /** 达标时暂停自由对局或结算闯关。 */
  checkTarget() {
    if (this.target <= 0 || this.score < this.target || this.phase !== 'playing') return;
    this.phase = 'cleared';
    const result = this.result('target', true);
    if (this.campaignLevel !== null && !this.runRecorded) {
      this.runRecorded = true;
      this.onFinish({ ...result, completed: true });
    }
    this.onClear(result);
  }

  /** 自由模式达标后继续，并抬升下一档目标。 */
  continueAfterClear() {
    if (this.phase !== 'cleared' || this.campaignLevel !== null) return;
    this.target += this.runMode.target || this.Core.SCORE_TARGET;
    this.phase = 'playing';
  }

  /** 暂停对局并取消点爆拖动状态。 */
  pause() {
    if (this.phase !== 'playing') return;
    this.mechanics.cancelBlast();
    this.phase = 'paused';
  }

  /** 继续已暂停对局。 */
  resume() {
    if (this.phase === 'paused') this.phase = 'playing';
  }

  /**
   * 生成当前对局战绩快照。
   * @param {string} [reason=overflow] 结束原因。
   * @param {boolean} [cleared=false] 是否达标。
   * @returns {object} 可序列化结果。
   */
  result(reason = 'overflow', cleared = false) {
    const record = {
      score: this.score,
      difficulty: this.difficulty(),
      mode: this.runMode.key,
      at: Date.now(),
    };
    if (this.campaignLevel !== null) record.level = this.campaignLevel;
    return {
      record,
      reason,
      cleared,
      score: this.score,
      target: this.target,
      level: this.campaignLevel,
      mode: this.runMode.key,
      gameTime: this.gameTime,
    };
  }

  /**
   * 结束当前对局，并只记录一次成绩。
   * @param {string} [reason=overflow] 结束原因。
   */
  finish(reason = 'overflow') {
    if (this.phase === 'gameover' || this.phase === 'cleared') return;
    this.overReason = reason;
    this.phase = 'gameover';
    if (!this.runRecorded) {
      this.runRecorded = true;
      this.onFinish({ ...this.result(reason), completed: false });
    }
  }

  /** 特殊机关移除星光并产生少量视觉反馈。 */
  removeSpecialStar(body, reason) {
    if (this.Matter.Composite.get(this.world, body.id, 'body') !== body) return;
    body.mergeLock = true;
    this.Matter.Composite.remove(this.world, body);
    this.addBurst(body.position.x, body.position.y, body.starType, false, 0, reason);
  }

  /** 添加合成或消除粒子。 */
  addBurst(x, y, type, finale, gained, reason = '') {
    const palette = finale
      ? ['#FFE9A8', '#FFF6D8', '#F6CE79', '#8FE3D5', '#FFFFFF']
      : [type.color, type.light, '#FFFFFF', type.deep];
    const count = finale ? 28 : reason ? 8 : 16;
    for (let index = 0; index < count; index += 1) {
      const angle = Math.PI * 2 * index / count + Math.random() * 0.25;
      const speed = (finale ? 110 : 60) + Math.random() * 100;
      this.sparks.push({
        x, y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 35,
        age: 0,
        life: 480 + Math.random() * 260,
        size: 2 + Math.random() * 2.4,
        color: palette[index % palette.length],
        spin: Math.random() * Math.PI,
      });
    }
    if (this.sparks.length > 240) this.sparks = this.sparks.slice(-240);
    this.rings.push({
      x, y, age: 0, life: finale ? 520 : 380,
      max: finale ? 96 : type.radius,
      color: finale ? '#FFD98A' : type.light,
    });
    if (gained > 0) {
      this.floaters.push({ x, y: y - 8, age: 0, life: 900, text: `+${gained}`, finale });
    }
  }

  /** 更新粒子寿命与位置。 */
  updateEffects(delta) {
    for (const spark of this.sparks) {
      spark.age += delta;
      spark.x += spark.vx * delta / 1000;
      spark.y += spark.vy * delta / 1000;
      spark.vy += 150 * delta / 1000;
      spark.spin += delta * 0.006;
    }
    this.sparks = this.sparks.filter((spark) => spark.age < spark.life);
    for (const ring of this.rings) ring.age += delta;
    this.rings = this.rings.filter((ring) => ring.age < ring.life);
    for (const floater of this.floaters) {
      floater.age += delta;
      floater.y -= 30 * delta / 1000;
    }
    this.floaters = this.floaters.filter((floater) => floater.age < floater.life);
  }

  /** 当前警戒线纵坐标。 */
  dangerY() {
    if (this.runMode.key === 'survival') return this.Core.survivalDangerY(this.gameTime);
    return this.Core.dangerLineY(this.difficulty(), this.score / Math.max(1, this.target));
  }

  /**
   * 推进固定步长物理、模式限制和越线检测。
   * @param {number} delta 帧间隔毫秒。
   */
  update(delta) {
    if (this.phase !== 'playing') return;
    const safeDelta = Math.max(0, Math.min(50, Number.isFinite(delta) ? delta : 0));
    this.gameTime += safeDelta;
    this.accumulator += safeDelta;
    if (this.runMode.timeLimitMs > 0) {
      this.timeLeftMs = Math.max(0, this.timeLeftMs - safeDelta);
      if (this.timeLeftMs === 0) this.finish('timeup');
    }
    if (this.finishAt > 0 && this.gameTime >= this.finishAt) this.finish('drops');
    if (this.runMode.combo && this.comboStreak > 0 && this.gameTime - this.lastMergeAt > 3500) {
      this.comboStreak = 0;
    }
    if (this.runMode.autoDropMs > 0 && this.dropReady && this.gameTime >= this.nextAutoDropAt) this.drop();
    while (this.accumulator >= STEP && this.phase === 'playing') {
      this.updateBars();
      const activeStars = this.stars();
      this.mechanics.beforeStep(this.gameTime, activeStars);
      this.Matter.Engine.update(this.engine, STEP);
      this.processMerges();
      this.mechanics.afterStep(this.gameTime, this.stars());
      this.accumulator -= STEP;
    }
    if (!this.dropReady && this.gameTime >= this.nextSpawnAt
      && (this.runMode.dropLimit === 0 || this.dropsLeft > 0)) this.refill();
    this.updateEffects(safeDelta);
    this.dangerState = this.danger.update(this.stars(), this.gameTime, this.dangerY());
    if (this.dangerState.gameOver) this.finish('overflow');
  }

  /** 绘制游戏区奶油色背景、圆弧底板和警戒线。 */
  drawBackground(context, now) {
    const sky = context.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#FFFEF9');
    sky.addColorStop(0.5, '#FFF9EC');
    sky.addColorStop(1, '#FCEFD6');
    context.fillStyle = sky;
    context.fillRect(0, 0, W, H);
    const glow = context.createRadialGradient(W / 2, H * 0.3, 20, W / 2, H * 0.3, H * 0.62);
    glow.addColorStop(0, 'rgba(255,240,202,.7)');
    glow.addColorStop(1, 'rgba(255,240,202,0)');
    context.fillStyle = glow;
    context.fillRect(0, 0, W, H);
    for (let index = 0; index < 36; index += 1) {
      const x = 14 + (index * 97) % (W - 28);
      const y = 20 + (index * 151) % (H - 90);
      context.globalAlpha = 0.14 + (Math.sin(now * 0.0016 + index) + 1) * 0.08;
      context.fillStyle = '#E8C88C';
      context.beginPath();
      context.arc(x, y, 0.8 + index % 3 * 0.5, 0, Math.PI * 2);
      context.fill();
    }
    context.globalAlpha = 1;

    const lineY = this.dangerY();
    context.save();
    context.setLineDash([6, 6]);
    context.strokeStyle = this.dangerState.active ? '#DF795B' : '#D8AF70';
    context.lineWidth = 1.6;
    context.beginPath();
    context.moveTo(0, lineY);
    context.lineTo(W, lineY);
    context.stroke();
    context.setLineDash([]);
    context.fillStyle = this.dangerState.active ? '#D9704F' : '#B88C53';
    context.font = '10px sans-serif';
    context.textAlign = 'right';
    context.textBaseline = 'bottom';
    context.fillText('星光警戒线', W - 12, lineY - 7);
    context.restore();

    context.beginPath();
    context.moveTo(0, H);
    for (let x = 0; x <= W; x += 6) context.lineTo(x, floorY(x) - 3);
    context.lineTo(W, H);
    context.closePath();
    const floor = context.createLinearGradient(0, H - 130, 0, H);
    floor.addColorStop(0, '#FDF4DE');
    floor.addColorStop(1, '#F7E5C0');
    context.fillStyle = floor;
    context.fill();
    context.strokeStyle = '#E7C896';
    context.lineWidth = 2;
    context.beginPath();
    for (let x = 0; x <= W; x += 6) {
      if (x === 0) context.moveTo(x, floorY(x) - 3);
      else context.lineTo(x, floorY(x) - 3);
    }
    context.stroke();
  }

  /** 绘制移动木条。 */
  drawBars(context) {
    const poses = this.Core.sampleBars(this.difficulty(), this.gameTime, W, this.planksActive());
    for (const pose of poses) {
      const width = pose.half * 2;
      const gradient = context.createLinearGradient(0, pose.y - pose.height / 2, 0, pose.y + pose.height / 2);
      gradient.addColorStop(0, '#FFFFFF');
      gradient.addColorStop(1, '#EEE1C7');
      context.fillStyle = gradient;
      roundedRect(context, pose.x - width / 2, pose.y - pose.height / 2, width, pose.height, pose.height / 2);
      context.fill();
      context.strokeStyle = '#DECAA6';
      context.lineWidth = 1;
      context.stroke();
    }
  }

  /** 绘制待投星光与轨迹预览。 */
  drawHeld(context, now) {
    if (!this.dropReady || this.currentType === null || this.phase !== 'playing') return;
    const radius = this.currentRadius();
    const y = SPAWN_Y + Math.sin(now * 0.0035) * 2;
    if (this.settings.showTrajectory) {
      context.save();
      context.setLineDash([4, 9]);
      context.strokeStyle = 'rgba(205,164,105,.6)';
      context.lineWidth = 1.4;
      context.beginPath();
      context.moveTo(this.aimX, y + radius + 6);
      context.lineTo(this.aimX, floorY(this.aimX) - 10);
      context.stroke();
      context.restore();
    }
    if (this.currentIsBomb()) {
      this.mechanics.drawBombPreview(context, this.aimX, y, radius, now);
    } else {
      drawStar(context, this.currentType, this.aimX, y, radius);
    }
  }

  /** 绘制世界内星光和合成特效。 */
  drawBodies(context) {
    for (const body of this.stars()) {
      const age = this.gameTime - body.popAt;
      let pop = 1;
      if (age < 110) pop = 0.55 + age / 110 * 0.62;
      else if (age < 240) pop = 1.17 - (age - 110) / 130 * 0.17;
      const speed = Math.hypot(body.velocity.x, body.velocity.y);
      const squash = Math.min(speed * 0.0075, 0.09);
      context.save();
      context.translate(body.position.x + 1, body.position.y + body.circleRadius * 0.92);
      context.scale(1, 0.3);
      context.fillStyle = 'rgba(214,178,122,.16)';
      context.beginPath();
      context.arc(0, 0, body.circleRadius * 0.8, 0, Math.PI * 2);
      context.fill();
      context.restore();
      context.save();
      context.translate(body.position.x, body.position.y);
      context.rotate(body.angle);
      context.scale(pop * (1 + squash), pop * (1 - squash));
      drawStar(context, body.starType, 0, 0, body.circleRadius);
      context.restore();
    }
    for (const ring of this.rings) {
      const progress = ring.age / ring.life;
      context.save();
      context.globalAlpha = (1 - progress) * 0.7;
      context.strokeStyle = ring.color;
      context.lineWidth = 2 * (1 - progress) + 0.6;
      context.beginPath();
      context.arc(ring.x, ring.y, ring.max * (0.4 + progress * 1.15), 0, Math.PI * 2);
      context.stroke();
      context.restore();
    }
    for (const spark of this.sparks) {
      context.save();
      context.globalAlpha = Math.max(0, 1 - spark.age / spark.life);
      context.translate(spark.x, spark.y);
      context.rotate(spark.spin);
      drawGlint(context, 0, 0, spark.size, spark.color);
      context.restore();
    }
    for (const floater of this.floaters) {
      const progress = floater.age / floater.life;
      context.save();
      context.globalAlpha = Math.min(1, (1 - progress) * 2);
      context.fillStyle = floater.finale ? '#D9A03C' : PALETTE.ink;
      context.font = `700 ${floater.finale ? 22 : 17}px sans-serif`;
      context.textAlign = 'center';
      context.fillText(floater.text, floater.x, floater.y);
      context.restore();
    }
  }

  /**
   * 绘制完整 420×680 游戏区，调用方负责缩放和平移。
   * @param {CanvasRenderingContext2D} context 画布上下文。
   * @param {number} now 当前时间戳。
   */
  draw(context, now) {
    this.drawBackground(context, now);
    this.drawBars(context);
    this.mechanics.draw(context, this.gameTime);
    this.drawHeld(context, now);
    this.drawBodies(context);
    this.mechanics.drawOverlay(context, this.blastAim);
    if (this.dangerState.active && this.phase === 'playing') {
      const seconds = Math.max(1, Math.ceil(this.dangerState.remainingMs / 1000));
      context.fillStyle = 'rgba(222,113,80,.92)';
      roundedRect(context, W / 2 - 74, 132, 148, 34, 17);
      context.fill();
      context.fillStyle = '#FFF9EF';
      context.font = '600 14px sans-serif';
      context.textAlign = 'center';
      context.textBaseline = 'middle';
      context.fillText(`星光溢出倒计时 ${seconds}`, W / 2, 150);
    }
  }
}

module.exports = { GameSession, W, H, SPAWN_Y, floorY };
