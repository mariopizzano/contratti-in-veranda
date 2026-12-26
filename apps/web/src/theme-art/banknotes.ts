/**
 * A6 — banconote 640×300 in stile banconota incisa: carta nel colore pastello
 * del taglio, cornice decorativa, ghiglioscopie parametriche, valore grande al
 * centro e agli angoli, medaglione col monogramma, seriale e disclaimer.
 */

import type { BanknoteDef, Theme } from '@monopoly/protocol';
import { buildBanknoteModel, BANKNOTE_H, BANKNOTE_W } from './content';
import { lighten, mixColor, withAlpha } from './color';
import {
  createCanvas,
  createGrainPattern,
  drawCircle,
  drawDiamond,
  drawFittedLine,
  drawLine,
  drawRosette,
  fillPatternRect,
  fillRoundRect,
  measureAt,
  roundRectPath,
  strokeRoundRect,
  type Ctx,
} from './primitives';
import { FONT_SANS, FONT_SERIF } from './theme-style';
import { fitSingleLine } from './text';

export { BANKNOTE_H, BANKNOTE_W };

export function renderBanknote(theme: Theme, denomination: BanknoteDef): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(BANKNOTE_W, BANKNOTE_H);
  drawBanknote(ctx, theme, denomination);
  return canvas;
}

/** Curva ghiglioscopica (Lissajous) parametrica. */
function guillocheCurve(
  ctx: Ctx,
  cx: number,
  cy: number,
  ax: number,
  ay: number,
  fa: number,
  fb: number,
  phase: number,
  color: string,
  lineWidth: number,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.beginPath();
  const steps = 220;
  for (let i = 0; i <= steps; i++) {
    const t = (i / steps) * Math.PI * 2;
    const x = cx + Math.sin(fa * t + phase) * ax;
    const y = cy + Math.sin(fb * t) * ay;
    if (i === 0) ctx.moveTo(x, y);
    else ctx.lineTo(x, y);
  }
  ctx.stroke();
  ctx.restore();
}

function sineBand(
  ctx: Ctx,
  x0: number,
  x1: number,
  y: number,
  amp: number,
  period: number,
  color: string,
  lw: number,
  phase = 0,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lw;
  ctx.beginPath();
  for (let x = x0; x <= x1; x += 4) {
    const py = y + Math.sin((x - x0) / period + phase) * amp;
    if (x === x0) ctx.moveTo(x, py);
    else ctx.lineTo(x, py);
  }
  ctx.stroke();
  ctx.restore();
}

export function drawBanknote(ctx: Ctx, theme: Theme, denomination: BanknoteDef): void {
  const model = buildBanknoteModel(theme, denomination);
  const ink = model.ink;
  const accent = model.accent;
  const tint = model.tint;
  const tintLight = model.tintLight;
  const W = BANKNOTE_W;
  const H = BANKNOTE_H;
  const cx = 374;
  const cy = 134;

  /* 1. Carta nel colore pastello del taglio */
  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, lighten(tintLight, 0.22));
  bg.addColorStop(0.46, tint);
  bg.addColorStop(1, mixColor(tint, model.wash, 0.38));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);

  const grain = createGrainPattern(ctx, 150, 0xba4c0de, ink, '#ffffff', 1.2);
  fillPatternRect(ctx, grain, 0, 0, W, H, 0.6);

  /* 2. Cornici */
  strokeRoundRect(ctx, 8, 8, W - 16, H - 16, 20, withAlpha(ink, 0.95), 4.2);
  strokeRoundRect(ctx, 14.5, 14.5, W - 29, H - 29, 15, withAlpha(accent, 0.95), 1.6);
  strokeRoundRect(ctx, 21, 21, W - 42, H - 42, 11, withAlpha(ink, 0.42), 1.1);

  // Fascia interna con ghiglioscopie
  ctx.save();
  roundRectPath(ctx, 24, 24, W - 48, H - 48, 10);
  ctx.clip();

  // Velatura chiara dell'area interna
  const field = ctx.createLinearGradient(24, 24, W - 24, H - 24);
  field.addColorStop(0, withAlpha(tintLight, 0.55));
  field.addColorStop(0.5, withAlpha('#ffffff', 0.24));
  field.addColorStop(1, withAlpha(tintLight, 0.4));
  ctx.fillStyle = field;
  ctx.fillRect(24, 24, W - 48, H - 48);

  // Ghiglioscopie attorno al valore centrale
  guillocheCurve(ctx, cx, cy, 214, 70, 3, 4, 0, withAlpha(ink, 0.16), 1.2);
  guillocheCurve(ctx, cx, cy, 214, 70, 3, 4, Math.PI / 3, withAlpha(ink, 0.12), 1.1);
  guillocheCurve(ctx, cx, cy, 214, 70, 3, 4, (2 * Math.PI) / 3, withAlpha(ink, 0.12), 1.1);
  guillocheCurve(ctx, cx, cy, 200, 60, 5, 6, 0.4, withAlpha(accent, 0.3), 1.1);
  guillocheCurve(ctx, cx, cy, 200, 60, 5, 6, 1.9, withAlpha(accent, 0.24), 1.1);

  // Onde orizzontali in alto/basso
  sineBand(ctx, 44, W - 44, 42, 3.2, 26, withAlpha(ink, 0.24), 1.2);
  sineBand(ctx, 44, W - 44, 46.5, 3.2, 26, withAlpha(accent, 0.42), 1.1, 1.4);
  sineBand(ctx, 44, W - 44, 256, 3.2, 26, withAlpha(ink, 0.24), 1.2, 0.7);
  sineBand(ctx, 44, W - 44, 251.5, 3.2, 26, withAlpha(accent, 0.42), 1.1, 2.2);

  // Rosetta filigrana dietro il valore
  drawRosette(ctx, cx, cy, 96, 18, withAlpha(ink, 0.12), 1.2);

  // Cartiglio ovale del valore
  ctx.save();
  ctx.beginPath();
  ctx.ellipse(cx, cy, 172, 64, 0, 0, Math.PI * 2);
  ctx.fillStyle = withAlpha(tintLight, 0.94);
  ctx.fill();
  ctx.strokeStyle = withAlpha(ink, 0.9);
  ctx.lineWidth = 2.6;
  ctx.stroke();
  ctx.beginPath();
  ctx.ellipse(cx, cy, 163, 56, 0, 0, Math.PI * 2);
  ctx.strokeStyle = withAlpha(accent, 0.9);
  ctx.lineWidth = 1.3;
  ctx.stroke();
  ctx.restore();

  ctx.restore(); // fine clip fascia interna

  /* 3. Medaglione sigillo a sinistra */
  const sx = 108;
  const sy = 126;
  drawCircle(ctx, sx + 3, sy + 4, 55, 'rgba(0,0,0,0.16)');
  drawCircle(ctx, sx, sy, 55, lighten(tintLight, 0.25), ink, 3.2);
  drawCircle(ctx, sx, sy, 47.5, undefined, withAlpha(accent, 0.95), 1.6);
  // Anello tratteggiato
  ctx.save();
  ctx.strokeStyle = withAlpha(ink, 0.45);
  ctx.lineWidth = 1.2;
  ctx.setLineDash([2.5, 4.5]);
  ctx.beginPath();
  ctx.arc(sx, sy, 61, 0, Math.PI * 2);
  ctx.stroke();
  ctx.restore();
  // Archi ornamentali ai lati del sigillo
  ctx.save();
  ctx.strokeStyle = withAlpha(accent, 0.85);
  ctx.lineWidth = 1.5;
  for (const dir of [-1, 1]) {
    ctx.beginPath();
    ctx.arc(
      sx + dir * 4,
      sy,
      68,
      dir === 1 ? -0.55 : Math.PI - 0.55,
      dir === 1 ? 0.55 : Math.PI + 0.55,
    );
    ctx.stroke();
  }
  ctx.restore();
  drawFittedLine(ctx, model.mark.toUpperCase(), sx, sy + 1, {
    maxWidth: 86,
    maxSize: 25,
    minSize: 8,
    weight: 900,
    family: FONT_SERIF,
    color: ink,
    align: 'center',
    tracking: 1.2,
  });
  for (const [dx, dy] of [
    [-27, -32],
    [27, -32],
    [-27, 32],
    [27, 32],
  ] as const) {
    drawDiamond(ctx, sx + dx, sy + dy, 3.2, 3.2, withAlpha(ink, 0.7));
  }

  // Seriali
  drawFittedLine(ctx, model.serial, sx, 207, {
    maxWidth: 150,
    maxSize: 12.5,
    minSize: 8,
    weight: 700,
    family: FONT_SANS,
    color: ink,
    align: 'center',
    tracking: 2,
  });
  drawFittedLine(ctx, 'FAN NOTE', sx, 225, {
    maxWidth: 150,
    maxSize: 8.6,
    minSize: 6,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(ink, 0.72),
    align: 'center',
    tracking: 3,
  });

  /* 4. Valore al centro */
  // targhetta FAN EDITION
  const pillW = 136;
  const pillH = 20;
  fillRoundRect(ctx, cx - pillW / 2, 30, pillW, pillH, pillH / 2, withAlpha(ink, 0.94));
  drawFittedLine(ctx, 'FAN EDITION', cx, 40.5, {
    maxWidth: pillW - 18,
    maxSize: 10,
    minSize: 7,
    weight: 700,
    family: FONT_SANS,
    color: lighten(tintLight, 0.4),
    align: 'center',
    tracking: 2.6,
  });
  // emittente
  drawFittedLine(ctx, model.issuer, cx, 65, {
    maxWidth: 330,
    maxSize: 11.5,
    minSize: 7.5,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(ink, 0.9),
    align: 'center',
    tracking: 2.4,
  });

  // valore principale (con leggera ombra chiara incisa)
  const valueSpec = { weight: 900, family: FONT_SERIF };
  const valueMeasure = measureAt(ctx, valueSpec);
  const valueFit = fitSingleLine(model.valueText, valueMeasure, {
    maxWidth: 286,
    maxSize: 80,
    minSize: 38,
    step: 1,
  });
  ctx.save();
  ctx.font = `900 ${valueFit.size}px ${FONT_SERIF}`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillStyle = 'rgba(255,255,255,0.62)';
  ctx.fillText(valueFit.text, cx + 1.6, cy + 3.4);
  ctx.fillStyle = ink;
  ctx.fillText(valueFit.text, cx, cy + 1.5);
  ctx.restore();

  // disclaimer
  drawFittedLine(ctx, model.disclaimer, cx, 216, {
    maxWidth: 336,
    maxSize: 12.2,
    minSize: 8,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(ink, 0.94),
    align: 'center',
    tracking: 1.5,
  });

  /* 5. Valori agli angoli */
  const cornerSpec = { weight: 900, family: FONT_SERIF };
  const cornerMeasure = measureAt(ctx, cornerSpec);
  const cornerSize = fitSingleLine(model.valueText, cornerMeasure, {
    maxWidth: 104,
    maxSize: 23,
    minSize: 13,
    step: 0.5,
  }).size;
  ctx.save();
  ctx.font = `900 ${cornerSize}px ${FONT_SERIF}`;
  ctx.fillStyle = ink;
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(model.valueText, 36, 44);
  ctx.textAlign = 'right';
  ctx.fillText(model.valueText, W - 36, H - 44);
  ctx.restore();

  // rosette ornamentali negli altri due angoli
  drawRosette(ctx, W - 50, 46, 14, 8, withAlpha(ink, 0.55), 1.2);
  drawRosette(ctx, 50, H - 46, 14, 8, withAlpha(ink, 0.55), 1.2);
  // piccoli diamanti sotto/sopra i valori d'angolo
  drawDiamond(ctx, 36, 70, 3.4, 3.4, withAlpha(accent, 0.9));
  drawDiamond(ctx, W - 36, H - 70, 3.4, 3.4, withAlpha(accent, 0.9));

  // linea di sicurezza verticale tra sigillo e valore
  drawLine(ctx, 196, 62, 196, 234, withAlpha(ink, 0.24), 1.2);
  drawLine(ctx, 200, 68, 200, 228, withAlpha(accent, 0.5), 1);
}
