/**
 * A6 — carte:
 *  - carte evento Probabilità/Imprevisti (fronte): texture 1200×1800 (2×) disegnata in unità 600×900
 *  - contratti di proprietà / titoli (fronte, usati anche per showDeed di A7): 600×900
 *  - dorsi mazzo decorati: 600×900
 * Tutto in coordinate 600×900, Canvas 2D puro.
 */

import type { DeckId, GameCard, Theme, ThemeSpace } from '@monopoly/protocol';
import { darken, ensureReadable, lighten, mixColor, withAlpha } from './color';
import {
  buildContractModel,
  buildEventCardModel,
  CARD_H,
  CARD_W,
  effectGlyph,
  EVENT_CARD_H,
  EVENT_CARD_W,
  eventCardBodyLayout,
  type ContractModel,
  type ContractRow,
} from './content';
import {
  drawBarsIcon,
  drawChestIcon,
  drawEffectGlyph,
  drawQuestionIcon,
  drawTrainIcon,
  drawUtilityIcon,
} from './icons';
import {
  createCanvas,
  createGrainPattern,
  drawCircle,
  drawDiamond,
  drawFittedLine,
  drawLine,
  drawOrnamentRule,
  drawRosette,
  drawStar,
  drawText,
  drawWrappedBlock,
  fillPatternRect,
  fillRoundRect,
  measureAt,
  roundRectPath,
  strokeRoundRect,
  type Ctx,
} from './primitives';
import { hashString } from './random';
import { FONT_SANS, FONT_SERIF, getDeckStyle, getThemeStyle, type ThemeStyle } from './theme-style';
import { wrapText } from './text';

export { CARD_H, CARD_W };

/* -------------------------------------------------------------------------- */
/*                            Riconoscimento input                            */
/* -------------------------------------------------------------------------- */

/** true se l'oggetto è una carta evento del mazzo (GameCard). */
export function isGameCardLike(value: unknown): value is GameCard {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  const isDeck = v.deck === 'chance' || v.deck === 'community';
  const looksSpace = typeof v.type === 'string' && !('effect' in v);
  return isDeck && !looksSpace && (typeof v.text === 'string' || 'effect' in v || typeof v.id === 'string');
}

export function isSpaceLike(value: unknown): value is ThemeSpace {
  if (!value || typeof value !== 'object') return false;
  const v = value as Record<string, unknown>;
  return typeof v.name === 'string' && (typeof v.type === 'string' || 'deed' in v || typeof v.index === 'number');
}

/* -------------------------------------------------------------------------- */
/*                               Helper comuni                                */
/* -------------------------------------------------------------------------- */

function drawPaperBackground(ctx: Ctx, style: ThemeStyle, seed: number, ccPaper: boolean): void {
  const base = ccPaper ? lighten(style.paper, 0.35) : style.crema;
  const g = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  g.addColorStop(0, lighten(base, 0.25));
  g.addColorStop(0.48, base);
  g.addColorStop(1, mixColor(base, style.paper, 0.75));
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, CARD_W, CARD_H);
  const grain = createGrainPattern(ctx, 150, seed, style.ink, '#ffffff', 1.15);
  fillPatternRect(ctx, grain, 0, 0, CARD_W, CARD_H, 0.85);
}

function drawCornerBrackets(
  ctx: Ctx,
  x: number,
  y: number,
  sx: number,
  sy: number,
  len: number,
  color: string,
  lineWidth = 2,
  accent?: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  ctx.lineCap = 'square';
  ctx.beginPath();
  ctx.moveTo(x + sx * len, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + sy * len);
  ctx.stroke();
  ctx.restore();
  if (accent) drawDiamond(ctx, x + sx * 12, y + sy * 12, 5, 5, accent);
}

function drawTinyStamp(
  ctx: Ctx,
  cx: number,
  cy: number,
  radius: number,
  color: string,
  paper: string,
  mark: string,
): void {
  drawCircle(ctx, cx, cy, radius, paper, color, 2.2);
  drawCircle(ctx, cx, cy, radius - 5.5, undefined, withAlpha(color, 0.5), 1);
  drawFittedLine(ctx, mark, cx, cy + 0.5, {
    maxWidth: radius * 1.55,
    maxSize: radius * 0.82,
    minSize: 5,
    weight: 900,
    family: FONT_SERIF,
    color,
    align: 'center',
  });
}

/* -------------------------------------------------------------------------- */
/*                          CARTE EVENTO (fronte)                             */
/* -------------------------------------------------------------------------- */

/**
 * Fronte carta evento ad alta risoluzione: canvas 1200×1800 (EVENT_CARD_W×EVENT_CARD_H)
 * disegnato in unità 600×900 tramite `ctx.scale`, così la carta resta nitida quando
 * viene mostrata grande nello slot di lettura 3D.
 */
export function renderEventCard(theme: Theme, card: GameCard): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(EVENT_CARD_W, EVENT_CARD_H);
  const sx = EVENT_CARD_W / CARD_W;
  const sy = EVENT_CARD_H / CARD_H;
  ctx.save();
  ctx.scale(sx, sy);
  drawEventCard(ctx, theme, card);
  ctx.restore();
  return canvas;
}

/** Disegna la carta evento in unità logiche 600×900 (il chiamante applica la scala). */
export function drawEventCard(ctx: Ctx, theme: Theme, card: GameCard): void {
  const style = getThemeStyle(theme);
  const model = buildEventCardModel(theme, card);
  const cc = style.variant === 'cc';
  const rnd = hashString(`${theme.id}:${card?.id || 'card'}:${card?.deck || 'chance'}`);
  const deckColor = model.color;
  const deckDark = model.dark;
  const inkPaper = model.ink;
  const body = eventCardBodyLayout(style.variant);

  // 1. Fondo carta (bordo colorato del mazzo)
  const outer = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  outer.addColorStop(0, deckDark);
  outer.addColorStop(0.45, deckColor);
  outer.addColorStop(1, darken(deckDark, 0.12));
  ctx.fillStyle = outer;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // Trama diamond sul bordo colorato
  ctx.save();
  ctx.strokeStyle = withAlpha(inkPaper, 0.1);
  ctx.lineWidth = 1.6;
  for (let x = -CARD_H; x < CARD_W + CARD_H; x += 26) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + CARD_H, CARD_H);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x - CARD_H, CARD_H);
    ctx.stroke();
  }
  ctx.restore();
  // filetto chiaro sul bordo esterno
  strokeRoundRect(ctx, 9, 9, CARD_W - 18, CARD_H - 18, cc ? 22 : 6, withAlpha(inkPaper, 0.55), 1.6);

  // 2. Pannello interno in carta
  const pad = cc ? 26 : 22;
  const innerR = cc ? 24 : 7;
  ctx.save();
  roundRectPath(ctx, pad, pad, CARD_W - pad * 2, CARD_H - pad * 2, innerR);
  ctx.clip();
  drawPaperBackground(ctx, style, rnd, cc);
  // pattern decorativo interno
  const innerTop = pad;
  const innerBottom = CARD_H - pad;
  if (cc) {
    ctx.fillStyle = withAlpha(deckColor, 0.1);
    for (let y = pad + 14; y < innerBottom; y += 26) {
      for (let x = pad + 14 + ((Math.round(y / 26) % 2) * 13); x < CARD_W - pad; x += 26) {
        ctx.beginPath();
        ctx.arc(x, y, 1.7, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    ctx.strokeStyle = withAlpha(deckColor, 0.055);
    ctx.lineWidth = 2;
    for (let x = -CARD_H; x < CARD_W + CARD_H; x += 28) {
      ctx.beginPath();
      ctx.moveTo(x, innerTop);
      ctx.lineTo(x + CARD_H, innerTop + CARD_H);
      ctx.stroke();
    }
  }
  // grande rosetta/watermark al centro del corpo
  drawRosette(ctx, 300, body.top + body.maxHeight / 2, cc ? 170 : 190, cc ? 10 : 14, withAlpha(deckColor, cc ? 0.07 : 0.055), 1.4);

  // 3. Testata colorata (compatta per lasciare spazio al testo)
  const headerBottom = 150;
  const hg = ctx.createLinearGradient(0, pad, 0, headerBottom);
  hg.addColorStop(0, model.light);
  hg.addColorStop(0.5, deckColor);
  hg.addColorStop(1, deckDark);
  ctx.fillStyle = hg;
  ctx.fillRect(pad, pad, CARD_W - pad * 2, headerBottom - pad);
  // trama testata
  ctx.save();
  ctx.beginPath();
  ctx.rect(pad, pad, CARD_W - pad * 2, headerBottom - pad);
  ctx.clip();
  ctx.strokeStyle = withAlpha(inkPaper, 0.08);
  ctx.lineWidth = 2;
  for (let x = pad - 200; x < CARD_W + 200; x += 22) {
    ctx.beginPath();
    ctx.moveTo(x, headerBottom);
    ctx.lineTo(x + 220, pad);
    ctx.stroke();
  }
  ctx.restore();

  // Testi testata
  drawText(ctx, 'FAN EDITION', 300, pad + 24, {
    size: 11.5,
    weight: 700,
    family: FONT_SANS,
    color: inkPaper,
    align: 'center',
    tracking: 4.2,
    alpha: 0.88,
  });
  const titleY = pad + 70;
  const titleFit = drawFittedLine(ctx, model.label, 300, titleY, {
    maxWidth: 470,
    maxSize: 46,
    minSize: 24,
    weight: 900,
    family: FONT_SERIF,
    color: inkPaper,
    align: 'center',
    tracking: 3,
    stroke: { color: withAlpha(deckDark, 0.8), width: 1.4 },
  });
  // diamanti ai lati del titolo
  const dx = Math.min(258, titleFit.width / 2 + 26);
  if (dx < 262) {
    drawStar(ctx, -dx + 300 - 12, titleY, 4, 9, 3.2, withAlpha(inkPaper, 0.85));
    drawStar(ctx, dx + 300 + 12, titleY, 4, 9, 3.2, withAlpha(inkPaper, 0.85));
  }
  // linea di separazione testata
  drawLine(ctx, pad, headerBottom, CARD_W - pad, headerBottom, inkPaper, 3);
  drawLine(ctx, pad, headerBottom + 5, CARD_W - pad, headerBottom + 5, withAlpha(style.gold, 0.85), 1.4);

  // 4. Medaglione icona a cavallo della testata
  const my = 173;
  const mr = 44;
  if (cc) {
    fillRoundRect(ctx, 300 - mr + 3, my - mr + 5, mr * 2, mr * 2, 21, 'rgba(0,0,0,0.24)');
    fillRoundRect(ctx, 300 - mr, my - mr, mr * 2, mr * 2, 21, inkPaper);
    strokeRoundRect(ctx, 300 - mr, my - mr, mr * 2, mr * 2, 21, deckDark, 2.8);
    strokeRoundRect(ctx, 300 - mr + 8, my - mr + 8, (mr - 8) * 2, (mr - 8) * 2, 13, withAlpha(deckColor, 0.55), 1.5);
  } else {
    drawCircle(ctx, 303, my + 5, mr, 'rgba(0,0,0,0.24)');
    drawCircle(ctx, 300, my, mr, inkPaper, deckDark, 2.8);
    drawCircle(ctx, 300, my, mr - 8, undefined, withAlpha(deckColor, 0.55), 1.5);
  }
  if (model.icon === 'chest') {
    drawChestIcon(ctx, 300, my + 1, 60, { primary: deckColor, secondary: deckDark, paper: inkPaper });
  } else {
    drawQuestionIcon(ctx, 300, my + 1, 65, { primary: deckColor });
  }

  // 5. Corpo: testo della carta (area utile ampia, corpo grande, interlinea generosa)
  // virgolette decorative
  drawText(ctx, '“', 74, body.top + 22, {
    size: 96,
    weight: 900,
    family: FONT_SERIF,
    color: withAlpha(deckColor, 0.16),
    align: 'center',
  });
  drawText(ctx, '”', 526, body.top + body.maxHeight - 16, {
    size: 96,
    weight: 900,
    family: FONT_SERIF,
    color: withAlpha(deckColor, 0.16),
    align: 'center',
  });

  drawWrappedBlock(ctx, model.text, body.centerX, body.top, {
    maxWidth: body.maxWidth,
    maxHeight: body.maxHeight,
    maxLines: body.maxLines,
    maxSize: body.maxSize,
    minSize: body.minSize,
    lineHeight: body.lineHeight,
    weight: 700,
    family: cc ? FONT_SANS : FONT_SERIF,
    color: style.tileInk,
    align: 'center',
    tracking: cc ? 0.1 : 0.15,
    valign: 'middle',
  });

  // 6. Glifo effetto
  const gy = 676;
  const gr = 36;
  if (cc) {
    fillRoundRect(ctx, 300 - gr, gy - gr, gr * 2, gr * 2, 19, lighten(style.paper, 0.4));
    strokeRoundRect(ctx, 300 - gr, gy - gr, gr * 2, gr * 2, 19, deckColor, 2.4);
    strokeRoundRect(ctx, 300 - gr + 7, gy - gr + 7, (gr - 7) * 2, (gr - 7) * 2, 13, withAlpha(deckColor, 0.35), 1.1);
  } else {
    drawCircle(ctx, 300, gy, gr, lighten(style.paper, 0.4), deckColor, 2.4);
    drawCircle(ctx, 300, gy, gr - 7, undefined, withAlpha(deckColor, 0.35), 1.1);
  }
  const glyph = effectGlyph(card?.effect);
  if (glyph === 'jail') {
    drawBarsIcon(ctx, 300, gy, 36, { primary: deckColor, paper: lighten(style.paper, 0.4) });
  } else {
    drawEffectGlyph(ctx, glyph, 300, gy - 1, 39, {
      primary: deckColor,
      secondary: deckDark,
      paper: lighten(style.paper, 0.4),
    });
  }

  // 7. Footer
  drawOrnamentRule(ctx, 300, 760, 170, withAlpha(deckColor, 0.6), 1.8, 5);
  drawFittedLine(ctx, model.footer, 300, 788, {
    maxWidth: 460,
    maxSize: 14.5,
    minSize: 9,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(style.tileInk, 0.82),
    align: 'center',
    tracking: 2.2,
  });
  // motivo a 5 diamanti
  for (let i = -2; i <= 2; i++) {
    drawDiamond(ctx, 300 + i * 26, 824, i === 0 ? 6 : 4, i === 0 ? 6 : 4, withAlpha(deckColor, i === 0 ? 0.8 : 0.45));
  }

  ctx.restore(); // fine clip pannello interno

  // 8. Bordi del pannello e del bordo colorato
  strokeRoundRect(ctx, pad, pad, CARD_W - pad * 2, CARD_H - pad * 2, innerR, withAlpha(deckDark, 0.9), 2.6);
  strokeRoundRect(ctx, pad + 9, pad + 9, CARD_W - (pad + 9) * 2, CARD_H - (pad + 9) * 2, Math.max(2, innerR - 7), withAlpha(inkPaper, 0.6), 1.2);

  // angoli decorativi sul bordo colorato
  const cornerColor = withAlpha(inkPaper, 0.85);
  drawStar(ctx, 40, 40, 4, 11, 4, cornerColor);
  drawStar(ctx, CARD_W - 40, 40, 4, 11, 4, cornerColor);
  drawStar(ctx, 40, CARD_H - 40, 4, 11, 4, cornerColor);
  drawStar(ctx, CARD_W - 40, CARD_H - 40, 4, 11, 4, cornerColor);
}

/* -------------------------------------------------------------------------- */
/*                         CONTRATTI DI PROPRIETÀ (fronte)                    */
/* -------------------------------------------------------------------------- */

export function renderDeedCard(theme: Theme, space: ThemeSpace | undefined): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(CARD_W, CARD_H);
  drawDeedCard(ctx, theme, space);
  return canvas;
}

export function drawDeedCard(ctx: Ctx, theme: Theme, space: ThemeSpace | undefined): void {
  const style = getThemeStyle(theme);
  const model = buildContractModel(theme, space);
  const cc = style.variant === 'cc';
  const header = model.color;
  const headerDark = darken(header, 0.28);
  const headerLight = lighten(header, 0.16);
  const paper = cc ? lighten(style.paper, 0.4) : style.crema;
  const seed = hashString(`${theme.id}:${space?.name || 'deed'}:${model.kind}`);

  // 1. Sfondo carta
  drawPaperBackground(ctx, style, seed, cc);

  // Rosetta filigrana
  drawRosette(ctx, 300, 470, 195, 16, withAlpha(header, 0.05), 1.6);
  drawCircle(ctx, 300, 470, 205, undefined, withAlpha(header, 0.05), 1.2);

  // 2. Cornice decorativa
  ctx.strokeStyle = withAlpha(style.ink, 0.82);
  ctx.lineWidth = 3;
  ctx.strokeRect(16, 16, CARD_W - 32, CARD_H - 32);
  ctx.strokeStyle = ensureReadable(header, paper, 2.6);
  ctx.lineWidth = 1.5;
  ctx.strokeRect(25, 25, CARD_W - 50, CARD_H - 50);
  ctx.strokeStyle = withAlpha(style.gold, 0.75);
  ctx.lineWidth = 0.9;
  ctx.strokeRect(30.5, 30.5, CARD_W - 61, CARD_H - 61);
  drawCornerBrackets(ctx, 34, 34, 1, 1, 34, withAlpha(style.ink, 0.8), 2.4, header);
  drawCornerBrackets(ctx, CARD_W - 34, 34, -1, 1, 34, withAlpha(style.ink, 0.8), 2.4, header);
  drawCornerBrackets(ctx, 34, CARD_H - 34, 1, -1, 34, withAlpha(style.ink, 0.8), 2.4, header);
  drawCornerBrackets(ctx, CARD_W - 34, CARD_H - 34, -1, -1, 34, withAlpha(style.ink, 0.8), 2.4, header);

  // 3. Testata colorata
  const hx = 44;
  const hy = 46;
  const hw = CARD_W - 88;
  const hh = 168;
  const headerR = cc ? 16 : 10;
  fillRoundRect(ctx, hx + 4, hy + 5, hw, hh, headerR, 'rgba(0,0,0,0.2)');
  const hg = ctx.createLinearGradient(0, hy, 0, hy + hh);
  hg.addColorStop(0, headerLight);
  hg.addColorStop(0.5, header);
  hg.addColorStop(1, headerDark);
  fillRoundRect(ctx, hx, hy, hw, hh, headerR, hg);
  // trama testata
  ctx.save();
  roundRectPath(ctx, hx, hy, hw, hh, headerR);
  ctx.clip();
  ctx.strokeStyle = withAlpha(model.textColor, 0.075);
  ctx.lineWidth = 2;
  if (cc) {
    ctx.fillStyle = withAlpha(model.textColor, 0.11);
    for (let y = hy + 14; y < hy + hh; y += 20) {
      for (let x = hx + 14; x < hx + hw; x += 20) {
        ctx.beginPath();
        ctx.arc(x, y, 1.6, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    for (let x = hx - hh; x < hx + hw + hh; x += 22) {
      ctx.beginPath();
      ctx.moveTo(x, hy + hh);
      ctx.lineTo(x + hh, hy);
      ctx.stroke();
    }
  }
  ctx.restore();
  strokeRoundRect(ctx, hx, hy, hw, hh, headerR, withAlpha(model.textColor, 0.5), 1.4);
  strokeRoundRect(ctx, hx + 8, hy + 8, hw - 16, hh - 16, Math.max(2, headerR - 5), withAlpha(model.textColor, 0.34), 1);

  // Kicker
  drawFittedLine(ctx, model.kicker.toUpperCase(), 300, hy + 34, {
    maxWidth: 420,
    maxSize: 13.5,
    minSize: 8,
    weight: 700,
    family: FONT_SANS,
    color: model.textColor,
    align: 'center',
    tracking: 3.4,
    alpha: 0.92,
  });

  const hasIcon = model.icon !== 'none';
  const titleTop = hy + 54;
  const titleH = hasIcon ? 86 : 94;
  drawWrappedBlock(ctx, model.title.toUpperCase(), 300, titleTop, {
    maxWidth: 462,
    maxHeight: titleH,
    maxLines: 2,
    maxSize: 43,
    minSize: 21,
    lineHeight: 1.04,
    weight: 900,
    family: FONT_SERIF,
    color: model.textColor,
    align: 'center',
    tracking: 1.4,
    valign: 'middle',
    stroke: { color: withAlpha(headerDark, 0.55), width: 1 },
  });

  // Medaglione icona per stazione/società
  if (hasIcon) {
    const iy = hy + hh + 2;
    drawCircle(ctx, 303, iy + 4, 34, 'rgba(0,0,0,0.2)');
    drawCircle(ctx, 300, iy, 34, paper, headerDark, 2.8);
    drawCircle(ctx, 300, iy, 27, undefined, withAlpha(header, 0.5), 1.4);
    if (model.icon === 'train') {
      drawTrainIcon(ctx, 300, iy + 1, 60, { primary: headerDark, secondary: header, paper });
    } else {
      drawUtilityIcon(ctx, 300, iy + 1, 60, { primary: headerDark, secondary: header, paper });
    }
  }

  // 4. Tabella affitti / valori
  const tableX = 62;
  const tableW = CARD_W - tableX * 2;
  const tableTop = hasIcon ? 276 : 252;
  const tableBottom = 768;
  const availH = tableBottom - tableTop;
  const dividerGap = 13;

  const labelSize = model.kind === 'utility' ? 17.5 : 20.5;
  const valueSize = model.kind === 'utility' ? 24 : 21.5;
  const labelLineH = labelSize * 1.24;
  const labelWeight = 700;
  const labelMeasure = measureAt(ctx, { weight: labelWeight, family: FONT_SANS })(labelSize);
  const labelMaxW = model.kind === 'utility' ? 350 : 366;

  const prepared = model.rows.map((row, idx) => {
    const lines = wrapText(row.label, labelMeasure, labelMaxW).filter((l) => l.length > 0);
    const textLines = lines.length ? lines : [row.label];
    const natural = textLines.length * labelLineH + 21;
    return {
      row,
      idx,
      lines: textLines,
      natural,
      divider: row.dividerBefore ? dividerGap : 0,
    };
  });

  const naturalTotal = prepared.reduce((sum, p) => sum + p.natural + p.divider, 0);
  const maxRowH = model.kind === 'street' ? 58 : 74;
  let extra = prepared.length ? (availH - naturalTotal) / prepared.length : 0;
  if (extra < 0) extra = 0;
  const heights = prepared.map((p) => Math.min(maxRowH, p.natural + extra));
  const totalH = prepared.reduce((sum, p, i) => sum + heights[i] + p.divider, 0);
  let cursor = tableTop + Math.max(0, (availH - totalH) / 2);

  const accentInk = ensureReadable(header, paper, 3.4);

  for (let i = 0; i < prepared.length; i++) {
    const { row, lines, divider } = prepared[i];
    if (divider > 0) {
      const dy = cursor + divider / 2;
      drawLine(ctx, tableX + 18, dy, 300 - 12, dy, withAlpha(style.ink, 0.28), 1.1);
      drawLine(ctx, 300 + 12, dy, CARD_W - tableX - 18, dy, withAlpha(style.ink, 0.28), 1.1);
      drawDiamond(ctx, 300, dy, 4.5, 4.5, withAlpha(header, 0.65));
      cursor += divider;
    }
    const h = heights[i];
    const cy = cursor + h / 2;
    const rx = tableX - 4;
    const rw = tableW + 8;

    // sfondo riga
    if (row.accent) {
      fillRoundRect(ctx, rx, cursor + 3, rw, h - 6, 8, withAlpha(header, 0.17));
      fillRoundRect(ctx, rx, cursor + 3, 6, h - 6, 3, accentInk);
    } else if (row.strong) {
      fillRoundRect(ctx, rx, cursor + 3, rw, h - 6, 8, withAlpha(header, 0.08));
    } else if (i % 2 === 1) {
      fillRoundRect(ctx, rx, cursor + 3, rw, h - 6, 8, withAlpha(header, 0.035));
    }

    const weight = row.strong || row.accent ? 800 : 600;
    const textColor = row.strong || row.accent ? style.tileInk : withAlpha(style.tileInk, 0.94);
    const lh = labelLineH;
    const startY = cy - ((lines.length - 1) * lh) / 2;
    let lastLineW = 0;
    ctx.font = `${weight} ${labelSize}px ${FONT_SANS}`;
    for (let li = 0; li < lines.length; li++) {
      const w = drawText(ctx, lines[li], tableX, startY + li * lh, {
        size: labelSize,
        weight,
        family: FONT_SANS,
        color: textColor,
        align: 'left',
        baseline: 'middle',
      });
      lastLineW = w;
    }

    if (row.value) {
      // linea puntinata tra etichetta e valore
      const leaderY = lines.length === 1 ? cy : startY + (lines.length - 1) * lh;
      const fromX = tableX + (lines.length === 1 ? lastLineW : 0) + 10;
      ctx.font = `800 ${valueSize}px ${FONT_SANS}`;
      const valueW = ctx.measureText(row.value).width;
      const toX = CARD_W - tableX - valueW - 12;
      if (toX - fromX > 22) {
        ctx.fillStyle = withAlpha(style.ink, 0.32);
        for (let x = fromX; x < toX; x += 6.5) {
          ctx.beginPath();
          ctx.arc(x, leaderY, 1.15, 0, Math.PI * 2);
          ctx.fill();
        }
      }
      drawText(ctx, row.value, CARD_W - tableX, leaderY, {
        size: valueSize,
        weight: 800,
        family: FONT_SANS,
        color: row.strong || row.accent ? accentInk : style.tileInk,
        align: 'right',
        baseline: 'middle',
      });
    }

    cursor += h;
  }

  // 5. Footer con monogramma e nome tema
  drawOrnamentRule(ctx, 300, 786, 190, withAlpha(header, 0.55), 1.6, 5);
  const mark = theme.art?.cardBackMark || theme.name || 'M';
  const markColor = ensureReadable(header, paper, 3);
  const markFit = drawFittedLine(ctx, mark, 300, 812, {
    maxWidth: 230,
    maxSize: 22,
    minSize: 9,
    weight: 900,
    family: FONT_SERIF,
    color: markColor,
    align: 'center',
    tracking: 2.2,
  });
  drawStar(ctx, 300 - markFit.width / 2 - 22, 812, 4, 8, 3, withAlpha(header, 0.65));
  drawStar(ctx, 300 + markFit.width / 2 + 22, 812, 4, 8, 3, withAlpha(header, 0.65));
  drawFittedLine(ctx, model.footer, 300, 840, {
    maxWidth: 470,
    maxSize: 11.8,
    minSize: 7.5,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(style.tileInk, 0.76),
    align: 'center',
    tracking: 2.4,
  });
  for (let i = -1; i <= 1; i++) {
    drawDiamond(ctx, 300 + i * 22, 860, i === 0 ? 4 : 2.8, i === 0 ? 4 : 2.8, withAlpha(header, i === 0 ? 0.7 : 0.45));
  }
}

/* -------------------------------------------------------------------------- */
/*                                  DORSI                                     */
/* -------------------------------------------------------------------------- */

export function renderCardBack(theme: Theme, deck: DeckId): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(CARD_W, CARD_H);
  drawCardBack(ctx, theme, deck);
  return canvas;
}

export function drawCardBack(ctx: Ctx, theme: Theme, deck: DeckId): void {
  const style = getThemeStyle(theme);
  const ds = getDeckStyle(theme, deck);
  const cc = style.variant === 'cc';
  const base = ds.color;
  const dark = ds.dark;
  const ink = ds.ink;
  const deepDark = darken(base, 0.42);

  // 1. Fondo
  const bg = ctx.createLinearGradient(0, 0, CARD_W, CARD_H);
  bg.addColorStop(0, dark);
  bg.addColorStop(0.42, base);
  bg.addColorStop(1, deepDark);
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 2. Reticolo di rombi (griglia ruotata di 45°)
  ctx.save();
  ctx.translate(300, 450);
  ctx.rotate(Math.PI / 4);
  const step = 52;
  const range = 12 * step;
  ctx.lineWidth = 2;
  ctx.strokeStyle = withAlpha(ink, 0.13);
  for (let k = -range; k <= range; k += step) {
    ctx.beginPath();
    ctx.moveTo(k, -range);
    ctx.lineTo(k, range);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(-range, k);
    ctx.lineTo(range, k);
    ctx.stroke();
  }
  // nodi ai vertici del reticolo
  for (let a = -range; a <= range; a += step) {
    for (let b = -range; b <= range; b += step) {
      const gi = Math.round((a + range) / step);
      const gj = Math.round((b + range) / step);
      if ((gi + gj) % 3 === 0) {
        drawDiamond(ctx, a, b, 5.2, 5.2, withAlpha(ink, 0.28));
      } else {
        drawCircle(ctx, a, b, 2.4, withAlpha(ink, 0.24));
      }
    }
  }
  ctx.restore();

  // 3. Vignettatura e bagliore centrale
  const vig = ctx.createRadialGradient(300, 430, 150, 300, 450, 560);
  vig.addColorStop(0, 'rgba(0,0,0,0)');
  vig.addColorStop(0.62, withAlpha(deepDark, 0.18));
  vig.addColorStop(1, withAlpha(deepDark, 0.62));
  ctx.fillStyle = vig;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  const glow = ctx.createRadialGradient(300, 410, 20, 300, 410, 250);
  glow.addColorStop(0, withAlpha(ink, 0.26));
  glow.addColorStop(0.55, withAlpha(ink, 0.08));
  glow.addColorStop(1, withAlpha(ink, 0));
  ctx.fillStyle = glow;
  ctx.fillRect(0, 0, CARD_W, CARD_H);

  // 4. Cornici
  strokeRoundRect(ctx, 14, 14, CARD_W - 28, CARD_H - 28, cc ? 22 : 6, withAlpha(ink, 0.85), 3.4);
  strokeRoundRect(ctx, 25, 25, CARD_W - 50, CARD_H - 50, cc ? 16 : 3, withAlpha(ink, 0.55), 1.6);
  strokeRoundRect(ctx, 33, 33, CARD_W - 66, CARD_H - 66, cc ? 12 : 2, withAlpha(deepDark, 0.6), 1.2);

  // 5. Medaglione centrale con monogramma
  const mx = 300;
  const my = 404;
  const mark = theme.art?.cardBackMark || theme.name || 'M';

  if (cc) {
    fillRoundRect(ctx, mx - 138, my - 138, 284, 284, 60, withAlpha(deepDark, 0.5));
    fillRoundRect(ctx, mx - 142, my - 142, 284, 284, 60, ink);
    strokeRoundRect(ctx, mx - 142, my - 142, 284, 284, 60, deepDark, 5);
    strokeRoundRect(ctx, mx - 126, my - 126, 252, 252, 48, withAlpha(base, 0.7), 2.4);
    strokeRoundRect(ctx, mx - 114, my - 114, 228, 228, 42, withAlpha(base, 0.35), 1.2);
  } else {
    drawCircle(ctx, mx + 6, my + 8, 152, withAlpha(deepDark, 0.5));
    drawCircle(ctx, mx, my, 152, ink);
    drawCircle(ctx, mx, my, 152, undefined, deepDark, 5);
    drawCircle(ctx, mx, my, 135, undefined, withAlpha(base, 0.7), 2.4);
    drawCircle(ctx, mx, my, 122, undefined, withAlpha(base, 0.35), 1.2);
    ctx.save();
    ctx.strokeStyle = withAlpha(ink, 0.55);
    ctx.lineWidth = 1.8;
    ctx.setLineDash([3, 6]);
    ctx.beginPath();
    ctx.arc(mx, my, 163, 0, Math.PI * 2);
    ctx.stroke();
    ctx.restore();
  }

  // piccolo ornamento sopra il monogramma
  drawOrnamentRule(ctx, mx, my - 84, cc ? 76 : 84, withAlpha(base, 0.75), 1.6, 4.5);
  const markColor = ensureReadable(darken(base, 0.12), ink, 3.6);
  drawFittedLine(ctx, mark.toUpperCase(), mx, my + 4, {
    maxWidth: cc ? 190 : 212,
    maxSize: cc ? 86 : 78,
    minSize: 18,
    weight: 900,
    family: FONT_SERIF,
    color: markColor,
    align: 'center',
    tracking: 2.4,
  });
  drawOrnamentRule(ctx, mx, my + 84, cc ? 76 : 84, withAlpha(base, 0.75), 1.6, 4.5);

  // 6. Nastro con nome mazzo
  const label = ds.label.toUpperCase();
  const ribY = 648;
  fillRoundRect(ctx, 300 - 190 + 4, ribY - 29 + 5, 380, 58, 29, withAlpha(deepDark, 0.55));
  fillRoundRect(ctx, 300 - 190, ribY - 29, 380, 58, 29, ink);
  strokeRoundRect(ctx, 300 - 190, ribY - 29, 380, 58, 29, deepDark, 2.6);
  strokeRoundRect(ctx, 300 - 180, ribY - 21, 360, 42, 21, withAlpha(base, 0.45), 1.2);
  drawFittedLine(ctx, label, 300, ribY + 1, {
    maxWidth: 330,
    maxSize: 27,
    minSize: 14,
    weight: 900,
    family: FONT_SERIF,
    color: markColor,
    align: 'center',
    tracking: 3,
  });

  // 7. Footer
  drawOrnamentRule(ctx, 300, 760, 150, withAlpha(ink, 0.5), 1.6, 4.5);
  drawFittedLine(ctx, 'FAN EDITION', 300, 788, {
    maxWidth: 400,
    maxSize: 14,
    minSize: 9,
    weight: 700,
    family: FONT_SANS,
    color: withAlpha(ink, 0.9),
    align: 'center',
    tracking: 4,
  });
  drawFittedLine(ctx, (theme.name || 'Monopoly').toUpperCase(), 300, 816, {
    maxWidth: 430,
    maxSize: 13,
    minSize: 8,
    weight: 600,
    family: FONT_SANS,
    color: withAlpha(ink, 0.72),
    align: 'center',
    tracking: 2.6,
  });

  // 8. Stelle angolari
  for (const [sx, sy] of [
    [46, 46],
    [CARD_W - 46, 46],
    [46, CARD_H - 46],
    [CARD_W - 46, CARD_H - 46],
  ] as const) {
    drawStar(ctx, sx, sy, 4, 12, 4.2, withAlpha(ink, 0.9));
  }
}

/* -------------------------------------------------------------------------- */
/*                          Dispatcher cardFront                              */
/* -------------------------------------------------------------------------- */

/** Fronte carta: carta evento (GameCard) oppure contratto (ThemeSpace), con dispatch runtime. */
export function renderCardFront(theme: Theme, card: GameCard | ThemeSpace): HTMLCanvasElement {
  if (isSpaceLike(card) && !isGameCardLike(card)) {
    return renderDeedCard(theme, card);
  }
  if (isGameCardLike(card)) {
    return renderEventCard(theme, card);
  }
  if (isSpaceLike(card)) {
    return renderDeedCard(theme, card);
  }
  // Fallback difensivo: carta evento vuota
  const fallback: GameCard = {
    id: 'unknown',
    deck: 'chance',
    text: '',
    effect: { type: 'jailFree' },
  };
  return renderEventCard(theme, fallback);
}

/** Chiave di cache stabile per una carta (evento o contratto). */
export function cardCacheKey(card: unknown): string {
  if (isGameCardLike(card)) return `card:${card.id}`;
  if (isSpaceLike(card)) return `deed:${card.index}:${card.name}:${card.type}`;
  return 'card:unknown';
}

// Import solo di tipo usati nelle annotazioni: evitiamo warning.
export type { ContractModel, ContractRow };
