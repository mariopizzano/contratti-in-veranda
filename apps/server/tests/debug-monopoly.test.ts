import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { COLOR_GROUP_IDS, type GameUpdatePayload, type SessionInfo } from '@monopoly/protocol';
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

const GROUP_SPACES: Record<string, number[]> = {
  brown: [1, 3],
  lightblue: [6, 8, 9],
  pink: [11, 13, 14],
  orange: [16, 18, 19],
  red: [21, 23, 24],
  yellow: [26, 27, 29],
  green: [31, 32, 34],
  darkblue: [37, 39],
};

describe('DEBUG_DICE: monopolio completo assegnato dall\'host/console', () => {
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
  }> {
    const a = await newPlayer();
    const b = await newPlayer();
    const created = await createRoom(a.socket, 'Mario', { settings: { startingCash: 1500 } });
    const code = created.code;
    await joinRoom(b.socket, code, 'Luigi');
    const aGame = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    const bGame = collectEvents<GameUpdatePayload>(b.socket, 'game:update');
    for (const p of [a, b]) {
      expect(await emitAck(p.socket, 'room:setReady', { ready: true })).toEqual({ ok: true, data: undefined });
    }
    const started = await emitAck(a.socket, 'room:startGame');
    if (!started.ok) throw new Error(`room:startGame fallita: ${started.code} ${started.message}`);
    await aGame.waitFor((p) => p.reset === true);
    await bGame.waitFor((p) => p.reset === true);
    return { a, b, code, aGame, bGame };
  }

  it('assegna un gruppo esplicito, poi lo trasferisce da un altro giocatore e aggiorna tutti i client', async () => {
    const { a, b, code, aGame, bGame } = await startTwoPlayerGame();
    const spaces = GROUP_SPACES.brown!;

    const res = await a.http.request('POST', `/api/debug/room/${code}/monopoly`, {
      name: 'luigi',
      group: 'brown',
    });
    expect(res.status).toBe(200);
    expect(res.json).toMatchObject({
      ok: true,
      code,
      player: 'Luigi',
      playerId: b.session.playerId,
      group: 'brown',
      groupName: 'Marrone',
      events: ['PropertiesGranted'],
    });
    expect((res.json as { spaces: Array<{ index: number }> }).spaces.map((s) => s.index)).toEqual(spaces);

    const snapB = await bGame.waitFor(
      (p) => p.reset === true && spaces.every((i) => p.game.properties[i]?.owner === b.session.playerId),
    );
    expect(spaces.every((i) => snapB.game.properties[i]?.owner === b.session.playerId)).toBe(true);
    expect(snapB.game.players.find((p) => p.id === b.session.playerId)?.cash).toBe(1500);
    expect(snapB.game.players.find((p) => p.id === a.session.playerId)?.cash).toBe(1500);
    expect(snapB.events.some((e) => e.type === 'PropertiesGranted')).toBe(true);

    const snapA = await aGame.waitFor(
      (p) => p.reset === true && spaces.every((i) => p.game.properties[i]?.owner === b.session.playerId),
    );
    expect(snapA.game.seq).toBe(snapB.game.seq);

    // Ora lo stesso gruppo passa a Mario: le proprietà vengono trasferite da Luigi.
    const res2 = await a.http.request('POST', `/api/debug/room/${code}/monopoly`, {
      playerId: a.session.playerId,
      group: 'brown',
    });
    expect(res2.status).toBe(200);
    const snap2 = await aGame.waitFor(
      (p) => p.reset === true && spaces.every((i) => p.game.properties[i]?.owner === a.session.playerId),
    );
    expect(snap2.game.seq).toBe((res2.json as { seq: number }).seq);
    expect(spaces.every((i) => snap2.game.properties[i]?.owner === a.session.playerId)).toBe(true);
  });

  it('senza gruppo sceglie a caso un monopolio non ancora completo; la console locale può chiamare l\'endpoint', async () => {
    const { a, b, code, aGame } = await startTwoPlayerGame();
    const res = await a.http.request('POST', `/api/debug/room/${code}/monopoly`, {
      playerId: a.session.playerId,
    });
    expect(res.status).toBe(200);
    const body = res.json as { ok: true; group: string; spaces: Array<{ index: number }> };
    expect(COLOR_GROUP_IDS).toContain(body.group);
    const expected = GROUP_SPACES[body.group]!;
    expect(body.spaces.map((s) => s.index)).toEqual(expected);
    const snap = await aGame.waitFor(
      (p) =>
        p.reset === true &&
        expected.every((i) => p.game.properties[i]?.owner === a.session.playerId),
    );
    expect(expected.every((i) => snap.game.properties[i]?.owner === a.session.playerId)).toBe(true);

    // Loopback senza cookie, nome case-insensitive.
    const consoleHttp = new TestHttp(ts.baseUrl);
    const res2 = await consoleHttp.request('POST', `/api/debug/room/${code}/monopoly`, {
      name: 'MARIO',
      group: 'darkblue',
    });
    expect(res2.status).toBe(200);
    expect(res2.json).toMatchObject({ ok: true, group: 'darkblue', playerId: a.session.playerId });
  });

  it('rifiuta non-host, giocatori inesistenti, gruppi non validi e stanza inesistente', async () => {
    const { a, b, code } = await startTwoPlayerGame();

    const notHost = await b.http.request('POST', `/api/debug/room/${code}/monopoly`, {
      playerId: b.session.playerId,
      group: 'brown',
    });
    expect(notHost.status).toBe(403);
    expect(notHost.json).toMatchObject({ ok: false, code: 'NOT_HOST' });

    const missing = await a.http.request('POST', `/api/debug/room/${code}/monopoly`, {
      name: 'Nessuno',
      group: 'brown',
    });
    expect(missing.status).toBe(404);
    expect(missing.json).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' });

    for (const group of ['purple', '', 5, null]) {
      const bad = await a.http.request('POST', `/api/debug/room/${code}/monopoly`, {
        playerId: a.session.playerId,
        group,
      });
      expect(bad.status, `gruppo ${JSON.stringify(group)}`).toBe(400);
      expect(bad.json).toMatchObject({ ok: false, code: 'INVALID_GROUP' });
    }

    const noRoom = await a.http.request('POST', '/api/debug/room/ZZZZZZ/monopoly', {
      playerId: a.session.playerId,
    });
    expect(noRoom.status).toBe(404);
    expect(noRoom.json).toMatchObject({ ok: false, code: 'ROOM_NOT_FOUND' });
  });

  it('senza DEBUG_DICE l\'endpoint non esiste (404)', async () => {
    const plain = await startTestServer();
    try {
      const http = new TestHttp(plain.baseUrl);
      await http.me();
      const res = await http.request('POST', '/api/debug/room/ABCDEF/monopoly', { name: 'x' });
      expect(res.status).toBe(404);
    } finally {
      await plain.close();
    }
  });
});
