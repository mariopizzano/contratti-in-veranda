/**
 * A6 — geometria condivisa del tabellone (pura, testabile in Node).
 *
 * Griglia 11×11: col 0..10 da sinistra a destra, row 0..10 dall'alto verso il basso.
 * Il canvas è visto dall'alto: row 10 = sud (vicino alla camera di default), row 0 = nord.
 *
 * Posizione della casella i (0..39):
 *  - 0..10:  row 10, col 10 - i   (0 = angolo in basso a destra, 10 = in basso a sinistra)
 *  - 10..20: col 0,  row 20 - i   (10 in basso a sinistra, 20 in alto a sinistra)
 *  - 20..30: row 0,  col i - 20   (20 in alto a sinistra, 30 in alto a destra)
 *  - 30..39: col 10, row i - 30   (30 in alto a destra, 39 penultima in alto a destra)
 *
 * Orientamento del testo (leggibile dai rispettivi lati, con la fascia colore verso il centro):
 *  - riga in basso: 0°
 *  - colonna sinistra: +90° (orario; il testo scorre dall'alto verso il basso)
 *  - riga in alto: 180°
 *  - colonna destra: -90° (antiorario; il testo scorre dal basso verso l'alto)
 * In tutti i lati, nel sistema locale della casella (x verso destra del lettore, y verso il basso),
 * il centro del tabellone è in direzione -y ("lato interno" = bordo superiore locale).
 */

export const BOARD_GRID = 11;
export const BOARD_SPACES = 40;
export const BOARD_CENTER_SPAN = 9;

export type BoardSide = 'bottom' | 'left' | 'top' | 'right' | 'corner';
export type CornerId = 'br' | 'bl' | 'tl' | 'tr';

export interface CellCoord {
  col: number;
  row: number;
}

export interface SpaceLayout {
  index: number;
  col: number;
  row: number;
  side: BoardSide;
  /** Rotazione in radianti da applicare attorno al centro della casella. */
  rotation: number;
  isCorner: boolean;
  corner?: CornerId;
}

export interface Rect {
  x: number;
  y: number;
  w: number;
  h: number;
}

export function isValidSpaceIndex(index: number): boolean {
  return Number.isInteger(index) && index >= 0 && index < BOARD_SPACES;
}

/** Converte l'indice della casella (0..39) in colonna/riga della griglia 11×11. */
export function spaceToCell(index: number): CellCoord {
  if (!isValidSpaceIndex(index)) {
    throw new RangeError(`Indice casella non valido: ${index} (atteso 0..${BOARD_SPACES - 1})`);
  }
  if (index <= 10) return { col: 10 - index, row: 10 };
  if (index <= 20) return { col: 0, row: 20 - index };
  if (index <= 30) return { col: index - 20, row: 0 };
  return { col: 10, row: index - 30 };
}

export function spaceSide(index: number): BoardSide {
  if (!isValidSpaceIndex(index)) {
    throw new RangeError(`Indice casella non valido: ${index}`);
  }
  if (index % 10 === 0) return 'corner';
  if (index < 10) return 'bottom';
  if (index < 20) return 'left';
  if (index < 30) return 'top';
  return 'right';
}

export function spaceRotation(index: number): number {
  const side = spaceSide(index);
  switch (side) {
    case 'bottom':
      return 0;
    case 'left':
      return Math.PI / 2;
    case 'top':
      return Math.PI;
    case 'right':
      return -Math.PI / 2;
    case 'corner':
      // Angoli in basso leggibili da sud (0°), angoli in alto leggibili da nord (180°).
      return index === 0 || index === 10 ? 0 : Math.PI;
  }
}

export function spaceLayout(index: number): SpaceLayout {
  const { col, row } = spaceToCell(index);
  const side = spaceSide(index);
  const isCorner = side === 'corner';
  let corner: CornerId | undefined;
  if (isCorner) {
    if (index === 0) corner = 'br';
    else if (index === 10) corner = 'bl';
    else if (index === 20) corner = 'tl';
    else corner = 'tr';
  }
  return { index, col, row, side, rotation: spaceRotation(index), isCorner, corner };
}

export interface BoardMetrics {
  size: number;
  cell: number;
  center: Rect;
}

export function boardMetrics(size: number): BoardMetrics {
  const cell = size / BOARD_GRID;
  return {
    size,
    cell,
    center: {
      x: cell,
      y: cell,
      w: cell * BOARD_CENTER_SPAN,
      h: cell * BOARD_CENTER_SPAN,
    },
  };
}

/** Rettangolo in pixel della casella `index` su un canvas `size`×`size`. */
export function spaceRect(index: number, size: number): Rect {
  const { col, row } = spaceToCell(index);
  const cell = size / BOARD_GRID;
  return { x: col * cell, y: row * cell, w: cell, h: cell };
}

/** Centro in pixel (coordinate canvas) della casella `index`. */
export function spaceCenter(index: number, size: number): { x: number; y: number } {
  const { col, row } = spaceToCell(index);
  const cell = size / BOARD_GRID;
  return { x: (col + 0.5) * cell, y: (row + 0.5) * cell };
}

/* -------------------------------------------------------------------------- */
/*                               Formattazione                                */
/* -------------------------------------------------------------------------- */

/** Formatta un intero con il punto delle migliaia all'italiana: 1500 → "1.500". */
export function formatAmount(value: number): string {
  const n = Math.round(Number.isFinite(value) ? value : 0);
  const sign = n < 0 ? '-' : '';
  const digits = String(Math.abs(n));
  return sign + digits.replace(/\B(?=(\d{3})+(?!\d))/g, '.');
}

/** "€ 1.500" (valuta del tema, senza separatore tra simbolo e numero). */
export function formatMoney(currency: string, value: number): string {
  return `${currency} ${formatAmount(value)}`;
}

/* -------------------------------------------------------------------------- */
/*                                  Dimensioni                                */
/* -------------------------------------------------------------------------- */

export type ArtSize = 2048 | 4096;

export interface ThemeArtOptions {
  /** Dimensione di boardTexture (default 4096). boardTextureMobile è sempre 2048. */
  size?: ArtSize;
}

export function normalizeArtSize(input?: ArtSize | ThemeArtOptions | number): ArtSize {
  const raw = typeof input === 'object' && input !== null ? input.size : input;
  return raw === 2048 ? 2048 : 4096;
}
