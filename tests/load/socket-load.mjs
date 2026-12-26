#!/usr/bin/env node
/**
 * Test di carico Socket.IO per Monopoly 3D.
 *
 * Crea N stanze private con P giocatori ciascuna (default 10 stanze × 2),
 * usando una sessione ospite distinta per giocatore (cookie da GET /api/me),
 * avvia la partita e gioca alcune azioni reali via `game:command`, misurando
 * latenze ed errori.
 *
 * Uso:
 *   node tests/load/socket-load.mjs
 *
 * Variabili d'ambiente:
 *   LOAD_BASE_URL   default http://localhost:3111
 *   LOAD_ROOMS      default 10
 *   LOAD_PLAYERS    default 2 (2..4)
 *   LOAD_ACTIONS    default 8 (azioni riuscite per stanza)
 *   LOAD_XFF        se "1", invia X-Forwarded-For distinto per stanza/giocatore
 *                   (richiede TRUST_PROXY=true sul server, per superare il
 *                   rate limit di 5 creazioni stanza/minuto per IP)
 *   LOAD_CONCURRENCY default numero di stanze (tutte in parallelo)
 */
import { io } from 'socket.io-client';

const BASE = (process.env.LOAD_BASE_URL ?? 'http://localhost:3111').replace(/\/$/, '');
const ROOMS = positiveInt(process.env.LOAD_ROOMS, 10);
const PLAYERS = clamp(positiveInt(process.env.LOAD_PLAYERS, 2), 2, 4);
const ACTIONS = positiveInt(process.env.LOAD_ACTIONS, 8);
const USE_XFF = process.env.LOAD_XFF === '1';
const CONCURRENCY = clamp(positiveInt(process.env.LOAD_CONCURRENCY, ROOMS), 1, ROOMS);
const ACK_TIMEOUT_MS = 12_000;

function positiveInt(raw, fallback) {
  const n = Number.parseInt(String(raw ?? ''), 10);
  return Number.isFinite(n) && n > 0 ? n : fallback;
}
function clamp(n, min, max) {
  return Math.max(min, Math.min(max, n));
}
function xffFor(roomIndex, playerIndex) {
  return USE_XFF ? `10.${20 + Math.floor(roomIndex / 250)}.${(roomIndex % 250) + 1}.${playerIndex + 1}` : null;
}
function sleep(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}
function percentile(values, p) {
  if (values.length === 0) return null;
  const sorted = [...values].sort((a, b) => a - b);
  const idx = Math.min(sorted.length - 1, Math.max(0, Math.ceil((p / 100) * sorted.length) - 1));
  return round(sorted[idx]);
}
function round(n) {
  return Math.round(n * 100) / 100;
}
function stats(values) {
  if (values.length === 0) return { count: 0, avg: null, p50: null, p95: null, p99: null, max: null };
  const sum = values.reduce((a, b) => a + b, 0);
  return {
    count: values.length,
    avg: round(sum / values.length),
    p50: percentile(values, 50),
    p95: percentile(values, 95),
    p99: percentile(values, 99),
    max: round(Math.max(...values)),
  };
}

class Metrics {
  constructor() {
    this.create = [];
    this.join = [];
    this.start = [];
    this.command = [];
    this.firstGameUpdate = [];
    this.errors = [];
    this.roomsCreated = 0;
    this.roomsStarted = 0;
    this.roomsFinished = 0;
    this.socketsConnected = 0;
    this.gameUpdates = 0;
    this.eventsReceived = 0;
    this.actionsOk = 0;
    this.actionsFailed = 0;
    this.roomsReachedGameOver = 0;
  }
  error(where, code, message) {
    this.errors.push({ where, code, message });
  }
  summary() {
    const allCommands = [...this.command];
    return {
      baseUrl: BASE,
      config: { rooms: ROOMS, playersPerRoom: PLAYERS, actionsPerRoom: ACTIONS, concurrency: CONCURRENCY, xff: USE_XFF },
      roomsCreated: this.roomsCreated,
      roomsStarted: this.roomsStarted,
      roomsFinished: this.roomsFinished,
      roomsReachedGameOver: this.roomsReachedGameOver,
      socketsConnected: this.socketsConnected,
      gameUpdatesReceived: this.gameUpdates,
      eventsReceived: this.eventsReceived,
      actionsOk: this.actionsOk,
      actionsFailed: this.actionsFailed,
      errorsCount: this.errors.length,
      errorsSample: this.errors.slice(0, 12),
      latencyMs: {
        roomCreate: stats(this.create),
        roomJoin: stats(this.join),
        startGame: stats(this.start),
        firstGameUpdate: stats(this.firstGameUpdate),
        command: stats(this.command),
        allCommands: stats(allCommands),
      },
    };
  }
}

async function fetchGuest(index) {
  const headers = index.xff ? { 'x-forwarded-for': index.xff } : undefined;
  const res = await fetch(`${BASE}/api/me`, { headers });
  if (!res.ok) throw new Error(`GET /api/me -> HTTP ${res.status}`);
  const setCookies =
    typeof res.headers.getSetCookie === 'function'
      ? res.headers.getSetCookie()
      : [res.headers.get('set-cookie')].filter(Boolean);
  const cookie = setCookies.map((c) => c.split(';')[0]).join('; ');
  if (!cookie) throw new Error('GET /api/me non ha impostato il cookie di sessione');
  const session = await res.json();
  return { cookie, playerId: session.playerId, name: session.name };
}

function connectSocket(guest, xff, label) {
  return new Promise((resolve, reject) => {
    const headers = { Cookie: guest.cookie };
    if (xff) headers['X-Forwarded-For'] = xff;
    const socket = io(BASE, {
      transports: ['websocket'],
      extraHeaders: headers,
      reconnection: false,
      timeout: 10_000,
      forceNew: true,
    });
    const timer = setTimeout(() => {
      socket.close();
      reject(new Error(`${label}: timeout connessione socket`));
    }, 10_000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve(socket);
    });
    socket.once('connect_error', (err) => {
      clearTimeout(timer);
      socket.close();
      reject(new Error(`${label}: connect_error ${err?.message ?? err}`));
    });
  });
}

function emitAck(socket, event, payload) {
  return new Promise((resolve, reject) => {
    const started = performance.now();
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      reject(new Error(`timeout ack ${event}`));
    }, ACK_TIMEOUT_MS);
    const callback = (res) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve({ res, ms: performance.now() - started });
    };
    if (payload === undefined) socket.emit(event, callback);
    else socket.emit(event, payload, callback);
  });
}

async function waitFor(predicate, timeoutMs, label) {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (predicate()) return;
    await sleep(10);
  }
  throw new Error(`timeout in attesa di ${label}`);
}

function chooseAction(game) {
  if (!game || game.phase === 'game_over') return null;
  switch (game.phase) {
    case 'awaiting_roll':
      return { actor: game.activePlayerId, command: { type: 'ROLL_DICE' } };
    case 'awaiting_end_turn':
      return { actor: game.activePlayerId, command: { type: 'END_TURN' } };
    case 'pending_purchase': {
      const pp = game.pendingPurchase;
      const buyer = game.players.find((p) => p.id === pp.playerId);
      return {
        actor: pp.playerId,
        command: buyer && buyer.cash >= pp.price ? { type: 'BUY_PROPERTY' } : { type: 'DECLINE_PROPERTY' },
      };
    }
    case 'pending_card':
      return { actor: game.activePlayerId, command: { type: 'RESOLVE_CARD' } };
    case 'pending_debt': {
      const debt = game.debt;
      const debtor = game.players.find((p) => p.id === debt.debtorId);
      return {
        actor: debt.debtorId,
        command: debtor && debtor.cash >= debt.amount ? { type: 'PAY_DEBT' } : { type: 'DECLARE_BANKRUPTCY' },
      };
    }
    case 'auction': {
      const a = game.auction;
      if (a.highestBidder === null) {
        const actorId = a.activeBidders[0];
        const p = game.players.find((x) => x.id === actorId);
        if (p && p.cash >= a.minBid) {
          return { actor: actorId, command: { type: 'PLACE_BID', amount: a.minBid } };
        }
        return { actor: actorId, command: { type: 'PASS_BID' } };
      }
      const other = a.activeBidders.find((id) => id !== a.highestBidder);
      if (other) return { actor: other, command: { type: 'PASS_BID' } };
      return null;
    }
    default:
      return null;
  }
}

async function runRoom(roomIndex, metrics) {
  const labelBase = `room-${roomIndex}`;
  const sockets = [];
  try {
    // 1) Sessioni ospite distinte via HTTP /api/me
    const guests = [];
    for (let p = 0; p < PLAYERS; p++) {
      const guest = await fetchGuest({ xff: xffFor(roomIndex, p) });
      guests.push(guest);
    }

    // 2) Connessioni WebSocket
    for (let p = 0; p < PLAYERS; p++) {
      const socket = await connectSocket(guests[p], xffFor(roomIndex, p), `${labelBase}-p${p}`);
      metrics.socketsConnected += 1;
      sockets.push(socket);
    }

    const byPlayerId = new Map();
    let latestGame = null;
    let gameUpdates = 0;
    let eventsCount = 0;
    let latestStartAt = 0;

    sockets.forEach((socket, p) => {
      byPlayerId.set(guests[p].playerId, { socket, guest: guests[p], index: p });
      socket.on('game:update', (payload) => {
        if (p === 0) {
          gameUpdates += 1;
          latestGame = payload.game;
          eventsCount += payload.events.length;
          metrics.gameUpdates += 1;
          metrics.eventsReceived += payload.events.length;
          if (latestStartAt && payload.reset) metrics.firstGameUpdate.push(performance.now() - latestStartAt);
        }
      });
      socket.on('connect_error', (err) => metrics.error(`${labelBase}-p${p}`, 'WS_ERROR', err?.message ?? String(err)));
    });

    let roomUpdates = 0;
    let lastRoom = null;
    sockets[0].on('room:update', (room) => {
      roomUpdates += 1;
      lastRoom = room;
    });

    // 3) Creazione stanza (host = giocatore 0)
    const createResult = await emitAck(sockets[0], 'room:create', {
      name: `CaricoHost${roomIndex}`,
      tokenId: 'tophat',
    });
    metrics.create.push(createResult.ms);
    if (!createResult.res.ok) {
      metrics.error(`${labelBase}-host`, createResult.res.code, createResult.res.message);
      return;
    }
    const code = createResult.res.data.code;
    metrics.roomsCreated += 1;

    // 4) Ingresso ospiti
    for (let p = 1; p < PLAYERS; p++) {
      const joinResult = await emitAck(sockets[p], 'room:join', {
        code,
        name: `CaricoOspite${roomIndex}_${p}`,
      });
      metrics.join.push(joinResult.ms);
      if (!joinResult.res.ok) {
        metrics.error(`${labelBase}-p${p}`, joinResult.res.code, joinResult.res.message);
        return;
      }
    }
    await waitFor(
      () => lastRoom && lastRoom.players?.length === PLAYERS,
      5_000,
      `${labelBase}: room:update con ${PLAYERS} giocatori`,
    );

    // 5) Avvio partita
    latestStartAt = performance.now();
    const startResult = await emitAck(sockets[0], 'room:startGame');
    metrics.start.push(startResult.ms);
    if (!startResult.res.ok) {
      metrics.error(`${labelBase}-start`, startResult.res.code, startResult.res.message);
      return;
    }
    metrics.roomsStarted += 1;
    await waitFor(() => latestGame !== null && gameUpdates >= 1, 5_000, `${labelBase}: primo game:update`);
    latestStartAt = 0;

    // 6) Azioni di gioco
    let okActions = 0;
    let attempts = 0;
    const maxAttempts = ACTIONS * 2 + 12;
    while (okActions < ACTIONS && attempts < maxAttempts) {
      attempts += 1;
      if (!latestGame || latestGame.phase === 'game_over') break;
      const action = chooseAction(latestGame);
      if (!action) {
        await sleep(15);
        continue;
      }
      const target = byPlayerId.get(action.actor);
      if (!target) {
        metrics.error(`${labelBase}-action`, 'NO_SOCKET', `Nessun socket per ${action.actor}`);
        break;
      }
      const updatesBefore = gameUpdates;
      try {
        const cmdResult = await emitAck(target.socket, 'game:command', { command: action.command });
        if (!cmdResult.res.ok) {
          metrics.actionsFailed += 1;
          metrics.error(
            `${labelBase}-${action.command.type}`,
            cmdResult.res.code,
            cmdResult.res.message,
          );
          // Attende comunque un attimo per non martellare sul rate limit.
          if (cmdResult.res.code === 'RATE_LIMITED') await sleep(120);
          continue;
        }
        metrics.command.push(cmdResult.ms);
        metrics.actionsOk += 1;
        okActions += 1;
        await waitFor(
          () => gameUpdates > updatesBefore || (latestGame && latestGame.phase === 'game_over'),
          5_000,
          `${labelBase}: aggiornamento dopo ${action.command.type}`,
        );
      } catch (err) {
        metrics.actionsFailed += 1;
        metrics.error(`${labelBase}-${action.command.type}`, 'TIMEOUT', err?.message ?? String(err));
        break;
      }
    }

    if (latestGame?.phase === 'game_over') metrics.roomsReachedGameOver += 1;
    metrics.roomsFinished += 1;
  } catch (err) {
    metrics.error(labelBase, 'ROOM_ERROR', err?.message ?? String(err));
  } finally {
    for (const socket of sockets) {
      try {
        socket.removeAllListeners();
        socket.disconnect();
      } catch {
        // ignore
      }
    }
  }
}

async function main() {
  const startedAt = Date.now();
  const metrics = new Metrics();
  console.log(`[load] target=${BASE} rooms=${ROOMS} players=${PLAYERS} actions=${ACTIONS} concurrency=${CONCURRENCY} xff=${USE_XFF}`);

  // Pool con concorrenza limitata.
  let nextRoom = 0;
  const workers = Array.from({ length: CONCURRENCY }, async () => {
    while (nextRoom < ROOMS) {
      const index = nextRoom++;
      await runRoom(index, metrics);
    }
  });
  await Promise.all(workers);

  const elapsedMs = Date.now() - startedAt;
  const summary = metrics.summary();
  console.log('\n=== Risultati test di carico Socket.IO ===');
  console.log(`Durata totale: ${elapsedMs} ms`);
  console.log(`Stanze create: ${summary.roomsCreated}/${ROOMS} · avviate: ${summary.roomsStarted}/${ROOMS} · completate: ${summary.roomsFinished}/${ROOMS}`);
  console.log(`Socket connessi: ${summary.socketsConnected} · game:update ricevuti (host): ${summary.gameUpdatesReceived} · eventi: ${summary.eventsReceived}`);
  console.log(`Azioni riuscite: ${summary.actionsOk} · fallite: ${summary.actionsFailed} · errori totali: ${summary.errorsCount}`);
  const table = {
    roomCreate: summary.latencyMs.roomCreate,
    roomJoin: summary.latencyMs.roomJoin,
    startGame: summary.latencyMs.startGame,
    firstGameUpdate: summary.latencyMs.firstGameUpdate,
    command: summary.latencyMs.command,
  };
  console.log('Latenze (ms) [count, avg, p50, p95, p99, max]:');
  for (const [name, s] of Object.entries(table)) {
    console.log(`  ${name.padEnd(16)} ${JSON.stringify(s)}`);
  }
  if (summary.errorsCount > 0) {
    console.log('Primi errori:', JSON.stringify(summary.errorsSample, null, 2));
  }
  console.log('\nLOAD_SUMMARY_JSON ' + JSON.stringify({ elapsedMs, ...summary }));

  const ok =
    summary.errorsCount === 0 &&
    summary.roomsStarted === ROOMS &&
    summary.actionsOk === ROOMS * ACTIONS;
  if (!ok) {
    console.error('[load] Test di carico NON superato (errori o stanze/azioni incomplete).');
    process.exitCode = 1;
  } else {
    console.log('[load] Test di carico superato senza errori.');
  }
}

main().catch((err) => {
  console.error('[load] Errore fatale:', err);
  process.exitCode = 1;
});
