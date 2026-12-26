import { describe, expect, it } from 'vitest';
import type { GameEvent, GameState, TradeBundle } from '@monopoly/protocol';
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

function types(events: GameEvent[]): string[] {
  return events.map((e) => e.type);
}

function bundle(partial: Partial<TradeBundle> = {}): TradeBundle {
  return { cash: 0, propertyIds: [], jailCards: 0, ...partial };
}

function readyGame(options: Parameters<typeof makeGame>[0] = {}, players = 3): TestGame {
  const game = makeGame(options, players);
  startTurnFor(game, P1);
  return game;
}

describe('proposta di scambio', () => {
  it('crea l’offerta con id t1, la aggiunge a trades ed emette TradeProposed', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P2, 0, false);
    const give = bundle({ cash: 100, propertyIds: [1] });
    const receive = bundle({ cash: 50, propertyIds: [3] });
    const res = ok(state, P1, { type: 'PROPOSE_TRADE', toPlayerId: P2, give, receive }, game.theme);
    expect(types(res.events)).toEqual(['TradeProposed']);
    expect(res.events[0]).toMatchObject({
      type: 'TradeProposed',
      tradeId: 't1',
      fromPlayerId: P1,
      toPlayerId: P2,
      give,
      receive,
    });
    expect(res.state.trades).toEqual([{ id: 't1', fromPlayerId: P1, toPlayerId: P2, give, receive }]);
    expect(res.state.nextTradeSeq).toBe(2);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(playerOf(res.state, P1).cash).toBe(1500);
    expect(res.state.properties[1].owner).toBe(P1);

    // seconda offerta: t2; bundle vuoto da un lato (regalo) consentito
    const res2 = ok(
      res.state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P1, give: bundle(), receive: bundle({ cash: 10 }) },
      game.theme,
    );
    expect(res2.events[0]).toMatchObject({ type: 'TradeProposed', tradeId: 't2', fromPlayerId: P2, toPlayerId: P1 });
    expect(res2.state.trades.map((t) => t.id)).toEqual(['t1', 't2']);
    expect(res2.state.nextTradeSeq).toBe(3);

    // i bundle nell'evento sono copie
    const ev = res2.events[0] as Extract<GameEvent, { type: 'TradeProposed' }>;
    ev.receive.cash = 999;
    expect(res2.state.trades[1].receive.cash).toBe(10);
  });

  it('valida destinatario, bundle, proprietà, edifici, carte e contanti', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setOwner(state, 3, P2, 0, false);
    const propose = (toPlayerId: string, give: TradeBundle, receive: TradeBundle) =>
      expectErr(state, P1, { type: 'PROPOSE_TRADE', toPlayerId, give, receive }, game.theme, 'INVALID_TRADE');

    propose(P1, bundle({ cash: 1 }), bundle()); // a se stesso
    propose('ghost', bundle({ cash: 1 }), bundle()); // inesistente
    propose(P2, bundle(), bundle()); // entrambi vuoti
    propose(P2, bundle({ cash: -1 }), bundle()); // cash negativo
    propose(P2, bundle({ cash: 1.5 }), bundle()); // cash non intero
    propose(P2, bundle({ jailCards: -1 }), bundle()); // carte negative
    propose(P2, bundle({ jailCards: 1 }), bundle()); // carte non disponibili
    propose(P2, bundle(), bundle({ jailCards: 1 })); // carte non disponibili al destinatario
    propose(P2, bundle({ propertyIds: [1, 1] }), bundle()); // duplicati
    propose(P2, bundle({ propertyIds: [3] }), bundle()); // non posseduta da chi dà
    propose(P2, bundle(), bundle({ propertyIds: [1] })); // non posseduta dal destinatario
    propose(P2, bundle({ propertyIds: [0] }), bundle()); // non proprietà
    propose(P2, bundle({ propertyIds: [99] }), bundle()); // inesistente
    propose(P2, bundle({ cash: 1501 }), bundle()); // contanti insufficienti
    propose(P2, bundle(), bundle({ cash: 1501 })); // contanti insufficienti al destinatario
    propose(P2, bundle({ cash: '10' as unknown as number }), bundle()); // tipo errato
    propose(P2, bundle({ propertyIds: '1' as unknown as number[] }), bundle()); // tipo errato

    // destinatario fallito
    playerOf(state, P3).bankrupt = true;
    propose(P3, bundle({ cash: 1 }), bundle());
    expect(state.trades).toEqual([]);
    expect(state.nextTradeSeq).toBe(1);
  });

  it('buildWithoutMonopoly non cambia il controllo edifici negli scambi', () => {
    const game = readyGame({ buildWithoutMonopoly: true }, 3);
    const state = game.state;
    setOwner(state, 1, P1, 1, false); // brown di P1 con una casa
    setOwner(state, 3, P2, 0, false);

    // P2 non può scambiare la via 3: il gruppo brown ha edifici (sulla via di P1).
    expectErr(
      state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P1, give: bundle({ propertyIds: [3] }), receive: bundle() },
      game.theme,
      'INVALID_TRADE',
    );
    // P1 non può scambiare la via 1 edificata.
    expectErr(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ propertyIds: [1] }), receive: bundle() },
      game.theme,
      'INVALID_TRADE',
    );

    setOwner(state, 1, P1, 0, false);
    const res = ok(
      state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P1, give: bundle({ propertyIds: [3] }), receive: bundle() },
      game.theme,
    );
    expect(res.state.trades).toHaveLength(1);
  });

  it('vieta proprietà di un gruppo con edifici (in give o receive)', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 1, false); // brown con una casa
    setOwner(state, 3, P1, 0, false);
    setOwner(state, 6, P2, 0, false);
    setOwner(state, 8, P2, 2, false); // lightblue con case
    setOwner(state, 9, P2, 0, false);
    expectErr(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ propertyIds: [3] }), receive: bundle() },
      game.theme,
      'INVALID_TRADE',
    );
    expectErr(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle(), receive: bundle({ propertyIds: [6] }) },
      game.theme,
      'INVALID_TRADE',
    );
    // una stazione non ha gruppo: ok
    setOwner(state, 5, P1, 0, false);
    const res = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ propertyIds: [5] }), receive: bundle() },
      game.theme,
    );
    expect(res.state.trades).toHaveLength(1);
  });

  it('fasi: vietata in pending_card/auction/game_over; in pending_debt solo il debitore propone', () => {
    const game = readyGame();
    const state = game.state;
    const cmd = { type: 'PROPOSE_TRADE' as const, toPlayerId: P2, give: bundle({ cash: 1 }), receive: bundle() };
    state.phase = 'pending_card';
    expectErr(state, P1, cmd, game.theme, 'WRONG_PHASE');
    state.phase = 'auction';
    expectErr(state, P1, cmd, game.theme, 'WRONG_PHASE');
    state.phase = 'game_over';
    expectErr(state, P1, cmd, game.theme, 'WRONG_PHASE');

    state.phase = 'pending_debt';
    state.debt = { debtorId: P1, creditorId: 'bank', amount: 100, reason: 'tax' };
    expectErr(state, P2, cmd, game.theme, 'NOT_YOUR_TURN');
    const res = ok(state, P1, cmd, game.theme);
    expect(res.state.trades).toHaveLength(1);
    expect(res.state.phase).toBe('pending_debt');

    // pending_purchase: consentita
    state.phase = 'pending_purchase';
    state.debt = null;
    state.pendingPurchase = { spaceIndex: 5, playerId: P1, price: 200 };
    const res2 = ok(state, P2, { ...cmd, toPlayerId: P3 }, game.theme);
    expect(res2.state.trades).toHaveLength(1);
    expect(res2.state.phase).toBe('pending_purchase');
  });
});

describe('risposta allo scambio', () => {
  function setupTrade(game: TestGame) {
    const state = game.state;
    setOwner(state, 1, P1, 0, true); // ipotecata: l'ipoteca resta invariata
    setOwner(state, 3, P2, 0, false);
    playerOf(state, P1).jailCards = { chance: 1, community: 1 };
    playerOf(state, P2).jailCards = { chance: 0, community: 2 };
    const give = bundle({ cash: 100, propertyIds: [1], jailCards: 1 });
    const receive = bundle({ cash: 50, propertyIds: [3], jailCards: 0 });
    const proposed = ok(state, P1, { type: 'PROPOSE_TRADE', toPlayerId: P2, give, receive }, game.theme);
    return proposed.state;
  }

  it('accettazione: trasferisce cash (eventi), proprietà (ipoteca invariata) e carte (chance poi community), poi TradeAccepted', () => {
    const game = readyGame();
    const state = setupTrade(game);
    const res = ok(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme);
    expect(types(res.events)).toEqual(['MoneyTransferred', 'MoneyTransferred', 'TradeAccepted']);
    expect(res.events[0]).toMatchObject({ type: 'MoneyTransferred', from: P1, to: P2, amount: 100, reason: 'trade' });
    expect(res.events[1]).toMatchObject({ type: 'MoneyTransferred', from: P2, to: P1, amount: 50, reason: 'trade' });
    expect(res.events[2]).toMatchObject({ type: 'TradeAccepted', tradeId: 't1', fromPlayerId: P1, toPlayerId: P2 });

    expect(playerOf(res.state, P1).cash).toBe(1450);
    expect(playerOf(res.state, P2).cash).toBe(1550);
    expect(res.state.properties[1]).toEqual({ owner: P2, houses: 0, mortgaged: true });
    expect(res.state.properties[3]).toEqual({ owner: P1, houses: 0, mortgaged: false });
    // P1 dà 1 carta: sceglie chance per prima
    expect(playerOf(res.state, P1).jailCards).toEqual({ chance: 0, community: 1 });
    expect(playerOf(res.state, P2).jailCards).toEqual({ chance: 1, community: 2 });
    expect(res.state.trades).toEqual([]);
    expect(res.state.phase).toBe('awaiting_roll');
    expect(res.state.activePlayerId).toBe(P1);
  });

  it('trasferimento carte uscita di prigione: dopo chance usa community', () => {
    const game = readyGame();
    const state = game.state;
    playerOf(state, P1).jailCards = { chance: 0, community: 0 };
    playerOf(state, P2).jailCards = { chance: 0, community: 2 };
    const proposed = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle(), receive: bundle({ jailCards: 1 }) },
      game.theme,
    );
    const res = ok(proposed.state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme);
    expect(types(res.events)).toEqual(['TradeAccepted']);
    expect(playerOf(res.state, P1).jailCards).toEqual({ chance: 0, community: 1 });
    expect(playerOf(res.state, P2).jailCards).toEqual({ chance: 0, community: 1 });
  });

  it('accettazione con soli beni (senza cash): nessun MoneyTransferred, solo TradeAccepted', () => {
    const game = readyGame();
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    const proposed = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ propertyIds: [1] }), receive: bundle() },
      game.theme,
    );
    const res = ok(proposed.state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme);
    expect(types(res.events)).toEqual(['TradeAccepted']);
    expect(res.state.properties[1].owner).toBe(P2);
    expect(playerOf(res.state, P1).cash).toBe(1500);
    expect(playerOf(res.state, P2).cash).toBe(1500);
  });

  it('accettazione durante pending_debt: il debitore incassa e poi può pagare', () => {
    const game = readyGame({}, 2);
    const state = game.state;
    setOwner(state, 1, P1, 0, false);
    setCash(state, P1, 0);
    setCash(state, P2, 500);
    state.phase = 'pending_debt';
    state.debt = { debtorId: P1, creditorId: 'bank', amount: 100, reason: 'tax' };
    const proposed = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ propertyIds: [1] }), receive: bundle({ cash: 100 }) },
      game.theme,
    );
    const accepted = ok(proposed.state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme);
    expect(types(accepted.events)).toEqual(['MoneyTransferred', 'TradeAccepted']);
    expect(accepted.state.phase).toBe('pending_debt');
    expect(accepted.state.debt?.amount).toBe(100);
    expect(playerOf(accepted.state, P1).cash).toBe(100);
    expect(accepted.state.properties[1].owner).toBe(P2);
    const paid = ok(accepted.state, P1, { type: 'PAY_DEBT' }, game.theme);
    expect(types(paid.events)).toEqual(['MoneyTransferred', 'DebtPaid']);
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(playerOf(paid.state, P1).cash).toBe(0);
  });

  it('rifiuto: TradeDeclined, offerta rimossa, nessun trasferimento', () => {
    const game = readyGame();
    const state = setupTrade(game);
    const res = ok(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: false }, game.theme);
    expect(types(res.events)).toEqual(['TradeDeclined']);
    expect(res.events[0]).toMatchObject({ type: 'TradeDeclined', tradeId: 't1', fromPlayerId: P1, toPlayerId: P2 });
    expect(res.state.trades).toEqual([]);
    expect(playerOf(res.state, P1).cash).toBe(1500);
    expect(res.state.properties[1].owner).toBe(P1);
    expect(res.state.phase).toBe('awaiting_roll');
  });

  it('errori: offerta inesistente, non destinatario, risposta non booleana, fasi vietate', () => {
    const game = readyGame();
    const state = setupTrade(game);
    expectErr(state, P2, { type: 'RESPOND_TRADE', tradeId: 't99', accept: true }, game.theme, 'TRADE_NOT_FOUND');
    expectErr(state, P1, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme, 'NOT_TRADE_RECIPIENT');
    expectErr(state, P3, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme, 'NOT_TRADE_RECIPIENT');
    expectErr(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: 'yes' as unknown as boolean }, game.theme, 'INVALID_COMMAND');
    expectErr(state, P2, { type: 'RESPOND_TRADE', tradeId: 1 as unknown as string, accept: true }, game.theme, 'INVALID_COMMAND');

    for (const phase of ['pending_card', 'auction', 'game_over'] as const) {
      const s: GameState = JSON.parse(JSON.stringify(state));
      s.phase = phase;
      expectErr(s, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme, 'WRONG_PHASE');
      expectErr(s, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: false }, game.theme, 'WRONG_PHASE');
    }
  });

  it('rivalida tutto all’accettazione: contanti, proprietà, edifici nel gruppo, carte', () => {
    // contanti del proponente cambiati
    const game = readyGame();
    const state = setupTrade(game);
    setCash(state, P1, 50); // non può più dare 100
    expectErr(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme, 'INVALID_TRADE');
    expect(state.trades).toHaveLength(1);
    expect(playerOf(state, P1).cash).toBe(50);
    expect(state.properties[1].owner).toBe(P1);
    // può comunque rifiutare
    const declined = ok(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: false }, game.theme);
    expect(declined.state.trades).toEqual([]);

    // proprietà del destinatario non più sua
    const game2 = readyGame();
    const s2 = setupTrade(game2);
    s2.properties[3].owner = P3;
    expectErr(s2, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game2.theme, 'INVALID_TRADE');
    expect(s2.trades).toHaveLength(1);

    // edificio costruito nel gruppo della proprietà ricevuta
    const game3 = readyGame();
    const s3 = game3.state;
    setOwner(s3, 3, P2, 0, false);
    setOwner(s3, 1, P2, 0, false);
    const prop = ok(
      s3,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ cash: 10 }), receive: bundle({ propertyIds: [3] }) },
      game3.theme,
    );
    // P2 costruisce una casa su via 1 (gruppo brown): lo scambio non è più valido
    const built = ok(prop.state, P2, { type: 'BUILD_HOUSE', spaceIndex: 1 }, game3.theme);
    expectErr(built.state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game3.theme, 'INVALID_TRADE');
    expect(built.state.trades).toHaveLength(1);

    // carte uscita di prigione del destinatario venute meno
    const game4 = readyGame();
    const s4 = game4.state;
    playerOf(s4, P2).jailCards = { chance: 0, community: 1 };
    const prop4 = ok(
      s4,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ cash: 10 }), receive: bundle({ jailCards: 1 }) },
      game4.theme,
    );
    playerOf(prop4.state, P2).jailCards = { chance: 0, community: 0 };
    expectErr(prop4.state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game4.theme, 'INVALID_TRADE');
    expect(prop4.state.trades).toHaveLength(1);
  });

  it('accettazione fallita non consuma l’offerta e non altera lo stato', () => {
    const game = readyGame();
    const state = setupTrade(game);
    setCash(state, P1, 0);
    const before = JSON.stringify(state);
    const res = expectErr(state, P2, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme, 'INVALID_TRADE');
    expect(res.message.length).toBeGreaterThan(0);
    expect(JSON.stringify(state)).toBe(before);
  });
});

describe('annullamento scambio', () => {
  it('solo il proponente può annullare; evento TradeCancelled e rimozione', () => {
    const game = readyGame();
    const state = game.state;
    const proposed = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ cash: 10 }), receive: bundle() },
      game.theme,
    );
    expectErr(proposed.state, P2, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme, 'NOT_TRADE_PROPOSER');
    expectErr(proposed.state, P3, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme, 'NOT_TRADE_PROPOSER');
    expectErr(proposed.state, P1, { type: 'CANCEL_TRADE', tradeId: 't99' }, game.theme, 'TRADE_NOT_FOUND');
    const res = ok(proposed.state, P1, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme);
    expect(types(res.events)).toEqual(['TradeCancelled']);
    expect(res.events[0]).toMatchObject({ type: 'TradeCancelled', tradeId: 't1', fromPlayerId: P1, toPlayerId: P2 });
    expect(res.state.trades).toEqual([]);
    expect(res.state.phase).toBe('awaiting_roll');
  });

  it('consentito in qualsiasi fase tranne game_over (anche pending_card e auction)', () => {
    const game = readyGame();
    const state = game.state;
    const proposed = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ cash: 10 }), receive: bundle() },
      game.theme,
    );
    for (const phase of ['pending_card', 'auction', 'pending_purchase', 'pending_debt'] as const) {
      const s: GameState = JSON.parse(JSON.stringify(proposed.state));
      s.phase = phase;
      if (phase === 'pending_debt') s.debt = { debtorId: P1, creditorId: 'bank', amount: 10, reason: 'tax' };
      const res = ok(s, P1, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme);
      expect(res.state.trades).toEqual([]);
      expect(types(res.events)).toEqual(['TradeCancelled']);
    }
    const over: GameState = JSON.parse(JSON.stringify(proposed.state));
    over.phase = 'game_over';
    expectErr(over, P1, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme, 'WRONG_PHASE');
  });
});

describe('scambi e bancarotta', () => {
  it('le offerte che coinvolgono il fallito vengono rimosse', () => {
    const game = readyGame({}, 3);
    const state = game.state;
    setCash(state, P1, 10);
    const t1 = ok(
      state,
      P1,
      { type: 'PROPOSE_TRADE', toPlayerId: P2, give: bundle({ cash: 1 }), receive: bundle() },
      game.theme,
    );
    const t2 = ok(
      t1.state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P1, give: bundle({ cash: 1 }), receive: bundle() },
      game.theme,
    );
    const t3 = ok(
      t2.state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P3, give: bundle({ cash: 1 }), receive: bundle() },
      game.theme,
    );
    expect(t3.state.trades.map((t) => t.id)).toEqual(['t1', 't2', 't3']);
    // P1 entra in debito e dichiara bancarotta
    const s = t3.state;
    s.phase = 'pending_debt';
    s.debt = { debtorId: P1, creditorId: 'bank', amount: 100, reason: 'tax' };
    const bankrupt = ok(s, P1, { type: 'DECLARE_BANKRUPTCY' }, game.theme);
    expect(types(bankrupt.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(bankrupt.state.trades.map((t) => t.id)).toEqual(['t3']);
  });
});

describe('scambio durante acquisto in corso', () => {
  it('pending_purchase: un altro giocatore può proporre e ricevere risposta', () => {
    const game = readyGame({}, 3);
    const state = game.state;
    setPosition(state, P1, 0);
    forceDice(state, 2, 3);
    const roll = ok(state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(roll.state.phase).toBe('pending_purchase');
    const proposed = ok(
      roll.state,
      P2,
      { type: 'PROPOSE_TRADE', toPlayerId: P3, give: bundle({ cash: 20 }), receive: bundle() },
      game.theme,
    );
    expect(proposed.state.phase).toBe('pending_purchase');
    const accepted = ok(proposed.state, P3, { type: 'RESPOND_TRADE', tradeId: 't1', accept: true }, game.theme);
    expect(accepted.state.phase).toBe('pending_purchase');
    expect(playerOf(accepted.state, P2).cash).toBe(1480);
    expect(playerOf(accepted.state, P3).cash).toBe(1520);
    // il giocatore attivo può ancora comprare
    const bought = ok(accepted.state, P1, { type: 'BUY_PROPERTY' }, game.theme);
    expect(bought.state.properties[5].owner).toBe(P1);
  });
});
