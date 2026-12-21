(function startStarlightMarket() {
  'use strict';

  const { Engine, Bodies, Body, Composite, Events } = window.Matter;
  const Core = window.NightMarketCore;
  const { SCORE_TARGET } = Core;

  const W = 420;
  const H = 680;
  const SPAWN_Y = 70;
  const DANGER_LINE = 118;
  const STEP = 1000 / 60;
  const REFILL_DELAY = 340;
  const FLOOR_BASE = H - 46;
  const FLOOR_LIFT = 52;

  /** 圆弧底板在给定横坐标处的高度，中间最低，星光会自动聚到中央。 */
  function floorY(x) {
    const t = (x - W / 2) / (W / 2);
    return FLOOR_BASE - FLOOR_LIFT * t * t;
  }

  const byId = (id) => document.getElementById(id);
  const canvas = byId('game-canvas');
  const ctx = canvas.getContext('2d');
  const stage = byId('stage');
  const nextCanvas = byId('next-canvas');
  const nextCtx = nextCanvas.getContext('2d');
  const bestElement = byId('best-score');
  const dexElement = byId('dex-count');
  const progressFill = byId('progress-fill');
  const progressTrack = byId('progress-track');
  const scoreProgress = byId('score-progress');
  const scoreTargetElement = byId('score-target');
  const giftFlag = byId('gift-flag');
  const pauseButton = byId('pause-button');
  const settingsButton = byId('settings-button');
  const settingsPanel = byId('settings-panel');
  const settingsClose = byId('settings-close');
  const trajectorySetting = byId('setting-trajectory');
  const followSetting = byId('setting-follow');
  const soundButton = byId('sound-toggle');
  const overlay = byId('game-overlay');
  const overlayAction = byId('overlay-action');
  const overlayScore = byId('overlay-score');
  const dangerBadge = byId('danger-badge');
  const dangerCountdown = byId('danger-countdown');
  const liveStatus = byId('live-status');

  const engine = Engine.create({ enableSleeping: false });
  engine.gravity.y = 1.05;
  engine.positionIterations = 10;
  engine.velocityIterations = 8;
  const world = engine.world;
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
  Composite.add(world, [
    ...bowl,
    Bodies.rectangle(W / 2, H + 220, W + 240, 80, wallOptions),
    Bodies.rectangle(-40, H / 2, 80, H * 3, wallOptions),
    Bodies.rectangle(W + 40, H / 2, 80, H * 3, wallOptions),
  ]);

  const danger = new Core.DangerTracker();
  const dust = Array.from({ length: 46 }, (_, index) => ({
    x: 14 + ((index * 97) % (W - 28)),
    y: 20 + ((index * 151) % (H - 90)),
    size: 0.8 + (index % 3) * 0.5,
    phase: index * 0.9,
  }));

  let phase = 'playing';
  let score = 0;
  let bestScore = readBestScore();
  let target = SCORE_TARGET;
  let currentType = Core.randomDropStar();
  let nextType = Core.randomDropStar();
  const discovered = new Set();
  let aimX = W / 2;
  let dropReady = true;
  let nextSpawnAt = 0;
  let gameTime = 0;
  let lastFrame = 0;
  let accumulator = 0;
  let dragging = false;
  let mergeQueue = [];
  let sparks = [];
  let rings = [];
  let floaters = [];
  let dangerState = { active: false, remainingMs: danger.durationMs, gameOver: false };
  let soundEnabled = true;
  let settings = readSettings();
  let settingsReturnPhase = null;
  let audioContext = null;
  let pixelRatio = 1;
  let viewScale = 1;
  let lastFit = { width: 0, height: 0 };

  function readBestScore() {
    try {
      const value = Number.parseInt(localStorage.getItem('starlight-market-best') || '0', 10);
      return Number.isFinite(value) && value > 0 ? value : 0;
    } catch {
      return 0;
    }
  }

  function saveBestScore() {
    try {
      localStorage.setItem('starlight-market-best', String(bestScore));
    } catch {
      // 存储被禁用时仍保持游戏可玩。
    }
  }

  function readSettings() {
    try {
      return Core.normalizeSettings(JSON.parse(localStorage.getItem('starlight-settings-v1')));
    } catch {
      return { ...Core.DEFAULT_SETTINGS };
    }
  }

  function saveSettings() {
    try {
      localStorage.setItem('starlight-settings-v1', JSON.stringify(settings));
    } catch {
      // 存储被禁用时设置仍在当前页面生效。
    }
  }

  function stars() {
    return Composite.allBodies(world).filter((body) => body.label === 'fruit');
  }

  function createStar(x, y, type, verticalVelocity = 0) {
    const body = Bodies.circle(x, y, type.radius, {
      restitution: 0.16,
      friction: 0.16,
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
    body.bornAt = gameTime;
    body.popAt = gameTime;
    Body.setVelocity(body, { x: 0, y: verticalVelocity });
    Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.03);
    Composite.add(world, body);
    return body;
  }

  Events.on(engine, 'collisionStart', (event) => {
    for (const pair of event.pairs) {
      if (pair.bodyA.label === 'fruit' && pair.bodyB.label === 'fruit') {
        mergeQueue.push([pair.bodyA, pair.bodyB]);
      }
    }
  });

  function processMerges() {
    if (mergeQueue.length === 0) return;
    const pending = mergeQueue;
    mergeQueue = [];

    for (const [bodyA, bodyB] of pending) {
      const plan = Core.createMergePlan(bodyA, bodyB);
      if (!plan) continue;

      bodyA.mergeLock = true;
      bodyB.mergeLock = true;
      Composite.remove(world, bodyA);
      Composite.remove(world, bodyB);

      const resultType = Core.getStarType(plan.colorId, plan.level);
      if (plan.finale) {
        burstEffects(plan.x, plan.y, resultType, true);
        floaters.push({ x: plan.x, y: plan.y - 10, age: 0, life: 1000, text: `+${plan.score}`, finale: true });
        playFinaleSound();
        liveStatus.textContent = `两颗${resultType.name}相碰化作星火，获得${plan.score}点星光。`;
      } else {
        const x = Math.max(resultType.radius + 2, Math.min(W - resultType.radius - 2, plan.x));
        const merged = createStar(x, plan.y - 4, resultType, -3.6);
        Body.setAngularVelocity(merged, (Math.random() - 0.5) * 0.08);
        discovered.add(resultType.id);
        burstEffects(plan.x, plan.y, resultType, false);
        floaters.push({ x: plan.x, y: plan.y - 8, age: 0, life: 820, text: `+${plan.score}`, finale: false });
        playMergeSound(plan.level);
        liveStatus.textContent = `合成${resultType.name}，获得${plan.score}点星光。`;
      }

      score += plan.score;
      if (score > bestScore) {
        bestScore = score;
        saveBestScore();
      }
      updateHud();
      checkTarget();
    }
  }

  function checkTarget() {
    if (score < target || phase !== 'playing') return;
    giftFlag.classList.add('done');
    phase = 'cleared';
    showOverlay('clear');
    liveStatus.textContent = `达成${target}点星光，星光目标奖励已解锁。`;
  }

  function updateHud() {
    bestElement.textContent = bestScore.toLocaleString('zh-CN');
    dexElement.textContent = String(discovered.size);
    scoreProgress.textContent = String(Math.min(score, target));
    scoreTargetElement.textContent = String(target);
    const ratio = Math.min(1, score / target);
    progressFill.style.width = `${ratio * 100}%`;
    progressFill.classList.toggle('filled', ratio > 0.02);
    progressTrack.setAttribute('aria-valuemax', String(target));
    progressTrack.setAttribute('aria-valuenow', String(Math.min(score, target)));
    giftFlag.classList.toggle('done', score >= target);
  }

  function refillCurrent() {
    currentType = nextType;
    nextType = Core.randomDropStar();
    aimX = Core.resolveSpawnAim(settings.followLastDrop, aimX, currentType.radius, W);
    dropReady = true;
    drawNextPreview();
  }

  function dropCurrent() {
    if (phase !== 'playing' || !dropReady || currentType === null) return;
    ensureAudio();
    createStar(aimX, SPAWN_Y, currentType, 0.6);
    discovered.add(currentType.id);
    playDropSound(currentType.level);
    currentType = null;
    dropReady = false;
    nextSpawnAt = gameTime + REFILL_DELAY;
    updateHud();
  }

  function restartGame() {
    for (const body of stars()) Composite.remove(world, body);
    mergeQueue = [];
    sparks = [];
    rings = [];
    floaters = [];
    score = 0;
    target = SCORE_TARGET;
    currentType = Core.randomDropStar();
    nextType = Core.randomDropStar();
    discovered.clear();
    aimX = W / 2;
    dropReady = true;
    nextSpawnAt = 0;
    gameTime = 0;
    accumulator = 0;
    danger.reset();
    dangerState = { active: false, remainingMs: danger.durationMs, gameOver: false };
    phase = 'playing';
    overlay.hidden = true;
    dangerBadge.hidden = true;
    giftFlag.classList.remove('done');
    updatePauseButton();
    updateHud();
    drawNextPreview();
    liveStatus.textContent = '新的一局开始。';
  }

  function togglePause() {
    if (phase === 'gameover' || phase === 'cleared') return;
    if (phase === 'playing') {
      phase = 'paused';
      showOverlay('paused');
    } else if (phase === 'paused') {
      phase = 'playing';
      overlay.hidden = true;
      lastFrame = performance.now();
    }
    updatePauseButton();
  }

  function updatePauseButton() {
    const paused = phase === 'paused';
    pauseButton.title = paused ? '继续游戏' : '暂停游戏';
    pauseButton.setAttribute('aria-label', paused ? '继续游戏' : '暂停游戏');
    pauseButton.innerHTML = paused
      ? '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M7 4.5 19 12 7 19.5Z" fill="currentColor"/></svg>'
      : '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M8.5 5v14M15.5 5v14" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round"/></svg>';
  }

  function syncSettingsControls() {
    trajectorySetting.checked = settings.showTrajectory;
    followSetting.checked = settings.followLastDrop;
  }

  function changeSetting(key, value) {
    settings = Core.normalizeSettings({ ...settings, [key]: value });
    saveSettings();
    if (dropReady && currentType !== null) {
      aimX = Core.resolveSpawnAim(settings.followLastDrop, aimX, currentType.radius, W);
    }
  }

  function openSettings() {
    if (!settingsPanel.hidden) return;
    settingsReturnPhase = phase;
    if (phase === 'playing') togglePause();
    syncSettingsControls();
    settingsPanel.hidden = false;
    settingsButton.setAttribute('aria-expanded', 'true');
    settingsClose.focus({ preventScroll: true });
  }

  function closeSettings() {
    if (settingsPanel.hidden) return;
    settingsPanel.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    const returnPhase = settingsReturnPhase;
    settingsReturnPhase = null;
    if (returnPhase === 'playing' && phase === 'paused') togglePause();
    settingsButton.focus({ preventScroll: true });
  }

  function showOverlay(type) {
    const paused = type === 'paused';
    const cleared = type === 'clear';
    byId('overlay-kicker').textContent = paused ? '小憩片刻' : cleared ? '星光膨胀' : '星光满溢';
    byId('overlay-title').textContent = paused
      ? '摊位先歇一会儿'
      : cleared
        ? `攒够 ${target} 星光`
        : '摊位装不下啦';
    byId('overlay-description').textContent = paused
      ? '星光和物理都暂停了，随时回来接着收集。'
      : cleared
        ? '奖励已到手，接着把夜市点得更亮吧。'
        : '把同色星光合在一起，就能腾出新的位置。';
    overlayAction.textContent = paused ? '继续收集' : cleared ? '继续收集' : '再来一次';
    overlayScore.hidden = paused;
    byId('final-score').textContent = score.toLocaleString('zh-CN');
    overlay.hidden = false;
  }

  function finishGame() {
    if (phase === 'gameover') return;
    phase = 'gameover';
    saveBestScore();
    showOverlay('gameover');
    updatePauseButton();
    liveStatus.textContent = `本局结束，共收集${score}点星光。`;
  }

  function updateDanger() {
    dangerState = danger.update(stars(), gameTime, DANGER_LINE);
    dangerBadge.hidden = !dangerState.active || phase !== 'playing';
    if (dangerState.active) {
      dangerCountdown.textContent = String(Math.max(1, Math.ceil(dangerState.remainingMs / 1000)));
    }
    if (dangerState.gameOver) finishGame();
  }

  function ensureAudio() {
    if (!soundEnabled) return;
    if (!audioContext) {
      const AudioContextClass = window.AudioContext || window.webkitAudioContext;
      if (AudioContextClass) audioContext = new AudioContextClass();
    }
    if (audioContext?.state === 'suspended') audioContext.resume().catch(() => {});
  }

  function playTone(frequency, duration, volume, type = 'triangle', endFrequency = frequency) {
    if (!soundEnabled || !audioContext || audioContext.state !== 'running') return;
    const now = audioContext.currentTime;
    const oscillator = audioContext.createOscillator();
    const gain = audioContext.createGain();
    oscillator.type = type;
    oscillator.frequency.setValueAtTime(frequency, now);
    oscillator.frequency.exponentialRampToValueAtTime(Math.max(40, endFrequency), now + duration);
    gain.gain.setValueAtTime(0.0001, now);
    gain.gain.exponentialRampToValueAtTime(volume, now + 0.015);
    gain.gain.exponentialRampToValueAtTime(0.0001, now + duration);
    oscillator.connect(gain);
    gain.connect(audioContext.destination);
    oscillator.start(now);
    oscillator.stop(now + duration + 0.02);
  }

  function playDropSound(level) {
    playTone(420 + level * 60, 0.08, 0.018, 'sine', 320 + level * 40);
  }

  function playMergeSound(level) {
    const base = 523.25 * (2 ** (level / 12));
    playTone(base, 0.16, 0.04, 'triangle', base * 1.4);
    window.setTimeout(() => playTone(base * 1.5, 0.12, 0.022, 'sine'), 50);
  }

  function playFinaleSound() {
    [523.25, 659.25, 783.99, 1046.5].forEach((frequency, index) => {
      window.setTimeout(() => playTone(frequency, 0.22, 0.035, 'sine'), index * 70);
    });
  }

  function burstEffects(x, y, type, finale) {
    const data = type;
    const palette = finale
      ? ['#FFE9A8', '#FFF6D8', '#F6CE79', '#8FE3D5', '#FFFFFF']
      : [data.color, data.light, '#FFFFFF', data.deep];
    const count = finale ? 34 : 20;
    const ringRadius = finale ? 96 : data.radius;

    for (let index = 0; index < count; index += 1) {
      const angle = (Math.PI * 2 * index) / count + Math.random() * 0.3;
      const speed = (finale ? 120 : 70) + Math.random() * (finale ? 190 : 110);
      sparks.push({
        x,
        y,
        vx: Math.cos(angle) * speed,
        vy: Math.sin(angle) * speed - 40,
        age: 0,
        life: 520 + Math.random() * 320,
        size: (finale ? 3 : 2) + Math.random() * 2.6,
        color: palette[index % palette.length],
        spin: Math.random() * Math.PI,
      });
    }
    rings.push({ x, y, age: 0, life: finale ? 520 : 380, max: ringRadius, color: finale ? '#FFD98A' : data.light });
  }

  function updateEffects(delta) {
    for (const spark of sparks) {
      spark.age += delta;
      spark.x += spark.vx * delta / 1000;
      spark.y += spark.vy * delta / 1000;
      spark.vy += 150 * delta / 1000;
      spark.spin += delta * 0.006;
    }
    sparks = sparks.filter((spark) => spark.age < spark.life);

    for (const ring of rings) ring.age += delta;
    rings = rings.filter((ring) => ring.age < ring.life);

    for (const floater of floaters) {
      floater.age += delta;
      floater.y -= 30 * delta / 1000;
    }
    floaters = floaters.filter((floater) => floater.age < floater.life);
  }

  function fitCanvas() {
    const box = stage.getBoundingClientRect();
    viewScale = Math.max(0.4, Math.min(box.width / W, box.height / H));
    const width = Math.round(W * viewScale);
    const height = Math.round(H * viewScale);
    if (width === lastFit.width && height === lastFit.height) return;
    lastFit = { width, height };
    canvas.style.width = `${width}px`;
    canvas.style.height = `${height}px`;
  }

  function resizeCanvas() {
    pixelRatio = Math.min(window.devicePixelRatio || 1, 2);
    canvas.width = W * pixelRatio;
    canvas.height = H * pixelRatio;
    nextCanvas.width = 64;
    nextCanvas.height = 64;
    fitCanvas();
    drawNextPreview();
  }

  function drawBackground(now) {
    const sky = ctx.createLinearGradient(0, 0, 0, H);
    sky.addColorStop(0, '#FFFEF9');
    sky.addColorStop(0.46, '#FFF9EC');
    sky.addColorStop(1, '#FCEFD6');
    ctx.fillStyle = sky;
    ctx.fillRect(0, 0, W, H);

    const glow = ctx.createRadialGradient(W / 2, H * 0.32, 20, W / 2, H * 0.32, H * 0.62);
    glow.addColorStop(0, 'rgba(255, 240, 202, .75)');
    glow.addColorStop(1, 'rgba(255, 240, 202, 0)');
    ctx.fillStyle = glow;
    ctx.fillRect(0, 0, W, H);

    for (const dot of dust) {
      ctx.globalAlpha = 0.16 + (Math.sin(now * 0.0016 + dot.phase) + 1) * 0.1;
      ctx.fillStyle = '#E8C88C';
      ctx.beginPath();
      ctx.arc(dot.x, dot.y, dot.size, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = dangerState.active ? 'rgba(226, 121, 90, .9)' : 'rgba(226, 186, 120, .95)';
    ctx.beginPath();
    ctx.moveTo(0, DANGER_LINE);
    ctx.lineTo(W, DANGER_LINE);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = dangerState.active ? '#D9704F' : '#C79B5C';
    ctx.font = '600 10px "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('星光警戒线', W - 14, DANGER_LINE - 9);

    ctx.beginPath();
    ctx.moveTo(0, H);
    for (let x = 0; x <= W; x += 6) ctx.lineTo(x, floorY(x) - 3);
    ctx.lineTo(W, H);
    ctx.closePath();
    const floor = ctx.createLinearGradient(0, H - 130, 0, H);
    floor.addColorStop(0, '#FDF4DE');
    floor.addColorStop(1, '#F7E5C0');
    ctx.fillStyle = floor;
    ctx.fill();

    ctx.save();
    ctx.beginPath();
    for (let x = 0; x <= W; x += 6) {
      if (x === 0) ctx.moveTo(x, floorY(x) - 3);
      else ctx.lineTo(x, floorY(x) - 3);
    }
    ctx.strokeStyle = 'rgba(231, 200, 150, .75)';
    ctx.lineWidth = 2;
    ctx.stroke();
    ctx.strokeStyle = 'rgba(255, 255, 255, .8)';
    ctx.lineWidth = 1;
    ctx.stroke();
    ctx.restore();

    const edge = ctx.createLinearGradient(0, 0, W, 0);
    edge.addColorStop(0, 'rgba(226, 196, 146, .18)');
    edge.addColorStop(0.08, 'rgba(226, 196, 146, 0)');
    edge.addColorStop(0.92, 'rgba(226, 196, 146, 0)');
    edge.addColorStop(1, 'rgba(226, 196, 146, .18)');
    ctx.fillStyle = edge;
    ctx.fillRect(0, 0, W, H);
  }

  function drawNextPreview() {
    const size = 64;
    const center = size / 2;
    nextCtx.setTransform(1, 0, 0, 1, 0, 0);
    nextCtx.clearRect(0, 0, size, size);
    nextCtx.save();
    nextCtx.translate(center, center);
    drawStarBubble(nextCtx, nextType, 25, true);
    nextCtx.restore();
  }

  function drawHeldStar(now) {
    if (!dropReady || currentType === null || phase !== 'playing') return;
    const radius = currentType.radius;
    const y = SPAWN_Y + Math.sin(now * 0.0035) * 2;

    if (settings.showTrajectory) {
      ctx.save();
      ctx.setLineDash([4, 9]);
      ctx.lineWidth = 1.2;
      ctx.strokeStyle = 'rgba(226, 199, 152, .55)';
      ctx.beginPath();
      ctx.moveTo(aimX, y + radius + 6);
      ctx.lineTo(aimX, floorY(aimX) - 10);
      ctx.stroke();
      ctx.restore();

      ctx.save();
      ctx.fillStyle = 'rgba(240, 205, 145, .28)';
      ctx.beginPath();
      ctx.ellipse(aimX, floorY(aimX) - 4, radius * 0.85, 5, 0, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();
    }

    ctx.save();
    ctx.translate(aimX, y);
    drawStarBubble(ctx, currentType, radius);
    ctx.restore();
  }

  function drawBodies(now) {
    for (const body of stars()) {
      const age = now - body.popAt;
      let pop = 1;
      if (age < 110) pop = 0.55 + (age / 110) * 0.62;
      else if (age < 240) pop = 1.17 - ((age - 110) / 130) * 0.17;
      const speed = Math.hypot(body.velocity.x, body.velocity.y);
      const squash = Math.min(speed * 0.0075, 0.09);

      ctx.save();
      ctx.translate(body.position.x + 1, body.position.y + body.circleRadius * 0.92);
      ctx.scale(1, 0.3);
      ctx.fillStyle = 'rgba(214, 178, 122, .16)';
      ctx.beginPath();
      ctx.arc(0, 0, body.circleRadius * 0.8, 0, Math.PI * 2);
      ctx.fill();
      ctx.restore();

      ctx.save();
      ctx.translate(body.position.x, body.position.y);
      ctx.rotate(body.angle);
      ctx.scale(pop * (1 + squash), pop * (1 - squash));
      drawStarBubble(ctx, body.starType, body.circleRadius);
      ctx.restore();
    }
  }

  function drawEffects() {
    for (const ring of rings) {
      const progress = ring.age / ring.life;
      ctx.save();
      ctx.globalAlpha = (1 - progress) * 0.7;
      ctx.strokeStyle = ring.color;
      ctx.lineWidth = 2 * (1 - progress) + 0.6;
      ctx.beginPath();
      ctx.arc(ring.x, ring.y, ring.max * (0.4 + progress * 1.15), 0, Math.PI * 2);
      ctx.stroke();
      ctx.restore();
    }

    for (const spark of sparks) {
      ctx.save();
      ctx.globalAlpha = Math.max(0, 1 - spark.age / spark.life);
      ctx.translate(spark.x, spark.y);
      ctx.rotate(spark.spin);
      drawGlint(ctx, 0, 0, spark.size, spark.color);
      ctx.restore();
    }

    for (const floater of floaters) {
      const progress = floater.age / floater.life;
      ctx.save();
      ctx.globalAlpha = Math.min(1, (1 - progress) * 2);
      ctx.translate(floater.x, floater.y);
      const scale = 0.85 + Math.min(progress * 4, 1) * 0.2;
      ctx.scale(scale, scale);
      ctx.font = `800 ${floater.finale ? 22 : 17}px "PingFang SC", sans-serif`;
      ctx.textAlign = 'center';
      ctx.lineWidth = 4;
      ctx.strokeStyle = 'rgba(255, 253, 243, .95)';
      ctx.strokeText(floater.text, 0, 0);
      ctx.fillStyle = floater.finale ? '#D9A03C' : '#7A5433';
      ctx.fillText(floater.text, 0, 0);
      ctx.restore();
    }
  }

  function roundedStarPath(context, outer, inner, rotation) {
    const points = [];
    for (let index = 0; index < 10; index += 1) {
      const angle = rotation + index * Math.PI / 5;
      const radius = index % 2 === 0 ? outer : inner;
      points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
    }
    context.beginPath();
    for (let index = 0; index < points.length; index += 1) {
      const previous = points[(index - 1 + points.length) % points.length];
      const current = points[index];
      const next = points[(index + 1) % points.length];
      const corner = index % 2 === 0 ? outer * 0.3 : outer * 0.18;
      const previousDistance = Math.hypot(previous.x - current.x, previous.y - current.y);
      const nextDistance = Math.hypot(next.x - current.x, next.y - current.y);
      const entryTrim = Math.min(corner, previousDistance * 0.45) / previousDistance;
      const exitTrim = Math.min(corner, nextDistance * 0.45) / nextDistance;
      const entryX = current.x + (previous.x - current.x) * entryTrim;
      const entryY = current.y + (previous.y - current.y) * entryTrim;
      const exitX = current.x + (next.x - current.x) * exitTrim;
      const exitY = current.y + (next.y - current.y) * exitTrim;
      if (index === 0) context.moveTo(entryX, entryY);
      else context.lineTo(entryX, entryY);
      context.quadraticCurveTo(current.x, current.y, exitX, exitY);
    }
    context.closePath();
  }

  function drawGlint(context, x, y, size, color) {
    context.fillStyle = color;
    context.beginPath();
    context.moveTo(x, y - size);
    context.quadraticCurveTo(x + size * 0.18, y - size * 0.18, x + size, y);
    context.quadraticCurveTo(x + size * 0.18, y + size * 0.18, x, y + size);
    context.quadraticCurveTo(x - size * 0.18, y + size * 0.18, x - size, y);
    context.quadraticCurveTo(x - size * 0.18, y - size * 0.18, x, y - size);
    context.fill();
  }

  function drawStarBubble(context, type, radius, preview = false) {
    const data = type;
    const r = radius;

    const shell = context.createRadialGradient(-r * 0.28, -r * 0.34, r * 0.02, 0, 0, r);
    shell.addColorStop(0, 'rgba(255, 255, 255, .34)');
    shell.addColorStop(0.5, 'rgba(255, 255, 255, .1)');
    shell.addColorStop(0.84, 'rgba(226, 222, 215, .06)');
    shell.addColorStop(1, 'rgba(255, 255, 255, .2)');
    context.fillStyle = shell;
    context.beginPath();
    context.arc(0, 0, r, 0, Math.PI * 2);
    context.fill();

    const outer = r * 0.72;
    const inner = outer * 0.53;
    const body = context.createRadialGradient(-outer * 0.24, -outer * 0.3, outer * 0.04, 0, 0, outer * 1.18);
    body.addColorStop(0, data.light);
    body.addColorStop(0.34, data.color);
    body.addColorStop(0.76, data.color);
    body.addColorStop(1, data.deep);
    context.fillStyle = body;
    roundedStarPath(context, outer, inner, -Math.PI / 2);
    context.fill();

    context.save();
    roundedStarPath(context, outer, inner, -Math.PI / 2);
    context.clip();
    const puff = context.createRadialGradient(-outer * 0.22, -outer * 0.3, 0, -outer * 0.22, -outer * 0.3, outer * 0.9);
    puff.addColorStop(0, 'rgba(255, 255, 255, .82)');
    puff.addColorStop(0.3, 'rgba(255, 255, 255, .42)');
    puff.addColorStop(0.68, 'rgba(255, 255, 255, .1)');
    puff.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = puff;
    context.fillRect(-outer, -outer, outer * 2, outer * 2);
    const lowerGlow = context.createRadialGradient(outer * 0.15, outer * 0.38, 0, outer * 0.15, outer * 0.38, outer * 0.72);
    lowerGlow.addColorStop(0, 'rgba(255, 255, 255, .22)');
    lowerGlow.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = lowerGlow;
    context.fillRect(-outer, -outer, outer * 2, outer * 2);
    context.restore();

    roundedStarPath(context, outer, inner, -Math.PI / 2);
    context.strokeStyle = 'rgba(255, 255, 255, .58)';
    context.lineWidth = r * 0.032;
    context.stroke();

    if (type.level === 1) {
      context.save();
      context.globalAlpha = 0.42;
      context.fillStyle = '#FFFFFF';
      roundedStarPath(context, outer * 0.4, outer * 0.4 * 0.52, -Math.PI / 2);
      context.fill();
      context.globalAlpha = 0.72;
      context.strokeStyle = '#FFFFFF';
      context.lineWidth = r * 0.026;
      context.stroke();
      context.restore();
    }

    const glassLight = context.createRadialGradient(-r * 0.42, -r * 0.44, 0, -r * 0.42, -r * 0.44, r * 0.46);
    glassLight.addColorStop(0, 'rgba(255, 255, 255, .9)');
    glassLight.addColorStop(0.32, 'rgba(255, 255, 255, .38)');
    glassLight.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = glassLight;
    context.beginPath();
    context.arc(0, 0, r, 0, Math.PI * 2);
    context.fill();

    const rim = context.createLinearGradient(-r, -r, r, r);
    rim.addColorStop(0, 'rgba(255, 255, 255, .98)');
    rim.addColorStop(0.32, 'rgba(255, 255, 255, .52)');
    rim.addColorStop(0.62, 'rgba(197, 190, 181, .12)');
    rim.addColorStop(1, 'rgba(255, 255, 255, .64)');
    context.strokeStyle = rim;
    context.lineWidth = Math.max(1, r * 0.045);
    context.beginPath();
    context.arc(0, 0, r * 0.975, 0, Math.PI * 2);
    context.stroke();

    if (type.level === 2) {
      context.save();
      context.globalCompositeOperation = 'destination-out';
      roundedStarPath(context, outer * 0.4, outer * 0.4 * 0.52, -Math.PI / 2);
      context.fill();
      context.restore();
    }

    if (!preview) {
      drawGlint(context, r * 0.5, -r * 0.34, r * 0.12, 'rgba(255, 255, 255, .9)');
    }
  }

  function render(now) {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawBackground(now);
    drawHeldStar(now);
    drawBodies(now);
    drawEffects();
  }

  function frame(timestamp) {
    if (!lastFrame) lastFrame = timestamp;
    const delta = Math.min(timestamp - lastFrame, 50);
    lastFrame = timestamp;

    if (phase === 'playing') {
      gameTime += delta;
      accumulator += delta;
      while (accumulator >= STEP) {
        Engine.update(engine, STEP);
        processMerges();
        accumulator -= STEP;
      }
      if (!dropReady && gameTime >= nextSpawnAt) refillCurrent();
      updateEffects(delta);
      updateDanger();
    }

    render(timestamp);
    requestAnimationFrame(frame);
  }

  function pointerX(event) {
    const rect = canvas.getBoundingClientRect();
    return (event.clientX - rect.left) * W / rect.width;
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (phase !== 'playing') return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    ensureAudio();
    dragging = true;
    canvas.setPointerCapture(event.pointerId);
    if (currentType !== null) aimX = Core.clampAim(pointerX(event), currentType.radius, W);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (phase !== 'playing' || currentType === null) return;
    if (event.pointerType === 'touch' && !dragging) return;
    event.preventDefault();
    aimX = Core.clampAim(pointerX(event), currentType.radius, W);
  });

  canvas.addEventListener('pointerup', (event) => {
    if (!dragging) return;
    event.preventDefault();
    dragging = false;
    if (currentType !== null) aimX = Core.clampAim(pointerX(event), currentType.radius, W);
    dropCurrent();
  });

  canvas.addEventListener('pointercancel', () => { dragging = false; });

  canvas.addEventListener('keydown', (event) => {
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      event.preventDefault();
      if (currentType !== null && phase === 'playing') {
        const direction = event.code === 'ArrowLeft' ? -1 : 1;
        aimX = Core.clampAim(aimX + direction * 16, currentType.radius, W);
      }
    } else if (event.code === 'Space' || event.code === 'ArrowDown') {
      event.preventDefault();
      dropCurrent();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (!settingsPanel.hidden) {
      if (event.code === 'Escape') {
        event.preventDefault();
        closeSettings();
      }
      return;
    }
    if (event.code === 'KeyP' && !event.repeat) togglePause();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase === 'playing') togglePause();
  });

  pauseButton.addEventListener('click', togglePause);
  settingsButton.addEventListener('click', openSettings);
  settingsClose.addEventListener('click', closeSettings);
  settingsPanel.addEventListener('click', (event) => {
    if (event.target === settingsPanel) closeSettings();
  });
  trajectorySetting.addEventListener('change', () => {
    changeSetting('showTrajectory', trajectorySetting.checked);
  });
  followSetting.addEventListener('change', () => {
    changeSetting('followLastDrop', followSetting.checked);
  });
  byId('restart-button').addEventListener('click', restartGame);
  overlayAction.addEventListener('click', () => {
    if (phase === 'paused') {
      togglePause();
    } else if (phase === 'cleared') {
      target += SCORE_TARGET;
      phase = 'playing';
      overlay.hidden = true;
      lastFrame = performance.now();
      updateHud();
      updatePauseButton();
    } else {
      restartGame();
    }
  });
  soundButton.addEventListener('click', () => {
    soundEnabled = !soundEnabled;
    soundButton.setAttribute('aria-pressed', String(soundEnabled));
    soundButton.title = soundEnabled ? '关闭音效' : '开启音效';
    if (soundEnabled) {
      ensureAudio();
      playTone(660, 0.1, 0.02, 'sine', 880);
    }
  });

  window.addEventListener('resize', resizeCanvas);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(fitCanvas).observe(stage);
  }
  window.addEventListener('beforeunload', saveBestScore);

  syncSettingsControls();
  resizeCanvas();
  updateHud();
  requestAnimationFrame(frame);
})();
