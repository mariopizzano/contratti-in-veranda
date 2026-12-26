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
  own,
  patchState,
  placeOn,
  putCardOnTop,
  removeCardFromDeck,
  roll,
  sendToJail,
  setCash,
  setPlayer,
  startGame,
  type StartGameOptions,
} from './helpers';

/** Partita con p1 attivo, in prigione, in attesa del tiro. */
function jailedGame(overrides: StartGameOptions = {}): GameState {
  const { state } = startGame({ players: 2, seed: 'prigione', ...overrides });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
    const p1 = draft.players.find((p) => p.id === 'p1')!;
    p1.position = 10;
    p1.inJail = true;
    p1.jailTurns = 0;
    draft.phase = 'awaiting_roll';
  });
}

/** Consegna il turno a p2 (chiuso) e lo restituisce a p1 in awaiting_roll. */
function cycleTurnBackToP1(state: GameState): GameState {
  const p2Turn = patchState(state, (draft) => {
    draft.activePlayerId = 'p2';
    draft.phase = 'awaiting_end_turn';
  });
  return ok(p2Turn, 'p2', { type: 'END_TURN' }).state;
}

describe('Prigione', () => {
  it('PAY_JAIL_FINE paga M50, libera il giocatore e lascia la fase awaiting_roll', () => {
    const g = jailedGame();
    const res = ok(g, 'p1', { type: 'PAY_JAIL_FINE' });

    const release = onlyEvent(res.events, 'JailRelease');
    expect(release).toMatchObject({ playerId: 'p1', method: 'fine' });
    const money = onlyEvent(res.events, 'MoneyTransferred');
    expect(money).toMatchObject({ from: 'p1', to: 'bank', amount: 50, reason: 'jailFine' });

    const p1 = getPlayer(res.state, 'p1');
    expect(p1.cash).toBe(1450);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(p1.position).toBe(10);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.pot).toBe(0);
    // Deve ancora tirare i dadi.
    const rolled = roll(res.state, [1, 2]);
    expect(rolled.state.phase).not.toBe('awaiting_roll');
    expect(getPlayer(rolled.state, 'p1').position).toBe(13);
  });

  it('PAY_JAIL_FINE con freeParkingJackpot versa la multa nel piatto', () => {
    const g = jailedGame({ options: { freeParkingJackpot: true } });
    const res = ok(g, 'p1', { type: 'PAY_JAIL_FINE' });

    expect(cashOf(res.state, 'p1')).toBe(1450);
    expect(res.state.pot).toBe(50);
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'pot',
      amount: 50,
      reason: 'jailFine',
    });
    expect(onlyEvent(res.events, 'JailRelease').method).toBe('fine');
  });

  it('PAY_JAIL_FINE: fondi insufficienti, non in prigione, fase o giocatore sbagliati', () => {
    const g = jailedGame();
    const poor = setCash(g, 'p1', 49);
    err(poor, 'p1', { type: 'PAY_JAIL_FINE' }, 'INSUFFICIENT_FUNDS');
    expect(getPlayer(poor, 'p1').inJail).toBe(true);

    // Con esattamente M50 si può pagare.
    const exact = setCash(g, 'p1', 50);
    const paid = ok(exact, 'p1', { type: 'PAY_JAIL_FINE' });
    expect(cashOf(paid.state, 'p1')).toBe(0);

    const free = setPlayer(g, 'p1', { inJail: false });
    err(free, 'p1', { type: 'PAY_JAIL_FINE' }, 'NOT_IN_JAIL');

    err(g, 'p2', { type: 'PAY_JAIL_FINE' }, 'NOT_YOUR_TURN');

    const wrongPhase = patchState(g, (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    err(wrongPhase, 'p1', { type: 'PAY_JAIL_FINE' }, 'WRONG_PHASE');
  });

  it('USE_JAIL_CARD usa la carta chance, la restituisce in fondo al mazzo e lascia awaiting_roll', () => {
    let g = jailedGame();
    g = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 0 } });
    g = removeCardFromDeck(g, CARD.chance.jailFree);
    g = placeOn(g, 'p1', 10, { inJail: true }); // resta in prigione

    const res = ok(g, 'p1', { type: 'USE_JAIL_CARD' });
    expect(onlyEvent(res.events, 'JailRelease')).toMatchObject({ playerId: 'p1', method: 'card' });
    expect(moneyEvents(res.events)).toHaveLength(0);

    const p1 = getPlayer(res.state, 'p1');
    expect(p1.jailCards).toEqual({ chance: 0, community: 0 });
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(p1.cash).toBe(1500);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.jailFree);
    expect(res.state.decks.community).toHaveLength(16);

    const rolled = roll(res.state, [1, 2]);
    expect(getPlayer(rolled.state, 'p1').position).toBe(13);
  });

  it('draw e riuso realistico della carta jailFree: pescata, conservata, usata e rimessa in fondo', () => {
    let g = startGame({ players: 2, seed: 'jailfree' }).state;
    g = patchState(g, (draft) => {
      draft.activePlayerId = 'p1';
    });
    g = putCardOnTop(g, CARD.chance.jailFree);
    const drawn = roll(g, [3, 4]); // 0 -> 7 Probabilità
    expect(drawn.state.phase).toBe('pending_card');
    expect(getPlayer(drawn.state, 'p1').jailCards).toEqual({ chance: 0, community: 0 });

    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(getPlayer(resolved.state, 'p1').jailCards).toEqual({ chance: 1, community: 0 });
    expect(resolved.state.decks.chance).toHaveLength(15);
    expect(resolved.state.decks.chance).not.toContain(CARD.chance.jailFree);
    expect(resolved.state.pendingCard).toBeNull();
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(onlyEvent(resolved.events, 'CardResolved')).toMatchObject({
      playerId: 'p1',
      deck: 'chance',
      cardId: CARD.chance.jailFree,
    });

    // Il giocatore finisce in prigione e al turno successivo usa la carta conservata.
    let jailed = sendToJail(resolved.state, 'p1');
    jailed = patchState(jailed, (draft) => {
      draft.activePlayerId = 'p1';
      draft.phase = 'awaiting_roll';
    });
    const used = ok(jailed, 'p1', { type: 'USE_JAIL_CARD' });
    expect(getPlayer(used.state, 'p1').jailCards).toEqual({ chance: 0, community: 0 });
    expect(getPlayer(used.state, 'p1').inJail).toBe(false);
    expect(used.state.decks.chance).toHaveLength(16);
    expect(used.state.decks.chance.at(-1)).toBe(CARD.chance.jailFree);
    expect(onlyEvent(used.events, 'JailRelease').method).toBe('card');
  });

  it('USE_JAIL_CARD con deck esplicito sceglie la carta indicata; senza deck preferisce chance', () => {
    // Deck esplicito: community.
    let g = jailedGame();
    g = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 1 } });
    g = removeCardFromDeck(g, CARD.community.jailFree);
    const communityRes = ok(g, 'p1', { type: 'USE_JAIL_CARD', deck: 'community' });
    expect(getPlayer(communityRes.state, 'p1').jailCards).toEqual({ chance: 1, community: 0 });
    expect(communityRes.state.decks.community).toHaveLength(16);
    expect(communityRes.state.decks.community.at(-1)).toBe(CARD.community.jailFree);

    // Senza deck: prima chance, poi community.
    let both = jailedGame();
    both = setPlayer(both, 'p1', { jailCards: { chance: 1, community: 1 } });
    both = removeCardFromDeck(both, CARD.chance.jailFree);
    both = removeCardFromDeck(both, CARD.community.jailFree);
    const chanceRes = ok(both, 'p1', { type: 'USE_JAIL_CARD' });
    expect(getPlayer(chanceRes.state, 'p1').jailCards).toEqual({ chance: 0, community: 1 });
    expect(chanceRes.state.decks.chance).toHaveLength(16);
    expect(chanceRes.state.decks.chance.at(-1)).toBe(CARD.chance.jailFree);
    expect(chanceRes.state.decks.community).toHaveLength(15);
    expect(chanceRes.state.decks.community).not.toContain(CARD.community.jailFree);

    // Solo community disponibile, senza deck specificato.
    let onlyCommunity = jailedGame();
    onlyCommunity = setPlayer(onlyCommunity, 'p1', { jailCards: { chance: 0, community: 1 } });
    onlyCommunity = removeCardFromDeck(onlyCommunity, CARD.community.jailFree);
    const fallback = ok(onlyCommunity, 'p1', { type: 'USE_JAIL_CARD' });
    expect(getPlayer(fallback.state, 'p1').jailCards).toEqual({ chance: 0, community: 0 });
    expect(fallback.state.decks.community).toHaveLength(16);
    expect(fallback.state.decks.community.at(-1)).toBe(CARD.community.jailFree);
  });

  it('USE_JAIL_CARD: errori NO_JAIL_CARD, NOT_IN_JAIL, fase e giocatore', () => {
    const g = jailedGame();
    err(g, 'p1', { type: 'USE_JAIL_CARD' }, 'NO_JAIL_CARD');
    err(g, 'p1', { type: 'USE_JAIL_CARD', deck: 'chance' }, 'NO_JAIL_CARD');

    const onlyCommunity = setPlayer(g, 'p1', { jailCards: { chance: 0, community: 1 } });
    err(onlyCommunity, 'p1', { type: 'USE_JAIL_CARD', deck: 'chance' }, 'NO_JAIL_CARD');

    const withCard = setPlayer(g, 'p1', { jailCards: { chance: 1, community: 0 } });
    const free = setPlayer(withCard, 'p1', { inJail: false });
    err(free, 'p1', { type: 'USE_JAIL_CARD' }, 'NOT_IN_JAIL');

    err(withCard, 'p2', { type: 'USE_JAIL_CARD' }, 'NOT_YOUR_TURN');

    const wrongPhase = patchState(withCard, (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    err(wrongPhase, 'p1', { type: 'USE_JAIL_CARD' }, 'WRONG_PHASE');
  });

  it('un doppio fa uscire di prigione, muove del totale e NON concede un tiro extra', () => {
    const g = jailedGame();
    const res = roll(g, [5, 5]); // 10 + 10 = 20 (Parcheggio gratuito)

    expect(res.events.map((e) => e.type)).toEqual(['DiceRolled', 'JailRelease', 'TokenMoved']);
    expect(onlyEvent(res.events, 'DiceRolled')).toMatchObject({
      playerId: 'p1',
      dice: [5, 5],
      total: 10,
      doubles: true,
      inJail: true,
    });
    expect(onlyEvent(res.events, 'JailRelease')).toMatchObject({ playerId: 'p1', method: 'doubles' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      playerId: 'p1',
      from: 10,
      to: 20,
      path: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      passedGo: false,
      salary: 0,
      reason: 'jailRelease',
    });

    const p1 = getPlayer(res.state, 'p1');
    expect(p1.position).toBe(20);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(p1.cash).toBe(1500);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.activePlayerId).toBe('p1');
    expect(eventsOfType(res.events, 'TurnStarted')).toHaveLength(0);
    err(res.state, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');

    // Anche con jailTurns > 0 l'uscita con doppio azzera il contatore.
    const g2 = patchState(jailedGame(), (draft) => {
      getPlayer(draft, 'p1').jailTurns = 1;
    });
    const res2 = roll(g2, [5, 5]);
    expect(getPlayer(res2.state, 'p1').jailTurns).toBe(0);
    expect(res2.state.phase).toBe('awaiting_end_turn');
  });

  it('doppio di uscita con atterraggio su proprietà: pending_purchase e poi awaiting_end_turn (non rollAgain)', () => {
    let g = jailedGame({ options: { auction: false } });
    const rolled = roll(g, [1, 1]); // 10 + 2 = 12 (Società Elettrica)
    expect(rolled.state.phase).toBe('pending_purchase');
    expect(rolled.state.pendingPurchase).toEqual({ spaceIndex: 12, playerId: 'p1', price: 150 });
    expect(getPlayer(rolled.state, 'p1').inJail).toBe(false);

    const declined = ok(rolled.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_end_turn');
    expect(declined.state.rollAgain).toBe(false);
    expect(declined.state.doublesCount).toBe(0);
  });

  it('primo e secondo tentativo fallito incrementano jailTurns e non muovono il token', () => {
    const g = jailedGame();
    const first = roll(g, [1, 2]);
    expect(first.events.map((e) => e.type)).toEqual(['DiceRolled']);
    expect(onlyEvent(first.events, 'DiceRolled')).toMatchObject({ inJail: true, doubles: false });
    expect(getPlayer(first.state, 'p1')).toMatchObject({
      position: 10,
      inJail: true,
      jailTurns: 1,
      cash: 1500,
    });
    expect(first.state.phase).toBe('awaiting_end_turn');
    expect(first.state.rollAgain).toBe(false);

    const backToP1 = cycleTurnBackToP1(first.state);
    expect(backToP1.activePlayerId).toBe('p1');
    expect(backToP1.phase).toBe('awaiting_roll');
    expect(backToP1.turnNumber).toBe(2);

    const second = roll(backToP1, [2, 3]);
    expect(second.events.map((e) => e.type)).toEqual(['DiceRolled']);
    expect(getPlayer(second.state, 'p1')).toMatchObject({
      position: 10,
      inJail: true,
      jailTurns: 2,
      cash: 1500,
    });
    expect(second.state.phase).toBe('awaiting_end_turn');
  });

  it('terzo tentativo fallito con cash sufficiente: paga M50, esce (thirdFail) e muove del totale', () => {
    const g = patchState(jailedGame(), (draft) => {
      getPlayer(draft, 'p1').jailTurns = 2;
    });
    const res = roll(g, [4, 6]); // 10 + 10 = 20 (Parcheggio gratuito)

    expect(res.events[0]!.type).toBe('DiceRolled');
    expect(onlyEvent(res.events, 'DiceRolled')).toMatchObject({
      playerId: 'p1',
      dice: [4, 6],
      total: 10,
      doubles: false,
      inJail: true,
    });
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 50,
      reason: 'jailFine',
    });
    expect(onlyEvent(res.events, 'JailRelease')).toMatchObject({
      playerId: 'p1',
      method: 'thirdFail',
    });
    const moved = onlyEvent(res.events, 'TokenMoved');
    expect(moved).toMatchObject({
      playerId: 'p1',
      from: 10,
      to: 20,
      path: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      passedGo: false,
      salary: 0,
      reason: 'jailRelease',
    });
    expect(res.events.indexOf(onlyEvent(res.events, 'JailRelease'))).toBeLessThan(
      res.events.indexOf(moved),
    );

    const p1 = getPlayer(res.state, 'p1');
    expect(p1.cash).toBe(1450);
    expect(p1.position).toBe(20);
    expect(p1.inJail).toBe(false);
    expect(p1.jailTurns).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.pot).toBe(0);
    expect(eventsOfType(res.events, 'TurnStarted')).toHaveLength(0);
  });

  it('terzo tentativo fallito con freeParkingJackpot: multa nel piatto e incasso immediato atterrando sul Parcheggio', () => {
    const g = patchState(jailedGame({ options: { freeParkingJackpot: true } }), (draft) => {
      getPlayer(draft, 'p1').jailTurns = 2;
    });
    const res = roll(g, [4, 6]); // 10 + 10 = 20 (Parcheggio gratuito)
    const money = eventsOfType(res.events, 'MoneyTransferred');
    expect(money).toHaveLength(2);
    // La multa va nel piatto e, atterrando sul Parcheggio, viene subito incassata.
    expect(money[0]).toMatchObject({ from: 'p1', to: 'pot', amount: 50, reason: 'jailFine' });
    expect(money[1]).toMatchObject({ from: 'pot', to: 'p1', amount: 50, reason: 'pot' });
    expect(getPlayer(res.state, 'p1').cash).toBe(1500);
    expect(res.state.pot).toBe(0);
    expect(getPlayer(res.state, 'p1').position).toBe(20);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('terzo tentativo fallito con cash insufficiente: pending_debt con resume jailMove, poi PAY_DEBT e movimento', () => {
    let g = patchState(jailedGame(), (draft) => {
      getPlayer(draft, 'p1').jailTurns = 2;
      getPlayer(draft, 'p1').cash = 30;
    });
    g = own(g, 'p1', 1);
    g = own(g, 'p1', [6, 8, 9]);
    g = patchState(g, (draft) => {
      draft.properties[6]!.houses = 1;
    });

    const rolled = roll(g, [4, 6]); // totale 10, terzo tentativo non doppio
    const st = rolled.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
      reason: 'jailFine',
    });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.resume).toEqual({ type: 'jailMove', total: 10 });
    expect(getPlayer(st, 'p1')).toMatchObject({
      position: 10,
      inJail: true,
      cash: 30,
      jailTurns: 2,
    });
    const debtStarted = onlyEvent(rolled.events, 'DebtStarted');
    expect(debtStarted).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
      reason: 'jailFine',
    });
    expect(eventsOfType(rolled.events, 'JailRelease')).toHaveLength(0);
    expect(eventsOfType(rolled.events, 'TokenMoved')).toHaveLength(0);
    expect(eventsOfType(rolled.events, 'MoneyTransferred')).toHaveLength(0);

    // Senza soldi PAY_DEBT fallisce.
    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    // Durante il debito non si costruisce né si smortgaggia.
    errOneOf(st, 'p1', { type: 'BUILD_HOUSE', spaceIndex: 8 }, ['WRONG_PHASE', 'ILLEGAL_BUILD', 'INSUFFICIENT_FUNDS']);
    // Si può ipotecare e vendere case per racimolare fondi.
    const mortgaged = ok(st, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(getPlayer(mortgaged.state, 'p1').cash).toBe(60);
    expect(mortgaged.state.phase).toBe('pending_debt');
    expect(mortgaged.state.debt?.amount).toBe(50);
    errOneOf(
      mortgaged.state,
      'p1',
      { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 },
      ['WRONG_PHASE', 'CANNOT_UNMORTGAGE', 'INVALID_COMMAND'],
    );

    const sold = ok(mortgaged.state, 'p1', { type: 'SELL_HOUSE', spaceIndex: 6 });
    expect(getPlayer(sold.state, 'p1').cash).toBe(85);
    expect(getPlayer(sold.state, 'p1').jailTurns).toBe(2);
    expect(sold.state.phase).toBe('pending_debt');

    const paid = ok(sold.state, 'p1', { type: 'PAY_DEBT' });
    const money = onlyEvent(paid.events, 'MoneyTransferred');
    expect(money).toMatchObject({ from: 'p1', to: 'bank', amount: 50 });
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
    });
    expect(onlyEvent(paid.events, 'JailRelease')).toMatchObject({
      playerId: 'p1',
      method: 'thirdFail',
    });
    const moved = onlyEvent(paid.events, 'TokenMoved');
    expect(moved).toMatchObject({
      from: 10,
      to: 20,
      path: [11, 12, 13, 14, 15, 16, 17, 18, 19, 20],
      passedGo: false,
      salary: 0,
      reason: 'jailRelease',
    });
    expect(paid.events.indexOf(money)).toBeLessThan(
      paid.events.indexOf(onlyEvent(paid.events, 'DebtPaid')),
    );
    expect(paid.events.indexOf(onlyEvent(paid.events, 'DebtPaid'))).toBeLessThan(
      paid.events.indexOf(moved),
    );

    const p1 = getPlayer(paid.state, 'p1');
    expect(p1).toMatchObject({ cash: 35, position: 20, inJail: false, jailTurns: 0 });
    expect(paid.state.debt).toBeNull();
    expect(paid.state.resume ?? null).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(paid.state.rollAgain).toBe(false);
    expect(paid.state.properties[1]!.mortgaged).toBe(true);
    expect(paid.state.properties[6]!.houses).toBe(0);
  });

  it('terzo tentativo fallito con debito e freeParkingJackpot: pagamento al piatto e incasso atterrando sul Parcheggio', () => {
    let g = patchState(jailedGame({ options: { freeParkingJackpot: true } }), (draft) => {
      getPlayer(draft, 'p1').jailTurns = 2;
      getPlayer(draft, 'p1').cash = 30;
    });
    g = own(g, 'p1', 1);
    const rolled = roll(g, [4, 6]);
    expect(rolled.state.debt?.toPot).toBe(true);
    const mortgaged = ok(rolled.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(getPlayer(mortgaged.state, 'p1').cash).toBe(60);
    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    // Paga M50 al piatto (60 -> 10) e atterra sul Parcheggio (20), incassando il piatto (10 -> 60).
    const money = eventsOfType(paid.events, 'MoneyTransferred');
    expect(money).toHaveLength(2);
    expect(money[0]).toMatchObject({ from: 'p1', to: 'pot', amount: 50 });
    expect(money[1]).toMatchObject({ from: 'pot', to: 'p1', amount: 50, reason: 'pot' });
    expect(getPlayer(paid.state, 'p1').cash).toBe(60);
    expect(paid.state.pot).toBe(0);
    expect(getPlayer(paid.state, 'p1').position).toBe(20);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('bancarotta durante il debito da terzo tentativo: nessun movimento, turno al prossimo giocatore', () => {
    let g = jailedGame({ players: 3 });
    g = patchState(g, (draft) => {
      getPlayer(draft, 'p1').jailTurns = 2;
      getPlayer(draft, 'p1').cash = 10;
    });
    g = own(g, 'p1', 1);

    const rolled = roll(g, [4, 6]);
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt?.amount).toBe(50);

    const bankrupt = ok(rolled.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    expect(bankrupt.events.map((e) => e.type)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(onlyEvent(bankrupt.events, 'Bankrupt')).toMatchObject({
      playerId: 'p1',
      creditorId: 'bank',
    });
    expect(onlyEvent(bankrupt.events, 'TurnEnded')).toMatchObject({
      playerId: 'p1',
      nextPlayerId: 'p2',
    });
    expect(onlyEvent(bankrupt.events, 'TurnStarted')).toMatchObject({
      playerId: 'p2',
      turnNumber: 2,
    });
    expect(eventsOfType(bankrupt.events, 'TokenMoved')).toHaveLength(0);
    expect(eventsOfType(bankrupt.events, 'JailRelease')).toHaveLength(0);

    const p1 = getPlayer(bankrupt.state, 'p1');
    expect(p1.bankrupt).toBe(true);
    expect(p1.cash).toBe(0);
    expect(p1.inJail).toBe(false);
    expect(p1.position).toBe(10);
    expect(bankrupt.state.debt).toBeNull();
    expect(bankrupt.state.resume ?? null).toBeNull();
    expect(bankrupt.state.phase).toBe('awaiting_roll');
    expect(bankrupt.state.activePlayerId).toBe('p2');
    expect(bankrupt.state.properties[1]!.owner).toBeNull();
    expect(bankrupt.state.properties[1]!.mortgaged).toBe(false);
  });

  it('in prigione ROLL_DICE resta consentito solo al giocatore attivo e nella fase awaiting_roll', () => {
    const g = jailedGame();
    err(g, 'p2', { type: 'ROLL_DICE' }, 'NOT_YOUR_TURN');
    const notYourPhase = patchState(g, (draft) => {
      draft.phase = 'awaiting_end_turn';
    });
    err(notYourPhase, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
    errOneOf(notYourPhase, 'p2', { type: 'ROLL_DICE' }, ['WRONG_PHASE', 'NOT_YOUR_TURN']);
  });
});
