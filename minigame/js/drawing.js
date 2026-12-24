'use strict';

const PALETTE = Object.freeze({
  cream: '#FFF9EC',
  paper: '#FFFDF7',
  ink: '#6F4E35',
  muted: '#A17E5D',
  gold: '#D7A24A',
  line: '#E9D6B4',
  peach: '#F5B579',
  accent: '#C9824E',
});

/**
 * 建立兼容微信画布的圆角矩形路径。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {number} x 左上角横坐标。
 * @param {number} y 左上角纵坐标。
 * @param {number} width 宽度。
 * @param {number} height 高度。
 * @param {number} radius 圆角半径。
 */
function roundedRect(context, x, y, width, height, radius) {
  const r = Math.max(0, Math.min(radius, width / 2, height / 2));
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

/**
 * 绘制四角星光。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {number} x 中心横坐标。
 * @param {number} y 中心纵坐标。
 * @param {number} size 星光半径。
 * @param {string} color 填充颜色。
 */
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

/** 创建带轻微圆角的五角星路径。 */
function starPath(context, outer, inner) {
  const points = [];
  for (let index = 0; index < 10; index += 1) {
    const angle = -Math.PI / 2 + index * Math.PI / 5;
    const radius = index % 2 === 0 ? outer : inner;
    points.push({ x: Math.cos(angle) * radius, y: Math.sin(angle) * radius });
  }
  context.beginPath();
  points.forEach((point, index) => {
    const previous = points[(index + points.length - 1) % points.length];
    const next = points[(index + 1) % points.length];
    const trim = index % 2 === 0 ? 0.24 : 0.13;
    const entry = {
      x: point.x + (previous.x - point.x) * trim,
      y: point.y + (previous.y - point.y) * trim,
    };
    const exit = {
      x: point.x + (next.x - point.x) * trim,
      y: point.y + (next.y - point.y) * trim,
    };
    if (index === 0) context.moveTo(entry.x, entry.y);
    else context.lineTo(entry.x, entry.y);
    context.quadraticCurveTo(point.x, point.y, exit.x, exit.y);
  });
  context.closePath();
}

/**
 * 绘制奶油色玻璃星光，等级由内部星纹区分。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {object} type 星光颜色与等级配置。
 * @param {number} x 中心横坐标。
 * @param {number} y 中心纵坐标。
 * @param {number} radius 碰撞半径。
 * @param {number} [rotation=0] 旋转角度。
 */
function drawStar(context, type, x, y, radius, rotation = 0) {
  if (!type || radius <= 0) return;
  const outer = radius * 0.76;
  context.save();
  context.translate(x, y);
  context.rotate(rotation);

  const shell = context.createRadialGradient(-radius * 0.35, -radius * 0.4, 1, 0, 0, radius);
  shell.addColorStop(0, 'rgba(255,255,255,.48)');
  shell.addColorStop(0.65, 'rgba(255,255,255,.13)');
  shell.addColorStop(1, 'rgba(255,255,255,.34)');
  context.fillStyle = shell;
  context.beginPath();
  context.arc(0, 0, radius, 0, Math.PI * 2);
  context.fill();

  const fill = context.createLinearGradient(0, -outer, 0, outer);
  fill.addColorStop(0, type.light);
  fill.addColorStop(0.34, type.color);
  fill.addColorStop(1, type.deep);
  context.fillStyle = fill;
  starPath(context, outer, outer * 0.55);
  context.fill();
  context.strokeStyle = 'rgba(255,255,255,.62)';
  context.lineWidth = Math.max(1, radius * 0.035);
  context.stroke();

  if (type.level > 0) {
    context.globalAlpha = type.level === 1 ? 0.7 : 0.82;
    context.strokeStyle = '#FFFDF5';
    context.lineWidth = Math.max(1.2, radius * 0.055);
    starPath(context, outer * 0.43, outer * 0.23);
    if (type.level === 1) context.fillStyle = type.light;
    if (type.level === 1) context.fill();
    context.stroke();
    context.globalAlpha = 1;
  }

  context.fillStyle = 'rgba(255,255,255,.72)';
  context.beginPath();
  context.arc(-radius * 0.28, -radius * 0.34, Math.max(1.4, radius * 0.1), 0, Math.PI * 2);
  context.fill();
  drawGlint(context, radius * 0.43, -radius * 0.4, radius * 0.1, 'rgba(255,255,255,.9)');
  context.strokeStyle = 'rgba(255,255,255,.6)';
  context.lineWidth = Math.max(1, radius * 0.018);
  context.beginPath();
  context.arc(0, 0, radius - 0.6, 0, Math.PI * 2);
  context.stroke();
  context.restore();
}

/**
 * 绘制整屏奶油色背景与缓慢闪烁的星尘。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {number} width 屏幕宽度。
 * @param {number} height 屏幕高度。
 * @param {number} now 当前时间戳。
 */
function drawScreenBackground(context, width, height, now) {
  const sky = context.createLinearGradient(0, 0, 0, height);
  sky.addColorStop(0, '#FFFEF9');
  sky.addColorStop(0.5, PALETTE.cream);
  sky.addColorStop(1, '#F8E8CA');
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
  for (let index = 0; index < 28; index += 1) {
    const x = 12 + (index * 83) % Math.max(20, width - 24);
    const y = 18 + (index * 137) % Math.max(30, height - 36);
    const alpha = 0.12 + (Math.sin(now * 0.0015 + index) + 1) * 0.08;
    drawGlint(context, x, y, index % 4 === 0 ? 2.6 : 1.5, `rgba(211,164,88,${alpha})`);
  }
}

/**
 * 绘制可复用的 Canvas 按钮。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {{x:number,y:number,width:number,height:number}} rect 按钮区域。
 * @param {string} label 按钮文字。
 * @param {object} [options] 按钮样式。
 */
function drawButton(context, rect, label, options = {}) {
  const {
    primary = false,
    disabled = false,
    selected = false,
    fontSize = 16,
  } = options;
  context.save();
  context.globalAlpha = disabled ? 0.45 : 1;
  roundedRect(context, rect.x, rect.y, rect.width, rect.height, Math.min(18, rect.height / 2));
  context.fillStyle = primary ? '#D89A55' : selected ? '#F4DEB7' : '#FFFCF4';
  context.fill();
  context.strokeStyle = primary ? '#C88849' : selected ? '#D3A65F' : '#E5CFAB';
  context.lineWidth = 1.2;
  context.stroke();
  context.fillStyle = primary ? '#FFFDF8' : PALETTE.ink;
  context.font = `600 ${fontSize}px sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 1);
  context.restore();
}

/**
 * 将过长文字裁成带省略号的单行。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {string} text 原始文字。
 * @param {number} maxWidth 最大像素宽度。
 * @returns {string} 可绘制的文字。
 */
function ellipsize(context, text, maxWidth) {
  const value = String(text);
  if (context.measureText(value).width <= maxWidth) return value;
  let result = value;
  while (result.length > 1 && context.measureText(`${result}…`).width > maxWidth) {
    result = result.slice(0, -1);
  }
  return `${result}…`;
}

module.exports = {
  PALETTE,
  roundedRect,
  drawGlint,
  drawStar,
  drawScreenBackground,
  drawButton,
  ellipsize,
};
