import Fastify, {
  type FastifyError,
  type FastifyInstance,
  type FastifyReply,
  type FastifyRequest,
} from 'fastify';
import cookie from '@fastify/cookie';
import fastifyStatic from '@fastify/static';
import fs from 'node:fs';
import path from 'node:path';
import { API, type AccountInfo, type ColorGroupId, type PlayerId, type SessionInfo } from '@monopoly/protocol';
import { resolveConfig, type ServerConfig, type ServerConfigOverrides } from './config.js';
import { recordMatchSummary, resolveAccountInfo } from './hooks.js';
import {
  isValidRoomCode,
  NAME_ERROR_MESSAGE,
  normalizeRoomCode,
  validateDisplayName,
} from './names.js';
import { MIN_PORTAL_SECRET_LENGTH, registerPortalRoutes } from './portal.js';
import { RoomManager } from './rooms.js';
import { SESSION_COOKIE, SessionService, toSessionInfo } from './session.js';
import { attachSockets, type AttachedSockets, type GameIOServer } from './sockets.js';
import type { TimerService } from './timers.js';
import { asRecord, describeError, MAX_PAYLOAD_BYTES } from './util.js';

export const SERVER_NAME = 'monopoly-3d';
export const SERVER_VERSION = '0.1.0';

/** Intervallo della pulizia periodica delle stanze scadute. */
const CLEANUP_INTERVAL_MS = 5 * 60_000;

export interface BuiltServer {
  app: FastifyInstance;
  io: GameIOServer;
  sockets: AttachedSockets;
  rooms: RoomManager;
  sessions: SessionService;
  timers: TimerService;
  config: ServerConfig;
  /** Chiude timer, Socket.IO, Fastify e il database delle stanze. */
  close(): Promise<void>;
}

function isDirectory(target: string): boolean {
  try {
    return fs.statSync(target).isDirectory();
  } catch {
    return false;
  }
}

/**
 * Costruisce il server (Fastify + Socket.IO + stanze) senza metterlo in ascolto.
 * I test possono passare override (DATA_DIR temporanea, logger:false, scheduler finto, ...)
 * e chiamare `app.listen({ port: 0 })`.
 */
export async function buildServer(overrides: ServerConfigOverrides = {}): Promise<BuiltServer> {
  const config = resolveConfig(overrides);

  const app = Fastify({
    logger: config.logger
      ? {
          level: config.logLevel,
          redact: ['req.headers.cookie', 'req.headers.authorization'],
        }
      : false,
    bodyLimit: MAX_PAYLOAD_BYTES,
    trustProxy: config.trustProxy,
  });

  await app.register(cookie);

  const sessions = new SessionService(config.sessionSecret, config.isProduction);
  const rooms = new RoomManager({
    dataDir: config.dataDir,
    engine: config.engine,
    now: config.now,
    logger: app.log,
    onMatchFinished: (summary) => recordMatchSummary(summary, app.log),
  });

  /* ------------------------------- errori -------------------------------- */

  app.setErrorHandler((error: FastifyError, request, reply) => {
    const statusCode =
      typeof error.statusCode === 'number' && error.statusCode >= 400 ? error.statusCode : 500;
    if (statusCode === 413) {
      return reply.code(413).send({
        ok: false,
        code: 'PAYLOAD_TOO_LARGE',
        message: 'Payload troppo grande (massimo 16 KB).',
      });
    }
    if (statusCode >= 500) {
      request.log.error({ err: describeError(error) }, 'Errore HTTP interno');
      return reply.code(500).send({
        ok: false,
        code: 'INTERNAL_ERROR',
        message: 'Errore interno del server.',
      });
    }
    return reply.code(statusCode).send({
      ok: false,
      code: typeof error.code === 'string' ? error.code : 'BAD_REQUEST',
      message: error.message,
    });
  });

  /* ------------------------------- API HTTP ------------------------------- */

  app.get(API.health, async () => ({
    ok: true as const,
    name: SERVER_NAME,
    version: SERVER_VERSION,
    time: config.now(),
    rooms: rooms.count(),
  }));

  const buildSessionInfo = async (request: FastifyRequest, session: { uid: string; name: string }): Promise<SessionInfo> => {
    let account: AccountInfo | null = null;
    try {
      account = await resolveAccountInfo(request);
    } catch (err) {
      request.log.warn({ err: describeError(err) }, 'Risoluzione account per /api/me fallita');
      account = null;
    }
    return toSessionInfo(session, account);
  };

  app.get(API.me, async (request, reply) => {
    const { session, isNew } = sessions.resolveRequest(request);
    if (isNew) {
      reply.setCookie(SESSION_COOKIE, sessions.encode(session), sessions.cookieOptions());
    }
    const info = await buildSessionInfo(request, session);
    return reply.send(info);
  });

  app.patch(API.updateMe, async (request, reply) => {
    const body = asRecord(request.body);
    const rawName = body?.name;
    if (typeof rawName !== 'string') {
      return reply.code(400).send({ ok: false, code: 'INVALID_NAME', message: NAME_ERROR_MESSAGE });
    }
    const name = validateDisplayName(rawName);
    if (!name) {
      return reply.code(400).send({ ok: false, code: 'INVALID_NAME', message: NAME_ERROR_MESSAGE });
    }
    const existing = sessions.readRequest(request);
    const uid = existing?.uid ?? sessions.createGuest().uid;
    sessions.updateName(uid, name);
    const session = { uid, name };
    reply.setCookie(SESSION_COOKIE, sessions.encode(session), sessions.cookieOptions());
    const info = await buildSessionInfo(request, session);
    return reply.send(info);
  });

  /* ------------------------- file statici + fallback SPA ------------------ */

  const webDist = config.webDist && isDirectory(config.webDist) ? config.webDist : null;
  const hasIndex = webDist !== null && fs.existsSync(path.join(webDist, 'index.html'));
  if (webDist) {
    await app.register(fastifyStatic, {
      root: webDist,
      prefix: '/',
      index: ['index.html'],
      wildcard: true,
    });
  }

  app.setNotFoundHandler((request: FastifyRequest, reply: FastifyReply) => {
    const rawUrl = request.raw.url ?? request.url;
    const pathname = rawUrl.split('?')[0] ?? '/';
    const isApi = pathname === '/api' || pathname.startsWith('/api/');
    const isSocket = pathname === '/socket.io' || pathname.startsWith('/socket.io/');

    if (!isApi && !isSocket && webDist && hasIndex && (request.method === 'GET' || request.method === 'HEAD')) {
      const lastSegment = pathname.slice(pathname.lastIndexOf('/') + 1);
      // Fallback SPA solo per rotte "pulite" (es. /r/ABCDEF, /account), non per asset mancanti.
      if (!lastSegment.includes('.')) {
        return reply.type('text/html; charset=utf-8').sendFile('index.html', webDist);
      }
    }
    return reply.code(404).send({
      ok: false,
      code: 'NOT_FOUND',
      message: 'Risorsa non trovata.',
    });
  });

  /* ------------------------------ Socket.IO ------------------------------- */

  const sockets = attachSockets({
    httpServer: app.server,
    rooms,
    sessions,
    scheduler: config.scheduler,
    now: config.now,
    trustProxy: config.trustProxy,
    logger: app.log,
  });
  sockets.syncAllTimers();

  if (config.portalSecret && config.portalSecret.length < MIN_PORTAL_SECRET_LENGTH) {
    app.log.error(`PORTAL_SECRET troppo corta (minimo ${MIN_PORTAL_SECRET_LENGTH} caratteri): lobby del portale spenta`);
  } else if (config.portalSecret) {
    registerPortalRoutes(app, { secret: config.portalSecret, rooms, sessions, sockets, now: config.now });
  }

  /* ----------------------- strumenti host (DEBUG_DICE) -------------------- */
  // Comandi amministrativi locali/disponibili con DEBUG_DICE=true: accettati dall'host
  // autenticato (cookie di sessione) oppure da loopback (console del server, curl su 127.0.0.1:3000).

  if (config.debugDice) {
    const resolveDebugActor = (
      request: FastifyRequest,
    ): { ok: true; actorId: string | null } | { ok: false; status: number; code: string; message: string } => {
      const session = sessions.readRequest(request);
      // Controllo sul socket TCP reale, non su X-Forwarded-For (non spoofabile dall'esterno).
      const remote = request.socket.remoteAddress ?? '';
      const fromLoopback = remote === '127.0.0.1' || remote === '::1' || remote === '::ffff:127.0.0.1';
      if (!session && !fromLoopback) {
        return {
          ok: false,
          status: 401,
          code: 'NOT_AUTHENTICATED',
          message: 'Apri questa pagina nel browser con la sessione dell\'host oppure usa la console del server.',
        };
      }
      return { ok: true, actorId: session ? session.uid : null };
    };

    const debugErrorStatus = (code: string): number => {
      if (code === 'ROOM_NOT_FOUND' || code === 'PLAYER_NOT_FOUND') return 404;
      if (code === 'NOT_HOST' || code === 'NOT_IN_ROOM') return 403;
      if (code === 'INVALID_DICE' || code === 'INVALID_CREDITOR' || code === 'INVALID_GROUP') return 400;
      if (code === 'ENGINE_ERROR') return 500;
      return 409;
    };

    const debugCode = (request: FastifyRequest): string | null => {
      const params = request.params as { code?: unknown };
      const code = normalizeRoomCode(params?.code);
      return isValidRoomCode(code) ? code : null;
    };

    app.post('/api/debug/room/:code/dice', async (request, reply) => {
      const auth = resolveDebugActor(request);
      if (!auth.ok) return reply.code(auth.status).send({ ok: false, code: auth.code, message: auth.message });
      const code = debugCode(request);
      if (!code) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Stanza non trovata.' });
      const body = asRecord(request.body);
      const rawDice = body?.dice;
      if (
        !Array.isArray(rawDice) ||
        rawDice.length !== 2 ||
        typeof rawDice[0] !== 'number' ||
        typeof rawDice[1] !== 'number'
      ) {
        return reply.code(400).send({
          ok: false,
          code: 'INVALID_DICE',
          message: 'Formato atteso: { "dice": [dado1, dado2] } con valori 1..6.',
        });
      }
      const result = rooms.setNextDice(code, auth.actorId, [rawDice[0], rawDice[1]]);
      if (!result.ok) {
        return reply.code(debugErrorStatus(result.code)).send({ ok: false, code: result.code, message: result.message });
      }
      request.log.info(
        {
          code,
          actor: auth.actorId ?? 'console-locale',
          dice: rawDice,
          seq: result.value.room.game?.seq ?? null,
        },
        'Prossimo tiro forzato (DEBUG_DICE)',
      );
      return reply.send({
        ok: true,
        code,
        dice: rawDice,
        message: `Prossimo tiro impostato: ${rawDice[0]} + ${rawDice[1]}.`,
      });
    });

    app.post('/api/debug/room/:code/bankrupt', async (request, reply) => {
      const auth = resolveDebugActor(request);
      if (!auth.ok) return reply.code(auth.status).send({ ok: false, code: auth.code, message: auth.message });
      const code = debugCode(request);
      if (!code) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Stanza non trovata.' });
      const room = rooms.get(code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Stanza non trovata.' });
      const body = asRecord(request.body);
      const rawPlayerId = body?.playerId;
      const rawName = body?.name;
      const normName = (value: string): string => value.trim().toLowerCase();
      const target = room.players.find(
        (p) =>
          (typeof rawPlayerId === 'string' && p.id === rawPlayerId) ||
          (typeof rawName === 'string' && normName(p.name) === normName(rawName)),
      );
      if (!target) {
        return reply.code(404).send({ ok: false, code: 'PLAYER_NOT_FOUND', message: 'Giocatore non trovato nella stanza.' });
      }
      let creditorId: PlayerId | 'bank' = 'bank';
      const rawCreditor = body?.creditorId;
      if (typeof rawCreditor === 'string' && rawCreditor.trim() !== '' && rawCreditor !== 'bank') {
        const creditor =
          room.players.find((p) => p.id === rawCreditor) ??
          room.players.find((p) => normName(p.name) === normName(rawCreditor));
        if (!creditor) {
          return reply.code(400).send({
            ok: false,
            code: 'INVALID_CREDITOR',
            message: 'Creditore non trovato (usa "bank" oppure l\'id/nome di un giocatore della stanza).',
          });
        }
        creditorId = creditor.id;
      }
      const result = rooms.forceBankruptcy(code, auth.actorId, target.id, creditorId);
      if (!result.ok) {
        return reply.code(debugErrorStatus(result.code)).send({ ok: false, code: result.code, message: result.message });
      }
      sockets.refreshRoom(code);
      const creditorLabel =
        creditorId === 'bank' ? 'bank' : (room.players.find((p) => p.id === creditorId)?.name ?? creditorId);
      request.log.info(
        {
          code,
          actor: auth.actorId ?? 'console-locale',
          player: target.name,
          creditor: creditorLabel,
          seq: result.value.room.game?.seq ?? null,
          finished: result.value.finished,
        },
        'Bancarotta forzata (DEBUG_DICE)',
      );
      return reply.send({
        ok: true,
        code,
        player: target.name,
        playerId: target.id,
        creditor: creditorLabel,
        events: result.value.events.map((event) => event.type),
        finished: result.value.finished,
        seq: result.value.room.game?.seq ?? null,
      });
    });

    app.post('/api/debug/room/:code/monopoly', async (request, reply) => {
      const auth = resolveDebugActor(request);
      if (!auth.ok) return reply.code(auth.status).send({ ok: false, code: auth.code, message: auth.message });
      const code = debugCode(request);
      if (!code) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Stanza non trovata.' });
      const room = rooms.get(code);
      if (!room) return reply.code(404).send({ ok: false, code: 'ROOM_NOT_FOUND', message: 'Stanza non trovata.' });
      const body = asRecord(request.body);
      const rawPlayerId = body?.playerId;
      const rawName = body?.name;
      const normName = (value: string): string => value.trim().toLowerCase();
      const target = room.players.find(
        (p) =>
          (typeof rawPlayerId === 'string' && p.id === rawPlayerId) ||
          (typeof rawName === 'string' && normName(p.name) === normName(rawName)),
      );
      if (!target) {
        return reply.code(404).send({ ok: false, code: 'PLAYER_NOT_FOUND', message: 'Giocatore non trovato nella stanza.' });
      }
      const rawGroup = body?.group;
      if (rawGroup !== undefined && (typeof rawGroup !== 'string' || rawGroup.trim() === '')) {
        return reply.code(400).send({
          ok: false,
          code: 'INVALID_GROUP',
          message: 'Il gruppo deve essere un id colore valido (es. "brown", "lightblue", ...).',
        });
      }
      const group = typeof rawGroup === 'string' ? (rawGroup.trim() as ColorGroupId) : undefined;
      const result = rooms.grantMonopoly(code, auth.actorId, target.id, group);
      if (!result.ok) {
        return reply.code(debugErrorStatus(result.code)).send({ ok: false, code: result.code, message: result.message });
      }
      sockets.refreshRoom(code);
      request.log.info(
        {
          code,
          actor: auth.actorId ?? 'console-locale',
          player: target.name,
          group: result.value.group,
          seq: result.value.room.game?.seq ?? null,
        },
        'Monopolio assegnato (DEBUG_DICE)',
      );
      return reply.send({
        ok: true,
        code,
        player: target.name,
        playerId: target.id,
        group: result.value.group,
        groupName: result.value.groupName,
        spaces: result.value.spaces,
        events: result.value.events.map((event) => event.type),
        seq: result.value.room.game?.seq ?? null,
        message: `Monopolio ${result.value.groupName} assegnato a ${target.name}: ${result.value.spaces.map((s) => s.name).join(', ')}.`,
      });
    });
  }

  /* ------------------------- pulizia stanze scadute ----------------------- */

  const cleanupTimer = setInterval(() => {
    try {
      const removed = rooms.cleanup();
      for (const code of removed) sockets.cancelRoomTimer(code);
    } catch (err) {
      app.log.error({ err: describeError(err) }, 'Pulizia periodica delle stanze fallita');
    }
  }, CLEANUP_INTERVAL_MS);
  if (typeof cleanupTimer.unref === 'function') cleanupTimer.unref();

  let closed = false;
  async function close(): Promise<void> {
    if (closed) return;
    closed = true;
    clearInterval(cleanupTimer);
    sockets.close();
    try {
      sockets.io.disconnectSockets(true);
    } catch {
      // ignora: si sta chiudendo
    }
    try {
      await app.close();
    } catch (err) {
      app.log.warn({ err: describeError(err) }, 'Chiusura Fastify fallita');
    }
    try {
      await sockets.io.close();
    } catch {
      // ignora: il server HTTP potrebbe essere già chiuso
    }
    rooms.close();
  }

  return {
    app,
    io: sockets.io,
    sockets,
    rooms,
    sessions,
    timers: sockets.timers,
    config,
    close,
  };
}
