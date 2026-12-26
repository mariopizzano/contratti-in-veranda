import { createHmac, timingSafeEqual } from 'node:crypto';
import { generateToken, normalizeEmail } from '../db/pure.js';
import { asRecord } from '../util.js';

/* -------------------------------------------------------------------------- */
/*                                 Costanti                                   */
/* -------------------------------------------------------------------------- */

/** Cookie di state OAuth (HttpOnly, breve durata, limitato alle route Google). */
export const OAUTH_STATE_COOKIE = 'mono_oauth_state';
export const OAUTH_STATE_TTL_SECONDS = 10 * 60;
export const OAUTH_STATE_TTL_MS = OAUTH_STATE_TTL_SECONDS * 1000;
export const OAUTH_STATE_COOKIE_PATH = '/api/auth/google';

export const GOOGLE_AUTH_ENDPOINT = 'https://accounts.google.com/o/oauth2/v2/auth';
export const GOOGLE_TOKEN_ENDPOINT = 'https://oauth2.googleapis.com/token';
export const GOOGLE_USERINFO_ENDPOINT = 'https://openidconnect.googleapis.com/v1/userinfo';

/** Rate limit magic link: 3 richieste ogni 15 minuti, per IP e per email. */
export const MAGIC_LINK_RATE_LIMIT = 3;
export const MAGIC_LINK_RATE_WINDOW_MS = 15 * 60 * 1000;

/* -------------------------------------------------------------------------- */
/*                             Rate limit in memoria                          */
/* -------------------------------------------------------------------------- */

export interface RateLimitResult {
  allowed: boolean;
  remaining: number;
  /** Secondi da attendere prima del prossimo tentativo consentito (0 se consentito). */
  retryAfterSeconds: number;
}

/**
 * Sliding window log in memoria, deterministico (clock iniettato).
 * Il numero di chiavi è limitato per non crescere indefinitamente.
 */
export class SlidingWindowRateLimiter {
  private readonly hits = new Map<string, number[]>();

  constructor(
    private readonly limit: number,
    private readonly windowMs: number,
    private readonly maxKeys: number = 5000,
  ) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('SlidingWindowRateLimiter: limit non valido');
    if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('SlidingWindowRateLimiter: windowMs non valido');
  }

  /** Registra un tentativo per `key` a `nowMs`; se il limite è superato restituisce allowed=false. */
  consume(key: string, nowMs: number): RateLimitResult {
    const cutoff = nowMs - this.windowMs;
    const existing = this.hits.get(key);
    let fresh = existing ? existing.filter((t) => t > cutoff) : [];
    if (fresh.length === 0 && existing) this.hits.delete(key);

    if (fresh.length >= this.limit) {
      const oldest = fresh[0] ?? nowMs;
      const retryAfterSeconds = Math.max(1, Math.ceil((oldest + this.windowMs - nowMs) / 1000));
      return { allowed: false, remaining: 0, retryAfterSeconds };
    }

    fresh = [...fresh, nowMs];
    // Ri-inserisce per mantenere l'ordine di inserimento (usato dalla potatura).
    this.hits.delete(key);
    this.hits.set(key, fresh);
    if (this.hits.size > this.maxKeys) this.prune(nowMs);
    return { allowed: true, remaining: Math.max(0, this.limit - fresh.length), retryAfterSeconds: 0 };
  }

  /** Numero di tentativi registrati nell'ultima finestra (per test / diagnostica). */
  count(key: string, nowMs: number): number {
    const cutoff = nowMs - this.windowMs;
    return (this.hits.get(key) ?? []).filter((t) => t > cutoff).length;
  }

  reset(): void {
    this.hits.clear();
  }

  private prune(nowMs: number): void {
    const cutoff = nowMs - this.windowMs;
    for (const [key, stamps] of this.hits) {
      const fresh = stamps.filter((t) => t > cutoff);
      if (fresh.length === 0) this.hits.delete(key);
      else if (fresh.length !== stamps.length) this.hits.set(key, fresh);
    }
    while (this.hits.size > this.maxKeys) {
      const oldest = this.hits.keys().next().value;
      if (oldest === undefined) break;
      this.hits.delete(oldest);
    }
  }
}

/* -------------------------------------------------------------------------- */
/*                              State OAuth firmato                           */
/* -------------------------------------------------------------------------- */

/**
 * State OAuth casuale e firmato: `base64url({n,t}).HMAC-SHA256`.
 * Lo stesso valore viene salvato nel cookie `mono_oauth_state` e inviato a Google;
 * alla callback devono combaciare (timing-safe) e la firma deve essere valida.
 */
export function signOAuthState(secret: string, nowMs: number, nonce: string = generateToken(16)): string {
  if (!secret) throw new Error('signOAuthState: secret mancante');
  const payload = Buffer.from(JSON.stringify({ n: nonce, t: nowMs }), 'utf8').toString('base64url');
  const signature = createHmac('sha256', secret).update(`oauth_state.${payload}`).digest('base64url');
  return `${payload}.${signature}`;
}

/** Verifica firma, scadenza e corrispondenza con il cookie dello state OAuth. */
export function verifyOAuthState(
  secret: string,
  state: unknown,
  cookieValue: unknown,
  nowMs: number,
  ttlMs: number = OAUTH_STATE_TTL_MS,
): boolean {
  if (typeof state !== 'string' || typeof cookieValue !== 'string') return false;
  if (!secret || !state || !cookieValue || state.length > 1024) return false;

  const providedState = Buffer.from(state, 'utf8');
  const cookieState = Buffer.from(cookieValue, 'utf8');
  if (providedState.length !== cookieState.length || !timingSafeEqual(providedState, cookieState)) return false;

  const separator = state.indexOf('.');
  if (separator <= 0 || separator !== state.lastIndexOf('.')) return false;
  const payload = state.slice(0, separator);
  const signature = state.slice(separator + 1);
  if (!payload || !signature) return false;

  const expected = createHmac('sha256', secret).update(`oauth_state.${payload}`).digest();
  let provided: Buffer;
  try {
    provided = Buffer.from(signature, 'base64url');
  } catch {
    return false;
  }
  if (provided.length !== expected.length || !timingSafeEqual(provided, expected)) return false;

  try {
    const parsed = JSON.parse(Buffer.from(payload, 'base64url').toString('utf8')) as unknown;
    if (parsed === null || typeof parsed !== 'object') return false;
    const record = parsed as { n?: unknown; t?: unknown };
    if (typeof record.n !== 'string' || record.n.length < 8) return false;
    if (typeof record.t !== 'number' || !Number.isFinite(record.t)) return false;
    const age = nowMs - record.t;
    return age >= -60_000 && age <= ttlMs;
  } catch {
    return false;
  }
}

/* -------------------------------------------------------------------------- */
/*                                Google OAuth                                */
/* -------------------------------------------------------------------------- */

export interface GoogleConfig {
  clientId: string;
  clientSecret: string;
}

/** Legge GOOGLE_CLIENT_ID / GOOGLE_CLIENT_SECRET; null se anche uno solo manca. */
export function readGoogleConfig(env: Record<string, string | undefined>): GoogleConfig | null {
  const clientId = env.GOOGLE_CLIENT_ID?.trim() ?? '';
  const clientSecret = env.GOOGLE_CLIENT_SECRET?.trim() ?? '';
  if (!clientId || !clientSecret) return null;
  return { clientId, clientSecret };
}

/** URL di autorizzazione Google con redirect_uri e state. */
export function buildGoogleAuthUrl(params: { clientId: string; redirectUri: string; state: string }): string {
  const url = new URL(GOOGLE_AUTH_ENDPOINT);
  url.searchParams.set('client_id', params.clientId);
  url.searchParams.set('redirect_uri', params.redirectUri);
  url.searchParams.set('response_type', 'code');
  url.searchParams.set('scope', 'openid email profile');
  url.searchParams.set('state', params.state);
  url.searchParams.set('access_type', 'online');
  url.searchParams.set('prompt', 'select_account');
  return url.toString();
}

export interface GoogleProfile {
  sub: string;
  email: string;
  name: string | null;
  avatarUrl: string | null;
}

function cleanProfileName(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const cleaned = value
    .replace(/[\u0000-\u001f\u007f]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, 120);
  return cleaned || null;
}

/** Estrae e valida il profilo da `openidconnect.googleapis.com/v1/userinfo`. */
export function parseGoogleProfile(value: unknown): GoogleProfile | null {
  const record = asRecord(value);
  if (!record) return null;
  const sub = typeof record.sub === 'string' ? record.sub.trim() : '';
  if (!sub || sub.length > 255) return null;
  // Rifiuta esplicitamente email non verificate; se il campo manca (fake/test) accetta.
  if (record.email_verified === false) return null;
  const email = normalizeEmail(record.email);
  if (!email) return null;
  const picture = typeof record.picture === 'string' && /^https?:\/\//i.test(record.picture) ? record.picture.slice(0, 1000) : null;
  return { sub, email, name: cleanProfileName(record.name), avatarUrl: picture };
}
