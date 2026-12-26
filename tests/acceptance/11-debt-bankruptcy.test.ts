import { describe, expect, it } from 'vitest';
import { netWorth } from '@monopoly/game-engine';
import type { GameState, RoomOptions } from '@monopoly/protocol';
import {
  CARD,
  THEME,
  cashOf,
  err,
  errOneOf,
  eventTypes,
  eventsOfType,
  expectMoney,
  getPlayer,
  moneyEvents,
  ok,
  onlyEvent,
  own,
  patchState,
  placeOn,
  removeCardFromDeck,
  roll,
  setBuildings,
  setCash,
  setPlayer,
  setProperty,
  startGame,
} from './helpers';

function setup(players = 2, options: Partial<RoomOptions> = {}): GameState {
  const { state } = startGame({ players, seed: 'debiti', options });
  return patchState(state, (draft) => {
    draft.activePlayerId = 'p1';
  });
}

describe('Debiti', () => {
  it('DebtStarted quando l’affitto supera il cash: raccolta fondi con case e ipoteche, poi PAY_DEBT al creditore', () => {
    let g = setup(2);
    // p2 possiede il gruppo marrone con albergo su 3 (affitto 450) e 4 case su 1.
    g = own(g, 'p2', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 });
    // p1 possiede il gruppo azzurro con 1 casa per via, stazione 5 e società 12.
    g = own(g, 'p1', [6, 8, 9, 5, 12]);
    g = setProperty(g, 6, { houses: 1 });
    g = setProperty(g, 8, { houses: 1 });
    g = setProperty(g, 9, { houses: 1 });
    g = setCash(g, 'p1', 100);
    g = setBuildings(g, { houses: 27, hotels: 11 });
    g = placeOn(g, 'p1', 0);

    const rolled = roll(g, [1, 2]); // 0 -> 3 (albergo di p2): affitto 450 > cash 100
    const st = rolled.state;
    expect(eventTypes(rolled.events)).toEqual([
      'DiceRolled',
      'TokenMoved',
      'RentCharged',
      'DebtStarted',
    ]);
    expect(onlyEvent(rolled.events, 'DebtStarted')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'p2',
      amount: 450,
      reason: 'rent',
    });
    expect(st.phase).toBe('pending_debt');
    expect(st.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'p2',
      amount: 450,
      reason: 'rent',
    });
    expect(st.debt?.toPot ?? false).toBe(false);
    expect(st.resume ?? null).toBeNull();
    expect(cashOf(st, 'p1')).toBe(100);
    expect(cashOf(st, 'p2')).toBe(1500);
    expect(moneyEvents(rolled.events)).toHaveLength(0);

    // Non può pagare; il creditore non può pagare al suo posto.
    errOneOf(st, 'p1', { type: 'PAY_DEBT' }, ['INSUFFICIENT_FUNDS', 'CANNOT_PAY']);
    errOneOf(st, 'p2', { type: 'PAY_DEBT' }, ['NOT_YOUR_TURN', 'NO_DEBT']);

    // Raccolta fondi: vende le 3 case (+25 ciascuna) e ipoteca azzurri (50+50+60), stazione (100), società (75).
    const sold: number[] = [];
    let cur = st;
    for (const idx of [6, 8, 9]) {
      const res = ok(cur, 'p1', { type: 'SELL_HOUSE', spaceIndex: idx });
      sold.push(cashOf(res.state, 'p1'));
      expect(res.state.phase).toBe('pending_debt');
      expect(res.state.debt?.amount).toBe(450);
      cur = res.state;
    }
    expect(sold).toEqual([125, 150, 175]);
    expect(cur.properties[6]!.houses).toBe(0);
    expect(cur.properties[8]!.houses).toBe(0);
    expect(cur.properties[9]!.houses).toBe(0);
    expect(cur.buildings).toEqual({ houses: 30, hotels: 11 });

    const mortgaged: number[] = [];
    for (const [idx, expected] of [
      [6, 225],
      [8, 275],
      [9, 335],
      [5, 435],
      [12, 510],
    ] as const) {
      const res = ok(cur, 'p1', { type: 'MORTGAGE_PROPERTY', spaceIndex: idx });
      expect(cashOf(res.state, 'p1')).toBe(expected);
      expect(res.state.phase).toBe('pending_debt');
      expect(res.state.debt?.amount).toBe(450);
      mortgaged.push(cashOf(res.state, 'p1'));
      cur = res.state;
    }
    expect(mortgaged).toEqual([225, 275, 335, 435, 510]);

    // Ora può pagare: il denaro va al creditore p2.
    const paid = ok(cur, 'p1', { type: 'PAY_DEBT' });
    expect(expectMoney(paid.events, { from: 'p1', to: 'p2', amount: 450 })).toBeDefined();
    expect(onlyEvent(paid.events, 'DebtPaid')).toMatchObject({
      debtorId: 'p1',
      creditorId: 'p2',
      amount: 450,
    });
    expect(cashOf(paid.state, 'p1')).toBe(60);
    expect(cashOf(paid.state, 'p2')).toBe(1950);
    expect(paid.state.debt).toBeNull();
    expect(paid.state.resume ?? null).toBeNull();
    expect(paid.state.phase).toBe('awaiting_end_turn');
    expect(paid.state.activePlayerId).toBe('p1');
    expect(eventsOfType(paid.events, 'TurnStarted')).toHaveLength(0);
    // Conservazione: cash iniziale (100+1500) + incassi da banca (3*25 + 50+50+60+100+75 = 410).
    expect(cashOf(paid.state, 'p1') + cashOf(paid.state, 'p2')).toBe(1600 + 410);
  });

  it('PAY_DEBT e DECLARE_BANKRUPTCY senza debito sono rifiutati', () => {
    const g = setup(2);
    errOneOf(g, 'p1', { type: 'PAY_DEBT' }, ['NO_DEBT', 'WRONG_PHASE']);
    errOneOf(g, 'p1', { type: 'DECLARE_BANKRUPTCY' }, ['NO_DEBT', 'WRONG_PHASE']);
    errOneOf(g, 'p2', { type: 'DECLARE_BANKRUPTCY' }, ['NO_DEBT', 'WRONG_PHASE']);
  });
});

describe('Bancarotta', () => {
  it('bancarotta verso un giocatore (3 giocatori): edifici a metà, cash/proprietà/carte al creditore, ipoteche invariate, turno al prossimo', () => {
    let g = setup(3);
    // p2 creditore: gruppo marrone con 4 case su 1 e albergo su 3.
    g = own(g, 'p2', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 });
    // p1 debitore.
    g = own(g, 'p1', [6, 8, 5]);
    g = own(g, 'p1', 15, { mortgaged: true });
    g = own(g, 'p1', 11, { mortgaged: true });
    g = setProperty(g, 6, { houses: 1 }); // houseCost 50 -> metà prezzo 25
    g = setPlayer(g, 'p1', { cash: 20, jailCards: { chance: 1, community: 1 } });
    g = removeCardFromDeck(g, CARD.chance.jailFree);
    g = removeCardFromDeck(g, CARD.community.jailFree);
    g = setBuildings(g, { houses: 27, hotels: 11 });
    g = placeOn(g, 'p1', 0);

    const rolled = roll(g, [1, 2]); // 0 -> 3: affitto 450 > cash 20
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'p2',
      amount: 450,
      reason: 'rent',
    });

    // Il creditore non può dichiarare bancarotta al posto del debitore.
    errOneOf(rolled.state, 'p2', { type: 'DECLARE_BANKRUPTCY' }, [
      'NOT_YOUR_TURN',
      'WRONG_PHASE',
      'NO_DEBT',
    ]);

    const res = ok(rolled.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    const st = res.state;
    expect(eventTypes(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(onlyEvent(res.events, 'Bankrupt')).toMatchObject({
      playerId: 'p1',
      creditorId: 'p2',
    });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(onlyEvent(res.events, 'TurnEnded')).toMatchObject({
      playerId: 'p1',
      nextPlayerId: 'p2',
    });
    expect(onlyEvent(res.events, 'TurnStarted')).toMatchObject({
      playerId: 'p2',
      turnNumber: 2,
      rollAgain: false,
      inJail: false,
    });

    // Cash: p2 riceve 20 residui + 25 dalla vendita della casa; nessun interesse 10% sulle ipoteche.
    expect(cashOf(st, 'p1')).toBe(0);
    expect(cashOf(st, 'p2')).toBe(1545);
    expect(cashOf(st, 'p3')).toBe(1500);
    expect(getPlayer(st, 'p1')).toMatchObject({ bankrupt: true, cash: 0, inJail: false });

    // Proprietà: tutte a p2, case 0, ipoteca invariata (15 e 11 restano ipotecate).
    expect(st.properties[6]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(st.properties[8]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(st.properties[5]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(st.properties[15]).toEqual({ owner: 'p2', houses: 0, mortgaged: true });
    expect(st.properties[11]).toEqual({ owner: 'p2', houses: 0, mortgaged: true });
    // p2 conserva i propri beni.
    expect(st.properties[1]).toEqual({ owner: 'p2', houses: 4, mortgaged: false });
    expect(st.properties[3]).toEqual({ owner: 'p2', houses: 5, mortgaged: false });

    // Carte uscita di prigione: passano a p2 (una chance e una community), i mazzi restano a 15.
    expect(getPlayer(st, 'p1').jailCards).toEqual({ chance: 0, community: 0 });
    expect(getPlayer(st, 'p2').jailCards).toEqual({ chance: 1, community: 1 });
    expect(st.decks.chance).toHaveLength(15);
    expect(st.decks.community).toHaveLength(15);
    expect(st.decks.chance).not.toContain(CARD.chance.jailFree);
    expect(st.decks.community).not.toContain(CARD.community.jailFree);

    // Scorte: la casa del fallito torna alla banca (27 -> 28), gli edifici di p2 restano.
    expect(st.buildings).toEqual({ houses: 28, hotels: 11 });

    // Stato di turno: debito/coda/resume azzerati, si riparte in awaiting_roll con p2.
    expect(st.debt).toBeNull();
    expect(st.debtQueue ?? []).toEqual([]);
    expect(st.resume ?? null).toBeNull();
    expect(st.phase).toBe('awaiting_roll');
    expect(st.activePlayerId).toBe('p2');
    expect(st.turnNumber).toBe(2);
    expect(st.doublesCount).toBe(0);
    expect(st.rollAgain).toBe(false);
    expect(st.winnerId).toBeNull();
    // Il nuovo turno è effettivamente giocabile.
    const next = roll(st, [1, 2]);
    expect(next.state.activePlayerId).toBe('p2');
  });

  it('bancarotta verso la banca (tassa) con freeParkingJackpot: proprietà libere e non ipotecate, carte in fondo ai mazzi, piatto non alimentato', () => {
    let g = setup(3, { freeParkingJackpot: true });
    g = own(g, 'p1', [6, 5, 11]);
    g = own(g, 'p1', 15, { mortgaged: true });
    g = setProperty(g, 6, { houses: 1 });
    g = setPlayer(g, 'p1', { cash: 10, jailCards: { chance: 1, community: 1 } });
    g = removeCardFromDeck(g, CARD.chance.jailFree);
    g = removeCardFromDeck(g, CARD.community.jailFree);
    g = setBuildings(g, { houses: 31, hotels: 12 });
    g = placeOn(g, 'p1', 0);

    const rolled = roll(g, [1, 3]); // 0 -> 4: tassa 200 > cash 10
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
      reason: 'tax',
      toPot: true,
    });
    expect(rolled.state.pot).toBe(0);

    const res = ok(rolled.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    const st = res.state;
    expect(eventTypes(res.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(onlyEvent(res.events, 'Bankrupt')).toMatchObject({ playerId: 'p1', creditorId: 'bank' });
    expect(moneyEvents(res.events)).toHaveLength(0);
    expect(onlyEvent(res.events, 'TurnEnded')).toMatchObject({ playerId: 'p1', nextPlayerId: 'p2' });
    expect(onlyEvent(res.events, 'TurnStarted')).toMatchObject({ playerId: 'p2', turnNumber: 2 });

    // Proprietà: tornano libere, non ipotecate, senza case.
    for (const idx of [6, 5, 11, 15]) {
      expect(st.properties[idx], `proprietà ${idx}`).toEqual({
        owner: null,
        houses: 0,
        mortgaged: false,
      });
    }
    // Carte uscita di prigione: tornano in fondo ai rispettivi mazzi.
    expect(getPlayer(st, 'p1').jailCards).toEqual({ chance: 0, community: 0 });
    expect(st.decks.chance).toHaveLength(16);
    expect(st.decks.chance.at(-1)).toBe(CARD.chance.jailFree);
    expect(st.decks.community).toHaveLength(16);
    expect(st.decks.community.at(-1)).toBe(CARD.community.jailFree);

    // Piatto non coinvolto dalla bancarotta (neanche con jackpot) e casa restituita alla banca.
    expect(st.pot).toBe(0);
    expect(st.buildings).toEqual({ houses: 32, hotels: 12 });
    expect(cashOf(st, 'p1')).toBe(0);
    expect(cashOf(st, 'p2')).toBe(1500);
    expect(cashOf(st, 'p3')).toBe(1500);
    expect(getPlayer(st, 'p1').bankrupt).toBe(true);
    expect(st.debt).toBeNull();
    expect(st.resume ?? null).toBeNull();
    expect(st.phase).toBe('awaiting_roll');
    expect(st.activePlayerId).toBe('p2');
    expect(st.turnNumber).toBe(2);
    expect(st.winnerId).toBeNull();
  });

  it('fine partita con 2 giocatori: Bankrupt + GameEnded, standings per netWorth, fase game_over e comandi rifiutati', () => {
    let g = setup(2);
    g = own(g, 'p2', [1, 3]);
    g = setProperty(g, 1, { houses: 4 });
    g = setProperty(g, 3, { houses: 5 });
    g = own(g, 'p1', [6, 5]);
    g = setProperty(g, 6, { houses: 1 });
    g = setCash(g, 'p1', 10);
    g = setBuildings(g, { houses: 27, hotels: 11 });
    g = placeOn(g, 'p1', 0);

    const rolled = roll(g, [1, 2]); // 0 -> 3: affitto 450 > cash 10
    expect(rolled.state.phase).toBe('pending_debt');
    expect(rolled.state.debt).toMatchObject({ debtorId: 'p1', creditorId: 'p2', amount: 450 });

    const res = ok(rolled.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    const st = res.state;
    expect(eventTypes(res.events)).toEqual(['Bankrupt', 'GameEnded']);
    expect(onlyEvent(res.events, 'Bankrupt')).toMatchObject({ playerId: 'p1', creditorId: 'p2' });
    const ended = onlyEvent(res.events, 'GameEnded');
    expect(ended.winnerId).toBe('p2');
    expect(eventsOfType(res.events, 'TurnEnded')).toHaveLength(0);
    expect(eventsOfType(res.events, 'TurnStarted')).toHaveLength(0);

    expect(st.phase).toBe('game_over');
    expect(st.winnerId).toBe('p2');
    expect(getPlayer(st, 'p1')).toMatchObject({ bankrupt: true, cash: 0, inJail: false });
    expect(cashOf(st, 'p2')).toBe(1535);
    // Proprietà del fallito al vincitore, casa venduta alla banca a metà prezzo.
    expect(st.properties[6]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(st.properties[5]).toEqual({ owner: 'p2', houses: 0, mortgaged: false });
    expect(st.properties[1]).toEqual({ owner: 'p2', houses: 4, mortgaged: false });
    expect(st.properties[3]).toEqual({ owner: 'p2', houses: 5, mortgaged: false });
    expect(st.buildings).toEqual({ houses: 28, hotels: 11 });
    expect(st.debt).toBeNull();
    expect(st.resume ?? null).toBeNull();

    // Classifica: vincitore primo, fallito in fondo, netWorth coerente con la funzione netWorth.
    // Proprietà di p2: 1 (60), 3 (60), 6 (100), 5 (200); edifici: 4 case su 1 (200) + albergo su 3 (250).
    expect(cashOf(st, 'p2')).toBe(1535);
    expect(netWorth(st, 'p2', THEME)).toBe(1535 + 60 + 60 + 100 + 200 + 4 * 50 + 5 * 50);
    expect(netWorth(st, 'p2', THEME)).toBe(2405);
    expect(netWorth(st, 'p1', THEME)).toBe(0);
    expect(ended.standings).toHaveLength(2);
    expect(ended.standings[0]).toEqual({ playerId: 'p2', cash: 1535, netWorth: 2405 });
    expect(ended.standings[1]).toEqual({ playerId: 'p1', cash: 0, netWorth: 0 });
    for (const standing of ended.standings) {
      expect(standing.netWorth).toBe(netWorth(st, standing.playerId, THEME));
    }
    for (let i = 1; i < ended.standings.length; i++) {
      expect(ended.standings[i - 1]!.netWorth).toBeGreaterThanOrEqual(ended.standings[i]!.netWorth);
    }

    // Dopo game_over nessun comando è più accettato.
    const rejected: Array<Parameters<typeof errOneOf>[2]> = [
      { type: 'ROLL_DICE' },
      { type: 'END_TURN' },
      { type: 'PAY_DEBT' },
      { type: 'DECLARE_BANKRUPTCY' },
      { type: 'BUILD_HOUSE', spaceIndex: 1 },
      { type: 'SELL_HOUSE', spaceIndex: 1 },
      { type: 'MORTGAGE_PROPERTY', spaceIndex: 1 },
      { type: 'UNMORTGAGE_PROPERTY', spaceIndex: 1 },
      { type: 'PROPOSE_TRADE', toPlayerId: 'p2', give: { cash: 1, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [], jailCards: 0 } },
      { type: 'PLACE_BID', amount: 10 },
      { type: 'PASS_BID' },
      { type: 'BUY_PROPERTY' },
      { type: 'DECLINE_PROPERTY' },
      { type: 'RESOLVE_CARD' },
      { type: 'PAY_JAIL_FINE' },
      { type: 'USE_JAIL_CARD' },
      { type: 'CANCEL_TRADE', tradeId: 't1' },
    ];
    for (const actor of ['p1', 'p2']) {
      for (const command of rejected) {
        errOneOf(st, actor, command, ['WRONG_PHASE', 'NOT_YOUR_TURN']);
      }
    }
  });

  it('con 3 giocatori la prima bancarotta continua la partita; la seconda assegna la vittoria con standings di 3', () => {
    let g = setup(3);
    g = setCash(g, 'p1', 10);
    g = placeOn(g, 'p1', 0);
    const roll1 = roll(g, [1, 3]); // 0 -> 4: tassa 200 > 10 -> debito verso banca
    expect(roll1.state.debt).toMatchObject({
      debtorId: 'p1',
      creditorId: 'bank',
      amount: 200,
      reason: 'tax',
    });
    const b1 = ok(roll1.state, 'p1', { type: 'DECLARE_BANKRUPTCY' });
    expect(eventTypes(b1.events)).toEqual(['Bankrupt', 'TurnEnded', 'TurnStarted']);
    expect(b1.state.phase).toBe('awaiting_roll');
    expect(b1.state.activePlayerId).toBe('p2');
    expect(b1.state.winnerId).toBeNull();
    expect(getPlayer(b1.state, 'p1').bankrupt).toBe(true);
    // Un fallito non può più agire.
    errOneOf(b1.state, 'p1', { type: 'DECLARE_BANKRUPTCY' }, ['WRONG_PHASE', 'NOT_YOUR_TURN', 'NO_DEBT']);
    errOneOf(b1.state, 'p1', { type: 'ROLL_DICE' }, ['NOT_YOUR_TURN', 'WRONG_PHASE']);

    // p2 (ora attivo) ha cash 10 e possiede la stazione 5; p3 possiede il gruppo marrone con albergo su 3.
    let mid = b1.state;
    mid = own(mid, 'p3', [1, 3]);
    mid = setProperty(mid, 1, { houses: 4 });
    mid = setProperty(mid, 3, { houses: 5 });
    mid = setCash(mid, 'p2', 10);
    mid = own(mid, 'p2', 5);
    mid = setBuildings(mid, { houses: 28, hotels: 11 });
    expect(getPlayer(mid, 'p2').position).toBe(0);

    const roll2 = roll(mid, [1, 2]); // 0 -> 3: affitto 450 > cash 10 -> debito verso p3
    expect(roll2.state.phase).toBe('pending_debt');
    expect(roll2.state.debt).toMatchObject({
      debtorId: 'p2',
      creditorId: 'p3',
      amount: 450,
      reason: 'rent',
    });

    const b2 = ok(roll2.state, 'p2', { type: 'DECLARE_BANKRUPTCY' });
    const st = b2.state;
    expect(eventTypes(b2.events)).toEqual(['Bankrupt', 'GameEnded']);
    expect(onlyEvent(b2.events, 'Bankrupt')).toMatchObject({ playerId: 'p2', creditorId: 'p3' });
    const ended = onlyEvent(b2.events, 'GameEnded');
    expect(ended.winnerId).toBe('p3');
    expect(ended.standings).toHaveLength(3);
    expect(ended.standings[0]!.playerId).toBe('p3');
    expect(new Set([ended.standings[1]!.playerId, ended.standings[2]!.playerId])).toEqual(
      new Set(['p1', 'p2']),
    );
    expect(ended.standings[1]!.netWorth).toBe(0);
    expect(ended.standings[2]!.netWorth).toBe(0);
    for (const standing of ended.standings) {
      expect(standing.netWorth).toBe(netWorth(st, standing.playerId, THEME));
    }

    expect(st.phase).toBe('game_over');
    expect(st.winnerId).toBe('p3');
    expect(getPlayer(st, 'p1').bankrupt).toBe(true);
    expect(getPlayer(st, 'p2')).toMatchObject({ bankrupt: true, cash: 0, inJail: false });
    // p3 riceve i 10 residui di p2 e la stazione 5; nessun edificio di p2 da vendere.
    expect(cashOf(st, 'p3')).toBe(1510);
    expect(st.properties[5]).toEqual({ owner: 'p3', houses: 0, mortgaged: false });
    expect(st.properties[1]).toEqual({ owner: 'p3', houses: 4, mortgaged: false });
    expect(st.properties[3]).toEqual({ owner: 'p3', houses: 5, mortgaged: false });
    expect(ended.standings[0]!.cash).toBe(1510);
    expect(st.debt).toBeNull();
    expect(st.phase).toBe('game_over');
  });
});
