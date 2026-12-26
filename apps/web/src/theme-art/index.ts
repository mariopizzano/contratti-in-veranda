/**
 * A6 — Arte 2D procedurale per Monopoly 3D.
 *
 * API pubblica (contratto: docs/contracts/architecture.md §4.1):
 *   createThemeArt(theme, opts?) → ThemeArtBundle
 *   getCachedThemeArt(theme, opts?) → ThemeArtBundle (cache per theme.id + size)
 *
 * Sicuro da importare in Node: nessun accesso a `document` al caricamento del modulo.
 * I canvas vengono creati solo dentro le funzioni di rendering (serve un browser).
 * Nessun asset esterno: tutte le texture sono disegnate con Canvas 2D.
 */

import type {
  BanknoteDef,
  DeckId,
  GameCard,
  Theme,
  ThemeId,
  ThemeSpace,
} from '@monopoly/protocol';
import { renderBanknote } from './banknotes';
import { renderBoard } from './board';
import {
  cardCacheKey,
  isGameCardLike,
  isSpaceLike,
  renderCardBack,
  renderCardFront,
  renderDeedCard,
} from './cards';
import { normalizeArtSize, type ArtSize } from './layout';
import { cloneCanvas } from './primitives';

export interface ThemeArtBundle {
  themeId: ThemeId;
  /** Tabella del tabellone alla dimensione richiesta (default 4096×4096). */
  boardTexture: HTMLCanvasElement;
  /** Versione mobile 2048×2048 (sempre presente). */
  boardTextureMobile: HTMLCanvasElement;
  /**
   * Fronte carta: carta evento (GameCard) in texture ad alta risoluzione 1200×1800
   * per lo slot di lettura 3D; contratto (ThemeSpace) 600×900. Cache per card.id.
   */
  cardFront(card: GameCard): HTMLCanvasElement;
  /** Dorso mazzo 600×900 (Probabilità / Imprevisti). Cache per mazzo. */
  cardBack(deck: DeckId): HTMLCanvasElement;
  /** Banconota 640×300 per il taglio richiesto. Cache per valore. */
  banknote(denomination: BanknoteDef): HTMLCanvasElement;
  /** Extra per A7: contratto di proprietà 600×900 di una casella (per showDeed). Cache per casella. */
  deedCard?(space: ThemeSpace | undefined): HTMLCanvasElement;
  /** Data URL PNG di boardTexture, calcolato in modo pigro al primo accesso. */
  boardTextureDataUrl?: string;
}

const MOBILE_SIZE: ArtSize = 2048;
const DEFAULT_SIZE: ArtSize = 4096;

/** Cache globale dei bundle completi, per `${theme.id}:${size}`. */
const bundleCache = new Map<string, ThemeArtBundle>();

function normalizeDeck(deck: DeckId): DeckId {
  return deck === 'community' ? 'community' : 'chance';
}

/**
 * Genera tutte le texture di un tema (tabellone + generatori memorizzati per carte/banconote).
 * Lancia un errore descrittivo se chiamata fuori da un browser (Node senza canvas).
 */
export function createThemeArt(theme: Theme, opts?: { size?: ArtSize }): ThemeArtBundle {
  const size = normalizeArtSize(opts ?? DEFAULT_SIZE);
  const boardTexture = renderBoard(theme, size);
  const boardTextureMobile = size === MOBILE_SIZE ? cloneCanvas(boardTexture) : renderBoard(theme, MOBILE_SIZE);

  const cardCache = new Map<string, HTMLCanvasElement>();
  const deedCache = new Map<string, HTMLCanvasElement>();
  const backCache = new Map<DeckId, HTMLCanvasElement>();
  const banknoteCache = new Map<string, HTMLCanvasElement>();

  const deedCard = (space: ThemeSpace | undefined): HTMLCanvasElement => {
    const key = space ? `${space.index}:${space.type}:${space.name}` : 'unknown';
    let hit = deedCache.get(key);
    if (!hit) {
      hit = renderDeedCard(theme, space);
      deedCache.set(key, hit);
    }
    return hit;
  };

  const cardFront = (card: GameCard): HTMLCanvasElement => {
    const raw: unknown = card;
    if (isSpaceLike(raw) && !isGameCardLike(raw)) return deedCard(raw);
    const key = cardCacheKey(raw);
    let hit = cardCache.get(key);
    if (!hit) {
      hit = renderCardFront(theme, raw as GameCard | ThemeSpace);
      cardCache.set(key, hit);
    }
    return hit;
  };

  const cardBack = (deck: DeckId): HTMLCanvasElement => {
    const d = normalizeDeck(deck);
    let hit = backCache.get(d);
    if (!hit) {
      hit = renderCardBack(theme, d);
      backCache.set(d, hit);
    }
    return hit;
  };

  const banknote = (denomination: BanknoteDef): HTMLCanvasElement => {
    const key = `v${denomination?.value ?? 0}`;
    let hit = banknoteCache.get(key);
    if (!hit) {
      hit = renderBanknote(theme, denomination);
      banknoteCache.set(key, hit);
    }
    return hit;
  };

  let dataUrlCache: string | undefined;
  const bundle: ThemeArtBundle = {
    themeId: theme.id,
    boardTexture,
    boardTextureMobile,
    cardFront,
    cardBack,
    banknote,
    deedCard,
  };

  // Data URL pigro: non pesa sulla generazione iniziale del tabellone 4096.
  Object.defineProperty(bundle, 'boardTextureDataUrl', {
    enumerable: true,
    configurable: true,
    get(): string {
      if (dataUrlCache === undefined) {
        dataUrlCache = boardTexture.toDataURL('image/png');
      }
      return dataUrlCache;
    },
  });

  return bundle;
}

/**
 * Restituisce il bundle cacheato per `theme.id` + dimensione.
 * Accetta sia `{ size }` sia direttamente `2048 | 4096` (compatibilità con entrambe le firme del contratto).
 */
export function getCachedThemeArt(
  theme: Theme,
  opts?: { size?: ArtSize } | ArtSize,
): ThemeArtBundle {
  const size = normalizeArtSize(opts);
  const themeId = theme?.id || 'classic';
  const key = `${themeId}:${size}`;
  let bundle = bundleCache.get(key);
  if (!bundle) {
    bundle = createThemeArt(theme, { size });
    bundleCache.set(key, bundle);
  }
  return bundle;
}

/** Svuota la cache globale dei bundle (utile in test o HMR). */
export function clearThemeArtCache(): void {
  bundleCache.clear();
}

/** true se l'ambiente corrente può creare canvas 2D (browser). */
export function isThemeArtSupported(): boolean {
  return typeof document !== 'undefined' && typeof document.createElement === 'function';
}

/* -------------------------------------------------------------------------- */
/*                          Riesportazioni utili (A7/test)                    */
/* -------------------------------------------------------------------------- */

export {
  BOARD_GRID,
  BOARD_SPACES,
  BOARD_CENTER_SPAN,
  spaceToCell,
  spaceSide,
  spaceRotation,
  spaceLayout,
  spaceRect,
  spaceCenter,
  boardMetrics,
  formatAmount,
  formatMoney,
  normalizeArtSize,
} from './layout';
export type {
  ArtSize,
  BoardSide,
  BoardMetrics,
  CellCoord,
  CornerId,
  Rect,
  SpaceLayout,
  ThemeArtOptions,
} from './layout';

export {
  getSpaceMap,
  getSpaceMap as spacesByIndex,
  buildContractModel,
  buildEventCardModel,
  effectGlyph,
  buildBanknoteModel,
  banknoteSerial,
  eventCardFooter,
  eventCardBodyLayout,
  deckLabel,
  CARD_W,
  CARD_H,
  EVENT_CARD_SCALE,
  EVENT_CARD_W,
  EVENT_CARD_H,
  BANKNOTE_W,
  BANKNOTE_H,
  BANKNOTE_DISCLAIMER,
} from './content';
export type {
  ContractKind,
  ContractIcon,
  ContractRow,
  ContractModel,
  EventCardBodyLayout,
  EventCardModel,
  EffectGlyph,
  BanknoteModel,
} from './content';

export { renderBoard, drawBoard } from './board';
export {
  renderCardFront,
  renderEventCard,
  drawEventCard,
  renderCardBack,
  renderDeedCard,
  isGameCardLike,
  isSpaceLike,
  cardCacheKey,
} from './cards';
export { renderBanknote, drawBanknote } from './banknotes';
export { getThemeStyle, getDeckStyle, getGroupStyle, FALLBACK_GROUPS } from './theme-style';
export type { ThemeStyle, GroupStyle, PanelStyle, DeckStyle } from './theme-style';
export { centerPanelLabels, centerPanelColors } from './center';
export { parseColor, mixColor, withAlpha, contrastRatio, pickContrastText, ensureReadable, relativeLuminance } from './color';
export { wrapText, fitSingleLine, fitWrappedText, truncateWithEllipsis } from './text';
export { mulberry32, hashString } from './random';
export { FONT_SANS, FONT_SERIF } from './theme-style';
