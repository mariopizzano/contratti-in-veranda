/**
 * A6 — stile derivato dal tema (colori, font, etichette) con fallback robusti
 * per dati tema parziali/vuoti. Modulo puro (nessun DOM).
 */

import type { ColorGroupId, DeckId, Theme } from '@monopoly/protocol';
import { darken, lighten, mixColor, pickContrastText } from './color';

export const FONT_SERIF = "Georgia, 'Times New Roman', Times, serif";
export const FONT_SANS = 'Arial, Helvetica, sans-serif';

export interface GroupStyle {
  id: ColorGroupId;
  name: string;
  color: string;
  textColor: string;
}

/** Colori di ripiego (gruppi classici) usati solo se theme.groups non è ancora popolato. */
export const FALLBACK_GROUPS: Record<ColorGroupId, GroupStyle> = {
  brown: { id: 'brown', name: 'Marroni', color: '#8b5a2b', textColor: '#ffffff' },
  lightblue: { id: 'lightblue', name: 'Azzurri', color: '#a9d6ea', textColor: '#16303d' },
  pink: { id: 'pink', name: 'Rosa', color: '#d63b8f', textColor: '#ffffff' },
  orange: { id: 'orange', name: 'Arancioni', color: '#f08a24', textColor: '#ffffff' },
  red: { id: 'red', name: 'Rossi', color: '#d7262e', textColor: '#ffffff' },
  yellow: { id: 'yellow', name: 'Gialli', color: '#f2cf3a', textColor: '#2b2308' },
  green: { id: 'green', name: 'Verdi', color: '#1f9d57', textColor: '#ffffff' },
  darkblue: { id: 'darkblue', name: 'Blu', color: '#1d5fa8', textColor: '#ffffff' },
};

export function getGroupStyle(theme: Theme, group?: ColorGroupId): GroupStyle | null {
  if (!group) return null;
  const fallback = FALLBACK_GROUPS[group];
  const data = theme.groups ? theme.groups[group] : undefined;
  if (data && typeof data.color === 'string' && data.color.trim()) {
    return {
      id: group,
      name: data.name || fallback?.name || group,
      color: data.color,
      textColor:
        typeof data.textColor === 'string' && data.textColor.trim()
          ? data.textColor
          : pickContrastText(data.color),
    };
  }
  return fallback ?? null;
}

export interface PanelStyle {
  label: string;
  color: string;
  dark: string;
  light: string;
  ink: string;
  icon: 'question' | 'chest';
}

export type DeckStyle = PanelStyle & { deck: DeckId };

export function getDeckStyle(theme: Theme, deck: DeckId): DeckStyle {
  const isCc = theme.id === 'cc';
  const label =
    deck === 'chance'
      ? theme.labels?.chance || 'Probabilità'
      : theme.labels?.communityChest || 'Imprevisti';

  if (isCc) {
    if (deck === 'chance') {
      return {
        deck,
        label,
        color: '#d81b7a',
        dark: '#961050',
        light: '#f45aa6',
        ink: '#fff7fb',
        icon: 'question',
      };
    }
    return {
      deck,
      label,
      color: '#f08a24',
      dark: '#b25c0b',
      light: '#ffb75e',
      ink: '#fffaf2',
      icon: 'chest',
    };
  }

  if (deck === 'chance') {
    return {
      deck,
      label,
      color: '#ef8a1f',
      dark: '#b9620b',
      light: '#ffb45a',
      ink: '#fffaf2',
      icon: 'question',
    };
  }
  return {
    deck,
    label,
    color: '#59a7dc',
    dark: '#2e76a9',
    light: '#8fcbf0',
    ink: '#ffffff',
    icon: 'chest',
  };
}

export interface ThemeStyle {
  id: Theme['id'];
  variant: 'classic' | 'cc';
  board: string;
  tile: string;
  ink: string;
  accent: string;
  ribbon: string;
  /** Carta/avorio del centro e dei contratti. */
  paper: string;
  crema: string;
  gold: string;
  /** Inchiostro leggibile sulle caselle avorio. */
  tileInk: string;
  accentInk: string;
  chance: PanelStyle;
  community: PanelStyle;
  station: string;
  utility: string;
  tax: string;
  go: string;
  jail: string;
  free: string;
  /** Colore delle decorazioni/rete per CC. */
  network: string;
}

export function getThemeStyle(theme: Theme): ThemeStyle {
  const isCc = theme.id === 'cc';
  const palette = theme.art?.palette ?? ({} as Partial<Theme['art']['palette']>);
  const board = palette.board || (isCc ? '#e8e3ee' : '#d9e5d6');
  const tile = palette.tile || (isCc ? '#f5f1f7' : '#eef3eb');
  const ink = palette.ink || (isCc ? '#20162b' : '#16231c');
  const accent = palette.accent || (isCc ? '#7b2d8e' : '#c62828');
  const ribbon = palette.ribbon || accent;

  const chanceDeck = getDeckStyle(theme, 'chance');
  const communityDeck = getDeckStyle(theme, 'community');
  const paper = isCc ? '#f8f3fb' : '#f6f0dd';
  const crema = isCc ? '#fff8ef' : '#fbf4e2';
  const gold = isCc ? '#d9b13c' : '#c9a227';

  return {
    id: theme.id,
    variant: isCc ? 'cc' : 'classic',
    board,
    tile,
    ink,
    accent,
    ribbon,
    paper,
    crema,
    gold,
    tileInk: mixColor(ink, '#14110c', 0.35),
    accentInk: pickContrastText(accent, '#1a1208', '#fffdf6'),
    chance: chanceDeck,
    community: communityDeck,
    station: isCc ? '#3a2352' : '#2f3b45',
    utility: isCc ? '#3d6fa8' : '#3b7ea1',
    tax: isCc ? '#7a5a2e' : '#8a6a2f',
    go: accent,
    jail: isCc ? '#5a2a82' : '#e07b1f',
    free: isCc ? '#2f8f83' : '#2b6cb0',
    network: accent,
  };
}

/** Etichetta dal tema con fallback. */
export function themeLabel(
  theme: Theme,
  key: keyof Theme['labels'],
  fallback: string,
): string {
  const value = theme.labels ? theme.labels[key] : undefined;
  return typeof value === 'string' && value.trim() ? value : fallback;
}

/** Palette base per i pattern di sfondo. */
export function paperShade(style: ThemeStyle): string {
  return style.variant === 'cc' ? lighten(style.board, 0.35) : mixColor(style.board, style.paper, 0.72);
}

export function ribbonShade(style: ThemeStyle): { light: string; base: string; dark: string } {
  const base = style.ribbon;
  return {
    base,
    light: lighten(base, 0.16),
    dark: darken(base, 0.24),
  };
}

export function panelShade(panel: PanelStyle): { light: string; base: string; dark: string } {
  return {
    base: panel.color,
    light: panel.light,
    dark: panel.dark,
  };
}
