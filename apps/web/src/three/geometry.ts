/**
 * Pure layout mathematics for the 3D stage (no three.js / React imports so it can be unit tested).
 *
 * Board contract:
 *  - BOARD_SIZE = 14 world units, 11x11 grid, CELL = 14/11.
 *  - space i:
 *      0..10  -> col = 10 - i, row = 10
 *      10..20 -> col = 0,      row = 20 - i
 *      20..30 -> col = i - 20, row = 0
 *      30..39 -> col = 10,     row = i - 30
 *    x = (col - 5) * CELL, z = (row - 5) * CELL  (row 10 = +Z = south, near the default camera).
 */

export const BOARD_SIZE = 14;
export const GRID = 11;
export const CELL = BOARD_SIZE / GRID;
export const HALF_BOARD = BOARD_SIZE / 2;

/* ---------------------------------- Vertical layout (world Y) ---------------------------------- */

export const TABLE_TOP_Y = 0;
export const TABLE_THICKNESS = 0.5;
export const TABLE_BOTTOM_Y = TABLE_TOP_Y - TABLE_THICKNESS;
export const TABLE_RADIUS = 14.2;
/** Il piano è largo come TABLE_RADIUS ma meno profondo, con angoli molto tondi: dietro si vede il giardino. */
export const TABLE_HALF_DEPTH = 10.4;
export const TABLE_CORNER = 6.5;
export const FELT_TOP_Y = 0.045;
export const FELT_RADIUS = 13.5;
export const FLOOR_Y = -4.8;

export const SLAB_HALF = 7.55;
export const SLAB_H = 0.3;
export const SLAB_TOP_Y = FELT_TOP_Y + SLAB_H; // 0.345
export const BORDER_W = 0.55;
export const BORDER_H = 0.18;
/** Y of the playable board surface (tiles, tokens, buildings, decks rest here). */
export const BOARD_TOP_Y = SLAB_TOP_Y + 0.009; // 0.354

/* ------------------------------------------ Cells ------------------------------------------ */

/** Il punto poggia sul tavolo (rettangolo stondato), con un margine dal bordo. */
export function onTable(x: number, z: number, margin = 0): boolean {
  const dx = Math.max(0, Math.abs(x) - (TABLE_RADIUS - TABLE_CORNER));
  const dz = Math.max(0, Math.abs(z) - (TABLE_HALF_DEPTH - TABLE_CORNER));
  return Math.hypot(dx, dz) <= TABLE_CORNER - margin;
}

export interface CellCoord {
  col: number;
  row: number;
}

export function clampSpace(index: number): number {
  const i = Math.trunc(Number.isFinite(index) ? index : 0);
  return ((i % 40) + 40) % 40;
}

export function spaceCell(index: number): CellCoord {
  const i = clampSpace(index);
  if (i <= 10) return { col: 10 - i, row: 10 };
  if (i <= 20) return { col: 0, row: 20 - i };
  if (i <= 30) return { col: i - 20, row: 0 };
  return { col: 10, row: i - 30 };
}

export interface Point2 {
  x: number;
  z: number;
}

export function spaceCenter(index: number): Point2 {
  const { col, row } = spaceCell(index);
  return { x: (col - 5) * CELL, z: (row - 5) * CELL };
}

/** Space under a world point on the board surface, or null for the centre / outside the board. */
export function spaceAtPoint(x: number, z: number): number | null {
  if (!(Math.abs(x) <= HALF_BOARD && Math.abs(z) <= HALF_BOARD)) return null;
  const col = Math.min(GRID - 1, Math.floor((x + HALF_BOARD) / CELL));
  const row = Math.min(GRID - 1, Math.floor((z + HALF_BOARD) / CELL));
  if (row === 10) return 10 - col;
  if (col === 0) return 20 - row;
  if (row === 0) return 20 + col;
  if (col === 10) return 30 + row;
  return null;
}

export type SideKind = 'bottom' | 'right' | 'top' | 'left' | 'corner';

/**
 * Side of the board a space belongs to:
 *  - 'bottom' = south row (z = +), spaces 1..9
 *  - 'left'   = west column (x = -), spaces 11..19 (col 0)
 *  - 'top'    = north row (z = -), spaces 21..29
 *  - 'right'  = east column (x = +), spaces 31..39 (col 10)
 */
export function spaceSide(index: number): SideKind {
  const i = clampSpace(index);
  if (i > 0 && i < 10) return 'bottom';
  if (i > 10 && i < 20) return 'left';
  if (i > 20 && i < 30) return 'top';
  if (i > 30 && i < 40) return 'right';
  return 'corner';
}

export function isStreetSide(index: number): boolean {
  return spaceSide(index) !== 'corner';
}

/** Inward direction (towards board centre) and the Y rotation that points local +Z inward. */
export function sideInward(side: SideKind): { x: number; z: number; rotY: number } {
  switch (side) {
    case 'bottom':
      return { x: 0, z: -1, rotY: Math.PI };
    case 'left':
      return { x: 1, z: 0, rotY: Math.PI / 2 };
    case 'top':
      return { x: 0, z: 1, rotY: 0 };
    case 'right':
      return { x: -1, z: 0, rotY: -Math.PI / 2 };
    default:
      return { x: 0, z: 0, rotY: 0 };
  }
}

/* ----------------------------------------- Tokens ----------------------------------------- */

/**
 * Deterministic seat offsets around the centre of a tile, corners first.
 * Seats 0..3 sit on the four corners (±0.33, ±0.33): adjacent tokens are 0.66 apart, more than the
 * redesign-A visual diameter (~0.54 incl. owner ring), so typical 2–4 player games never overlap.
 * Seats 4..7 fill the edge midpoints (±0.36) for 5–8 player games. Every seat keeps the token
 * inside its cell (CELL ≈ 1.273): max |offset| + TOKEN_BASE_RADIUS = 0.62 < CELL / 2.
 */
export const SEAT_OFFSETS: ReadonlyArray<readonly [number, number]> = [
  [0.33, 0.33],
  [0.33, -0.33],
  [-0.33, 0.33],
  [-0.33, -0.33],
  [0, 0.36],
  [0, -0.36],
  [0.36, 0],
  [-0.36, 0],
];

/** Redesign-A token base radius (~1.4× the old 0.185). */
export const TOKEN_BASE_RADIUS = 0.26;
export const JAIL_SPACE = 10;

export function seatOffset(seat: number): Point2 {
  const s = SEAT_OFFSETS[((Math.trunc(seat) % 8) + 8) % 8]!;
  return { x: s[0], z: s[1] };
}

export interface WorldSpot {
  x: number;
  y: number;
  z: number;
}

/** World position of a player token's root (origin at the bottom of the token, on the board). */
export function tokenSpot(space: number, seat: number, inJail: boolean): WorldSpot {
  const o = seatOffset(seat);
  if (inJail) {
    // Inside the jail cell (index 10), toward the inner corner (towards board centre).
    const jail = spaceCenter(JAIL_SPACE);
    return { x: jail.x + 0.1 + o.x * 0.65, y: BOARD_TOP_Y, z: jail.z - 0.1 + o.z * 0.65 };
  }
  const c = spaceCenter(space);
  return { x: c.x + o.x, y: BOARD_TOP_Y, z: c.z + o.z };
}

/* ---------------------------------------- Buildings ---------------------------------------- */

export type BuildingKind = 'house' | 'hotel';

export interface SlotTransform {
  x: number;
  y: number;
  z: number;
  rotY: number;
}

export const HOUSE_SLOT_TANGENT = [-0.3, -0.1, 0.1, 0.3] as const;
/** Distance of the building band from the tile centre, in cells (inner side of the tile). */
export const BUILDING_BAND_OFFSET = 0.35;

/**
 * Slot of a building on a street tile: the inner coloured band, oriented along the side.
 * Returns null for corner spaces (no buildings can ever be built there).
 */
export function buildingSlot(spaceIndex: number, kind: BuildingKind, slotIndex: number): SlotTransform | null {
  const side = spaceSide(spaceIndex);
  if (side === 'corner') return null;
  const c = spaceCenter(spaceIndex);
  const inward = sideInward(side);
  const innerDist = CELL * BUILDING_BAND_OFFSET;
  const tangent = kind === 'hotel' ? 0 : CELL * (HOUSE_SLOT_TANGENT[Math.max(0, Math.min(3, slotIndex))] ?? 0);
  const tx = Math.cos(inward.rotY);
  const tz = -Math.sin(inward.rotY);
  return {
    x: c.x + inward.x * innerDist + tx * tangent,
    y: BOARD_TOP_Y + 0.002,
    z: c.z + inward.z * innerDist + tz * tangent,
    rotY: inward.rotY,
  };
}

/* ------------------------------ Props on the table and board ------------------------------ */

export const CHANCE_DECK_POS: WorldSpot = { x: 4.4, y: BOARD_TOP_Y, z: 3.55 };
export const COMMUNITY_DECK_POS: WorldSpot = { x: -4.4, y: BOARD_TOP_Y, z: 3.55 };

export const DECK_YAW: Record<'chance' | 'community', number> = {
  chance: -0.1,
  community: 0.1,
};

export function deckSpot(deck: 'chance' | 'community'): WorldSpot {
  return deck === 'chance' ? CHANCE_DECK_POS : COMMUNITY_DECK_POS;
}

/** Dice rest spots in the middle of the board (between the decks), visible on every viewport. */
export const DICE_SPOTS: readonly [WorldSpot, WorldSpot] = [
  { x: -0.68, y: BOARD_TOP_Y + 0.36, z: 2.55 },
  { x: 0.68, y: BOARD_TOP_Y + 0.36, z: 2.4 },
];

/** Dice spots when rolling from jail (same area, slightly towards the jail corner). */
export const JAIL_DICE_SPOTS: readonly [WorldSpot, WorldSpot] = [
  { x: -1.75, y: BOARD_TOP_Y + 0.36, z: 2.55 },
  { x: -0.45, y: BOARD_TOP_Y + 0.36, z: 2.4 },
];

export const BANK_POS: WorldSpot = { x: -9.3, y: TABLE_TOP_Y, z: 6.0 };
export const BANK_TOP_Y = 0.14;
export const POT_POS: WorldSpot = { x: 9.3, y: TABLE_TOP_Y, z: 6.0 };

/* ------------------------------------------- Dice ------------------------------------------ */

/** Face values in BoxGeometry material order: +X, -X, +Y, -Y, +Z, -Z (opposites sum to 7). */
export const DIE_FACES = [1, 6, 2, 5, 3, 4] as const;

export const FACE_NORMALS: Record<number, readonly [number, number, number]> = {
  1: [1, 0, 0],
  6: [-1, 0, 0],
  2: [0, 1, 0],
  5: [0, -1, 0],
  3: [0, 0, 1],
  4: [0, 0, -1],
};

/* ------------------------------------------ Camera ----------------------------------------- */

export interface CameraPose {
  target: readonly [number, number, number];
  /** Azimuth around Y, 0 = camera south (+Z), positive = toward east (+X). */
  az: number;
  /** Elevation above the horizontal plane, radians. */
  el: number;
  /** Distance from target. For `fitted` poses it is already final; otherwise cameraFit/maxDist apply. */
  dist: number;
  /** Optional cap applied after aspect-ratio fitting (useful for close-ups on portrait screens). */
  maxDist?: number;
  /**
   * True for HUD-aware overview poses computed by `overviewPoseFor(viewport)`: target and distance are
   * already fitted to the usable area, so CameraRig must use them as-is (no cameraFit multiplication).
   */
  fitted?: boolean;
}

/** Vertical field of view of the scene camera (degrees). Shared by projection helpers and tests. */
export const CAMERA_FOV = 40;

export interface ViewportSize {
  width: number;
  height: number;
}

export interface SafeInsets {
  /** Pixels covered by the top HUD (room bar + player chips + gradient). */
  top: number;
  /** Pixels covered by the bottom action dock (gradient + dock card). */
  bottom: number;
  /** Pixels kept free at the left and right edges (on landscape phones: the two HUD columns). */
  left: number;
  right: number;
}

/**
 * HUD safe-area insets measured on the game HUD (ui/luxe-hud/hud-luxe.css):
 *  - desktop >=1100px: top bar ends at ~54px (rail laterale a sinistra fuori dal tabellone); sopra il
 *    tabellone resta una fascia libera da cui si vede il giardino. Dock compatta su una riga in basso.
 *  - tablet <1100px: barra + striscia giocatori in alto, dock in basso;
 *  - telefono in verticale (ui/luxe-hud/hud-mobile.css): in alto stanza, turno e giocatori su una o due
 *    righe, in basso dock e barra di navigazione;
 *  - telefono in orizzontale: HUD in due colonne laterali, il tabellone usa tutta l'altezza.
 */
export function overviewSafeInsets(width: number, height: number): SafeInsets {
  if (isPhoneLandscape({ width, height })) {
    // Stesse misure di --col-l e --col-r nel CSS.
    return {
      top: 8,
      bottom: 8,
      left: Math.max(120, Math.min(172, width * 0.2)) + 6,
      right: Math.max(196, Math.min(240, width * 0.28)) + 6,
    };
  }
  const narrow = width <= 700;
  let top = narrow ? 148 : 138;
  let bottom = narrow ? 172 : 104;
  const side = narrow ? 10 : 20;
  // Degenerate / very short viewports (e.g. landscape phones): keep a reasonable usable band.
  const minBand = Math.min(120, Math.max(40, height * 0.3));
  if (Number.isFinite(height) && height > 0 && height - top - bottom < minBand) {
    const k = Math.max(0.3, (height - minBand) / (top + bottom));
    top *= k;
    bottom *= k;
  }
  return { top, bottom, left: side, right: side };
}

/** Default overview: frontal (names on the near side read straight), tilted enough to show the garden. */
export const OVERVIEW_AZ = 0;
export const OVERVIEW_EL = 0.92;
/** Schermi verticali: il tabellone è limitato dalla larghezza, dall'alto le caselle restano più leggibili. */
export const OVERVIEW_EL_PORTRAIT = 1.2;

/** Schermo più alto che largo (telefoni, tablet in verticale): stesse regole per inquadratura e gesti. */
export function isPortrait(viewport: ViewportSize): boolean {
  return viewport.width > 0 && viewport.height > 0 && viewport.width / viewport.height < 0.9;
}

/** Telefono in orizzontale: troppo basso per tenere barra e dock sopra e sotto il tabellone. */
export function isPhoneLandscape(viewport: ViewportSize): boolean {
  const { width, height } = viewport;
  return width > 0 && width < 1100 && height > 0 && height <= 540 && width / height >= 4 / 3;
}

/** Il tabellone intero è piccolo: visto più dall'alto e con avvicinamenti più decisi. */
export function isSmallBoard(viewport: ViewportSize): boolean {
  return isPortrait(viewport) || isPhoneLandscape(viewport);
}

export function overviewElFor(viewport: ViewportSize): number {
  return isSmallBoard(viewport) ? OVERVIEW_EL_PORTRAIT : OVERVIEW_EL;
}

export interface CameraLimits {
  minDist: number;
  maxDist: number;
}

/** Quanto ci si può avvicinare e allontanare, rispetto alla panoramica dello stesso schermo. */
export function cameraLimitsFor(overviewDist: number): CameraLimits {
  return { minDist: Math.min(5, overviewDist * 0.5), maxDist: overviewDist * 1.35 };
}

/**
 * Di quanto il punto guardato può allontanarsi dal centro: niente a tabellone intero, fino al bordo
 * quando si è vicini. Così trascinando non si perde mai il tavolo.
 */
export function panRangeFor(dist: number, overviewDist: number): number {
  const near = Math.max(0, Math.min(1, 1.2 - dist / Math.max(1, overviewDist)));
  return 1 + (HALF_BOARD - 1) * Math.min(1, near / 0.6);
}

/** Board footprint (slightly larger than the slab to include the brass corner caps) with raised border height. */
const OVERVIEW_FIT_POINTS: ReadonlyArray<readonly [number, number, number]> = (() => {
  const e = SLAB_HALF + 0.06;
  const pts: Array<readonly [number, number, number]> = [];
  for (const sx of [-1, 1]) {
    for (const sz of [-1, 1]) {
      for (const y of [SLAB_TOP_Y - 0.02, SLAB_TOP_Y + BORDER_H + 0.03]) {
        pts.push([sx * e, y, sz * e]);
      }
    }
  }
  return pts;
})();

export interface NdcPoint {
  x: number;
  y: number;
  depth: number;
}

/** Project a world point to normalised device coordinates (-1..1) for a pose and viewport aspect. */
export function projectNdc(pose: CameraPose, aspect: number, point: readonly [number, number, number]): NdcPoint {
  const cosEl = Math.cos(pose.el);
  const dirX = Math.sin(pose.az) * cosEl;
  const dirY = Math.sin(pose.el);
  const dirZ = Math.cos(pose.az) * cosEl;
  const camX = pose.target[0] + dirX * pose.dist;
  const camY = pose.target[1] + dirY * pose.dist;
  const camZ = pose.target[2] + dirZ * pose.dist;
  // Forward = -dir; right = (cos az, 0, -sin az); up = right x forward.
  const fwdX = -dirX;
  const fwdY = -dirY;
  const fwdZ = -dirZ;
  const rightX = Math.cos(pose.az);
  const rightZ = -Math.sin(pose.az);
  const upX = -Math.sin(pose.az) * Math.sin(pose.el);
  const upY = Math.cos(pose.el);
  const upZ = -Math.cos(pose.az) * Math.sin(pose.el);
  const vx = point[0] - camX;
  const vy = point[1] - camY;
  const vz = point[2] - camZ;
  const x = vx * rightX + vz * rightZ;
  const y = vx * upX + vy * upY + vz * upZ;
  const depth = vx * fwdX + vy * fwdY + vz * fwdZ;
  const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);
  const safeDepth = Math.max(0.05, depth);
  const safeAspect = Number.isFinite(aspect) && aspect > 0 ? aspect : 1;
  return { x: x / (safeDepth * tanHalf * safeAspect), y: y / (safeDepth * tanHalf), depth };
}

export interface OverviewOptions {
  az?: number;
  el?: number;
}

/**
 * HUD-aware overview pose: finds target and distance so that the whole raised board (all 4 corners,
 * including the VIA corner and its tokens) projects inside the usable area between the top HUD and
 * the bottom action dock, centered in that area, for any viewport/aspect.
 * Pure and deterministic: fixed iterations of a distance-scale + view-plane recentering fit.
 */
export function overviewPoseFor(viewport: ViewportSize, opts: OverviewOptions = {}): CameraPose {
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 1440;
  const height = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 900;
  const aspect = width / height;
  const insets = overviewSafeInsets(width, height);
  const az = opts.az ?? OVERVIEW_AZ;
  const el = opts.el ?? overviewElFor(viewport);

  const safeLeft = -1 + (2 * insets.left) / width;
  const safeRight = 1 - (2 * insets.right) / width;
  const safeTop = 1 - (2 * insets.top) / height;
  const safeBottom = -1 + (2 * insets.bottom) / height;
  const cx = (safeLeft + safeRight) / 2;
  const cy = (safeTop + safeBottom) / 2;
  const cw = safeRight - safeLeft;
  const ch = safeTop - safeBottom;

  const pose: CameraPose = { target: [0, 0.25, 0.4], az, el, dist: 30, fitted: true };
  const rightX = Math.cos(az);
  const rightZ = -Math.sin(az);
  const upX = -Math.sin(az) * Math.sin(el);
  const upY = Math.cos(el);
  const upZ = -Math.cos(az) * Math.sin(el);
  const tanHalf = Math.tan((CAMERA_FOV * Math.PI) / 360);

  for (let iter = 0; iter < 28; iter++) {
    let minX = Infinity;
    let maxX = -Infinity;
    let minY = Infinity;
    let maxY = -Infinity;
    for (const p of OVERVIEW_FIT_POINTS) {
      const q = projectNdc(pose, aspect, p);
      if (q.x < minX) minX = q.x;
      if (q.x > maxX) maxX = q.x;
      if (q.y < minY) minY = q.y;
      if (q.y > maxY) maxY = q.y;
    }
    const bw = maxX - minX;
    const bh = maxY - minY;
    if (!(bw > 1e-6) || !(bh > 1e-6)) break;
    const scale = Math.max(bw / cw, bh / ch);
    const ex = (minX + maxX) / 2 - cx;
    const ey = (minY + maxY) / 2 - cy;
    if (Math.abs(scale - 1) < 1e-5 && Math.abs(ex) < 1e-5 && Math.abs(ey) < 1e-5) break;
    pose.dist *= Math.pow(scale, 0.85);
    // Shift the look-at target in the view plane so the projected bbox centers in the safe rect.
    const wx = pose.dist * tanHalf * aspect;
    const wy = pose.dist * tanHalf;
    const sx = ex * wx * 0.85;
    const sy = ey * wy * 0.85;
    pose.target = [
      pose.target[0] + rightX * sx + upX * sy,
      pose.target[1] + upY * sy,
      pose.target[2] + rightZ * sx + upZ * sy,
    ];
  }
  return { ...pose, dist: Math.round(pose.dist * 100) / 100 };
}

/* --------------------------- Dynamic emphasis (camera mode) --------------------------- */

/** Max azimuth / elevation deviation (radians) of the 'dynamic' camera emphasis. Never a close-up. */
export const DYNAMIC_AZ_RANGE = 0.1;
export const DYNAMIC_EL_RANGE = 0.03;
/** Default duration (ms) of a dynamic emphasis transition. */
export const DYNAMIC_EMPHASIS_MS = 600;

export interface FocusPoint2 {
  x: number;
  z: number;
}

/**
 * Small az/el offset for a focus target, relative to the standard overview angles.
 * The result is always inside ±DYNAMIC_AZ_RANGE / ±DYNAMIC_EL_RANGE.
 */
export function dynamicEmphasisAngles(point?: FocusPoint2 | null, baseEl = OVERVIEW_EL): { az: number; el: number } {
  if (!point) return { az: OVERVIEW_AZ, el: baseEl };
  // Approximate fitted overview look-at centre (see overviewPoseFor initial target).
  const nx = Math.max(-1, Math.min(1, (point.x - 0) / HALF_BOARD));
  const nz = Math.max(-1, Math.min(1, (point.z - 0.4) / HALF_BOARD));
  return {
    az: OVERVIEW_AZ + nx * DYNAMIC_AZ_RANGE,
    // Northern targets (nz < 0) lift the camera slightly; southern targets lower it slightly.
    el: baseEl - nz * DYNAMIC_EL_RANGE,
  };
}

/** Quanto la camera 'dynamic' si avvicina (frazione della distanza panoramica) e si sposta verso l'azione. */
export const DYNAMIC_ZOOM = 0.7;
export const DYNAMIC_PULL = 0.5;
/** In verticale il tabellone intero è piccolo: ci si avvicina di più e si segue di più l'azione. */
export const DYNAMIC_ZOOM_PORTRAIT = 0.54;
export const DYNAMIC_PULL_PORTRAIT = 0.64;

/**
 * Posa della camera 'dynamic': senza bersaglio coincide con la panoramica adattata all'HUD; con un
 * bersaglio si avvicina e si sposta a metà strada verso l'azione, che resta sempre nell'area sicura.
 */
export function dynamicPoseFor(viewport: ViewportSize, point?: FocusPoint2 | null): CameraPose {
  const { az, el } = dynamicEmphasisAngles(point, overviewElFor(viewport));
  const portrait = isSmallBoard(viewport);
  const pull = portrait ? DYNAMIC_PULL_PORTRAIT : DYNAMIC_PULL;
  const pose = overviewPoseFor(viewport, { az, el });
  if (!point) return pose;
  const x = Math.max(-HALF_BOARD, Math.min(HALF_BOARD, point.x));
  const z = Math.max(-HALF_BOARD, Math.min(HALF_BOARD, point.z));
  return {
    ...pose,
    dist: pose.dist * (portrait ? DYNAMIC_ZOOM_PORTRAIT : DYNAMIC_ZOOM),
    target: [
      pose.target[0] + (x - pose.target[0]) * pull,
      pose.target[1],
      pose.target[2] + (z - pose.target[2]) * pull,
    ],
  };
}

/* ------------------------------ Dadi in mano, vicino allo schermo ------------------------------ */

export interface HandSlot {
  /** Distanza dalla camera. */
  dist: number;
  /** Centro fra i due dadi e semidistanza, in unità del mondo sul piano a quella distanza. */
  y: number;
  gap: number;
}

/** Dove si tengono i dadi prima del lancio: grandi, al centro, appena sopra i comandi. */
export function diceHandSlot(viewport: ViewportSize): HandSlot {
  const aspect = viewport.width / Math.max(1, viewport.height);
  const dist = Math.max(5.2, Math.min(10, 4.3 / Math.max(0.3, aspect)));
  const half = dist * Math.tan((CAMERA_FOV * Math.PI) / 360);
  return { dist, y: -0.3 * half, gap: 0.6 };
}

/* ------------------------------ Reading slot (card / deed) ------------------------------ */

/** Card and deed textures are 2:3 portrait (cards hi-res 1024×1536+, deeds 600×900). */
export const READING_CARD_ASPECT = 2 / 3;
/** Base plane height of the reading card/deed mesh, in world units (width = 1.2). */
export const READING_CARD_HEIGHT = 1.8;
/** Distance (world units) in front of the camera where the reading slot floats. */
export const READING_CARD_DISTANCE = 3;
/** Target card height as a fraction of viewport height on desktop (clamped to the HUD safe band). */
export const READING_DESKTOP_HEIGHT_FRAC = 0.67;
/** Target card width as a fraction of viewport width on mobile (narrow viewports). */
export const READING_MOBILE_WIDTH_FRAC = 0.8;

export interface ReadingSlot {
  /** Card size in CSS pixels. */
  widthPx: number;
  heightPx: number;
  /** Card centre in CSS pixels (origin top-left). */
  centerXPx: number;
  centerYPx: number;
  /** Card centre in normalised device coordinates (-1..1, y up). */
  ndcX: number;
  ndcY: number;
  /** Card size as a fraction of the viewport. */
  widthFrac: number;
  heightFrac: number;
  /** Distance in front of the camera at which the slot is placed. */
  distance: number;
}

/**
 * Reading slot for event cards and deeds: centred horizontally, above the bottom command dock and
 * strictly below the top HUD (player chips), inside the viewport safe band.
 *  - desktop: ~65–70% of the viewport height (67% target, clamped to the safe band);
 *  - mobile (width ≤ 700): ~80% of the viewport width, clamped to the safe band and shifted above
 *    the dock because the band centre already sits above it.
 * The card keeps its 2:3 aspect ratio. Pure and deterministic (unit tested).
 */
export function readingSlotFor(viewport: ViewportSize, cardAspect: number = READING_CARD_ASPECT): ReadingSlot {
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 1440;
  const height = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 900;
  const aspect = Number.isFinite(cardAspect) && cardAspect > 0 ? cardAspect : READING_CARD_ASPECT;
  const narrow = width <= 700;

  // Top HUD content ends at ~52/116px desktop and ~124px mobile (bar + player chips + turn banner).
  const landscape = isPhoneLandscape({ width, height });
  const topLimit = landscape ? 10 : narrow ? 148 : 120;
  // Bottom command dock card starts at height - 175 (narrow) / height - 205 (desktop).
  const dockCardTop = height - (landscape ? 5 : narrow ? 175 : 205);
  const bottomLimit = Math.max(topLimit + 80, dockCardTop - (narrow ? 4 : 5));
  const availH = bottomLimit - topLimit;
  const side = narrow ? 12 : 24;
  const availW = Math.max(40, width - 2 * side);

  let widthPx: number;
  let heightPx: number;
  if (narrow) {
    widthPx = Math.min(READING_MOBILE_WIDTH_FRAC * width, availW);
    heightPx = widthPx / aspect;
    if (heightPx > availH) {
      heightPx = availH;
      widthPx = heightPx * aspect;
    }
  } else {
    heightPx = landscape ? availH : Math.min(READING_DESKTOP_HEIGHT_FRAC * height, availH);
    widthPx = heightPx * aspect;
    if (widthPx > availW) {
      widthPx = availW;
      heightPx = widthPx / aspect;
    }
  }

  const insets = overviewSafeInsets(width, height);
  const centerXPx = (insets.left + width - insets.right) / 2;
  const centerYPx = (topLimit + bottomLimit) / 2;
  return {
    widthPx,
    heightPx,
    centerXPx,
    centerYPx,
    ndcX: (centerXPx / width) * 2 - 1,
    ndcY: 1 - (centerYPx / height) * 2,
    widthFrac: widthPx / width,
    heightFrac: heightPx / height,
    distance: READING_CARD_DISTANCE,
  };
}

/**
 * Dove si sposta il contratto appena comprato: piccolo, sul lato destro, così il centro del
 * tabellone resta visibile. Telefono in orizzontale: nella colonna destra, fra pillola e dock.
 */
export function boughtSlotFor(viewport: ViewportSize): ReadingSlot {
  const base = readingSlotFor(viewport);
  const width = Number.isFinite(viewport.width) && viewport.width > 0 ? viewport.width : 1440;
  const height = Number.isFinite(viewport.height) && viewport.height > 0 ? viewport.height : 900;
  let heightPx: number;
  let centerXPx: number;
  let centerYPx: number;
  if (isPhoneLandscape({ width, height })) {
    heightPx = Math.min(150, height * 0.4);
    centerXPx = width - overviewSafeInsets(width, height).right / 2;
    centerYPx = 152 + heightPx / 2;
  } else if (width <= 700) {
    heightPx = Math.min(138, height * 0.17);
    centerXPx = width - 20 - (heightPx * READING_CARD_ASPECT) / 2;
    centerYPx = height - 172 - heightPx / 2;
  } else {
    heightPx = Math.max(180, Math.min(320, height * 0.34));
    centerXPx = width - 40 - (heightPx * READING_CARD_ASPECT) / 2;
    centerYPx = height * 0.5;
  }
  const widthPx = heightPx * READING_CARD_ASPECT;
  return {
    widthPx,
    heightPx,
    centerXPx,
    centerYPx,
    ndcX: (centerXPx / width) * 2 - 1,
    ndcY: 1 - (centerYPx / height) * 2,
    widthFrac: widthPx / width,
    heightFrac: heightPx / height,
    distance: base.distance,
  };
}

/** Default panoramic view for a 1440×900 desktop viewport (HUD-aware fit, ~69° elevation, frontal). */
export const CAMERA_DEFAULT: CameraPose = overviewPoseFor({ width: 1440, height: 900 });
export const CAMERA_CENTER: CameraPose = { target: [0, 0.4, 0], az: 0, el: 0.98, dist: 15.5, maxDist: 17 };
/** Celebratory wide view for a 1440×900 desktop viewport (slightly lower and more oblique than the overview). */
export const CAMERA_CELEBRATE: CameraPose = overviewPoseFor({ width: 1440, height: 900 }, { az: 0.2, el: 0.78 });

/** Multiplier applied to camera distances on narrow (portrait) viewports (focus poses only). */
export function cameraFit(aspect: number): number {
  if (!Number.isFinite(aspect) || aspect <= 0) return 1;
  return Math.min(2.05, Math.max(1, 1.5 / aspect));
}

export function cameraPoseForSpace(spaceIndex: number): CameraPose {
  const c = spaceCenter(spaceIndex);
  return { target: [c.x, BOARD_TOP_Y + 0.08, c.z], az: 0, el: 0.9, dist: 7.2, maxDist: 10.5 };
}

export function cameraPoseForPlayer(x: number, y: number, z: number): CameraPose {
  return { target: [x, y + 0.32, z], az: 0, el: 0.86, dist: 4.8, maxDist: 8 };
}

export function cameraPoseForDice(x: number, y: number, z: number): CameraPose {
  return { target: [x, y + 0.05, z], az: 0, el: 0.9, dist: 5.2, maxDist: 8.5 };
}

export function cameraPoseForDeck(deck: 'chance' | 'community'): CameraPose {
  const spot = deckSpot(deck);
  return {
    target: [spot.x, BOARD_TOP_Y + 0.2, spot.z],
    az: deck === 'chance' ? 0.12 : -0.12,
    el: 0.9,
    dist: 6.6,
    maxDist: 9.5,
  };
}

/** Effective camera distance for a pose at a given aspect ratio (fitted poses are used as-is). */
export function cameraDistanceForPose(pose: CameraPose, aspect: number): number {
  if (pose.fitted) return pose.dist;
  const fitted = pose.dist * cameraFit(aspect);
  return pose.maxDist !== undefined ? Math.min(fitted, pose.maxDist) : fitted;
}

/** Camera world position for a pose at a given aspect ratio. Pure helper (also used for tests). */
export function cameraPositionForPose(pose: CameraPose, aspect: number): [number, number, number] {
  const dist = cameraDistanceForPose(pose, aspect);
  const cosEl = Math.cos(pose.el);
  return [
    pose.target[0] + Math.sin(pose.az) * cosEl * dist,
    pose.target[1] + Math.sin(pose.el) * dist,
    pose.target[2] + Math.cos(pose.az) * cosEl * dist,
  ];
}
