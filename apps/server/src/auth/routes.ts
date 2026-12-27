import type { FastifyBaseLogger, FastifyInstance, FastifyReply, FastifyRequest } from 'fastify';
import { API } from '@monopoly/protocol';
import type { AccountRouteDeps } from '../accounts.js';
import { asRecord, describeError } from '../util.js';
import {
  ACCOUNTS_DISABLED_MESSAGE,
  ACCOUNTS_UNAVAILABLE_MESSAGE,
  AccountsDisabledError,
  AccountsUnavailableError,
  type AccountsRepository,
} from '../db/types.js';
import { ACCOUNT_COOKIE, AUTH_SESSION_MAX_AGE_SECONDS } from '../db/pure.js';
import {
  OAUTH_STATE_COOKIE,
  OAUTH_STATE_COOKIE_PATH,
  OAUTH_STATE_TTL_SECONDS,
  verifyOAuthState,
  type SlidingWindowRateLimiter,
} from './security.js';
import type { EmailSender } from './email.js';
import {
  AccountService,
  getActiveAccountService,
  readAccountCookie,
  recordMatch as recordMatchHook,
  resolveAccountInfo as resolveAccountInfoHook,
  setActiveAccountService,
} from './service.js';
import { SESSION_COOKIE, parseCookieHeader, type GuestSession, type SessionService } from '../session.js';

/** Dipendenze accettate da `registerAccountRoutes` (A5 + override opzionali per i test). */
export interface AccountRouteDepsExtended extends AccountRouteDeps {
  store?: AccountsRepository;
  fetchImpl?: typeof fetch;
  emailSender?: EmailSender | null;
  now?: () => number;
  limiter?: SlidingWindowRateLimiter;
}

/* -------------------------------------------------------------------------- */
/*                              Cookie e risposte                             */
/* -------------------------------------------------------------------------- */

/** Opzioni cookie `mono_account`: base da SessionService, durata 30 giorni, Path=/. */
function accountCookieOptions(sessions: SessionService): {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  const base = sessions.cookieOptions();
  return { ...base, path: '/', maxAge: AUTH_SESSION_MAX_AGE_SECONDS };
}

/** Opzioni cookie `mono_oauth_state`: HttpOnly, SameSite=Lax, Secure in prod, 10 minuti. */
function oauthStateCookieOptions(sessions: SessionService): {
  httpOnly: true;
  sameSite: 'lax';
  secure: boolean;
  path: string;
  maxAge: number;
} {
  const base = sessions.cookieOptions();
  return {
    httpOnly: base.httpOnly,
    sameSite: base.sameSite,
    secure: base.secure,
    path: OAUTH_STATE_COOKIE_PATH,
    maxAge: OAUTH_STATE_TTL_SECONDS,
  };
}

function clearOAuthStateCookie(reply: FastifyReply, sessions: SessionService): void {
  const base = sessions.cookieOptions();
  reply.clearCookie(OAUTH_STATE_COOKIE, {
    httpOnly: base.httpOnly,
    sameSite: base.sameSite,
    secure: base.secure,
    path: OAUTH_STATE_COOKIE_PATH,
  });
}

function clearAccountCookie(reply: FastifyReply, sessions: SessionService): void {
  const base = sessions.cookieOptions();
  reply.clearCookie(ACCOUNT_COOKIE, {
    httpOnly: base.httpOnly,
    sameSite: base.sameSite,
    secure: base.secure,
    path: '/',
  });
}

/**
 * Garantisce una sessione ospite su cui collegare l'account: riusa `mono_sid` se presente,
 * altrimenti ne crea una nuova e imposta il cookie (stessa sessione firmata di A5).
 */
function ensureGuestSession(
  request: FastifyRequest,
  reply: FastifyReply,
  sessions: SessionService,
): GuestSession {
  const existing = sessions.readRequest(request);
  if (existing) return existing;
  const guest = sessions.createGuest();
  reply.setCookie(SESSION_COOKIE, sessions.encode(guest), sessions.cookieOptions());
  return guest;
}

function wantsJson(request: FastifyRequest): boolean {
  const accept = request.headers.accept;
  return typeof accept === 'string' && accept.toLowerCase().includes('application/json');
}

function sendAccountsDisabled(reply: FastifyReply): FastifyReply {
  return reply.code(503).send({
    ok: false,
    code: 'accounts_disabled',
    message: ACCOUNTS_DISABLED_MESSAGE,
  });
}

function sendServiceError(reply: FastifyReply, log: FastifyBaseLogger, err: unknown): FastifyReply {
  if (err instanceof AccountsDisabledError) return sendAccountsDisabled(reply);
  if (err instanceof AccountsUnavailableError) {
    return reply.code(503).send({
      ok: false,
      code: 'accounts_unavailable',
      message: ACCOUNTS_UNAVAILABLE_MESSAGE,
    });
  }
  log.error({ err: describeError(err) }, 'Errore imprevisto nelle route account');
  return reply.code(500).send({
    ok: false,
    code: 'internal_error',
    message: 'Errore interno del server.',
  });
}

/* -------------------------------------------------------------------------- */
/*                            Registrazione route                             */
/* -------------------------------------------------------------------------- */

/**
 * Registra tutte le route account su Fastify. Non lancia mai in avvio:
 * senza `DATABASE_URL` le route rispondono 503 `accounts_disabled` e il gioco ospite prosegue.
 */
export function registerAccountRoutes(app: FastifyInstance, deps: AccountRouteDepsExtended): void {
  const service = new AccountService({
    config: deps.config,
    environment: deps.environment ?? process.env,
    log: deps.log,
    store: deps.store,
    fetchImpl: deps.fetchImpl,
    emailSender: deps.emailSender,
    now: deps.now,
    limiter: deps.limiter,
  });
  const clock = (): number => deps.now?.() ?? deps.config.now();

  setActiveAccountService(service);
  // Aggancia gli hook di A5 (idempotente: tryRegisterAccounts li imposta già sugli stessi export).
  deps.hooks?.setMatchRecorder(recordMatchHook);
  deps.hooks?.setAccountInfoResolver(resolveAccountInfoHook);
  // Migrazioni e apertura pool in background: l'avvio del server non attende il DB.
  if (service.enabled) void service.warmup();

  app.addHook('onClose', async () => {
    if (getActiveAccountService() === service) setActiveAccountService(null);
    await service.close();
  });

  /* ------------------------- POST /api/auth/magic-link ------------------- */

  app.post(API.authMagicLink, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    try {
      const body = asRecord(request.body);
      if (service.portal) {
        const next = new URL(`${service.publicUrl}/account`).pathname;
        return await service.portal.forward(request, reply, 'auth/link', { email: body?.email, next });
      }
      const result = await service.requestMagicLink(body?.email, request.ip);
      if (!result.ok) {
        switch (result.code) {
          case 'invalid_email':
            return reply.code(400).send({
              ok: false,
              code: 'invalid_email',
              message: 'Inserisci un indirizzo email valido.',
            });
          case 'rate_limited':
            reply.header('retry-after', String(result.retryAfterSeconds ?? 60));
            return reply.code(429).send({
              ok: false,
              code: 'rate_limited',
              message: 'Troppe richieste di accesso. Attendi qualche minuto e riprova.',
            });
          case 'email_not_configured':
            return reply.code(503).send({
              ok: false,
              code: 'email_not_configured',
              message:
                'Invio email non configurato su questo server. Usa Google oppure contatta chi gestisce il sito.',
            });
          case 'email_send_failed':
            return reply.code(502).send({
              ok: false,
              code: 'email_send_failed',
              message: "Non è stato possibile inviare l'email. Riprova tra poco.",
            });
        }
      }
      if (result.devLink) return reply.send({ ok: true, devLink: result.devLink });
      return reply.send({ ok: true });
    } catch (err) {
      return sendServiceError(reply, request.log, err);
    }
  });

  /* --------------------- GET /api/auth/magic-link/verify ----------------- */

  app.get(API.authMagicVerify, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    const json = wantsJson(request);
    const base = service.publicUrl;
    const fail = (code: string, message: string): FastifyReply =>
      json
        ? reply.code(400).send({ ok: false, code, message })
        : reply.redirect(`${base}/account?error=${encodeURIComponent(code)}`, 302);

    const query = asRecord(request.query) ?? {};
    const token = typeof query.token === 'string' ? query.token.trim() : '';
    // Con gli account nel portale valgono solo i link spediti da lì.
    if (!token || service.portal) return fail('invalid_token', 'Link di accesso mancante o non valido.');

    try {
      const result = await service.verifyMagicLink(
        token,
        () => ensureGuestSession(request, reply, deps.sessions).uid,
      );
      if (!result.ok) {
        return fail('invalid_token', 'Link di accesso non valido o scaduto. Richiedine uno nuovo.');
      }
      reply.setCookie(ACCOUNT_COOKIE, result.sessionToken, accountCookieOptions(deps.sessions));
      return reply.redirect(`${base}/account?linked=1`, 302);
    } catch (err) {
      return sendServiceError(reply, request.log, err);
    }
  });

  /* -------------------------- GET /api/auth/google ----------------------- */

  app.get(API.authGoogle, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    const start = service.startGoogle();
    if (!start.ok) {
      return reply.code(503).send({
        ok: false,
        code: 'google_not_configured',
        message:
          'Accesso con Google non configurato su questo server. Usa il link via email oppure gioca in modalità ospite.',
      });
    }
    reply.setCookie(OAUTH_STATE_COOKIE, start.state, oauthStateCookieOptions(deps.sessions));
    return reply.redirect(start.url, 302);
  });

  /* --------------------- GET /api/auth/google/callback ------------------- */

  app.get(API.authGoogleCallback, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    if (!service.googleConfigured) {
      return reply.code(503).send({
        ok: false,
        code: 'google_not_configured',
        message: 'Accesso con Google non configurato su questo server.',
      });
    }
    const base = service.publicUrl;
    const fail = (): FastifyReply => {
      clearOAuthStateCookie(reply, deps.sessions);
      return reply.redirect(`${base}/account?error=oauth_failed`, 302);
    };

    const query = asRecord(request.query) ?? {};
    const state = typeof query.state === 'string' ? query.state : '';
    const cookieState = parseCookieHeader(request.headers.cookie)[OAUTH_STATE_COOKIE] ?? '';
    if (!verifyOAuthState(deps.config.sessionSecret, state, cookieState, clock())) {
      return fail();
    }
    if (typeof query.error === 'string' && query.error !== '') return fail();
    const code = typeof query.code === 'string' ? query.code : '';
    if (!code) return fail();

    try {
      const result = await service.completeGoogleLogin({
        code,
        resolveGuestUid: () => ensureGuestSession(request, reply, deps.sessions).uid,
      });
      if (!result.ok) return fail();
      reply.setCookie(ACCOUNT_COOKIE, result.sessionToken, accountCookieOptions(deps.sessions));
      clearOAuthStateCookie(reply, deps.sessions);
      return reply.redirect(`${base}/account?linked=1`, 302);
    } catch (err) {
      clearOAuthStateCookie(reply, deps.sessions);
      return sendServiceError(reply, request.log, err);
    }
  });

  /* --------------------------- POST /api/auth/logout --------------------- */

  app.post(API.authLogout, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    try {
      if (service.portal) return await service.portal.forward(request, reply, 'auth/logout', {});
      const token = readAccountCookie(request);
      if (token) await service.logout(token);
      clearAccountCookie(reply, deps.sessions);
      return reply.send({ ok: true });
    } catch (err) {
      clearAccountCookie(reply, deps.sessions);
      return sendServiceError(reply, request.log, err);
    }
  });

  /* --------------------------- GET /api/account/stats -------------------- */

  app.get(API.accountStats, async (request, reply) => {
    if (!service.enabled) return sendAccountsDisabled(reply);
    try {
      const token = readAccountCookie(request);
      const account = token ? await service.resolveAccountFromToken(token) : null;
      if (!account) {
        return reply.code(401).send({
          ok: false,
          code: 'not_authenticated',
          message: 'Accedi per vedere le statistiche del tuo account.',
        });
      }
      const stats = await service.getStats(account.id);
      return reply.send(stats);
    } catch (err) {
      return sendServiceError(reply, request.log, err);
    }
  });
}
