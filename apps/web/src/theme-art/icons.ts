/**
 * A6 — icone vettoriali disegnate con path Canvas 2D (nessun asset esterno).
 * Ogni icona vive in un box virtuale 100×100 centrato in (cx, cy) e viene scalata a `size`.
 */

import type { EffectGlyph } from './content';
import { FONT_SERIF } from './theme-style';
import type { Ctx } from './primitives';

export interface IconColors {
  primary: string;
  secondary?: string;
  paper?: string;
}

const DEFAULT_PAPER = '#fbf4e2';

function withBox(
  ctx: Ctx,
  cx: number,
  cy: number,
  size: number,
  paint: () => void,
): void {
  ctx.save();
  ctx.translate(cx, cy);
  ctx.scale(size / 100, size / 100);
  ctx.lineJoin = 'round';
  ctx.lineCap = 'round';
  paint();
  ctx.restore();
}

function roundedPath(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  r: number,
): void {
  const rr = Math.min(r, Math.abs(w) / 2, Math.abs(h) / 2);
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.arcTo(x + w, y, x + w, y + h, rr);
  ctx.arcTo(x + w, y + h, x, y + h, rr);
  ctx.arcTo(x, y + h, x, y, rr);
  ctx.arcTo(x, y, x + w, y, rr);
  ctx.closePath();
}

/* -------------------------------------------------------------------------- */
/*                            Icone delle caselle                             */
/* -------------------------------------------------------------------------- */

/** Locomotiva a vapore stilizzata (stazione). */
export function drawTrainIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    // Binario
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 3.5;
    ctx.beginPath();
    ctx.moveTo(-46, 36);
    ctx.lineTo(46, 36);
    ctx.stroke();
    ctx.lineWidth = 2;
    ctx.beginPath();
    ctx.moveTo(-46, 43);
    ctx.lineTo(46, 43);
    ctx.stroke();
    for (let x = -36; x <= 36; x += 18) {
      ctx.beginPath();
      ctx.moveTo(x, 34);
      ctx.lineTo(x, 45);
      ctx.stroke();
    }

    // Fumo
    ctx.fillStyle = secondary;
    ctx.globalAlpha = 0.85;
    for (const [sx, sy, sr] of [
      [22, -36, 6],
      [33, -43, 4.5],
      [12, -44, 4],
    ] as const) {
      ctx.beginPath();
      ctx.arc(sx, sy, sr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.globalAlpha = 1;

    // Camino e cupola
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(17, -26);
    ctx.lineTo(33, -26);
    ctx.lineTo(29, 2);
    ctx.lineTo(21, 2);
    ctx.closePath();
    ctx.fill();
    roundedPath(ctx, 14, -31, 22, 6, 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(2, 2, 9, Math.PI, 0);
    ctx.closePath();
    ctx.fill();

    // Caldaia e cabina
    roundedPath(ctx, -11, 0, 48, 26, 7);
    ctx.fill();
    roundedPath(ctx, -41, -21, 34, 47, 4);
    ctx.fill();
    roundedPath(ctx, -45, -26, 41, 7, 2);
    ctx.fill();

    // Dettagli caldaia
    ctx.strokeStyle = paper;
    ctx.lineWidth = 2.4;
    ctx.globalAlpha = 0.55;
    for (const x of [8, 20]) {
      ctx.beginPath();
      ctx.moveTo(x, 4);
      ctx.lineTo(x, 22);
      ctx.stroke();
    }
    ctx.globalAlpha = 1;

    // Faro e finestrino
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.arc(33, 9, 4.2, 0, Math.PI * 2);
    ctx.fill();
    roundedPath(ctx, -35, -13, 21, 19, 3.5);
    ctx.fill();

    // Sperone anteriore
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(36, 14);
    ctx.lineTo(47, 27);
    ctx.lineTo(36, 27);
    ctx.closePath();
    ctx.fill();

    // Ruote
    ctx.fillStyle = secondary;
    for (const [wx, wr] of [
      [-26, 12.5],
      [16, 13.5],
    ] as const) {
      ctx.beginPath();
      ctx.arc(wx, 29, wr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.fillStyle = paper;
    for (const [wx, wr] of [
      [-26, 5.4],
      [16, 6],
    ] as const) {
      ctx.beginPath();
      ctx.arc(wx, 29, wr, 0, Math.PI * 2);
      ctx.fill();
    }
    ctx.strokeStyle = paper;
    ctx.lineWidth = 2.4;
    ctx.beginPath();
    ctx.moveTo(-26, 29);
    ctx.lineTo(16, 29);
    ctx.stroke();
  });
}

/** Lampadina + goccia d'acqua (società/servizio). */
export function drawUtilityIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    // Raggi
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 4.5;
    for (const deg of [-180, -140, -100, -60, -20, 20]) {
      const a = (deg * Math.PI) / 180;
      ctx.beginPath();
      ctx.moveTo(-12 + Math.cos(a) * 27, -10 + Math.sin(a) * 27);
      ctx.lineTo(-12 + Math.cos(a) * 37, -10 + Math.sin(a) * 37);
      ctx.stroke();
    }

    // Lampadina
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(-12, -10, 21, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-24, 6);
    ctx.lineTo(0, 6);
    ctx.lineTo(-2, 20);
    ctx.lineTo(-22, 20);
    ctx.closePath();
    ctx.fill();
    roundedPath(ctx, -24, 20, 24, 20, 4);
    ctx.fill();

    // Filetto e zigzag
    ctx.strokeStyle = paper;
    ctx.lineWidth = 2.6;
    ctx.beginPath();
    ctx.moveTo(-24, 25.5);
    ctx.lineTo(0, 25.5);
    ctx.moveTo(-23, 31);
    ctx.lineTo(-1, 31);
    ctx.stroke();
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.moveTo(-19, 2);
    ctx.lineTo(-16, -12);
    ctx.lineTo(-12, -2);
    ctx.lineTo(-8, -14);
    ctx.lineTo(-5, 2);
    ctx.stroke();

    // Goccia
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(27, -6);
    ctx.bezierCurveTo(33, 8, 43, 16, 43, 26);
    ctx.arc(27, 26, 16, 0, Math.PI, false);
    ctx.bezierCurveTo(11, 16, 21, 8, 27, -6);
    ctx.closePath();
    ctx.fill();
    ctx.strokeStyle = paper;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(27, 26, 9, 0.15 * Math.PI, 0.8 * Math.PI);
    ctx.stroke();
  });
}

/** Punto interrogativo (Probabilità). */
export function drawQuestionIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.font = `bold 122px ${FONT_SERIF}`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = primary;
    ctx.fillText('?', 2, 6);
  });
}

/** Forziere (Imprevisti). */
export function drawChestIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    // Sagoma baule
    ctx.beginPath();
    ctx.moveTo(-40, 2);
    ctx.lineTo(-40, -14);
    ctx.quadraticCurveTo(-40, -28, -24, -28);
    ctx.lineTo(24, -28);
    ctx.quadraticCurveTo(40, -28, 40, -14);
    ctx.lineTo(40, 2);
    ctx.lineTo(40, 36);
    ctx.quadraticCurveTo(40, 40, 36, 40);
    ctx.lineTo(-36, 40);
    ctx.quadraticCurveTo(-40, 40, -40, 36);
    ctx.closePath();
    ctx.fillStyle = primary;
    ctx.fill();

    // Fasce e giuntura ritagliate
    ctx.save();
    ctx.clip();
    ctx.fillStyle = paper;
    ctx.globalAlpha = 0.82;
    ctx.fillRect(-42, 1, 84, 3.2);
    ctx.fillRect(-29, -30, 7, 74);
    ctx.fillRect(22, -30, 7, 74);
    ctx.globalAlpha = 0.32;
    ctx.fillRect(-42, 14, 84, 1.6);
    ctx.fillRect(-42, 29, 84, 1.6);
    ctx.restore();

    // Serratura
    roundedPath(ctx, -11, -4, 22, 24, 5);
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(0, 5, 3.6, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-2.6, 7);
    ctx.lineTo(2.6, 7);
    ctx.lineTo(1.8, 15);
    ctx.lineTo(-1.8, 15);
    ctx.closePath();
    ctx.fill();
  });
}

/** Ingranaggio (tasse). */
export function drawGearIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    for (let i = 0; i < 8; i++) {
      ctx.save();
      ctx.rotate((i * Math.PI) / 4);
      roundedPath(ctx, -7.5, -47, 15, 24, 3);
      ctx.fill();
      ctx.restore();
    }
    ctx.beginPath();
    ctx.arc(0, 0, 33, 0, Math.PI * 2);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(0, 0, 13, 0, Math.PI * 2);
    ctx.fillStyle = paper;
    ctx.fill();
    ctx.strokeStyle = paper;
    ctx.globalAlpha = 0.45;
    ctx.lineWidth = 3;
    ctx.beginPath();
    ctx.arc(0, 0, 23, 0, Math.PI * 2);
    ctx.stroke();
    ctx.globalAlpha = 1;
  });
}

/** Bussola decorativa. */
export function drawCompassIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.strokeStyle = primary;
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(0, 0, 40, 0, Math.PI * 2);
    ctx.stroke();
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 1.8;
    ctx.beginPath();
    ctx.arc(0, 0, 33, 0, Math.PI * 2);
    ctx.stroke();
    for (let i = 0; i < 8; i++) {
      const a = (i * Math.PI) / 4 + Math.PI / 8;
      ctx.beginPath();
      ctx.moveTo(Math.cos(a) * 33, Math.sin(a) * 33);
      ctx.lineTo(Math.cos(a) * 38, Math.sin(a) * 38);
      ctx.stroke();
    }
    // Rosa dei venti a 4 punte
    for (let i = 0; i < 4; i++) {
      const a = (i * Math.PI) / 2;
      ctx.save();
      ctx.rotate(a);
      ctx.fillStyle = i % 2 === 0 ? primary : secondary;
      ctx.beginPath();
      ctx.moveTo(0, -31);
      ctx.lineTo(8, -6);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.beginPath();
      ctx.moveTo(0, 31);
      ctx.lineTo(8, 6);
      ctx.lineTo(0, 0);
      ctx.closePath();
      ctx.fill();
      ctx.restore();
    }
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.arc(0, 0, 4.5, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = primary;
    ctx.lineWidth = 2.5;
    ctx.stroke();
  });
}

/** Moneta con stella (denaro/premi). */
export function drawCoinIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(0, 0, 40, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = secondary;
    ctx.lineWidth = 4;
    ctx.beginPath();
    ctx.arc(0, 0, 32, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = paper;
    ctx.beginPath();
    for (let i = 0; i < 8; i++) {
      const r = i % 2 === 0 ? 19 : 7;
      const a = -Math.PI / 2 + (i * Math.PI) / 4;
      const x = Math.cos(a) * r;
      const y = Math.sin(a) * r;
      if (i === 0) ctx.moveTo(x, y);
      else ctx.lineTo(x, y);
    }
    ctx.closePath();
    ctx.fill();
  });
}

/** Freccia grande verso sinistra (VIA!). */
export function drawArrowIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    ctx.strokeStyle = primary;
    ctx.lineWidth = 7;
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(45, -11);
    ctx.lineTo(-4, -11);
    ctx.lineTo(-4, -28);
    ctx.lineTo(-45, 0);
    ctx.lineTo(-4, 28);
    ctx.lineTo(-4, 11);
    ctx.lineTo(45, 11);
    ctx.closePath();
    ctx.fill();
    ctx.stroke();
  });
}

/** Sbarre di prigione. */
export function drawBarsIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    roundedPath(ctx, -40, -40, 80, 80, 12);
    ctx.fillStyle = paper;
    ctx.globalAlpha = 0.28;
    ctx.fill();
    ctx.globalAlpha = 1;
    ctx.save();
    ctx.clip();
    ctx.fillStyle = primary;
    for (const x of [-24, -8, 8, 24]) {
      ctx.fillRect(x - 3.6, -44, 7.2, 88);
    }
    ctx.fillRect(-44, -5, 88, 7);
    ctx.restore();
    roundedPath(ctx, -40, -40, 80, 80, 12);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 8;
    ctx.stroke();
  });
}

/** Auto vista di lato (Parcheggio gratuito). */
export function drawCarIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    // Carrozzeria
    ctx.beginPath();
    ctx.moveTo(-47, 14);
    ctx.lineTo(-47, 2);
    ctx.quadraticCurveTo(-46, -5, -37, -7);
    ctx.lineTo(-25, -8);
    ctx.quadraticCurveTo(-19, -24, -5, -27);
    ctx.lineTo(15, -27);
    ctx.quadraticCurveTo(27, -24, 34, -8);
    ctx.lineTo(42, -5);
    ctx.quadraticCurveTo(47, -2, 47, 8);
    ctx.lineTo(45, 15);
    ctx.lineTo(36, 15);
    ctx.arc(24, 15, 13, 0, Math.PI, false);
    ctx.lineTo(9, 15);
    ctx.lineTo(-9, 15);
    ctx.arc(-24, 15, 13, 0, Math.PI, false);
    ctx.lineTo(-39, 15);
    ctx.closePath();
    ctx.fill();

    // Finestrini
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.moveTo(-20, -10);
    ctx.quadraticCurveTo(-16, -20, -5, -22);
    ctx.lineTo(-5, -10);
    ctx.closePath();
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(1, -22);
    ctx.lineTo(13, -22);
    ctx.quadraticCurveTo(21, -19, 26, -10);
    ctx.lineTo(1, -10);
    ctx.closePath();
    ctx.fill();

    // Fanali
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.arc(41, 2, 3.2, 0, Math.PI * 2);
    ctx.fill();

    // Ruote
    for (const wx of [-24, 24]) {
      ctx.fillStyle = secondary;
      ctx.beginPath();
      ctx.arc(wx, 16, 12, 0, Math.PI * 2);
      ctx.fill();
      ctx.fillStyle = paper;
      ctx.beginPath();
      ctx.arc(wx, 16, 5.6, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/** Agente di polizia stilizzato (Vai in prigione!). */
export function drawPoliceIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    // Spalle
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(-39, 46);
    ctx.quadraticCurveTo(-39, 24, -16, 17);
    ctx.lineTo(16, 17);
    ctx.quadraticCurveTo(39, 24, 39, 46);
    ctx.closePath();
    ctx.fill();
    // Distintivo
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.moveTo(-22, 29);
    ctx.lineTo(-15, 23);
    ctx.lineTo(-8, 29);
    ctx.lineTo(-15, 35);
    ctx.closePath();
    ctx.fill();

    // Testa
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.arc(0, -3, 19, 0, Math.PI * 2);
    ctx.fill();
    ctx.strokeStyle = primary;
    ctx.lineWidth = 4;
    ctx.stroke();
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(-7, -3, 2.4, 0, Math.PI * 2);
    ctx.arc(7, -3, 2.4, 0, Math.PI * 2);
    ctx.fill();
    roundedPath(ctx, -9, 6, 18, 4.6, 2.3);
    ctx.fill();

    // Berretto
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.moveTo(-23, -16);
    ctx.quadraticCurveTo(-25, -42, 0, -43);
    ctx.quadraticCurveTo(25, -42, 23, -16);
    ctx.closePath();
    ctx.fill();
    roundedPath(ctx, -31, -22, 62, 8, 4);
    ctx.fill();
    // Visiera
    ctx.beginPath();
    ctx.moveTo(-27, -15);
    ctx.quadraticCurveTo(0, -25, 27, -15);
    ctx.quadraticCurveTo(0, -18, -27, -15);
    ctx.closePath();
    ctx.fill();
    // Fregio
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.moveTo(0, -38);
    ctx.lineTo(6, -31);
    ctx.lineTo(0, -24);
    ctx.lineTo(-6, -31);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(0, -31, 2, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** Chiave (carta uscita di prigione). */
export function drawKeyIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.rotate(-0.55);
    ctx.strokeStyle = primary;
    ctx.lineWidth = 9;
    ctx.beginPath();
    ctx.arc(-25, 0, 15, 0, Math.PI * 2);
    ctx.stroke();
    ctx.fillStyle = primary;
    roundedPath(ctx, -10, -5, 55, 10, 4);
    ctx.fill();
    roundedPath(ctx, 20, 2, 8, 17, 2);
    ctx.fill();
    roundedPath(ctx, 35, 2, 8, 13, 2);
    ctx.fill();
  });
}

/** Casa (riparazioni). */
export function drawHouseIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    roundedPath(ctx, 17, -37, 11, 22, 2);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-45, 2);
    ctx.lineTo(0, -40);
    ctx.lineTo(45, 2);
    ctx.closePath();
    ctx.fill();
    ctx.fillRect(-32, 0, 64, 39);
    ctx.fillStyle = paper;
    ctx.fillRect(-45, 0, 90, 3.2);
    roundedPath(ctx, -8, 17, 16, 22, 3);
    ctx.fill();
    ctx.beginPath();
    ctx.arc(18, 15, 5, 0, Math.PI * 2);
    ctx.fill();
  });
}

/** Due persone stilizzate (pagamenti a/da ogni giocatore). */
export function drawPeopleIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, secondary = primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    // Persona dietro
    ctx.fillStyle = secondary;
    ctx.beginPath();
    ctx.arc(19, -12, 11, 0, Math.PI * 2);
    ctx.fill();
    roundedPath(ctx, 4, 2, 30, 39, 13);
    ctx.fill();

    // Persona davanti (con alone di separazione)
    ctx.fillStyle = paper;
    ctx.beginPath();
    ctx.arc(-11, -16, 17.5, 0, Math.PI * 2);
    ctx.fill();
    roundedPath(ctx, -34, -2, 46, 44, 17);
    ctx.fill();

    ctx.fillStyle = primary;
    ctx.beginPath();
    ctx.arc(-11, -16, 13, 0, Math.PI * 2);
    ctx.fill();
    roundedPath(ctx, -30, 3, 38, 39, 14);
    ctx.fill();
  });
}

/** Freccia a U (torna indietro). */
export function drawBackArrowIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.strokeStyle = primary;
    ctx.fillStyle = primary;
    ctx.lineWidth = 11;
    ctx.lineCap = 'round';
    ctx.lineJoin = 'round';
    ctx.beginPath();
    ctx.moveTo(27, 34);
    ctx.lineTo(27, -4);
    ctx.arc(5, -4, 22, 0, Math.PI, true);
    ctx.lineTo(-17, 12);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-33, 13);
    ctx.lineTo(-1, 13);
    ctx.lineTo(-17, 40);
    ctx.closePath();
    ctx.fill();
  });
}

/** Fumetto (decorazione community CC). */
export function drawChatIcon(ctx: Ctx, cx: number, cy: number, size: number, colors: IconColors): void {
  const { primary, paper = DEFAULT_PAPER } = colors;
  withBox(ctx, cx, cy, size, () => {
    ctx.fillStyle = primary;
    roundedPath(ctx, -40, -34, 80, 52, 16);
    ctx.fill();
    ctx.beginPath();
    ctx.moveTo(-22, 15);
    ctx.lineTo(-28, 40);
    ctx.lineTo(2, 17);
    ctx.closePath();
    ctx.fill();
    ctx.fillStyle = paper;
    for (const x of [-18, 0, 18]) {
      ctx.beginPath();
      ctx.arc(x, -8, 5, 0, Math.PI * 2);
      ctx.fill();
    }
  });
}

/* -------------------------------------------------------------------------- */
/*                           Glifi per carte evento                           */
/* -------------------------------------------------------------------------- */

/** Disegna il glifo semantico dell'effetto di una carta (in un cerchio/medaglia). */
export function drawEffectGlyph(
  ctx: Ctx,
  glyph: EffectGlyph,
  cx: number,
  cy: number,
  size: number,
  colors: IconColors,
): void {
  switch (glyph) {
    case 'forward':
      ctx.save();
      ctx.translate(cx, cy);
      ctx.scale(-1, 1);
      drawArrowIcon(ctx, 0, 0, size * 0.86, colors);
      ctx.restore();
      break;
    case 'nearest':
      drawCompassIcon(ctx, cx, cy, size, colors);
      break;
    case 'back':
      drawBackArrowIcon(ctx, cx, cy, size, colors);
      break;
    case 'jail':
      drawBarsIcon(ctx, cx, cy, size * 0.9, colors);
      break;
    case 'key':
      drawKeyIcon(ctx, cx, cy, size, colors);
      break;
    case 'collect':
      drawCoinIcon(ctx, cx, cy, size, colors);
      break;
    case 'pay':
      drawCoinIcon(ctx, cx, cy, size, colors);
      ctx.save();
      ctx.translate(cx, cy);
      ctx.fillStyle = colors.paper || DEFAULT_PAPER;
      roundedPath(ctx, -size * 0.2, -size * 0.06, size * 0.4, size * 0.12, size * 0.05);
      ctx.fill();
      ctx.restore();
      break;
    case 'people-in':
    case 'people-out':
      drawPeopleIcon(ctx, cx, cy, size, colors);
      break;
    case 'repair':
      drawHouseIcon(ctx, cx, cy, size, colors);
      break;
  }
}

/** Cerchio/monogramma del tema ridotto a iniziali leggibili. */
export function monogramOf(mark: string, fallback = 'M'): string {
  const clean = (mark || '').trim();
  if (!clean) return fallback;
  if (clean.length <= 4) return clean;
  const words = clean.split(/\s+/).filter(Boolean);
  if (words.length >= 2) return words.map((w) => w[0]).join('').slice(0, 3).toUpperCase();
  return clean.slice(0, 3).toUpperCase();
}
