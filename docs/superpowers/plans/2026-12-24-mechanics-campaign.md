# 星光承露机关与闯关 Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development (recommended) or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** 在保留原有 12 个玩法的基础上，交付 9 个独立机关玩法、随机混合玩法和带专属星路地图的 8 关闯关。

**Architecture:** 纯函数规则放入独立 UMD 模块，Matter/Canvas 特殊物体由运行时控制器管理，闯关地图与存档由独立 UI 控制器管理。主游戏仅协调生效机制、投放、计分、危险线和结算，避免特殊物体侵入合成规则。

**Tech Stack:** 原生 HTML/CSS/JavaScript、Canvas、Matter.js、Node 内置 test runner、LocalStorage。

---

## 文件结构

- 新建 `mechanics-core.js`：机制、混合、黑洞、爆炸、机关姿态和闯关进度的纯规则。
- 新建 `mechanics.js`：特殊刚体与 Canvas 视觉的运行时控制器。
- 新建 `campaign.js`：全屏星路地图、详情卡与闯关 LocalStorage。
- 新建 `tests/mechanics-core.test.cjs`：所有新增纯规则测试。
- 修改 `game-core.js`：新增 10 个自由玩法配置。
- 修改 `game.js`：统一协调自由/混合/闯关、投放、工具、历史和结算。
- 修改 `index.html`：工具按钮、玩法页签、闯关地图、结算次按钮和脚本顺序。
- 修改 `styles.css`：机关工具、玩法页签、星路地图和响应式状态。

### Task 1: 扩展自由玩法配置

**Files:** `game-core.js`、`tests/game-core.test.cjs`

- [ ] 先把模式键断言改为 22 个，并新增 `blackhole/pulse/blast/bomber/mines/spinner/bumpers/rocks/gate/mixed` 的目标及 `mechanics` 断言。

```js
test('机关玩法全部可独立选择', () => {
  const expected = {
    blackhole: ['blackhole'], pulse: ['pulse'], blast: ['blast'],
    bomber: ['bomber'], mines: ['mines'], spinner: ['spinner'],
    bumpers: ['bumpers'], rocks: ['rocks'], gate: ['gate'], mixed: [],
  };
  for (const [key, mechanics] of Object.entries(expected)) {
    assert.equal(Core.getMode(key).key, key);
    assert.deepEqual(Core.getMode(key).mechanics, mechanics);
  }
  assert.equal(Core.getMode('blackhole').target, 260);
  assert.equal(Core.getMode('mixed').target, 320);
});
```

- [ ] 运行 `node --test tests/game-core.test.cjs`，确认新增断言因模式不存在而失败。
- [ ] 在 `MODES` 中逐一加入 10 个冻结配置，沿用现有 `timeLimitMs: 0/dropLimit: 0/colorPool: null/combo: false` 字段；`mixed.mechanics` 为空数组，实际组合在重开时生成。
- [ ] 再运行同一命令，预期原有与新增测试全部通过。

### Task 2: 纯机关与混合规则

**Files:** `mechanics-core.js`、`tests/mechanics-core.test.cjs`

- [ ] 新建测试，覆盖脉冲边界、黑洞吞噬、爆炸边界、每第六槽、混合数量与互斥、混合目标和机关安全区。

```js
test('脉冲与投放槽位边界稳定', () => {
  assert.equal(Mechanics.isPulseActive(0), true);
  assert.equal(Mechanics.isPulseActive(2999), true);
  assert.equal(Mechanics.isPulseActive(3000), false);
  assert.equal(Mechanics.isPulseActive(5000), true);
  assert.deepEqual([1, 5, 6, 7, 12].map(Mechanics.isBombSlot),
    [false, false, true, false, true]);
});

test('混合模式数量、目标和互斥正确', () => {
  for (const [difficulty, count, target] of [['easy', 2, 320], ['normal', 2, 320], ['hard', 3, 380], ['hell', 4, 440]]) {
    for (const random of [() => 0, () => 0.999999]) {
      const config = Mechanics.mixedConfig(difficulty, random);
      assert.equal(config.mechanics.length, count);
      assert.equal(config.target, target);
      assert.equal(config.mechanics.includes('blackhole') && config.mechanics.includes('pulse'), false);
      assert.equal(config.mechanics.includes('blast') && config.mechanics.includes('bomber'), false);
    }
  }
});
```

- [ ] 运行 `node --test tests/mechanics-core.test.cjs`，预期因模块不存在而失败。
- [ ] 创建 UMD 模块并导出 `MECHANICS/BLACK_HOLE/CAMPAIGN_LEVELS`，实现以下纯函数：

```js
function isPulseActive(elapsedMs) {
  const time = Math.max(0, Number.isFinite(elapsedMs) ? elapsedMs : 0);
  return time % 5000 < 3000;
}

function isBombSlot(slotNumber) {
  return Number.isInteger(slotNumber) && slotNumber > 0 && slotNumber % 6 === 0;
}

function isInBlast(point, center, radius) {
  if (!point || !center || !Number.isFinite(radius) || radius < 0) return false;
  return Math.hypot(point.x - center.x, point.y - center.y) <= radius;
}

function getMixedTarget(count) {
  return count === 4 ? 440 : count === 3 ? 380 : 320;
}
```

- [ ] 将设计文档中的 20 个混合组合写成冻结数组，`mixedConfig(difficulty, random)` 只从对应池选择并返回新数组；实现黑洞引力上限、核心判定和机关姿态计算，所有输入异常均返回零力、false 或安全默认姿态。
- [ ] 运行 `node --test tests/mechanics-core.test.cjs`，预期通过。

### Task 3: 闯关配置与存档纯规则

**Files:** `mechanics-core.js`、`tests/mechanics-core.test.cjs`

- [ ] 添加八关内容、损坏存档、线性解锁、重复通关和最佳成绩测试。

```js
test('通关更新不会丢失进度或降低最佳成绩', () => {
  const once = Mechanics.completeCampaignLevel(null, 1, 120);
  assert.equal(once.unlocked, 2);
  assert.deepEqual(once.completed, [1]);
  const replay = Mechanics.completeCampaignLevel(once, 1, 80);
  assert.equal(replay.bestScores['1'], 120);
  const next = Mechanics.completeCampaignLevel(replay, 2, 140);
  assert.equal(next.unlocked, 3);
  assert.deepEqual(next.completed, [1, 2]);
});

test('损坏闯关字段被归一化且进度不回退', () => {
  const progress = Mechanics.normalizeCampaignProgress({ unlocked: 0, completed: [1, 1, -1], bestScores: { 1: -5 } });
  assert.equal(progress.unlocked, 2);
  assert.deepEqual(progress.completed, [1]);
  assert.equal(progress.bestScores['1'], 0);
  assert.equal(Mechanics.normalizeCampaignProgress({ unlocked: 99 }).unlocked, 8);
});
```

- [ ] 运行测试并确认失败。
- [ ] 按设计写入八关冻结配置，完成 `getCampaignLevel/normalizeCampaignProgress/completeCampaignLevel`；归一化令 `unlocked` 同时保留输入解锁值与已完成最大关的下一关，限制在 1 到 8。
- [ ] 重跑测试，预期全部通过；再运行全部 Node 测试，确认原 28 项不回归。

### Task 4: Matter 机关运行时

**Files:** `mechanics.js`

- [ ] 创建 `MechanicsController` 构造器及公开方法文档，接口固定为：

```js
const controller = new MechanicsController({
  Matter,
  world,
  onRemoveStar(body, reason) {
    body.mergeLock = true;
    Matter.Composite.remove(world, body);
  },
});
controller.reset(['blackhole', 'spinner']);
controller.beforeStep(1000, stars);
controller.queueCollision(pair);
controller.afterStep(1016, stars);
controller.draw(ctx, 1016);
controller.drawOverlay(ctx, aimPoint);
```

- [ ] 实现 `reset` 的幂等清场：仅移除本控制器创建的 `mechanic/mine/bomb` 刚体，清空事件队列并恢复两次点爆次数。
- [ ] 实现黑洞施力、脉冲休眠、核心吞噬；实现旋阵和闸门的阻尼位置/角度更新、弹柱速度上限、石块静态碰撞体。
- [ ] 实现 `createBomb(x, y)` 和碰撞队列：炸弹任意有效碰撞触发一次半径 82 爆炸，地雷只响应星光并触发一次半径 74 爆炸。
- [ ] 实现点爆工具：`setBlastArmed/toggleBlast/cancelBlast/detonateAt`；无剩余次数时返回 false，成功爆炸才扣次数。
- [ ] 实现 Canvas 自绘黑洞、漩涡光圈、炸弹、地雷、旋阵、弹柱、石块、闸门和爆炸范围预览；所有坐标使用 420×680 逻辑坐标。
- [ ] 运行 `node --check mechanics.js`，预期通过；此任务不跳过浏览器物理验收。

### Task 5: 主游戏接入自由机制与混合模式

**Files:** `game.js`、`index.html`

- [ ] 在 Matter 初始化后创建控制器；碰撞事件同时调用 `queueCollision`，特殊移除统一设置 `mergeLock`、生成视觉效果并播放音效。
- [ ] 增加 `activeMechanics/dropSlot/blastArmed` 状态。重开时按以下顺序计算：自由模式配置、混合随机配置；闯关配置在后续任务复用同一入口。
- [ ] 投放槽从 1 开始；当前槽与下一槽通过 `MechanicsCore.isBombSlot` 判断是否绘制炸弹。实际投放炸弹时调用 `createBomb`，不添加图鉴，其余补星流程不变。
- [ ] 在主物理步中执行 `beforeStep → Engine.update → processMerges → afterStep → updateDanger`，确保被吞走或炸掉的合并锁定星光不再计分。
- [ ] 绘制顺序为背景、机关、星光、工具预览、既有特效；点爆瞄准时禁止普通投放，Escape 优先取消瞄准。
- [ ] 在画布左上新增 `#blast-tool` 和 `#blast-count`，只在生效机制含 `blast` 时显示；状态区显示混合机制与脉冲状态。
- [ ] 运行 `node --check game.js` 和全部 Node 测试，预期通过。

### Task 6: 闯关星路地图与存档 UI

**Files:** `campaign.js`、`index.html`、`styles.css`

- [ ] 新增全屏 `#campaign-screen`，包含返回、章节标题、`N/8`、进度条、星路容器和关卡详情卡；玩法弹窗增加自由/闯关页签。
- [ ] 创建 `CampaignController`，接口固定为 `open/close/render/getProgress/recordCompletion`；构造器接收 `onStart(levelNumber)` 和 `onClose()`，存储键固定为 `starlight-campaign-v1`。

```js
const campaign = new CampaignController({
  root: document.getElementById('campaign-screen'),
  levels: MechanicsCore.CAMPAIGN_LEVELS,
  onStart(levelNumber) { startCampaignLevel(levelNumber); },
  onClose() { closeCampaignMap(); },
});
```

- [ ] 星路创建 8 个真实按钮，状态为 `done/current/unlocked/locked`；已完成显示对勾与最佳分，当前显示光晕，锁定按钮禁用并显示锁。
- [ ] 用 SVG 折线路径连接节点，已通过线段点亮；当前节点调用 `scrollIntoView({ block: 'center' })`，减少动态效果偏好下不使用平滑滚动。
- [ ] 点击可用节点填充详情卡，点击“开始挑战”回调关卡号；完成记录后重绘进度、节点和路线。
- [ ] 完成星路、节点、锁、勋章、机制图标、详情卡和窄屏样式，不使用外部图片。

### Task 7: 闯关主循环、历史与结算

**Files:** `game.js`、`index.html`

- [ ] 增加 `campaignLevel` 状态；闯关期间所有难度读取使用关卡固定值，自由模式继续读取设置值。
- [ ] 闯关开始时生成统一 `runMode = { key: 'campaign', label: '第 N 关', target, mechanics, timeLimitMs: 0, dropLimit: 0, colorPool: null, combo: false }`。
- [ ] 达成目标后调用 `campaign.recordCompletion(level, score)`、记录历史并暂停物理；最终关显示章节完成。
- [ ] 结算卡增加 `#overlay-secondary`：非最终关主按钮为“下一关”、次按钮为“返回星路”；最终关主按钮“返回星路”、次按钮“再玩一次”；失败主按钮“重试本关”、次按钮“返回星路”。
- [ ] 历史读写保留可选 `level` 字段，文案显示 `闯关·第 N 关`；自由玩法记录不增加该字段。
- [ ] 地图打开/关闭纳入现有弹窗暂停恢复逻辑，开始新关时清理返回阶段并直接以 playing 状态重开。
- [ ] 运行 `node --check campaign.js`、`node --check game.js` 和全部 Node 测试，预期通过。

### Task 8: 浏览器验收与修正

**Files:** 以上实现文件；只修复实际验收发现的问题。

- [ ] 启动静态服务器，逐一通过真实玩法弹窗进入九个独立机制，验证可见、可碰撞、可移除且无控制台错误。
- [ ] 点爆验证两次计数、范围预览、取消和成功引爆；投弹验证第六槽预览和爆炸；地雷验证一次性。
- [ ] 混合模式验证当前难度对应数量、目标、状态区机制与实际机关一致。
- [ ] 闯关验证地图资源、进度、节点状态、当前定位、详情卡、失败重试、通关点亮、下一关和重载恢复。
- [ ] 复测设置、战绩、原 12 模式入口与投星/合成，运行 `node --check` 和全部 Node 测试。
- [ ] 运行 `git diff --check` 检查格式；不自动部署或推送，等待用户明确要求。
