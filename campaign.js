(function attachCampaignController(root) {
  'use strict';

  const Core = root.MechanicsCore;
  const SVG_NS = 'http://www.w3.org/2000/svg';
  const NODE_POSITIONS = Object.freeze([
    { x: 48, y: 920 },
    { x: 27, y: 810 },
    { x: 59, y: 700 },
    { x: 73, y: 585 },
    { x: 43, y: 475 },
    { x: 24, y: 360 },
    { x: 51, y: 245 },
    { x: 73, y: 125 },
  ]);
  const DIFFICULTY_LABELS = Object.freeze({ easy: '简单', normal: '普通', hard: '困难', hell: '地狱' });
  const CHECK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="m5 12 4.2 4.2L19 6.8" fill="none" stroke="currentColor" stroke-width="2.8" stroke-linecap="round" stroke-linejoin="round"/></svg>';
  const LOCK_ICON = '<svg viewBox="0 0 24 24" aria-hidden="true"><rect x="5" y="10" width="14" height="11" rx="4" fill="none" stroke="currentColor" stroke-width="1.8"/><path d="M8 10V7a4 4 0 0 1 8 0v3" fill="none" stroke="currentColor" stroke-width="1.8" stroke-linecap="round"/></svg>';

  function mechanicIcon(key) {
    const paths = {
      blackhole: '<circle cx="12" cy="12" r="4" fill="currentColor"/><ellipse cx="12" cy="12" rx="10" ry="5" fill="none" stroke="currentColor" stroke-width="1.5" transform="rotate(-25 12 12)"/>',
      pulse: '<circle cx="12" cy="12" r="3.5" fill="currentColor"/><circle cx="12" cy="12" r="8" fill="none" stroke="currentColor" stroke-width="1.5" stroke-dasharray="3 3"/><path d="M12 1v3m0 16v3M1 12h3m16 0h3" stroke="currentColor" stroke-width="1.5" stroke-linecap="round"/>',
      blast: '<path d="m12 2 2 6 6-2-4 5 5 4-7 .2L15 22l-3-6-3 6-1-7-6 1 5-5-4-5 6 2Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
      bomber: '<circle cx="10" cy="14" r="7" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="m14 8 2-3 3 2m-1-2 2-2" fill="none" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
      mines: '<circle cx="12" cy="12" r="6" fill="none" stroke="currentColor" stroke-width="1.7"/><path d="M12 1v4m0 14v4M1 12h4m14 0h4M4.2 4.2l2.9 2.9m9.8 9.8 2.9 2.9m0-15.6-2.9 2.9M7.1 16.9l-2.9 2.9" stroke="currentColor" stroke-width="1.7" stroke-linecap="round"/>',
      spinner: '<path d="M4 17 20 7" stroke="currentColor" stroke-width="3" stroke-linecap="round"/><circle cx="12" cy="12" r="3" fill="currentColor"/><path d="M3 8c2-5 9-7 14-4m4 12c-2 5-9 7-14 4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round"/>',
      bumpers: '<circle cx="7" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="17" cy="8" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/><circle cx="12" cy="17" r="4" fill="none" stroke="currentColor" stroke-width="1.6"/>',
      rocks: '<path d="m3 17 2-8 6-3 4 4-2 8-6 2Zm11-2 2-6 5 2 1 7-5 3Z" fill="none" stroke="currentColor" stroke-width="1.5" stroke-linejoin="round"/>',
      gate: '<rect x="3" y="9" width="18" height="7" rx="3" fill="none" stroke="currentColor" stroke-width="1.6"/><path d="M7 5 4 2m0 0v4m0-4h4m9 17 3 3m0 0v-4m0 4h-4" fill="none" stroke="currentColor" stroke-width="1.4" stroke-linecap="round" stroke-linejoin="round"/>',
    };
    return `<svg viewBox="0 0 24 24" aria-hidden="true">${paths[key] || paths.rocks}</svg>`;
  }

  /** 管理八关星路地图、详情卡与本地闯关进度。 */
  class CampaignController {
    /**
     * @param {object} options 地图依赖与回调。
     * @param {HTMLElement} options.root 全屏星路根元素。
     * @param {object[]} options.levels 八关配置。
     * @param {(levelNumber: number) => void} options.onStart 开始挑战回调。
     * @param {() => void} options.onClose 关闭地图回调。
     */
    constructor({ root: screen, levels, onStart, onClose }) {
      this.root = screen;
      this.levels = levels;
      this.onStart = onStart;
      this.onClose = onClose;
      this.progress = this.loadProgress();
      this.selectedLevel = 1;
      this.nodesRoot = screen.querySelector('#campaign-nodes');
      this.routeBase = screen.querySelector('#campaign-route-base');
      this.routeLit = screen.querySelector('#campaign-route-lit');
      this.detail = screen.querySelector('#campaign-detail');
      this.closeButton = screen.querySelector('#campaign-close');
      this.startButton = screen.querySelector('#campaign-start');
      this.closeButton.addEventListener('click', () => this.close());
      this.startButton.addEventListener('click', () => {
        if (this.selectedLevel <= this.progress.unlocked) this.onStart(this.selectedLevel);
      });
      this.buildRoute();
    }

    /**
     * 打开地图并定位到最小已解锁未通关节点。
     */
    open() {
      this.progress = this.loadProgress();
      this.selectedLevel = this.currentLevel() || 8;
      this.root.hidden = false;
      this.render();
      this.closeButton.focus({ preventScroll: true });
      const current = this.currentLevel();
      if (current) {
        const reduceMotion = root.matchMedia('(prefers-reduced-motion: reduce)').matches;
        root.requestAnimationFrame(() => {
          this.nodesRoot.querySelector(`[data-level="${current}"]`)?.scrollIntoView({
            block: 'center',
            behavior: reduceMotion ? 'auto' : 'smooth',
          });
        });
      }
    }

    /** 关闭地图并通知主游戏恢复进入前状态。 */
    close() {
      if (this.root.hidden) return;
      this.root.hidden = true;
      this.onClose();
    }

    /**
     * 返回当前进度的防御性副本。
     * @returns {{unlocked: number, completed: number[], bestScores: Object<string, number>}} 闯关进度。
     */
    getProgress() {
      return {
        unlocked: this.progress.unlocked,
        completed: [...this.progress.completed],
        bestScores: { ...this.progress.bestScores },
      };
    }

    /**
     * 记录通关、解锁下一关并保留历史最佳成绩。
     * @param {number} levelNumber 关卡号。
     * @param {number} score 本次得分。
     * @returns {object} 更新后的闯关进度。
     */
    recordCompletion(levelNumber, score) {
      this.progress = Core.completeCampaignLevel(this.loadProgress(), levelNumber, score);
      this.saveProgress();
      this.selectedLevel = Math.min(8, levelNumber + 1);
      this.render();
      return this.getProgress();
    }

    /** 按当前存档重绘进度、路线、节点与详情卡。 */
    render() {
      if (this.selectedLevel > this.progress.unlocked) this.selectedLevel = this.currentLevel() || 8;
      const completedCount = this.progress.completed.length;
      this.root.classList.toggle('complete', completedCount === 8);
      this.root.querySelector('#campaign-progress-text').textContent = `${completedCount}/8`;
      this.root.querySelector('#campaign-progress-fill').style.width = `${completedCount / 8 * 100}%`;
      this.root.querySelector('#campaign-progress-track').setAttribute('aria-valuenow', String(completedCount));
      this.root.querySelector('#campaign-chapter-status').textContent = completedCount === 8
        ? '星路已全部点亮'
        : `已通关 ${completedCount}/8`;
      this.renderRoute();
      this.renderNodes();
      this.renderDetail();
    }

    loadProgress() {
      try {
        return Core.normalizeCampaignProgress(JSON.parse(root.localStorage.getItem(Core.CAMPAIGN_STORAGE_KEY) || 'null'));
      } catch {
        return Core.normalizeCampaignProgress(null);
      }
    }

    saveProgress() {
      try {
        root.localStorage.setItem(Core.CAMPAIGN_STORAGE_KEY, JSON.stringify(this.progress));
      } catch {
        return;
      }
    }

    currentLevel() {
      const current = this.levels.find((level) => (
        level.number <= this.progress.unlocked && !this.progress.completed.includes(level.number)
      ));
      return current?.number || null;
    }

    buildRoute() {
      this.routeBase.replaceChildren();
      this.routeLit.replaceChildren();
      const points = NODE_POSITIONS.map((point) => ({ x: point.x * 3.6, y: point.y }));
      const basePath = document.createElementNS(SVG_NS, 'path');
      basePath.setAttribute('d', points.map((point, index) => `${index === 0 ? 'M' : 'L'}${point.x} ${point.y}`).join(' '));
      basePath.setAttribute('class', 'campaign-route-base');
      this.routeBase.append(basePath);
      for (let index = 0; index < points.length - 1; index += 1) {
        const path = document.createElementNS(SVG_NS, 'path');
        path.setAttribute('d', `M${points[index].x} ${points[index].y} L${points[index + 1].x} ${points[index + 1].y}`);
        path.setAttribute('class', 'campaign-route-segment');
        path.dataset.segment = String(index + 1);
        this.routeLit.append(path);
      }
      for (let index = 0; index < 30; index += 1) {
        const star = document.createElementNS(SVG_NS, 'circle');
        star.setAttribute('cx', String(20 + (index * 83) % 320));
        star.setAttribute('cy', String(45 + (index * 137) % 920));
        star.setAttribute('r', String(index % 4 === 0 ? 2 : 1));
        star.setAttribute('class', 'campaign-sky-star');
        this.routeBase.append(star);
      }
    }

    renderRoute() {
      this.routeLit.querySelectorAll('[data-segment]').forEach((path) => {
        const fromLevel = Number(path.dataset.segment);
        path.classList.toggle('lit', this.progress.completed.includes(fromLevel));
      });
    }

    renderNodes() {
      this.nodesRoot.replaceChildren();
      const current = this.currentLevel();
      for (const level of this.levels) {
        const position = NODE_POSITIONS[level.number - 1];
        const done = this.progress.completed.includes(level.number);
        const unlocked = level.number <= this.progress.unlocked;
        const isCurrent = level.number === current;
        const button = document.createElement('button');
        button.type = 'button';
        button.className = `campaign-node ${done ? 'done' : isCurrent ? 'current' : unlocked ? 'unlocked' : 'locked'}`;
        button.classList.toggle('copy-left', position.x > 55);
        button.dataset.level = String(level.number);
        button.style.left = `${position.x}%`;
        button.style.top = `${position.y}px`;
        button.disabled = !unlocked;
        button.setAttribute('aria-label', `第${level.number}关 ${level.name}，${done ? '已通关' : isCurrent ? '当前关卡' : unlocked ? '已解锁' : '未解锁'}`);
        if (isCurrent) button.setAttribute('aria-current', 'step');
        const core = done ? CHECK_ICON : unlocked ? String(level.number) : LOCK_ICON;
        const best = done ? `<small>最佳 ${this.progress.bestScores[level.number] || 0}</small>` : '';
        button.innerHTML = `
          <span class="campaign-node-halo" aria-hidden="true"></span>
          <span class="campaign-node-core">${core}</span>
          ${isCurrent ? '<span class="campaign-current-badge">当前</span>' : ''}
          <span class="campaign-node-copy"><b>${level.name}</b><small>第 ${level.number} 关</small>${best}</span>
        `;
        button.addEventListener('click', () => {
          this.selectedLevel = level.number;
          this.renderNodes();
          this.renderDetail();
        });
        this.nodesRoot.append(button);
      }
    }

    renderDetail() {
      const level = Core.getCampaignLevel(this.selectedLevel);
      const done = this.progress.completed.includes(level.number);
      this.root.querySelector('#campaign-detail-number').textContent = `第 ${level.number} 关 · ${DIFFICULTY_LABELS[level.difficulty]}`;
      this.root.querySelector('#campaign-detail-name').textContent = level.name;
      this.root.querySelector('#campaign-detail-target').textContent = String(level.target);
      this.root.querySelector('#campaign-detail-best').textContent = done
        ? `最佳 ${this.progress.bestScores[level.number] || 0}`
        : '尚未通关';
      const mechanics = this.root.querySelector('#campaign-detail-mechanics');
      mechanics.replaceChildren();
      for (const key of level.mechanics) {
        const tag = document.createElement('span');
        tag.innerHTML = `${mechanicIcon(key)}<b>${Core.MECHANICS[key].label}</b>`;
        mechanics.append(tag);
      }
      this.startButton.textContent = done ? '再次挑战' : '开始挑战';
      this.startButton.setAttribute('aria-label', `${done ? '再次挑战' : '开始挑战'}第${level.number}关${level.name}`);
      this.detail.classList.toggle('done', done);
    }
  }

  root.CampaignController = CampaignController;
})(typeof globalThis !== 'undefined' ? globalThis : window);
