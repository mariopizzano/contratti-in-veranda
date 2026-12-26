import { describe, expect, it } from 'vitest';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  cashOf,
  endTurn,
  errOneOf,
  eventsOfType,
  expectMoney,
  moneyEvents,
  ok,
  onlyEvent,
  own,
  patchState,
  placeOn,
  roll,
  setCash,
  startGame,
} from './helpers';

function setup(options: Partial<RoomOptions> = {}, players = 2): GameState {
  const { state } = startGame({ players, seed: 'tasse', options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

describe('Tasse', () => {
  it('Tassa patrimoniale (casella 4): paga M200 alla banca', () => {
    let g = setup();
    g = placeOn(g, 'p1', 0);
    const res = roll(g, [1, 3]); // 0 -> 4

    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'MoneyTransferred']);
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 200,
      reason: 'tax',
    });
    expect(cashOf(res.state, 'p1')).toBe(1300);
    expect(res.state.pot).toBe(0);
    expect(getPosition(res.state, 'p1')).toBe(4);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.debt).toBeNull();
  });

  it('Tassa di lusso (casella 38): paga M100 alla banca', () => {
    let g = setup();
    g = placeOn(g, 'p1', 35);
    const res = roll(g, [1, 2]); // 35 -> 38

    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 100,
      reason: 'tax',
    });
    expect(cashOf(res.state, 'p1')).toBe(1400);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('tax con cash esattamente sufficiente lascia il saldo a zero senza debito', () => {
    let g = setup();
    g = placeOn(g, 'p1', 0);
    g = setCash(g, 'p1', 200);
    const res = roll(g, [1, 3]); // -> 4, tassa 200
    expect(cashOf(res.state, 'p1')).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.debt).toBeNull();
    expect(eventsOfType(res.events, 'DebtStarted')).toHaveLength(0);
  });

  it('tassa con cash insufficiente: pending_debt verso la banca (reason tax), poi fondi e PAY_DEBT', () => {
    let g = setup();
    g = placeOn(g, 'p1', 0);
    g = setCash(g, 'p1', 100);
    g = own(g, 'p1', 5); // stazione, ipoteca 100

    const res = roll(g, [1, 3]); // -> 4, tassa 200
    const st = res.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
      reason: 'tax',
    });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.resume ?? null).toBeNull();
    expect(onlyEvent(res.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
      reason: 'tax',
    });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(cashOf(st, 'p1')).toBe(100);
    expect(st.pot).toBe(0);

    // Non può pagare: il debito resta.
    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    // Ipoteca la stazione per avere M100 (100 + 100 = 200).
    const mortgaged = ok(st, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(200);
    expect(mortgaged.state.phase).toBe('pending_debt');
    expect(mortgaged.state.debt?.amount).toBe(200);

    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'bank', amount: 200 })).toBeDefined();
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
    });
    expect(cashOf(paid.state, 'p1')).toBe(0);
    expect(paid.state.pot).toBe(0);
    expect(paid.state.debt).toBeNull();
    expect(paid.state.resume ?? null).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(paid.state.properties[5]!.mortgaged).toBe(true);
    expect(eventsOfType(paid.events, 'TurnStarted')).toHaveLength(0);
    // Il turno è ancora di p1, che deve solo chiuderlo.
    const ended = endTurn(paid.state);
    expect(ended.state.activePlayerId).toBe('p2');
  });
});

describe('Parcheggio gratuito e jackpot', () => {
  it('freeParkingJackpot attivo: tasse e multe vanno nel piatto, atterraggio su Parcheggio incassa e azzera', () => {
    let g = setup({ freeParkingJackpot: true });
    g = placeOn(g, 'p1', 0);
    const taxed = roll(g, [1, 3]); // p1 -> 4, tassa 200 nel piatto
    expect(onlyEvent(taxed.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'pot',
      amount: 200,
      reason: 'tax',
    });
    expect(cashOf(taxed.state, 'p1')).toBe(1300);
    expect(taxed.state.pot).toBe(200);

    // Fine turno di p1; p2 atterra sul Parcheggio gratuito e incassa il piatto.
    const p2turn = endTurn(taxed.state).state;
    expect(p2turn.activePlayerId).toBe('p2');
    const positioned = placeOn(p2turn, 'p2', 17);
    const collected = roll(positioned, [1, 2]); // 17 -> 20
    expect(onlyEvent(collected.events, 'MoneyTransferred')).toMatchObject({
      from: 'pot',
      to: 'p2',
      amount: 200,
      reason: 'pot',
    });
    expect(cashOf(collected.state, 'p2')).toBe(1700);
    expect(collected.state.pot).toBe(0);
    expect(collected.state.phase).toBe('awaiting_end_turn');
    // Il denaro del piatto non transita dalla banca né genera altri trasferimenti.
    expect(moneyEvents(collected.events)).toHaveLength(1);
    expect(cashOf(collected.state, 'p1')).toBe(1300);
  });

  it('freeParkingJackpot attivo: atterraggio sul Parcheggio con piatto vuoto non emette trasferimenti', () => {
    let g = setup({ freeParkingJackpot: true });
    g = placeOn(g, 'p1', 17);
    const res = roll(g, [1, 2]); // 17 -> 20, piatto 0
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(res.state.pot).toBe(0);
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('freeParkingJackpot attivo: con doppio il Parcheggio incassa il piatto e dà il tiro extra', () => {
    let g = setup({ freeParkingJackpot: true });
    g = patchState(g, (draft) => {
      draft.pot = 150;
    });
    g = placeOn(g, 'p1', 10);
    const res = roll(g, [5, 5]); // 10 -> 20 (doppio)
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'pot',
      to: 'p1',
      amount: 150,
      reason: 'pot',
    });
    expect(cashOf(res.state, 'p1')).toBe(1650);
    expect(res.state.pot).toBe(0);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.rollAgain).toBe(true);
  });

  it('freeParkingJackpot disattivato: la tassa va alla banca e il Parcheggio non paga nulla', () => {
    let g = setup({ freeParkingJackpot: false });
    g = patchState(g, (draft) => {
      draft.pot = 150; // anche se il piatto contiene qualcosa, l'opzione è off
    });
    g = placeOn(g, 'p1', 17);
    const res = roll(g, [1, 2]); // 17 -> 20
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(res.state.pot).toBe(150);
    expect(res.state.phase).toBe('awaiting_end_turn');

    // Anche con l'opzione off, la tassa va alla banca.
    let taxed = setup({ freeParkingJackpot: false });
    taxed = placeOn(taxed, 'p1', 0);
    const taxRes = roll(taxed, [1, 3]);
    expect(onlyEvent(taxRes.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 200,
      reason: 'tax',
    });
    expect(taxRes.state.pot).toBe(0);
  });

  it('debito per tassa con freeParkingJackpot: il pagamento va nel piatto (debt.toPot)', () => {
    let g = setup({ freeParkingJackpot: true });
    g = placeOn(g, 'p1', 0);
    g = setCash(g, 'p1', 100);
    g = own(g, 'p1', 5);

    const taxed = roll(g, [1, 3]); // -> 4, tassa 200, cash 100 insufficiente
    expect(taxed.state.phase).toBe('pending_debt');
    expect(taxed.state.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
      reason: 'tax',
      toPot: true,
    });
    const mortgaged = ok(taxed.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(200);
    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'pot', amount: 200 })).toBeDefined();
    expect(paid.state.pot).toBe(200);
    expect(paid.state.debt).toBeNull();
    expect(cashOf(paid.state, 'p1')).toBe(0);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('con freeParkingJackpot attivo, acquisti, affitti, ipoteche e smortgaggi NON alimentano il piatto', () => {
    let g = setup({ freeParkingJackpot: true });
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]); // -> 3 (prezzo 60)
    const bought = ok(offered.state, 'p1', { type: 'BUY_PROPERTY' });
    expect(cashOf(bought.state, 'p1')).toBe(1440);
    expect(bought.state.pot).toBe(0);

    // p1 possiede anche Vicolo Corto e Vicolo Stretto (gruppo completo): affitto doppio (4).
    let withRent = own(bought.state, 'p1', 1);
    withRent = endTurn(withRent).state;
    withRent = placeOn(withRent, 'p2', 38);
    const rentRes = roll(withRent, [1, 2]); // 38 -> 1, +200 stipendio, -4 affitto (monopoly)
    expect(cashOf(rentRes.state, 'p1')).toBe(1444);
    expect(cashOf(rentRes.state, 'p2')).toBe(1696);
    expect(rentRes.state.pot).toBe(0);

    // Ipoteca e smortgaggio: la banca paga/incassa, il piatto non cambia.
    let forMortgage = own(rentRes.state, 'p1', 6);
    forMortgage = patchState(forMortgage, (draft) => {
      draft.activePlayerId = 'p1';
      draft.phase = 'awaiting_roll';
    });
    const mortgaged = ok(forMortgage, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 6 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(1444 + 50);
    expect(mortgaged.state.pot).toBe(0);
    const unmortgaged = ok(mortgaged.state, 'p1', { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 6 });
    expect(cashOf(unmortgaged.state, 'p1')).toBe(1444 + 50 - 55);
    expect(unmortgaged.state.pot).toBe(0);
  });

  it('con freeParkingJackpot attivo, asta e scambi non alimentano il piatto', () => {
    let g = setup({ freeParkingJackpot: true, auctionStartBid: 10, auctionMinIncrement: 5 });
    g = own(g, 'p1', 1);
    g = placeOn(g, 'p1', 0);
    const offered = roll(g, [1, 2]); // 0 -> 3 (libera, prezzo 60)
    expect(offered.state.phase).toBe('pending_purchase');
    const auction = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(auction.state.phase).toBe('auction');
    const bid = ok(auction.state, 'p2', { type: 'PLACE_BID', amount: 10 });
    const closed = ok(bid.state, 'p1', { type: 'PASS_BID' }); // resta solo il miglior offerente p2
    expect(onlyEvent(closed.events, 'AuctionEnded')).toMatchObject({ winnerId: 'p2', amount: 10 });
    expect(expectMoney(closed.events, { from: 'p2', to: 'bank', amount: 10, reason: 'auction' })).toBeDefined();
    expect(cashOf(closed.state, 'p2')).toBe(1490);
    expect(closed.state.pot).toBe(0);
    expect(closed.state.phase).toBe('awaiting_end_turn');

    // Scambio di soli cash in awaiting_end_turn: nessun versamento al piatto.
    const proposed = ok(closed.state, 'p1', {
      type: 'PROPOSE_TRADE',
      toPlayerId: 'p2',
      give: { cash: 100, propertyIds: [], jailCards: 0 },
      receive: { cash: 50, propertyIds: [], jailCards: 0 },
    });
    const accepted = ok(proposed.state, 'p2', {
      type: 'RESPOND_TRADE',
      tradeId: 't1',
      accept: true,
    });
    expect(cashOf(accepted.state, 'p1')).toBe(1450);
    expect(cashOf(accepted.state, 'p2')).toBe(1540);
    expect(accepted.state.pot).toBe(0);
    expect(
      eventsOfType(accepted.events, 'MoneyTransferred').some((e) => e.to === 'pot' || e.from === 'pot'),
    ).toBe(false);
  });

  it('il piatto è per partita: un nuovo createGame riparte da pot 0', () => {
    let g = setup({ freeParkingJackpot: true });
    g = placeOn(g, 'p1', 0);
    const taxed = roll(g, [1, 3]);
    expect(taxed.state.pot).toBe(200);
    const fresh = setup({ freeParkingJackpot: true });
    expect(fresh.pot).toBe(0);
  });
});

function getPosition(state: GameState, playerId: string): number {
  return state.players.find((p) => p.id === playerId)!.position;
}
