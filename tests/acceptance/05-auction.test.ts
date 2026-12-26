import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState, RoomOptions } from '@monopoly/protocol';
import {
  cashOf,
  err,
  errOneOf,
  eventsOfType,
  expectMoney,
  moneyEvents,
  ok,
  onlyEvent,
  patchState,
  placeOn,
  roll,
  setCash,
  startGame,
} from './helpers';

function startAuction(
  options: Partial<RoomOptions> = {},
  players = 3,
  seed = 'asta',
): { state: GameState; events: GameEvent[] } {
  const base = startGame({
    players,
    seed,
    options: { auction: true, auctionStartBid: 10, auctionMinIncrement: 5, ...options },
  }).state;
  const withP1 = patchState(base, (draft) => {
    draft.activePlayerId = 'p1';
  });
  const offered = roll(withP1, [1, 2]); // 0 -> 3 Vicolo Stretto (60)
  expect(offered.state.phase).toBe('pending_purchase');
  const declined = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' });
  return { state: declined.state, events: declined.events };
}

describe('Aste', () => {
  it('DECLINE_PROPERTY con asta attiva emette AuctionStarted e inizializza AuctionState', () => {
    const { state, events } = startAuction();

    expect(events.map((e) => e.type)).toEqual(['AuctionStarted']);
    expect(onlyEvent(events, 'AuctionStarted')).toMatchObject({
      spaceIndex: 3,
      minBid: 10,
    });
    expect([...onlyEvent(events, 'AuctionStarted').bidders].sort()).toEqual(['p1', 'p2', 'p3']);

    expect(state.phase).toBe('auction');
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toMatchObject({
      spaceIndex: 3,
      highestBidder: null,
      passed: [],
      minBid: 10,
    });
    expect([...state.auction!.activeBidders].sort()).toEqual(['p1', 'p2', 'p3']);
    expect(state.properties[3]!.owner).toBeNull();
    expect(cashOf(state, 'p1')).toBe(1500);
    expect(cashOf(state, 'p2')).toBe(1500);
    expect(cashOf(state, 'p3')).toBe(1500);
  });

  it('PLACE_BID: offerta minima, incremento, interi e cash disponibile', () => {
    const { state } = startAuction();

    // Sotto il minimo: rifiutata.
    err(state, 'p2', { type: 'PLACE_BID', amount: 9 }, 'BID_TOO_LOW');
    // Non intera: rifiutata.
    errOneOf(state, 'p2', { type: 'PLACE_BID', amount: 10.5 }, ['INVALID_COMMAND', 'BID_TOO_LOW']);
    expect(state.auction!.highestBidder).toBeNull();

    // Offerta minima esatta (10).
    const bid1 = ok(state, 'p2', { type: 'PLACE_BID', amount: 10 });
    expect(bid1.events.map((e) => e.type)).toEqual(['BidPlaced']);
    expect(onlyEvent(bid1.events, 'BidPlaced')).toMatchObject({
      playerId: 'p2',
      amount: 10,
      spaceIndex: 3,
    });
    expect(bid1.state.phase).toBe('auction');
    expect(bid1.state.auction).toMatchObject({
      spaceIndex: 3,
      highestBid: 10,
      highestBidder: 'p2',
      minBid: 15,
    });
    expect(cashOf(bid1.state, 'p2')).toBe(1500);
    expect([...bid1.state.auction!.activeBidders].sort()).toEqual(['p1', 'p2', 'p3']);

    // Sotto il nuovo minimo (15): rifiutata.
    err(bid1.state, 'p3', { type: 'PLACE_BID', amount: 14 }, 'BID_TOO_LOW');

    // Rilancio al minimo.
    const bid2 = ok(bid1.state, 'p3', { type: 'PLACE_BID', amount: 15 });
    expect(bid2.state.auction).toMatchObject({ highestBid: 15, highestBidder: 'p3', minBid: 20 });
    expect(cashOf(bid2.state, 'p3')).toBe(1500);

    // Offerta superiore al cash disponibile: rifiutata, stato invariato.
    const poor = setCash(bid2.state, 'p2', 19);
    errOneOf(poor, 'p2', { type: 'PLACE_BID', amount: 20 }, ['INSUFFICIENT_FUNDS', 'INVALID_COMMAND']);
    expect(poor.auction).toMatchObject({ highestBid: 15, highestBidder: 'p3', minBid: 20 });

    // Offerta pari esattamente al cash disponibile: accettata.
    const exact = setCash(bid2.state, 'p2', 20);
    const bid3 = ok(exact, 'p2', { type: 'PLACE_BID', amount: 20 });
    expect(bid3.state.auction).toMatchObject({ highestBid: 20, highestBidder: 'p2', minBid: 25 });
    expect(cashOf(bid3.state, 'p2')).toBe(20);
  });

  it('il miglior offerente non può passare né rilanciare; gli altri possono passare', () => {
    const { state } = startAuction();
    const afterBid = ok(state, 'p2', { type: 'PLACE_BID', amount: 10 }).state;

    err(afterBid, 'p2', { type: 'PASS_BID' }, 'CANNOT_PASS_AS_HIGHEST');
    err(afterBid, 'p2', { type: 'PLACE_BID', amount: 15 }, 'ALREADY_HIGHEST');
    expect(afterBid.auction).toMatchObject({ highestBid: 10, highestBidder: 'p2', minBid: 15 });

    // p1 passa: resta in passed ed esce dagli offerenti attivi.
    const p1Pass = ok(afterBid, 'p1', { type: 'PASS_BID' });
    expect(p1Pass.events.map((e) => e.type)).toEqual(['BidPassed']);
    expect(onlyEvent(p1Pass.events, 'BidPassed')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 3,
    });
    expect(p1Pass.state.phase).toBe('auction');
    expect(p1Pass.state.auction!.passed).toEqual(['p1']);
    expect([...p1Pass.state.auction!.activeBidders].sort()).toEqual(['p2', 'p3']);

    // Chi ha passato non può più offrire né passare.
    err(p1Pass.state, 'p1', { type: 'PLACE_BID', amount: 15 }, 'NOT_ACTIVE_BIDDER');
    err(p1Pass.state, 'p1', { type: 'PASS_BID' }, 'NOT_ACTIVE_BIDDER');

    // p3 rilancia, p2 passa: resta solo il miglior offerente p3 -> chiusura.
    const p3Bid = ok(p1Pass.state, 'p3', { type: 'PLACE_BID', amount: 15 });
    expect(p3Bid.state.auction).toMatchObject({ highestBid: 15, highestBidder: 'p3', minBid: 20 });

    const closed = ok(p3Bid.state, 'p2', { type: 'PASS_BID' });
    expect(closed.events.map((e) => e.type)).toEqual([
      'BidPassed',
      'AuctionEnded',
      'MoneyTransferred',
      'PropertyBought',
    ]);
    expect(onlyEvent(closed.events, 'AuctionEnded')).toMatchObject({
      spaceIndex: 3,
      winnerId: 'p3',
      amount: 15,
    });
    expect(expectMoney(closed.events, { from: 'p3', to: 'bank', amount: 15, reason: 'auction' })).toBeDefined();
    expect(onlyEvent(closed.events, 'PropertyBought')).toMatchObject({
      playerId: 'p3',
      spaceIndex: 3,
      viaAuction: true,
    });
    expect(closed.state.auction).toBeNull();
    expect(closed.state.phase).toBe('awaiting_end_turn');
    expect(closed.state.activePlayerId).toBe('p1');
    expect(closed.state.rollAgain).toBe(false);
    expect(closed.state.properties[3]).toEqual({ owner: 'p3', houses: 0, mortgaged: false });
    expect(cashOf(closed.state, 'p3')).toBe(1485);
    expect(cashOf(closed.state, 'p1')).toBe(1500);
    expect(cashOf(closed.state, 'p2')).toBe(1500);
    expect(eventsOfType(closed.events, 'TurnStarted')).toHaveLength(0);
  });

  it('asta con 3+ giocatori: rilanci, passaggi e vittoria al miglior offerente', () => {
    const { state } = startAuction();
    const b1 = ok(state, 'p2', { type: 'PLACE_BID', amount: 10 });
    const b2 = ok(b1.state, 'p3', { type: 'PLACE_BID', amount: 15 });
    const b3 = ok(b2.state, 'p1', { type: 'PLACE_BID', amount: 20 });
    // Nessun pagamento né trasferimento prima della chiusura.
    expect(b3.state.properties[3]!.owner).toBeNull();
    expect(cashOf(b3.state, 'p2')).toBe(1500);
    expect(cashOf(b3.state, 'p3')).toBe(1500);
    expect(cashOf(b3.state, 'p1')).toBe(1500);
    expect(b3.state.auction!.activeBidders).toHaveLength(3);

    const passP2 = ok(b3.state, 'p2', { type: 'PASS_BID' });
    expect(passP2.state.phase).toBe('auction');
    expect(passP2.state.auction).toMatchObject({ highestBidder: 'p1', highestBid: 20, minBid: 25 });
    expect([...passP2.state.auction!.activeBidders].sort()).toEqual(['p1', 'p3']);
    expect(passP2.state.auction!.passed).toEqual(['p2']);

    const b4 = ok(passP2.state, 'p3', { type: 'PLACE_BID', amount: 25 });
    expect(b4.state.auction).toMatchObject({ highestBidder: 'p3', highestBid: 25, minBid: 30 });

    const closed = ok(b4.state, 'p1', { type: 'PASS_BID' });
    expect(closed.events.map((e) => e.type)).toEqual([
      'BidPassed',
      'AuctionEnded',
      'MoneyTransferred',
      'PropertyBought',
    ]);
    expect(onlyEvent(closed.events, 'AuctionEnded')).toMatchObject({
      spaceIndex: 3,
      winnerId: 'p3',
      amount: 25,
    });
    expect(closed.state.properties[3]!.owner).toBe('p3');
    expect(cashOf(closed.state, 'p3')).toBe(1475);
    expect(cashOf(closed.state, 'p1')).toBe(1500);
    expect(cashOf(closed.state, 'p2')).toBe(1500);
    expect(closed.state.auction).toBeNull();
    expect(closed.state.phase).toBe('awaiting_end_turn');
    expect(closed.state.activePlayerId).toBe('p1');
    expect(closed.state.rollAgain).toBe(false);
    expect(closed.state.turnNumber).toBe(1);
    expect(eventsOfType(closed.events, 'TurnEnded')).toHaveLength(0);
    expect(eventsOfType(closed.events, 'TurnStarted')).toHaveLength(0);
  });

  it('asta senza offerte: dopo i passaggi la proprietà resta alla banca', () => {
    const { state } = startAuction();
    const pass1 = ok(state, 'p1', { type: 'PASS_BID' });
    expect(pass1.state.phase).toBe('auction');
    expect(pass1.state.auction!.passed).toEqual(['p1']);
    expect(pass1.state.auction!.activeBidders).toHaveLength(2);

    const pass2 = ok(pass1.state, 'p2', { type: 'PASS_BID' });
    expect(pass2.state.phase).toBe('auction');
    expect(pass2.state.auction!.passed).toEqual(['p1', 'p2']);
    expect(pass2.state.auction!.activeBidders).toEqual(['p3']);

    const pass3 = ok(pass2.state, 'p3', { type: 'PASS_BID' });
    expect(pass3.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded']);
    expect(onlyEvent(pass3.events, 'AuctionEnded')).toMatchObject({
      spaceIndex: 3,
      winnerId: null,
      amount: 0,
    });
    expect(moneyEvents(pass3.events)).toHaveLength(0);
    expect(eventsOfType(pass3.events, 'PropertyBought')).toHaveLength(0);
    expect(pass3.state.properties[3]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(pass3.state.auction).toBeNull();
    expect(pass3.state.phase).toBe('awaiting_end_turn');
    expect(pass3.state.activePlayerId).toBe('p1');
    expect(pass3.state.rollAgain).toBe(false);
    expect(cashOf(pass3.state, 'p1')).toBe(1500);
  });

  it('asta su doppio: al termine si torna in awaiting_roll con rollAgain e senza TurnStarted', () => {
    const base = startGame({
      players: 3,
      seed: 'asta-doppio',
      options: { auction: true, auctionStartBid: 10, auctionMinIncrement: 5 },
    }).state;
    let g = patchState(base, (draft) => {
      draft.activePlayerId = 'p1';
    });
    g = placeOn(g, 'p1', 17);
    const rolled = roll(g, [1, 1]); // 17 -> 19 (Piazza Dante, arancione 200), doppio
    expect(rolled.state.pendingPurchase).toEqual({ spaceIndex: 19, playerId: 'p1', price: 200 });
    expect(rolled.state.doublesCount).toBe(1);
    expect(rolled.state.phase).toBe('pending_purchase');

    const auctionStarted = ok(rolled.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(auctionStarted.state.phase).toBe('auction');
    const bid = ok(auctionStarted.state, 'p2', { type: 'PLACE_BID', amount: 10 });
    const pass1 = ok(bid.state, 'p1', { type: 'PASS_BID' });
    expect(pass1.state.phase).toBe('auction');
    const closed = ok(pass1.state, 'p3', { type: 'PASS_BID' });

    expect(onlyEvent(closed.events, 'AuctionEnded')).toMatchObject({
      spaceIndex: 19,
      winnerId: 'p2',
      amount: 10,
    });
    expect(closed.state.properties[19]!.owner).toBe('p2');
    expect(cashOf(closed.state, 'p2')).toBe(1490);
    expect(cashOf(closed.state, 'p1')).toBe(1500);
    expect(closed.state.auction).toBeNull();
    expect(closed.state.phase).toBe('awaiting_roll');
    expect(closed.state.rollAgain).toBe(true);
    expect(closed.state.activePlayerId).toBe('p1');
    expect(closed.state.doublesCount).toBe(1);
    expect(eventsOfType(closed.events, 'TurnStarted')).toHaveLength(0);
    expect(eventsOfType(closed.events, 'TurnEnded')).toHaveLength(0);
  });

  it('errori: fase sbagliata, giocatore non partecipante, comandi vietati durante l’asta', () => {
    const base = startGame({
      players: 3,
      seed: 'asta-errori',
      options: { auctionStartBid: 10, auctionMinIncrement: 5 },
    }).state;
    const g = patchState(base, (draft) => {
      draft.activePlayerId = 'p1';
    });

    // In awaiting_roll non c'è asta.
    err(g, 'p2', { type: 'PLACE_BID', amount: 10 }, 'WRONG_PHASE');
    err(g, 'p2', { type: 'PASS_BID' }, 'WRONG_PHASE');
    err(g, 'p1', { type: 'PLACE_BID', amount: 10 }, 'WRONG_PHASE');
    err(g, 'p1', { type: 'PASS_BID' }, 'WRONG_PHASE');

    const offered = roll(g, [1, 2]);
    // In pending_purchase non c'è ancora asta.
    err(offered.state, 'p2', { type: 'PLACE_BID', amount: 10 }, 'WRONG_PHASE');
    err(offered.state, 'p2', { type: 'PASS_BID' }, 'WRONG_PHASE');

    const auction = ok(offered.state, 'p1', { type: 'DECLINE_PROPERTY' }).state;
    expect(auction.phase).toBe('auction');

    // Giocatore sconosciuto/non partecipante.
    err(auction, 'p9', { type: 'PLACE_BID', amount: 10 }, 'NOT_ACTIVE_BIDDER');
    errOneOf(auction, 'p9', { type: 'PASS_BID' }, ['NOT_ACTIVE_BIDDER', 'NOT_YOUR_TURN']);

    // Comandi di gioco vietati durante l'asta.
    err(auction, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
    err(auction, 'p2', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
    err(auction, 'p1', { type: 'END_TURN' }, 'WRONG_PHASE');
    err(auction, 'p1', { type: 'BUY_PROPERTY' }, 'WRONG_PHASE');
    err(auction, 'p1', { type: 'DECLINE_PROPERTY' }, 'WRONG_PHASE');
    err(auction, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 1 }, 'WRONG_PHASE');

    // Dopo la chiusura i comandi d'asta non sono più validi.
    const closed = ok(ok(ok(auction, 'p1', { type: 'PASS_BID' }).state, 'p2', { type: 'PASS_BID' }).state, 'p3', {
      type: 'PASS_BID',
    }).state;
    expect(closed.phase).toBe('awaiting_end_turn');
    errOneOf(closed, 'p1', { type: 'PLACE_BID', amount: 10 }, ['WRONG_PHASE', 'NOT_ACTIVE_BIDDER']);
    errOneOf(closed, 'p1', { type: 'PASS_BID' }, ['WRONG_PHASE', 'NOT_ACTIVE_BIDDER', 'CANNOT_PASS_AS_HIGHEST']);
  });
});
