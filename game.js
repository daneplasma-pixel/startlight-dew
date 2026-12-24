(function startStarlightMarket() {
  'use strict';

  const missingModule = !window.Matter || !window.NightMarketCore || !window.MechanicsCore
    || !window.MechanicsController || !window.CampaignController;
  if (missingModule) {
    // 旧版 HTML 被缓存时会漏加载新模块，先自动拉取一次最新页面自愈。
    if (!window.location.search.includes('reload=')) {
      window.location.replace(`${window.location.pathname}?reload=${Date.now()}`);
      return;
    }
    const tip = document.createElement('div');
    tip.textContent = '页面脚本加载不完整，请强制刷新（Ctrl / Cmd + Shift + R）后重试。';
    tip.style.cssText = 'position:fixed;z-index:99;top:12px;left:50%;transform:translateX(-50%);'
      + 'padding:10px 16px;border-radius:999px;border:1px solid #e6cf9f;background:#fff6e5;'
      + 'color:#7a5638;font:12px/1.5 sans-serif;box-shadow:0 6px 18px rgba(120,84,44,.18)';
    document.body.append(tip);
    return;
  }

  const { Engine, Bodies, Body, Composite, Events } = window.Matter;
  const Core = window.NightMarketCore;
  const Mechanics = window.MechanicsCore;
  const { SCORE_TARGET } = Core;

  const W = 420;
  const H = 680;
  const SPAWN_Y = 70;
  const STEP = 1000 / 60;
  const REFILL_DELAY = 340;
  const HISTORY_LIMIT = 20;
  const BAR_PUSH_DAMPING = 0.35;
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
  const recordTotal = byId('record-total');
  const recordBest = byId('record-best');
  const recordModeTotal = byId('record-mode-total');
  const recordModeList = byId('record-mode-list');
  const recordModeEmpty = byId('record-mode-empty');
  const recordFilters = byId('record-filters');
  const recordTabModes = byId('record-tab-modes');
  const recordTabRecent = byId('record-tab-recent');
  const recordPanelModes = byId('record-panel-modes');
  const recordPanelRecent = byId('record-panel-recent');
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
  const planksSetting = byId('setting-planks');
  const difficultyGroup = byId('difficulty-group');
  const difficultyHint = byId('difficulty-hint');
  const soundSetting = byId('setting-sound');
  const settingsRestart = byId('settings-restart');
  const modeButton = byId('mode-button');
  const historyButton = byId('history-button');
  const modePanel = byId('mode-panel');
  const modeClose = byId('mode-close');
  const modeList = byId('mode-list');
  const modeFreeTab = byId('mode-free-tab');
  const modeCampaignTab = byId('mode-campaign-tab');
  const historyPanel = byId('history-panel');
  const historyClose = byId('history-close');
  const runModeLabel = byId('run-mode');
  const runStatus = byId('run-status');
  const blastTool = byId('blast-tool');
  const blastCount = byId('blast-count');
  const historyList = byId('history-list');
  const historyEmpty = byId('history-empty');
  const historyClear = byId('history-clear');
  const overlay = byId('game-overlay');
  const overlayAction = byId('overlay-action');
  const overlaySecondary = byId('overlay-secondary');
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

  const mechanicsController = new window.MechanicsController({
    Matter: window.Matter,
    world,
    onRemoveStar(body, reason) {
      if (Composite.get(world, body.id, 'body') !== body) return;
      body.mergeLock = true;
      Composite.remove(world, body);
      specialRemoveEffects(body, reason);
    },
    onExplosion() {
      playTone(150, 0.2, 0.045, 'sawtooth', 52);
    },
  });

  const campaign = new window.CampaignController({
    root: byId('campaign-screen'),
    levels: Mechanics.CAMPAIGN_LEVELS,
    onStart(levelNumber) { startCampaignLevel(levelNumber); },
    onClose() { closeCampaignMap(); },
  });

  const danger = new Core.DangerTracker();
  const dust = Array.from({ length: 46 }, (_, index) => ({
    x: 14 + ((index * 97) % (W - 28)),
    y: 20 + ((index * 151) % (H - 90)),
    size: 0.8 + (index % 3) * 0.5,
    phase: index * 0.9,
  }));

  let phase = 'playing';
  let score = 0;
  let modeRecords = readModeRecords();
  let recentFilter = 'all';
  let runMode = Core.getMode('classic');
  let campaignLevel = null;
  let campaignReturnPhase = null;
  let activeMechanics = [];
  let dropSlot = 1;
  let target = SCORE_TARGET;
  let timeLeftMs = 0;
  let dropsLeft = 0;
  let finishAt = 0;
  let overReason = 'overflow';
  let comboStreak = 0;
  let lastMergeAt = -Infinity;
  let questColorId = 'blue';
  let nextAutoDropAt = 0;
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
  let blastDragging = false;
  let blastAim = { x: W / 2, y: H / 2 };
  let mergeQueue = [];
  let barBodies = [];
  let sparks = [];
  let rings = [];
  let floaters = [];
  let dangerState = { active: false, remainingMs: danger.durationMs, gameOver: false };
  let soundEnabled = true;
  let settings = readSettings();
  let history = readHistory();
  runMode = Core.getMode(settings.mode);
  target = runMode.target;
  timeLeftMs = runMode.timeLimitMs;
  dropsLeft = runMode.dropLimit;
  questColorId = Core.STAR_COLORS[Math.floor(Math.random() * Core.STAR_COLORS.length)].colorId;
  currentType = Core.randomDropStar(Math.random, runMode.colorPool);
  nextType = Core.randomDropStar(Math.random, runMode.colorPool);
  let settingsReturnPhase = null;
  let audioContext = null;
  let pixelRatio = 1;
  let viewScale = 1;
  let lastFit = { width: 0, height: 0 };

  /**
   * 读取分模式战绩表，过滤损坏条目。
   * @returns {Object<string, {best: number, plays: number, lastAt: number, bestDifficulty: string}>} 模式战绩表。
   */
  function readModeRecords() {
    try {
      return Core.normalizeModeRecords(JSON.parse(localStorage.getItem('starlight-mode-records-v1') || 'null'));
    } catch {
      return {};
    }
  }

  function saveModeRecords(records) {
    try {
      localStorage.setItem('starlight-mode-records-v1', JSON.stringify(records));
    } catch {
      // 存储被禁用时战绩仅在当前页面可见。
    }
  }

  /** 当前对局在战绩表中的模式键，闯关按关卡区分。 */
  function currentRunKey() {
    return Core.historyRecordKey({ mode: runMode.key, level: campaignLevel });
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

  /**
   * 读取历史成绩，过滤掉结构损坏的条目。
   * @returns {Array<{score: number, difficulty: string, mode: string, at: number, level?: number}>} 由新到旧的历史成绩。
   */
  function readHistory() {
    try {
      const raw = JSON.parse(localStorage.getItem('starlight-history-v1') || '[]');
      if (!Array.isArray(raw)) return [];
      return raw
        .filter((item) => Number.isFinite(item?.score) && Number.isFinite(item?.at))
        .map((item) => {
          const level = Number.isInteger(item.level) && item.level >= 1 && item.level <= 8 ? item.level : null;
          return {
            score: Math.max(0, Math.round(item.score)),
            difficulty: Core.getDifficulty(item.difficulty).key,
            mode: level === null ? Core.getMode(item.mode).key : 'campaign',
            at: item.at,
            ...(level === null ? {} : { level }),
          };
        })
        .slice(0, HISTORY_LIMIT);
    } catch {
      return [];
    }
  }

  function saveHistory(records) {
    try {
      localStorage.setItem('starlight-history-v1', JSON.stringify(records));
    } catch {
      // 存储被禁用时历史仅在当前页面可见。
    }
  }

  function formatRunTime(timestamp) {
    const date = new Date(timestamp);
    const month = String(date.getMonth() + 1).padStart(2, '0');
    const day = String(date.getDate()).padStart(2, '0');
    const hour = String(date.getHours()).padStart(2, '0');
    const minute = String(date.getMinutes()).padStart(2, '0');
    return `${month}-${day} ${hour}:${minute}`;
  }

  function renderRecordSummary(summary) {
    const totalPlays = summary.reduce((sum, item) => sum + item.plays, 0);
    const topBest = summary.reduce((max, item) => Math.max(max, item.best), 0);
    recordTotal.textContent = totalPlays.toLocaleString('zh-CN');
    recordBest.textContent = topBest.toLocaleString('zh-CN');
    recordModeTotal.textContent = String(summary.length);
  }

  function renderModeRanking(summary) {
    recordModeList.replaceChildren();
    summary.forEach((item, index) => {
      const row = document.createElement('li');
      row.className = 'record-chip';
      const name = document.createElement('span');
      name.className = 'record-chip-name';
      const label = document.createElement('b');
      label.textContent = item.label;
      const difficulty = document.createElement('small');
      difficulty.textContent = Core.getDifficulty(item.bestDifficulty).label;
      name.append(label, difficulty);
      const best = document.createElement('span');
      best.className = 'record-chip-score';
      best.textContent = item.best.toLocaleString('zh-CN');
      const meta = document.createElement('span');
      meta.className = 'record-chip-meta';
      meta.textContent = `第 ${index + 1} 名 · ${item.plays} 局 · ${formatRunTime(item.lastAt)}`;
      row.append(name, best, meta);
      recordModeList.append(row);
    });
    recordModeEmpty.hidden = summary.length > 0;
  }

  function renderRecordFilters() {
    const keys = [];
    for (const record of history) {
      const key = Core.historyRecordKey(record);
      if (!keys.includes(key)) keys.push(key);
    }
    if (recentFilter !== 'all' && !keys.includes(recentFilter)) recentFilter = 'all';
    recordFilters.replaceChildren();
    const options = [{ key: 'all', label: '全部' }];
    for (const key of keys) {
      options.push({ key, label: Core.historyRecordLabel(history.find((record) => Core.historyRecordKey(record) === key)) });
    }
    for (const option of options) {
      const button = document.createElement('button');
      button.type = 'button';
      button.textContent = option.label;
      button.classList.toggle('active', option.key === recentFilter);
      button.dataset.filter = option.key;
      button.setAttribute('aria-pressed', String(option.key === recentFilter));
      button.addEventListener('click', () => {
        recentFilter = option.key;
        renderRecordFilters();
        renderRecentRuns();
      });
      recordFilters.append(button);
    }
  }

  function renderRecentRuns() {
    const visible = recentFilter === 'all'
      ? history
      : history.filter((record) => Core.historyRecordKey(record) === recentFilter);
    historyList.replaceChildren();
    visible.forEach((record) => {
      const item = document.createElement('li');
      item.className = 'history-item';
      const scoreText = document.createElement('b');
      scoreText.textContent = `${record.score} 点`;
      const meta = document.createElement('span');
      meta.textContent = `${Core.historyRecordLabel(record)} · ${Core.getDifficulty(record.difficulty).label} · ${formatRunTime(record.at)}`;
      item.append(scoreText, meta);
      historyList.append(item);
    });
    historyEmpty.hidden = visible.length > 0;
  }

  /**
   * 按当前数据重绘战绩档案：汇总、模式榜与最近对局。
   */
  function renderRecords() {
    const summary = Core.summarizeModeRecords(modeRecords);
    renderRecordSummary(summary);
    renderModeRanking(summary);
    renderRecordFilters();
    renderRecentRuns();
  }

  /**
   * 切换战绩档案的分类页签。
   * @param {'modes'|'recent'} tab 目标页签。
   */
  function setRecordTab(tab) {
    const showModes = tab === 'modes';
    recordTabModes.classList.toggle('active', showModes);
    recordTabRecent.classList.toggle('active', !showModes);
    recordTabModes.setAttribute('aria-selected', String(showModes));
    recordTabRecent.setAttribute('aria-selected', String(!showModes));
    recordPanelModes.hidden = !showModes;
    recordPanelRecent.hidden = showModes;
  }

  /**
   * 记录一局结束时的成绩，同时更新最近对局与分模式最佳。
   */
  function recordRun() {
    const record = {
      score,
      difficulty: runDifficulty(),
      mode: runMode.key,
      at: Date.now(),
    };
    if (campaignLevel !== null) record.level = campaignLevel;
    history = [record, ...history].slice(0, HISTORY_LIMIT);
    saveHistory(history);
    modeRecords = Core.mergeModeRecord(modeRecords, record);
    saveModeRecords(modeRecords);
    renderRecords();
  }

  function stars() {
    return Composite.allBodies(world).filter((body) => body.label === 'fruit');
  }

  function runDifficulty() {
    return campaignLevel === null ? settings.difficulty : Mechanics.getCampaignLevel(campaignLevel).difficulty;
  }

  function isBombDropSlot(slot) {
    return activeMechanics.includes('bomber') && Mechanics.isBombSlot(slot);
  }

  function currentIsBomb() {
    return isBombDropSlot(dropSlot);
  }

  function nextPreviewIsBomb() {
    return isBombDropSlot(dropReady ? dropSlot + 1 : dropSlot);
  }

  function currentRadius() {
    return currentIsBomb() ? 18 : radiusOf(currentType);
  }

  /**
   * 按当前难度放大后的星光半径，难度越高星体越大。
   * @param {{radius: number}} type 星光类型。
   * @returns {number} 用于物理与绘制的半径。
   */
  function radiusOf(type) {
    const scale = Core.getDifficulty(runDifficulty()).starScale * (runMode.starScaleMul || 1);
    return Math.round(type.radius * scale);
  }

  /**
   * 当前是否启用木条：设置开启，或夜巡玩法强制开启。
   * @returns {boolean} 是否启用木条。
   */
  function planksActive() {
    if (campaignLevel !== null) return false;
    return settings.planks || Boolean(runMode.forcesPlanks);
  }

  /**
   * 按当前难度与设置布置木条，简单难度或关闭木条时为空。
   */
  function createBars() {
    removeBars();
    const poses = Core.sampleBars(runDifficulty(), 0, W, planksActive());
    barBodies = poses.map((pose) => {
      const body = Bodies.rectangle(pose.x, pose.y, pose.half * 2, pose.height, {
        isStatic: true,
        label: 'bar',
        friction: 0.05,
        frictionStatic: 0.1,
        restitution: 0.02,
        chamfer: { radius: pose.height / 2 - 1 },
      });
      Composite.add(world, body);
      return { body, lastX: pose.x, lastY: pose.y };
    });
  }

  function removeBars() {
    for (const entry of barBodies) Composite.remove(world, entry.body);
    barBodies = [];
  }

  /**
   * 每个物理步推进木条，并把它本步的位移按比例写成速度；
   * 直接写入全速会把堆在木条上的星光弹飞，这里刻意做阻尼。
   */
  function updateBars() {
    if (barBodies.length === 0) return;
    const poses = Core.sampleBars(runDifficulty(), gameTime, W, planksActive());
    if (poses.length !== barBodies.length) return;
    barBodies.forEach((entry, index) => {
      const pose = poses[index];
      Body.setPosition(entry.body, { x: pose.x, y: pose.y });
      Body.setVelocity(entry.body, {
        x: (pose.x - entry.lastX) * BAR_PUSH_DAMPING,
        y: (pose.y - entry.lastY) * BAR_PUSH_DAMPING,
      });
      entry.lastX = pose.x;
      entry.lastY = pose.y;
    });
  }

  /**
   * 当前难度的警戒线纵坐标，随得分进度不断下压。
   * @returns {number} 警戒线纵坐标。
   */
  function currentDangerY() {
    if (runMode.key === 'survival') return Core.survivalDangerY(gameTime);
    return Core.dangerLineY(runDifficulty(), score / Math.max(1, target));
  }

  function createStar(x, y, type, verticalVelocity = 0) {
    const tuning = Core.getDifficulty(runDifficulty());
    const body = Bodies.circle(x, y, radiusOf(type), {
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
    body.bornAt = gameTime;
    body.popAt = gameTime;
    Body.setVelocity(body, { x: 0, y: verticalVelocity });
    Body.setAngularVelocity(body, (Math.random() - 0.5) * 0.03);
    Composite.add(world, body);
    return body;
  }

  Events.on(engine, 'collisionStart', (event) => {
    for (const pair of event.pairs) {
      mechanicsController.queueCollision(pair);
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

      if (runMode.combo) {
        // 3.5 秒内接续合成才算连击，断了就从 1 重新累计
        comboStreak = gameTime - lastMergeAt <= 3500 ? comboStreak + 1 : 1;
        lastMergeAt = gameTime;
      }
      const multiplier = runMode.combo ? Core.comboMultiplier(comboStreak) : 1;
      const gained = plan.score * multiplier;

      const resultType = Core.getStarType(plan.colorId, plan.level);
      if (plan.finale) {
        burstEffects(plan.x, plan.y, resultType, true);
        floaters.push({ x: plan.x, y: plan.y - 10, age: 0, life: 1000, text: `+${gained}`, finale: true });
        playFinaleSound();
        liveStatus.textContent = `两颗${resultType.name}相碰化作星火，获得${gained}点星光。`;
      } else {
        const mergedRadius = radiusOf(resultType);
        const x = Math.max(mergedRadius + 2, Math.min(W - mergedRadius - 2, plan.x));
        const impulse = Core.mergeImpulse(plan.level, runDifficulty());
        const merged = createStar(x, plan.y - 4, resultType, -impulse);
        Body.setAngularVelocity(merged, (Math.random() - 0.5) * 0.08);
        discovered.add(resultType.id);
        burstEffects(plan.x, plan.y, resultType, false);
        floaters.push({ x: plan.x, y: plan.y - 8, age: 0, life: 820, text: `+${gained}`, finale: false });
        playMergeSound(plan.level);
        liveStatus.textContent = `合成${resultType.name}，获得${gained}点星光。`;
      }

      score += gained;
      updateHud();
      checkTarget();
      if (runMode.quest && plan.level === 2 && plan.colorId === questColorId) finishGame('quest');
    }
  }

  function checkTarget() {
    if (target <= 0 || score < target || phase !== 'playing') return;
    giftFlag.classList.add('done');
    phase = 'cleared';
    if (campaignLevel !== null) {
      campaign.recordCompletion(campaignLevel, score);
      recordRun();
      updatePauseButton();
      showOverlay('clear');
      liveStatus.textContent = `第${campaignLevel}关达成，新的星路进度已保存。`;
      return;
    }
    showOverlay('clear');
    liveStatus.textContent = `达成${target}点星光，星光目标奖励已解锁。`;
  }

  function updateHud() {
    dexElement.textContent = String(discovered.size);
    const unlimited = target <= 0;
    scoreProgress.textContent = String(unlimited ? score : Math.min(score, target));
    scoreTargetElement.textContent = unlimited ? '∞' : String(target);
    const ratio = unlimited ? Math.min(1, score / 300) : Math.min(1, score / target);
    progressFill.style.width = `${ratio * 100}%`;
    progressFill.classList.toggle('filled', ratio > 0.02);
    progressTrack.setAttribute('aria-valuemax', String(unlimited ? 300 : target));
    progressTrack.setAttribute('aria-valuenow', String(unlimited ? Math.min(score, 300) : Math.min(score, target)));
    giftFlag.classList.toggle('done', !unlimited && score >= target);
    giftFlag.hidden = unlimited;
    runModeLabel.textContent = runMode.label;
    updateRunStatus();
    updateBlastTool();
  }

  /**
   * 刷新画布左上角的模式状态，同时展示计时与投掷等并存限制。
   */
  function updateRunStatus() {
    const limits = [];
    if (runMode.timeLimitMs > 0) {
      const seconds = Math.max(0, Math.ceil(timeLeftMs / 1000));
      limits.push(`${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`);
    }
    if (runMode.dropLimit > 0) limits.push(`余 ${Math.max(0, dropsLeft)} 颗`);
    if (limits.length > 0) {
      runStatus.textContent = limits.join(' · ');
      return;
    }
    if (runMode.combo) {
      runStatus.textContent = comboStreak > 0 ? `连击 ×${Core.comboMultiplier(comboStreak)}` : '等待连击';
      return;
    }
    if (runMode.quest) {
      runStatus.textContent = `目标 ${Core.getStarType(questColorId, 2).name}`;
      return;
    }
    if (runMode.autoDropMs > 0) {
      runStatus.textContent = '自动落星';
      return;
    }
    if (runMode.key === 'survival') {
      const seconds = Math.floor(gameTime / 1000);
      runStatus.textContent = `存活 ${String(Math.floor(seconds / 60)).padStart(2, '0')}:${String(seconds % 60).padStart(2, '0')}`;
      return;
    }
    if (activeMechanics.length > 0) {
      const state = mechanicsController.getStatus(gameTime);
      const labels = activeMechanics.map((key) => {
        const label = Mechanics.MECHANICS[key].label;
        if (key !== 'pulse') return label;
        const seconds = Math.max(1, Math.ceil(state.pulse.remainingMs / 1000));
        return `${label}${state.pulse.active ? '开' : '休'} ${seconds}s`;
      });
      runStatus.textContent = labels.join(' · ');
      return;
    }
    runStatus.textContent = '';
  }

  function updateBlastTool() {
    const available = activeMechanics.includes('blast');
    const state = mechanicsController.getStatus(gameTime);
    blastTool.hidden = !available;
    blastCount.textContent = String(state.blastCharges);
    blastTool.disabled = !available || state.blastCharges <= 0 || phase !== 'playing';
    blastTool.classList.toggle('armed', state.blastArmed);
    blastTool.setAttribute('aria-pressed', String(state.blastArmed));
    blastTool.setAttribute('aria-label', `点爆工具，剩余 ${state.blastCharges} 次`);
    blastTool.title = state.blastArmed ? '点击场内引爆，再次点击或按 Escape 取消' : '选择爆炸位置';
  }

  function refillCurrent() {
    currentType = nextType;
    nextType = Core.randomDropStar(Math.random, runMode.colorPool);
    aimX = Core.resolveSpawnAim(settings.followLastDrop, aimX, currentRadius(), W);
    dropReady = true;
    drawNextPreview();
  }

  function dropCurrent() {
    if (phase !== 'playing' || !dropReady || currentType === null || mechanicsController.blastArmed) return;
    if (runMode.dropLimit > 0 && dropsLeft <= 0) return;
    ensureAudio();
    if (currentIsBomb()) {
      const bomb = mechanicsController.createBomb(aimX, SPAWN_Y);
      Body.setVelocity(bomb, { x: 0, y: 0.6 });
      playTone(210, 0.1, 0.025, 'square', 130);
    } else {
      createStar(aimX, SPAWN_Y, currentType, 0.6);
      discovered.add(currentType.id);
      playDropSound(currentType.level);
    }
    currentType = null;
    dropReady = false;
    dropSlot += 1;
    nextSpawnAt = gameTime + REFILL_DELAY;
    if (runMode.dropLimit > 0) {
      dropsLeft = Math.max(0, dropsLeft - 1);
      // 最后一颗先让物理落定，再结算，避免成绩被截断
      if (dropsLeft === 0) finishAt = gameTime + 1600;
    }
    if (runMode.autoDropMs > 0) nextAutoDropAt = gameTime + runMode.autoDropMs;
    updateHud();
  }

  function restartGame() {
    for (const body of stars()) Composite.remove(world, body);
    mergeQueue = [];
    sparks = [];
    rings = [];
    floaters = [];
    score = 0;
    if (campaignLevel !== null) {
      const level = Mechanics.getCampaignLevel(campaignLevel);
      runMode = {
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
      runMode = Core.getMode(settings.mode);
    }
    activeMechanics = [...(runMode.mechanics || [])];
    target = runMode.target;
    if (runMode.key === 'mixed') {
      const mixed = Mechanics.mixedConfig(settings.difficulty);
      activeMechanics = mixed.mechanics;
      target = mixed.target;
    }
    dropSlot = 1;
    mechanicsController.reset(activeMechanics);
    createBars();
    timeLeftMs = runMode.timeLimitMs;
    dropsLeft = runMode.dropLimit;
    finishAt = 0;
    overReason = 'overflow';
    comboStreak = 0;
    lastMergeAt = -Infinity;
    nextAutoDropAt = runMode.autoDropMs || 0;
    questColorId = Core.STAR_COLORS[Math.floor(Math.random() * Core.STAR_COLORS.length)].colorId;
    currentType = Core.randomDropStar(Math.random, runMode.colorPool);
    nextType = Core.randomDropStar(Math.random, runMode.colorPool);
    discovered.clear();
    aimX = W / 2;
    dragging = false;
    blastDragging = false;
    blastAim = { x: W / 2, y: H / 2 };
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
      mechanicsController.cancelBlast();
      blastDragging = false;
      phase = 'paused';
      showOverlay('paused');
    } else if (phase === 'paused') {
      phase = 'playing';
      overlay.hidden = true;
      lastFrame = performance.now();
    }
    updatePauseButton();
    updateBlastTool();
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
    planksSetting.checked = settings.planks;
    soundSetting.checked = soundEnabled;
    const tuning = Core.getDifficulty(settings.difficulty);
    difficultyHint.textContent = tuning.hint;
    difficultyGroup.querySelectorAll('input[name="difficulty"]').forEach((input) => {
      input.checked = input.value === tuning.key;
    });
  }

  /**
   * 切换难度会改变星体尺寸、横杆与警戒线，直接重开一局避免半新半旧。
   * @param {string} value 目标难度标识。
   */
  function changeDifficulty(value) {
    const next = Core.normalizeSettings({ ...settings, difficulty: value }).difficulty;
    if (next === settings.difficulty) return;
    settings = { ...settings, difficulty: next };
    saveSettings();
    restartGame();
    liveStatus.textContent = `难度已切换为${Core.getDifficulty(next).label}，本局重新开始。`;
    syncSettingsControls();
  }

  function changeSetting(key, value) {
    settings = Core.normalizeSettings({ ...settings, [key]: value });
    saveSettings();
    if (dropReady && currentType !== null) {
      aimX = Core.resolveSpawnAim(settings.followLastDrop, aimX, currentRadius(), W);
    }
  }

  /**
   * 打开一个弹窗，自动暂停游戏并关闭其他弹窗。
   * @param {HTMLElement} panel 要打开的弹窗。
   * @param {HTMLElement} focusTarget 打开后聚焦的元素。
   */
  function openPanel(panel, focusTarget) {
    if (!panel.hidden) return;
    closePanels(false);
    settingsReturnPhase = phase;
    mechanicsController.cancelBlast();
    blastDragging = false;
    if (phase === 'playing') togglePause();
    updateBlastTool();
    if (panel === settingsPanel) syncSettingsControls();
    if (panel === historyPanel) renderRecords();
    if (panel === modePanel) renderModeList();
    panel.hidden = false;
    settingsButton.setAttribute('aria-expanded', String(panel === settingsPanel));
    focusTarget.focus({ preventScroll: true });
  }

  /**
   * 关闭所有弹窗，按进入前的状态恢复游戏。
   * @param {boolean} [resume=true] 是否恢复暂停前的进行状态。
   */
  function closePanels(resume = true) {
    const anyOpen = !settingsPanel.hidden || !modePanel.hidden || !historyPanel.hidden;
    settingsPanel.hidden = true;
    modePanel.hidden = true;
    historyPanel.hidden = true;
    settingsButton.setAttribute('aria-expanded', 'false');
    const returnPhase = settingsReturnPhase;
    settingsReturnPhase = null;
    if (anyOpen && resume && returnPhase === 'playing' && phase === 'paused') togglePause();
  }

  /**
   * 渲染玩法卡片列表，点击即切换并重开本局。
   */
  function renderModeList() {
    modeList.replaceChildren();
    Object.values(Core.MODES).forEach((mode) => {
      const card = document.createElement('button');
      card.type = 'button';
      card.className = 'mode-card';
      card.dataset.mode = mode.key;
      card.setAttribute('aria-pressed', String(mode.key === settings.mode));
      const name = document.createElement('b');
      name.textContent = mode.label;
      const hint = document.createElement('small');
      hint.textContent = mode.hint;
      card.append(name, hint);
      card.addEventListener('click', () => {
        if (mode.key !== settings.mode) changeMode(mode.key);
        closePanels();
        liveStatus.textContent = `已切换到${mode.label}玩法。`;
      });
      modeList.appendChild(card);
    });
  }

  /**
   * 切换玩法会重置目标与限制，直接重开一局。
   * @param {string} value 目标模式标识。
   */
  function changeMode(value) {
    const next = Core.normalizeSettings({ ...settings, mode: value }).mode;
    if (next === settings.mode && campaignLevel === null) return;
    campaignLevel = null;
    settings = { ...settings, mode: next };
    saveSettings();
    restartGame();
    liveStatus.textContent = `玩法已切换为${Core.getMode(next).label}，本局重新开始。`;
    syncSettingsControls();
  }

  function openCampaignMap() {
    if (!campaign.root.hidden) return;
    const returnPhase = settingsReturnPhase || phase;
    closePanels(false);
    campaignReturnPhase = returnPhase;
    mechanicsController.cancelBlast();
    blastDragging = false;
    if (phase === 'playing') togglePause();
    modeFreeTab.classList.remove('active');
    modeFreeTab.setAttribute('aria-selected', 'false');
    modeCampaignTab.classList.add('active');
    modeCampaignTab.setAttribute('aria-selected', 'true');
    campaign.open();
    liveStatus.textContent = '星露之旅地图已打开。';
  }

  function closeCampaignMap() {
    const returnPhase = campaignReturnPhase;
    campaignReturnPhase = null;
    modeCampaignTab.classList.remove('active');
    modeCampaignTab.setAttribute('aria-selected', 'false');
    modeFreeTab.classList.add('active');
    modeFreeTab.setAttribute('aria-selected', 'true');
    if (returnPhase === 'playing' && phase === 'paused') togglePause();
    else updateBlastTool();
    modeButton.focus({ preventScroll: true });
  }

  function startCampaignLevel(levelNumber) {
    const level = Mechanics.getCampaignLevel(levelNumber);
    if (level.number > campaign.getProgress().unlocked) return;
    campaignLevel = level.number;
    campaignReturnPhase = null;
    campaign.root.hidden = true;
    closePanels(false);
    modeCampaignTab.classList.remove('active');
    modeCampaignTab.setAttribute('aria-selected', 'false');
    modeFreeTab.classList.add('active');
    modeFreeTab.setAttribute('aria-selected', 'true');
    restartGame();
    lastFrame = performance.now();
    canvas.focus({ preventScroll: true });
    liveStatus.textContent = `第${level.number}关${level.name}开始，目标${level.target}点星光。`;
  }

  /**
   * 显示结算/暂停浮层，按结束原因切换文案。
   * @param {'paused'|'clear'|'gameover'} type 浮层类型。
   */
  function showOverlay(type) {
    const paused = type === 'paused';
    const cleared = type === 'clear';
    const timeUp = type === 'gameover' && overReason === 'timeup';
    const outOfDrops = type === 'gameover' && overReason === 'drops';
    const survivalEnd = type === 'gameover' && runMode.key === 'survival';
    const questDone = type === 'gameover' && overReason === 'quest';
    byId('overlay-kicker').textContent = paused
      ? '小憩片刻'
      : cleared
        ? '星光膨胀'
        : timeUp
          ? '时间到'
          : outOfDrops
            ? '投掷用尽'
            : questDone
              ? '心愿已了'
              : survivalEnd
                ? '星夜收摊'
                : '星光满溢';
    byId('overlay-title').textContent = paused
      ? '摊位先歇一会儿'
      : cleared
        ? `攒够 ${target} 星光`
        : timeUp
          ? '本局时间到了'
          : outOfDrops
            ? '最后一次也投完了'
            : questDone
              ? '集星达成'
              : survivalEnd
                ? `撑住了 ${Math.floor(gameTime / 1000)} 秒`
                : '摊位装不下啦';
    byId('overlay-description').textContent = paused
      ? '星光和物理都暂停了，随时回来接着收集。'
      : cleared
        ? '奖励已到手，接着把夜市点得更亮吧。'
        : timeUp
          ? `${runMode.label}模式结算，换个节奏再来一局。`
          : outOfDrops
            ? `${runMode.label}模式结算，看看这次攒了多少星光。`
            : questDone
              ? `你合成了${Core.getStarType(questColorId, 2).name}，这局任务完成。`
              : survivalEnd
                ? '生存模式结束，警戒线终于追上了星光。'
                : '把同色星光合在一起，就能腾出新的位置。';
    overlayAction.textContent = paused ? '继续收集' : cleared ? '继续收集' : '再来一次';
    overlaySecondary.hidden = true;
    if (campaignLevel !== null && !paused) {
      const level = Mechanics.getCampaignLevel(campaignLevel);
      const finalLevel = level.number === Mechanics.CAMPAIGN_LEVELS.length;
      byId('overlay-kicker').textContent = cleared ? finalLevel ? '星路圆满' : '关卡达成' : '挑战未竟';
      byId('overlay-title').textContent = cleared
        ? finalLevel ? '星渊终局已点亮' : `${level.name}完成`
        : `${level.name}挑战失败`;
      byId('overlay-description').textContent = cleared
        ? finalLevel ? '八关星路全部点亮，本章星露之旅圆满完成。' : '关卡节点已点亮，下一关已经解锁。'
        : '重试不会丢失已保存的星路进度。';
      overlayAction.textContent = cleared
        ? finalLevel ? '返回星路' : '下一关'
        : '重试本关';
      overlaySecondary.textContent = cleared && finalLevel ? '再玩一次' : '返回星路';
      overlaySecondary.hidden = false;
    }
    overlayScore.hidden = paused;
    byId('final-score').textContent = score.toLocaleString('zh-CN');
    overlay.hidden = false;
  }

  /**
   * 结束本局，并按原因记录与展示。
   * @param {'overflow'|'timeup'|'drops'|'quest'} [reason='overflow'] 结束原因。
   */
  function finishGame(reason = 'overflow') {
    if (phase === 'gameover' || phase === 'cleared') return;
    overReason = reason;
    phase = 'gameover';
    recordRun();
    showOverlay('gameover');
    updatePauseButton();
    liveStatus.textContent = `本局结束，共收集${score}点星光。`;
  }

  function updateDanger() {
    dangerState = danger.update(stars(), gameTime, currentDangerY());
    dangerBadge.hidden = !dangerState.active || phase !== 'playing';
    if (dangerState.active) {
      dangerCountdown.textContent = String(Math.max(1, Math.ceil(dangerState.remainingMs / 1000)));
    }
    if (dangerState.gameOver) finishGame('overflow');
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

  function specialRemoveEffects(body, reason) {
    burstEffects(body.position.x, body.position.y, body.starType, false);
    if (sparks.length > 240) sparks = sparks.slice(-240);
    if (rings.length > 48) rings = rings.slice(-48);
    if (reason === 'blackhole') {
      playTone(240, 0.13, 0.018, 'sine', 72);
      liveStatus.textContent = '一颗星光被黑洞吞走，不计分。';
    } else {
      liveStatus.textContent = '爆炸清除了范围内星光，不计分。';
    }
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

    const dangerY = currentDangerY();
    ctx.save();
    ctx.setLineDash([6, 6]);
    ctx.lineWidth = 1.6;
    ctx.strokeStyle = dangerState.active ? 'rgba(226, 121, 90, .9)' : 'rgba(226, 186, 120, .95)';
    ctx.beginPath();
    ctx.moveTo(0, dangerY);
    ctx.lineTo(W, dangerY);
    ctx.stroke();
    ctx.restore();

    ctx.fillStyle = dangerState.active ? '#D9704F' : '#C79B5C';
    ctx.font = '600 10px "PingFang SC", sans-serif';
    ctx.textAlign = 'right';
    ctx.fillText('星光警戒线', W - 14, dangerY - 9);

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
    if (nextPreviewIsBomb()) {
      mechanicsController.drawBombPreview(nextCtx, 0, 4, 18, gameTime);
    } else if (runMode.blind) {
      // 盲盒玩法只给问号，不透露下一颗星光
      nextCtx.beginPath();
      nextCtx.arc(0, 0, 24, 0, Math.PI * 2);
      nextCtx.fillStyle = '#F6ECD6';
      nextCtx.fill();
      nextCtx.strokeStyle = '#E4CFA6';
      nextCtx.lineWidth = 2;
      nextCtx.stroke();
      nextCtx.fillStyle = '#B08F5E';
      nextCtx.font = '700 26px "PingFang SC", sans-serif';
      nextCtx.textAlign = 'center';
      nextCtx.textBaseline = 'middle';
      nextCtx.fillText('?', 0, 2);
    } else {
      drawStarBubble(nextCtx, nextType, 25, true);
    }
    nextCtx.restore();
  }

  function drawHeldStar(now) {
    if (!dropReady || currentType === null || phase !== 'playing') return;
    const radius = currentRadius();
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
    if (currentIsBomb()) mechanicsController.drawBombPreview(ctx, 0, 0, radius, now);
    else drawStarBubble(ctx, currentType, radius);
    ctx.restore();
  }

  /**
   * 绘制挡在星光路线上的白色木板。
   */
  function drawBars() {
    const poses = Core.sampleBars(runDifficulty(), gameTime, W, planksActive());
    for (const pose of poses) {
      const width = pose.half * 2;
      const height = pose.height;
      ctx.save();
      ctx.translate(pose.x, pose.y);

      ctx.fillStyle = 'rgba(214, 178, 122, .18)';
      ctx.beginPath();
      ctx.roundRect(-width / 2 + 1, -height / 2 + 3, width, height, height / 2);
      ctx.fill();

      const plank = ctx.createLinearGradient(0, -height / 2, 0, height / 2);
      plank.addColorStop(0, '#FFFFFF');
      plank.addColorStop(0.58, '#FDF8EC');
      plank.addColorStop(1, '#EEE1C7');
      ctx.fillStyle = plank;
      ctx.beginPath();
      ctx.roundRect(-width / 2, -height / 2, width, height, height / 2);
      ctx.fill();
      ctx.strokeStyle = 'rgba(222, 202, 166, .9)';
      ctx.lineWidth = 1.1;
      ctx.stroke();

      ctx.fillStyle = 'rgba(255, 255, 255, .9)';
      ctx.beginPath();
      ctx.roundRect(-width / 2 + 4, -height / 2 + 2, Math.max(6, width - 8), 2, 1);
      ctx.fill();
      ctx.restore();
    }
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
      const corner = index % 2 === 0 ? outer * 0.36 : outer * 0.2;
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

  /**
   * 把十六进制颜色转换为带透明度的 rgba 字符串。
   * @param {string} hex 形如 #RRGGBB 的颜色值。
   * @param {number} alpha 目标透明度。
   * @returns {string} Canvas 可用的颜色字符串。
   */
  function hexAlpha(hex, alpha) {
    const value = hex.replace('#', '');
    const red = Number.parseInt(value.slice(0, 2), 16);
    const green = Number.parseInt(value.slice(2, 4), 16);
    const blue = Number.parseInt(value.slice(4, 6), 16);
    return `rgba(${red}, ${green}, ${blue}, ${alpha})`;
  }

  function drawStarBubble(context, type, radius, preview = false) {
    const data = type;
    const r = radius;
    const outer = r * 0.76;
    const inner = outer * 0.56;

    const shell = context.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.02, 0, 0, r);
    shell.addColorStop(0, 'rgba(255, 255, 255, .3)');
    shell.addColorStop(0.46, 'rgba(255, 255, 255, .12)');
    shell.addColorStop(0.8, 'rgba(244, 240, 232, .08)');
    shell.addColorStop(1, 'rgba(255, 255, 255, .26)');
    context.fillStyle = shell;
    context.beginPath();
    context.arc(0, 0, r, 0, Math.PI * 2);
    context.fill();

    context.save();
    roundedStarPath(context, outer, inner, -Math.PI / 2);
    context.clip();

    const body = context.createLinearGradient(0, -outer * 1.05, 0, outer * 1.05);
    body.addColorStop(0, data.light);
    body.addColorStop(0.3, data.color);
    body.addColorStop(0.88, data.color);
    body.addColorStop(1, data.deep);
    context.fillStyle = body;
    context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

    // 手绘感色块：右下沉色、左下浅色，避免单色平涂
    const deepWash = context.createRadialGradient(outer * 0.58, outer * 0.2, 0, outer * 0.58, outer * 0.2, outer * 0.86);
    deepWash.addColorStop(0, hexAlpha(data.deep, 0.34));
    deepWash.addColorStop(1, hexAlpha(data.deep, 0));
    context.fillStyle = deepWash;
    context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

    const paleWash = context.createRadialGradient(-outer * 0.6, outer * 0.24, 0, -outer * 0.6, outer * 0.24, outer * 0.78);
    paleWash.addColorStop(0, hexAlpha(data.light, 0.3));
    paleWash.addColorStop(1, hexAlpha(data.light, 0));
    context.fillStyle = paleWash;
    context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

    const puff = context.createRadialGradient(
      -outer * 0.28, -outer * 0.36, 0,
      -outer * 0.28, -outer * 0.36, outer * 0.66,
    );
    puff.addColorStop(0, 'rgba(255, 255, 255, .88)');
    puff.addColorStop(0.3, 'rgba(255, 255, 255, .46)');
    puff.addColorStop(0.62, 'rgba(255, 255, 255, .14)');
    puff.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = puff;
    context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

    const lowerGlow = context.createRadialGradient(outer * 0.12, outer * 0.64, 0, outer * 0.12, outer * 0.64, outer * 0.62);
    lowerGlow.addColorStop(0, hexAlpha(data.light, 0.32));
    lowerGlow.addColorStop(1, hexAlpha(data.light, 0));
    context.fillStyle = lowerGlow;
    context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);
    context.restore();

    roundedStarPath(context, outer, inner, -Math.PI / 2);
    context.strokeStyle = 'rgba(255, 255, 255, .5)';
    context.lineWidth = r * 0.028;
    context.stroke();

    if (type.level > 0) {
      const hollowOuter = outer * 0.44;
      const hollowInner = hollowOuter * 0.56;
      if (type.level === 2) {
        context.save();
        context.globalCompositeOperation = 'destination-out';
        roundedStarPath(context, hollowOuter, hollowInner, -Math.PI / 2);
        context.fill();
        context.restore();
        context.strokeStyle = 'rgba(255, 255, 255, .5)';
        context.lineWidth = r * 0.02;
        roundedStarPath(context, hollowOuter, hollowInner, -Math.PI / 2);
        context.stroke();
      } else {
        context.save();
        context.globalAlpha = 0.66;
        const hollowFill = context.createLinearGradient(0, -hollowOuter, 0, hollowOuter);
        hollowFill.addColorStop(0, hexAlpha(data.light, 0.9));
        hollowFill.addColorStop(1, hexAlpha(data.light, 1));
        context.fillStyle = hollowFill;
        roundedStarPath(context, hollowOuter, hollowInner, -Math.PI / 2);
        context.fill();
        context.globalAlpha = 0.75;
        context.strokeStyle = 'rgba(255, 255, 255, .8)';
        context.lineWidth = r * 0.022;
        context.stroke();
        context.restore();
      }
    }

    const crescent = context.createRadialGradient(-r * 0.34, -r * 0.4, r * 0.62, -r * 0.34, -r * 0.4, r * 0.98);
    crescent.addColorStop(0, 'rgba(255, 255, 255, 0)');
    crescent.addColorStop(0.7, 'rgba(255, 255, 255, .26)');
    crescent.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = crescent;
    context.beginPath();
    context.arc(0, 0, r, 0, Math.PI * 2);
    context.fill();

    const reflection = context.createRadialGradient(r * 0.42, r * 0.5, 0, r * 0.42, r * 0.5, r * 0.4);
    reflection.addColorStop(0, 'rgba(255, 255, 255, .28)');
    reflection.addColorStop(1, 'rgba(255, 255, 255, 0)');
    context.fillStyle = reflection;
    context.beginPath();
    context.arc(0, 0, r, 0, Math.PI * 2);
    context.fill();

    context.strokeStyle = 'rgba(255, 255, 255, .62)';
    context.lineWidth = Math.max(1, r * 0.018);
    context.beginPath();
    context.arc(0, 0, r - 0.5, 0, Math.PI * 2);
    context.stroke();

    if (!preview) {
      drawGlint(context, r * 0.46, -r * 0.4, r * 0.11, 'rgba(255, 255, 255, .85)');
    }
  }

  function render(now) {
    ctx.setTransform(pixelRatio, 0, 0, pixelRatio, 0, 0);
    ctx.clearRect(0, 0, W, H);
    drawBackground(now);
    drawBars();
    mechanicsController.draw(ctx, gameTime);
    drawHeldStar(now);
    drawBodies(now);
    mechanicsController.drawOverlay(ctx, blastAim);
    drawEffects();
  }

  function frame(timestamp) {
    if (!lastFrame) lastFrame = timestamp;
    const delta = Math.min(timestamp - lastFrame, 50);
    lastFrame = timestamp;

    if (phase === 'playing') {
      gameTime += delta;
      accumulator += delta;
      if (runMode.timeLimitMs > 0) {
        timeLeftMs = Math.max(0, timeLeftMs - delta);
        if (timeLeftMs === 0) finishGame('timeup');
      }
      if (finishAt > 0 && gameTime >= finishAt) finishGame('drops');
      if (runMode.combo && comboStreak > 0 && gameTime - lastMergeAt > 3500) comboStreak = 0;
      if (runMode.autoDropMs > 0 && dropReady && gameTime >= nextAutoDropAt) dropCurrent();
      while (accumulator >= STEP) {
        updateBars();
        mechanicsController.beforeStep(gameTime, stars());
        Engine.update(engine, STEP);
        processMerges();
        mechanicsController.afterStep(gameTime, stars());
        accumulator -= STEP;
      }
      if (!dropReady && gameTime >= nextSpawnAt && (runMode.dropLimit === 0 || dropsLeft > 0)) refillCurrent();
      updateEffects(delta);
      updateDanger();
      updateRunStatus();
    }

    render(timestamp);
    requestAnimationFrame(frame);
  }

  function pointerX(event) {
    const rect = canvas.getBoundingClientRect();
    return (event.clientX - rect.left) * W / rect.width;
  }

  function pointerPoint(event) {
    const rect = canvas.getBoundingClientRect();
    return {
      x: (event.clientX - rect.left) * W / rect.width,
      y: (event.clientY - rect.top) * H / rect.height,
    };
  }

  canvas.addEventListener('pointerdown', (event) => {
    if (phase !== 'playing') return;
    event.preventDefault();
    canvas.focus({ preventScroll: true });
    ensureAudio();
    canvas.setPointerCapture(event.pointerId);
    if (mechanicsController.blastArmed) {
      blastAim = pointerPoint(event);
      blastDragging = true;
      dragging = false;
      return;
    }
    dragging = true;
    if (currentType !== null) aimX = Core.clampAim(pointerX(event), currentRadius(), W);
  });

  canvas.addEventListener('pointermove', (event) => {
    if (phase !== 'playing') return;
    if (mechanicsController.blastArmed) {
      if (event.pointerType === 'touch' && !blastDragging) return;
      event.preventDefault();
      blastAim = pointerPoint(event);
      return;
    }
    if (currentType === null) return;
    if (event.pointerType === 'touch' && !dragging) return;
    event.preventDefault();
    aimX = Core.clampAim(pointerX(event), currentRadius(), W);
  });

  canvas.addEventListener('pointerup', (event) => {
    if (blastDragging) {
      event.preventDefault();
      blastDragging = false;
      blastAim = pointerPoint(event);
      if (mechanicsController.detonateAt(blastAim, stars())) {
        liveStatus.textContent = `点爆成功，剩余${mechanicsController.blastCharges}次。`;
        updateHud();
      }
      updateBlastTool();
      return;
    }
    if (!dragging) return;
    event.preventDefault();
    dragging = false;
    if (currentType !== null) aimX = Core.clampAim(pointerX(event), currentRadius(), W);
    dropCurrent();
  });

  canvas.addEventListener('pointercancel', () => {
    dragging = false;
    blastDragging = false;
  });

  canvas.addEventListener('keydown', (event) => {
    if (event.code === 'ArrowLeft' || event.code === 'ArrowRight') {
      event.preventDefault();
      if (currentType !== null && phase === 'playing' && !mechanicsController.blastArmed) {
        const direction = event.code === 'ArrowLeft' ? -1 : 1;
        aimX = Core.clampAim(aimX + direction * 16, currentRadius(), W);
      }
    } else if (event.code === 'Space' || event.code === 'ArrowDown') {
      event.preventDefault();
      dropCurrent();
    }
  });

  document.addEventListener('keydown', (event) => {
    if (event.code === 'Escape' && mechanicsController.blastArmed) {
      event.preventDefault();
      mechanicsController.cancelBlast();
      blastDragging = false;
      updateBlastTool();
      return;
    }
    if (!campaign.root.hidden) {
      if (event.code === 'Escape') {
        event.preventDefault();
        campaign.close();
      }
      return;
    }
    if (!settingsPanel.hidden || !modePanel.hidden || !historyPanel.hidden) {
      if (event.code === 'Escape') {
        event.preventDefault();
        closePanels();
      }
      return;
    }
    if (event.code === 'KeyP' && !event.repeat) togglePause();
  });

  document.addEventListener('visibilitychange', () => {
    if (document.hidden && phase === 'playing') togglePause();
  });

  pauseButton.addEventListener('click', togglePause);
  blastTool.addEventListener('click', () => {
    if (phase !== 'playing' || mechanicsController.blastCharges <= 0) return;
    ensureAudio();
    const armed = mechanicsController.toggleBlast();
    if (armed) blastAim = { x: aimX, y: 360 };
    blastDragging = false;
    updateBlastTool();
    liveStatus.textContent = armed ? '点爆瞄准已开启，点击场内位置引爆。' : '已取消点爆瞄准。';
  });
  settingsButton.addEventListener('click', () => openPanel(settingsPanel, settingsClose));
  settingsClose.addEventListener('click', () => closePanels());
  modeButton.addEventListener('click', () => openPanel(modePanel, modeClose));
  modeFreeTab.addEventListener('click', () => {
    modeFreeTab.classList.add('active');
    modeFreeTab.setAttribute('aria-selected', 'true');
    modeCampaignTab.classList.remove('active');
    modeCampaignTab.setAttribute('aria-selected', 'false');
  });
  modeCampaignTab.addEventListener('click', openCampaignMap);
  modeClose.addEventListener('click', () => closePanels());
  historyButton.addEventListener('click', () => openPanel(historyPanel, historyClose));
  historyClose.addEventListener('click', () => closePanels());
  [settingsPanel, modePanel, historyPanel].forEach((panel) => {
    panel.addEventListener('click', (event) => {
      if (event.target === panel) closePanels();
    });
  });
  trajectorySetting.addEventListener('change', () => {
    changeSetting('showTrajectory', trajectorySetting.checked);
  });
  followSetting.addEventListener('change', () => {
    changeSetting('followLastDrop', followSetting.checked);
  });
  planksSetting.addEventListener('change', () => {
    changeSetting('planks', planksSetting.checked);
    createBars();
  });
  difficultyGroup.addEventListener('change', (event) => {
    if (event.target.name !== 'difficulty') return;
    changeDifficulty(event.target.value);
  });

  historyClear.addEventListener('click', () => {
    history = [];
    saveHistory(history);
    modeRecords = {};
    saveModeRecords(modeRecords);
    recentFilter = 'all';
    updateHud();
    renderRecords();
  });
  recordTabModes.addEventListener('click', () => setRecordTab('modes'));
  recordTabRecent.addEventListener('click', () => setRecordTab('recent'));
  settingsRestart.addEventListener('click', () => {
    restartGame();
    closePanels();
  });
  overlayAction.addEventListener('click', () => {
    if (phase === 'paused') {
      togglePause();
    } else if (phase === 'cleared') {
      if (campaignLevel !== null) {
        if (campaignLevel < Mechanics.CAMPAIGN_LEVELS.length) startCampaignLevel(campaignLevel + 1);
        else openCampaignMap();
        return;
      }
      target += runMode.target || SCORE_TARGET;
      phase = 'playing';
      overlay.hidden = true;
      lastFrame = performance.now();
      updateHud();
      updatePauseButton();
    } else {
      restartGame();
    }
  });
  overlaySecondary.addEventListener('click', () => {
    if (campaignLevel === null) return;
    if (phase === 'cleared' && campaignLevel === Mechanics.CAMPAIGN_LEVELS.length) restartGame();
    else openCampaignMap();
  });
  soundSetting.addEventListener('change', () => {
    soundEnabled = soundSetting.checked;
    if (soundEnabled) {
      ensureAudio();
      playTone(660, 0.1, 0.02, 'sine', 880);
    }
  });

  window.addEventListener('resize', resizeCanvas);
  if (typeof ResizeObserver === 'function') {
    new ResizeObserver(fitCanvas).observe(stage);
  }
  /**
   * 离开页面前保存当前局刷新出的最高分，避免中途刷新丢失纪录。
   * 只写最佳分，不虚增已结算的局数。
   */
  function persistLiveBest() {
    if (score <= 0) return;
    const key = currentRunKey();
    const existing = modeRecords[key];
    if (existing && score <= existing.best) return;
    modeRecords = Core.normalizeModeRecords({
      ...modeRecords,
      [key]: {
        best: score,
        plays: Math.max(1, existing?.plays || 0),
        lastAt: Date.now(),
        bestDifficulty: runDifficulty(),
      },
    });
    saveModeRecords(modeRecords);
  }

  window.addEventListener('beforeunload', persistLiveBest);
  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') persistLiveBest();
  });

  syncSettingsControls();
  renderRecords();
  restartGame();
  resizeCanvas();
  requestAnimationFrame(frame);
})();
