import { describe, expect, it } from 'vitest';
import {
  applyCommand,
  filterEventsForViewer,
  netWorth,
  viewFor,
} from '@monopoly/game-engine';
import type {
  GameCard,
  GameCommand,
  GameEvent,
  GameState,
  GameView,
  PlayerId,
  RoomOptions,
  TradeBundle,
} from '@monopoly/protocol';
import {
  THEME,
  assertCleanView,
  clone,
  fixtureTheme,
  getPlayer,
  startGame,
} from './helpers';

/* -------------------------------------------------------------------------- */
/*                          Dati del tema per invarianti                       */
/* -------------------------------------------------------------------------- */

const DEED_SPACES = fixtureTheme.spaces
  .filter((s) => s.deed !== undefined)
  .map((s) => s.index)
  .sort((a, b) => a - b);

const SPACE_DEED = new Map<number, NonNullable<(typeof fixtureTheme.spaces)[number]['deed']>>();
for (const space of fixtureTheme.spaces) {
  if (space.deed) SPACE_DEED.set(space.index, space.deed);
}

const STREET_GROUPS = new Map<string, number[]>();
for (const space of fixtureTheme.spaces) {
  if (space.deed?.kind !== 'street' || !space.group) continue;
  const list = STREET_GROUPS.get(space.group) ?? [];
  list.push(space.index);
  STREET_GROUPS.set(space.group, list);
}

const ALL_CARDS = new Map<string, GameCard>();
for (const card of [...fixtureTheme.cards.chance, ...fixtureTheme.cards.community]) {
  ALL_CARDS.set(card.id, card);
}
const JAIL_FREE_BY_DECK = {
  chance: fixtureTheme.cards.chance.find((c) => c.effect.type === 'jailFree')!.id,
  community: fixtureTheme.cards.community.find((c) => c.effect.type === 'jailFree')!.id,
};

const PHASES = [
  'awaiting_roll',
  'awaiting_end_turn',
  'pending_purchase',
  'auction',
  'pending_card',
  'pending_debt',
  'game_over',
] as const;

/* -------------------------------------------------------------------------- */
/*                          Invarianti generali di stato                      */
/* -------------------------------------------------------------------------- */

function deedOf(spaceIndex: number) {
  const deed = SPACE_DEED.get(spaceIndex);
  if (!deed) throw new Error(`Nessun deed per la casella ${spaceIndex}`);
  return deed;
}

function housesInPlay(state: GameState): number {
  let total = state.buildings.houses;
  for (const [key, prop] of Object.entries(state.properties)) {
    const deed = SPACE_DEED.get(Number(key));
    if (deed?.kind === 'street' && prop.houses >= 1 && prop.houses <= 4) total += prop.houses;
  }
  return total;
}

function hotelsOnBoard(state: GameState): number {
  let total = 0;
  for (const [key, prop] of Object.entries(state.properties)) {
    const deed = SPACE_DEED.get(Number(key));
    if (deed?.kind === 'street' && prop.houses === 5) total += 1;
  }
  return total;
}

interface PreviousStep {
  housesTotal: number;
  actor: PlayerId;
  command: GameCommand;
}

/**
 * Verifica gli invarianti di stato. Restituisce il totale delle case in gioco
 * (banca + livello delle strade 1..4) da passare come `previous.housesTotal`
 * al passo successivo.
 */
function checkInvariants(
  state: GameState,
  unlimitedBuildings: boolean,
  previous?: PreviousStep,
): number {
  expect(PHASES, 'fase valida').toContain(state.phase);
  expect(Number.isInteger(state.seq)).toBe(true);
  expect(state.seq).toBeGreaterThanOrEqual(0);
  expect(Number.isInteger(state.rngState)).toBe(true);
  expect(Number.isInteger(state.turnNumber)).toBe(true);
  expect(state.turnNumber).toBeGreaterThanOrEqual(1);
  expect(state.pot).toBeGreaterThanOrEqual(0);
  expect(Number.isInteger(state.pot)).toBe(true);

  const playerIds = state.players.map((p) => p.id);
  const playerIdSet = new Set(playerIds);
  expect(new Set(playerIds).size, 'id giocatori univoci').toBe(playerIds.length);
  expect(new Set(state.players.map((p) => p.tokenId)).size).toBe(state.players.length);

  let nonBankrupt = 0;
  for (const p of state.players) {
    expect(Number.isInteger(p.cash), `cash intero ${p.id}`).toBe(true);
    expect(p.cash, `cash >= 0 ${p.id}`).toBeGreaterThanOrEqual(0);
    expect(Number.isInteger(p.position), `posizione intera ${p.id}`).toBe(true);
    expect(p.position, `posizione 0..39 ${p.id}`).toBeGreaterThanOrEqual(0);
    expect(p.position, `posizione 0..39 ${p.id}`).toBeLessThan(40);
    expect(Number.isInteger(p.jailTurns)).toBe(true);
    expect(p.jailTurns, `jailTurns 0..2 ${p.id}`).toBeGreaterThanOrEqual(0);
    expect(p.jailTurns, `jailTurns 0..2 ${p.id}`).toBeLessThanOrEqual(2);
    for (const deck of ['chance', 'community'] as const) {
      expect(Number.isInteger(p.jailCards[deck])).toBe(true);
      expect(p.jailCards[deck], `jailCards ${deck} >= 0 ${p.id}`).toBeGreaterThanOrEqual(0);
      expect(p.jailCards[deck], `jailCards ${deck} <= 1 ${p.id}`).toBeLessThanOrEqual(1);
    }
    if (p.inJail) expect(p.position, `in prigione in casella 10 ${p.id}`).toBe(10);
    if (p.bankrupt) {
      expect(p.cash, `fallito cash 0 ${p.id}`).toBe(0);
      expect(p.inJail, `fallito non in prigione ${p.id}`).toBe(false);
      expect(p.jailCards, `fallito senza carte ${p.id}`).toEqual({ chance: 0, community: 0 });
    } else {
      nonBankrupt++;
    }
  }
  expect(nonBankrupt, 'almeno un giocatore non fallito').toBeGreaterThanOrEqual(1);
  // I falliti non possiedono proprietà.
  for (const [key, prop] of Object.entries(state.properties)) {
    if (prop.owner !== null) {
      const owner = state.players.find((p) => p.id === prop.owner);
      expect(owner, `proprietario valido per ${key}`).toBeDefined();
      expect(owner!.bankrupt, `proprietario non fallito per ${key}`).toBe(false);
    }
  }

  if (state.phase === 'game_over') {
    expect(state.winnerId, 'vincitore in game_over').not.toBeNull();
    expect(playerIdSet.has(state.winnerId!)).toBe(true);
    expect(getPlayer(state, state.winnerId!).bankrupt).toBe(false);
    expect(nonBankrupt, 'un solo superstite in game_over').toBe(1);
    expect(state.winnerId).toBe(state.players.find((p) => !p.bankrupt)!.id);
  } else {
    expect(playerIdSet.has(state.activePlayerId), 'activePlayerId valido').toBe(true);
    expect(getPlayer(state, state.activePlayerId).bankrupt, 'attivo non fallito').toBe(false);
  }

  /* ----------------------------- Proprietà ------------------------------ */
  const propKeys = Object.keys(state.properties)
    .map(Number)
    .sort((a, b) => a - b);
  expect(propKeys, 'chiavi proprietà = caselle con deed').toEqual(DEED_SPACES);
  expect(state.properties[0]).toBeUndefined();

  for (const [key, prop] of Object.entries(state.properties)) {
    const idx = Number(key);
    const deed = deedOf(idx);
    expect(prop.owner === null || playerIdSet.has(prop.owner), `owner valido ${idx}`).toBe(true);
    expect(Number.isInteger(prop.houses), `houses intero ${idx}`).toBe(true);
    expect(prop.houses, `houses 0..5 ${idx}`).toBeGreaterThanOrEqual(0);
    expect(prop.houses, `houses 0..5 ${idx}`).toBeLessThanOrEqual(5);
    expect(typeof prop.mortgaged).toBe('boolean');
    if (deed.kind !== 'street') {
      expect(prop.houses, `niente edifici su ${idx}`).toBe(0);
    }
    if (prop.owner === null) {
      expect(prop.houses, `proprietà libera senza case ${idx}`).toBe(0);
      expect(prop.mortgaged, `proprietà libera non ipotecata ${idx}`).toBe(false);
    }
    if (prop.houses > 0) {
      expect(prop.mortgaged, `niente case su ipotecata ${idx}`).toBe(false);
      expect(prop.owner, `case solo con proprietario ${idx}`).not.toBeNull();
    }
  }

  for (const [group, members] of STREET_GROUPS) {
    const props = members.map((idx) => state.properties[idx]!);
    const anyHouses = props.some((p) => p.houses > 0);
    const anyMortgaged = props.some((p) => p.mortgaged);
    if (anyHouses) {
      const owner = props[0]!.owner;
      expect(owner, `gruppo ${group} con edifici: proprietario`).not.toBeNull();
      for (const p of props) {
        expect(p.owner, `gruppo ${group} con edifici: stesso proprietario`).toBe(owner);
        expect(p.mortgaged, `gruppo ${group} con edifici: nessuna ipoteca`).toBe(false);
      }
      const levels = props.map((p) => p.houses);
      expect(
        Math.max(...levels) - Math.min(...levels),
        `gruppo ${group}: edificazione uniforme (livelli ${levels.join(',')})`,
      ).toBeLessThanOrEqual(1);
    }
    if (anyMortgaged) {
      expect(
        props.every((p) => p.houses === 0),
        `gruppo ${group}: ipoteca solo senza case nel gruppo`,
      ).toBe(true);
    }
  }

  /* ------------------------- Scorte edifici (banca) ---------------------- */
  const housesTotal = housesInPlay(state);
  if (!unlimitedBuildings) {
    expect(Number.isInteger(state.buildings.houses)).toBe(true);
    expect(Number.isInteger(state.buildings.hotels)).toBe(true);
    expect(state.buildings.houses, 'case in banca >= 0').toBeGreaterThanOrEqual(0);
    expect(state.buildings.hotels, 'alberghi in banca >= 0').toBeGreaterThanOrEqual(0);
    expect(
      state.buildings.hotels + hotelsOnBoard(state),
      'conservazione alberghi (banca + tabellone = 12)',
    ).toBe(12);

    if (!previous) {
      expect(housesTotal, 'case in gioco iniziali = 32').toBe(32);
    } else {
      const delta = housesTotal - previous.housesTotal;
      const cmd = previous.command;
      if (cmd.type === 'SELL_HOUSE') {
        // La vendita di un albergo può creare fino a 4 case se la banca ne ha meno di 4.
        expect(delta, `delta case dopo SELL_HOUSE: ${delta}`).toBeGreaterThanOrEqual(0);
        expect(delta, `delta case dopo SELL_HOUSE: ${delta}`).toBeLessThanOrEqual(4);
      } else if (cmd.type === 'DECLARE_BANKRUPTCY') {
        // Le case/alberghi del fallito vengono venduti alla banca.
        expect(delta, `delta case dopo bancarotta: ${delta}`).toBeGreaterThanOrEqual(0);
      } else {
        expect(
          delta,
          `le case in gioco non cambiano dopo ${cmd.type} (delta ${delta})`,
        ).toBe(0);
      }
    }
  }

  /* ------------------------------- Mazzi -------------------------------- */
  for (const deck of ['chance', 'community'] as const) {
    const deckIds = state.decks[deck];
    expect(Array.isArray(deckIds), `mazzo ${deck}`).toBe(true);
    expect(new Set(deckIds).size, `carte uniche nel mazzo ${deck}`).toBe(deckIds.length);
    for (const id of deckIds) {
      const card = ALL_CARDS.get(id);
      expect(card, `carta ${id} valida`).toBeDefined();
      expect(card!.deck, `carta ${id} nel mazzo corretto`).toBe(deck);
    }
    const inPending = state.pendingCard?.deck === deck ? 1 : 0;
    if (inPending) {
      expect(deckIds, `carta pendente non ancora nel mazzo ${deck}`).not.toContain(
        state.pendingCard!.cardId,
      );
    }
    const heldJail = state.players.reduce((sum, p) => sum + p.jailCards[deck], 0);
    expect(heldJail, `al massimo 1 carta uscita di prigione per ${deck}`).toBeLessThanOrEqual(1);
    expect(
      deckIds.length + inPending + heldJail,
      `conservazione carte ${deck} (mazzo + pendente + jailCards = 16)`,
    ).toBe(16);
    if (heldJail > 0) {
      expect(deckIds, `jailFree ${deck} non è nel mazzo se posseduta`).not.toContain(
        JAIL_FREE_BY_DECK[deck],
      );
      if (inPending) {
        expect(state.pendingCard!.cardId).not.toBe(JAIL_FREE_BY_DECK[deck]);
      }
    }
  }

  /* ------------------------------- Fasi --------------------------------- */
  if (state.phase === 'awaiting_roll' || state.phase === 'awaiting_end_turn') {
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
    expect(state.pendingCard).toBeNull();
    expect(state.debt).toBeNull();
    expect(state.resume ?? null).toBeNull();
    expect(state.debtQueue ?? []).toEqual([]);
  }
  if (state.phase === 'awaiting_end_turn') {
    expect(state.rollAgain, 'rollAgain false in awaiting_end_turn').toBe(false);
  }
  if (state.phase === 'pending_purchase') {
    const pp = state.pendingPurchase;
    expect(pp, 'pendingPurchase presente').not.toBeNull();
    expect(pp!.playerId).toBe(state.activePlayerId);
    expect(deedOf(pp!.spaceIndex).price, 'prezzo offerta = prezzo deed').toBe(pp!.price);
    expect(state.properties[pp!.spaceIndex]!.owner, 'proprietà offerta libera').toBeNull();
    expect(state.pendingCard).toBeNull();
    expect(state.debt).toBeNull();
    expect(state.auction).toBeNull();
  }
  if (state.phase === 'auction') {
    const a = state.auction;
    expect(a, 'auction presente').not.toBeNull();
    expect(deedOf(a!.spaceIndex).price).toBeGreaterThan(0);
    expect(state.properties[a!.spaceIndex]!.owner, 'proprietà in asta libera').toBeNull();
    for (const id of [...a!.activeBidders, ...a!.passed]) {
      expect(playerIdSet.has(id), `offerente ${id} valido`).toBe(true);
    }
    for (const id of a!.activeBidders) {
      expect(getPlayer(state, id).bankrupt, `offerente ${id} non fallito`).toBe(false);
      expect(a!.passed, `offerente attivo ${id} non in passed`).not.toContain(id);
    }
    expect(a!.activeBidders.length, 'almeno un offerente attivo in asta').toBeGreaterThan(0);
    expect(a!.minBid).toBeGreaterThan(0);
    if (a!.highestBidder !== null) {
      expect(a!.activeBidders, 'miglior offerente in activeBidders').toContain(a!.highestBidder);
      expect(a!.highestBid).toBeGreaterThanOrEqual(1);
      expect(a!.highestBid, 'offerta <= cash offerente').toBeLessThanOrEqual(
        getPlayer(state, a!.highestBidder).cash,
      );
      expect(a!.minBid).toBeGreaterThan(a!.highestBid);
    } else {
      expect(a!.highestBid).toBe(0);
    }
    expect(state.pendingPurchase).toBeNull();
    expect(state.pendingCard).toBeNull();
    expect(state.debt).toBeNull();
  }
  if (state.phase === 'pending_card') {
    const pc = state.pendingCard;
    expect(pc, 'pendingCard presente').not.toBeNull();
    expect(pc!.playerId).toBe(state.activePlayerId);
    const card = ALL_CARDS.get(pc!.cardId);
    expect(card, `carta pendente ${pc!.cardId} valida`).toBeDefined();
    expect(card!.deck, 'deck carta pendente').toBe(pc!.deck);
    expect(pc!.text).toBe(card!.text);
    expect(pc!.effect).toEqual(card!.effect);
    expect(state.debt).toBeNull();
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
  }
  if (state.phase === 'pending_debt') {
    const d = state.debt;
    expect(d, 'debt presente').not.toBeNull();
    expect(playerIdSet.has(d!.debtorId), 'debitore valido').toBe(true);
    expect(getPlayer(state, d!.debtorId).bankrupt, 'debitore non fallito').toBe(false);
    expect(Number.isInteger(d!.amount)).toBe(true);
    expect(d!.amount, 'importo debito > 0').toBeGreaterThan(0);
    if (d!.creditorId !== 'bank') {
      expect(playerIdSet.has(d!.creditorId), 'creditore valido').toBe(true);
      expect(getPlayer(state, d!.creditorId).bankrupt, 'creditore non fallito').toBe(false);
      expect(d!.creditorId, 'creditore diverso dal debitore').not.toBe(d!.debtorId);
    }
    expect(['rent', 'tax', 'repairs', 'card', 'jailFine', 'other']).toContain(d!.reason);
    for (const item of state.debtQueue ?? []) {
      expect(playerIdSet.has(item.debtorId), 'debitore in coda valido').toBe(true);
      expect(getPlayer(state, item.debtorId).bankrupt, 'debitore in coda non fallito').toBe(false);
      expect(item.amount).toBeGreaterThan(0);
      expect(item.creditorId).not.toBe(item.debtorId);
      expect(playerIdSet.has(item.creditorId)).toBe(true);
    }
    expect(state.pendingCard).toBeNull();
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
  }
  if (state.phase === 'game_over') {
    expect(state.debt).toBeNull();
    expect(state.resume ?? null).toBeNull();
    expect(state.debtQueue ?? []).toEqual([]);
    expect(state.pendingCard).toBeNull();
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
  }

  /* ------------------------------ Scambi -------------------------------- */
  const tradeIds = new Set<string>();
  for (const trade of state.trades) {
    expect(tradeIds.has(trade.id), `id scambio univoco ${trade.id}`).toBe(false);
    tradeIds.add(trade.id);
    expect(playerIdSet.has(trade.fromPlayerId)).toBe(true);
    expect(playerIdSet.has(trade.toPlayerId)).toBe(true);
    expect(trade.fromPlayerId).not.toBe(trade.toPlayerId);
    for (const bundle of [trade.give, trade.receive]) {
      expect(Number.isInteger(bundle.cash)).toBe(true);
      expect(bundle.cash).toBeGreaterThanOrEqual(0);
      expect(Number.isInteger(bundle.jailCards)).toBe(true);
      expect(bundle.jailCards).toBeGreaterThanOrEqual(0);
      expect(bundle.jailCards).toBeLessThanOrEqual(2);
      expect(new Set(bundle.propertyIds).size, 'proprietà uniche nello scambio').toBe(
        bundle.propertyIds.length,
      );
      for (const idx of bundle.propertyIds) {
        expect(SPACE_DEED.has(idx), `proprietà ${idx} valida nello scambio`).toBe(true);
      }
    }
    const isEmpty = (b: TradeBundle) =>
      b.cash === 0 && b.propertyIds.length === 0 && b.jailCards === 0;
    expect(isEmpty(trade.give) && isEmpty(trade.receive), 'bundle non entrambi vuoti').toBe(false);
  }

  /* ------------------------------ Net worth ----------------------------- */
  for (const p of state.players) {
    const worth = netWorth(state, p.id, THEME);
    expect(Number.isFinite(worth), `netWorth finito ${p.id}`).toBe(true);
    expect(Number.isInteger(worth), `netWorth intero ${p.id}`).toBe(true);
    expect(worth, `netWorth >= 0 ${p.id}`).toBeGreaterThanOrEqual(0);
    if (p.bankrupt) expect(worth, `netWorth fallito ${p.id}`).toBe(0);
  }

  return housesTotal;
}

/* -------------------------------------------------------------------------- */
/*                      Invarianti su viste, eventi, netWorth                 */
/* -------------------------------------------------------------------------- */

function checkViewsAndEvents(state: GameState, events: GameEvent[]): void {
  const viewers: Array<string | null> = [...state.players.map((p) => p.id), null];
  for (const viewer of viewers) {
    const view: GameView = viewFor(state, viewer);
    assertCleanView(view);
    expect(view.seq, `view.seq === state.seq (${String(viewer)})`).toBe(state.seq);
    expect(view.phase, `view.phase (${String(viewer)})`).toBe(state.phase);
    expect(view.players).toEqual(state.players);
    expect(view.properties).toEqual(state.properties);
    expect(view.trades).toEqual(state.trades);
    expect(view.pot).toBe(state.pot);
    expect(view.buildings).toEqual(state.buildings);
    expect(view.debt).toEqual(state.debt);
    expect(view.activePlayerId).toBe(state.activePlayerId);
    expect(view.turnNumber).toBe(state.turnNumber);
    expect(view.winnerId).toBe(state.winnerId);
    if (state.pendingCard) {
      // La carta pendente è leggibile da tutti i viewer, incluso lo spettatore.
      expect(view.pendingCard).toEqual(state.pendingCard);
    } else {
      expect(view.pendingCard).toBeNull();
    }

    const filtered = filterEventsForViewer(events, viewer);
    expect(filtered, `filterEventsForViewer ${String(viewer)}`).toEqual(events);
    expect(filtered, `copia eventi ${String(viewer)}`).not.toBe(events);
    expect(filtered.filter((e) => e.type === 'CardRevealed')).toEqual(
      events.filter((e) => e.type === 'CardRevealed'),
    );
  }
}

/* -------------------------------------------------------------------------- */
/*                         PRNG del bot (solo test)                           */
/* -------------------------------------------------------------------------- */

function makeRng(seed: number): () => number {
  let state = seed >>> 0;
  return () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let t = state;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
}

/* -------------------------------------------------------------------------- */
/*                       Policy deterministica (senza RNG)                    */
/* -------------------------------------------------------------------------- */

interface BotChoice {
  actor: PlayerId;
  command: GameCommand;
}

function policyAction(state: GameState): BotChoice | null {
  const active = state.players.find((p) => p.id === state.activePlayerId);
  switch (state.phase) {
    case 'game_over':
      return null;
    case 'awaiting_roll': {
      const a = active!;
      if (a.inJail) {
        if (a.jailCards.chance > 0) return { actor: a.id, command: { type: 'USE_JAIL_CARD' } };
        if (a.jailCards.community > 0) return { actor: a.id, command: { type: 'USE_JAIL_CARD' } };
        if (a.cash >= 50 && state.turnNumber % 3 === 0) {
          return { actor: a.id, command: { type: 'PAY_JAIL_FINE' } };
        }
        return { actor: a.id, command: { type: 'ROLL_DICE' } };
      }
      return { actor: a.id, command: { type: 'ROLL_DICE' } };
    }
    case 'awaiting_end_turn': {
      const a = active!;
      return { actor: a.id, command: { type: 'END_TURN' } };
    }
    case 'pending_purchase': {
      const pp = state.pendingPurchase!;
      const p = state.players.find((x) => x.id === pp.playerId)!;
      return {
        actor: p.id,
        command: p.cash >= pp.price ? { type: 'BUY_PROPERTY' } : { type: 'DECLINE_PROPERTY' },
      };
    }
    case 'auction': {
      const a = state.auction!;
      const nonHighest = a.activeBidders.filter((id) => id !== a.highestBidder);
      if (nonHighest.length === 0) return null;
      const actorId = nonHighest[0]!;
      const p = state.players.find((x) => x.id === actorId)!;
      if (a.highestBidder === null) {
        return p.cash >= a.minBid
          ? { actor: actorId, command: { type: 'PLACE_BID', amount: a.minBid } }
          : { actor: actorId, command: { type: 'PASS_BID' } };
      }
      const cap = 40 + a.spaceIndex * 2;
      if (p.cash >= a.minBid && a.minBid <= cap && state.turnNumber % 2 === 0) {
        return { actor: actorId, command: { type: 'PLACE_BID', amount: a.minBid } };
      }
      return { actor: actorId, command: { type: 'PASS_BID' } };
    }
    case 'pending_card': {
      return { actor: state.pendingCard!.playerId, command: { type: 'RESOLVE_CARD' } };
    }
    case 'pending_debt': {
      const d = state.debt!;
      const p = state.players.find((x) => x.id === d.debtorId)!;
      if (p.cash >= d.amount) return { actor: p.id, command: { type: 'PAY_DEBT' } };
      return { actor: p.id, command: { type: 'DECLARE_BANKRUPTCY' } };
    }
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                              Bot casuale fuzz                              */
/* -------------------------------------------------------------------------- */

function chooseFuzzAction(state: GameState, rand: () => number): BotChoice | null {
  const players = state.players;
  const nonBankrupt = players.filter((p) => !p.bankrupt);
  const active = players.find((p) => p.id === state.activePlayerId) ?? nonBankrupt[0]!;
  const pick = <T>(items: T[]): T => items[Math.min(items.length - 1, Math.floor(rand() * items.length))]!;
  const chance = (p: number) => rand() < p;
  const ownedBy = (id: PlayerId) =>
    Object.entries(state.properties)
      .filter(([, prop]) => prop.owner === id)
      .map(([key]) => Number(key));

  const noise = (): BotChoice => {
    const actor = pick(players).id;
    const commands: GameCommand[] = [
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'PAY_DEBT' },
      { type: 'BUY_PROPERTY' },
      { type: 'DECLINE_PROPERTY' },
      { type: 'RESOLVE_CARD' },
      { type: 'PLACE_BID', amount: -5 },
      { type: 'PLACE_BID', amount: 999999 },
      { type: 'PASS_BID' },
      { type: 'BUILD_HOUSE', spaceIndex: 99 },
      { type: 'SELL_HOUSE', spaceIndex: 0 },
      { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 },
      { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 5 },
      { type: 'PAY_JAIL_FINE' },
      { type: 'USE_JAIL_CARD', deck: 'chance' },
      { type: 'DECLARE_BANKRUPTCY' },
      { type: 'CANCEL_TRADE', tradeId: 't999' },
      { type: 'RESPOND_TRADE', tradeId: 't999', accept: true },
      {
        type: 'PROPOSE_TRADE',
        toPlayerId: actor,
        give: { cash: 0, propertyIds: [], jailCards: 0 },
        receive: { cash: 0, propertyIds: [], jailCards: 0 },
      },
    ];
    return { actor, command: pick(commands) };
  };

  const management = (actor: PlayerId): BotChoice | null => {
    const owned = ownedBy(actor);
    if (owned.length === 0) return null;
    const idx = pick(owned);
    const prop = state.properties[idx]!;
    const r = rand();
    if (r < 0.35) return { actor, command: { type: 'BUILD_HOUSE', spaceIndex: idx } };
    if (r < 0.55) return { actor, command: { type: 'SELL_HOUSE', spaceIndex: idx } };
    if (r < 0.78) {
      return {
        actor,
        command: prop.mortgaged
          ? { type: 'UNMORTGAGE_PROPERTY', spaceIndex: idx }
          : { type: 'MORTGAGE_PROPERTY', spaceIndex: idx },
      };
    }
    return {
      actor,
      command: prop.mortgaged
        ? { type: 'UNMORTGAGE_PROPERTY', spaceIndex: idx }
        : { type: 'MORTGAGE_PROPERTY', spaceIndex: idx },
    };
  };

  const maybeTradeProposal = (actor: PlayerId): BotChoice | null => {
    const others = nonBankrupt.filter((p) => p.id !== actor);
    if (others.length === 0 || !chance(0.3)) return null;
    const me = players.find((p) => p.id === actor)!;
    const other = pick(others);
    const myProps = ownedBy(actor);
    const theirProps = ownedBy(other.id);
    const give: TradeBundle = { cash: 0, propertyIds: [], jailCards: 0 };
    const receive: TradeBundle = { cash: 0, propertyIds: [], jailCards: 0 };
    const mode = Math.floor(rand() * 3);
    if (mode === 0 && myProps.length > 0 && theirProps.length > 0) {
      give.propertyIds.push(pick(myProps));
      receive.propertyIds.push(pick(theirProps));
      if (me.cash >= 20 && chance(0.5)) give.cash = 10 + Math.floor(rand() * 5) * 10;
      if (other.cash >= 20 && chance(0.5)) receive.cash = 10 + Math.floor(rand() * 5) * 10;
    } else if (mode === 1 && myProps.length > 0 && other.cash >= 10) {
      give.propertyIds.push(pick(myProps));
      receive.cash = 10 + Math.floor(rand() * 4) * 10;
    } else if (mode === 2 && theirProps.length > 0 && me.cash >= 10) {
      receive.propertyIds.push(pick(theirProps));
      give.cash = 10 + Math.floor(rand() * 4) * 10;
    } else {
      return null;
    }
    if (give.cash > me.cash || receive.cash > other.cash) return null;
    return { actor, command: { type: 'PROPOSE_TRADE', toPlayerId: other.id, give, receive } };
  };

  const maybeTradeResponse = (): BotChoice | null => {
    const canRespond =
      state.phase === 'awaiting_roll' ||
      state.phase === 'awaiting_end_turn' ||
      state.phase === 'pending_purchase' ||
      state.phase === 'pending_debt';
    if (!canRespond || state.trades.length === 0 || !chance(0.18)) return null;
    const trade = pick(state.trades);
    return {
      actor: trade.toPlayerId,
      command: { type: 'RESPOND_TRADE', tradeId: trade.id, accept: chance(0.5) },
    };
  };

  if (state.phase !== 'game_over' && chance(0.05)) return noise();

  const tradeResponse = maybeTradeResponse();
  if (tradeResponse) return tradeResponse;

  switch (state.phase) {
    case 'awaiting_roll': {
      const r = rand();
      if (active.inJail) {
        const cards = active.jailCards.chance + active.jailCards.community;
        if (cards > 0 && r < 0.25) {
          if (active.jailCards.chance > 0 && chance(0.5)) {
            return { actor: active.id, command: { type: 'USE_JAIL_CARD', deck: 'chance' } };
          }
          if (active.jailCards.community > 0) {
            return { actor: active.id, command: { type: 'USE_JAIL_CARD', deck: 'community' } };
          }
          return { actor: active.id, command: { type: 'USE_JAIL_CARD' } };
        }
        if (r < 0.5 && active.cash >= 50) {
          return { actor: active.id, command: { type: 'PAY_JAIL_FINE' } };
        }
        return { actor: active.id, command: { type: 'ROLL_DICE' } };
      }
      if (r < 0.14) {
        const trade = maybeTradeProposal(active.id);
        if (trade) return trade;
      }
      if (r < 0.28) {
        const mgmt = management(active.id);
        if (mgmt) return mgmt;
      }
      return { actor: active.id, command: { type: 'ROLL_DICE' } };
    }
    case 'awaiting_end_turn': {
      const r = rand();
      if (r < 0.2) {
        const mgmt = management(active.id);
        if (mgmt) return mgmt;
      }
      if (r < 0.32) {
        const trade = maybeTradeProposal(active.id);
        if (trade) return trade;
      }
      return { actor: active.id, command: { type: 'END_TURN' } };
    }
    case 'pending_purchase': {
      const pp = state.pendingPurchase!;
      const r = rand();
      if (r < 0.58 && active.cash >= pp.price) {
        return { actor: active.id, command: { type: 'BUY_PROPERTY' } };
      }
      if (r < 0.68) {
        const trade = maybeTradeProposal(active.id);
        if (trade) return trade;
      }
      if (r < 0.78) {
        const mgmt = management(active.id);
        if (mgmt) return mgmt;
      }
      return { actor: active.id, command: { type: 'DECLINE_PROPERTY' } };
    }
    case 'auction': {
      const a = state.auction!;
      const nonHighest = a.activeBidders.filter((id) => id !== a.highestBidder);
      if (nonHighest.length > 0 && chance(0.8)) {
        const actorId = pick(nonHighest);
        const p = players.find((x) => x.id === actorId)!;
        const wantBid = chance(0.45) && p.cash >= a.minBid;
        if (wantBid) {
          let amount = a.minBid;
          if (chance(0.25)) {
            const extra = 10 * Math.floor(rand() * 3);
            if (p.cash >= a.minBid + extra) amount = a.minBid + extra;
          }
          return { actor: actorId, command: { type: 'PLACE_BID', amount } };
        }
        return { actor: actorId, command: { type: 'PASS_BID' } };
      }
      const pool = a.activeBidders.length > 0 ? a.activeBidders : nonBankrupt.map((p) => p.id);
      const actorId = pick(pool);
      return {
        actor: actorId,
        command: chance(0.5) ? { type: 'PASS_BID' } : { type: 'PLACE_BID', amount: a.minBid },
      };
    }
    case 'pending_card': {
      return { actor: state.pendingCard!.playerId, command: { type: 'RESOLVE_CARD' } };
    }
    case 'pending_debt': {
      const d = state.debt!;
      const debtor = players.find((p) => p.id === d.debtorId)!;
      if (debtor.cash >= d.amount) {
        const r = rand();
        if (r < 0.8) return { actor: debtor.id, command: { type: 'PAY_DEBT' } };
        if (r < 0.9) {
          const trade = maybeTradeProposal(debtor.id);
          if (trade) return trade;
        }
        return { actor: debtor.id, command: { type: 'DECLARE_BANKRUPTCY' } };
      }
      const owned = ownedBy(debtor.id);
      const sellable = owned.filter((idx) => state.properties[idx]!.houses > 0);
      const mortgageable = owned.filter((idx) => !state.properties[idx]!.mortgaged);
      if (chance(0.22) || (sellable.length === 0 && mortgageable.length === 0)) {
        return { actor: debtor.id, command: { type: 'DECLARE_BANKRUPTCY' } };
      }
      if (sellable.length > 0 && (chance(0.5) || mortgageable.length === 0)) {
        return { actor: debtor.id, command: { type: 'SELL_HOUSE', spaceIndex: pick(sellable) } };
      }
      if (mortgageable.length > 0) {
        return {
          actor: debtor.id,
          command: { type: 'MORTGAGE_PROPERTY', spaceIndex: pick(mortgageable) },
        };
      }
      return { actor: debtor.id, command: { type: 'DECLARE_BANKRUPTCY' } };
    }
    case 'game_over':
      return noise();
    default:
      return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Test                                     */
/* -------------------------------------------------------------------------- */

describe('Determinismo', () => {
  it('stesso seed e stessi comandi producono stati ed eventi identici a ogni passo', () => {
    const runOptions: Partial<RoomOptions> = {
      startingCash: 1500,
      auction: true,
      freeParkingJackpot: true,
      doubleGoSalary: true,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    };
    const first = startGame({ players: 3, seed: 'determinismo-1', options: runOptions });
    const second = startGame({ players: 3, seed: 'determinismo-1', options: runOptions });
    expect(first.state).toEqual(second.state);
    expect(first.events).toEqual(second.events);

    let a = first.state;
    let b = second.state;
    let steps = 0;
    const maxSteps = 400;
    for (; steps < maxSteps; steps++) {
      if (a.phase === 'game_over') break;
      const action = policyAction(a);
      if (!action) break;
      expect(policyAction(b), `stessa decisione al passo ${steps}`).toEqual(action);
      const snapshotA = clone(a);
      const resA = applyCommand(a, action.actor, action.command, THEME);
      const resB = applyCommand(b, action.actor, action.command, THEME);
      expect(a, 'applyCommand puro su A').toEqual(snapshotA);
      expect(resB, `risultato identico al passo ${steps} (${action.command.type})`).toEqual(resA);
      if (!resA.ok) {
        throw new Error(
          `La policy deterministica ha prodotto un comando rifiutato al passo ${steps}: ${action.command.type} -> ${resA.code} (${resA.message})`,
        );
      }
      if (!resB.ok) {
        throw new Error(
          `La seconda partita ha rifiutato il comando al passo ${steps}: ${action.command.type} -> ${resB.code}`,
        );
      }
      a = resA.state;
      b = resB.state;
      expect(b, `stato identico al passo ${steps}`).toEqual(a);
    }
    expect(steps, 'numero di passi simulati').toBeGreaterThan(20);
    expect(a).toEqual(b);
  });

  it('seed diversi producono stati iniziali diversi (mazzi e/o giocatore attivo)', () => {
    const a = startGame({ players: 3, seed: 'determinismo-A', options: { startingCash: 1200 } }).state;
    const b = startGame({ players: 3, seed: 'determinismo-B', options: { startingCash: 1200 } }).state;
    expect(a).not.toEqual(b);
    expect(a.gameId).toBe(b.gameId);
  });
});

interface FuzzScenario {
  seed: string;
  players: number;
  options: Partial<RoomOptions>;
  botSeed: number;
  steps: number;
}

const FUZZ_SCENARIOS: FuzzScenario[] = [
  {
    seed: 'fuzz-1',
    players: 2,
    options: {
      startingCash: 900,
      auction: true,
      freeParkingJackpot: true,
      doubleGoSalary: true,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    },
    botSeed: 101,
    steps: 340,
  },
  {
    seed: 'fuzz-2',
    players: 3,
    options: {
      startingCash: 700,
      auction: true,
      freeParkingJackpot: false,
      doubleGoSalary: false,
      auctionStartBid: 10,
      auctionMinIncrement: 1,
    },
    botSeed: 202,
    steps: 360,
  },
  {
    seed: 'fuzz-3',
    players: 4,
    options: {
      startingCash: 800,
      auction: false,
      freeParkingJackpot: true,
      doubleGoSalary: true,
      auctionStartBid: 20,
      auctionMinIncrement: 10,
    },
    botSeed: 303,
    steps: 380,
  },
  {
    seed: 'fuzz-4',
    players: 3,
    options: {
      startingCash: 500,
      auction: true,
      freeParkingJackpot: false,
      doubleGoSalary: false,
      unlimitedBuildings: true,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    },
    botSeed: 404,
    steps: 320,
  },
  {
    seed: 'fuzz-5',
    players: 2,
    options: {
      startingCash: 600,
      auction: false,
      freeParkingJackpot: false,
      doubleGoSalary: true,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    },
    botSeed: 505,
    steps: 300,
  },
  {
    seed: 'fuzz-6',
    players: 4,
    options: {
      startingCash: 1000,
      auction: true,
      freeParkingJackpot: true,
      doubleGoSalary: false,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    },
    botSeed: 606,
    steps: 400,
  },
  {
    seed: 'fuzz-7',
    players: 8,
    options: {
      startingCash: 1200,
      auction: true,
      freeParkingJackpot: false,
      doubleGoSalary: true,
      auctionStartBid: 10,
      auctionMinIncrement: 5,
    },
    botSeed: 707,
    steps: 220,
  },
  {
    seed: 'fuzz-8',
    players: 3,
    options: {
      startingCash: 650,
      auction: true,
      freeParkingJackpot: true,
      doubleGoSalary: true,
      auctionStartBid: 15,
      auctionMinIncrement: 5,
      unlimitedBuildings: true,
    },
    botSeed: 808,
    steps: 300,
  },
];

describe('Invarianza e fuzz test', () => {
  it(
    'bot casuale su più scenari: cash, proprietà, edifici, scorte, fasi, viste ed eventi restano coerenti',
    () => {
    const stats = {
      ok: 0,
      err: 0,
      cards: 0,
      auctions: 0,
      debts: 0,
      builds: 0,
      trades: 0,
      gameOvers: 0,
      jailReleases: 0,
      purchases: 0,
    };

    for (const scenario of FUZZ_SCENARIOS) {
      const rand = makeRng(scenario.botSeed);
      const unlimited = scenario.options.unlimitedBuildings === true;
      const created = startGame({
        players: scenario.players,
        seed: scenario.seed,
        options: scenario.options,
      });
      let state = created.state;
      let housesTotal = checkInvariants(state, unlimited);
      checkViewsAndEvents(state, created.events);

      let overSteps = 0;
      for (let step = 0; step < scenario.steps; step++) {
        const label = `${scenario.seed} passo ${step}`;
        if (state.phase === 'game_over') {
          overSteps++;
          if (overSteps > 3) break;
        }
        const choice = chooseFuzzAction(state, rand);
        if (!choice) break;

        const before = state;
        const snapshot = clone(state);
        const res = applyCommand(state, choice.actor, choice.command, THEME);
        expect(state, `${label}: applyCommand non muta lo stato di input`).toEqual(snapshot);

        if (res.ok) {
          stats.ok++;
          let expectedSeq = before.seq;
          for (const ev of res.events) {
            expectedSeq++;
            expect(ev.seq, `${label}: seq evento ${ev.type}`).toBe(expectedSeq);
          }
          expect(res.state.seq, `${label}: state.seq = ultimo seq`).toBe(expectedSeq);
          expect(res.state, `${label}: nuovo oggetto stato`).not.toBe(before);

          state = res.state;
          housesTotal = checkInvariants(state, unlimited, {
            housesTotal,
            actor: choice.actor,
            command: choice.command,
          });
          checkViewsAndEvents(state, res.events);

          const types = res.events.map((e) => e.type);
          if (types.includes('CardDrawn')) stats.cards++;
          if (types.includes('AuctionEnded')) stats.auctions++;
          if (types.includes('DebtStarted')) stats.debts++;
          if (types.includes('BuildingBuilt')) stats.builds++;
          if (types.includes('TradeAccepted')) stats.trades++;
          if (types.includes('GameEnded')) stats.gameOvers++;
          if (types.includes('JailRelease')) stats.jailReleases++;
          if (types.includes('PropertyBought')) stats.purchases++;
          if (state.phase === 'game_over') {
            expect(
              before.phase === 'game_over' || types.includes('GameEnded'),
              `${label}: game_over compare solo con GameEnded`,
            ).toBe(true);
          }
        } else {
          stats.err++;
          expect(typeof res.code, `${label}: codice errore stringa`).toBe('string');
          expect(res.code, `${label}: codice errore MAIUSCOLO (${res.code})`).toMatch(
            /^[A-Z][A-Z0-9_]*$/,
          );
          expect(typeof res.message).toBe('string');
          expect(res.message.length).toBeGreaterThan(0);
          expect(state, `${label}: stato intatto dopo errore ${res.code}`).toEqual(snapshot);
        }
      }
    }

    // Sanità del fuzz: i comandi legali sono stati eseguiti in quantità e almeno un comando è stato rifiutato.
    expect(stats.ok, 'comandi riusciti nel fuzz').toBeGreaterThan(100);
    expect(stats.err, 'comandi rifiutati nel fuzz').toBeGreaterThan(0);
    // Copertura minima attesa dagli scenari (deterministica: seed fissi).
    expect(stats.purchases, 'acquisti').toBeGreaterThan(0);
    expect(stats.cards, 'pescate di carte').toBeGreaterThan(0);
    expect(stats.debts, 'debiti avviati').toBeGreaterThan(0);
    },
    180_000,
  );

  it('un bot aggressivo porta almeno una partita a game_over senza violare gli invarianti', () => {
    // 2 giocatori con poco cash (seed scelto per colpire presto una tassa): rifiutano gli acquisti
    // e dichiarano bancarotta al primo debito.
    const state0 = startGame({
      players: 2,
      seed: 'aggr-50-8',
      options: { startingCash: 50, auction: false },
    }).state;
    let state = state0;
    let housesTotal = checkInvariants(state, false);
    let ended = false;
    for (let step = 0; step < 500 && !ended; step++) {
      let command: BotChoice | null = null;
      const active = state.players.find((p) => p.id === state.activePlayerId)!;
      if (state.phase === 'awaiting_roll') command = { actor: active.id, command: { type: 'ROLL_DICE' } };
      else if (state.phase === 'awaiting_end_turn') command = { actor: active.id, command: { type: 'END_TURN' } };
      else if (state.phase === 'pending_purchase') command = { actor: active.id, command: { type: 'DECLINE_PROPERTY' } };
      else if (state.phase === 'pending_card') command = { actor: active.id, command: { type: 'RESOLVE_CARD' } };
      else if (state.phase === 'pending_debt') {
        command = { actor: state.debt!.debtorId, command: { type: 'DECLARE_BANKRUPTCY' } };
      } else if (state.phase === 'auction') {
        const a = state.auction!;
        const actorId = a.activeBidders[0]!;
        command = { actor: actorId, command: { type: 'PASS_BID' } };
      } else break;
      const before = state;
      const res = applyCommand(state, command.actor, command.command, THEME);
      if (!res.ok) {
        // Un passaggio in asta potrebbe essere rifiutato se non ci sono più offerenti attivi: in tal caso ignoriamo.
        break;
      }
      state = res.state;
      housesTotal = checkInvariants(state, false, { housesTotal, actor: command.actor, command: command.command });
      checkViewsAndEvents(state, res.events);
      if (res.events.some((e) => e.type === 'GameEnded')) {
        ended = true;
        expect(state.phase).toBe('game_over');
        expect(state.winnerId).not.toBeNull();
      }
      if (before === state) break;
    }
    expect(ended, 'la partita deve terminare con GameEnded').toBe(true);
    expect(state.phase).toBe('game_over');
    expect(state.players.filter((p) => !p.bankrupt)).toHaveLength(1);
  });
});
