import { describe, expect, it } from 'vitest';
import type { GameEvent, GameUpdatePayload, RoomState } from '@monopoly/protocol';
import { createFakeEngine } from './fakeEngine.js';
import {
  closeClient,
  collectEvents,
  connectClient,
  createRoom,
  emitAck,
  joinRoom,
  makeTempDir,
  ManualScheduler,
  removeDir,
  startTestServer,
  TestHttp,
  type TestClient,
  type TestServer,
} from './helpers.js';

function eventsOfType<T extends GameEvent['type']>(events: GameEvent[], type: T): Extract<GameEvent, { type: T }>[] {
  return events.filter((e): e is Extract<GameEvent, { type: T }> => e.type === type);
}

describe('Riavvio del server', () => {
  it('stanze, partite in corso, riconnessioni e timer sopravvivono al restart', async () => {
    const dataDir = makeTempDir();
    const openClients: TestClient[] = [];
    let serverA: TestServer | null = null;
    let serverB: TestServer | null = null;
    try {
      // --- Primo avvio -----------------------------------------------------
      const schedulerA = new ManualScheduler();
      serverA = await startTestServer({
        dataDir,
        engine: createFakeEngine(),
        scheduler: schedulerA,
        keepDataDir: true,
      });

      const hostHttp = new TestHttp(serverA.baseUrl);
      const hostSession = await hostHttp.me();
      const guestHttp = new TestHttp(serverA.baseUrl);
      const guestSession = await guestHttp.me();
      const hostSocket = await connectClient(serverA.baseUrl, hostHttp.cookie);
      const guestSocket = await connectClient(serverA.baseUrl, guestHttp.cookie);
      openClients.push(hostSocket, guestSocket);

      const created = await createRoom(hostSocket, 'Mario', { settings: { turnTimerSeconds: 15 } });
      const code = created.code;
      await joinRoom(guestSocket, code, 'Luigi');
      await created.updates.waitFor((r) => r.players.length === 2);
      const hostGame = collectEvents<GameUpdatePayload>(hostSocket, 'game:update');
      const guestGame = collectEvents<GameUpdatePayload>(guestSocket, 'game:update');
      expect(await emitAck(hostSocket, 'room:startGame')).toEqual({ ok: true, data: undefined });
      await hostGame.waitFor((p) => p.reset === true && p.game.phase === 'awaiting_roll');
      await guestGame.waitFor((p) => p.reset === true && p.game.phase === 'awaiting_roll');

      // Tiro dell'host → carta pubblica → timer pianificato.
      expect(await emitAck(hostSocket, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
        ok: true,
        data: undefined,
      });
      await guestGame.waitFor((p) => !p.reset && p.game.phase === 'pending_card');
      const guestCardUpdate = await guestGame.waitFor((p) => !p.reset && p.game.pendingCard !== null);
      expect(eventsOfType(guestCardUpdate.events, 'CardRevealed')).toHaveLength(1);
      expect(guestCardUpdate.game.pendingCard).toMatchObject({
        playerId: hostSession.playerId,
        cardId: 'ch-01',
        text: expect.stringContaining(hostSession.playerId),
        effect: { type: 'collect', amount: 50 },
      });
      expect(serverA.server.timers.has(code)).toBe(true);
      const seqBeforeRestart = serverA.server.rooms.get(code)!.game!.seq;

      // --- Arresto del server ----------------------------------------------
      await closeClient(hostSocket);
      await closeClient(guestSocket);
      openClients.length = 0;
      await serverA.close();
      serverA = null;

      // --- Secondo avvio sullo stesso DATA_DIR ------------------------------
      const schedulerB = new ManualScheduler();
      serverB = await startTestServer({
        dataDir,
        engine: createFakeEngine(),
        scheduler: schedulerB,
        keepDataDir: true,
      });

      // La stanza e la partita sono state ricaricate; il timer è stato ripianificato.
      const reloaded = serverB.server.rooms.get(code)!;
      expect(reloaded).toBeDefined();
      expect(reloaded.status).toBe('playing');
      expect(reloaded.game!.seq).toBe(seqBeforeRestart);
      expect(reloaded.game!.phase).toBe('pending_card');
      expect(reloaded.players.every((p) => p.connected === false)).toBe(true);
      // Dopo il riavvio nessuno è connesso: la stanza è congelata e nessun timer è attivo.
      expect(serverB.server.timers.has(code)).toBe(false);
      schedulerB.advance(60_000);
      expect(serverB.server.rooms.get(code)!.game!.phase).toBe('pending_card');
      expect(serverB.server.timers.has(code)).toBe(false);

      const health = await new TestHttp(serverB.baseUrl).request('GET', '/api/health');
      expect((health.json as { rooms: number }).rooms).toBe(1);

      // I client si riconnettono con lo stesso cookie e ricevono lo snapshot pubblico.
      const hostSocket2 = await connectClient(serverB.baseUrl, hostHttp.cookie);
      const guestSocket2 = await connectClient(serverB.baseUrl, guestHttp.cookie);
      openClients.push(hostSocket2, guestSocket2);

      const hostSnapshot = collectEvents<GameUpdatePayload>(hostSocket2, 'game:update');
      const guestSnapshot = collectEvents<GameUpdatePayload>(guestSocket2, 'game:update');
      const hostRoom = collectEvents<RoomState>(hostSocket2, 'room:update');
      const guestRoom = collectEvents<RoomState>(guestSocket2, 'room:update');

      // Rientra prima il non attivo: la stanza si scongela ma la decisione dell'attivo offline resta sospesa.
      expect(await emitAck(guestSocket2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
      expect(serverB.server.timers.has(code)).toBe(false);
      schedulerB.advance(60_000);
      expect(serverB.server.rooms.get(code)!.game!.phase).toBe('pending_card');
      expect(serverB.server.timers.has(code)).toBe(false);
      // Rientra l'attivo: il timer viene ripianificato da capo (15s pieni).
      expect(await emitAck(hostSocket2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
      expect(serverB.server.timers.has(code)).toBe(true);

      const hostSnap = await hostSnapshot.waitFor((p) => p.reset === true);
      const guestSnap = await guestSnapshot.waitFor((p) => p.reset === true);
      expect(hostSnap.game.phase).toBe('pending_card');
      expect(hostSnap.game.pendingCard!.text).toContain(hostSession.playerId);
      expect(eventsOfType(hostSnap.events, 'CardRevealed')).toHaveLength(1);
      expect(guestSnap.game.phase).toBe('pending_card');
      expect(guestSnap.game.pendingCard).toEqual(hostSnap.game.pendingCard);
      expect(guestSnap.game.pendingCard!.text).toContain(hostSession.playerId);
      expect(eventsOfType(guestSnap.events, 'CardRevealed')).toHaveLength(1);
      expect(JSON.stringify(guestSnap)).toContain('Carta segreta');
      expect(JSON.stringify(guestSnap)).toContain(guestSnap.game.pendingCard!.text);

      const hostRoomState = await hostRoom.waitFor((r) => r.code === code);
      const guestRoomState = await guestRoom.waitFor((r) => r.code === code);
      expect(hostRoomState.players.find((p) => p.id === hostSession.playerId)).toMatchObject({
        name: 'Mario',
        connected: true,
        isHost: true,
      });
      expect(guestRoomState.players.find((p) => p.id === guestSession.playerId)).toMatchObject({
        name: 'Luigi',
        connected: true,
      });

      // Il timer riparte dopo il restart: allo scadere risolve la carta per tutti.
      schedulerB.advance(15_000);
      const autoResolved = await guestSnapshot.waitFor(
        (p) => !p.reset && p.events.some((e) => e.type === 'CardResolved') && p.game.phase === 'awaiting_end_turn',
      );
      expect(autoResolved.game.activePlayerId).toBe(hostSession.playerId);
      await hostSnapshot.waitFor((p) => !p.reset && p.game.phase === 'awaiting_end_turn');
      expect(serverB.server.timers.has(code)).toBe(false);
    } finally {
      for (const client of openClients) await closeClient(client);
      if (serverA) await serverA.close();
      if (serverB) await serverB.close();
      removeDir(dataDir);
    }
  });
});
