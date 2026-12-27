import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import {
  REACTION_COOLDOWN_MS, type GameUpdatePayload, type RoomReaction, type RoomState, type SessionInfo,
} from '@monopoly/protocol';
import { reviveRoom } from '../src/rooms.js';
import {
  closeClient, collectEvents, connectClient, createRoom, emitAck, joinRoom, ManualScheduler, startTestServer, TestHttp,
  type TestClient, type TestServer,
} from './helpers.js';

const MINUTE = 60_000;

describe('bot, durata e reazioni', () => {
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

  async function player() {
    const http = new TestHttp(ts.baseUrl);
    const session: SessionInfo = await http.me();
    const socket = await connectClient(ts.baseUrl, http.cookie);
    clients.push(socket);
    return { http, session, socket, id: session.playerId };
  }

  const record = (code: string) => ts.server.rooms.get(code)!;

  /** Fa giocare la persona come un bot: serve solo a far scorrere la partita. */
  async function playAs(code: string, p: { id: string; socket: TestClient }): Promise<boolean> {
    const { id } = p;
    const room = record(code);
    room.players.find((p) => p.id === id)!.autopilot = true;
    const move = ts.server.rooms.nextBotMove(room, () => false);
    delete room.players.find((p) => p.id === id)!.autopilot;
    if (!move || move.playerId !== id) return false;
    return (await emitAck(p.socket, 'game:command', { command: move.command })).ok;
  }

  it('l’host aggiunge bot fino a riempire il tavolo; gli altri no', async () => {
    const a = await player();
    const b = await player();
    const { code, updates } = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, code, 'Luigi');
    expect(await emitAck(b.socket, 'room:addBot')).toMatchObject({ ok: false, code: 'NOT_HOST' });
    expect((await emitAck(a.socket, 'room:updateSettings', { settings: { maxPlayers: 3 } })).ok).toBe(true);
    expect(await emitAck(a.socket, 'room:addBot')).toEqual({ ok: true, data: undefined });
    expect(await emitAck(a.socket, 'room:addBot')).toMatchObject({ ok: false, code: 'ROOM_FULL' });
    const state = await updates.waitFor((r: RoomState) => r.players.length === 3);
    expect(state.players[2]).toMatchObject({ isBot: true, ready: true, connected: true });
    expect(new Set(state.players.map((p) => p.tokenId)).size).toBe(3);

    // Un bot si rimuove come un giocatore; se restano solo bot la stanza si chiude.
    const botId = state.players[2]!.id;
    expect((await emitAck(a.socket, 'room:kickPlayer', { playerId: botId })).ok).toBe(true);
    await emitAck(a.socket, 'room:addBot');
    await emitAck(b.socket, 'room:leave');
    await emitAck(a.socket, 'room:leave');
    expect(ts.server.rooms.get(code)).toBeUndefined();
  });

  it('una persona e due bot: i bot giocano da soli e si fermano se non c’è nessuno', async () => {
    const a = await player();
    const { code } = await createRoom(a.socket, 'Mario');
    await emitAck(a.socket, 'room:addBot');
    await emitAck(a.socket, 'room:addBot');
    expect((await emitAck(a.socket, 'room:startGame')).ok).toBe(true);
    for (let i = 0; i < 400 && record(code).game!.turnNumber < 12; i++) {
      if (!(await playAs(code, a))) scheduler.advance(9000);
    }
    expect(record(code).game!.turnNumber).toBeGreaterThanOrEqual(12);

    await closeClient(a.socket);
    await expect.poll(() => record(code).players[0]!.connected).toBe(false);
    const seq = record(code).game!.seq;
    scheduler.advance(5 * MINUTE);
    expect(record(code).game!.seq).toBe(seq);
    expect(record(code).hostId).toBe(a.id);
  });

  it('un bot sostituisce chi è offline e lascia il posto al rientro', async () => {
    const a = await player();
    const b = await player();
    const { code } = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, code, 'Luigi');
    await emitAck(a.socket, 'room:startGame');
    const target = { playerId: b.id };
    expect(await emitAck(a.socket, 'room:setAutopilot', target)).toMatchObject({ ok: false, code: 'PLAYER_CONNECTED' });
    await closeClient(b.socket);
    await expect.poll(() => record(code).players[1]!.connected).toBe(false);
    expect((await emitAck(a.socket, 'room:setAutopilot', target)).ok).toBe(true);

    for (let i = 0; i < 200 && record(code).game!.turnNumber < 5; i++) {
      if (!(await playAs(code, a))) scheduler.advance(9000);
    }
    expect(record(code).game!.turnNumber).toBeGreaterThanOrEqual(5);

    const back = await connectClient(ts.baseUrl, b.http.cookie);
    clients.push(back);
    await joinRoom(back, code, 'Luigi');
    expect(record(code).players[1]).toMatchObject({ connected: true });
    expect(record(code).players[1]!.autopilot).toBeUndefined();
  });

  it('partita a tempo: la pausa ferma l’orologio, alla scadenza si annuncia l’ultimo turno', async () => {
    const a = await player();
    const b = await player();
    const { code, updates } = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, code, 'Luigi');
    expect((await emitAck(a.socket, 'room:updateSettings', { settings: { timeLimitMinutes: 30 } })).ok).toBe(true);
    const games = collectEvents<GameUpdatePayload>(a.socket, 'game:update');
    await emitAck(a.socket, 'room:startGame');
    const started = await updates.waitFor((r: RoomState) => r.status === 'playing');
    expect(started.clock).toEqual({ remainingMs: 30 * MINUTE, running: true });

    scheduler.advance(10 * MINUTE);
    await emitAck(a.socket, 'room:pause', { paused: true });
    scheduler.advance(60 * MINUTE);
    expect(ts.server.rooms.clockRemaining(record(code))).toBe(20 * MINUTE);
    expect(record(code).game!.finalTurn).toBeFalsy();
    await emitAck(a.socket, 'room:pause', { paused: false });

    // Un riavvio del server non consuma tempo.
    const saved = JSON.parse(JSON.stringify(record(code)));
    expect(reviveRoom(saved)!.clock).toEqual({ remainingMs: 20 * MINUTE, runningSince: null });

    scheduler.advance(20 * MINUTE);
    await games.waitFor((p) => p.events.some((e) => e.type === 'TimeExpired'));
    expect(record(code).game!.finalTurn).toBe(true);
    expect(record(code).status).toBe('playing');
    for (let i = 0; i < 40 && record(code).status === 'playing'; i++) {
      if (!(await playAs(code, a))) await playAs(code, b);
    }
    expect(record(code)).toMatchObject({ status: 'finished' });
    expect(record(code).game!.turnNumber).toBe(1);
  });

  it('reazioni: arrivano a tutti, con una pausa minima e un bersaglio valido', async () => {
    const a = await player();
    const b = await player();
    const { code } = await createRoom(a.socket, 'Mario');
    await joinRoom(b.socket, code, 'Luigi');
    expect(await emitAck(a.socket, 'room:react', { kind: 'clap' })).toMatchObject({ ok: false, code: 'NOT_PLAYING' });
    await emitAck(a.socket, 'room:startGame');
    const seen = collectEvents<RoomReaction>(b.socket, 'room:reaction');
    expect(await emitAck(a.socket, 'room:react', { kind: 'boh' } as never)).toMatchObject({ code: 'INVALID_INPUT' });
    expect(await emitAck(a.socket, 'room:react', { kind: 'bump', targetId: a.id })).toMatchObject({ code: 'INVALID_TARGET' });
    expect((await emitAck(a.socket, 'room:react', { kind: 'bump', targetId: b.id })).ok).toBe(true);
    expect(await seen.waitFor(() => true)).toEqual({ playerId: a.id, kind: 'bump', targetId: b.id });
    expect(await emitAck(a.socket, 'room:react', { kind: 'clap' })).toMatchObject({ ok: false, code: 'RATE_LIMITED' });
    scheduler.advance(REACTION_COOLDOWN_MS);
    expect((await emitAck(a.socket, 'room:react', { kind: 'clap' })).ok).toBe(true);
  });
});
