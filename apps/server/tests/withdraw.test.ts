import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { OFFLINE_REMOVE_MS, type GameUpdatePayload, type RoomState, type SessionInfo } from '@monopoly/protocol';
import {
  closeClient, collectEvents, connectClient, createRoom, emitAck, joinRoom, ManualScheduler, startTestServer, TestHttp,
  type TestClient, type TestServer,
} from './helpers.js';

interface Player {
  http: TestHttp;
  socket: TestClient;
  session: SessionInfo;
}

describe('game:withdraw', () => {
  let ts: TestServer;
  let scheduler: ManualScheduler;
  let clients: TestClient[];

  beforeEach(async () => {
    scheduler = new ManualScheduler();
    ts = await startTestServer({ scheduler });
    clients = [];
  });
  afterEach(async () => {
    for (const c of clients) await closeClient(c);
    await ts.close();
  });

  async function start() {
    const players: Player[] = [];
    for (let i = 0; i < 3; i++) {
      const http = new TestHttp(ts.baseUrl);
      const session = await http.me();
      const socket = await connectClient(ts.baseUrl, http.cookie);
      clients.push(socket);
      players.push({ http, socket, session });
    }
    const [a, b, c] = players as [Player, Player, Player];
    const { code, updates } = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, code, 'Luigi');
    await joinRoom(c.socket, code, 'Peach');
    const games = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    expect((await emitAck(a.socket, 'room:startGame')).ok).toBe(true);
    await games.waitFor((p) => p.reset);
    return { a, b, c, code, updates, games };
  }

  const bankrupt = (code: string, id: string) =>
    ts.server.rooms.get(code)!.game!.players.find((p) => p.id === id)!.bankrupt;

  it('ci si ritira da soli, anche in pausa, e si resta nella stanza', async () => {
    const { a, b, code, games } = await start();
    await emitAck(a.socket, 'room:pause', { paused: true });
    expect(await emitAck(b.socket, 'game:withdraw', { playerId: b.session.playerId })).toEqual({ ok: true, data: undefined });
    const update = await games.waitFor((p) => p.events.some((e) => e.type === 'Bankrupt'));
    expect(update.events[0]).toMatchObject({ playerId: b.session.playerId, withdrawn: true });
    expect(ts.server.rooms.get(code)!.players).toHaveLength(3);
  });

  it('l’host espelle chi è collegato: esce anche dalla stanza e non può rientrare', async () => {
    const { a, b, c, code } = await start();
    const target = { playerId: c.session.playerId };
    const kicked = collectEvents<{ reason: string }>(c.socket, 'room:kicked');
    expect(await emitAck(b.socket, 'game:withdraw', target)).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect((await emitAck(a.socket, 'game:withdraw', target)).ok).toBe(true);
    expect((await kicked.waitFor(() => true)).reason).toContain('espulso');
    expect(bankrupt(code, target.playerId)).toBe(true);
    expect(ts.server.rooms.get(code)!.players.map((p) => p.name)).toEqual(['Mario', 'Luigi']);
    expect(await emitAck(c.socket, 'room:join', { code })).toMatchObject({ ok: false, code: 'ROOM_IN_PROGRESS' });
    expect(await emitAck(c.socket, 'game:command', { command: { type: 'ROLL_DICE' } })).toMatchObject({ code: 'NOT_IN_ROOM' });
  });

  it('chi ha creato la stanza non si espelle per una breve disconnessione', async () => {
    const { a: c, b: a, c: b, code } = await start();
    const target = { playerId: c.session.playerId };
    const updates = collectEvents<RoomState>(a.socket, 'room:update');
    await closeClient(c.socket);
    const offline = await updates.waitFor((r: RoomState) => r.players.some((p) => !p.connected));
    expect(offline.players.find((p) => !p.connected)!.removableInMs).toBe(OFFLINE_REMOVE_MS);
    scheduler.advance(OFFLINE_REMOVE_MS - 1);
    expect(await emitAck(a.socket, 'game:withdraw', target)).toMatchObject({ ok: false, code: 'TOO_EARLY' });
    expect(bankrupt(code, target.playerId)).toBe(false);
    scheduler.advance(1);
    expect(await emitAck(b.socket, 'game:withdraw', target)).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect((await emitAck(a.socket, 'game:withdraw', target)).ok).toBe(true);
    expect(bankrupt(code, target.playerId)).toBe(true);
    expect(ts.server.rooms.get(code)).toMatchObject({ hostId: a.session.playerId, originalHostId: a.session.playerId });
  });

  it('se resta un solo giocatore la partita finisce', async () => {
    const { a, b, c, code } = await start();
    await emitAck(b.socket, 'game:withdraw', { playerId: b.session.playerId });
    await emitAck(c.socket, 'game:withdraw', { playerId: c.session.playerId });
    const room = ts.server.rooms.get(code)!;
    expect(room.status).toBe('finished');
    expect(room.game!.winnerId).toBe(a.session.playerId);
  });

  it('input non validi', async () => {
    const { a } = await start();
    expect(await emitAck(a.socket, 'game:withdraw', {})).toMatchObject({ ok: false, code: 'INVALID_INPUT' });
    expect(await emitAck(a.socket, 'game:withdraw', { playerId: 'x' })).toMatchObject({ ok: false, code: 'PLAYER_NOT_FOUND' });
  });
});
