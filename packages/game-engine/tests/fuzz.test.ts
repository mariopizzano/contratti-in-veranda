import { describe, expect, it } from 'vitest';
import type { GameCommand, GameEvent, GameState, Theme } from '@monopoly/protocol';
import { applyCommand, viewFor, withdrawPlayer } from '../src/index';
import { hashSeed, nextRandom } from '../src/rng';
import { makeGame, makePlayers, makeOptions, makeTheme, P1 } from './fixture';
import { createGame } from '../src/index';

function makeRng(seed: string) {
  let s = hashSeed(seed);
  return () => {
    const step = nextRandom(s);
    s = step.state;
    return step.value;
  };
}

function pick<T>(rnd: () => number, arr: T[]): T {
  return arr[Math.floor(rnd() * arr.length)];
}

function playerOf(state: GameState, id: string) {
  return state.players.find((p) => p.id === id)!;
}

function randomPropertyAction(state: GameState, theme: Theme, playerId: string, rnd: () => number, debtMode = false): GameCommand | null {
  const owned = Object.entries(state.properties)
    .filter(([, prop]) => prop.owner === playerId)
    .map(([key]) => Number(key));
  if (owned.length === 0) return null;
  const spaceIndex = pick(rnd, owned);
  const actions: GameCommand['type'][] = debtMode
    ? ['SELL_HOUSE', 'MORTGAGE_PROPERTY']
    : ['BUILD_HOUSE', 'SELL_HOUSE', 'MORTGAGE_PROPERTY', 'UNMORTGAGE_PROPERTY'];
  const type = pick(rnd, actions) as 'BUILD_HOUSE' | 'SELL_HOUSE' | 'MORTGAGE_PROPERTY' | 'UNMORTGAGE_PROPERTY';
  return { type, spaceIndex };
}

function chooseBotCommand(state: GameState, theme: Theme, rnd: () => number): { playerId: string; command: GameCommand; expectOk: boolean } {
  const active = state.activePlayerId;
  const activeP = playerOf(state, active);
  const others = state.players.filter((p) => p.id !== active && !p.bankrupt);

  switch (state.phase) {
    case 'awaiting_roll': {
      if (activeP.inJail) {
        const r = rnd();
        if (r < 0.2 && activeP.cash >= 50) return { playerId: active, command: { type: 'PAY_JAIL_FINE' }, expectOk: true };
        if (r < 0.4 && activeP.jailCards.chance + activeP.jailCards.community > 0) {
          return { playerId: active, command: { type: 'USE_JAIL_CARD' }, expectOk: true };
        }
        return { playerId: active, command: { type: 'ROLL_DICE' }, expectOk: true };
      }
      const r = rnd();
      if (r < 0.12) {
        const cmd = randomPropertyAction(state, theme, active, rnd);
        if (cmd) return { playerId: active, command: cmd, expectOk: false };
      }
      if (r < 0.2 && others.length > 0 && activeP.cash >= 20) {
        const to = pick(rnd, others);
        return {
          playerId: active,
          command: {
            type: 'PROPOSE_TRADE',
            toPlayerId: to.id,
            give: { cash: 20, propertyIds: [], jailCards: 0 },
            receive: { cash: 0, propertyIds: [], jailCards: 0 },
          },
          expectOk: true,
        };
      }
      if (r < 0.24 && state.trades.length > 0) {
        const t = pick(rnd, state.trades);
        if (t.toPlayerId !== active) {
          return { playerId: t.toPlayerId, command: { type: 'RESPOND_TRADE', tradeId: t.id, accept: rnd() < 0.5 }, expectOk: false };
        }
      }
      return { playerId: active, command: { type: 'ROLL_DICE' }, expectOk: true };
    }
    case 'awaiting_end_turn': {
      const r = rnd();
      if (r < 0.3) {
        const cmd = randomPropertyAction(state, theme, active, rnd);
        if (cmd) return { playerId: active, command: cmd, expectOk: false };
      }
      if (r < 0.4 && state.trades.length > 0) {
        const t = pick(rnd, state.trades);
        if (t.toPlayerId !== active) {
          return { playerId: t.toPlayerId, command: { type: 'RESPOND_TRADE', tradeId: t.id, accept: rnd() < 0.5 }, expectOk: false };
        }
      }
      return { playerId: active, command: { type: 'END_TURN' }, expectOk: true };
    }
    case 'pending_purchase': {
      const pp = state.pendingPurchase!;
      if (activeP.cash >= pp.price && rnd() < 0.65) {
        return { playerId: active, command: { type: 'BUY_PROPERTY' }, expectOk: true };
      }
      return { playerId: active, command: { type: 'DECLINE_PROPERTY' }, expectOk: true };
    }
    case 'auction': {
      const a = state.auction!;
      const candidates = a.activeBidders.filter((id) => id !== a.highestBidder);
      if (candidates.length === 0) throw new Error('asta chiusa ma ancora in fase auction');
      const bidderId = pick(rnd, candidates);
      const bidder = playerOf(state, bidderId);
      if (bidder.cash >= a.minBid && rnd() < 0.65) {
        const maxExtra = Math.floor(rnd() * 4);
        const amount = Math.min(bidder.cash, a.minBid + maxExtra * state.options.auctionMinIncrement);
        if (amount >= a.minBid) {
          return { playerId: bidderId, command: { type: 'PLACE_BID', amount }, expectOk: true };
        }
      }
      return { playerId: bidderId, command: { type: 'PASS_BID' }, expectOk: true };
    }
    case 'pending_card':
      return { playerId: active, command: { type: 'RESOLVE_CARD' }, expectOk: true };
    case 'pending_debt': {
      const d = state.debt!;
      const debtor = playerOf(state, d.debtorId);
      if (debtor.cash >= d.amount) {
        return { playerId: d.debtorId, command: { type: 'PAY_DEBT' }, expectOk: true };
      }
      if (rnd() < 0.75) {
        const cmd = randomPropertyAction(state, theme, d.debtorId, rnd, true);
        if (cmd) return { playerId: d.debtorId, command: cmd, expectOk: false };
      }
      return { playerId: d.debtorId, command: { type: 'DECLARE_BANKRUPTCY' }, expectOk: true };
    }
    default:
      throw new Error(`fase inattesa ${state.phase}`);
  }
}

function invariant(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(`Invariante violata: ${message}`);
}

function checkInvariants(state: GameState, theme: Theme, prevSeq: number, events: GameEvent[]): void {
  // seq
  let expected = prevSeq;
  for (const ev of events) {
    expected += 1;
    invariant(ev.seq === expected, `seq evento ${ev.seq} atteso ${expected}`);
  }
  invariant(state.seq === expected, `state.seq ${state.seq} atteso ${expected}`);

  const ids = new Set(state.players.map((p) => p.id));
  for (const p of state.players) {
    invariant(Number.isInteger(p.cash) && p.cash >= 0, `cash non valido per ${p.id}: ${p.cash}`);
    invariant(p.position >= 0 && p.position < 40, `posizione non valida per ${p.id}: ${p.position}`);
    invariant(p.jailTurns >= 0 && p.jailTurns <= 2, `jailTurns non valido per ${p.id}: ${p.jailTurns}`);
    invariant(p.jailCards.chance >= 0 && p.jailCards.community >= 0, `jailCards negativo per ${p.id}`);
    if (p.bankrupt) {
      invariant(p.cash === 0, `fallito ${p.id} con cash ${p.cash}`);
      invariant(!p.inJail, `fallito ${p.id} ancora in prigione`);
    }
  }
  invariant(ids.has(state.activePlayerId), `activePlayerId ${state.activePlayerId} inesistente`);
  if (state.phase !== 'game_over') {
    invariant(!playerOf(state, state.activePlayerId).bankrupt, 'giocatore attivo fallito');
  }
  invariant(state.pot >= 0, `pot negativo: ${state.pot}`);
  invariant(state.buildings.houses >= 0 && state.buildings.houses <= 32, `case banca: ${state.buildings.houses}`);
  invariant(state.buildings.hotels >= 0 && state.buildings.hotels <= 12, `alberghi banca: ${state.buildings.hotels}`);

  // pending states coerenti con la fase
  invariant((state.pendingCard !== null) === (state.phase === 'pending_card'), 'pendingCard/fase incoerenti');
  invariant((state.pendingPurchase !== null) === (state.phase === 'pending_purchase'), 'pendingPurchase/fase incoerenti');
  invariant((state.auction !== null) === (state.phase === 'auction'), 'auction/fase incoerenti');
  invariant((state.debt !== null) === (state.phase === 'pending_debt'), 'debt/fase incoerenti');
  if (state.phase === 'game_over') {
    invariant(state.winnerId !== null, 'game_over senza winnerId');
    invariant(state.pendingPurchase === null && state.auction === null && state.pendingCard === null && state.debt === null, 'stati pendenti in game_over');
  } else {
    invariant(state.winnerId === null, 'winnerId prima di game_over');
  }

  // proprietà e scorte
  let boardHotels = 0;
  for (const [key, prop] of Object.entries(state.properties)) {
    const index = Number(key);
    const space = theme.spaces[index];
    invariant(space.deed !== undefined, `proprietà ${index} senza deed`);
    if (prop.owner !== null) invariant(ids.has(prop.owner), `proprietario inesistente per ${index}`);
    invariant(prop.houses >= 0 && prop.houses <= 5, `livello non valido per ${index}: ${prop.houses}`);
    if (prop.owner === null) invariant(prop.houses === 0, `proprietà ${index} della banca con edifici`);
    if (prop.houses > 0) {
      invariant(!prop.mortgaged, `proprietà ${index} con edifici e ipotecata`);
      invariant(space.type === 'street', `edifici su casella non strada ${index}`);
      boardHotels += prop.houses === 5 ? 1 : 0;
      for (const s of theme.spaces) {
        if (s.type === 'street' && s.group === space.group) {
          const gp = state.properties[s.index];
          invariant(gp.owner === prop.owner, `gruppo ${space.group} non completo per edifici su ${index}`);
          invariant(!gp.mortgaged, `gruppo ${space.group} con ipoteca ed edifici su ${index}`);
        }
      }
    }
  }
  invariant(state.buildings.hotels + boardHotels <= 12, `alberghi totali > 12: ${state.buildings.hotels + boardHotels}`);

  // carte: i jailFree sono conservati tra mazzo, giocatori e carta pendente
  for (const deck of ['chance', 'community'] as const) {
    const deckIds = state.decks[deck];
    invariant(new Set(deckIds).size === deckIds.length, `carte duplicate nel mazzo ${deck}`);
    const allIds = new Set(theme.cards[deck].map((c) => c.id));
    for (const id of deckIds) invariant(allIds.has(id), `carta sconosciuta ${id} nel mazzo ${deck}`);
    const jailFreeIds = theme.cards[deck].filter((c) => c.effect.type === 'jailFree').map((c) => c.id);
    const inDeck = deckIds.filter((id) => jailFreeIds.includes(id)).length;
    const held = state.players.reduce((sum, p) => sum + p.jailCards[deck], 0);
    const pending = state.pendingCard && state.pendingCard.deck === deck && jailFreeIds.includes(state.pendingCard.cardId) ? 1 : 0;
    invariant(inDeck + held + pending === jailFreeIds.length, `jailFree ${deck} non conservati: ${inDeck}+${held}+${pending} != ${jailFreeIds.length}`);
  }

  // vista pubblica: nessun campo interno, carta pendente visibile anche allo spettatore
  const view = viewFor(state, null) as unknown as Record<string, unknown>;
  invariant(!('decks' in view) && !('rngState' in view) && !('resume' in view) && !('debtQueue' in view), 'view espone campi interni');
  if (state.pendingCard) {
    const pc = view.pendingCard as { cardId: string | null; text: string | null; effect: unknown };
    invariant(
      pc.cardId === state.pendingCard.cardId &&
        pc.text === state.pendingCard.text &&
        JSON.stringify(pc.effect) === JSON.stringify(state.pendingCard.effect),
      'pendingCard non visibile nella view dello spettatore',
    );
  }
}

function checkWithdrawn(state: GameState, id: string): void {
  const player = playerOf(state, id);
  invariant(player.bankrupt && player.cash === 0, 'ritirato ancora in gioco');
  invariant(Object.values(state.properties).every((p) => p.owner !== id), 'il ritirato possiede ancora proprietà');
  invariant(state.trades.every((t) => t.fromPlayerId !== id && t.toPlayerId !== id), 'scambi del ritirato ancora aperti');
  invariant(!state.auction?.activeBidders.includes(id) && state.auction?.highestBidder !== id, 'ritirato ancora in asta');
  invariant(state.debt?.debtorId !== id && state.debt?.creditorId !== id, 'debito del ritirato ancora aperto');
}

describe('fuzz deterministico: invarianti su molte partite', () => {
  it('10 partite casuali (2..5 giocatori) senza violazioni di invarianti', () => {
    const theme = makeTheme();
    let totalCommands = 0;
    let totalOk = 0;

    for (let g = 0; g < 10; g++) {
      const playerCount = 2 + (g % 4);
      const rnd = makeRng(`fuzz-game-${g}`);
      const options = makeOptions({
        startingCash: 800 + (g % 3) * 200,
        auction: g % 5 !== 0,
        freeParkingJackpot: g % 2 === 0,
        doubleGoSalary: g % 3 === 0,
        unlimitedBuildings: g % 7 === 0,
        auctionStartBid: 10,
        auctionMinIncrement: 5,
      });
      const { state: initial, events: initialEvents } = createGame({
        gameId: `fuzz-${g}`,
        theme,
        options,
        players: makePlayers(playerCount),
        seed: `seed-${g}`,
      });
      let state = initial;
      checkInvariants(state, theme, 0, initialEvents);

      for (let step = 0; step < 200 && state.phase !== 'game_over'; step++) {
        const { playerId, command, expectOk } = chooseBotCommand(state, theme, rnd);
        const prevSeq = state.seq;
        const before = JSON.stringify(state);
        const res = applyCommand(state, playerId, command, theme);
        totalCommands += 1;
        if (expectOk) {
          if (!res.ok) {
            throw new Error(
              `comando bot fallito (game ${g}, step ${step}): ${command.type} -> ${res.code} ${res.message}\nstate: ${before}`,
            );
          }
        }
        if (!res.ok) {
          invariant(JSON.stringify(state) === before, 'stato mutato su comando fallito');
          continue;
        }
        totalOk += 1;
        invariant(JSON.stringify(state) === before, 'stato di input mutato'); // purezza
        checkInvariants(res.state, theme, prevSeq, res.events);
        state = res.state;
      }
    }

    expect(totalCommands).toBeGreaterThan(500);
    expect(totalOk).toBeGreaterThan(300);
  }, 20_000);

  it('ritiri casuali in ogni fase: nessuna partita resta bloccata o incoerente', () => {
    const theme = makeTheme();
    const phases = new Set<string>();
    let withdrawals = 0;
    for (let g = 0; g < 150; g++) {
      const rnd = makeRng(`withdraw-${g}`);
      let { state } = createGame({
        gameId: `w-${g}`,
        theme,
        options: makeOptions({ startingCash: 300 + (g % 4) * 300, auction: g % 5 !== 0 }),
        players: makePlayers(3 + (g % 3)),
        seed: `w-seed-${g}`,
      });
      for (let step = 0; step < 250 && state.phase !== 'game_over'; step++) {
        const prevSeq = state.seq;
        // Le fasi rare hanno più probabilità di ricevere un ritiro.
        const chance = state.phase === 'pending_debt' || state.phase === 'auction' ? 0.12 : 0.01;
        if (rnd() < chance) {
          const target = pick(rnd, state.players.filter((p) => !p.bankrupt));
          const before = JSON.stringify(state);
          const res = withdrawPlayer(state, target.id, theme);
          if (!res.ok) throw new Error(`ritiro fallito in ${state.phase}: ${res.message}`);
          invariant(JSON.stringify(state) === before, 'stato di input mutato');
          phases.add(state.phase);
          withdrawals += 1;
          checkWithdrawn(res.state, target.id);
          if (res.state.auction && playerOf(res.state, res.state.activePlayerId).bankrupt) {
            // Consentito solo ad asta aperta: il turno passa quando si chiude.
          } else checkInvariants(res.state, theme, prevSeq, res.events);
          state = res.state;
          continue;
        }
        const { playerId, command, expectOk } = chooseBotCommand(state, theme, rnd);
        const res = applyCommand(state, playerId, command, theme);
        if (!res.ok) {
          if (expectOk) throw new Error(`${command.type} in ${state.phase}: ${res.message}`);
          continue;
        }
        if (!res.state.auction) checkInvariants(res.state, theme, prevSeq, res.events);
        state = res.state;
      }
    }
    expect(withdrawals).toBeGreaterThan(100);
    expect([...phases].sort()).toEqual(
      ['auction', 'awaiting_end_turn', 'awaiting_roll', 'pending_card', 'pending_debt', 'pending_purchase'],
    );
  }, 30_000);

  it('partite con seed e comandi identici producono stati identici', () => {
    const theme = makeTheme();
    const options = makeOptions({ freeParkingJackpot: true });
    const run = () => {
      const rnd = makeRng('determinism-fuzz');
      let { state } = createGame({
        gameId: 'det',
        theme,
        options,
        players: makePlayers(4),
        seed: 'det-seed',
      });
      const trace: string[] = [];
      for (let step = 0; step < 150 && state.phase !== 'game_over'; step++) {
        const { playerId, command } = chooseBotCommand(state, theme, rnd);
        const res = applyCommand(state, playerId, command, theme);
        if (res.ok) {
          state = res.state;
          trace.push(JSON.stringify(res.events));
        }
      }
      return { state: JSON.stringify(state), trace };
    };
    const a = run();
    const b = run();
    expect(a.state).toBe(b.state);
    expect(a.trace).toEqual(b.trace);
    expect(a.trace.length).toBeGreaterThan(10);
  });
});
