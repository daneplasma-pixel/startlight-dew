const test = require('node:test');
const assert = require('node:assert/strict');

const Mechanics = require('../mechanics-core.js');

test('九种机关都有独立说明且黑洞尺寸固定', () => {
  assert.deepEqual(Object.keys(Mechanics.MECHANICS), [
    'blackhole', 'pulse', 'blast', 'bomber', 'mines',
    'spinner', 'bumpers', 'rocks', 'gate',
  ]);
  assert.deepEqual(Mechanics.BLACK_HOLE, {
    x: 210, y: 375, coreRadius: 24, gravityRadius: 180, maxForce: 0.0012,
  });
});

test('脉冲严格按三秒开启、两秒休眠循环', () => {
  assert.equal(Mechanics.isPulseActive(0), true);
  assert.equal(Mechanics.isPulseActive(2999), true);
  assert.equal(Mechanics.isPulseActive(3000), false);
  assert.equal(Mechanics.isPulseActive(4999), false);
  assert.equal(Mechanics.isPulseActive(5000), true);
  assert.equal(Mechanics.isPulseActive(-10), true);
  assert.equal(Mechanics.isPulseActive(NaN), true);
  assert.deepEqual(Mechanics.pulseStatus(2999), { active: true, remainingMs: 1 });
  assert.deepEqual(Mechanics.pulseStatus(3000), { active: false, remainingMs: 2000 });
  assert.deepEqual(Mechanics.pulseStatus(5000), { active: true, remainingMs: 3000 });
});

test('黑洞引力指向中心、近处更强且不越上限', () => {
  const center = { x: 210, y: 375 };
  const far = Mechanics.blackHoleForce({ x: 380, y: 375 }, 1);
  const near = Mechanics.blackHoleForce({ x: 245, y: 375 }, 1);
  assert.ok(far.x < 0);
  assert.equal(far.y, 0);
  assert.ok(Math.hypot(near.x, near.y) > Math.hypot(far.x, far.y));
  assert.ok(Math.hypot(near.x, near.y) <= Mechanics.BLACK_HOLE.maxForce);
  assert.deepEqual(Mechanics.blackHoleForce({ x: 400, y: 375 }, 1), { x: 0, y: 0 });
  assert.deepEqual(Mechanics.blackHoleForce(center, 1), { x: 0, y: 0 });
  assert.deepEqual(Mechanics.blackHoleForce(null, 1), { x: 0, y: 0 });
  assert.deepEqual(Mechanics.blackHoleForce({ x: 240, y: 375 }, -1), { x: 0, y: 0 });
});

test('黑洞核心只在开启时吞噬且包含边界', () => {
  assert.equal(Mechanics.isCoreCapture({ x: 234, y: 375 }, true), true);
  assert.equal(Mechanics.isCoreCapture({ x: 234.01, y: 375 }, true), false);
  assert.equal(Mechanics.isCoreCapture({ x: 210, y: 375 }, false), false);
  assert.equal(Mechanics.isCoreCapture(null, true), false);
});

test('速度向量限制保持方向并处理异常输入', () => {
  assert.deepEqual(Mechanics.limitVector({ x: 30, y: 40 }, 10), { x: 6, y: 8 });
  assert.deepEqual(Mechanics.limitVector({ x: 3, y: 4 }, 10), { x: 3, y: 4 });
  assert.deepEqual(Mechanics.limitVector({ x: NaN, y: 4 }, 10), { x: 0, y: 0 });
  assert.deepEqual(Mechanics.limitVector(null, 10), { x: 0, y: 0 });
});

test('爆炸范围包含边界且排除无效输入', () => {
  const center = { x: 100, y: 100 };
  assert.equal(Mechanics.isInBlast({ x: 188, y: 100 }, center, 88), true);
  assert.equal(Mechanics.isInBlast({ x: 188.01, y: 100 }, center, 88), false);
  assert.equal(Mechanics.isInBlast(center, center, 88), true);
  assert.equal(Mechanics.isInBlast(null, center, 88), false);
  assert.equal(Mechanics.isInBlast(center, center, -1), false);
});

test('每第六个投放槽固定为炸弹', () => {
  assert.deepEqual([1, 5, 6, 7, 12].map(Mechanics.isBombSlot),
    [false, false, true, false, true]);
  assert.equal(Mechanics.isBombSlot(0), false);
  assert.equal(Mechanics.isBombSlot(6.5), false);
});

test('混合模式数量、目标和互斥正确', () => {
  for (const [difficulty, count, target] of [['easy', 2, 320], ['normal', 2, 320], ['hard', 3, 380], ['hell', 4, 440]]) {
    for (const random of [() => 0, () => 0.999999]) {
      const config = Mechanics.mixedConfig(difficulty, random);
      assert.equal(config.mechanics.length, count);
      assert.equal(config.target, target);
      assert.equal(new Set(config.mechanics).size, count);
      assert.equal(config.mechanics.includes('blackhole') && config.mechanics.includes('pulse'), false);
      assert.equal(config.mechanics.includes('blast') && config.mechanics.includes('bomber'), false);
    }
  }
  assert.deepEqual(Mechanics.mixedConfig('easy', () => 0).mechanics, ['blackhole', 'spinner']);
  assert.equal(Mechanics.getMixedTarget(2), 320);
  assert.equal(Mechanics.getMixedTarget(3), 380);
  assert.equal(Mechanics.getMixedTarget(4), 440);
});

test('所有混合组合都来自人工校验池且不被外部修改', () => {
  const validPools = [Mechanics.MIXED_POOLS[2], Mechanics.MIXED_POOLS[3], Mechanics.MIXED_POOLS[4]];
  for (const [difficulty, count] of [['easy', 2], ['hard', 3], ['hell', 4]]) {
    for (let index = 0; index < 100; index += 1) {
      const config = Mechanics.mixedConfig(difficulty);
      assert.ok(validPools[count - 2].some((pool) => (
        pool.length === config.mechanics.length
        && pool.every((key) => config.mechanics.includes(key))
      )));
    }
  }
  const result = Mechanics.mixedConfig('easy', () => 0);
  result.mechanics.push('gate');
  assert.deepEqual(Mechanics.mixedConfig('easy', () => 0).mechanics, ['blackhole', 'spinner']);
});

test('机关安全槽位避开出生区且位于画布内', () => {
  const layout = Mechanics.MECHANIC_LAYOUT;
  assert.equal(layout.bumpers.length, 3);
  assert.equal(layout.rocks.length, 4);
  assert.equal(layout.mines.length, 3);
  for (const item of [...layout.bumpers, ...layout.rocks, ...layout.mines]) {
    assert.ok(item.x - item.radius >= 0);
    assert.ok(item.x + item.radius <= 420);
    assert.ok(item.y - item.radius >= 180);
    assert.ok(item.y + item.radius <= 680);
  }
});

test('旋阵和闸门运动确定、平滑且永不越界', () => {
  assert.deepEqual(Mechanics.spinnerPose(0), { x: 210, y: 300, half: 64, height: 12, angle: 0 });
  assert.deepEqual(Mechanics.spinnerPose(NaN), Mechanics.spinnerPose(0));
  assert.ok(Mechanics.spinnerPose(1000).angle > 0);
  assert.deepEqual(Mechanics.gatePose(0), { x: 85, y: 520, half: 55, height: 16 });
  assert.deepEqual(Mechanics.gatePose(NaN), Mechanics.gatePose(0));
  for (let time = 0; time <= 50000; time += 37) {
    const spinner = Mechanics.spinnerPose(time);
    const gate = Mechanics.gatePose(time);
    const extentX = Math.abs(Math.cos(spinner.angle)) * spinner.half + Math.abs(Math.sin(spinner.angle)) * spinner.height / 2;
    const extentY = Math.abs(Math.sin(spinner.angle)) * spinner.half + Math.abs(Math.cos(spinner.angle)) * spinner.height / 2;
    assert.ok(spinner.x - extentX >= 0 && spinner.x + extentX <= 420);
    assert.ok(spinner.y - extentY >= 180 && spinner.y + extentY <= 680);
    assert.ok(gate.x - gate.half >= 0 && gate.x + gate.half <= 420);
    assert.equal(gate.y, 520);
  }
});

test('八关采用固定难度、机制和目标并按线性顺序排列', () => {
  assert.equal(Mechanics.CAMPAIGN_STORAGE_KEY, 'starlight-campaign-v1');
  assert.equal(Mechanics.CAMPAIGN_LEVELS.length, 8);
  const expected = [
    ['初试机关', 'easy', ['spinner'], 180],
    ['弹力回廊', 'easy', ['bumpers', 'rocks'], 220],
    ['黑暗引力', 'normal', ['blackhole'], 220],
    ['脉冲闸门', 'normal', ['pulse', 'gate'], 240],
    ['雷区旋阵', 'normal', ['mines', 'spinner'], 260],
    ['轰炸引力', 'hard', ['bomber', 'blackhole'], 280],
    ['连环星阵', 'hard', ['blast', 'pulse', 'gate'], 300],
    ['星渊终局', 'hell', ['blackhole', 'mines', 'spinner', 'bumpers', 'gate'], 340],
  ];
  Mechanics.CAMPAIGN_LEVELS.forEach((level, index) => {
    const [name, difficulty, mechanics, target] = expected[index];
    assert.equal(level.number, index + 1);
    assert.equal(level.name, name);
    assert.equal(level.difficulty, difficulty);
    assert.deepEqual(level.mechanics, mechanics);
    assert.equal(level.target, target);
  });
  assert.equal(Mechanics.getCampaignLevel(3).name, '黑暗引力');
  assert.equal(Mechanics.getCampaignLevel(0).number, 1);
  assert.equal(Mechanics.getCampaignLevel(99).number, 1);
  assert.equal(Mechanics.getCampaignLevel('bad').number, 1);
});

test('空存档和损坏闯关字段都回退到安全进度', () => {
  assert.deepEqual(Mechanics.normalizeCampaignProgress(null), {
    unlocked: 1, completed: [], bestScores: {},
  });
  const progress = Mechanics.normalizeCampaignProgress({
    unlocked: 0,
    completed: [1, 1, -1, 2.5, '3'],
    bestScores: { 1: -5, 2: '90', 9: 100 },
  });
  assert.equal(progress.unlocked, 2);
  assert.deepEqual(progress.completed, [1]);
  assert.equal(progress.bestScores['1'], 0);
  assert.deepEqual(progress.bestScores['2'], undefined);
  assert.deepEqual(progress.bestScores['9'], undefined);
  assert.equal(Mechanics.normalizeCampaignProgress({ unlocked: 99 }).unlocked, 8);
  assert.equal(Mechanics.normalizeCampaignProgress({ unlocked: 1, completed: [8] }).unlocked, 8);
});

test('通关更新不会丢失进度或降低最佳成绩', () => {
  const once = Mechanics.completeCampaignLevel(null, 1, 120);
  assert.equal(once.unlocked, 2);
  assert.deepEqual(once.completed, [1]);
  const replay = Mechanics.completeCampaignLevel(once, 1, 80);
  assert.equal(replay.bestScores['1'], 120);
  assert.equal(replay.unlocked, 2);
  const improved = Mechanics.completeCampaignLevel(replay, 1, 160);
  assert.equal(improved.bestScores['1'], 160);
  const next = Mechanics.completeCampaignLevel(improved, 2, 140);
  assert.equal(next.unlocked, 3);
  assert.deepEqual(next.completed, [1, 2]);
  assert.equal(next.bestScores['2'], 140);
});

test('未解锁或非法关卡不能越权写入进度', () => {
  const initial = Mechanics.normalizeCampaignProgress(null);
  assert.deepEqual(Mechanics.completeCampaignLevel(initial, 8, 999), initial);
  assert.deepEqual(Mechanics.completeCampaignLevel(initial, -1, 999), initial);
  const completed = Mechanics.completeCampaignLevel(initial, 1, 20);
  assert.deepEqual(Mechanics.completeCampaignLevel(completed, 3, 999), completed);
});
