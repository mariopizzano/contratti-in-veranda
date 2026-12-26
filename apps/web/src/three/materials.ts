import * as THREE from 'three';
import type { BanknoteDef, DeckId, GameCard, Theme, ThemeSpace } from '@monopoly/protocol';
import { getCachedThemeArt, type ThemeArtBundle } from '../theme-art';
import { DIE_FACES, spaceCell } from './geometry';
import { COLOR_GROUP_FALLBACK } from './types';

/* ------------------------------------------- utils ------------------------------------------- */

export function mulberry32(seed: number): () => number {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

export function isUsableCanvas(c: unknown): c is HTMLCanvasElement {
  if (!c || typeof c !== 'object') return false;
  const canvas = c as Partial<HTMLCanvasElement>;
  return typeof canvas.width === 'number' && typeof canvas.height === 'number' && canvas.width > 0 && canvas.height > 0;
}

export function safeCall<T>(fn: () => T): T | null {
  try {
    return fn();
  } catch {
    return null;
  }
}

export function createCanvas2D(w: number, h: number): { canvas: HTMLCanvasElement; ctx: CanvasRenderingContext2D | null } {
  const canvas = document.createElement('canvas');
  canvas.width = w;
  canvas.height = h;
  const ctx = canvas.getContext('2d');
  return { canvas, ctx };
}

export function textureFromCanvas(canvas: HTMLCanvasElement | null | undefined, anisotropy = 4): THREE.CanvasTexture | null {
  if (!isUsableCanvas(canvas)) return null;
  const tex = new THREE.CanvasTexture(canvas);
  tex.colorSpace = THREE.SRGBColorSpace;
  tex.anisotropy = anisotropy;
  tex.needsUpdate = true;
  return tex;
}

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
  const rr = Math.max(0, Math.min(r, w / 2, h / 2));
  ctx.beginPath();
  ctx.moveTo(x + rr, y);
  ctx.lineTo(x + w - rr, y);
  ctx.quadraticCurveTo(x + w, y, x + w, y + rr);
  ctx.lineTo(x + w, y + h - rr);
  ctx.quadraticCurveTo(x + w, y + h, x + w - rr, y + h);
  ctx.lineTo(x + rr, y + h);
  ctx.quadraticCurveTo(x, y + h, x, y + h - rr);
  ctx.lineTo(x, y + rr);
  ctx.quadraticCurveTo(x, y, x + rr, y);
  ctx.closePath();
}

function wrapLines(ctx: CanvasRenderingContext2D, text: string, maxWidth: number, maxLines: number): string[] {
  const words = String(text ?? '').split(/\s+/).filter(Boolean);
  const lines: string[] = [];
  let cur = '';
  for (const word of words) {
    const test = cur ? `${cur} ${word}` : word;
    if (ctx.measureText(test).width <= maxWidth || !cur) {
      cur = test;
    } else {
      lines.push(cur);
      cur = word;
      if (lines.length >= maxLines) break;
    }
  }
  if (cur && lines.length < maxLines) lines.push(cur);
  return lines;
}

function groupColor(theme: Theme, space: ThemeSpace | undefined): string {
  if (!space?.group) return '#5b6470';
  return theme.groups?.[space.group]?.color ?? COLOR_GROUP_FALLBACK[space.group] ?? '#5b6470';
}

function deckColor(deck: DeckId): string {
  return deck === 'chance' ? '#c0562c' : '#2d6c8c';
}

function deckLabel(deck: DeckId): string {
  return deck === 'chance' ? 'PROBABILITÀ' : 'IMPREVISTI';
}

/* ------------------------------------ fallback 2D artwork ------------------------------------ */

export function drawFallbackBoard(theme: Theme, size = 1024): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return canvas;
  const pal = theme.art?.palette ?? { board: '#dfe8d9', tile: '#f2f5ee', ink: '#16231c', accent: '#c62828', ribbon: '#c62828' };
  const cw = size / 11;
  ctx.fillStyle = pal.board;
  ctx.fillRect(0, 0, size, size);

  const spaces = theme.spaces ?? [];
  for (let i = 0; i < 40; i++) {
    const space = spaces[i];
    const { col, row } = spaceCell(i);
    const x = col * cw;
    const y = row * cw;
    ctx.fillStyle = pal.tile;
    ctx.fillRect(x, y, cw, cw);

    if (space?.type === 'street' && space.group) {
      ctx.fillStyle = groupColor(theme, space);
      const band = cw * 0.22;
      const pad = cw * 0.03;
      if (row === 10) ctx.fillRect(x + pad, y + pad, cw - pad * 2, band);
      else if (row === 0) ctx.fillRect(x + pad, y + cw - band - pad, cw - pad * 2, band);
      else if (col === 0) ctx.fillRect(x + cw - band - pad, y + pad, band, cw - pad * 2);
      else ctx.fillRect(x + pad, y + pad, band, cw - pad * 2);
    }

    ctx.strokeStyle = pal.ink;
    ctx.lineWidth = Math.max(1, cw * 0.025);
    ctx.strokeRect(x, y, cw, cw);

    const label = (space?.shortName ?? space?.name ?? String(i)).slice(0, 14);
    ctx.fillStyle = pal.ink;
    ctx.font = `600 ${Math.round(cw * 0.11)}px Georgia, serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    const lines = wrapLines(ctx, label, cw * 0.78, 2);
    const cy = row === 0 ? y + cw * 0.66 : row === 10 ? y + cw * 0.32 : y + cw * 0.5;
    lines.forEach((line, li) => ctx.fillText(line, x + cw / 2, cy + (li - (lines.length - 1) / 2) * cw * 0.13));
  }

  // Centre panel
  ctx.fillStyle = pal.board;
  ctx.fillRect(cw, cw, size - 2 * cw, size - 2 * cw);
  const cx = size / 2;
  const cy = size / 2;
  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(-0.18);
  ctx.fillStyle = pal.ribbon;
  ctx.font = `900 ${Math.round(size * 0.1)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(theme.art?.centerTitle ?? 'MONOPOLY', 0, -size * 0.03);
  ctx.restore();
  ctx.fillStyle = pal.ink;
  ctx.font = `600 ${Math.round(size * 0.032)}px Georgia, serif`;
  ctx.textAlign = 'center';
  ctx.fillText(theme.art?.centerSubtitle ?? theme.name ?? '', cx, cy + size * 0.075);
  ctx.strokeStyle = pal.ink;
  ctx.lineWidth = size * 0.004;
  ctx.strokeRect(cw * 1.12, cw * 1.12, size - cw * 2.24, size - cw * 2.24);
  return canvas;
}

export function drawFallbackCardBack(theme: Theme, deck: DeckId): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas2D(256, 360);
  if (!ctx) return canvas;
  const base = deckColor(deck);
  const accent = theme.art?.palette?.accent ?? '#d4af37';
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 360);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 8;
  roundRect(ctx, 14, 14, 228, 332, 16);
  ctx.stroke();
  ctx.lineWidth = 2;
  roundRect(ctx, 26, 26, 204, 308, 10);
  ctx.stroke();
  ctx.save();
  ctx.globalAlpha = 0.18;
  ctx.strokeStyle = '#ffffff';
  ctx.lineWidth = 2;
  for (let i = -6; i < 14; i++) {
    ctx.beginPath();
    ctx.moveTo(i * 36, 30);
    ctx.lineTo(i * 36 + 300, 330);
    ctx.stroke();
    ctx.beginPath();
    ctx.moveTo(i * 36, 330);
    ctx.lineTo(i * 36 + 300, 30);
    ctx.stroke();
  }
  ctx.restore();
  ctx.fillStyle = accent;
  ctx.beginPath();
  ctx.arc(128, 150, 62, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = base;
  ctx.beginPath();
  ctx.arc(128, 150, 52, 0, Math.PI * 2);
  ctx.fill();
  ctx.fillStyle = accent;
  ctx.font = '900 26px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  const mark = (theme.art?.cardBackMark ?? 'MONOPOLY').slice(0, 10);
  ctx.fillText(mark, 128, 150, 92);
  ctx.font = '700 20px Georgia, serif';
  ctx.fillText(deckLabel(deck), 128, 292, 190);
  return canvas;
}

export function drawFallbackCardFront(theme: Theme, card: GameCard): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas2D(256, 360);
  if (!ctx) return canvas;
  const base = deckColor(card.deck);
  const grad = ctx.createLinearGradient(0, 0, 0, 360);
  grad.addColorStop(0, '#fbf6e9');
  grad.addColorStop(1, '#ebe0c8');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 256, 360);
  ctx.fillStyle = base;
  ctx.fillRect(0, 0, 256, 64);
  ctx.fillStyle = '#f7ecd2';
  ctx.font = '800 22px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText(deckLabel(card.deck), 128, 33, 220);
  ctx.strokeStyle = '#8d7b58';
  ctx.lineWidth = 3;
  roundRect(ctx, 10, 10, 236, 340, 12);
  ctx.stroke();
  ctx.fillStyle = '#2a231a';
  ctx.font = '500 17px Georgia, serif';
  const lines = wrapLines(ctx, card.text || '', 196, 9);
  lines.forEach((line, i) => ctx.fillText(line, 128, 108 + i * 25));
  ctx.fillStyle = base;
  ctx.font = '700 13px Georgia, serif';
  ctx.fillText((theme.art?.cardBackMark ?? 'MONOPOLY').slice(0, 22), 128, 330, 200);
  return canvas;
}

export function drawFallbackBanknote(theme: Theme, def: BanknoteDef): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas2D(256, 120);
  if (!ctx) return canvas;
  ctx.fillStyle = def.color || '#3c7a52';
  roundRect(ctx, 0, 0, 256, 120, 14);
  ctx.fill();
  ctx.strokeStyle = def.accent || '#f2e6c8';
  ctx.lineWidth = 5;
  roundRect(ctx, 9, 9, 238, 102, 9);
  ctx.stroke();
  ctx.lineWidth = 2;
  roundRect(ctx, 18, 18, 220, 84, 6);
  ctx.stroke();
  ctx.fillStyle = def.accent || '#f2e6c8';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '900 46px Georgia, serif';
  ctx.fillText(`${theme.labels?.currency ?? '€'}${def.value}`, 128, 58, 180);
  ctx.font = '700 13px Georgia, serif';
  ctx.fillText((theme.art?.centerTitle ?? 'MONOPOLY').slice(0, 20), 128, 96, 170);
  return canvas;
}

function deedSyntheticCard(space: ThemeSpace): GameCard {
  return {
    id: `deed-${space.index}`,
    deck: 'chance',
    text: space.name,
    effect: { type: 'collect', amount: 0 },
  };
}

export function drawFallbackDeed(theme: Theme, space: ThemeSpace): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas2D(512, 720);
  if (!ctx) return canvas;
  const cur = theme.labels?.currency ?? '€';
  const grad = ctx.createLinearGradient(0, 0, 0, 720);
  grad.addColorStop(0, '#faf4e4');
  grad.addColorStop(1, '#e9dcc0');
  ctx.fillStyle = grad;
  ctx.fillRect(0, 0, 512, 720);
  ctx.strokeStyle = '#2c2418';
  ctx.lineWidth = 8;
  roundRect(ctx, 16, 16, 480, 688, 16);
  ctx.stroke();
  ctx.lineWidth = 2;
  roundRect(ctx, 30, 30, 452, 660, 10);
  ctx.stroke();

  // Banner
  ctx.fillStyle = '#231c14';
  ctx.font = '700 20px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.fillText('TITOLO DI PROPRIETÀ', 256, 72);

  const bannerColor = space.deed?.kind === 'street' ? groupColor(theme, space) : '#2a2f3a';
  ctx.fillStyle = bannerColor;
  roundRect(ctx, 56, 100, 400, 92, 10);
  ctx.fill();
  ctx.fillStyle = '#fff8e8';
  ctx.font = '800 34px Georgia, serif';
  const nameLines = wrapLines(ctx, space.name, 360, 2);
  nameLines.forEach((line, i) => ctx.fillText(line, 256, 146 + (i - (nameLines.length - 1) / 2) * 38));

  const deed = space.deed;
  ctx.fillStyle = '#2a231a';
  ctx.textAlign = 'left';
  if (deed) {
    ctx.font = '800 26px Georgia, serif';
    ctx.textAlign = 'center';
    ctx.fillText(`Prezzo ${cur}${deed.price}`, 256, 244);
    ctx.textAlign = 'left';
    ctx.font = '600 22px Georgia, serif';
    let y = 300;
    const row = (label: string, value: string) => {
      ctx.fillStyle = '#3b3125';
      ctx.fillText(label, 66, y);
      ctx.textAlign = 'right';
      ctx.fillStyle = '#1f1912';
      ctx.fillText(value, 446, y);
      ctx.textAlign = 'left';
      ctx.strokeStyle = 'rgba(60,45,25,0.25)';
      ctx.lineWidth = 1;
      ctx.beginPath();
      ctx.moveTo(66, y + 18);
      ctx.lineTo(446, y + 18);
      ctx.stroke();
      y += 46;
    };
    if (deed.kind === 'street') {
      row('Solo terreno', `${cur}${deed.rent[0]}`);
      for (let h = 1; h <= 4; h++) row(`Con ${h} ${h === 1 ? 'casa' : 'case'}`, `${cur}${deed.rent[h]}`);
      row('Con albergo', `${cur}${deed.rent[5]}`);
      ctx.fillStyle = '#2a231a';
      ctx.font = '700 22px Georgia, serif';
      y += 10;
      ctx.fillText(`Costo casa/albergo: ${cur}${deed.houseCost}`, 66, y);
      y += 44;
      ctx.fillText(`Valore ipoteca: ${cur}${deed.mortgage}`, 66, y);
    } else if (deed.kind === 'station') {
      const labels = ['1 stazione', '2 stazioni', '3 stazioni', '4 stazioni'];
      deed.rent.forEach((r, i) => row(labels[i] ?? '', `${cur}${r}`));
      ctx.fillStyle = '#2a231a';
      ctx.font = '700 22px Georgia, serif';
      y += 10;
      ctx.fillText(`Valore ipoteca: ${cur}${deed.mortgage}`, 66, y);
    } else {
      row('1 società', `dadi × ${deed.multipliers[0]}`);
      row('2 società', `dadi × ${deed.multipliers[1]}`);
      ctx.fillStyle = '#2a231a';
      ctx.font = '700 22px Georgia, serif';
      y += 10;
      ctx.fillText(`Valore ipoteca: ${cur}${deed.mortgage}`, 66, y);
    }
  }
  ctx.fillStyle = 'rgba(44,36,24,0.6)';
  ctx.font = '500 15px Georgia, serif';
  ctx.textAlign = 'center';
  ctx.fillText((theme.art?.disclaimer ?? '').slice(0, 90), 256, 674, 420);
  return canvas;
}

export function deedCanvasFor(art: ThemeArtBundle | null, theme: Theme, space: ThemeSpace): HTMLCanvasElement {
  if (art) {
    // A6 optionally exposes a dedicated deed renderer; prefer it when available.
    const rich = art as ThemeArtBundle & { deedCard?: (s?: ThemeSpace) => HTMLCanvasElement };
    if (typeof rich.deedCard === 'function') {
      const c = safeCall(() => rich.deedCard!(space));
      if (isUsableCanvas(c) && c.width >= 200 && c.height >= 200) return c;
    }
    // Contract fallback: cardFront() of the synthetic deed card (placeholder-sized canvases are ignored).
    const c2 = safeCall(() => art.cardFront(deedSyntheticCard(space)));
    if (isUsableCanvas(c2) && c2.width >= 200 && c2.height >= 200) return c2;
  }
  return drawFallbackDeed(theme, space);
}

export function boardCanvasFor(art: ThemeArtBundle | null, theme: Theme, hd: boolean): HTMLCanvasElement {
  if (art) {
    const order = hd
      ? [safeCall(() => art.boardTexture), safeCall(() => art.boardTextureMobile)]
      : [safeCall(() => art.boardTextureMobile), safeCall(() => art.boardTexture)];
    for (const c of order) {
      if (isUsableCanvas(c) && c.width >= 256 && c.height >= 256) return c;
    }
  }
  return drawFallbackBoard(theme, hd ? 2048 : 1024);
}

export function cardBackCanvasFor(art: ThemeArtBundle | null, theme: Theme, deck: DeckId): HTMLCanvasElement {
  if (art) {
    const c = safeCall(() => art.cardBack(deck));
    if (isUsableCanvas(c) && c.width >= 128 && c.height >= 128) return c;
    if (isUsableCanvas(c) && !(c.width === 64 && c.height === 64)) return c;
  }
  return drawFallbackCardBack(theme, deck);
}

export function cardFrontCanvasFor(art: ThemeArtBundle | null, theme: Theme, card: GameCard): HTMLCanvasElement {
  if (art) {
    const c = safeCall(() => art.cardFront(card));
    if (isUsableCanvas(c) && c.width >= 128 && c.height >= 128) return c;
  }
  return drawFallbackCardFront(theme, card);
}

export function banknoteCanvasFor(art: ThemeArtBundle | null, theme: Theme, def: BanknoteDef): HTMLCanvasElement {
  if (art) {
    const c = safeCall(() => art.banknote(def));
    if (isUsableCanvas(c) && c.width >= 128 && c.height >= 64) return c;
  }
  return drawFallbackBanknote(theme, def);
}

export function createFallbackArt(theme: Theme): ThemeArtBundle {
  let board: HTMLCanvasElement | null = null;
  const getBoard = () => (board ??= drawFallbackBoard(theme, 1024));
  return {
    themeId: theme.id,
    get boardTexture() {
      return getBoard();
    },
    get boardTextureMobile() {
      return getBoard();
    },
    cardFront: (card: GameCard) => drawFallbackCardFront(theme, card),
    cardBack: (deck: DeckId) => drawFallbackCardBack(theme, deck),
    banknote: (def: BanknoteDef) => drawFallbackBanknote(theme, def),
  };
}

/** Returns the cached theme art bundle (A6) or a local fallback if the generator throws. */
export function getArtForTheme(theme: Theme): ThemeArtBundle | null {
  let bundle: ThemeArtBundle | null = null;
  try {
    bundle = getCachedThemeArt(theme);
  } catch {
    bundle = null;
  }
  if (bundle) return bundle;
  return safeCall(() => createFallbackArt(theme));
}

/* ------------------------------------- procedural textures ------------------------------------- */

/** Walnut wood grain for the table top. */
export function createWoodTexture(): THREE.CanvasTexture | null {
  const size = 1024;
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return null;
  const rnd = mulberry32(20240517);
  ctx.fillStyle = '#d9bf98';
  ctx.fillRect(0, 0, size, size);
  const planks = 8;
  const plankH = size / planks;
  for (let p = 0; p < planks; p++) {
    const y0 = p * plankH;
    const tone = 0.95 + rnd() * 0.09;
    ctx.fillStyle = `rgb(${Math.round(222 * tone)}, ${Math.round(195 * tone)}, ${Math.round(156 * tone)})`;
    ctx.fillRect(0, y0, size, plankH);
    // grain lines
    for (let g = 0; g < 26; g++) {
      const gy = y0 + rnd() * plankH;
      const amp = 4 + rnd() * 10;
      const light = rnd() > 0.5;
      ctx.strokeStyle = light ? `rgba(255, 246, 228, ${0.08 + rnd() * 0.14})` : `rgba(140, 98, 54, ${0.05 + rnd() * 0.12})`;
      ctx.lineWidth = 1 + rnd() * 2.2;
      ctx.beginPath();
      const phase = rnd() * Math.PI * 2;
      const freq = 0.004 + rnd() * 0.008;
      for (let x = 0; x <= size; x += 16) {
        const yy = gy + Math.sin(x * freq + phase) * amp;
        if (x === 0) ctx.moveTo(x, yy);
        else ctx.lineTo(x, yy);
      }
      ctx.stroke();
    }
    // plank seam
    ctx.fillStyle = 'rgba(120, 84, 48, 0.32)';
    ctx.fillRect(0, y0, size, 2.5);
    ctx.fillStyle = 'rgba(255, 214, 160, 0.05)';
    ctx.fillRect(0, y0 + 3, size, 1.5);
  }
  // knots
  for (let k = 0; k < 7; k++) {
    const kx = rnd() * size;
    const ky = rnd() * size;
    for (let r = 4; r < 26; r += 4) {
      ctx.strokeStyle = `rgba(130, 88, 46, ${0.12 - r * 0.003})`;
      ctx.lineWidth = 2;
      ctx.beginPath();
      ctx.ellipse(kx, ky, r * 1.6, r, 0.2, 0, Math.PI * 2);
      ctx.stroke();
    }
  }
  // soft sheen
  const sheen = ctx.createRadialGradient(size * 0.35, size * 0.3, 40, size * 0.5, size * 0.5, size * 0.75);
  sheen.addColorStop(0, 'rgba(255, 225, 180, 0.14)');
  sheen.addColorStop(0.55, 'rgba(255, 225, 180, 0.02)');
  sheen.addColorStop(1, 'rgba(120, 84, 48, 0.08)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, size, size);
  const tex = textureFromCanvas(canvas, 8);
  if (tex) {
    tex.wrapS = THREE.RepeatWrapping;
    tex.wrapT = THREE.RepeatWrapping;
  }
  return tex;
}

/** Soft radial glow sprite (white, alpha falloff). */
export function createGlowTexture(): THREE.CanvasTexture | null {
  const { canvas, ctx } = createCanvas2D(256, 256);
  if (!ctx) return null;
  const g = ctx.createRadialGradient(128, 128, 4, 128, 128, 126);
  g.addColorStop(0, 'rgba(255,255,255,0.95)');
  g.addColorStop(0.35, 'rgba(255,255,255,0.45)');
  g.addColorStop(0.7, 'rgba(255,255,255,0.12)');
  g.addColorStop(1, 'rgba(255,255,255,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 256, 256);
  return textureFromCanvas(canvas, 1);
}

/** Round soft blob shadow texture. */
export function createBlobShadowTexture(): THREE.CanvasTexture | null {
  const { canvas, ctx } = createCanvas2D(128, 128);
  if (!ctx) return null;
  const g = ctx.createRadialGradient(64, 64, 6, 64, 64, 62);
  g.addColorStop(0, 'rgba(0,0,0,0.7)');
  g.addColorStop(0.55, 'rgba(0,0,0,0.38)');
  g.addColorStop(1, 'rgba(0,0,0,0)');
  ctx.fillStyle = g;
  ctx.fillRect(0, 0, 128, 128);
  const tex = textureFromCanvas(canvas, 1);
  if (tex) tex.colorSpace = THREE.NoColorSpace;
  return tex;
}

/** Warm orange halo ring used for jailed tokens. */
export function createGlowTextureNoSRGB(): THREE.CanvasTexture | null {
  const t = createGlowTexture();
  if (t) t.colorSpace = THREE.NoColorSpace;
  return t;
}

/* ------------------------------------------- dice pips ------------------------------------------- */

/**
 * Pip centres in face UV space. RoundedBoxGeometry (side 0.72, radius 0.11) maps the flat central
 * part of each face to roughly UV 0.13..0.87, so all pips stay well inside the flat area and are
 * never stretched over the rounded bevel.
 */
const PIP_LAYOUT: Record<number, ReadonlyArray<readonly [number, number]>> = {
  1: [[0.5, 0.5]],
  2: [
    [0.28, 0.28],
    [0.72, 0.72],
  ],
  3: [
    [0.26, 0.26],
    [0.5, 0.5],
    [0.74, 0.74],
  ],
  4: [
    [0.28, 0.28],
    [0.72, 0.28],
    [0.28, 0.72],
    [0.72, 0.72],
  ],
  5: [
    [0.26, 0.26],
    [0.74, 0.26],
    [0.5, 0.5],
    [0.26, 0.74],
    [0.74, 0.74],
  ],
  6: [
    [0.3, 0.25],
    [0.7, 0.25],
    [0.3, 0.5],
    [0.7, 0.5],
    [0.3, 0.75],
    [0.7, 0.75],
  ],
};

export function drawPipFace(value: number): HTMLCanvasElement {
  const size = 256;
  const { canvas, ctx } = createCanvas2D(size, size);
  if (!ctx) return canvas;
  // Glossy ivory face: warm base with a soft top-left sheen and a subtle darker rim.
  const bg = ctx.createLinearGradient(0, 0, size, size);
  bg.addColorStop(0, '#fffaf0');
  bg.addColorStop(0.55, '#f4ead4');
  bg.addColorStop(1, '#e4d7bc');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, size, size);
  const sheen = ctx.createRadialGradient(size * 0.36, size * 0.3, 8, size * 0.5, size * 0.5, size * 0.75);
  sheen.addColorStop(0, 'rgba(255,255,255,0.5)');
  sheen.addColorStop(0.45, 'rgba(255,255,255,0.08)');
  sheen.addColorStop(1, 'rgba(120,96,62,0.2)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, size, size);
  // Very subtle inner bevel line (kept inside the flat face, no hard border on the rounded edge).
  ctx.strokeStyle = 'rgba(140, 116, 80, 0.22)';
  ctx.lineWidth = 2;
  roundRect(ctx, 26, 26, size - 52, size - 52, 26);
  ctx.stroke();

  const pips = PIP_LAYOUT[Math.max(1, Math.min(6, Math.round(value)))] ?? PIP_LAYOUT[1]!;
  // Slightly larger pips with a recessed darker well around a deep glossy centre.
  const r = size * 0.094;
  for (const [px, py] of pips) {
    const cx = px * size;
    const cy = py * size;
    // Recessed well (soft dark halo -> gives the drilled-in depth impression).
    const well = ctx.createRadialGradient(cx, cy, r * 0.55, cx, cy, r * 1.32);
    well.addColorStop(0, 'rgba(40, 30, 18, 0.42)');
    well.addColorStop(0.7, 'rgba(70, 54, 34, 0.18)');
    well.addColorStop(1, 'rgba(70, 54, 34, 0)');
    ctx.fillStyle = well;
    ctx.beginPath();
    ctx.arc(cx, cy, r * 1.32, 0, Math.PI * 2);
    ctx.fill();
    // Deep pip body.
    const g = ctx.createRadialGradient(cx - r * 0.28, cy - r * 0.3, r * 0.08, cx, cy, r);
    g.addColorStop(0, '#4a443c');
    g.addColorStop(0.42, '#211e1a');
    g.addColorStop(0.82, '#0e0d0b');
    g.addColorStop(1, '#050505');
    ctx.fillStyle = g;
    ctx.beginPath();
    ctx.arc(cx, cy, r, 0, Math.PI * 2);
    ctx.fill();
    // Tiny specular glint inside the recess.
    const glint = ctx.createRadialGradient(cx - r * 0.34, cy - r * 0.36, 0.5, cx - r * 0.34, cy - r * 0.36, r * 0.34);
    glint.addColorStop(0, 'rgba(255, 246, 226, 0.55)');
    glint.addColorStop(1, 'rgba(255, 246, 226, 0)');
    ctx.fillStyle = glint;
    ctx.beginPath();
    ctx.arc(cx - r * 0.34, cy - r * 0.36, r * 0.34, 0, Math.PI * 2);
    ctx.fill();
  }
  return canvas;
}

/**
 * Six glossy-ivory materials in RoundedBoxGeometry (= BoxGeometry) group order
 * (+X, -X, +Y, -Y, +Z, -Z), faces from DIE_FACES (opposites sum to 7).
 */
export function createDieMaterials(): THREE.MeshPhysicalMaterial[] {
  return DIE_FACES.map((value) => {
    const tex = textureFromCanvas(drawPipFace(value), 8);
    return new THREE.MeshPhysicalMaterial({
      map: tex,
      color: '#ffffff',
      roughness: 0.24,
      metalness: 0.02,
      clearcoat: 0.7,
      clearcoatRoughness: 0.16,
      envMapIntensity: 0.85,
    });
  });
}

/* ---------------------------------------- mortgage label ---------------------------------------- */

let mortgageTex: THREE.CanvasTexture | null = null;
let mortgageCanvas: HTMLCanvasElement | null = null;

export function getMortgageTexture(): THREE.CanvasTexture | null {
  if (mortgageTex) return mortgageTex;
  if (!mortgageCanvas) {
    const { canvas, ctx } = createCanvas2D(512, 144);
    if (ctx) {
      ctx.clearRect(0, 0, 512, 144);
      ctx.fillStyle = 'rgba(110, 16, 16, 0.94)';
      roundRect(ctx, 6, 20, 500, 104, 22);
      ctx.fill();
      ctx.strokeStyle = '#f0d7a2';
      ctx.lineWidth = 6;
      roundRect(ctx, 16, 30, 480, 84, 16);
      ctx.stroke();
      ctx.fillStyle = '#f9e9c8';
      ctx.font = '900 62px Georgia, serif';
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      ctx.fillText('IPOTECATA', 256, 74, 430);
    }
    mortgageCanvas = canvas;
  }
  mortgageTex = textureFromCanvas(mortgageCanvas, 8);
  return mortgageTex;
}

/* ---------------------------------------- reading slot backdrop ---------------------------------------- */

let readingBackdropTex: THREE.CanvasTexture | null = null;

/** Soft dark halo placed behind the reading card/deed so it separates from the board (no glare). */
export function getReadingBackdropTexture(): THREE.CanvasTexture | null {
  if (readingBackdropTex) return readingBackdropTex;
  const w = 256;
  const h = 384;
  const { canvas, ctx } = createCanvas2D(w, h);
  if (ctx) {
    ctx.clearRect(0, 0, w, h);
    // Layered rounded rects: alpha accumulates towards the centre for a soft drop-shadow edge.
    const layers = 10;
    for (let i = 0; i < layers; i++) {
      const t = i / (layers - 1);
      const insetX = 22 - 20 * t;
      const insetY = 26 - 24 * t;
      const r = 26 - 16 * t;
      ctx.fillStyle = `rgba(0, 0, 0, ${0.1 + 0.06 * t})`;
      roundRect(ctx, insetX, insetY, w - insetX * 2, h - insetY * 2, r);
      ctx.fill();
    }
  }
  readingBackdropTex = textureFromCanvas(canvas, 1);
  return readingBackdropTex;
}

/* ---------------------------------------- player badge (my properties) ---------------------------------------- */

const badgeTextures = new Map<string, THREE.CanvasTexture | null>();

/**
 * Round badge with the player index (1..8) on a canvas, coloured with the player colour.
 * White bold digits with a dark outline stay readable on every palette colour (colour-blind aid).
 */
export function getPlayerBadgeTexture(index: number, color: string): THREE.CanvasTexture | null {
  const n = Math.max(1, Math.min(8, Math.trunc(index)));
  const key = `${n}|${color}`;
  if (badgeTextures.has(key)) return badgeTextures.get(key) ?? null;
  const size = 128;
  const { canvas, ctx } = createCanvas2D(size, size);
  if (ctx) {
    ctx.clearRect(0, 0, size, size);
    // Outer dark rim for contrast on bright tiles.
    ctx.fillStyle = 'rgba(8, 10, 9, 0.9)';
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 58, 0, Math.PI * 2);
    ctx.fill();
    // Player-colour disc.
    ctx.fillStyle = color;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 50, 0, Math.PI * 2);
    ctx.fill();
    // Gold inner ring.
    ctx.strokeStyle = '#f7e3ad';
    ctx.lineWidth = 5;
    ctx.beginPath();
    ctx.arc(size / 2, size / 2, 44, 0, Math.PI * 2);
    ctx.stroke();
    // Number.
    ctx.font = '900 68px "Segoe UI", Arial, sans-serif';
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.lineJoin = 'round';
    ctx.lineWidth = 10;
    ctx.strokeStyle = 'rgba(10, 12, 10, 0.92)';
    ctx.strokeText(String(n), size / 2, size / 2 + 4);
    ctx.fillStyle = '#ffffff';
    ctx.fillText(String(n), size / 2, size / 2 + 4);
  }
  const tex = textureFromCanvas(canvas, 8);
  badgeTextures.set(key, tex);
  return tex;
}

/* ---------------------------------------- token materials ---------------------------------------- */

export interface TokenMaterialSet {
  metal: THREE.MeshStandardMaterial;
  dark: THREE.MeshStandardMaterial;
  accent: THREE.MeshStandardMaterial;
  ring: THREE.MeshStandardMaterial;
  halo: THREE.MeshBasicMaterial;
  shadow: THREE.MeshBasicMaterial;
  /** Fadeable materials (body of the token). */
  all: THREE.Material[];
  dispose(): void;
}

let blobTexShared: THREE.CanvasTexture | null = null;
export function getBlobShadowTexture(): THREE.CanvasTexture | null {
  if (!blobTexShared) blobTexShared = createBlobShadowTexture();
  return blobTexShared;
}

/**
 * Token materials: polished steel model with graphite and brass details on an owner-colour base.
 * The slight emissive keeps the steel readable from the overview.
 */
export function createTokenMaterials(color: string): TokenMaterialSet {
  const metal = new THREE.MeshStandardMaterial({
    color: '#f3f6f8',
    metalness: 0.62,
    roughness: 0.27,
    emissive: '#8b97a1',
    emissiveIntensity: 0.24,
    envMapIntensity: 1.7,
  });
  const dark = new THREE.MeshStandardMaterial({
    color: '#22272e',
    metalness: 0.45,
    roughness: 0.42,
    envMapIntensity: 0.9,
  });
  const accent = new THREE.MeshStandardMaterial({
    color: '#e0ab4a',
    metalness: 0.88,
    roughness: 0.26,
    emissive: '#5a3c0c',
    emissiveIntensity: 0.2,
    envMapIntensity: 1.35,
  });
  const ring = new THREE.MeshStandardMaterial({
    color,
    emissive: color,
    emissiveIntensity: 0.22,
    metalness: 0.1,
    roughness: 0.32,
    envMapIntensity: 0.8,
  });
  const halo = new THREE.MeshBasicMaterial({
    color: '#ffb056',
    transparent: true,
    opacity: 0.78,
    blending: THREE.AdditiveBlending,
    depthWrite: false,
    toneMapped: false,
    side: THREE.DoubleSide,
  });
  const shadow = new THREE.MeshBasicMaterial({
    map: getBlobShadowTexture(),
    transparent: true,
    opacity: 0.42,
    depthWrite: false,
    toneMapped: false,
    color: '#000000',
  });
  const all: THREE.Material[] = [metal, dark, accent, ring];
  return {
    metal,
    dark,
    accent,
    ring,
    halo,
    shadow,
    all,
    dispose() {
      for (const m of [...all, halo, shadow]) m.dispose();
    },
  };
}

/** Ombra d'appoggio morbida sotto il tabellone (quadrata, sempre attiva anche senza ombre in tempo reale). */
export function createBoardShadowTexture(): THREE.CanvasTexture | null {
  const { canvas, ctx } = createCanvas2D(256, 256);
  if (!ctx) return null;
  ctx.shadowColor = 'rgba(0,0,0,1)';
  ctx.shadowBlur = 26;
  ctx.shadowOffsetX = 1000;
  ctx.fillRect(34 - 1000, 34, 188, 188);
  return textureFromCanvas(canvas, 1);
}
