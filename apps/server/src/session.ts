import { createHmac, randomUUID, timingSafeEqual } from 'node:crypto';
import type { SessionInfo } from '@monopoly/protocol';
import { defaultGuestName, validateDisplayName } from './names.js';

/** Nome del cookie di sessione ospite firmato. */
export const SESSION_COOKIE = 'mono_sid';

/** Durata del cookie di sessione: 180 giorni. */
export const SESSION_COOKIE_MAX_AGE_SECONDS = 60 * 60 * 24 * 180;

const MAX_NAME_OVERRIDES = 5000;

export interface GuestSession {
  uid: string;
  name: string;
}

/** Parsing minimale dell'header Cookie (chiave=valore separati da ';'). */
export function parseCookieHeader(header: string | undefined | null): Record<string, string> {
  const cookies: Record<string, string> = {};
  if (!header) return cookies;
  for (const part of header.split(';')) {
    const separator = part.indexOf('=');
    if (separator <= 0) continue;
    const key = part.slice(0, separator).trim();
    if (!key) continue;
    let value = part.slice(separator + 1).trim();
    if (value.length >= 2 && value.startsWith('"') && value.endsWith('"')) {
      value = value.slice(1, -1);
    }
    try {
      cookies[key] = decodeURIComponent(value);
    } catch {
      cookies[key] = value;
    }
  }
  return cookies;
}

function isValidUid(uid: unknown): uid is string {
  return typeof uid === 'string' && uid.length >= 8 && uid.length <= 64 && /^[A-Za-z0-9_-]+$/.test(uid);
}

/**
 * Sessioni ospite: cookie firmato HMAC-SHA256 che contiene `{ uid, name }`.
 * `uid` è stabile (randomUUID) e coincide con il playerId.
 */
export class SessionService {
  /**
   * Nomi aggiornati via socket (dove non è possibile riscrivere il cookie del browser):
   * restano autorevoli per la vita del processo. Il cookie firmato resta comunque la fonte
   * principale dopo un riavvio.
   */
  private readonly nameOverrides = new Map<string, string>();

  constructor(
    private readonly secret: string,
    private readonly isProduction: boolean,
  ) {
    if (!secret) throw new Error('SESSION_SECRET mancante');
  }

  /** Nuova sessione ospite con uid casuale e nome di default. */
  createGuest(): GuestSession {
    return { uid: randomUUID(), name: defaultGuestName() };
  }

  /** Firma il payload di sessione: base64url(JSON) + '.' + HMAC-SHA256 base64url. */
  encode(session: GuestSession): string {
    const payload = Buffer.from(JSON.stringify({ uid: session.uid, name: session.name }), 'utf8').toString('base64url');
    const signature = createHmac('sha256', this.secret).update(payload).digest('base64url');
    return `${payload}.${signature}`;
  }

  /** Verifica firma e contenuto del token di sessione. Restituisce null se non valido. */
  decode(token: string | undefined | null): GuestSession | null {
    if (typeof token !== 'string' || token.length === 0 || token.length > 2048) return null;
    const separator = token.indexOf('.');
    if (separator <= 0 || separator !== token.lastIndexOf('.')) return null;
    const payload = token.slice(0, separator);
    const signature = token.slice(separator + 1);
    if (!payload || !signature) return null;

    const expected = createHmac('sha256', this.secret).update(payload).digest();
    let provided: Buffer;
    try {
      provided = Buffer.from(signature, 'base64url');
    } catch {
      return null;
    }
    if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return null;

    try {
      const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
      if (parsed === null || typeof parsed !== 'object') return null;
      const record = parsed as { uid?: unknown; name?: unknown };
      if (!isValidUid(record.uid)) return null;
      const name = validateDisplayName(record.name) ?? defaultGuestName();
      return { uid: record.uid, name };
    } catch {
      return null;
    }
  }

  /** Legge la sessione dall'header Cookie. Restituisce null se assente o non valida. */
  readCookieHeader(header: string | undefined | null): GuestSession | null {
    const cookies = parseCookieHeader(header);
    const token = cookies[SESSION_COOKIE];
    if (!token) return null;
    const session = this.decode(token);
    if (!session) return null;
    return this.withOverride(session);
  }

  /** Legge la sessione da una richiesta HTTP Fastify. */
  readRequest(request: { headers: Record<string, string | string[] | undefined> }): GuestSession | null {
    const cookie = request.headers.cookie;
    const header = Array.isArray(cookie) ? cookie.join('; ') : cookie;
    return this.readCookieHeader(header);
  }

  /** Risolve la sessione per una richiesta HTTP; se assente ne crea una nuova (isNew=true). */
  resolveRequest(request: { headers: Record<string, string | string[] | undefined> }): {
    session: GuestSession;
    isNew: boolean;
  } {
    const existing = this.readRequest(request);
    if (existing) return { session: existing, isNew: false };
    return { session: this.createGuest(), isNew: true };
  }

  /**
   * Risolve la sessione all'handshake Socket.IO.
   * Senza cookie valido viene creata una sessione ospite effimera (non persistita nel browser).
   */
  resolveHandshake(header: string | undefined | null): { session: GuestSession; persistent: boolean } {
    const existing = this.readCookieHeader(header);
    if (existing) return { session: existing, persistent: true };
    return { session: this.createGuest(), persistent: false };
  }

  /** Nome corrente di una sessione (considerando gli aggiornamenti via socket). */
  displayName(session: GuestSession): string {
    return this.nameOverrides.get(session.uid) ?? session.name;
  }

  /** Registra il nuovo nome della sessione (usato da PATCH /api/me e session:updateName). */
  updateName(uid: string, name: string): void {
    this.nameOverrides.delete(uid);
    this.nameOverrides.set(uid, name);
    while (this.nameOverrides.size > MAX_NAME_OVERRIDES) {
      const oldest = this.nameOverrides.keys().next().value;
      if (oldest === undefined) break;
      this.nameOverrides.delete(oldest);
    }
  }

  /** Opzioni del cookie di sessione: HttpOnly, SameSite=Lax, Secure in produzione. */
  cookieOptions(): {
    httpOnly: true;
    sameSite: 'lax';
    secure: boolean;
    path: string;
    maxAge: number;
  } {
    return {
      httpOnly: true,
      sameSite: 'lax',
      secure: this.isProduction,
      path: '/',
      maxAge: SESSION_COOKIE_MAX_AGE_SECONDS,
    };
  }

  private withOverride(session: GuestSession): GuestSession {
    const override = this.nameOverrides.get(session.uid);
    return override ? { uid: session.uid, name: override } : session;
  }
}

/** Costruisce il SessionInfo pubblico (account null finché A10 non risolve un account). */
export function toSessionInfo(session: GuestSession, account: SessionInfo['account'] = null): SessionInfo {
  return { playerId: session.uid, name: session.name, account };
}
