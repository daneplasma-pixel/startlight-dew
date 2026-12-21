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

test('星光包含四种颜色，每色三级，共十二种', () => {
  assert.equal(STAR_TYPES.length, 12);
  assert.equal(STAR_COLORS.length, 4);
  assert.equal(new Set(STAR_TYPES.map((type) => type.id)).size, 12);
  for (const color of STAR_COLORS) {
    const levels = STAR_TYPES.filter((type) => type.colorId === color.colorId);
    assert.deepEqual(levels.map((type) => type.level), [0, 1, 2]);
    assert.deepEqual(levels.map((type) => type.displayLevel), [1, 2, 3]);
    assert.ok(levels[1].radius > levels[0].radius);
    assert.ok(levels[2].radius > levels[1].radius);
  }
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

test('掉落只产生四种颜色的一级星光', () => {
  assert.deepEqual(randomDropStar(() => 0).id, 'blue-1');
  assert.deepEqual(randomDropStar(() => 0.25).id, 'pink-1');
  assert.deepEqual(randomDropStar(() => 0.5).id, 'orange-1');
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

test('轨迹显示与位置跟随默认都关闭', () => {
  assert.deepEqual({ ...DEFAULT_SETTINGS }, {
    showTrajectory: false,
    followLastDrop: false,
  });
});

test('设置归一化只接受布尔值，损坏数据回退到默认关闭', () => {
  assert.deepEqual(normalizeSettings(null), { ...DEFAULT_SETTINGS });
  assert.deepEqual(normalizeSettings({ showTrajectory: true, followLastDrop: 'yes' }), {
    showTrajectory: true,
    followLastDrop: false,
  });
  assert.deepEqual(normalizeSettings({ showTrajectory: 1, followLastDrop: true }), {
    showTrajectory: false,
    followLastDrop: true,
  });
});

test('出生位置默认回到中央，开启跟随后沿用并限制上次位置', () => {
  assert.equal(resolveSpawnAim(false, 90, 22, 420), 210);
  assert.equal(resolveSpawnAim(true, 90, 22, 420), 90);
  assert.equal(resolveSpawnAim(true, -20, 22, 420), 36);
  assert.equal(resolveSpawnAim(true, 500, 22, 420), 384);
});
