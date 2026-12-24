'use strict';

const Matter = require('./vendor/matter.min.js');
const Core = require('./js/game-core.js');
const Mechanics = require('./js/mechanics-core.js');
const MechanicsController = require('./js/mechanics.js');
const StarlightRuntime = require('./js/runtime.js');

const host = typeof wx !== 'undefined' ? wx : globalThis.wx;
if (!host) throw new Error('缺少微信小游戏运行环境');

const app = new StarlightRuntime({
  wx: host,
  Matter,
  Core,
  Mechanics,
  MechanicsController,
});
app.start();

module.exports = app;
