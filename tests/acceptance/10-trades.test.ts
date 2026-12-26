import { describe, expect, it } from 'vitest';
import type { GameState, RoomOptions, TradeBundle } from '@monopoly/protocol';
import {
  CARD,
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
  putCardOnTop,
  roll,
  setCash,
  setProperty,
  setPlayer,
  startGame,
  totalCash,
} from './helpers';

function bundle(partial: Partial<TradeBundle> = {}): TradeBundle {
  return { cash: 0, propertyIds: [], jailCards: 0, ...partial };
}

function base(options: Partial<RoomOptions> = {}, players = 2): GameState {
  const { state } = startGame({ players, seed: 'scambi', options });
  let g = patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
  g = own(g, 'p1', 1); // Vicolo Corto (60)
  g = own(g, 'p2', 13); // Corso Ateneo (140)
  return g;
}

function propose(
  state: GameState,
  from: string,
  to: string,
  give: TradeBundle,
  receive: TradeBundle,
) {
  return ok(state, from, { type: 'PROPOSE_TRADE', toPlayerId: to, give, receive });
}

function jailCardsOf(state: GameState, playerId: string) {
  return getPlayer(state, playerId).jailCards;
}

describe('Scambi — proposta', () => {
  it('PROPOSE_TRADE valida: crea TradeOffer con id progressivo ed emette TradeProposed senza muovere beni', () => {
    const g = base();
    const give = bundle({ cash: 100, propertyIds: [1] });
    const receive = bundle({ cash: 50, propertyIds: [13] });

    const res = propose(g, 'p1', 'p2', give, receive);
    expect(res.events.map((e) => e.type)).toEqual(['TradeProposed']);
    expect(onlyEvent(res.events, 'TradeProposed')).toMatchObject({
      tradeId: 't1',
      fromPlayerId: 'p1',
      toPlayerId: 'p2',
      give,
      receive,
    });
    expect(res.state.trades).toEqual([
      { id: 't1', fromPlayerId: 'p1', toPlayerId: 'p2', give, receive },
    ]);
    expect(res.state.nextTradeSeq).toBe(2);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.activePlayerId).toBe('p1');
    // Nessun trasferimento prima dell'accettazione.
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(cashOf(res.state, 'p2')).toBe(1500);
    expect(res.state.properties[1]!.owner).toBe('p1');
    expect(res.state.properties[13]!.owner).toBe('p2');

    // Seconda proposta: id t2.
    const second = propose(
      res.state,
      'p2',
      'p1',
      bundle({ propertyIds: [13] }),
      bundle({ cash: 200 }),
    );
    expect(onlyEvent(second.events, 'TradeProposed')).toMatchObject({
      tradeId: 't2',
      fromPlayerId: 'p2',
      toPlayerId: 'p1',
    });
    expect(second.state.trades.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(second.state.nextTradeSeq).toBe(3);
  });

  it('PROPOSE_TRADE è consentito in awaiting_end_turn, pending_purchase e pending_debt', () => {
    // awaiting_end_turn
    let end = patchState(base(), (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    const endRes = propose(
      end,
      'p1',
      'p2',
      bundle({ cash: 10 }),
      bundle({ propertyIds: [13] }),
    );
    expect(endRes.state.trades).toHaveLength(1);
    expect(endRes.state.phase).toBe('awaiting_end_turn');

    // pending_purchase (p1 atterra su una proprietà libera)
    let pending = base();
    pending = placeOn(pending, 'p1', 0);
    const offered = roll(pending, [1, 2]); // 0 -> 3 (libera)
    expect(offered.state.phase).toBe('pending_purchase');
    const purchaseRes = propose(
      offered.state,
      'p1',
      'p2',
      bundle({ cash: 10 }),
      bundle({ propertyIds: [13] }),
    );
    expect(purchaseRes.state.trades).toHaveLength(1);
    expect(purchaseRes.state.phase).toBe('pending_purchase');
    expect(purchaseRes.state.pendingPurchase?.spaceIndex).toBe(3);

    // pending_debt (p1 debitore verso p2)
    let debt = base();
    debt = own(debt, 'p2', 3);
    debt = setProperty(debt, 3, { houses: 5 }); // albergo: affitto 450
    debt = setCash(debt, 'p1', 10);
    debt = placeOn(debt, 'p1', 0);
    const rolled = roll(debt, [1, 2]); // 0 -> 3, debito 450 verso p2
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({ debtorId: 'p1', creditorId: 'p2', amount: 450 });
    const debtRes = propose(
      rolled.state,
      'p1',
      'p2',
      bundle({ cash: 10 }),
      bundle({ propertyIds: [13] }),
    );
    expect(debtRes.state.trades).toHaveLength(1);
    expect(debtRes.state.phase).toBe('pending_debt');
    expect(debtRes.state.debt?.amount).toBe(450);
  });

  it('rifiuta bundle entrambi vuoti', () => {
    const g = base();
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle(), receive: bundle() }, 'INVALID_TRADE');
    expect(g.trades).toEqual([]);
    expect(g.nextTradeSeq).toBe(1);
  });

  it('rifiuta proprietà non proprie, non possedute, inesistenti o duplicate', () => {
    const g = base();
    const cash = bundle({ cash: 10 });
    const giveP1 = bundle({ propertyIds: [1] });

    // p1 non possiede 13 (di p2) e non può darla.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [13] }), receive: cash }, 'INVALID_TRADE');
    // p1 non può ricevere una proprietà che già possiede.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: cash, receive: giveP1 }, 'INVALID_TRADE');
    // Proprietà libere.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [6] }), receive: cash }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: cash, receive: bundle({ propertyIds: [8] }) }, 'INVALID_TRADE');
    // Duplicati nello stesso bundle.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [1, 1] }), receive: cash }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: cash, receive: bundle({ propertyIds: [13, 13] }) }, 'INVALID_TRADE');
    // Caselle senza proprietà.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [0] }), receive: cash }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [5] }), receive: cash }, 'INVALID_TRADE');
    expect(g.trades).toEqual([]);
  });

  it('rifiuta cash non intero/negativo e cash superiore a quello disponibile di ciascuna parte', () => {
    const g = base();
    const giveProp = bundle({ propertyIds: [1] });
    const recvProp = bundle({ propertyIds: [13] });

    // p1 (offerente) non ha abbastanza cash.
    const p1Poor = setCash(g, 'p1', 100);
    err(p1Poor, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 101 }), receive: recvProp }, 'INVALID_TRADE');
    ok(p1Poor, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 100 }), receive: recvProp });

    // p2 (destinatario) non ha abbastanza cash per il versante receive.
    const p2Poor = setCash(g, 'p2', 50);
    err(p2Poor, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: giveProp, receive: bundle({ cash: 51 }) }, 'INVALID_TRADE');
    ok(p2Poor, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: giveProp, receive: bundle({ cash: 50 }) });

    // Negativi e non interi.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: -1 }), receive: recvProp }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: giveProp, receive: bundle({ cash: -5 }) }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10.5 }), receive: recvProp }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: giveProp, receive: bundle({ cash: 10.25 }) }, 'INVALID_TRADE');
    expect(g.trades).toEqual([]);
  });

  it('rifiuta carte uscita di prigione non disponibili o quantità non valide', () => {
    let g = base();
    g = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 0 } });
    // p1 non ha carte sufficienti.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ jailCards: 2 }), receive: bundle({ cash: 10 }) }, 'INVALID_TRADE');
    // p2 non ha carte da dare.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ jailCards: 1 }) }, 'INVALID_TRADE');
    // Negativi.
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ jailCards: -1 }), receive: bundle({ cash: 10 }) }, 'INVALID_TRADE');
    // p1 ha 1 carta: valida.
    ok(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ jailCards: 1 }), receive: bundle({ cash: 10 }) });

    let p2Card = setPlayer(base(), 'p2', { jailCards: { chance: 0, community: 1 } });
    ok(p2Card, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ jailCards: 1 }) });
    err(p2Card, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ jailCards: 2 }) }, 'INVALID_TRADE');
  });

  it('rifiuta proprietà coinvolte in un gruppo con edifici (in give o in receive), ma non edifici in gruppi estranei', () => {
    // Edificio nel gruppo della proprietà data da p1.
    let giveSide = base();
    giveSide = own(giveSide, 'p1', 3);
    giveSide = setProperty(giveSide, 3, { houses: 1 });
    err(giveSide, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [1] }), receive: bundle({ cash: 10 }) }, 'INVALID_TRADE');
    err(giveSide, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ propertyIds: [3] }), receive: bundle({ cash: 10 }) }, 'INVALID_TRADE');

    // Edificio nel gruppo della proprietà ricevuta (di p2).
    let receiveSide = base();
    receiveSide = own(receiveSide, 'p2', [6, 8, 9]);
    receiveSide = setProperty(receiveSide, 8, { houses: 1 });
    err(receiveSide, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [6] }) }, 'INVALID_TRADE');

    // Edifici in un gruppo non coinvolto nello scambio: proposta valida.
    let unrelated = base();
    unrelated = own(unrelated, 'p1', [16, 18, 19]);
    unrelated = setProperty(unrelated, 18, { houses: 1 });
    const okRes = propose(unrelated, 'p1', 'p2', bundle({ cash: 10 }), bundle({ propertyIds: [13] }));
    expect(okRes.state.trades).toHaveLength(1);
  });

  it('rifiuta destinatario uguale al proponente, inesistente o fallito', () => {
    const g = base({}, 3);
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p1', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'INVALID_TRADE');
    err(g, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p9', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'INVALID_TRADE');

    const bankrupted = patchState(g, (draft) => {
      getPlayer(draft, 'p3').bankrupt = true;
      getPlayer(draft, 'p3').cash = 0;
    });
    err(bankrupted, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p3', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'INVALID_TRADE');
  });
});

describe('Scambi — risposta e cancellazione', () => {
  it('accettazione: trasferisce cash, proprietà (ipoteca invariata) e carte; TradeAccepted; fase invariata', () => {
    let g = base();
    g = own(g, 'p2', 3, { mortgaged: true }); // proprietà ipotecata di p2
    g = setPlayer(g, 'p1', { jailCards: { chance: 0, community: 1 } });
    g = setPlayer(g, 'p2', { jailCards: { chance: 1, community: 0 } });
    const totalBefore = totalCash(g);

    const give = bundle({ cash: 100, propertyIds: [1], jailCards: 1 });
    const receive = bundle({ cash: 50, propertyIds: [3], jailCards: 1 });
    const proposed = propose(g, 'p1', 'p2', give, receive);
    const accepted = ok(proposed.state, 'p2', {
      type: 'RESPOND_TRADE',
      tradeId: 't1',
      accept: true,
    });

    const types = accepted.events.map((e) => e.type);
    expect(types.filter((t) => t === 'MoneyTransferred')).toHaveLength(2);
    expect(expectMoney(accepted.events, { from: 'p1', to: 'p2', amount: 100, reason: 'trade' })).toBeDefined();
    expect(expectMoney(accepted.events, { from: 'p2', to: 'p1', amount: 50, reason: 'trade' })).toBeDefined();
    expect(onlyEvent(accepted.events, 'TradeAccepted')).toMatchObject({
      tradeId: 't1',
      fromPlayerId: 'p1',
      toPlayerId: 'p2',
    });
    expect(types.at(-1)).toBe('TradeAccepted');

    // Cash: p1 1500 - 100 + 50 = 1450; p2 1500 - 50 + 100 = 1550.
    expect(cashOf(accepted.state, 'p1')).toBe(1450);
    expect(cashOf(accepted.state, 'p2')).toBe(1550);
    expect(totalCash(accepted.state)).toBe(totalBefore);

    // Proprietà: 1 a p2 (non ipotecata), 3 a p1 (ipoteca invariata), case 0.
    expect(accepted.state.properties[1]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(accepted.state.properties[3]).toEqual({ owner: 'p1', houses: 0, mortgaged: true });
    expect(accepted.state.properties[13]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });

    // Carte: p1 (solo community) dà 1 -> community a p2; p2 (solo chance) dà 1 -> chance a p1.
    expect(jailCardsOf(accepted.state, 'p1')).toEqual({ chance: 1, community: 0 });
    expect(jailCardsOf(accepted.state, 'p2')).toEqual({ chance: 0, community: 1 });

    expect(accepted.state.trades).toEqual([]);
    expect(accepted.state.phase).toBe('awaiting_roll');
    expect(accepted.state.activePlayerId).toBe('p1');
    expect(accepted.state.nextTradeSeq).toBe(2);
  });

  it('accettazione con soli scambi di proprietà (cash 0): nessun MoneyTransferred', () => {
    const g = base();
    const proposed = propose(g, 'p1', 'p2', bundle({ propertyIds: [1] }), bundle({ propertyIds: [13] }));
    const accepted = ok(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(accepted.events.map((e) => e.type)).toEqual(['TradeAccepted']);
    expect(moneyEvents(accepted.events)).toHaveLength(0);
    expect(accepted.state.properties[1]!.owner).toBe('p2');
    expect(accepted.state.properties[13]!.owner).toBe('p1');
    expect(cashOf(accepted.state, 'p1')).toBe(1500);
    expect(cashOf(accepted.state, 'p2')).toBe(1500);
  });

  it('accettazione: il trasferimento delle carte sceglie prima chance poi community', () => {
    let g = base();
    g = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 1 } });
    g = setPlayer(g, 'p2', { jailCards: { chance: 0, community: 0 } });
    const proposed = propose(g, 'p1', 'p2', bundle({ jailCards: 1 }), bundle({ cash: 10 }));
    const accepted = ok(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(jailCardsOf(accepted.state, 'p1')).toEqual({ chance: 0, community: 1 });
    expect(jailCardsOf(accepted.state, 'p2')).toEqual({ chance: 1, community: 0 });
    expect(cashOf(accepted.state, 'p1')).toBe(1510);
    expect(cashOf(accepted.state, 'p2')).toBe(1490);
  });

  it('accettazione di sole carte: trasferisce chance poi community e conserva il totale', () => {
    let g = base();
    g = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 1 } });
    g = setPlayer(g, 'p2', { jailCards: { chance: 0, community: 0 } });
    const proposed = propose(g, 'p1', 'p2', bundle({ jailCards: 2 }), bundle({ cash: 50 }));
    const accepted = ok(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(jailCardsOf(accepted.state, 'p1')).toEqual({ chance: 0, community: 0 });
    expect(jailCardsOf(accepted.state, 'p2')).toEqual({ chance: 1, community: 1 });
    expect(cashOf(accepted.state, 'p1')).toBe(1550);
    expect(cashOf(accepted.state, 'p2')).toBe(1450);
    expect(moneyEvents(accepted.events, { from: 'p2', to: 'p1', amount: 50 })).toHaveLength(1);
  });

  it('scambio di solo cash in entrambi i versi: due MoneyTransferred e saldi netti corretti', () => {
    const g = base();
    const proposed = propose(g, 'p1', 'p2', bundle({ cash: 200 }), bundle({ cash: 100 }));
    const accepted = ok(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(eventsOfType(accepted.events, 'MoneyTransferred')).toHaveLength(2);
    expect(expectMoney(accepted.events, { from: 'p1', to: 'p2', amount: 200, reason: 'trade' })).toBeDefined();
    expect(expectMoney(accepted.events, { from: 'p2', to: 'p1', amount: 100, reason: 'trade' })).toBeDefined();
    expect(cashOf(accepted.state, 'p1')).toBe(1400);
    expect(cashOf(accepted.state, 'p2')).toBe(1600);
    // Conto economico conservato: somma cash invariata e pari a 3000.
    expect(cashOf(accepted.state, 'p1') + cashOf(accepted.state, 'p2')).toBe(3000);
  });

  it('l’accettazione rivalida tutto: cash calato, proprietà non più disponibile o edifici apparsi nel gruppo', () => {
    // Cash dell'offerente calato dopo la proposta.
    let g = base();
    const p1 = propose(g, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const p1Broke = setCash(p1.state, 'p1', 50);
    err(p1Broke, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'INVALID_TRADE');
    expect(cashOf(p1Broke, 'p1')).toBe(50);
    expect(p1Broke.properties[13]!.owner).toBe('p2');

    // Cash del destinatario calato (deve pagare il versante receive).
    let g2 = base();
    const p2 = propose(g2, 'p1', 'p2', bundle({ propertyIds: [1] }), bundle({ cash: 100 }));
    const p2Broke = setCash(p2.state, 'p2', 50);
    err(p2Broke, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'INVALID_TRADE');
    expect(p2Broke.properties[1]!.owner).toBe('p1');

    // Proprietà ricevuta non più di p2.
    let g3 = base();
    const p3 = propose(g3, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const moved = setProperty(p3.state, 13, { owner: null });
    err(moved, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'INVALID_TRADE');
    expect(cashOf(moved, 'p1')).toBe(1500);

    // Edificio apparso nel gruppo della proprietà coinvolta.
    let g4 = base();
    const p4 = propose(g4, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const built = setProperty(p4.state, 13, { houses: 1 });
    err(built, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'INVALID_TRADE');
    expect(cashOf(built, 'p1')).toBe(1500);
    expect(built.properties[13]!.owner).toBe('p2');
    expect(built.properties[13]!.houses).toBe(1);
  });

  it('rifiuto: TradeDeclined, offerta rimossa, nessun trasferimento', () => {
    const g = base();
    const proposed = propose(g, 'p1', 'p2', bundle({ cash: 100, propertyIds: [1] }), bundle({ propertyIds: [13] }));
    const declined = ok(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: false });
    expect(declined.events.map((e) => e.type)).toEqual(['TradeDeclined']);
    expect(onlyEvent(declined.events, 'TradeDeclined')).toMatchObject({
      tradeId: 't1',
      fromPlayerId: 'p1',
      toPlayerId: 'p2',
    });
    expect(declined.state.trades).toEqual([]);
    expect(moneyEvents(declined.events)).toHaveLength(0);
    expect(cashOf(declined.state, 'p1')).toBe(1500);
    expect(cashOf(declined.state, 'p2')).toBe(1500);
    expect(declined.state.properties[1]!.owner).toBe('p1');
    expect(declined.state.properties[13]!.owner).toBe('p2');
    expect(declined.state.phase).toBe('awaiting_roll');
  });

  it('cancellazione: solo il proponente, in qualsiasi fase tranne game_over', () => {
    const g = base();
    const proposed = propose(g, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));

    // Il destinatario non può cancellare.
    errOneOf(proposed.state, 'p2', { type: 'CANCEL_TRADE', tradeId: 't1' }, [
      'NOT_TRADE_RECIPIENT',
      'NOT_TRADE_PROPOSER',
      'INVALID_TRADE',
    ]);
    expect(proposed.state.trades).toHaveLength(1);

    const cancelled = ok(proposed.state, 'p1', { type: 'CANCEL_TRADE', tradeId: 't1' });
    expect(cancelled.events.map((e) => e.type)).toEqual(['TradeCancelled']);
    expect(onlyEvent(cancelled.events, 'TradeCancelled')).toMatchObject({
      tradeId: 't1',
      fromPlayerId: 'p1',
      toPlayerId: 'p2',
    });
    expect(cancelled.state.trades).toEqual([]);
    expect(cancelled.state.phase).toBe('awaiting_roll');
    expect(moneyEvents(cancelled.events)).toHaveLength(0);
    expect(cashOf(cancelled.state, 'p1')).toBe(1500);
  });

  it('cancellazione consentita in pending_card e auction; vietata in game_over', () => {
    // pending_card
    let card = base();
    card = putCardOnTop(card, CARD.chance.collect50);
    card = placeOn(card, 'p1', 0);
    const proposedCard = propose(card, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const drawn = roll(proposedCard.state, [3, 4]); // 0 -> 7, pending_card
    expect(drawn.state.phase).toBe('pending_card');
    const cancelledCard = ok(drawn.state, 'p1', { type: 'CANCEL_TRADE', tradeId: 't1' });
    expect(cancelledCard.state.trades).toEqual([]);
    expect(cancelledCard.state.phase).toBe('pending_card');
    expect(onlyEvent(cancelledCard.events, 'TradeCancelled').tradeId).toBe('t1');

    // auction: p2 possiede 13 (usata nello scambio), p1 atterra su 3 libera e rifiuta.
    let auction = base();
    const proposedAuction = propose(auction, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const offered = roll(placeOn(proposedAuction.state, 'p1', 0), [1, 2]); // 0 -> 3
    expect(offered.state.phase).toBe('pending_purchase');
    const inAuction = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(inAuction.state.phase).toBe('auction');
    expect(inAuction.state.trades).toHaveLength(1);
    const cancelledAuction = ok(inAuction.state, 'p1', { type: 'CANCEL_TRADE', tradeId: 't1' });
    expect(cancelledAuction.state.trades).toEqual([]);
    expect(cancelledAuction.state.phase).toBe('auction');
    expect(cancelledAuction.state.auction).not.toBeNull();

    // game_over: vietata.
    let over = base();
    const proposedOver = propose(over, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    over = patchState(proposedOver.state, (draft) => {
      draft.phase = 'game_over';
      draft.winnerId = 'p2';
    });
    err(over, 'p1', { type: 'CANCEL_TRADE', tradeId: 't1' }, 'WRONG_PHASE');
    expect(over.trades).toHaveLength(1);
  });

  it('destinatario sbagliato, proponente che risponde a sé stesso, trade inesistente', () => {
    const g = base({}, 3);
    const proposed = propose(g, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));

    err(proposed.state, 'p3', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'NOT_TRADE_RECIPIENT');
    err(proposed.state, 'p1', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'NOT_TRADE_RECIPIENT');
    err(proposed.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't99', accept: true }, 'TRADE_NOT_FOUND');
    err(proposed.state, 'p1', { type: 'CANCEL_TRADE', tradeId: 't99' }, 'TRADE_NOT_FOUND');
    expect(proposed.state.trades).toHaveLength(1);
    expect(cashOf(proposed.state, 'p1')).toBe(1500);
  });

  it('fasi: proposta e risposta vietate in pending_card, auction e game_over (stesse fasi della proposta)', () => {
    // pending_card: proposta vietata; risposta a offerta esistente vietata ma la risposta torna possibile dopo la carta.
    let card = base();
    const pendingTrade = propose(card, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] })).state;
    const cardReady = placeOn(putCardOnTop(pendingTrade, CARD.chance.collect50), 'p1', 0);
    const drawn = roll(cardReady, [3, 4]); // -> pending_card
    expect(drawn.state.phase).toBe('pending_card');
    err(drawn.state, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'WRONG_PHASE');
    err(drawn.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'WRONG_PHASE');
    expect(drawn.state.trades).toHaveLength(1);
    // Risolta la carta, la risposta è di nuovo consentita (awaiting_end_turn).
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    const accepted = ok(resolved.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(accepted.state.properties[13]!.owner).toBe('p1');
    expect(accepted.state.trades).toEqual([]);
    expect(accepted.state.phase).toBe('awaiting_end_turn');

    // auction: proposta e risposta vietate.
    let auction = base();
    const auctionTrade = propose(auction, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] })).state;
    const offered = roll(placeOn(auctionTrade, 'p1', 0), [1, 2]);
    const inAuction = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' }).state;
    expect(inAuction.phase).toBe('auction');
    err(inAuction, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'WRONG_PHASE');
    err(inAuction, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'WRONG_PHASE');

    // game_over: proposta e risposta vietate.
    let over = base();
    const overTrade = propose(over, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] })).state;
    over = patchState(overTrade, (draft) => {
      draft.phase = 'game_over';
      draft.winnerId = 'p2';
    });
    err(over, 'p1', { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [13] }) }, 'WRONG_PHASE');
    err(over, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, 'WRONG_PHASE');
  });

  it('più offerte pendenti: accettare una non altera le altre e gli id restano univoci', () => {
    const g = base();
    const p1 = propose(g, 'p1', 'p2', bundle({ cash: 100 }), bundle({ propertyIds: [13] }));
    const p2 = propose(p1.state, 'p2', 'p1', bundle({ propertyIds: [13] }), bundle({ cash: 200 }));
    expect(p2.state.trades.map((t) => t.id)).toEqual(['t1', 't2']);

    const accepted = ok(p2.state, 'p2', { type: 'RESPOND_TRADE', tradeId: 't1', accept: true });
    expect(accepted.state.trades.map((t) => t.id)).toEqual(['t2']);
    expect(accepted.state.properties[13]!.owner).toBe('p1');
    // t2 (p2 offriva 13 che non possiede più) ora non è più valida.
    err(accepted.state, 'p1', { type: 'RESPOND_TRADE', tradeId: 't2', accept: true }, 'INVALID_TRADE');
    expect(accepted.state.trades.map((t) => t.id)).toEqual(['t2']);
  });
});
