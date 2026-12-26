import { describe, expect, it } from 'vitest';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  CARD,
  cashOf,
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
  putCardOnTop,
  roll,
  setCash,
  setProperty,
  startGame,
} from './helpers';

function setup(options: Partial<RoomOptions> = {}, players = 2): GameState {
  const { state } = startGame({ players, seed: 'ipoteche', options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

describe('Ipoteche', () => {
  it('MORTGAGE_PROPERTY accredita metà prezzo (deed.mortgage) e imposta mortgaged', () => {
    // Strada: Vicolo Corto, ipoteca 30.
    let g = own(setup(), 'p1', 1);
    const res = ok(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(eventsOfType(res.events, 'MoneyTransferred')).toHaveLength(1);
    expect(expectMoney(res.events, { from: 'bank', to: 'p1', amount: 30, reason: 'mortgage' })).toBeDefined();
    expect(onlyEvent(res.events, 'PropertyMortgaged')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 1,
      amount: 30,
    });
    expect(cashOf(res.state, 'p1')).toBe(1530);
    expect(res.state.properties[1]).toEqual({ owner: 'p1', houses: 0, mortgaged: true });
    expect(res.state.phase).toBe('awaiting_roll');

    // Stazione: ipoteca 100.
    let station = own(setup(), 'p1', 5);
    const stRes = ok(station, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(onlyEvent(stRes.events, 'PropertyMortgaged')).toMatchObject({ spaceIndex: 5, amount: 100 });
    expect(cashOf(stRes.state, 'p1')).toBe(1600);

    // Società: ipoteca 75.
    let utility = own(setup(), 'p1', 12);
    const utRes = ok(utility, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 12 });
    expect(onlyEvent(utRes.events, 'PropertyMortgaged')).toMatchObject({ spaceIndex: 12, amount: 75 });
    expect(cashOf(utRes.state, 'p1')).toBe(1575);
  });

  it('MORTGAGE_PROPERTY vietato se il gruppo ha edifici (case o alberghi)', () => {
    let g = setup();
    g = own(g, 'p1', [1, 3]);
    g = setProperty(g, 3, { houses: 1 });

    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'CANNOT_MORTGAGE');
    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, 'CANNOT_MORTGAGE');
    expect(g.properties[1]!.mortgaged).toBe(false);
    expect(g.properties[3]!.mortgaged).toBe(false);

    // Un albergo sull'altra via blocca l'ipoteca sull'intero gruppo.
    const withHotel = setProperty(setProperty(g, 3, { houses: 5 }), 1, { houses: 4 });
    err(withHotel, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'CANNOT_MORTGAGE');

    // Edifici in un gruppo diverso non bloccano.
    let other = setup();
    other = own(other, 'p1', [1, 6, 8, 9]);
    other = setProperty(other, 8, { houses: 1 });
    other = setProperty(other, 6, { houses: 1 });
    other = setProperty(other, 9, { houses: 1 });
    const res = ok(other, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(res.state.properties[1]!.mortgaged).toBe(true);

    // Venduta l'unica casa, l'ipoteca torna possibile.
    const afterSell = ok(
      setProperty(own(setup(), 'p1', [1, 3]), 3, { houses: 1 }),
      'p1',
      { type: 'SELL_HOUSE', spaceIndex: 3 },
    );
    const mortgaged = ok(afterSell.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(mortgaged.state.properties[1]!.mortgaged).toBe(true);
  });

  it('non si può ipotecare due volte la stessa proprietà', () => {
    let g = own(setup(), 'p1', 1, { mortgaged: true });
    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'CANNOT_MORTGAGE');
    expect(g.properties[1]!.mortgaged).toBe(true);
    expect(cashOf(g, 'p1')).toBe(1500);

    let station = own(setup(), 'p1', 5, { mortgaged: true });
    err(station, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 }, 'CANNOT_MORTGAGE');
  });

  it('MORTGAGE_PROPERTY: proprietà di altri, inesistente o non posseduta', () => {
    let g = setup();
    g = own(g, 'p2', 1);
    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'NOT_OWNER');
    err(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }, 'NOT_OWNER');
    errOneOf(setup(), 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 0 }, ['INVALID_SPACE', 'NOT_OWNER']);
    errOneOf(setup(), 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 99 }, ['INVALID_SPACE', 'NOT_OWNER']);
  });

  it('UNMORTGAGE_PROPERTY costa Math.round(mortgage * 1.1) e ripristina la proprietà', () => {
    // Strada: 30 -> 33
    let g = own(setup(), 'p1', 1, { mortgaged: true });
    const res = ok(g, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 33,
      reason: 'unmortgage',
    });
    expect(onlyEvent(res.events, 'PropertyUnmortgaged')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 1,
      cost: 33,
    });
    expect(cashOf(res.state, 'p1')).toBe(1467);
    expect(res.state.properties[1]).toEqual({ owner: 'p1', houses: 0, mortgaged: false });
    expect(res.state.phase).toBe('awaiting_roll');

    // Stazione: 100 -> 110
    let station = own(setup(), 'p1', 5, { mortgaged: true });
    const stRes = ok(station, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(onlyEvent(stRes.events, 'PropertyUnmortgaged')).toMatchObject({ cost: 110 });
    expect(cashOf(stRes.state, 'p1')).toBe(1390);

    // Società: 75 * 1.1 = 82.5 -> arrotondato a 83
    let utility = own(setup(), 'p1', 12, { mortgaged: true });
    const utRes = ok(utility, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 12 });
    expect(Math.round(75 * 1.1)).toBe(83);
    expect(onlyEvent(utRes.events, 'PropertyUnmortgaged')).toMatchObject({ cost: 83 });
    expect(onlyEvent(utRes.events, 'MoneyTransferred')).toMatchObject({ amount: 83 });
    expect(cashOf(utRes.state, 'p1')).toBe(1417);
  });

  it('UNMORTGAGE_PROPERTY: fondi insufficienti, proprietà non ipotecata, non proprietario', () => {
    let g = own(setup(), 'p1', 1, { mortgaged: true });
    const poor = setCash(g, 'p1', 32);
    err(poor, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, 'INSUFFICIENT_FUNDS');
    expect(poor.properties[1]!.mortgaged).toBe(true);
    expect(cashOf(poor, 'p1')).toBe(32);

    // Con esattamente 33 si può.
    const exact = setCash(g, 'p1', 33);
    const paid = ok(exact, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(cashOf(paid.state, 'p1')).toBe(0);
    expect(paid.state.properties[1]!.mortgaged).toBe(false);

    let notMortgaged = own(setup(), 'p1', 1);
    err(notMortgaged, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, 'CANNOT_UNMORTGAGE');

    let other = own(setup(), 'p2', 1, { mortgaged: true });
    err(other, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, 'NOT_OWNER');
    errOneOf(setup(), 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 0 }, ['INVALID_SPACE', 'NOT_OWNER']);
  });

  it('ipoteca e smortgaggio non alimentano il piatto del Parcheggio (jackpot) e non cambiano la fase', () => {
    let g = own(setup({ freeParkingJackpot: true }), 'p1', 1);
    const mortgaged = ok(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(mortgaged.state.pot).toBe(0);
    expect(cashOf(mortgaged.state, 'p1')).toBe(1530);
    const unmortgaged = ok(mortgaged.state, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(unmortgaged.state.pot).toBe(0);
    expect(cashOf(unmortgaged.state, 'p1')).toBe(1497);
  });

  it('nessun affitto su strada ipotecata; dopo lo smortgaggio l’affitto torna dovuto', () => {
    let g = setup();
    g = own(g, 'p1', 1);
    g = patchState(g, (draft) => {
      draft.activePlayerId = 'p2';
    });
    g = placeOn(g, 'p2', 38);
    const rentBefore = roll(g, [1, 2]); // 38 -> 1, +200 stipendio, -2 affitto
    expect(cashOf(rentBefore.state, 'p1')).toBe(1502);
    expect(cashOf(rentBefore.state, 'p2')).toBe(1698);
    const rentEvent = onlyEvent(rentBefore.events, 'RentCharged');
    expect(rentEvent).toMatchObject({ spaceIndex: 1, amount: 2 });

    // Ipoteca la strada: p2 atterra di nuovo e non paga nulla.
    let forMortgage = patchState(rentBefore.state, (draft) => {
      draft.activePlayerId = 'p1';
      draft.phase = 'awaiting_roll';
    });
    const mortgaged = ok(forMortgage, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    let p2Turn = patchState(mortgaged.state, (draft) => {
      draft.activePlayerId = 'p2';
      draft.phase = 'awaiting_roll';
    });
    p2Turn = placeOn(p2Turn, 'p2', 38);
    const onMortgaged = roll(p2Turn, [1, 2]);
    expect(moneyEvents(onMortgaged.events)).toHaveLength(0);
    expect(cashOf(onMortgaged.state, 'p1')).toBe(1532);
    expect(cashOf(onMortgaged.state, 'p2')).toBe(1898);
    expect(onMortgaged.state.phase).toBe('awaiting_end_turn');
    expect(eventsOfType(onMortgaged.events, 'RentCharged').every((e) => e.amount === 0)).toBe(true);

    // Smortgaggio: l'affitto torna dovuto.
    let forUnmortgage = patchState(onMortgaged.state, (draft) => {
      draft.activePlayerId = 'p1';
      draft.phase = 'awaiting_roll';
    });
    const unmortgaged = ok(forUnmortgage, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    let again = patchState(unmortgaged.state, (draft) => {
      draft.activePlayerId = 'p2';
      draft.phase = 'awaiting_roll';
    });
    again = placeOn(again, 'p2', 38);
    const chargedAgain = roll(again, [1, 2]);
    expect(onlyEvent(chargedAgain.events, 'RentCharged')).toMatchObject({ spaceIndex: 1, amount: 2 });
    const cashAfter = cashOf(chargedAgain.state, 'p1');
    // 1532 - 33 (smortgaggio) + 2 (affitto) = 1501
    expect(cashAfter).toBe(1501);
    expect(cashOf(chargedAgain.state, 'p2')).toBe(1898 + 200 - 2);
  });

  it('fasi: ipoteca/smortgaggio consentiti in awaiting_end_turn, pending_purchase e pending_debt (debitore), vietati in pending_card, auction, game_over', () => {
    // awaiting_end_turn
    let end = own(setup(), 'p1', 1);
    end = patchState(end, (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    const inEnd = ok(end, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(inEnd.state.properties[1]!.mortgaged).toBe(true);
    expect(inEnd.state.phase).toBe('awaiting_end_turn');
    const inEndUnmortgage = ok(inEnd.state, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(inEndUnmortgage.state.properties[1]!.mortgaged).toBe(false);
    expect(inEndUnmortgage.state.phase).toBe('awaiting_end_turn');

    // pending_purchase (attivo)
    let pending = own(setup(), 'p1', 1);
    pending = placeOn(pending, 'p1', 0);
    const offered = roll(pending, [1, 2]); // 0 -> 3 pending_purchase
    expect(offered.state.phase).toBe('pending_purchase');
    const inPurchase = ok(offered.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(inPurchase.state.properties[1]!.mortgaged).toBe(true);
    expect(inPurchase.state.phase).toBe('pending_purchase');
    expect(inPurchase.state.pendingPurchase).toEqual({ spaceIndex: 3, playerId: 'p1', price: 60 });

    // pending_card
    let card = own(setup(), 'p1', 1);
    card = putCardOnTop(card, CARD.chance.collect50);
    card = placeOn(card, 'p1', 0);
    const drawn = roll(card, [3, 4]);
    expect(drawn.state.phase).toBe('pending_card');
    err(drawn.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'WRONG_PHASE');

    // auction
    let auction = own(setup(), 'p1', 1);
    auction = placeOn(auction, 'p1', 0);
    const inAuction = ok(roll(auction, [1, 2]).state, 'p1', { type: 'DECLINE_PROPERTY' }).state;
    expect(inAuction.phase).toBe('auction');
    err(inAuction, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'WRONG_PHASE');

    // game_over
    let over = own(setup(), 'p1', 1);
    over = patchState(over, (draft) => {
      draft.phase = 'game_over';
      draft.winnerId = 'p2';
    });
    err(over, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, 'WRONG_PHASE');
    err(over, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 }, 'WRONG_PHASE');
  });

  it('in pending_debt il debitore può ipotecare (senza edifici nel gruppo), non smortgaggiare', () => {
    let g = setup();
    g = own(g, 'p2', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 }); // hotel: affitto 450
    g = own(g, 'p1', 6); // ipotecabile 50
    g = own(g, 'p1', 11, { mortgaged: true }); // smortgaggio 77
    g = own(g, 'p2', 16); // proprietà libera del creditore
    g = setCash(g, 'p1', 10);
    g = placeOn(g, 'p1', 0);
    const rolled = roll(g, [1, 2]); // 0 -> 3, debito 450 verso p2
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({ debtorId: 'p1', creditorId: 'p2', amount: 450 });

    const withCash = setCash(rolled.state, 'p1', 200);
    const mortgaged = ok(withCash, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 });
    expect(mortgaged.state.properties[6]!.mortgaged).toBe(true);
    expect(cashOf(mortgaged.state, 'p1')).toBe(250);
    expect(mortgaged.state.phase).toBe('pending_debt');
    expect(mortgaged.state.debt?.amount).toBe(450);

    errOneOf(mortgaged.state, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 11 }, [
      'WRONG_PHASE',
      'CANNOT_UNMORTGAGE',
      'INVALID_COMMAND',
    ]);
    // Il creditore non può ipotecare le proprie proprietà durante il debito altrui.
    const richCreditor = setCash(rolled.state, 'p2', 1500);
    errOneOf(richCreditor, 'p2', { type: 'MORTGAGE_PROPERTY', spaceIndex: 16 }, [
      'NOT_YOUR_TURN',
      'WRONG_PHASE',
    ]);
  });

  it('giro completo ipoteca → smortgaggio: saldo netto -3 su strada da 30 e proprietà riutilizzabile', () => {
    let g = own(setup(), 'p1', 1);
    const m = ok(g, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    const u = ok(m.state, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(cashOf(u.state, 'p1')).toBe(1497);
    expect(u.state.properties[1]).toEqual({ owner: 'p1', houses: 0, mortgaged: false });
    expect(getPlayer(u.state, 'p1').cash).toBe(1497);
  });
});
