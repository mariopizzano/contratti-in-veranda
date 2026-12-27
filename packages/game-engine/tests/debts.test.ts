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
  setOwner,
  setPosition,
  startTurnFor,
  type TestGame,
} from './fixture';

function types(events: GameEvent[]): string[] {
  return events.map((e) => e.type);
}

function readyGame(options: Parameters<typeof makeGame>[0] = {}, players = 3): TestGame {
  const game = makeGame(options, players);
  startTurnFor(game, P1);
  return game;
}

/** Crea un debito da affitto: P1 atterra sulla società 12 di P2 (dadi 2,4 da 6). */
function rentDebt(game: TestGame, cash = 5): GameState {
  const state = game.state;
  setCash(state, P1, cash);
  setPosition(state, P1, 6);
  setOwner(state, 12, P2, 0, false);
  forceDice(state, 2, 4); // 6 -> 12, affitto 24
  const res = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
  expect(res.state.phase).toBe('pending_debt');
  return res.state;
}

describe('pagamento debiti', () => {
  it('PAY_DEBT verso un giocatore: MoneyTransferred + DebtPaid e finalize', () => {
    const game = readyGame();
    const state = rentDebt(game, 5);
    expect(state.debt).toEqual({ debtorId: P1, creditorId: P2, amount: 24, reason: 'rent' });
    expectErr(state, P1, { type: 'PAY_DEBT' }, game.theme, 'CANNOT_PAY');
    expectErr(state, P2, { type: 'PAY_DEBT' }, game.theme, 'NOT_YOUR_TURN');
    setOwner(state, 1, P1, 0, false);
    const mort = ok(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(playerOf(mort.state, P1).cash).toBe(35);
    const paid = ok(mort.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P2, amount: 24, reason: 'rent' });
    expect(paid.events[1]).toMatchObject({ type: 'DebtPaid', debtorId: P1, creditorId: P2, amount: 24 });
    expect(playerOf(paid.state, P1).cash).toBe(11);
    expect(playerOf(paid.state, P2).cash).toBe(1524);
    expect(paid.state.debt).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(paid.state.pot).toBe(0);
  });

  it('PAY_DEBT verso banca con toPot: il pagamento va al piatto', () => {
    const game = readyGame({ freeParkingJackpot: true });
    const state = game.state;
    setCash(state, P1, 50);
    setPosition(state, P1, 0);
    forceDice(state, 1, 3); // 4 tassa 200
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 200, reason: 'tax', toPot: true });
    setOwner(roll.state, 1, P1, 0, false);
    setOwner(roll.state, 3, P1, 0, false);
    setOwner(roll.state, 5, P1, 0, false);
    const m1 = ok(roll.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    const m2 = ok(m1.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, game.theme);
    const m3 = ok(m2.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 }, game.theme);
    expect(playerOf(m3.state, P1).cash).toBe(210);
    const paid = ok(m3.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(paid.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: 'pot', amount: 200, reason: 'tax' });
    expect(paid.events[1]).toMatchObject({ type: 'DebtPaid', debtorId: P1, creditorId: 'bank', amount: 200 });
    expect(paid.state.pot).toBe(200);
    expect(playerOf(paid.state, P1).cash).toBe(10);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('PAY_DEBT senza debito: NO_DEBT; stato invariato in caso di errore', () => {
    const game = readyGame();
    expectErr(game.state, P1, { type: 'PAY_DEBT' }, game.theme, 'NO_DEBT');
    expectErr(game.state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme, 'NO_DEBT');
    const state = rentDebt(game, 5);
    const before = JSON.stringify(state);
    expectErr(state, P1, { type: 'PAY_DEBT' }, game.theme, 'CANNOT_PAY');
    expectErr(state, P2, { type: 'PAY_DEBT' }, game.theme, 'NOT_YOUR_TURN');
    expectErr(state, P2, { type: 'DECLARE_BANKRUPTCY' }, game.theme, 'NOT_YOUR_TURN');
    expect(JSON.stringify(state)).toBe(before);
  });

  it('dopo un doppio, pagato il debito il giocatore rilancia (rollAgain)', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setPosition(state, P1, 1);
    setOwner(state, 3, P2, 0, false); // affitto base 2
    setCash(state, P1, 1);
    setOwner(state, 1, P1, 0, false);
    forceDice(state, 1, 1); // 1 -> 3, doppio
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.phase).toBe('pending_debt');
    expect(roll.state.doublesCount).toBe(1);
    const mort = ok(roll.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    const paid = ok(mort.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(paid.state.phase).toBe('awaiting_roll');
    expect(paid.state.rollAgain).toBe(true);
    expect(paid.state.activePlayerId).toBe(P1);
    expect(paid.state.doublesCount).toBe(1);
  });

  it('resume jailMove: dopo il pagamento si atterra e può nascere un nuovo debito (senza resume)', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setJail(state, P1, 2);
    setCash(state, P1, 49); // non basta per la multa: nasce il debito con resume
    setOwner(state, 21, P2, 5, false); // albergo rosso: affitto 1050
    forceDice(state, 5, 6); // 11 -> 21
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.debt).toEqual({ debtorId: P1, creditorId: 'bank', amount: 50, reason: 'jailFine', toPot: false });
    expect(roll.state.resume).toEqual({ type: 'jailMove', total: 11 });
    // raccoglie 1 unità di contanti (es. incasso esterno) e paga la multa
    setCash(roll.state, P1, 50);
    const paid = ok(roll.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual([
      'MoneyTransferred',
      'DebtPaid',
      'JailRelease',
      'TokenMoved',
      'RentCharged',
      'DebtStarted',
    ]);
    expect(paid.events[2]).toMatchObject({ type: 'JailRelease', method: 'thirdFail' });
    expect(paid.events[3]).toMatchObject({ type: 'TokenMoved', from: 10, to: 21, reason: 'jailRelease' });
    expect(paid.events[4]).toMatchObject({ type: 'RentCharged', spaceIndex: 21, amount: 1050, fullGroup: false });
    expect(paid.events[5]).toMatchObject({ type: 'DebtStarted', debtorId: P1, creditorId: P2, amount: 1050, reason: 'rent' });
    expect(paid.state.debt).toEqual({ debtorId: P1, creditorId: P2, amount: 1050, reason: 'rent' });
    expect(paid.state.resume).toBeNull();
    expect(paid.state.phase).toBe('pending_debt');
    expect(playerOf(paid.state, P1)).toMatchObject({ position: 21, inJail: false, cash: 0 });
  });
});

describe('bancarotta verso un giocatore', () => {
  it('vende edifici a metà, trasferisce cash, proprietà (ipoteca invariata) e carte; poi passa il turno', () => {
    const game = readyGame({}, 3);
    const state = rentDebt(game, 5);
    setOwner(state, 1, P1, 2, false); // 2 case su brown (houseCost 50 -> 50)
    setOwner(state, 6, P1, 0, true); // ipotecata
    playerOf(state, P1).jailCards = { chance: 1, community: 1 };
    state.buildings = { houses: 20, hotels: 12 };

    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(res.events[0]).toMatchObject({ type: 'Bankrupt', playerId: P1, creditorId: P2 });
    expect(res.events[1]).toMatchObject({ type: 'TurnEnded', playerId: P1, nextPlayerId: P2 });
    expect(res.events[2]).toMatchObject({ type: 'TurnStarted', playerId: P2, turnNumber: 2, rollAgain: false, inJail: false });

    const p1 = playerOf(res.state, P1);
    expect(p1).toMatchObject({ bankrupt: true, cash: 0, inJail: false });
    expect(p1.jailCards).toEqual({ chance: 0, community: 0 });
    const p2 = playerOf(res.state, P2);
    expect(p2.cash).toBe(1500 + 5 + 50); // cash residuo + ricavato edifici
    expect(p2.jailCards).toEqual({ chance: 1, community: 1 });
    expect(res.state.properties[1]).toEqual({ owner: P2, houses: 0, mortgaged: false });
    expect(res.state.properties[6]).toEqual({ owner: P2, houses: 0, mortgaged: true });
    expect(res.state.properties[12].owner).toBe(P2);
    expect(res.state.buildings).toEqual({ houses: 22, hotels: 12 });
    expect(res.state.debt).toBeNull();
    expect(res.state.debtQueue).toEqual([]);
    expect(res.state.resume).toBeNull();
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.activePlayerId).toBe(P2);
    expect(res.state.turnNumber).toBe(2);
    expect(res.state.winnerId).toBeNull();
    expect(playerOf(res.state, P3).cash).toBe(1500);
  });

  it('vende anche gli alberghi a metà prezzo (5 livelli) e aggiorna le scorte della banca', () => {
    const game = readyGame({}, 3);
    const state = rentDebt(game, 5);
    setOwner(state, 1, P1, 5, false); // albergo su brown: 5 * floor(50/2) = 125
    state.buildings = { houses: 20, hotels: 11 };
    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(playerOf(res.state, P2).cash).toBe(1500 + 5 + 125);
    expect(res.state.properties[1]).toEqual({ owner: P2, houses: 0, mortgaged: false });
    expect(res.state.buildings).toEqual({ houses: 24, hotels: 12 });
  });

  it('le ipoteche trasferite non generano interessi né eventi MoneyTransferred', () => {
    const game = readyGame({}, 3);
    const state = rentDebt(game, 5);
    setOwner(state, 1, P1, 0, true);
    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(res.state.properties[1]).toEqual({ owner: P2, houses: 0, mortgaged: true });
    expect(playerOf(res.state, P2).cash).toBe(1505);
  });
});

describe('bancarotta verso la banca', () => {
  it('edifici a metà, cash alla banca (non al piatto), proprietà libere non ipotecate, carte in fondo ai mazzi', () => {
    const game = readyGame({ freeParkingJackpot: true }, 3);
    const state = game.state;
    setCash(state, P1, 10);
    setOwner(state, 1, P1, 1, false); // 1 casa -> 25
    setOwner(state, 6, P1, 0, true);
    playerOf(state, P1).jailCards = { chance: 1, community: 1 };
    state.decks.chance = state.decks.chance.filter((id) => id !== 'ch-13');
    state.decks.community = state.decks.community.filter((id) => id !== 'cc-06');
    state.buildings = { houses: 20, hotels: 12 };
    state.pot = 0;
    state.phase = 'pending_debt';
    state.debt = { debtorId: P1, creditorId: 'bank', amount: 200, reason: 'tax', toPot: true };

    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(res.events[0]).toMatchObject({ type: 'Bankrupt', playerId: P1, creditorId: 'bank' });
    expect(res.events[1]).toMatchObject({ type: 'TurnEnded', playerId: P1, nextPlayerId: P2 });
    expect(res.events[2]).toMatchObject({ type: 'TurnStarted', playerId: P2, turnNumber: 2 });

    expect(playerOf(res.state, P1)).toMatchObject({ bankrupt: true, cash: 0, inJail: false });
    expect(playerOf(res.state, P1).jailCards).toEqual({ chance: 0, community: 0 });
    expect(res.state.properties[1]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(res.state.properties[6]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(res.state.buildings).toEqual({ houses: 21, hotels: 12 });
    expect(res.state.pot).toBe(0); // il cash residuo e il ricavato vanno alla banca, non al piatto
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance[res.state.decks.chance.length - 1]).toBe('ch-13');
    expect(res.state.decks.community).toHaveLength(16);
    expect(res.state.decks.community[res.state.decks.community.length - 1]).toBe('cc-06');
    expect(playerOf(res.state, P2).cash).toBe(1500);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.activePlayerId).toBe(P2);
  });
});

describe('fine partita e classifica', () => {
  it('con un solo giocatore non fallito: winnerId, game_over, GameEnded con standings', () => {
    const game = readyGame({}, 2);
    const state = rentDebt(game, 5);
    setOwner(state, 1, P1, 2, false);
    setOwner(state, 6, P1, 0, true);
    setOwner(state, 3, P2, 0, false);
    setOwner(state, 5, P2, 0, false);
    // P2 possiede anche la società 12 (da cui nasce l'affitto)
    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'GameEnded']);
    expect(res.events[0]).toMatchObject({ type: 'Bankrupt', playerId: P1, creditorId: P2 });
    const ended = res.events[1] as Extract<GameEvent, { type: 'GameEnded' }>;
    expect(ended.winnerId).toBe(P2);
    // P2: cash 1500 + 5 + 50 = 1555; proprietà 3 (60), 5 (200), 12 (150), 1 (60), 6 (100, ipotecata per 50)
    expect(ended.standings).toEqual([
      { playerId: P2, cash: 1555, netWorth: 1555 + 60 + 200 + 150 + 60 + 100 - 50 },
      { playerId: P1, cash: 0, netWorth: 0 },
    ]);
    expect(res.state.phase).toBe('game_over');
    expect(res.state.winnerId).toBe(P2);
    expect(res.state.debt).toBeNull();
    expect(res.state.resume).toBeNull();
    expect(res.state.debtQueue).toEqual([]);
    expect(res.state.properties[1].owner).toBe(P2);
    expect(res.state.properties[6].owner).toBe(P2);
    expect(res.state.properties[6].mortgaged).toBe(true);
    expect(res.state.properties[1].houses).toBe(0);

    // Nessun comando è più accettato
    expectErr(res.state, P2, { type: 'ROLL_DICE' }, game.theme, 'WRONG_PHASE');
    expectErr(res.state, P2, { type: 'END_TURN' }, game.theme, 'WRONG_PHASE');
    expectErr(res.state, P2, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme, 'WRONG_PHASE');
  });

  it('bancarotta verso la banca con 2 giocatori: vince l’altro, falliti in fondo alla classifica', () => {
    const game = readyGame({}, 4);
    const state = game.state;
    playerOf(state, P2).bankrupt = true;
    playerOf(state, P4).bankrupt = true;
    setCash(state, P2, 0);
    setCash(state, P4, 0);
    setCash(state, P1, 10);
    setOwner(state, 1, P1, 1, false);
    setOwner(state, 37, P3, 5, false); // P3: 400 + 5*200 = 1400
    state.phase = 'pending_debt';
    state.debt = { debtorId: P1, creditorId: 'bank', amount: 500, reason: 'tax' };
    const res = ok(state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'GameEnded']);
    const ended = res.events[1] as Extract<GameEvent, { type: 'GameEnded' }>;
    expect(ended.winnerId).toBe(P3);
    expect(ended.standings.map((s) => s.playerId)).toEqual([P3, P1, P2, P4]);
    expect(ended.standings[0]).toEqual({ playerId: P3, cash: 1500, netWorth: 1500 + 400 + 1000 });
    expect(ended.standings.slice(1).every((s) => s.netWorth === 0 && s.cash === 0)).toBe(true);
    expect(res.state.phase).toBe('game_over');
    expect(res.state.winnerId).toBe(P3);
  });

  it('bancarotta durante il debito del terzo tentativo in prigione: nessun movimento, fine partita', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setJail(state, P1, 2);
    setCash(state, P1, 0);
    forceDice(state, 1, 2); // 3 -> 13, terzo tentativo fallito senza fondi
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.phase).toBe('pending_debt');
    expect(roll.state.resume).toEqual({ type: 'jailMove', total: 3 });
    const res = ok(roll.state, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'GameEnded']);
    expect(res.events[0]).toMatchObject({ type: 'Bankrupt', playerId: P1, creditorId: 'bank' });
    expect(res.events[1]).toMatchObject({ type: 'GameEnded', winnerId: P2 });
    const p1 = playerOf(res.state, P1);
    expect(p1).toMatchObject({ bankrupt: true, inJail: false, position: 10, cash: 0 });
    expect(res.state.resume).toBeNull();
    expect(res.state.debt).toBeNull();
    expect(res.state.phase).toBe('game_over');
    expect(res.state.winnerId).toBe(P2);
  });

  it('bancarotta di un giocatore non attivo (coda collectEach): il turno passa al prossimo non fallito dopo l’attivo', () => {
    const game = readyGame({}, 4);
    const state = game.state;
    state.phase = 'pending_debt';
    state.debt = { debtorId: P3, creditorId: P1, amount: 10, reason: 'card' };
    state.debtQueue = [{ debtorId: P4, creditorId: P1, amount: 10 }];
    setCash(state, P3, 5);
    const res = ok(state, P3, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(res.events[1]).toMatchObject({ type: 'TurnEnded', playerId: P1, nextPlayerId: P2 });
    expect(res.events[2]).toMatchObject({ type: 'TurnStarted', playerId: P2, turnNumber: 2 });
    expect(res.state.activePlayerId).toBe(P2);
    expect(res.state.debtQueue).toEqual([]);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(playerOf(res.state, P1).cash).toBe(1505);
  });
});
