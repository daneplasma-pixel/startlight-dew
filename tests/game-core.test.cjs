const test = require('node:test');
const assert = require('node:assert/strict');

const {
  STAR_TYPES,
  STAR_COLORS,
  MAX_LEVEL,
  FINALE_BONUS,
  DEFAULT_SETTINGS,
  getStarType,
  scoreForMerge,
  randomDropStar,
  clampAim,
  normalizeSettings,
  getDifficulty,
  getMode,
  survivalDangerY,
  comboMultiplier,
  MODES,
  mergeImpulse,
  historyRecordKey,
  historyRecordLabel,
  normalizeModeRecords,
  mergeModeRecord,
  summarizeModeRecords,
  sampleBars,
  dangerLineY,
  resolveSpawnAim,
  createMergePlan,
  DangerTracker,
} = require('../game-core.js');

function star(colorId, level, overrides = {}) {
  const type = getStarType(colorId, level);
  return {
    label: 'fruit',
    colorId,
    level,
    mergeLock: false,
    circleRadius: type.radius,
    bornAt: 0,
    position: { x: 100, y: 100 },
    ...overrides,
  };
}

test('星光包含五种颜色，每色三级，共十五种', () => {
  assert.equal(STAR_TYPES.length, 15);
  assert.equal(STAR_COLORS.length, 5);
  assert.equal(new Set(STAR_TYPES.map((type) => type.id)).size, 15);
  for (const color of STAR_COLORS) {
    const levels = STAR_TYPES.filter((type) => type.colorId === color.colorId);
    assert.deepEqual(levels.map((type) => type.level), [0, 1, 2]);
    assert.deepEqual(levels.map((type) => type.displayLevel), [1, 2, 3]);
    assert.ok(levels[1].radius > levels[0].radius);
    assert.ok(levels[2].radius > levels[1].radius);
  }
  assert.ok(STAR_COLORS.some((color) => color.colorId === 'purple'));
});

test('同级颜色共享同一尺寸，颜色之间不会串级', () => {
  for (let level = 0; level <= MAX_LEVEL; level += 1) {
    const radii = STAR_COLORS.map((color) => getStarType(color.colorId, level).radius);
    assert.equal(new Set(radii).size, 1);
  }
  assert.equal(getStarType('blue', 0).colorId, 'blue');
  assert.equal(getStarType('blue', 1).colorId, 'blue');
  assert.equal(getStarType('pink', 2).colorId, 'pink');
});

test('掉落只产生五种颜色的一级星光', () => {
  assert.deepEqual(randomDropStar(() => 0).id, 'blue-1');
  assert.deepEqual(randomDropStar(() => 0.2).id, 'pink-1');
  assert.deepEqual(randomDropStar(() => 0.4).id, 'orange-1');
  assert.deepEqual(randomDropStar(() => 0.6).id, 'purple-1');
  assert.deepEqual(randomDropStar(() => 0.999999).id, 'teal-1');
  for (let index = 0; index < 200; index += 1) {
    assert.equal(randomDropStar().level, 0);
  }
});

test('普通合成逐级翻倍计分，三级不参与普通合成', () => {
  assert.equal(scoreForMerge(0), 2);
  assert.equal(scoreForMerge(1), 4);
  assert.equal(scoreForMerge(2), 0);
});

test('一级蓝加一级蓝合成二级蓝，颜色保持不变', () => {
  const a = star('blue', 0, { position: { x: 80, y: 120 } });
  const b = star('blue', 0, { position: { x: 120, y: 160 } });
  assert.deepEqual(createMergePlan(a, b), {
    colorId: 'blue',
    level: 1,
    x: 100,
    y: 140,
    score: 2,
    finale: false,
  });
});

test('二级粉加二级粉合成三级粉', () => {
  const plan = createMergePlan(star('pink', 1), star('pink', 1));
  assert.equal(plan.colorId, 'pink');
  assert.equal(plan.level, 2);
  assert.equal(plan.score, 4);
  assert.equal(plan.finale, false);
});

test('三级同色相碰即消除并给出额外奖励', () => {
  const a = star('pink', 2, { position: { x: 60, y: 200 } });
  const b = star('pink', 2, { position: { x: 140, y: 260 } });
  assert.deepEqual(createMergePlan(a, b), {
    colorId: 'pink',
    level: 2,
    x: 100,
    y: 230,
    score: FINALE_BONUS,
    finale: true,
  });
});

test('同色不同级、同级不同色、已锁定或非星光对象不能合成', () => {
  assert.equal(createMergePlan(star('blue', 0), star('blue', 1)), null);
  assert.equal(createMergePlan(star('blue', 0), star('pink', 0)), null);
  assert.equal(createMergePlan(star('orange', 1), star('teal', 1)), null);
  assert.equal(createMergePlan(star('blue', 0, { mergeLock: true }), star('blue', 0)), null);
  assert.equal(createMergePlan(star('blue', 0, { label: 'wall' }), star('blue', 0)), null);
  assert.equal(createMergePlan(null, star('blue', 0)), null);
});

test('瞄准位置保证星光完整留在摊位内', () => {
  assert.equal(clampAim(-20, 30, 420), 44);
  assert.equal(clampAim(410, 30, 420), 376);
  assert.equal(clampAim(200, 30, 420), 200);
});

test('越线宽限与缓冲时间符合降低难度的设定', () => {
  const tracker = new DangerTracker();
  assert.equal(tracker.graceMs, 2200);
  assert.equal(tracker.durationMs, 4500);
});

test('刚生成的星光越过警戒线不会立即触发倒计时', () => {
  const tracker = new DangerTracker({ graceMs: 1000, durationMs: 2500 });
  const body = star('blue', 0, { bornAt: 0, position: { x: 100, y: 90 } });
  const result = tracker.update([body], 500, 120);
  assert.equal(result.active, false);
  assert.equal(result.remainingMs, 2500);
  assert.equal(result.gameOver, false);
});

test('持续越线会耗尽倒计时，离开警戒线则恢复', () => {
  const tracker = new DangerTracker({ graceMs: 1000, durationMs: 2500 });
  const body = star('blue', 0, { bornAt: 0, position: { x: 100, y: 90 } });

  assert.equal(tracker.update([body], 1001, 120).active, true);
  assert.equal(tracker.update([body], 2001, 120).remainingMs, 1500);

  body.position.y = 200;
  const cleared = tracker.update([body], 2200, 120);
  assert.equal(cleared.active, false);
  assert.equal(cleared.remainingMs, 2500);

  body.position.y = 90;
  assert.equal(tracker.update([body], 2300, 120).remainingMs, 2500);
  assert.equal(tracker.update([body], 4801, 120).gameOver, true);
});

test('倒计时进入零后保持结束状态，重置后可开始新一局', () => {
  const tracker = new DangerTracker({ graceMs: 0, durationMs: 100 });
  const body = star('blue', 0, { position: { x: 100, y: 90 } });
  tracker.update([body], 0);
  assert.equal(tracker.update([body], 101).gameOver, true);
  assert.equal(tracker.update([], 200).gameOver, true);
  tracker.reset();
  assert.equal(tracker.update([], 201).gameOver, false);
});

test('轨迹显示与位置跟随默认都关闭，难度默认简单', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    showTrajectory: false,
    followLastDrop: false,
    planks: false,
    mode: 'classic',
    difficulty: 'easy',
  });
});

test('设置归一化只接受布尔值，损坏数据回退到默认关闭', () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings({ showTrajectory: true, followLastDrop: 'yes' }), {
    showTrajectory: true,
    followLastDrop: false,
    planks: false,
    mode: 'classic',
    difficulty: 'easy',
  });
  assert.deepEqual(normalizeSettings({ showTrajectory: 1, followLastDrop: true }), {
    showTrajectory: false,
    followLastDrop: true,
    planks: false,
    mode: 'classic',
    difficulty: 'easy',
  });
});

test('玩法默认经典，非法玩法回落，二十二种模式均可选择', () => {
  assert.equal(DEFAULT_SETTINGS.mode, 'classic');
  assert.equal(normalizeSettings({ mode: 'timed' }).mode, 'timed');
  assert.equal(normalizeSettings({ mode: 'nope' }).mode, 'classic');
  assert.deepEqual(Object.keys(MODES), [
    'classic', 'timed', 'precision', 'mono', 'survival', 'combo',
    'giant', 'blind', 'rain', 'rush', 'quest', 'gauntlet',
    'blackhole', 'pulse', 'blast', 'bomber', 'mines',
    'spinner', 'bumpers', 'rocks', 'gate', 'mixed',
  ]);
  assert.equal(getMode('timed').timeLimitMs, 90000);
  assert.equal(getMode('precision').dropLimit, 24);
  assert.deepEqual([...getMode('mono').colorPool], ['blue', 'pink']);
  assert.equal(getMode('survival').target, 0);
  assert.ok(getMode('combo').combo);
});

test('新增玩法各自具备独有规则', () => {
  assert.equal(getMode('giant').starScaleMul, 1.6);
  assert.ok(getMode('blind').blind);
  assert.equal(getMode('rain').autoDropMs, 1300);
  assert.equal(getMode('rush').timeLimitMs, 60000);
  assert.equal(getMode('rush').dropLimit, 20);
  assert.equal(getMode('quest').target, 0);
  assert.ok(getMode('quest').quest);
  assert.ok(getMode('gauntlet').forcesPlanks);
  assert.equal(getMode('unknown').key, 'classic');
});

test('机关玩法全部可独立选择', () => {
  const expected = {
    blackhole: ['blackhole'], pulse: ['pulse'], blast: ['blast'],
    bomber: ['bomber'], mines: ['mines'], spinner: ['spinner'],
    bumpers: ['bumpers'], rocks: ['rocks'], gate: ['gate'], mixed: [],
  };
  for (const [key, mechanics] of Object.entries(expected)) {
    assert.equal(getMode(key).key, key);
    assert.deepEqual(getMode(key).mechanics, mechanics);
  }
  assert.equal(getMode('blackhole').target, 260);
  assert.equal(getMode('pulse').target, 300);
  assert.equal(getMode('blast').target, 320);
  assert.equal(getMode('bomber').target, 300);
  assert.equal(getMode('mines').target, 300);
  assert.equal(getMode('spinner').target, 320);
  assert.equal(getMode('bumpers').target, 300);
  assert.equal(getMode('rocks').target, 320);
  assert.equal(getMode('gate').target, 320);
  assert.equal(getMode('mixed').target, 320);
});

test('双色模式只会掉出蓝粉两色', () => {
  const pool = getMode('mono').colorPool;
  for (let i = 0; i < 40; i += 1) {
    const star = randomDropStar(Math.random, pool);
    assert.ok(pool.includes(star.colorId), `掉出了 ${star.colorId}`);
  }
  const fallback = randomDropStar(() => 0, ['ghost']);
  assert.equal(fallback.level, 0);
});

test('生存警戒线随时间下压并封顶，连锁倍率递增且封顶', () => {
  assert.equal(survivalDangerY(0), 118);
  assert.ok(survivalDangerY(30000) > survivalDangerY(10000));
  assert.equal(survivalDangerY(999999), 470);
  assert.equal(comboMultiplier(0), 1);
  assert.equal(comboMultiplier(1), 1);
  assert.equal(comboMultiplier(2), 2);
  assert.ok(comboMultiplier(6) > comboMultiplier(2));
  assert.equal(comboMultiplier(999), 5);
});

test('难度默认简单，非法难度回落为简单', () => {
  assert.equal(DEFAULT_SETTINGS.difficulty, 'easy');
  assert.equal(normalizeSettings({}).difficulty, 'easy');
  assert.equal(normalizeSettings({ difficulty: 'hell' }).difficulty, 'hell');
  assert.equal(normalizeSettings({ difficulty: 'nightmare' }).difficulty, 'easy');
  assert.equal(normalizeSettings({ difficulty: null }).difficulty, 'easy');
  assert.equal(getDifficulty('unknown').key, 'easy');
});

test('难度递增时弹跳逐级缩减且始终为正', () => {
  const keys = ['easy', 'normal', 'hard', 'hell'];
  keys.forEach((key, index) => {
    assert.equal(getDifficulty(key).key, key);
    if (index === 0) return;
    assert.ok(
      getDifficulty(key).restitution < getDifficulty(keys[index - 1]).restitution,
      `${key} 的弹性应小于 ${keys[index - 1]}`,
    );
  });
  assert.ok(getDifficulty('hell').restitution > 0);
});

test('战绩键与标签区分自由玩法与闯关关卡', () => {
  assert.equal(historyRecordKey({ mode: 'classic' }), 'classic');
  assert.equal(historyRecordLabel({ mode: 'classic' }), '经典');
  assert.equal(historyRecordKey({ mode: 'campaign', level: 3 }), 'campaign:3');
  assert.equal(historyRecordLabel({ mode: 'campaign', level: 3 }), '第 3 关');
  assert.equal(historyRecordKey({ mode: 'unknown' }), 'classic');
  assert.equal(historyRecordKey({ mode: 'campaign' }), 'classic');
  assert.equal(historyRecordKey(null), 'classic');
});

test('模式战绩归一化丢弃损坏条目并限制取值', () => {
  assert.deepEqual(normalizeModeRecords(null), {});
  const records = normalizeModeRecords({
    classic: { best: 120, plays: 3, lastAt: 1700, bestDifficulty: 'hard' },
    'campaign:2': { best: -5, plays: 0, lastAt: 'x', bestDifficulty: 'nope' },
    ghost: { best: 10, plays: 1, lastAt: 100 },
    broken: null,
  });
  assert.deepEqual(Object.keys(records).sort(), ['campaign:2', 'classic']);
  assert.deepEqual(records.classic, { best: 120, plays: 3, lastAt: 1700, bestDifficulty: 'hard' });
  assert.deepEqual(records['campaign:2'], { best: 0, plays: 1, lastAt: 0, bestDifficulty: 'easy' });
});

test('模式战绩合并累计局数且只保留更高最佳分', () => {
  const first = mergeModeRecord({}, { mode: 'classic', score: 80, difficulty: 'easy', at: 100 });
  assert.deepEqual(first.classic, { best: 80, plays: 1, lastAt: 100, bestDifficulty: 'easy' });
  const second = mergeModeRecord(first, { mode: 'classic', score: 120, difficulty: 'hard', at: 200 });
  assert.deepEqual(second.classic, { best: 120, plays: 2, lastAt: 200, bestDifficulty: 'hard' });
  const third = mergeModeRecord(second, { mode: 'classic', score: 60, difficulty: 'hell', at: 300 });
  assert.deepEqual(third.classic, { best: 120, plays: 3, lastAt: 300, bestDifficulty: 'hard' });
  assert.deepEqual(first.classic.plays, 1);
  const campaign = mergeModeRecord(third, { mode: 'campaign', level: 4, score: 260, difficulty: 'normal', at: 400 });
  assert.deepEqual(campaign['campaign:4'], { best: 260, plays: 1, lastAt: 400, bestDifficulty: 'normal' });
});

test('模式战绩按最佳分排序并带上可读标签', () => {
  let records = mergeModeRecord({}, { mode: 'classic', score: 80, difficulty: 'easy', at: 100 });
  records = mergeModeRecord(records, { mode: 'timed', score: 150, difficulty: 'normal', at: 200 });
  records = mergeModeRecord(records, { mode: 'campaign', level: 2, score: 150, difficulty: 'easy', at: 300 });
  records = mergeModeRecord(records, { mode: 'mines', score: 40, difficulty: 'hell', at: 400 });
  const summary = summarizeModeRecords(records);
  assert.deepEqual(summary.map((item) => item.key), ['campaign:2', 'timed', 'classic', 'mines']);
  assert.equal(summary[0].label, '第 2 关');
  assert.equal(summary[1].label, '限时');
  assert.equal(summary[3].bestDifficulty, 'hell');
  assert.deepEqual(summarizeModeRecords(null), []);
});

test('合成上抛按难度递增、按等级收敛，简单难度完全不弹', () => {
  assert.equal(mergeImpulse(0, 'easy'), 0);
  assert.equal(mergeImpulse(2, 'easy'), 0);
  assert.ok(mergeImpulse(0, 'normal') > 0);
  assert.ok(mergeImpulse(0, 'hell') > mergeImpulse(0, 'hard'));
  assert.ok(mergeImpulse(0, 'hard') > mergeImpulse(0, 'normal'));
  ['normal', 'hard', 'hell'].forEach((key) => {
    assert.ok(mergeImpulse(0, key) > mergeImpulse(1, key));
    assert.ok(mergeImpulse(1, key) > mergeImpulse(2, key));
  });
  assert.ok(mergeImpulse(2, 'hell') < 1);
});

test('木条数量为普通 1、困难 2、地狱 3，简单或关闭时为 0', () => {
  assert.deepEqual(sampleBars('easy', 900, 420), []);
  assert.equal(sampleBars('normal', 900, 420).length, 1);
  assert.equal(sampleBars('hard', 900, 420).length, 2);
  assert.equal(sampleBars('hell', 900, 420).length, 3);
  assert.deepEqual(sampleBars('hell', 900, 420, false), []);
  assert.deepEqual(sampleBars('normal', 900, 420, false), []);
});

test('木条始终留在画布内且不超过宽度上限', () => {
  for (const key of ['normal', 'hard', 'hell']) {
    for (let time = 0; time <= 20000; time += 97) {
      sampleBars(key, time, 420).forEach((pose) => {
        assert.ok(pose.half * 2 <= 420 * 0.16 + 0.01, `${key} 木条过长`);
        assert.ok(pose.x - pose.half >= 0, `${key} 左端越界`);
        assert.ok(pose.x + pose.half <= 420, `${key} 右端越界`);
      });
    }
  }
});

test('木条随机游走而非固定周期，困难两根分轨，普通纵向固定', () => {
  const xs = new Set();
  const hellYs = new Set();
  for (let time = 0; time <= 20000; time += 97) {
    const pose = sampleBars('hell', time, 420)[0];
    xs.add(Math.round(pose.x));
    hellYs.add(Math.round(pose.y));
  }
  assert.ok(xs.size > 20, '木条横向应有足够多不同位置');
  assert.ok(hellYs.size > 20, '地狱木条应上下浮动');

  const normalYs = new Set();
  for (let time = 0; time <= 8000; time += 131) {
    normalYs.add(Math.round(sampleBars('normal', time, 420)[0].y));
  }
  assert.equal(normalYs.size, 1);

  const hardLanes = sampleBars('hard', 500, 420).map((pose) => Math.round(pose.y));
  assert.equal(new Set(hardLanes).size, 2);
});

test('警戒线随难度从起始位置压到各自下限', () => {
  assert.equal(dangerLineY('easy', 0.5), 118);
  assert.equal(dangerLineY('hell', 0), 118);
  assert.equal(dangerLineY('hell', 1), 286);
  assert.equal(dangerLineY('hell', 3), 286);
  assert.equal(dangerLineY('hell', -1), 118);
  assert.ok(dangerLineY('hell', 0.5) > dangerLineY('hard', 0.5));
  assert.ok(dangerLineY('hard', 0.5) > dangerLineY('normal', 0.5));
});

test('难度越高星体越大，地狱一行容纳的一级星少于简单', () => {
  const scales = ['easy', 'normal', 'hard', 'hell'].map((key) => getDifficulty(key).starScale);
  scales.forEach((value, index) => {
    if (index > 0) assert.ok(value > scales[index - 1]);
  });
  const base = getStarType('blue', 0).radius;
  const easyRow = Math.floor(420 / (base * 2 * getDifficulty('easy').starScale));
  const hellRow = Math.floor(420 / (base * 2 * getDifficulty('hell').starScale));
  assert.ok(hellRow < easyRow);
});

test('出生位置默认回到中央，开启跟随后沿用并限制上次位置', () => {
  assert.equal(resolveSpawnAim(false, 90, 22, 420), 210);
  assert.equal(resolveSpawnAim(true, 90, 22, 420), 90);
  assert.equal(resolveSpawnAim(true, -20, 22, 420), 36);
  assert.equal(resolveSpawnAim(true, 500, 22, 420), 384);
});
