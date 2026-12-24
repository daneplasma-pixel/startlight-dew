(function attachMechanicsController(root) {
  'use strict';

  if (!root.MechanicsCore && typeof module === 'object' && module.exports) {
    root.MechanicsCore = require('./mechanics-core.js');
  }
  const Core = root.MechanicsCore;
  const PUSH_DAMPING = 0.35;
  const MAX_STAR_SPEED = 12;

  function roundedRectPath(context, x, y, width, height, radius) {
    const r = Math.min(radius, width / 2, height / 2);
    context.beginPath();
    context.moveTo(x + r, y);
    context.lineTo(x + width - r, y);
    context.quadraticCurveTo(x + width, y, x + width, y + r);
    context.lineTo(x + width, y + height - r);
    context.quadraticCurveTo(x + width, y + height, x + width - r, y + height);
    context.lineTo(x + r, y + height);
    context.quadraticCurveTo(x, y + height, x, y + height - r);
    context.lineTo(x, y + r);
    context.quadraticCurveTo(x, y, x + r, y);
    context.closePath();
  }

  function roundedPolygonPath(context, vertices) {
    if (!vertices || vertices.length < 3) return;
    const last = vertices[vertices.length - 1];
    const first = vertices[0];
    context.beginPath();
    context.moveTo((last.x + first.x) / 2, (last.y + first.y) / 2);
    for (let index = 0; index < vertices.length; index += 1) {
      const vertex = vertices[index];
      const next = vertices[(index + 1) % vertices.length];
      context.quadraticCurveTo(vertex.x, vertex.y, (vertex.x + next.x) / 2, (vertex.y + next.y) / 2);
    }
    context.closePath();
  }

  function drawBombShape(context, x, y, radius, elapsedMs) {
    context.save();
    context.translate(x, y);
    const gradient = context.createRadialGradient(-radius * 0.35, -radius * 0.4, 1, 0, 0, radius);
    gradient.addColorStop(0, '#756789');
    gradient.addColorStop(0.45, '#40364F');
    gradient.addColorStop(1, '#211B30');
    context.fillStyle = gradient;
    context.beginPath();
    context.arc(0, 0, radius, 0, Math.PI * 2);
    context.fill();
    context.lineWidth = Math.max(1.5, radius * 0.1);
    context.strokeStyle = '#B9A8CC';
    context.stroke();
    context.fillStyle = '#D8C6E8';
    context.beginPath();
    context.arc(-radius * 0.32, -radius * 0.34, radius * 0.18, 0, Math.PI * 2);
    context.fill();
    context.strokeStyle = '#7B573E';
    context.lineWidth = Math.max(2, radius * 0.16);
    context.lineCap = 'round';
    context.beginPath();
    context.moveTo(radius * 0.25, -radius * 0.82);
    context.quadraticCurveTo(radius * 0.55, -radius * 1.2, radius * 0.82, -radius * 1.05);
    context.stroke();
    const glow = 0.7 + Math.sin(elapsedMs * 0.012) * 0.3;
    context.globalAlpha = glow;
    context.fillStyle = '#FFD36E';
    context.beginPath();
    for (let index = 0; index < 8; index += 1) {
      const angle = index * Math.PI / 4;
      const distance = index % 2 === 0 ? radius * 0.48 : radius * 0.18;
      const px = radius * 0.86 + Math.cos(angle) * distance;
      const py = -radius * 1.1 + Math.sin(angle) * distance;
      if (index === 0) context.moveTo(px, py);
      else context.lineTo(px, py);
    }
    context.closePath();
    context.fill();
    context.restore();
  }

  /** 管理特殊刚体、碰撞事务与机关视觉的完整生命周期。 */
  class MechanicsController {
    /**
     * @param {object} options 控制器依赖。
     * @param {object} options.Matter Matter.js 命名空间。
     * @param {object} options.world 当前物理世界。
     * @param {(body: object, reason: string) => void} options.onRemoveStar 特殊移除星光回调。
     * @param {(event: object) => void} [options.onExplosion] 爆炸视觉与音效回调。
     */
    constructor({ Matter, world, onRemoveStar, onExplosion = () => {} }) {
      this.Matter = Matter;
      this.world = world;
      this.onRemoveStar = onRemoveStar;
      this.onExplosion = onExplosion;
      this.active = new Set();
      this.owned = new Set();
      this.obstacles = [];
      this.mines = new Set();
      this.bombs = new Set();
      this.collisionQueue = [];
      this.effects = [];
      this.stars = [];
      this.spinner = null;
      this.gate = null;
      this.elapsedMs = 0;
      this.blastCharges = 2;
      this.blastArmed = false;
    }

    /**
     * 重置本局机关，仅移除控制器创建的刚体。
     * @param {string[]} mechanics 本局生效机制。
     */
    reset(mechanics = []) {
      for (const body of this.owned) this.removeOwned(body);
      this.owned.clear();
      this.obstacles = [];
      this.mines.clear();
      this.bombs.clear();
      this.collisionQueue = [];
      this.effects = [];
      this.stars = [];
      this.spinner = null;
      this.gate = null;
      this.elapsedMs = 0;
      this.blastCharges = 2;
      this.blastArmed = false;
      this.active = new Set((Array.isArray(mechanics) ? mechanics : [])
        .filter((key) => Core.MECHANICS[key]));

      if (this.has('spinner')) this.createSpinner();
      if (this.has('bumpers')) this.createBumpers();
      if (this.has('rocks')) this.createRocks();
      if (this.has('gate')) this.createGate();
      if (this.has('mines')) this.createMines();
    }

    /**
     * 返回机制是否在本局生效。
     * @param {string} key 机制标识。
     * @returns {boolean} 是否生效。
     */
    has(key) {
      return this.active.has(key);
    }

    /**
     * 在物理步前更新运动机关并对星光施加黑洞引力。
     * @param {number} elapsedMs 本局时间，单位毫秒。
     * @param {object[]} stars 当前星光刚体。
     */
    beforeStep(elapsedMs, stars) {
      this.elapsedMs = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
      this.stars = Array.isArray(stars) ? stars : [];
      if (this.spinner) this.updateSpinner();
      if (this.gate) this.updateGate();
      const gravityActive = this.has('blackhole') || (this.has('pulse') && Core.isPulseActive(this.elapsedMs));
      for (const star of this.stars) {
        if (!star || star.mergeLock) continue;
        if (gravityActive) {
          const force = Core.blackHoleForce(star.position, star.mass);
          this.Matter.Body.applyForce(star, star.position, force);
        }
        if (gravityActive || this.has('bumpers') || this.has('spinner') || this.has('gate')) {
          this.capStarSpeed(star);
        }
      }
    }

    /**
     * 将碰撞事件排队，避免在 Matter 遍历期间修改世界。
     * @param {object} pair Matter 碰撞对。
     */
    queueCollision(pair) {
      if (pair?.bodyA && pair?.bodyB) this.collisionQueue.push([pair.bodyA, pair.bodyB]);
    }

    /**
     * 在物理步后统一执行爆炸、吞噬和速度限制。
     * @param {number} elapsedMs 本局时间，单位毫秒。
     * @param {object[]} stars 当前星光刚体。
     */
    afterStep(elapsedMs, stars) {
      this.elapsedMs = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : this.elapsedMs);
      this.stars = Array.isArray(stars) ? stars : this.stars;
      this.processCollisions();
      const gravityActive = this.has('blackhole') || (this.has('pulse') && Core.isPulseActive(this.elapsedMs));
      if (gravityActive) {
        for (const star of [...this.stars]) {
          if (Core.isCoreCapture(star.position, true)) this.removeStar(star, 'blackhole');
        }
      }
      if (gravityActive || this.has('bumpers') || this.has('spinner') || this.has('gate')) {
        for (const star of this.stars) this.capStarSpeed(star);
      }
      this.effects = this.effects.filter((effect) => this.elapsedMs - effect.startedAt < effect.life);
    }

    /**
     * 创建一个真实炸弹刚体并加入当前世界。
     * @param {number} x 出生横坐标。
     * @param {number} y 出生纵坐标。
     * @returns {object} 炸弹刚体。
     */
    createBomb(x, y) {
      const { Bodies, Composite } = this.Matter;
      const bomb = Bodies.circle(x, y, 18, {
        label: 'bomb',
        restitution: 0.12,
        friction: 0.2,
        frictionStatic: 0.4,
        frictionAir: 0.012,
        density: 0.0018,
        slop: 0.02,
      });
      bomb.exploded = false;
      bomb.bornAt = this.elapsedMs;
      Composite.add(this.world, bomb);
      this.owned.add(bomb);
      this.bombs.add(bomb);
      return bomb;
    }

    /**
     * 设置点爆瞄准状态。
     * @param {boolean} armed 是否进入瞄准。
     * @returns {boolean} 实际瞄准状态。
     */
    setBlastArmed(armed) {
      this.blastArmed = Boolean(armed) && this.has('blast') && this.blastCharges > 0;
      return this.blastArmed;
    }

    /**
     * 切换点爆瞄准状态。
     * @returns {boolean} 切换后的瞄准状态。
     */
    toggleBlast() {
      return this.setBlastArmed(!this.blastArmed);
    }

    /** 取消点爆瞄准，不消耗次数或当前星光。 */
    cancelBlast() {
      this.blastArmed = false;
    }

    /**
     * 在指定位置执行一次主动点爆。
     * @param {{x: number, y: number}} point 爆心逻辑坐标。
     * @param {object[]} [stars] 当前星光刚体。
     * @returns {boolean} 是否成功消耗次数并爆炸。
     */
    detonateAt(point, stars = this.stars) {
      if (!this.has('blast') || !this.blastArmed || this.blastCharges <= 0) return false;
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)
        || point.x < 0 || point.x > 420 || point.y < 0 || point.y > 680) return false;
      this.stars = Array.isArray(stars) ? stars : this.stars;
      this.explode(point, 88, 'blast');
      this.blastCharges -= 1;
      this.blastArmed = false;
      return true;
    }

    /**
     * 返回工具栏和状态区所需的运行时快照。
     * @param {number} [elapsedMs] 本局时间，单位毫秒。
     * @returns {object} 机制状态快照。
     */
    getStatus(elapsedMs = this.elapsedMs) {
      return {
        mechanics: [...this.active],
        blastCharges: this.blastCharges,
        blastArmed: this.blastArmed,
        pulse: this.has('pulse') ? Core.pulseStatus(elapsedMs) : null,
        blackHoleActive: this.has('blackhole') || (this.has('pulse') && Core.isPulseActive(elapsedMs)),
      };
    }

    /**
     * 绘制全部机关与特殊刚体。
     * @param {CanvasRenderingContext2D} context 游戏画布上下文。
     * @param {number} elapsedMs 本局时间，单位毫秒。
     */
    draw(context, elapsedMs) {
      if (!context) return;
      this.elapsedMs = elapsedMs;
      if (this.has('blackhole') || this.has('pulse')) this.drawBlackHole(context);
      for (const body of this.obstacles) this.drawObstacle(context, body);
      for (const mine of this.mines) this.drawMine(context, mine);
      for (const bomb of this.bombs) {
        drawBombShape(context, bomb.position.x, bomb.position.y, bomb.circleRadius, elapsedMs);
      }
    }

    /**
     * 绘制爆炸效果与点爆范围预览。
     * @param {CanvasRenderingContext2D} context 游戏画布上下文。
     * @param {{x: number, y: number}|null} [aimPoint] 当前瞄准点。
     */
    drawOverlay(context, aimPoint = null) {
      if (!context) return;
      for (const effect of this.effects) {
        const progress = Math.min(1, Math.max(0, (this.elapsedMs - effect.startedAt) / effect.life));
        context.save();
        context.globalAlpha = (1 - progress) * 0.72;
        context.strokeStyle = effect.reason === 'blackhole' ? '#A98BE0' : '#FFC66F';
        context.lineWidth = 7 * (1 - progress) + 1;
        context.beginPath();
        context.arc(effect.x, effect.y, effect.radius * (0.25 + progress * 0.9), 0, Math.PI * 2);
        context.stroke();
        context.globalAlpha = (1 - progress) * 0.18;
        context.fillStyle = '#FFE5A9';
        context.beginPath();
        context.arc(effect.x, effect.y, effect.radius * (0.2 + progress * 0.75), 0, Math.PI * 2);
        context.fill();
        context.restore();
      }
      if (!this.blastArmed || !aimPoint) return;
      context.save();
      context.fillStyle = 'rgba(255, 183, 100, 0.13)';
      context.strokeStyle = 'rgba(213, 116, 61, 0.85)';
      context.lineWidth = 2;
      context.setLineDash([8, 7]);
      context.beginPath();
      context.arc(aimPoint.x, aimPoint.y, 88, 0, Math.PI * 2);
      context.fill();
      context.stroke();
      context.setLineDash([]);
      context.beginPath();
      context.moveTo(aimPoint.x - 9, aimPoint.y);
      context.lineTo(aimPoint.x + 9, aimPoint.y);
      context.moveTo(aimPoint.x, aimPoint.y - 9);
      context.lineTo(aimPoint.x, aimPoint.y + 9);
      context.stroke();
      context.restore();
    }

    /**
     * 在预览画布中绘制炸弹。
     * @param {CanvasRenderingContext2D} context 画布上下文。
     * @param {number} x 中心横坐标。
     * @param {number} y 中心纵坐标。
     * @param {number} [radius=18] 炸弹半径。
     * @param {number} [elapsedMs=0] 动画时间。
     */
    drawBombPreview(context, x, y, radius = 18, elapsedMs = 0) {
      drawBombShape(context, x, y, radius, elapsedMs);
    }

    hasBody(body) {
      return Boolean(body && this.Matter.Composite.get(this.world, body.id, 'body') === body);
    }

    removeOwned(body) {
      if (!body) return;
      if (this.hasBody(body)) this.Matter.Composite.remove(this.world, body);
      this.owned.delete(body);
      this.bombs.delete(body);
      this.mines.delete(body);
    }

    removeStar(star, reason) {
      if (!star || star.label !== 'fruit' || star.mergeLock || !this.hasBody(star)) return false;
      star.mergeLock = true;
      this.onRemoveStar(star, reason);
      return true;
    }

    addObstacle(body, type) {
      body.mechanicType = type;
      this.Matter.Composite.add(this.world, body);
      this.owned.add(body);
      this.obstacles.push(body);
      return body;
    }

    createSpinner() {
      const pose = Core.spinnerPose(0);
      this.spinner = this.addObstacle(this.Matter.Bodies.rectangle(
        pose.x, pose.y, pose.half * 2, pose.height,
        {
          isStatic: true,
          label: 'mechanic',
          friction: 0.05,
          frictionStatic: 0.1,
          restitution: 0.04,
          chamfer: { radius: 5 },
        },
      ), 'spinner');
      this.spinner.lastAngle = 0;
    }

    createBumpers() {
      for (const point of Core.MECHANIC_LAYOUT.bumpers) {
        this.addObstacle(this.Matter.Bodies.circle(point.x, point.y, point.radius, {
          isStatic: true,
          label: 'mechanic',
          friction: 0,
          restitution: 1.08,
        }), 'bumper');
      }
    }

    createRocks() {
      Core.MECHANIC_LAYOUT.rocks.forEach((point, index) => {
        this.addObstacle(this.Matter.Bodies.polygon(point.x, point.y, 7, point.radius, {
          isStatic: true,
          label: 'mechanic',
          friction: 0.45,
          restitution: 0.03,
          angle: index * 0.31,
          chamfer: { radius: 6 },
        }), 'rock');
      });
    }

    createGate() {
      const pose = Core.gatePose(0);
      this.gate = this.addObstacle(this.Matter.Bodies.rectangle(
        pose.x, pose.y, pose.half * 2, pose.height,
        {
          isStatic: true,
          label: 'mechanic',
          friction: 0.06,
          frictionStatic: 0.12,
          restitution: 0.03,
          chamfer: { radius: 7 },
        },
      ), 'gate');
    }

    createMines() {
      for (const point of Core.MECHANIC_LAYOUT.mines) {
        const mine = this.Matter.Bodies.circle(point.x, point.y, point.radius, {
          isStatic: true,
          isSensor: true,
          label: 'mine',
        });
        mine.exploded = false;
        this.Matter.Composite.add(this.world, mine);
        this.owned.add(mine);
        this.mines.add(mine);
      }
    }

    updateSpinner() {
      const { Body } = this.Matter;
      const pose = Core.spinnerPose(this.elapsedMs);
      const previous = { ...this.spinner.position };
      Body.setPosition(this.spinner, pose);
      Body.setVelocity(this.spinner, {
        x: (pose.x - previous.x) * PUSH_DAMPING,
        y: (pose.y - previous.y) * PUSH_DAMPING,
      });
      Body.setAngle(this.spinner, pose.angle);
      const delta = Math.atan2(
        Math.sin(pose.angle - this.spinner.lastAngle),
        Math.cos(pose.angle - this.spinner.lastAngle),
      );
      Body.setAngularVelocity(this.spinner, delta * PUSH_DAMPING);
      this.spinner.lastAngle = pose.angle;
    }

    updateGate() {
      const { Body } = this.Matter;
      const pose = Core.gatePose(this.elapsedMs);
      const previous = { ...this.gate.position };
      Body.setPosition(this.gate, pose);
      Body.setVelocity(this.gate, {
        x: (pose.x - previous.x) * PUSH_DAMPING,
        y: (pose.y - previous.y) * PUSH_DAMPING,
      });
    }

    capStarSpeed(star) {
      if (!star || star.mergeLock || !star.velocity) return;
      const velocity = Core.limitVector(star.velocity, MAX_STAR_SPEED);
      if (velocity.x !== star.velocity.x || velocity.y !== star.velocity.y) {
        this.Matter.Body.setVelocity(star, velocity);
      }
    }

    processCollisions() {
      const pending = this.collisionQueue;
      this.collisionQueue = [];
      for (const [bodyA, bodyB] of pending) {
        if (bodyA.label === 'bomb') this.triggerBomb(bodyA, bodyB);
        if (bodyB.label === 'bomb') this.triggerBomb(bodyB, bodyA);
        if (bodyA.label === 'mine') this.triggerMine(bodyA, bodyB);
        if (bodyB.label === 'mine') this.triggerMine(bodyB, bodyA);
      }
    }

    triggerBomb(bomb, other) {
      if (bomb.exploded || !this.hasBody(bomb)) return;
      if (!other || !['fruit', 'wall', 'bar', 'mechanic', 'bomb'].includes(other.label)) return;
      bomb.exploded = true;
      const point = { ...bomb.position };
      this.removeOwned(bomb);
      this.explode(point, 82, 'bomb');
    }

    triggerMine(mine, other) {
      if (mine.exploded || !this.hasBody(mine)) return;
      if (!other || other.label !== 'fruit' || other.mergeLock || !this.hasBody(other)) return;
      mine.exploded = true;
      const point = { ...mine.position };
      this.removeOwned(mine);
      this.explode(point, 74, 'mine');
    }

    explode(point, radius, reason) {
      if (this.effects.length >= 24) this.effects.shift();
      this.effects.push({
        x: point.x,
        y: point.y,
        radius,
        reason,
        startedAt: this.elapsedMs,
        life: 460,
      });
      this.onExplosion({ x: point.x, y: point.y, radius, reason });
      for (const star of [...this.stars]) {
        if (Core.isInBlast(star.position, point, radius)) this.removeStar(star, reason);
      }
    }

    drawBlackHole(context) {
      const config = Core.BLACK_HOLE;
      const active = this.has('blackhole') || Core.isPulseActive(this.elapsedMs);
      const time = this.elapsedMs;
      context.save();
      context.translate(config.x, config.y);
      const aura = context.createRadialGradient(0, 0, 10, 0, 0, 88);
      aura.addColorStop(0, active ? 'rgba(40, 24, 66, 0.94)' : 'rgba(72, 62, 87, 0.68)');
      aura.addColorStop(0.35, active ? 'rgba(106, 72, 148, 0.34)' : 'rgba(107, 96, 119, 0.16)');
      aura.addColorStop(1, 'rgba(105, 77, 143, 0)');
      context.fillStyle = aura;
      context.beginPath();
      context.arc(0, 0, 88, 0, Math.PI * 2);
      context.fill();
      for (let index = 0; index < 4; index += 1) {
        context.save();
        context.rotate(time * (active ? 0.0007 : 0.00015) + index * 1.35);
        context.strokeStyle = active
          ? `rgba(183, 145, 229, ${0.52 - index * 0.08})`
          : `rgba(154, 145, 165, ${0.28 - index * 0.04})`;
        context.lineWidth = 2.5 - index * 0.35;
        context.beginPath();
        context.ellipse(0, 0, 36 + index * 10, 15 + index * 5, 0, 0.2, Math.PI * 1.65);
        context.stroke();
        context.restore();
      }
      const core = context.createRadialGradient(-6, -7, 2, 0, 0, config.coreRadius + 5);
      core.addColorStop(0, '#090711');
      core.addColorStop(0.72, active ? '#1B102D' : '#302B38');
      core.addColorStop(1, active ? '#745095' : '#756E7D');
      context.fillStyle = core;
      context.beginPath();
      context.arc(0, 0, config.coreRadius + 3, 0, Math.PI * 2);
      context.fill();
      context.lineWidth = 2;
      context.strokeStyle = active ? '#C6A4EB' : '#9B939F';
      context.stroke();
      context.fillStyle = 'rgba(255,255,255,0.7)';
      context.beginPath();
      context.arc(-8, -9, 2.2, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }

    drawObstacle(context, body) {
      context.save();
      if (body.mechanicType === 'spinner' || body.mechanicType === 'gate') {
        const spinner = body.mechanicType === 'spinner';
        const layout = spinner ? Core.MECHANIC_LAYOUT.spinner : Core.MECHANIC_LAYOUT.gate;
        context.translate(body.position.x, body.position.y);
        context.rotate(body.angle);
        context.shadowColor = 'rgba(91, 57, 37, 0.2)';
        context.shadowBlur = 8;
        context.shadowOffsetY = 3;
        const gradient = context.createLinearGradient(0, -layout.height / 2, 0, layout.height / 2);
        gradient.addColorStop(0, spinner ? '#E6BC86' : '#C8B2DE');
        gradient.addColorStop(1, spinner ? '#A9734F' : '#8870A6');
        context.fillStyle = gradient;
        roundedRectPath(context, -layout.half, -layout.height / 2, layout.half * 2, layout.height, layout.height / 2);
        context.fill();
        context.shadowColor = 'transparent';
        context.strokeStyle = spinner ? '#8D5D40' : '#725B8D';
        context.lineWidth = 1.5;
        context.stroke();
        context.fillStyle = 'rgba(255,255,255,0.5)';
        roundedRectPath(context, -layout.half + 8, -layout.height / 2 + 2, layout.half * 2 - 16, 2, 1);
        context.fill();
      } else if (body.mechanicType === 'bumper') {
        const { x, y } = body.position;
        const radius = body.circleRadius;
        context.translate(x, y);
        context.shadowColor = 'rgba(95, 164, 178, 0.34)';
        context.shadowBlur = 14;
        const gradient = context.createRadialGradient(-7, -8, 2, 0, 0, radius);
        gradient.addColorStop(0, '#F4FFFF');
        gradient.addColorStop(0.42, '#A5E2DD');
        gradient.addColorStop(1, '#559FA7');
        context.fillStyle = gradient;
        context.beginPath();
        context.arc(0, 0, radius, 0, Math.PI * 2);
        context.fill();
        context.shadowColor = 'transparent';
        context.strokeStyle = '#3F7F8D';
        context.lineWidth = 2;
        context.stroke();
        context.strokeStyle = 'rgba(255,255,255,0.75)';
        context.lineWidth = 2;
        context.beginPath();
        context.arc(0, 0, radius - 6, Math.PI * 1.08, Math.PI * 1.75);
        context.stroke();
      } else if (body.mechanicType === 'rock') {
        context.shadowColor = 'rgba(66, 57, 79, 0.2)';
        context.shadowBlur = 7;
        context.shadowOffsetY = 3;
        const gradient = context.createLinearGradient(body.position.x - 25, body.position.y - 25, body.position.x + 25, body.position.y + 25);
        gradient.addColorStop(0, '#C5BDD1');
        gradient.addColorStop(1, '#857A96');
        context.fillStyle = gradient;
        roundedPolygonPath(context, body.vertices);
        context.fill();
        context.shadowColor = 'transparent';
        context.strokeStyle = '#746880';
        context.lineWidth = 1.5;
        context.stroke();
      }
      context.restore();
    }

    drawMine(context, mine) {
      const { x, y } = mine.position;
      const radius = mine.circleRadius;
      context.save();
      context.translate(x, y);
      context.rotate(this.elapsedMs * 0.00025);
      context.strokeStyle = '#8C6071';
      context.lineWidth = 3;
      context.lineCap = 'round';
      for (let index = 0; index < 8; index += 1) {
        const angle = index * Math.PI / 4;
        context.beginPath();
        context.moveTo(Math.cos(angle) * (radius - 2), Math.sin(angle) * (radius - 2));
        context.lineTo(Math.cos(angle) * (radius + 5), Math.sin(angle) * (radius + 5));
        context.stroke();
      }
      const gradient = context.createRadialGradient(-4, -5, 1, 0, 0, radius);
      gradient.addColorStop(0, '#A18CA9');
      gradient.addColorStop(1, '#49384F');
      context.fillStyle = gradient;
      context.beginPath();
      context.arc(0, 0, radius, 0, Math.PI * 2);
      context.fill();
      context.strokeStyle = '#392B42';
      context.lineWidth = 1.5;
      context.stroke();
      context.rotate(-this.elapsedMs * 0.00025);
      context.fillStyle = '#FFB57D';
      context.shadowColor = '#FF936D';
      context.shadowBlur = 8;
      context.beginPath();
      context.arc(0, 0, 4, 0, Math.PI * 2);
      context.fill();
      context.restore();
    }
  }

  root.MechanicsController = MechanicsController;
  if (typeof module === 'object' && module.exports) module.exports = MechanicsController;
})(typeof globalThis !== 'undefined' ? globalThis : this);
