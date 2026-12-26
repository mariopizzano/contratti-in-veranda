/**
 * A6 — composizione del tabellone 4096/2048: centro 9×9 + 40 caselle lungo il perimetro.
 * Ogni casella è disegnata in un sistema locale 100×100 (scalato di cell/100), con il
 * bordo interno (verso il centro) in alto (-y): fascia colore, icona, nome, prezzo.
 */

import type { Theme, ThemeSpace } from '@monopoly/protocol';
import { drawBoardCenter, CENTER_UNITS } from './center';
import { darken, ensureReadable, lighten, mixColor, withAlpha } from './color';
import { getSpaceMap } from './content';
import {
  drawArrowIcon,
  drawBarsIcon,
  drawCarIcon,
  drawChestIcon,
  drawCoinIcon,
  drawGearIcon,
  drawPoliceIcon,
  drawQuestionIcon,
  drawTrainIcon,
  drawUtilityIcon,
} from './icons';
import { boardMetrics, formatMoney, spaceLayout, spaceRect } from './layout';
import {
  createCanvas,
  createGrainPattern,
  drawCircle,
  drawDiamond,
  drawFittedLine,
  drawLine,
  drawOrnamentRule,
  drawText,
  drawWrappedBlock,
  fillPatternRect,
  fillRoundRect,
  roundRectPath,
  strokeRoundRect,
  type Ctx,
} from './primitives';
import { getDeckStyle, getGroupStyle, getThemeStyle, themeLabel, type ThemeStyle } from './theme-style';

export interface TilePalette {
  ivory: string;
  ivoryLight: string;
  ivoryDark: string;
  ink: string;
}

export function tilePalette(style: ThemeStyle): TilePalette {
  const ivory = mixColor(style.tile, style.paper, 0.58);
  return {
    ivory,
    ivoryLight: lighten(ivory, 0.34),
    ivoryDark: darken(ivory, 0.055),
    ink: style.tileInk,
  };
}

/* -------------------------------------------------------------------------- */
/*                              Rendering pubblico                            */
/* -------------------------------------------------------------------------- */

export function renderBoard(theme: Theme, size: number): HTMLCanvasElement {
  const s = Math.max(256, Math.round(size));
  const { canvas, ctx } = createCanvas(s, s);
  drawBoard(ctx, theme, s);
  return canvas;
}

export function drawBoard(ctx: Ctx, theme: Theme, size: number): void {
  const style = getThemeStyle(theme);
  const metrics = boardMetrics(size);
  const spaces = getSpaceMap(theme);
  const palette = tilePalette(style);

  // Fondo (fughe scure tra le caselle)
  ctx.fillStyle = mixColor(style.ink, style.tile, 0.7);
  ctx.fillRect(0, 0, size, size);

  // Centro 9×9 in coordinate virtuali 1000×1000
  ctx.save();
  ctx.beginPath();
  ctx.rect(metrics.center.x, metrics.center.y, metrics.center.w, metrics.center.h);
  ctx.clip();
  ctx.translate(metrics.center.x, metrics.center.y);
  ctx.scale(metrics.center.w / CENTER_UNITS, metrics.center.h / CENTER_UNITS);
  drawBoardCenter(ctx, theme, style);
  ctx.restore();

  // Caselle del perimetro
  const localScale = metrics.cell / 100;
  for (let i = 0; i < 40; i++) {
    const layout = spaceLayout(i);
    const rect = spaceRect(i, size);
    ctx.save();
    ctx.translate(rect.x + rect.w / 2, rect.y + rect.h / 2);
    ctx.rotate(layout.rotation);
    ctx.scale(localScale, localScale);
    drawSpaceTile(ctx, theme, style, palette, i, spaces[i], layout.isCorner);
    ctx.restore();
  }

  // Grana carta globale (una sola passata)
  const grain = createGrainPattern(ctx, 256, 0xb0a2d, style.ink, '#ffffff', 0.9);
  fillPatternRect(ctx, grain, 0, 0, size, size, 0.5);

  // Cornice interna attorno al centro
  const innerLw = Math.max(1.6, size * 0.0028);
  ctx.strokeStyle = withAlpha(style.ink, 0.88);
  ctx.lineWidth = innerLw;
  ctx.strokeRect(
    metrics.center.x + innerLw * 0.2,
    metrics.center.y + innerLw * 0.2,
    metrics.center.w - innerLw * 0.4,
    metrics.center.h - innerLw * 0.4,
  );
  ctx.strokeStyle = withAlpha(style.gold, 0.7);
  ctx.lineWidth = Math.max(1, innerLw * 0.32);
  const inset2 = innerLw * 1.35;
  ctx.strokeRect(
    metrics.center.x + inset2,
    metrics.center.y + inset2,
    metrics.center.w - inset2 * 2,
    metrics.center.h - inset2 * 2,
  );

  // Cornice esterna del tabellone
  const outerLw = Math.max(2.5, size * 0.0042);
  ctx.strokeStyle = withAlpha(style.ink, 0.92);
  ctx.lineWidth = outerLw;
  ctx.strokeRect(outerLw / 2, outerLw / 2, size - outerLw, size - outerLw);
  ctx.strokeStyle = withAlpha(style.gold, 0.8);
  ctx.lineWidth = Math.max(1, outerLw * 0.26);
  const off = outerLw * 1.45;
  ctx.strokeRect(off, off, size - off * 2, size - off * 2);
}

/* -------------------------------------------------------------------------- */
/*                           Basi comuni delle caselle                        */
/* -------------------------------------------------------------------------- */

function fillTileBase(
  ctx: Ctx,
  p: TilePalette,
  fill?: string | CanvasGradient,
): void {
  const g = ctx.createLinearGradient(0, -52, 0, 52);
  g.addColorStop(0, p.ivoryLight);
  g.addColorStop(0.5, p.ivory);
  g.addColorStop(1, p.ivoryDark);
  ctx.fillStyle = fill ?? g;
  ctx.fillRect(-50.6, -50.6, 101.2, 101.2);
}

function strokeTileFrame(ctx: Ctx, style: ThemeStyle): void {
  const ink = style.ink;
  ctx.strokeStyle = withAlpha(ink, 0.82);
  ctx.lineWidth = 1.15;
  ctx.strokeRect(-48.75, -48.75, 97.5, 97.5);
  ctx.strokeStyle = withAlpha(ink, 0.18);
  ctx.lineWidth = 0.5;
  ctx.strokeRect(-46.4, -46.4, 92.8, 92.8);
  // piccolo accento oro agli angoli
  for (const [sx, sy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    drawDiamond(ctx, sx * 46.4, sy * 46.4, 1.7, 1.7, withAlpha(style.gold, 0.55));
  }
}

function drawBand(ctx: Ctx, y: number, h: number, color: string): void {
  const g = ctx.createLinearGradient(0, y, 0, y + h);
  g.addColorStop(0, lighten(color, 0.16));
  g.addColorStop(0.55, color);
  g.addColorStop(1, darken(color, 0.13));
  ctx.fillStyle = g;
  ctx.fillRect(-49, y, 98, h);
  ctx.fillStyle = 'rgba(255, 255, 255, 0.24)';
  ctx.fillRect(-49, y + 0.5, 98, 0.85);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.3)';
  ctx.fillRect(-49, y + h - 1, 98, 1);
}

function drawHeaderStrip(ctx: Ctx, color: string, label: string, ink: string): void {
  drawBand(ctx, -49, 14, color);
  drawFittedLine(ctx, label.toUpperCase(), 0, -42.2, {
    maxWidth: 86,
    maxSize: 6.1,
    minSize: 3.4,
    weight: 700,
    family: 'Arial, Helvetica, sans-serif',
    color: ink,
    align: 'center',
    tracking: 1.1,
  });
}

/* -------------------------------------------------------------------------- */
/*                             Caselle del perimetro                          */
/* -------------------------------------------------------------------------- */

export function drawSpaceTile(
  ctx: Ctx,
  theme: Theme,
  style: ThemeStyle,
  palette: TilePalette,
  index: number,
  space: ThemeSpace | undefined,
  isCorner: boolean,
): void {
  if (isCorner) {
    drawCorner(ctx, theme, style, palette, index);
    return;
  }
  if (!space) {
    drawPlaceholderTile(ctx, theme, style, palette);
    return;
  }

  const currency = theme.labels?.currency || '€';

  switch (space.type) {
    case 'street': {
      fillTileBase(ctx, palette);
      const group = getGroupStyle(theme, space.group);
      const bandColor = group?.color || style.accent;
      drawBand(ctx, -49, 14, bandColor);
      // riflesso sulla fascia
      ctx.fillStyle = 'rgba(255,255,255,0.13)';
      ctx.fillRect(-49, -45.6, 98, 3.2);
      strokeTileFrame(ctx, style);

      drawWrappedBlock(ctx, (space.name || '').toUpperCase(), 0, -32.5, {
        maxWidth: 90,
        maxHeight: 53,
        maxLines: 3,
        maxSize: 13,
        minSize: 5,
        lineHeight: 1.08,
        weight: 700,
        family: 'Arial, Helvetica, sans-serif',
        color: palette.ink,
        align: 'center',
        tracking: 0,
        valign: 'middle',
      });

      // ornamento e prezzo
      drawOrnamentRule(ctx, 0, 29.4, 30, withAlpha(style.ink, 0.3), 0.7, 2.3);
      if (space.deed) {
        drawFittedLine(ctx, formatMoney(currency, space.deed.price), 0, 34, {
          maxWidth: 86,
          maxSize: 13,
          minSize: 5,
          weight: 800,
          family: 'Arial, Helvetica, sans-serif',
          color: palette.ink,
          align: 'center',
          tracking: 0.2,
        });
      }
      break;
    }

    case 'station': {
      fillTileBase(ctx, palette);
      const label = themeLabel(theme, 'station', 'Stazione');
      drawHeaderStrip(ctx, style.station, label, '#fdf7e8');
      strokeTileFrame(ctx, style);

      drawTrainIcon(ctx, 0, -7.5, 46, {
        primary: mixColor(style.station, style.ink, 0.25),
        secondary: style.station,
        paper: palette.ivoryLight,
      });
      drawWrappedBlock(ctx, (space.name || label).toUpperCase(), 0, 16, {
        maxWidth: 86,
        maxHeight: 21,
        maxLines: 2,
        maxSize: 9.6,
        minSize: 4.4,
        lineHeight: 1.06,
        weight: 700,
        family: 'Arial, Helvetica, sans-serif',
        color: palette.ink,
        align: 'center',
        valign: 'middle',
      });
      if (space.deed) {
        drawFittedLine(ctx, formatMoney(currency, space.deed.price), 0, 36, {
          maxWidth: 86,
          maxSize: 11,
          minSize: 4.8,
          weight: 800,
          family: 'Arial, Helvetica, sans-serif',
          color: palette.ink,
          align: 'center',
        });
      }
      break;
    }

    case 'utility': {
      fillTileBase(ctx, palette);
      const label = themeLabel(theme, 'utility', 'Società');
      drawHeaderStrip(ctx, style.utility, label, '#fdf7e8');
      strokeTileFrame(ctx, style);

      drawUtilityIcon(ctx, 0, -7.5, 47, {
        primary: palette.ink,
        secondary: style.utility,
        paper: palette.ivoryLight,
      });
      drawWrappedBlock(ctx, (space.name || label).toUpperCase(), 0, 16.5, {
        maxWidth: 86,
        maxHeight: 21,
        maxLines: 2,
        maxSize: 9.6,
        minSize: 4.4,
        lineHeight: 1.06,
        weight: 700,
        family: 'Arial, Helvetica, sans-serif',
        color: palette.ink,
        align: 'center',
        valign: 'middle',
      });
      if (space.deed) {
        drawFittedLine(ctx, formatMoney(currency, space.deed.price), 0, 36, {
          maxWidth: 86,
          maxSize: 11,
          minSize: 4.8,
          weight: 800,
          family: 'Arial, Helvetica, sans-serif',
          color: palette.ink,
          align: 'center',
        });
      }
      break;
    }

    case 'chance':
    case 'community': {
      drawDeckTile(ctx, theme, style, palette, space.type === 'chance' ? 'chance' : 'community');
      break;
    }

    case 'tax': {
      fillTileBase(ctx, palette);
      drawHeaderStrip(ctx, style.tax, 'Tassa', '#fdf7e8');
      strokeTileFrame(ctx, style);

      drawGearIcon(ctx, 0, -11, 38, {
        primary: mixColor(style.tax, style.ink, 0.32),
        paper: palette.ivoryLight,
      });
      // moneta al centro dell'ingranaggio
      drawCoinIcon(ctx, 0, -11, 16, {
        primary: style.gold,
        secondary: darken(style.gold, 0.2),
        paper: palette.ivoryLight,
      });
      const fallback = themeLabel(theme, 'incomeTax', 'Tassa');
      drawWrappedBlock(ctx, (space.name || fallback).toUpperCase(), 0, 11, {
        maxWidth: 86,
        maxHeight: 19.5,
        maxLines: 2,
        maxSize: 9,
        minSize: 4,
        lineHeight: 1.06,
        weight: 700,
        family: 'Arial, Helvetica, sans-serif',
        color: palette.ink,
        align: 'center',
        valign: 'middle',
      });
      if (typeof space.taxAmount === 'number') {
        drawFittedLine(ctx, formatMoney(currency, space.taxAmount), 0, 38.6, {
          maxWidth: 86,
          maxSize: 10.2,
          minSize: 5.4,
          weight: 800,
          family: 'Arial, Helvetica, sans-serif',
          color: ensureReadable(style.tax, palette.ivory, 3.2),
          align: 'center',
        });
      }
      break;
    }

    default: {
      fillTileBase(ctx, palette);
      strokeTileFrame(ctx, style);
      drawPlaceholderContent(ctx, theme, style, palette);
      break;
    }
  }
}

/** Casella Probabilità / Imprevisti: pannello colorato con medaglione e icona. */
function drawDeckTile(
  ctx: Ctx,
  theme: Theme,
  style: ThemeStyle,
  palette: TilePalette,
  deck: 'chance' | 'community',
): void {
  const ds = getDeckStyle(theme, deck);
  const grad = ctx.createLinearGradient(0, -52, 0, 52);
  grad.addColorStop(0, ds.light);
  grad.addColorStop(0.45, ds.color);
  grad.addColorStop(1, ds.dark);
  fillTileBase(ctx, palette, grad);

  // Trama a righe diagonali tenui
  ctx.save();
  roundRectPath(ctx, -49, -49, 98, 98, 3);
  ctx.clip();
  ctx.strokeStyle = withAlpha(ds.ink, 0.07);
  ctx.lineWidth = 1.6;
  for (let x = -110; x < 60; x += 9) {
    ctx.beginPath();
    ctx.moveTo(x, 50);
    ctx.lineTo(x + 100, -50);
    ctx.stroke();
  }
  // cornice interna chiara
  ctx.restore();
  strokeRoundRect(ctx, -45.6, -45.6, 91.2, 91.2, 2.5, withAlpha(ds.ink, 0.45), 0.8);
  ctx.strokeStyle = withAlpha(style.ink, 0.8);
  ctx.lineWidth = 1.15;
  ctx.strokeRect(-48.75, -48.75, 97.5, 97.5);

  // Medaglione
  const my = -14;
  drawCircle(ctx, 0.9, my + 1.2, 22.5, 'rgba(0,0,0,0.22)');
  drawCircle(ctx, 0, my, 22.5, ds.ink);
  drawCircle(ctx, 0, my, 18.2, undefined, withAlpha(ds.dark, 0.4), 1.1);
  if (ds.icon === 'chest') {
    drawChestIcon(ctx, 0, my + 0.5, 31, { primary: ds.color, secondary: ds.dark, paper: ds.ink });
  } else {
    drawQuestionIcon(ctx, 0, my + 0.5, 33, { primary: ds.dark });
  }

  // Etichetta
  drawWrappedBlock(ctx, ds.label.toUpperCase(), 0, 10.5, {
    maxWidth: 86,
    maxHeight: 27,
    maxLines: 2,
    maxSize: 10.4,
    minSize: 5.4,
    lineHeight: 1.05,
    weight: 900,
    family: 'Georgia, serif',
    color: ds.ink,
    align: 'center',
    tracking: 0.5,
    valign: 'middle',
  });
  drawFittedLine(ctx, 'PESCA UNA CARTA', 0, 42, {
    maxWidth: 86,
    maxSize: 4.9,
    minSize: 3,
    weight: 700,
    family: 'Arial, Helvetica, sans-serif',
    color: ds.ink,
    align: 'center',
    tracking: 0.7,
    alpha: 0.88,
  });
}

function drawPlaceholderContent(
  ctx: Ctx,
  theme: Theme,
  style: ThemeStyle,
  palette: TilePalette,
): void {
  ctx.strokeStyle = withAlpha(style.ink, 0.28);
  ctx.lineWidth = 0.9;
  ctx.beginPath();
  ctx.moveTo(0, -22);
  ctx.lineTo(22, 0);
  ctx.lineTo(0, 22);
  ctx.lineTo(-22, 0);
  ctx.closePath();
  ctx.stroke();
  drawDiamond(ctx, 0, 0, 15, 15, undefined, withAlpha(style.ink, 0.18), 0.7);
  drawFittedLine(ctx, theme.art?.cardBackMark || theme.name || 'M', 0, 0, {
    maxWidth: 30,
    maxSize: 10,
    minSize: 4,
    weight: 800,
    family: 'Georgia, serif',
    color: withAlpha(palette.ink, 0.7),
    align: 'center',
  });
  drawLine(ctx, -32, 27, -11, 27, withAlpha(style.ink, 0.18), 0.8);
  drawLine(ctx, 11, 27, 32, 27, withAlpha(style.ink, 0.18), 0.8);
  drawDiamond(ctx, 0, 27, 3.2, 3.2, withAlpha(style.ink, 0.3));
}

function drawPlaceholderTile(
  ctx: Ctx,
  theme: Theme,
  style: ThemeStyle,
  palette: TilePalette,
): void {
  fillTileBase(ctx, palette);
  strokeTileFrame(ctx, style);
  drawPlaceholderContent(ctx, theme, style, palette);
}

/* -------------------------------------------------------------------------- */
/*                                  Angoli                                    */
/* -------------------------------------------------------------------------- */

function drawCornerBase(ctx: Ctx, style: ThemeStyle, palette: TilePalette): void {
  fillTileBase(ctx, palette);
  // cornice angolo più marcata
  ctx.strokeStyle = withAlpha(style.ink, 0.86);
  ctx.lineWidth = 1.3;
  ctx.strokeRect(-48.5, -48.5, 97, 97);
  ctx.strokeStyle = withAlpha(style.ink, 0.2);
  ctx.lineWidth = 0.55;
  ctx.strokeRect(-45.8, -45.8, 91.6, 91.6);
  ctx.strokeStyle = withAlpha(style.gold, 0.55);
  ctx.lineWidth = 0.8;
  ctx.strokeRect(-44.2, -44.2, 88.4, 88.4);
}

function drawCorner(
  ctx: Ctx,
  theme: Theme,
  style: ThemeStyle,
  palette: TilePalette,
  index: number,
): void {
  drawCornerBase(ctx, style, palette);
  switch (index) {
    case 0:
      drawGoCorner(ctx, theme, style, palette);
      break;
    case 10:
      drawJailCorner(ctx, theme, style, palette);
      break;
    case 20:
      drawFreeCorner(ctx, theme, style, palette);
      break;
    case 30:
      drawGoToJailCorner(ctx, theme, style, palette);
      break;
  }
}

/** Angolo 0 — VIA! (in basso a destra, rotazione 0: la freccia punta a sinistra verso la casella 1). */
function drawGoCorner(ctx: Ctx, theme: Theme, style: ThemeStyle, palette: TilePalette): void {
  const label = themeLabel(theme, 'go', 'VIA!').toUpperCase();
  const salaryLabel = themeLabel(theme, 'salary', 'Stipendio').toUpperCase();
  const currency = theme.labels?.currency || '€';

  // Freccia grande verso sinistra
  const arrowColor = style.go;
  drawArrowIcon(ctx, 2.5, -13, 68, { primary: withAlpha('#000', 0.2) });
  drawArrowIcon(ctx, 1.5, -14, 68, { primary: arrowColor });
  // Testo dentro la freccia
  drawFittedLine(ctx, label, 14.5, -14.2, {
    maxWidth: 26,
    maxSize: 11.4,
    minSize: 4.5,
    weight: 900,
    family: 'Georgia, serif',
    color: '#fff8ea',
    align: 'center',
    stroke: { color: withAlpha(darken(arrowColor, 0.35), 0.75), width: 0.5 },
  });

  // Stipendio
  drawOrnamentRule(ctx, 0, 8.5, 38, withAlpha(style.ink, 0.32), 0.75, 2.4);
  drawFittedLine(ctx, salaryLabel, 0, 19.5, {
    maxWidth: 86,
    maxSize: 5.9,
    minSize: 3.4,
    weight: 700,
    family: 'Arial, Helvetica, sans-serif',
    color: withAlpha(palette.ink, 0.85),
    align: 'center',
    tracking: 1,
  });
  drawFittedLine(ctx, formatMoney(currency, 200), 0, 32.5, {
    maxWidth: 86,
    maxSize: 12.6,
    minSize: 6,
    weight: 800,
    family: 'Georgia, serif',
    color: ensureReadable(arrowColor, palette.ivory, 3),
    align: 'center',
  });
  // piccoli diamanti decorativi
  drawDiamond(ctx, -32, 32.5, 3.2, 3.2, withAlpha(arrowColor, 0.6));
  drawDiamond(ctx, 32, 32.5, 3.2, 3.2, withAlpha(arrowColor, 0.6));
}

/** Angolo 10 — Prigione / In visita (in basso a sinistra, rotazione 0). */
function drawJailCorner(ctx: Ctx, theme: Theme, style: ThemeStyle, palette: TilePalette): void {
  const jailLabel = themeLabel(theme, 'jail', 'In prigione!').toUpperCase();
  const visitLabel = themeLabel(theme, 'justVisiting', 'In visita').toUpperCase();
  const jail = style.jail;

  // Cella con sbarre (zona interna: in alto a destra nel sistema locale)
  const bx = 2;
  const by = -46.5;
  const bw = 45;
  const bh = 33.5;
  const grad = ctx.createLinearGradient(0, by, 0, by + bh);
  grad.addColorStop(0, lighten(jail, 0.14));
  grad.addColorStop(0.55, jail);
  grad.addColorStop(1, darken(jail, 0.16));
  fillRoundRect(ctx, bx + 1.2, by + 1.4, bw, bh, 3.2, 'rgba(0,0,0,0.22)');
  fillRoundRect(ctx, bx, by, bw, bh, 3.2, grad);
  // sagoma visitatore dietro le sbarre
  ctx.save();
  roundRectPath(ctx, bx, by, bw, bh, 3.2);
  ctx.clip();
  ctx.fillStyle = withAlpha('#000000', 0.28);
  const hx = bx + bw * 0.5;
  ctx.beginPath();
  ctx.arc(hx, by + bh * 0.42, 6.2, 0, Math.PI * 2);
  ctx.fill();
  roundRectPath(ctx, hx - 10.5, by + bh * 0.6, 21, bh * 0.5, 7);
  ctx.fill();
  // sbarre
  ctx.strokeStyle = withAlpha('#fff8ea', 0.94);
  ctx.lineWidth = 1.9;
  for (let i = 1; i <= 5; i++) {
    const x = bx + (bw * i) / 6;
    ctx.beginPath();
    ctx.moveTo(x, by);
    ctx.lineTo(x, by + bh);
    ctx.stroke();
  }
  ctx.lineWidth = 2.2;
  ctx.beginPath();
  ctx.moveTo(bx, by + bh * 0.5);
  ctx.lineTo(bx + bw, by + bh * 0.5);
  ctx.stroke();
  ctx.restore();
  strokeRoundRect(ctx, bx, by, bw, bh, 3.2, withAlpha(style.ink, 0.85), 1.3);

  // Etichetta prigione
  const jailInk = ensureReadable(jail, palette.ivory, 3.2);
  drawWrappedBlock(ctx, jailLabel, 0, -10.5, {
    maxWidth: 90,
    maxHeight: 17,
    maxLines: 2,
    maxSize: 8.8,
    minSize: 4.4,
    lineHeight: 1.04,
    weight: 900,
    family: 'Georgia, serif',
    color: jailInk,
    align: 'center',
    valign: 'middle',
  });

  // Divisore
  drawOrnamentRule(ctx, 0, 9.5, 44, withAlpha(style.ink, 0.32), 0.75, 2.5);

  // Zona "in visita"
  drawFittedLine(ctx, visitLabel, 0, 20.5, {
    maxWidth: 86,
    maxSize: 7.2,
    minSize: 3.8,
    weight: 700,
    family: 'Arial, Helvetica, sans-serif',
    color: withAlpha(palette.ink, 0.9),
    align: 'center',
    tracking: 0.8,
  });
  // piccolo passaggio pedonale stilizzato
  drawCircle(ctx, -12, 34, 3.2, withAlpha(palette.ink, 0.65));
  drawCircle(ctx, 0, 34, 3.2, withAlpha(palette.ink, 0.45));
  drawCircle(ctx, 12, 34, 3.2, withAlpha(palette.ink, 0.25));
  drawLine(ctx, -28, 34, -19, 34, withAlpha(palette.ink, 0.35), 0.9);
  drawLine(ctx, 19, 34, 28, 34, withAlpha(palette.ink, 0.35), 0.9);
}

/** Angolo 20 — Parcheggio gratuito (in alto a sinistra, rotazione 180°). */
function drawFreeCorner(ctx: Ctx, theme: Theme, style: ThemeStyle, palette: TilePalette): void {
  const label = themeLabel(theme, 'freeParking', 'Parcheggio gratuito').toUpperCase();
  const free = style.free;

  // Segnale "P"
  fillRoundRect(ctx, -13.6, -43.6, 28, 28, 6, 'rgba(0,0,0,0.22)');
  fillRoundRect(ctx, -14.5, -44.5, 28, 28, 6, free);
  strokeRoundRect(ctx, -14.5, -44.5, 28, 28, 6, withAlpha(style.ink, 0.8), 1.2);
  strokeRoundRect(ctx, -11.6, -41.6, 22.2, 22.2, 4, withAlpha('#fff8ea', 0.55), 0.8);
  drawText(ctx, 'P', 0, -30.2, {
    size: 22,
    weight: 900,
    family: 'Georgia, serif',
    color: '#fff8ea',
    align: 'center',
    baseline: 'middle',
  });

  // Etichetta
  drawWrappedBlock(ctx, label, 0, -11, {
    maxWidth: 88,
    maxHeight: 31,
    maxLines: 3,
    maxSize: 9.4,
    minSize: 4.4,
    lineHeight: 1.06,
    weight: 900,
    family: 'Georgia, serif',
    color: palette.ink,
    align: 'center',
    valign: 'middle',
  });

  // Auto
  const carColor = style.go;
  drawCarIcon(ctx, 0.8, 34.2, 48, { primary: withAlpha('#000', 0.18) });
  drawCarIcon(ctx, 0, 33, 48, {
    primary: carColor,
    secondary: darken(carColor, 0.22),
    paper: palette.ivoryLight,
  });
  // strisce parcheggio
  drawLine(ctx, -36, 44.5, -22, 44.5, withAlpha(style.ink, 0.4), 1);
  drawLine(ctx, 22, 44.5, 36, 44.5, withAlpha(style.ink, 0.4), 1);
}

/** Angolo 30 — Vai in prigione! (in alto a destra, rotazione 180°). */
function drawGoToJailCorner(ctx: Ctx, theme: Theme, style: ThemeStyle, palette: TilePalette): void {
  const label = themeLabel(theme, 'goToJail', 'Vai in prigione!').toUpperCase();
  const jail = style.jail;

  // Agente
  drawPoliceIcon(ctx, -10.5, -20.5, 50, {
    primary: mixColor(style.station, '#141a24', 0.28),
    secondary: style.gold,
    paper: palette.ivoryLight,
  });
  // Medaglione sbarre
  drawCircle(ctx, 28.5, -31.5, 13.6, 'rgba(0,0,0,0.18)');
  drawCircle(ctx, 28, -33, 13.2, palette.ivoryLight, withAlpha(style.ink, 0.7), 1.1);
  drawBarsIcon(ctx, 28, -33, 21, { primary: jail, paper: palette.ivoryLight });
  // freccia dall'agente alle sbarre
  drawLine(ctx, 8.5, -34, 15.5, -34.5, withAlpha(style.ink, 0.5), 1.2);
  drawDiamond(ctx, 17.5, -34.6, 2.6, 2.6, withAlpha(style.ink, 0.55));

  // Etichetta
  drawWrappedBlock(ctx, label, 0, 6, {
    maxWidth: 88,
    maxHeight: 39,
    maxLines: 3,
    maxSize: 9.6,
    minSize: 4.6,
    lineHeight: 1.06,
    weight: 900,
    family: 'Georgia, serif',
    color: palette.ink,
    align: 'center',
    valign: 'middle',
  });
}
