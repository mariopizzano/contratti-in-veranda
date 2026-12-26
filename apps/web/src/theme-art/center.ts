/**
 * A6 — grafica del centro del tabellone (riquadro 9×9 celle).
 * Tutto è disegnato in uno spazio virtuale 1000×1000: il chiamante applica
 * translate/scale sul rettangolo del centro. Nessun blur: solo gradienti e path.
 */

import type { Theme } from '@monopoly/protocol';
import { darken, lighten, mixColor, withAlpha } from './color';
import {
  drawChestIcon,
  drawChatIcon,
  drawPeopleIcon,
  drawQuestionIcon,
} from './icons';
import {
  createGrainPattern,
  drawCircle,
  drawDiamond,
  drawFittedLine,
  drawLine,
  drawStar,
  drawText,
  drawWrappedBlock,
  fillPatternRect,
  fillRoundRect,
  roundRectPath,
  strokeRoundRect,
  type Ctx,
} from './primitives';
import { mulberry32 } from './random';
import {
  FONT_SANS,
  FONT_SERIF,
  getThemeStyle,
  ribbonShade,
  themeLabel,
  type PanelStyle,
  type ThemeStyle,
} from './theme-style';

export const CENTER_UNITS = 1000;

/* -------------------------------------------------------------------------- */
/*                              Entry point                                   */
/* -------------------------------------------------------------------------- */

/** Disegna il centro del tabellone nello spazio 0..1000 (già traslato/scalato). */
export function drawBoardCenter(ctx: Ctx, theme: Theme, style: ThemeStyle): void {
  if (style.variant === 'cc') drawCcCenter(ctx, theme, style);
  else drawClassicCenter(ctx, theme, style);
}

/* -------------------------------------------------------------------------- */
/*                            Elementi condivisi                              */
/* -------------------------------------------------------------------------- */

function drawDisclaimer(
  ctx: Ctx,
  text: string,
  style: ThemeStyle,
  yTop: number,
  maxWidth = 780,
  maxHeight = 46,
): void {
  const clean = (text || '').trim();
  if (!clean) return;
  drawWrappedBlock(ctx, clean, 500, yTop, {
    maxWidth,
    maxHeight,
    maxLines: 2,
    maxSize: 15.5,
    minSize: 10.5,
    lineHeight: 1.28,
    family: FONT_SANS,
    weight: 700,
    color: style.tileInk,
    align: 'center',
    alpha: 0.86,
    halo: { color: withAlpha(lighten(style.paper, 0.45), 0.88), width: 4.5 },
  });
}

function resolveCenterSubtitle(theme: Theme, withFanEdition: boolean): string {
  const raw = (theme.art?.centerSubtitle || '').trim();
  if (!withFanEdition) return raw;
  if (!raw) return 'Fan Edition';
  if (/fan edition/i.test(raw)) return raw;
  return `${raw} — Fan Edition`;
}

function drawFrameCorner(
  ctx: Ctx,
  x: number,
  y: number,
  sx: number,
  sy: number,
  color: string,
  accent: string,
): void {
  ctx.save();
  ctx.strokeStyle = color;
  ctx.lineWidth = 2;
  ctx.beginPath();
  ctx.moveTo(x + sx * 38, y);
  ctx.lineTo(x, y);
  ctx.lineTo(x, y + sy * 38);
  ctx.stroke();
  drawDiamond(ctx, x + sx * 15, y + sy * 15, 6, 6, accent);
  drawCircle(ctx, x + sx * 31, y + sy * 7, 2.2, color);
  drawCircle(ctx, x + sx * 7, y + sy * 31, 2.2, color);
  ctx.restore();
}

interface RibbonPanelSpec {
  cx: number;
  cy: number;
  w: number;
  h: number;
  rotation: number;
  panel: PanelStyle;
  sublabel: string;
  variant: 'classic' | 'cc';
}

function drawRibbonPanel(ctx: Ctx, spec: RibbonPanelSpec): void {
  const { cx, cy, w, h, rotation, panel, variant } = spec;
  const r = variant === 'cc' ? 28 : 14;
  const ink = panel.ink;

  ctx.save();
  ctx.translate(cx, cy);
  ctx.rotate(rotation);

  // Ombra piena (niente blur)
  fillRoundRect(ctx, -w / 2 + 8, -h / 2 + 10, w, h, r, 'rgba(0, 0, 0, 0.22)');

  // Corpo con gradiente
  const body = ctx.createLinearGradient(0, -h / 2, 0, h / 2);
  body.addColorStop(0, panel.light);
  body.addColorStop(0.38, panel.color);
  body.addColorStop(1, panel.dark);
  fillRoundRect(ctx, -w / 2, -h / 2, w, h, r, body);

  // Trama interna
  ctx.save();
  roundRectPath(ctx, -w / 2, -h / 2, w, h, r);
  ctx.clip();
  ctx.strokeStyle = withAlpha(ink, 0.07);
  ctx.lineWidth = 2;
  if (variant === 'cc') {
    // Griglia di puntini per CC
    ctx.fillStyle = withAlpha(ink, 0.1);
    for (let gy = -h / 2 + 14; gy < h / 2; gy += 22) {
      for (let gx = -w / 2 + 14; gx < w / 2; gx += 22) {
        ctx.beginPath();
        ctx.arc(gx, gy, 1.8, 0, Math.PI * 2);
        ctx.fill();
      }
    }
  } else {
    for (let x = -w / 2 - h; x < w / 2 + h; x += 24) {
      ctx.beginPath();
      ctx.moveTo(x, h / 2);
      ctx.lineTo(x + h, -h / 2);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Bordi decorativi
  strokeRoundRect(ctx, -w / 2, -h / 2, w, h, r, withAlpha(ink, 0.92), 3);
  strokeRoundRect(ctx, -w / 2 + 9, -h / 2 + 9, w - 18, h - 18, Math.max(2, r - 8), withAlpha(ink, 0.45), 1.5);

  // Medaglione icona
  const er = h * 0.32;
  const ex = w / 2 - h * 0.5;
  ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
  if (variant === 'cc') {
    fillRoundRect(ctx, ex - er + 3, -er + 4, er * 2, er * 2, er * 0.44, 'rgba(0, 0, 0, 0.2)');
    fillRoundRect(ctx, ex - er, -er, er * 2, er * 2, er * 0.44, ink);
  } else {
    drawCircle(ctx, ex + 3, 4, er, 'rgba(0, 0, 0, 0.2)');
    drawCircle(ctx, ex, 0, er, ink);
  }
  // Anello tratteggiato attorno al medaglione
  ctx.save();
  ctx.strokeStyle = withAlpha(ink, 0.42);
  ctx.lineWidth = 1.6;
  ctx.setLineDash([4, 5]);
  if (variant === 'cc') {
    roundRectPath(ctx, ex - er - 9, -er - 9, (er + 9) * 2, (er + 9) * 2, (er + 9) * 0.44);
  } else {
    ctx.beginPath();
    ctx.arc(ex, 0, er + 9, 0, Math.PI * 2);
  }
  ctx.stroke();
  ctx.restore();

  if (panel.icon === 'chest') {
    drawChestIcon(ctx, ex, 1, er * 1.72, { primary: panel.color, secondary: panel.dark, paper: ink });
  } else {
    drawQuestionIcon(ctx, ex, 1, er * 1.78, { primary: panel.dark });
  }

  // Testi
  const textLeft = -w / 2 + 26;
  const textRight = ex - er - 16;
  const textWidth = Math.max(80, textRight - textLeft);
  drawFittedLine(ctx, panel.label.toUpperCase(), textLeft, -15, {
    maxWidth: textWidth,
    maxSize: h * 0.27,
    minSize: 16,
    family: FONT_SERIF,
    weight: 900,
    color: ink,
    align: 'left',
    tracking: 1.2,
  });
  // Filetto + sottotitolo
  drawLine(ctx, textLeft, 12, textLeft + Math.min(60, textWidth * 0.3), 12, withAlpha(ink, 0.7), 2);
  drawDiamond(ctx, textLeft + Math.min(60, textWidth * 0.3) + 9, 12, 4.5, 4.5, ink);
  drawFittedLine(ctx, spec.sublabel.toUpperCase(), textLeft, 34, {
    maxWidth: textWidth,
    maxSize: 15.5,
    minSize: 9,
    family: FONT_SANS,
    weight: 700,
    color: ink,
    align: 'left',
    tracking: 2.2,
    alpha: 0.92,
  });

  // Piccoli angoli decorativi
  ctx.fillStyle = withAlpha(ink, 0.55);
  for (const [dx, dy] of [
    [-1, -1],
    [1, -1],
    [-1, 1],
    [1, 1],
  ] as const) {
    drawDiamond(ctx, dx * (w / 2 - 19), dy * (h / 2 - 19), 3.6, 3.6, withAlpha(ink, 0.55));
  }

  ctx.restore();
}

function drawRibbon(
  ctx: Ctx,
  opts: {
    variant: 'classic' | 'cc';
    halfH: number;
    light: string;
    base: string;
    dark: string;
    title: string;
    titleMaxSize: number;
    subtitle?: string;
    badge?: string;
    ink: string;
  },
): void {
  const { halfH, light, base, dark, ink } = opts;
  const halfX = 790;

  // Ombra piena offset
  ctx.save();
  ctx.translate(10, 13);
  ctx.fillStyle = 'rgba(0, 0, 0, 0.2)';
  ctx.fillRect(-halfX, -halfH, halfX * 2, halfH * 2);
  ctx.restore();

  // Fascia
  const grad = ctx.createLinearGradient(0, -halfH, 0, halfH);
  grad.addColorStop(0, dark);
  grad.addColorStop(0.16, base);
  grad.addColorStop(0.5, light);
  grad.addColorStop(0.84, base);
  grad.addColorStop(1, dark);
  ctx.fillStyle = grad;
  ctx.fillRect(-halfX, -halfH, halfX * 2, halfH * 2);

  // Trama interna
  ctx.save();
  ctx.beginPath();
  ctx.rect(-halfX, -halfH, halfX * 2, halfH * 2);
  ctx.clip();
  if (opts.variant === 'cc') {
    // Circuito/rete stilizzata
    const rnd = mulberry32(0x0cc2026);
    ctx.strokeStyle = withAlpha(ink, 0.1);
    ctx.lineWidth = 1.6;
    for (let i = 0; i < 26; i++) {
      const x0 = -halfX + rnd() * halfX * 2;
      const y0 = -halfH + 10 + rnd() * (halfH * 2 - 20);
      const x1 = x0 + (rnd() - 0.5) * 90;
      const y1 = y0 + (rnd() - 0.5) * 46;
      ctx.beginPath();
      ctx.moveTo(x0, y0);
      ctx.lineTo(x1, y1);
      ctx.stroke();
      ctx.fillStyle = withAlpha(ink, 0.16);
      ctx.beginPath();
      ctx.arc(x1, y1, 2.4, 0, Math.PI * 2);
      ctx.fill();
    }
  } else {
    // Trama a righe diagonali
    ctx.strokeStyle = withAlpha(ink, 0.055);
    ctx.lineWidth = 2.4;
    for (let x = -halfX - halfH; x < halfX + halfH; x += 20) {
      ctx.beginPath();
      ctx.moveTo(x, halfH);
      ctx.lineTo(x + halfH * 2, -halfH);
      ctx.stroke();
    }
  }
  ctx.restore();

  // Profondità ai bordi
  ctx.fillStyle = 'rgba(0, 0, 0, 0.22)';
  ctx.fillRect(-halfX, -halfH, halfX * 2, 5);
  ctx.fillRect(-halfX, halfH - 5, halfX * 2, 5);

  // Filetti
  const cream = ink;
  drawLine(ctx, -halfX, -halfH + 13, halfX, -halfH + 13, withAlpha(cream, 0.9), 2.4);
  drawLine(ctx, -halfX, halfH - 13, halfX, halfH - 13, withAlpha(cream, 0.9), 2.4);
  drawLine(ctx, -halfX, -halfH + 22, halfX, -halfH + 22, withAlpha(cream, 0.55), 1.4);
  drawLine(ctx, -halfX, halfH - 22, halfX, halfH - 22, withAlpha(cream, 0.55), 1.4);

  // Titolo
  const titleY = opts.variant === 'cc' ? -24 : -18;
  const titleFit = drawFittedLine(ctx, opts.title.toUpperCase(), 0, titleY, {
    maxWidth: 660,
    maxSize: opts.titleMaxSize,
    minSize: 44,
    family: FONT_SERIF,
    weight: 900,
    color: ink,
    align: 'center',
    tracking: 5,
    stroke: { color: withAlpha(dark, 0.85), width: 3 },
  });
  // Diamanti ai lati del titolo
  const dx = Math.min(300, titleFit.width / 2 + 34);
  drawStar(ctx, -dx - 10, titleY, 4, 13, 4.5, withAlpha(cream, 0.9));
  drawStar(ctx, dx + 10, titleY, 4, 13, 4.5, withAlpha(cream, 0.9));

  // Sottotitolo
  if (opts.subtitle) {
    const subY = opts.variant === 'cc' ? 26 : 44;
    const sub = drawFittedLine(ctx, opts.subtitle, 0, subY, {
      maxWidth: 560,
      maxSize: opts.variant === 'cc' ? 38 : 35,
      minSize: 16,
      family: FONT_SERIF,
      weight: 700,
      color: ink,
      align: 'center',
      tracking: 2.2,
    });
    const lineGap = sub.width / 2 + 26;
    const lineLen = 64;
    if (lineGap + lineLen < 470) {
      drawLine(ctx, -lineGap - lineLen, subY, -lineGap, subY, withAlpha(cream, 0.7), 1.6);
      drawLine(ctx, lineGap, subY, lineGap + lineLen, subY, withAlpha(cream, 0.7), 1.6);
      drawDiamond(ctx, -lineGap - lineLen - 8, subY, 4, 4, withAlpha(cream, 0.85));
      drawDiamond(ctx, lineGap + lineLen + 8, subY, 4, 4, withAlpha(cream, 0.85));
    }
  }

  // Badge (es. FAN EDITION)
  if (opts.badge) {
    const badgeY = 64;
    const bw = 186;
    const bh = 26;
    fillRoundRect(ctx, -bw / 2, badgeY - bh / 2, bw, bh, bh / 2, withAlpha(cream, 0.12));
    strokeRoundRect(ctx, -bw / 2, badgeY - bh / 2, bw, bh, bh / 2, withAlpha(cream, 0.85), 1.6);
    drawText(ctx, opts.badge.toUpperCase(), 0, badgeY + 0.5, {
      size: 14.5,
      weight: 700,
      family: FONT_SANS,
      color: ink,
      align: 'center',
      tracking: 3.2,
    });
  }
}

/* -------------------------------------------------------------------------- */
/*                              Centro CLASSICO                               */
/* -------------------------------------------------------------------------- */

function drawClassicCenter(ctx: Ctx, theme: Theme, style: ThemeStyle): void {
  const ribbon = ribbonShade(style);
  const cream = style.crema;

  // Sfondo crema/verde pallido
  const bg = ctx.createRadialGradient(500, 470, 60, 500, 500, 740);
  bg.addColorStop(0, lighten(style.paper, 0.32));
  bg.addColorStop(0.58, style.paper);
  bg.addColorStop(1, mixColor(style.paper, style.board, 0.88));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1000, 1000);

  // Riga diagonale di sfondo (pinstripes)
  ctx.save();
  ctx.strokeStyle = withAlpha(style.ink, 0.035);
  ctx.lineWidth = 2;
  for (let x = -1000; x < 1000; x += 46) {
    ctx.beginPath();
    ctx.moveTo(x, 1000);
    ctx.lineTo(x + 1000, 0);
    ctx.stroke();
  }
  ctx.restore();

  // Cerchi concentrici tenui
  for (const r of [215, 305, 395, 485]) {
    drawCircle(ctx, 500, 500, r, undefined, withAlpha(ribbon.base, 0.055), r === 305 || r === 485 ? 2.4 : 1.4);
  }
  // Tacca solare
  ctx.save();
  ctx.strokeStyle = withAlpha(ribbon.base, 0.08);
  ctx.lineWidth = 2;
  for (let i = 0; i < 48; i++) {
    const a = (i / 48) * Math.PI * 2;
    const r0 = 306;
    const r1 = i % 4 === 0 ? 342 : 322;
    ctx.beginPath();
    ctx.moveTo(500 + Math.cos(a) * r0, 500 + Math.sin(a) * r0);
    ctx.lineTo(500 + Math.cos(a) * r1, 500 + Math.sin(a) * r1);
    ctx.stroke();
  }
  ctx.restore();

  // Grana carta
  const grain = createGrainPattern(ctx, 180, 0xc1a551c, style.ink, '#ffffff', 1.15);
  fillPatternRect(ctx, grain, 0, 0, 1000, 1000, 0.75);

  // Cornice
  strokeRoundRect(ctx, 22, 22, 956, 956, 14, withAlpha(style.ink, 0.82), 3.6);
  strokeRoundRect(ctx, 34, 34, 932, 932, 9, withAlpha(ribbon.base, 0.6), 1.8);
  strokeRoundRect(ctx, 41, 41, 918, 918, 6, withAlpha(style.gold, 0.55), 1.1);
  drawFrameCorner(ctx, 45, 45, 1, 1, withAlpha(style.ink, 0.75), ribbon.base);
  drawFrameCorner(ctx, 955, 45, -1, 1, withAlpha(style.ink, 0.75), ribbon.base);
  drawFrameCorner(ctx, 45, 955, 1, -1, withAlpha(style.ink, 0.75), ribbon.base);
  drawFrameCorner(ctx, 955, 955, -1, -1, withAlpha(style.ink, 0.75), ribbon.base);

  // Fascia diagonale + riquadri carte
  ctx.save();
  ctx.translate(500, 500);
  ctx.rotate(-Math.PI / 4);

  drawRibbon(ctx, {
    variant: 'classic',
    halfH: 92,
    light: lighten(ribbon.base, 0.12),
    base: ribbon.base,
    dark: ribbon.dark,
    title: theme.art?.centerTitle || 'MONOPOLY',
    titleMaxSize: 116,
    subtitle: resolveCenterSubtitle(theme, true),
    ink: cream,
  });

  const chanceLabel = themeLabel(theme, 'chance', 'Probabilità');
  const communityLabel = themeLabel(theme, 'communityChest', 'Imprevisti');
  const chance = style.chance;
  const community = style.community;

  // In alto a sinistra (v negativo): Imprevisti (azzurro, forziere)
  drawRibbonPanel(ctx, {
    cx: 0,
    cy: -252,
    w: 432,
    h: 168,
    rotation: 0,
    panel: { ...community, label: communityLabel },
    sublabel: 'Pesca una carta',
    variant: 'classic',
  });
  // In basso a destra (v positivo): Probabilità (arancione, ?)
  drawRibbonPanel(ctx, {
    cx: 0,
    cy: 252,
    w: 432,
    h: 168,
    rotation: 0,
    panel: { ...chance, label: chanceLabel },
    sublabel: 'Pesca una carta',
    variant: 'classic',
  });

  ctx.restore();

  // Disclaimer
  drawDisclaimer(ctx, theme.art?.disclaimer || '', style, 912, 780, 46);
}

/* -------------------------------------------------------------------------- */
/*                               Centro CC                                    */
/* -------------------------------------------------------------------------- */

function drawCcNetworkField(ctx: Ctx, style: ThemeStyle): void {
  const net = style.network;

  // Griglia di puntini
  ctx.save();
  ctx.fillStyle = withAlpha(net, 0.11);
  for (let y = 52; y < 960; y += 34) {
    for (let x = 52; x < 960; x += 34) {
      ctx.beginPath();
      ctx.arc(x + ((Math.round(y / 34) % 2) * 17), y, 1.7, 0, Math.PI * 2);
      ctx.fill();
    }
  }
  ctx.restore();

  // Nodi e collegamenti pseudocasuali ma deterministici
  const rnd = mulberry32(0xcc0ffee);
  const nodes: Array<{ x: number; y: number; r: number; hub: boolean }> = [];
  for (let i = 0; i < 78; i++) {
    nodes.push({
      x: 56 + rnd() * 888,
      y: 56 + rnd() * 888,
      r: 3 + rnd() * 3.8,
      hub: i % 9 === 0,
    });
  }
  // Collegamenti tra nodi vicini
  ctx.save();
  ctx.lineCap = 'round';
  for (let i = 0; i < nodes.length; i++) {
    const a = nodes[i];
    let made = 0;
    for (let j = i + 1; j < nodes.length && made < 2; j++) {
      const b = nodes[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < 165 && d > 34) {
        ctx.strokeStyle = withAlpha(net, a.hub || b.hub ? 0.24 : 0.14);
        ctx.lineWidth = a.hub || b.hub ? 2.1 : 1.4;
        ctx.beginPath();
        ctx.moveTo(a.x, a.y);
        ctx.lineTo(b.x, b.y);
        ctx.stroke();
        made++;
      }
    }
  }
  // Nodi
  for (const n of nodes) {
    if (n.hub) {
      drawCircle(ctx, n.x, n.y, 12, withAlpha(style.paper, 0.9), withAlpha(net, 0.5), 2.6);
      drawCircle(ctx, n.x, n.y, 4.6, withAlpha(net, 0.75));
    } else {
      drawCircle(ctx, n.x, n.y, n.r, withAlpha(net, 0.5));
    }
  }
  ctx.restore();
}

function drawCcCluster(
  ctx: Ctx,
  cx: number,
  cy: number,
  radius: number,
  count: number,
  seed: number,
  style: ThemeStyle,
): void {
  const rnd = mulberry32(seed);
  const net = style.network;
  const pts: Array<{ x: number; y: number; r: number; hub: boolean }> = [];
  for (let i = 0; i < count; i++) {
    const ang = rnd() * Math.PI * 2;
    const dist = Math.sqrt(rnd()) * radius;
    pts.push({
      x: cx + Math.cos(ang) * dist,
      y: cy + Math.sin(ang) * dist,
      r: 5 + rnd() * 5,
      hub: i === 0,
    });
  }
  ctx.save();
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    if (a.hub) {
      for (let j = 1; j < pts.length; j++) {
        const b = pts[j];
        if (Math.hypot(a.x - b.x, a.y - b.y) < radius * 1.15) {
          drawLine(ctx, a.x, a.y, b.x, b.y, withAlpha(net, 0.32), 2);
        }
      }
    }
  }
  for (let i = 0; i < pts.length; i++) {
    const a = pts[i];
    for (let j = i + 1; j < pts.length; j++) {
      const b = pts[j];
      const d = Math.hypot(a.x - b.x, a.y - b.y);
      if (d < radius * 0.62 && !a.hub && rnd() < 0.55) {
        drawLine(ctx, a.x, a.y, b.x, b.y, withAlpha(net, 0.22), 1.6);
      }
    }
  }
  for (const p of pts) {
    if (p.hub) {
      drawCircle(ctx, p.x, p.y, 30, withAlpha(net, 0.14));
      drawCircle(ctx, p.x, p.y, 19, style.paper, net, 3.2);
      drawPeopleIcon(ctx, p.x, p.y + 1, 24, { primary: net, secondary: darken(net, 0.2), paper: style.paper });
    } else {
      drawCircle(ctx, p.x, p.y, p.r + 2.4, style.paper);
      drawCircle(ctx, p.x, p.y, p.r, withAlpha(net, 0.78));
    }
  }
  ctx.restore();
}

function drawCcCenter(ctx: Ctx, theme: Theme, style: ThemeStyle): void {
  const ribbon = ribbonShade(style);
  const cream = '#fff8f4';
  const net = style.network;

  // Sfondo crema/lavanda
  const bg = ctx.createRadialGradient(500, 480, 60, 500, 500, 760);
  bg.addColorStop(0, '#fdf9ff');
  bg.addColorStop(0.55, style.paper);
  bg.addColorStop(1, mixColor(style.paper, style.board, 0.95));
  ctx.fillStyle = bg;
  ctx.fillRect(0, 0, 1000, 1000);

  // Bagliori viola agli angoli
  const glowPts: Array<[number, number]> = [
    [0, 0],
    [1000, 0],
    [0, 1000],
    [1000, 1000],
  ];
  for (const [gx, gy] of glowPts) {
    const g = ctx.createRadialGradient(gx, gy, 10, gx, gy, 460);
    g.addColorStop(0, withAlpha(style.accent, 0.2));
    g.addColorStop(0.55, withAlpha(style.accent, 0.06));
    g.addColorStop(1, withAlpha(style.accent, 0));
    ctx.fillStyle = g;
    ctx.fillRect(0, 0, 1000, 1000);
  }

  // Campo rete/community
  drawCcNetworkField(ctx, style);

  // Cluster community nei triangoli liberi (angoli e fasce)
  drawCcCluster(ctx, 96, 96, 74, 7, 0xcc01, style);
  drawCcCluster(ctx, 904, 904, 74, 7, 0xcc02, style);
  drawCcCluster(ctx, 705, 120, 88, 9, 0xcc03, style);
  drawCcCluster(ctx, 120, 705, 88, 9, 0xcc04, style);
  // Fumetti decorativi
  drawChatIcon(ctx, 862, 112, 52, { primary: withAlpha(net, 0.55), paper: style.paper });
  drawChatIcon(ctx, 140, 888, 52, { primary: withAlpha(net, 0.55), paper: style.paper });

  // Grana carta
  const grain = createGrainPattern(ctx, 180, 0xcc6a1e, style.ink, '#ffffff', 1);
  fillPatternRect(ctx, grain, 0, 0, 1000, 1000, 0.6);

  // Cornice stile CC (angoli arrotondati + nodi)
  strokeRoundRect(ctx, 20, 20, 960, 960, 34, withAlpha(ribbon.base, 0.9), 4);
  strokeRoundRect(ctx, 34, 34, 932, 932, 26, withAlpha(style.accent, 0.45), 1.8);
  strokeRoundRect(ctx, 42, 42, 916, 916, 22, withAlpha(net, 0.2), 1.2);
  for (const [cx, cy] of [
    [46, 46],
    [954, 46],
    [46, 954],
    [954, 954],
  ] as const) {
    drawCircle(ctx, cx, cy, 12, style.paper, ribbon.base, 3);
    drawCircle(ctx, cx, cy, 4.6, ribbon.base);
  }
  // Nodi decorativi a metà dei lati
  for (const [mx, my] of [
    [500, 38],
    [500, 962],
    [38, 500],
    [962, 500],
  ] as const) {
    drawCircle(ctx, mx, my, 8, style.paper, withAlpha(ribbon.base, 0.85), 2.4);
  }

  // Fascia diagonale + riquadri carte
  ctx.save();
  ctx.translate(500, 500);
  ctx.rotate(-Math.PI / 4);

  drawRibbon(ctx, {
    variant: 'cc',
    halfH: 96,
    light: lighten(ribbon.base, 0.2),
    base: ribbon.base,
    dark: ribbon.dark,
    title: theme.art?.centerTitle || 'CC EDITION',
    titleMaxSize: 112,
    subtitle: resolveCenterSubtitle(theme, false) || 'Community Board',
    badge: 'Fan Edition',
    ink: cream,
  });

  const chanceLabel = themeLabel(theme, 'chance', 'Probabilità');
  const communityLabel = themeLabel(theme, 'communityChest', 'Imprevisti');

  // In alto a sinistra: Probabilità (magenta, ?)
  drawRibbonPanel(ctx, {
    cx: 0,
    cy: -256,
    w: 440,
    h: 170,
    rotation: 0,
    panel: { ...style.chance, label: chanceLabel },
    sublabel: 'Pesca una carta',
    variant: 'cc',
  });
  // In basso a destra: Imprevisti (arancio, forziere)
  drawRibbonPanel(ctx, {
    cx: 0,
    cy: 256,
    w: 440,
    h: 170,
    rotation: 0,
    panel: { ...style.community, label: communityLabel },
    sublabel: 'Pesca una carta',
    variant: 'cc',
  });

  ctx.restore();

  // Disclaimer
  drawDisclaimer(ctx, theme.art?.disclaimer || '', style, 908, 800, 46);
}

/* -------------------------------------------------------------------------- */
/*                         Helper esportati per i test                        */
/* -------------------------------------------------------------------------- */

/** Etichette pannelli centrali per un tema (usato anche nei test). */
export function centerPanelLabels(theme: Theme): { chance: string; community: string } {
  return {
    chance: themeLabel(theme, 'chance', 'Probabilità'),
    community: themeLabel(theme, 'communityChest', 'Imprevisti'),
  };
}

/** Colore dei pannelli centrali: per CC magenta/arancio, per Classico arancio/azzurro. */
export function centerPanelColors(theme: Theme): { chance: string; community: string } {
  const s = getThemeStyle(theme);
  return { chance: s.chance.color, community: s.community.color };
}
