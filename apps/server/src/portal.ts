/**
 * Integrazione con la lobby del portale (contratto: docs/contracts/portal-lobby.md).
 * Il portale forma il gruppo e chiama questo server con `PORTAL_SECRET`; i giocatori
 * entrano in partita con un biglietto firmato di breve durata.
 */
import { createHmac, timingSafeEqual } from 'node:crypto';
import type { FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { z } from 'zod';
import { DEFAULT_ROOM_SETTINGS, PLAYER_COLORS, TOKEN_IDS, type RoomSettings } from '@monopoly/protocol';
import { getTheme } from '@monopoly/themes';
import { getActiveAccountService } from './auth/service.js';
import { anyHumanConnected } from './bots.js';
import { NAME_ERROR_MESSAGE } from './names.js';
import type { RoomManager, RoomRecord } from './rooms.js';
import { SESSION_COOKIE, type SessionService } from './session.js';
import type { AttachedSockets } from './sockets.js';
import { describeError, isLoopback } from './util.js';
import { formatZodError } from './validation.js';

export const PORTAL_GAME_ID = 'monopoly-3d';
export const PORTAL_CONTRACT_VERSION = 1;

/* -------------------------------------------------------------------------- */
/*                                  Manifest                                  */
/* -------------------------------------------------------------------------- */

type SettingKey = Exclude<keyof RoomSettings, 'maxPlayers'>;

interface ManifestChoice {
  value: string | number;
  label: string;
  hint?: string;
}

interface ManifestField<K extends string = string> {
  key: K;
  type: 'toggle' | 'choice' | 'number';
  label: string;
  hint?: string;
  /** Sezione del modulo: i campi senza gruppo sono sempre in vista. */
  group?: string;
  default: string | number | boolean;
  choices?: ManifestChoice[];
  min?: number;
  max?: number;
  unit?: string;
  /** Mostra il campo solo se un altro ha il valore indicato. */
  showIf?: { key: string; equals: string | number | boolean };
}

const HOUSE_RULES = 'Regole della casa';
const D = DEFAULT_ROOM_SETTINGS;

const OPTIONS: ManifestField<SettingKey>[] = [
  {
    key: 'themeId',
    type: 'choice',
    label: 'Tabellone',
    default: D.themeId,
    choices: [
      { value: 'classic', label: 'Classico', hint: 'Il tabellone italiano' },
      { value: 'cc', label: 'CC Edition', hint: 'Edizione fan in viola e oro' },
    ],
  },
  {
    key: 'startingCash',
    type: 'choice',
    label: 'Capitale iniziale',
    default: D.startingCash,
    choices: [500, 750, 1000, 1250, 1500, 2000, 2500, 3000, 4000, 5000].map((value) => ({
      value,
      label: `€ ${value}`,
    })),
  },
  {
    key: 'turnTimerSeconds',
    type: 'choice',
    label: 'Timer decisioni',
    hint: 'Per acquisti, aste e carte.',
    default: D.turnTimerSeconds,
    choices: [
      { value: 0, label: 'Nessuno' },
      ...[15, 30, 60, 120].map((value) => ({ value, label: `${value} secondi` })),
    ],
  },
  {
    key: 'auction',
    type: 'toggle',
    label: 'Asta obbligatoria',
    hint: 'Chi rifiuta una proprietà la mette subito all’asta.',
    group: HOUSE_RULES,
    default: D.auction,
  },
  {
    key: 'auctionStartBid',
    type: 'number',
    label: 'Offerta iniziale asta',
    group: HOUSE_RULES,
    default: D.auctionStartBid,
    min: 1,
    max: 5000,
    unit: '€',
    showIf: { key: 'auction', equals: true },
  },
  {
    key: 'auctionMinIncrement',
    type: 'number',
    label: 'Incremento minimo asta',
    group: HOUSE_RULES,
    default: D.auctionMinIncrement,
    min: 1,
    max: 1000,
    unit: '€',
    showIf: { key: 'auction', equals: true },
  },
  {
    key: 'freeParkingJackpot',
    type: 'toggle',
    label: 'Jackpot Parcheggio Gratuito',
    hint: 'Tasse e multe si accumulano sul Parcheggio Gratuito.',
    group: HOUSE_RULES,
    default: D.freeParkingJackpot,
  },
  {
    key: 'doubleGoSalary',
    type: 'toggle',
    label: 'Doppio stipendio sul VIA esatto',
    hint: 'Atterrando sul VIA incassi € 400 invece di € 200.',
    group: HOUSE_RULES,
    default: D.doubleGoSalary,
  },
  {
    key: 'unlimitedBuildings',
    type: 'toggle',
    label: 'Case e alberghi illimitati',
    hint: 'Se disattivato, la banca ha 32 case e 12 alberghi.',
    group: HOUSE_RULES,
    default: D.unlimitedBuildings,
  },
  {
    key: 'buildWithoutMonopoly',
    type: 'toggle',
    label: 'Costruzione senza monopolio',
    hint: 'Costruisci anche senza tutte le strade del gruppo.',
    group: HOUSE_RULES,
    default: D.buildWithoutMonopoly,
  },
];

/** Descrive al portale cosa si può configurare: il portale ne ricava il modulo della lobby. */
export function buildManifest() {
  const tokens = getTheme('classic')?.tokens ?? [];
  return {
    contract: PORTAL_CONTRACT_VERSION,
    id: PORTAL_GAME_ID,
    players: { min: 2, max: 8 },
    bots: true,
    /** Colori assegnati in ordine di posto: in lobby ognuno vede già il proprio. */
    playerColors: PLAYER_COLORS,
    options: OPTIONS,
    playerChoices: [
      {
        key: 'tokenId',
        label: 'Pedina',
        /** Due giocatori non possono avere lo stesso valore. */
        unique: true,
        choices: TOKEN_IDS.map((id) => ({
          value: id,
          label: tokens.find((t) => t.id === id)?.name ?? id,
          icon: `portal/tokens/${id}.svg`,
        })),
      },
    ],
  };
}

/* -------------------------------------------------------------------------- */
/*                                  Biglietti                                 */
/* -------------------------------------------------------------------------- */

export interface PortalTicket {
  /** Id del gioco: un segreto condiviso tra più giochi non rende validi i biglietti altrui. */
  g: string;
  /** Codice partita. */
  m: string;
  /** Id giocatore. */
  p: string;
  /** Account collegato, se il giocatore ha fatto l'accesso. */
  a?: string;
  /** Scadenza (ms). */
  e: number;
}

function ticketSignature(secret: string, payload: string): Buffer {
  return createHmac('sha256', secret).update(`portal_ticket.${payload}`).digest();
}

export function signTicket(secret: string, ticket: PortalTicket): string {
  const payload = Buffer.from(JSON.stringify(ticket), 'utf8').toString('base64url');
  return `${payload}.${ticketSignature(secret, payload).toString('base64url')}`;
}

const ticketSchema = z.object({
  g: z.literal(PORTAL_GAME_ID),
  m: z.string().max(16),
  p: z.string().max(64),
  a: z.string().max(64).optional(),
  e: z.number(),
});

/** Verifica la firma; la scadenza va controllata da chi chiama. */
export function readTicket(secret: string, raw: unknown): PortalTicket | null {
  if (typeof raw !== 'string' || raw.length > 2048) return null;
  const [payload, signature, extra] = raw.split('.');
  if (!payload || !signature || extra !== undefined) return null;
  const provided = Buffer.from(signature, 'base64url');
  const expected = ticketSignature(secret, payload);
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;
  try {
    const parsed = ticketSchema.safeParse(JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')));
    return parsed.success ? parsed.data : null;
  } catch {
    return null;
  }
}

/* -------------------------------------------------------------------------- */
/*                                    Route                                   */
/* -------------------------------------------------------------------------- */

/** Percorso interno allo stesso sito (mai `//host` o URL assoluti). */
const localPath = z.string().max(128).regex(/^\/(?:[\w-]+\/)*[\w-]*$/, 'percorso non valido');

const createMatchSchema = z.object({
  requestId: z.string().min(8).max(64),
  returnPath: localPath,
  gamePath: localPath,
  hostId: z.string().max(64),
  options: z.record(z.unknown()).default({}),
  players: z
    .array(
      z.object({
        id: z.string().regex(/^[A-Za-z0-9_-]{8,64}$/, 'id non valido'),
        name: z.string({ invalid_type_error: NAME_ERROR_MESSAGE }),
        bot: z.boolean().default(false),
        choices: z.object({ tokenId: z.enum(TOKEN_IDS).optional() }).default({}),
      }),
    )
    .min(2)
    .max(8),
});

export type CreateMatchInput = z.infer<typeof createMatchSchema>;

export interface PortalDeps {
  secret: string;
  rooms: RoomManager;
  sessions: SessionService;
  sockets: AttachedSockets;
  now: () => number;
}

function matchStatus(room: RoomRecord) {
  const winnerId = room.game?.winnerId ?? null;
  return {
    ok: true as const,
    matchId: room.code,
    status: room.status === 'finished' ? ('finished' as const) : ('playing' as const),
    /** Chi può ancora entrare con un biglietto (gli espulsi non ci sono più). */
    playerIds: room.players.filter((p) => !p.isBot).map((p) => p.id),
    winnerId: room.status === 'finished' ? winnerId : null,
    /** Da quando non c'è nessuno al tavolo (ms): senza persone la stanza è congelata e `updatedAt` non avanza. */
    idleSince: room.status === 'playing' && !anyHumanConnected(room) ? room.updatedAt : null,
  };
}

export function registerPortalRoutes(app: FastifyInstance, deps: PortalDeps): void {
  const { secret, rooms, sessions, sockets, now } = deps;
  const expectedAuth = createHmac('sha256', secret).update(`Bearer ${secret}`).digest();

  /** True se la chiamata arriva dal portale; altrimenti ha già risposto 401. */
  const authorize = (request: FastifyRequest, reply: FastifyReply): boolean => {
    const given = createHmac('sha256', secret).update(request.headers.authorization ?? '').digest();
    if (timingSafeEqual(given, expectedAuth)) return true;
    void reply.code(401).send({ ok: false, code: 'UNAUTHORIZED', message: 'Riservato al portale.' });
    return false;
  };

  const portalRoom = (request: FastifyRequest): RoomRecord | null => {
    const room = rooms.get(String((request.params as { id?: unknown }).id ?? ''));
    return room?.portal ? room : null;
  };

  const notFound = (reply: FastifyReply) =>
    reply.code(404).send({ ok: false, code: 'MATCH_NOT_FOUND', message: 'Partita non trovata.' });

  app.get('/api/portal/manifest', async () => buildManifest());

  /**
   * Account e sessioni creati prima che il portale li gestisse: li copia una volta sola.
   * Contiene email, quindi oltre al segreto serve chiamare dalla stessa macchina, non dal gateway.
   */
  app.get('/api/portal/accounts', async (request, reply) => {
    if (!isLoopback(request)) return notFound(reply);
    if (!authorize(request, reply)) return reply;
    const service = getActiveAccountService();
    try {
      // Un elenco vuoto farebbe ripartire tutti da zero: senza database si risponde con un errore.
      if (!service?.enabled) throw new Error('DATABASE_URL non configurato');
      return await reply.send({ ok: true, ...(await service.store.exportAccounts(now())) });
    } catch (err) {
      request.log.warn({ err: describeError(err) }, 'Account per il portale non disponibili');
      return reply.code(503).send({ ok: false, code: 'accounts_unavailable', message: 'Account non disponibili.' });
    }
  });

  app.post('/api/portal/matches', async (request, reply) => {
    if (!authorize(request, reply)) return reply;
    const parsed = createMatchSchema.safeParse(request.body);
    if (!parsed.success) {
      return reply.code(400).send({ ok: false, code: 'INVALID_INPUT', message: formatZodError(parsed.error) });
    }
    const res = rooms.createPortalMatch(parsed.data);
    if (!res.ok) return reply.code(400).send({ ok: false, code: res.code, message: res.message });
    sockets.syncRoomTimer(res.value.room.code);
    return reply.send(matchStatus(res.value.room));
  });

  app.get('/api/portal/matches/:id', async (request, reply) => {
    if (!authorize(request, reply)) return reply;
    const room = portalRoom(request);
    return room ? reply.send(matchStatus(room)) : notFound(reply);
  });

  app.delete('/api/portal/matches/:id', async (request, reply) => {
    if (!authorize(request, reply)) return reply;
    const room = portalRoom(request);
    if (!room) return notFound(reply);
    sockets.closeRoom(room.code, 'La partita è stata chiusa dalla lobby.');
    return reply.send({ ok: true });
  });

  /** Ingresso del browser: scambia il biglietto con la sessione di gioco e apre la partita. */
  app.get('/api/portal/enter', async (request, reply) => {
    reply.header('cache-control', 'no-store').header('referrer-policy', 'no-referrer');
    const ticket = readTicket(secret, (request.query as { t?: unknown }).t);
    const room = ticket ? rooms.get(ticket.m) : undefined;
    if (!ticket || !room?.portal) return reply.redirect('/', 302);
    const player = room.players.find((p) => p.id === ticket.p && !p.isBot);
    if (!player || ticket.e < now()) return reply.redirect(room.portal.returnPath, 302);

    if (ticket.a) {
      try {
        // Lo storico partite segue l'account collegato all'id giocatore.
        await getActiveAccountService()?.store.linkGuest(player.id, ticket.a);
      } catch (err) {
        request.log.warn({ err: describeError(err) }, 'Collegamento account dal portale fallito');
      }
    }
    sessions.updateName(player.id, player.name);
    reply.setCookie(SESSION_COOKIE, sessions.encode({ uid: player.id, name: player.name }), sessions.cookieOptions());
    return reply.redirect(`${room.portal.gamePath.replace(/\/$/, '')}/r/${room.code}?portale=1`, 302);
  });
}
