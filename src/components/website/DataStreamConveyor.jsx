import React, { useEffect, useRef } from 'react';
import './DataStreamConveyor.css';

const PITCH = 64;
const SPEED = 65;
const GATE_Y = 136;
const TRAY_Y = 312;
const ART_HEIGHT = 376;

function rounded(ctx, x, y, w, h, r, fill, stroke) {
  ctx.beginPath();
  ctx.roundRect(x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.stroke();
  }
}

function gradient(ctx, x, y, endX, endY, stops) {
  const fill = ctx.createLinearGradient(x, y, endX, endY);
  stops.forEach(([position, color]) => fill.addColorStop(position, color));
  return fill;
}

function tile(ctx, x, y, incoming, angle = 0) {
  ctx.save();
  ctx.translate(x, y);
  ctx.rotate(angle);
  const face = gradient(ctx, 0, -22, 0, 22, incoming
    ? [[0, '#ff806b'], [.48, '#f45d49'], [1, '#bd392d']]
    : [[0, '#6186ff'], [.45, '#3a64fa'], [1, '#2549b9']]);
  ctx.shadowColor = incoming ? '#ff634a77' : '#3867ff88';
  ctx.shadowBlur = 17;
  ctx.lineWidth = 1;
  rounded(ctx, -22, -22, 44, 44, 12, face, '#ffffff22');
  ctx.shadowBlur = 0;
  ctx.strokeStyle = incoming ? '#fff0db' : '#d4ff3a';
  ctx.lineWidth = 2.5;
  ctx.lineCap = ctx.lineJoin = 'round';
  ctx.beginPath();
  if (incoming) {
    ctx.moveTo(-9, -4);
    ctx.lineTo(8, -4);
    ctx.moveTo(-9, 4);
    ctx.lineTo(1, 4);
  } else {
    ctx.moveTo(-7, 0);
    ctx.lineTo(-2, 5);
    ctx.lineTo(8, -5);
  }
  ctx.stroke();
  ctx.restore();
}

function scanner(ctx) {
  ctx.save();
  ctx.shadowColor = '#4d7cff';
  ctx.shadowBlur = 20;
  const glass = gradient(ctx, -6, 0, 6, 0, [[0, '#98bfff'], [.5, '#75a0ff'], [1, '#c1d5ff']]);
  rounded(ctx, -6, GATE_Y - 94, 12, 188, 6, glass, '#adc8ff');
  ctx.restore();
}

function tray(ctx) {
  ctx.save();
  const reflection = ctx.createRadialGradient(0, TRAY_Y + 25, 2, 0, TRAY_Y + 25, 105);
  reflection.addColorStop(0, '#da573644');
  reflection.addColorStop(.4, '#305edb36');
  reflection.addColorStop(1, '#15307700');
  ctx.fillStyle = reflection;
  ctx.fillRect(-110, TRAY_Y - 80, 220, 210);
  ctx.shadowColor = '#3e6bff';
  ctx.shadowBlur = 10;
  rounded(ctx, -85, TRAY_Y - 7, 170, 14, 7, '#243674', '#7a99ff');
  ctx.restore();
}

function render(ctx, width, height, time) {
  const scale = height / ART_HEIGHT;
  const half = width / (2 * scale);
  ctx.clearRect(0, 0, width, height);
  ctx.save();
  ctx.translate(width / 2, 0);
  ctx.scale(scale, scale);
  const distance = time * SPEED;
  const centerIndex = Math.floor(distance / PITCH);
  const count = Math.ceil(half / PITCH) + 2;
  for (let i = centerIndex - count; i <= centerIndex + count; i++) {
    const x = distance - i * PITCH;
    const rejected = i % 6 === 0;
    const fade = Math.min(1, Math.max(0, (1 - Math.abs(x) / half) / .24));
    const phase = x / SPEED;
    if (x <= 0 || !rejected) {
      ctx.globalAlpha = fade;
      tile(ctx, x, GATE_Y, x <= 0);
    } else if (phase < 1.1) {
      const progress = phase / 1.1;
      ctx.globalAlpha = 1 - progress;
      tile(ctx, 0, GATE_Y + (TRAY_Y - GATE_Y - 18) * progress ** 2, true, .35 * progress);
    }
  }
  ctx.globalAlpha = 1;
  scanner(ctx);
  tray(ctx);
  ctx.restore();
}

export default function DataStreamConveyor() {
  const canvas = useRef(null);
  useEffect(() => {
    const element = canvas.current;
    const ctx = element.getContext('2d');
    if (!ctx) return;
    const motion = window.matchMedia('(prefers-reduced-motion: reduce)');
    let frame;
    let visible = true;
    let time = 4.05;
    let previous;
    function draw(now) {
      const { clientWidth: width, clientHeight: height } = element;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      if (element.width !== Math.round(width * ratio) || element.height !== Math.round(height * ratio)) {
        element.width = Math.round(width * ratio);
        element.height = Math.round(height * ratio);
      }
      ctx.setTransform(ratio, 0, 0, ratio, 0, 0);
      if (previous !== undefined && !motion.matches) time += Math.min(now - previous, 100) / 1000;
      previous = now;
      if (width && height) render(ctx, width, height, motion.matches ? 4.05 : time);
      if (visible && !motion.matches) frame = requestAnimationFrame(draw);
    }
    function restart() {
      cancelAnimationFrame(frame);
      previous = undefined;
      if (visible) draw(performance.now());
    }
    const resize = new ResizeObserver(restart);
    const observer = new IntersectionObserver(([entry]) => {
      visible = entry.isIntersecting;
      restart();
    });
    resize.observe(element);
    observer.observe(element);
    motion.addEventListener('change', restart);
    return () => {
      cancelAnimationFrame(frame);
      resize.disconnect();
      observer.disconnect();
      motion.removeEventListener('change', restart);
    };
  }, []);
  return (
    <figure className="row-conveyor" aria-label="Rows pass through a scanner. Failed rows drop into quarantine.">
      <canvas ref={canvas} aria-hidden="true" />
      <figcaption>
        <span className="rows-in">1,420 rows in</span>
        <span className="rows-clean">1,267 written clean</span>
        <span className="rows-held">153 held, each with a reason</span>
      </figcaption>
    </figure>
  );
}
