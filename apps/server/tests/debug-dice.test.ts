import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { GameUpdatePayload, SessionInfo } from '@monopoly/protocol';
import { loadConfig } from '../src/config.js';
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

describe('DEBUG_DICE: prossimo tiro forzato dall\'host', () => {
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

  async function startTwoPlayerGame(): Promise<{
    a: Player;
    b: Player;
    code: string;
    aGame: EventLog<GameUpdatePayload>;
    bGame: EventLog<GameUpdatePayload>;
    reset: GameUpdatePayload;
  }> {
    const a = await newPlayer();
    const b = await newPlayer();
    const created = await createRoom(a.socket, 'Mario');
    const code = created.code;
    await joinRoom(b.socket, code, 'Luigi');
    const aGame = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    const bGame = collectEvents<GameUpdatePayload>(b.socket, 'game:update');
    expect(await emitAck(a.socket, 'room:setReady', { ready: true })).toEqual({ ok: true, data: undefined });
    expect(await emitAck(b.socket, 'room:setReady', { ready: true })).toEqual({ ok: true, data: undefined });
    const started = await emitAck(a.socket, 'room:startGame');
    if (!started.ok) throw new Error(`room:startGame fallita: ${started.code} ${started.message}`);
    const reset = await aGame.waitFor((p) => p.reset === true);
    await bGame.waitFor((p) => p.reset === true);
    return { a, b, code, aGame, bGame, reset };
  }

  it('da DEBUG_DICE=false di default e si abilita da env', () => {
    expect(loadConfig({}).debugDice).toBe(false);
    expect(loadConfig({ DEBUG_DICE: 'true' }).debugDice).toBe(true);
  });

  it('l\'host forza il prossimo tiro: il motore emette esattamente i dadi scelti', async () => {
    const { a, b, code, aGame, bGame, reset } = await startTwoPlayerGame();
    const activeId = reset.game.activePlayerId;
    const active = activeId === a.session.playerId ? a : b;

    const res = await a.http.request('POST', `/api/debug/room/${code}/dice`, { dice: [6, 4] });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({ ok: true, code, dice: [6, 4] });

    expect(await emitAck(active.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
      ok: true,
      data: undefined,
    });
    const withRoll = await aGame.waitFor((p) => !p.reset && p.events.some((e) => e.type === 'DiceRolled'));
    const rolled = withRoll.events.find((e) => e.type === 'DiceRolled');
    if (!rolled || rolled.type !== 'DiceRolled') throw new Error('DiceRolled mancante');
    expect(rolled.dice).toEqual([6, 4]);
    expect(rolled.total).toBe(10);
    expect(rolled.doubles).toBe(false);

    const bWithRoll = await bGame.waitFor((p) => !p.reset && p.events.some((e) => e.type === 'DiceRolled'));
    const bRolled = bWithRoll.events.find((e) => e.type === 'DiceRolled');
    expect(bRolled && bRolled.type === 'DiceRolled' ? bRolled.dice : null).toEqual([6, 4]);
  });

  it('rifiuta richieste non-host, senza sessione, dadi non validi o stanza inesistente', async () => {
    const { a, b, code } = await startTwoPlayerGame();

    const notHost = await b.http.request('POST', `/api/debug/room/${code}/dice`, { dice: [1, 2] });
    expect(notHost.status).toBe(403);
    expect(notHost.json).toMatchObject({ ok: false, code: 'NOT_HOST' });

    // Dalla console locale del server (loopback, senza cookie) il comando è ammesso.
    const consoleRes = await new TestHttp(ts.baseUrl).request('POST', `/api/debug/room/${code}/dice`, { dice: [2, 3] });
    expect(consoleRes.status).toBe(200);
    expect(consoleRes.json).toMatchObject({ ok: true, code, dice: [2, 3] });

    for (const dice of [[0, 6], [7, 1], [3], ['1', 2], null]) {
      const bad = await a.http.request('POST', `/api/debug/room/${code}/dice`, { dice });
      expect(bad.status, `dadi ${JSON.stringify(dice)}`).toBe(400);
      expect(bad.json).toMatchObject({ ok: false, code: 'INVALID_DICE' });
    }

    const missing = await a.http.request('POST', '/api/debug/room/ZZZZZZ/dice', { dice: [1, 2] });
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
  });

  it('senza DEBUG_DICE l\'endpoint non esiste (404)', async () => {
    const plain = await startTestServer();
    try {
      const http = new TestHttp(plain.baseUrl);
      await http.me();
      const res = await http.request('POST', '/api/debug/room/ABCDEF/dice', { dice: [6, 6] });
      expect(res.status).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
