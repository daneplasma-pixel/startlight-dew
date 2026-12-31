'use strict';

const PALETTE = Object.freeze({
  cream: '#FFF9EC',
  paper: '#FFFDF7',
  ink: '#3B2A22',
  cocoa: '#6E4C38',
  brown: '#6B4A2B',
  muted: '#A98F76',
  gold: '#E0AB45',
  line: '#EFDFBD',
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
  const r = Math.max(0, Math.min(radius, Math.abs(width) / 2, Math.abs(height) / 2));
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

/** 创建与网页版一致的手绘圆角五角星路径。 */
function starPath(context, outer, inner, rotation = -Math.PI / 2) {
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

/** 将十六进制颜色转换为 rgba。 */
function hexAlpha(hex, alpha) {
  const value = hex.replace('#', '');
  const red = Number.parseInt(value.slice(0, 2), 16);
  const green = Number.parseInt(value.slice(2, 4), 16);
  const blue = Number.parseInt(value.slice(4, 6), 16);
  return `rgba(${red},${green},${blue},${alpha})`;
}

/**
 * 绘制网页版玻璃星光：外壳、裁切渐变、内部星纹和多层柔光。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {object} type 星光颜色与等级配置。
 * @param {number} x 中心横坐标。
 * @param {number} y 中心纵坐标。
 * @param {number} radius 碰撞半径。
 * @param {number} [rotation=0] 旋转角度。
 * @param {boolean} [preview=false] 是否省略外部闪点。
 */
function drawStar(context, type, x, y, radius, rotation = 0, preview = false) {
  if (!type || radius <= 0) return;
  const r = radius;
  const outer = r * 0.76;
  const inner = outer * 0.56;
  context.save();
  context.translate(x, y);
  context.rotate(rotation);

  const shell = context.createRadialGradient(-r * 0.3, -r * 0.36, r * 0.02, 0, 0, r);
  shell.addColorStop(0, 'rgba(255,255,255,.3)');
  shell.addColorStop(0.46, 'rgba(255,255,255,.12)');
  shell.addColorStop(0.8, 'rgba(244,240,232,.08)');
  shell.addColorStop(1, 'rgba(255,255,255,.26)');
  context.fillStyle = shell;
  context.beginPath();
  context.arc(0, 0, r, 0, Math.PI * 2);
  context.fill();

  context.save();
  starPath(context, outer, inner);
  context.clip();
  const body = context.createLinearGradient(0, -outer * 1.05, 0, outer * 1.05);
  body.addColorStop(0, type.light);
  body.addColorStop(0.3, type.color);
  body.addColorStop(0.88, type.color);
  body.addColorStop(1, type.deep);
  context.fillStyle = body;
  context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

  const deepWash = context.createRadialGradient(outer * 0.58, outer * 0.2, 0, outer * 0.58, outer * 0.2, outer * 0.86);
  deepWash.addColorStop(0, hexAlpha(type.deep, 0.34));
  deepWash.addColorStop(1, hexAlpha(type.deep, 0));
  context.fillStyle = deepWash;
  context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);
  const paleWash = context.createRadialGradient(-outer * 0.6, outer * 0.24, 0, -outer * 0.6, outer * 0.24, outer * 0.78);
  paleWash.addColorStop(0, hexAlpha(type.light, 0.3));
  paleWash.addColorStop(1, hexAlpha(type.light, 0));
  context.fillStyle = paleWash;
  context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);

  const puff = context.createRadialGradient(
    -outer * 0.28, -outer * 0.36, 0,
    -outer * 0.28, -outer * 0.36, outer * 0.66,
  );
  puff.addColorStop(0, 'rgba(255,255,255,.88)');
  puff.addColorStop(0.3, 'rgba(255,255,255,.46)');
  puff.addColorStop(0.62, 'rgba(255,255,255,.14)');
  puff.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = puff;
  context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);
  const lowerGlow = context.createRadialGradient(outer * 0.12, outer * 0.64, 0, outer * 0.12, outer * 0.64, outer * 0.62);
  lowerGlow.addColorStop(0, hexAlpha(type.light, 0.32));
  lowerGlow.addColorStop(1, hexAlpha(type.light, 0));
  context.fillStyle = lowerGlow;
  context.fillRect(-outer * 1.4, -outer * 1.4, outer * 2.8, outer * 2.8);
  context.restore();

  starPath(context, outer, inner);
  context.strokeStyle = 'rgba(255,255,255,.5)';
  context.lineWidth = r * 0.028;
  context.stroke();
  if (type.level > 0) {
    const hollowOuter = outer * 0.44;
    const hollowInner = hollowOuter * 0.56;
    context.save();
    const hollowFill = context.createLinearGradient(0, -hollowOuter, 0, hollowOuter);
    hollowFill.addColorStop(0, hexAlpha(type.light, type.level === 2 ? 0.38 : 0.9));
    hollowFill.addColorStop(1, type.level === 2 ? 'rgba(255,253,245,.28)' : hexAlpha(type.light, 1));
    context.fillStyle = hollowFill;
    context.globalAlpha = type.level === 1 ? 0.66 : 0.82;
    starPath(context, hollowOuter, hollowInner);
    context.fill();
    context.globalAlpha = 0.75;
    context.strokeStyle = 'rgba(255,255,255,.8)';
    context.lineWidth = r * 0.022;
    context.stroke();
    context.restore();
  }

  const crescent = context.createRadialGradient(-r * 0.34, -r * 0.4, r * 0.62, -r * 0.34, -r * 0.4, r * 0.98);
  crescent.addColorStop(0, 'rgba(255,255,255,0)');
  crescent.addColorStop(0.7, 'rgba(255,255,255,.26)');
  crescent.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = crescent;
  context.beginPath();
  context.arc(0, 0, r, 0, Math.PI * 2);
  context.fill();
  const reflection = context.createRadialGradient(r * 0.42, r * 0.5, 0, r * 0.42, r * 0.5, r * 0.4);
  reflection.addColorStop(0, 'rgba(255,255,255,.28)');
  reflection.addColorStop(1, 'rgba(255,255,255,0)');
  context.fillStyle = reflection;
  context.beginPath();
  context.arc(0, 0, r, 0, Math.PI * 2);
  context.fill();
  context.strokeStyle = 'rgba(255,255,255,.62)';
  context.lineWidth = Math.max(1, r * 0.018);
  context.beginPath();
  context.arc(0, 0, r - 0.5, 0, Math.PI * 2);
  context.stroke();
  if (!preview) drawGlint(context, r * 0.46, -r * 0.4, r * 0.11, 'rgba(255,255,255,.85)');
  context.restore();
}

/**
 * 绘制外层奶油背景与细碎星尘。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {number} width 屏幕宽度。
 * @param {number} height 屏幕高度。
 * @param {number} now 当前时间戳。
 */
function drawScreenBackground(context, width, height, now) {
  const sky = context.createLinearGradient(0, 0, width, height);
  sky.addColorStop(0, '#FBF3E2');
  sky.addColorStop(1, '#F4E6CB');
  context.fillStyle = sky;
  context.fillRect(0, 0, width, height);
  const glow = context.createRadialGradient(width * 0.18, height * 0.1, 0, width * 0.18, height * 0.1, width * 0.75);
  glow.addColorStop(0, 'rgba(255,253,244,.9)');
  glow.addColorStop(1, 'rgba(255,253,244,0)');
  context.fillStyle = glow;
  context.fillRect(0, 0, width, height);
  for (let index = 0; index < 22; index += 1) {
    const x = 10 + (index * 83) % Math.max(20, width - 20);
    const y = 16 + (index * 137) % Math.max(30, height - 32);
    const alpha = 0.08 + (Math.sin(now * 0.0015 + index) + 1) * 0.05;
    drawGlint(context, x, y, index % 4 === 0 ? 2.2 : 1.2, `rgba(199,168,112,${alpha})`);
  }
}

/**
 * 绘制奶油渐变玻璃卡片。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {{x:number,y:number,width:number,height:number}} rect 卡片区域。
 * @param {object} [options] 圆角与阴影配置。
 */
function drawGlassCard(context, rect, options = {}) {
  const { radius = 24, shadow = true, border = '#EFDFBD' } = options;
  context.save();
  if (shadow) {
    context.shadowColor = 'rgba(85,57,24,.18)';
    context.shadowBlur = 24;
    context.shadowOffsetY = 10;
  }
  const fill = context.createLinearGradient(0, rect.y, 0, rect.y + rect.height);
  fill.addColorStop(0, '#FFFEF9');
  fill.addColorStop(1, '#FFF7E8');
  context.fillStyle = fill;
  roundedRect(context, rect.x, rect.y, rect.width, rect.height, radius);
  context.fill();
  context.shadowColor = 'transparent';
  context.strokeStyle = border;
  context.lineWidth = 1.2;
  context.stroke();
  context.strokeStyle = 'rgba(255,255,255,.8)';
  context.lineWidth = 1;
  context.beginPath();
  context.moveTo(rect.x + radius, rect.y + 1.5);
  context.lineTo(rect.x + rect.width - radius, rect.y + 1.5);
  context.stroke();
  context.restore();
}

/**
 * 绘制线性 UI 图标。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {string} name 图标名称。
 * @param {number} x 中心横坐标。
 * @param {number} y 中心纵坐标。
 * @param {number} size 图标尺寸。
 * @param {string} [color=#8A6142] 线条颜色。
 */
function drawIcon(context, name, x, y, size, color = '#8A6142') {
  const s = size / 24;
  context.save();
  context.translate(x - size / 2, y - size / 2);
  context.scale(s, s);
  context.strokeStyle = color;
  context.fillStyle = color;
  context.lineWidth = 1.8 / s;
  context.lineCap = 'round';
  context.lineJoin = 'round';
  context.beginPath();
  if (name === 'settings') {
    context.moveTo(5, 4); context.lineTo(5, 8); context.moveTo(5, 12); context.lineTo(5, 20);
    context.moveTo(12, 4); context.lineTo(12, 14); context.moveTo(12, 18); context.lineTo(12, 20);
    context.moveTo(19, 4); context.lineTo(19, 6); context.moveTo(19, 10); context.lineTo(19, 20);
    context.moveTo(2, 8); context.lineTo(8, 8); context.moveTo(9, 14); context.lineTo(15, 14);
    context.moveTo(16, 6); context.lineTo(22, 6); context.moveTo(16, 10); context.lineTo(22, 10);
  } else if (name === 'pause') {
    context.moveTo(8.5, 5); context.lineTo(8.5, 19); context.moveTo(15.5, 5); context.lineTo(15.5, 19);
    context.lineWidth = 2.4 / s;
  } else if (name === 'play') {
    context.moveTo(8, 5); context.lineTo(19, 12); context.lineTo(8, 19); context.closePath();
  } else if (name === 'trophy') {
    context.moveTo(8, 21); context.lineTo(16, 21); context.moveTo(12, 17); context.lineTo(12, 21);
    context.moveTo(7, 4); context.lineTo(17, 4); context.lineTo(17, 9);
    context.bezierCurveTo(17, 13, 15, 16, 12, 16);
    context.bezierCurveTo(9, 16, 7, 13, 7, 9); context.closePath();
    context.moveTo(7, 6); context.lineTo(4, 6); context.lineTo(4, 8); context.bezierCurveTo(4, 11, 6, 12, 8, 12);
    context.moveTo(17, 6); context.lineTo(20, 6); context.lineTo(20, 8); context.bezierCurveTo(20, 11, 18, 12, 16, 12);
  } else if (name === 'grid') {
    for (const [rx, ry] of [[4, 4], [14, 4], [4, 14], [14, 14]]) {
      context.rect(rx, ry, 6, 6);
    }
  } else if (name === 'close') {
    context.moveTo(6, 6); context.lineTo(18, 18); context.moveTo(18, 6); context.lineTo(6, 18);
  } else if (name === 'back') {
    context.moveTo(15, 5); context.lineTo(8, 12); context.lineTo(15, 19);
  } else if (name === 'lock') {
    context.rect(5, 10, 14, 11);
    context.moveTo(8, 10); context.lineTo(8, 7); context.bezierCurveTo(8, 2, 16, 2, 16, 7); context.lineTo(16, 10);
  } else if (name === 'check') {
    context.moveTo(5, 12); context.lineTo(10, 17); context.lineTo(19, 7);
    context.lineWidth = 2.5 / s;
  } else if (name === 'blast') {
    for (let index = 0; index < 8; index += 1) {
      const angle = index * Math.PI / 4;
      context.moveTo(12 + Math.cos(angle) * 5, 12 + Math.sin(angle) * 5);
      context.lineTo(12 + Math.cos(angle) * 10, 12 + Math.sin(angle) * 10);
    }
    context.moveTo(17, 12); context.arc(12, 12, 5, 0, Math.PI * 2);
  } else {
    context.moveTo(12, 2); context.lineTo(14.6, 9.4); context.lineTo(22, 12);
    context.lineTo(14.6, 14.6); context.lineTo(12, 22); context.lineTo(9.4, 14.6);
    context.lineTo(2, 12); context.lineTo(9.4, 9.4); context.closePath();
  }
  if (name === 'play' || name === 'star') context.fill();
  else context.stroke();
  context.restore();
}

/**
 * 绘制网页风格胶囊按钮。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {{x:number,y:number,width:number,height:number}} rect 按钮区域。
 * @param {string} label 按钮文字。
 * @param {object} [options] 按钮样式。
 */
function drawButton(context, rect, label, options = {}) {
  const { primary = false, disabled = false, selected = false, ghost = false, fontSize = 14 } = options;
  context.save();
  context.globalAlpha = disabled ? 0.45 : 1;
  if (primary) {
    context.shadowColor = 'rgba(96,64,38,.24)';
    context.shadowBlur = 14;
    context.shadowOffsetY = 7;
    roundedRect(context, rect.x - 3, rect.y - 3, rect.width + 6, rect.height + 6, rect.height / 2 + 3);
    context.fillStyle = '#FBF0D8';
    context.fill();
    context.shadowColor = 'transparent';
  }
  const fill = context.createLinearGradient(0, rect.y, 0, rect.y + rect.height);
  if (primary) {
    fill.addColorStop(0, '#734F3A');
    fill.addColorStop(1, '#4A2E22');
  } else {
    fill.addColorStop(0, selected ? '#F7D28D' : ghost ? 'rgba(255,253,247,0)' : '#FFFDF7');
    fill.addColorStop(1, selected ? '#F3C971' : ghost ? 'rgba(255,253,247,0)' : '#FFF8EA');
  }
  roundedRect(context, rect.x, rect.y, rect.width, rect.height, Math.min(rect.height / 2, primary ? 28 : 12));
  context.fillStyle = fill;
  context.fill();
  if (!ghost) {
    context.strokeStyle = primary ? 'rgba(255,222,157,.55)' : selected ? '#E9B95F' : '#E6D7BD';
    context.lineWidth = primary ? 1.5 : 1;
    context.stroke();
  }
  context.fillStyle = primary ? '#FFEDC4' : selected ? '#6B4A2B' : '#A4845B';
  context.font = `${primary ? 800 : 600} ${fontSize}px sans-serif`;
  context.textAlign = 'center';
  context.textBaseline = 'middle';
  context.fillText(label, rect.x + rect.width / 2, rect.y + rect.height / 2 + 0.5);
  context.restore();
}

/**
 * 绘制设置开关。
 * @param {CanvasRenderingContext2D} context 画布上下文。
 * @param {number} x 左上角横坐标。
 * @param {number} y 左上角纵坐标。
 * @param {boolean} checked 是否开启。
 */
function drawSwitch(context, x, y, checked) {
  roundedRect(context, x, y, 44, 26, 13);
  context.fillStyle = checked ? '#F3C971' : '#E9DFCD';
  context.fill();
  context.strokeStyle = checked ? '#E9B95F' : '#DFD1B8';
  context.lineWidth = 1;
  context.stroke();
  context.save();
  context.shadowColor = 'rgba(92,64,31,.2)';
  context.shadowBlur = 5;
  context.shadowOffsetY = 2;
  context.fillStyle = '#FFFDF7';
  context.beginPath();
  context.arc(x + (checked ? 31 : 13), y + 13, 10, 0, Math.PI * 2);
  context.fill();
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
  while (result.length > 1 && context.measureText(`${result}…`).width > maxWidth) result = result.slice(0, -1);
  return `${result}…`;
}

module.exports = {
  PALETTE,
  roundedRect,
  drawGlint,
  drawStar,
  drawScreenBackground,
  drawGlassCard,
  drawIcon,
  drawButton,
  drawSwitch,
  ellipsize,
};
