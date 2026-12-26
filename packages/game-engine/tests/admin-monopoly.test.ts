import { describe, expect, it } from 'vitest';
import { grantMonopoly } from '../src/index';
import { P1, P2, makeGame, playerOf, setCash, setOwner, startTurnFor } from './fixture';

describe('grantMonopoly (strumento amministrativo)', () => {
  it('assegna tutte le strade del gruppo al giocatore senza muovere denaro', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);
    setOwner(game.state, 1, P2, 0, false);
    setOwner(game.state, 3, null, 0, false);
    setCash(game.state, P1, 1234);
    const seqBefore = game.state.seq;

    const res = grantMonopoly(game.state, P1, 'brown', game.theme);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.properties[1].owner).toBe(P1);
    expect(res.state.properties[3].owner).toBe(P1);
    expect(playerOf(res.state, P1).cash).toBe(1234);
    expect(playerOf(res.state, P2).cash).toBe(1500);
    expect(res.state.seq).toBe(seqBefore + 1);
    expect(res.events).toHaveLength(1);
    expect(res.events[0]).toMatchObject({
      type: 'PropertiesGranted',
      playerId: P1,
      group: 'brown',
      spaceIndices: [1, 3],
    });

    // Non muta lo stato di partenza.
    expect(game.state.properties[1].owner).toBe(P2);
    expect(game.state.properties[3].owner).toBeNull();
  });

  it('conserva case e ipoteca già presenti sulle caselle', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);
    setOwner(game.state, 1, P2, 2, false);
    setOwner(game.state, 3, null, 0, false);
    setOwner(game.state, 3, P2, 1, true);

    const res = grantMonopoly(game.state, P1, 'brown', game.theme);
    expect(res.ok).toBe(true);
    if (!res.ok) return;
    expect(res.state.properties[1]).toEqual({ owner: P1, houses: 2, mortgaged: false });
    expect(res.state.properties[3]).toEqual({ owner: P1, houses: 1, mortgaged: true });
  });

  it('rifiuta gruppo inesistente, giocatore fallito, fase sbagliata o partita finita', () => {
    const game = makeGame({}, 2);
    startTurnFor(game, P1);

    const badGroup = grantMonopoly(game.state, P1, 'purple' as never, game.theme);
    expect(badGroup.ok).toBe(false);
    if (!badGroup.ok) expect(badGroup.code).toBe('INVALID_GROUP');

    playerOf(game.state, P2).bankrupt = true;
    const bankrupt = grantMonopoly(game.state, P2, 'brown', game.theme);
    expect(bankrupt.ok).toBe(false);

    const state2 = makeGame({}, 2);
    state2.state.phase = 'pending_purchase';
    const wrongPhase = grantMonopoly(state2.state, P1, 'brown', state2.theme);
    expect(wrongPhase.ok).toBe(false);
    if (!wrongPhase.ok) expect(wrongPhase.code).toBe('WRONG_PHASE');

    state2.state.phase = 'game_over';
    const over = grantMonopoly(state2.state, P1, 'brown', state2.theme);
    expect(over.ok).toBe(false);
    if (!over.ok) expect(over.code).toBe('WRONG_PHASE');
  });
});
