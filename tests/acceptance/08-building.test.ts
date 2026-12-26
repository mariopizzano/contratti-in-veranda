import { describe, expect, it } from 'vitest';
import type { CommandOk } from '@monopoly/game-engine';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  CARD,
  cashOf,
  err,
  errOneOf,
  eventTypes,
  eventsOfType,
  expectMoney,
  getPlayer,
  ok,
  onlyEvent,
  own,
  patchState,
  placeOn,
  putCardOnTop,
  roll,
  setBuildings,
  setCash,
  setProperty,
  startGame,
} from './helpers';

function setup(options: Partial<RoomOptions> = {}, players = 2): GameState {
  const { state } = startGame({ players, seed: 'edifici', options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

function build(state: GameState, spaceIndex: number, playerId = 'p1'): CommandOk {
  return ok(state, playerId, { type: 'BUILD_HOUSE', spaceIndex });
}

function sell(state: GameState, spaceIndex: number, playerId = 'p1'): CommandOk {
  return ok(state, playerId, { type: 'SELL_HOUSE', spaceIndex });
}

describe('Costruzione — regole di edificazione', () => {
  it('serve il monopolio del gruppo (tutte le strade del gruppo possedute)', () => {
    let g = setup();
    g = own(g, 'p1', 6); // solo una via del gruppo azzurro
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');
    g = own(g, 'p1', [6, 8]); // manca 9
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 8 }, 'ILLEGAL_BUILD');

    // Il gruppo completo di un altro giocatore non è costruibile.
    let other = setup();
    other = own(other, 'p1', [6, 8, 9]);
    other = own(other, 'p2', 1);
    err(other, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 1 }, 'NOT_OWNER');
    err(other, 'p1', { type: 'SELL_HOUSE', spaceIndex: 1 }, 'NOT_OWNER');
  });

  it('edificazione uniforme: non si costruisce la seconda casa se un’altra via del gruppo è a 0', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);

    const b1 = build(g, 6);
    expect(b1.state.properties[6]!.houses).toBe(1);
    expect(cashOf(b1.state, 'p1')).toBe(1450);
    expect(b1.state.buildings).toEqual({ houses: 31, hotels: 12 });
    expect(eventsOfType(b1.events, 'BuildingBuilt')[0]).toMatchObject({
      playerId: 'p1',
      spaceIndex: 6,
      level: 1,
    });
    expect(expectMoney(b1.events, { from: 'p1', to: 'bank', amount: 50, reason: 'build' })).toBeDefined();

    // Seconda casa su 6 vietata finché 8 e 9 sono a 0.
    err(b1.state, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');

    const b2 = build(b1.state, 8);
    expect(b2.state.properties[8]!.houses).toBe(1);
    const b3 = build(b2.state, 9);
    expect(b3.state.properties[9]!.houses).toBe(1);
    expect(b3.state.buildings.houses).toBe(29);
    expect(cashOf(b3.state, 'p1')).toBe(1350);

    // Ora tutte a 1: si può salire a 2 su 6.
    const b4 = build(b3.state, 6);
    expect(b4.state.properties[6]!.houses).toBe(2);
    expect(b4.state.buildings.houses).toBe(28);
    expect(cashOf(b4.state, 'p1')).toBe(1300);
    expect(onlyEvent(b4.events, 'BuildingBuilt')).toMatchObject({ spaceIndex: 6, level: 2 });

    // Di nuovo vietato salire a 3 su 6 (8 e 9 sono ancora a 1).
    err(b4.state, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');

    const b5 = build(b4.state, 8);
    const b6 = build(b5.state, 9);
    const b7 = build(b6.state, 6);
    expect(b7.state.properties[6]!.houses).toBe(3);
    expect(b7.state.properties[8]!.houses).toBe(2);
    expect(b7.state.properties[9]!.houses).toBe(2);
    expect(cashOf(b7.state, 'p1')).toBe(1150);
  });

  it('non si costruisce se una via del gruppo è ipotecata (né sulla via ipotecata)', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    g = setProperty(g, 8, { mortgaged: true });
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 9 }, 'ILLEGAL_BUILD');
    g = setProperty(g, 8, { mortgaged: false });
    g = setProperty(g, 6, { mortgaged: true });
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 8 }, 'ILLEGAL_BUILD');
  });

  it('da 4 case ad albergo: 4 case tornano in banca e si consuma 1 albergo', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);

    // Sequenza uniforme fino a 4 case ciascuna (8 costruzioni).
    const sequence: Array<[number, number]> = [
      [1, 1],
      [3, 1],
      [1, 2],
      [3, 2],
      [1, 3],
      [3, 3],
      [1, 4],
      [3, 4],
    ];
    let st = g;
    for (const [spaceIndex, expectedLevel] of sequence) {
      const res = build(st, spaceIndex);
      expect(onlyEvent(res.events, 'BuildingBuilt')).toMatchObject({ spaceIndex, level: expectedLevel });
      expect(res.state.properties[spaceIndex]!.houses).toBe(expectedLevel);
      st = res.state;
    }
    expect(st.buildings).toEqual({ houses: 24, hotels: 12 });
    expect(cashOf(st, 'p1')).toBe(1100);

    // 4 -> 5 (albergo) su Vicolo Corto.
    const hotel = build(st, 1);
    expect(hotel.state.properties[1]!.houses).toBe(5);
    expect(hotel.state.properties[3]!.houses).toBe(4);
    expect(hotel.state.buildings).toEqual({ houses: 28, hotels: 11 });
    expect(cashOf(hotel.state, 'p1')).toBe(1050);
    expect(eventTypes(hotel.events)).toEqual(['MoneyTransferred', 'BuildingBuilt']);
    expect(onlyEvent(hotel.events, 'BuildingBuilt')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 1,
      level: 5,
    });
    expect(expectMoney(hotel.events, { from: 'p1', to: 'bank', amount: 50, reason: 'build' })).toBeDefined();

    // Anche sull'altra via del gruppo (livello 4 con l'altra a 5) si costruisce l'albergo.
    const hotel2 = build(hotel.state, 3);
    expect(hotel2.state.properties[1]!.houses).toBe(5);
    expect(hotel2.state.properties[3]!.houses).toBe(5);
    expect(hotel2.state.buildings).toEqual({ houses: 32, hotels: 10 });
    expect(cashOf(hotel2.state, 'p1')).toBe(1000);
  });

  it('non si può costruire l’albergo (4→5) se un’altra via del gruppo è sotto il livello 4', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    g = setProperty(g, 6, { houses: 4 });
    g = setProperty(g, 8, { houses: 3 });
    g = setProperty(g, 9, { houses: 4 });
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');
    // Con 8 a 4 l'albergo è consentito.
    g = setProperty(g, 8, { houses: 4 });
    const res = build(g, 6);
    expect(res.state.properties[6]!.houses).toBe(5);
  });

  it('non si costruisce oltre il livello 5 (albergo)', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = setProperty(g, 1, { houses: 5 });
    g = setProperty(g, 3, { houses: 5 });
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 1 }, 'ILLEGAL_BUILD');
  });

  it('scorte limitate di case (32): senza case in banca la costruzione è rifiutata', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]); // houseCost 50
    g = setBuildings(g, { houses: 1, hotels: 12 });

    const first = build(g, 1);
    expect(first.state.properties[1]!.houses).toBe(1);
    expect(first.state.buildings.houses).toBe(0);
    expect(cashOf(first.state, 'p1')).toBe(1450);

    // Ora la banca non ha più case: costruire su 3 fallisce e non consuma cash.
    errOneOf(first.state, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 3 }, [
      'ILLEGAL_BUILD',
      'INSUFFICIENT_FUNDS',
    ]);
    expect(first.state.properties[3]!.houses).toBe(0);
    expect(cashOf(first.state, 'p1')).toBe(1450);
  });

  it('scorte limitate di alberghi (12): senza alberghi in banca il 4→5 è rifiutato', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 4 });
    g = setBuildings(g, { houses: 24, hotels: 0 });
    errOneOf(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 1 }, ['ILLEGAL_BUILD', 'INSUFFICIENT_FUNDS']);
    expect(g.properties[1]!.houses).toBe(4);
    expect(cashOf(g, 'p1')).toBe(1500);
  });

  it('unlimitedBuildings: si costruisce anche con scorte della banca a zero', () => {
    // Case esaurite (1 in banca): si costruisce su entrambe le vie del gruppo.
    let houses = setup({ unlimitedBuildings: true });
    houses = own(houses, 'p1', [1, 3]);
    houses = setBuildings(houses, { houses: 1, hotels: 12 });
    const h1 = build(houses, 1);
    const h2 = build(h1.state, 3);
    expect(h2.state.properties[1]!.houses).toBe(1);
    expect(h2.state.properties[3]!.houses).toBe(1);
    expect(cashOf(h2.state, 'p1')).toBe(1400);

    // Alberghi esauriti:
    let hotels = setup({ unlimitedBuildings: true });
    hotels = own(hotels, 'p1', [1, 3]);
    hotels = setProperty(hotels, 1, { houses: 4 });
    hotels = setProperty(hotels, 3, { houses: 4 });
    hotels = setBuildings(hotels, { houses: 24, hotels: 0 });
    const hotel = build(hotels, 1);
    expect(hotel.state.properties[1]!.houses).toBe(5);
    expect(cashOf(hotel.state, 'p1')).toBe(1450);
  });

  it('cash insufficiente: BUILD_HOUSE rifiutato con INSUFFICIENT_FUNDS', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    g = setCash(g, 'p1', 49);
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'INSUFFICIENT_FUNDS');
    expect(g.properties[6]!.houses).toBe(0);
    expect(g.buildings).toEqual({ houses: 32, hotels: 12 });

    const enough = setCash(g, 'p1', 50);
    const res = build(enough, 6);
    expect(cashOf(res.state, 'p1')).toBe(0);
    expect(res.state.properties[6]!.houses).toBe(1);
  });

  it('vietato costruire o vendere su stazioni, società e caselle senza proprietà', () => {
    let g = setup();
    g = own(g, 'p1', [5, 12, 6, 8, 9]);
    errOneOf(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 5 }, ['ILLEGAL_BUILD', 'INVALID_SPACE']);
    errOneOf(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 12 }, ['ILLEGAL_BUILD', 'INVALID_SPACE']);
    errOneOf(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 5 }, ['ILLEGAL_SELL', 'INVALID_SPACE']);
    errOneOf(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 12 }, ['ILLEGAL_SELL', 'INVALID_SPACE']);
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 99 }, 'INVALID_SPACE');
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 0 }, 'INVALID_SPACE');
  });
});

describe('Vendita edifici', () => {
  it('vendita uniforme: si vende solo dalla via con più case (o pari al massimo delle altre)', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    g = setProperty(g, 6, { houses: 2 });
    g = setProperty(g, 8, { houses: 1 });
    g = setProperty(g, 9, { houses: 1 });
    g = setBuildings(g, { houses: 28, hotels: 12 });

    // 8 e 9 hanno 1 casa mentre 6 ne ha 2: non si possono vendere.
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 8 }, 'ILLEGAL_SELL');
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 9 }, 'ILLEGAL_SELL');

    // 6 ha il massimo: si vende (livello 1).
    const s1 = sell(g, 6);
    expect(s1.state.properties[6]!.houses).toBe(1);
    expect(cashOf(s1.state, 'p1')).toBe(1525);
    expect(s1.state.buildings).toEqual({ houses: 29, hotels: 12 });
    expect(eventsOfType(s1.events, 'BuildingSold')[0]).toMatchObject({
      playerId: 'p1',
      spaceIndex: 6,
      level: 1,
      refund: 25,
    });
    expect(expectMoney(s1.events, { from: 'bank', to: 'p1', amount: 25, reason: 'sellBuilding' })).toBeDefined();
    expect(s1.state.phase).toBe('awaiting_roll');

    // Ora tutte a 1: si può vendere su 8 -> 0.
    const s2 = sell(s1.state, 8);
    expect(s2.state.properties[8]!.houses).toBe(0);
    expect(cashOf(s2.state, 'p1')).toBe(1550);
    expect(s2.state.buildings.houses).toBe(30);
    expect(onlyEvent(s2.events, 'BuildingSold')).toMatchObject({ spaceIndex: 8, level: 0, refund: 25 });
  });

  it('vendita 1→0 e 4→3: rimborso floor(houseCost/2) e +1 casa in banca', () => {
    let g = setup();
    g = own(g, 'p1', [16, 18, 19]); // arancione, houseCost 100
    g = setProperty(g, 16, { houses: 1 });
    g = setProperty(g, 18, { houses: 1 });
    g = setProperty(g, 19, { houses: 1 });
    g = setBuildings(g, { houses: 29, hotels: 12 });
    const sold = sell(g, 16);
    expect(onlyEvent(sold.events, 'BuildingSold')).toMatchObject({ spaceIndex: 16, level: 0, refund: 50 });
    expect(cashOf(sold.state, 'p1')).toBe(1550);
    expect(sold.state.buildings.houses).toBe(30);

    let four = setup();
    four = own(four, 'p1', [1, 3]);
    four = setProperty(four, 1, { houses: 4 });
    four = setProperty(four, 3, { houses: 4 });
    four = setBuildings(four, { houses: 24, hotels: 12 });
    const down = sell(four, 1);
    expect(down.state.properties[1]!.houses).toBe(3);
    expect(down.state.properties[3]!.houses).toBe(4);
    expect(down.state.buildings.houses).toBe(25);
    expect(down.state.buildings.hotels).toBe(12);
    expect(onlyEvent(down.events, 'BuildingSold')).toMatchObject({ level: 3, refund: 25 });
    expect(cashOf(down.state, 'p1')).toBe(1525);
  });

  it('vendita 5→4 (albergo): +1 albergo in banca, -4 case in banca, rimborso floor(houseCost/2)', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = setProperty(g, 1, { houses: 5 });
    g = setProperty(g, 3, { houses: 4 });
    g = setBuildings(g, { houses: 28, hotels: 11 });

    const res = sell(g, 1);
    expect(eventTypes(res.events)).toEqual(['MoneyTransferred', 'BuildingSold']);
    expect(onlyEvent(res.events, 'BuildingSold')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 1,
      level: 4,
      refund: 25,
    });
    expect(expectMoney(res.events, { from: 'bank', to: 'p1', amount: 25, reason: 'sellBuilding' })).toBeDefined();
    expect(res.state.properties[1]!.houses).toBe(4);
    expect(res.state.properties[3]!.houses).toBe(4);
    expect(res.state.buildings).toEqual({ houses: 24, hotels: 12 });
    expect(cashOf(res.state, 'p1')).toBe(1525);
  });

  it('vendita 5→4 con meno di 4 case in banca: le case in banca si azzerano (max(0, houses-4))', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = setProperty(g, 1, { houses: 5 });
    g = setProperty(g, 3, { houses: 4 });
    g = setBuildings(g, { houses: 2, hotels: 11 });

    const res = sell(g, 1);
    expect(res.state.buildings).toEqual({ houses: 0, hotels: 12 });
    expect(res.state.properties[1]!.houses).toBe(4);
    expect(cashOf(res.state, 'p1')).toBe(1525);
    expect(onlyEvent(res.events, 'BuildingSold')).toMatchObject({ level: 4, refund: 25 });
  });

  it('vendita su via senza case o su proprietà di altri', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 6 }, 'ILLEGAL_SELL');

    let other = setup();
    other = own(other, 'p2', [1, 3]);
    other = setProperty(other, 1, { houses: 1 });
    other = setProperty(other, 3, { houses: 0 });
    err(other, 'p1', { type: 'SELL_HOUSE', spaceIndex: 1 }, 'NOT_OWNER');
  });
});

describe('Costruzione — fasi e giocatore', () => {
  it('consentita in awaiting_roll, awaiting_end_turn e pending_purchase (solo per l’attivo)', () => {
    // awaiting_roll
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    const inRoll = build(g, 6);
    expect(inRoll.state.properties[6]!.houses).toBe(1);
    expect(inRoll.state.phase).toBe('awaiting_roll');

    // awaiting_end_turn
    const endTurnPhase = patchState(inRoll.state, (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    const inEnd = build(endTurnPhase, 8);
    expect(inEnd.state.properties[8]!.houses).toBe(1);
    expect(inEnd.state.phase).toBe('awaiting_end_turn');
    const soldInEnd = sell(inEnd.state, 6);
    expect(soldInEnd.state.properties[6]!.houses).toBe(0);
    expect(soldInEnd.state.phase).toBe('awaiting_end_turn');

    // pending_purchase del giocatore attivo
    let pending = setup();
    pending = own(pending, 'p1', [6, 8, 9]);
    pending = own(pending, 'p2', [11, 13, 14]); // gruppo completo di p2
    pending = placeOn(pending, 'p1', 0);
    const offered = roll(pending, [1, 2]); // 0 -> 3 (Vicolo Stretto)
    expect(offered.state.phase).toBe('pending_purchase');
    // p2 (non attivo) non può costruire durante il pending_purchase di p1.
    errOneOf(offered.state, 'p2', { type: 'BUILD_HOUSE', spaceIndex: 11 }, [
      'NOT_YOUR_TURN',
      'WRONG_PHASE',
    ]);
    // p1 (attivo) può costruire sul proprio gruppo mentre decide sull'acquisto.
    const builtInPending = build(offered.state, 6);
    expect(builtInPending.state.properties[6]!.houses).toBe(1);
    expect(builtInPending.state.phase).toBe('pending_purchase');
    expect(builtInPending.state.pendingPurchase).toEqual({ spaceIndex: 3, playerId: 'p1', price: 60 });
    // E può anche vendere.
    const soldInPending = sell(builtInPending.state, 6);
    expect(soldInPending.state.properties[6]!.houses).toBe(0);
    expect(soldInPending.state.phase).toBe('pending_purchase');
  });

  it('in pending_debt il debitore può vendere/ipotecare ma non costruire né smortgaggiare; il creditore non può costruire', () => {
    let g = setup();
    // p2 possiede il gruppo marrone con albergo su 3; p1 atterra su 3 con cash 10.
    g = own(g, 'p2', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 });
    g = own(g, 'p1', [6, 8, 9]);
    g = setProperty(g, 6, { houses: 1 });
    g = setProperty(g, 8, { houses: 1 });
    g = setProperty(g, 9, { houses: 1 });
    g = own(g, 'p1', 11, { mortgaged: true });
    g = own(g, 'p2', [16, 18, 19]);
    g = setCash(g, 'p1', 10);
    g = placeOn(g, 'p1', 0);

    const rolled = roll(g, [1, 2]); // 0 -> 3, hotel di p2: affitto 450 > cash 10
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({ debtorId: 'p1', creditorId: 'p2', amount: 450 });

    // Diamo liquidità al debitore per isolare il controllo di fase.
    const richDebtor = setCash(rolled.state, 'p1', 500);

    errOneOf(richDebtor, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, [
      'WRONG_PHASE',
      'ILLEGAL_BUILD',
    ]);
    errOneOf(richDebtor, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 11 }, [
      'WRONG_PHASE',
      'CANNOT_UNMORTGAGE',
      'INVALID_COMMAND',
    ]);
    // Il creditore (non debitore) non può costruire durante il debito altrui.
    const richCreditor = setCash(rolled.state, 'p2', 2000);
    errOneOf(richCreditor, 'p2', { type: 'BUILD_HOUSE', spaceIndex: 16 }, [
      'NOT_YOUR_TURN',
      'WRONG_PHASE',
    ]);

    // Il debitore può vendere case (uniformemente) e ipotecare.
    const sold = sell(richDebtor, 6);
    expect(sold.state.properties[6]!.houses).toBe(0);
    expect(cashOf(sold.state, 'p1')).toBe(525);
    expect(sold.state.phase).toBe('pending_debt');
    expect(sold.state.debt?.amount).toBe(450);
    const afterAllSold = sell(sell(sold.state, 8).state, 9).state;
    expect(afterAllSold.properties[6]!.houses).toBe(0);
    expect(afterAllSold.properties[8]!.houses).toBe(0);
    expect(afterAllSold.properties[9]!.houses).toBe(0);
    expect(cashOf(afterAllSold, 'p1')).toBe(575);

    // Ora il gruppo non ha più edifici: l'ipoteca è consentita anche in pending_debt.
    const mortgaged6 = ok(afterAllSold, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 });
    expect(mortgaged6.state.properties[6]!.mortgaged).toBe(true);
    expect(cashOf(mortgaged6.state, 'p1')).toBe(625);
    expect(mortgaged6.state.phase).toBe('pending_debt');
    expect(mortgaged6.state.debt?.amount).toBe(450);
    // Viale Vesuvio (casella 9): ipoteca 60 (prezzo 120).
    const mortgaged9 = ok(mortgaged6.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 9 });
    expect(mortgaged9.state.properties[9]!.mortgaged).toBe(true);
    expect(cashOf(mortgaged9.state, 'p1')).toBe(685);
    expect(mortgaged9.state.phase).toBe('pending_debt');
  });

  it('vietata in pending_card, auction e game_over', () => {
    // pending_card
    let card = setup();
    card = own(card, 'p1', [6, 8, 9]);
    card = putCardOnTop(card, CARD.chance.collect50);
    card = placeOn(card, 'p1', 0);
    const drawn = roll(card, [3, 4]); // 0 -> 7 (Probabilità)
    expect(drawn.state.phase).toBe('pending_card');
    err(drawn.state, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(drawn.state, 'p1', { type: 'SELL_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(drawn.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, 'WRONG_PHASE');

    // auction
    let auction = setup();
    auction = own(auction, 'p1', [6, 8, 9]);
    auction = placeOn(auction, 'p1', 0);
    const offered = roll(auction, [1, 2]); // 0 -> 3 pending_purchase
    const inAuction = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' }).state;
    expect(inAuction.phase).toBe('auction');
    err(inAuction, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(inAuction, 'p2', { type: 'SELL_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(inAuction, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, 'WRONG_PHASE');

    // game_over
    let over = setup();
    over = own(over, 'p1', [6, 8, 9]);
    over = patchState(over, (draft) => {
      draft.phase = 'game_over';
      draft.winnerId = 'p2';
    });
    err(over, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(over, 'p1', { type: 'SELL_HOUSE', spaceIndex: 6 }, 'WRONG_PHASE');
    err(over, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, 'WRONG_PHASE');
  });

  it('gli errori non mutano lo stato e non emettono eventi', () => {
    let g = setup();
    g = own(g, 'p1', [6, 8, 9]);
    // Livelli 2,1,1: salire a 3 su 6 è vietato (2 > min(1,1)); vendere da 8 è vietato (1 < max(2,1)).
    g = setProperty(g, 6, { houses: 2 });
    g = setProperty(g, 8, { houses: 1 });
    g = setProperty(g, 9, { houses: 1 });
    const before = structuredClone(g);
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'ILLEGAL_BUILD');
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 8 }, 'ILLEGAL_SELL');
    expect(g).toEqual(before);
  });

  it('non consentita a un giocatore diverso dal proprietario', () => {
    let g = setup();
    g = own(g, 'p2', [6, 8, 9]);
    // p1 è attivo ma non proprietario.
    err(g, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 6 }, 'NOT_OWNER');
    err(g, 'p1', { type: 'SELL_HOUSE', spaceIndex: 6 }, 'NOT_OWNER');
    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 }, 'NOT_OWNER');
    expect(getPlayer(g, 'p2').cash).toBe(1500);
  });
});
