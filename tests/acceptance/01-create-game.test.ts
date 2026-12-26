import { describe, expect, it } from 'vitest';
import { createGame } from '@monopoly/game-engine';
import type { GameState, ThemeSpace } from '@monopoly/protocol';
import {
  THEME,
  clone,
  eventsOfType,
  fixtureTheme,
  makePlayers,
  onlyEvent,
  options,
  startGame,
  type NewGamePlayer,
} from './helpers';

const DEED_SPACES = fixtureTheme.spaces
  .filter((s: ThemeSpace) => s.deed !== undefined)
  .map((s) => s.index)
  .sort((a, b) => a - b);

describe('createGame — inizializzazione partita', () => {
  it('crea partite valide per ogni numero di giocatori da 2 a 8', () => {
    for (let count = 2; count <= 8; count++) {
      const players = makePlayers(count);
      const { state, events } = startGame({ players, seed: `seed-${count}` });

      expect(state.players).toHaveLength(count);
      expect(state.players.map((p) => p.id)).toEqual(players.map((p) => p.id));
      expect(state.players.map((p) => p.name)).toEqual(players.map((p) => p.name));
      expect(state.players.map((p) => p.tokenId)).toEqual(players.map((p) => p.tokenId));
      expect(state.players.map((p) => p.color)).toEqual(players.map((p) => p.color));
      expect(new Set(state.players.map((p) => p.tokenId)).size).toBe(count);
      expect(new Set(state.players.map((p) => p.seat)).size).toBe(count);
      for (const p of state.players) {
        expect(p.seat).toBeGreaterThanOrEqual(0);
        expect(p.seat).toBeLessThan(count);
        expect(p.cash).toBe(1500);
        expect(p.position).toBe(0);
        expect(p.inJail).toBe(false);
        expect(p.jailTurns).toBe(0);
        expect(p.jailCards).toEqual({ chance: 0, community: 0 });
        expect(p.bankrupt).toBe(false);
      }
      expect(events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted']);
    }
  });

  it('inizializza i campi di stato con i valori di contratto', () => {
    const { state, events } = startGame({
      players: 3,
      seed: 'campi',
      gameId: 'partita-42',
      options: { startingCash: 2500 },
    });

    expect(state.gameId).toBe('partita-42');
    expect(state.themeId).toBe('classic');
    expect(state.options).toEqual(options({ startingCash: 2500 }));
    expect(state.phase).toBe('awaiting_roll');
    expect(state.turnNumber).toBe(1);
    expect(state.doublesCount).toBe(0);
    expect(state.rollAgain).toBe(false);
    expect(state.lastRoll).toBeNull();
    expect(state.pendingPurchase).toBeNull();
    expect(state.auction).toBeNull();
    expect(state.pendingCard).toBeNull();
    expect(state.debt).toBeNull();
    expect(state.trades).toEqual([]);
    expect(state.nextTradeSeq).toBe(1);
    expect(state.pot).toBe(0);
    expect(state.buildings).toEqual({ houses: 32, hotels: 12 });
    expect(state.winnerId).toBeNull();
    expect(state.resume ?? null).toBeNull();
    expect(state.debtQueue ?? []).toEqual([]);
    expect(state.seq).toBe(2);
    expect(state.players.every((p) => p.cash === 2500)).toBe(true);
    expect(typeof state.rngState).toBe('number');
    expect(Number.isInteger(state.rngState)).toBe(true);
    expect(events).toHaveLength(2);
    expect(events[0]!.seq).toBe(1);
    expect(events[1]!.seq).toBe(2);
  });

  it('inizializza una proprietà per ogni casella con deed (28) e nessuna per le altre', () => {
    const { state } = startGame({ players: 2, seed: 'props' });
    const keys = Object.keys(state.properties)
      .map(Number)
      .sort((a, b) => a - b);

    expect(keys).toHaveLength(28);
    expect(keys).toEqual(DEED_SPACES);
    for (const key of keys) {
      expect(state.properties[key]).toEqual({ owner: null, houses: 0, mortgaged: false });
    }
    // Le caselle senza deed (VIA, tasse, Imprevisti, Probabilità, prigione, parcheggio, vai in prigione) non sono presenti.
    for (const idx of [0, 2, 4, 7, 10, 17, 20, 22, 30, 33, 36, 38]) {
      expect(state.properties[idx]).toBeUndefined();
    }
  });

  it('mischia i mazzi (16+16) in modo deterministico rispetto al seed', () => {
    const a = startGame({ players: 2, seed: 'mescola-1' });
    const b = startGame({ players: 2, seed: 'mescola-1' });
    const c = startGame({ players: 2, seed: 'mescola-2' });

    for (const deck of ['chance', 'community'] as const) {
      const expectedIds = fixtureTheme.cards[deck].map((card) => card.id).sort();
      expect(a.state.decks[deck]).toHaveLength(16);
      expect([...a.state.decks[deck]].sort()).toEqual(expectedIds);
      expect(new Set(a.state.decks[deck]).size).toBe(16);
      expect(a.state.decks[deck]).toEqual(b.state.decks[deck]);
    }
    // Seed diversi devono produrre almeno un ordine diverso (probabilità di collisione trascurabile).
    const sameChance = a.state.decks.chance.every((id, i) => id === c.state.decks.chance[i]);
    const sameCommunity = a.state.decks.community.every(
      (id, i) => id === c.state.decks.community[i],
    );
    expect(sameChance && sameCommunity).toBe(false);
  });

  it('emette GameStarted e TurnStarted coerenti con lo stato', () => {
    const players = makePlayers(4);
    const { state, events } = startGame({ players, seed: 'eventi', gameId: 'g-eventi' });
    const started = onlyEvent(events, 'GameStarted');
    const turn = onlyEvent(events, 'TurnStarted');

    expect(started.playerIds).toEqual(players.map((p) => p.id));
    expect(started.startingPlayerId).toBe(state.activePlayerId);
    expect(started.themeId).toBe('classic');
    expect(started.options).toEqual(state.options);
    expect(started.seq).toBe(1);

    expect(turn.playerId).toBe(state.activePlayerId);
    expect(turn.turnNumber).toBe(1);
    expect(turn.rollAgain).toBe(false);
    expect(turn.inJail).toBe(false);
    expect(turn.seq).toBe(2);

    expect(eventsOfType(events, 'GameStarted')).toHaveLength(1);
    expect(eventsOfType(events, 'TurnStarted')).toHaveLength(1);
  });

  it('sceglie il giocatore attivo in modo deterministico e tramite RNG', () => {
    const first = startGame({ players: 3, seed: 'attivo' });
    const second = startGame({ players: 3, seed: 'attivo' });
    expect(first.state.activePlayerId).toBe(second.state.activePlayerId);

    const starters = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const { state } = startGame({ players: 3, seed: `starter-${i}` });
      expect(['p1', 'p2', 'p3']).toContain(state.activePlayerId);
      starters.add(state.activePlayerId);
    }
    // Con 30 seed e 3 giocatori non è plausibile che il primo giocatore sia sempre lo stesso.
    expect(starters.size).toBeGreaterThan(1);
  });

  it('rifiuta configurazioni non valide: giocatori fuori 2..8, id o token duplicati', () => {
    const create = (players: NewGamePlayer[]) =>
      createGame({
        gameId: 'g',
        theme: THEME,
        options: options(),
        players,
        seed: 's',
      });

    expect(() => create(makePlayers(1))).toThrow();
    expect(() => create(makePlayers(9))).toThrow();

    const dupIds = makePlayers(2);
    dupIds[1]!.id = dupIds[0]!.id;
    expect(() => create(dupIds)).toThrow();

    const dupTokens = makePlayers(2);
    dupTokens[1]!.tokenId = dupTokens[0]!.tokenId;
    expect(() => create(dupTokens)).toThrow();
  });

  it('riflette le opzioni personalizzate in stato ed evento GameStarted', () => {
    const custom = {
      startingCash: 2000,
      auction: false,
      freeParkingJackpot: true,
      doubleGoSalary: true,
      unlimitedBuildings: true,
      turnTimerSeconds: 30,
      auctionStartBid: 20,
      auctionMinIncrement: 5,
    } as const;
    const { state, events } = startGame({ players: 2, seed: 'opzioni', options: custom });
    const started = onlyEvent(events, 'GameStarted');

    expect(state.options).toEqual(options(custom));
    expect(started.options).toEqual(options(custom));
    for (const p of state.players) expect(p.cash).toBe(2000);
  });

  it('è puro: non muta input e restituisce oggetti indipendenti', () => {
    const players = makePlayers(3);
    const opts = options({ startingCash: 1200 });
    const input = {
      gameId: 'purezza',
      theme: fixtureTheme,
      options: opts,
      players,
      seed: 'purezza',
    };
    const snapshot = clone(input);

    const first = createGame(input);
    expect(input).toEqual(snapshot);
    expect(input.players).toEqual(snapshot.players);

    const second = createGame(input);
    expect(first.state).toEqual(second.state);
    expect(first.events).toEqual(second.events);
    expect(first.state).not.toBe(second.state);
    expect(first.events).not.toBe(second.events);

    // Mutare il risultato della prima chiamata non deve influenzare la seconda.
    first.state.players[0]!.cash = -999;
    first.state.decks.chance.reverse();
    first.events.length = 0;
    expect(second.state.players[0]!.cash).toBe(1200);
    expect(second.state.decks.chance).toHaveLength(16);
    expect(second.events).toHaveLength(2);

    const third = createGame(input);
    expect(third.state).toEqual(second.state);
    expect(third.events).toEqual(second.events);
  });

  it('non dipende da Math.random: stato riproducibile con lo stesso seed', () => {
    const seeds = ['alpha', 'beta', 'gamma', 'seed-con-spazi e simboli'];
    for (const seed of seeds) {
      const a: GameState = startGame({ players: 2, seed }).state;
      const b: GameState = startGame({ players: 2, seed }).state;
      expect(a).toEqual(b);
    }
  });
});
