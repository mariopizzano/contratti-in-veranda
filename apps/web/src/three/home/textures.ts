import * as THREE from 'three';
import { createCanvas2D, mulberry32, textureFromCanvas } from '../materials';

/** Piano del tavolo: legno caldo color ciliegio, con l'ombra leggera delle foglie già dipinta. */
export function createTableTopTexture(size: number): THREE.CanvasTexture | null {
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return null;
  const rnd = mulberry32(77);
  const k = size / 1024;
  ctx.fillStyle = '#c4784c';
  ctx.fillRect(0, 0, size, size);
  const planks = 9;
  const h = size / planks;
  for (let p = 0; p < planks; p++) {
    const t = 0.94 + rnd() * 0.12;
    ctx.fillStyle = `rgb(${Math.round(196 * t)}, ${Math.round(120 * t)}, ${Math.round(76 * t)})`;
    ctx.fillRect(0, p * h, size, h + 1);
    ctx.save();
    ctx.beginPath();
    ctx.rect(0, p * h, size, h);
    ctx.clip();
    for (let g = 0; g < 46; g++) {
      const y = p * h + rnd() * h;
      const amp = (2 + rnd() * 9) * k;
      const f = (0.003 + rnd() * 0.006) / k;
      const ph = rnd() * 6.28;
      ctx.strokeStyle = rnd() > 0.45 ? `rgba(118, 56, 28, ${0.06 + rnd() * 0.16})` : `rgba(240, 176, 122, ${0.06 + rnd() * 0.14})`;
      ctx.lineWidth = (0.6 + rnd() * 2.4) * k;
      ctx.beginPath();
      for (let x = 0; x <= size; x += 16 * k) {
        const yy = y + Math.sin(x * f + ph) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    // segni corti della venatura
    for (let g = 0; g < 34; g++) {
      ctx.fillStyle = `rgba(92, 42, 20, ${0.1 + rnd() * 0.2})`;
      ctx.beginPath();
      ctx.ellipse(rnd() * size, p * h + rnd() * h, (8 + rnd() * 26) * k, (0.6 + rnd() * 1.1) * k, (rnd() - 0.5) * 0.06, 0, 6.3);
      ctx.fill();
    }
    ctx.restore();
    ctx.fillStyle = 'rgba(86, 40, 20, 0.4)';
    ctx.fillRect(0, p * h, size, 1.6 * k);
  }
  // ombra di fronde: macchie morbide concentrate verso il bordo ovest e nord
  ctx.save();
  ctx.filter = `blur(${Math.round(9 * k)}px)`;
  ctx.fillStyle = 'rgba(84, 38, 22, 0.13)';
  for (let i = 0; i < 150; i++) {
    const a = 2.6 + rnd() * 2.5;
    const r = (0.28 + rnd() * 0.24) * size;
    ctx.beginPath();
    ctx.ellipse(size / 2 + Math.cos(a) * r, size / 2 + Math.sin(a) * r, (10 + rnd() * 26) * k, (6 + rnd() * 13) * k, rnd() * 3, 0, 6.3);
    ctx.fill();
  }
  ctx.restore();
  return textureFromCanvas(canvas, 8);
}

/** Assi della veranda. */
export function createDeckTexture(): THREE.CanvasTexture | null {
  const size = 512;
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return null;
  const rnd = mulberry32(5);
  const planks = 6;
  const h = size / planks;
  for (let p = 0; p < planks; p++) {
    const t = 0.88 + rnd() * 0.2;
    ctx.fillStyle = `rgb(${Math.round(158 * t)}, ${Math.round(112 * t)}, ${Math.round(80 * t)})`;
    ctx.fillRect(0, p * h, size, h);
    for (let g = 0; g < 18; g++) {
      ctx.fillStyle = rnd() > 0.5 ? `rgba(78, 46, 30, ${0.05 + rnd() * 0.12})` : `rgba(226, 180, 136, ${0.05 + rnd() * 0.1})`;
      ctx.fillRect(0, p * h + rnd() * h, size, 1 + rnd() * 2);
    }
    ctx.fillStyle = 'rgba(48, 27, 20, 0.75)';
    ctx.fillRect(0, p * h, size, 4);
    const joint = rnd() * size;
    ctx.fillRect(joint, p * h, 3, h);
    ctx.fillStyle = 'rgba(48, 30, 24, 0.6)';
    for (const dx of [-12, 14]) for (const dy of [0.25, 0.78]) {
      ctx.beginPath();
      ctx.arc((joint + dx + size) % size, p * h + h * dy, 2.4, 0, 6.3);
      ctx.fill();
    }
  }
  const tex = textureFromCanvas(canvas, 8);
  if (tex) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(3, 5);
  }
  return tex;
}

/** Prato a macchie dipinte. */
export function createLawnTexture(): THREE.CanvasTexture | null {
  const size = 512;
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return null;
  const rnd = mulberry32(9);
  ctx.fillStyle = '#7fa84c';
  ctx.fillRect(0, 0, size, size);
  const tones = ['#94ba58', '#6b9742', '#a5c464', '#5f8a3f', '#88b052'];
  for (let i = 0; i < 1500; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 3 + rnd() * 15;
    ctx.globalAlpha = 0.12 + rnd() * 0.2;
    ctx.fillStyle = tones[Math.floor(rnd() * tones.length)]!;
    // ripetuta sui bordi: la trama combacia
    for (const ox of [-size, 0, size]) for (const oy of [-size, 0, size]) {
      if (x + ox < -r * 2 || x + ox > size + r * 2 || y + oy < -r || y + oy > size + r) continue;
      ctx.beginPath();
      ctx.ellipse(x + ox, y + oy, r * 1.6, r * 0.6, (i % 7) * 0.4, 0, 6.3);
      ctx.fill();
    }
  }
  ctx.globalAlpha = 1;
  const tex = textureFromCanvas(canvas, 4);
  if (tex) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
    tex.repeat.set(12, 12);
  }
  return tex;
}
