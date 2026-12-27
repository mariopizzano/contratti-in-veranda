import { randomUUID } from 'node:crypto';
import type { FastifyRequest } from 'fastify';
import type { AccountInfo, AccountStats, MatchSummary } from '@monopoly/protocol';
import { activePortalSecret, type ServerConfig } from '../config.js';
import { describeError } from '../util.js';
import { AccountStore } from '../db/store.js';
import {
  ACCOUNT_COOKIE,
  authSessionExpiry,
  buildMagicLinkUrl,
  generateToken,
  hashToken,
  magicLinkExpiry,
  normalizeEmail,
  normalizePublicUrl,
  toAccountInfo,
} from '../db/pure.js';
import {
  AccountsDisabledError,
  type AccountRow,
  type AccountsRepository,
  type StoreLogger,
} from '../db/types.js';
import { parseCookieHeader } from '../session.js';
import { createSmtpSender, readSmtpConfig, type EmailSender } from './email.js';
import { PortalAccounts } from './portalAccounts.js';
import {
  GOOGLE_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  MAGIC_LINK_RATE_LIMIT,
  MAGIC_LINK_RATE_WINDOW_MS,
  SlidingWindowRateLimiter,
  buildGoogleAuthUrl,
  parseGoogleProfile,
  readGoogleConfig,
  signOAuthState,
  type GoogleConfig,
} from './security.js';

/* -------------------------------------------------------------------------- */
/*                                   Risultati                                */
/* -------------------------------------------------------------------------- */

export type MagicLinkResult =
  | { ok: true; devLink?: string; emailSent: boolean }
  | {
      ok: false;
      code: 'invalid_email' | 'rate_limited' | 'email_not_configured' | 'email_send_failed';
      retryAfterSeconds?: number;
    };

export type VerifyMagicLinkResult =
  | { ok: true; account: AccountInfo; sessionToken: string; expiresAt: Date }
  | { ok: false; code: 'invalid_token' };

export type StartGoogleResult =
  | { ok: true; state: string; url: string }
  | { ok: false; code: 'google_not_configured' };

export type GoogleLoginResult =
  | { ok: true; account: AccountInfo; sessionToken: string; expiresAt: Date }
  | { ok: false; code: 'google_not_configured' | 'oauth_failed' };

export interface AccountServiceOptions {
  config: ServerConfig;
  environment: NodeJS.ProcessEnv;
  log: StoreLogger;
  /** Repository alternativo (test). Default: AccountStore su PostgreSQL. */
  store?: AccountsRepository;
  /** fetch iniettabile per i test OAuth (default: globalThis.fetch). */
  fetchImpl?: typeof fetch;
  /** Sender email iniettabile; `null` disabilita l'invio, `undefined` usa SMTP se configurato. */
  emailSender?: EmailSender | null;
  now?: () => number;
  limiter?: SlidingWindowRateLimiter;
}

/** Legge il cookie `mono_account` dall'header Cookie di una richiesta Fastify. */
export function readAccountCookie(request: {
  headers: Record<string, string | string[] | undefined>;
}): string {
  const raw = request.headers.cookie;
  const header = Array.isArray(raw) ? raw.join('; ') : raw;
  const token = parseCookieHeader(header)[ACCOUNT_COOKIE];
  return typeof token === 'string' ? token : '';
}

/* -------------------------------------------------------------------------- */
/*                                AccountService                              */
/* -------------------------------------------------------------------------- */

/**
 * Logica account indipendente da Fastify: magic link, Google OAuth, sessioni,
 * logout e statistiche. Le route HTTP traducono i risultati in cookie/redirect/JSON.
 */
export class AccountService {
  readonly store: AccountsRepository;
  /** Presente quando gli account stanno nel portale: qui non se ne creano e non si aprono sessioni. */
  readonly portal: PortalAccounts | null;
  private readonly config: ServerConfig;
  private readonly environment: NodeJS.ProcessEnv;
  private readonly log: StoreLogger;
  private readonly now: () => number;
  private readonly fetchImpl: typeof fetch;
  private readonly emailSenderOverride: EmailSender | null | undefined;
  private readonly limiter: SlidingWindowRateLimiter;
  private cachedSmtpSender: EmailSender | null = null;

  constructor(options: AccountServiceOptions) {
    this.config = options.config;
    this.environment = options.environment;
    this.log = options.log;
    this.now = options.now ?? options.config.now ?? (() => Date.now());
    this.emailSenderOverride = options.emailSender;
    const globalFetch = globalThis.fetch;
    const fetchImpl = options.fetchImpl ?? globalFetch;
    if (typeof fetchImpl !== 'function') {
      throw new Error('AccountService: fetch non disponibile in questo runtime');
    }
    this.fetchImpl = fetchImpl;
    const secret = activePortalSecret(options.config);
    this.portal = secret ? new PortalAccounts({ origin: options.config.portalOrigin, secret, fetchImpl }) : null;
    this.limiter =
      options.limiter ?? new SlidingWindowRateLimiter(MAGIC_LINK_RATE_LIMIT, MAGIC_LINK_RATE_WINDOW_MS);
    this.store =
      options.store ??
      new AccountStore({
        databaseUrl: options.config.databaseUrl,
        log: options.log,
        now: this.now,
      });
    if (this.enabled && this.config.isProduction && this.config.authDevMode) {
      this.log.warn('AUTH_DEV_MODE=true in produzione: i magic link di sviluppo vengono restituiti nelle risposte');
    }
  }

  /** True se il database account è configurato. */
  get enabled(): boolean {
    return this.store.enabled;
  }

  /** URL pubblico normalizzato (senza slash finale). */
  get publicUrl(): string {
    return normalizePublicUrl(this.config.publicUrl);
  }

  get googleConfig(): GoogleConfig | null {
    return this.portal ? null : readGoogleConfig(this.environment);
  }

  get googleConfigured(): boolean {
    return this.googleConfig !== null;
  }

  /** redirect_uri registrato su Google Cloud Console. */
  get googleRedirectUri(): string {
    return `${this.publicUrl}/api/auth/google/callback`;
  }

  /** Esegue le migrazioni / apre il pool in background senza far fallire l'avvio. */
  async warmup(): Promise<void> {
    if (!this.enabled) return;
    try {
      await this.store.ensureReady?.();
    } catch {
      // Già loggato dallo store; il prossimo accesso riproverà.
    }
  }

  async close(): Promise<void> {
    try {
      await this.store.close?.();
    } catch (err) {
      this.log.warn({ err: describeError(err) }, 'Chiusura store account fallita');
    }
  }

  private resolveSender(): EmailSender | null {
    if (this.emailSenderOverride !== undefined) return this.emailSenderOverride;
    if (this.cachedSmtpSender) return this.cachedSmtpSender;
    const smtp = readSmtpConfig(this.environment);
    if (!smtp) return null;
    this.cachedSmtpSender = createSmtpSender(smtp);
    return this.cachedSmtpSender;
  }

  /* ------------------------------ magic link ---------------------------- */

  async requestMagicLink(rawEmail: unknown, ip: string): Promise<MagicLinkResult> {
    if (!this.enabled) throw new AccountsDisabledError();
    const email = normalizeEmail(rawEmail);
    if (!email) return { ok: false, code: 'invalid_email' };

    const sender = this.resolveSender();
    if (!sender && !this.config.authDevMode) {
      return { ok: false, code: 'email_not_configured' };
    }

    const now = this.now();
    const ipResult = this.limiter.consume(`ip:${ip || 'unknown'}`, now);
    if (!ipResult.allowed) {
      return { ok: false, code: 'rate_limited', retryAfterSeconds: ipResult.retryAfterSeconds };
    }
    const emailResult = this.limiter.consume(`email:${email}`, now);
    if (!emailResult.allowed) {
      return { ok: false, code: 'rate_limited', retryAfterSeconds: emailResult.retryAfterSeconds };
    }

    const token = generateToken();
    await this.store.insertMagicLink(hashToken(token), email, magicLinkExpiry(now));
    const link = buildMagicLinkUrl(this.publicUrl, token);

    if (!sender) {
      // Sviluppo: nessun SMTP, il link viene restituito direttamente.
      return { ok: true, devLink: link, emailSent: false };
    }

    try {
      await sender({ to: email, link, expiresMinutes: 15 });
      return { ok: true, emailSent: true };
    } catch (err) {
      this.log.error?.({ err: describeError(err) }, 'Invio email magic link fallito');
      return { ok: false, code: 'email_send_failed' };
    }
  }

  /**
   * Consuma il magic link, crea/trova l'account e collega la sessione ospite corrente.
   * `resolveGuestUid` viene chiamato solo dopo che il token è stato validato.
   */
  async verifyMagicLink(token: string, resolveGuestUid: () => string): Promise<VerifyMagicLinkResult> {
    if (!this.enabled) throw new AccountsDisabledError();
    if (typeof token !== 'string' || token.length < 16 || token.length > 512) {
      return { ok: false, code: 'invalid_token' };
    }
    const now = this.now();
    const email = await this.store.consumeMagicLink(hashToken(token), now);
    if (!email) return { ok: false, code: 'invalid_token' };

    const account = await this.store.findOrCreateAccountByEmail(email);
    const guestUid = resolveGuestUid();
    await this.store.linkGuest(guestUid, account.id);
    const session = await this.issueSession(account.id, now);
    return {
      ok: true,
      account: toAccountInfo(account),
      sessionToken: session.token,
      expiresAt: session.expiresAt,
    };
  }

  /* -------------------------------- Google ------------------------------ */

  startGoogle(): StartGoogleResult {
    const config = this.googleConfig;
    if (!config) return { ok: false, code: 'google_not_configured' };
    const state = signOAuthState(this.config.sessionSecret, this.now());
    const url = buildGoogleAuthUrl({
      clientId: config.clientId,
      redirectUri: this.googleRedirectUri,
      state,
    });
    return { ok: true, state, url };
  }

  /**
   * Scambia il `code` con Google, legge il profilo, crea/collega l'account e
   * collega la sessione ospite. Errori OAuth → `{ ok:false, code:'oauth_failed' }`.
   */
  async completeGoogleLogin(input: {
    code: string;
    resolveGuestUid: () => string;
  }): Promise<GoogleLoginResult> {
    if (!this.enabled) throw new AccountsDisabledError();
    const config = this.googleConfig;
    if (!config) return { ok: false, code: 'google_not_configured' };
    if (!input.code) return { ok: false, code: 'oauth_failed' };

    const accessToken = await this.exchangeGoogleCode(config, input.code);
    if (!accessToken) return { ok: false, code: 'oauth_failed' };
    const profile = await this.fetchGoogleProfile(accessToken);
    if (!profile) return { ok: false, code: 'oauth_failed' };

    let account: AccountRow | null = await this.store.findAccountByGoogleSub(profile.sub);
    if (account) {
      const updated = await this.store.updateGoogleProfile(account.id, {
        displayName: profile.name,
        avatarUrl: profile.avatarUrl,
      });
      if (updated) account = updated;
    } else {
      account = await this.store.upsertGoogleAccount({
        id: randomUUID(),
        email: profile.email,
        displayName: profile.name,
        avatarUrl: profile.avatarUrl,
        googleSub: profile.sub,
      });
    }

    const guestUid = input.resolveGuestUid();
    await this.store.linkGuest(guestUid, account.id);
    const now = this.now();
    const session = await this.issueSession(account.id, now);
    return {
      ok: true,
      account: toAccountInfo(account),
      sessionToken: session.token,
      expiresAt: session.expiresAt,
    };
  }

  private async exchangeGoogleCode(config: GoogleConfig, code: string): Promise<string | null> {
    try {
      const body = new URLSearchParams({
        code,
        client_id: config.clientId,
        client_secret: config.clientSecret,
        redirect_uri: this.googleRedirectUri,
        grant_type: 'authorization_code',
      });
      const res = await this.fetchImpl(GOOGLE_TOKEN_ENDPOINT, {
        method: 'POST',
        headers: {
          'content-type': 'application/x-www-form-urlencoded',
          accept: 'application/json',
        },
        body: body.toString(),
      });
      if (!res.ok) {
        this.log.warn({ status: res.status }, 'Scambio codice Google fallito');
        return null;
      }
      const json: unknown = await res.json();
      if (json === null || typeof json !== 'object') return null;
      const token = (json as { access_token?: unknown }).access_token;
      return typeof token === 'string' && token.length > 0 ? token : null;
    } catch (err) {
      this.log.warn({ err: describeError(err) }, 'Scambio codice Google fallito');
      return null;
    }
  }

  private async fetchGoogleProfile(accessToken: string): Promise<ReturnType<typeof parseGoogleProfile>> {
    try {
      const res = await this.fetchImpl(GOOGLE_USERINFO_ENDPOINT, {
        headers: { authorization: `Bearer ${accessToken}`, accept: 'application/json' },
      });
      if (!res.ok) {
        this.log.warn({ status: res.status }, 'Lettura profilo Google fallita');
        return null;
      }
      const json: unknown = await res.json();
      const profile = parseGoogleProfile(json);
      if (!profile) this.log.warn('Profilo Google incompleto o non valido');
      return profile;
    } catch (err) {
      this.log.warn({ err: describeError(err) }, 'Lettura profilo Google fallita');
      return null;
    }
  }

  /* ------------------------- sessioni, logout, stats -------------------- */

  private async issueSession(accountId: string, nowMs: number): Promise<{ token: string; expiresAt: Date }> {
    const token = generateToken();
    const expiresAt = authSessionExpiry(nowMs);
    await this.store.createAuthSession(hashToken(token), accountId, expiresAt);
    return { token, expiresAt };
  }

  /** Risolve il cookie account in `AccountInfo`; null se token assente/scaduto/non valido. */
  async resolveAccountFromToken(token: string | null | undefined): Promise<AccountInfo | null> {
    if (!token || !this.enabled) return null;
    if (this.portal) return this.portal.find(token);
    const row = await this.store.findAccountBySession(hashToken(token), this.now());
    return row ? toAccountInfo(row) : null;
  }

  /** Elimina la sessione account dal DB (il cookie viene cancellato dalla route). */
  async logout(token: string | null | undefined): Promise<void> {
    if (!this.enabled) throw new AccountsDisabledError();
    if (!token) return;
    await this.store.deleteAuthSession(hashToken(token));
  }

  async getStats(accountId: string): Promise<AccountStats> {
    if (!this.enabled) throw new AccountsDisabledError();
    return this.store.getAccountStats(accountId);
  }

  async recordMatch(summary: MatchSummary): Promise<boolean> {
    if (!this.enabled) return false;
    return this.store.recordMatch(summary);
  }
}

/* -------------------------------------------------------------------------- */
/*                     Stato attivo del modulo (hook A5)                      */
/* -------------------------------------------------------------------------- */

let activeService: AccountService | null = null;

/** Registra l'istanza attiva (chiamata da registerAccountRoutes). */
export function setActiveAccountService(service: AccountService | null): void {
  activeService = service;
}

/** Istanza attiva corrente (per test / diagnostica). */
export function getActiveAccountService(): AccountService | null {
  return activeService;
}

/**
 * Hook A5 (`resolveAccountInfo`): risolve l'account dal cookie `mono_account`.
 * Non lancia mai: se il DB non è raggiungibile risponde null (la sessione ospite resta valida).
 */
export async function resolveAccountInfo(request: FastifyRequest, guestUid?: string): Promise<AccountInfo | null> {
  const service = activeService;
  if (!service || !service.enabled) return null;
  const token = readAccountCookie(request);
  if (!token) return null;
  let account: AccountInfo | null;
  try {
    account = await service.resolveAccountFromToken(token);
  } catch {
    // Lo store ha già loggato il warning; /api/me continua a funzionare in modalità ospite.
    return null;
  }
  if (account && service.portal && guestUid) {
    // L'accesso avviene nel portale: le partite di questa sessione si collegano appena la si vede.
    await service.store.linkGuest(guestUid, account.id).catch(() => undefined);
  }
  return account;
}

/**
 * Hook A5 (`recordMatch`): salva il risultato di fine partita.
 * Non lancia mai e non blocca il server di gioco se il DB è lento o assente.
 */
export async function recordMatch(summary: MatchSummary): Promise<void> {
  const service = activeService;
  if (!service || !service.enabled) return;
  try {
    await service.recordMatch(summary);
  } catch {
    // Già loggato dallo store (eccezione gestita anche da hooks.recordMatchSummary di A5).
  }
}
