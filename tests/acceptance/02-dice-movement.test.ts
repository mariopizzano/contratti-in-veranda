import { describe, expect, it } from 'vitest';
import type { GameState } from '@monopoly/protocol';
import {
  CARD,
  cashOf,
  err,
  errOneOf,
  eventsOfType,
  getPlayer,
  moneyEvents,
  ok,
  onlyEvent,
  patchState,
  placeOn,
  putCardOnTop,
  roll,
  startGame,
} from './helpers';

/** Crea una partita con p1 forzato come giocatore attivo (setup white-box). */
function gameWithP1Active(overrides: Parameters<typeof startGame>[0] = {}): GameState {
  const { state } = startGame({ players: 2, seed: 'dadi', ...overrides });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

describe('Dadi e movimento', () => {
  it('ROLL_DICE muove del totale, emette DiceRolled e TokenMoved e chiude in awaiting_end_turn', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 17); // 17 + 3 = 20 (Parcheggio gratuito)

    const res = roll(g, [1, 2]);
    const rolled = onlyEvent(res.events, 'DiceRolled');
    const moved = onlyEvent(res.events, 'TokenMoved');

    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
    expect(rolled).toMatchObject({
      playerId: 'p1',
      dice: [1, 2],
      total: 3,
      doubles: false,
      inJail: false,
    });
    expect(moved).toMatchObject({
      playerId: 'p1',
      from: 17,
      to: 20,
      path: [18, 19, 20],
      passedGo: false,
      salary: 0,
      reason: 'dice',
    });
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.lastRoll).toEqual({ dice: [1, 2], total: 3, doubles: false });
    expect(res.state.lastRoll?.doubles).toBe(false);
    expect(getPlayer(res.state, 'p1').position).toBe(20);
    expect(getPlayer(res.state, 'p1').cash).toBe(1500);
    expect(eventsOfType(res.events, 'TurnStarted')).toHaveLength(0);
    expect(eventsOfType(res.events, 'TurnEnded')).toHaveLength(0);
    expect(moneyEvents(res.events)).toHaveLength(0);
  });

  it('passando dal VIA accredita M200 direttamente (nessun MoneyTransferred)', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 38);

    const res = roll(g, [2, 3]); // 38 + 5 = 43 -> 3
    const moved = onlyEvent(res.events, 'TokenMoved');

    expect(moved).toMatchObject({
      from: 38,
      to: 3,
      path: [39, 0, 1, 2, 3],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    });
    expect(cashOf(res.state, 'p1')).toBe(1700);
    expect(getPlayer(res.state, 'p1').position).toBe(3);
    // Atterra su Vicolo Stretto (prezzo 60): offerta di acquisto.
    expect(res.state.phase).toBe('pending_purchase');
    expect(res.state.pendingPurchase).toEqual({ spaceIndex: 3, playerId: 'p1', price: 60 });
    const offered = onlyEvent(res.events, 'PropertyOffered');
    expect(offered).toMatchObject({ playerId: 'p1', spaceIndex: 3, price: 60 });
    expect(moneyEvents(res.events)).toHaveLength(0);
  });

  it('atterrando esattamente sul VIA accredita M200 (con doubleGoSalary disattivato)', () => {
    let g = gameWithP1Active({ options: { doubleGoSalary: false } });
    g = placeOn(g, 'p1', 37);

    const res = roll(g, [1, 2]); // 37 + 3 = 40 -> 0
    const moved = onlyEvent(res.events, 'TokenMoved');

    expect(moved).toMatchObject({
      from: 37,
      to: 0,
      path: [38, 39, 0],
      passedGo: true,
      salary: 200,
      reason: 'dice',
    });
    expect(getPlayer(res.state, 'p1').position).toBe(0);
    expect(cashOf(res.state, 'p1')).toBe(1700);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved']);
  });

  it('doubleGoSalary: atterraggio esatto sul VIA dà M400, il semplice passaggio resta M200', () => {
    let exact = gameWithP1Active({ options: { doubleGoSalary: true } });
    exact = placeOn(exact, 'p1', 37);
    const exactRes = roll(exact, [1, 2]);
    expect(onlyEvent(exactRes.events, 'TokenMoved').salary).toBe(400);
    expect(cashOf(exactRes.state, 'p1')).toBe(1900);
    expect(getPlayer(exactRes.state, 'p1').position).toBe(0);

    let pass = gameWithP1Active({ options: { doubleGoSalary: true } });
    pass = placeOn(pass, 'p1', 38);
    const passRes = roll(pass, [2, 3]); // 38 + 5 -> 3, passa dal VIA senza atterrarci
    expect(onlyEvent(passRes.events, 'TokenMoved').salary).toBe(200);
    expect(cashOf(passRes.state, 'p1')).toBe(1700);
    expect(getPlayer(passRes.state, 'p1').position).toBe(3);
  });

  it('doubleGoSalary si applica anche alla carta che fa atterrare esattamente sul VIA', () => {
    let on = gameWithP1Active({ options: { doubleGoSalary: true } });
    on = putCardOnTop(on, CARD.chance.advanceGo);
    const rolled = roll(on, [3, 4]); // 0 + 7 = 7 (Probabilità)
    expect(rolled.state.phase).toBe('pending_card');
    const resolved = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    const moved = onlyEvent(resolved.events, 'TokenMoved');
    expect(moved).toMatchObject({ from: 7, to: 0, passedGo: true, salary: 400, reason: 'card' });
    expect(cashOf(resolved.state, 'p1')).toBe(1900);
    expect(getPlayer(resolved.state, 'p1').position).toBe(0);
    expect(resolved.state.phase).toBe('awaiting_end_turn');

    let off = gameWithP1Active({ options: { doubleGoSalary: false } });
    off = putCardOnTop(off, CARD.chance.advanceGo);
    const resolvedOff = ok(roll(off, [3, 4]).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(resolvedOff.events, 'TokenMoved').salary).toBe(200);
    expect(cashOf(resolvedOff.state, 'p1')).toBe(1700);
  });

  it('un doppio lascia il giocatore attivo in awaiting_roll con rollAgain e senza TurnStarted', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 0);

    const first = roll(g, [5, 5]); // 0 -> 10 (prigione, solo in visita)
    expect(first.state.phase).toBe('awaiting_roll');
    expect(first.state.rollAgain).toBe(true);
    expect(first.state.activePlayerId).toBe('p1');
    expect(first.state.doublesCount).toBe(1);
    expect(getPlayer(first.state, 'p1').position).toBe(10);
    expect(getPlayer(first.state, 'p1').inJail).toBe(false);
    expect(first.state.lastRoll).toEqual({ dice: [5, 5], total: 10, doubles: true });
    expect(onlyEvent(first.events, 'DiceRolled')).toMatchObject({ doubles: true, total: 10 });
    expect(onlyEvent(first.events, 'TokenMoved')).toMatchObject({
      from: 0,
      to: 10,
      passedGo: false,
      salary: 0,
      reason: 'dice',
    });
    expect(eventsOfType(first.events, 'TurnStarted')).toHaveLength(0);

    // In attesa del nuovo tiro non si può chiudere il turno.
    err(first.state, 'p1', { type: 'END_TURN' }, 'WRONG_PHASE');
    // E nessun altro può tirare.
    err(first.state, 'p2', { type: 'ROLL_DICE' }, 'NOT_YOUR_TURN');

    const second = roll(first.state, [5, 5]); // 10 -> 20 (Parcheggio gratuito)
    expect(second.state.phase).toBe('awaiting_roll');
    expect(second.state.rollAgain).toBe(true);
    expect(second.state.doublesCount).toBe(2);
    expect(getPlayer(second.state, 'p1').position).toBe(20);
    expect(eventsOfType(second.events, 'TurnStarted')).toHaveLength(0);
    expect(second.state.activePlayerId).toBe('p1');
  });

  it('atterrare sulla casella 30 (Vai in prigione!) manda in prigione senza stipendio e senza TokenMoved', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 27);

    const res = roll(g, [1, 2]); // 27 + 3 = 30
    // Il tiro muove fino alla casella 30 (TokenMoved), poi Jailed teletrasporta in prigione senza altri TokenMoved.
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'Jailed']);
    expect(onlyEvent(res.events, 'DiceRolled')).toMatchObject({ total: 3, doubles: false });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      playerId: 'p1',
      from: 27,
      to: 30,
      path: [28, 29, 30],
      passedGo: false,
      salary: 0,
      reason: 'dice',
    });
    expect(onlyEvent(res.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'goto' });
    expect(eventsOfType(res.events, 'TokenMoved')).toHaveLength(1);
    expect(eventsOfType(res.events, 'TurnStarted')).toHaveLength(0);

    const p1 = getPlayer(res.state, 'p1');
    expect(p1.position).toBe(10);
    expect(p1.inJail).toBe(true);
    expect(p1.jailTurns).toBe(0);
    expect(p1.cash).toBe(1500);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.activePlayerId).toBe('p1');
    // È in prigione: al prossimo turno potrà pagare la multa, usare una carta o tirare i dadi.
    err(res.state, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
  });

  it('casella 30 con tiro doppio: prevale goto (non doubles), azzera i doppi e chiude il turno', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 24);

    const res = roll(g, [3, 3]); // 24 + 6 = 30, doppio
    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'Jailed']);
    expect(onlyEvent(res.events, 'DiceRolled')).toMatchObject({ dice: [3, 3], doubles: true });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      playerId: 'p1',
      from: 24,
      to: 30,
      path: [25, 26, 27, 28, 29, 30],
      passedGo: false,
      salary: 0,
      reason: 'dice',
    });
    expect(onlyEvent(res.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'goto' });
    expect(eventsOfType(res.events, 'TokenMoved')).toHaveLength(1);
    expect(getPlayer(res.state, 'p1')).toMatchObject({
      position: 10,
      inJail: true,
      jailTurns: 0,
      cash: 1500,
    });
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
  });

  it('il terzo doppio consecutivo manda in prigione senza movimento e chiude il tiro', () => {
    let g = gameWithP1Active();
    g = placeOn(g, 'p1', 0);
    const r1 = roll(g, [5, 5]); // -> 10
    const r2 = roll(r1.state, [5, 5]); // -> 20
    const r3 = roll(r2.state, [5, 5]); // terzo doppio -> prigione

    expect(r3.events.map((e) => e.type)).toEqual(['DiceRolled', 'Jailed']);
    expect(onlyEvent(r3.events, 'DiceRolled')).toMatchObject({ dice: [5, 5], doubles: true });
    expect(onlyEvent(r3.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'doubles' });
    expect(eventsOfType(r3.events, 'TokenMoved')).toHaveLength(0);
    expect(eventsOfType(r3.events, 'TurnStarted')).toHaveLength(0);

    const p1 = getPlayer(r3.state, 'p1');
    expect(p1.position).toBe(10);
    expect(p1.inJail).toBe(true);
    expect(p1.jailTurns).toBe(0);
    expect(r3.state.doublesCount).toBe(0);
    expect(r3.state.phase).toBe('awaiting_end_turn');
    expect(r3.state.rollAgain).toBe(false);
    expect(r3.state.activePlayerId).toBe('p1');
  });

  it('dopo un doppio con atterraggio su proprietà si torna in awaiting_roll (rollAgain) dopo il rifiuto', () => {
    let g = gameWithP1Active({ options: { auction: false } });
    g = placeOn(g, 'p1', 12); // 12 + 2 = 14 (Piazza Università, doppio [1,1])

    const rolled = roll(g, [1, 1]);
    expect(rolled.state.phase).toBe('pending_purchase');
    expect(rolled.state.pendingPurchase).toEqual({ spaceIndex: 14, playerId: 'p1', price: 160 });
    expect(rolled.state.doublesCount).toBe(1);
    expect(rolled.state.rollAgain).toBe(false);

    const declined = ok(rolled.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.events).toEqual([]);
    expect(declined.state.phase).toBe('awaiting_roll');
    expect(declined.state.rollAgain).toBe(true);
    expect(declined.state.activePlayerId).toBe('p1');
    expect(declined.state.pendingPurchase).toBeNull();
    expect(declined.state.properties[14]!.owner).toBeNull();
    expect(declined.state.seq).toBe(rolled.state.seq);
    expect(eventsOfType(declined.events, 'TurnStarted')).toHaveLength(0);
  });

  it('dopo un tiro normale con atterraggio su proprietà si torna in awaiting_end_turn dopo il rifiuto', () => {
    let g = gameWithP1Active({ options: { auction: false } });
    g = placeOn(g, 'p1', 12);
    const rolled = roll(g, [1, 2]); // 12 + 3 = 15 (stazione)
    expect(rolled.state.phase).toBe('pending_purchase');
    const declined = ok(rolled.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_end_turn');
    expect(declined.state.rollAgain).toBe(false);
  });

  it('END_TURN emette TurnEnded + TurnStarted, passa al giocatore successivo e azzera i contatori', () => {
    const { state } = startGame({ players: 3, seed: 'turni' });
    let g = patchState(state, (draft) => {
      draft.activePlayerId = 'p1';
    });
    g = placeOn(g, 'p1', 17);
    const rolled = roll(g, [1, 2]); // -> 20, awaiting_end_turn
    expect(rolled.state.phase).toBe('awaiting_end_turn');
    expect(rolled.state.turnNumber).toBe(1);

    const ended = ok(rolled.state, 'p1', { type: 'END_TURN' });
    expect(ended.events.map((e) => e.type)).toEqual(['TurnEnded', 'TurnStarted']);
    expect(onlyEvent(ended.events, 'TurnEnded')).toMatchObject({
      playerId: 'p1',
      nextPlayerId: 'p2',
    });
    expect(onlyEvent(ended.events, 'TurnStarted')).toMatchObject({
      playerId: 'p2',
      turnNumber: 2,
      rollAgain: false,
      inJail: false,
    });
    expect(ended.state.activePlayerId).toBe('p2');
    expect(ended.state.turnNumber).toBe(2);
    expect(ended.state.phase).toBe('awaiting_roll');
    expect(ended.state.rollAgain).toBe(false);
    expect(ended.state.doublesCount).toBe(0);
    expect(ended.state.pendingPurchase).toBeNull();

    // Ordine circolare: p1 -> p2 -> p3 -> p1.
    let next = ended.state;
    for (const [actor, dice, expectedNext, expectedTurn] of [
      ['p2', [1, 2], 'p3', 3],
      ['p3', [1, 2], 'p1', 4],
    ] as const) {
      const positioned = placeOn(next, actor, 17); // 17 + 3 = 20, nessuna azione
      const rolledActor = roll(positioned, [...dice] as [number, number]);
      expect(rolledActor.state.phase).toBe('awaiting_end_turn');
      const endedActor = ok(rolledActor.state, actor, { type: 'END_TURN' });
      expect(onlyEvent(endedActor.events, 'TurnEnded')).toMatchObject({
        playerId: actor,
        nextPlayerId: expectedNext,
      });
      expect(onlyEvent(endedActor.events, 'TurnStarted')).toMatchObject({
        playerId: expectedNext,
        turnNumber: expectedTurn,
      });
      expect(endedActor.state.activePlayerId).toBe(expectedNext);
      expect(endedActor.state.turnNumber).toBe(expectedTurn);
      next = endedActor.state;
    }
  });

  it('END_TURN completa il giro da p3 a p1 e incrementa turnNumber', () => {
    const base = startGame({ players: 3, seed: 'giro', options: { auction: false } }).state;
    const g = patchState(base, (draft) => {
      draft.activePlayerId = 'p3';
      draft.phase = 'awaiting_end_turn';
      draft.turnNumber = 5;
      draft.doublesCount = 2;
      draft.rollAgain = false;
    });

    const res = ok(g, 'p3', { type: 'END_TURN' });
    expect(onlyEvent(res.events, 'TurnEnded')).toMatchObject({
      playerId: 'p3',
      nextPlayerId: 'p1',
    });
    expect(onlyEvent(res.events, 'TurnStarted')).toMatchObject({
      playerId: 'p1',
      turnNumber: 6,
      rollAgain: false,
      inJail: false,
    });
    expect(res.state.activePlayerId).toBe('p1');
    expect(res.state.turnNumber).toBe(6);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_roll');
  });

  it('valida fase e giocatore per ROLL_DICE ed END_TURN', () => {
    const { state } = startGame({ players: 2, seed: 'fasi' });
    const g = patchState(state, (draft) => {
      draft.activePlayerId = 'p2';
    });

    err(g, 'p1', { type: 'ROLL_DICE' }, 'NOT_YOUR_TURN');
    err(g, 'p2', { type: 'END_TURN' }, 'WRONG_PHASE');
    errOneOf(g, 'p1', { type: 'END_TURN' }, ['NOT_YOUR_TURN', 'WRONG_PHASE']);

    const rolled = roll(g, [1, 2]); // p2 da 0 -> 3, pending_purchase
    expect(rolled.state.phase).toBe('pending_purchase');
    err(rolled.state, 'p2', { type: 'END_TURN' }, 'WRONG_PHASE');
    err(rolled.state, 'p2', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
  });
});
