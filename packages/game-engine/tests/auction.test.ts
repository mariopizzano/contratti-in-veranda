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

/** Porta P1 in pending_purchase sulla stazione 5 (dadi 2,3 da 0). */
function offerStation(game: TestGame): GameState {
  startTurnFor(game, P1);
  forceDice(game.state, 2, 3);
  const res = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
  expect(res.state.phase).toBe('pending_purchase');
  return res.state;
}

/** Crea un'asta sulla stazione 5 con P1, P2, P3. */
function startAuction(options: Parameters<typeof makeGame>[0] = {}, players = 3): { game: TestGame; state: GameState } {
  const game = makeGame(options, players);
  const pending = offerStation(game);
  const res = ok(pending, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
  expect(res.state.phase).toBe('auction');
  return { game, state: res.state };
}

describe('acquisto e rifiuto', () => {
  it('BUY_PROPERTY: paga, assegna la proprietà e finalizza il turno', () => {
    const game = makeGame();
    const pending = offerStation(game);
    const res = ok(pending, P1, { type: 'BUY_PROPERTY' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['MoneyTransferred', 'PropertyBought']);
    expect(res.events[0]).toMatchObject({
      type: 'MoneyTransferred',
      from: P1,
      to: 'bank',
      amount: 200,
      reason: 'purchase',
      spaceIndex: 5,
    });
    expect(res.events[1]).toMatchObject({
      type: 'PropertyBought',
      playerId: P1,
      spaceIndex: 5,
      price: 200,
      viaAuction: false,
    });
    expect(res.state.properties[5]).toEqual({ owner: P1, houses: 0, mortgaged: false });
    expect(playerOf(res.state, P1).cash).toBe(1300);
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pot).toBe(0);
  });

  it('BUY_PROPERTY dopo un doppio lascia il turno allo stesso giocatore (rollAgain)', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 35);
    forceDice(game.state, 1, 1); // 37 darkblue libera, doppio
    const offer = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(offer.state.pendingPurchase).toEqual({ spaceIndex: 37, playerId: P1, price: 400 });
    const bought = ok(offer.state, P1, { type: 'BUY_PROPERTY' }, game.theme);
    expect(bought.state.properties[37].owner).toBe(P1);
    expect(bought.state.phase).toBe('awaiting_roll');
    expect(bought.state.rollAgain).toBe(true);
    expect(bought.state.activePlayerId).toBe(P1);
    expect(bought.state.turnNumber).toBe(1);
  });

  it('BUY_PROPERTY: errori per fondi insufficienti, fase e giocatore', () => {
    const game = makeGame();
    const pending = offerStation(game);
    setCash(pending, P1, 199);
    expectErr(pending, P1, { type: 'BUY_PROPERTY' }, game.theme, 'INSUFFICIENT_FUNDS');
    expectErr(pending, P2, { type: 'BUY_PROPERTY' }, game.theme, 'NOT_YOUR_TURN');
    expectErr(pending, P2, { type: 'DECLINE_PROPERTY' }, game.theme, 'NOT_YOUR_TURN');
    expect(pending.properties[5].owner).toBeNull();
    expect(playerOf(pending, P1).cash).toBe(199);

    const fresh = makeGame();
    startTurnFor(fresh, P1);
    expectErr(fresh.state, P1, { type: 'BUY_PROPERTY' }, fresh.theme, 'WRONG_PHASE');
    expectErr(fresh.state, P1, { type: 'DECLINE_PROPERTY' }, fresh.theme, 'WRONG_PHASE');
  });

  it('DECLINE_PROPERTY senza asta: la proprietà resta alla banca e il turno finalizza', () => {
    const game = makeGame({ auction: false });
    const pending = offerStation(game);
    const res = ok(pending, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(res.events).toEqual([]);
    expect(res.state.properties[5]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.seq).toBe(pending.seq);
  });

  it('DECLINE_PROPERTY con asta: AuctionStarted con tutti i non falliti e minBid configurato', () => {
    const game = makeGame({ auctionStartBid: 25 }, 4);
    playerOf(game.state, 'p4').bankrupt = true;
    const pending = offerStation(game);
    const res = ok(pending, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(res.events.map((e) => e.type)).toEqual(['AuctionStarted']);
    expect(res.events[0]).toMatchObject({
      type: 'AuctionStarted',
      spaceIndex: 5,
      minBid: 25,
      bidders: [P1, P2, P3],
    });
    expect(res.state.auction).toEqual({
      spaceIndex: 5,
      highestBid: 0,
      highestBidder: null,
      activeBidders: [P1, P2, P3],
      passed: [],
      minBid: 25,
    });
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.state.phase).toBe('auction');
    expect(res.state.activePlayerId).toBe(P1);
  });
});

describe('asta', () => {
  it('flusso completo: offerte, rilanci, passaggi, chiusura automatica e acquisto', () => {
    const { game, state: s0 } = startAuction({ auctionStartBid: 10, auctionMinIncrement: 5 });
    const theme = game.theme;

    // P1 offre 10
    const b1 = ok(s0, P1, { type: 'PLACE_BID', amount: 10 }, theme);
    expect(b1.events.map((e) => e.type)).toEqual(['BidPlaced']);
    expect(b1.events[0]).toMatchObject({ type: 'BidPlaced', playerId: P1, amount: 10, spaceIndex: 5 });
    expect(b1.state.auction).toMatchObject({ highestBid: 10, highestBidder: P1, minBid: 15 });

    // Il miglior offerente non può rilanciare né passare
    expectErr(b1.state, P1, { type: 'PLACE_BID', amount: 20 }, theme, 'ALREADY_HIGHEST');
    expectErr(b1.state, P1, { type: 'PASS_BID' }, theme, 'CANNOT_PASS_AS_HIGHEST');

    // Validazioni offerta
    expectErr(b1.state, P2, { type: 'PLACE_BID', amount: 14 }, theme, 'BID_TOO_LOW');
    expectErr(b1.state, P2, { type: 'PLACE_BID', amount: 15.5 }, theme, 'INVALID_COMMAND');
    expectErr(b1.state, P2, { type: 'PLACE_BID', amount: '20' as unknown as number }, theme, 'INVALID_COMMAND');
    expectErr(b1.state, P2, { type: 'PLACE_BID', amount: 99999 }, theme, 'INSUFFICIENT_FUNDS');
    expectErr(b1.state, 'ghost', { type: 'PLACE_BID', amount: 15 }, theme, 'NOT_ACTIVE_BIDDER');
    expectErr(b1.state, 'ghost', { type: 'PASS_BID' }, theme, 'NOT_ACTIVE_BIDDER');

    // P2 passa
    const p2 = ok(b1.state, P2, { type: 'PASS_BID' }, theme);
    expect(p2.events.map((e) => e.type)).toEqual(['BidPassed']);
    expect(p2.events[0]).toMatchObject({ type: 'BidPassed', playerId: P2, spaceIndex: 5 });
    expect(p2.state.auction).toMatchObject({
      activeBidders: [P1, P3],
      passed: [P2],
      highestBidder: P1,
      minBid: 15,
    });
    expectErr(p2.state, P2, { type: 'PLACE_BID', amount: 20 }, theme, 'NOT_ACTIVE_BIDDER');
    expectErr(p2.state, P2, { type: 'PASS_BID' }, theme, 'NOT_ACTIVE_BIDDER');

    // P3 rilancia a 20
    const b3 = ok(p2.state, P3, { type: 'PLACE_BID', amount: 20 }, theme);
    expect(b3.state.auction).toMatchObject({ highestBid: 20, highestBidder: P3, minBid: 25, activeBidders: [P1, P3] });
    // P1 può rilanciare (non è più il miglior offerente)
    const b1b = ok(b3.state, P1, { type: 'PLACE_BID', amount: 25 }, theme);
    expect(b1b.state.auction).toMatchObject({ highestBid: 25, highestBidder: P1, minBid: 30 });
    // P3 passa -> resta solo P1 (miglior offerente) -> chiusura automatica
    const p3 = ok(b1b.state, P3, { type: 'PASS_BID' }, theme);
    expect(p3.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded', 'MoneyTransferred', 'PropertyBought']);
    expect(p3.events[1]).toMatchObject({ type: 'AuctionEnded', spaceIndex: 5, winnerId: P1, amount: 25 });
    expect(p3.events[2]).toMatchObject({
      type: 'MoneyTransferred',
      from: P1,
      to: 'bank',
      amount: 25,
      reason: 'auction',
      spaceIndex: 5,
    });
    expect(p3.events[3]).toMatchObject({
      type: 'PropertyBought',
      playerId: P1,
      spaceIndex: 5,
      price: 25,
      viaAuction: true,
    });
    expect(p3.state.properties[5]).toEqual({ owner: P1, houses: 0, mortgaged: false });
    expect(playerOf(p3.state, P1).cash).toBe(1475);
    expect(p3.state.auction).toBeNull();
    expect(p3.state.activePlayerId).toBe(P1);
    expect(p3.state.phase).toBe('awaiting_end_turn');
    expect(p3.state.pot).toBe(0);
  });

  it('chiusura immediata quando offre l’unico offerente rimasto', () => {
    const { game, state: s0 } = startAuction({ auctionStartBid: 10, auctionMinIncrement: 1 }, 3);
    const theme = game.theme;
    const p2 = ok(s0, P2, { type: 'PASS_BID' }, theme);
    const p3 = ok(p2.state, P3, { type: 'PASS_BID' }, theme);
    // resta solo P1 senza offerte: l'asta non è ancora chiusa
    expect(p3.state.phase).toBe('auction');
    expect(p3.state.auction?.activeBidders).toEqual([P1]);
    expect(p3.state.auction?.highestBidder).toBeNull();
    expectErr(p3.state, P2, { type: 'PLACE_BID', amount: 10 }, theme, 'NOT_ACTIVE_BIDDER');

    const b1 = ok(p3.state, P1, { type: 'PLACE_BID', amount: 10 }, theme);
    expect(b1.events.map((e) => e.type)).toEqual(['BidPlaced', 'AuctionEnded', 'MoneyTransferred', 'PropertyBought']);
    expect(b1.events[1]).toMatchObject({ type: 'AuctionEnded', winnerId: P1, amount: 10 });
    expect(b1.state.properties[5].owner).toBe(P1);
    expect(playerOf(b1.state, P1).cash).toBe(1490);
    expect(b1.state.phase).toBe('awaiting_end_turn');
  });

  it('asta senza offerte: AuctionEnded con winnerId null e nessun trasferimento', () => {
    const { game, state: s0 } = startAuction({}, 2);
    const theme = game.theme;
    const p1 = ok(s0, P1, { type: 'PASS_BID' }, theme);
    expect(p1.state.phase).toBe('auction');
    const p2 = ok(p1.state, P2, { type: 'PASS_BID' }, theme);
    expect(p2.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded']);
    expect(p2.events[1]).toMatchObject({ type: 'AuctionEnded', spaceIndex: 5, winnerId: null, amount: 0 });
    expect(p2.state.auction).toBeNull();
    expect(p2.state.properties[5]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(playerOf(p2.state, P1).cash).toBe(1500);
    expect(playerOf(p2.state, P2).cash).toBe(1500);
    expect(p2.state.phase).toBe('awaiting_end_turn');
  });

  it('dopo un doppio, chiusa l’asta il turno torna al giocatore attivo con rollAgain', () => {
    const game = makeGame({ auctionStartBid: 5 }, 2);
    startTurnFor(game, P1);
    setPosition(game.state, P1, 35);
    forceDice(game.state, 1, 1); // 37 libera, doppio
    const offer = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(offer.state.pendingPurchase?.spaceIndex).toBe(37);
    const auction = ok(offer.state, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(auction.state.phase).toBe('auction');
    // P2 offre 5 -> resta solo P2? No: P1 è ancora attivo, quindi continua
    const bid = ok(auction.state, P2, { type: 'PLACE_BID', amount: 5 }, game.theme);
    expect(bid.state.phase).toBe('auction');
    // P1 passa -> vince P2
    const done = ok(bid.state, P1, { type: 'PASS_BID' }, game.theme);
    expect(done.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded', 'MoneyTransferred', 'PropertyBought']);
    expect(done.state.properties[37].owner).toBe(P2);
    expect(playerOf(done.state, P2).cash).toBe(1495);
    expect(playerOf(done.state, P1).cash).toBe(1500);
    expect(done.state.phase).toBe('awaiting_roll');
    expect(done.state.rollAgain).toBe(true);
    expect(done.state.activePlayerId).toBe(P1);
    expect(done.state.doublesCount).toBe(1);
  });

  it('comandi non validi in asta e giocatori falliti esclusi', () => {
    const game = makeGame({ auctionStartBid: 10 }, 3);
    playerOf(game.state, P3).bankrupt = true;
    const pending = offerStation(game);
    expectErr(pending, P1, { type: 'PLACE_BID', amount: 10 }, game.theme, 'WRONG_PHASE');
    expectErr(pending, P1, { type: 'PASS_BID' }, game.theme, 'WRONG_PHASE');
    const started = ok(pending, P1, { type: 'DECLINE_PROPERTY' }, game.theme);
    expect(started.state.auction?.activeBidders).toEqual([P1, P2]);
    expectErr(started.state, P3, { type: 'PLACE_BID', amount: 10 }, game.theme, 'NOT_ACTIVE_BIDDER');
    expectErr(started.state, P1, { type: 'ROLL_DICE' }, game.theme, 'WRONG_PHASE');
    expectErr(started.state, P1, { type: 'END_TURN' }, game.theme, 'WRONG_PHASE');
    expectErr(started.state, P1, { type: 'BUY_PROPERTY' }, game.theme, 'WRONG_PHASE');
    expectErr(started.state, P1, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game.theme, 'WRONG_PHASE');
    expectErr(started.state, P1, { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }, game.theme, 'WRONG_PHASE');
    expectErr(
      started.state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: { cash: 1, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [], jailCards: 0 } },
      game.theme,
      'WRONG_PHASE',
    );
    expectErr(started.state, P1, { type: 'RESOLVE_CARD' }, game.theme, 'NO_PENDING_CARD');
    expectErr(started.state, P2, { type: 'PAY_DEBT' }, game.theme, 'NO_DEBT');
  });

  it('un’offerta pari al contante del giocatore è valida; il contante non va mai negativo', () => {
    const { game, state: s0 } = startAuction({ auctionStartBid: 10, auctionMinIncrement: 1 }, 2);
    setCash(s0, P1, 30);
    setCash(s0, P2, 30);
    setOwner(s0, 1, P2, 0, false); // proprietà di P2 (non rilevante)
    const b1 = ok(s0, P2, { type: 'PLACE_BID', amount: 30 }, game.theme);
    expect(b1.state.auction?.highestBid).toBe(30);
    expect(playerOf(b1.state, P2).cash).toBe(30);
    expectErr(s0, P1, { type: 'PLACE_BID', amount: 31 }, game.theme, 'INSUFFICIENT_FUNDS');
    const pass = ok(b1.state, P1, { type: 'PASS_BID' }, game.theme);
    expect(playerOf(pass.state, P2).cash).toBe(0);
    expect(pass.state.properties[5].owner).toBe(P2);
  });
});
