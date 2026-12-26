import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState } from '@monopoly/protocol';
import {
  P1,
  P2,
  P3,
  expectErr,
  forceDice,
  makeGame,
  ok,
  playerOf,
  setCash,
  setOwner,
  setPosition,
  startTurnFor,
  type TestGame,
} from './fixture';

function types(events: GameEvent[]): string[] {
  return events.map((e) => e.type);
}

function readyGame(options: Parameters<typeof makeGame>[0] = {}, players = 2): TestGame {
  const game = makeGame(options, players);
  startTurnFor(game, P1);
  return game;
}

describe('costruzione case e alberghi', () => {
  it('costruisce in modo uniforme: eventi, costo, scorte e livello', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P1, 0, false);
    const r1 = ok(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme);
    expect(types(r1.events)).toEqual(['MoneyTransferred', 'BuildingBuilt']);
    expect(r1.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: P1,
      to: 'bank',
      amount: 50,
      reason: 'build',
      spaceIndex: 1,
    });
    expect(r1.events[1]).toMatchObject({ type: 'BuildingBuilt', playerId: P1, spaceIndex: 1, level: 1 });
    expect(r1.state.properties[1].houses).toBe(1);
    expect(r1.state.buildings).toEqual({ houses: 31, hotels: 12 });
    expect(playerOf(r1.state, P1).cash).toBe(1450);
    expect(r1.state.phase).toBe('awaiting_roll');

    // non può costruire di nuovo sulla stessa via finché l'altra è a 0
    expectErr(r1.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD');
    const r2 = ok(r1.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 3 }, game.theme);
    expect(r2.state.properties[3].houses).toBe(1);
    expect(r2.state.buildings.houses).toBe(30);
    const r3 = ok(r2.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme);
    expect(r3.state.properties[1].houses).toBe(2);
    expect(r3.state.buildings.houses).toBe(29);
    expect(playerOf(r3.state, P1).cash).toBe(1350);
  });

  it('da 4 case ad albergo: serve un albergo in banca e 4 case tornano in banca', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 4, false);
    setOwner(state, 3, P1, 4, false);
    state.buildings = { houses: 0, hotels: 1 };
    const res = ok(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme);
    expect(res.events[1]).toMatchObject({ type: 'BuildingBuilt', spaceIndex: 1, level: 5 });
    expect(res.state.properties[1].houses).toBe(5);
    expect(res.state.buildings).toEqual({ houses: 4, hotels: 0 });
    expect(playerOf(res.state, P1).cash).toBe(1450);

    // niente alberghi in banca: l'altra via non può diventare albergo
    expectErr(res.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 3 }, game.theme, 'ILLEGAL_BUILD');
    // livello 5: non si costruisce oltre
    setOwner(res.state, 3, P1, 5, false);
    expectErr(res.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD');
  });

  it('scorte esaurite: nessuna casa disponibile in banca', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P1, 0, false);
    state.buildings = { houses: 0, hotels: 12 };
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD');
    expect(state.properties[1].houses).toBe(0);
  });

  it('unlimitedBuildings: nessun limite di scorte e contatori invariati', () => {
    const game = readyGame({ unlimitedBuildings: true });
    const state = game.state;
    setOwner(state, 1, P1, 4, false);
    setOwner(state, 3, P1, 4, false);
    state.buildings = { houses: 0, hotels: 0 };
    const res = ok(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme);
    expect(res.state.properties[1].houses).toBe(5);
    expect(res.state.buildings).toEqual({ houses: 0, hotels: 0 });
    const res2 = ok(res.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 3 }, game.theme);
    expect(res2.state.properties[3].houses).toBe(5);
    expect(res2.state.buildings).toEqual({ houses: 0, hotels: 0 });
  });

  it('errori di costruzione: gruppo incompleto, ipoteca nel gruppo, non proprietario, fondi, spazio, fallito', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD'); // manca via 3
    setOwner(state, 3, P1, 0, true); // ipotecata
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD');
    setOwner(state, 3, P2, 0, false);
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_BUILD');
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 3 }, game.theme, 'NOT_OWNER');
    setOwner(state, 3, P1, 0, false);
    setCash(state, P1, 49);
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'INSUFFICIENT_FUNDS');
    setOwner(state, 5, P1, 0, false);
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 5 }, game.theme, 'ILLEGAL_BUILD'); // stazione
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 0 }, game.theme, 'INVALID_SPACE');
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 99 }, game.theme, 'INVALID_SPACE');
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1.5 }, game.theme, 'INVALID_SPACE');
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: '1' as unknown as number }, game.theme, 'INVALID_SPACE');
    playerOf(state, P1).bankrupt = true;
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'PLAYER_BANKRUPT');
  });
});

describe('vendita edifici', () => {
  it('vende in modo uniforme con rimborso floor(houseCost/2) e aggiorna le scorte', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 2, false);
    setOwner(state, 3, P1, 1, false);
    state.buildings = { houses: 20, hotels: 12 };
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 3 }, game.theme, 'ILLEGAL_SELL'); // 1 < max 2
    const r1 = ok(state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme);
    expect(types(r1.events)).toEqual(['MoneyTransferred', 'BuildingSold']);
    expect(r1.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: 'bank',
      to: P1,
      amount: 25,
      reason: 'sellBuilding',
      spaceIndex: 1,
    });
    expect(r1.events[1]).toMatchObject({ type: 'BuildingSold', playerId: P1, spaceIndex: 1, level: 1, refund: 25 });
    expect(r1.state.properties[1].houses).toBe(1);
    expect(r1.state.buildings.houses).toBe(21);
    expect(playerOf(r1.state, P1).cash).toBe(1525);

    const r2 = ok(r1.state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme);
    expect(r2.state.properties[1].houses).toBe(0);
    expect(r2.state.buildings.houses).toBe(22);
    expectErr(r2.state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme, 'ILLEGAL_SELL');
  });

  it('vendita albergo 5→4: +1 albergo in banca e -4 case (con clamp a 0)', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 5, false);
    setOwner(state, 3, P1, 4, false);
    state.buildings = { houses: 10, hotels: 3 };
    const res = ok(state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme);
    expect(res.events[1]).toMatchObject({ type: 'BuildingSold', spaceIndex: 1, level: 4, refund: 25 });
    expect(res.state.properties[1].houses).toBe(4);
    expect(res.state.buildings).toEqual({ houses: 6, hotels: 4 });
    expect(playerOf(res.state, P1).cash).toBe(1525);

    const game2 = readyGame();
    setOwner(game2.state, 1, P1, 5, false);
    setOwner(game2.state, 3, P1, 4, false);
    game2.state.buildings = { houses: 2, hotels: 0 };
    const res2 = ok(game2.state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game2.theme);
    expect(res2.state.buildings).toEqual({ houses: 0, hotels: 1 });
  });

  it('errori di vendita: non proprietario, non strada, spazio invalido, fallito', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P2, 1, false);
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme, 'NOT_OWNER');
    setOwner(state, 5, P1, 0, false);
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 5 }, game.theme, 'ILLEGAL_SELL');
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 2 }, game.theme, 'INVALID_SPACE');
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: -1 }, game.theme, 'INVALID_SPACE');
    playerOf(state, P1).bankrupt = true;
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme, 'PLAYER_BANKRUPT');
  });
});

describe('ipoteche e riscatti', () => {
  it('ipoteca: accredita il valore, imposta mortgaged e vieta il doppio mutuo', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P1, 0, false);
    const res = ok(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(types(res.events)).toEqual(['MoneyTransferred', 'PropertyMortgaged']);
    expect(res.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: 'bank',
      to: P1,
      amount: 30,
      reason: 'mortgage',
      spaceIndex: 1,
    });
    expect(res.events[1]).toMatchObject({ type: 'PropertyMortgaged', playerId: P1, spaceIndex: 1, amount: 30 });
    expect(res.state.properties[1].mortgaged).toBe(true);
    expect(playerOf(res.state, P1).cash).toBe(1530);
    expectErr(res.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'CANNOT_MORTGAGE');
  });

  it('ipoteca vietata se il gruppo ha edifici; consentita su stazioni e società', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 1, false);
    setOwner(state, 3, P1, 0, false);
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, game.theme, 'CANNOT_MORTGAGE');
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'CANNOT_MORTGAGE');
    setOwner(state, 5, P1, 0, false);
    setOwner(state, 12, P1, 0, false);
    const st = ok(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 }, game.theme);
    expect(playerOf(st.state, P1).cash).toBe(1600);
    const ut = ok(st.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 12 }, game.theme);
    expect(playerOf(ut.state, P1).cash).toBe(1675);
    expect(ut.state.properties[5].mortgaged).toBe(true);
    expect(ut.state.properties[12].mortgaged).toBe(true);
  });

  it('errori ipoteca: non proprietario, spazio invalido, fallito', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P2, 0, false);
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'NOT_OWNER');
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 0 }, game.theme, 'INVALID_SPACE');
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 40 }, game.theme, 'INVALID_SPACE');
    playerOf(state, P1).bankrupt = true;
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'PLAYER_BANKRUPT');
  });

  it('riscatto: costo Math.round(mortgage * 1.1), eventi e validazioni', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, true); // mortgage 30 -> 33
    setOwner(state, 12, P1, 0, true); // mortgage 75 -> 82.5 -> 83
    const res = ok(state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(types(res.events)).toEqual(['MoneyTransferred', 'PropertyUnmortgaged']);
    expect(res.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: P1,
      to: 'bank',
      amount: 33,
      reason: 'unmortgage',
      spaceIndex: 1,
    });
    expect(res.events[1]).toMatchObject({ type: 'PropertyUnmortgaged', playerId: P1, spaceIndex: 1, cost: 33 });
    expect(res.state.properties[1].mortgaged).toBe(false);
    expect(playerOf(res.state, P1).cash).toBe(1467);

    const res2 = ok(res.state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 12 }, game.theme);
    expect(res2.events[0]).toMatchObject({ amount: 83, reason: 'unmortgage' });
    expect(playerOf(res2.state, P1).cash).toBe(1467 - 83);

    expectErr(res2.state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'CANNOT_UNMORTGAGE');
    setOwner(res2.state, 3, P1, 0, true);
    setCash(res2.state, P1, 32);
    expectErr(res2.state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 3 }, game.theme, 'INSUFFICIENT_FUNDS');
    setOwner(res2.state, 5, P2, 0, true);
    expectErr(res2.state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 5 }, game.theme, 'NOT_OWNER');
    expectErr(res2.state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 7 }, game.theme, 'INVALID_SPACE');
  });
});

describe('fasi e autorizzazioni per la gestione proprietà', () => {
  it('consentita in awaiting_roll e awaiting_end_turn anche a chi non è di turno (proprietario non fallito)', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setOwner(state, 1, P2, 0, false);
    const res = ok(state, P2, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(res.state.properties[1].mortgaged).toBe(true);
    expect(res.state.activePlayerId).toBe(P1);

    res.state.phase = 'awaiting_end_turn';
    const res2 = ok(res.state, P2, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme);
    expect(res2.state.properties[1].mortgaged).toBe(false);
  });

  it('pending_purchase: solo il giocatore attivo può costruire/vendere/ipotecare/riscattare', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P1, 0, false);
    setOwner(state, 6, P1, 0, false);
    setPosition(state, P1, 0);
    forceDice(state, 2, 3); // 5 stazione libera
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.phase).toBe('pending_purchase');
    const s = roll.state;
    setOwner(s, 5, P2, 0, false);
    const build = ok(s, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme);
    expect(build.state.properties[1].houses).toBe(1);
    expect(build.state.phase).toBe('pending_purchase');
    const mort = ok(build.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, game.theme);
    expect(mort.state.properties[6].mortgaged).toBe(true);
    expect(mort.state.phase).toBe('pending_purchase');
    expectErr(mort.state, P2, { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 }, game.theme, 'NOT_YOUR_TURN');
    expectErr(mort.state, P2, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'NOT_YOUR_TURN');
  });

  it('pending_debt: il debitore può vendere/ipotecare ma non costruire/riscattare; gli altri no', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setOwner(state, 1, P1, 1, false);
    setOwner(state, 3, P1, 0, false);
    setOwner(state, 6, P1, 0, true);
    setOwner(state, 5, P2, 0, false);
    state.phase = 'pending_debt';
    state.debt = { debtorId: P1, creditorId: 'bank', amount: 100, reason: 'tax' };
    state.pendingPurchase = null;
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 3 }, game.theme, 'WRONG_PHASE');
    expectErr(state, P1, { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 6 }, game.theme, 'WRONG_PHASE');
    expectErr(state, P2, { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 }, game.theme, 'NOT_YOUR_TURN');
    expectErr(state, P2, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme, 'NOT_YOUR_TURN');
    const sold = ok(state, P1, { type: 'SELL_HOUSE', spaceIndex: 1 }, game.theme);
    expect(sold.state.properties[1].houses).toBe(0);
    expect(sold.state.phase).toBe('pending_debt');
    const mort = ok(sold.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, game.theme);
    expect(mort.state.properties[3].mortgaged).toBe(true);
    expect(mort.state.phase).toBe('pending_debt');
  });

  it('pending_card, auction e game_over: gestione proprietà vietata', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    state.phase = 'pending_card';
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'WRONG_PHASE');
    state.phase = 'auction';
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'WRONG_PHASE');
    state.phase = 'game_over';
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'WRONG_PHASE');
  });

  it('giocatore sconosciuto: NOT_YOUR_TURN', () => {
    const game = readyGame();
    setOwner(game.state, 1, P1, 0, false);
    expectErr(game.state, 'ghost', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'NOT_YOUR_TURN');
  });
});

describe('buildWithoutMonopoly', () => {
  it('con off (default e legacy senza campo) resta obbligatorio il gruppo completo', () => {
    const game = readyGame({ buildWithoutMonopoly: false });
    const state = game.state;
    setOwner(state, 6, P1, 0, false); // gruppo azzurro incompleto
    expectErr(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');

    const legacy = { ...state, options: { ...state.options } };
    delete (legacy.options as Partial<typeof legacy.options>).buildWithoutMonopoly;
    expectErr(legacy, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');

    // Con il gruppo completo e senza ipoteche la costruzione funziona come sempre.
    setOwner(legacy, 8, P1, 0, false);
    setOwner(legacy, 9, P1, 0, false);
    const res = ok(legacy, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(res.state.properties[6].houses).toBe(1);
  });

  it('on: costruisce su una singola strada posseduta e arriva fino all’albergo', () => {
    const game = readyGame({ buildWithoutMonopoly: true });
    const state = game.state;
    setOwner(state, 6, P1, 0, false); // solo una strada azzurra, 8 e 9 libere
    let cur = state;
    for (let level = 1; level <= 4; level++) {
      const res = ok(cur, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
      expect(res.state.properties[6].houses).toBe(level);
      cur = res.state;
    }
    expect(cur.buildings).toEqual({ houses: 28, hotels: 12 });
    expect(playerOf(cur, P1).cash).toBe(1500 - 4 * 50);

    const hotel = ok(cur, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(types(hotel.events)).toEqual(['MoneyTransferred', 'BuildingBuilt']);
    expect(hotel.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: P1,
      to: 'bank',
      amount: 50,
      reason: 'build',
      spaceIndex: 6,
    });
    expect(hotel.events[1]).toMatchObject({ type: 'BuildingBuilt', spaceIndex: 6, level: 5 });
    expect(hotel.state.properties[6].houses).toBe(5);
    expect(hotel.state.buildings).toEqual({ houses: 32, hotels: 11 });
    expect(playerOf(hotel.state, P1).cash).toBe(1500 - 5 * 50);
    expectErr(hotel.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');

    // Anche la vendita su strada singola non ha vincoli di uniformità.
    const sold = ok(hotel.state, P1, { type: 'SELL_HOUSE', spaceIndex: 6 }, game.theme);
    expect(sold.state.properties[6].houses).toBe(4);
    expect(sold.state.buildings).toEqual({ houses: 28, hotels: 12 });
    expect(playerOf(sold.state, P1).cash).toBe(1500 - 5 * 50 + 25);
  });

  it('on: edificazione uniforme solo tra le strade del gruppo possedute dal giocatore', () => {
    const game = readyGame({ buildWithoutMonopoly: true }, 3);
    const state = game.state;
    setOwner(state, 6, P1, 0, false);
    setOwner(state, 8, P1, 0, false);
    setOwner(state, 9, P2, 0, false); // strada del gruppo di un altro giocatore

    const r1 = ok(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(r1.state.properties[6].houses).toBe(1);
    // 8 (posseduta da P1) è a 0: non si sale a 2 su 6
    expectErr(r1.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');

    const r2 = ok(r1.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 8 }, game.theme);
    expect(r2.state.properties[8].houses).toBe(1);
    // 9 è di P2 a 0 e non vincola: 6 può salire a 2
    const r3 = ok(r2.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(r3.state.properties[6].houses).toBe(2);
    expectErr(r3.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');

    const r4 = ok(r3.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 8 }, game.theme);
    expect(r4.state.properties[8].houses).toBe(2);
    const r5 = ok(r4.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(r5.state.properties[6].houses).toBe(3);
    expectErr(r5.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');
    expect(r5.state.properties[9].houses).toBe(0);

    // Non si costruisce sulla strada di un altro giocatore.
    expectErr(r5.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 9 }, game.theme, 'NOT_OWNER');
  });

  it('on: non costruisce se una propria strada del gruppo è ipotecata; quelle altrui non bloccano', () => {
    const game = readyGame({ buildWithoutMonopoly: true }, 3);
    const state = game.state;
    setOwner(state, 6, P1, 0, false);
    setOwner(state, 8, P1, 0, false);
    setOwner(state, 9, P2, 0, true); // ipotecata ma di P2

    const built = ok(state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme);
    expect(built.state.properties[6].houses).toBe(1);

    setOwner(built.state, 8, P1, 0, true);
    expectErr(built.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');
    expectErr(built.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 8 }, game.theme, 'ILLEGAL_BUILD');

    // Se l'ipoteca è sulla strada target stessa, blocca comunque.
    setOwner(built.state, 8, P1, 0, false);
    setOwner(built.state, 6, P1, 0, true);
    expectErr(built.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 6 }, game.theme, 'ILLEGAL_BUILD');
    expectErr(built.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 8 }, game.theme, 'ILLEGAL_BUILD');
  });

  it('on: vendita uniforme tra le proprie strade del gruppo; le altrui non vincolano', () => {
    const game = readyGame({ buildWithoutMonopoly: true }, 3);
    const state = game.state;
    setOwner(state, 6, P1, 2, false);
    setOwner(state, 8, P1, 1, false);
    setOwner(state, 9, P2, 3, false); // molto edificata ma di P2
    state.buildings = { houses: 20, hotels: 12 };

    // 8 (livello 1) non si vende mentre 6 (posseduta da P1) è a 2
    expectErr(state, P1, { type: 'SELL_HOUSE', spaceIndex: 8 }, game.theme, 'ILLEGAL_SELL');

    const s1 = ok(state, P1, { type: 'SELL_HOUSE', spaceIndex: 6 }, game.theme);
    expect(s1.state.properties[6].houses).toBe(1);
    expect(playerOf(s1.state, P1).cash).toBe(1525);
    expect(s1.state.buildings.houses).toBe(21);

    // 6=1, 8=1: si vende su 8 e poi su 6; la via 9 di P2 (livello 3) non blocca.
    const s2 = ok(s1.state, P1, { type: 'SELL_HOUSE', spaceIndex: 8 }, game.theme);
    expect(s2.state.properties[8].houses).toBe(0);
    const s3 = ok(s2.state, P1, { type: 'SELL_HOUSE', spaceIndex: 6 }, game.theme);
    expect(s3.state.properties[6].houses).toBe(0);
    expect(s3.state.properties[9].houses).toBe(3);
    expect(s3.state.buildings.houses).toBe(23);
  });

  it('on: ipoteca richiede edifici 0 solo sulle proprie strade del gruppo', () => {
    const game = readyGame({ buildWithoutMonopoly: true }, 3);
    const state = game.state;
    setOwner(state, 6, P1, 1, false);
    setOwner(state, 8, P1, 0, false);
    setOwner(state, 9, P2, 2, false); // edificata ma di P2

    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 8 }, game.theme, 'CANNOT_MORTGAGE');
    expectErr(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, game.theme, 'CANNOT_MORTGAGE');

    setOwner(state, 6, P1, 0, false);
    const m1 = ok(state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 8 }, game.theme);
    expect(m1.state.properties[8].mortgaged).toBe(true);
    expect(m1.state.properties[9].houses).toBe(2);
    const m2 = ok(m1.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, game.theme);
    expect(m2.state.properties[6].mortgaged).toBe(true);
    expect(m2.state.properties[9].mortgaged).toBe(false);
  });
});
