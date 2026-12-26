/**
 * A6 — impaginazione testo pura (misura iniettata: testabile in Node senza canvas).
 */

export type Measure = (text: string) => number;

export function splitLongToken(token: string, measure: Measure, maxWidth: number): string[] {
  const chars = Array.from(token);
  const chunks: string[] = [];
  let chunk = '';
  for (const ch of chars) {
    const candidate = chunk + ch;
    if (chunk && measure(candidate) > maxWidth) {
      chunks.push(chunk);
      chunk = ch;
    } else {
      chunk = candidate;
    }
  }
  if (chunk || chunks.length === 0) chunks.push(chunk);
  return chunks;
}

/**
 * Word-wrap greedy. Rispetta gli a capo espliciti; spezza le parole troppo lunghe
 * per carattere. Restituisce sempre almeno una riga (anche vuota).
 */
export function wrapText(text: string, measure: Measure, maxWidth: number): string[] {
  const width = Math.max(1, maxWidth);
  const paragraphs = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .split('\n');
  const out: string[] = [];

  for (const para of paragraphs) {
    const words = para.trim().split(/\s+/).filter(Boolean);
    if (words.length === 0) {
      out.push('');
      continue;
    }
    let line = '';
    for (const word of words) {
      const candidate = line ? `${line} ${word}` : word;
      if (measure(candidate) <= width) {
        line = candidate;
        continue;
      }
      if (line) {
        out.push(line);
        line = '';
      }
      if (measure(word) <= width) {
        line = word;
        continue;
      }
      const chunks = splitLongToken(word, measure, width);
      for (let i = 0; i < chunks.length - 1; i++) out.push(chunks[i]);
      line = chunks[chunks.length - 1] ?? '';
    }
    if (line) out.push(line);
  }
  return out.length ? out : [''];
}

/** Tronca con ellissi finché il testo non entra in maxWidth. */
export function truncateWithEllipsis(text: string, measure: Measure, maxWidth: number): string {
  if (measure(text) <= maxWidth) return text;
  const chars = Array.from(text);
  const ellipsis = '…';
  if (measure(ellipsis) > maxWidth) return '';
  let lo = 0;
  let hi = chars.length;
  while (lo < hi) {
    const mid = Math.ceil((lo + hi) / 2);
    const candidate = chars.slice(0, mid).join('').trimEnd() + ellipsis;
    if (measure(candidate) <= maxWidth) lo = mid;
    else hi = mid - 1;
  }
  return chars.slice(0, lo).join('').trimEnd() + ellipsis;
}

export interface FitLineOptions {
  maxWidth: number;
  maxSize: number;
  minSize?: number;
  step?: number;
}

export interface FittedLine {
  size: number;
  text: string;
  width: number;
  truncated: boolean;
}

/** Trova la dimensione massima (maxSize→minSize) con cui il testo entra su una riga. */
export function fitSingleLine(
  text: string,
  measureAt: (size: number) => Measure,
  opts: FitLineOptions,
): FittedLine {
  const clean = String(text ?? '')
    .replace(/\s+/g, ' ')
    .trim();
  const minSize = Math.max(1, opts.minSize ?? Math.min(opts.maxSize, 8));
  const step = Math.max(0.1, opts.step ?? 0.5);
  const maxSize = Math.max(minSize, opts.maxSize);
  const steps = Math.max(0, Math.ceil((maxSize - minSize) / step));
  for (let i = 0; i <= steps; i++) {
    const size = Math.max(minSize, maxSize - i * step);
    const width = measureAt(size)(clean);
    if (width <= opts.maxWidth) return { size, text: clean, width, truncated: false };
  }
  const measure = measureAt(minSize);
  const truncatedText = truncateWithEllipsis(clean, measure, opts.maxWidth);
  return { size: minSize, text: truncatedText, width: measure(truncatedText), truncated: truncatedText !== clean };
}

export interface FitWrappedOptions {
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  maxSize: number;
  minSize?: number;
  /** Moltiplicatore dell'interlinea (default 1.15). */
  lineHeight?: number;
  step?: number;
}

export interface FittedWrapped {
  size: number;
  lines: string[];
  lineHeight: number;
  truncated: boolean;
  fits: boolean;
}

/**
 * Trova la dimensione massima con cui il testo va a capo entro maxLines e maxHeight.
 * Se nemmeno minSize basta, restituisce le righe troncate con ellissi (fits=false).
 */
export function fitWrappedText(
  text: string,
  measureAt: (size: number) => Measure,
  opts: FitWrappedOptions,
): FittedWrapped {
  const clean = String(text ?? '')
    .replace(/\r\n?/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .trim();
  const minSize = Math.max(1, opts.minSize ?? Math.min(opts.maxSize, 8));
  const maxSize = Math.max(minSize, opts.maxSize);
  const step = Math.max(0.1, opts.step ?? 0.5);
  const ratio = opts.lineHeight ?? 1.15;
  const maxLines = Math.max(1, Math.floor(opts.maxLines));
  const steps = Math.max(0, Math.ceil((maxSize - minSize) / step));

  let last: FittedWrapped | null = null;
  for (let i = 0; i <= steps; i++) {
    const size = Math.max(minSize, maxSize - i * step);
    const measure = measureAt(size);
    const lines = wrapText(clean, measure, opts.maxWidth);
    const lh = size * ratio;
    if (lines.length <= maxLines && lines.length * lh <= opts.maxHeight + 1e-6) {
      return { size, lines, lineHeight: lh, truncated: false, fits: true };
    }
    last = { size, lines, lineHeight: lh, truncated: false, fits: false };
  }

  const fallbackSize = last?.size ?? minSize;
  const measure = measureAt(fallbackSize);
  const lh = fallbackSize * ratio;
  let lines = wrapText(clean, measure, opts.maxWidth);
  const maxByHeight = Math.max(1, Math.floor((opts.maxHeight + 1e-6) / lh));
  const limit = Math.min(maxLines, maxByHeight);
  let truncated = false;
  if (lines.length > limit) {
    truncated = true;
    lines = lines.slice(0, limit);
    const idx = lines.length - 1;
    lines[idx] = truncateWithEllipsis(lines[idx] + ' …', measure, opts.maxWidth);
  }
  return { size: fallbackSize, lines, lineHeight: lh, truncated, fits: false };
}
