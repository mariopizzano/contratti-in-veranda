import { describe, expect, it } from 'vitest';
import { netWorth } from '@monopoly/game-engine';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  THEME,
  cashOf,
  clone,
  err,
  errOneOf,
  eventsOfType,
  expectMoney,
  getPlayer,
  moneyEvents,
  ok,
  onlyEvent,
  own,
  patchState,
  placeOn,
  roll,
  setCash,
  setProperty,
  startGame,
} from './helpers';

function setup(options: Partial<RoomOptions> = {}, players = 2): GameState {
  const { state } = startGame({ players, seed: 'proprieta', options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

function asActive(state: GameState, playerId: string, position?: number): GameState {
  const next = patchState(state, (draft) => {
    draft.activePlayerId = playerId;
  });
  return position === undefined ? next : placeOn(next, playerId, position);
}

describe('Acquisto proprietà', () => {
  it('atterrare su una proprietà libera emette PropertyOffered e apre pending_purchase', () => {
    let g = setup();
    g = placeOn(g, 'p1', 0);
    const res = roll(g, [1, 2]); // 0 -> 3 Vicolo Stretto (prezzo 60)

    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'PropertyOffered']);
    expect(onlyEvent(res.events, 'PropertyOffered')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 3,
      price: 60,
    });
    expect(res.state.phase).toBe('pending_purchase');
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 3, playerId: 'p1', price: 60 });
    expect(res.state.properties[3]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(cashOf(res.state, 'p1')).toBe(1500);
  });

  it('BUY_PROPERTY trasferisce il prezzo alla banca, assegna la proprietà e chiude il tiro', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);
    const res = ok(offered.state, 'p1', { type: 'BUY_PROPERTY' });

    expect(moneyEvents(res.events, { from: 'p1', to: 'bank', amount: 60, reason: 'purchase' })).toHaveLength(1);
    expect(onlyEvent(res.events, 'PropertyBought')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 3,
      price: 60,
      viaAuction: false,
    });
    expect(cashOf(res.state, 'p1')).toBe(1440);
    expect(res.state.properties[3]).toEqual({ owner: 'p1', houses: 0, mortgaged: false });
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(eventsOfType(res.events, 'PropertyOffered')).toHaveLength(0);
  });

  it('BUY_PROPERTY con cash esattamente pari al prezzo lascia il saldo a zero', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);
    g = setCash(offered.state, 'p1', 60);
    const res = ok(g, 'p1', { type: 'BUY_PROPERTY' });
    expect(cashOf(res.state, 'p1')).toBe(0);
    expect(res.state.properties[3]!.owner).toBe('p1');
  });

  it('BUY_PROPERTY con fondi insufficienti è rifiutato senza cambiare stato', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);
    g = setCash(offered.state, 'p1', 59);

    err(g, 'p1', { type: 'BUY_PROPERTY' }, 'INSUFFICIENT_FUNDS');
    expect(g.phase).toBe('pending_purchase');
    expect(g.pendingPurchase).toEqual({ spaceIndex: 3, playerId: 'p1', price: 60 });
    expect(g.properties[3]!.owner).toBeNull();
    expect(cashOf(g, 'p1')).toBe(59);
  });

  it('BUY_PROPERTY e DECLINE_PROPERTY: solo il giocatore attivo e solo in pending_purchase', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);

    err(offered.state, 'p2', { type: 'BUY_PROPERTY' }, 'NOT_YOUR_TURN');
    err(offered.state, 'p2', { type: 'DECLINE_PROPERTY' }, 'NOT_YOUR_TURN');
    err(g, 'p1', { type: 'BUY_PROPERTY' }, 'WRONG_PHASE');
    err(g, 'p1', { type: 'DECLINE_PROPERTY' }, 'WRONG_PHASE');
    err(g, 'p2', { type: 'BUY_PROPERTY' }, 'WRONG_PHASE');
    err(g, 'p2', { type: 'DECLINE_PROPERTY' }, 'WRONG_PHASE');
    errOneOf(g, 'p1', { type: 'BUY_PROPERTY' }, ['WRONG_PHASE', 'NOT_YOUR_TURN']);
    errOneOf(g, 'p1', { type: 'DECLINE_PROPERTY' }, ['WRONG_PHASE', 'NOT_YOUR_TURN']);
  });

  it('DECLINE_PROPERTY senza asta lascia la proprietà alla banca e chiude il tiro senza eventi', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);
    const seqBefore = offered.state.seq;

    const declined = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.events).toEqual([]);
    expect(declined.state.seq).toBe(seqBefore);
    expect(declined.state.phase).toBe('awaiting_end_turn');
    expect(declined.state.pendingPurchase).toBeNull();
    expect(declined.state.properties[3]!.owner).toBeNull();
    expect(cashOf(declined.state, 'p1')).toBe(1500);
    expect(declined.state.turnNumber).toBe(1);
    expect(declined.state.activePlayerId).toBe('p1');
  });

  it('DECLINE_PROPERTY con doppio e senza asta torna in awaiting_roll con rollAgain', () => {
    let g = setup({ auction: false });
    g = placeOn(g, 'p1', 12);
    const offered = roll(g, [1, 1]); // 12 -> 14 (Piazza Università, 160)
    expect(offered.state.pendingPurchase?.spaceIndex).toBe(14);
    const declined = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_roll');
    expect(declined.state.rollAgain).toBe(true);
    expect(declined.state.activePlayerId).toBe('p1');
    expect(eventsOfType(declined.events, 'TurnStarted')).toHaveLength(0);
  });

  it('DECLINE_PROPERTY con asta attiva avvia l’asta (AuctionStarted, fase auction)', () => {
    let g = setup({ auction: true });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]);
    const declined = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });

    const started = onlyEvent(declined.events, 'AuctionStarted');
    expect(started).toMatchObject({ spaceIndex: 3, minBid: 10 });
    expect([...started.bidders].sort()).toEqual(['p1', 'p2']);
    expect(declined.state.phase).toBe('auction');
    expect(declined.state.pendingPurchase).toBeNull();
    expect(declined.state.auction).toMatchObject({
      spaceIndex: 3,
      highestBidder: null,
      passed: [],
      minBid: 10,
    });
    expect([...declined.state.auction!.activeBidders].sort()).toEqual(['p1', 'p2']);
    expect(declined.state.properties[3]!.owner).toBeNull();
    expect(cashOf(declined.state, 'p1')).toBe(1500);
  });
});

describe('Affitti', () => {
  it('affitto base di una strada senza monopolio', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = asActive(g, 'p2', 38);
    const res = roll(g, [1, 2]); // 38 + 3 = 41 -> 1, passando dal VIA (+200)

    const moved = onlyEvent(res.events, 'TokenMoved');
    expect(moved).toMatchObject({ from: 38, to: 1, passedGo: true, salary: 200 });
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p2',
      ownerId: 'p1',
      spaceIndex: 1,
      amount: 2,
      fullGroup: false,
    });
    expect(expectMoney(res.events, { from: 'p2', to: 'p1', amount: 2, reason: 'rent' })).toBeDefined();
    expect(cashOf(res.state, 'p1')).toBe(1502);
    expect(cashOf(res.state, 'p2')).toBe(1698);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pendingPurchase).toBeNull();
    expect(eventsOfType(res.events, 'PropertyOffered')).toHaveLength(0);
  });

  it('affitto con monopoly (stesse due strade del gruppo) raddoppia la rendita base', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = asActive(g, 'p2', 0);
    const res = roll(g, [1, 2]); // 0 -> 3 (Vicolo Stretto)
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p2',
      ownerId: 'p1',
      spaceIndex: 3,
      amount: 8, // rent[0] di Vicolo Stretto = 4, x2
      fullGroup: true,
    });
    expect(cashOf(res.state, 'p1')).toBe(1508);
    expect(cashOf(res.state, 'p2')).toBe(1492);
  });

  it('il raddoppio di gruppo resta attivo anche se un’altra via del gruppo è ipotecata', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = own(g, 'p1', 3, { mortgaged: true });
    g = asActive(g, 'p2', 38);
    const res = roll(g, [1, 2]); // -> 1 (non ipotecata)
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      spaceIndex: 1,
      amount: 4,
      fullGroup: true,
    });
    expect(cashOf(res.state, 'p1')).toBe(1504);

    // Atterrando sulla via ipotecata invece non si paga nulla (nuovo tiro).
    const nextTurn = patchState(res.state, (draft) => {
      draft.phase = 'awaiting_roll';
    });
    const onMortgaged = roll(asActive(nextTurn, 'p2', 0), [1, 2]); // 0 -> 3 (ipotecata)
    expect(moneyEvents(onMortgaged.events)).toHaveLength(0);
    expect(cashOf(onMortgaged.state, 'p1')).toBe(1504);
    expect(cashOf(onMortgaged.state, 'p2')).toBe(1696);
    const rent = eventsOfType(onMortgaged.events, 'RentCharged');
    expect(rent.every((e) => e.amount === 0)).toBe(true);
    expect(onMortgaged.state.phase).toBe('awaiting_end_turn');
  });

  it('affitto con case e con albergo usa la tabella rent[livello]', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = own(g, 'p1', 3);
    g = setProperty(g, 1, { houses: 3 });
    g = setProperty(g, 3, { houses: 3 });
    g = asActive(g, 'p2', 38);
    const withHouses = roll(g, [1, 2]); // -> 1
    expect(onlyEvent(withHouses.events, 'RentCharged')).toMatchObject({
      spaceIndex: 1,
      amount: 90,
      payerId: 'p2',
      ownerId: 'p1',
    });
    expect(cashOf(withHouses.state, 'p1')).toBe(1590);
    expect(cashOf(withHouses.state, 'p2')).toBe(1610);

    let h = setup();
    h = own(h, 'p1', 1);
    h = own(h, 'p1', 3);
    h = setProperty(h, 1, { houses: 5 });
    h = setProperty(h, 3, { houses: 4 });
    h = asActive(h, 'p2', 38);
    const withHotel = roll(h, [1, 2]); // -> 1
    expect(onlyEvent(withHotel.events, 'RentCharged')).toMatchObject({
      spaceIndex: 1,
      amount: 250,
    });
    expect(cashOf(withHotel.state, 'p1')).toBe(1750);
    expect(cashOf(withHotel.state, 'p2')).toBe(1450);
  });

  it('stazioni: la rendita dipende dal numero di stazioni possedute (1..4)', () => {
    // 1 stazione
    let one = setup();
    one = own(one, 'p1', 5);
    one = asActive(one, 'p2', 0);
    const r1 = roll(one, [1, 4]); // 0 -> 5
    expect(onlyEvent(r1.events, 'RentCharged')).toMatchObject({ spaceIndex: 5, amount: 25 });
    expect(cashOf(r1.state, 'p1')).toBe(1525);
    expect(cashOf(r1.state, 'p2')).toBe(1475);

    // 2 stazioni
    let two = setup();
    two = own(two, 'p1', [5, 15]);
    two = asActive(two, 'p2', 0);
    const r2 = roll(two, [1, 4]);
    expect(onlyEvent(r2.events, 'RentCharged')).toMatchObject({ spaceIndex: 5, amount: 50 });
    expect(cashOf(r2.state, 'p1')).toBe(1550);

    // 3 stazioni
    let three = setup();
    three = own(three, 'p1', [5, 15, 25]);
    three = asActive(three, 'p2', 0);
    const r3 = roll(three, [1, 4]);
    expect(onlyEvent(r3.events, 'RentCharged')).toMatchObject({ spaceIndex: 5, amount: 100 });

    // 4 stazioni
    let four = setup();
    four = own(four, 'p1', [5, 15, 25, 35]);
    four = asActive(four, 'p2', 29);
    const r4 = roll(four, [2, 4]); // 29 + 6 = 35
    expect(onlyEvent(r4.events, 'RentCharged')).toMatchObject({ spaceIndex: 35, amount: 200 });
    expect(cashOf(r4.state, 'p1')).toBe(1700);
    expect(cashOf(r4.state, 'p2')).toBe(1300);
  });

  it('stazioni: le stazioni ipotecate contano nel numero possedute, ma la stazione ipotecata non dà affitto', () => {
    let g = setup();
    g = own(g, 'p1', 5);
    g = own(g, 'p1', 15, { mortgaged: true });
    g = asActive(g, 'p2', 0);
    const res = roll(g, [1, 4]); // -> 5, 2 stazioni possedute (una ipotecata) -> 50
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({ spaceIndex: 5, amount: 50 });
    expect(cashOf(res.state, 'p1')).toBe(1550);
    expect(cashOf(res.state, 'p2')).toBe(1450);

    const nextTurn = patchState(res.state, (draft) => {
      draft.phase = 'awaiting_roll';
    });
    const onMortgaged = roll(asActive(nextTurn, 'p2', 10), [2, 3]); // 10 -> 15 (ipotecata)
    expect(moneyEvents(onMortgaged.events)).toHaveLength(0);
    expect(cashOf(onMortgaged.state, 'p1')).toBe(1550);
    expect(cashOf(onMortgaged.state, 'p2')).toBe(1450);
    expect(onMortgaged.state.phase).toBe('awaiting_end_turn');
  });

  it('società: moltiplicatore 4x con una società e 10x con due, sul totale dei dadi del tiro', () => {
    // 1 società, totale dadi 5 -> 20
    let single = setup();
    single = own(single, 'p1', 12);
    single = asActive(single, 'p2', 7);
    const r1 = roll(single, [2, 3]); // 7 + 5 = 12
    expect(onlyEvent(r1.events, 'RentCharged')).toMatchObject({
      payerId: 'p2',
      ownerId: 'p1',
      spaceIndex: 12,
      amount: 20,
    });
    expect(cashOf(r1.state, 'p1')).toBe(1520);
    expect(cashOf(r1.state, 'p2')).toBe(1480);

    // 2 società, totale dadi 10 -> 100
    let both = setup();
    both = own(both, 'p1', [12, 28]);
    both = asActive(both, 'p2', 2);
    const r2 = roll(both, [4, 6]); // 2 + 10 = 12
    expect(onlyEvent(r2.events, 'RentCharged')).toMatchObject({ spaceIndex: 12, amount: 100 });
    expect(cashOf(r2.state, 'p1')).toBe(1600);
    expect(cashOf(r2.state, 'p2')).toBe(1400);

    // 2 società di cui una ipotecata: conta comunque 2 -> 10x, totale dadi 10 -> 100
    let mortgagedOther = setup();
    mortgagedOther = own(mortgagedOther, 'p1', 12);
    mortgagedOther = own(mortgagedOther, 'p1', 28, { mortgaged: true });
    mortgagedOther = asActive(mortgagedOther, 'p2', 2);
    const r3 = roll(mortgagedOther, [4, 6]);
    expect(onlyEvent(r3.events, 'RentCharged')).toMatchObject({ spaceIndex: 12, amount: 100 });
    expect(cashOf(r3.state, 'p1')).toBe(1600);

    // Società ipotecata: rendita 0
    let mortgaged = setup();
    mortgaged = own(mortgaged, 'p1', [12, 28]);
    mortgaged = setProperty(mortgaged, 12, { mortgaged: true });
    mortgaged = asActive(mortgaged, 'p2', 2);
    const r4 = roll(mortgaged, [4, 6]); // 2 -> 12 ipotecata
    expect(moneyEvents(r4.events)).toHaveLength(0);
    expect(cashOf(r4.state, 'p1')).toBe(1500);
    expect(cashOf(r4.state, 'p2')).toBe(1500);
    expect(r4.state.phase).toBe('awaiting_end_turn');
  });

  it('atterrare su una proprietà propria non produce affitto né acquisto', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = asActive(g, 'p1', 38);
    const res = roll(g, [1, 2]); // 38 + 3 -> 1 (propria), +200 di stipendio
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    expect(cashOf(res.state, 'p1')).toBe(1700);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pendingPurchase).toBeNull();
    expect(eventsOfType(res.events, 'RentCharged')).toHaveLength(0);
  });

  it('affitto esattamente pari al cash: si paga fino a zero senza debito', () => {
    let limit = setup();
    limit = own(limit, 'p1', [1, 3]);
    limit = asActive(limit, 'p2', 0);
    limit = setCash(limit, 'p2', 8);
    const paid = roll(limit, [1, 2]); // 0 -> 3, affitto 8 (monopoly)
    expect(onlyEvent(paid.events, 'RentCharged')).toMatchObject({ spaceIndex: 3, amount: 8 });
    expect(cashOf(paid.state, 'p2')).toBe(0);
    expect(cashOf(paid.state, 'p1')).toBe(1508);
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(eventsOfType(paid.events, 'DebtStarted')).toHaveLength(0);
    expect(paid.state.debt).toBeNull();
  });

  it('affitto superiore al cash: si apre un debito verso il proprietario (reason rent)', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = own(g, 'p1', 3);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 });
    g = asActive(g, 'p2', 0);
    g = setCash(g, 'p2', 100);

    const res = roll(g, [1, 2]); // 0 -> 3, affitto albergo 450
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p2',
      ownerId: 'p1',
      spaceIndex: 3,
      amount: 450,
    });
    expect(onlyEvent(res.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p2',
      creditorId: 'p1',
      amount: 450,
      reason: 'rent',
    });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(res.state.phase).toBe('pending_debt');
    expect(res.state.debt).toMatchObject({
      debtorId: 'p2',
      creditorId: 'p1',
      amount: 450,
      reason: 'rent',
    });
    expect(cashOf(res.state, 'p2')).toBe(100);
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(getPlayer(res.state, 'p2').position).toBe(3);
    expect(res.state.properties[3]!.owner).toBe('p1');
  });

  it('affitto verso un altro proprietario con gruppo incompleto', () => {
    let g = setup({}, 3);
    g = own(g, 'p2', 6);
    g = asActive(g, 'p1', 0);
    // 0 -> 6 con [2,4] (totale 6, non doppio)
    const res = roll(g, [2, 4]);
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 6,
      amount: 6,
      fullGroup: false,
    });
    expect(cashOf(res.state, 'p2')).toBe(1506);
    expect(cashOf(res.state, 'p1')).toBe(1494);
  });
});

describe('netWorth', () => {
  it('all’inizio vale il cash iniziale', () => {
    const g = setup();
    expect(netWorth(g, 'p1', THEME)).toBe(1500);
    expect(netWorth(g, 'p2', THEME)).toBe(1500);
  });

  it('somma cash, prezzo delle proprietà possedute e livello * houseCost delle strade', () => {
    let g = setup({}, 2);
    g = setCash(g, 'p1', 123);
    g = own(g, 'p1', 1);
    g = setProperty(g, 1, { houses: 2 }); // 60 + 2*50 = 160
    g = own(g, 'p1', 3);
    g = setProperty(g, 3, { houses: 5 }); // albergo: 60 + 5*50 = 310
    g = own(g, 'p1', 5); // stazione 200
    g = own(g, 'p1', 12); // società 150
    g = own(g, 'p1', 11, { mortgaged: true }); // ipotecata: prezzo 140 meno il prestito di 70
    g = own(g, 'p2', 13); // di un altro: non conta per p1

    const snapshot = clone(g);
    expect(netWorth(g, 'p1', THEME)).toBe(1013);
    expect(netWorth(g, 'p1', THEME)).toBe(1013);
    expect(g).toEqual(snapshot);
    expect(netWorth(g, 'p2', THEME)).toBe(1500 + 140);
    // PNG/fallito senza proprietà: 0.
    const bankrupted = setCash(g, 'p1', 0);
    const cleaned = own(bankrupted, 'p2', [1, 3, 5, 12, 11]);
    expect(netWorth(cleaned, 'p1', THEME)).toBe(0);
  });
});
