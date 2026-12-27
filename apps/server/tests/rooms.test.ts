import { afterEach, describe, expect, it } from 'vitest';
import { DatabaseSync } from 'node:sqlite';
import path from 'node:path';
import {
  DEFAULT_ROOM_SETTINGS,
  PLAYER_COLORS,
  TOKEN_IDS,
  type GameEvent,
  type MatchSummary,
  type RoomSettings,
} from '@monopoly/protocol';
import {
  INACTIVE_TTL_MS,
  LOBBY_EMPTY_TTL_MS,
  OFFLINE_AUCTION_PASS_MS,
  RoomManager,
  SNAPSHOT_EVENT_COUNT,
  type OpResult,
  type RoomManagerOptions,
} from '../src/rooms.js';
import { timerDelayFor } from '../src/timers.js';
import type { GameEngineApi } from '../src/engine.js';
import { createFakeEngine } from './fakeEngine.js';
import { makeTempDir, removeDir } from './helpers.js';

const managers: RoomManager[] = [];

function track(manager: RoomManager): RoomManager {
  managers.push(manager);
  return manager;
}

function newManager(options: RoomManagerOptions = {}): RoomManager {
  return track(new RoomManager({ engine: options.engine ?? createFakeEngine(), ...options }));
}

afterEach(() => {
  while (managers.length > 0) managers.pop()!.close();
});

function must<T>(res: OpResult<T>): T {
  if (!res.ok) throw new Error(`operazione fallita: ${res.code} ${res.message}`);
  return res.value;
}

function expectErr<T>(res: OpResult<T>, code: string): void {
  expect(res.ok).toBe(false);
  if (!res.ok) expect(res.code).toBe(code);
}

function createRoom(manager: RoomManager, hostId = 'player-1', settings: Partial<RoomSettings> = {}, tokenId?: string) {
  const room = must(manager.createRoom(hostId, { name: 'Mario', settings, tokenId })).room;
  return room;
}

function startTwoPlayerRoom(manager: RoomManager, hostId = 'player-1', guestId = 'player-2', settings: Partial<RoomSettings> = {}) {
  const room = createRoom(manager, hostId, settings);
  must(manager.joinRoom(guestId, { code: room.code, name: 'Luigi' }));
  must(manager.startGame(room.code, hostId));
  return { code: room.code, hostId, guestId };
}

/** Flusso breve verso game_over (asta disattivata): l'host compra la casella 4, poi il guest fallisce. */
function finishGameFlow(manager: RoomManager, hostId = 'player-1', guestId = 'player-2') {
  const { code } = startTwoPlayerRoom(manager, hostId, guestId, { auction: false });
  must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' })); // -> carta
  must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
  must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
  must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' })); // -> proprietà 3
  must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' })); // -> resta alla banca
  must(manager.applyGameCommand(code, guestId, { type: 'END_TURN' }));
  must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' })); // -> proprietà 4
  must(manager.applyGameCommand(code, hostId, { type: 'BUY_PROPERTY' }));
  must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
  const finished = must(manager.applyGameCommand(code, guestId, { type: 'DECLARE_BANKRUPTCY' }));
  return { code, result: finished };
}

describe('RoomManager: creazione stanza', () => {
  it('crea una stanza lobby con host, codice e default corretti', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    expect(room.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);
    expect(room.status).toBe('lobby');
    expect(room.hostId).toBe('p1');
    expect(room.settings).toEqual(DEFAULT_ROOM_SETTINGS);
    expect(room.paused).toBe(false);
    expect(room.game).toBeNull();
    expect(room.players).toHaveLength(1);
    const host = room.players[0]!;
    expect(host).toMatchObject({
      id: 'p1',
      name: 'Mario',
      tokenId: TOKEN_IDS[0],
      color: PLAYER_COLORS[0],
      seat: 0,
      isHost: true,
      ready: false,
      connected: true,
    });
    expect(manager.count()).toBe(1);
    expect(manager.get(room.code.toLowerCase())).toBe(room);
  });

  it('applica token e impostazioni validati e genera codici univoci', () => {
    const manager = newManager();
    const codes = new Set<string>();
    for (let i = 0; i < 30; i++) {
      const room = must(
        manager.createRoom(`p${i}`, {
          name: `Giocatore ${i}`,
          tokenId: 'dog',
          settings: { maxPlayers: 8, startingCash: 2000, themeId: 'cc', turnTimerSeconds: 30 },
        }),
      ).room;
      expect(codes.has(room.code)).toBe(false);
      codes.add(room.code);
      expect(room.settings.maxPlayers).toBe(8);
      expect(room.settings.startingCash).toBe(2000);
      expect(room.settings.themeId).toBe('cc');
      expect(room.settings.turnTimerSeconds).toBe(30);
      expect(room.players[0]!.tokenId).toBe('dog');
    }
  });

  it('rifiuta nome, impostazioni o token non validi', () => {
    const manager = newManager();
    expectErr(manager.createRoom('p1', { name: 'A' }), 'INVALID_NAME');
    expectErr(manager.createRoom('p1', { name: 'x'.repeat(21) }), 'INVALID_NAME');
    expectErr(manager.createRoom('p1', { name: 'Mario', settings: { startingCash: 555 } }), 'INVALID_SETTINGS');
    expectErr(manager.createRoom('p1', { name: 'Mario', settings: { maxPlayers: 1 } }), 'INVALID_SETTINGS');
    expectErr(manager.createRoom('p1', { name: 'Mario', settings: { turnTimerSeconds: 45 } }), 'INVALID_SETTINGS');
    expectErr(manager.createRoom('p1', { name: 'Mario', tokenId: 'dinosaur' }), 'INVALID_TOKEN');
    expectErr(manager.createRoom('p1', { name: 'Mario', settings: { auction: 'si' } }), 'INVALID_SETTINGS');
    expect(manager.count()).toBe(0);
  });
});

describe('RoomManager: ingresso e riconnessione', () => {
  it('aggiunge giocatori con seat, colore e token liberi', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    const join2 = must(manager.joinRoom('p2', { code: room.code.toLowerCase(), name: '  Luigi  ' }));
    expect(join2.reconnected).toBe(false);
    expect(join2.player).toMatchObject({ name: 'Luigi', seat: 1, color: PLAYER_COLORS[1], tokenId: TOKEN_IDS[1], isHost: false });
    const join3 = must(manager.joinRoom('p3', { code: room.code, name: 'Peach', tokenId: 'ship' }));
    expect(join3.player).toMatchObject({ seat: 2, color: PLAYER_COLORS[2], tokenId: 'ship' });
    expect(room.players.map((p) => p.name)).toEqual(['Mario', 'Luigi', 'Peach']);
    // Il token scelto non viene riassegnato: il primo libero è 'dog' (dopo tophat, car, ship).
    const join4 = must(manager.joinRoom('p4', { code: room.code, name: 'Toad' }));
    expect(join4.player.tokenId).toBe('dog');
  });

  it('rifiuta nome duplicato (case-insensitive), token occupato, stanza piena o inesistente', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1', { maxPlayers: 3 });
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi', tokenId: 'car' }));

    expectErr(manager.joinRoom('p3', { code: room.code, name: 'LUIGI' }), 'NAME_TAKEN');
    expectErr(manager.joinRoom('p3', { code: room.code, name: 'mario' }), 'NAME_TAKEN');
    expectErr(manager.joinRoom('p3', { code: room.code, name: 'Peach', tokenId: 'car' }), 'TOKEN_TAKEN');
    expectErr(manager.joinRoom('p3', { code: room.code, name: 'x' }), 'INVALID_NAME');
    expectErr(manager.joinRoom('p3', { code: room.code, name: 'Peach', tokenId: 'nope' }), 'INVALID_TOKEN');
    expectErr(manager.joinRoom('p3', { code: 'ZZZZZZ', name: 'Peach' }), 'ROOM_NOT_FOUND');
    expectErr(manager.joinRoom('p3', { code: 'abc', name: 'Peach' }), 'INVALID_CODE');

    must(manager.joinRoom('p3', { code: room.code, name: 'Peach' }));
    expectErr(manager.joinRoom('p4', { code: room.code, name: 'Toad' }), 'ROOM_FULL');

    // Un giocatore già in stanza può sempre rientrare anche se la stanza è piena.
    const reconnect = must(manager.joinRoom('p2', { code: room.code }));
    expect(reconnect.reconnected).toBe(true);
  });

  it('riconnette un giocatore già presente mantenendo il nome se non indicato', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi', tokenId: 'dog' }));
    manager.setConnected(room.code, 'p2', false);

    const reconnect = must(manager.joinRoom('p2', { code: room.code }));
    expect(reconnect.reconnected).toBe(true);
    expect(reconnect.player.name).toBe('Luigi');
    expect(reconnect.player.tokenId).toBe('dog');
    expect(reconnect.player.connected).toBe(true);

    expectErr(manager.joinRoom('p2', { code: room.code, name: 'MARIO' }), 'NAME_TAKEN');
    const renamed = must(manager.joinRoom('p2', { code: room.code, name: 'Luigino' }));
    expect(renamed.player.name).toBe('Luigino');
  });

  it('non fa entrare estranei in partite in corso o finite', () => {
    const manager = newManager();
    const { code } = startTwoPlayerRoom(manager);
    expectErr(manager.joinRoom('intruso', { code, name: 'Intruso' }), 'ROOM_IN_PROGRESS');
    // I partecipanti possono invece rientrare.
    expect(must(manager.joinRoom('player-2', { code })).reconnected).toBe(true);

    const { code: finishedCode } = finishGameFlow(manager, 'p3', 'p4');
    expectErr(manager.joinRoom('intruso', { code: finishedCode, name: 'Intruso' }), 'ROOM_FINISHED');
    expect(must(manager.joinRoom('p4', { code: finishedCode })).reconnected).toBe(true);
  });
});

describe('RoomManager: uscita, host migration, kick', () => {
  it('in lobby rimuove il giocatore e migra l\'host al primo rimasto', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));
    must(manager.joinRoom('p3', { code: room.code, name: 'Peach' }));

    const res = must(manager.leaveRoom(room.code, 'p1'));
    expect(res.removed).toBe(true);
    expect(res.closed).toBe(false);
    expect(res.room!.hostId).toBe('p2');
    expect(res.room!.players.map((p) => p.id)).toEqual(['p2', 'p3']);
    expect(res.room!.players.find((p) => p.id === 'p2')!.isHost).toBe(true);

    const res2 = must(manager.leaveRoom(room.code, 'p2'));
    expect(res2.room!.hostId).toBe('p3');
    const res3 = must(manager.leaveRoom(room.code, 'p3'));
    expect(res3.closed).toBe(true);
    expect(res3.room).toBeNull();
    expect(manager.count()).toBe(0);
  });

  it('in partita mantiene il posto (disconnesso); a partita finita rimuove', () => {
    const manager = newManager();
    const { code } = startTwoPlayerRoom(manager);
    const left = must(manager.leaveRoom(code, 'player-2'));
    expect(left.removed).toBe(false);
    expect(left.closed).toBe(false);
    expect(manager.get(code)!.players.map((p) => p.id)).toEqual(['player-1', 'player-2']);
    expect(manager.findPlayer(manager.get(code)!, 'player-2')!.connected).toBe(false);
    expectErr(manager.leaveRoom(code, 'estraneo'), 'NOT_IN_ROOM');
    expectErr(manager.leaveRoom('ZZZZZZ', 'player-1'), 'ROOM_NOT_FOUND');

    const { code: finishedCode } = finishGameFlow(manager, 'p3', 'p4');
    const leftFinished = must(manager.leaveRoom(finishedCode, 'p3'));
    expect(leftFinished.removed).toBe(true);
    expect(leftFinished.room!.hostId).toBe('p4');
    expect(leftFinished.room!.players.map((p) => p.id)).toEqual(['p4']);
  });

  it('solo l\'host può rimuovere un altro giocatore e solo in lobby', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));
    must(manager.joinRoom('p3', { code: room.code, name: 'Peach' }));

    expectErr(manager.kickPlayer(room.code, 'p2', 'p3'), 'NOT_HOST');
    expectErr(manager.kickPlayer(room.code, 'p1', 'p1'), 'INVALID_TARGET');
    expectErr(manager.kickPlayer(room.code, 'p1', 'nessuno'), 'PLAYER_NOT_FOUND');
    const kicked = must(manager.kickPlayer(room.code, 'p1', 'p2'));
    expect(kicked.targetId).toBe('p2');
    expect(room.players.map((p) => p.id)).toEqual(['p1', 'p3']);

    const { code: playingCode } = startTwoPlayerRoom(manager, 'h1', 'h2');
    expectErr(manager.kickPlayer(playingCode, 'h1', 'h2'), 'NOT_IN_LOBBY');
  });
});

describe('RoomManager: impostazioni, token, ready', () => {
  it('solo l\'host in lobby modifica le impostazioni, con validazione e capienza', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));
    must(manager.joinRoom('p3', { code: room.code, name: 'Peach' }));

    expectErr(manager.updateSettings(room.code, 'p2', { startingCash: 2000 }), 'NOT_HOST');
    expectErr(manager.updateSettings(room.code, 'p1', { startingCash: 1775 }), 'INVALID_SETTINGS');
    expectErr(manager.updateSettings(room.code, 'p1', { maxPlayers: 2 }), 'INVALID_SETTINGS');
    expectErr(manager.updateSettings(room.code, 'p1', { themeId: 'boh' }), 'INVALID_SETTINGS');

    const res = must(
      manager.updateSettings(room.code, 'p1', {
        startingCash: 2500,
        themeId: 'cc',
        freeParkingJackpot: true,
        turnTimerSeconds: 60,
        maxPlayers: 3,
        sconosciuto: 'ignorato',
      }),
    );
    expect(res.room.settings).toMatchObject({
      startingCash: 2500,
      themeId: 'cc',
      freeParkingJackpot: true,
      turnTimerSeconds: 60,
      maxPlayers: 3,
      auction: DEFAULT_ROOM_SETTINGS.auction,
    });
    expect((res.room.settings as unknown as Record<string, unknown>).sconosciuto).toBeUndefined();

    const { code } = startTwoPlayerRoom(manager, 'h1', 'h2');
    expectErr(manager.updateSettings(code, 'h1', { auction: false }), 'NOT_IN_LOBBY');
  });

  it('sceglie token liberi e aggiorna ready solo in lobby', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));

    expectErr(manager.chooseToken(room.code, 'p2', 'tophat'), 'TOKEN_TAKEN');
    expectErr(manager.chooseToken(room.code, 'p2', 'dinosauro'), 'INVALID_TOKEN');
    const chosen = must(manager.chooseToken(room.code, 'p2', 'iron'));
    expect(chosen.room.players.find((p) => p.id === 'p2')!.tokenId).toBe('iron');
    // stesso token per sé: idempotente
    expect(must(manager.chooseToken(room.code, 'p2', 'iron')).room.players[1]!.tokenId).toBe('iron');

    expect(must(manager.setReady(room.code, 'p2', true)).room.players[1]!.ready).toBe(true);
    expect(must(manager.setReady(room.code, 'p2', false)).room.players[1]!.ready).toBe(false);

    const { code } = startTwoPlayerRoom(manager, 'h1', 'h2');
    expectErr(manager.chooseToken(code, 'h2', 'dog'), 'NOT_IN_LOBBY');
    expectErr(manager.setReady(code, 'h2', true), 'NOT_IN_LOBBY');
  });
});

describe('RoomManager: avvio partita e comandi', () => {
  it('valida i prerequisiti di avvio e gestisce gli errori del motore', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    expectErr(manager.startGame(room.code, 'p1'), 'NOT_ENOUGH_PLAYERS');
    expectErr(manager.startGame(room.code, 'p2'), 'NOT_IN_ROOM');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));
    expectErr(manager.startGame(room.code, 'p2'), 'NOT_HOST');

    const started = must(manager.startGame(room.code, 'p1'));
    expect(started.room.status).toBe('playing');
    expect(started.room.game!.phase).toBe('awaiting_roll');
    expect(started.room.game!.players.map((p) => p.id)).toEqual(['p1', 'p2']);
    expect(started.room.game!.players.every((p) => p.cash === DEFAULT_ROOM_SETTINGS.startingCash)).toBe(true);
    expect(started.events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted']);
    expectErr(manager.startGame(room.code, 'p1'), 'NOT_IN_LOBBY');
  });

  it('restituisce ENGINE_ERROR se il motore lancia eccezioni', () => {
    const throwing: GameEngineApi = {
      ...createFakeEngine(),
      createGame() {
        throw new Error('motore non pronto');
      },
    };
    const manager = newManager({ engine: throwing });
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));
    const res = manager.startGame(room.code, 'p1');
    expectErr(res, 'ENGINE_ERROR');
    expect(room.status).toBe('lobby');
    expect(room.game).toBeNull();
  });

  it('assegna i token mancanti ai giocatori prima di avviare', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1', {}, 'wheelbarrow');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi', tokenId: 'boot' }));
    const started = must(manager.startGame(room.code, 'p1'));
    expect(started.room.players.map((p) => p.tokenId)).toEqual(['wheelbarrow', 'boot']);
    expect(started.room.game!.players.map((p) => p.tokenId)).toEqual(['wheelbarrow', 'boot']);
  });

  it('esegue il flusso completo: carta, acquisto, asta, fallimento e fine partita', () => {
    const summaries: MatchSummary[] = [];
    const manager = newManager({ onMatchFinished: (summary) => summaries.push(summary) });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager);

    // Comando di un non attivo / fase sbagliata.
    expectErr(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }), 'NOT_YOUR_TURN');
    expectErr(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }), 'WRONG_PHASE');

    const roll = must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    expect(roll.state.phase).toBe('pending_card');
    expect(roll.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    const revealed = roll.events.find((e) => e.type === 'CardRevealed')!;
    expect(revealed.type === 'CardRevealed' && revealed.text).toContain(hostId);

    // Anche l'avversario vede la carta pendente completa e l'evento CardRevealed.
    const publicView = manager.viewForRoom(roll.room, guestId)!;
    expect(publicView.pendingCard).toEqual(roll.state.pendingCard);
    expect(publicView.pendingCard).toMatchObject({
      playerId: hostId,
      cardId: 'ch-01',
      text: expect.stringContaining(hostId),
      effect: { type: 'collect', amount: 50 },
    });
    expect(JSON.stringify(publicView)).toContain(hostId);
    expect(manager.snapshotEvents(roll.room, guestId).some((e) => e.type === 'CardRevealed')).toBe(true);
    expect(manager.snapshotEvents(roll.room, hostId).some((e) => e.type === 'CardRevealed')).toBe(true);

    const resolved = must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    expect(resolved.state.phase).toBe('awaiting_end_turn');
    expect(resolved.state.players[0]!.cash).toBe(DEFAULT_ROOM_SETTINGS.startingCash + 50);

    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    expect(manager.get(code)!.game!.phase).toBe('pending_purchase');
    const auctionStarted = must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' }));
    expect(auctionStarted.state.phase).toBe('auction');
    expect(auctionStarted.state.auction!.activeBidders).toEqual([hostId, guestId]);

    // Asta: offerta dell'host, passo dell'avversario, chiusura.
    expectErr(manager.applyGameCommand(code, guestId, { type: 'PLACE_BID', amount: 5 }), 'BID_TOO_LOW');
    const bid = must(manager.applyGameCommand(code, hostId, { type: 'PLACE_BID', amount: 10 }));
    expect(bid.state.auction).toMatchObject({ highestBid: 10, highestBidder: hostId, minBid: 11 });
    expectErr(manager.applyGameCommand(code, hostId, { type: 'PASS_BID' }), 'CANNOT_PASS_AS_HIGHEST');
    const passed = must(manager.applyGameCommand(code, guestId, { type: 'PASS_BID' }));
    expect(passed.state.phase).toBe('awaiting_end_turn');
    expect(passed.events.map((e) => e.type)).toEqual(['BidPassed', 'AuctionEnded', 'MoneyTransferred', 'PropertyBought']);
    expect(passed.state.properties[3]).toMatchObject({ owner: hostId, houses: 0, mortgaged: false });
    expect(passed.state.players.find((p) => p.id === hostId)!.cash).toBe(DEFAULT_ROOM_SETTINGS.startingCash + 50 - 10);

    // Turno dell'host: atterra su un'altra proprietà e la compra.
    must(manager.applyGameCommand(code, guestId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    const bought = must(manager.applyGameCommand(code, hostId, { type: 'BUY_PROPERTY' }));
    expect(bought.state.properties[4]).toMatchObject({ owner: hostId });
    expect(bought.state.players.find((p) => p.id === hostId)!.cash).toBe(DEFAULT_ROOM_SETTINGS.startingCash + 50 - 10 - 60);

    // Turno del guest: atterra su casella neutra e dichiara fallimento (scorciatoia del motore finto).
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    expect(summaries).toHaveLength(0);
    const over = must(manager.applyGameCommand(code, guestId, { type: 'DECLARE_BANKRUPTCY' }));
    expect(over.finished).toBe(true);
    expect(over.state.phase).toBe('game_over');
    expect(over.events.map((e) => e.type)).toEqual(['Bankrupt', 'GameEnded']);
    expect(over.room.status).toBe('finished');
    expect(over.room.paused).toBe(false);
    expect(over.room.finishedAt).toBeTypeOf('number');

    expect(summaries).toHaveLength(1);
    const summary = summaries[0]!;
    expect(summary.id).toBe(over.state.gameId);
    expect(summary.themeId).toBe('classic');
    expect(summary.players).toHaveLength(2);
    const hostSummary = summary.players.find((p) => p.playerId === hostId)!;
    const guestSummary = summary.players.find((p) => p.playerId === guestId)!;
    expect(hostSummary.name).toBe('Mario');
    expect(hostSummary.tokenId).toBe(TOKEN_IDS[0]);
    expect(hostSummary.cash).toBe(DEFAULT_ROOM_SETTINGS.startingCash + 50 - 10 - 60);
    expect(hostSummary.netWorth).toBe(hostSummary.cash + 60 + 60);
    expect(hostSummary.winner).toBe(true);
    expect(guestSummary.cash).toBe(0);
    expect(guestSummary.winner).toBe(false);

    // A partita finita non si accettano altri comandi di gioco.
    expectErr(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }), 'NOT_PLAYING');
    expectErr(manager.applyGameCommand(code, 'estraneo', { type: 'ROLL_DICE' }), 'NOT_IN_ROOM');
  });

  it('in pausa blocca i comandi finché l\'host non riprende', () => {
    const manager = newManager();
    const { code, hostId, guestId } = startTwoPlayerRoom(manager);
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));

    expectErr(manager.pause(code, guestId, true), 'NOT_HOST');
    const paused = must(manager.pause(code, hostId, true));
    expect(paused.room.paused).toBe(true);
    expectErr(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }), 'ROOM_PAUSED');
    expectErr(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }), 'ROOM_PAUSED');
    // pausa idempotente
    expect(must(manager.pause(code, hostId, true)).room.paused).toBe(true);

    must(manager.pause(code, hostId, false));
    expect(must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' })).state.phase).toBe('awaiting_end_turn');
  });

  it('returnToLobby ripristina la lobby conservando giocatori e token', () => {
    const manager = newManager();
    const { code } = finishGameFlow(manager, 'p1', 'p2');
    const hostId = 'p1';
    const guestId = 'p2';
    expectErr(manager.returnToLobby(code, 'estraneo'), 'NOT_IN_ROOM');

    // Chiunque sia nella stanza può proporre la rivincita, non solo l'host.
    const back = must(manager.returnToLobby(code, 'p2')).room;
    expect(back.status).toBe('lobby');
    expect(back.game).toBeNull();
    expect(back.paused).toBe(false);
    expect(back.eventLog).toEqual([]);
    expect(back.matchRecorded).toBe(false);
    expect(back.finishedAt).toBeNull();
    expect(back.hostId).toBe(hostId);
    expect(back.players.map((p) => p.id)).toEqual([hostId, guestId]);
    expect(back.players.every((p) => !p.ready && p.tokenId !== null)).toBe(true);
    expect(back.players.map((p) => p.tokenId)).toEqual([TOKEN_IDS[0], TOKEN_IDS[1]]);

    // Si può avviare una nuova partita.
    const second = must(manager.startGame(code, hostId));
    expect(second.room.status).toBe('playing');
    expect(second.state.gameId).not.toBe('');
    expectErr(manager.returnToLobby(code, hostId), 'NOT_FINISHED');
  });
});

describe('RoomManager: timer automatici', () => {
  it('senza turnTimerSeconds non fa nulla', () => {
    const manager = newManager();
    const { code, hostId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 0 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps).toHaveLength(0);
    expect(res.room.game!.phase).toBe('pending_card');
  });

  it('pending_card: risolve la carta automaticamente', () => {
    const manager = newManager();
    const { code, hostId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps).toHaveLength(1);
    expect(res.steps[0]!.playerId).toBe(hostId);
    expect(res.steps[0]!.command).toEqual({ type: 'RESOLVE_CARD' });
    expect(res.steps[0]!.events.map((e) => e.type)).toEqual(['CardResolved', 'MoneyTransferred']);
    expect(res.finished).toBe(false);
    expect(res.room.game!.phase).toBe('awaiting_end_turn');
  });

  it('pending_purchase: rifiuta la proprietà; in asta passano tutti i non migliori offerenti', () => {
    const manager = newManager();
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15, auctionStartBid: 20 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    expect(manager.get(code)!.game!.phase).toBe('pending_purchase');

    const declined = must(manager.autoResolveTimeout(code));
    expect(declined.steps).toHaveLength(1);
    expect(declined.steps[0]).toMatchObject({ playerId: guestId, command: { type: 'DECLINE_PROPERTY' } });
    expect(declined.room.game!.phase).toBe('auction');
    expect(declined.room.game!.auction!.minBid).toBe(20);

    const auctionTimeout = must(manager.autoResolveTimeout(code));
    expect(auctionTimeout.steps.map((s) => [s.playerId, s.command.type])).toEqual([
      [hostId, 'PASS_BID'],
      [guestId, 'PASS_BID'],
    ]);
    expect(auctionTimeout.room.game!.phase).toBe('awaiting_end_turn');
    expect(auctionTimeout.room.game!.properties[3]).toBeUndefined();
    const ended = auctionTimeout.steps.flatMap((s) => s.events).find((e) => e.type === 'AuctionEnded');
    expect(ended).toMatchObject({ winnerId: null, amount: 0 });
  });

  it('asta con offerta: a scadenza passa solo chi non è il miglior offerente', () => {
    const manager = newManager();
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' }));
    must(manager.applyGameCommand(code, hostId, { type: 'PLACE_BID', amount: 30 }));

    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps.map((s) => [s.playerId, s.command.type])).toEqual([[guestId, 'PASS_BID']]);
    expect(res.room.game!.phase).toBe('awaiting_end_turn');
    expect(res.room.game!.properties[3]).toMatchObject({ owner: hostId });
    const events = res.steps.flatMap((s) => s.events);
    expect(events.find((e) => e.type === 'AuctionEnded')).toMatchObject({ winnerId: hostId, amount: 30 });
  });

  it('in pausa o a partita finita non esegue comandi automatici', () => {
    const manager = newManager();
    const { code, hostId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.pause(code, hostId, true));
    const paused = must(manager.autoResolveTimeout(code));
    expect(paused.steps).toHaveLength(0);
    expect(paused.room.game!.phase).toBe('pending_card');
    must(manager.pause(code, hostId, false));
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(1);
  });

  it('se il comando automatico fallisce lo ignora senza lanciare', () => {
    const base = createFakeEngine();
    const failing: GameEngineApi = {
      ...base,
      applyCommand(state, playerId, command, theme) {
        if (command.type === 'RESOLVE_CARD') return { ok: false, code: 'BOOM', message: 'errore simulato' };
        return base.applyCommand(state, playerId, command, theme);
      },
    };
    const manager = newManager({ engine: failing });
    const { code, hostId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps).toHaveLength(0);
    expect(res.room.game!.phase).toBe('pending_card');
    expectErr(manager.autoResolveTimeout('ZZZZZZ'), 'ROOM_NOT_FOUND');
  });
});

describe('RoomManager: disconnessioni, timer sospesi e asta offline', () => {
  it('pending_card: attivo offline sospende il timer; alla riconnessione riparte da capo', () => {
    let now = 1_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    expect(manager.get(code)!.game!.phase).toBe('pending_card');
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);

    // L'attivo si disconnette: nessun auto-resolve.
    manager.setConnected(code, hostId, false);
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    now += 60_000;
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    const blocked = must(manager.autoResolveTimeout(code));
    expect(blocked.steps).toHaveLength(0);
    expect(blocked.room.game!.phase).toBe('pending_card');
    expect(blocked.room.game!.pendingCard).not.toBeNull();

    // Rientro: il timer riparte da capo con il ritardo pieno.
    must(manager.joinRoom(hostId, { code }));
    const back = manager.get(code)!;
    expect(back.players.find((p) => p.id === hostId)!.connected).toBe(true);
    expect(timerDelayFor(back, now)).toBe(15_000);
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(1);
    expect(manager.get(code)!.game!.phase).toBe('awaiting_end_turn');
  });

  it('pending_purchase: attivo offline sospende l\'auto-rifiuto e riprende alla riconnessione', () => {
    let now = 2_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', {
      turnTimerSeconds: 15,
      auctionStartBid: 20,
    });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    expect(manager.get(code)!.game!.phase).toBe('pending_purchase');
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);

    manager.setConnected(code, guestId, false);
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    now += 45_000;
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    expect(manager.get(code)!.game!.phase).toBe('pending_purchase');

    must(manager.joinRoom(guestId, { code }));
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);
    const declined = must(manager.autoResolveTimeout(code));
    expect(declined.steps).toHaveLength(1);
    expect(declined.steps[0]).toMatchObject({ playerId: guestId, command: { type: 'DECLINE_PROPERTY' } });
    expect(declined.room.game!.phase).toBe('auction');
    expect(declined.room.game!.auction!.minBid).toBe(20);
  });

  it('tutti offline: nessun timer scatta; alla prima riconnessione i timer necessari ripartono', () => {
    let now = 3_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);

    manager.setConnected(code, hostId, false);
    manager.setConnected(code, guestId, false);
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    now += 120_000;
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    const frozen = must(manager.autoResolveTimeout(code));
    expect(frozen.steps).toHaveLength(0);
    expect(frozen.room.game!.phase).toBe('pending_card');

    // Rientra prima il non attivo: la stanza si scongela ma l'attivo è ancora offline.
    must(manager.joinRoom(guestId, { code }));
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    expect(manager.get(code)!.game!.phase).toBe('pending_card');
    now += 60_000;

    // Rientra l'attivo: timer ripianificato da capo.
    must(manager.joinRoom(hostId, { code }));
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(1);
  });

  it('asta: l\'offerente offline non-highest passa dopo 30s e, una volta passato, non rientra', () => {
    let now = 4_000_000;
    const manager = newManager({ now: () => now });
    const room = createRoom(manager, 'p1', { turnTimerSeconds: 15, auctionStartBid: 10 });
    const code = room.code;
    must(manager.joinRoom('p2', { code, name: 'Luigi' }));
    must(manager.joinRoom('p3', { code, name: 'Peach' }));
    must(manager.startGame(code, 'p1'));
    must(manager.applyGameCommand(code, 'p1', { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, 'p1', { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, 'p1', { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, 'p2', { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, 'p2', { type: 'DECLINE_PROPERTY' }));
    must(manager.applyGameCommand(code, 'p1', { type: 'PLACE_BID', amount: 10 }));
    expect(manager.get(code)!.game!.auction).toMatchObject({
      highestBidder: 'p1',
      activeBidders: ['p1', 'p2', 'p3'],
    });

    // p2 offline a t0, p3 offline a t0+20s; l'highest p1 è connesso.
    const t0 = now;
    manager.setConnected(code, 'p2', false);
    now = t0 + 20_000;
    manager.setConnected(code, 'p3', false);
    expect(timerDelayFor(manager.get(code)!, now)).toBe(10_000);

    now = t0 + 29_999;
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    expect(manager.get(code)!.game!.phase).toBe('auction');

    now = t0 + 30_000;
    const passedP2 = must(manager.autoResolveTimeout(code));
    expect(passedP2.steps.map((s) => [s.playerId, s.command.type])).toEqual([['p2', 'PASS_BID']]);
    expect(passedP2.room.game!.phase).toBe('auction');
    expect(passedP2.room.game!.auction!.activeBidders).toEqual(['p1', 'p3']);
    expect(passedP2.room.game!.auction!.passed).toContain('p2');
    expect(timerDelayFor(passedP2.room, now)).toBe(20_000);

    // p2 rientra mentre l'asta è ancora aperta: è già passato e non rientra.
    now = t0 + 35_000;
    must(manager.joinRoom('p2', { code }));
    const rejoined = manager.get(code)!;
    expect(rejoined.players.find((p) => p.id === 'p2')!.connected).toBe(true);
    expect(rejoined.game!.phase).toBe('auction');
    expect(rejoined.game!.auction!.activeBidders).toEqual(['p1', 'p3']);
    expect(rejoined.game!.auction!.activeBidders).not.toContain('p2');
    expect(rejoined.game!.auction!.passed).toContain('p2');

    // p3 passa a t0+50s: asta chiusa a favore di p1.
    now = t0 + 50_000;
    const passedP3 = must(manager.autoResolveTimeout(code));
    expect(passedP3.steps.map((s) => [s.playerId, s.command.type])).toEqual([['p3', 'PASS_BID']]);
    expect(passedP3.room.game!.phase).toBe('awaiting_end_turn');
    expect(passedP3.room.game!.properties[3]).toMatchObject({ owner: 'p1' });
  });

  it('asta: se il highest è offline l\'asta attende il rientro e riprende dopo la riconnessione', () => {
    let now = 5_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', {
      turnTimerSeconds: 15,
      auctionStartBid: 10,
    });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' }));
    must(manager.applyGameCommand(code, hostId, { type: 'PLACE_BID', amount: 10 }));
    expect(manager.get(code)!.game!.auction!.highestBidder).toBe(hostId);

    manager.setConnected(code, hostId, false);
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    now += 60_000;
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    const waiting = must(manager.autoResolveTimeout(code));
    expect(waiting.steps).toHaveLength(0);
    expect(waiting.room.game!.phase).toBe('auction');
    expect(waiting.room.game!.auction!.highestBidder).toBe(hostId);
    expect(waiting.room.game!.auction!.activeBidders).toEqual([hostId, guestId]);

    // L'host rientra: il timer dell'asta riparte da capo e alla scadenza il guest passa.
    must(manager.joinRoom(hostId, { code }));
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);
    const resolved = must(manager.autoResolveTimeout(code));
    expect(resolved.steps.map((s) => [s.playerId, s.command.type])).toEqual([[guestId, 'PASS_BID']]);
    expect(resolved.room.game!.phase).toBe('awaiting_end_turn');
    expect(resolved.room.game!.properties[3]).toMatchObject({ owner: hostId });
  });

  it('asta: un rilancio dopo la disconnessione del highest ripensa il timer dell\'offline', () => {
    let now = 6_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', {
      turnTimerSeconds: 15,
      auctionStartBid: 10,
    });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' }));
    must(manager.applyGameCommand(code, hostId, { type: 'PLACE_BID', amount: 10 }));

    now += 5_000;
    manager.setConnected(code, hostId, false);
    const disconnectedAt = now;
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();

    // Il guest rilancia: l'host offline diventa non-highest e il suo timer viene ripensato.
    now = disconnectedAt + 10_000;
    must(manager.applyGameCommand(code, guestId, { type: 'PLACE_BID', amount: 20 }));
    const afterBid = manager.get(code)!;
    expect(afterBid.game!.auction).toMatchObject({ highestBidder: guestId, highestBid: 20 });
    expect(timerDelayFor(afterBid, now)).toBe(20_000);

    now = disconnectedAt + 29_999;
    expect(must(manager.autoResolveTimeout(code)).steps).toHaveLength(0);
    expect(manager.get(code)!.game!.phase).toBe('auction');

    now = disconnectedAt + 30_000;
    const passed = must(manager.autoResolveTimeout(code));
    expect(passed.steps.map((s) => [s.playerId, s.command.type])).toEqual([[hostId, 'PASS_BID']]);
    expect(passed.room.game!.phase).toBe('awaiting_end_turn');
    expect(passed.room.game!.properties[3]).toMatchObject({ owner: guestId });
  });

  it('asta: un offerente offline unico rimasto non viene auto-passato', () => {
    let now = 7_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', {
      turnTimerSeconds: 15,
      auctionStartBid: 10,
    });
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, hostId, { type: 'RESOLVE_CARD' }));
    must(manager.applyGameCommand(code, hostId, { type: 'END_TURN' }));
    must(manager.applyGameCommand(code, guestId, { type: 'ROLL_DICE' }));
    must(manager.applyGameCommand(code, guestId, { type: 'DECLINE_PROPERTY' }));
    // L'host passa: rimane solo il guest (senza highest).
    must(manager.applyGameCommand(code, hostId, { type: 'PASS_BID' }));
    expect(manager.get(code)!.game!.auction!.activeBidders).toEqual([guestId]);

    manager.setConnected(code, guestId, false);
    expect(timerDelayFor(manager.get(code)!, now)).toBeNull();
    now += OFFLINE_AUCTION_PASS_MS * 2;
    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps).toHaveLength(0);
    expect(res.room.game!.phase).toBe('auction');
    expect(res.room.game!.auction!.activeBidders).toEqual([guestId]);

    // Al rientro torna il timer di turno.
    must(manager.joinRoom(guestId, { code }));
    expect(timerDelayFor(manager.get(code)!, now)).toBe(15_000);
  });

  it('non auto-accetta scambi né dichiara bancarotta: debiti e scambi restano in attesa', () => {
    let now = 8_000_000;
    const manager = newManager({ now: () => now });
    const { code, hostId, guestId } = startTwoPlayerRoom(manager, 'p1', 'p2', { turnTimerSeconds: 15 });
    const room = manager.get(code)!;
    room.game!.phase = 'pending_debt';
    room.game!.debt = { debtorId: hostId, creditorId: guestId, amount: 120, reason: 'rent' };
    room.game!.trades = [
      {
        id: 'trade-1',
        fromPlayerId: hostId,
        toPlayerId: guestId,
        give: { cash: 10, propertyIds: [], jailCards: 0 },
        receive: { cash: 0, propertyIds: [], jailCards: 0 },
      },
    ];

    expect(timerDelayFor(room, now)).toBeNull();
    now += 120_000;
    const res = must(manager.autoResolveTimeout(code));
    expect(res.steps).toHaveLength(0);
    const after = manager.get(code)!;
    expect(after.game!.phase).toBe('pending_debt');
    expect(after.game!.debt).toMatchObject({ debtorId: hostId, creditorId: guestId, amount: 120 });
    expect(after.game!.trades).toHaveLength(1);
    expect(after.game!.trades[0]!.id).toBe('trade-1');
    expect(after.game!.players.find((p) => p.id === hostId)!.bankrupt).toBe(false);
    expect(after.game!.players.find((p) => p.id === hostId)!.cash).toBe(DEFAULT_ROOM_SETTINGS.startingCash);
  });
});

describe('RoomManager: host delegato in partita', () => {
  it('in lobby l\'host disconnesso resta host; in partita delega al primo connesso e lo restituisce', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    const code = room.code;
    must(manager.joinRoom('p2', { code, name: 'Luigi' }));
    must(manager.joinRoom('p3', { code, name: 'Peach' }));

    // In lobby resta il comportamento attuale: l'host offline non viene sostituito.
    manager.setConnected(code, 'p1', false);
    expect(manager.get(code)!.hostId).toBe('p1');
    manager.setConnected(code, 'p1', true);

    must(manager.startGame(code, 'p1'));
    const changed = manager.setConnected(code, 'p1', false);
    expect(changed).not.toBeNull();
    let current = manager.get(code)!;
    expect(current.hostId).toBe('p2');
    expect(current.originalHostId).toBe('p1');
    expect(current.players.find((p) => p.id === 'p2')!.isHost).toBe(true);
    expect(current.players.find((p) => p.id === 'p1')!.isHost).toBe(false);

    // L'host delegato può mettere in pausa; gli altri no.
    expect(must(manager.pause(code, 'p2', true)).room.paused).toBe(true);
    expectErr(manager.pause(code, 'p3', true), 'NOT_HOST');
    must(manager.pause(code, 'p2', false));

    // Se anche il delegato si disconnette, l'host passa al successivo in ordine di posto.
    manager.setConnected(code, 'p2', false);
    expect(manager.get(code)!.hostId).toBe('p3');
    // Rientra p2: è il primo connesso in ordine di posto.
    must(manager.joinRoom('p2', { code }));
    expect(manager.get(code)!.hostId).toBe('p2');

    // Rientra l'host originale: torna host.
    must(manager.joinRoom('p1', { code }));
    current = manager.get(code)!;
    expect(current.hostId).toBe('p1');
    expect(current.originalHostId).toBe('p1');
    expect(current.players.find((p) => p.id === 'p1')!.isHost).toBe(true);
    expect(current.players.find((p) => p.id === 'p2')!.isHost).toBe(false);
  });

  it('a partita finita l\'host delegato può usare returnToLobby e l\'host originale viene ripristinato', () => {
    const manager = newManager();
    const { code } = finishGameFlow(manager, 'p1', 'p2');
    manager.setConnected(code, 'p1', false);
    expect(manager.get(code)!.status).toBe('finished');
    expect(manager.get(code)!.hostId).toBe('p2');

    const back = must(manager.returnToLobby(code, 'p2')).room;
    expect(back.status).toBe('lobby');
    expect(back.hostId).toBe('p1');
    expect(back.originalHostId).toBe('p1');
    expect(back.players.find((p) => p.id === 'p1')!.isHost).toBe(true);
    expect(back.players.find((p) => p.id === 'p2')!.isHost).toBe(false);
  });
});

describe('RoomManager: snapshot, viste pubbliche e campi interni', () => {
  it('snapshotEvents restituisce a tutti gli ultimi 25 eventi, CardRevealed incluso', () => {
    const manager = newManager();
    const room = createRoom(manager, 'p1');
    must(manager.joinRoom('p2', { code: room.code, name: 'Luigi' }));

    const events: GameEvent[] = [];
    for (let i = 1; i <= 40; i++) {
      if (i === 38) {
        events.push({
          seq: i,
          type: 'CardRevealed',
          playerId: 'p2',
          deck: 'chance',
          cardId: 'ch-01',
          text: 'segreto',
          effect: { type: 'collect', amount: 50 },
        });
      } else {
        events.push({
          seq: i,
          type: 'MoneyTransferred',
          from: 'bank',
          to: 'pot',
          amount: i,
          reason: 'other',
        });
      }
    }
    room.eventLog = events;

    const forP1 = manager.snapshotEvents(room, 'p1');
    expect(forP1).toHaveLength(SNAPSHOT_EVENT_COUNT);
    expect(forP1).toHaveLength(25);
    // Nessun evento viene rimosso: si prendono sempre gli ultimi 25.
    expect(forP1[0]!.seq).toBe(16);
    expect(forP1[forP1.length - 1]!.seq).toBe(40);
    expect(forP1.some((e) => e.type === 'CardRevealed')).toBe(true);
    expect(forP1.find((e) => e.type === 'CardRevealed')).toMatchObject({
      seq: 38,
      playerId: 'p2',
      cardId: 'ch-01',
      text: 'segreto',
      effect: { type: 'collect', amount: 50 },
    });

    const forP2 = manager.snapshotEvents(room, 'p2');
    expect(forP2).toEqual(forP1);
    expect(forP2).toHaveLength(25);
    expect(forP2.some((e) => e.type === 'CardRevealed')).toBe(true);
  });

  it('toRoomState espone solo RoomPlayer pubblici, isHost coerente e game pubblico', () => {
    const manager = newManager();
    const { code, hostId, guestId } = startTwoPlayerRoom(manager);
    must(manager.applyGameCommand(code, hostId, { type: 'ROLL_DICE' }));
    const room = manager.get(code)!;

    const forGuest = manager.toRoomState(room, guestId);
    expect(Object.keys(forGuest).sort()).toEqual(
      ['code', 'createdAt', 'game', 'hostId', 'paused', 'players', 'settings', 'status', 'updatedAt'].sort(),
    );
    expect(forGuest.players.map((p) => Object.keys(p).sort())).toEqual([
      ['color', 'connected', 'id', 'isGuest', 'isHost', 'name', 'ready', 'tokenId'],
      ['color', 'connected', 'id', 'isGuest', 'isHost', 'name', 'ready', 'tokenId'],
    ]);
    expect(forGuest.players.find((p) => p.id === hostId)!.isHost).toBe(true);
    expect(forGuest.players.find((p) => p.id === guestId)!.isHost).toBe(false);
    expect(forGuest.settings).not.toBe(room.settings);
    expect(forGuest.game!.pendingCard).toMatchObject({
      playerId: hostId,
      cardId: 'ch-01',
      text: expect.stringContaining(hostId),
      effect: { type: 'collect', amount: 50 },
    });
    expect(JSON.stringify(forGuest.game!.pendingCard)).toContain(hostId);

    // Il GameView non deve mai contenere campi interni.
    const game = forGuest.game as unknown as Record<string, unknown>;
    for (const key of ['decks', 'rngState', 'resume', 'debtQueue']) {
      expect(key in game).toBe(false);
    }
    expect(manager.stateFor(code, hostId)!.game!.pendingCard!.text).toContain(hostId);
    expect(manager.stateFor('ZZZZZZ', hostId)).toBeNull();
  });
});

describe('RoomManager: persistenza SQLite e riavvio', () => {
  it('salva immediatamente e ricarica stanze e partite dopo un riavvio', () => {
    const dataDir = makeTempDir();
    try {
      const summaries: MatchSummary[] = [];
      const first = track(new RoomManager({ dataDir, engine: createFakeEngine(), onMatchFinished: (s) => summaries.push(s) }));
      const room = createRoom(first, 'p1');
      must(first.joinRoom('p2', { code: room.code, name: 'Luigi' }));
      must(first.startGame(room.code, 'p1'));
      must(first.applyGameCommand(room.code, 'p1', { type: 'ROLL_DICE' }));
      must(first.applyGameCommand(room.code, 'p1', { type: 'RESOLVE_CARD' }));
      const seqBefore = first.get(room.code)!.game!.seq;
      first.close();

      // Verifica diretta della tabella SQLite.
      const dbFile = path.join(dataDir, 'rooms.sqlite');
      const db = new DatabaseSync(dbFile);
      const row = db.prepare('SELECT code, data, updated_at FROM rooms WHERE code = ?').get(room.code) as
        | { code: string; data: string; updated_at: number }
        | undefined;
      db.close();
      expect(row).toBeDefined();
      expect(JSON.parse(row!.data).game.seq).toBe(seqBefore);

      // Riavvio: la stanza e la partita sono ancora presenti, i giocatori risultano disconnessi.
      const second = track(new RoomManager({ dataDir, engine: createFakeEngine(), onMatchFinished: (s) => summaries.push(s) }));
      const reloaded = second.get(room.code)!;
      expect(reloaded).toBeDefined();
      expect(reloaded.status).toBe('playing');
      expect(reloaded.game!.seq).toBe(seqBefore);
      expect(reloaded.game!.phase).toBe('awaiting_end_turn');
      expect(reloaded.settings).toEqual(DEFAULT_ROOM_SETTINGS);
      expect(reloaded.players.every((p) => p.connected === false)).toBe(true);
      expect(reloaded.eventLog.length).toBeGreaterThan(0);
      expect(reloaded.players.map((p) => p.name)).toEqual(['Mario', 'Luigi']);

      // Riconnessione dopo il riavvio: snapshot con gli ultimi eventi per tutti.
      const conn = must(second.joinRoom('p1', { code: room.code }));
      expect(conn.reconnected).toBe(true);
      expect(conn.player.connected).toBe(true);
      expect(second.snapshotEvents(reloaded, 'p2').some((e) => e.type === 'CardRevealed')).toBe(true);

      // Ripresa della partita e chiusura.
      must(second.applyGameCommand(room.code, 'p1', { type: 'END_TURN' }));
      must(second.applyGameCommand(room.code, 'p2', { type: 'ROLL_DICE' }));
      must(second.applyGameCommand(room.code, 'p2', { type: 'DECLINE_PROPERTY' }));
      must(second.applyGameCommand(room.code, 'p1', { type: 'PLACE_BID', amount: 10 }));
      must(second.applyGameCommand(room.code, 'p2', { type: 'PASS_BID' }));
      must(second.applyGameCommand(room.code, 'p2', { type: 'END_TURN' }));
      must(second.applyGameCommand(room.code, 'p1', { type: 'ROLL_DICE' }));
      must(second.applyGameCommand(room.code, 'p1', { type: 'BUY_PROPERTY' }));
      must(second.applyGameCommand(room.code, 'p1', { type: 'END_TURN' }));
      must(second.applyGameCommand(room.code, 'p2', { type: 'ROLL_DICE' }));
      const over = must(second.applyGameCommand(room.code, 'p2', { type: 'DECLARE_BANKRUPTCY' }));
      expect(over.finished).toBe(true);
      expect(summaries).toHaveLength(1);
      expect(second.get(room.code)!.matchRecorded).toBe(true);
      second.close();

      // Un ulteriore riavvio non duplica il salvataggio del risultato.
      const third = track(new RoomManager({ dataDir, engine: createFakeEngine(), onMatchFinished: (s) => summaries.push(s) }));
      expect(third.get(room.code)!.status).toBe('finished');
      expect(third.get(room.code)!.matchRecorded).toBe(true);
      expect(summaries).toHaveLength(1);
      must(third.returnToLobby(room.code, 'p1'));
      expect(third.get(room.code)!.matchRecorded).toBe(false);
    } finally {
      removeDir(dataDir);
    }
  });

  it('elimina le righe corrotte o non valide al caricamento', () => {
    const dataDir = makeTempDir();
    try {
      const first = track(new RoomManager({ dataDir, engine: createFakeEngine() }));
      const room = createRoom(first, 'p1');
      first.close();

      const db = new DatabaseSync(path.join(dataDir, 'rooms.sqlite'));
      db.prepare('INSERT INTO rooms (code, data, updated_at) VALUES (?, ?, ?)').run('BADBAD', '{non-json', 1);
      db.prepare('INSERT INTO rooms (code, data, updated_at) VALUES (?, ?, ?)').run('ZZZZZZ', JSON.stringify({ code: 'ZZZZZZ' }), 1);
      db.close();

      const second = track(new RoomManager({ dataDir, engine: createFakeEngine() }));
      expect(second.get(room.code)).toBeDefined();
      expect(second.count()).toBe(1);

      const check = new DatabaseSync(path.join(dataDir, 'rooms.sqlite'));
      const rows = check.prepare('SELECT code FROM rooms').all() as Array<{ code: string }>;
      check.close();
      expect(rows.map((r) => r.code)).toEqual([room.code]);
    } finally {
      removeDir(dataDir);
    }
  });
});

describe('RoomManager: pulizia stanze scadute', () => {
  it('rimuove lobby vuote da 30 minuti e stanze inattive da 7 giorni', () => {
    const t0 = 1_000_000_000;
    let now = t0;
    const manager = newManager({ now: () => now });

    // Lobby A: tutti disconnessi.
    const roomA = createRoom(manager, 'a1');
    manager.setConnected(roomA.code, 'a1', false);
    // Lobby B: host connesso.
    const roomB = createRoom(manager, 'b1');
    // Stanza C: partita finita.
    const { code: roomC } = finishGameFlow(manager, 'c1', 'c2');
    // Lobby D: host disconnesso ma con un secondo giocatore connesso.
    const roomD = createRoom(manager, 'd1');
    must(manager.joinRoom('d2', { code: roomD.code, name: 'Luigi' }));
    manager.setConnected(roomD.code, 'd1', false);

    now = t0 + LOBBY_EMPTY_TTL_MS - 1;
    expect(manager.cleanup()).toEqual([]);

    now = t0 + LOBBY_EMPTY_TTL_MS + 1;
    expect(manager.cleanup()).toEqual([roomA.code]);
    expect(manager.get(roomA.code)).toBeUndefined();
    expect(manager.get(roomB.code)).toBeDefined();
    expect(manager.get(roomD.code)).toBeDefined();
    expect(manager.get(roomC)).toBeDefined();

    // Lobby con qualcuno connesso: resta finché non scade il limite di inattività di 7 giorni.
    now = t0 + INACTIVE_TTL_MS - 1000;
    expect(manager.cleanup()).toEqual([]);

    now = t0 + INACTIVE_TTL_MS + 1;
    const removed = manager.cleanup().sort();
    expect(removed).toEqual([roomB.code, roomC, roomD.code].sort());
    expect(manager.count()).toBe(0);
  });
});
