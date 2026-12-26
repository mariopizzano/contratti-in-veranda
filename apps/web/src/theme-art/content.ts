/**
 * A6 — modelli di contenuto puri (contratti, carte evento, banconote).
 * Nessuna dipendenza da canvas: testabili in Node e riusabili da A7/HUD.
 */

import type {
  BanknoteDef,
  CardEffect,
  DeckId,
  GameCard,
  Theme,
  ThemeSpace,
} from '@monopoly/protocol';
import { formatAmount } from './layout';
import { darken, ensureReadable, lighten, mixColor, pickContrastText, relativeLuminance } from './color';
import { getDeckStyle, getGroupStyle, getThemeStyle, themeLabel } from './theme-style';

/* -------------------------------------------------------------------------- */
/*                              Spazi del tema                                */
/* -------------------------------------------------------------------------- */

/** Mappa di 40 caselle (indice → space) robusta anche con `theme.spaces` vuoto/parziale. */
export function getSpaceMap(theme: Theme): Array<ThemeSpace | undefined> {
  const map: Array<ThemeSpace | undefined> = new Array(40).fill(undefined);
  const list = Array.isArray(theme.spaces) ? theme.spaces : [];
  list.forEach((space, position) => {
    if (!space) return;
    const idx =
      Number.isInteger(space.index) && space.index >= 0 && space.index < 40 ? space.index : position;
    if (idx >= 0 && idx < 40 && !map[idx]) map[idx] = space;
  });
  return map;
}

/** Descrittore leggero di una casella, usato dal tabellone e dai contratti. */
export interface SpaceInfo {
  index: number;
  space?: ThemeSpace;
  name: string;
  shortName: string;
}

/* -------------------------------------------------------------------------- */
/*                            Contratto di proprietà                           */
/* -------------------------------------------------------------------------- */

export type ContractKind = 'street' | 'station' | 'utility' | 'unknown';
export type ContractIcon = 'none' | 'train' | 'bulb';

export interface ContractRow {
  label: string;
  /** Importo già formattato (es. "€ 200") oppure moltiplicatore ("×4"); assente = riga testuale. */
  value?: string;
  strong?: boolean;
  accent?: boolean;
  dividerBefore?: boolean;
}

export interface ContractModel {
  kind: ContractKind;
  kicker: string;
  title: string;
  color: string;
  textColor: string;
  icon: ContractIcon;
  rows: ContractRow[];
  footer: string;
  /** Testo piccolo sotto il prezzo d'acquisto (note), opzionale. */
  note?: string;
}

export function buildContractModel(theme: Theme, space: ThemeSpace | undefined): ContractModel {
  const currency = theme.labels?.currency || '€';
  const money = (v: number): string => `${currency} ${formatAmount(v)}`;
  const fallbackName =
    space?.type === 'station'
      ? themeLabel(theme, 'station', 'Stazione')
      : space?.type === 'utility'
        ? themeLabel(theme, 'utility', 'Società')
        : 'Proprietà';
  const title = (space?.name || fallbackName).toUpperCase();
  const footer = `FAN EDITION${theme.name ? ` · ${theme.name.toUpperCase()}` : ''}`;
  const style = getThemeStyle(theme);
  const deed = space?.deed;

  if (deed && deed.kind === 'street') {
    const group = getGroupStyle(theme, space?.group);
    const color = group?.color || style.accent;
    const textColor = group?.textColor || pickContrastText(color);
    const rows: ContractRow[] = [
      { label: 'Affitto', value: money(deed.rent[0]) },
      { label: 'Con 1 casa', value: money(deed.rent[1]) },
      { label: 'Con 2 case', value: money(deed.rent[2]) },
      { label: 'Con 3 case', value: money(deed.rent[3]) },
      { label: 'Con 4 case', value: money(deed.rent[4]) },
      { label: 'Con ALBERGO', value: money(deed.rent[5]), strong: true, accent: true },
      { label: "Prezzo d'acquisto", value: money(deed.price), strong: true, dividerBefore: true },
      { label: 'Costo di ogni casa', value: money(deed.houseCost) },
      { label: 'Valore ipoteca', value: money(deed.mortgage) },
    ];
    return {
      kind: 'street',
      kicker: 'TITOLO DI PROPRIETÀ',
      title,
      color,
      textColor,
      icon: 'none',
      rows,
      footer,
    };
  }

  if (deed && deed.kind === 'station') {
    const color = style.station;
    const rows: ContractRow[] = [
      { label: 'Affitto con 1 stazione', value: money(deed.rent[0]) },
      { label: 'Affitto con 2 stazioni', value: money(deed.rent[1]) },
      { label: 'Affitto con 3 stazioni', value: money(deed.rent[2]) },
      { label: 'Affitto con 4 stazioni', value: money(deed.rent[3]), strong: true },
      { label: "Prezzo d'acquisto", value: money(deed.price), strong: true, dividerBefore: true },
      { label: 'Valore ipoteca', value: money(deed.mortgage) },
    ];
    return {
      kind: 'station',
      kicker: 'TITOLO DI STAZIONE',
      title,
      color,
      textColor: pickContrastText(color),
      icon: 'train',
      rows,
      footer,
    };
  }

  if (deed && deed.kind === 'utility') {
    const color = style.utility;
    const rows: ContractRow[] = [
      {
        label: `Se possiedi 1 società: ${deed.multipliers[0]} volte il totale dei dadi`,
        value: `×${deed.multipliers[0]}`,
        strong: true,
      },
      {
        label: `Se possiedi 2 società: ${deed.multipliers[1]} volte il totale dei dadi`,
        value: `×${deed.multipliers[1]}`,
        strong: true,
      },
      { label: "Prezzo d'acquisto", value: money(deed.price), strong: true, dividerBefore: true },
      { label: 'Valore ipoteca', value: money(deed.mortgage) },
    ];
    return {
      kind: 'utility',
      kicker: 'TITOLO DI SOCIETÀ',
      title,
      color,
      textColor: pickContrastText(color),
      icon: 'bulb',
      rows,
      footer,
    };
  }

  const fallbackColor = style.ink;
  return {
    kind: 'unknown',
    kicker: 'TITOLO DI PROPRIETÀ',
    title,
    color: fallbackColor,
    textColor: pickContrastText(fallbackColor),
    icon: 'none',
    rows: [
      { label: 'Affitto', value: '—' },
      { label: "Prezzo d'acquisto", value: '—', dividerBefore: true },
      { label: 'Valore ipoteca', value: '—' },
    ],
    footer,
  };
}

/* -------------------------------------------------------------------------- */
/*                                Carte evento                                */
/* -------------------------------------------------------------------------- */

export interface EventCardModel {
  deck: DeckId;
  label: string;
  text: string;
  color: string;
  dark: string;
  light: string;
  ink: string;
  icon: 'question' | 'chest';
  footer: string;
}

export function eventCardFooter(theme: Theme): string {
  return `FAN EDITION${theme.name ? ` · ${theme.name}` : ''}`;
}

export function buildEventCardModel(theme: Theme, card: GameCard): EventCardModel {
  const deck: DeckId = card?.deck === 'community' ? 'community' : 'chance';
  const ds = getDeckStyle(theme, deck);
  const rawText = typeof card?.text === 'string' ? card.text.trim() : '';
  return {
    deck,
    label: ds.label.toUpperCase(),
    text: rawText || 'Segui le istruzioni della carta.',
    color: ds.color,
    dark: ds.dark,
    light: ds.light,
    ink: ds.ink,
    icon: ds.icon,
    footer: eventCardFooter(theme),
  };
}

/** Icona semantica per il glifo di effetto in fondo alle carte evento. */
export type EffectGlyph =
  | 'forward'
  | 'nearest'
  | 'back'
  | 'jail'
  | 'key'
  | 'collect'
  | 'pay'
  | 'people-in'
  | 'people-out'
  | 'repair';

export function effectGlyph(effect: CardEffect | undefined): EffectGlyph {
  switch (effect?.type) {
    case 'advance':
      return 'forward';
    case 'advanceNearest':
      return 'nearest';
    case 'goBack':
      return 'back';
    case 'goToJail':
      return 'jail';
    case 'jailFree':
      return 'key';
    case 'collect':
      return 'collect';
    case 'pay':
      return 'pay';
    case 'collectEach':
      return 'people-in';
    case 'payEach':
      return 'people-out';
    case 'repairs':
      return 'repair';
    default:
      return 'forward';
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Banconote                                  */
/* -------------------------------------------------------------------------- */

export const BANKNOTE_W = 640;
export const BANKNOTE_H = 300;
/** Unità logiche delle carte (contratti, dorsi e coordinate di disegno delle carte evento). */
export const CARD_W = 600;
export const CARD_H = 900;

/**
 * Le carte evento (Probabilità/Imprevisti) sono mostrate grandi nello slot di lettura 3D:
 * la texture è disegnata a 2× (1200×1800, stessa proporzione 2:3) con `ctx.scale`.
 * Contratti (`deedCard`) e dorsi restano 600×900.
 */
export const EVENT_CARD_SCALE = 2;
export const EVENT_CARD_W = CARD_W * EVENT_CARD_SCALE;
export const EVENT_CARD_H = CARD_H * EVENT_CARD_SCALE;

export interface EventCardBodyLayout {
  /** Centro orizzontale del blocco testo (unità 600×900). */
  centerX: number;
  /** Bordo superiore dell'area utile del testo (unità 600×900). */
  top: number;
  maxWidth: number;
  maxHeight: number;
  maxLines: number;
  maxSize: number;
  minSize: number;
  lineHeight: number;
}

/**
 * Area utile del corpo delle carte evento in unità 600×900.
 * Header/medaglione/footer sono compattati per lasciare al testo ~512×404 unità
 * con corpo fino a 42–44px e interlinea ampia; i testi lunghi (~154 caratteri) restano
 * interi e centrati in entrambi i temi.
 */
export function eventCardBodyLayout(variant: 'classic' | 'cc'): EventCardBodyLayout {
  const cc = variant === 'cc';
  return {
    centerX: 300,
    top: 222,
    maxWidth: 512,
    maxHeight: 404,
    maxLines: 10,
    maxSize: cc ? 44 : 42,
    minSize: 20,
    lineHeight: cc ? 1.38 : 1.36,
  };
}

export const BANKNOTE_DISCLAIMER = 'FAN EDITION — NON VALIDA COME MONETA';

export interface BanknoteModel {
  valueText: string;
  valueNumber: string;
  /** Inchiostro principale (derivato da accent), leggibile sulla tinta del taglio. */
  ink: string;
  /** Inchiostro secondario per filetti, onde e ghiglioscopie. */
  accent: string;
  /** Carta di base (avorio del tema). */
  base: string;
  /** Tinta pastello del taglio (denom.color miscelato con la carta). */
  tint: string;
  /** Tinta chiara per cartigli e medaglioni. */
  tintLight: string;
  /** Colore originale del taglio (lavaggi tenui). */
  wash: string;
  serial: string;
  disclaimer: string;
  issuer: string;
  mark: string;
}

export function banknoteSerial(theme: Theme, value: number): string {
  const tag = (theme.id || 'fan').toUpperCase().slice(0, 2);
  return `FE-${tag}-${String(Math.max(0, Math.round(value))).padStart(3, '0')}-A`;
}

export function buildBanknoteModel(theme: Theme, denom: BanknoteDef): BanknoteModel {
  const style = getThemeStyle(theme);
  const currency = theme.labels?.currency || '€';
  // Nei temi reali `color` è la tinta pastello del taglio e `accent` l'inchiostro scuro.
  // Se il chiamante passa invece un colore scuro + accento chiaro (semantica invertita,
  // es. banconote al volo di A7), invertiamo i ruoli per mantenere il contrasto.
  let wash = denom?.color || style.accent;
  let rawAccent = denom?.accent || darken(wash, 0.35);
  if (relativeLuminance(wash) < 0.42 && relativeLuminance(rawAccent) > relativeLuminance(wash) + 0.18) {
    const tmp = wash;
    wash = rawAccent;
    rawAccent = tmp;
  }
  const base = style.crema;
  const tint = mixColor(base, wash, 0.8);
  const tintLight = mixColor(lighten(base, 0.6), wash, 0.3);
  const ink = ensureReadable(rawAccent, tint, 4);
  const accent = ensureReadable(mixColor(wash, rawAccent, 0.55), tintLight, 2.2);
  return {
    valueNumber: formatAmount(denom?.value ?? 0),
    valueText: `${currency} ${formatAmount(denom?.value ?? 0)}`,
    ink,
    accent,
    base,
    tint,
    tintLight,
    wash,
    serial: banknoteSerial(theme, denom?.value ?? 0),
    disclaimer: BANKNOTE_DISCLAIMER,
    issuer: (theme.name || 'Monopoly').toUpperCase(),
    mark: theme.art?.cardBackMark || theme.name || 'M',
  };
}

/** Etichetta breve per il dorso mazzo. */
export function deckLabel(theme: Theme, deck: DeckId): string {
  return getDeckStyle(theme, deck).label.toUpperCase();
}
