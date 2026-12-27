import type { Server as HttpServer } from 'node:http';
import { Server, type DefaultEventsMap, type Socket } from 'socket.io';
import { AUCTION_BID_COOLDOWN_MS, REACTION_COOLDOWN_MS } from '@monopoly/protocol';
import type {
  Ack,
  AckErr,
  ClientToServerEvents,
  GameCommandInput,
  GameEvent,
  GameUpdatePayload,
  PlayerId,
  RoomChooseTokenInput,
  RoomCreateInput,
  RoomJoinInput,
  GameWithdrawInput,
  RoomKickInput,
  RoomPauseInput,
  RoomReactInput,
  RoomSetReadyInput,
  RoomUpdateSettingsInput,
  ServerToClientEvents,
  TokenId,
} from '@monopoly/protocol';
import { botDelayFor } from './bots.js';
import { validateDisplayName, isValidRoomCode, NAME_ERROR_MESSAGE, normalizeRoomCode } from './names.js';
import type { RoomManager, RoomRecord } from './rooms.js';
import type { GuestSession, SessionService } from './session.js';
import { TimerService, timerDelayFor, type TimerScheduler } from './timers.js';
import { asRecord, describeError, exceedsPayloadLimit } from './util.js';
import {
  formatZodError,
  INVALID_TOKEN_MESSAGE,
  parseGameCommand,
  parseTokenId,
  roomKickSchema,
  roomPauseSchema,
  roomReactSchema,
  roomSetReadySchema,
  roomSettingsPatchSchema,
  sessionUpdateNameSchema,
} from './validation.js';

export interface SocketData {
  session: GuestSession;
  persistent: boolean;
  roomCode: string | null;
}

export type GameIOServer = Server<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, SocketData>;
export type GameSocket = Socket<ClientToServerEvents, ServerToClientEvents, DefaultEventsMap, SocketData>;

export interface SocketLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

export interface AttachSocketsDeps {
  httpServer: HttpServer;
  rooms: RoomManager;
  sessions: SessionService;
  scheduler: TimerScheduler;
  now: () => number;
  trustProxy: boolean;
  logger: SocketLogger;
}

export interface AttachedSockets {
  io: GameIOServer;
  timers: TimerService;
  /** Ricalcola e pianifica i timer di tutte le stanze (es. dopo un riavvio). */
  syncAllTimers(): void;
  /** Reinvia room:update e snapshot game:update (reset:true) a tutti i socket della stanza. */
  refreshRoom(code: string): void;
  /** Chiude la stanza e avvisa chi è collegato. */
  closeRoom(code: string, reason: string): void;
  cancelRoomTimer(code: string): void;
  syncRoomTimer(code: string): void;
  /** Chiude timer e connessioni (non chiude il server HTTP). */
  close(): void;
}

const NOT_IN_ROOM_MESSAGE = 'Non sei in nessuna stanza.';
const TOO_LARGE_MESSAGE = 'Payload troppo grande (massimo 16 KB).';

/** Limite comandi di gioco per socket: 10 al secondo (finestra scorrevole). */
export const GAME_COMMANDS_PER_SECOND = 10;
/** Limite creazioni stanza per IP: 5 al minuto. */
export const ROOM_CREATES_PER_MINUTE = 5;

/* -------------------------------------------------------------------------- */
/*                                Rate limiter                                */
/* -------------------------------------------------------------------------- */

/** Finestra scorrevole semplice per un singolo socket. */
export class SlidingWindowLimiter {
  private hits: number[] = [];

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
  ) {}

  allow(now: number): boolean {
    while (this.hits.length > 0 && now - this.hits[0]! >= this.windowMs) {
      this.hits.shift();
    }
    if (this.hits.length >= this.limit) return false;
    this.hits.push(now);
    return true;
  }
}

/** Finestra scorrevole per chiave (es. IP) con pulizia delle voci scadute. */
export class KeyedRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys = 5000,
  ) {}

  allow(key: string, now: number): boolean {
    const fresh = (this.hits.get(key) ?? []).filter((t) => now - t < this.windowMs);
    if (fresh.length >= this.limit) {
      this.hits.set(key, fresh);
      return false;
    }
    fresh.push(now);
    this.hits.set(key, fresh);
    if (this.hits.size > this.maxKeys) this.prune(now);
    return true;
  }

  private prune(now: number): void {
    for (const [key, hits] of this.hits) {
      const kept = hits.filter((t) => now - t < this.windowMs);
      if (kept.length === 0) this.hits.delete(key);
      else this.hits.set(key, kept);
    }
  }
}

/**
 * Pausa minima tra due azioni riuscite della stessa chiave. A differenza dei limiter qui sopra
 * controllo e registrazione sono separati: un'offerta respinta dal motore (es. superata un attimo
 * prima da un altro) non consuma il turno di attesa.
 */
export class KeyedCooldown {
  private readonly last = new Map<string, number>();

  constructor(
    private readonly cooldownMs: number,
    private readonly maxKeys = 5000,
  ) {}

  /** Millisecondi ancora da attendere; 0 se l'azione è consentita. */
  remaining(key: string, now: number): number {
    const at = this.last.get(key);
    return at === undefined ? 0 : Math.max(0, at + this.cooldownMs - now);
  }

  mark(key: string, now: number): void {
    this.last.set(key, now);
    if (this.last.size <= this.maxKeys) return;
    for (const [k, at] of this.last) {
      if (now - at >= this.cooldownMs) this.last.delete(k);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                                   Helpers                                  */
/* -------------------------------------------------------------------------- */

function okAck<T>(data: T): { ok: true; data: T } {
  return { ok: true, data };
}

function errAck(code: string, message: string): AckErr {
  return { ok: false, code, message };
}

function clientIp(socket: GameSocket, trustProxy: boolean): string {
  if (trustProxy) {
    const header = socket.handshake.headers['x-forwarded-for'];
    const raw = Array.isArray(header) ? header[0] : header;
    if (typeof raw === 'string') {
      const first = raw.split(',')[0]?.trim();
      if (first) return first;
    }
  }
  return socket.handshake.address || 'unknown';
}

/* -------------------------------------------------------------------------- */
/*                              Attach Socket.IO                              */
/* -------------------------------------------------------------------------- */

export function attachSockets(deps: AttachSocketsDeps): AttachedSockets {
  const { httpServer, rooms, sessions, scheduler, now, trustProxy, logger } = deps;

  const io: GameIOServer = new Server(httpServer, {
    path: '/socket.io',
    serveClient: false,
    // Limite di trasporto più permissivo del limite logico (16 KB sul payload dell'evento,
    // controllato in ogni handler), così un payload oversize riceve un ack PAYLOAD_TOO_LARGE.
    maxHttpBufferSize: 64 * 1024,
  });

  const createLimiter = new KeyedRateLimiter(ROOM_CREATES_PER_MINUTE, 60_000);
  // Per stanza + giocatore (non per socket): più schede aperte non aggirano la pausa.
  const bidCooldown = new KeyedCooldown(AUCTION_BID_COOLDOWN_MS);

  const reactionCooldown = new KeyedCooldown(REACTION_COOLDOWN_MS);

  const timers = new TimerService(scheduler, (code) => handleTimerFire(code));
  /* Bot: una mossa alla volta, dopo il tempo delle animazioni degli ultimi eventi. */
  const botTimers = new TimerService(scheduler, (code) => playBotMove(code));
  const botReadyAt = new Map<string, number>();
  /** Ultimo turno in cui ogni bot ha proposto uno scambio: al massimo uno ogni 4 turni del tavolo. */
  const botProposedAt = new Map<string, number>();

  function botMove(room: RoomRecord): ReturnType<RoomManager['nextBotMove']> {
    const { gameId, turnNumber } = room.game ?? { gameId: '', turnNumber: 0 };
    return rooms.nextBotMove(room, (id) => turnNumber - (botProposedAt.get(`${gameId}:${id}`) ?? -4) >= 4);
  }

  function playBotMove(code: string): void {
    const room = rooms.get(code);
    const move = room ? botMove(room) : null;
    if (!room?.game || !move) return;
    if (move.command.type === 'PROPOSE_TRADE') {
      botProposedAt.set(`${room.game.gameId}:${move.playerId}`, room.game.turnNumber);
    }
    const res = rooms.applyGameCommand(code, move.playerId, move.command, { auto: true });
    if (!res.ok) return;
    emitGameUpdate(code, res.value.events, false);
    broadcastRoom(code);
    syncTimer(code);
  }

  function forgetBots(code: string): void {
    botReadyAt.delete(code);
    const gameId = rooms.get(code)?.game?.gameId;
    if (!gameId) return;
    for (const key of botProposedAt.keys()) if (key.startsWith(`${gameId}:`)) botProposedAt.delete(key);
  }

  /* ------------------------------- broadcast ------------------------------ */

  function socketsInRoom(code: string): GameSocket[] {
    const found: GameSocket[] = [];
    for (const socket of io.sockets.sockets.values()) {
      const candidate = socket as unknown as GameSocket;
      if (candidate.data?.roomCode === code) found.push(candidate);
    }
    return found;
  }

  function detachSocket(socket: GameSocket): void {
    const code = socket.data.roomCode;
    socket.data.roomCode = null;
    if (code) socket.leave(code);
  }

  function detachOtherSockets(code: string, playerId: PlayerId, keepSocketId: string): void {
    for (const other of socketsInRoom(code)) {
      if (other.id === keepSocketId || other.data.session.uid !== playerId) continue;
      if (rooms.get(code)?.portal) {
        other.emit('room:closed', { reason: 'Stai giocando da un’altra scheda o dispositivo.', code: 'MOVED' });
      }
      detachSocket(other);
    }
  }

  function notifyAndDetachPlayer(
    code: string,
    playerId: PlayerId,
    event: 'room:kicked' | 'room:closed',
    payload: { reason: string },
  ): void {
    for (const target of socketsInRoom(code)) {
      if (target.data.session.uid !== playerId) continue;
      try {
        target.emit(event, payload);
      } catch (err) {
        logger.warn({ code, err: describeError(err) }, 'Invio notifica al giocatore fallito');
      }
      detachSocket(target);
    }
  }

  /** Invia room:update con RoomState filtrata a tutti i socket della stanza. */
  function broadcastRoom(code: string): void {
    const room = rooms.get(code);
    if (!room) return;
    for (const socket of socketsInRoom(code)) {
      const uid = socket.data.session.uid;
      try {
        socket.emit('room:update', rooms.toRoomState(room, uid));
      } catch (err) {
        logger.warn({ code, err: describeError(err) }, 'Invio room:update fallito');
      }
    }
  }

  /** Invia game:update con vista ed eventi filtrati per ogni destinatario. */
  function emitGameUpdate(code: string, events: GameEvent[], reset: boolean): void {
    const room = rooms.get(code);
    if (!room?.game) return;
    botReadyAt.set(code, now() + botDelayFor(events));
    for (const socket of socketsInRoom(code)) {
      emitGameUpdateToSocket(socket, room, events, reset);
    }
  }

  function emitGameUpdateToSocket(socket: GameSocket, room: RoomRecord, events: GameEvent[], reset: boolean): void {
    const uid = socket.data.session.uid;
    try {
      const game = rooms.viewForRoom(room, uid);
      if (!game) return;
      const payload: GameUpdatePayload = {
        game,
        events: rooms.filterEvents(events, uid),
        reset,
      };
      socket.emit('game:update', payload);
    } catch (err) {
      logger.warn({ code: room.code, err: describeError(err) }, 'Invio game:update fallito');
    }
  }

  /** Snapshot di rientro: reset:true con gli ultimi 25 eventi filtrati per il destinatario. */
  function sendReconnectSnapshot(socket: GameSocket, code: string): void {
    const room = rooms.get(code);
    if (!room?.game) return;
    try {
      const uid = socket.data.session.uid;
      const game = rooms.viewForRoom(room, uid);
      if (!game) return;
      const payload: GameUpdatePayload = {
        game,
        events: rooms.snapshotEvents(room, uid),
        reset: true,
      };
      socket.emit('game:update', payload);
    } catch (err) {
      logger.warn({ code, err: describeError(err) }, 'Invio snapshot di rientro fallito');
    }
  }

  /** Notifica a tutti i socket della stanza lo stato aggiornato (dopo modifiche amministrative). */
  function refreshRoom(code: string): void {
    const room = rooms.get(code);
    if (!room) return;
    broadcastRoom(code);
    if (!room.game) return;
    for (const socket of socketsInRoom(code)) sendReconnectSnapshot(socket, code);
    syncTimer(code);
  }

  /* --------------------------------- timer -------------------------------- */

  function syncTimer(code: string): void {
    const room = rooms.get(code);

    if (room && botMove(room)) botTimers.schedule(code, Math.max(0, (botReadyAt.get(code) ?? 0) - now()));
    else botTimers.cancel(code);
    if (room?.status !== 'playing') forgetBots(code);

    const delay = room ? timerDelayFor(room, now()) : null;
    if (!room || delay === null) {
      timers.cancel(code);
      return;
    }
    timers.schedule(code, delay);
  }

  function handleTimerFire(code: string): void {
    try {
      const res = rooms.autoResolveTimeout(code);
      if (!res.ok) return;
      const { steps } = res.value;
      for (const step of steps) emitGameUpdate(code, step.events, false);
      if (steps.length > 0) broadcastRoom(code);
      syncTimer(code);
    } catch (err) {
      logger.error({ code, err: describeError(err) }, 'Errore nell\'esecuzione del timer di gioco');
      try {
        syncTimer(code);
      } catch {
        // ignora: il prossimo cambio di stato riproverà
      }
    }
  }

  /* ------------------------------- sessioni ------------------------------- */

  io.use((socket, next) => {
    try {
      const resolved = sessions.resolveHandshake(socket.handshake.headers.cookie);
      socket.data.session = resolved.session;
      socket.data.persistent = resolved.persistent;
      socket.data.roomCode = null;
      next();
    } catch (err) {
      logger.error({ err: describeError(err) }, 'Risoluzione sessione socket fallita');
      next(new Error('SESSION_ERROR'));
    }
  });

  /* ------------------------------ handler wrap ---------------------------- */

  function runHandler<T>(
    event: string,
    ack: ((res: Ack<T>) => void) | undefined,
    handler: () => Ack<T> | Promise<Ack<T>>,
  ): void {
    void (async () => {
      let res: Ack<T>;
      try {
        res = await handler();
      } catch (err) {
        logger.error({ event, err: describeError(err) }, 'Errore imprevisto nella gestione di un evento socket');
        res = errAck('INTERNAL_ERROR', 'Errore interno del server.');
      }
      if (typeof ack === 'function') {
        try {
          ack(res);
        } catch (err) {
          logger.warn({ event, err: describeError(err) }, 'Invio ack socket fallito');
        }
      }
    })();
  }

  /* --------------------------- gestione stanza ---------------------------- */

  function leaveCurrentRoom(socket: GameSocket): Ack {
    const code = socket.data.roomCode;
    if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
    const uid = socket.data.session.uid;
    const res = rooms.leaveRoom(code, uid);

    // Questo socket (e eventuali altri socket dello stesso giocatore nella stanza) esce.
    for (const member of socketsInRoom(code)) {
      if (member.data.session.uid === uid) detachSocket(member);
    }

    if (!res.ok) {
      syncTimer(code);
      return errAck(res.code, res.message);
    }
    if (res.value.closed) {
      syncTimer(code);
      return okAck(undefined);
    }
    broadcastRoom(code);
    syncTimer(code);
    return okAck(undefined);
  }

  function setupSocket(socket: GameSocket): void {
    const commandLimiter = new SlidingWindowLimiter(GAME_COMMANDS_PER_SECOND, 1000);

    /* ------------------------------ room:create --------------------------- */
    socket.on('room:create', (input: RoomCreateInput, ack) => {
      runHandler<{ code: string }>('room:create', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        if (!createLimiter.allow(clientIp(socket, trustProxy), now())) {
          return errAck('RATE_LIMITED', 'Troppe stanze create: riprova tra un minuto.');
        }
        const rec = asRecord(input);
        if (!rec) return errAck('INVALID_INPUT', 'Dati non validi.');

        const name = validateDisplayName(rec.name);
        if (!name) return errAck('INVALID_NAME', NAME_ERROR_MESSAGE);

        let tokenId: TokenId | undefined;
        if (rec.tokenId !== undefined && rec.tokenId !== null) {
          const parsedToken = parseTokenId(rec.tokenId);
          if (!parsedToken) return errAck('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
          tokenId = parsedToken;
        }

        let settings: Record<string, unknown> | undefined;
        if (rec.settings !== undefined) {
          const parsedSettings = roomSettingsPatchSchema.safeParse(rec.settings);
          if (!parsedSettings.success) {
            return errAck('INVALID_SETTINGS', formatZodError(parsedSettings.error, 'Impostazioni non valide'));
          }
          settings = parsedSettings.data;
        }

        if (socket.data.roomCode) leaveCurrentRoom(socket);

        const uid = socket.data.session.uid;
        const res = rooms.createRoom(uid, { name, tokenId, settings });
        if (!res.ok) return errAck(res.code, res.message);

        const { room } = res.value;
        socket.join(room.code);
        socket.data.roomCode = room.code;
        broadcastRoom(room.code);
        return okAck({ code: room.code });
      });
    });

    /* ------------------------------- room:join ---------------------------- */
    socket.on('room:join', (input: RoomJoinInput, ack) => {
      runHandler<{ code: string }>('room:join', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const rec = asRecord(input);
        if (!rec) return errAck('INVALID_INPUT', 'Dati non validi.');

        const code = normalizeRoomCode(rec.code);
        if (!isValidRoomCode(code)) return errAck('INVALID_CODE', 'Codice stanza non valido.');

        let name: string | undefined;
        if (rec.name !== undefined && rec.name !== null) {
          const valid = validateDisplayName(rec.name);
          if (!valid) return errAck('INVALID_NAME', NAME_ERROR_MESSAGE);
          name = valid;
        }
        let tokenId: TokenId | undefined;
        if (rec.tokenId !== undefined && rec.tokenId !== null) {
          const parsedToken = parseTokenId(rec.tokenId);
          if (!parsedToken) return errAck('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
          tokenId = parsedToken;
        }

        if (socket.data.roomCode && socket.data.roomCode !== code) {
          leaveCurrentRoom(socket);
        }

        const uid = socket.data.session.uid;
        const isAlreadyMember = rooms.get(code)?.players.some((p) => p.id === uid) ?? false;
        // Per un nuovo ingresso senza nome si usa il nome della sessione; per un rientro
        // senza nome si conserva il nome già scelto nella stanza.
        const effectiveName = name ?? (isAlreadyMember ? undefined : sessions.displayName(socket.data.session));

        const res = rooms.joinRoom(uid, { code, name: effectiveName, tokenId });
        if (!res.ok) {
          const portal = res.code === 'PORTAL_ROOM' ? rooms.get(code)?.portal : undefined;
          return { ...errAck(res.code, res.message), ...(portal ? { redirect: portal.returnPath } : {}) };
        }

        const { reconnected } = res.value;
        socket.join(code);
        socket.data.roomCode = code;
        detachOtherSockets(code, uid, socket.id);
        broadcastRoom(code);
        if (reconnected) sendReconnectSnapshot(socket, code);
        // Alla riconnessione i timer sospesi ripartono da capo (o la stanza si scongela).
        syncTimer(code);
        return okAck({ code });
      });
    });

    /* ------------------------------ room:leave ---------------------------- */
    socket.on('room:leave', (ack) => {
      runHandler<undefined>('room:leave', ack, () => leaveCurrentRoom(socket));
    });

    /* -------------------------- room:updateSettings ----------------------- */
    socket.on('room:updateSettings', (input: RoomUpdateSettingsInput, ack) => {
      runHandler<undefined>('room:updateSettings', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const rec = asRecord(input);
        if (!rec || rec.settings === undefined) return errAck('INVALID_SETTINGS', 'Impostazioni mancanti.');
        const parsed = roomSettingsPatchSchema.safeParse(rec.settings);
        if (!parsed.success) {
          return errAck('INVALID_SETTINGS', formatZodError(parsed.error, 'Impostazioni non valide'));
        }
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.updateSettings(code, socket.data.session.uid, parsed.data);
        if (!res.ok) return errAck(res.code, res.message);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ---------------------------- room:chooseToken ------------------------ */
    socket.on('room:chooseToken', (input: RoomChooseTokenInput, ack) => {
      runHandler<undefined>('room:chooseToken', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const rec = asRecord(input);
        const tokenId = rec ? parseTokenId(rec.tokenId) : null;
        if (!tokenId) return errAck('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.chooseToken(code, socket.data.session.uid, tokenId);
        if (!res.ok) return errAck(res.code, res.message);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ----------------------------- room:setReady -------------------------- */
    socket.on('room:setReady', (input: RoomSetReadyInput, ack) => {
      runHandler<undefined>('room:setReady', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomSetReadySchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.setReady(code, socket.data.session.uid, parsed.data.ready);
        if (!res.ok) return errAck(res.code, res.message);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ---------------------------- room:kickPlayer ------------------------- */
    socket.on('room:kickPlayer', (input: RoomKickInput, ack) => {
      runHandler<undefined>('room:kickPlayer', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomKickSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.kickPlayer(code, socket.data.session.uid, parsed.data.playerId);
        if (!res.ok) return errAck(res.code, res.message);
        notifyAndDetachPlayer(code, parsed.data.playerId, 'room:kicked', {
          reason: 'Sei stato rimosso dalla stanza dall\'host.',
        });
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ----------------------------- room:startGame ------------------------- */
    socket.on('room:startGame', (ack) => {
      runHandler<undefined>('room:startGame', ack, () => {
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.startGame(code, socket.data.session.uid);
        if (!res.ok) return errAck(res.code, res.message);
        emitGameUpdate(code, res.value.events, true);
        broadcastRoom(code);
        syncTimer(code);
        return okAck(undefined);
      });
    });

    /* -------------------------- room:returnToLobby ------------------------ */
    socket.on('room:returnToLobby', (ack) => {
      runHandler<undefined>('room:returnToLobby', ack, () => {
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.returnToLobby(code, socket.data.session.uid);
        if (!res.ok) return errAck(res.code, res.message);
        syncTimer(code);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ------------------------------- room:pause --------------------------- */
    socket.on('room:pause', (input: RoomPauseInput, ack) => {
      runHandler<undefined>('room:pause', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomPauseSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.pause(code, socket.data.session.uid, parsed.data.paused);
        if (!res.ok) return errAck(res.code, res.message);
        syncTimer(code);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    /* ------------------------------ bot e assenti ------------------------- */
    socket.on('room:addBot', (ack) => {
      runHandler<undefined>('room:addBot', ack, () => {
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.addBot(code, socket.data.session.uid);
        if (!res.ok) return errAck(res.code, res.message);
        broadcastRoom(code);
        return okAck(undefined);
      });
    });

    socket.on('room:setAutopilot', (input: GameWithdrawInput, ack) => {
      runHandler<undefined>('room:setAutopilot', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomKickSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.setAutopilot(code, socket.data.session.uid, parsed.data.playerId);
        if (!res.ok) return errAck(res.code, res.message);
        broadcastRoom(code);
        syncTimer(code);
        return okAck(undefined);
      });
    });

    /* ------------------------------- room:react --------------------------- */
    socket.on('room:react', (input: RoomReactInput, ack) => {
      runHandler<undefined>('room:react', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomReactSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        const room = code ? rooms.get(code) : undefined;
        if (!code || !room) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        if (room.status === 'lobby') return errAck('NOT_PLAYING', 'Le reazioni si usano in partita.');
        const uid = socket.data.session.uid;
        const { kind, targetId } = parsed.data;
        if (kind === 'bump' && (targetId === uid || !room.players.some((p) => p.id === targetId))) {
          return errAck('INVALID_TARGET', 'Scegli la pedina di un altro giocatore.');
        }
        const key = `${code}:${uid}`;
        if (reactionCooldown.remaining(key, now()) > 0) return errAck('RATE_LIMITED', 'Aspetta un istante.');
        reactionCooldown.mark(key, now());
        for (const target of socketsInRoom(code)) {
          target.emit('room:reaction', { playerId: uid, kind, ...(kind === 'bump' ? { targetId } : {}) });
        }
        return okAck(undefined);
      });
    });

    /* ----------------------------- game:withdraw -------------------------- */
    socket.on('game:withdraw', (input: GameWithdrawInput, ack) => {
      runHandler<undefined>('game:withdraw', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = roomKickSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_INPUT', formatZodError(parsed.error));
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const res = rooms.withdrawPlayer(code, socket.data.session.uid, parsed.data.playerId);
        if (!res.ok) return errAck(res.code, res.message);
        if (parsed.data.playerId !== socket.data.session.uid) {
          notifyAndDetachPlayer(code, parsed.data.playerId, 'room:kicked', {
            reason: 'L\'host ti ha espulso dalla partita.',
          });
        }
        emitGameUpdate(code, res.value.events, false);
        broadcastRoom(code);
        syncTimer(code);
        return okAck(undefined);
      });
    });

    /* ------------------------------ game:command -------------------------- */
    socket.on('game:command', (input: GameCommandInput, ack) => {
      runHandler<undefined>('game:command', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const code = socket.data.roomCode;
        if (!code) return errAck('NOT_IN_ROOM', NOT_IN_ROOM_MESSAGE);
        const room = rooms.get(code);
        if (!room) return errAck('ROOM_NOT_FOUND', 'Stanza non trovata.');
        if (room.status !== 'playing' || !room.game) {
          return errAck('NOT_PLAYING', 'La partita non è in corso.');
        }
        if (room.paused) return errAck('ROOM_PAUSED', 'La partita è in pausa.');
        if (!commandLimiter.allow(now())) {
          return errAck('RATE_LIMITED', 'Troppi comandi: attendi un istante.');
        }

        const rec = asRecord(input);
        if (!rec) return errAck('INVALID_COMMAND', 'Comando non valido.');
        const parsed = parseGameCommand(rec.command);
        if (!parsed.ok) return errAck('INVALID_COMMAND', parsed.message);

        const isBid = parsed.command.type === 'PLACE_BID';
        const bidKey = `${code}:${socket.data.session.uid}`;
        if (isBid && bidCooldown.remaining(bidKey, now()) > 0) {
          return errAck('BID_COOLDOWN', 'Aspetta un attimo prima di fare un’altra offerta.');
        }

        const res = rooms.applyGameCommand(code, socket.data.session.uid, parsed.command);
        if (!res.ok) return errAck(res.code, res.message);
        if (isBid) bidCooldown.mark(bidKey, now());

        emitGameUpdate(code, res.value.events, false);
        broadcastRoom(code);
        syncTimer(code);
        return okAck(undefined);
      });
    });

    /* --------------------------- session:updateName ----------------------- */
    socket.on('session:updateName', (input, ack) => {
      runHandler<{ name: string }>('session:updateName', ack, () => {
        if (exceedsPayloadLimit(input)) return errAck('PAYLOAD_TOO_LARGE', TOO_LARGE_MESSAGE);
        const parsed = sessionUpdateNameSchema.safeParse(input);
        if (!parsed.success) return errAck('INVALID_NAME', formatZodError(parsed.error, 'Nome non valido'));
        const name = validateDisplayName(parsed.data.name);
        if (!name) return errAck('INVALID_NAME', NAME_ERROR_MESSAGE);
        const uid = socket.data.session.uid;
        sessions.updateName(uid, name);
        socket.data.session.name = name;
        return okAck({ name });
      });
    });

    /* ------------------------------- disconnect --------------------------- */
    socket.on('disconnect', () => {
      try {
        const code = socket.data.roomCode;
        socket.data.roomCode = null;
        if (!code) return;
        const uid = socket.data.session.uid;
        const room = rooms.get(code);
        if (!room || !room.players.some((p) => p.id === uid)) return;
        const stillConnected = socketsInRoom(code).some(
          (other) => other.id !== socket.id && other.data.session.uid === uid,
        );
        if (stillConnected) return;
        const changed = rooms.setConnected(code, uid, false);
        if (changed) {
          broadcastRoom(code);
          // Sospende/annulla o ripianifica i timer in base a chi resta connesso.
          syncTimer(code);
        }
      } catch (err) {
        logger.warn({ err: describeError(err) }, 'Errore nella gestione della disconnessione socket');
      }
    });
  }

  io.on('connection', (socket) => {
    setupSocket(socket as unknown as GameSocket);
  });

  return {
    io,
    timers,
    syncAllTimers(): void {
      for (const room of rooms.all()) syncTimer(room.code);
    },
    refreshRoom(code: string): void {
      refreshRoom(code);
    },
    closeRoom(code: string, reason: string): void {
      const members = socketsInRoom(code);
      forgetBots(code);
      rooms.closeRoom(code);
      syncTimer(code);
      for (const socket of members) {
        socket.emit('room:closed', { reason });
        detachSocket(socket);
      }
    },
    cancelRoomTimer(code: string): void {
      timers.cancel(code);
      botTimers.cancel(code);
      botReadyAt.delete(code);
    },
    syncRoomTimer(code: string): void {
      syncTimer(code);
    },
    close(): void {
      timers.clear();
      botTimers.clear();
    },
  };
}
