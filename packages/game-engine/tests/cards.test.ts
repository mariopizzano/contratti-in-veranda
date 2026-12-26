import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState } from '@monopoly/protocol';
import {
  P1,
  P2,
  P3,
  P4,
  expectErr,
  forceDice,
  makeGame,
  ok,
  playerOf,
  setCash,
  setJail,
  setNextCard,
  setOwner,
  setPosition,
  startTurnFor,
  type TestGame,
} from './fixture';
import { filterEventsForViewer, viewFor } from '../src/index';

function types(events: GameEvent[]): string[] {
  return events.map((e) => e.type);
}

/** Atterra sul 7 (Probabilità) da posizione 0 con dadi 2,5 e pesca `cardId`. */
function drawChance(game: TestGame, cardId: string): { state: GameState; rollEvents: GameEvent[] } {
  startTurnFor(game, P1);
  setPosition(game.state, P1, 0);
  setNextCard(game.state, 'chance', cardId);
  forceDice(game.state, 2, 5);
  const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
  expect(res.state.phase).toBe('pending_card');
  return { state: res.state, rollEvents: res.events };
}

/** Atterra sul 17 (Imprevisti) da posizione 10 con dadi 2,5 e pesca `cardId`. */
function drawCommunity(game: TestGame, cardId: string): { state: GameState; rollEvents: GameEvent[] } {
  startTurnFor(game, P1);
  setPosition(game.state, P1, 10);
  setNextCard(game.state, 'community', cardId);
  forceDice(game.state, 2, 5);
  const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
  expect(res.state.phase).toBe('pending_card');
  return { state: res.state, rollEvents: res.events };
}

function resolve(state: GameState, game: TestGame) {
  return ok(state, P1, { type: 'RESOLVE_CARD' }, game.theme);
}

describe('pescata carte e visibilità', () => {
  it('CardDrawn pubblico e senza contenuto, CardRevealed pubblico, pendingCard leggibile da tutti', () => {
    const game = makeGame({}, 3);
    const { state, rollEvents } = drawChance(game, 'ch-08');
    expect(types(rollEvents)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    const drawn = rollEvents[2] as Extract<GameEvent, { type: 'CardDrawn' }>;
    expect(drawn).toMatchObject({ type: 'CardDrawn', playerId: P1, deck: 'chance' });
    expect(Object.keys(drawn).sort()).toEqual(['deck', 'playerId', 'seq', 'type']);
    const revealed = rollEvents[3] as Extract<GameEvent, { type: 'CardRevealed' }>;
    expect(revealed).toMatchObject({
      playerId: P1,
      deck: 'chance',
      cardId: 'ch-08',
      text: 'Carta ch-08',
      effect: { type: 'collect', amount: 50 },
    });
    expect(state.pendingCard).toEqual({
      playerId: P1,
      deck: 'chance',
      cardId: 'ch-08',
      text: 'Carta ch-08',
      effect: { type: 'collect', amount: 50 },
    });
    expect(state.phase).toBe('pending_card');
    // la carta è fuori dal mazzo finché non viene risolta
    expect(state.decks.chance).toHaveLength(15);
    expect(state.decks.chance).not.toContain('ch-08');

    // Vista pubblica
    const own = viewFor(state, P1);
    const other = viewFor(state, P2);
    const spectator = viewFor(state, null);
    expect(own.pendingCard?.cardId).toBe('ch-08');
    for (const view of [own, other, spectator]) {
      expect(view.pendingCard).toEqual({
        playerId: P1,
        deck: 'chance',
        cardId: 'ch-08',
        text: 'Carta ch-08',
        effect: { type: 'collect', amount: 50 },
      });
    }
    expect(JSON.stringify(other)).toContain('ch-08');
    expect(JSON.stringify(other)).toContain('Carta ch-08');
    expect(JSON.stringify(spectator)).toContain('ch-08');
    expect(JSON.stringify(spectator)).toContain('Carta ch-08');

    // Eventi pubblici
    expect(types(filterEventsForViewer(rollEvents, P1))).toEqual(types(rollEvents));
    const filteredOther = filterEventsForViewer(rollEvents, P2);
    expect(types(filteredOther)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(JSON.stringify(filteredOther)).toContain('ch-08');
    expect(JSON.stringify(filteredOther)).toContain('Carta ch-08');
    expect(filteredOther).not.toBe(rollEvents);
    const filteredSpectator = filterEventsForViewer(rollEvents, null);
    expect(types(filteredSpectator)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(JSON.stringify(filteredSpectator)).toContain('ch-08');
    expect(JSON.stringify(filteredSpectator)).toContain('Carta ch-08');
    expect(filteredSpectator).not.toBe(rollEvents);

    // Solo chi pesca può risolvere
    expectErr(state, P2, { type: 'RESOLVE_CARD' }, game.theme, 'NOT_YOUR_TURN');
    const resolved = resolve(state, game);
    expect(types(resolved.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(resolved.events[0]).toMatchObject({
      type: 'CardResolved',
      playerId: P1,
      deck: 'chance',
      cardId: 'ch-08',
      text: 'Carta ch-08',
      effect: { type: 'collect', amount: 50 },
    });
  });

  it('RESOLVE_CARD senza carta pendente: NO_PENDING_CARD', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    expectErr(game.state, P1, { type: 'RESOLVE_CARD' }, game.theme, 'NO_PENDING_CARD');
  });

  it('le carte non jailFree tornano in fondo al mazzo prima degli effetti; ordine del mazzo rispettato', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    const state = game.state;
    setPosition(state, P1, 0);
    // ordine deterministico del mazzo: ch-08, ch-16, poi il resto
    const others = state.decks.chance.filter((id) => id !== 'ch-08' && id !== 'ch-16');
    state.decks.chance = ['ch-08', 'ch-16', ...others];
    forceDice(state, 2, 5);
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.decks.chance[0]).toBe('ch-16');
    expect(roll.state.decks.chance).toHaveLength(15);
    const res = ok(roll.state, P1, { type: 'RESOLVE_CARD' }, game.theme);
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-08');
    expect(res.state.decks.chance[0]).toBe('ch-16');
    expect(res.state.decks.chance).toHaveLength(16);
  });
});

describe('carte: collect, pay, advance', () => {
  it('collect: MoneyTransferred bank→giocatore reason card', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-08');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: 'bank', to: P1, amount: 50, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1550);
    expect(res.state.pendingCard).toBeNull();
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-08');
    expect(res.state.pot).toBe(0);
  });

  it('collect community: cc-03 riscuote 200', () => {
    const game = makeGame();
    const { state } = drawCommunity(game, 'cc-03');
    const res = resolve(state, game);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: 'bank', to: P1, amount: 200, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1700);
    expect(res.state.decks.community[res.state.decks.community.length - 1]).toBe('cc-03');
  });

  it('pay: pagamento diretto alla banca o al piatto con jackpot', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-09');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'bank', amount: 15, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1485);
    expect(res.state.pot).toBe(0);

    const gameJ = makeGame({ freeParkingJackpot: true });
    const { state: sj } = drawChance(gameJ, 'ch-09');
    const rj = resolve(sj, gameJ);
    expect(rj.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'pot', amount: 15, reason: 'card' });
    expect(rj.state.pot).toBe(15);
    expect(playerOf(rj.state, P1).cash).toBe(1485);
  });

  it('pay senza fondi: DebtStarted, carta già in fondo al mazzo, pagamento dopo', () => {
    const game = makeGame({ freeParkingJackpot: true });
    const { state } = drawChance(game, 'ch-09');
    setCash(state, P1, 10);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'DebtStarted']);
    expect(res.events[1]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: 'bank', amount: 15, reason: 'card' });
    expect(res.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 15, reason: 'card', toPot: true });
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-09');
    expect(playerOf(res.state, P1).cash).toBe(10);
    expect(res.state.phase).toBe('pending_debt');

    setCash(res.state, P1, 15);
    const paid = ok(res.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'pot', amount: 15, reason: 'card' });
    expect(paid.state.pot).toBe(15);
    expect(playerOf(paid.state, P1).cash).toBe(0);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('advance senza giro: muove con path, atterra su proprietà libera', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-01'); // avanti fino a 39
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved.from).toBe(7);
    expect(moved.to).toBe(39);
    expect(moved.path).toEqual(Array.from({ length: 32 }, (_, i) => 8 + i));
    expect(moved.passedGo).toBe(false);
    expect(moved.salary).toBe(0);
    expect(moved.reason).toBe('card');
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-01');
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 39, playerId: P1, price: 400 });
    expect(res.state.phase).toBe('pending_purchase');
    expect(playerOf(res.state, P1).cash).toBe(1500);

    const bought = ok(res.state, P1, { type: 'BUY_PROPERTY' }, game.theme);
    expect(bought.state.properties[39].owner).toBe(P1);
    expect(playerOf(bought.state, P1).cash).toBe(1100);
    expect(bought.state.phase).toBe('awaiting_end_turn');
  });

  it('advance con to === from: giro completo di 40 caselle, path di 40 celle e stipendio', () => {
    const game = makeGame();
    // tema derivato: ch-01 porta alla stessa casella (7) -> giro completo
    const theme = JSON.parse(JSON.stringify(game.theme)) as typeof game.theme;
    const card = theme.cards.chance.find((c) => c.id === 'ch-01')!;
    card.effect = { type: 'advance', to: 7 };
    const custom = makeGame({}, 2, 'seed-test', theme);
    startTurnFor(custom, P1);
    setPosition(custom.state, P1, 0);
    setNextCard(custom.state, 'chance', 'ch-01');
    forceDice(custom.state, 2, 5); // 7
    const roll = ok(custom.state, P1, { type: 'ROLL_DICE' }, theme);
    const res = ok(roll.state, P1, { type: 'RESOLVE_CARD' }, theme);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved.from).toBe(7);
    expect(moved.to).toBe(7);
    expect(moved.path).toHaveLength(40);
    expect(moved.path[0]).toBe(8);
    expect(moved.path[39]).toBe(7);
    expect(moved.passedGo).toBe(true);
    expect(moved.salary).toBe(200);
    expect(moved.reason).toBe('card');
    expect(playerOf(res.state, P1).cash).toBe(1700);
    // atterrando di nuovo sulla stessa casella carta si pesca a catena
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(res.state.phase).toBe('pending_card');
    expect(res.state.pendingCard?.deck).toBe('chance');
    expect(res.state.pendingCard?.cardId).not.toBe('ch-01');
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-01');
  });

  it('advance con giro: stipendio (anche doppio atterrando sul VIA) in TokenMoved', () => {
    const game = makeGame({ doubleGoSalary: true });
    const { state } = drawChance(game, 'ch-02'); // avanti fino a 0 (giro completo da 7)
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved']);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved.to).toBe(0);
    expect(moved.passedGo).toBe(true);
    expect(moved.salary).toBe(400);
    expect(moved.path).toEqual(Array.from({ length: 33 }, (_, i) => 8 + i).map((n) => n % 40));
    expect(moved.reason).toBe('card');
    expect(playerOf(res.state, P1).cash).toBe(1900);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('advance con collectGo:false: passedGo true ma salary 0', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-03'); // avanti fino a 5, collectGo false (da 7 fa il giro)
    const res = resolve(state, game);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toMatchObject({ from: 7, to: 5, passedGo: true, salary: 0, reason: 'card' });
    expect(moved.path).toHaveLength(38);
    expect(playerOf(res.state, P1).cash).toBe(1500);
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 5, playerId: P1, price: 200 });
    expect(res.state.phase).toBe('pending_purchase');
  });

  it('advance da casella 36 fa il giro e passa dal VIA con stipendio 200', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 27);
    setNextCard(game.state, 'chance', 'ch-15'); // avanti fino a 12
    forceDice(game.state, 3, 6); // 27 -> 36 Probabilità
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.pendingCard?.cardId).toBe('ch-15');
    const res = resolve(roll.state, game);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved.from).toBe(36);
    expect(moved.to).toBe(12);
    expect(moved.path).toEqual([37, 38, 39, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12]);
    expect(moved.passedGo).toBe(true);
    expect(moved.salary).toBe(200);
    expect(moved.reason).toBe('card');
    expect(playerOf(res.state, P1).cash).toBe(1700);
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 12, playerId: P1, price: 150 });
    expect(res.state.phase).toBe('pending_purchase');
  });

  it('advance fino a 10 (semplice visita) e fino a 30 (Vai in prigione con reason goto)', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-14'); // avanti fino a 10
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved']);
    expect(res.events[1]).toMatchObject({ type: 'TokenMoved', from: 7, to: 10, passedGo: false, salary: 0, reason: 'card' });
    expect(playerOf(res.state, P1).position).toBe(10);
    expect(playerOf(res.state, P1).inJail).toBe(false);
    expect(res.state.phase).toBe('awaiting_end_turn');

    const game2 = makeGame();
    const { state: s2 } = drawCommunity(game2, 'cc-13'); // avanti fino a 30
    const res2 = resolve(s2, game2);
    expect(types(res2.events)).toEqual(['CardResolved', 'TokenMoved', 'Jailed']);
    expect(res2.events[2]).toMatchObject({ type: 'Jailed', playerId: P1, reason: 'goto' });
    expect(playerOf(res2.state, P1)).toMatchObject({ position: 10, inJail: true, jailTurns: 0 });
    expect(res2.state.phase).toBe('awaiting_end_turn');
  });

  it('advance su società di un altro giocatore usa i dadi del tiro corrente (lastRoll)', () => {
    const game = makeGame();
    setOwner(game.state, 12, P2, 0, false);
    const { state } = drawChance(game, 'ch-15'); // avanti fino a 12, dado totale 7
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'RentCharged', 'MoneyTransferred']);
    expect(res.events[2]).toMatchObject({
      type: 'RentCharged',
      payerId: P1,
      ownerId: P2,
      spaceIndex: 12,
      amount: 28,
      diceTotal: 7,
      multiplier: 4,
      fullGroup: false,
    });
    expect(playerOf(res.state, P1).cash).toBe(1472);
    expect(playerOf(res.state, P2).cash).toBe(1528);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });
});

describe('carte: advanceNearest', () => {
  it('stazione libera: TokenMoved con reason card e normale pendingPurchase', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-04'); // prossima stazione da 7 = 15
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(res.events[1]).toMatchObject({
      type: 'TokenMoved',
      from: 7,
      to: 15,
      path: [8, 9, 10, 11, 12, 13, 14, 15],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 15, playerId: P1, price: 200 });
    expect(res.state.phase).toBe('pending_purchase');
  });

  it('stazione di un altro: affitto normale × rentMultiplier (conteggia ipotecate)', () => {
    const game = makeGame();
    setOwner(game.state, 5, P2, 0, true); // ipotecata, conta
    setOwner(game.state, 15, P2, 0, false);
    const { state } = drawChance(game, 'ch-04'); // 7 -> 15
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'RentCharged', 'MoneyTransferred']);
    expect(res.events[2]).toMatchObject({
      type: 'RentCharged',
      payerId: P1,
      ownerId: P2,
      spaceIndex: 15,
      amount: 100, // 2 stazioni: 50 * 2
      multiplier: 2,
      fullGroup: false,
    });
    expect(res.events[2]).not.toHaveProperty('diceTotal');
    expect(playerOf(res.state, P1).cash).toBe(1400);
    expect(playerOf(res.state, P2).cash).toBe(1600);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('stazione: se del giocatore stesso o ipotecata non succede nulla', () => {
    const game = makeGame();
    setOwner(game.state, 15, P1, 0, false);
    const { state } = drawChance(game, 'ch-04');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved']);
    expect(playerOf(res.state, P1).position).toBe(15);

    const game2 = makeGame();
    setOwner(game2.state, 15, P2, 0, true);
    const { state: s2 } = drawChance(game2, 'ch-04');
    const res2 = resolve(s2, game2);
    expect(types(res2.events)).toEqual(['CardResolved', 'TokenMoved']);
  });

  it('stazione con giro: passa dal VIA e riscuote 200', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 27);
    setNextCard(game.state, 'chance', 'ch-04'); // da 36 prossima stazione = 5
    forceDice(game.state, 3, 6); // 27 -> 36
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    const res = resolve(roll.state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toMatchObject({ from: 36, to: 5, passedGo: true, salary: 200, reason: 'card' });
    expect(moved.path).toEqual([37, 38, 39, 0, 1, 2, 3, 4, 5]);
    expect(playerOf(res.state, P1).cash).toBe(1700);
    expect(res.state.pendingPurchase?.spaceIndex).toBe(5);
  });

  it('società libera: normale pendingPurchase', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-05'); // prossima società da 7 = 12
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(res.events[1]).toMatchObject({ type: 'TokenMoved', from: 7, to: 12, path: [8, 9, 10, 11, 12], reason: 'card' });
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 12, playerId: P1, price: 150 });
    expect(res.state.phase).toBe('pending_purchase');
  });

  it('società di un altro: lancia 2 dadi (CardDiceRolled), affitto = totale × rentMultiplier', () => {
    const game = makeGame();
    setOwner(game.state, 12, P2, 0, false); // una sola società, ma il moltiplicatore è quello della carta (10)
    const { state } = drawChance(game, 'ch-05');
    // forza i dadi della carta (prossimi 2 tiri PRNG) a 5 e 6
    forceDice(state, 5, 6);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'CardDiceRolled', 'RentCharged', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'TokenMoved', from: 7, to: 12, reason: 'card' });
    expect(res.events[2]).toMatchObject({ type: 'CardDiceRolled', playerId: P1, dice: [5, 6], total: 11 });
    expect(res.events[3]).toMatchObject({
      type: 'RentCharged',
      payerId: P1,
      ownerId: P2,
      spaceIndex: 12,
      amount: 110,
      diceTotal: 11,
      multiplier: 10,
      fullGroup: false,
    });
    expect(res.events[4]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P2, amount: 110, reason: 'rent' });
    expect(playerOf(res.state, P1).cash).toBe(1390);
    expect(playerOf(res.state, P2).cash).toBe(1610);
    // lastRoll resta quello del tiro del turno
    expect(res.state.lastRoll).toEqual({ dice: [2, 5], total: 7, doubles: false });
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('società ipotecata o propria: nessun affitto e nessun tiro aggiuntivo', () => {
    const game = makeGame();
    setOwner(game.state, 12, P2, 0, true);
    const { state } = drawChance(game, 'ch-05');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved']);
    expect(playerOf(res.state, P1).position).toBe(12);
  });
});

describe('carte: goBack, goToJail, catene', () => {
  it('goBack: torna indietro senza stipendio e atterra (tassa)', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-06'); // da 7 indietro di 3 -> 4 (tassa 200)
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'MoneyTransferred']);
    const moved = res.events[1] as Extract<GameEvent, { type: 'TokenMoved' }>;
    expect(moved).toMatchObject({
      from: 7,
      to: 4,
      path: [6, 5, 4],
      passedGo: false,
      salary: 0,
      reason: 'goBack',
    });
    expect(res.events[2]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'bank', amount: 200, reason: 'tax', spaceIndex: 4 });
    expect(playerOf(res.state, P1).cash).toBe(1300);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('goBack oltre il VIA non dà stipendio', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 30);
    setNextCard(game.state, 'community', 'cc-12'); // indietro di 3 -> 30 (Vai in prigione)
    forceDice(game.state, 1, 2); // 30 -> 33 (Imprevisti)
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.pendingCard?.cardId).toBe('cc-12');
    const res = resolve(roll.state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'Jailed']);
    expect(res.events[1]).toMatchObject({ type: 'TokenMoved', from: 33, to: 30, passedGo: false, salary: 0, reason: 'goBack' });
    expect(res.events[2]).toMatchObject({ type: 'Jailed', reason: 'goto' });
    expect(playerOf(res.state, P1).cash).toBe(1500);
  });

  it('goBack: da 36 a 33 pesca a catena un’altra carta (la prima torna in fondo prima della seconda pescata)', () => {
    const game = makeGame({}, 3);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 27);
    setNextCard(game.state, 'chance', 'ch-06'); // indietro di 3
    // seconda carta in cima al mazzo community
    setNextCard(game.state, 'community', 'cc-15'); // collect 25
    forceDice(game.state, 3, 6); // 27 -> 36 Probabilità
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.pendingCard?.cardId).toBe('ch-06');
    const res = resolve(roll.state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(res.events[1]).toMatchObject({
      type: 'TokenMoved',
      from: 36,
      to: 33,
      path: [35, 34, 33],
      passedGo: false,
      salary: 0,
      reason: 'goBack',
    });
    expect(res.events[2]).toMatchObject({ type: 'CardDrawn', playerId: P1, deck: 'community' });
    expect(res.events[3]).toMatchObject({ type: 'CardRevealed', playerId: P1, deck: 'community', cardId: 'cc-15' });
    expect(res.state.phase).toBe('pending_card');
    expect(res.state.pendingCard).toMatchObject({ playerId: P1, deck: 'community', cardId: 'cc-15' });
    // la prima carta è già tornata in fondo al mazzo chance
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-06');
    expect(res.state.decks.chance).toHaveLength(16);
    // la catena prosegue con la seconda carta
    const res2 = resolve(res.state, game);
    expect(types(res2.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(res2.events[1]).toMatchObject({ type: 'MoneyTransferred', from: 'bank', to: P1, amount: 25, reason: 'card' });
    expect(playerOf(res2.state, P1).cash).toBe(1525);
    expect(res2.state.phase).toBe('awaiting_end_turn');
  });

  it('goToJail: Jailed reason card, nessun TokenMoved, annulla anche i doppi', () => {
    const game = makeGame();
    startTurnFor(game, P1);
    setPosition(game.state, P1, 5);
    setNextCard(game.state, 'chance', 'ch-07');
    forceDice(game.state, 1, 1); // 5 -> 7, doppio
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.doublesCount).toBe(1);
    expect(roll.state.phase).toBe('pending_card');
    const res = resolve(roll.state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'Jailed']);
    expect(res.events[1]).toMatchObject({ type: 'Jailed', playerId: P1, reason: 'card' });
    const p1 = playerOf(res.state, P1);
    expect(p1).toMatchObject({ position: 10, inJail: true, jailTurns: 0 });
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-07');
  });
});

describe('carte: jailFree', () => {
  it('jailFree chance: incrementa jailCards, NON torna nel mazzo finché non usata', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-13');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved']);
    expect(playerOf(res.state, P1).jailCards).toEqual({ chance: 1, community: 0 });
    expect(res.state.decks.chance).toHaveLength(15);
    expect(res.state.decks.chance).not.toContain('ch-13');
    expect(res.state.phase).toBe('awaiting_end_turn');

    // jailFree community
    const game2 = makeGame();
    const { state: s2 } = drawCommunity(game2, 'cc-06');
    const res2 = resolve(s2, game2);
    expect(playerOf(res2.state, P1).jailCards).toEqual({ chance: 0, community: 1 });
    expect(res2.state.decks.community).toHaveLength(15);
    expect(res2.state.decks.community).not.toContain('cc-06');
  });

  it('jailFree poi uso: la carta torna in fondo al mazzo corretto', () => {
    const game = makeGame();
    const { state } = drawChance(game, 'ch-13');
    const res = resolve(state, game);
    const held = res.state;
    startTurnFor({ ...game, state: held }, P1);
    setJail(held, P1);
    const used = ok(held, P1, { type: 'USE_JAIL_CARD' }, game.theme);
    expect(playerOf(used.state, P1).jailCards).toEqual({ chance: 0, community: 0 });
    expect(used.state.decks.chance).toHaveLength(16);
    expect(used.state.decks.chance[used.state.decks.chance.length - 1]).toBe('ch-13');
    expect(playerOf(used.state, P1).inJail).toBe(false);
  });
});

describe('carte: collectEach', () => {
  it('tutti pagano: un MoneyTransferred per ogni altro giocatore non fallito, in ordine di seduta', () => {
    const game = makeGame({ freeParkingJackpot: true }, 4);
    const { state } = drawChance(game, 'ch-10'); // collectEach 10
    playerOf(state, P3).bankrupt = true;
    setCash(state, P2, 10);
    setCash(state, P4, 100);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P2, to: P1, amount: 10, reason: 'card' });
    expect(res.events[2]).toMatchObject({ type: 'MoneyTransferred', from: P4, to: P1, amount: 10, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1500 + 20);
    expect(playerOf(res.state, P2).cash).toBe(0);
    expect(playerOf(res.state, P4).cash).toBe(90);
    expect(playerOf(res.state, P3).cash).toBe(1500); // fallito ignorato
    expect(res.state.pot).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('coda debitori: chi non può pagare finisce in debtQueue; si risolve uno alla volta', () => {
    const game = makeGame({}, 4);
    const { state } = drawChance(game, 'ch-10'); // collectEach 10
    setCash(state, P1, 0);
    setCash(state, P2, 100);
    setCash(state, P3, 5);
    setCash(state, P4, 5);
    setOwner(state, 1, P3, 0, false); // P3 può ipotecare per 30
    setOwner(state, 3, P4, 0, false); // P4 può ipotecare per 30
    const res = resolve(state, game);
    // P2 paga subito; P3 e P4 in coda; il primo (P3) diventa debito attivo
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred', 'DebtStarted']);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P2, to: P1, amount: 10, reason: 'card' });
    expect(res.events[2]).toMatchObject({ type: 'DebtStarted', debtorId: P3, creditorId: P1, amount: 10, reason: 'card' });
    expect(res.state.debt).toEqual({ debtorId: P3, creditorId: P1, amount: 10, reason: 'card' });
    expect(res.state.debtQueue).toEqual([{ debtorId: P4, creditorId: P1, amount: 10 }]);
    expect(res.state.phase).toBe('pending_debt');
    expect(playerOf(res.state, P1).cash).toBe(10);
    expect(playerOf(res.state, P2).cash).toBe(90);
    expect(playerOf(res.state, P3).cash).toBe(5);

    // P2 non è il debitore: non può pagare né gestire il debito; P3 non ha abbastanza
    expectErr(res.state, P2, { type: 'PAY_DEBT' }, game.theme, 'NOT_YOUR_TURN');
    expectErr(res.state, P3, { type: 'PAY_DEBT' }, game.theme, 'CANNOT_PAY');
    // P3 ipoteca e paga
    const mort = ok(res.state, P3, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    const pay = ok(mort.state, P3, { type: 'PAY_DEBT' }, game.theme);
    expect(types(pay.events)).toEqual(['MoneyTransferred', 'DebtPaid', 'DebtStarted']);
    expect(pay.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P3, to: P1, amount: 10, reason: 'card' });
    expect(pay.events[1]).toMatchObject({ type: 'DebtPaid', debtorId: P3, creditorId: P1, amount: 10 });
    expect(pay.events[2]).toMatchObject({ type: 'DebtStarted', debtorId: P4, creditorId: P1, amount: 10, reason: 'card' });
    expect(pay.state.debt).toEqual({ debtorId: P4, creditorId: P1, amount: 10, reason: 'card' });
    expect(pay.state.debtQueue).toEqual([]);
    expect(pay.state.phase).toBe('pending_debt');
    expect(playerOf(pay.state, P1).cash).toBe(20);
    expect(playerOf(pay.state, P3).cash).toBe(25);

    // P4 paga: la coda è vuota -> finalize
    const mort4 = ok(pay.state, P4, { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, game.theme);
    const pay4 = ok(mort4.state, P4, { type: 'PAY_DEBT' }, game.theme);
    expect(types(pay4.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(pay4.state.phase).toBe('awaiting_end_turn');
    expect(pay4.state.debt).toBeNull();
    expect(playerOf(pay4.state, P1).cash).toBe(30);
    expect(playerOf(pay4.state, P4).cash).toBe(25);
  });

  it('bancarotta di un debitore in coda: azzera debito e coda, il turno passa', () => {
    const game = makeGame({}, 4);
    const { state } = drawChance(game, 'ch-10');
    setCash(state, P1, 0);
    setCash(state, P2, 5);
    setCash(state, P3, 5);
    setCash(state, P4, 5);
    const res = resolve(state, game);
    // tutti in coda: P2 è il primo debitore, restano P3 e P4
    expect(res.state.debt?.debtorId).toBe(P2);
    expect(res.state.debtQueue).toEqual([
      { debtorId: P3, creditorId: P1, amount: 10 },
      { debtorId: P4, creditorId: P1, amount: 10 },
    ]);
    const bankrupt = ok(res.state, P2, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(bankrupt.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(bankrupt.events[0]).toMatchObject({ type: 'Bankrupt', playerId: P2, creditorId: P1 });
    expect(bankrupt.events[1]).toMatchObject({ type: 'TurnEnded', playerId: P1, nextPlayerId: P3 });
    expect(bankrupt.events[2]).toMatchObject({ type: 'TurnStarted', playerId: P3, turnNumber: 2, inJail: false });
    expect(bankrupt.state.phase).toBe('awaiting_roll');
    expect(bankrupt.state.debt).toBeNull();
    expect(bankrupt.state.debtQueue).toEqual([]);
    expect(bankrupt.state.activePlayerId).toBe(P3);
    expect(playerOf(bankrupt.state, P1).cash).toBe(5); // riceve i 5 contanti di P2, P3 e P4 non pagano
    expect(playerOf(bankrupt.state, P2)).toMatchObject({ bankrupt: true, cash: 0 });
    expect(playerOf(bankrupt.state, P4).cash).toBe(5);
  });

  it('collectEach community (cc-07) con creditore che riceve anche da pagamenti diretti', () => {
    const game = makeGame({}, 3);
    const { state } = drawCommunity(game, 'cc-07'); // collectEach 50
    setCash(state, P2, 60);
    setCash(state, P3, 10);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred', 'DebtStarted']);
    expect(res.events[1]).toMatchObject({ from: P2, to: P1, amount: 50, reason: 'card' });
    expect(res.events[2]).toMatchObject({ type: 'DebtStarted', debtorId: P3, creditorId: P1, amount: 50, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1550);
    expect(res.state.phase).toBe('pending_debt');
  });
});

describe('carte: payEach', () => {
  it('contanti sufficienti: un MoneyTransferred per creditore, mai al piatto', () => {
    const game = makeGame({ freeParkingJackpot: true }, 3);
    const { state } = drawChance(game, 'ch-11'); // payEach 20, 2 altri -> 40
    setCash(state, P1, 100);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P2, amount: 20, reason: 'card' });
    expect(res.events[2]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P3, amount: 20, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(60);
    expect(playerOf(res.state, P2).cash).toBe(1520);
    expect(playerOf(res.state, P3).cash).toBe(1520);
    expect(res.state.pot).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('contanti insufficienti: debito verso banca per il totale con resume payEach; al pagamento distribuisce', () => {
    const game = makeGame({ freeParkingJackpot: true }, 3);
    const { state } = drawChance(game, 'ch-11');
    setCash(state, P1, 30);
    setCash(state, P2, 10);
    setCash(state, P3, 20);
    setOwner(state, 1, P1, 0, false); // P1 ipoteca 30
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'DebtStarted']);
    expect(res.events[1]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: 'bank', amount: 40, reason: 'card' });
    expect(res.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 40, reason: 'card', toPot: false });
    expect(res.state.resume).toEqual({ type: 'payEach', recipients: [P2, P3], amount: 20 });
    expect(res.state.phase).toBe('pending_debt');
    expect(playerOf(res.state, P2).cash).toBe(10); // nessuna distribuzione finché non paga

    expectErr(res.state, P1, { type: 'PAY_DEBT' }, game.theme, 'CANNOT_PAY');
    const mort = ok(res.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(playerOf(mort.state, P1).cash).toBe(60);
    const paid = ok(mort.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid', 'MoneyTransferred', 'MoneyTransferred']);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'bank', amount: 40, reason: 'card' });
    expect(paid.events[1]).toMatchObject({ type: 'DebtPaid', debtorId: P1, creditorId: 'bank', amount: 40 });
    expect(paid.events[2]).toMatchObject({ type: 'MoneyTransferred', from: 'bank', to: P2, amount: 20, reason: 'card' });
    expect(paid.events[3]).toMatchObject({ type: 'MoneyTransferred', from: 'bank', to: P3, amount: 20, reason: 'card' });
    expect(playerOf(paid.state, P1).cash).toBe(20);
    expect(playerOf(paid.state, P2).cash).toBe(30);
    expect(playerOf(paid.state, P3).cash).toBe(40);
    expect(paid.state.pot).toBe(0);
    expect(paid.state.resume).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('bancarotta durante debito payEach: nessuna distribuzione', () => {
    const game = makeGame({}, 3);
    const { state } = drawChance(game, 'ch-11');
    setCash(state, P1, 10);
    setCash(state, P2, 100);
    setCash(state, P3, 200);
    const res = resolve(state, game);
    expect(res.state.debt).toMatchObject({ debtorId: P1, creditorId: 'bank', amount: 40 });
    const bankrupt = ok(res.state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(bankrupt.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(bankrupt.state.resume).toBeNull();
    expect(bankrupt.state.debt).toBeNull();
    expect(playerOf(bankrupt.state, P1)).toMatchObject({ bankrupt: true, cash: 0 });
    expect(playerOf(bankrupt.state, P2).cash).toBe(100);
    expect(playerOf(bankrupt.state, P3).cash).toBe(200);
    expect(bankrupt.state.activePlayerId).toBe(P2);
    expect(bankrupt.state.turnNumber).toBe(2);
    expect(bankrupt.state.phase).toBe('awaiting_roll');
  });

  it('payEach community (cc-08): 50 a testa', () => {
    const game = makeGame({}, 2);
    const { state } = drawCommunity(game, 'cc-08');
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ from: P1, to: P2, amount: 50, reason: 'card' });
    expect(playerOf(res.state, P1).cash).toBe(1450);
    expect(playerOf(res.state, P2).cash).toBe(1550);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });
});

describe('carte: repairs', () => {
  function setupRepairs(game: TestGame, cardDeck: 'chance' | 'community', cardId: string) {
    setOwner(game.state, 1, P1, 2, false);
    setOwner(game.state, 3, P1, 0, false);
    setOwner(game.state, 6, P1, 1, false);
    setOwner(game.state, 8, P1, 5, false); // albergo
    setOwner(game.state, 11, P1, 0, false);
    setOwner(game.state, 9, P2, 4, false); // di un altro: non conta
    return cardDeck === 'chance' ? drawChance(game, cardId) : drawCommunity(game, cardId);
  }

  it('conta case (1..4) e alberghi (livello 5) e paga la banca', () => {
    const game = makeGame();
    const { state } = setupRepairs(game, 'chance', 'ch-12'); // 25 per casa, 100 per albergo
    const res = resolve(state, game);
    // case: 2 (via 1) + 1 (via 6) = 3; alberghi: 1 (via 8)
    expect(types(res.events)).toEqual(['CardResolved', 'RepairsAssessed', 'MoneyTransferred']);
    expect(res.events[1]).toMatchObject({ type: 'RepairsAssessed', playerId: P1, houses: 3, hotels: 1, amount: 175 });
    expect(res.events[2]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'bank', amount: 175, reason: 'repairs' });
    expect(playerOf(res.state, P1).cash).toBe(1325);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('con jackpot paga al piatto; senza edifici nessun trasferimento', () => {
    const game = makeGame({ freeParkingJackpot: true });
    const { state } = setupRepairs(game, 'community', 'cc-09'); // 40 per casa, 115 per albergo
    const res = resolve(state, game);
    expect(res.events[1]).toMatchObject({ type: 'RepairsAssessed', houses: 3, hotels: 1, amount: 3 * 40 + 115 });
    expect(res.events[2]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'pot', amount: 235, reason: 'repairs' });
    expect(res.state.pot).toBe(235);
    expect(playerOf(res.state, P1).cash).toBe(1265);

    const game2 = makeGame();
    const { state: s2 } = drawChance(game2, 'ch-12');
    const res2 = resolve(s2, game2);
    expect(types(res2.events)).toEqual(['CardResolved', 'RepairsAssessed']);
    expect(res2.events[1]).toMatchObject({ type: 'RepairsAssessed', playerId: P1, houses: 0, hotels: 0, amount: 0 });
    expect(playerOf(res2.state, P1).cash).toBe(1500);
    expect(res2.state.phase).toBe('awaiting_end_turn');
  });

  it('senza fondi: RepairsAssessed poi DebtStarted; il pagamento usa reason repairs', () => {
    const game = makeGame({ freeParkingJackpot: true });
    setOwner(game.state, 1, P1, 2, false); // 2 case -> 50
    const { state } = drawChance(game, 'ch-12');
    setCash(state, P1, 30);
    const res = resolve(state, game);
    expect(types(res.events)).toEqual(['CardResolved', 'RepairsAssessed', 'DebtStarted']);
    expect(res.events[2]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: 'bank', amount: 50, reason: 'repairs' });
    expect(res.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 50, reason: 'repairs', toPot: true });
    expect(res.state.phase).toBe('pending_debt');

    // può vendere una casa durante il debito (metà prezzo = 25) e poi pagare
    const sold = ok(res.state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme);
    expect(playerOf(sold.state, P1).cash).toBe(55);
    const paid = ok(sold.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'pot', amount: 50, reason: 'repairs' });
    expect(paid.state.pot).toBe(50);
    expect(playerOf(paid.state, P1).cash).toBe(5);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('carta repairs senza debito dopo un doppio lascia rollAgain', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 5);
    setNextCard(game.state, 'chance', 'ch-08'); // collect 50, atterra su 7 con 1,1
    forceDice(game.state, 1, 1);
    const roll = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.phase).toBe('pending_card');
    const res = resolve(roll.state, game);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.rollAgain).toBe(true);
    expect(res.state.doublesCount).toBe(1);
  });
});
