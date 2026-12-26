/**
 * A6 — utilità colore pure (nessuna dipendenza da DOM/canvas).
 * Usate per derivare tinte leggibili dalle palette dei temi.
 */

export interface Rgb {
  r: number;
  g: number;
  b: number;
}

export interface Rgba extends Rgb {
  a: number;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, value));
}

function clampByte(value: number): number {
  return Math.round(clamp(value, 0, 255));
}

/** Interpreta #rgb, #rgba, #rrggbb, #rrggbbaa, rgb(...) e rgba(...). */
export function parseColor(input: string): Rgba | null {
  if (typeof input !== 'string') return null;
  const s = input.trim();
  if (!s) return null;

  if (s.startsWith('#')) {
    const hex = s.slice(1);
    if (hex.length === 3 || hex.length === 4) {
      const r = Number.parseInt(hex[0] + hex[0], 16);
      const g = Number.parseInt(hex[1] + hex[1], 16);
      const b = Number.parseInt(hex[2] + hex[2], 16);
      const a = hex.length === 4 ? Number.parseInt(hex[3] + hex[3], 16) / 255 : 1;
      if ([r, g, b, a].some((v) => Number.isNaN(v))) return null;
      return { r, g, b, a };
    }
    if (hex.length === 6 || hex.length === 8) {
      const r = Number.parseInt(hex.slice(0, 2), 16);
      const g = Number.parseInt(hex.slice(2, 4), 16);
      const b = Number.parseInt(hex.slice(4, 6), 16);
      const a = hex.length === 8 ? Number.parseInt(hex.slice(6, 8), 16) / 255 : 1;
      if ([r, g, b, a].some((v) => Number.isNaN(v))) return null;
      return { r, g, b, a };
    }
    return null;
  }

  const m = s.match(
    /^rgba?\(\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)\s*[, ]\s*([\d.]+%?)(?:\s*[,/]\s*([\d.]+%?))?\s*\)$/i,
  );
  if (!m) return null;
  const channel = (raw: string): number | null => {
    const pct = raw.endsWith('%');
    const n = Number.parseFloat(raw);
    if (Number.isNaN(n)) return null;
    return pct ? clamp((n / 100) * 255, 0, 255) : clamp(n, 0, 255);
  };
  const r = channel(m[1]);
  const g = channel(m[2]);
  const b = channel(m[3]);
  let a = 1;
  if (m[4] !== undefined) {
    const pct = m[4].endsWith('%');
    const n = Number.parseFloat(m[4]);
    if (Number.isNaN(n)) return null;
    a = clamp(pct ? n / 100 : n, 0, 1);
  }
  if (r === null || g === null || b === null) return null;
  return { r, g, b, a };
}

export function toCss(color: Rgba): string {
  const r = clampByte(color.r);
  const g = clampByte(color.g);
  const b = clampByte(color.b);
  const a = clamp(color.a, 0, 1);
  if (a >= 0.999) return `rgb(${r}, ${g}, ${b})`;
  return `rgba(${r}, ${g}, ${b}, ${Math.round(a * 1000) / 1000})`;
}

/** Applica un'alfa assoluta (0..1). Se il colore non è interpretabile lo restituisce invariato. */
export function withAlpha(color: string, alpha: number): string {
  const c = parseColor(color);
  if (!c) return color;
  return toCss({ ...c, a: clamp(alpha, 0, 1) });
}

/** Mescola due colori: t=0 → a, t=1 → b. */
export function mixColor(a: string, b: string, t: number): string {
  const ca = parseColor(a);
  const cb = parseColor(b);
  const k = clamp(t, 0, 1);
  if (!ca && !cb) return a;
  if (!ca) return b;
  if (!cb) return a;
  return toCss({
    r: ca.r + (cb.r - ca.r) * k,
    g: ca.g + (cb.g - ca.g) * k,
    b: ca.b + (cb.b - ca.b) * k,
    a: ca.a + (cb.a - ca.a) * k,
  });
}

export function lighten(color: string, amount: number): string {
  return mixColor(color, '#ffffff', amount);
}

export function darken(color: string, amount: number): string {
  return mixColor(color, '#000000', amount);
}

export function relativeLuminance(color: string): number {
  const c = parseColor(color);
  if (!c) return 0.5;
  const lin = (v: number): number => {
    const s = v / 255;
    return s <= 0.03928 ? s / 12.92 : Math.pow((s + 0.055) / 1.055, 2.4);
  };
  return 0.2126 * lin(c.r) + 0.7152 * lin(c.g) + 0.0722 * lin(c.b);
}

export function contrastRatio(a: string, b: string): number {
  const la = relativeLuminance(a);
  const lb = relativeLuminance(b);
  const hi = Math.max(la, lb);
  const lo = Math.min(la, lb);
  return (hi + 0.05) / (lo + 0.05);
}

/** Sceglie il testo scuro o chiaro con il contrasto migliore sullo sfondo dato. */
export function pickContrastText(bg: string, dark = '#1a1a1a', light = '#ffffff'): string {
  return contrastRatio(bg, dark) >= contrastRatio(bg, light) ? dark : light;
}

/**
 * Rende `color` leggibile su `bg` con almeno `minContrast` (approssimato),
 * mescolandolo verso il nero o il bianco. Se non interpretabile, invariato.
 */
export function ensureReadable(color: string, bg: string, minContrast = 3): string {
  const base = parseColor(color);
  const back = parseColor(bg);
  if (!base || !back) return color;
  let current = color;
  if (contrastRatio(current, bg) >= minContrast) return current;
  const bgLum = relativeLuminance(bg);
  const target = bgLum > 0.45 ? '#000000' : '#ffffff';
  for (const t of [0.2, 0.35, 0.5, 0.65, 0.8, 1]) {
    current = mixColor(color, target, t);
    if (contrastRatio(current, bg) >= minContrast) return current;
  }
  return current;
}
