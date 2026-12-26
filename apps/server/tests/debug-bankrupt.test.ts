import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GameUpdatePayload, SessionInfo } from '@monopoly/protocol';
import {
  closeClient,
  collectEvents,
  connectClient,
  createRoom,
  emitAck,
  joinRoom,
  startTestServer,
  TestHttp,
  type EventLog,
  type TestClient,
  type TestServer,
} from './helpers.js';

interface Player {
  http: TestHttp;
  socket: TestClient;
  session: SessionInfo;
}

describe('DEBUG_DICE: bancarotta forzata dall\'host/console', () => {
  let ts: TestServer;
  let clients: TestClient[] = [];

  beforeEach(async () => {
    ts = await startTestServer({ debugDice: true });
    clients = [];
  });

  afterEach(async () => {
    for (const client of clients) await closeClient(client);
    await ts.close();
  });

  async function newPlayer(): Promise<Player> {
    const http = new TestHttp(ts.baseUrl);
    const session = await http.me();
    const socket = await connectClient(ts.baseUrl, http.cookie);
    clients.push(socket);
    return { http, socket, session };
  }

  async function startThreePlayerGame(): Promise<{
    a: Player;
    b: Player;
    c: Player;
    code: string;
    aGame: EventLog<GameUpdatePayload>;
    bGame: EventLog<GameUpdatePayload>;
    reset: GameUpdatePayload;
  }> {
    const a = await newPlayer();
    const b = await newPlayer();
    const c = await newPlayer();
    const created = await createRoom(a.socket, 'Mario', { settings: { startingCash: 1500 } });
    const code = created.code;
    await joinRoom(b.socket, code, 'Luigi');
    await joinRoom(c.socket, code, 'Peach');
    const aGame = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    const bGame = collectEvents<GameUpdatePayload>(b.socket, 'game:update');
    for (const p of [a, b, c]) {
      expect(await emitAck(p.socket, 'room:setReady', { ready: true })).toEqual({ ok: true, data: undefined });
    }
    const started = await emitAck(a.socket, 'room:startGame');
    if (!started.ok) throw new Error(`room:startGame fallita: ${started.code} ${started.message}`);
    const reset = await aGame.waitFor((p) => p.reset === true);
    await bGame.waitFor((p) => p.reset === true);
    return { a, b, c, code, aGame, bGame, reset };
  }

  it('dichiara fallito il giocatore attivo, passa il turno e chiude la partita quando resta un solo giocatore', async () => {
    const { a, b, code, aGame, bGame, reset } = await startThreePlayerGame();
    const first = reset.game.activePlayerId;

    const res = await a.http.request('POST', `/api/debug/room/${code}/bankrupt`, { playerId: first });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, code, finished: false });
    const body = res.json as { events: string[]; seq: number };
    expect(body.events).toContain('Bankrupt');
    expect(body.events).toContain('TurnEnded');
    expect(body.events).toContain('TurnStarted');

    const snap1 = await aGame.waitFor(
      (p) => p.reset === true && p.game.players.some((pl) => pl.id === first && pl.bankrupt),
    );
    expect(snap1.game.phase).toBe('awaiting_roll');
    expect(snap1.game.activePlayerId).not.toBe(first);
    expect(snap1.game.turnNumber).toBe(reset.game.turnNumber + 1);
    expect(snap1.game.players.find((pl) => pl.id === first)?.bankrupt).toBe(true);
    expect(Object.values(snap1.game.properties).some((prop) => prop.owner === first)).toBe(false);
    expect(snap1.events.some((e) => e.type === 'Bankrupt' && e.playerId === first)).toBe(true);

    const bSnap = await bGame.waitFor(
      (p) => p.reset === true && p.game.players.some((pl) => pl.id === first && pl.bankrupt),
    );
    expect(bSnap.game.activePlayerId).toBe(snap1.game.activePlayerId);
    expect(bSnap.game.seq).toBe(snap1.game.seq);

    // Seconda bancarotta dalla console locale (loopback, senza cookie), nome case-insensitive.
    const remaining = snap1.game.players.filter((pl) => !pl.bankrupt);
    const victim = remaining.find((pl) => pl.id === snap1.game.activePlayerId)!;
    const consoleHttp = new TestHttp(ts.baseUrl);
    const res2 = await consoleHttp.request('POST', `/api/debug/room/${code}/bankrupt`, {
      name: victim.name.toUpperCase(),
    });
    expect(res2.status).toBe(200);
    expect(res2.json).toMatchObject({ ok: true, finished: true });
    expect((res2.json as { events: string[] }).events).toEqual(expect.arrayContaining(['Bankrupt', 'GameEnded']));

    const snap2 = await aGame.waitFor((p) => p.reset === true && p.game.phase === 'game_over');
    expect(snap2.game.winnerId).toBe(remaining.find((pl) => pl.id !== victim.id)!.id);
    expect(snap2.game.players.filter((pl) => !pl.bankrupt)).toHaveLength(1);
  });

  it('rifiuta non-host, giocatori inesistenti e creditori non validi', async () => {
    const { a, b, code, reset } = await startThreePlayerGame();
    const active = reset.game.activePlayerId;

    const notHost = await b.http.request('POST', `/api/debug/room/${code}/bankrupt`, { playerId: active });
    expect(notHost.status).toBe(403);
    expect(notHost.json).toMatchObject({ ok: false, code: 'NOT_HOST' });

    const missing = await a.http.request('POST', `/api/debug/room/${code}/bankrupt`, { name: 'Nessuno' });
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' });

    const badCreditor = await a.http.request('POST', `/api/debug/room/${code}/bankrupt`, {
      playerId: active,
      creditorId: 'sconosciuto',
    });
    expect(badCreditor.status).toBe(400);
    expect(badCreditor.json).toMatchObject({ ok: false, code: 'INVALID_CREDITOR' });

    const selfCreditor = await a.http.request('POST', `/api/debug/room/${code}/bankrupt`, {
      playerId: active,
      creditorId: active,
    });
    expect(selfCreditor.status).toBe(409);
  });
});
