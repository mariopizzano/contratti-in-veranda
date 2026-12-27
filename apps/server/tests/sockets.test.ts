import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type {
  GameEvent,
  GameUpdatePayload,
  MatchSummary,
  RoomState,
  SessionInfo,
} from '@monopoly/protocol';
import { recordMatchSummary, setMatchRecorder } from '../src/hooks.js';
import { OFFLINE_AUCTION_PASS_MS } from '../src/rooms.js';
import { KeyedCooldown } from '../src/sockets.js';
import type { GameEngineApi } from '../src/engine.js';
import { createFakeEngine } from './fakeEngine.js';
import {
  closeClient,
  collectEvents,
  connectClient,
  createRoom,
  emitAck,
  joinRoom,
  ManualScheduler,
  startTestServer,
  TestHttp,
  waitUntil,
  type EventLog,
  type TestClient,
  type TestServer,
} from './helpers.js';

let ts: TestServer;
let scheduler: ManualScheduler;
let clients: TestClient[] = [];

beforeEach(async () => {
  scheduler = new ManualScheduler();
  ts = await startTestServer({ engine: createFakeEngine(), scheduler });
});

afterEach(async () => {
  setMatchRecorder(null);
  for (const client of clients) await closeClient(client);
  clients = [];
  await ts.close();
});

interface Player {
  http: TestHttp;
  socket: TestClient;
  session: SessionInfo;
}

/** Crea un client HTTP (sessione ospite via cookie) e un socket autenticato con quel cookie. */
async function newPlayer(): Promise<Player> {
  const http = new TestHttp(ts.baseUrl);
  const session = await http.me();
  const socket = await connectClient(ts.baseUrl, http.cookie);
  clients.push(socket);
  return { http, socket, session };
}

interface StartedGame {
  a: Player;
  b: Player;
  code: string;
  aUpdates: EventLog<RoomState>;
  bUpdates: EventLog<RoomState>;
  aGame: EventLog<GameUpdatePayload>;
  bGame: EventLog<GameUpdatePayload>;
}

async function startTwoPlayerGame(settings: Record<string, unknown> = {}): Promise<StartedGame> {
  const a = await newPlayer();
  const b = await newPlayer();
  const created = await createRoom(a.socket, 'Mario', { settings });
  const code = created.code;
  const aUpdates = created.updates;
  const bUpdates = await joinRoom(b.socket, code, 'Luigi');
  await aUpdates.waitFor((r) => r.code === code && r.players.length === 2);
  const aGame = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
  const bGame = collectEvents<GameUpdatePayload>(b.socket, 'game:update');
  const started = await emitAck(a.socket, 'room:startGame');
  if (!started.ok) throw new Error(`room:startGame fallita: ${started.code} ${started.message}`);
  await aGame.waitFor((p) => p.reset === true);
  await bGame.waitFor((p) => p.reset === true);
  return { a, b, code, aUpdates, bUpdates, aGame, bGame };
}

function eventsOfType<T extends GameEvent['type']>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}

/* -------------------------------------------------------------------------- */
/*                          Creazione, ingresso, errori                       */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: creazione stanza e ingresso', () => {
  it('crea una stanza, notifica room:update e accetta ingressi con codice case-insensitive', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const created = await createRoom(a.socket, 'Mario', { settings: { maxPlayers: 3 } });
    expect(created.code).toMatch(/^[ABCDEFGHJKLMNPQRSTUVWXYZ23456789]{6}$/);

    const first = await created.updates.waitFor((r) => r.code === created.code);
    expect(first.status).toBe('lobby');
    expect(first.hostId).toBe(a.session.playerId);
    expect(first.players).toEqual([
      {
        id: a.session.playerId,
        name: 'Mario',
        tokenId: 'tophat',
        color: '#e5484d',
        isHost: true,
        ready: false,
        connected: true,
        isGuest: true,
      },
    ]);

    const bUpdates = collectEvents<RoomState>(b.socket, 'room:update');
    const joined = await emitAck<{ code: string }>(b.socket, 'room:join', {
      code: created.code.toLowerCase(),
      name: 'Luigi',
    });
    expect(joined).toEqual({ ok: true, data: { code: created.code } });
    const bRoom = await bUpdates.waitFor((r) => r.players.length === 2);
    expect(bRoom.players.map((p) => p.name)).toEqual(['Mario', 'Luigi']);
    expect(bRoom.players[1]).toMatchObject({ id: b.session.playerId, tokenId: 'car', isHost: false, ready: false });
    const aRoom = await created.updates.waitFor((r) => r.players.length === 2);
    expect(aRoom.players[1]!.name).toBe('Luigi');

    // Health conta le stanze attive.
    const health = await a.http.request('GET', '/api/health');
    expect((health.json as { rooms: number }).rooms).toBe(1);
  });

  it('valida nome, token, capienza e esistenza della stanza', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();

    const tooShort = await emitAck(a.socket, 'room:create', { name: 'A' });
    expect(tooShort).toMatchObject({ ok: false, code: 'INVALID_NAME' });
    const badSettings = await emitAck(a.socket, 'room:create', { name: 'Mario', settings: { startingCash: 501 } });
    expect(badSettings).toMatchObject({ ok: false, code: 'INVALID_SETTINGS' });
    const badToken = await emitAck(a.socket, 'room:create', { name: 'Mario', tokenId: 'dinosauro' });
    expect(badToken).toMatchObject({ ok: false, code: 'INVALID_TOKEN' });

    const created = await createRoom(a.socket, 'Mario', { settings: { maxPlayers: 3 } });
    await joinRoom(b.socket, created.code, 'Luigi', 'car');

    const dupName = await emitAck(c.socket, 'room:join', { code: created.code, name: 'luigi' });
    expect(dupName).toMatchObject({ ok: false, code: 'NAME_TAKEN' });
    const dupToken = await emitAck(c.socket, 'room:join', { code: created.code, name: 'Peach', tokenId: 'car' });
    expect(dupToken).toMatchObject({ ok: false, code: 'TOKEN_TAKEN' });
    const badName = await emitAck(c.socket, 'room:join', { code: created.code, name: 'x' });
    expect(badName).toMatchObject({ ok: false, code: 'INVALID_NAME' });
    const missing = await emitAck(c.socket, 'room:join', { code: 'ZZZZZZ', name: 'Peach' });
    expect(missing).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
    const invalidCode = await emitAck(c.socket, 'room:join', { code: 'abc', name: 'Peach' });
    expect(invalidCode).toMatchObject({ ok: false, code: 'INVALID_CODE' });
    const garbage = await emitAck(c.socket, 'room:join', null);
    expect(garbage).toMatchObject({ ok: false, code: 'INVALID_INPUT' });

    expect(await emitAck(c.socket, 'room:join', { code: created.code, name: 'Peach' })).toEqual({
      ok: true,
      data: { code: created.code },
    });
    const d = await newPlayer();
    const full = await emitAck(d.socket, 'room:join', { code: created.code, name: 'Toad' });
    expect(full).toMatchObject({ ok: false, code: 'ROOM_FULL' });
  });

  it('ogni socket sta in una sola stanza: creare o entrare altrove esce dalla precedente', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const first = await createRoom(a.socket, 'Mario');
    const bFirst = await joinRoom(b.socket, first.code, 'Luigi');
    await first.updates.waitFor((r) => r.players.length === 2);

    const second = await createRoom(b.socket, 'Luigi');
    expect(second.code).not.toBe(first.code);
    const afterLeave = await first.updates.waitFor((r) => r.players.length === 1);
    expect(afterLeave.players.map((p) => p.name)).toEqual(['Mario']);
    expect(bFirst.events.length).toBeGreaterThan(0);

    // Il vecchio socket di B non riceve più aggiornamenti della stanza precedente.
    const bUpdatesOld = collectEvents<RoomState>(b.socket, 'room:update');
    const aCreatesThird = await createRoom(a.socket, 'Mario');
    const moved = await emitAck<{ code: string }>(b.socket, 'room:join', { code: aCreatesThird.code, name: 'Bowie' });
    expect(moved.ok).toBe(true);
    await aCreatesThird.updates.waitFor((r) => r.players.length === 2);
    expect(bUpdatesOld.events.some((r) => r.code === second.code)).toBe(false);
  });
});

/* -------------------------------------------------------------------------- */
/*                     Impostazioni, token, ready, kick, host                 */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: aggiornamenti lobby, kick e host migration', () => {
  it('applica impostazioni validate solo dall\'host e fa broadcast', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();
    const created = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, created.code, 'Luigi');
    const cUpdates = await joinRoom(c.socket, created.code, 'Peach');
    await created.updates.waitFor((r) => r.players.length === 3);

    expect(await emitAck(b.socket, 'room:updateSettings', { settings: { startingCash: 2000 } })).toMatchObject({
      ok: false,
      code: 'NOT_HOST',
    });
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { startingCash: 1775 } })).toMatchObject({
      ok: false,
      code: 'INVALID_SETTINGS',
    });
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { turnTimerSeconds: 45 } })).toMatchObject({
      ok: false,
      code: 'INVALID_SETTINGS',
    });
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { maxPlayers: 2 } })).toMatchObject({
      ok: false,
      code: 'INVALID_SETTINGS',
    });
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { auction: 'si' } })).toMatchObject({
      ok: false,
      code: 'INVALID_SETTINGS',
    });
    expect(await emitAck(a.socket, 'room:updateSettings', {})).toMatchObject({ ok: false, code: 'INVALID_SETTINGS' });

    const ok = await emitAck(a.socket, 'room:updateSettings', {
      settings: { startingCash: 2000, themeId: 'cc', turnTimerSeconds: 30, freeParkingJackpot: true },
    });
    expect(ok).toEqual({ ok: true, data: undefined });
    const updated = await cUpdates.waitFor((r) => r.settings.startingCash === 2000);
    expect(updated.settings).toMatchObject({
      startingCash: 2000,
      themeId: 'cc',
      turnTimerSeconds: 30,
      freeParkingJackpot: true,
      maxPlayers: 6,
    });
    const forA = await created.updates.waitFor((r) => r.settings.startingCash === 2000);
    expect(forA.settings.themeId).toBe('cc');
  });

  it('gestisce token, ready, kick con notifica e uscita con host migration', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();
    const created = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, created.code, 'Luigi');
    const cUpdates = await joinRoom(c.socket, created.code, 'Peach');
    const room3 = await created.updates.waitFor((r) => r.players.length === 3);

    // Token
    expect(await emitAck(b.socket, 'room:chooseToken', { tokenId: 'tophat' })).toMatchObject({
      ok: false,
      code: 'TOKEN_TAKEN',
    });
    expect(await emitAck(b.socket, 'room:chooseToken', { tokenId: 'nope' })).toMatchObject({
      ok: false,
      code: 'INVALID_TOKEN',
    });
    expect(await emitAck(b.socket, 'room:chooseToken', { tokenId: 'iron' })).toEqual({ ok: true, data: undefined });
    const tokenRoom = await cUpdates.waitFor((r) => r.players.some((p) => p.id === b.session.playerId && p.tokenId === 'iron'));
    expect(tokenRoom.players.find((p) => p.id === b.session.playerId)!.tokenId).toBe('iron');

    // Ready
    expect(await emitAck(b.socket, 'room:setReady', { ready: true })).toEqual({ ok: true, data: undefined });
    expect(await emitAck(b.socket, 'room:setReady', { ready: 'si' })).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    const readyRoom = await cUpdates.waitFor((r) => r.players.some((p) => p.id === b.session.playerId && p.ready));
    expect(readyRoom.players.find((p) => p.id === b.session.playerId)!.ready).toBe(true);

    // Kick
    expect(await emitAck(c.socket, 'room:kickPlayer', { playerId: b.session.playerId })).toMatchObject({
      ok: false,
      code: 'NOT_HOST',
    });
    expect(await emitAck(a.socket, 'room:kickPlayer', { playerId: a.session.playerId })).toMatchObject({
      ok: false,
      code: 'INVALID_TARGET',
    });
    expect(await emitAck(a.socket, 'room:kickPlayer', { playerId: 'inesistente' })).toMatchObject({
      ok: false,
      code: 'PLAYER_NOT_FOUND',
    });
    const kicked = collectEvents<{ reason: string }>(b.socket, 'room:kicked');
    expect(await emitAck(a.socket, 'room:kickPlayer', { playerId: b.session.playerId })).toEqual({
      ok: true,
      data: undefined,
    });
    const kickNotice = await kicked.waitFor(() => true);
    expect(kickNotice.reason.length).toBeGreaterThan(0);
    const afterKick = await cUpdates.waitFor((r) => r.players.length === 2 && !r.players.some((p) => p.id === b.session.playerId));
    expect(afterKick.players.map((p) => p.name)).toEqual(['Mario', 'Peach']);
    expect(await emitAck(b.socket, 'room:setReady', { ready: false })).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(b.socket, 'room:leave')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });

    // L'host lascia: la stanza passa a Peach.
    expect(await emitAck(a.socket, 'room:leave')).toEqual({ ok: true, data: undefined });
    const migrated = await cUpdates.waitFor((r) => r.hostId === c.session.playerId);
    expect(migrated.players).toHaveLength(1);
    expect(migrated.players[0]).toMatchObject({ id: c.session.playerId, isHost: true });

    // Anche Peach lascia: la lobby si chiude e sparisce.
    expect(await emitAck(c.socket, 'room:leave')).toEqual({ ok: true, data: undefined });
    const health = await a.http.request('GET', '/api/health');
    expect((health.json as { rooms: number }).rooms).toBe(0);
    expect(room3.players).toHaveLength(3);
  });

  it('risponde NOT_IN_ROOM ai comandi che richiedono una stanza', async () => {
    const a = await newPlayer();
    expect(await emitAck(a.socket, 'room:leave')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:startGame')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:returnToLobby')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:pause', { paused: true })).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { auction: false } })).toMatchObject({
      ok: false,
      code: 'NOT_IN_ROOM',
    });
    expect(await emitAck(a.socket, 'room:chooseToken', { tokenId: 'car' })).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:setReady', { ready: true })).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'room:kickPlayer', { playerId: 'x' })).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toMatchObject({
      ok: false,
      code: 'NOT_IN_ROOM',
    });
  });
});

/* -------------------------------------------------------------------------- */
/*                      Partita completa, viste, pausa, fine                  */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: partita, viste pubbliche, pausa e fine partita', () => {
  it('avvia la partita, mostra carte pubbliche, gestisce pausa, asta e game_over', async () => {
    const summaries: MatchSummary[] = [];
    setMatchRecorder((summary) => {
      summaries.push(summary);
    });

    const a = await newPlayer();
    const b = await newPlayer();
    const created = await createRoom(a.socket, 'Mario', { settings: { maxPlayers: 2 } });
    const code = created.code;

    // Avvio con un solo giocatore.
    expect(await emitAck(a.socket, 'room:startGame')).toMatchObject({ ok: false, code: 'NOT_ENOUGH_PLAYERS' });
    expect(await emitAck(b.socket, 'room:join', { code, name: 'Luigi' })).toEqual({ ok: true, data: { code } });
    expect(await emitAck(b.socket, 'room:startGame')).toMatchObject({ ok: false, code: 'NOT_HOST' });

    const bUpdates = collectEvents<RoomState>(b.socket, 'room:update');
    const aGame = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    const bGame = collectEvents<GameUpdatePayload>(b.socket, 'game:update');
    const aUpdates = created.updates;

    expect(await emitAck(a.socket, 'room:startGame')).toEqual({ ok: true, data: undefined });

    // Snapshot iniziale reset:true per entrambi.
    const [aStart, bStart] = await Promise.all([
      aGame.waitFor((p) => p.reset === true),
      bGame.waitFor((p) => p.reset === true),
    ]);
    for (const payload of [aStart, bStart]) {
      expect(payload.game.phase).toBe('awaiting_roll');
      expect(payload.game.activePlayerId).toBe(a.session.playerId);
      expect(payload.events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted']);
      const raw = payload.game as unknown as Record<string, unknown>;
      for (const key of ['decks', 'rngState', 'resume', 'debtQueue']) expect(key in raw).toBe(false);
    }
    const playingRoom = await aUpdates.waitFor((r) => r.status === 'playing');
    expect(playingRoom.game!.phase).toBe('awaiting_roll');
    expect(playingRoom.settings.maxPlayers).toBe(2);
    await bUpdates.waitFor((r) => r.status === 'playing');

    // In partita le impostazioni non si toccano.
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { auction: false } })).toMatchObject({
      ok: false,
      code: 'NOT_IN_LOBBY',
    });

    // Lancio del giocatore attivo: pesca una carta visibile a tutti.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    const aRoll = await aGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    const bRoll = await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');

    const aRevealed = eventsOfType(aRoll.events, 'CardRevealed');
    expect(aRevealed).toHaveLength(1);
    expect(aRevealed[0]!.playerId).toBe(a.session.playerId);
    const secretText = aRevealed[0]!.text;
    expect(secretText).toContain(a.session.playerId);
    expect(aRoll.game.pendingCard).toMatchObject({ playerId: a.session.playerId, text: secretText });

    // B vede la carta completa e l'evento CardRevealed, come A.
    const bRevealed = eventsOfType(bRoll.events, 'CardRevealed');
    expect(bRevealed).toHaveLength(1);
    expect(bRevealed[0]).toMatchObject({
      playerId: a.session.playerId,
      cardId: 'ch-01',
      text: secretText,
      effect: { type: 'collect', amount: 50 },
    });
    expect(bRoll.events.map((e) => e.type)).toEqual(['DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
    expect(bRoll.game.pendingCard).toEqual(aRoll.game.pendingCard);
    expect(bRoll.game.pendingCard).toEqual({
      playerId: a.session.playerId,
      deck: 'chance',
      cardId: 'ch-01',
      text: secretText,
      effect: { type: 'collect', amount: 50 },
    });
    expect(JSON.stringify(bRoll)).toContain(secretText);
    const bCardRoom = await bUpdates.waitFor((r) => r.game?.phase === 'pending_card');
    expect(JSON.stringify(bCardRoom)).toContain(secretText);
    expect(bCardRoom.game!.pendingCard!.text).toBe(secretText);
    expect(bCardRoom.game!.pendingCard).toEqual(aRoll.game.pendingCard);
    const aCardRoom = await aUpdates.waitFor(
      (r) => r.status === 'playing' && typeof r.game?.pendingCard?.text === 'string',
    );
    expect(aCardRoom.game!.pendingCard!.text).toBe(secretText);

    // Comando di un giocatore non attivo.
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'RESOLVE_CARD' } })).toMatchObject({
      ok: false,
      code: 'NOT_YOUR_TURN',
    });

    // Pausa: solo l'host, blocca i comandi di gioco.
    expect(await emitAck(b.socket, 'room:pause', { paused: true })).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect(await emitAck(a.socket, 'room:pause', { paused: 'si' })).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(await emitAck(a.socket, 'room:pause', { paused: true })).toEqual({ ok: true, data: undefined });
    await bUpdates.waitFor((r) => r.paused === true);
    await aUpdates.waitFor((r) => r.paused === true);
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'RESOLVE_CARD' } })).toMatchObject({
      ok: false,
      code: 'ROOM_PAUSED',
    });
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toMatchObject({
      ok: false,
      code: 'ROOM_PAUSED',
    });
    expect(await emitAck(a.socket, 'room:pause', { paused: false })).toEqual({ ok: true, data: undefined });
    await bUpdates.waitFor((r) => r.paused === false);

    // Risoluzione carta: evento pubblico CardResolved per entrambi.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'RESOLVE_CARD' } })).toEqual({
      ok: true,
      data: undefined,
    });
    const bResolved = await bGame.waitFor(
      (p) => !p.reset && p.events.some((e) => e.type === 'CardResolved') && p.game.phase === 'awaiting_end_turn',
    );
    const resolvedEv = eventsOfType(bResolved.events, 'CardResolved')[0]!;
    expect(resolvedEv.text).toContain(a.session.playerId);
    expect(bResolved.game.players.find((p) => p.id === a.session.playerId)!.cash).toBe(1550);

    // Turno di B: rifiuta la proprietà, asta con offerta di A e passo di B.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'END_TURN' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.activePlayerId === b.session.playerId && p.game.phase === 'awaiting_roll');
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_purchase');
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'DECLINE_PROPERTY' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await aGame.waitFor((p) => !p.reset && p.game.phase === 'auction');
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 5 } })).toMatchObject({
      ok: false,
      code: 'BID_TOO_LOW',
    });
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 10 } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.auction?.highestBidder === a.session.playerId);
    // L'offerta respinta (5) non ha fatto partire la pausa; quella accettata (10) sì, e solo per A.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 20 } })).toMatchObject({
      ok: false,
      code: 'BID_COOLDOWN',
    });
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'PASS_BID' } })).toEqual({ ok: true, data: undefined });
    const bAfterAuction = await bGame.waitFor(
      (p) => !p.reset && p.game.phase === 'awaiting_end_turn' && p.game.properties[3]?.owner === a.session.playerId,
    );
    expect(bAfterAuction.events.map((e) => e.type)).toEqual([
      'BidPassed',
      'AuctionEnded',
      'MoneyTransferred',
      'PropertyBought',
    ]);

    // Turno di A: atterra sulla casella 4 e compra.
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'END_TURN' } })).toEqual({ ok: true, data: undefined });
    await aGame.waitFor((p) => !p.reset && p.game.activePlayerId === a.session.playerId && p.game.phase === 'awaiting_roll');
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
    await aGame.waitFor((p) => !p.reset && p.game.phase === 'pending_purchase' && p.game.pendingPurchase?.spaceIndex === 4);
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'BUY_PROPERTY' } })).toEqual({ ok: true, data: undefined });
    const aBought = await aGame.waitFor(
      (p) => !p.reset && p.game.phase === 'awaiting_end_turn' && p.game.properties[4]?.owner === a.session.playerId,
    );
    expect(aBought.game.players.find((p) => p.id === a.session.playerId)!.cash).toBe(1480);

    // Turno di B: atterra su casella neutra e fallisce → game_over.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'END_TURN' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.activePlayerId === b.session.playerId && p.game.phase === 'awaiting_roll');
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'awaiting_end_turn' && p.game.activePlayerId === b.session.playerId);
    expect(summaries).toHaveLength(0);
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'DECLARE_BANKRUPTCY' } })).toEqual({
      ok: true,
      data: undefined,
    });

    const [aOver, bOver] = await Promise.all([
      aGame.waitFor((p) => !p.reset && p.game.phase === 'game_over'),
      bGame.waitFor((p) => !p.reset && p.game.phase === 'game_over'),
    ]);
    for (const payload of [aOver, bOver]) {
      expect(payload.events.map((e) => e.type)).toEqual(['Bankrupt', 'GameEnded']);
      expect(payload.game.winnerId).toBe(a.session.playerId);
    }
    const finishedRoom = await bUpdates.waitFor((r) => r.status === 'finished');
    expect(finishedRoom.game!.phase).toBe('game_over');
    await aUpdates.waitFor((r) => r.status === 'finished');

    // Hook matchRecorder chiamato con il riepilogo corretto.
    expect(summaries).toHaveLength(1);
    const summary = summaries[0]!;
    expect(summary.id).toBe(aOver.game.gameId);
    expect(summary.themeId).toBe('classic');
    expect(typeof summary.finishedAt).toBe('number');
    expect(summary.players).toHaveLength(2);
    const winner = summary.players.find((p) => p.playerId === a.session.playerId)!;
    const loser = summary.players.find((p) => p.playerId === b.session.playerId)!;
    expect(winner).toMatchObject({ name: 'Mario', tokenId: 'tophat', cash: 1480, netWorth: 1600, winner: true });
    expect(loser).toMatchObject({ name: 'Luigi', tokenId: 'car', cash: 0, netWorth: 0, winner: false });

    // A partita finita: niente comandi, niente ingressi estranei, returnToLobby per chiunque sia nella stanza.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toMatchObject({
      ok: false,
      code: 'NOT_PLAYING',
    });
    const stranger = await newPlayer();
    expect(await emitAck(stranger.socket, 'room:join', { code, name: 'Estraneo' })).toMatchObject({
      ok: false,
      code: 'ROOM_FINISHED',
    });
    expect(await emitAck(stranger.socket, 'room:returnToLobby')).toMatchObject({ ok: false, code: 'NOT_IN_ROOM' });
    expect(await emitAck(b.socket, 'room:returnToLobby')).toEqual({ ok: true, data: undefined });
    const lobbyAgain = await bUpdates.waitFor((r) => r.status === 'lobby');
    expect(lobbyAgain.game).toBeNull();
    expect(lobbyAgain.players.map((p) => p.name)).toEqual(['Mario', 'Luigi']);
    expect(lobbyAgain.players.every((p) => p.ready === false)).toBe(true);
    expect(lobbyAgain.players.map((p) => p.tokenId)).toEqual(['tophat', 'car']);
    await aUpdates.waitFor((r) => r.status === 'lobby');

    // Nuova partita nella stessa stanza.
    const aGame2 = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    expect(await emitAck(a.socket, 'room:startGame')).toEqual({ ok: true, data: undefined });
    const newStart = await aGame2.waitFor((p) => p.reset === true);
    expect(newStart.game.gameId).not.toBe(aOver.game.gameId);
    expect(newStart.game.phase).toBe('awaiting_roll');
  });

  it('rifiuta comandi di gioco malformati con INVALID_COMMAND senza alterare lo stato', async () => {
    const game = await startTwoPlayerGame();
    const { a, code, aGame } = game;
    const seqBefore = aGame.last()!.game.seq;
    const updatedAtBefore = ts.server.rooms.get(code)!.updatedAt;

    const malformed: unknown[] = [
      { command: { type: 'TELEPORT' } },
      { command: {} },
      {},
      null,
      { command: { type: 'PLACE_BID', amount: '10' } },
      { command: { type: 'BUILD_HOUSE', spaceIndex: 99 } },
      { command: { type: 'PROPOSE_TRADE', toPlayerId: 'x', give: { cash: -1, propertyIds: [], jailCards: 0 }, receive: { cash: 0, propertyIds: [], jailCards: 0 } } },
    ];
    for (const input of malformed) {
      const res = await emitAck(a.socket, 'game:command', input);
      expect(res, JSON.stringify(input)).toMatchObject({ ok: false, code: 'INVALID_COMMAND' });
    }
    // Nessun evento né aggiornamento di stato prodotti.
    await new Promise((resolve) => setTimeout(resolve, 20));
    expect(ts.server.rooms.get(code)!.game!.seq).toBe(seqBefore);
    expect(ts.server.rooms.get(code)!.updatedAt).toBe(updatedAtBefore);
    expect(aGame.last()!.game.seq).toBe(seqBefore);
    expect(aGame.events.filter((p) => !p.reset)).toHaveLength(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                          Riconnessione e disconnessione                    */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: riconnessione e snapshot', () => {
  it('aggiorna connected, invia snapshot reset:true pubblico e conserva il nome', async () => {
    const game = await startTwoPlayerGame();
    const { a, b, code, bUpdates } = game;

    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    const bCard = await game.bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    const secret = eventsOfType(bCard.events, 'CardRevealed')[0]?.text ?? '';
    expect(secret).toContain(a.session.playerId);
    expect(bCard.game.pendingCard?.text).toBe(secret);

    // Disconnessione di A: B vede connected=false.
    await closeClient(a.socket);
    clients = clients.filter((c) => c !== a.socket);
    const bSeesOffline = await bUpdates.waitFor((r) =>
      r.players.some((p) => p.id === a.session.playerId && p.connected === false),
    );
    expect(bSeesOffline.players.find((p) => p.id === a.session.playerId)!.connected).toBe(false);

    // Riconnessione con lo stesso cookie e room:join senza nome.
    const aSocket2 = await connectClient(ts.baseUrl, a.http.cookie);
    clients.push(aSocket2);
    const aSnapshot = collectEvents<GameUpdatePayload>(aSocket2, 'game:update');
    const aUpdates2 = collectEvents<RoomState>(aSocket2, 'room:update');
    const rejoined = await emitAck<{ code: string }>(aSocket2, 'room:join', { code });
    expect(rejoined).toEqual({ ok: true, data: { code } });

    const snap = await aSnapshot.waitFor((p) => p.reset === true);
    expect(snap.game.phase).toBe('pending_card');
    expect(snap.game.pendingCard!.text).toContain(a.session.playerId);
    expect(eventsOfType(snap.events, 'CardRevealed')).toHaveLength(1);
    expect(snap.events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted', 'DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);

    const roomAfter = await aUpdates2.waitFor((r) => r.code === code);
    expect(roomAfter.players.find((p) => p.id === a.session.playerId)).toMatchObject({
      name: 'Mario',
      connected: true,
      isHost: true,
    });
    await bUpdates.waitFor((r) => r.players.some((p) => p.id === a.session.playerId && p.connected === true));

    // Un estraneo non può entrare in una partita in corso.
    const stranger = await newPlayer();
    expect(await emitAck(stranger.socket, 'room:join', { code, name: 'Estraneo' })).toMatchObject({
      ok: false,
      code: 'ROOM_IN_PROGRESS',
    });

    // Anche B può rientrare: il suo snapshot contiene la carta di A, ormai pubblica.
    await closeClient(b.socket);
    clients = clients.filter((c) => c !== b.socket);
    const bSocket2 = await connectClient(ts.baseUrl, b.http.cookie);
    clients.push(bSocket2);
    const bSnapshot = collectEvents<GameUpdatePayload>(bSocket2, 'game:update');
    expect(await emitAck(bSocket2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
    const bSnap = await bSnapshot.waitFor((p) => p.reset === true);
    expect(eventsOfType(bSnap.events, 'CardRevealed')).toHaveLength(1);
    expect(bSnap.game.pendingCard).toEqual(snap.game.pendingCard);
    expect(bSnap.game.pendingCard).toMatchObject({
      playerId: a.session.playerId,
      cardId: 'ch-01',
      text: secret,
      effect: { type: 'collect', amount: 50 },
    });
    expect(JSON.stringify(bSnap)).toContain('Carta segreta');
    expect(JSON.stringify(bSnap)).toContain(secret);
    expect(bSnap.events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted', 'DiceRolled', 'TokenMoved', 'CardDrawn', 'CardRevealed']);
  });

  it('in lobby la disconnessione mantiene il posto e il rientro ripristina connected', async () => {
    const a = await newPlayer();
    const b = await newPlayer();
    const created = await createRoom(a.socket, 'Mario');
    const bUpdates = await joinRoom(b.socket, created.code, 'Luigi');
    await created.updates.waitFor((r) => r.players.length === 2);

    await closeClient(b.socket);
    clients = clients.filter((c) => c !== b.socket);
    const offline = await created.updates.waitFor((r) => r.players.some((p) => p.id === b.session.playerId && !p.connected));
    expect(offline.players).toHaveLength(2);

    const b2 = await connectClient(ts.baseUrl, b.http.cookie);
    clients.push(b2);
    const bUpdates2 = collectEvents<RoomState>(b2, 'room:update');
    expect(await emitAck(b2, 'room:join', { code: created.code })).toEqual({ ok: true, data: { code: created.code } });
    const back = await bUpdates2.waitFor((r) => r.players.some((p) => p.id === b.session.playerId && p.connected));
    expect(back.players.find((p) => p.id === b.session.playerId)!.name).toBe('Luigi');
    await created.updates.waitFor((r) => r.players.every((p) => p.connected));
    expect(bUpdates.events.length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                                    Timer                                   */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: timer automatici', () => {
  it('senza turnTimerSeconds non pianifica timer', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 0 });
    expect(ts.server.timers.has(game.code)).toBe(false);
    expect(await emitAck(game.a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await game.aGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    expect(ts.server.timers.has(game.code)).toBe(false);
    scheduler.advance(120_000);
    expect(ts.server.timers.has(game.code)).toBe(false);
    expect(game.aGame.last()!.game.phase).toBe('pending_card');
  });

  it('auto-risolve carta, rifiuta acquisto, gestisce asta rinnovando il timer e si ferma in pausa', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 15 });
    const { a, b, code, aGame, bGame } = game;
    expect(ts.server.timers.has(code)).toBe(false);

    // A tira → pending_card → timer pianificato.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    expect(ts.server.timers.has(code)).toBe(true);

    // Pausa: il timer viene annullato e non succede nulla.
    expect(await emitAck(a.socket, 'room:pause', { paused: true })).toEqual({ ok: true, data: undefined });
    await game.bUpdates.waitFor((r) => r.paused === true);
    expect(ts.server.timers.has(code)).toBe(false);
    const bEventsBeforePause = bGame.events.length;
    scheduler.advance(60_000);
    expect(bGame.events.length).toBe(bEventsBeforePause);
    expect(bGame.last()!.game.phase).toBe('pending_card');

    // Ripresa: il timer riparte da capo.
    expect(await emitAck(a.socket, 'room:pause', { paused: false })).toEqual({ ok: true, data: undefined });
    await game.bUpdates.waitFor((r) => r.paused === false);
    expect(ts.server.timers.has(code)).toBe(true);
    scheduler.advance(14_999);
    expect(bGame.last()!.game.phase).toBe('pending_card');
    scheduler.advance(1);
    const autoResolved = await bGame.waitFor(
      (p) => !p.reset && p.events.some((e) => e.type === 'CardResolved') && p.game.phase === 'awaiting_end_turn',
    );
    expect(autoResolved.events.map((e) => e.type)).toEqual(['CardResolved', 'MoneyTransferred']);
    await aGame.waitFor((p) => !p.reset && p.game.phase === 'awaiting_end_turn');
    expect(ts.server.timers.has(code)).toBe(false);

    // Turno di B: tira → pending_purchase → a scadenza rifiuta → asta → timer per l'asta.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'END_TURN' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.activePlayerId === b.session.playerId && p.game.phase === 'awaiting_roll');
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_purchase');
    expect(ts.server.timers.has(code)).toBe(true);
    scheduler.advance(15_000);
    const autoDeclined = await bGame.waitFor((p) => !p.reset && p.game.phase === 'auction');
    expect(eventsOfType(autoDeclined.events, 'AuctionStarted')).toHaveLength(1);
    expect(ts.server.timers.has(code)).toBe(true);

    // Offerta di A: il timer dell'asta si rinnova.
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 10 } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.auction?.highestBidder === a.session.playerId);
    expect(ts.server.timers.has(code)).toBe(true);
    scheduler.advance(10_000);
    expect(bGame.last()!.game.phase).toBe('auction');
    scheduler.advance(5_000);
    const autoAuction = await bGame.waitFor(
      (p) => !p.reset && p.game.phase === 'awaiting_end_turn' && p.game.properties[3]?.owner === a.session.playerId,
    );
    expect(autoAuction.events.map((e) => e.type)).toEqual([
      'BidPassed',
      'AuctionEnded',
      'MoneyTransferred',
      'PropertyBought',
    ]);
    expect(eventsOfType(autoAuction.events, 'BidPassed')[0]!.playerId).toBe(b.session.playerId);
    expect(ts.server.timers.has(code)).toBe(false);
  });

  it('ignora i fallimenti dei comandi automatici senza bloccare il server', async () => {
    const base = createFakeEngine();
    const failing: GameEngineApi = {
      ...base,
      applyCommand(state, playerId, command, theme) {
        if (command.type === 'DECLINE_PROPERTY') return { ok: false, code: 'BOOM', message: 'errore simulato' };
        return base.applyCommand(state, playerId, command, theme);
      },
    };
    const ts2 = await startTestServer({ engine: failing, scheduler });
    const aHttp = new TestHttp(ts2.baseUrl);
    const aSession = await aHttp.me();
    const bHttp = new TestHttp(ts2.baseUrl);
    const bSession = await bHttp.me();
    const a = await connectClient(ts2.baseUrl, aHttp.cookie);
    const b = await connectClient(ts2.baseUrl, bHttp.cookie);
    clients.push(a, b);
    try {
      const created = await createRoom(a, 'Mario', { settings: { turnTimerSeconds: 15 } });
      await joinRoom(b, created.code, 'Luigi');
      await created.updates.waitFor((r) => r.players.length === 2);
      const bGame = collectEvents<GameUpdatePayload>(b, 'game:update');
      expect(await emitAck(a, 'room:startGame')).toEqual({ ok: true, data: undefined });
      await bGame.waitFor((p) => p.reset === true);
      expect(await emitAck(a, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
      await bGame.waitFor((p) => !p.reset && p.game.pendingCard !== null);
      scheduler.advance(15_000); // auto RESOLVE_CARD ok
      await bGame.waitFor((p) => !p.reset && p.game.phase === 'awaiting_end_turn');
      expect(await emitAck(a, 'game:command', { command: { type: 'END_TURN' } })).toEqual({ ok: true, data: undefined });
      await bGame.waitFor((p) => !p.reset && p.game.activePlayerId === bSession.playerId && p.game.phase === 'awaiting_roll');
      expect(await emitAck(b, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({ ok: true, data: undefined });
      await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_purchase');

      const eventsBefore = bGame.events.length;
      scheduler.advance(15_000); // auto DECLINE fallisce: nessun evento, nessun crash
      expect(bGame.events.length).toBe(eventsBefore);
      expect(ts2.server.rooms.get(created.code)!.game!.phase).toBe('pending_purchase');
      const health = await aHttp.request('GET', '/api/health');
      expect(health.status).toBe(200);
      expect(aSession.playerId).not.toBe(bSession.playerId);
    } finally {
      await closeClient(a);
      await closeClient(b);
      clients = clients.filter((c) => c !== a && c !== b);
      await ts2.close();
    }
  });
});

/* -------------------------------------------------------------------------- */
/*                    Disconnessioni, timer sospesi, host delegato            */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: politiche di disconnessione', () => {
  it('attivo offline sospende il timer; tutti offline congela la stanza; alla riconnessione riparte da capo', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 15 });
    const { a, b, code, bUpdates, bGame } = game;

    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    expect(ts.server.timers.has(code)).toBe(true);
    // Il timer era già a metà strada: alla riconnessione dovrà comunque ripartire da capo.
    scheduler.advance(10_000);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('pending_card');

    // A (attivo) si disconnette: il timer viene annullato e la carta resta sospesa.
    await closeClient(a.socket);
    clients = clients.filter((c) => c !== a.socket);
    await bUpdates.waitFor((r) => r.players.some((p) => p.id === a.session.playerId && !p.connected));
    expect(ts.server.timers.has(code)).toBe(false);
    scheduler.advance(60_000);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('pending_card');
    expect(bGame.last()!.game.phase).toBe('pending_card');

    // Anche B si disconnette: stanza congelata, nessun timer.
    await closeClient(b.socket);
    clients = clients.filter((c) => c !== b.socket);
    await waitUntil(
      () => ts.server.rooms.get(code)!.players.every((p) => !p.connected),
      3000,
      'tutti i giocatori offline',
    );
    expect(ts.server.timers.has(code)).toBe(false);
    scheduler.advance(60_000);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('pending_card');

    // Rientra prima il non attivo: la stanza si scongela ma la decisione dell'attivo resta sospesa.
    const b2 = await connectClient(ts.baseUrl, b.http.cookie);
    clients.push(b2);
    const b2Updates = collectEvents<RoomState>(b2, 'room:update');
    const b2Game = collectEvents<GameUpdatePayload>(b2, 'game:update');
    expect(await emitAck(b2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
    const bSnap = await b2Game.waitFor((p) => p.reset === true);
    expect(bSnap.game.phase).toBe('pending_card');
    expect(ts.server.timers.has(code)).toBe(false);
    scheduler.advance(60_000);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('pending_card');

    // Rientra l'attivo: il timer riparte da capo (15s pieni).
    const a2 = await connectClient(ts.baseUrl, a.http.cookie);
    clients.push(a2);
    const a2Game = collectEvents<GameUpdatePayload>(a2, 'game:update');
    expect(await emitAck(a2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
    await a2Game.waitFor((p) => p.reset === true);
    expect(ts.server.timers.has(code)).toBe(true);
    scheduler.advance(14_999);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('pending_card');
    scheduler.advance(1);
    const resolved = await b2Game.waitFor(
      (p) => !p.reset && p.events.some((e) => e.type === 'CardResolved') && p.game.phase === 'awaiting_end_turn',
    );
    expect(resolved.game.activePlayerId).toBe(a.session.playerId);
    expect(ts.server.timers.has(code)).toBe(false);
    const finalRoom = await b2Updates.waitFor((r) => r.players.every((p) => p.connected));
    expect(finalRoom.players.find((p) => p.id === a.session.playerId)!.connected).toBe(true);
  });

  async function enterAuction(game: StartedGame): Promise<void> {
    const { a, b, aGame, bGame } = game;
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'RESOLVE_CARD' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'awaiting_end_turn');
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'END_TURN' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor(
      (p) => !p.reset && p.game.activePlayerId === b.session.playerId && p.game.phase === 'awaiting_roll',
    );
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.phase === 'pending_purchase');
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'DECLINE_PROPERTY' } })).toEqual({
      ok: true,
      data: undefined,
    });
    await aGame.waitFor((p) => !p.reset && p.game.phase === 'auction');
  }

  it('asta: offerente offline non-highest viene passato dal timer dopo 30s', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 15, auctionStartBid: 10 });
    const { a, b, code, aUpdates, aGame, bGame } = game;
    await enterAuction(game);
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 10 } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.auction?.highestBidder === a.session.playerId);
    expect(ts.server.timers.has(code)).toBe(true);

    // B (non-highest) si disconnette: il timer dell'asta diventa quello dei 30s di disconnessione.
    await closeClient(b.socket);
    clients = clients.filter((c) => c !== b.socket);
    await aUpdates.waitFor((r) => r.players.some((p) => p.id === b.session.playerId && !p.connected));
    expect(ts.server.timers.has(code)).toBe(true);

    scheduler.advance(OFFLINE_AUCTION_PASS_MS - 1);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('auction');
    scheduler.advance(1);
    const finished = await aGame.waitFor(
      (p) =>
        !p.reset &&
        p.game.phase === 'awaiting_end_turn' &&
        p.game.properties[3]?.owner === a.session.playerId,
    );
    expect(eventsOfType(finished.events, 'BidPassed')[0]!.playerId).toBe(b.session.playerId);
    expect(finished.events.map((e) => e.type)).toEqual([
      'BidPassed',
      'AuctionEnded',
      'MoneyTransferred',
      'PropertyBought',
    ]);
    expect(ts.server.timers.has(code)).toBe(false);
  });

  it('asta: highest offline attende; un rilancio ripensa il timer dell\'offline che viene passato alla scadenza', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 15, auctionStartBid: 10 });
    const { a, b, code, bUpdates, bGame } = game;
    await enterAuction(game);
    expect(await emitAck(a.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 10 } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor((p) => !p.reset && p.game.auction?.highestBidder === a.session.playerId);

    // A è il miglior offerente e si disconnette: nessun timer, l'asta attende.
    await closeClient(a.socket);
    clients = clients.filter((c) => c !== a.socket);
    await bUpdates.waitFor((r) => r.players.some((p) => p.id === a.session.playerId && !p.connected));
    expect(ts.server.timers.has(code)).toBe(false);
    scheduler.advance(29_000);
    expect(ts.server.timers.has(code)).toBe(false);
    const waiting = ts.server.rooms.get(code)!;
    expect(waiting.game!.phase).toBe('auction');
    expect(waiting.game!.auction).toMatchObject({
      highestBidder: a.session.playerId,
      activeBidders: [a.session.playerId, b.session.playerId],
    });

    // B rilancia: A diventa offline non-highest, il timer viene ripensato (resta 1s sui 30s).
    expect(await emitAck(b.socket, 'game:command', { command: { type: 'PLACE_BID', amount: 20 } })).toEqual({
      ok: true,
      data: undefined,
    });
    await bGame.waitFor(
      (p) => !p.reset && p.game.auction?.highestBidder === b.session.playerId && p.game.auction.highestBid === 20,
    );
    expect(ts.server.timers.has(code)).toBe(true);
    scheduler.advance(999);
    expect(ts.server.rooms.get(code)!.game!.phase).toBe('auction');
    scheduler.advance(1);
    const finished = await bGame.waitFor(
      (p) => !p.reset && p.game.phase === 'awaiting_end_turn' && p.game.properties[3]?.owner === b.session.playerId,
    );
    expect(eventsOfType(finished.events, 'BidPassed')[0]!.playerId).toBe(a.session.playerId);
    expect(ts.server.timers.has(code)).toBe(false);
  });

  it('in partita l\'host delegato può usare room:pause e l\'host originale torna host al rientro', async () => {
    const game = await startTwoPlayerGame({ turnTimerSeconds: 0 });
    const { a, b, code, aUpdates, bUpdates } = game;

    await closeClient(a.socket);
    clients = clients.filter((c) => c !== a.socket);
    const delegated = await bUpdates.waitFor((r) => r.hostId === b.session.playerId);
    expect(delegated.players.find((p) => p.id === b.session.playerId)!.isHost).toBe(true);
    expect(delegated.players.find((p) => p.id === a.session.playerId)!.isHost).toBe(false);

    // L'host delegato può mettere in pausa e riprendere.
    expect(await emitAck(b.socket, 'room:pause', { paused: true })).toEqual({ ok: true, data: undefined });
    await bUpdates.waitFor((r) => r.paused === true);
    expect(await emitAck(b.socket, 'room:pause', { paused: false })).toEqual({ ok: true, data: undefined });
    await bUpdates.waitFor((r) => r.paused === false);

    // L'host originale rientra: hostId torna a lui e B non è più host.
    const a2 = await connectClient(ts.baseUrl, a.http.cookie);
    clients.push(a2);
    const a2Updates = collectEvents<RoomState>(a2, 'room:update');
    const a2Game = collectEvents<GameUpdatePayload>(a2, 'game:update');
    expect(await emitAck(a2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
    const restored = await a2Updates.waitFor((r) => r.code === code && r.hostId === a.session.playerId);
    expect(restored.players.find((p) => p.id === a.session.playerId)!.isHost).toBe(true);
    expect(restored.players.find((p) => p.id === b.session.playerId)!.isHost).toBe(false);
    const restoredSnapshot = await a2Game.waitFor((p) => p.reset === true);
    expect(restoredSnapshot.game.phase).toBe('awaiting_roll');
    await bUpdates.waitFor((r) => r.hostId === a.session.playerId);
    expect(await emitAck(b.socket, 'room:pause', { paused: true })).toMatchObject({
      ok: false,
      code: 'NOT_HOST',
    });
    expect(aUpdates.events.length).toBeGreaterThan(0);
  });
});

/* -------------------------------------------------------------------------- */
/*                         Rate limit e payload massimo                       */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: rate limit e payload massimo', () => {
  it('limita a 10 comandi di gioco al secondo per socket', async () => {
    const game = await startTwoPlayerGame();
    const { a, b } = game;
    for (let i = 0; i < 10; i++) {
      const res = await emitAck(a.socket, 'game:command', { command: { type: 'PAY_DEBT' } });
      expect(res).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
    }
    const limited = await emitAck(a.socket, 'game:command', { command: { type: 'PAY_DEBT' } });
    expect(limited).toMatchObject({ ok: false, code: 'RATE_LIMITED' });

    // Il limite è per socket: B non è influenzato.
    const other = await emitAck(b.socket, 'game:command', { command: { type: 'PAY_DEBT' } });
    expect(other).toMatchObject({ ok: false, code: 'WRONG_PHASE' });
  });

  it('limita a 5 creazioni stanza al minuto per IP', async () => {
    for (let i = 0; i < 5; i++) {
      const socket = await connectClient(ts.baseUrl);
      clients.push(socket);
      const res = await emitAck<{ code: string }>(socket, 'room:create', { name: `Host ${i}` });
      expect(res.ok).toBe(true);
    }
    const sixth = await connectClient(ts.baseUrl);
    clients.push(sixth);
    const res = await emitAck(sixth, 'room:create', { name: 'Host 6' });
    expect(res).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
  });

  it('rifiuta payload oltre 16 KB con PAYLOAD_TOO_LARGE senza chiudere il socket', async () => {
    const a = await newPlayer();
    const huge = 'x'.repeat(20 * 1024);

    expect(await emitAck(a.socket, 'room:create', { name: 'Mario', padding: huge })).toMatchObject({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
    });
    expect(await emitAck(a.socket, 'room:join', { code: 'ABCDEF', name: 'Mario', padding: huge })).toMatchObject({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
    });
    expect(await emitAck(a.socket, 'session:updateName', { name: 'Mario', padding: huge })).toMatchObject({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
    });
    const created = await createRoom(a.socket, 'Mario');
    expect(created.code).toMatch(/^[A-Z2-9]{6}$/);
    expect(await emitAck(a.socket, 'room:updateSettings', { settings: { startingCash: 2000 }, padding: huge })).toMatchObject({
      ok: false,
      code: 'PAYLOAD_TOO_LARGE',
    });
    expect(a.socket.connected).toBe(true);

    const game = await startTwoPlayerGame();
    expect(
      await emitAck(game.a.socket, 'game:command', { command: { type: 'ROLL_DICE' }, padding: huge }),
    ).toMatchObject({ ok: false, code: 'PAYLOAD_TOO_LARGE' });
    expect(
      await emitAck(game.a.socket, 'game:command', {
        command: {
          type: 'PROPOSE_TRADE',
          toPlayerId: 'x',
          give: { cash: 0, propertyIds: [], jailCards: 0 },
          receive: { cash: 0, propertyIds: [], jailCards: 0 },
          note: huge,
        },
      }),
    ).toMatchObject({ ok: false, code: 'PAYLOAD_TOO_LARGE' });
    expect(game.a.socket.connected).toBe(true);

    const health = await a.http.request('GET', '/api/health');
    expect((health.json as { rooms: number }).rooms).toBe(2);
  });
});

/* -------------------------------------------------------------------------- */
/*                             Nome sessione e hook                           */
/* -------------------------------------------------------------------------- */

describe('Socket.IO: session:updateName e uso del nome sessione', () => {
  it('aggiorna il nome della sessione (visibile anche via HTTP) e lo usa per il join senza nome', async () => {
    const a = await newPlayer();
    const res = await emitAck<{ name: string }>(a.socket, 'session:updateName', { name: '  Lucia  ' });
    expect(res).toEqual({ ok: true, data: { name: 'Lucia' } });
    expect((await a.http.me()).name).toBe('Lucia');

    expect(await emitAck(a.socket, 'session:updateName', { name: 'L' })).toMatchObject({
      ok: false,
      code: 'INVALID_NAME',
    });
    expect(await emitAck(a.socket, 'session:updateName', { name: 'x'.repeat(21) })).toMatchObject({
      ok: false,
      code: 'INVALID_NAME',
    });
    expect(await emitAck(a.socket, 'session:updateName', {})).toMatchObject({ ok: false, code: 'INVALID_NAME' });
    expect(await emitAck(a.socket, 'session:updateName', null)).toMatchObject({ ok: false, code: 'INVALID_NAME' });
    expect((await a.http.me()).name).toBe('Lucia');

    // Un secondo client crea la stanza; Lucia entra senza indicare il nome → usa quello di sessione.
    const b = await newPlayer();
    const created = await createRoom(b.socket, 'Marco');
    const aUpdates = collectEvents<RoomState>(a.socket, 'room:update');
    expect(await emitAck<{ code: string }>(a.socket, 'room:join', { code: created.code })).toEqual({
      ok: true,
      data: { code: created.code },
    });
    const joined = await aUpdates.waitFor((r) => r.players.length === 2);
    expect(joined.players.find((p) => p.id === a.session.playerId)!.name).toBe('Lucia');
  });

  it('senza cookie il socket ottiene una sessione effimera con nome di default', async () => {
    const socket = await connectClient(ts.baseUrl);
    clients.push(socket);
    const res = await emitAck<{ code: string }>(socket, 'room:create', { name: 'Ospite' });
    expect(res.ok).toBe(true);
  });
});

describe('hook matchRecorder', () => {
  it('logga e ignora errori sincroni o asincroni del registratore', async () => {
    const warnings: unknown[] = [];
    const logger = { warn: (obj: unknown) => warnings.push(obj) };
    const summary: MatchSummary = {
      id: 'match-1',
      themeId: 'classic',
      finishedAt: 1,
      players: [],
    };

    setMatchRecorder(() => {
      throw new Error('db giù');
    });
    expect(() => recordMatchSummary(summary, logger)).not.toThrow();
    expect(warnings).toHaveLength(1);

    setMatchRecorder(async () => {
      throw new Error('timeout db');
    });
    recordMatchSummary(summary, logger);
    await new Promise((resolve) => setTimeout(resolve, 10));
    expect(warnings).toHaveLength(2);

    let received: MatchSummary | null = null;
    setMatchRecorder((s) => {
      received = s;
    });
    recordMatchSummary(summary, logger);
    expect(received).toEqual(summary);
    setMatchRecorder(null);
    recordMatchSummary(summary, logger);
    expect(warnings).toHaveLength(2);
  });
});

describe('KeyedCooldown (pausa fra offerte)', () => {
  it('blocca la stessa chiave fino alla scadenza e lascia libere le altre', () => {
    const cooldown = new KeyedCooldown(2000);
    expect(cooldown.remaining('R:a', 1000)).toBe(0);
    cooldown.mark('R:a', 1000);
    expect(cooldown.remaining('R:a', 1500)).toBe(1500);
    expect(cooldown.remaining('R:b', 1500)).toBe(0);
    expect(cooldown.remaining('R:a', 3000)).toBe(0);
  });

  it('oltre il limite di chiavi elimina solo quelle scadute', () => {
    const cooldown = new KeyedCooldown(2000, 1);
    cooldown.mark('vecchia', 0);
    cooldown.mark('recente', 1900);
    cooldown.mark('nuova', 2500);
    expect(cooldown.remaining('recente', 2500)).toBe(1400);
    expect(cooldown.remaining('nuova', 2500)).toBe(2000);
  });
});
