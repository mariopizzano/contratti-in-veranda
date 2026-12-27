/**
 * A7d — Calcolo patrimonio giocatore (puro, testabile in Node).
 *
 * Deve restare coerente con `netWorth` del motore (`packages/game-engine/src/view.ts`):
 *   patrimonio = cash + somma(deed.price dei contratti posseduti) + livello * houseCost (strade, hotel = 5 livelli).
 * Dalle proprietà ipotecate si sottrae l'importo dell'ipoteca (come nel motore).
 */
import type { GameView, PlayerId, Theme, ThemeSpace, TradeBundle } from '@monopoly/protocol';

export interface PlayerWealth {
  playerId: PlayerId;
  /** Liquidità (cash). */
  cash: number;
  /** Somma dei prezzi dei contratti posseduti, al netto delle ipoteche. */
  propertyValue: number;
  /** Somma livello * houseCost delle strade possedute (hotel = 5). */
  buildingValue: number;
  /** Valore immobili = propertyValue + buildingValue. */
  immovableValue: number;
  /** Patrimonio totale = cash + immovableValue. */
  total: number;
  propertyCount: number;
}

/** Valuta di riserva quando il tema non la espone (i temi della Fase 2 usano '€'). */
export const FALLBACK_CURRENCY = '€';

export function currencyOf(theme: Pick<Theme, 'labels'> | null | undefined): string {
  const cur = theme?.labels?.currency;
  return typeof cur === 'string' && cur.trim().length > 0 ? cur : FALLBACK_CURRENCY;
}

/**
 * Formatta un importo come `€ 1.500` (valuta del tema, separatore migliaia '.').
 * Importi arrotondati all'unità; i negativi mettono il segno davanti alla valuta.
 */
export function formatDeskMoney(amount: number, currency = FALLBACK_CURRENCY): string {
  const cur = typeof currency === 'string' && currency.trim().length > 0 ? currency : FALLBACK_CURRENCY;
  const rounded = Math.round(Number.isFinite(amount) ? amount : 0);
  const sign = rounded < 0 ? '-' : '';
  const digits = Math.abs(rounded)
    .toString()
    .replace(/\B(?=(\d{3})+(?!\d))/g, '.');
  return `${sign}${cur} ${digits}`;
}

/** Riassunto breve di un bundle di scambio: "€ 150 · 2 contratti · 1 carta" (o "—" se vuoto). */
export function describeTradeSummary(bundle: Partial<TradeBundle> | null | undefined, currency = FALLBACK_CURRENCY): string {
  const parts: string[] = [];
  const cash = Number.isFinite(bundle?.cash) ? Math.max(0, Math.round(bundle!.cash!)) : 0;
  if (cash > 0) parts.push(formatDeskMoney(cash, currency));
  const props = Array.isArray(bundle?.propertyIds) ? bundle.propertyIds.length : 0;
  if (props > 0) parts.push(`${props} ${props === 1 ? 'contratto' : 'contratti'}`);
  const jail = Number.isFinite(bundle?.jailCards) ? Math.max(0, Math.trunc(bundle!.jailCards!)) : 0;
  if (jail > 0) parts.push(`${jail} ${jail === 1 ? 'carta' : 'carte'}`);
  return parts.length > 0 ? parts.join(' · ') : '—';
}

function clampLevel(houses: unknown): number {
  const n = Math.trunc(Number(houses));
  if (!Number.isFinite(n) || n <= 0) return 0;
  return Math.min(5, n);
}

/** Patrimonio di un giocatore; `null` se il giocatore non è nella partita. */
export function playerWealth(theme: Theme, game: GameView | null | undefined, playerId: PlayerId): PlayerWealth | null {
  if (!game) return null;
  const player = game.players?.find((p) => p.id === playerId);
  if (!player) return null;

  let propertyValue = 0;
  let buildingValue = 0;
  let propertyCount = 0;
  const props = game.properties ?? {};
  for (const key of Object.keys(props)) {
    const prop = props[key as unknown as keyof typeof props];
    if (!prop || prop.owner !== playerId) continue;
    const index = Number(key);
    if (!Number.isInteger(index) || index < 0 || index >= 40) continue;
    const space: ThemeSpace | undefined = theme.spaces?.[index];
    const deed = space?.deed;
    if (!deed) continue;
    propertyValue += deed.price - (prop.mortgaged ? deed.mortgage : 0);
    propertyCount += 1;
    if (deed.kind === 'street') {
      buildingValue += clampLevel(prop.houses) * deed.houseCost;
    }
  }

  const cash = Number.isFinite(player.cash) ? player.cash : 0;
  const immovableValue = propertyValue + buildingValue;
  return {
    playerId,
    cash,
    propertyValue,
    buildingValue,
    immovableValue,
    total: cash + immovableValue,
    propertyCount,
  };
}

/** Patrimonio di tutti i giocatori della partita (in ordine `game.players`). */
export function allPlayerWealth(theme: Theme, game: GameView | null | undefined): Map<PlayerId, PlayerWealth> {
  const out = new Map<PlayerId, PlayerWealth>();
  if (!game) return out;
  for (const p of game.players ?? []) {
    const w = playerWealth(theme, game, p.id);
    if (w) out.set(p.id, w);
  }
  return out;
}

/**
 * Indici (0..39) di tutti i contratti posseduti da `ownerId`, in ordine di tabellone.
 * Include anche quelli non scambiabili (gruppo con edifici): la UI 3D li mostra spenti.
 */
export function ownedPropertyIndexes(theme: Theme, game: GameView | null | undefined, ownerId: PlayerId): number[] {
  if (!game) return [];
  const out: number[] = [];
  const props = game.properties ?? {};
  for (let i = 0; i < 40; i++) {
    const prop = props[i as unknown as keyof typeof props];
    if (!prop || prop.owner !== ownerId) continue;
    if (!theme.spaces?.[i]?.deed) continue;
    out.push(i);
  }
  return out;
}

/**
 * Regola del motore (`validateTradeResources`): una strada è scambiabile solo se nessuna strada
 * dello stesso gruppo (di qualunque proprietario) ha edifici. Stazioni e società sono sempre scambiabili.
 */
export function isPropertyTradable(theme: Theme, game: GameView | null | undefined, spaceIndex: number): boolean {
  if (!game) return false;
  const space = theme.spaces?.[spaceIndex];
  const prop = game.properties?.[spaceIndex as unknown as keyof typeof game.properties];
  if (!space?.deed || !prop || !prop.owner) return false;
  if (space.type === 'street' && space.group) {
    const group = space.group;
    const props = game.properties ?? {};
    for (const s of theme.spaces ?? []) {
      if (s.type !== 'street' || s.group !== group) continue;
      const other = props[s.index as unknown as keyof typeof props];
      if (other && clampLevel(other.houses) > 0) return false;
    }
  }
  return true;
}

/** Motivo leggibile per cui un contratto non è scambiabile (`null` se è scambiabile). */
export function tradeBlockReason(theme: Theme, game: GameView | null | undefined, spaceIndex: number): 'buildings' | 'not-owned' | 'not-property' | null {
  if (!game) return 'not-property';
  const space = theme.spaces?.[spaceIndex];
  const prop = game.properties?.[spaceIndex as unknown as keyof typeof game.properties];
  if (!space?.deed) return 'not-property';
  if (!prop || !prop.owner) return 'not-owned';
  return isPropertyTradable(theme, game, spaceIndex) ? null : 'buildings';
}
