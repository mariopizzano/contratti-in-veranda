import { describe, expect, it } from 'vitest';
import { COLOR_GROUP_IDS } from '@monopoly/protocol';
import type { GameEvent, GameState, RoomOptions, Theme } from '@monopoly/protocol';
import {
  applyCommand,
  createGame,
  filterEventsForViewer,
  netWorth,
  validateTheme,
  viewFor,
} from '../src/index';
import { hashSeed, nextRandom, shuffleWithRng } from '../src/rng';
import {
  P1,
  P2,
  P3,
  expectErr,
  forceDice,
  makeGame,
  makeOptions,
  makePlayers,
  makeTheme,
  ok,
  playerOf,
  setCash,
  setOwner,
  setPosition,
} from './fixture';

function deepFreeze<T>(value: T): T {
  if (value && typeof value === 'object') {
    for (const v of Object.values(value as Record<string, unknown>)) deepFreeze(v);
    Object.freeze(value);
  }
  return value;
}

describe('validateTheme', () => {
  it('accetta il tema sintetico valido', () => {
    expect(validateTheme(makeTheme())).toEqual([]);
  });

  it('segnala spaces mancanti o non allineati', () => {
    const theme = makeTheme();
    theme.spaces.pop();
    expect(validateTheme(theme).some((e) => e.includes('40'))).toBe(true);

    const theme2 = makeTheme();
    theme2.spaces[1].index = 2;
    expect(validateTheme(theme2).some((e) => e.includes('index'))).toBe(true);
  });

  it('segnala tipi casella errati nella disposizione classica', () => {
    const theme = makeTheme();
    (theme.spaces[5] as { type: string }).type = 'street';
    const errors = validateTheme(theme);
    expect(errors.some((e) => e.includes('spaces[5]'))).toBe(true);
  });

  it('segnala deed mancanti e campi deed invalidi', () => {
    const theme = makeTheme();
    delete (theme.spaces[1] as Partial<Theme['spaces'][number]>).deed;
    const errors = validateTheme(theme);
    expect(errors.some((e) => e.includes('spaces[1]') && e.includes('deed'))).toBe(true);

    const theme2 = makeTheme();
    const space = theme2.spaces[3];
    if (space.deed?.kind === 'street') space.deed.rent = [1, 2, 3] as unknown as typeof space.deed.rent;
    expect(validateTheme(theme2).some((e) => e.includes('rent'))).toBe(true);

    // importi frazionari o negativi rifiutati in deed, tasse, moltiplicatori, banconote e carte
    const fractionalCases: ((t: Theme) => void)[] = [
      (t) => {
        const d = t.spaces[1].deed;
        if (d) d.price = 60.5;
      },
      (t) => {
        const d = t.spaces[5].deed;
        if (d) d.mortgage = 100.25;
      },
      (t) => {
        const d = t.spaces[1].deed;
        if (d && d.kind === 'street') d.houseCost = 50.5;
      },
      (t) => {
        const d = t.spaces[1].deed;
        if (d && d.kind === 'street') d.rent[0] = 2.5;
      },
      (t) => {
        const d = t.spaces[12].deed;
        if (d && d.kind === 'utility') d.multipliers[0] = 4.5;
      },
      (t) => {
        t.spaces[4].taxAmount = 200.5;
      },
      (t) => {
        t.spaces[4].taxAmount = -200;
      },
      (t) => {
        t.banknotes[0].value = 1.5;
      },
      (t) => {
        t.cards.chance[0].effect = { type: 'collect', amount: 50.5 };
      },
      (t) => {
        t.cards.chance[3].effect = { type: 'advanceNearest', kind: 'station', rentMultiplier: 2.5 };
      },
    ];
    for (const mutate of fractionalCases) {
      const t = makeTheme();
      mutate(t);
      expect(validateTheme(t).length).toBeGreaterThan(0);
    }
  });

  it('segnala gruppi incoerenti (dimensioni e assegnazione)', () => {
    const theme = makeTheme();
    theme.spaces[3].group = 'lightblue';
    const errors = validateTheme(theme);
    expect(errors.some((e) => e.includes('brown'))).toBe(true);

    const theme2 = makeTheme();
    theme2.groups = { ...theme2.groups, brown: undefined as unknown as Theme['groups']['brown'] };
    expect(validateTheme(theme2).some((e) => e.includes('groups.brown'))).toBe(true);
  });

  it('segnala carte mancanti, id duplicati, deck errati ed effect invalidi', () => {
    const theme = makeTheme();
    theme.cards.chance.pop();
    expect(validateTheme(theme).some((e) => e.includes('cards.chance') && e.includes('16'))).toBe(true);

    const theme2 = makeTheme();
    theme2.cards.community[0].id = 'ch-01';
    expect(validateTheme(theme2).some((e) => e.includes('duplicato'))).toBe(true);

    const theme3 = makeTheme();
    theme3.cards.chance[0].deck = 'community';
    expect(validateTheme(theme3).some((e) => e.includes('deck'))).toBe(true);

    const theme4 = makeTheme();
    theme4.cards.chance[0].effect = { type: 'advance', to: 99 } as never;
    expect(validateTheme(theme4).some((e) => e.includes('advance'))).toBe(true);

    const theme5 = makeTheme();
    theme5.cards.chance[1].effect = { type: 'sconosciuto' } as never;
    expect(validateTheme(theme5).some((e) => e.includes('sconosciuto'))).toBe(true);

    const theme6 = makeTheme();
    theme6.cards.chance[2].text = '   ';
    expect(validateTheme(theme6).some((e) => e.includes('testo'))).toBe(true);
  });

  it('segnala token e banconote non validi', () => {
    const theme = makeTheme();
    theme.tokens.pop();
    expect(validateTheme(theme).some((e) => e.includes('tokens'))).toBe(true);

    const theme2 = makeTheme();
    theme2.tokens[1].id = theme2.tokens[0].id;
    expect(validateTheme(theme2).some((e) => e.includes('duplicata') || e.includes('mancanti'))).toBe(true);

    const theme3 = makeTheme();
    theme3.banknotes = theme3.banknotes.filter((b) => b.value !== 500);
    expect(validateTheme(theme3).some((e) => e.includes('500'))).toBe(true);

    const theme4 = makeTheme();
    theme4.banknotes.push({ value: 10, color: '#000', accent: '#fff' });
    expect(validateTheme(theme4).some((e) => e.includes('duplicato'))).toBe(true);
  });

  it('segnala labels/art mancanti, valuta diversa da €, disclaimer non conforme e non lancia su input malformati', () => {
    const theme = makeTheme();
    delete (theme.labels as Partial<Theme['labels']>).currency;
    expect(validateTheme(theme).some((e) => e.includes('labels.currency'))).toBe(true);

    const themeCurrency = makeTheme();
    themeCurrency.labels.currency = '$';
    expect(validateTheme(themeCurrency).some((e) => e.includes('labels.currency'))).toBe(true);
    expect(validateTheme(themeCurrency).some((e) => e.includes('€'))).toBe(true);

    const themeLegacyCurrency = makeTheme();
    themeLegacyCurrency.labels.currency = 'M';
    expect(validateTheme(themeLegacyCurrency).some((e) => e.includes('labels.currency'))).toBe(true);

    const theme2 = makeTheme();
    theme2.art.disclaimer = '';
    expect(validateTheme(theme2).some((e) => e.includes('disclaimer'))).toBe(true);

    // classic: serve il testo esatto (anche con testo aggiuntivo)
    const themeClassic = makeTheme();
    themeClassic.art.disclaimer = 'Disclaimer generico.';
    expect(validateTheme(themeClassic).some((e) => e.includes('disclaimer'))).toBe(true);
    themeClassic.art.disclaimer =
      'Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro. MONOPOLY è un marchio registrato di Hasbro. Testo aggiuntivo.';
    expect(validateTheme(themeClassic)).toEqual([]);

    // cc: basta un disclaimer non vuoto
    const cc = makeTheme();
    cc.id = 'cc';
    cc.art.disclaimer = 'Disclaimer generico per CC.';
    expect(validateTheme(cc)).toEqual([]);
    cc.art.disclaimer = '';
    expect(validateTheme(cc).some((e) => e.includes('disclaimer'))).toBe(true);

    expect(validateTheme(null as unknown as Theme).length).toBeGreaterThan(0);
    expect(validateTheme({} as Theme).length).toBeGreaterThan(0);
  });
});

describe('createGame', () => {
  it('inizializza stato ed eventi iniziali secondo il contratto', () => {
    const theme = makeTheme();
    const options = makeOptions({ startingCash: 1200, auction: false });
    const players = makePlayers(4);
    const { state, events } = createGame({
      gameId: 'g1',
      theme,
      options,
      players,
      seed: 'abc',
    });

    expect(state.gameId).toBe('g1');
    expect(state.themeId).toBe('classic');
    expect(state.options).toEqual(options);
    expect(state.options).not.toBe(options);
    expect(state.players).toHaveLength(4);
    state.players.forEach((p, i) => {
      expect(p.seat).toBe(i);
      expect(p.cash).toBe(1200);
      expect(p.position).toBe(0);
      expect(p.inJail).toBe(false);
      expect(p.jailTurns).toBe(0);
      expect(p.jailCards).toEqual({ chance: 0, community: 0 });
      expect(p.bankrupt).toBe(false);
    });
    expect(state.phase).toBe('awaiting_roll');
    expect(state.turnNumber).toBe(1);
    expect(state.doublesCount).toBe(0);
    expect(state.lastRoll).toBeNull();
    expect(state.rollAgain).toBe(false);
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
    expect(state.pendingCard).toBeNull();
    expect(state.debt).toBeNull();
    expect(state.trades).toEqual([]);
    expect(state.pot).toBe(0);
    expect(state.buildings).toEqual({ houses: 32, hotels: 12 });
    expect(state.nextTradeSeq).toBe(1);
    expect(state.winnerId).toBeNull();

    const propKeys = Object.keys(state.properties).map(Number).sort((a, b) => a - b);
    expect(propKeys).toHaveLength(28);
    for (const key of propKeys) {
      expect(state.properties[key]).toEqual({ owner: null, houses: 0, mortgaged: false });
    }

    expect(state.decks.chance).toHaveLength(16);
    expect(new Set(state.decks.chance).size).toBe(16);
    expect(state.decks.community).toHaveLength(16);
    expect(new Set(state.decks.community).size).toBe(16);
    expect([...state.decks.chance].sort()).toEqual(theme.cards.chance.map((c) => c.id).sort());
    expect([...state.decks.community].sort()).toEqual(theme.cards.community.map((c) => c.id).sort());

    expect(state.players.some((p) => p.id === state.activePlayerId)).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[0]).toMatchObject({
      seq: 1,
      type: 'GameStarted',
      playerIds: players.map((p) => p.id),
      startingPlayerId: state.activePlayerId,
      themeId: 'classic',
      options,
    });
    expect(events[1]).toMatchObject({
      seq: 2,
      type: 'TurnStarted',
      playerId: state.activePlayerId,
      turnNumber: 1,
      rollAgain: false,
      inJail: false,
    });
    expect(state.seq).toBe(2);
  });

  it('è deterministico a parità di seed e varia con seed diversi', () => {
    const theme = makeTheme();
    const options = makeOptions();
    const players = makePlayers(3);
    const a = createGame({ gameId: 'g', theme, options, players, seed: 'same-seed' });
    const b = createGame({ gameId: 'g', theme, options, players, seed: 'same-seed' });
    expect(a.state).toEqual(b.state);
    expect(a.events).toEqual(b.events);

    const c = createGame({ gameId: 'g', theme, options, players, seed: 'other-seed' });
    expect(JSON.stringify(c.state.decks)).not.toBe(JSON.stringify(a.state.decks));

    // Tutto serializzabile in JSON senza perdite
    expect(JSON.parse(JSON.stringify(a.state))).toEqual(a.state);
  });

  it('accetta da 2 a 8 giocatori', () => {
    const theme = makeTheme();
    for (let n = 2; n <= 8; n++) {
      const { state } = createGame({
        gameId: 'g',
        theme,
        options: makeOptions(),
        players: makePlayers(n),
        seed: `seed-${n}`,
      });
      expect(state.players).toHaveLength(n);
    }
  });

  it('rifiuta giocatori/token non validi e tema non valido', () => {
    const theme = makeTheme();
    const base = { gameId: 'g', theme, options: makeOptions(), seed: 's' };
    expect(() => createGame({ ...base, players: makePlayers(1) })).toThrow();
    expect(() => createGame({ ...base, players: makePlayers(9) })).toThrow();

    const dupId = makePlayers(2);
    dupId[1].id = dupId[0].id;
    expect(() => createGame({ ...base, players: dupId })).toThrow(/duplicato/);

    const dupToken = makePlayers(2);
    dupToken[1].tokenId = dupToken[0].tokenId;
    expect(() => createGame({ ...base, players: dupToken })).toThrow(/token/);

    const badToken = makePlayers(2);
    (badToken[1] as { tokenId: string }).tokenId = 'not-a-token';
    expect(() => createGame({ ...base, players: badToken })).toThrow();

    const badTheme = makeTheme();
    badTheme.spaces.pop();
    expect(() => createGame({ ...base, theme: badTheme, players: makePlayers(2) })).toThrow(/tema non valido/);

    expect(() =>
      createGame({ ...base, options: makeOptions({ themeId: 'cc' }), players: makePlayers(2) }),
    ).toThrow(/themeId/);
  });

  it('normalizza buildWithoutMonopoly a false per opzioni legacy senza il campo e rifiuta valori non booleani', () => {
    const theme = makeTheme();
    const legacy = { ...makeOptions() } as Partial<RoomOptions>;
    delete legacy.buildWithoutMonopoly;
    const { state, events } = createGame({
      gameId: 'legacy',
      theme,
      options: legacy as RoomOptions,
      players: makePlayers(2),
      seed: 'legacy',
    });
    expect(state.options.buildWithoutMonopoly).toBe(false);
    const started = events[0] as Extract<GameEvent, { type: 'GameStarted' }>;
    expect(started.options.buildWithoutMonopoly).toBe(false);

    const enabledGame = createGame({
      gameId: 'enabled',
      theme,
      options: makeOptions({ buildWithoutMonopoly: true }),
      players: makePlayers(2),
      seed: 'enabled',
    });
    expect(enabledGame.state.options.buildWithoutMonopoly).toBe(true);
    const enabledStarted = enabledGame.events[0] as Extract<GameEvent, { type: 'GameStarted' }>;
    expect(enabledStarted.options.buildWithoutMonopoly).toBe(true);

    expect(() =>
      createGame({
        gameId: 'bad',
        theme,
        options: { ...makeOptions(), buildWithoutMonopoly: 'yes' } as unknown as RoomOptions,
        players: makePlayers(2),
        seed: 'bad',
      }),
    ).toThrow(/buildWithoutMonopoly/);
  });

  it('RNG: mulberry32 deterministico e shuffle stabile', () => {
    const s1 = nextRandom(hashSeed('x'));
    const s2 = nextRandom(hashSeed('x'));
    expect(s1).toEqual(s2);
    expect(s1.value).toBeGreaterThanOrEqual(0);
    expect(s1.value).toBeLessThan(1);
    const sh = shuffleWithRng([1, 2, 3, 4, 5], hashSeed('x'));
    expect([...sh.items].sort()).toEqual([1, 2, 3, 4, 5]);
    expect(sh.items).toEqual(shuffleWithRng([1, 2, 3, 4, 5], hashSeed('x')).items);
  });
});

describe('purity, seq e gestione errori', () => {
  it('applyCommand non muta lo stato di input (successo ed errore)', () => {
    const game = makeGame();
    const state = game.state;
    forceDice(state, 1, 2);
    const snapshot = JSON.stringify(state);
    const frozen = deepFreeze(JSON.parse(snapshot) as GameState);
    const res = applyCommand(frozen, frozen.activePlayerId, { type: 'ROLL_DICE' }, game.theme);
    expect(res.ok).toBe(true);
    expect(JSON.stringify(frozen)).toBe(snapshot);

    if (res.ok) {
      expect(res.events.length).toBeGreaterThan(0);
      let expectedSeq = state.seq;
      for (const ev of res.events) {
        expectedSeq += 1;
        expect(ev.seq).toBe(expectedSeq);
      }
      expect(res.state.seq).toBe(expectedSeq);
    }

    const before = JSON.stringify(frozen);
    const err = applyCommand(frozen, frozen.activePlayerId, { type: 'END_TURN' }, game.theme);
    expect(err.ok).toBe(false);
    expect(JSON.stringify(frozen)).toBe(before);
  });

  it('restituisce errori con codice maiuscolo e messaggio senza eventi', () => {
    const game = makeGame();
    const err = expectErr(game.state, P1, { type: 'ROLL_DICE' }, game.theme);
    expect(err.code).toBe(err.code.toUpperCase());
    expect(err.message.length).toBeGreaterThan(0);
    expect(err).not.toHaveProperty('events');
    expect(err).not.toHaveProperty('state');
  });

  it('rifiuta comandi sconosciuti o malformati', () => {
    const game = makeGame();
    expectErr(game.state, game.state.activePlayerId, { type: 'NOPE' } as never, game.theme, 'INVALID_COMMAND');
    expectErr(game.state, game.state.activePlayerId, null as never, game.theme, 'INVALID_COMMAND');
    expectErr(game.state, game.state.activePlayerId, { type: 'PLACE_BID', amount: 1.5 }, game.theme, 'WRONG_PHASE');
  });

  it('rifiuta qualsiasi comando a partita finita', () => {
    const game = makeGame();
    game.state.phase = 'game_over';
    expectErr(game.state, P1, { type: 'ROLL_DICE' }, game.theme, 'WRONG_PHASE');
    expectErr(game.state, P1, { type: 'CANCEL_TRADE', tradeId: 't1' }, game.theme, 'WRONG_PHASE');
  });
});

describe('viewFor e filterEventsForViewer', () => {
  it('non espone mai campi interni e mostra pendingCard a tutti i viewer', () => {
    const game = makeGame();
    const state = game.state;
    state.resume = { type: 'jailMove', total: 7 };
    state.debtQueue = [{ debtorId: P2, creditorId: P1, amount: 5 }];
    state.pendingCard = {
      playerId: P1,
      deck: 'chance',
      cardId: 'ch-01',
      text: 'Testo segreto',
      effect: { type: 'advance', to: 39 },
    };
    state.phase = 'pending_card';

    const own = viewFor(state, P1) as unknown as Record<string, unknown>;
    const other = viewFor(state, P2) as unknown as Record<string, unknown>;
    const anon = viewFor(state, null) as unknown as Record<string, unknown>;

    for (const view of [own, other, anon]) {
      expect(view).not.toHaveProperty('decks');
      expect(view).not.toHaveProperty('rngState');
      expect(view).not.toHaveProperty('resume');
      expect(view).not.toHaveProperty('debtQueue');
      expect(view).not.toHaveProperty('seed');
    }
    const expectedPendingCard = {
      playerId: P1,
      deck: 'chance',
      cardId: 'ch-01',
      text: 'Testo segreto',
      effect: { type: 'advance', to: 39 },
    };
    for (const view of [own, other, anon]) {
      expect(view.pendingCard).toEqual(expectedPendingCard);
      expect(JSON.stringify(view.pendingCard)).toContain('Testo segreto');
      expect(JSON.stringify(view.pendingCard)).toContain('ch-01');
    }
    expect(JSON.stringify(own)).toContain('Testo segreto');
    expect(JSON.stringify(other)).toContain('Testo segreto');
    expect(JSON.stringify(other)).toContain('ch-01');
    expect(JSON.stringify(anon)).toContain('Testo segreto');
    expect(JSON.stringify(anon)).toContain('ch-01');
  });

  it('la view contiene tutti i campi previsti e clona i dati', () => {
    const game = makeGame({}, 3);
    const state = game.state;
    setOwner(state, 1, P1, 2, false);
    state.trades.push({
      id: 't1',
      fromPlayerId: P1,
      toPlayerId: P2,
      give: { cash: 10, propertyIds: [], jailCards: 0 },
      receive: { cash: 0, propertyIds: [], jailCards: 0 },
    });
    const view = viewFor(state, P2);
    const keys = Object.keys(view).sort();
    expect(keys).toEqual(
      [
        'gameId',
        'themeId',
        'options',
        'players',
        'properties',
        'phase',
        'activePlayerId',
        'turnNumber',
        'doublesCount',
        'lastRoll',
        'rollAgain',
        'pendingPurchase',
        'auction',
        'pendingCard',
        'debt',
        'trades',
        'pot',
        'buildings',
        'winnerId',
        'seq',
      ].sort(),
    );
    view.properties[1].houses = 4;
    view.trades[0].give.propertyIds.push(1);
    view.players[0].cash = 99999;
    expect(state.properties[1].houses).toBe(2);
    expect(state.trades[0].give.propertyIds).toEqual([]);
    expect(state.players[0].cash).toBe(1500);
  });

  it('filterEventsForViewer restituisce una copia con tutti gli eventi, CardRevealed incluso', () => {
    const events: GameEvent[] = [
      { seq: 1, type: 'CardDrawn', playerId: P1, deck: 'chance' },
      {
        seq: 2,
        type: 'CardRevealed',
        playerId: P1,
        deck: 'chance',
        cardId: 'ch-01',
        text: 'segreto',
        effect: { type: 'collect', amount: 50 },
      },
      { seq: 3, type: 'CardResolved', playerId: P1, deck: 'chance', cardId: 'ch-01', text: 'segreto', effect: { type: 'collect', amount: 50 } },
    ];
    const forP1 = filterEventsForViewer(events, P1);
    expect(forP1.map((e) => e.type)).toEqual(['CardDrawn', 'CardRevealed', 'CardResolved']);
    expect(forP1).toEqual(events);
    expect(forP1).not.toBe(events);
    const forP2 = filterEventsForViewer(events, P2);
    expect(forP2.map((e) => e.type)).toEqual(['CardDrawn', 'CardRevealed', 'CardResolved']);
    expect(forP2).toEqual(events);
    expect(forP2).not.toBe(events);
    expect(JSON.stringify(forP2)).toContain('CardRevealed');
    expect(JSON.stringify(forP2)).toContain('ch-01');
    expect(forP2.some((e) => e.seq === 2)).toBe(true);
    const forNull = filterEventsForViewer(events, null);
    expect(forNull.map((e) => e.type)).toEqual(['CardDrawn', 'CardRevealed', 'CardResolved']);
    expect(forNull).toEqual(events);
    expect(forNull).not.toBe(events);
    expect(events).toHaveLength(3);
  });
});

describe('netWorth', () => {
  it('calcola cash + proprietà + edifici (albergo = 5 livelli) e ignora falliti/inesistenti', () => {
    const game = makeGame({}, 3);
    const state = game.state;
    const theme = game.theme;
    setCash(state, P1, 100);
    setOwner(state, 1, P1, 0, false); // brown price 60
    setOwner(state, 3, P2, 3, false); // brown price 60 + 3*50
    setOwner(state, 5, P1, 0, true); // station price 200, ipotecata per 100
    setOwner(state, 37, P1, 5, false); // darkblue price 400 + 5*200
    expect(netWorth(state, P1, theme)).toBe(100 + 60 + (200 - 100) + 400 + 1000);
    expect(netWorth(state, P2, theme)).toBe(1500 + 60 + 150);
    expect(netWorth(state, P3, theme)).toBe(1500);
    expect(netWorth(state, 'ghost', theme)).toBe(0);
  });
});

describe('flusso di turno base e ordine eventi', () => {
  it('ROLL_DICE + END_TURN emettono eventi coerenti con seq progressivo', () => {
    const game = makeGame({}, 3);
    let state = game.state;
    const theme = game.theme;
    state.activePlayerId = P1;
    forceDice(state, 2, 3); // 5 -> via 5 stazione libera
    const r1 = ok(state, P1, { type: 'ROLL_DICE' }, theme);
    state = r1.state;
    expect(r1.events.map((e) => e.type)).toEqual([
      'DiceRolled',
      'TokenMoved',
      'PropertyOffered',
    ]);
    expect(state.phase).toBe('pending_purchase');
    expect(state.pendingPurchase).toEqual({ spaceIndex: 5, playerId: P1, price: 200 });

    const r2 = ok(state, P1, { type: 'DECLINE_PROPERTY' }, theme);
    state = r2.state;
    expect(r2.events.map((e) => e.type)).toEqual(['AuctionStarted']);
    expect(state.phase).toBe('auction');

    // Tutti passano: nessuna offerta
    const b2 = ok(state, P2, { type: 'PASS_BID' }, theme);
    const b3 = ok(b2.state, P3, { type: 'PASS_BID' }, theme);
    const b1 = ok(b3.state, P1, { type: 'PASS_BID' }, theme);
    state = b1.state;
    expect(b1.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded']);
    const ended = b1.events[1] as Extract<GameEvent, { type: 'AuctionEnded' }>;
    expect(ended.winnerId).toBeNull();
    expect(ended.amount).toBe(0);
    expect(state.phase).toBe('awaiting_end_turn');
    expect(state.properties[5].owner).toBeNull();

    const r3 = ok(state, P1, { type: 'END_TURN' }, theme);
    expect(r3.events.map((e) => e.type)).toEqual(['TurnEnded', 'TurnStarted']);
    expect(r3.state.activePlayerId).toBe(P2);
    expect(r3.state.turnNumber).toBe(2);
    expect(r3.state.phase).toBe('awaiting_roll');
    expect(r3.state.doublesCount).toBe(0);
    expect(r3.state.rollAgain).toBe(false);
    const allSeq = [...r1.events, ...r2.events, ...b2.events, ...b3.events, ...b1.events, ...r3.events].map((e) => e.seq);
    for (let i = 1; i < allSeq.length; i++) expect(allSeq[i]).toBe(allSeq[i - 1] + 1);
    expect(r3.state.seq).toBe(allSeq[allSeq.length - 1]);
  });

  it('turno passa al prossimo giocatore non fallito saltando i falliti', () => {
    const game = makeGame({}, 3);
    const state = game.state;
    state.activePlayerId = P1;
    state.phase = 'awaiting_end_turn';
    playerOf(state, P2).bankrupt = true;
    const r = ok(state, P1, { type: 'END_TURN' }, game.theme);
    expect((r.events[0] as Extract<GameEvent, { type: 'TurnEnded' }>).nextPlayerId).toBe(P3);
    expect(r.state.activePlayerId).toBe(P3);
    expect(r.state.turnNumber).toBe(2);
  });

  it('setPosition/setCash helper non influenzano il motore', () => {
    const game = makeGame();
    setPosition(game.state, P1, 0);
    expect(playerOf(game.state, P1).position).toBe(0);
  });
});
