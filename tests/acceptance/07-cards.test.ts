import { describe, expect, it } from 'vitest';
import type { CommandOk } from '@monopoly/game-engine';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  CARD,
  cashOf,
  err,
  errOneOf,
  eventTypes,
  eventsOfType,
  expectMoney,
  fixtureTheme,
  getPlayer,
  moneyEvents,
  ok,
  onlyEvent,
  own,
  patchState,
  placeOn,
  putCardOnTop,
  putCardsOnTop,
  roll,
  sendToJail,
  setCash,
  setProperty,
  startGame,
} from './helpers';

function base(options: Partial<RoomOptions> = {}, players = 2, seed = 'carte'): GameState {
  const { state } = startGame({ players, seed, options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

function cardOf(cardId: string) {
  const all = [...fixtureTheme.cards.chance, ...fixtureTheme.cards.community];
  const found = all.find((c) => c.id === cardId);
  if (!found) throw new Error(`Carta fixture non trovata: ${cardId}`);
  return found;
}

/** Fa atterrare p1 (posizione 0) su Probabilità (7) con tiro [3,4] e la carta indicata in cima. */
function drawChance(g: GameState, cardId: string): CommandOk {
  const prepared = putCardOnTop(placeOn(g, 'p1', 0), cardId);
  const rolled = roll(prepared, [3, 4]);
  expect(rolled.state.phase).toBe('pending_card');
  expect(rolled.state.pendingCard?.cardId).toBe(cardId);
  return rolled;
}

/** Fa atterrare p1 (posizione 10) su Imprevisti (17) con tiro [2,5] e la carta indicata in cima. */
function drawCommunity(g: GameState, cardId: string): CommandOk {
  const prepared = putCardOnTop(placeOn(g, 'p1', 10), cardId);
  const rolled = roll(prepared, [2, 5]);
  expect(rolled.state.phase).toBe('pending_card');
  expect(rolled.state.pendingCard?.cardId).toBe(cardId);
  return rolled;
}

describe('Carte — pesca, visibilità e risoluzione', () => {
  it('Probabilità: CardDrawn è pubblico e senza contenuto, CardRevealed è pubblico e con contenuto', () => {
    const drawn = drawChance(base(), CARD.chance.collect50);
    const card = cardOf(CARD.chance.collect50);

    expect(eventTypes(drawn.events)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    const cardDrawn = onlyEvent(drawn.events, 'CardDrawn');
    expect(cardDrawn).toMatchObject({ playerId: 'p1', deck: 'chance' });
    for (const key of ['cardId', 'text', 'effect']) {
      expect(Object.prototype.hasOwnProperty.call(cardDrawn, key), `CardDrawn non deve avere ${key}`).toBe(false);
    }
    expect(JSON.stringify(cardDrawn)).not.toContain(card.id);
    expect(JSON.stringify(cardDrawn)).not.toContain(card.text);

    const revealed = onlyEvent(drawn.events, 'CardRevealed');
    expect(revealed).toMatchObject({
      playerId: 'p1',
      deck: 'chance',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });
    expect(drawn.events.indexOf(cardDrawn)).toBeLessThan(drawn.events.indexOf(revealed));

    expect(drawn.state.pendingCard).toEqual({
      playerId: 'p1',
      deck: 'chance',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });
    expect(drawn.state.phase).toBe('pending_card');
    expect(drawn.state.decks.chance).toHaveLength(15);
    expect(drawn.state.decks.chance).not.toContain(card.id);
    expect(drawn.state.decks.community).toHaveLength(16);
    expect(getPlayer(drawn.state, 'p1').position).toBe(7);
    expect(cashOf(drawn.state, 'p1')).toBe(1500);

    // Durante pending_card non sono ammessi altri comandi di gioco.
    err(drawn.state, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
    errOneOf(drawn.state, 'p2', { type: 'ROLL_DICE' }, ['WRONG_PHASE', 'NOT_YOUR_TURN']);
    err(drawn.state, 'p1', { type: 'END_TURN' }, 'WRONG_PHASE');
    err(drawn.state, 'p1', { type: 'BUY_PROPERTY' }, 'WRONG_PHASE');
  });

  it('Imprevisti: pesca dalla community e pendingCard con deck community', () => {
    const drawn = drawCommunity(base(), CARD.community.collect200);
    const card = cardOf(CARD.community.collect200);

    expect(eventTypes(drawn.events)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(onlyEvent(drawn.events, 'CardDrawn')).toMatchObject({ playerId: 'p1', deck: 'community' });
    expect(onlyEvent(drawn.events, 'CardRevealed')).toMatchObject({
      playerId: 'p1',
      deck: 'community',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });
    expect(drawn.state.pendingCard).toEqual({
      playerId: 'p1',
      deck: 'community',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });
    expect(drawn.state.decks.community).toHaveLength(15);
    expect(drawn.state.decks.community).not.toContain(card.id);
    expect(drawn.state.decks.chance).toHaveLength(16);
    expect(getPlayer(drawn.state, 'p1').position).toBe(17);
    expect(drawn.state.phase).toBe('pending_card');
  });

  it('RESOLVE_CARD: solo l’attivo in pending_card; CardResolved è il primo evento e la carta torna in fondo', () => {
    const drawn = drawChance(base(), CARD.chance.collect50);
    const card = cardOf(CARD.chance.collect50);
    const remainingOrder = [...drawn.state.decks.chance];

    err(drawn.state, 'p2', { type: 'RESOLVE_CARD' }, 'NOT_YOUR_TURN');
    errOneOf(base(), 'p1', { type: 'RESOLVE_CARD' }, ['WRONG_PHASE', 'NO_PENDING_CARD']);

    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(resolved.events[0]).toMatchObject({
      type: 'CardResolved',
      playerId: 'p1',
      deck: 'chance',
      cardId: card.id,
      text: card.text,
      effect: card.effect,
    });
    expect(onlyEvent(resolved.events, 'MoneyTransferred')).toMatchObject({
      from: 'bank',
      to: 'p1',
      amount: 50,
      reason: 'card',
    });
    expect(cashOf(resolved.state, 'p1')).toBe(1550);
    expect(resolved.state.pendingCard).toBeNull();
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(resolved.state.rollAgain).toBe(false);
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.decks.chance.slice(0, 15)).toEqual(remainingOrder);
    expect(resolved.state.decks.chance[15]).toBe(card.id);
  });

  it('collect da Imprevisti (cc-03, +M200) e ritorno in fondo al mazzo community', () => {
    const drawn = drawCommunity(base(), CARD.community.collect200);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(onlyEvent(resolved.events, 'MoneyTransferred')).toMatchObject({
      from: 'bank',
      to: 'p1',
      amount: 200,
      reason: 'card',
    });
    expect(cashOf(resolved.state, 'p1')).toBe(1700);
    expect(resolved.state.decks.community).toHaveLength(16);
    expect(resolved.state.decks.community.at(-1)).toBe(CARD.community.collect200);
    expect(resolved.state.pendingCard).toBeNull();
    expect(resolved.state.phase).toBe('awaiting_end_turn');
  });

  it('pay con cash sufficiente: banca, piatto (jackpot) e caso limite a saldo zero', () => {
    // ch-10: pagate M15
    let g = base();
    g = setCash(g, 'p1', 100);
    const paid = ok(drawChance(g, CARD.chance.pay15).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(paid.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(onlyEvent(paid.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 15,
      reason: 'card',
    });
    expect(cashOf(paid.state, 'p1')).toBe(85);
    expect(paid.state.pot).toBe(0);
    expect(paid.state.decks.chance).toHaveLength(16);
    expect(paid.state.decks.chance.at(-1)).toBe(CARD.chance.pay15);
    expect(paid.state.phase).toBe('awaiting_end_turn');

    // Con freeParkingJackpot il pagamento va al piatto.
    let jackpot = base({ freeParkingJackpot: true });
    jackpot = setCash(jackpot, 'p1', 100);
    const paidPot = ok(drawChance(jackpot, CARD.chance.pay15).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(paidPot.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'pot',
      amount: 15,
      reason: 'card',
    });
    expect(cashOf(paidPot.state, 'p1')).toBe(85);
    expect(paidPot.state.pot).toBe(15);

    // Cash esattamente pari all'importo: saldo 0, nessun debito.
    let exact = base();
    exact = setCash(exact, 'p1', 15);
    const paidExact = ok(drawChance(exact, CARD.chance.pay15).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(cashOf(paidExact.state, 'p1')).toBe(0);
    expect(paidExact.state.phase).toBe('awaiting_end_turn');
    expect(paidExact.state.debt).toBeNull();
    expect(eventsOfType(paidExact.events, 'DebtStarted')).toHaveLength(0);

    // cc-04: pagate M50
    const community = ok(drawCommunity(base(), CARD.community.pay50).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(community.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 50,
      reason: 'card',
    });
    expect(cashOf(community.state, 'p1')).toBe(1450);
    expect(community.state.decks.community.at(-1)).toBe(CARD.community.pay50);
    expect(community.state.phase).toBe('awaiting_end_turn');
  });

  it('pay con cash insufficiente: pending_debt (reason card), fondi con ipoteca e PAY_DEBT', () => {
    let g = base();
    g = own(g, 'p1', 1); // ipoteca 30
    g = setCash(g, 'p1', 10);
    const drawn = drawChance(g, CARD.chance.pay15);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'DebtStarted']);
    expect(onlyEvent(resolved.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 15,
      reason: 'card',
    });
    expect(moneyEvents(resolved.events)).toHaveLength(0);
    const st = resolved.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({ debtorId: 'p1', creditorId: 'bank', amount: 15, reason: 'card' });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.pendingCard).toBeNull();
    expect(st.decks.chance).toHaveLength(16);
    expect(st.decks.chance.at(-1)).toBe(CARD.chance.pay15);
    expect(cashOf(st, 'p1')).toBe(10);

    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    const mortgaged = ok(st, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(40);
    expect(mortgaged.state.phase).toBe('pending_debt');
    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'bank', amount: 15 })).toBeDefined();
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 15,
    });
    expect(cashOf(paid.state, 'p1')).toBe(25);
    expect(paid.state.debt).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('pay con cash insufficiente e freeParkingJackpot: debt.toPot e pagamento al piatto', () => {
    let g = base({ freeParkingJackpot: true });
    g = own(g, 'p1', 1);
    g = setCash(g, 'p1', 10);
    const resolved = ok(drawChance(g, CARD.chance.pay15).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(resolved.state.phase).toBe('pending_debt');
    expect(resolved.state.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 15,
      reason: 'card',
      toPot: true,
    });
    const mortgaged = ok(resolved.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 });
    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'pot', amount: 15 })).toBeDefined();
    expect(cashOf(paid.state, 'p1')).toBe(25);
    expect(paid.state.pot).toBe(15);
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });
});

describe('Carte — advance', () => {
  it('advance fino al VIA (ch-01): movimento con stipendio M200 e atterraggio sul VIA', () => {
    const resolved = ok(drawChance(base(), CARD.chance.advanceGo).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved']);
    const moved = onlyEvent(resolved.events, 'TokenMoved');
    expect(moved).toMatchObject({
      playerId: 'p1',
      from: 7,
      to: 0,
      path: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 0],
      passedGo: true,
      salary: 200,
      reason: 'card',
    });
    expect(moneyEvents(resolved.events)).toHaveLength(0);
    expect(cashOf(resolved.state, 'p1')).toBe(1700);
    expect(getPlayer(resolved.state, 'p1').position).toBe(0);
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.decks.chance.at(-1)).toBe(CARD.chance.advanceGo);
    expect(resolved.state.pendingCard).toBeNull();
  });

  it('advance fino a una proprietà libera (ch-02 → Largo Colombo): movimento, offerta e pending_purchase', () => {
    const resolved = ok(
      drawChance(base({ auction: false }), CARD.chance.advanceTo24).state,
      'p1',
      { type: 'RESOLVE_CARD' },
    );
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(onlyEvent(resolved.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 24,
      path: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(onlyEvent(resolved.events, 'PropertyOffered')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 24,
      price: 240,
    });
    expect(resolved.state.phase).toBe('pending_purchase');
    expect(resolved.state.pendingPurchase).toEqual({ spaceIndex: 24, playerId: 'p1', price: 240 });
    expect(cashOf(resolved.state, 'p1')).toBe(1500);
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.decks.chance.at(-1)).toBe(CARD.chance.advanceTo24);

    const declined = ok(resolved.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_end_turn');
  });

  it('advance con collectGo:false (ch-03): passando dal VIA non si riscuote lo stipendio', () => {
    let g = base();
    g = own(g, 'p1', 11); // già posseduta: nessuna offerta all'arrivo
    g = putCardOnTop(g, CARD.chance.advanceTo11NoGo);
    g = placeOn(g, 'p1', 17);
    const rolled = roll(g, [1, 4]); // 17 -> 22 (Probabilità)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.advanceTo11NoGo);

    const resolved = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    const moved = onlyEvent(resolved.events, 'TokenMoved');
    expect(moved).toMatchObject({
      from: 22,
      to: 11,
      path: [23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11],
      salary: 0,
      reason: 'card',
    });
    expect(cashOf(resolved.state, 'p1')).toBe(1500);
    expect(getPlayer(resolved.state, 'p1').position).toBe(11);
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(eventsOfType(resolved.events, 'MoneyTransferred')).toHaveLength(0);
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.decks.chance.at(-1)).toBe(CARD.chance.advanceTo11NoGo);
  });

  it('advance con tiro doppio (ch-04 → 39): pending_purchase poi awaiting_roll/rollAgain', () => {
    let g = base({ auction: false });
    g = putCardOnTop(g, CARD.chance.advanceTo39);
    g = placeOn(g, 'p1', 5);
    const rolled = roll(g, [1, 1]); // 5 -> 7 (doppio)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.advanceTo39);
    expect(rolled.state.doublesCount).toBe(1);

    const resolved = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(onlyEvent(resolved.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 39,
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(resolved.state.phase).toBe('pending_purchase');
    expect(resolved.state.pendingPurchase).toEqual({ spaceIndex: 39, playerId: 'p1', price: 400 });
    expect(cashOf(resolved.state, 'p1')).toBe(1500);

    const declined = ok(resolved.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_roll');
    expect(declined.state.rollAgain).toBe(true);
    expect(declined.state.activePlayerId).toBe('p1');
    expect(declined.state.doublesCount).toBe(1);
    expect(declined.state.properties[39]!.owner).toBeNull();
    expect(eventsOfType(declined.events, 'TurnStarted')).toHaveLength(0);

    const next = roll(declined.state, [1, 2]);
    expect(getPlayer(next.state, 'p1').position).toBe(2); // 39 + 3 = 42 -> 2 (Imprevisti)
    expect(next.state.phase).toBe('pending_card');
    expect(next.state.pendingCard?.deck).toBe('community');
  });

  it('advance da Imprevisti (cc-15 → 5) passando dal VIA accredita M200 e atterra', () => {
    let g = base();
    g = own(g, 'p1', 5);
    const drawn = drawCommunity(g, CARD.community.advanceTo5);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved']);
    expect(onlyEvent(resolved.events, 'TokenMoved')).toMatchObject({
      from: 17,
      to: 5,
      path: [18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 0, 1, 2, 3, 4, 5],
      passedGo: true,
      salary: 200,
      reason: 'card',
    });
    expect(cashOf(resolved.state, 'p1')).toBe(1700);
    expect(getPlayer(resolved.state, 'p1').position).toBe(5);
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(resolved.state.decks.community).toHaveLength(16);
    expect(resolved.state.decks.community.at(-1)).toBe(CARD.community.advanceTo5);
  });
});

describe('Carte — advanceNearest', () => {
  it('advanceNearest stazione (ch-05): va alla stazione successiva in avanti; se libera apre pending_purchase', () => {
    const resolved = ok(
      drawChance(base({ auction: false }), CARD.chance.nearestStation).state,
      'p1',
      { type: 'RESOLVE_CARD' },
    );
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(onlyEvent(resolved.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 15,
      path: [8, 9, 10, 11, 12, 13, 14, 15],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(onlyEvent(resolved.events, 'PropertyOffered')).toMatchObject({
      playerId: 'p1',
      spaceIndex: 15,
      price: 200,
    });
    expect(resolved.state.phase).toBe('pending_purchase');
    expect(resolved.state.pendingPurchase).toEqual({ spaceIndex: 15, playerId: 'p1', price: 200 });
    expect(resolved.state.properties[15]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(eventsOfType(resolved.events, 'CardDiceRolled')).toHaveLength(0);
    expect(eventsOfType(resolved.events, 'RentCharged')).toHaveLength(0);
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.decks.chance.at(-1)).toBe(CARD.chance.nearestStation);
    // La carta torna in fondo anche se si finisce in pending_purchase.
    expect(resolved.state.pendingCard).toBeNull();

    const declined = ok(resolved.state, 'p1', { type: 'DECLINE_PROPERTY' });
    expect(declined.state.phase).toBe('awaiting_end_turn');
  });

  it('advanceNearest stazione di un altro: affitto normale × 2 (una o due stazioni possedute)', () => {
    // 1 stazione posseduta dal proprietario: affitto normale 25 x2 = 50
    let one = base();
    one = own(one, 'p2', 15);
    const r1 = ok(drawChance(one, CARD.chance.nearestStation).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(r1.events)).toEqual([
      'CardResolved',
      'TokenMoved',
      'RentCharged',
      'MoneyTransferred',
    ]);
    expect(onlyEvent(r1.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 15,
      path: [8, 9, 10, 11, 12, 13, 14, 15],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(onlyEvent(r1.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 15,
      amount: 50,
    });
    expect(expectMoney(r1.events, { from: 'p1', to: 'p2', amount: 50 })).toBeDefined();
    expect(eventsOfType(r1.events, 'CardDiceRolled')).toHaveLength(0);
    expect(cashOf(r1.state, 'p1')).toBe(1450);
    expect(cashOf(r1.state, 'p2')).toBe(1550);
    expect(r1.state.phase).toBe('awaiting_end_turn');
    expect(r1.state.pendingPurchase).toBeNull();
    expect(r1.state.decks.chance.at(-1)).toBe(CARD.chance.nearestStation);

    // 2 stazioni possedute: affitto normale 50 x2 = 100
    let two = base();
    two = own(two, 'p2', [5, 15]);
    const r2 = ok(drawChance(two, CARD.chance.nearestStation).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(r2.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 15,
      amount: 100,
    });
    expect(cashOf(r2.state, 'p1')).toBe(1400);
    expect(cashOf(r2.state, 'p2')).toBe(1600);
    expect(r2.state.phase).toBe('awaiting_end_turn');
  });

  it('advanceNearest stazione ipotecata: nessun affitto', () => {
    let g = base();
    g = own(g, 'p2', 15, { mortgaged: true });
    const res = ok(drawChance(g, CARD.chance.nearestStation).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({ from: 7, to: 15, salary: 0 });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(eventsOfType(res.events, 'RentCharged').every((e) => e.amount === 0)).toBe(true);
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(cashOf(res.state, 'p2')).toBe(1500);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('advanceNearest stazione con giro del tabellone: passa dal VIA, incassa M200 e paga l’affitto', () => {
    let g = base();
    g = own(g, 'p2', 5);
    g = putCardOnTop(g, CARD.chance.nearestStation);
    g = placeOn(g, 'p1', 31);
    const rolled = roll(g, [1, 4]); // 31 -> 36 (Probabilità)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.nearestStation);

    const res = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 36,
      to: 5,
      path: [37, 38, 39, 0, 1, 2, 3, 4, 5],
      passedGo: true,
      salary: 200,
      reason: 'card',
    });
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 5,
      amount: 50,
    });
    expect(cashOf(res.state, 'p1')).toBe(1500 + 200 - 50);
    expect(cashOf(res.state, 'p2')).toBe(1550);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('advanceNearest stazione da Imprevisti (cc-12): dalla casella 17 va alla stazione 25', () => {
    let g = base();
    g = own(g, 'p2', 25);
    const drawn = drawCommunity(g, CARD.community.nearestStation);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 17,
      to: 25,
      path: [18, 19, 20, 21, 22, 23, 24, 25],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 25,
      amount: 50,
    });
    expect(cashOf(res.state, 'p1')).toBe(1450);
    expect(cashOf(res.state, 'p2')).toBe(1550);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.nearestStation);
  });

  it('advanceNearest società di un altro: lancia i dadi dedicati (CardDiceRolled) e paga 10x il totale', () => {
    // Il proprietario ha UNA sola società: col dado normale sarebbe 4x, con la carta è 10x.
    let g = base();
    g = own(g, 'p2', 12);
    const drawn = drawChance(g, CARD.chance.nearestUtility);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(res.events)[0]).toBe('CardResolved');
    expect(eventTypes(res.events)).toContain('TokenMoved');
    expect(eventTypes(res.events)).toContain('CardDiceRolled');
    expect(eventTypes(res.events)).toContain('RentCharged');
    expect(eventTypes(res.events)).toContain('MoneyTransferred');
    expect(res.events.indexOf(onlyEvent(res.events, 'CardDiceRolled'))).toBeLessThan(
      res.events.indexOf(onlyEvent(res.events, 'RentCharged')),
    );
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 12,
      path: [8, 9, 10, 11, 12],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    const cardRoll = onlyEvent(res.events, 'CardDiceRolled');
    expect(cardRoll.playerId).toBe('p1');
    expect(cardRoll.dice[0]).toBeGreaterThanOrEqual(1);
    expect(cardRoll.dice[0]).toBeLessThanOrEqual(6);
    expect(cardRoll.dice[1]).toBeGreaterThanOrEqual(1);
    expect(cardRoll.dice[1]).toBeLessThanOrEqual(6);
    expect(cardRoll.total).toBe(cardRoll.dice[0] + cardRoll.dice[1]);
    const amount = cardRoll.total * 10;
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 12,
      amount,
    });
    expect(expectMoney(res.events, { from: 'p1', to: 'p2', amount })).toBeDefined();
    expect(cashOf(res.state, 'p1')).toBe(1500 - amount);
    expect(cashOf(res.state, 'p2')).toBe(1500 + amount);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pendingPurchase).toBeNull();
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.nearestUtility);
  });

  it('advanceNearest società: anche con 2 società possedute resta 10x il totale dei dadi dedicati', () => {
    let g = base();
    g = own(g, 'p2', [12, 28]);
    const res = ok(drawChance(g, CARD.chance.nearestUtility).state, 'p1', { type: 'RESOLVE_CARD' });
    const cardRoll = onlyEvent(res.events, 'CardDiceRolled');
    const amount = cardRoll.total * 10;
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({ spaceIndex: 12, amount });
    expect(cashOf(res.state, 'p1')).toBe(1500 - amount);
    expect(cashOf(res.state, 'p2')).toBe(1500 + amount);
  });

  it('advanceNearest società libera: nessun dado dedicato, apre pending_purchase', () => {
    const resolved = ok(
      drawChance(base({ auction: false }), CARD.chance.nearestUtility).state,
      'p1',
      { type: 'RESOLVE_CARD' },
    );
    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'TokenMoved', 'PropertyOffered']);
    expect(onlyEvent(resolved.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 12,
      path: [8, 9, 10, 11, 12],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    expect(resolved.state.phase).toBe('pending_purchase');
    expect(resolved.state.pendingPurchase).toEqual({ spaceIndex: 12, playerId: 'p1', price: 150 });
    expect(eventsOfType(resolved.events, 'CardDiceRolled')).toHaveLength(0);
    expect(eventsOfType(resolved.events, 'RentCharged')).toHaveLength(0);
    expect(cashOf(resolved.state, 'p1')).toBe(1500);
    expect(resolved.state.decks.chance.at(-1)).toBe(CARD.chance.nearestUtility);
  });

  it('advanceNearest società ipotecata: si muove ma non paga affitto', () => {
    let g = base();
    g = own(g, 'p2', 12, { mortgaged: true });
    const res = ok(drawChance(g, CARD.chance.nearestUtility).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({ from: 7, to: 12, salary: 0 });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(eventsOfType(res.events, 'RentCharged').every((e) => e.amount === 0)).toBe(true);
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(cashOf(res.state, 'p2')).toBe(1500);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('advanceNearest società da Imprevisti (cc-13): dalla casella 17 va alla società 28 e paga 10x', () => {
    let g = base();
    g = own(g, 'p2', 28);
    const drawn = drawCommunity(g, CARD.community.nearestUtility);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 17,
      to: 28,
      path: [18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28],
      passedGo: false,
      salary: 0,
      reason: 'card',
    });
    const cardRoll = onlyEvent(res.events, 'CardDiceRolled');
    const amount = cardRoll.total * 10;
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 28,
      amount,
    });
    expect(cashOf(res.state, 'p1')).toBe(1500 - amount);
    expect(cashOf(res.state, 'p2')).toBe(1500 + amount);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.nearestUtility);
  });
});

describe('Carte — goBack, goToJail, jailFree', () => {
  it('goBack 3 (ch-07): torna indietro lungo il percorso senza stipendio e atterra (affitto compreso)', () => {
    let g = base();
    g = own(g, 'p2', 19); // Piazza Dante arancione, affitto base 16
    g = putCardOnTop(g, CARD.chance.goBack3);
    g = placeOn(g, 'p1', 17);
    const rolled = roll(g, [1, 4]); // 17 -> 22 (Probabilità)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.goBack3);

    const res = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual([
      'CardResolved',
      'TokenMoved',
      'RentCharged',
      'MoneyTransferred',
    ]);
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 22,
      to: 19,
      path: [21, 20, 19],
      passedGo: false,
      salary: 0,
      reason: 'goBack',
    });
    expect(onlyEvent(res.events, 'RentCharged')).toMatchObject({
      payerId: 'p1',
      ownerId: 'p2',
      spaceIndex: 19,
      amount: 16,
    });
    expect(cashOf(res.state, 'p1')).toBe(1484);
    expect(cashOf(res.state, 'p2')).toBe(1516);
    expect(getPlayer(res.state, 'p1').position).toBe(19);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.goBack3);
  });

  it('goBack 3 su proprietà propria: nessun evento economico, nessuno stipendio', () => {
    let g = base();
    g = own(g, 'p1', 19);
    g = putCardOnTop(g, CARD.chance.goBack3);
    g = placeOn(g, 'p1', 17);
    const rolled = roll(g, [1, 4]); // -> 22
    const res = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'TokenMoved']);
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 22,
      to: 19,
      path: [21, 20, 19],
      passedGo: false,
      salary: 0,
      reason: 'goBack',
    });
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('goBack 3 da Imprevisti (cc-14): dalla casella 17 torna alla 14', () => {
    let g = base();
    g = own(g, 'p1', 14);
    const res = ok(drawCommunity(g, CARD.community.goBack3).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'TokenMoved')).toMatchObject({
      from: 17,
      to: 14,
      path: [16, 15, 14],
      passedGo: false,
      salary: 0,
      reason: 'goBack',
    });
    expect(cashOf(res.state, 'p1')).toBe(1500);
    expect(getPlayer(res.state, 'p1').position).toBe(14);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.goBack3);
  });

  it('goToJail (ch-08): manda in prigione senza TokenMoved, senza stipendio e chiude il turno', () => {
    const drawn = drawChance(base(), CARD.chance.goToJail);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(res.events)).toEqual(['CardResolved', 'Jailed']);
    expect(onlyEvent(res.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'card' });
    expect(eventsOfType(res.events, 'TokenMoved')).toHaveLength(0);
    const p1 = getPlayer(res.state, 'p1');
    expect(p1.position).toBe(10);
    expect(p1.inJail).toBe(true);
    expect(p1.jailTurns).toBe(0);
    expect(p1.cash).toBe(1500);
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    expect(res.state.pendingCard).toBeNull();
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.goToJail);
  });

  it('goToJail con tiro doppio: la prigione azzera il doppio e non dà il tiro extra', () => {
    let g = base();
    g = putCardOnTop(g, CARD.chance.goToJail);
    g = placeOn(g, 'p1', 5);
    const rolled = roll(g, [1, 1]); // 5 -> 7 (doppio)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.goToJail);
    expect(rolled.state.doublesCount).toBe(1);
    expect(rolled.state.phase).toBe('pending_card');

    const res = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'Jailed']);
    expect(onlyEvent(res.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'card' });
    expect(eventsOfType(res.events, 'TokenMoved')).toHaveLength(0);
    expect(getPlayer(res.state, 'p1')).toMatchObject({ position: 10, inJail: true, jailTurns: 0 });
    expect(res.state.doublesCount).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.rollAgain).toBe(false);
    err(res.state, 'p1', { type: 'ROLL_DICE' }, 'WRONG_PHASE');
  });

  it('goToJail da Imprevisti (cc-02)', () => {
    const res = ok(drawCommunity(base(), CARD.community.goToJail).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'Jailed']);
    expect(onlyEvent(res.events, 'Jailed')).toMatchObject({ playerId: 'p1', reason: 'card' });
    expect(eventsOfType(res.events, 'TokenMoved')).toHaveLength(0);
    expect(getPlayer(res.state, 'p1')).toMatchObject({ position: 10, inJail: true, jailTurns: 0 });
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community).toHaveLength(16);
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.goToJail);
  });

  it('jailFree da Imprevisti (cc-11): conservata dal giocatore, non torna nel mazzo finché non usata', () => {
    const drawn = drawCommunity(base(), CARD.community.jailFree);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(resolved.events)).toEqual(['CardResolved']);
    const p1 = getPlayer(resolved.state, 'p1');
    expect(p1.jailCards).toEqual({ chance: 0, community: 1 });
    expect(resolved.state.decks.community).toHaveLength(15);
    expect(resolved.state.decks.community).not.toContain(CARD.community.jailFree);
    expect(resolved.state.decks.chance).toHaveLength(16);
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(moneyEvents(resolved.events)).toHaveLength(0);

    // In prigione, al turno successivo, la carta viene usata e torna in fondo al mazzo community.
    let jailed = sendToJail(resolved.state, 'p1');
    jailed = patchState(jailed, (draft) => {
      draft.activePlayerId = 'p1';
      draft.phase = 'awaiting_roll';
      draft.doublesCount = 0;
    });
    const used = ok(jailed, 'p1', { type: 'USE_JAIL_CARD' });
    expect(getPlayer(used.state, 'p1').jailCards).toEqual({ chance: 0, community: 0 });
    expect(getPlayer(used.state, 'p1').inJail).toBe(false);
    expect(used.state.decks.community).toHaveLength(16);
    expect(used.state.decks.community.at(-1)).toBe(CARD.community.jailFree);
    expect(onlyEvent(used.events, 'JailRelease')).toMatchObject({ method: 'card' });
    expect(used.state.phase).toBe('awaiting_roll');
  });
});

describe('Carte — collectEach', () => {
  it('collectEach con tutti solventi: ogni altro giocatore paga, nessun debito', () => {
    const drawn = drawChance(base({}, 3), CARD.chance.collectEach10);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(res.events)).toEqual([
      'CardResolved',
      'MoneyTransferred',
      'MoneyTransferred',
    ]);
    expect(moneyEvents(res.events, { from: 'p2', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(moneyEvents(res.events, { from: 'p3', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(cashOf(res.state, 'p1')).toBe(1520);
    expect(cashOf(res.state, 'p2')).toBe(1490);
    expect(cashOf(res.state, 'p3')).toBe(1490);
    expect(eventsOfType(res.events, 'DebtStarted')).toHaveLength(0);
    expect(res.state.debt).toBeNull();
    expect(res.state.debtQueue ?? []).toEqual([]);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.collectEach10);
    expect(res.state.pendingCard).toBeNull();
  });

  it('collectEach ignora i giocatori già falliti', () => {
    let g = base({}, 4);
    g = setCash(g, 'p4', 0);
    g = patchState(g, (draft) => {
      getPlayer(draft, 'p4').bankrupt = true;
    });
    const res = ok(drawChance(g, CARD.chance.collectEach10).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(moneyEvents(res.events, { to: 'p1', amount: 10 })).toHaveLength(2);
    expect(cashOf(res.state, 'p1')).toBe(1520);
    expect(cashOf(res.state, 'p2')).toBe(1490);
    expect(cashOf(res.state, 'p3')).toBe(1490);
    expect(cashOf(res.state, 'p4')).toBe(0);
    expect(eventsOfType(res.events, 'DebtStarted')).toHaveLength(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('collectEach con più debitori: debtQueue, ogni pagamento riprende la coda e poi finalizza', () => {
    let g = base({}, 4);
    g = setCash(g, 'p2', 100);
    g = setCash(g, 'p3', 5);
    g = setCash(g, 'p4', 8);
    g = own(g, 'p3', 1); // ipoteca 30
    g = own(g, 'p4', 3); // ipoteca 30

    const drawn = drawChance(g, CARD.chance.collectEach10);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    // p2 paga subito, p3 e p4 finiscono in coda.
    expect(resolved.events[0]!.type).toBe('CardResolved');
    expect(moneyEvents(resolved.events, { from: 'p2', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(onlyEvent(resolved.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p3',
      creditorId: 'p1',
      amount: 10,
      reason: 'card',
    });
    expect(moneyEvents(resolved.events, { from: 'p3', to: 'p1' })).toHaveLength(0);
    expect(moneyEvents(resolved.events, { from: 'p4', to: 'p1' })).toHaveLength(0);

    let st = resolved.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({ debtorId: 'p3', creditorId: 'p1', amount: 10, reason: 'card' });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.debtQueue).toHaveLength(1);
    expect(st.debtQueue![0]).toMatchObject({ debtorId: 'p4', creditorId: 'p1', amount: 10 });
    expect(st.resume ?? null).toBeNull();
    expect(cashOf(st, 'p1')).toBe(1510);
    expect(cashOf(st, 'p2')).toBe(90);
    expect(cashOf(st, 'p3')).toBe(5);
    expect(cashOf(st, 'p4')).toBe(8);
    expect(st.pendingCard).toBeNull();
    expect(st.decks.chance).toHaveLength(16);
    expect(st.decks.chance.at(-1)).toBe(CARD.chance.collectEach10);

    // p3 non può pagare: ipoteca la sua unica proprietà e paga.
    errOneOf(st, 'p3', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    // Il creditore/giocatore attivo non può pagare al posto del debitore.
    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['NOT_YOUR_TURN', 'NO_DEBT']);
    st = ok(st, 'p3', { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 }).state;
    expect(cashOf(st, 'p3')).toBe(35);
    expect(st.phase).toBe('pending_debt');
    expect(st.debt?.debtorId).toBe('p3');

    const paidP3 = ok(st, 'p3', { type: 'PAY_DEBT' });
    expect(moneyEvents(paidP3.events, { from: 'p3', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(onlyEvent(paidP3.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p3',
      creditorId: 'p1',
      amount: 10,
    });
    // Il prossimo debitore in coda diventa il debito corrente.
    expect(onlyEvent(paidP3.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p4',
      creditorId: 'p1',
      amount: 10,
      reason: 'card',
    });
    st = paidP3.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({ debtorId: 'p4', creditorId: 'p1', amount: 10, reason: 'card' });
    expect(st.debtQueue ?? []).toEqual([]);
    expect(cashOf(st, 'p1')).toBe(1520);
    expect(cashOf(st, 'p3')).toBe(25);
    expect(cashOf(st, 'p4')).toBe(8);

    // p4 ipoteca e paga: la coda è vuota, si finalizza il tiro di p1.
    errOneOf(st, 'p4', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    st = ok(st, 'p4', { type: 'MORTGAGE_PROPERTY', spaceIndex: 3 }).state;
    expect(cashOf(st, 'p4')).toBe(38);
    const paidP4 = ok(st, 'p4', { type: 'PAY_DEBT' });
    expect(moneyEvents(paidP4.events, { from: 'p4', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(onlyEvent(paidP4.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p4',
      creditorId: 'p1',
      amount: 10,
    });
    expect(eventsOfType(paidP4.events, 'DebtStarted')).toHaveLength(0);
    expect(paidP4.state.phase).toBe('awaiting_end_turn');
    expect(paidP4.state.debt).toBeNull();
    expect(paidP4.state.debtQueue ?? []).toEqual([]);
    expect(paidP4.state.activePlayerId).toBe('p1');
    expect(cashOf(paidP4.state, 'p1')).toBe(1530);
    expect(cashOf(paidP4.state, 'p2')).toBe(90);
    expect(cashOf(paidP4.state, 'p3')).toBe(25);
    expect(cashOf(paidP4.state, 'p4')).toBe(28);
    // Conservazione: cash iniziale (1500+100+5+8) + 60 di ipoteche = 1673.
    expect(
      cashOf(paidP4.state, 'p1') +
        cashOf(paidP4.state, 'p2') +
        cashOf(paidP4.state, 'p3') +
        cashOf(paidP4.state, 'p4'),
    ).toBe(1673);
  });

  it('collectEach da Imprevisti (cc-08, M10 a testa)', () => {
    const res = ok(drawCommunity(base(), CARD.community.collectEach10).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(moneyEvents(res.events, { from: 'p2', to: 'p1', amount: 10 })).toHaveLength(1);
    expect(cashOf(res.state, 'p1')).toBe(1510);
    expect(cashOf(res.state, 'p2')).toBe(1490);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.collectEach10);
  });
});

describe('Carte — payEach', () => {
  it('payEach con cash sufficiente: un trasferimento per ogni creditore, nessun debito (piatto invariato)', () => {
    const drawn = drawChance(base({ freeParkingJackpot: true }, 3), CARD.chance.payEach25);
    const res = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(res.events)).toEqual([
      'CardResolved',
      'MoneyTransferred',
      'MoneyTransferred',
    ]);
    expect(moneyEvents(res.events, { from: 'p1', to: 'p2', amount: 25 })).toHaveLength(1);
    expect(moneyEvents(res.events, { from: 'p1', to: 'p3', amount: 25 })).toHaveLength(1);
    expect(cashOf(res.state, 'p1')).toBe(1450);
    expect(cashOf(res.state, 'p2')).toBe(1525);
    expect(cashOf(res.state, 'p3')).toBe(1525);
    expect(res.state.pot).toBe(0);
    expect(eventsOfType(res.events, 'DebtStarted')).toHaveLength(0);
    expect(res.state.debt).toBeNull();
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.payEach25);
  });

  it('payEach con cash insufficiente: debito verso la banca con resume payEach; fondi e pagamento distribuito', () => {
    let g = base({ freeParkingJackpot: true }, 3);
    g = setCash(g, 'p1', 30);
    g = own(g, 'p1', 5); // stazione, ipoteca 100

    const drawn = drawChance(g, CARD.chance.payEach25);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });

    expect(eventTypes(resolved.events)).toEqual(['CardResolved', 'DebtStarted']);
    expect(onlyEvent(resolved.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
      reason: 'card',
    });
    expect(moneyEvents(resolved.events)).toHaveLength(0);
    const st = resolved.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({ debtorId: 'p1', creditorId: 'bank', amount: 50, reason: 'card' });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.resume).toEqual({ type: 'payEach', recipients: ['p2', 'p3'], amount: 25 });
    expect(cashOf(st, 'p1')).toBe(30);
    expect(cashOf(st, 'p2')).toBe(1500);
    expect(cashOf(st, 'p3')).toBe(1500);
    expect(st.pot).toBe(0);
    expect(st.pendingCard).toBeNull();
    expect(st.decks.chance).toHaveLength(16);
    expect(st.decks.chance.at(-1)).toBe(CARD.chance.payEach25);

    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    const mortgaged = ok(st, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(130);
    expect(mortgaged.state.phase).toBe('pending_debt');

    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 50,
    });
    // Il motore distribuisce M25 a ciascun destinatario.
    expect(expectMoney(paid.events, { to: 'p2', amount: 25 })).toBeDefined();
    expect(expectMoney(paid.events, { to: 'p3', amount: 25 })).toBeDefined();
    const outFromP1 = eventsOfType(paid.events, 'MoneyTransferred')
      .filter((e) => e.from === 'p1')
      .reduce((sum, e) => sum + e.amount, 0);
    expect(outFromP1).toBe(50);
    expect(cashOf(paid.state, 'p1')).toBe(80);
    expect(cashOf(paid.state, 'p2')).toBe(1525);
    expect(cashOf(paid.state, 'p3')).toBe(1525);
    // Il piatto non viene alimentato né usato per payEach.
    expect(paid.state.pot).toBe(0);
    expect(eventsOfType(paid.events, 'MoneyTransferred').some((e) => e.to === 'pot' || e.from === 'pot')).toBe(
      false,
    );
    expect(paid.state.debt).toBeNull();
    expect(paid.state.resume ?? null).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(paid.state.properties[5]!.mortgaged).toBe(true);
  });

  it('payEach insufficiente e bancarotta: il debito si estingue senza distribuire nulla', () => {
    let g = base({ freeParkingJackpot: true }, 3);
    g = setCash(g, 'p1', 30);
    g = own(g, 'p1', 1);
    const resolved = ok(drawChance(g, CARD.chance.payEach25).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(resolved.state.phase).toBe('pending_debt');
    expect(resolved.state.debt?.amount).toBe(50);
    expect(resolved.state.resume).toEqual({ type: 'payEach', recipients: ['p2', 'p3'], amount: 25 });

    const bankrupt = ok(resolved.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    expect(eventTypes(bankrupt.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(onlyEvent(bankrupt.events, 'Bankrupt')).toMatchObject({
      playerId: 'p1',
      creditorId: 'bank',
    });
    expect(moneyEvents(bankrupt.events)).toHaveLength(0);
    expect(onlyEvent(bankrupt.events, 'TurnEnded')).toMatchObject({
      playerId: 'p1',
      nextPlayerId: 'p2',
    });
    expect(onlyEvent(bankrupt.events, 'TurnStarted')).toMatchObject({
      playerId: 'p2',
      turnNumber: 2,
    });
    expect(cashOf(bankrupt.state, 'p1')).toBe(0);
    expect(cashOf(bankrupt.state, 'p2')).toBe(1500);
    expect(cashOf(bankrupt.state, 'p3')).toBe(1500);
    expect(bankrupt.state.pot).toBe(0);
    expect(getPlayer(bankrupt.state, 'p1').bankrupt).toBe(true);
    expect(bankrupt.state.properties[1]).toEqual({ owner: null, houses: 0, mortgaged: false });
    expect(bankrupt.state.debt).toBeNull();
    expect(bankrupt.state.resume ?? null).toBeNull();
    expect(bankrupt.state.phase).toBe('awaiting_roll');
    expect(bankrupt.state.activePlayerId).toBe('p2');
  });

  it('payEach da Imprevisti (cc-09, M50 a testa) con 2 giocatori', () => {
    const res = ok(drawCommunity(base(), CARD.community.payEach50).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(moneyEvents(res.events, { from: 'p1', to: 'p2', amount: 50 })).toHaveLength(1);
    expect(cashOf(res.state, 'p1')).toBe(1450);
    expect(cashOf(res.state, 'p2')).toBe(1550);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.payEach50);
  });
});

describe('Carte — repairs', () => {
  /** p1: 11 case e 1 albergo (impianto valido) + stazione; p2: 9 case non contate. */
  function repairsSetup(options: Partial<RoomOptions> = {}): GameState {
    let g = base(options);
    g = own(g, 'p1', [1, 3, 6, 8, 9, 5]);
    g = setProperty(g, 1, { houses: 1 });
    g = setProperty(g, 3, { houses: 2 });
    g = setProperty(g, 6, { houses: 4 });
    g = setProperty(g, 8, { houses: 5 }); // 1 albergo
    g = setProperty(g, 9, { houses: 4 });
    g = own(g, 'p2', [11, 13, 14]);
    g = setProperty(g, 11, { houses: 3 });
    g = setProperty(g, 13, { houses: 3 });
    g = setProperty(g, 14, { houses: 3 });
    return g;
  }

  it('repairs (ch-13: M25/casa, M100/albergo): conta case e alberghi del solo giocatore', () => {
    const res = ok(drawChance(repairsSetup(), CARD.chance.repairs).state, 'p1', { type: 'RESOLVE_CARD' });
    // case: 1 + 2 + 4 + 4 = 11; alberghi: 1 (livello 5) -> 11*25 + 1*100 = 375.
    expect(eventTypes(res.events)).toEqual(['CardResolved', 'RepairsAssessed', 'MoneyTransferred']);
    expect(onlyEvent(res.events, 'RepairsAssessed')).toMatchObject({
      playerId: 'p1',
      houses: 11,
      hotels: 1,
      amount: 375,
    });
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 375,
      reason: 'repairs',
    });
    expect(cashOf(res.state, 'p1')).toBe(1125);
    expect(cashOf(res.state, 'p2')).toBe(1500);
    expect(res.state.pot).toBe(0);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.pendingCard).toBeNull();
    expect(res.state.decks.chance).toHaveLength(16);
    expect(res.state.decks.chance.at(-1)).toBe(CARD.chance.repairs);
  });

  it('repairs con freeParkingJackpot: l’importo va nel piatto', () => {
    const res = ok(
      drawChance(repairsSetup({ freeParkingJackpot: true }), CARD.chance.repairs).state,
      'p1',
      { type: 'RESOLVE_CARD' },
    );
    expect(onlyEvent(res.events, 'RepairsAssessed')).toMatchObject({ amount: 375 });
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'pot',
      amount: 375,
      reason: 'repairs',
    });
    expect(cashOf(res.state, 'p1')).toBe(1125);
    expect(res.state.pot).toBe(375);
    expect(res.state.phase).toBe('awaiting_end_turn');
  });

  it('repairs con cash insufficiente: pending_debt (reason repairs, toPot col jackpot), poi vendita/ipoteca e PAY_DEBT', () => {
    let g = base({ freeParkingJackpot: true });
    g = own(g, 'p1', 1);
    g = own(g, 'p1', 3);
    g = own(g, 'p1', 6);
    g = own(g, 'p1', 5);
    g = setProperty(g, 1, { houses: 1 });
    g = setProperty(g, 6, { houses: 5 }); // 1 albergo
    g = setCash(g, 'p1', 50);

    const drawn = drawChance(g, CARD.chance.repairs);
    const resolved = ok(drawn.state, 'p1', { type: 'RESOLVE_CARD' });
    // 1 casa * 25 + 1 albergo * 100 = 125, cash 50 -> debito 125.
    expect(eventTypes(resolved.events)).toEqual([
      'CardResolved',
      'RepairsAssessed',
      'DebtStarted',
    ]);
    expect(onlyEvent(resolved.events, 'RepairsAssessed')).toMatchObject({
      playerId: 'p1',
      houses: 1,
      hotels: 1,
      amount: 125,
    });
    expect(onlyEvent(resolved.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 125,
      reason: 'repairs',
    });
    expect(moneyEvents(resolved.events)).toHaveLength(0);

    let st = resolved.state;
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 125,
      reason: 'repairs',
      toPot: true,
    });
    expect(st.pendingCard).toBeNull();
    expect(st.decks.chance).toHaveLength(16);
    expect(st.decks.chance.at(-1)).toBe(CARD.chance.repairs);
    expect(cashOf(st, 'p1')).toBe(50);
    expect(st.pot).toBe(0);

    // Durante il debito si vendono case e si ipotecano proprietà.
    const sold = ok(st, 'p1', { type: 'SELL_HOUSE', spaceIndex: 1 });
    expect(cashOf(sold.state, 'p1')).toBe(75);
    expect(sold.state.properties[1]!.houses).toBe(0);
    expect(sold.state.phase).toBe('pending_debt');
    const mortgaged = ok(sold.state, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: 5 });
    expect(cashOf(mortgaged.state, 'p1')).toBe(175);

    const paid = ok(mortgaged.state, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'pot', amount: 125 })).toBeDefined();
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 125,
    });
    expect(cashOf(paid.state, 'p1')).toBe(50);
    expect(paid.state.pot).toBe(125);
    expect(paid.state.debt).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
  });

  it('repairs da Imprevisti (cc-10: M40/casa, M115/albergo)', () => {
    let g = base();
    g = own(g, 'p1', [1, 3, 6]);
    g = setProperty(g, 1, { houses: 1 });
    g = setProperty(g, 6, { houses: 5 }); // 1 albergo
    const res = ok(drawCommunity(g, CARD.community.repairs).state, 'p1', { type: 'RESOLVE_CARD' });
    expect(onlyEvent(res.events, 'RepairsAssessed')).toMatchObject({
      playerId: 'p1',
      houses: 1,
      hotels: 1,
      amount: 40 + 115,
    });
    expect(onlyEvent(res.events, 'MoneyTransferred')).toMatchObject({
      from: 'p1',
      to: 'bank',
      amount: 155,
      reason: 'repairs',
    });
    expect(cashOf(res.state, 'p1')).toBe(1345);
    expect(res.state.phase).toBe('awaiting_end_turn');
    expect(res.state.decks.community.at(-1)).toBe(CARD.community.repairs);
  });
});

describe('Carte — catena e finalize', () => {
  it('pescata a catena: ch-15 porta su Imprevisti (2) e pesca cc-03; entrambe tornano in fondo', () => {
    let g = base();
    g = putCardsOnTop(g, [CARD.chance.advanceToCommunity2, CARD.community.collect200]);
    g = placeOn(g, 'p1', 0);
    const rolled = roll(g, [3, 4]); // 0 -> 7 (Probabilità)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.advanceToCommunity2);
    expect(rolled.state.decks.chance).toHaveLength(15);
    expect(rolled.state.decks.community).toHaveLength(16);
    expect(rolled.state.decks.community[0]).toBe(CARD.community.collect200);

    const first = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    // 7 -> 2: giro completo del tabellone, passa dal VIA e incassa M200.
    expect(eventTypes(first.events)).toEqual([
      'CardResolved',
      'TokenMoved',
      'CardDrawn',
      'CardRevealed',
    ]);
    expect(first.events[0]).toMatchObject({
      type: 'CardResolved',
      playerId: 'p1',
      deck: 'chance',
      cardId: CARD.chance.advanceToCommunity2,
    });
    expect(onlyEvent(first.events, 'TokenMoved')).toMatchObject({
      from: 7,
      to: 2,
      path: [8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 21, 22, 23, 24, 25, 26, 27, 28, 29, 30, 31, 32, 33, 34, 35, 36, 37, 38, 39, 0, 1, 2],
      passedGo: true,
      salary: 200,
      reason: 'card',
    });
    const cardDrawn = onlyEvent(first.events, 'CardDrawn');
    expect(cardDrawn).toMatchObject({ playerId: 'p1', deck: 'community' });
    expect(JSON.stringify(cardDrawn)).not.toContain(CARD.community.collect200);
    expect(onlyEvent(first.events, 'CardRevealed')).toMatchObject({
      playerId: 'p1',
      deck: 'community',
      cardId: CARD.community.collect200,
    });
    // La prima carta è già tornata in fondo; la seconda è ora quella pendente.
    expect(first.state.decks.chance).toHaveLength(16);
    expect(first.state.decks.chance.at(-1)).toBe(CARD.chance.advanceToCommunity2);
    expect(first.state.decks.community).toHaveLength(15);
    expect(first.state.decks.community).not.toContain(CARD.community.collect200);
    expect(first.state.decks.community[0]).not.toBe(CARD.community.collect200);
    expect(first.state.pendingCard).toMatchObject({
      playerId: 'p1',
      deck: 'community',
      cardId: CARD.community.collect200,
    });
    expect(first.state.phase).toBe('pending_card');
    expect(getPlayer(first.state, 'p1').position).toBe(2);
    expect(cashOf(first.state, 'p1')).toBe(1700); // stipendio M200, nessun MoneyTransferred

    const second = ok(first.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(eventTypes(second.events)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(second.events[0]).toMatchObject({ type: 'CardResolved', cardId: CARD.community.collect200 });
    expect(onlyEvent(second.events, 'MoneyTransferred')).toMatchObject({
      from: 'bank',
      to: 'p1',
      amount: 200,
      reason: 'card',
    });
    expect(cashOf(second.state, 'p1')).toBe(1900);
    expect(second.state.decks.community).toHaveLength(16);
    expect(second.state.decks.community.at(-1)).toBe(CARD.community.collect200);
    expect(second.state.decks.chance).toHaveLength(16);
    expect(second.state.decks.chance.at(-1)).toBe(CARD.chance.advanceToCommunity2);
    expect(second.state.pendingCard).toBeNull();
    expect(second.state.phase).toBe('awaiting_end_turn');
    expect(second.state.rollAgain).toBe(false);
    expect(second.state.activePlayerId).toBe('p1');
  });

  it('dopo una carta risolta con doppio si torna in awaiting_roll con rollAgain (nessun TurnStarted)', () => {
    let g = base();
    g = putCardOnTop(g, CARD.chance.collect50);
    g = placeOn(g, 'p1', 5);
    const rolled = roll(g, [1, 1]); // 5 -> 7 (doppio)
    expect(rolled.state.pendingCard?.cardId).toBe(CARD.chance.collect50);
    expect(rolled.state.doublesCount).toBe(1);

    const resolved = ok(rolled.state, 'p1', { type: 'RESOLVE_CARD' });
    expect(cashOf(resolved.state, 'p1')).toBe(1550);
    expect(resolved.state.phase).toBe('awaiting_roll');
    expect(resolved.state.rollAgain).toBe(true);
    expect(resolved.state.activePlayerId).toBe('p1');
    expect(resolved.state.doublesCount).toBe(1);
    expect(eventsOfType(resolved.events, 'TurnStarted')).toHaveLength(0);
    expect(eventsOfType(resolved.events, 'TurnEnded')).toHaveLength(0);
  });
});
