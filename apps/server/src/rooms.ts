import { randomUUID } from 'node:crypto';
import { DatabaseSync, type StatementSync } from 'node:sqlite';
import fs from 'node:fs';
import path from 'node:path';
import {
  COLOR_GROUP_IDS,
  DEFAULT_ROOM_SETTINGS,
  OFFLINE_REMOVE_MS,
  PLAYER_COLORS,
  TOKEN_IDS,
  type ColorGroupId,
  type GameCommand,
  type GameEvent,
  type GameState,
  type GameView,
  type MatchPlayerSummary,
  type MatchSummary,
  type PlayerId,
  type RoomOptions,
  type RoomPlayer,
  type RoomSettings,
  type RoomState,
  type RoomStatus,
  type Theme,
  type TokenId,
} from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';
import { nextDie } from '@monopoly/game-engine';
import { anyHumanConnected, BOT_NAMES, botControlled, isHuman } from './bots.js';
import { defaultEngine, type GameEngineApi } from './engine.js';
import {
  generateRoomCode,
  isValidRoomCode,
  NAME_ERROR_MESSAGE,
  namesEqual,
  normalizeRoomCode,
  validateDisplayName,
} from './names.js';
import {
  isPlayerConnected,
  OFFLINE_AUCTION_PASS_MS,
  offlineAuctionPassDue,
} from './timers.js';
import type { CreateMatchInput } from './portal.js';
import { asRecord, describeError } from './util.js';
import {
  INVALID_TOKEN_MESSAGE,
  mergeRoomSettings,
  parseTokenId,
  roomSettingsSchema,
  TOKEN_UNAVAILABLE_MESSAGE,
} from './validation.js';

export { OFFLINE_AUCTION_PASS_MS };

/** Numero massimo di eventi conservati nel registro lato server (per gli snapshot di rientro). */
export const MAX_EVENT_LOG = 200;
/** Eventi inviati nello snapshot di riconnessione / ingresso in partita. */
export const SNAPSHOT_EVENT_COUNT = 25;

/** Lobby con tutti i giocatori disconnessi: viene rimossa dopo 30 minuti. */
export const LOBBY_EMPTY_TTL_MS = 30 * 60_000;
/** Stanze finite o inattive: vengono rimosse dopo 7 giorni. */
export const INACTIVE_TTL_MS = 7 * 24 * 60 * 60_000;

export const NAME_TAKEN_MESSAGE = 'Nome già in uso nella stanza.';
export const TOKEN_TAKEN_MESSAGE = 'Pedina già scelta da un altro giocatore.';

export interface RoomLogger {
  info(obj: unknown, msg?: string): void;
  warn(obj: unknown, msg?: string): void;
  error(obj: unknown, msg?: string): void;
}

const NOOP_LOGGER: RoomLogger = {
  info() {},
  warn() {},
  error() {},
};

export type OpResult<T> = { ok: true; value: T } | { ok: false; code: string; message: string };

function ok<T>(value: T): OpResult<T> {
  return { ok: true, value };
}

function fail<T = never>(code: string, message: string): OpResult<T> {
  return { ok: false, code, message };
}

/** Giocatore come conservato nella stanza (include stato di connessione e seat). */
export interface RoomPlayerRecord {
  id: PlayerId;
  name: string;
  tokenId: TokenId | null;
  color: string;
  seat: number;
  isHost: boolean;
  ready: boolean;
  connected: boolean;
  isGuest: boolean;
  /** Giocatore del computer aggiunto in lobby: sempre connesso, mai host. */
  isBot?: boolean;
  /** Persona offline sostituita da un bot finché non rientra. */
  autopilot?: boolean;
}

/** Stato completo della stanza lato server (pubblico + GameState completo). */
export interface RoomRecord {
  code: string;
  status: RoomStatus;
  /** Host effettivo: in partita può essere temporaneamente delegato se l'host originale è offline. */
  hostId: PlayerId;
  /** Host originale (in lobby coincide sempre con `hostId`). */
  originalHostId: PlayerId;
  settings: RoomSettings;
  players: RoomPlayerRecord[];
  game: GameState | null;
  paused: boolean;
  createdAt: number;
  updatedAt: number;
  eventLog: GameEvent[];
  matchRecorded: boolean;
  finishedAt: number | null;
  /**
   * Timestamp (clock della stanza) in cui ogni giocatore offline si è disconnesso.
   * Dato di runtime: viene azzerato al caricamento dopo un riavvio (tutti offline = stanza congelata).
   */
  offlineSince?: Record<PlayerId, number>;
  /** Presente solo per le partite create dalla lobby del portale. */
  portal?: PortalLink;
}

export interface PortalLink {
  /** Chiave di idempotenza: un nuovo tentativo del portale ritrova la stessa partita. */
  requestId: string;
  /** Lobby sul portale, dove si torna a fine partita. */
  returnPath: string;
  /** Percorso pubblico del gioco (es. `/monopoly/`). */
  gamePath: string;
}

export interface JoinRoomResult {
  room: RoomRecord;
  player: RoomPlayerRecord;
  reconnected: boolean;
}

export interface AutoStep {
  playerId: PlayerId;
  command: GameCommand;
  events: GameEvent[];
  finished: boolean;
}

export interface AutoResolveResult {
  room: RoomRecord;
  steps: AutoStep[];
  finished: boolean;
  summary: MatchSummary | null;
}

export interface GameCommandResult {
  room: RoomRecord;
  state: GameState;
  events: GameEvent[];
  finished: boolean;
  summary: MatchSummary | null;
}

export interface RoomManagerOptions {
  /** Directory in cui creare `rooms.sqlite` (default `:memory:` se omessa). */
  dataDir?: string;
  /** Nome file SQLite (default `rooms.sqlite`). */
  fileName?: string;
  engine?: GameEngineApi;
  now?: () => number;
  logger?: RoomLogger | null;
  /** Chiamato una sola volta per partita quando la partita finisce (game_over). */
  onMatchFinished?: (summary: MatchSummary) => void;
}

/* -------------------------------------------------------------------------- */
/*                          Rivisitazione dati persistiti                     */
/* -------------------------------------------------------------------------- */

function revivePlayer(raw: unknown): RoomPlayerRecord | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const { id, name, color, seat } = rec;
  if (typeof id !== 'string' || id.length === 0) return null;
  if (typeof name !== 'string') return null;
  if (typeof color !== 'string') return null;
  if (typeof seat !== 'number' || !Number.isInteger(seat) || seat < 0 || seat > 7) return null;
  let tokenId: TokenId | null = null;
  if (rec.tokenId !== null && rec.tokenId !== undefined) {
    tokenId = parseTokenId(rec.tokenId);
    if (!tokenId) return null;
  }
  return {
    id,
    name,
    tokenId,
    color,
    seat,
    isHost: rec.isHost === true,
    ready: rec.ready === true,
    connected: rec.connected === true,
    isGuest: rec.isGuest !== false,
    ...(rec.isBot === true ? { isBot: true } : {}),
    ...(rec.autopilot === true ? { autopilot: true } : {}),
  };
}

function reviveRoom(raw: unknown): RoomRecord | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const code = normalizeRoomCode(rec.code);
  if (!isValidRoomCode(code)) return null;
  const status = rec.status;
  if (status !== 'lobby' && status !== 'playing' && status !== 'finished') return null;

  const rawSettings = asRecord(rec.settings);
  if (!rawSettings) return null;
  const mergedSettings = { ...DEFAULT_ROOM_SETTINGS, ...rawSettings };
  const buildWithoutMonopoly = (mergedSettings as { buildWithoutMonopoly?: unknown }).buildWithoutMonopoly === true;
  const settingsParsed = roomSettingsSchema.safeParse({ ...mergedSettings, buildWithoutMonopoly });
  if (!settingsParsed.success) return null;
  const settings: RoomSettings = {
    ...(settingsParsed.data as unknown as RoomSettings),
    buildWithoutMonopoly,
  };

  const rawPlayers = Array.isArray(rec.players) ? rec.players : [];
  const players: RoomPlayerRecord[] = [];
  for (const item of rawPlayers) {
    const player = revivePlayer(item);
    if (!player) return null;
    if (players.some((p) => p.id === player.id || p.seat === player.seat)) continue;
    players.push(player);
  }
  if (players.length === 0) return null;
  players.sort((a, b) => a.seat - b.seat);

  let game: GameState | null = null;
  if (rec.game !== null && rec.game !== undefined) {
    if (!asRecord(rec.game)) return null;
    game = rec.game as unknown as GameState;
  }
  if (status === 'playing' && !game) return null;

  let hostId = typeof rec.hostId === 'string' ? rec.hostId : '';
  if (!players.some((p) => p.id === hostId)) hostId = (players.find(isHuman) ?? players[0]!).id;
  let originalHostId = typeof rec.originalHostId === 'string' ? rec.originalHostId : hostId;
  if (!players.some((p) => p.id === originalHostId)) originalHostId = hostId;
  if (status === 'lobby') {
    originalHostId = hostId;
  }
  for (const player of players) player.isHost = player.id === hostId;

  const createdAt =
    typeof rec.createdAt === 'number' && Number.isFinite(rec.createdAt) ? rec.createdAt : Date.now();
  const updatedAt =
    typeof rec.updatedAt === 'number' && Number.isFinite(rec.updatedAt) ? rec.updatedAt : createdAt;
  const finishedAt =
    typeof rec.finishedAt === 'number' && Number.isFinite(rec.finishedAt) ? rec.finishedAt : null;
  const eventLog = Array.isArray(rec.eventLog)
    ? rec.eventLog
        .filter((e): e is GameEvent => {
          const item = asRecord(e);
          return item !== null && typeof item.type === 'string';
        })
        .slice(-MAX_EVENT_LOG)
    : [];

  const portal = revivePortal(rec.portal);

  return {
    ...(portal ? { portal } : {}),
    code,
    status,
    hostId,
    originalHostId,
    settings,
    players,
    game,
    paused: rec.paused === true && status === 'playing',
    createdAt,
    updatedAt,
    eventLog,
    matchRecorded: rec.matchRecorded === true,
    finishedAt,
    offlineSince: {},
  };
}

function revivePortal(raw: unknown): PortalLink | null {
  const rec = asRecord(raw);
  if (!rec) return null;
  const { requestId, returnPath, gamePath } = rec;
  if (typeof requestId !== 'string' || typeof returnPath !== 'string' || typeof gamePath !== 'string') return null;
  return { requestId, returnPath, gamePath };
}

/** Garantisce che `buildWithoutMonopoly` sia sempre presente (anche con validatori legacy). */
function ensureRoomSettings(settings: RoomSettings): RoomSettings {
  const value = (settings as Partial<RoomSettings>).buildWithoutMonopoly;
  return { ...settings, buildWithoutMonopoly: value === true };
}

/* -------------------------------------------------------------------------- */
/*                                 RoomManager                                */
/* -------------------------------------------------------------------------- */

/**
 * Gestisce le stanze in memoria con persistenza immediata su SQLite.
 * Non conosce i socket: il livello trasporto (sockets.ts) traduce le operazioni
 * in eventi e filtra viste/eventi per destinatario.
 */
export class RoomManager {
  private readonly rooms = new Map<string, RoomRecord>();
  private readonly engine: GameEngineApi;
  private readonly now: () => number;
  private readonly logger: RoomLogger;
  private readonly onMatchFinished: ((summary: MatchSummary) => void) | undefined;
  private readonly db: DatabaseSync;
  private readonly saveStmt: StatementSync;
  private readonly deleteStmt: StatementSync;
  private closed = false;

  constructor(options: RoomManagerOptions = {}) {
    this.engine = options.engine ?? defaultEngine;
    this.now = options.now ?? (() => Date.now());
    this.logger = options.logger ?? NOOP_LOGGER;
    this.onMatchFinished = options.onMatchFinished;

    if (options.dataDir) {
      fs.mkdirSync(options.dataDir, { recursive: true });
      const file = path.join(options.dataDir, options.fileName ?? 'rooms.sqlite');
      this.db = new DatabaseSync(file);
    } else {
      this.db = new DatabaseSync(':memory:');
    }
    this.db.exec('PRAGMA journal_mode = WAL;');
    this.db.exec('PRAGMA synchronous = NORMAL;');
    this.db.exec(
      'CREATE TABLE IF NOT EXISTS rooms (code TEXT PRIMARY KEY, data TEXT NOT NULL, updated_at INTEGER NOT NULL)',
    );
    this.saveStmt = this.db.prepare(
      'INSERT INTO rooms (code, data, updated_at) VALUES (?, ?, ?) ON CONFLICT(code) DO UPDATE SET data = excluded.data, updated_at = excluded.updated_at',
    );
    this.deleteStmt = this.db.prepare('DELETE FROM rooms WHERE code = ?');

    this.loadAll();
    this.cleanup();
  }

  /* ------------------------------ persistenza ----------------------------- */

  private save(room: RoomRecord): void {
    this.saveStmt.run(room.code, JSON.stringify(room), room.updatedAt);
  }

  private deleteRow(code: string): void {
    this.deleteStmt.run(code);
  }

  private deleteRoom(code: string): void {
    this.rooms.delete(code);
    this.deleteRow(code);
  }

  private touch(room: RoomRecord): void {
    room.updatedAt = this.now();
  }

  private loadAll(): void {
    const rows = this.db.prepare('SELECT code, data FROM rooms').all() as unknown as Array<{
      code: string;
      data: string;
    }>;
    const now = this.now();
    for (const row of rows) {
      let room: RoomRecord | null = null;
      try {
        room = reviveRoom(JSON.parse(row.data));
      } catch {
        room = null;
      }
      if (!room) {
        this.logger.warn({ code: row.code }, 'Stanza salvata non valida: riga eliminata');
        this.deleteRow(row.code);
        continue;
      }
      // Dopo un riavvio nessun socket è connesso: i client si riconnettono con room:join.
      // La stanza parte congelata (nessun timer) e i timer offline ripartiranno alla prima riconnessione.
      let changed = false;
      for (const player of room.players) {
        if (player.connected && isHuman(player)) {
          player.connected = false;
          changed = true;
        }
      }
      if (room.offlineSince && Object.keys(room.offlineSince).length > 0) {
        room.offlineSince = {};
        changed = true;
      }
      const previousHost = room.hostId;
      this.syncHost(room);
      if (room.hostId !== previousHost) changed = true;
      // Non toccare updatedAt: il riavvio non è attività della stanza.
      if (changed) this.save(room);
      this.rooms.set(room.code, room);
    }
    this.cleanup(now);
  }

  /** Rimuove le stanze scadute; restituisce i codici rimossi. */
  cleanup(now: number = this.now()): string[] {
    const removed: string[] = [];
    for (const room of [...this.rooms.values()]) {
      const inactiveFor = now - room.updatedAt;
      let expired = false;
      if (room.status === 'lobby' && !anyHumanConnected(room) && inactiveFor >= LOBBY_EMPTY_TTL_MS) {
        expired = true;
      }
      if (!expired && inactiveFor >= INACTIVE_TTL_MS) expired = true;
      if (expired) {
        this.rooms.delete(room.code);
        this.deleteRow(room.code);
        removed.push(room.code);
      }
    }
    return removed;
  }

  close(): void {
    if (this.closed) return;
    this.closed = true;
    try {
      this.db.close();
    } catch (err) {
      this.logger.warn({ err: describeError(err) }, 'Chiusura database stanze fallita');
    }
  }

  /* ------------------------------- lettura -------------------------------- */

  get(code: string): RoomRecord | undefined {
    const normalized = normalizeRoomCode(code);
    if (!isValidRoomCode(normalized)) return undefined;
    return this.rooms.get(normalized);
  }

  count(): number {
    return this.rooms.size;
  }

  all(): RoomRecord[] {
    return [...this.rooms.values()];
  }

  findPlayer(room: RoomRecord, playerId: PlayerId): RoomPlayerRecord | undefined {
    return room.players.find((p) => p.id === playerId);
  }

  private isMember(room: RoomRecord, playerId: PlayerId): boolean {
    return room.players.some((p) => p.id === playerId);
  }

  private firstFreeToken(room: RoomRecord, excludePlayerId?: PlayerId): TokenId | null {
    for (const token of TOKEN_IDS) {
      if (!room.players.some((p) => p.id !== excludePlayerId && p.tokenId === token)) return token;
    }
    return null;
  }

  private firstFreeSeat(room: RoomRecord): number | null {
    for (let seat = 0; seat < PLAYER_COLORS.length; seat++) {
      if (!room.players.some((p) => p.seat === seat)) return seat;
    }
    return null;
  }

  private assignHost(room: RoomRecord, hostId: PlayerId): void {
    room.hostId = hostId;
    for (const player of room.players) player.isHost = player.id === hostId;
  }

  /**
   * Riallinea l'host effettivo:
   * - in lobby l'host resta quello attuale (comportamento storico, `originalHostId` = `hostId`);
   * - in partita (playing/finished) se l'host originale è connesso torna a lui; altrimenti
   *   l'host è delegato al primo giocatore connesso in ordine di posto; se nessuno è connesso
   *   resta l'host originale.
   */
  private syncHost(room: RoomRecord): boolean {
    let changed = false;
    if (room.status === 'lobby') {
      if (!room.players.some((p) => p.id === room.hostId)) {
        const next = room.players.find(isHuman)?.id;
        if (next) {
          this.assignHost(room, next);
          changed = true;
        }
      }
      if (room.originalHostId !== room.hostId) {
        room.originalHostId = room.hostId;
        changed = true;
      }
      for (const player of room.players) {
        const should = player.id === room.hostId;
        if (player.isHost !== should) {
          player.isHost = should;
          changed = true;
        }
      }
      return changed;
    }

    if (!room.players.some((p) => p.id === room.originalHostId)) {
      const nextOriginal = room.players.find(isHuman)?.id ?? room.hostId;
      if (room.originalHostId !== nextOriginal) {
        room.originalHostId = nextOriginal;
        changed = true;
      }
    }

    const original = room.players.find((p) => p.id === room.originalHostId);
    let nextHost: PlayerId;
    if (original?.connected) {
      nextHost = original.id;
    } else {
      const firstConnected = room.players
        .filter((p) => p.connected && isHuman(p))
        .sort((a, b) => a.seat - b.seat)[0];
      nextHost = firstConnected ? firstConnected.id : room.originalHostId;
    }
    if (!room.players.some((p) => p.id === nextHost)) {
      nextHost = room.players[0]?.id ?? room.hostId;
    }

    if (room.hostId !== nextHost) {
      this.assignHost(room, nextHost);
      changed = true;
    } else {
      for (const player of room.players) {
        const should = player.id === room.hostId;
        if (player.isHost !== should) {
          player.isHost = should;
          changed = true;
        }
      }
    }
    return changed;
  }

  /** Aggiorna `connected` e la tracciamento dei tempi di disconnessione; ritorna true se cambiato. */
  private applyConnection(room: RoomRecord, player: RoomPlayerRecord, connected: boolean): boolean {
    if (player.connected === connected) return false;
    const wasAnyConnected = anyHumanConnected(room);
    player.connected = connected;
    delete player.autopilot;
    const offline = (room.offlineSince ??= {});
    if (connected) {
      delete offline[player.id];
      if (!wasAnyConnected) {
        // La stanza si scongela: chi è ancora offline riparte col timer di disconnessione da adesso.
        const now = this.now();
        for (const other of room.players) {
          if (!other.connected) offline[other.id] = now;
        }
      }
    } else {
      offline[player.id] = this.now();
    }
    return true;
  }

  /* --------------------------- viste per destinatario --------------------- */

  viewForRoom(room: RoomRecord, viewerId: PlayerId | null): GameView | null {
    if (!room.game) return null;
    return this.engine.viewFor(room.game, viewerId);
  }

  filterEvents(events: GameEvent[], viewerId: PlayerId | null): GameEvent[] {
    return this.engine.filterEventsForViewer(events, viewerId);
  }

  /** Ultimi `limit` eventi filtrati per il destinatario (per lo snapshot di rientro). */
  snapshotEvents(room: RoomRecord, viewerId: PlayerId | null, limit: number = SNAPSHOT_EVENT_COUNT): GameEvent[] {
    const filtered = this.engine.filterEventsForViewer(room.eventLog, viewerId);
    return filtered.slice(-limit);
  }

  /** Converte la stanza interna in RoomState pubblico con game view filtrata. */
  toRoomState(room: RoomRecord, viewerId: PlayerId | null): RoomState {
    const players: RoomPlayer[] = room.players.map((p) => ({
      id: p.id,
      name: p.name,
      tokenId: p.tokenId,
      color: p.color,
      isHost: p.id === room.hostId,
      ready: p.ready,
      connected: p.connected,
      isGuest: p.isGuest,
      ...(room.status === 'playing' && !p.connected ? { removableInMs: this.removableInMs(room, p.id) } : {}),
      ...(p.isBot ? { isBot: true } : {}),
      ...(p.autopilot ? { autopilot: true } : {}),
    }));
    return {
      code: room.code,
      status: room.status,
      hostId: room.hostId,
      settings: { ...room.settings },
      players,
      game: this.viewForRoom(room, viewerId),
      paused: room.paused,
      createdAt: room.createdAt,
      updatedAt: room.updatedAt,
      ...(room.portal ? { portal: { returnPath: room.portal.returnPath } } : {}),
    };
  }

  /**
   * Attesa prima di poter espellere qualcuno: solo per chi ha creato la stanza e si è appena
   * disconnesso, così l'host provvisorio non può cacciarlo per un attimo di linea assente.
   */
  private removableInMs(room: RoomRecord, playerId: PlayerId): number {
    if (playerId !== room.originalHostId) return 0;
    const since = room.offlineSince?.[playerId] ?? this.now();
    return Math.max(0, since + OFFLINE_REMOVE_MS - this.now());
  }

  stateFor(code: string, viewerId: PlayerId | null): RoomState | null {
    const room = this.get(code);
    return room ? this.toRoomState(room, viewerId) : null;
  }

  /* ------------------------------- operazioni ----------------------------- */

  createRoom(
    playerId: PlayerId,
    input: { name: unknown; tokenId?: unknown; settings?: unknown },
  ): OpResult<{ room: RoomRecord }> {
    if (typeof playerId !== 'string' || playerId.length === 0) {
      return fail('INVALID_INPUT', 'Sessione non valida.');
    }
    const name = validateDisplayName(input.name);
    if (!name) return fail('INVALID_NAME', NAME_ERROR_MESSAGE);

    const settingsResult = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, input.settings);
    if (!settingsResult.ok) return fail('INVALID_SETTINGS', settingsResult.message);

    let chosenToken: TokenId | null = null;
    if (input.tokenId !== undefined && input.tokenId !== null) {
      chosenToken = parseTokenId(input.tokenId);
      if (!chosenToken) return fail('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
    }

    const now = this.now();
    let code: string;
    try {
      code = generateRoomCode((candidate) => this.rooms.has(candidate));
    } catch (err) {
      this.logger.error({ err: describeError(err) }, 'Generazione codice stanza fallita');
      return fail('INTERNAL_ERROR', 'Impossibile creare la stanza.');
    }

    const room: RoomRecord = {
      code,
      status: 'lobby',
      hostId: playerId,
      originalHostId: playerId,
      settings: ensureRoomSettings(settingsResult.settings),
      players: [
        {
          id: playerId,
          name,
          tokenId: chosenToken ?? TOKEN_IDS[0],
          color: PLAYER_COLORS[0],
          seat: 0,
          isHost: true,
          ready: false,
          connected: true,
          isGuest: true,
        },
      ],
      game: null,
      paused: false,
      createdAt: now,
      updatedAt: now,
      eventLog: [],
      matchRecorded: false,
      finishedAt: null,
      offlineSince: {},
    };
    this.rooms.set(code, room);
    this.save(room);
    return ok({ room });
  }

  joinRoom(
    playerId: PlayerId,
    input: { code: string; name?: unknown; tokenId?: unknown },
  ): OpResult<JoinRoomResult> {
    const code = normalizeRoomCode(input.code);
    if (!isValidRoomCode(code)) return fail('INVALID_CODE', 'Codice stanza non valido.');
    const room = this.rooms.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');

    let requestedToken: TokenId | null = null;
    if (input.tokenId !== undefined && input.tokenId !== null) {
      requestedToken = parseTokenId(input.tokenId);
      if (!requestedToken) return fail('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
    }

    const existing = room.players.find((p) => p.id === playerId);
    if (existing) {
      // Riconnessione / rientro di un giocatore già in stanza.
      if (input.name !== undefined) {
        const name = validateDisplayName(input.name);
        if (!name) return fail('INVALID_NAME', NAME_ERROR_MESSAGE);
        if (room.players.some((p) => p.id !== playerId && namesEqual(p.name, name))) {
          return fail('NAME_TAKEN', NAME_TAKEN_MESSAGE);
        }
        existing.name = name;
      }
      if (requestedToken && room.status === 'lobby') {
        if (room.players.some((p) => p.id !== playerId && p.tokenId === requestedToken)) {
          return fail('TOKEN_TAKEN', TOKEN_TAKEN_MESSAGE);
        }
        existing.tokenId = requestedToken;
      }
      this.applyConnection(room, existing, true);
      this.syncHost(room);
      this.touch(room);
      this.save(room);
      return ok({ room, player: existing, reconnected: true });
    }

    if (room.portal) return fail('PORTAL_ROOM', 'A questa partita si accede dalla lobby.');
    if (room.status === 'playing') {
      return fail('ROOM_IN_PROGRESS', 'Partita in corso: solo i partecipanti possono rientrare.');
    }
    if (room.status === 'finished') {
      return fail('ROOM_FINISHED', 'La stanza è terminata: non è possibile entrare.');
    }
    if (room.players.length >= room.settings.maxPlayers) {
      return fail('ROOM_FULL', 'La stanza è piena.');
    }

    const name = validateDisplayName(input.name);
    if (!name) return fail('INVALID_NAME', NAME_ERROR_MESSAGE);
    if (room.players.some((p) => namesEqual(p.name, name))) {
      return fail('NAME_TAKEN', NAME_TAKEN_MESSAGE);
    }

    let tokenId: TokenId | null;
    if (requestedToken) {
      if (room.players.some((p) => p.tokenId === requestedToken)) {
        return fail('TOKEN_TAKEN', TOKEN_TAKEN_MESSAGE);
      }
      tokenId = requestedToken;
    } else {
      tokenId = this.firstFreeToken(room);
      if (!tokenId) return fail('TOKEN_UNAVAILABLE', TOKEN_UNAVAILABLE_MESSAGE);
    }

    const seat = this.firstFreeSeat(room);
    if (seat === null) return fail('ROOM_FULL', 'La stanza è piena.');

    const player: RoomPlayerRecord = {
      id: playerId,
      name,
      tokenId,
      color: PLAYER_COLORS[seat % PLAYER_COLORS.length],
      seat,
      isHost: false,
      ready: false,
      connected: true,
      isGuest: true,
    };
    room.players.push(player);
    room.players.sort((a, b) => a.seat - b.seat);
    this.touch(room);
    this.save(room);
    return ok({ room, player, reconnected: false });
  }

  leaveRoom(
    code: string,
    playerId: PlayerId,
  ): OpResult<{ room: RoomRecord | null; closed: boolean; removed: boolean; remainingPlayerIds: PlayerId[] }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    const index = room.players.findIndex((p) => p.id === playerId);
    if (index < 0) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    const player = room.players[index]!;

    if (room.status === 'playing' || room.portal) {
      // In partita il posto viene mantenuto (disconnesso) per consentire il rientro; nelle partite
      // del portale anche a fine partita, così il portale può sempre leggere il risultato.
      this.applyConnection(room, player, false);
      this.syncHost(room);
      this.touch(room);
      this.save(room);
      return ok({
        room,
        closed: false,
        removed: false,
        remainingPlayerIds: room.players.map((p) => p.id),
      });
    }

    const wasHost = room.hostId === playerId;
    const wasOriginalHost = room.originalHostId === playerId;
    room.players.splice(index, 1);
    if (room.offlineSince) delete room.offlineSince[playerId];
    if (!room.players.some(isHuman)) {
      this.deleteRoom(room.code);
      return ok({ room: null, closed: true, removed: true, remainingPlayerIds: [] });
    }
    if (room.status === 'lobby') {
      if (wasHost || wasOriginalHost) {
        this.assignHost(room, room.players.find(isHuman)!.id);
      }
      room.originalHostId = room.hostId;
    } else if (wasOriginalHost) {
      room.originalHostId = room.players.find(isHuman)!.id;
      this.syncHost(room);
    } else if (wasHost) {
      // L'host delegato ha lasciato una stanza in partita: torna l'host originale o il primo connesso.
      this.syncHost(room);
    }
    this.touch(room);
    this.save(room);
    return ok({
      room,
      closed: false,
      removed: true,
      remainingPlayerIds: room.players.map((p) => p.id),
    });
  }

  setConnected(code: string, playerId: PlayerId, connected: boolean): RoomRecord | null {
    const room = this.get(code);
    if (!room) return null;
    const player = room.players.find((p) => p.id === playerId);
    if (!player) return null;
    const connectionChanged = this.applyConnection(room, player, connected);
    const hostChanged = this.syncHost(room);
    if (!connectionChanged && !hostChanged) return null;
    this.touch(room);
    this.save(room);
    return room;
  }

  updateSettings(code: string, actorId: PlayerId, patch: unknown): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può modificare le impostazioni.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'Le impostazioni si modificano solo in lobby.');

    const result = mergeRoomSettings(room.settings, patch);
    if (!result.ok) return fail('INVALID_SETTINGS', result.message);
    if (result.settings.maxPlayers < room.players.length) {
      return fail(
        'INVALID_SETTINGS',
        `maxPlayers non può essere inferiore ai giocatori presenti (${room.players.length}).`,
      );
    }
    room.settings = ensureRoomSettings(result.settings);
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  /**
   * Strumento host (abilitato solo da `DEBUG_DICE`): sceglie i due dadi del prossimo tiro.
   * Il motore consuma due passi di `nextDie(state.rngState)` a ogni lancio: cerchiamo uno stato
   * PRNG che produca la coppia richiesta, così il tiro successivo (normale o di prigione) è forzato.
   */
  setNextDice(
    code: string,
    actorId: PlayerId | null,
    dice: readonly [number, number],
  ): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    // actorId null = console locale del server (loopback, solo con DEBUG_DICE): nessun host da verificare.
    if (actorId !== null) {
      if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
      if (room.hostId !== actorId && room.originalHostId !== actorId) {
        return fail('NOT_HOST', 'Solo l\'host può scegliere i dadi.');
      }
    }
    if (room.status !== 'playing' || !room.game) {
      return fail('NOT_PLAYING', 'La partita non è in corso.');
    }
    const [first, second] = dice;
    if (
      !Number.isInteger(first) ||
      !Number.isInteger(second) ||
      first < 1 ||
      first > 6 ||
      second < 1 ||
      second > 6
    ) {
      return fail('INVALID_DICE', 'I dadi devono essere due interi tra 1 e 6.');
    }
    const start = room.game.rngState >>> 0;
    let found: number | null = null;
    for (let offset = 0; offset < 2_000_000; offset++) {
      const candidate = (start + offset) >>> 0;
      const die1 = nextDie(candidate);
      if (die1.die !== first) continue;
      if (nextDie(die1.state).die === second) {
        found = candidate;
        break;
      }
    }
    if (found === null) return fail('INTERNAL_ERROR', 'Impossibile impostare i dadi richiesti.');
    room.game.rngState = found;
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  chooseToken(code: string, actorId: PlayerId, tokenId: unknown): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'La pedina si sceglie solo in lobby.');
    const token = parseTokenId(tokenId);
    if (!token) return fail('INVALID_TOKEN', INVALID_TOKEN_MESSAGE);
    const player = room.players.find((p) => p.id === actorId)!;
    if (player.tokenId === token) return ok({ room });
    if (room.players.some((p) => p.id !== actorId && p.tokenId === token)) {
      return fail('TOKEN_TAKEN', TOKEN_TAKEN_MESSAGE);
    }
    player.tokenId = token;
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  setReady(code: string, actorId: PlayerId, ready: boolean): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'Lo stato "pronto" vale solo in lobby.');
    const player = room.players.find((p) => p.id === actorId)!;
    if (player.ready === ready) return ok({ room });
    player.ready = ready;
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  kickPlayer(code: string, actorId: PlayerId, targetId: PlayerId): OpResult<{ room: RoomRecord; targetId: PlayerId }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può rimuovere un giocatore.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'I giocatori si possono rimuovere solo in lobby.');
    if (targetId === actorId) return fail('INVALID_TARGET', 'Non puoi rimuovere te stesso.');
    const index = room.players.findIndex((p) => p.id === targetId);
    if (index < 0) return fail('PLAYER_NOT_FOUND', 'Giocatore non trovato nella stanza.');
    room.players.splice(index, 1);
    this.touch(room);
    this.save(room);
    return ok({ room, targetId });
  }

  addBot(code: string, actorId: PlayerId): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può aggiungere un bot.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'I bot si aggiungono solo in lobby.');
    if (room.players.length >= room.settings.maxPlayers) return fail('ROOM_FULL', 'La stanza è piena.');
    const tokenId = this.firstFreeToken(room);
    const seat = this.firstFreeSeat(room);
    const name = BOT_NAMES.find((n) => !room.players.some((p) => namesEqual(p.name, n)));
    if (!tokenId || seat === null || !name) return fail('ROOM_FULL', 'Non c\'è posto per un altro bot.');
    room.players.push({
      id: `bot-${randomUUID()}`,
      name,
      tokenId,
      color: PLAYER_COLORS[seat % PLAYER_COLORS.length]!,
      seat,
      isHost: false,
      ready: true,
      connected: true,
      isGuest: true,
      isBot: true,
    });
    room.players.sort((a, b) => a.seat - b.seat);
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  /** Un bot gioca al posto di una persona offline; al rientro la persona riprende il controllo. */
  setAutopilot(code: string, actorId: PlayerId, targetId: PlayerId): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può far giocare un bot.');
    if (room.status !== 'playing' || !room.game) return fail('NOT_PLAYING', 'La partita non è in corso.');
    const target = room.players.find((p) => p.id === targetId);
    if (!target) return fail('PLAYER_NOT_FOUND', 'Giocatore non trovato nella stanza.');
    if (target.connected) return fail('PLAYER_CONNECTED', `${target.name} è di nuovo in partita.`);
    if (room.game.players.find((p) => p.id === targetId)?.bankrupt) {
      return fail('INVALID_TARGET', `${target.name} è già fuori dalla partita.`);
    }
    target.autopilot = true;
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  /** Prossima mossa di un bot della stanza, se tocca a uno di loro. */
  nextBotMove(
    room: RoomRecord,
    canPropose: (playerId: PlayerId) => boolean,
  ): { playerId: PlayerId; command: GameCommand } | null {
    if (room.status !== 'playing' || room.paused || !room.game || !this.engine.chooseBotCommand) return null;
    if (!anyHumanConnected(room)) return null;
    const theme = getTheme(room.game.themeId);
    if (!theme) return null;
    for (const playerId of botControlled(room)) {
      const command = this.engine.chooseBotCommand(room.game, playerId, theme, { canPropose: canPropose(playerId) });
      if (command) return { playerId, command };
    }
    return null;
  }

  startGame(code: string, actorId: PlayerId): OpResult<{ room: RoomRecord; state: GameState; events: GameEvent[] }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può avviare la partita.');
    if (room.status !== 'lobby') return fail('NOT_IN_LOBBY', 'La partita si avvia solo dalla lobby.');
    if (room.players.length < 2) return fail('NOT_ENOUGH_PLAYERS', 'Servono almeno 2 giocatori per iniziare.');
    if (room.players.length > room.settings.maxPlayers) {
      return fail('TOO_MANY_PLAYERS', 'Ci sono più giocatori di quanti ne consenta la stanza.');
    }

    // Assegna i token mancanti (in ordine di seat).
    const usedTokens = new Set<TokenId>();
    for (const player of room.players) {
      if (player.tokenId) usedTokens.add(player.tokenId);
    }
    for (const player of room.players) {
      if (!player.tokenId) {
        const free = TOKEN_IDS.find((token) => !usedTokens.has(token));
        if (!free) return fail('TOKEN_UNAVAILABLE', 'Impossibile assegnare una pedina a tutti i giocatori.');
        player.tokenId = free;
        usedTokens.add(free);
      }
    }

    const s = room.settings;
    const options: RoomOptions = {
      themeId: s.themeId,
      startingCash: s.startingCash,
      auction: s.auction,
      freeParkingJackpot: s.freeParkingJackpot,
      doubleGoSalary: s.doubleGoSalary,
      unlimitedBuildings: s.unlimitedBuildings,
      buildWithoutMonopoly: s.buildWithoutMonopoly ?? false,
      turnTimerSeconds: s.turnTimerSeconds,
      auctionStartBid: s.auctionStartBid,
      auctionMinIncrement: s.auctionMinIncrement,
    };
    const theme = getTheme(s.themeId);
    if (!theme) return fail('INVALID_SETTINGS', 'Tema non disponibile.');

    let created: { state: GameState; events: GameEvent[] };
    try {
      created = this.engine.createGame({
        gameId: randomUUID(),
        theme,
        options,
        players: room.players.map((p) => ({
          id: p.id,
          name: p.name,
          tokenId: p.tokenId!,
          color: p.color,
        })),
        seed: randomUUID(),
      });
    } catch (err) {
      this.logger.error({ code: room.code, err: describeError(err) }, 'createGame del motore fallito');
      return fail('ENGINE_ERROR', 'Impossibile avviare la partita: motore di gioco non disponibile.');
    }

    room.game = created.state;
    room.status = 'playing';
    room.paused = false;
    room.matchRecorded = false;
    room.finishedAt = null;
    room.originalHostId = room.hostId;
    room.offlineSince = {};
    {
      const now = this.now();
      for (const player of room.players) {
        if (!player.connected) room.offlineSince[player.id] = now;
      }
    }
    room.eventLog = created.events.slice(-MAX_EVENT_LOG);
    this.touch(room);
    this.save(room);
    return ok({ room, state: created.state, events: created.events });
  }

  /** Crea una partita già avviata con il gruppo formato nella lobby del portale. */
  createPortalMatch(input: CreateMatchInput): OpResult<{ room: RoomRecord }> {
    for (const existing of this.rooms.values()) {
      if (existing.portal?.requestId === input.requestId) return ok({ room: existing });
    }

    const settings = mergeRoomSettings(DEFAULT_ROOM_SETTINGS, {
      ...input.options,
      maxPlayers: input.players.length,
    });
    if (!settings.ok) return fail('INVALID_SETTINGS', settings.message);
    const host = input.players.find((p) => p.id === input.hostId);
    if (!host || host.bot) return fail('INVALID_INPUT', 'L\'host deve essere uno dei giocatori.');

    const players: RoomPlayerRecord[] = [];
    for (const [seat, raw] of input.players.entries()) {
      const name = validateDisplayName(raw.name);
      if (!name) return fail('INVALID_NAME', NAME_ERROR_MESSAGE);
      if (players.some((p) => p.id === raw.id)) return fail('INVALID_INPUT', 'Giocatore ripetuto.');
      if (players.some((p) => namesEqual(p.name, name))) return fail('NAME_TAKEN', NAME_TAKEN_MESSAGE);
      const tokenId = raw.choices.tokenId ?? null;
      if (tokenId && players.some((p) => p.tokenId === tokenId)) return fail('TOKEN_TAKEN', TOKEN_TAKEN_MESSAGE);
      players.push({
        id: raw.id,
        name,
        tokenId,
        color: PLAYER_COLORS[seat]!,
        seat,
        isHost: raw.id === host.id,
        ready: true,
        connected: raw.bot,
        isGuest: true,
        ...(raw.bot ? { isBot: true } : {}),
      });
    }

    const now = this.now();
    const code = generateRoomCode((candidate) => this.rooms.has(candidate));
    this.rooms.set(code, {
      code,
      status: 'lobby',
      hostId: host.id,
      originalHostId: host.id,
      settings: ensureRoomSettings(settings.settings),
      players,
      game: null,
      paused: false,
      createdAt: now,
      updatedAt: now,
      eventLog: [],
      matchRecorded: false,
      finishedAt: null,
      offlineSince: {},
      portal: { requestId: input.requestId, returnPath: input.returnPath, gamePath: input.gamePath },
    });
    const started = this.startGame(code, host.id);
    if (!started.ok) {
      this.deleteRoom(code);
      return started;
    }
    return ok({ room: started.value.room });
  }

  /** Elimina la stanza; i socket vanno avvisati da chi chiama. */
  closeRoom(code: string): void {
    const room = this.get(code);
    if (room) this.deleteRoom(room.code);
  }

  applyGameCommand(
    code: string,
    playerId: PlayerId,
    command: GameCommand,
    options: { auto?: boolean } = {},
  ): OpResult<GameCommandResult> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, playerId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.status !== 'playing' || !room.game) {
      return fail('NOT_PLAYING', 'La partita non è in corso.');
    }
    if (room.paused) return fail('ROOM_PAUSED', 'La partita è in pausa.');

    const theme = getTheme(room.game.themeId);
    if (!theme) return fail('INVALID_SETTINGS', 'Tema non disponibile.');

    let result: ReturnType<GameEngineApi['applyCommand']>;
    try {
      result = this.engine.applyCommand(room.game, playerId, command, theme);
    } catch (err) {
      this.logger.error(
        { code: room.code, phase: room.game.phase, command: command.type, err: describeError(err) },
        'applyCommand del motore fallito',
      );
      return fail('ENGINE_ERROR', 'Errore del motore di gioco.');
    }

    if (!result.ok) {
      if (options.auto) {
        this.logger.warn(
          { code: room.code, phase: room.game.phase, command: command.type, errorCode: result.code },
          'Comando automatico rifiutato dal motore',
        );
      }
      return fail(result.code, result.message);
    }

    const previousLog = room.eventLog;
    room.game = result.state;
    const nextLog = [...previousLog, ...result.events];
    room.eventLog = nextLog.length > MAX_EVENT_LOG ? nextLog.slice(-MAX_EVENT_LOG) : nextLog;

    const finished =
      result.state.phase === 'game_over' || result.events.some((event) => event.type === 'GameEnded');
    let summary: MatchSummary | null = null;
    if (finished) {
      summary = this.finalizeMatch(room);
    } else {
      this.touch(room);
    }
    this.save(room);
    return ok({ room, state: result.state, events: result.events, finished, summary });
  }

  /**
   * Un giocatore lascia definitivamente la partita: per scelta propria, oppure perché l'host
   * continua senza di lui dopo `OFFLINE_REMOVE_MS` di disconnessione. Consentito anche in pausa.
   */
  withdrawPlayer(
    code: string,
    actorId: PlayerId,
    targetId: PlayerId,
  ): OpResult<{ room: RoomRecord; events: GameEvent[]; finished: boolean; summary: MatchSummary | null }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.status !== 'playing' || !room.game) return fail('NOT_PLAYING', 'La partita non è in corso.');
    const target = room.players.find((p) => p.id === targetId);
    if (!target) return fail('PLAYER_NOT_FOUND', 'Giocatore non trovato nella stanza.');
    if (targetId !== actorId) {
      if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può espellere un giocatore.');
      const wait = this.removableInMs(room, targetId);
      if (wait > 0) {
        return fail('TOO_EARLY', `Aspetta ancora ${Math.ceil(wait / 1000)} s prima di espellere ${target.name}.`);
      }
    }
    const theme = getTheme(room.game.themeId);
    if (!theme) return fail('INVALID_SETTINGS', 'Tema non disponibile.');
    if (!this.engine.withdrawPlayer) return fail('ENGINE_ERROR', 'Il motore di gioco non supporta il ritiro.');

    let result: ReturnType<GameEngineApi['applyCommand']>;
    try {
      result = this.engine.withdrawPlayer(room.game, targetId, theme);
    } catch (err) {
      this.logger.error({ code: room.code, err: describeError(err) }, 'withdrawPlayer del motore fallito');
      return fail('ENGINE_ERROR', 'Errore del motore di gioco.');
    }
    if (!result.ok) return fail(result.code, result.message);

    room.game = result.state;
    room.eventLog = [...room.eventLog, ...result.events].slice(-MAX_EVENT_LOG);
    const finished = result.state.phase === 'game_over';
    const summary = finished ? this.finalizeMatch(room) : null;
    if (targetId !== actorId) {
      // Chi viene espulso lascia anche la stanza: non assiste al resto e non torna per la rivincita.
      room.players = room.players.filter((p) => p.id !== targetId);
      if (room.offlineSince) delete room.offlineSince[targetId];
      if (room.originalHostId === targetId) room.originalHostId = actorId;
    }
    if (!finished) this.touch(room);
    this.save(room);
    return ok({ room, events: result.events, finished, summary });
  }

  /**
   * Strumento amministrativo (console/host): dichiara fallito un giocatore nella partita in corso.
   * I beni vanno al creditore indicato (`creditorId`) oppure alla banca (`'bank'`).
   */
  forceBankruptcy(
    code: string,
    actorId: PlayerId | null,
    targetPlayerId: PlayerId,
    creditorId: PlayerId | 'bank' = 'bank',
  ): OpResult<{ room: RoomRecord; events: GameEvent[]; finished: boolean; summary: MatchSummary | null }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (actorId !== null) {
      if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
      if (room.hostId !== actorId && room.originalHostId !== actorId) {
        return fail('NOT_HOST', 'Solo l\'host può dichiarare bancarotta.');
      }
    }
    if (room.status !== 'playing' || !room.game) return fail('NOT_PLAYING', 'La partita non è in corso.');
    const theme = getTheme(room.game.themeId);
    if (!theme) return fail('INVALID_SETTINGS', 'Tema non disponibile.');
    const force = this.engine.forceBankruptcy;
    if (!force) return fail('ENGINE_ERROR', 'Motore di gioco non aggiornato per la bancarotta forzata.');

    let result: ReturnType<GameEngineApi['applyCommand']>;
    try {
      result = force.call(this.engine, room.game, targetPlayerId, creditorId, theme);
    } catch (err) {
      this.logger.error({ code: room.code, err: describeError(err) }, 'forceBankruptcy del motore fallito');
      return fail('ENGINE_ERROR', 'Errore del motore di gioco.');
    }
    if (!result.ok) return fail(result.code, result.message);

    const previousLog = room.eventLog;
    room.game = result.state;
    const nextLog = [...previousLog, ...result.events];
    room.eventLog = nextLog.length > MAX_EVENT_LOG ? nextLog.slice(-MAX_EVENT_LOG) : nextLog;
    const finished =
      result.state.phase === 'game_over' || result.events.some((event) => event.type === 'GameEnded');
    let summary: MatchSummary | null = null;
    if (finished) {
      summary = this.finalizeMatch(room);
    } else {
      this.touch(room);
    }
    this.save(room);
    return ok({ room, events: result.events, finished, summary });
  }

  /**
   * Strumento amministrativo (console/host): assegna tutte le strade di un gruppo colore
   * al giocatore indicato. Se `group` è omesso ne sceglie uno a caso tra quelli non ancora
   * completi per il giocatore. Non muove denaro: case e ipoteche restano sulla casella.
   */
  grantMonopoly(
    code: string,
    actorId: PlayerId | null,
    targetPlayerId: PlayerId,
    group?: ColorGroupId,
  ): OpResult<{
    room: RoomRecord;
    group: ColorGroupId;
    groupName: string;
    spaces: Array<{ index: number; name: string }>;
    events: GameEvent[];
  }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (actorId !== null) {
      if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
      if (room.hostId !== actorId && room.originalHostId !== actorId) {
        return fail('NOT_HOST', 'Solo l\'host può assegnare un monopolio.');
      }
    }
    if (room.status !== 'playing' || !room.game) return fail('NOT_PLAYING', 'La partita non è in corso.');
    const theme = getTheme(room.game.themeId);
    if (!theme) return fail('INVALID_SETTINGS', 'Tema non disponibile.');
    const grant = this.engine.grantMonopoly;
    if (!grant) return fail('ENGINE_ERROR', 'Motore di gioco non aggiornato per l\'assegnazione del monopolio.');
    const target = room.game.players.find((p) => p.id === targetPlayerId);
    if (!target) return fail('PLAYER_NOT_FOUND', 'Giocatore non trovato nella stanza.');

    let chosen = group;
    if (chosen === undefined) {
      const game = room.game;
      const candidates = COLOR_GROUP_IDS.filter((candidate) => {
        const streets = theme.spaces.filter((s) => s.type === 'street' && s.group === candidate);
        return streets.length > 0 && streets.some((s) => game.properties[s.index]?.owner !== targetPlayerId);
      });
      if (candidates.length === 0) {
        return fail('ALREADY_COMPLETE', 'Il giocatore possiede già tutti i gruppi disponibili.');
      }
      chosen = candidates[Math.floor(Math.random() * candidates.length)]!;
    }

    let result: ReturnType<GameEngineApi['applyCommand']>;
    try {
      result = grant.call(this.engine, room.game, targetPlayerId, chosen, theme);
    } catch (err) {
      this.logger.error({ code: room.code, err: describeError(err) }, 'grantMonopoly del motore fallito');
      return fail('ENGINE_ERROR', 'Errore del motore di gioco.');
    }
    if (!result.ok) return fail(result.code, result.message);

    const previousLog = room.eventLog;
    room.game = result.state;
    const nextLog = [...previousLog, ...result.events];
    room.eventLog = nextLog.length > MAX_EVENT_LOG ? nextLog.slice(-MAX_EVENT_LOG) : nextLog;
    if (!room.game) return fail('ENGINE_ERROR', 'Stato di gioco non disponibile.');
    const streets = theme.spaces.filter((s) => s.type === 'street' && s.group === chosen);
    const groupName = theme.groups[chosen]?.name ?? chosen;
    this.touch(room);
    this.save(room);
    return ok({
      room,
      group: chosen,
      groupName,
      spaces: streets.map((space) => ({ index: space.index, name: space.name })),
      events: result.events,
    });
  }

  pause(code: string, actorId: PlayerId, paused: boolean): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.hostId !== actorId) return fail('NOT_HOST', 'Solo l\'host può mettere in pausa la partita.');
    if (room.status !== 'playing') return fail('NOT_PLAYING', 'La partita non è in corso.');
    if (room.paused === paused) return ok({ room });
    room.paused = paused;
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  returnToLobby(code: string, actorId: PlayerId): OpResult<{ room: RoomRecord }> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    if (!this.isMember(room, actorId)) return fail('NOT_IN_ROOM', 'Non sei in questa stanza.');
    if (room.portal) return fail('PORTAL_ROOM', 'La prossima partita si prepara nella lobby.');
    if (room.status !== 'finished') return fail('NOT_FINISHED', 'Si può tornare in lobby solo a partita finita.');

    const restoredHost = room.players.some((p) => p.id === room.originalHostId)
      ? room.originalHostId
      : room.hostId;
    room.status = 'lobby';
    room.paused = false;
    room.game = null;
    room.eventLog = [];
    room.matchRecorded = false;
    room.finishedAt = null;
    room.offlineSince = {};
    this.assignHost(room, restoredHost);
    room.originalHostId = room.hostId;
    for (const player of room.players) {
      player.ready = player.isBot === true;
      delete player.autopilot;
    }
    this.touch(room);
    this.save(room);
    return ok({ room });
  }

  /**
   * Applica i comandi automatici previsti dal timer alla scadenza.
   * Ricontrolla sempre lo stato corrente: se la stanza non è in partita, è in pausa,
   * non ha timer o la fase non lo prevede, non fa nulla.
   */
  autoResolveTimeout(code: string): OpResult<AutoResolveResult> {
    const room = this.get(code);
    if (!room) return fail('ROOM_NOT_FOUND', 'Stanza non trovata.');
    const steps: AutoStep[] = [];
    let summary: MatchSummary | null = null;

    if (room.status !== 'playing' || !room.game || room.paused) {
      return ok({ room, steps, finished: false, summary: null });
    }
    if (!(room.settings.turnTimerSeconds > 0)) {
      return ok({ room, steps, finished: false, summary: null });
    }
    // Stanza congelata: nessun giocatore connesso → nessun timer automatico deve scattare.
    if (!anyHumanConnected(room)) {
      return ok({ room, steps, finished: false, summary: null });
    }

    const now = this.now();
    const liveRoom = (): RoomRecord | undefined => this.rooms.get(code);

    const runAuto = (playerId: PlayerId, command: GameCommand): 'ok' | 'skip' | 'stop' => {
      const before = liveRoom();
      if (!before || before.status !== 'playing' || !before.game) return 'stop';
      const res = this.applyGameCommand(code, playerId, command, { auto: true });
      if (!res.ok) {
        if (res.code === 'ROOM_PAUSED' || res.code === 'NOT_PLAYING' || res.code === 'ROOM_NOT_FOUND') return 'stop';
        return 'skip';
      }
      steps.push({ playerId, command, events: res.value.events, finished: res.value.finished });
      if (res.value.summary) summary = res.value.summary;
      return 'ok';
    };

    const activePlayerCanAct = (playerId: PlayerId): boolean => {
      const player = liveRoom()?.game?.players.find((p) => p.id === playerId);
      return player !== undefined && !player.bankrupt;
    };

    const phase = room.game.phase;
    if (phase === 'pending_purchase') {
      const activeId = room.game.activePlayerId;
      // Se il giocatore attivo è offline la decisione resta sospesa (nessun auto-rifiuto).
      if (isPlayerConnected(liveRoom() ?? room, activeId) && activePlayerCanAct(activeId)) {
        runAuto(activeId, { type: 'DECLINE_PROPERTY' });
      }
    } else if (phase === 'pending_card') {
      const activeId = room.game.activePlayerId;
      // Se il giocatore attivo è offline la carta resta sospesa (nessuna auto-risoluzione).
      if (isPlayerConnected(liveRoom() ?? room, activeId) && activePlayerCanAct(activeId)) {
        runAuto(activeId, { type: 'RESOLVE_CARD' });
      }
    } else if (phase === 'auction') {
      const auction = room.game.auction;
      if (auction) {
        const highest = auction.highestBidder;
        // Se il miglior offerente è offline l'asta attende il suo rientro: nessun auto-pass.
        if (highest !== null && !isPlayerConnected(room, highest)) {
          return ok({ room, steps, finished: false, summary: null });
        }
        const passers = auction.activeBidders.filter((id) => id !== highest);
        for (const bidder of passers) {
          const current = liveRoom();
          if (!current || current.status !== 'playing' || !current.game) break;
          if (current.game.phase !== 'auction' || !current.game.auction) break;
          const currentAuction = current.game.auction;
          if (!currentAuction.activeBidders.includes(bidder)) continue;
          if (currentAuction.highestBidder === bidder) continue;
          if (!isPlayerConnected(current, bidder)) {
            // Un offerente offline resta nell'asta finché non scade il timer di disconnessione;
            // se è l'unico rimasto nell'asta si attende il rientro.
            if (currentAuction.activeBidders.length <= 1) continue;
            const offline = (current.offlineSince ??= {});
            const since = offline[bidder];
            if (since === undefined) {
              offline[bidder] = now;
              this.save(current);
              continue;
            }
            if (!offlineAuctionPassDue(current, bidder, now)) continue;
          }
          const outcome = runAuto(bidder, { type: 'PASS_BID' });
          if (outcome === 'stop') break;
          const after = liveRoom();
          if (!after || after.status !== 'playing' || !after.game || after.game.phase !== 'auction') break;
        }
      }
    }

    const finalRoom = liveRoom() ?? room;
    return ok({
      room: finalRoom,
      steps,
      finished: finalRoom.status === 'finished',
      summary,
    });
  }

  /* ------------------------------ fine partita ---------------------------- */

  private computeNetWorth(state: GameState, playerId: PlayerId, theme: Theme): number {
    try {
      const value = this.engine.netWorth(state, playerId, theme);
      if (typeof value === 'number' && Number.isFinite(value)) return value;
    } catch (err) {
      this.logger.warn(
        { code: (err as { code?: string })?.code, err: describeError(err) },
        'netWorth del motore fallito: uso il calcolo di riserva',
      );
    }
    return fallbackNetWorth(state, playerId, theme);
  }

  private buildMatchSummary(room: RoomRecord): MatchSummary {
    const state = room.game;
    const theme = state ? getTheme(state.themeId) : undefined;
    const finishedAt = room.finishedAt ?? this.now();
    const players: MatchPlayerSummary[] = [];
    if (state) {
      for (const player of state.players) {
        players.push({
          playerId: player.id,
          name: player.name,
          tokenId: player.tokenId,
          cash: player.cash,
          netWorth: theme ? this.computeNetWorth(state, player.id, theme) : player.cash,
          winner: state.winnerId === player.id,
        });
      }
    }
    return {
      id: state?.gameId ?? room.code,
      themeId: state?.themeId ?? room.settings.themeId,
      finishedAt,
      players,
    };
  }

  private finalizeMatch(room: RoomRecord): MatchSummary {
    if (room.status !== 'finished') {
      room.status = 'finished';
      room.paused = false;
      room.finishedAt = this.now();
      this.touch(room);
    }
    const summary = this.buildMatchSummary(room);
    if (!room.matchRecorded) {
      room.matchRecorded = true;
      if (this.onMatchFinished) {
        try {
          this.onMatchFinished(summary);
        } catch (err) {
          this.logger.warn(
            { code: room.code, err: describeError(err) },
            'Hook di salvataggio risultato partita fallito',
          );
        }
      }
    }
    return summary;
  }
}

/** Calcolo di riserva del patrimonio netto (usato solo se il motore fallisce). */
function fallbackNetWorth(state: GameState, playerId: PlayerId, theme: Theme): number {
  const player = state.players.find((p) => p.id === playerId);
  if (!player) return 0;
  let total = player.cash;
  for (const [key, property] of Object.entries(state.properties)) {
    if (property.owner !== playerId) continue;
    const space = theme.spaces[Number(key)];
    const deed = space?.deed;
    if (!deed) continue;
    total += deed.price - (property.mortgaged ? deed.mortgage : 0);
    if (deed.kind === 'street') total += property.houses * deed.houseCost;
  }
  return total;
}
