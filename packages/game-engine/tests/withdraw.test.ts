import { describe, expect, it } from 'vitest';
import type { GameState } from '@monopoly/protocol';
import { withdrawPlayer } from '../src/index';
import { P1, P2, P3, forceDice, makeGame, ok, playerOf, setCash, setOwner, setPosition, startTurnFor, type TestGame } from './fixture';

function ready(players = 3): TestGame {
  const game = makeGame({}, players);
  startTurnFor(game, P1);
  return game;
}

function leave(game: TestGame, state: GameState, id: string) {
  const res = withdrawPlayer(state, id, game.theme);
  if (!res.ok) throw new Error(res.message);
  return res;
}

function auction(game: TestGame): GameState {
  forceDice(game.state, 2, 3);
  const offered = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme).state;
  return ok(offered, P1, { type: 'DECLINE_PROPERTY' }, game.theme).state;
}

describe('ritiro di un giocatore', () => {
  it('attivo: proprietà libere e senza ipoteca, turno al prossimo', () => {
    const game = ready();
    setOwner(game.state, 1, P1, 0, true);
    setOwner(game.state, 3, P1);
    const { state, events } = leave(game, game.state, P1);
    expect(state.properties[1]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(state.properties[3].owner).toBeNull();
    expect(state).toMatchObject({ activePlayerId: P2, phase: 'awaiting_roll' });
    expect(events.map((e) => e.type)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(events[0]).toMatchObject({ creditorId: 'bank', withdrawn: true });
  });

  it('fuori turno: il turno in corso e il doppio restano invariati', () => {
    const game = ready();
    game.state.doublesCount = 1;
    game.state.rollAgain = true;
    const { state } = leave(game, game.state, P2);
    expect(state).toMatchObject({ activePlayerId: P1, phase: 'awaiting_roll', doublesCount: 1, rollAgain: true });
  });

  it('con due giocatori vince chi resta', () => {
    const game = ready(2);
    const { state, events } = leave(game, game.state, P1);
    expect(state).toMatchObject({ phase: 'game_over', winnerId: P2 });
    expect(events.at(-1)!.type).toBe('GameEnded');
  });

  it('miglior offerente: l’offerta decade e gli altri ripartono dalla base', () => {
    const game = ready();
    const bid = ok(auction(game), P2, { type: 'PLACE_BID', amount: 90 }, game.theme).state;
    const { state } = leave(game, bid, P2);
    expect(state.auction).toMatchObject({ highestBid: 0, highestBidder: null, minBid: 10, activeBidders: [P1, P3] });
  });

  it('attivo durante l’asta: l’asta prosegue e poi il turno passa', () => {
    const game = ready();
    const left = leave(game, auction(game), P1).state;
    expect(left.phase).toBe('auction');
    const bid = ok(left, P2, { type: 'PLACE_BID', amount: 20 }, game.theme).state;
    const closed = ok(bid, P3, { type: 'PASS_BID' }, game.theme).state;
    expect(closed.properties[5].owner).toBe(P2);
    expect(closed).toMatchObject({ activePlayerId: P2, phase: 'awaiting_roll' });
  });

  it('debitore: paga quanto può al creditore, le proprietà vanno comunque alla banca', () => {
    const game = ready();
    setCash(game.state, P1, 5);
    setPosition(game.state, P1, 6);
    setOwner(game.state, 12, P2);
    setOwner(game.state, 39, P1);
    forceDice(game.state, 2, 4);
    const debt = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme).state;
    const before = playerOf(debt, P2).cash;
    const { state } = leave(game, debt, P1);
    expect(playerOf(state, P2).cash).toBe(before + 5);
    expect(state.properties[39].owner).toBeNull();
    expect(state).toMatchObject({ debt: null, activePlayerId: P2 });
  });

  it('creditore: il debito passa alla banca e si può pagare', () => {
    const game = ready();
    setCash(game.state, P1, 5);
    setPosition(game.state, P1, 6);
    setOwner(game.state, 12, P2);
    forceDice(game.state, 2, 4);
    const debt = ok(game.state, P1, { type: 'ROLL_DICE' }, game.theme).state;
    const { state } = leave(game, debt, P2);
    expect(state.debt).toMatchObject({ debtorId: P1, creditorId: 'bank', amount: 24 });
    setCash(state, P1, 30);
    expect(ok(state, P1, { type: 'PAY_DEBT' }, game.theme).state.phase).toBe('awaiting_end_turn');
  });

  it('non ci si ritira due volte', () => {
    const game = ready();
    const { state } = leave(game, game.state, P2);
    expect(withdrawPlayer(state, P2, game.theme).ok).toBe(false);
  });
});
