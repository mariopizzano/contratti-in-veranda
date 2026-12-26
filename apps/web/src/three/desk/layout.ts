/**
 * A7d — Layout puro del tavolo (slot plance, buste, tavolo scambio, bozza).
 * Nessun import three/react: testabile in Node.
 *
 * Convenzioni world (vedi `../geometry`):
 *  - tabellone B=14 → lastra ±7.55, feltro raggio 13.5, tavolo raggio 14.2, piano tavolo y=0.
 *  - camera panoramica frontale (az = 0): "+X locale" è a destra, "+Z locale" verso il basso. Il
 *    tabellone riempie l'altezza utile, quindi plance e buste stanno solo ai lati est/ovest.
 */
import {
  BANK_POS,
  DICE_SPOTS,
  FELT_RADIUS,
  HALF_BOARD,
  JAIL_DICE_SPOTS,
  OVERVIEW_AZ,
  POT_POS,
  SLAB_HALF,
  TABLE_RADIUS,
} from '../geometry';

export const DESK_YAW = OVERVIEW_AZ;
export const SIDE_YAW = 0;

/* -------------------------------------------------------------------------- */
/*                                Geometria 2D                                */
/* -------------------------------------------------------------------------- */

export interface Point2 {
  x: number;
  z: number;
}

export function localToWorld(cx: number, cz: number, yaw: number, lx: number, lz: number): Point2 {
  const c = Math.cos(yaw);
  const s = Math.sin(yaw);
  return { x: cx + lx * c + lz * s, z: cz - lx * s + lz * c };
}

/** Angoli world di un rettangolo locale (ordine: -x-z, +x-z, +x+z, -x+z → NW, NE, SE, SW). */
export function rectCorners(cx: number, cz: number, yaw: number, w: number, d: number): Point2[] {
  const hw = w / 2;
  const hd = d / 2;
  return [
    localToWorld(cx, cz, yaw, -hw, -hd),
    localToWorld(cx, cz, yaw, hw, -hd),
    localToWorld(cx, cz, yaw, hw, hd),
    localToWorld(cx, cz, yaw, -hw, hd),
  ];
}

/** Separating Axis Theorem per poligoni convessi (usati in senso orario o antiorario). */
export function polygonsOverlap(a: ReadonlyArray<Point2>, b: ReadonlyArray<Point2>): boolean {
  if (a.length < 3 || b.length < 3) return false;
  for (const poly of [a, b]) {
    for (let i = 0; i < poly.length; i++) {
      const p1 = poly[i]!;
      const p2 = poly[(i + 1) % poly.length]!;
      const nx = -(p2.z - p1.z);
      const nz = p2.x - p1.x;
      if (nx === 0 && nz === 0) continue;
      let aMin = Infinity;
      let aMax = -Infinity;
      let bMin = Infinity;
      let bMax = -Infinity;
      for (const p of a) {
        const v = p.x * nx + p.z * nz;
        if (v < aMin) aMin = v;
        if (v > aMax) aMax = v;
      }
      for (const p of b) {
        const v = p.x * nx + p.z * nz;
        if (v < bMin) bMin = v;
        if (v > bMax) bMax = v;
      }
      if (aMax < bMin - 1e-9 || bMax < aMin - 1e-9) return false;
    }
  }
  return true;
}

export function polygonCircleOverlap(poly: ReadonlyArray<Point2>, cx: number, cz: number, r: number): boolean {
  for (const p of poly) {
    if (Math.hypot(p.x - cx, p.z - cz) < r) return true;
  }
  for (let i = 0; i < poly.length; i++) {
    const a = poly[i]!;
    const b = poly[(i + 1) % poly.length]!;
    const vx = b.x - a.x;
    const vz = b.z - a.z;
    const len2 = vx * vx + vz * vz;
    if (len2 <= 1e-12) continue;
    const t = Math.max(0, Math.min(1, ((cx - a.x) * vx + (cz - a.z) * vz) / len2));
    if (Math.hypot(a.x + vx * t - cx, a.z + vz * t - cz) < r) return true;
  }
  return false;
}

export function maxRadius(poly: ReadonlyArray<Point2>): number {
  let r = 0;
  for (const p of poly) r = Math.max(r, Math.hypot(p.x, p.z));
  return r;
}

/* -------------------------------------------------------------------------- */
/*                         Plance giocatore + mazzette                        */
/* -------------------------------------------------------------------------- */

export const PANEL = {
  /** Ingombro totale della plancia (base + cornice). */
  width: 2.8,
  depth: 2.2,
  /** Spessore della base 3D sotto la cornice. */
  baseThickness: 0.032,
  frameY: 0.0335,
  /** Cartoncino patrimonio (appoggiato inclinato di `cardTilt` verso la camera). */
  cardW: 2.62,
  cardH: 1.78,
  cardTilt: 0.07,
  /** Fascia mazzette davanti alla carta (lato +Z locale). */
  stackGap: 0.04,
  stackDepth: 0.3,
  stackW: 0.48,
  stackD: 0.225,
  stackPitch: 0.56,
  maxStacks: 5,
  stackBaseY: 0.034,
} as const;

export const PANEL_CARD_FOOT = PANEL.cardH * Math.cos(PANEL.cardTilt);
export const PANEL_CONTENT_DEPTH = PANEL_CARD_FOOT + PANEL.stackGap + PANEL.stackDepth;

/** Origine locale della carta (rispetto al gruppo plancia, y=0 sul feltro). */
export function panelCardLocal(): { y: number; z: number; tiltX: number } {
  return {
    y: PANEL.frameY + 0.004 + (PANEL.cardH / 2) * Math.sin(PANEL.cardTilt),
    z: -(PANEL.stackGap + PANEL.stackDepth) / 2,
    tiltX: -Math.PI / 2 + PANEL.cardTilt,
  };
}

export function panelStackLocalZ(): number {
  return PANEL_CONTENT_DEPTH / 2 - PANEL.stackDepth / 2;
}

export function panelStackLocalX(index: number, count: number): number {
  if (count <= 1) return 0;
  return (index - (count - 1) / 2) * PANEL.stackPitch;
}

export type SlotSide = 'E' | 'W';

export interface DeskSlot {
  /** Posto (0..7) in senso orario a partire dal lato est (il più vicino alla camera). */
  seat: number;
  id: string;
  side: SlotSide;
  x: number;
  z: number;
  yaw: number;
}

/**
 * 8 slot stabili ai due lati del tabellone, in senso orario: colonna est dall'alto in basso, poi
 * colonna ovest dal basso in alto. Non coprono tabellone, pila banchiere e piatto e stanno dentro
 * l'area sicura HUD su desktop. Su schermi stretti il tabellone occupa tutta la larghezza e le
 * plance escono dal quadro: lì i saldi si leggono nella striscia giocatori dell'HUD.
 */
export const DESK_SEAT_SLOTS: readonly DeskSlot[] = [
  { seat: 0, id: 'E0', side: 'E', x: 9.4, z: -3.6, yaw: SIDE_YAW },
  { seat: 1, id: 'E1', side: 'E', x: 9.4, z: -1.28, yaw: SIDE_YAW },
  { seat: 2, id: 'E2', side: 'E', x: 9.4, z: 1.04, yaw: SIDE_YAW },
  { seat: 3, id: 'E3', side: 'E', x: 9.4, z: 3.36, yaw: SIDE_YAW },
  { seat: 4, id: 'W0', side: 'W', x: -9.4, z: 3.36, yaw: SIDE_YAW },
  { seat: 5, id: 'W1', side: 'W', x: -9.4, z: 1.04, yaw: SIDE_YAW },
  { seat: 6, id: 'W2', side: 'W', x: -9.4, z: -1.28, yaw: SIDE_YAW },
  { seat: 7, id: 'W3', side: 'W', x: -9.4, z: -3.6, yaw: SIDE_YAW },
];

/** Slot stabile per posto (0..7, con wrap per valori fuori range o non finiti). */
export function slotForSeat(seat: number): DeskSlot {
  const n = DESK_SEAT_SLOTS.length;
  const raw = Number.isFinite(seat) ? Math.trunc(seat) : 0;
  return DESK_SEAT_SLOTS[((raw % n) + n) % n]!;
}

export function panelFootprint(slot: Pick<DeskSlot, 'x' | 'z' | 'yaw'>, margin = 0): Point2[] {
  return rectCorners(slot.x, slot.z, slot.yaw, PANEL.width + margin * 2, PANEL.depth + margin * 2);
}

/* -------------------------------------------------------------------------- */
/*                          Buste offerte non selezionate                     */
/* -------------------------------------------------------------------------- */

export const ENVELOPE = {
  width: 1.5,
  depth: 1.02,
  yaw: DESK_YAW,
  baseY: 0.03,
  sealRadius: 0.13,
} as const;

/**
 * Posti per le buste delle offerte non selezionate: una colonna ordinata oltre le plance est.
 */
export const ENVELOPE_SLOTS: readonly Point2[] = [
  { x: 11.65, z: -1.56 },
  { x: 11.65, z: -0.44 },
  { x: 11.65, z: -2.68 },
  { x: 11.65, z: 0.68 },
  { x: 11.65, z: -3.80 },
  { x: 11.65, z: 1.80 },
  { x: 11.65, z: -4.92 },
  { x: 11.65, z: -6.04 },
];

export function envelopeFootprint(slot: Point2, margin = 0): Point2[] {
  return rectCorners(slot.x, slot.z, ENVELOPE.yaw, ENVELOPE.width + margin * 2, ENVELOPE.depth + margin * 2);
}

/* -------------------------------------------------------------------------- */
/*                         Zone riservate (test/verifiche)                    */
/* -------------------------------------------------------------------------- */

/** Metà lato della lastra del tabellone (le plance devono restarne fuori). */
export const BOARD_KEEPOUT_HALF = SLAB_HALF + 0.05; // 7.60
/** Raggio massimo consentito sul piano del tavolo (bordo del tavolo 14.2, feltro 13.5). */
export const TABLE_KEEPOUT_RADIUS = TABLE_RADIUS - 0.08; // 14.12
export const FELT_RADIUS_REF = FELT_RADIUS;

export interface ReservedRect {
  id: string;
  cx: number;
  cz: number;
  w: number;
  d: number;
}

export interface ReservedCircle {
  id: string;
  x: number;
  z: number;
  r: number;
}

/** Pila banchiere (Money.tsx: tray 2.4×1.4 in BANK_POS) con margine di sicurezza. */
export const RESERVED_RECTS: readonly ReservedRect[] = [
  { id: 'bank', cx: BANK_POS.x, cz: BANK_POS.z, w: 2.6, d: 1.6 },
];

/** Piatto e dadi (al centro del tabellone) con margine di sicurezza. */
export const RESERVED_CIRCLES: readonly ReservedCircle[] = [
  { id: 'pot', x: POT_POS.x, z: POT_POS.z, r: 0.8 },
  { id: 'dice0', x: DICE_SPOTS[0].x, z: DICE_SPOTS[0].z, r: 0.66 },
  { id: 'dice1', x: DICE_SPOTS[1].x, z: DICE_SPOTS[1].z, r: 0.66 },
  { id: 'jailDice0', x: JAIL_DICE_SPOTS[0].x, z: JAIL_DICE_SPOTS[0].z, r: 0.62 },
  { id: 'jailDice1', x: JAIL_DICE_SPOTS[1].x, z: JAIL_DICE_SPOTS[1].z, r: 0.62 },
];

export function reservedRectOverlap(poly: ReadonlyArray<Point2>, rect: ReservedRect): boolean {
  const rp: Point2[] = [
    { x: rect.cx - rect.w / 2, z: rect.cz - rect.d / 2 },
    { x: rect.cx + rect.w / 2, z: rect.cz - rect.d / 2 },
    { x: rect.cx + rect.w / 2, z: rect.cz + rect.d / 2 },
    { x: rect.cx - rect.w / 2, z: rect.cz + rect.d / 2 },
  ];
  return polygonsOverlap(poly, rp);
}

/** Board keep-out square (±7.60). */
export function boardKeepout(): Point2[] {
  const h = BOARD_KEEPOUT_HALF;
  return [
    { x: -h, z: -h },
    { x: h, z: -h },
    { x: h, z: h },
    { x: -h, z: h },
  ];
}

/* -------------------------------------------------------------------------- */
/*                         Tavolo scambio — selezionata                       */
/* -------------------------------------------------------------------------- */

export const TRADE_TRAY = {
  width: 11.8,
  depth: 5.0,
  /** Quota (world y) del piano del tavolo sospeso sopra il tabellone. */
  y: 0.8,
  /** Centro world (x, z) del piano. */
  cx: 0,
  cz: 0.1,
  yaw: DESK_YAW,
  titleW: 4.6,
  titleH: 0.38,
  titleZ: -2.22,
  headerW: 5.35,
  headerH: 0.56,
  headerZ: -1.8,
  /** Ascissa locale del centro dei due lati (sinistra = -sideCenter, destra = +sideCenter). */
  sideCenter: 2.955,
  cardZ: -0.4,
  maxCardH: 1.9,
  cardGap: 0.1,
  maxSideW: 5.35,
  cardAspect: 1.5,
  stripZ: 1.55,
  cashW: 2.6,
  cashH: 0.86,
  cashLocalX: -1.25,
  stackLocalXs: [0.35, 0.88, 1.41],
  stackW: 0.46,
  stackD: 0.215,
  maxStacks: 3,
  jailLocalX: 2.15,
  jailW: 0.58,
  jailH: 0.81,
  jailAspect: 0.72,
} as const;

export interface TradeSideMetrics {
  cardW: number;
  cardH: number;
  spacing: number;
  totalW: number;
  xs: number[];
}

/** Disposizione dei contratti di un lato (fino a molti contratti: si restringono e si sovrappongono). */
export function tradeSideMetrics(count: number): TradeSideMetrics {
  const n = Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0));
  if (n === 0) return { cardW: 0, cardH: 0, spacing: 0, totalW: 0, xs: [] };
  const maxW = TRADE_TRAY.maxCardH / TRADE_TRAY.cardAspect; // 1.2667
  let cardW: number;
  if (n <= 3) cardW = maxW;
  else cardW = Math.min(maxW, (TRADE_TRAY.maxSideW - (n - 1) * TRADE_TRAY.cardGap) / n);
  cardW = Math.max(0.02, cardW);
  const spacing = n <= 1 ? 0 : Math.min(cardW + TRADE_TRAY.cardGap, (TRADE_TRAY.maxSideW - cardW) / (n - 1));
  const totalW = cardW + (n - 1) * spacing;
  const xs = Array.from({ length: n }, (_, i) => -totalW / 2 + cardW / 2 + i * spacing);
  return { cardW, cardH: cardW * TRADE_TRAY.cardAspect, spacing, totalW, xs };
}

/** Lato sinistro = proponente (`from`) che dà `give`; lato destro = destinatario (`to`) che dà `receive`. */
export type TradeSideKey = 'left' | 'right';
export function tradeSideCenterX(side: TradeSideKey): number {
  return side === 'left' ? -TRADE_TRAY.sideCenter : TRADE_TRAY.sideCenter;
}

/* -------------------------------------------------------------------------- */
/*                          Tavolo scambio — bozza                            */
/* -------------------------------------------------------------------------- */

export const DRAFT_TRAY = {
  width: 12.9,
  depth: 7.0,
  y: 0.8,
  cx: 0,
  cz: 0.1,
  yaw: DESK_YAW,
  innerW: 12.3,
  maxCardW: 0.98,
  cardGap: 0.1,
  cardAspect: 1.5,
  captionH: 0.36,
  captionGap: 0.04,
  /** Centro z locale della fila contratti (ricevi = -rowZ in alto, dai = +rowZ in basso). */
  rowZ: 1.85,
  /** Fascia etichette + contanti + carte prigione. */
  captionZ: 3.14,
  /** Altezza della targhetta nome sotto ogni contratto. */
  itemCaptionW: 1.0,
  centerW: 9.0,
  centerH: 0.78,
  /** Fascia caption: etichetta lato, riquadro contanti, 3 pile, carta prigione. */
  labelX: -3.2,
  labelW: 4.6,
  plateH: 0.52,
  cashX: 1.1,
  cashW: 3.8,
  stackXs: [3.28, 3.78, 4.28],
  stackW: 0.44,
  stackD: 0.206,
  maxStacks: 3,
  jailX: 5.15,
  jailW: 0.46,
  jailH: 0.62,
} as const;

export interface DraftRowMetrics {
  cardW: number;
  cardH: number;
  captionH: number;
  itemH: number;
  captionGap: number;
  spacing: number;
  totalW: number;
  xs: number[];
}

/**
 * Disposizione di una fila di contratti della bozza: fino a 10 carte a piena grandezza,
 * poi si rimpiccioliscono e si sovrappongono leggermente per restare dentro il vassoio.
 */
export function draftRowMetrics(count: number): DraftRowMetrics {
  const n = Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0));
  const cardW = n <= 10 ? 0.98 : n <= 14 ? 0.88 : n <= 20 ? 0.76 : 0.66;
  const cardH = cardW * DRAFT_TRAY.cardAspect;
  const captionH = DRAFT_TRAY.captionH;
  const captionGap = DRAFT_TRAY.captionGap;
  const itemH = cardH + captionGap + captionH;
  const spacing = n <= 1 ? 0 : Math.min(cardW + DRAFT_TRAY.cardGap, (DRAFT_TRAY.innerW - cardW) / (n - 1));
  const totalW = n === 0 ? 0 : cardW + (n - 1) * spacing;
  const xs = Array.from({ length: n }, (_, i) => -totalW / 2 + cardW / 2 + i * spacing);
  return { cardW, cardH, captionH, captionGap, itemH, spacing, totalW, xs };
}

/** Centro z locale di una fila della bozza. */
export function draftRowZ(side: 'give' | 'receive'): number {
  return side === 'receive' ? -DRAFT_TRAY.rowZ : DRAFT_TRAY.rowZ;
}

/** Offset delle parti di un item della bozza rispetto al centro della fila. */
export function draftItemOffsets(metrics: Pick<DraftRowMetrics, 'cardH' | 'captionH' | 'captionGap' | 'itemH'>): { cardZ: number; captionZ: number } {
  return {
    cardZ: -metrics.itemH / 2 + metrics.cardH / 2,
    captionZ: metrics.itemH / 2 - metrics.captionH / 2,
  };
}

/** Centro z locale della fascia caption (superiore per "receive", inferiore per "give"). */
export function draftCaptionZ(side: 'give' | 'receive'): number {
  return side === 'receive' ? -DRAFT_TRAY.captionZ : DRAFT_TRAY.captionZ;
}

/** Quota world del piano del tavolo scambio/bozza. */
export const TRADE_TABLE_Y = TRADE_TRAY.y;

/** Riferimenti utili per i test (non usati dal rendering). */
export const BOARD_HALF_TILES = HALF_BOARD;
