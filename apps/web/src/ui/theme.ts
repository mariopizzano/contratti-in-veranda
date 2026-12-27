import {
  COLOR_GROUP_IDS,
  type ColorGroupId,
  type Deed,
  type DeckId,
  type GameView,
  type PlayerState,
  type Theme,
  type ThemeId,
  type ThemeSpace,
  type TokenId,
} from '@monopoly/protocol';
import { THEMES } from '@monopoly/themes';

/* -------------------------------------------------------------------------- */
/*                              Valori di riserva                             */
/* -------------------------------------------------------------------------- */

export const FALLBACK_GROUP_COLORS: Record<ColorGroupId, string> = {
  brown: '#8b5a3c',
  lightblue: '#9ccbe8',
  pink: '#d64f96',
  orange: '#f08a2c',
  red: '#d3392f',
  yellow: '#f0c330',
  green: '#2f8a57',
  darkblue: '#2c56a8',
};

const FALLBACK_GROUP_NAMES: Record<ColorGroupId, string> = {
  brown: 'Marroni',
  lightblue: 'Azzurri',
  pink: 'Rosa',
  orange: 'Arancioni',
  red: 'Rossi',
  yellow: 'Gialli',
  green: 'Verdi',
  darkblue: 'Blu',
};

export const TOKEN_FALLBACK_NAMES: Record<TokenId, string> = {
  tophat: 'Cilindro',
  car: 'Automobile',
  dog: 'Cane',
  ship: 'Nave',
  boot: 'Stivale',
  thimble: 'Ditale',
  iron: 'Ferro da stiro',
  wheelbarrow: 'Carriola',
};

export const THEME_IDS: ThemeId[] = ['classic', 'cc'];
export const PLAYER_COUNT_OPTIONS = [2, 3, 4, 5, 6, 7, 8] as const;
export const STARTING_CASH_OPTIONS = [500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000] as const;
export const TIMER_OPTIONS: ReadonlyArray<{ value: number; label: string }> = [
  { value: 0, label: 'Nessuno' },
  { value: 15, label: '15 secondi' },
  { value: 30, label: '30 secondi' },
  { value: 60, label: '60 secondi' },
  { value: 120, label: '120 secondi' },
];

/** Durata della partita: un solo comando imposta sia il limite di tempo sia quello di turni. */
export const DURATION_OPTIONS: ReadonlyArray<{ value: string; label: string; timeLimitMinutes: number; turnLimit: number }> = [
  { value: 'none', label: 'Finché ne resta uno', timeLimitMinutes: 0, turnLimit: 0 },
  ...[30, 45, 60, 90].map((n) => ({ value: `m${n}`, label: `${n} minuti`, timeLimitMinutes: n, turnLimit: 0 })),
  ...[10, 20, 30].map((n) => ({ value: `t${n}`, label: `${n} turni a testa`, timeLimitMinutes: 0, turnLimit: n })),
];

export function durationOption(settings: { timeLimitMinutes?: number; turnLimit?: number }) {
  return (
    DURATION_OPTIONS.find(
      (o) => o.timeLimitMinutes === (settings.timeLimitMinutes ?? 0) && o.turnLimit === (settings.turnLimit ?? 0),
    ) ?? DURATION_OPTIONS[0]!
  );
}

export const DEFAULT_DISCLAIMER =
  'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro.';

/* -------------------------------------------------------------------------- */
/*                             Formattazione e testi                          */
/* -------------------------------------------------------------------------- */

function groupDigits(value: number): string {
  const digits = String(Math.round(Math.abs(value)));
  let out = '';
  for (let i = 0; i < digits.length; i++) {
    if (i > 0 && (digits.length - i) % 3 === 0) out += '.';
    out += digits[i];
  }
  return out;
}

/** Numero con separatore migliaia italiano: 1500 -> "1.500". */
export function formatNumber(value: number): string {
  return `${value < 0 ? '-' : ''}${groupDigits(value)}`;
}

/** Importo con valuta: 1500, "€" -> "€ 1.500". */
export function formatMoney(value: number, currency = '€'): string {
  return `${value < 0 ? '-' : ''}${currency} ${groupDigits(value)}`;
}

export function formatTime(ts: number): string {
  const date = new Date(ts);
  const pad = (n: number) => String(n).padStart(2, '0');
  return `${pad(date.getHours())}:${pad(date.getMinutes())}:${pad(date.getSeconds())}`;
}

export function normalizeCode(raw: string): string {
  return raw
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '')
    .slice(0, 6);
}

export function isCompleteCode(code: string): boolean {
  return /^[A-Z0-9]{6}$/.test(code);
}

export function cleanName(raw: string): string {
  return raw.trim().replace(/\s+/g, ' ');
}

/** Il nome dato in automatico ("Giocatore X7K2") non dice chi sei: si propone il campo vuoto. */
export function chosenName(name: string | undefined): string {
  return name && !/^Giocatore [A-Z0-9]{4}$/.test(name) ? name : '';
}

export function nameError(raw: string): string | null {
  const name = cleanName(raw);
  if (name.length === 0) return 'Inserisci il tuo nome.';
  if (name.length < 2) return 'Il nome deve avere almeno 2 caratteri.';
  if (name.length > 20) return 'Il nome può avere al massimo 20 caratteri.';
  return null;
}

export function optionsWithCurrent(options: readonly number[], current: number): number[] {
  const list = [...options];
  if (!list.includes(current)) {
    list.push(current);
    list.sort((a, b) => a - b);
  }
  return list;
}

/* -------------------------------------------------------------------------- */
/*                                   Tema                                     */
/* -------------------------------------------------------------------------- */

export function getThemeSafe(id: ThemeId | null | undefined): Theme {
  if (id && THEMES[id]) return THEMES[id];
  return THEMES.classic;
}

export function themeName(id: ThemeId): string {
  const theme = getThemeSafe(id);
  return theme.name?.trim() || (id === 'cc' ? 'CC Edition' : 'Classico');
}

export function tokenName(theme: Theme, id: TokenId | null | undefined): string {
  if (!id) return 'Nessuna pedina';
  const found = theme.tokens?.find((t) => t.id === id);
  return found?.name?.trim() || TOKEN_FALLBACK_NAMES[id] || id;
}

export function tokenNameAnyTheme(id: TokenId | null | undefined): string {
  if (!id) return 'Nessuna pedina';
  for (const theme of Object.values(THEMES)) {
    const found = theme.tokens?.find((t) => t.id === id);
    if (found?.name?.trim()) return found.name.trim();
  }
  return TOKEN_FALLBACK_NAMES[id] || id;
}

export function groupColor(theme: Theme, group: ColorGroupId): string {
  return theme.groups?.[group]?.color || FALLBACK_GROUP_COLORS[group] || '#b8862f';
}

export function groupName(theme: Theme, group: ColorGroupId): string {
  return theme.groups?.[group]?.name?.trim() || FALLBACK_GROUP_NAMES[group] || group;
}

function parseHex(hex: string): [number, number, number] | null {
  const clean = hex.trim().replace('#', '');
  const full = clean.length === 3 ? clean.split('').map((c) => c + c).join('') : clean;
  if (!/^[0-9a-fA-F]{6}$/.test(full)) return null;
  return [parseInt(full.slice(0, 2), 16), parseInt(full.slice(2, 4), 16), parseInt(full.slice(4, 6), 16)];
}

function channelLuminance(channel: number): number {
  const c = channel / 255;
  return c <= 0.03928 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

/** Colore testo leggibile (bianco o inchiostro) sopra un colore di sfondo. */
export function contrastText(background: string): string {
  const rgb = parseHex(background);
  if (!rgb) return '#ffffff';
  const luminance = 0.2126 * channelLuminance(rgb[0]) + 0.7152 * channelLuminance(rgb[1]) + 0.0722 * channelLuminance(rgb[2]);
  return luminance > 0.42 ? '#1c1710' : '#ffffff';
}

export function groupTextColor(theme: Theme, group: ColorGroupId): string {
  return theme.groups?.[group]?.textColor || contrastText(groupColor(theme, group));
}

export function themePreviewColors(id: ThemeId): string[] {
  const theme = getThemeSafe(id);
  return COLOR_GROUP_IDS.map((group) => groupColor(theme, group));
}

export function themeDetails(id: ThemeId): { name: string; subtitle: string } {
  const theme = getThemeSafe(id);
  if (id === 'cc') {
    return {
      name: theme.name?.trim() || 'CC Edition',
      subtitle: theme.subtitle?.trim() || 'Community board',
    };
  }
  return {
    name: theme.name?.trim() || 'Monopoly Classico',
    subtitle: theme.subtitle?.trim() || 'Edizione italiana',
  };
}

export function currencyOf(theme: Theme): string {
  const currency = theme.labels?.currency;
  return typeof currency === 'string' && currency.trim() ? currency.trim() : '€';
}

export function deckLabel(theme: Theme, deck: DeckId): string {
  if (deck === 'chance') return theme.labels?.chance?.trim() || 'Probabilità';
  return theme.labels?.communityChest?.trim() || 'Imprevisti';
}

export function spaceName(theme: Theme, index: number | null | undefined): string {
  if (index === null || index === undefined) return 'Proprietà';
  const space = theme.spaces?.[index];
  return space?.name?.trim() || `Casella ${index}`;
}

export function spaceKindLabel(theme: Theme, space: ThemeSpace | undefined): string {
  if (!space) return 'Proprietà';
  if (space.group) return groupName(theme, space.group);
  if (space.type === 'station') return theme.labels?.station?.trim() || 'Stazione';
  if (space.type === 'utility') return theme.labels?.utility?.trim() || 'Società';
  return space.deed ? 'Proprietà' : 'Casella';
}

export function inviteLinkFor(code: string): string {
  const base = import.meta.env.BASE_URL || '/';
  if (typeof window === 'undefined') return `${base}r/${code}`;
  return `${window.location.origin}${base}r/${code}`;
}

/* -------------------------------------------------------------------------- */
/*                             Giocatori e partita                            */
/* -------------------------------------------------------------------------- */

export function playerName(game: GameView, playerId: string | null | undefined): string {
  if (!playerId) return 'Giocatore';
  return game.players.find((p) => p.id === playerId)?.name ?? 'Giocatore';
}

export function playerById(game: GameView, playerId: string | null | undefined): PlayerState | undefined {
  if (!playerId) return undefined;
  return game.players.find((p) => p.id === playerId);
}

export function totalJailCards(player: Pick<PlayerState, 'jailCards'> | null | undefined): number {
  if (!player?.jailCards) return 0;
  return (player.jailCards.chance ?? 0) + (player.jailCards.community ?? 0);
}

export function ownedPropertyIds(game: GameView, playerId: string): number[] {
  const ids: number[] = [];
  for (const [key, prop] of Object.entries(game.properties ?? {})) {
    if (prop.owner === playerId) ids.push(Number(key));
  }
  ids.sort((a, b) => a - b);
  return ids;
}

export function propertyCount(game: GameView, playerId: string): number {
  let count = 0;
  for (const prop of Object.values(game.properties ?? {})) {
    if (prop.owner === playerId) count++;
  }
  return count;
}

/** Patrimonio: liquidità + prezzo delle proprietà + livello edifici * costo casa. */
export function playerNetWorth(game: GameView, theme: Theme, player: PlayerState): number {
  let total = player.cash;
  for (const [key, prop] of Object.entries(game.properties ?? {})) {
    if (prop.owner !== player.id) continue;
    const deed = theme.spaces?.[Number(key)]?.deed;
    if (!deed) continue;
    total += deed.price - (prop.mortgaged ? deed.mortgage : 0);
    if (deed.kind === 'street') total += prop.houses * deed.houseCost;
  }
  return total;
}

export function baseRent(deed: Deed | undefined): number | null {
  if (!deed) return null;
  if (deed.kind === 'street') return deed.rent[0];
  if (deed.kind === 'station') return deed.rent[0];
  if (deed.kind === 'utility') return deed.multipliers[0];
  return null;
}

/** Indici delle strade che compongono il gruppo di una casella (inclusa la casella stessa). */
export function streetGroupIndices(theme: Theme, spaceIndex: number): number[] {
  const space = theme.spaces?.[spaceIndex];
  if (!space || space.type !== 'street' || !space.group) return [];
  return (theme.spaces ?? []).filter((s) => s.type === 'street' && s.group === space.group).map((s) => s.index);
}

/* -------------------------------------------------------------------------- */
/*                    Regole proprietà (galleria e menu)                      */
/* -------------------------------------------------------------------------- */

/** Costo di riscatto di un'ipoteca: capitale + 10% (stesso arrotondamento del motore). */
export function unmortgageCost(mortgage: number): number {
  return Math.round(mortgage * 1.1);
}

/** Stato di possesso del gruppo di una casella per un giocatore. */
export interface GroupOwnership {
  group: ColorGroupId | null;
  /** Tutte le strade del gruppo nel tema (vuoto per stazioni/società). */
  all: number[];
  /** Strade del gruppo possedute dal giocatore. */
  owned: number[];
  /** Strade del gruppo non possedute dal giocatore. */
  missing: number[];
  total: number;
  ownedCount: number;
  /** true se il giocatore possiede tutte le strade del gruppo. */
  complete: boolean;
}

export function groupOwnership(
  game: GameView,
  theme: Theme,
  spaceIndex: number,
  playerId: string,
): GroupOwnership {
  const space = theme.spaces?.[spaceIndex];
  if (!space || space.type !== 'street' || !space.group) {
    return { group: null, all: [], owned: [], missing: [], total: 0, ownedCount: 0, complete: false };
  }
  const all = (theme.spaces ?? [])
    .filter((s) => s.type === 'street' && s.group === space.group)
    .map((s) => s.index)
    .sort((a, b) => a - b);
  const owned = all.filter((idx) => game.properties?.[idx]?.owner === playerId);
  const missing = all.filter((idx) => game.properties?.[idx]?.owner !== playerId);
  return {
    group: space.group,
    all,
    owned,
    missing,
    total: all.length,
    ownedCount: owned.length,
    complete: all.length > 0 && owned.length === all.length,
  };
}

/** Indicatore leggibile del gruppo: "Gruppo completo" oppure "Gruppo 2/3 — manca X". */
export function groupStatusLabel(
  game: GameView,
  theme: Theme,
  spaceIndex: number,
  playerId: string,
): { complete: boolean; text: string } {
  const space = theme.spaces?.[spaceIndex];
  if (!space) return { complete: false, text: '' };
  if (space.type === 'street' && space.group) {
    const ownership = groupOwnership(game, theme, spaceIndex, playerId);
    if (ownership.total > 0 && ownership.complete) {
      return { complete: true, text: 'Gruppo completo' };
    }
    const names = ownership.missing.map((idx) => spaceName(theme, idx)).join(', ');
    const verb = ownership.missing.length === 1 ? 'manca' : 'mancano';
    return {
      complete: false,
      text: names
        ? `Gruppo ${ownership.ownedCount}/${ownership.total} — ${verb} ${names}`
        : `Gruppo ${ownership.ownedCount}/${ownership.total}`,
    };
  }
  const kind = space.type === 'station' ? 'station' : space.type === 'utility' ? 'utility' : null;
  if (!kind) return { complete: false, text: '' };
  const all = (theme.spaces ?? []).filter((s) => s.type === kind).map((s) => s.index);
  const owned = all.filter((idx) => game.properties?.[idx]?.owner === playerId).length;
  return { complete: false, text: `${kind === 'station' ? 'Stazioni' : 'Società'} ${owned}/${all.length}` };
}

/** Affitto attuale di una proprietà secondo lo stato della partita. */
export interface RentInfo {
  /** Importo numerico; null per le società (dipende dal totale dei dadi). */
  amount: number | null;
  /** Testo pronto: "€ 14" oppure "× 4 dadi". */
  text: string;
  /** Spiegazione breve (terreno/gruppo, numero edifici, ipoteca…). */
  detail: string;
  mortgaged: boolean;
  completeGroup: boolean;
}

function countOwnedSpaces(game: GameView, theme: Theme, type: 'station' | 'utility', ownerId: string | null): number {
  if (!ownerId) return 0;
  let count = 0;
  for (const s of theme.spaces ?? []) {
    if (s.type === type && game.properties?.[s.index]?.owner === ownerId) count++;
  }
  return count;
}

export function currentRentInfo(game: GameView, theme: Theme, spaceIndex: number): RentInfo {
  const currency = currencyOf(theme);
  const space = theme.spaces?.[spaceIndex];
  const deed = space?.deed;
  const prop = game.properties?.[spaceIndex];
  if (!space || !deed) {
    return { amount: null, text: '—', detail: 'Casella senza contratto.', mortgaged: false, completeGroup: false };
  }
  const ownerId = prop?.owner ?? null;
  const mortgaged = prop?.mortgaged === true;

  if (deed.kind === 'street') {
    const completeGroup = ownerId ? groupOwnership(game, theme, spaceIndex, ownerId).complete : false;
    if (mortgaged) {
      return {
        amount: 0,
        text: formatMoney(0, currency),
        detail: 'Ipotecata: nessun affitto finché non viene riscattata.',
        mortgaged: true,
        completeGroup,
      };
    }
    const houses = prop?.houses ?? 0;
    if (houses > 0) {
      const level = Math.min(houses, 5);
      const amount = deed.rent[level] ?? deed.rent[5];
      return {
        amount,
        text: formatMoney(amount, currency),
        detail: level >= 5 ? 'Albergo' : level === 1 ? '1 casa' : `${level} case`,
        mortgaged: false,
        completeGroup,
      };
    }
    const amount = completeGroup ? deed.rent[0] * 2 : deed.rent[0];
    return {
      amount,
      text: formatMoney(amount, currency),
      detail: completeGroup ? 'Terreno · gruppo completo (×2)' : 'Terreno · gruppo non completo',
      mortgaged: false,
      completeGroup,
    };
  }

  if (deed.kind === 'station') {
    const count = Math.max(1, Math.min(4, countOwnedSpaces(game, theme, 'station', ownerId)));
    const amount = deed.rent[count - 1] ?? deed.rent[0];
    return {
      amount: mortgaged ? 0 : amount,
      text: formatMoney(mortgaged ? 0 : amount, currency),
      detail: mortgaged
        ? 'Ipotecata: nessun affitto finché non viene riscattata.'
        : `${count} ${count === 1 ? 'stazione' : 'stazioni'} possedute`,
      mortgaged,
      completeGroup: false,
    };
  }

  const count = Math.max(1, Math.min(2, countOwnedSpaces(game, theme, 'utility', ownerId)));
  const multiplier = deed.multipliers[count - 1] ?? deed.multipliers[0];
  return {
    amount: null,
    text: mortgaged ? formatMoney(0, currency) : `× ${multiplier} dadi`,
    detail: mortgaged
      ? 'Ipotecata: nessun affitto finché non viene riscattata.'
      : `${count} ${count === 1 ? 'società' : 'società'} · moltiplicatore sul totale dei dadi`,
    mortgaged,
    completeGroup: false,
  };
}

export type PropertyActionKind = 'build' | 'sell' | 'mortgage' | 'unmortgage';

export interface PropertyActionState {
  kind: PropertyActionKind;
  label: string;
  /** Importo nella valuta del tema: costo (build, unmortgage) o ricavo (sell, mortgage). */
  amount: number;
  enabled: boolean;
  /** Motivo leggibile quando l'azione non è disponibile. */
  reason: string | null;
}

export interface PropertyActionPlan {
  variant: boolean;
  /** Motivo generale (fase/turno/bancarotta); null se il giocatore può agire. */
  turnReason: string | null;
  isOwner: boolean;
  /** true se il giocatore possiede tutte le strade del gruppo (o non è una strada). */
  complete: boolean;
  ownedGroupStreets: number[];
  build: PropertyActionState;
  sell: PropertyActionState;
  mortgage: PropertyActionState;
  unmortgage: PropertyActionState;
}

/**
 * Abilitazioni delle azioni sulle proprietà, allineate al motore:
 * fasi/turno, uniformità di costruzione e vendita, ipoteca nel gruppo,
 * liquidità, scorte della banca, gruppo completo (salvo `buildWithoutMonopoly`).
 */
export function propertyActionPlan(
  game: GameView,
  theme: Theme,
  spaceIndex: number,
  playerId: string,
): PropertyActionPlan {
  const currency = currencyOf(theme);
  const variant = game.options?.buildWithoutMonopoly === true;
  const unlimitedBuildings = game.options?.unlimitedBuildings !== false;
  const space = theme.spaces?.[spaceIndex];
  const deed = space?.deed;
  const prop = game.properties?.[spaceIndex];
  const player = game.players?.find((p) => p.id === playerId);
  const ownership = groupOwnership(game, theme, spaceIndex, playerId);
  const isStreet = space?.type === 'street' && deed?.kind === 'street' && Boolean(space.group);
  const isOwner = Boolean(prop && prop.owner === playerId);
  const level = prop?.houses ?? 0;

  let turnReason: string | null = null;
  if (!player) {
    turnReason = 'Giocatore non in partita.';
  } else if (player.bankrupt) {
    turnReason = 'Un giocatore fallito non può più gestire proprietà.';
  } else if (
    game.phase === 'awaiting_roll' ||
    game.phase === 'awaiting_end_turn' ||
    game.phase === 'pending_purchase'
  ) {
    if (game.activePlayerId !== playerId) turnReason = 'Puoi gestire le proprietà solo durante il tuo turno.';
  } else if (game.phase === 'pending_debt') {
    if (!game.debt || game.debt.debtorId !== playerId) {
      turnReason = 'Solo chi deve saldare il debito può vendere o ipotecare.';
    }
  } else if (game.phase === 'game_over') {
    turnReason = 'La partita è terminata.';
  } else if (game.phase === 'auction') {
    turnReason = 'Durante un’asta non si possono gestire proprietà.';
  } else {
    turnReason = 'In questa fase non si possono gestire proprietà.';
  }
  const debtBlocks = game.phase === 'pending_debt'
    ? 'Durante un debito puoi solo vendere edifici o ipotecare.'
    : null;

  /* ------------------------------- costruzione ------------------------------ */
  const buildCost = deed?.kind === 'street' ? deed.houseCost : 0;
  const buildLabel = level >= 4 ? 'Costruisci albergo' : 'Costruisci casa';
  let buildReason: string | null = turnReason ?? debtBlocks;
  if (!buildReason) {
    if (!isOwner) {
      buildReason = 'Non possiedi questa proprietà.';
    } else if (!space || !deed) {
      buildReason = 'Questa casella non è una proprietà.';
    } else if (!isStreet) {
      buildReason = 'Puoi costruire solo su una strada.';
    } else {
      const refStreets = variant ? ownership.owned : ownership.all;
      if (!variant && !ownership.complete) {
        buildReason = 'Devi possedere tutte le strade del gruppo per costruire.';
      } else if (refStreets.some((idx) => game.properties?.[idx]?.mortgaged)) {
        buildReason = variant
          ? 'Una delle tue strade del gruppo è ipotecata: riscattala prima di costruire.'
          : 'Una proprietà del gruppo è ipotecata: non puoi costruire.';
      } else if (level >= 5) {
        buildReason = 'C’è già un albergo su questa proprietà.';
      } else {
        const otherLevels = refStreets
          .filter((idx) => idx !== spaceIndex)
          .map((idx) => game.properties?.[idx]?.houses ?? 0);
        const minOther = otherLevels.length > 0 ? Math.min(...otherLevels) : null;
        if (minOther !== null && level > minOther) {
          buildReason = variant
            ? 'Edificazione non uniforme: costruisci prima sulle tue altre strade del gruppo.'
            : 'Edificazione non uniforme: costruisci prima sulle altre proprietà del gruppo.';
        } else if (!unlimitedBuildings) {
          if (level === 4 && (game.buildings?.hotels ?? 0) < 1) {
            buildReason = 'Nessun albergo disponibile in banca.';
          } else if (level < 4 && (game.buildings?.houses ?? 0) < 1) {
            buildReason = 'Nessuna casa disponibile in banca.';
          }
        }
        if (!buildReason && (player?.cash ?? 0) < buildCost) {
          buildReason = `Liquidità insufficiente: ti mancano ${formatMoney(buildCost - (player?.cash ?? 0), currency)}.`;
        }
      }
    }
  }

  /* --------------------------------- vendita -------------------------------- */
  const sellAmount = deed?.kind === 'street' ? Math.floor(deed.houseCost / 2) : 0;
  let sellReason: string | null = turnReason;
  if (!sellReason) {
    if (!isOwner) {
      sellReason = 'Non possiedi questa proprietà.';
    } else if (!space || !deed) {
      sellReason = 'Questa casella non è una proprietà.';
    } else if (!isStreet) {
      sellReason = 'Puoi vendere edifici solo da una strada.';
    } else if (level < 1) {
      sellReason = 'Non ci sono edifici da vendere su questa proprietà.';
    } else {
      const refStreets = variant ? ownership.owned : ownership.all;
      const otherLevels = refStreets
        .filter((idx) => idx !== spaceIndex)
        .map((idx) => game.properties?.[idx]?.houses ?? 0);
      const maxOther = otherLevels.length > 0 ? Math.max(...otherLevels) : null;
      if (maxOther !== null && level < maxOther) {
        sellReason = variant
          ? 'Vendita non uniforme: vendi prima sulle tue strade più edificate del gruppo.'
          : 'Vendita non uniforme: vendi prima sulle proprietà più edificate del gruppo.';
      }
    }
  }

  /* --------------------------------- ipoteca -------------------------------- */
  const mortgageAmount = deed?.mortgage ?? 0;
  let mortgageReason: string | null = turnReason;
  if (!mortgageReason) {
    if (!isOwner) {
      mortgageReason = 'Non possiedi questa proprietà.';
    } else if (!space || !deed) {
      mortgageReason = 'Questa casella non è una proprietà.';
    } else if (prop?.mortgaged) {
      mortgageReason = 'La proprietà è già ipotecata.';
    } else if (isStreet) {
      const refStreets = variant ? ownership.owned : ownership.all;
      const hasBuildings = refStreets.some((idx) => (game.properties?.[idx]?.houses ?? 0) > 0);
      if (hasBuildings) {
        mortgageReason = variant
          ? 'Vendi prima tutti gli edifici delle tue strade nel gruppo.'
          : 'Vendi prima tutti gli edifici del gruppo.';
      }
    }
  }

  /* --------------------------------- riscatto ------------------------------- */
  const redeemAmount = deed ? unmortgageCost(deed.mortgage) : 0;
  let unmortgageReason: string | null = turnReason ?? debtBlocks;
  if (!unmortgageReason) {
    if (!isOwner) {
      unmortgageReason = 'Non possiedi questa proprietà.';
    } else if (!space || !deed) {
      unmortgageReason = 'Questa casella non è una proprietà.';
    } else if (!prop?.mortgaged) {
      unmortgageReason = 'La proprietà non è ipotecata.';
    } else if ((player?.cash ?? 0) < redeemAmount) {
      unmortgageReason = `Liquidità insufficiente: ti mancano ${formatMoney(redeemAmount - (player?.cash ?? 0), currency)}.`;
    }
  }

  return {
    variant,
    turnReason,
    isOwner,
    complete: ownership.complete,
    ownedGroupStreets: ownership.owned,
    build: {
      kind: 'build',
      label: buildLabel,
      amount: buildCost,
      enabled: buildReason === null,
      reason: buildReason,
    },
    sell: {
      kind: 'sell',
      label: 'Vendi edificio',
      amount: sellAmount,
      enabled: sellReason === null,
      reason: sellReason,
    },
    mortgage: {
      kind: 'mortgage',
      label: 'Ipoteca proprietà',
      amount: mortgageAmount,
      enabled: mortgageReason === null,
      reason: mortgageReason,
    },
    unmortgage: {
      kind: 'unmortgage',
      label: 'Riscatta ipoteca',
      amount: redeemAmount,
      enabled: unmortgageReason === null,
      reason: unmortgageReason,
    },
  };
}
