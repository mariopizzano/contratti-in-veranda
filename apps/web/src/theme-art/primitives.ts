/**
 * A6 — primitive Canvas 2D: creazione canvas, font, testo misurato,
 * forme arrotondate, decorazioni e texture carta.
 * Nessuna chiamata a `document` al caricamento del modulo.
 */

import { withAlpha } from './color';
import { mulberry32 } from './random';
import { FONT_SANS, FONT_SERIF } from './theme-style';
import {
  fitSingleLine,
  fitWrappedText,
  truncateWithEllipsis,
  type FitLineOptions,
  type FitWrappedOptions,
  type FittedLine,
  type FittedWrapped,
  type Measure,
} from './text';

export type Ctx = CanvasRenderingContext2D;

export interface CanvasBundle {
  canvas: HTMLCanvasElement;
  ctx: Ctx;
}

/** Crea un canvas 2D; lancia un errore chiaro se non c'è un DOM con canvas (es. Node puro). */
export function createCanvas(width: number, height: number): CanvasBundle {
  if (typeof document === 'undefined' || typeof document.createElement !== 'function') {
    throw new Error(
      'theme-art: Canvas 2D non disponibile in questo ambiente (serve un browser con document.createElement).',
    );
  }
  const canvas = document.createElement('canvas');
  canvas.width = Math.max(1, Math.round(width));
  canvas.height = Math.max(1, Math.round(height));
  const ctx = canvas.getContext('2d');
  if (!ctx) {
    throw new Error('theme-art: impossibile ottenere il contesto 2D del canvas.');
  }
  return { canvas, ctx };
}

export function cloneCanvas(source: HTMLCanvasElement): HTMLCanvasElement {
  const { canvas, ctx } = createCanvas(source.width, source.height);
  ctx.drawImage(source, 0, 0);
  return canvas;
}

/* -------------------------------------------------------------------------- */
/*                                   Font                                     */
/* -------------------------------------------------------------------------- */

export type FontWeight = number | string;

export interface FontSpec {
  size: number;
  weight?: FontWeight;
  family?: string;
  italic?: boolean;
}

export function fontString(spec: FontSpec): string {
  const { size, weight = 400, family = FONT_SANS, italic = false } = spec;
  return `${italic ? 'italic ' : ''}${weight} ${size}px ${family}`;
}

export type FontFamily = 'serif' | 'sans';

export function familyCss(family: FontFamily): string {
  return family === 'serif' ? FONT_SERIF : FONT_SANS;
}

/** Restituisce `size → (testo → larghezza)` misurando col font richiesto. */
export function measureAt(
  ctx: Ctx,
  spec: { weight?: FontWeight; family?: string; italic?: boolean },
): (size: number) => Measure {
  return (size) => {
    ctx.font = fontString({ ...spec, size });
    return (text: string) => ctx.measureText(text).width;
  };
}

export function trackedMeasure(base: Measure, tracking: number): Measure {
  return (text: string) => {
    const chars = Array.from(text);
    if (chars.length === 0) return 0;
    return base(text) + tracking * (chars.length - 1);
  };
}

/* -------------------------------------------------------------------------- */
/*                                   Testo                                    */
/* -------------------------------------------------------------------------- */

export interface TextOptions {
  size: number;
  color: string;
  weight?: FontWeight;
  family?: string;
  italic?: boolean;
  align?: CanvasTextAlign;
  baseline?: CanvasTextBaseline;
  alpha?: number;
  tracking?: number;
  stroke?: { color: string; width: number };
  /** Alone (contorno) dietro al testo per staccarlo da sfondi decorati. */
  halo?: { color: string; width: number };
}

function applyTextPaint(ctx: Ctx, opts: TextOptions): void {
  ctx.font = fontString({
    size: opts.size,
    weight: opts.weight,
    family: opts.family || FONT_SANS,
    italic: opts.italic,
  });
  ctx.textBaseline = opts.baseline || 'middle';
  ctx.fillStyle = opts.color;
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke.color;
    ctx.lineWidth = opts.stroke.width;
    ctx.lineJoin = 'round';
  }
  if (opts.halo) {
    ctx.strokeStyle = opts.halo.color;
    ctx.lineWidth = opts.halo.width;
    ctx.lineJoin = 'round';
  }
}

function paintTextRun(
  ctx: Ctx,
  content: string,
  x: number,
  y: number,
  opts: TextOptions,
): void {
  if (opts.halo) {
    ctx.strokeStyle = opts.halo.color;
    ctx.lineWidth = opts.halo.width;
    ctx.strokeText(content, x, y);
  }
  if (opts.stroke) {
    ctx.strokeStyle = opts.stroke.color;
    ctx.lineWidth = opts.stroke.width;
    ctx.strokeText(content, x, y);
  }
  ctx.fillStyle = opts.color;
  ctx.fillText(content, x, y);
}

/**
 * Disegna una singola riga di testo (con spaziatura lettere opzionale).
 * Restituisce la larghezza effettivamente disegnata.
 */
export function drawText(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  opts: TextOptions,
): number {
  const content = String(text ?? '');
  const align = opts.align || 'left';
  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
  applyTextPaint(ctx, opts);

  let width = 0;
  if (opts.tracking) {
    const chars = Array.from(content);
    const widths = chars.map((ch) => ctx.measureText(ch).width);
    width = widths.reduce((a, b) => a + b, 0) + opts.tracking * Math.max(0, chars.length - 1);
    let cursor = align === 'center' ? x - width / 2 : align === 'right' || align === 'end' ? x - width : x;
    ctx.textAlign = 'left';
    for (let i = 0; i < chars.length; i++) {
      paintTextRun(ctx, chars[i], cursor, y, opts);
      cursor += widths[i] + opts.tracking;
    }
  } else {
    ctx.textAlign = align;
    width = ctx.measureText(content).width;
    paintTextRun(ctx, content, x, y, opts);
  }
  ctx.restore();
  return width;
}

export interface FittedLineDrawOptions extends Omit<TextOptions, 'size'> {
  maxWidth: number;
  maxSize: number;
  minSize?: number;
  step?: number;
}

/** Trova la dimensione massima che entra in maxWidth e disegna la riga. */
export function drawFittedLine(
  ctx: Ctx,
  text: string,
  x: number,
  y: number,
  opts: FittedLineDrawOptions,
): FittedLine {
  const spec = { weight: opts.weight, family: opts.family || FONT_SANS, italic: opts.italic };
  const base = measureAt(ctx, spec);
  const measureFn = opts.tracking
    ? (size: number) => trackedMeasure(base(size), opts.tracking || 0)
    : base;
  const fitOpts: FitLineOptions = {
    maxWidth: opts.maxWidth,
    maxSize: opts.maxSize,
    minSize: opts.minSize,
    step: opts.step,
  };
  const fitted = fitSingleLine(text, measureFn, fitOpts);
  drawText(ctx, fitted.text, x, y, { ...opts, size: fitted.size });
  return fitted;
}

export interface WrappedDrawOptions extends Omit<TextOptions, 'size' | 'baseline'> {
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  maxSize: number;
  minSize?: number;
  /** Moltiplicatore interlinea (default 1.18). */
  lineHeight?: number;
  step?: number;
  /** Se true (default) centra verticalmente il blocco in maxHeight a partire da yTop. */
  valign?: 'top' | 'middle';
}

/** Trova font/righe per un blocco e lo disegna; `yTop` è il bordo superiore del blocco. */
export function drawWrappedBlock(
  ctx: Ctx,
  text: string,
  x: number,
  yTop: number,
  opts: WrappedDrawOptions,
): FittedWrapped {
  const spec = { weight: opts.weight, family: opts.family || FONT_SANS, italic: opts.italic };
  const base = measureAt(ctx, spec);
  const measureFn = opts.tracking
    ? (size: number) => trackedMeasure(base(size), opts.tracking || 0)
    : base;
  const fitOpts: FitWrappedOptions = {
    maxWidth: opts.maxWidth,
    maxHeight: opts.maxHeight,
    maxLines: opts.maxLines,
    maxSize: opts.maxSize,
    minSize: opts.minSize,
    lineHeight: opts.lineHeight ?? 1.18,
    step: opts.step,
  };
  const fitted = fitWrappedText(text, measureFn, fitOpts);
  const blockH = fitted.lines.length * fitted.lineHeight;
  const startY = (opts.valign || 'middle') === 'middle' ? yTop + (opts.maxHeight - blockH) / 2 : yTop;
  ctx.save();
  if (opts.alpha !== undefined) ctx.globalAlpha *= opts.alpha;
  for (let i = 0; i < fitted.lines.length; i++) {
    drawText(ctx, fitted.lines[i], x, startY + (i + 0.5) * fitted.lineHeight, {
      ...opts,
      size: fitted.size,
      baseline: 'middle',
    });
  }
  ctx.restore();
  return fitted;
}

/** Tronca una riga con ellissi in base al font dato. */
export function truncateLine(
  ctx: Ctx,
  text: string,
  opts: { size: number; weight?: FontWeight; family?: string; italic?: boolean },
  maxWidth: number,
): string {
  return truncateWithEllipsis(text, measureAt(ctx, opts)(opts.size), maxWidth);
}

/* -------------------------------------------------------------------------- */
/*                                   Forme                                    */
/* -------------------------------------------------------------------------- */

export type RadiusSpec = number | [number, number, number, number];

export function roundRectPath(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: RadiusSpec = 0,
): void {
  const [tl, tr, br, bl] =
    typeof radius === 'number'
      ? [radius, radius, radius, radius]
      : (radius as [number, number, number, number]);
  const maxR = Math.min(Math.abs(w), Math.abs(h)) / 2;
  const r0 = Math.max(0, Math.min(maxR, tl));
  const r1 = Math.max(0, Math.min(maxR, tr));
  const r2 = Math.max(0, Math.min(maxR, br));
  const r3 = Math.max(0, Math.min(maxR, bl));
  ctx.beginPath();
  ctx.moveTo(x + r0, y);
  ctx.lineTo(x + w - r1, y);
  if (r1 > 0) ctx.arcTo(x + w, y, x + w, y + r1, r1);
  ctx.lineTo(x + w, y + h - r2);
  if (r2 > 0) ctx.arcTo(x + w, y + h, x + w - r2, y + h, r2);
  ctx.lineTo(x + r3, y + h);
  if (r3 > 0) ctx.arcTo(x, y + h, x, y + h - r3, r3);
  ctx.lineTo(x, y + r0);
  if (r0 > 0) ctx.arcTo(x, y, x + r0, y, r0);
  ctx.closePath();
}

export function fillRoundRect(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: RadiusSpec,
  fill: string | CanvasGradient | CanvasPattern,
): void {
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.fillStyle = fill;
  ctx.fill();
}

export function strokeRoundRect(
  ctx: Ctx,
  x: number,
  y: number,
  w: number,
  h: number,
  radius: RadiusSpec,
  stroke: string,
  lineWidth = 1,
): void {
  roundRectPath(ctx, x, y, w, h, radius);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

export function drawDiamond(
  ctx: Ctx,
  cx: number,
  cy: number,
  rx: number,
  ry: number,
  fill?: string,
  stroke?: string,
  lineWidth = 1,
): void {
  ctx.beginPath();
  ctx.moveTo(cx, cy - ry);
  ctx.lineTo(cx + rx, cy);
  ctx.lineTo(cx, cy + ry);
  ctx.lineTo(cx - rx, cy);
  ctx.closePath();
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export function drawStar(
  ctx: Ctx,
  cx: number,
  cy: number,
  points: number,
  outerR: number,
  innerR: number,
  fill: string,
  rotation = -Math.PI / 2,
): void {
  ctx.beginPath();
  const n = Math.max(3, points * 2);
  for (let i = 0; i < n; i++) {
    const r = i % 2 === 0 ? outerR : innerR;
    const a = rotation + (i * Math.PI) / points;
    const px = cx + Math.cos(a) * r;
    const py = cy + Math.sin(a) * r;
    if (i === 0) ctx.moveTo(px, py);
    else ctx.lineTo(px, py);
  }
  ctx.closePath();
  ctx.fillStyle = fill;
  ctx.fill();
}

export function drawCircle(
  ctx: Ctx,
  cx: number,
  cy: number,
  r: number,
  fill?: string | CanvasGradient | CanvasPattern,
  stroke?: string,
  lineWidth = 1,
): void {
  ctx.beginPath();
  ctx.arc(cx, cy, Math.max(0, r), 0, Math.PI * 2);
  if (fill) {
    ctx.fillStyle = fill;
    ctx.fill();
  }
  if (stroke) {
    ctx.strokeStyle = stroke;
    ctx.lineWidth = lineWidth;
    ctx.stroke();
  }
}

export function drawLine(
  ctx: Ctx,
  x1: number,
  y1: number,
  x2: number,
  y2: number,
  stroke: string,
  lineWidth = 1,
): void {
  ctx.beginPath();
  ctx.moveTo(x1, y1);
  ctx.lineTo(x2, y2);
  ctx.strokeStyle = stroke;
  ctx.lineWidth = lineWidth;
  ctx.stroke();
}

/** Divisore ornamentale: linea — diamante — linea. */
export function drawOrnamentRule(
  ctx: Ctx,
  cx: number,
  y: number,
  halfWidth: number,
  color: string,
  lineWidth = 1,
  diamondR = 5,
): void {
  const gap = diamondR + 7;
  drawLine(ctx, cx - halfWidth, y, cx - gap, y, color, lineWidth);
  drawLine(ctx, cx + gap, y, cx + halfWidth, y, color, lineWidth);
  drawDiamond(ctx, cx, y, diamondR, diamondR, color);
}

/* -------------------------------------------------------------------------- */
/*                             Texture e pattern                              */
/* -------------------------------------------------------------------------- */

/** Pattern di grana carta (puntini + fibre) generato proceduralmente, in coordinate locali. */
export function createGrainPattern(
  ctx: Ctx,
  size: number,
  seed: number,
  dark: string,
  light: string,
  density = 1,
): CanvasPattern | null {
  const { canvas, ctx: g } = createCanvas(size, size);
  const rnd = mulberry32(seed);
  const dots = Math.round(size * size * 0.012 * density);
  for (let i = 0; i < dots; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const r = 0.35 + rnd() * 1.15;
    g.fillStyle = withAlpha(rnd() < 0.55 ? dark : light, 0.05 + rnd() * 0.1);
    g.beginPath();
    g.arc(x, y, r, 0, Math.PI * 2);
    g.fill();
  }
  const fibers = Math.round(size * 0.9 * density);
  for (let i = 0; i < fibers; i++) {
    const x = rnd() * size;
    const y = rnd() * size;
    const len = 2 + rnd() * 7;
    const ang = rnd() * Math.PI;
    g.strokeStyle = withAlpha(rnd() < 0.5 ? dark : light, 0.035 + rnd() * 0.05);
    g.lineWidth = 0.5 + rnd() * 0.5;
    g.beginPath();
    g.moveTo(x, y);
    g.lineTo(x + Math.cos(ang) * len, y + Math.sin(ang) * len);
    g.stroke();
  }
  return ctx.createPattern(canvas, 'repeat');
}

/**
 * Riempie un rettangolo con un pattern (trasformazione identità) e ritorna
 * se il riempimento è avvenuto. Usa `fillRect` con clip corrente.
 */
export function fillPatternRect(
  ctx: Ctx,
  pattern: CanvasPattern | null,
  x: number,
  y: number,
  w: number,
  h: number,
  alpha = 1,
): void {
  if (!pattern) return;
  ctx.save();
  ctx.globalAlpha *= alpha;
  ctx.fillStyle = pattern;
  ctx.fillRect(x, y, w, h);
  ctx.restore();
}

/** Gradiente lineare verticale di comodo. */
export function vGradient(
  ctx: Ctx,
  y0: number,
  y1: number,
  stops: Array<[number, string]>,
): CanvasGradient {
  const g = ctx.createLinearGradient(0, y0, 0, y1);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}

/** Gradiente lineare orizzontale di comodo. */
export function hGradient(
  ctx: Ctx,
  x0: number,
  x1: number,
  stops: Array<[number, string]>,
): CanvasGradient {
  const g = ctx.createLinearGradient(x0, 0, x1, 0);
  for (const [offset, color] of stops) g.addColorStop(offset, color);
  return g;
}

/** Cerchio con raggiera (rosetta decorativa da banconota/carta). */
export function drawRosette(
  ctx: Ctx,
  cx: number,
  cy: number,
  radius: number,
  petals: number,
  color: string,
  lineWidth = 1,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = lineWidth;
  for (let i = 0; i < petals; i++) {
    const a = (i / petals) * Math.PI * 2;
    ctx.beginPath();
    ctx.ellipse(cx, cy, radius, radius * 0.36, a, 0, Math.PI * 2);
    ctx.stroke();
  }
  drawCircle(ctx, cx, cy, radius * 0.42, undefined, color, lineWidth);
  drawCircle(ctx, cx, cy, radius * 0.14, color);
  ctx.restore();
}
