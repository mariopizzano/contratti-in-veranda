import { describe, expect, it } from 'vitest';
import { resolveConfig } from '../config.js';
import {
  AUTH_SESSION_TTL_MS,
  MAGIC_LINK_TTL_MS,
  buildMagicLinkUrl,
  generateToken,
  hashToken,
} from '../db/pure.js';
import { AccountsDisabledError, AccountsUnavailableError, type StoreLogger } from '../db/types.js';
import { InMemoryAccountsRepository } from './testDoubles.js';
import { AccountService } from './service.js';
import type { EmailMessage, EmailSender } from './email.js';
import {
  GOOGLE_TOKEN_ENDPOINT,
  GOOGLE_USERINFO_ENDPOINT,
  verifyOAuthState,
} from './security.js';

const SECRET = 'test-session-secret';
const PUBLIC_URL = 'https://monopoly.test';
const T0 = 1_700_000_000_000;

function makeLog(): StoreLogger & { warns: Array<{ obj: unknown; msg?: string }>; errors: Array<{ obj: unknown; msg?: string }> } {
  const warns: Array<{ obj: unknown; msg?: string }> = [];
  const errors: Array<{ obj: unknown; msg?: string }> = [];
  return {
    warns,
    errors,
    warn: (obj, msg) => {
      warns.push({ obj, msg });
    },
    error: (obj, msg) => {
      errors.push({ obj, msg });
    },
    info: () => undefined,
    debug: () => undefined,
  };
}

interface Harness {
  service: AccountService;
  repo: InMemoryAccountsRepository;
  log: ReturnType<typeof makeLog>;
  env: Record<string, string | undefined>;
  clock: { now: number };
  sent: EmailMessage[];
  failed: { fail: boolean };
}

function makeHarness(options: {
  env?: Record<string, string | undefined>;
  authDevMode?: boolean;
  isProduction?: boolean;
  /** `'fake'` inietta un sender finto che registra in `sent`; undefined lascia decidere all'ambiente. */
  emailSender?: EmailSender | null | 'fake';
  fetchImpl?: typeof fetch;
  disableStore?: boolean;
} = {}): Harness {
  const env: Record<string, string | undefined> = { ...(options.env ?? {}) };
  const clock = { now: T0 };
  const log = makeLog();
  const repo = new InMemoryAccountsRepository();
  const sent: EmailMessage[] = [];
  const failed = { fail: false };
  const fakeSender: EmailSender = async (message) => {
    if (failed.fail) throw new Error('SMTP giù');
    sent.push(message);
  };
  const config = resolveConfig(
    {
      databaseUrl: options.disableStore ? undefined : 'postgres://fake/monopoly',
      publicUrl: PUBLIC_URL,
      sessionSecret: SECRET,
      authDevMode: options.authDevMode ?? true,
      isProduction: options.isProduction ?? false,
      nodeEnv: options.isProduction ? 'production' : 'test',
      logger: false,
      webDist: null,
    },
    {},
  );
  const service = new AccountService({
    config,
    environment: env,
    log,
    store: options.disableStore ? undefined : repo,
    now: () => clock.now,
    fetchImpl: options.fetchImpl,
    emailSender: options.emailSender === 'fake' ? fakeSender : options.emailSender,
  });
  return { service, repo, log, env, clock, sent, failed };
}

function tokenFromLink(link: string): string {
  return new URL(link).searchParams.get('token') ?? '';
}

function jsonResponse(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
}

describe('AccountService senza database', () => {
  it('si dichiara disabilitato e non tenta alcuna connessione', async () => {
    const h = makeHarness({ disableStore: true, emailSender: null });
    expect(h.service.enabled).toBe(false);
    await expect(h.service.requestMagicLink('mario@example.com', '1.1.1.1')).rejects.toBeInstanceOf(
      AccountsDisabledError,
    );
    await expect(h.service.verifyMagicLink(generateToken(), () => 'g')).rejects.toBeInstanceOf(AccountsDisabledError);
    await expect(h.service.logout('token')).rejects.toBeInstanceOf(AccountsDisabledError);
    await expect(h.service.getStats('acc')).rejects.toBeInstanceOf(AccountsDisabledError);
    expect(await h.service.resolveAccountFromToken('token')).toBeNull();
    expect(await h.service.recordMatch({ id: 'm', themeId: 'classic', finishedAt: 1, players: [] })).toBe(false);
    await expect(h.service.warmup()).resolves.toBeUndefined();
    await expect(h.service.close()).resolves.toBeUndefined();
  });
});

describe('AccountService: magic link in modalità sviluppo', () => {
  it('restituisce devLink senza SMTP, salva solo hash con scadenza 15 minuti', async () => {
    const h = makeHarness();
    const result = await h.service.requestMagicLink('  Mario@Example.COM ', '10.0.0.1');
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('atteso ok');
    expect(result.emailSent).toBe(false);
    expect(result.devLink).toBeTypeOf('string');
    const link = result.devLink!;
    expect(link.startsWith(`${PUBLIC_URL}/api/auth/magic-link/verify?token=`)).toBe(true);

    const token = tokenFromLink(link);
    expect(token).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(h.repo.magicLinks.size).toBe(1);
    const stored = h.repo.magicLinks.get(hashToken(token));
    expect(stored).toBeDefined();
    expect(stored!.email).toBe('mario@example.com');
    expect(stored!.expiresAt).toBe(T0 + MAGIC_LINK_TTL_MS);
    expect(stored!.usedAt).toBeNull();
    // il token in chiaro non è mai salvato
    expect(h.repo.magicLinks.has(token)).toBe(false);
    expect(h.sent).toHaveLength(0);
  });

  it('verify consuma il link una sola volta, crea account, collega l’ospite e apre una sessione di 30 giorni', async () => {
    const h = makeHarness();
    const first = await h.service.requestMagicLink('mario@example.com', '10.0.0.1');
    if (!first.ok || !first.devLink) throw new Error('devLink atteso');
    const token = tokenFromLink(first.devLink);

    let guestCalls = 0;
    const verified = await h.service.verifyMagicLink(token, () => {
      guestCalls += 1;
      return 'guest-uid-1';
    });
    expect(verified.ok).toBe(true);
    if (!verified.ok) throw new Error('verifica fallita');
    expect(guestCalls).toBe(1);
    expect(verified.account).toMatchObject({
      email: 'mario@example.com',
      displayName: null,
      avatarUrl: null,
      provider: 'email',
    });
    expect(verified.sessionToken).toMatch(/^[A-Za-z0-9_-]{43}$/);
    expect(verified.sessionToken).not.toBe(token);
    expect(verified.expiresAt.getTime()).toBe(T0 + AUTH_SESSION_TTL_MS);
    expect(h.repo.guests.get('guest-uid-1')).toBe(verified.account.id);
    // in DB c'è solo l'hash del token di sessione
    expect(h.repo.sessions.has(hashToken(verified.sessionToken))).toBe(true);
    expect(h.repo.sessions.has(verified.sessionToken)).toBe(false);

    // la sessione risolve l'account
    expect(await h.service.resolveAccountFromToken(verified.sessionToken)).toEqual(verified.account);
    expect(await h.service.resolveAccountFromToken('')).toBeNull();

    // secondo utilizzo dello stesso magic link: rifiutato, senza creare un nuovo ospite
    const second = await h.service.verifyMagicLink(token, () => {
      guestCalls += 1;
      return 'guest-uid-2';
    });
    expect(second).toEqual({ ok: false, code: 'invalid_token' });
    expect(guestCalls).toBe(1);
  });

  it('rifiuta token mancanti, troppo corti, scaduti o sconosciuti', async () => {
    const h = makeHarness();
    let guestCalls = 0;
    const resolveGuest = (): string => {
      guestCalls += 1;
      return 'guest';
    };
    expect(await h.service.verifyMagicLink('', resolveGuest)).toEqual({ ok: false, code: 'invalid_token' });
    expect(await h.service.verifyMagicLink('corto', resolveGuest)).toEqual({ ok: false, code: 'invalid_token' });
    expect(await h.service.verifyMagicLink(generateToken(), resolveGuest)).toEqual({
      ok: false,
      code: 'invalid_token',
    });
    expect(await h.service.verifyMagicLink('x'.repeat(600), resolveGuest)).toEqual({
      ok: false,
      code: 'invalid_token',
    });

    const req = await h.service.requestMagicLink('scadenza@example.com', '10.0.0.2');
    if (!req.ok || !req.devLink) throw new Error('devLink atteso');
    const token = tokenFromLink(req.devLink);
    h.clock.now = T0 + MAGIC_LINK_TTL_MS + 1;
    expect(await h.service.verifyMagicLink(token, resolveGuest)).toEqual({ ok: false, code: 'invalid_token' });
    expect(guestCalls).toBe(0);
  });

  it('lo stesso link non è consumabile due volte in parallelo', async () => {
    const h = makeHarness();
    const req = await h.service.requestMagicLink('race@example.com', '10.0.0.3');
    if (!req.ok || !req.devLink) throw new Error('devLink atteso');
    const token = tokenFromLink(req.devLink);
    const [a, b] = await Promise.all([
      h.service.verifyMagicLink(token, () => 'guest-a'),
      h.service.verifyMagicLink(token, () => 'guest-b'),
    ]);
    expect([a.ok, b.ok].filter(Boolean)).toHaveLength(1);
    expect([a, b].filter((r) => !r.ok)).toEqual([{ ok: false, code: 'invalid_token' }]);
  });

  it('la sessione account scade dopo 30 giorni e il logout la elimina', async () => {
    const h = makeHarness();
    const req = await h.service.requestMagicLink('sessione@example.com', '10.0.0.4');
    if (!req.ok || !req.devLink) throw new Error('devLink atteso');
    const verified = await h.service.verifyMagicLink(tokenFromLink(req.devLink), () => 'guest-s');
    if (!verified.ok) throw new Error('verifica fallita');
    const token = verified.sessionToken;

    h.clock.now = T0 + AUTH_SESSION_TTL_MS - 1;
    expect(await h.service.resolveAccountFromToken(token)).not.toBeNull();
    h.clock.now = T0 + AUTH_SESSION_TTL_MS + 1;
    expect(await h.service.resolveAccountFromToken(token)).toBeNull();

    // nuovo login + logout
    h.clock.now = T0;
    const req2 = await h.service.requestMagicLink('sessione@example.com', '10.0.0.5');
    if (!req2.ok || !req2.devLink) throw new Error('devLink atteso');
    const v2 = await h.service.verifyMagicLink(tokenFromLink(req2.devLink), () => 'guest-s');
    if (!v2.ok) throw new Error('verifica fallita');
    expect(v2.account.id).toBe(verified.account.id);
    await h.service.logout(v2.sessionToken);
    expect(await h.service.resolveAccountFromToken(v2.sessionToken)).toBeNull();
    await expect(h.service.logout('')).resolves.toBeUndefined();
  });

  it('riutilizza l’account esistente per la stessa email (case-insensitive)', async () => {
    const h = makeHarness();
    const r1 = await h.service.requestMagicLink('Mario@Example.com', '10.0.0.6');
    if (!r1.ok || !r1.devLink) throw new Error('devLink atteso');
    const v1 = await h.service.verifyMagicLink(tokenFromLink(r1.devLink), () => 'guest-1');
    if (!v1.ok) throw new Error('verifica fallita');

    const r2 = await h.service.requestMagicLink('mario@example.com', '10.0.0.7');
    if (!r2.ok || !r2.devLink) throw new Error('devLink atteso');
    const v2 = await h.service.verifyMagicLink(tokenFromLink(r2.devLink), () => 'guest-2');
    if (!v2.ok) throw new Error('verifica fallita');

    expect(v2.account.id).toBe(v1.account.id);
    expect(h.repo.accounts.size).toBe(1);
    expect(v2.sessionToken).not.toBe(v1.sessionToken);
    expect(h.repo.guests.get('guest-1')).toBe(v1.account.id);
    expect(h.repo.guests.get('guest-2')).toBe(v1.account.id);
  });

  it('non rivela nulla sulla esistenza dell’account: risposta identica per email nuove e già registrate', async () => {
    const h = makeHarness();
    const before = await h.service.requestMagicLink('esiste@example.com', '10.0.0.8');
    if (!before.ok || !before.devLink) throw new Error('devLink atteso');
    await h.service.verifyMagicLink(tokenFromLink(before.devLink), () => 'guest-e');
    const again = await h.service.requestMagicLink('esiste@example.com', '10.0.0.9');
    const fresh = await h.service.requestMagicLink('nuova@example.com', '10.0.0.10');
    expect(again.ok && fresh.ok).toBe(true);
    if (!again.ok || !fresh.ok) return;
    expect(Object.keys(again).sort()).toEqual(Object.keys(fresh).sort());
    expect(again.emailSent).toBe(fresh.emailSent);
  });
});

describe('AccountService: rate limit e SMTP', () => {
  it('limita a 3 richieste / 15 minuti per IP', async () => {
    const h = makeHarness();
    expect((await h.service.requestMagicLink('a@example.com', '1.1.1.1')).ok).toBe(true);
    expect((await h.service.requestMagicLink('b@example.com', '1.1.1.1')).ok).toBe(true);
    expect((await h.service.requestMagicLink('c@example.com', '1.1.1.1')).ok).toBe(true);
    const fourth = await h.service.requestMagicLink('d@example.com', '1.1.1.1');
    expect(fourth).toEqual({ ok: false, code: 'rate_limited', retryAfterSeconds: 900 });
    // un altro IP non è bloccato
    expect((await h.service.requestMagicLink('d@example.com', '2.2.2.2')).ok).toBe(true);
    // dopo 15 minuti la finestra si libera
    h.clock.now = T0 + 15 * 60 * 1000;
    expect((await h.service.requestMagicLink('e@example.com', '1.1.1.1')).ok).toBe(true);
  });

  it('limita a 3 richieste / 15 minuti per email anche cambiando IP', async () => {
    const h = makeHarness();
    for (const ip of ['1.0.0.1', '1.0.0.2', '1.0.0.3']) {
      expect((await h.service.requestMagicLink('stessa@example.com', ip)).ok).toBe(true);
    }
    const blocked = await h.service.requestMagicLink('stessa@example.com', '1.0.0.4');
    expect(blocked).toEqual({ ok: false, code: 'rate_limited', retryAfterSeconds: 900 });
    expect(h.repo.magicLinks.size).toBe(3);
  });

  it('email non valida: invalid_email senza consumare rate limit né salvare link', async () => {
    const h = makeHarness();
    expect(await h.service.requestMagicLink('non-valida', '9.9.9.9')).toEqual({
      ok: false,
      code: 'invalid_email',
    });
    expect(h.repo.magicLinks.size).toBe(0);
    for (let i = 0; i < 3; i++) {
      expect((await h.service.requestMagicLink(`ok${i}@example.com`, '9.9.9.9')).ok).toBe(true);
    }
  });

  it('con SMTP configurato (sender iniettato) invia l’email e non restituisce devLink', async () => {
    const h = makeHarness({ emailSender: 'fake' });
    const result = await h.service.requestMagicLink('mario@example.com', '3.3.3.3');
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('atteso ok');
    expect(result.emailSent).toBe(true);
    expect(result.devLink).toBeUndefined();
    expect(h.sent).toHaveLength(1);
    expect(h.sent[0]!.to).toBe('mario@example.com');
    expect(h.sent[0]!.expiresMinutes).toBe(15);
    expect(h.sent[0]!.link).toBe(buildMagicLinkUrl(PUBLIC_URL, tokenFromLink(h.sent[0]!.link)));
    // il link inviato via email è valido
    const verified = await h.service.verifyMagicLink(tokenFromLink(h.sent[0]!.link), () => 'guest-mail');
    expect(verified.ok).toBe(true);
  });

  it('se l’invio SMTP fallisce risponde email_send_failed e logga senza segreti', async () => {
    const h = makeHarness({ emailSender: 'fake' });
    h.failed.fail = true;
    const result = await h.service.requestMagicLink('mario@example.com', '3.3.3.4');
    expect(result).toEqual({ ok: false, code: 'email_send_failed' });
    expect(h.log.errors).toHaveLength(1);
    expect(h.log.errors[0]!.msg).toContain('magic link');
  });

  it('senza SMTP e con AUTH_DEV_MODE=false risponde email_not_configured senza salvare link', async () => {
    const h = makeHarness({ env: {}, authDevMode: false, isProduction: true });
    expect(h.service.enabled).toBe(true);
    const result = await h.service.requestMagicLink('mario@example.com', '4.4.4.4');
    expect(result).toEqual({ ok: false, code: 'email_not_configured' });
    expect(h.repo.magicLinks.size).toBe(0);
    // nessun rate limit consumato quando l'invio non è configurato
    for (let i = 0; i < 3; i++) {
      expect(await h.service.requestMagicLink(`x${i}@example.com`, '4.4.4.4')).toEqual({
        ok: false,
        code: 'email_not_configured',
      });
    }
  });

  it('in produzione con SMTP configurato il devLink non compare nella risposta', async () => {
    const h = makeHarness({
      authDevMode: false,
      isProduction: true,
      emailSender: 'fake',
      env: {
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '587',
        SMTP_FROM: 'Monopoly 3D <no-reply@example.org>',
      },
    });
    const result = await h.service.requestMagicLink('mario@example.com', '4.4.4.5');
    expect(result).toEqual({ ok: true, emailSent: true });
    expect(h.sent).toHaveLength(1);
  });

  it('emailSender: null disabilita l’invio anche con SMTP presente in ambiente', async () => {
    const h = makeHarness({
      authDevMode: false,
      env: { SMTP_HOST: 'smtp.example.org', SMTP_PORT: '587', SMTP_FROM: 'a@b.c' },
      emailSender: null,
    });
    expect(await h.service.requestMagicLink('mario@example.com', '4.4.4.6')).toEqual({
      ok: false,
      code: 'email_not_configured',
    });
  });
});

describe('AccountService: Google OAuth', () => {
  function googleEnv(): Record<string, string | undefined> {
    return { GOOGLE_CLIENT_ID: 'client-123', GOOGLE_CLIENT_SECRET: 'secret-456' };
  }

  type FetchInput = string | URL | { url: string };

function resolveFetchUrl(input: FetchInput): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function makeGoogleFetch(profile: Record<string, unknown> = {
    sub: 'google-sub-1',
    email: 'Mario@Example.com',
    email_verified: true,
    name: 'Mario Rossi',
    picture: 'https://images.example/mario.png',
  }) {
    const calls: Array<{ url: string; init?: RequestInit }> = [];
    let profileResponse: Record<string, unknown> = profile;
    let tokenStatus = 200;
    let tokenBody: unknown = { access_token: 'access-token-1', token_type: 'Bearer', expires_in: 3600 };
    let userinfoStatus = 200;
    let throwOn: 'token' | 'userinfo' | null = null;
    const fetchImpl = (async (input: FetchInput, init?: RequestInit) => {
      const url = resolveFetchUrl(input);
      calls.push({ url, init });
      if (url === GOOGLE_TOKEN_ENDPOINT) {
        if (throwOn === 'token') throw new Error('rete giù');
        return jsonResponse(tokenBody, tokenStatus);
      }
      if (url === GOOGLE_USERINFO_ENDPOINT) {
        if (throwOn === 'userinfo') throw new Error('rete giù');
        return jsonResponse(profileResponse, userinfoStatus);
      }
      return jsonResponse({ error: 'not_found' }, 404);
    }) as typeof fetch;
    return {
      fetchImpl,
      calls,
      setProfile(next: Record<string, unknown>) {
        profileResponse = next;
      },
      setTokenResponse(status: number, body: unknown) {
        tokenStatus = status;
        tokenBody = body;
      },
      setUserinfoStatus(status: number) {
        userinfoStatus = status;
      },
      failOn(where: 'token' | 'userinfo' | null) {
        throwOn = where;
      },
    };
  }

  it('senza credenziali Google: startGoogle e completeGoogleLogin rispondono google_not_configured', async () => {
    const h = makeHarness({ env: {} });
    expect(h.service.googleConfigured).toBe(false);
    expect(h.service.startGoogle()).toEqual({ ok: false, code: 'google_not_configured' });
    expect(await h.service.completeGoogleLogin({ code: 'abc', resolveGuestUid: () => 'g' })).toEqual({
      ok: false,
      code: 'google_not_configured',
    });
  });

  it('startGoogle genera state firmato e URL con redirect_uri pubblico', () => {
    const h = makeHarness({ env: googleEnv() });
    expect(h.service.googleConfigured).toBe(true);
    const start = h.service.startGoogle();
    expect(start.ok).toBe(true);
    if (!start.ok) return;
    expect(verifyOAuthState(SECRET, start.state, start.state, T0)).toBe(true);
    const url = new URL(start.url);
    expect(`${url.origin}${url.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(url.searchParams.get('client_id')).toBe('client-123');
    expect(url.searchParams.get('redirect_uri')).toBe(`${PUBLIC_URL}/api/auth/google/callback`);
    expect(url.searchParams.get('state')).toBe(start.state);
    expect(url.searchParams.get('response_type')).toBe('code');
    expect(url.searchParams.get('scope')).toContain('email');
    // non contiene il client secret
    expect(start.url).not.toContain('secret-456');
  });

  it('completeGoogleLogin scambia il code, legge il profilo, crea account e collega l’ospite', async () => {
    const google = makeGoogleFetch();
    const h = makeHarness({ env: googleEnv(), fetchImpl: google.fetchImpl });

    const result = await h.service.completeGoogleLogin({ code: 'code-1', resolveGuestUid: () => 'guest-g1' });
    expect(result.ok).toBe(true);
    if (!result.ok) throw new Error('login Google fallito');

    expect(result.account).toMatchObject({
      email: 'mario@example.com',
      displayName: 'Mario Rossi',
      avatarUrl: 'https://images.example/mario.png',
      provider: 'google',
    });
    expect(result.expiresAt.getTime()).toBe(T0 + AUTH_SESSION_TTL_MS);
    expect(h.repo.guests.get('guest-g1')).toBe(result.account.id);
    expect(h.repo.accounts.get(result.account.id)?.google_sub).toBe('google-sub-1');
    expect(await h.service.resolveAccountFromToken(result.sessionToken)).toEqual(result.account);

    // chiamata token: POST form-urlencoded con code, credenziali e redirect_uri
    const tokenCall = google.calls.find((c) => c.url === GOOGLE_TOKEN_ENDPOINT)!;
    expect(tokenCall.init?.method).toBe('POST');
    const body = new URLSearchParams(String(tokenCall.init?.body));
    expect(body.get('code')).toBe('code-1');
    expect(body.get('client_id')).toBe('client-123');
    expect(body.get('client_secret')).toBe('secret-456');
    expect(body.get('redirect_uri')).toBe(`${PUBLIC_URL}/api/auth/google/callback`);
    expect(body.get('grant_type')).toBe('authorization_code');

    // chiamata userinfo: Bearer token
    const userinfoCall = google.calls.find((c) => c.url === GOOGLE_USERINFO_ENDPOINT)!;
    const headers = userinfoCall.init?.headers as Record<string, string>;
    expect(headers.authorization).toBe('Bearer access-token-1');
  });

  it('login Google ripetuto: stesso account, profilo aggiornato, nuovo ospite collegato', async () => {
    const google = makeGoogleFetch();
    const h = makeHarness({ env: googleEnv(), fetchImpl: google.fetchImpl });
    const first = await h.service.completeGoogleLogin({ code: 'c1', resolveGuestUid: () => 'guest-1' });
    if (!first.ok) throw new Error('primo login fallito');

    google.setProfile({
      sub: 'google-sub-1',
      email: 'mario@example.com',
      email_verified: true,
      name: 'Mario P.',
      picture: 'https://images.example/nuova.png',
    });
    const second = await h.service.completeGoogleLogin({ code: 'c2', resolveGuestUid: () => 'guest-2' });
    if (!second.ok) throw new Error('secondo login fallito');

    expect(second.account.id).toBe(first.account.id);
    expect(second.account.displayName).toBe('Mario P.');
    expect(second.account.avatarUrl).toBe('https://images.example/nuova.png');
    expect(h.repo.accounts.size).toBe(1);
    expect(h.repo.guests.get('guest-1')).toBe(first.account.id);
    expect(h.repo.guests.get('guest-2')).toBe(first.account.id);
    expect(second.sessionToken).not.toBe(first.sessionToken);
  });

  it('collega account creato via email e mantiene provider google', async () => {
    const google = makeGoogleFetch();
    const h = makeHarness({ env: googleEnv(), fetchImpl: google.fetchImpl });
    const mail = await h.service.requestMagicLink('mario@example.com', '5.5.5.5');
    if (!mail.ok || !mail.devLink) throw new Error('devLink atteso');
    const viaEmail = await h.service.verifyMagicLink(tokenFromLink(mail.devLink), () => 'guest-1');
    if (!viaEmail.ok) throw new Error('login email fallito');
    expect(viaEmail.account.provider).toBe('email');

    const viaGoogle = await h.service.completeGoogleLogin({ code: 'c', resolveGuestUid: () => 'guest-2' });
    if (!viaGoogle.ok) throw new Error('login Google fallito');
    expect(viaGoogle.account.id).toBe(viaEmail.account.id);
    expect(viaGoogle.account.provider).toBe('google');
    expect(h.repo.accounts.size).toBe(1);
    expect(h.repo.accounts.get(viaEmail.account.id)?.google_sub).toBe('google-sub-1');

    // un successivo magic link sulla stessa email riusa lo stesso account
    const mail2 = await h.service.requestMagicLink('mario@example.com', '5.5.5.6');
    if (!mail2.ok || !mail2.devLink) throw new Error('devLink atteso');
    const again = await h.service.verifyMagicLink(tokenFromLink(mail2.devLink), () => 'guest-3');
    if (!again.ok) throw new Error('login email 2 fallito');
    expect(again.account.id).toBe(viaEmail.account.id);
    expect(again.account.provider).toBe('google');
  });

  it('errori OAuth: token fallito, profilo non valido o rete giù → oauth_failed senza creare account', async () => {
    const google = makeGoogleFetch();
    const h = makeHarness({ env: googleEnv(), fetchImpl: google.fetchImpl });
    let guestCalls = 0;
    const resolveGuest = (): string => {
      guestCalls += 1;
      return 'guest-x';
    };

    expect(await h.service.completeGoogleLogin({ code: '', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setTokenResponse(400, { error: 'invalid_grant' });
    expect(await h.service.completeGoogleLogin({ code: 'bad', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setTokenResponse(200, { token_type: 'Bearer' });
    expect(await h.service.completeGoogleLogin({ code: 'no-token', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setTokenResponse(200, { access_token: 'at' });
    google.setProfile({ sub: 's', email: 'non-valida' });
    expect(await h.service.completeGoogleLogin({ code: 'bad-profile', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setProfile({ sub: 's', email: 'a@example.com', email_verified: false });
    expect(await h.service.completeGoogleLogin({ code: 'unverified', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setProfile({ sub: 's', email: 'a@example.com', email_verified: true });
    google.setUserinfoStatus(500);
    expect(await h.service.completeGoogleLogin({ code: 'userinfo-500', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    google.setUserinfoStatus(200);
    google.failOn('token');
    expect(await h.service.completeGoogleLogin({ code: 'net-token', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });
    google.failOn('userinfo');
    expect(await h.service.completeGoogleLogin({ code: 'net-userinfo', resolveGuestUid: resolveGuest })).toEqual({
      ok: false,
      code: 'oauth_failed',
    });

    expect(guestCalls).toBe(0);
    expect(h.repo.accounts.size).toBe(0);
    expect(h.repo.sessions.size).toBe(0);
    expect(h.log.warns.length).toBeGreaterThan(0);
  });
});

describe('AccountService: errori DB, stats e recordMatch', () => {
  it('propaga AccountsUnavailableError quando il DB non è raggiungibile', async () => {
    const h = makeHarness();
    h.repo.failWith = new Error('connessione rifiutata');
    await expect(h.service.requestMagicLink('mario@example.com', '6.6.6.6')).rejects.toBeInstanceOf(
      AccountsUnavailableError,
    );
    await expect(h.service.verifyMagicLink(generateToken(), () => 'g')).rejects.toBeInstanceOf(
      AccountsUnavailableError,
    );
    await expect(h.service.resolveAccountFromToken('token')).rejects.toBeInstanceOf(AccountsUnavailableError);
    await expect(h.service.getStats('acc')).rejects.toBeInstanceOf(AccountsUnavailableError);
    await expect(h.service.logout('token')).rejects.toBeInstanceOf(AccountsUnavailableError);
    await expect(h.service.warmup()).resolves.toBeUndefined();

    h.repo.failWith = null;
    await expect(h.service.getStats('acc')).resolves.toEqual({ matches: 0, wins: 0, winRate: 0, recentMatches: [] });
  });

  it('recordMatch salva una sola volta e getStats conta partite e vittorie dell’account', async () => {
    const h = makeHarness();
    const req = await h.service.requestMagicLink('mario@example.com', '7.7.7.7');
    if (!req.ok || !req.devLink) throw new Error('devLink atteso');
    const verified = await h.service.verifyMagicLink(tokenFromLink(req.devLink), () => 'guest-1');
    if (!verified.ok) throw new Error('verifica fallita');

    const summary = {
      id: 'partita-1',
      themeId: 'classic' as const,
      finishedAt: T0 + 1000,
      players: [
        { playerId: 'guest-1', name: 'Mario', tokenId: 'car' as const, cash: 500, netWorth: 2500, winner: true },
        { playerId: 'guest-ospite', name: 'Ospite', tokenId: 'dog' as const, cash: 0, netWorth: 300, winner: false },
      ],
    };
    expect(await h.service.recordMatch(summary)).toBe(true);
    expect(await h.service.recordMatch(summary)).toBe(false);
    expect(await h.service.recordMatch({ ...summary, id: '' })).toBe(false);

    const stats = await h.service.getStats(verified.account.id);
    expect(stats.matches).toBe(1);
    expect(stats.wins).toBe(1);
    expect(stats.winRate).toBe(1);
    expect(stats.recentMatches).toEqual([summary]);
  });
});
