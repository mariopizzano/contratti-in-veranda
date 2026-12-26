import { describe, expect, it } from 'vitest';
import { createGame } from '@monopoly/game-engine';
import { getTheme } from '@monopoly/themes';
import {
  DEFAULT_ROOM_OPTIONS,
  TOKEN_IDS,
  type GameCommand,
  type GameUpdatePayload,
  type MatchSummary,
  type RoomState,
  type ThemeId,
} from '@monopoly/protocol';
import { setMatchRecorder } from '../src/hooks.js';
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
  type TestClient,
} from './helpers.js';

/**
 * Test di integrazione con il motore reale (A3) e i temi reali (A1/A2).
 * Finché il motore è lo stub A0 (createGame lancia), la suite viene saltata.
 */
function realEngineTheme(): ThemeId | null {
  const players = [
    { id: 'probe-p1', name: 'Mario', tokenId: TOKEN_IDS[0], color: '#e5484d' },
    { id: 'probe-p2', name: 'Luigi', tokenId: TOKEN_IDS[1], color: '#3e8ef7' },
  ];
  for (const themeId of ['classic', 'cc'] as const) {
    try {
      const created = createGame({
        gameId: 'probe-game',
        theme: getTheme(themeId),
        options: { ...DEFAULT_ROOM_OPTIONS, themeId },
        players,
        seed: 'probe-seed',
      });
      if (
        created.state.players.length === 2 &&
        created.state.phase === 'awaiting_roll' &&
        created.events.length >= 2 &&
        typeof created.state.decks?.chance?.length === 'number' &&
        created.state.decks.chance.length > 0
      ) {
        return themeId;
      }
    } catch {
      // motore o tema non ancora pronti: prova il successivo
    }
  }
  return null;
}

const readyTheme = realEngineTheme();

describe.skipIf(readyTheme === null)('integrazione con motore reale (A3)', () => {
  it('avvia una partita, esegue il tiro dell\'attivo, mostra viste ed eventi pubblici e persiste lo stato completo', async () => {
    const ts = await startTestServer();
    const hostHttp = new TestHttp(ts.baseUrl);
    const hostSession = await hostHttp.me();
    const guestHttp = new TestHttp(ts.baseUrl);
    const guestSession = await guestHttp.me();
    const host = await connectClient(ts.baseUrl, hostHttp.cookie);
    const guest = await connectClient(ts.baseUrl, guestHttp.cookie);
    try {
      const created = await createRoom(host, 'Mario', {
        settings: { themeId: readyTheme, turnTimerSeconds: 0 },
      });
      const code = created.code;
      await joinRoom(guest, code, 'Luigi');
      await created.updates.waitFor((r) => r.players.length === 2);

      const hostGame = collectEvents<GameUpdatePayload>(host, 'game:update');
      const guestGame = collectEvents<GameUpdatePayload>(guest, 'game:update');
      expect(await emitAck(host, 'room:startGame')).toEqual({ ok: true, data: undefined });

      const [hostStart, guestStart] = await Promise.all([
        hostGame.waitFor((p) => p.reset === true),
        guestGame.waitFor((p) => p.reset === true),
      ]);
      expect(hostStart.events.map((e) => e.type)).toEqual(['GameStarted', 'TurnStarted']);
      expect(hostStart.game.players).toHaveLength(2);
      expect(hostStart.game.phase).toBe('awaiting_roll');

      const activeId = hostStart.game.activePlayerId;
      expect([hostSession.playerId, guestSession.playerId]).toContain(activeId);
      const hostIsActive = activeId === hostSession.playerId;
      const activeClient = hostIsActive ? host : guest;
      const otherClient = hostIsActive ? guest : host;
      const activeLog = hostIsActive ? hostGame : guestGame;
      const otherLog = hostIsActive ? guestGame : hostGame;
      const otherStart = hostIsActive ? guestStart : hostStart;

      // Il giocatore non attivo non può tirare.
      expect(await emitAck(otherClient, 'game:command', { command: { type: 'ROLL_DICE' } })).toMatchObject({
        ok: false,
        code: 'NOT_YOUR_TURN',
      });

      // Il giocatore attivo tira: entrambi ricevono game:update reset:false.
      expect(await emitAck(activeClient, 'game:command', { command: { type: 'ROLL_DICE' } })).toEqual({
        ok: true,
        data: undefined,
      });
      const activeUpdate = await activeLog.waitFor((p) => !p.reset && p.game.seq > hostStart.game.seq);
      const otherUpdate = await otherLog.waitFor((p) => !p.reset && p.game.seq > otherStart.game.seq);
      expect(activeUpdate.events.length).toBeGreaterThan(0);
      expect(activeUpdate.events.some((e) => e.type === 'DiceRolled')).toBe(true);
      // Gli eventi sono pubblici, CardRevealed compreso: attivo e avversario vedono la stessa sequenza.
      expect(otherUpdate.events).toEqual(activeUpdate.events);
      expect(otherUpdate.events.filter((e) => e.type === 'CardRevealed')).toEqual(
        activeUpdate.events.filter((e) => e.type === 'CardRevealed'),
      );
      expect(otherUpdate.events.map((e) => e.seq)).toEqual(activeUpdate.events.map((e) => e.seq));
      for (const payload of [activeUpdate, otherUpdate]) {
        const raw = payload.game as unknown as Record<string, unknown>;
        for (const key of ['decks', 'rngState', 'resume', 'debtQueue']) expect(key in raw).toBe(false);
      }
      if (activeUpdate.game.pendingCard) {
        expect(otherUpdate.game.pendingCard).toEqual(activeUpdate.game.pendingCard);
        expect(otherUpdate.game.pendingCard?.cardId).not.toBeNull();
        expect(otherUpdate.game.pendingCard?.text).not.toBeNull();
        expect(otherUpdate.game.pendingCard?.effect).not.toBeNull();
      }

      // Lo stato lato server contiene il GameState completo e coincide con la view.
      const room = ts.server.rooms.get(code)!;
      expect(room.game!.seq).toBe(activeUpdate.game.seq);
      expect(room.game!.phase).toBe(activeUpdate.game.phase);
      expect(Array.isArray(room.game!.decks.chance)).toBe(true);
      expect(typeof room.game!.rngState).toBe('number');
    } finally {
      await closeClient(host);
      await closeClient(guest);
      await ts.close();
    }
  });

  it('partita guidata con motore reale: timer automatici, viste pubbliche e coerenza delle viste', async () => {
    let clock = 1_700_000_000_000;
    const scheduler = new ManualScheduler();
    const ts = await startTestServer({ scheduler, now: () => clock });
    const summaries: MatchSummary[] = [];
    setMatchRecorder((summary) => {
      summaries.push(summary);
    });
    const hostHttp = new TestHttp(ts.baseUrl);
    const hostSession = await hostHttp.me();
    const guestHttp = new TestHttp(ts.baseUrl);
    const guestSession = await guestHttp.me();
    const host = await connectClient(ts.baseUrl, hostHttp.cookie);
    const guest = await connectClient(ts.baseUrl, guestHttp.cookie);

    try {
      const created = await createRoom(host, 'Mario', {
        settings: { themeId: readyTheme, turnTimerSeconds: 15, startingCash: 1500 },
      });
      const code = created.code;
      await joinRoom(guest, code, 'Luigi');
      await created.updates.waitFor((r) => r.players.length === 2);

      const hostGame = collectEvents<GameUpdatePayload>(host, 'game:update');
      const guestGame = collectEvents<GameUpdatePayload>(guest, 'game:update');
      const hostRoom = collectEvents<RoomState>(host, 'room:update');
      const guestRoom = collectEvents<RoomState>(guest, 'room:update');

      const started = await emitAck(host, 'room:startGame');
      expect(started).toEqual({ ok: true, data: undefined });
      await hostGame.waitFor((p) => p.reset === true);
      await guestGame.waitFor((p) => p.reset === true);
      await hostRoom.waitFor((r) => r.status === 'playing');
      await guestRoom.waitFor((r) => r.status === 'playing');

      const socketFor = (playerId: string): TestClient =>
        playerId === hostSession.playerId ? host : guest;

      const play = async (playerId: string, command: GameCommand): Promise<void> => {
        const res = await emitAck(socketFor(playerId), 'game:command', { command });
        expect(res, JSON.stringify(command)).toEqual({ ok: true, data: undefined });
      };

      /** Verifica che un aggiornamento mostri gli eventi e la carta pubblici e non contenga campi interni. */
      const assertPrivacy = (payload: GameUpdatePayload, _viewerId: string): void => {
        for (const event of payload.events) {
          if (event.type === 'CardRevealed') {
            expect(event.cardId).not.toBeNull();
            expect(event.text).not.toBeNull();
            expect(event.effect).not.toBeNull();
          }
        }
        const card = payload.game.pendingCard;
        if (card) {
          expect(card.cardId).not.toBeNull();
          expect(card.text).not.toBeNull();
          expect(card.effect).not.toBeNull();
        }
        const raw = payload.game as unknown as Record<string, unknown>;
        for (const key of ['decks', 'rngState', 'resume', 'debtQueue']) expect(key in raw).toBe(false);
      };

      let sawTimerAction = 0;
      let sawAuctionBid = 0;
      let sawCardSnapshot = 0;
      let finished = false;
      let iterations = 0;

      for (let step = 0; step < 70; step++) {
        const room = ts.server.rooms.get(code)!;
        if (room.status === 'finished') {
          finished = true;
          break;
        }
        const state = room.game!;
        const beforeSeq = state.seq;
        const phase = state.phase;

        if (phase === 'awaiting_roll') {
          await play(state.activePlayerId, { type: 'ROLL_DICE' });
        } else if (phase === 'awaiting_end_turn') {
          await play(state.activePlayerId, { type: 'END_TURN' });
        } else if (phase === 'pending_purchase' || phase === 'pending_card') {
          // Lascia agire il timer automatico (DECLINE_PROPERTY / RESOLVE_CARD).
          expect(ts.server.timers.has(code)).toBe(true);
          scheduler.advance(15_000);
          sawTimerAction++;
        } else if (phase === 'auction') {
          expect(ts.server.timers.has(code)).toBe(true);
          const auction = state.auction!;
          const affordable = auction.activeBidders.find((id) => {
            if (id === auction.highestBidder) return false;
            const player = state.players.find((p) => p.id === id);
            return player !== undefined && !player.bankrupt && player.cash >= auction.minBid;
          });
          if (auction.highestBidder === null && affordable && sawAuctionBid < 4) {
            // Offerta reale: rinnova il timer; lo scadere farà passare gli altri.
            await play(affordable, { type: 'PLACE_BID', amount: auction.minBid });
            sawAuctionBid++;
          } else {
            scheduler.advance(15_000);
            sawTimerAction++;
          }
        } else if (phase === 'pending_debt') {
          const debt = state.debt!;
          const debtor = state.players.find((p) => p.id === debt.debtorId)!;
          if (debtor.cash >= debt.amount) await play(debt.debtorId, { type: 'PAY_DEBT' });
          else await play(debt.debtorId, { type: 'DECLARE_BANKRUPTCY' });
        } else {
          throw new Error(`fase inattesa: ${String(phase)}`);
        }

        // Attende che entrambi i client ricevano l'aggiornamento con lo stato successivo.
        const after = ts.server.rooms.get(code)!;
        expect(after.game!.seq).toBeGreaterThan(beforeSeq);
        const seqAfter = after.game!.seq;
        const [hostUpdate, guestUpdate] = await Promise.all([
          hostGame.waitFor((p) => !p.reset && p.game.seq === seqAfter),
          guestGame.waitFor((p) => !p.reset && p.game.seq === seqAfter),
        ]);
        expect(hostUpdate.game.seq).toBe(guestUpdate.game.seq);
        expect(hostUpdate.game.phase).toBe(after.game!.phase);

        // Controlla tutti gli aggiornamenti accumulati (inclusi eventuali passi intermedi).
        for (const payload of hostGame.events) assertPrivacy(payload, hostSession.playerId);
        for (const payload of guestGame.events) assertPrivacy(payload, guestSession.playerId);
        if (after.game!.pendingCard) {
          for (const latest of [hostGame.last()!, guestGame.last()!]) {
            expect(latest.game.pendingCard).toEqual(after.game!.pendingCard);
            expect(latest.game.pendingCard!.text).toBe(after.game!.pendingCard.text);
          }
          sawCardSnapshot++;
        }

        clock += 1000; // evita il rate limit per socket tra un comando e l'altro
        iterations++;
      }

      expect(iterations).toBeGreaterThan(4);
      if (finished) {
        const finalRoom = ts.server.rooms.get(code)!;
        expect(finalRoom.status).toBe('finished');
        expect(summaries).toHaveLength(1);
        expect(summaries[0]!.id).toBe(finalRoom.game!.gameId);
        expect(summaries[0]!.players).toHaveLength(2);
        expect(summaries[0]!.players.filter((p) => p.winner)).toHaveLength(1);
        const finishedUpdate = await guestGame.waitFor(
          (p) => !p.reset && p.game.phase === 'game_over',
        );
        expect(finishedUpdate.events.some((e) => e.type === 'GameEnded')).toBe(true);
        await guestRoom.waitFor((r) => r.status === 'finished');
      } else {
        expect(summaries).toHaveLength(0);
        expect(ts.server.rooms.get(code)!.status).toBe('playing');
      }
      // Con 15s di timer e 70 passi almeno qualche decisione è passata dal timer.
      expect(sawTimerAction).toBeGreaterThan(0);

      // Riconnessione dell'host con snapshot pubblico (ultimi 25 eventi).
      await closeClient(host);
      const host2 = await connectClient(ts.baseUrl, hostHttp.cookie);
      const snapshot = collectEvents<GameUpdatePayload>(host2, 'game:update');
      try {
        expect(await emitAck(host2, 'room:join', { code })).toEqual({ ok: true, data: { code } });
        const snap = await snapshot.waitFor((p) => p.reset === true);
        expect(snap.events.length).toBeLessThanOrEqual(25);
        assertPrivacy(snap, hostSession.playerId);
      } finally {
        await closeClient(host2);
      }
      void sawCardSnapshot;
    } finally {
      setMatchRecorder(null);
      await closeClient(host);
      await closeClient(guest);
      await ts.close();
    }
  });
});
