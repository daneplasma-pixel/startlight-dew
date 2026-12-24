'use strict';

const STORAGE = Object.freeze({
  settings: 'starlight-settings-v1',
  campaign: 'starlight-campaign-v1',
  modeRecords: 'starlight-mode-records-v1',
  history: 'starlight-history-v1',
});

/**
 * 从微信同步存储读取并解析 JSON。
 * @param {object} wx 微信宿主接口。
 * @param {string} key 存储键。
 * @param {*} fallback 读取失败时的默认值。
 * @returns {*} 解析结果或默认值。
 */
function readStorage(wx, key, fallback) {
  try {
    const value = wx.getStorageSync(key);
    if (value === '' || value === null || value === undefined) return fallback;
    return typeof value === 'string' ? JSON.parse(value) : value;
  } catch {
    return fallback;
  }
}

/**
 * 将数据序列化后写入微信同步存储。
 * @param {object} wx 微信宿主接口。
 * @param {string} key 存储键。
 * @param {*} value 待保存数据。
 * @returns {boolean} 是否写入成功。
 */
function writeStorage(wx, key, value) {
  try {
    wx.setStorageSync(key, JSON.stringify(value));
    return true;
  } catch {
    return false;
  }
}

/** 管理闯关火线存档与线性解锁。 */
class CampaignStore {
  /**
   * @param {object} wx 微信宿主接口。
   * @param {object} mechanics 闯关规则模块。
   */
  constructor(wx, mechanics) {
    this.wx = wx;
    this.mechanics = mechanics;
    this.progress = this.load();
  }

  /**
   * 重新读取并归一化存档。
   * @returns {object} 当前闯关进度。
   */
  load() {
    this.progress = this.mechanics.normalizeCampaignProgress(
      readStorage(this.wx, STORAGE.campaign, null),
    );
    return this.progress;
  }

  /**
   * 返回指定关卡是否已解锁。
   * @param {number} levelNumber 关卡号。
   * @returns {boolean} 是否可进入。
   */
  isUnlocked(levelNumber) {
    return Number.isInteger(levelNumber)
      && levelNumber >= 1
      && levelNumber <= this.progress.unlocked;
  }

  /**
   * 记录通关、最佳分与下一关解锁。
   * @param {number} levelNumber 已通关关卡。
   * @param {number} score 本局得分。
   * @returns {object} 更新后的进度。
   */
  complete(levelNumber, score) {
    this.progress = this.mechanics.completeCampaignLevel(this.load(), levelNumber, score);
    writeStorage(this.wx, STORAGE.campaign, this.progress);
    return this.progress;
  }
}

/** 管理分模式战绩、最近对局与当前最佳分。 */
class RecordStore {
  /**
   * @param {object} wx 微信宿主接口。
   * @param {object} core 模式战绩规则模块。
   */
  constructor(wx, core) {
    this.wx = wx;
    this.core = core;
    this.records = core.normalizeModeRecords(readStorage(wx, STORAGE.modeRecords, null));
    this.history = this.readHistory();
  }

  /** 读取并过滤最近二十局记录。 */
  readHistory() {
    const raw = readStorage(this.wx, STORAGE.history, []);
    if (!Array.isArray(raw)) return [];
    return raw
      .filter((item) => Number.isFinite(item?.score) && Number.isFinite(item?.at))
      .map((item) => {
        const level = Number.isInteger(item.level) && item.level >= 1 && item.level <= 8
          ? item.level
          : null;
        return {
          score: Math.max(0, Math.floor(item.score)),
          difficulty: this.core.getDifficulty(item.difficulty).key,
          mode: level === null ? this.core.getMode(item.mode).key : 'campaign',
          at: item.at,
          ...(level === null ? {} : { level }),
        };
      })
      .slice(0, 20);
  }

  /**
   * 写入一局完整战绩。
   * @param {object} record 对局结果。
   * @returns {object} 更新后的分模式战绩表。
   */
  recordRun(record) {
    this.history = [record, ...this.history].slice(0, 20);
    this.records = this.core.mergeModeRecord(this.records, record);
    writeStorage(this.wx, STORAGE.history, this.history);
    writeStorage(this.wx, STORAGE.modeRecords, this.records);
    return this.records;
  }

  /**
   * 保存进行中对局刷新的最佳分，不增加局数。
   * @param {object} record 当前对局快照。
   */
  persistBest(record) {
    if (!Number.isFinite(record.score) || record.score <= 0) return;
    const key = this.core.historyRecordKey(record);
    const existing = this.records[key];
    if (existing && record.score <= existing.best) return;
    this.records = this.core.normalizeModeRecords({
      ...this.records,
      [key]: {
        best: Math.floor(record.score),
        plays: Math.max(1, existing?.plays || 0),
        lastAt: record.at,
        bestDifficulty: record.difficulty,
      },
    });
    writeStorage(this.wx, STORAGE.modeRecords, this.records);
  }

  /**
   * 返回排序后的模式汇总。
   * @returns {object[]} 模式最佳、局数与最近时间。
   */
  summary() {
    return this.core.summarizeModeRecords(this.records);
  }

  /** 清空模式战绩和最近对局，不影响闯关解锁。 */
  clear() {
    this.records = {};
    this.history = [];
    writeStorage(this.wx, STORAGE.history, []);
    writeStorage(this.wx, STORAGE.modeRecords, {});
  }
}

module.exports = { STORAGE, readStorage, writeStorage, CampaignStore, RecordStore };
