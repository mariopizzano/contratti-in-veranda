/**
 * A7d — Disegno su canvas 2D delle texture del tavolo (plance patrimonio, cornici, vassoio scambio,
 * targhette, buste, carte prigione, fallback per contratti/banconote).
 *
 * Tutto locale, nessun asset di rete. Se `document` non esiste (SSR/test Node) le funzioni
 * restituiscono `null` e i componenti semplicemente non disegnano la texture.
 */
import type { BanknoteDef, Theme, ThemeSpace, TokenId } from '@monopoly/protocol';
import { TOKEN_SHAPES } from '../../ui/tokenShapes';
import { BANKNOTE_FALLBACK, BANKNOTE_VALUES } from './banknotes';
import { formatDeskMoney } from './wealth';

export const FONT_SERIF = 'Georgia, "Palatino Linotype", "Times New Roman", serif';
export const FONT_SANS = '"Segoe UI", "Helvetica Neue", Arial, sans-serif';

export const GOLD = '#8fa1af';
export const GOLD_BRIGHT = '#ffffff';
export const GOLD_DARK = '#5b6874';
export const CREAM = '#f0f4f7';
export const INK = '#1c1812';
export const FELT_DARK = '#1a242e';
export const PLATE_BG = '#17202a';

export interface Canvas2D {
  canvas: HTMLCanvasElement;
  ctx: CanvasRenderingContext2D;
}

export function makeCanvas(w: number, h: number): Canvas2D | null {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') return null;
  try {
    const canvas = document.createElement('canvas');
    canvas.width = Math.max(1, Math.round(w));
    canvas.height = Math.max(1, Math.round(h));
    const ctx = canvas.getContext('2d');
    if (!ctx) return null;
    return { canvas, ctx };
  } catch {
    return null;
  }
}

function roundRectPath(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number): void {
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

function roundRect(ctx: CanvasRenderingContext2D, x: number, y: number, w: number, h: number, r: number, fill: string | CanvasGradient, stroke?: string, lineWidth = 2): void {
  roundRectPath(ctx, x, y, w, h, r);
  ctx.fillStyle = fill;
  ctx.fill();
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

interface FitTextOptions {
  maxWidth: number;
  maxSize: number;
  minSize?: number;
  weight?: number;
  family?: string;
  color?: string;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
}

/** Disegna testo rimpicciolendolo fino a stare in `maxWidth`; restituisce la dimensione usata. */
export function drawFitted(ctx: CanvasRenderingContext2D, text: string, x: number, y: number, o: FitTextOptions): number {
  const fam = o.family ?? FONT_SERIF;
  const weight = o.weight ?? 700;
  const min = o.minSize ?? 10;
  let size = o.maxSize;
  const str = String(text ?? '');
  for (; size > min; size -= 1) {
    ctx.font = `${weight} ${size}px ${fam}`;
    if (ctx.measureText(str).width <= o.maxWidth) break;
  }
  ctx.font = `${weight} ${size}px ${fam}`;
  ctx.fillStyle = o.color ?? CREAM;
  ctx.textAlign = o.align ?? 'left';
  ctx.textBaseline = o.baseline ?? 'middle';
  ctx.fillText(str, x, y, o.maxWidth);
  return size;
}

function textWidth(ctx: CanvasRenderingContext2D, text: string, size: number, weight: number, family: string): number {
  ctx.font = `${weight} ${size}px ${family}`;
  return ctx.measureText(text).width;
}

/** Schiarisce un colore hex (per testo colorato leggibile su fondo scuro). */
export function lightenHex(hex: string, amount = 0.28): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return '#e8dcc2';
  const n = parseInt(m[1]!, 16);
  const r = (n >> 16) & 255;
  const g = (n >> 8) & 255;
  const b = n & 255;
  const mix = (c: number) => Math.round(c + (255 - c) * amount);
  return `rgb(${mix(r)}, ${mix(g)}, ${mix(b)})`;
}

function groupColorOf(theme: Theme, space: ThemeSpace | undefined): string {
  if (space?.group) {
    const g = theme.groups?.[space.group];
    if (g?.color) return g.color;
  }
  if (space?.deed?.kind === 'station') return '#3b4350';
  if (space?.deed?.kind === 'utility') return '#4a4030';
  return '#5b6470';
}

/* -------------------------------------------------------------------------- */
/*                              Plancia giocatore                             */
/* -------------------------------------------------------------------------- */

/** Vassoio di legno della plancia: 640×504 (aspetto 2.80/2.20), bordo nel colore del giocatore. */
export function drawPanelFrame(color: string, isLocal: boolean): HTMLCanvasElement | null {
  const c = makeCanvas(640, 504);
  if (!c) return null;
  const { canvas, ctx } = c;
  const wood = ctx.createLinearGradient(0, 0, 0, 504);
  wood.addColorStop(0, '#8a5a38');
  wood.addColorStop(1, '#6b4228');
  roundRect(ctx, 6, 6, 628, 492, 38, wood);
  ctx.save();
  roundRectPath(ctx, 6, 6, 628, 492, 38);
  ctx.clip();
  // venature
  ctx.lineWidth = 2;
  for (let i = 0; i < 34; i++) {
    const y = 8 + i * 15;
    ctx.strokeStyle = i % 3 === 0 ? 'rgba(48,24,10,0.26)' : 'rgba(255,214,164,0.10)';
    ctx.beginPath();
    ctx.moveTo(0, y);
    ctx.bezierCurveTo(200, y + Math.sin(i * 1.7) * 9, 430, y - Math.cos(i * 2.3) * 9, 640, y + Math.sin(i) * 5);
    ctx.stroke();
  }
  // incavo delle banconote, davanti al cartellino
  roundRect(ctx, 26, 424, 588, 62, 16, 'rgba(38,18,8,0.42)');
  ctx.restore();
  roundRectPath(ctx, 13, 13, 614, 478, 32);
  ctx.strokeStyle = color || GOLD;
  ctx.lineWidth = isLocal ? 14 : 8;
  ctx.stroke();
  roundRectPath(ctx, 23, 23, 594, 458, 24);
  ctx.strokeStyle = 'rgba(255,226,170,0.45)';
  ctx.lineWidth = 2;
  ctx.stroke();
  return canvas;
}

export interface WealthCardModel {
  name: string;
  color: string;
  tokenId: TokenId;
  cash: number;
  immovable: number;
  total: number;
  isLocal: boolean;
  currency: string;
}

/** Inchiostro più leggibile (scuro o bianco) sopra un colore pieno, per contrasto WCAG. */
export function inkOn(hex: string): string {
  const m = /^#?([0-9a-f]{6})$/i.exec(String(hex ?? '').trim());
  if (!m) return '#ffffff';
  const n = parseInt(m[1]!, 16);
  const lin = (v: number) => (v <= 0.04045 ? v / 12.92 : ((v + 0.055) / 1.055) ** 2.4);
  const l = 0.2126 * lin(((n >> 16) & 255) / 255) + 0.7152 * lin(((n >> 8) & 255) / 255) + 0.0722 * lin((n & 255) / 255);
  // 0.0151: luminanza di #2a1c12
  return 1.05 / (l + 0.05) >= (l + 0.05) / (0.0151 + 0.05) ? '#ffffff' : '#2a1c12';
}

function drawToken(ctx: CanvasRenderingContext2D, id: TokenId, cx: number, cy: number, size: number, color: string): void {
  const k = size / 24;
  ctx.save();
  ctx.translate(cx - size / 2, cy - size / 2);
  ctx.scale(k, k);
  ctx.strokeStyle = color;
  ctx.fillStyle = color;
  ctx.lineWidth = 1.9;
  ctx.lineCap = 'round';
  ctx.lineJoin = 'round';
  for (const s of TOKEN_SHAPES[id] ?? TOKEN_SHAPES.tophat) {
    if ('d' in s) {
      ctx.stroke(new Path2D(s.d));
      continue;
    }
    ctx.beginPath();
    ctx.ellipse(s.cx, s.cy, s.rx, s.ry, 0, 0, Math.PI * 2);
    if (s.filled) ctx.fill();
    else ctx.stroke();
  }
  ctx.restore();
}

/** Rosone da banconota: curve intrecciate attorno a un centro. */
function drawRosette(ctx: CanvasRenderingContext2D, cx: number, cy: number, r: number, color: string, alpha: number): void {
  ctx.save();
  ctx.globalAlpha = alpha;
  ctx.strokeStyle = color;
  ctx.lineWidth = 1.6;
  for (let ring = 0; ring < 6; ring++) {
    ctx.beginPath();
    for (let i = 0; i <= 240; i++) {
      const t = (i / 240) * Math.PI * 2;
      const rr = r * (0.66 + 0.3 * Math.cos(t * 9 + (ring * Math.PI) / 3));
      const px = cx + Math.cos(t) * rr;
      const py = cy + Math.sin(t) * rr;
      if (i === 0) ctx.moveTo(px, py);
      else ctx.lineTo(px, py);
    }
    ctx.stroke();
  }
  ctx.restore();
}

/** Carta patrimonio, disegnata su 640×436 (aspetto 2.62/1.78 ≈ 1.47) a una volta e mezza la risoluzione. */
export function drawWealthCard(m: WealthCardModel): HTMLCanvasElement | null {
  const W = 640;
  const H = 436;
  const HEAD = 116;
  const c = makeCanvas(W * 1.5, H * 1.5);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.scale(1.5, 1.5);
  const color = m.color || '#b9803c';
  const ink = inkOn(color);
  const gold = '#c79a4b';
  const dark = '#2a1c12';
  const soft = '#6a5545';

  // gli angoli della mesh sono vivi: il fondo riempie tutto il cartellino
  const paper = ctx.createLinearGradient(0, HEAD, 0, H);
  paper.addColorStop(0, '#fffaf0');
  paper.addColorStop(1, '#f7ebd6');
  ctx.fillStyle = paper;
  ctx.fillRect(0, 0, W, H);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, HEAD, W, H - HEAD);
  ctx.clip();
  drawRosette(ctx, 130, 236, 150, color, 0.2);
  ctx.restore();

  // testata nel colore del giocatore
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, W, HEAD);
  ctx.save();
  ctx.beginPath();
  ctx.rect(0, 0, W, HEAD);
  ctx.clip();
  drawRosette(ctx, 560, 58, 150, ink, 0.16);
  ctx.restore();
  ctx.fillStyle = gold;
  ctx.fillRect(0, HEAD, W, 6);

  // medaglione con la pedina
  ctx.beginPath();
  ctx.arc(68, 59, 46, 0, Math.PI * 2);
  ctx.fillStyle = '#fffaf0';
  ctx.fill();
  ctx.lineWidth = 6;
  ctx.strokeStyle = gold;
  ctx.stroke();
  drawToken(ctx, m.tokenId, 68, 59, 66, dark);

  drawFitted(ctx, m.name || 'Giocatore', 132, 62, { maxWidth: m.isLocal ? 380 : 480, maxSize: 60, minSize: 26, weight: 800, family: FONT_SANS, color: ink });
  if (m.isLocal) {
    roundRect(ctx, 532, 34, 84, 50, 25, '#fffaf0');
    drawFitted(ctx, 'TU', 574, 60, { maxWidth: 60, maxSize: 34, weight: 800, family: FONT_SANS, color: dark, align: 'center' });
  }

  // contanti in evidenza
  drawFitted(ctx, 'Liquidità', 30, 202, { maxWidth: 170, maxSize: 38, minSize: 24, weight: 700, family: FONT_SANS, color: soft });
  drawFitted(ctx, formatDeskMoney(m.cash, m.currency), 612, 204, { maxWidth: 400, maxSize: 108, minSize: 40, weight: 800, family: FONT_SANS, color: dark, align: 'right' });

  // immobili e totale, affiancati
  const cell = (x: number, label: string, value: number, bg: string, line: string, labelColor: string, valueColor: string) => {
    roundRect(ctx, x, 290, 298, 128, 18, bg, line, 2);
    drawFitted(ctx, label, x + 20, 322, { maxWidth: 258, maxSize: 34, minSize: 22, weight: 700, family: FONT_SANS, color: labelColor });
    drawFitted(ctx, formatDeskMoney(value, m.currency), x + 20, 377, { maxWidth: 260, maxSize: 62, minSize: 28, weight: 800, family: FONT_SANS, color: valueColor });
  };
  cell(16, 'Immobili', m.immovable, 'rgba(255,255,255,0.78)', '#dcc7a4', soft, dark);
  cell(326, 'Patrimonio', m.total, '#e3f0df', '#a9cda6', '#22603f', '#0b5c3d');

  ctx.strokeStyle = gold;
  ctx.lineWidth = 6;
  ctx.strokeRect(3, 3, W - 6, H - 6);
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                       Fallback contratti e banconote                       */
/* -------------------------------------------------------------------------- */

/** Contratto di riserva 600×900 se `art.deedCard` non è disponibile. */
export function drawDeedFallback(theme: Theme, space: ThemeSpace | undefined): HTMLCanvasElement | null {
  const W = 600;
  const H = 900;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const cur = theme?.labels?.currency || '€';
  const deed = space?.deed;
  const band = groupColorOf(theme, space);

  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fbf5e7');
  bg.addColorStop(1, '#e8dabd');
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, W, H);
  roundRectPath(ctx, 16, 16, W - 32, H - 32, 22);
  ctx.strokeStyle = '#2d2418';
  ctx.lineWidth = 8;
  ctx.stroke();
  roundRectPath(ctx, 30, 30, W - 60, H - 60, 14);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 2;
  ctx.stroke();

  const hg = ctx.createLinearGradient(0, 70, 0, 260);
  hg.addColorStop(0, band);
  hg.addColorStop(1, '#1a1510');
  roundRect(ctx, 64, 72, W - 128, 178, 14, hg);
  drawFitted(ctx, 'TITOLO DI PROPRIETÀ', W / 2, 100, { maxWidth: 400, maxSize: 20, minSize: 12, weight: 700, family: FONT_SANS, color: GOLD_BRIGHT, align: 'center' });
  const name = space?.name ?? 'Proprietà';
  const words = name.split(/\s+/);
  const l1 = words.slice(0, Math.ceil(words.length / 2)).join(' ');
  const l2 = words.slice(Math.ceil(words.length / 2)).join(' ');
  if (l2) {
    drawFitted(ctx, l1, W / 2, 166, { maxWidth: 450, maxSize: 46, minSize: 22, weight: 900, family: FONT_SERIF, color: '#fff7e6', align: 'center' });
    drawFitted(ctx, l2, W / 2, 218, { maxWidth: 450, maxSize: 46, minSize: 22, weight: 900, family: FONT_SERIF, color: '#fff7e6', align: 'center' });
  } else {
    drawFitted(ctx, l1, W / 2, 190, { maxWidth: 450, maxSize: 50, minSize: 22, weight: 900, family: FONT_SERIF, color: '#fff7e6', align: 'center' });
  }

  let y = 320;
  const row = (label: string, value: string) => {
    ctx.strokeStyle = 'rgba(60,45,25,0.22)';
    ctx.lineWidth = 1.5;
    ctx.beginPath();
    ctx.moveTo(70, y + 26);
    ctx.lineTo(W - 70, y + 26);
    ctx.stroke();
    drawFitted(ctx, label, 72, y, { maxWidth: 300, maxSize: 27, minSize: 14, weight: 600, family: FONT_SANS, color: '#3b3125', align: 'left' });
    drawFitted(ctx, value, W - 72, y, { maxWidth: 170, maxSize: 29, minSize: 14, weight: 800, family: FONT_SANS, color: '#1f1912', align: 'right' });
    y += 52;
  };
  if (deed) {
    drawFitted(ctx, `Prezzo ${formatDeskMoney(deed.price, cur)}`, W / 2, 282, { maxWidth: 420, maxSize: 34, minSize: 18, weight: 800, family: FONT_SERIF, color: '#231c13', align: 'center' });
    if (deed.kind === 'street') {
      row('Solo terreno', formatDeskMoney(deed.rent[0], cur));
      for (let h = 1; h <= 4; h++) row(`Con ${h} ${h === 1 ? 'casa' : 'case'}`, formatDeskMoney(deed.rent[h], cur));
      row('Con albergo', formatDeskMoney(deed.rent[5], cur));
      y += 12;
      drawFitted(ctx, `Casa/albergo: ${formatDeskMoney(deed.houseCost, cur)}`, W / 2, y + 10, { maxWidth: 440, maxSize: 26, minSize: 14, weight: 700, family: FONT_SANS, color: '#2a231a', align: 'center' });
      y += 50;
    } else if (deed.kind === 'station') {
      ['1 stazione', '2 stazioni', '3 stazioni', '4 stazioni'].forEach((lbl, i) => row(lbl, formatDeskMoney(deed.rent[i] ?? 0, cur)));
    } else {
      row('1 società', `dadi × ${deed.multipliers[0]}`);
      row('2 società', `dadi × ${deed.multipliers[1]}`);
    }
    drawFitted(ctx, `Valore ipoteca: ${formatDeskMoney(deed.mortgage, cur)}`, W / 2, 824, { maxWidth: 440, maxSize: 26, minSize: 14, weight: 700, family: FONT_SANS, color: '#2a231a', align: 'center' });
  }
  return canvas;
}

/** Banconota di riserva 640×300 (tagli del tema, colori da `def`). */
export function drawBanknoteFallback(theme: Theme, def: BanknoteDef): HTMLCanvasElement | null {
  const W = 640;
  const H = 300;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const fb = BANKNOTE_FALLBACK[def.value] ?? { color: '#8d9488', accent: '#2b2b2b' };
  const base = def.color || fb.color;
  const accent = def.accent || fb.accent;
  const cur = theme?.labels?.currency || '€';

  const bg = ctx.createLinearGradient(0, 0, W, H);
  bg.addColorStop(0, lightenHex(base, 0.35));
  bg.addColorStop(0.5, base);
  bg.addColorStop(1, lightenHex(base, 0.12));
  roundRect(ctx, 0, 0, W, H, 26, bg);
  roundRectPath(ctx, 14, 14, W - 28, H - 28, 20);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 6;
  ctx.stroke();
  roundRectPath(ctx, 28, 28, W - 56, H - 56, 14);
  ctx.strokeStyle = 'rgba(255,255,255,0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // ghiglioscopie stilizzate
  ctx.save();
  ctx.strokeStyle = 'rgba(255,255,255,0.28)';
  ctx.lineWidth = 2;
  for (let r = 0; r < 3; r++) {
    ctx.beginPath();
    ctx.ellipse(W / 2, H / 2, 210 - r * 26, 98 - r * 16, 0, 0, Math.PI * 2);
    ctx.stroke();
  }
  ctx.restore();
  // medaglione valore
  roundRect(ctx, 188, 52, 264, 196, 98, 'rgba(255,255,255,0.55)', accent, 4);
  drawFitted(ctx, `${cur} ${def.value}`, W / 2, H / 2 + 2, { maxWidth: 226, maxSize: 92, minSize: 30, weight: 900, family: FONT_SERIF, color: accent, align: 'center' });
  drawFitted(ctx, 'FAN EDITION', W / 2, 44, { maxWidth: 220, maxSize: 18, minSize: 10, weight: 800, family: FONT_SANS, color: accent, align: 'center' });
  drawFitted(ctx, (theme?.art?.centerTitle || 'MONOPOLY').slice(0, 22), W / 2, 266, { maxWidth: 320, maxSize: 20, minSize: 10, weight: 800, family: FONT_SERIF, color: accent, align: 'center' });
  drawFitted(ctx, `${cur} ${def.value}`, 64, 76, { maxWidth: 96, maxSize: 30, minSize: 14, weight: 900, family: FONT_SERIF, color: accent, align: 'center' });
  drawFitted(ctx, `${cur} ${def.value}`, W - 64, H - 72, { maxWidth: 96, maxSize: 30, minSize: 14, weight: 900, family: FONT_SERIF, color: accent, align: 'center' });
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                         Vassoio tavolo scambio / bozza                     */
/* -------------------------------------------------------------------------- */

export type TrayKind = 'trade' | 'draft';

/** Sfondo del vassoio sospeso: `trade` 1180×500 (11.8×5.0), `draft` 1290×700 (12.9×7.0). */
export function drawTrayBackground(kind: TrayKind): HTMLCanvasElement | null {
  const W = kind === 'trade' ? 1180 : 1290;
  const H = kind === 'trade' ? 500 : 700;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.clearRect(0, 0, W, H);
  const r = kind === 'trade' ? 44 : 52;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, 'rgba(42, 57, 69, 0.97)');
  bg.addColorStop(0.55, 'rgba(34, 47, 58, 0.97)');
  bg.addColorStop(1, 'rgba(28, 39, 49, 0.98)');
  roundRect(ctx, 4, 4, W - 8, H - 8, r, bg);
  ctx.save();
  roundRectPath(ctx, 4, 4, W - 8, H - 8, r);
  ctx.clip();
  // venatura feltro
  const sheen = ctx.createRadialGradient(W * 0.42, H * 0.3, 30, W * 0.5, H * 0.5, W * 0.62);
  sheen.addColorStop(0, 'rgba(255, 255, 255, 0.05)');
  sheen.addColorStop(0.6, 'rgba(0,0,0,0)');
  sheen.addColorStop(1, 'rgba(0,0,0,0.12)');
  ctx.fillStyle = sheen;
  ctx.fillRect(0, 0, W, H);
  ctx.strokeStyle = 'rgba(255, 240, 200, 0.035)';
  ctx.lineWidth = 2;
  for (let x = -H; x < W + H; x += 30) {
    ctx.beginPath();
    ctx.moveTo(x, 0);
    ctx.lineTo(x + H, H);
    ctx.stroke();
  }
  ctx.restore();
  // doppia cornice oro
  roundRectPath(ctx, 12, 12, W - 24, H - 24, r - 8);
  ctx.strokeStyle = GOLD;
  ctx.lineWidth = 7;
  ctx.stroke();
  roundRectPath(ctx, 27, 27, W - 54, H - 54, Math.max(10, r - 20));
  ctx.strokeStyle = 'rgba(143, 161, 175, 0.55)';
  ctx.lineWidth = 2;
  ctx.stroke();
  // diamanti d'angolo
  ctx.fillStyle = GOLD_BRIGHT;
  for (const [dx, dy] of [
    [42, 42],
    [W - 42, 42],
    [42, H - 42],
    [W - 42, H - 42],
  ] as const) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-7, -7, 14, 14);
    ctx.restore();
  }
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                                Targhette varie                             */
/* -------------------------------------------------------------------------- */

export interface HeaderPlateModel {
  kicker: string;
  name: string;
  color: string;
  sub?: string;
}

/** Intestazione lato offerta selezionata: 1018×106 (5.35×0.56). */
export function drawSideHeaderPlate(m: HeaderPlateModel): HTMLCanvasElement | null {
  const W = 1018;
  const H = 106;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const color = m.color || GOLD;
  roundRect(ctx, 3, 3, W - 6, H - 6, 26, 'rgba(23, 32, 42, 0.86)', 'rgba(143,161,175,0.55)', 3);
  // pillola verbo
  ctx.font = `800 44px ${FONT_SANS}`;
  const kw = Math.min(230, ctx.measureText(m.kicker).width + 44);
  roundRect(ctx, 18, 20, kw, 66, 33, color, 'rgba(255,255,255,0.35)', 2);
  drawFitted(ctx, m.kicker, 18 + kw / 2, 54, { maxWidth: kw - 24, maxSize: 42, minSize: 24, weight: 800, family: FONT_SANS, color: '#120f0a', align: 'center' });
  // nome
  const startX = 18 + kw + 24;
  drawFitted(ctx, m.name || 'Giocatore', startX, 56, {
    maxWidth: W - startX - 210,
    maxSize: 58,
    minSize: 26,
    weight: 800,
    family: FONT_SERIF,
    color: lightenHex(color, 0.35),
    align: 'left',
  });
  if (m.sub) {
    drawFitted(ctx, m.sub, W - 26, 56, { maxWidth: 190, maxSize: 24, minSize: 14, weight: 700, family: FONT_SANS, color: 'rgba(240,244,247,0.72)', align: 'right' });
  }
  return canvas;
}

export interface DraftLabelModel {
  kicker: string;
  name: string;
  color: string;
}

/** Etichetta laterale della bozza ("Chiedi a …" / "Offri a …"): 920×104 (4.6×0.52). */
export function drawDraftLabelPlate(m: DraftLabelModel): HTMLCanvasElement | null {
  const W = 920;
  const H = 104;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  roundRect(ctx, 3, 3, W - 6, H - 6, 24, 'rgba(23, 32, 42, 0.86)', 'rgba(143,161,175,0.5)', 3);
  const kicker = m.kicker;
  let kSize = 36;
  const kW = Math.min(360, textWidth(ctx, kicker, kSize, 700, FONT_SANS));
  ctx.font = `700 ${kSize}px ${FONT_SANS}`;
  ctx.fillStyle = GOLD_BRIGHT;
  ctx.textAlign = 'left';
  ctx.textBaseline = 'middle';
  ctx.fillText(kicker, 28, 55);
  const nameX = 28 + kW + 22;
  drawFitted(ctx, m.name || 'Giocatore', nameX, 55, {
    maxWidth: W - nameX - 26,
    maxSize: 54,
    minSize: 24,
    weight: 800,
    family: FONT_SERIF,
    color: lightenHex(m.color || GOLD, 0.32),
    align: 'left',
  });
  return canvas;
}

export interface CashPlateModel {
  label?: string;
  amount: number;
  currency: string;
  active: boolean;
  /** Dimensioni world del riquadro (per scegliere layout a una o due righe e risoluzione). */
  width: number;
  height: number;
}

/** Riquadro contanti (selezionata: 2.6×0.86 a due righe; bozza: 3.8×0.52 a una riga). */
export function drawCashPlate(m: CashPlateModel): HTMLCanvasElement | null {
  const aspect = m.width / Math.max(0.01, m.height);
  const W = 720;
  const H = Math.max(80, Math.round(W / aspect));
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const label = m.label ?? 'Contanti';
  const value = formatDeskMoney(m.amount, m.currency);
  roundRect(ctx, 3, 3, W - 6, H - 6, Math.min(26, H * 0.24), 'rgba(23, 32, 42, 0.88)', m.active ? GOLD : 'rgba(143,161,175,0.3)', m.active ? 4 : 2);
  const valColor = m.active ? GOLD_BRIGHT : 'rgba(240,244,247,0.55)';
  const lblColor = m.active ? 'rgba(240,244,247,0.86)' : 'rgba(240,244,247,0.5)';
  if (aspect >= 5) {
    drawFitted(ctx, label, 26, H / 2, { maxWidth: W * 0.32, maxSize: Math.round(H * 0.46), minSize: 14, weight: 700, family: FONT_SANS, color: lblColor, align: 'left' });
    drawFitted(ctx, value, W - 26, H / 2, { maxWidth: W * 0.6, maxSize: Math.round(H * 0.66), minSize: 20, weight: 800, family: FONT_SANS, color: valColor, align: 'right' });
  } else {
    drawFitted(ctx, label, 28, H * 0.26, { maxWidth: W - 56, maxSize: Math.round(H * 0.17), minSize: 14, weight: 700, family: FONT_SANS, color: lblColor, align: 'left' });
    drawFitted(ctx, value, W - 28, H * 0.68, { maxWidth: W - 56, maxSize: Math.round(H * 0.42), minSize: 24, weight: 800, family: FONT_SANS, color: valColor, align: 'right' });
  }
  return canvas;
}

/** Targhetta centrale della bozza: 900×78 (9.0×0.78). */
export function drawDraftCenterPlate(title: string, hint: string): HTMLCanvasElement | null {
  const W = 900;
  const H = 78;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  roundRect(ctx, 2, 2, W - 4, H - 4, 22, 'rgba(23, 32, 42, 0.9)', 'rgba(143,161,175,0.6)', 3);
  ctx.font = `800 36px ${FONT_SANS}`;
  const tw = ctx.measureText(title).width;
  drawFitted(ctx, title, 26, H / 2 + 1, { maxWidth: 230, maxSize: 36, minSize: 20, weight: 800, family: FONT_SANS, color: GOLD_BRIGHT, align: 'left' });
  ctx.fillStyle = 'rgba(143,161,175,0.5)';
  ctx.fillRect(26 + Math.min(230, tw) + 18, 18, 2, H - 36);
  const hintX = 26 + Math.min(230, tw) + 40;
  drawFitted(ctx, hint, hintX, H / 2 + 1, { maxWidth: W - hintX - 24, maxSize: 27, minSize: 14, weight: 600, family: FONT_SANS, color: 'rgba(240,244,247,0.88)', align: 'left' });
  return canvas;
}

/** Targhetta titolo dell'offerta selezionata: 920×76 (4.6×0.38). */
export function drawTradeTitlePlate(text: string): HTMLCanvasElement | null {
  const W = 920;
  const H = 76;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  roundRect(ctx, 2, 2, W - 4, H - 4, 24, 'rgba(23, 32, 42, 0.9)', 'rgba(143,161,175,0.65)', 3);
  drawFitted(ctx, text, W / 2, H / 2 + 1, { maxWidth: W - 60, maxSize: 40, minSize: 20, weight: 800, family: FONT_SANS, color: GOLD_BRIGHT, align: 'center' });
  return canvas;
}

/** Etichetta vuota ("Nessun contratto"): 512×96 (3.2×0.6). */
export function drawEmptyPlate(text: string): HTMLCanvasElement | null {
  const W = 512;
  const H = 96;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  roundRect(ctx, 2, 2, W - 4, H - 4, 22, 'rgba(23, 32, 42, 0.6)', 'rgba(143,161,175,0.3)', 2);
  drawFitted(ctx, text, W / 2, H / 2 + 1, { maxWidth: W - 50, maxSize: 38, minSize: 18, weight: 700, family: FONT_SANS, color: 'rgba(240,244,247,0.68)', align: 'center' });
  return canvas;
}

/** Targhetta nome sotto i contratti della bozza: 384×141 (0.98×0.36). */
export function drawPropertyCaption(theme: Theme, space: ThemeSpace | undefined): HTMLCanvasElement | null {
  const W = 384;
  const H = 141;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const color = groupColorOf(theme, space);
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#f8f1e1');
  bg.addColorStop(1, '#e7d8ba');
  roundRect(ctx, 3, 3, W - 6, H - 6, 18, bg, 'rgba(140,108,50,0.9)', 4);
  ctx.save();
  roundRectPath(ctx, 3, 3, W - 6, H - 6, 18);
  ctx.clip();
  ctx.fillStyle = color;
  ctx.fillRect(0, 0, 26, H);
  ctx.fillStyle = 'rgba(143,161,175,0.9)';
  ctx.fillRect(26, 0, 4, H);
  ctx.restore();
  const name = space?.shortName || space?.name || 'Proprietà';
  drawFitted(ctx, name, 26 + (W - 26) / 2, H / 2 + 2, {
    maxWidth: W - 26 - 28,
    maxSize: 58,
    minSize: 26,
    weight: 700,
    family: FONT_SANS,
    color: INK,
    align: 'center',
  });
  return canvas;
}

/** Piattino scuro sotto ogni contratto della bozza: 256×384. */
export function drawItemPlate(): HTMLCanvasElement | null {
  const W = 256;
  const H = 384;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.clearRect(0, 0, W, H);
  const g = ctx.createLinearGradient(0, 0, 0, H);
  g.addColorStop(0, 'rgba(58, 74, 87, 0.95)');
  g.addColorStop(1, 'rgba(42, 57, 69, 0.95)');
  roundRect(ctx, 4, 4, W - 8, H - 8, 20, g, 'rgba(143,161,175,0.32)', 3);
  return canvas;
}

/** Targhetta "EDIFICI" per i contratti non scambiabili: 256×80 (0.86×0.27). */
export function drawBuildingsTag(): HTMLCanvasElement | null {
  const W = 256;
  const H = 80;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  roundRect(ctx, 3, 3, W - 6, H - 6, 18, '#7a1d19', '#f0d9a8', 5);
  drawFitted(ctx, 'EDIFICI', W / 2, H / 2 + 2, { maxWidth: W - 34, maxSize: 50, minSize: 20, weight: 800, family: FONT_SANS, color: '#fbeed6', align: 'center' });
  return canvas;
}

/** Cornice oro trasparente al centro per i contratti selezionati: 256×384. */
export function drawGoldFrame(): HTMLCanvasElement | null {
  const W = 256;
  const H = 384;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.clearRect(0, 0, W, H);
  ctx.save();
  roundRectPath(ctx, 10, 10, W - 20, H - 20, 20);
  ctx.shadowColor = 'rgba(63,191,140,0.9)';
  ctx.shadowBlur = 22;
  ctx.strokeStyle = '#3fbf8c';
  ctx.lineWidth = 16;
  ctx.stroke();
  ctx.restore();
  roundRectPath(ctx, 10, 10, W - 20, H - 20, 20);
  ctx.strokeStyle = '#b9f0d8';
  ctx.lineWidth = 7;
  ctx.stroke();
  roundRectPath(ctx, 22, 22, W - 44, H - 44, 14);
  ctx.strokeStyle = 'rgba(13,122,82,0.8)';
  ctx.lineWidth = 2;
  ctx.stroke();
  ctx.fillStyle = '#3fbf8c';
  for (const [dx, dy] of [
    [26, 26],
    [W - 26, 26],
    [26, H - 26],
    [W - 26, H - 26],
  ] as const) {
    ctx.save();
    ctx.translate(dx, dy);
    ctx.rotate(Math.PI / 4);
    ctx.fillRect(-6, -6, 12, 12);
    ctx.restore();
  }
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                                   Buste                                    */
/* -------------------------------------------------------------------------- */

export type EnvelopeMode = 'incoming' | 'sent' | 'other';

export interface EnvelopeModel {
  mode: EnvelopeMode;
  badge: string;
  /** Altro soggetto (proponente per "in arrivo", destinatario per "inviata", "A → B" altrimenti). */
  party: string;
  /** Colore del partito da evidenziare (proponente per in arrivo, destinatario per inviata). */
  partyColor: string;
  fromColor: string;
  toColor: string;
  summary: string;
}

/** Busta 3D delle offerte non selezionate: 600×408 (1.5×1.02). */
export function drawEnvelope(m: EnvelopeModel): HTMLCanvasElement | null {
  const W = 600;
  const H = 408;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  ctx.clearRect(0, 0, W, H);
  const accent = m.partyColor || GOLD;

  // piastra scura
  roundRect(ctx, 3, 3, W - 6, H - 6, 26, 'rgba(23, 32, 42, 0.94)', 'rgba(143,161,175,0.55)', 4);
  // etichetta superiore: badge + nome
  const badgeColor = m.mode === 'incoming' ? '#e9bf5c' : m.mode === 'sent' ? '#6cb8f0' : '#9d9279';
  const badgeText = m.badge;
  ctx.font = `800 50px ${FONT_SANS}`;
  const bw = Math.min(330, ctx.measureText(badgeText).width + 46);
  roundRect(ctx, 20, 16, bw, 70, 35, badgeColor, '#1b1408', 3);
  drawFitted(ctx, badgeText, 20 + bw / 2, 53, {
    maxWidth: bw - 28,
    maxSize: 48,
    minSize: 22,
    weight: 800,
    family: FONT_SANS,
    color: '#171208',
    align: 'center',
  });
  drawFitted(ctx, m.party || '', 20 + bw + 18, 53, {
    maxWidth: W - (20 + bw + 18) - 20,
    maxSize: 52,
    minSize: 20,
    weight: 800,
    family: FONT_SERIF,
    color: lightenHex(accent, 0.34),
    align: 'left',
  });

  // corpo busta
  const env = ctx.createLinearGradient(0, 100, 0, 386);
  env.addColorStop(0, '#faf3e3');
  env.addColorStop(1, '#e2d1ae');
  roundRect(ctx, 40, 100, W - 80, 282, 16, env, '#b8965a', 5);
  // falda
  ctx.save();
  roundRectPath(ctx, 40, 100, W - 80, 282, 16);
  ctx.clip();
  ctx.beginPath();
  ctx.moveTo(40, 100);
  ctx.lineTo(W / 2, 240);
  ctx.lineTo(W - 40, 100);
  ctx.closePath();
  ctx.fillStyle = '#ecdbb9';
  ctx.fill();
  ctx.strokeStyle = '#b8965a';
  ctx.lineWidth = 5;
  ctx.beginPath();
  ctx.moveTo(40, 100);
  ctx.lineTo(W / 2, 240);
  ctx.lineTo(W - 40, 100);
  ctx.stroke();
  ctx.restore();
  // riga riassuntiva
  drawFitted(ctx, m.summary, W / 2, 350, { maxWidth: W - 110, maxSize: 44, minSize: 18, weight: 800, family: FONT_SANS, color: '#2c2318', align: 'center' });
  // piega inferiore
  ctx.strokeStyle = 'rgba(184,150,90,0.75)';
  ctx.lineWidth = 4;
  ctx.beginPath();
  ctx.moveTo(52, 374);
  ctx.lineTo(230, 262);
  ctx.stroke();
  ctx.beginPath();
  ctx.moveTo(W - 52, 374);
  ctx.lineTo(W - 230, 262);
  ctx.stroke();
  // sigillo ceralacca (colore proponente + anello destinatario)
  ctx.beginPath();
  ctx.arc(W / 2, 242, 52, 0, Math.PI * 2);
  ctx.fillStyle = 'rgba(0,0,0,0.25)';
  ctx.fill();
  ctx.beginPath();
  ctx.arc(W / 2, 238, 48, 0, Math.PI * 2);
  ctx.fillStyle = m.fromColor || '#b03a2e';
  ctx.fill();
  ctx.strokeStyle = 'rgba(255,244,220,0.92)';
  ctx.lineWidth = 6;
  ctx.stroke();
  ctx.beginPath();
  ctx.arc(W / 2, 238, 30, 0, Math.PI * 2);
  ctx.strokeStyle = m.toColor || GOLD;
  ctx.lineWidth = 6;
  ctx.stroke();
  // bordo plate in colore partito
  roundRectPath(ctx, 8, 8, W - 16, H - 16, 22);
  ctx.strokeStyle = accent;
  ctx.lineWidth = 3;
  ctx.globalAlpha = 0.55;
  ctx.stroke();
  ctx.globalAlpha = 1;
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                           Carta uscita di prigione                         */
/* -------------------------------------------------------------------------- */

/** Mini carta "USCITA DI PRIGIONE" con contatore: 200×278 (0.58×0.81 / 0.46×0.62). */
export function drawJailCard(count: number): HTMLCanvasElement | null {
  const W = 200;
  const H = 278;
  const c = makeCanvas(W, H);
  if (!c) return null;
  const { canvas, ctx } = c;
  const bg = ctx.createLinearGradient(0, 0, 0, H);
  bg.addColorStop(0, '#fbf5e7');
  bg.addColorStop(1, '#e6d6b6');
  roundRect(ctx, 3, 3, W - 6, H - 6, 16, bg, '#2b241a', 6);
  ctx.save();
  roundRectPath(ctx, 3, 3, W - 6, H - 6, 16);
  ctx.clip();
  ctx.fillStyle = '#2a3945';
  ctx.fillRect(0, 0, W, 56);
  ctx.fillStyle = GOLD;
  ctx.fillRect(0, 56, W, 4);
  ctx.restore();
  drawFitted(ctx, 'USCITA DI PRIGIONE', W / 2, 30, { maxWidth: W - 30, maxSize: 22, minSize: 12, weight: 800, family: FONT_SANS, color: GOLD_BRIGHT, align: 'center' });
  drawFitted(ctx, 'CARTA', W / 2, 84, { maxWidth: W - 40, maxSize: 24, minSize: 12, weight: 800, family: FONT_SANS, color: '#6b5a3a', align: 'center' });
  drawFitted(ctx, 'LIBERA', W / 2, 122, { maxWidth: W - 34, maxSize: 38, minSize: 18, weight: 900, family: FONT_SERIF, color: '#1c1812', align: 'center' });
  drawFitted(ctx, 'dalla prigione', W / 2, 158, { maxWidth: W - 34, maxSize: 24, minSize: 12, weight: 700, family: FONT_SERIF, color: '#3a3020', align: 'center' });
  ctx.beginPath();
  ctx.arc(W / 2, 218, 34, 0, Math.PI * 2);
  ctx.fillStyle = GOLD_BRIGHT;
  ctx.fill();
  ctx.strokeStyle = '#7a5c22';
  ctx.lineWidth = 4;
  ctx.stroke();
  drawFitted(ctx, `×${Math.max(0, Math.trunc(count))}`, W / 2, 220, { maxWidth: 58, maxSize: 40, minSize: 18, weight: 800, family: FONT_SANS, color: '#231a0c', align: 'center' });
  return canvas;
}

/** Fallback di riserva per una banconota (usato se `art.banknote` manca). */
export function fallbackBanknote(theme: Theme, def: BanknoteDef): HTMLCanvasElement | null {
  return drawBanknoteFallback(theme, def);
}

/** Elenco dei tagli standard (per i test di riserva). */
export const FALLBACK_DENOMINATIONS = BANKNOTE_VALUES;
