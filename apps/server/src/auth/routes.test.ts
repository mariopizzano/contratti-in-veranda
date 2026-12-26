import type { AddressInfo } from 'node:net';
import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MatchSummary, SessionInfo } from '@monopoly/protocol';
import { buildServer, type BuiltServer } from '../app.js';
import { tryRegisterAccounts } from '../accounts.js';
import { setAccountInfoResolver, setMatchRecorder } from '../hooks.js';
import { makeTempDir, removeDir } from '../../tests/helpers.js';
import { InMemoryAccountsRepository } from './testDoubles.js';
import { registerAccountRoutes } from './index.js';
import { recordMatch } from './service.js';
import type { EmailMessage, EmailSender } from './email.js';
import { GOOGLE_TOKEN_ENDPOINT, GOOGLE_USERINFO_ENDPOINT, OAUTH_STATE_COOKIE } from './security.js';

const PUBLIC_URL = 'https://monopoly.test';

const summaryFor = (id: string, players: MatchSummary['players']): MatchSummary => ({
  id,
  themeId: 'classic',
  finishedAt: 1_700_000_000_000,
  players,
});

class Browser {
  readonly cookies = new Map<string, string>();
  lastSetCookies: string[] = [];

  constructor(readonly baseUrl: string) {}

  cookieHeader(): string {
    return [...this.cookies.entries()].map(([name, value]) => `${name}=${value}`).join('; ');
  }

  async request(
    method: string,
    pathOrUrl: string,
    options: { body?: unknown; headers?: Record<string, string> } = {},
  ): Promise<{
    status: number;
    json: unknown;
    text: string;
    headers: Headers;
    location: string | null;
    setCookies: string[];
  }> {
    const url = pathOrUrl.startsWith('http') ? pathOrUrl : `${this.baseUrl}${pathOrUrl}`;
    const headers: Record<string, string> = { ...(options.headers ?? {}) };
    if (options.body !== undefined) headers['content-type'] = 'application/json';
    const cookie = this.cookieHeader();
    if (cookie) headers.cookie = cookie;
    const res = await fetch(url, {
      method,
      headers,
      body: options.body !== undefined ? JSON.stringify(options.body) : undefined,
      redirect: 'manual',
    });
    const setCookies = res.headers.getSetCookie();
    this.lastSetCookies = setCookies;
    for (const raw of setCookies) {
      const pair = raw.split(';')[0] ?? '';
      const eq = pair.indexOf('=');
      if (eq <= 0) continue;
      const name = pair.slice(0, eq).trim();
      const value = pair.slice(eq + 1).trim();
      if (value === '' || /max-age=0\b/i.test(raw)) this.cookies.delete(name);
      else this.cookies.set(name, value);
    }
    const text = await res.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return {
      status: res.status,
      json,
      text,
      headers: res.headers,
      location: res.headers.get('location'),
      setCookies,
    };
  }

  get(path: string, headers: Record<string, string> = {}) {
    return this.request('GET', path, { headers });
  }

  post(path: string, body?: unknown, headers: Record<string, string> = {}) {
    return this.request('POST', path, { body, headers });
  }

  async me(): Promise<SessionInfo> {
    const res = await this.get('/api/me');
    expect(res.status).toBe(200);
    return res.json as SessionInfo;
  }
}

function headerFor(setCookies: string[], name: string): string | undefined {
  return setCookies.find((raw) => raw.startsWith(`${name}=`));
}

function pathAndQuery(url: string): string {
  const parsed = new URL(url);
  return `${parsed.pathname}${parsed.search}`;
}

const openServers: Array<() => Promise<void>> = [];

afterEach(async () => {
  while (openServers.length > 0) {
    const close = openServers.pop()!;
    await close();
  }
  setMatchRecorder(null);
  setAccountInfoResolver(null);
});

interface AccountTestServer {
  server: BuiltServer;
  repo: InMemoryAccountsRepository;
  baseUrl: string;
  sent: EmailMessage[];
  close(): Promise<void>;
}

async function startAccountServer(options: {
  repo?: InMemoryAccountsRepository;
  environment?: Record<string, string | undefined>;
  authDevMode?: boolean;
  isProduction?: boolean;
  emailSender?: EmailSender | null;
  fetchImpl?: typeof fetch;
  now?: () => number;
} = {}): Promise<AccountTestServer> {
  const dataDir = makeTempDir();
  const server = await buildServer({
    logger: false,
    webDist: null,
    dataDir,
    sessionSecret: 'test-session-secret',
    nodeEnv: options.isProduction ? 'production' : 'test',
    isProduction: options.isProduction ?? false,
    authDevMode: options.authDevMode ?? true,
    publicUrl: PUBLIC_URL,
    trustProxy: false,
    databaseUrl: 'postgres://fake/monopoly',
  });
  const repo = options.repo ?? new InMemoryAccountsRepository();
  const sent: EmailMessage[] = [];
  const emailSender = options.emailSender;
  const wrappedSender: EmailSender | null | undefined =
    emailSender === undefined
      ? undefined
      : emailSender === null
        ? null
        : async (message) => {
            await emailSender(message);
            sent.push(message);
          };
  registerAccountRoutes(server.app, {
    config: server.config,
    rooms: server.rooms,
    sessions: server.sessions,
    io: server.io,
    log: server.app.log,
    environment: options.environment ?? {},
    hooks: { setMatchRecorder, setAccountInfoResolver },
    store: repo,
    fetchImpl: options.fetchImpl,
    emailSender: wrappedSender,
    now: options.now,
  });
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const port = (server.app.server.address() as AddressInfo).port;
  let closed = false;
  const close = async (): Promise<void> => {
    if (closed) return;
    closed = true;
    await server.close();
    removeDir(dataDir);
  };
  openServers.push(close);
  return { server, repo, baseUrl: `http://127.0.0.1:${port}`, sent, close };
}

type FetchInput = string | URL | { url: string };

function resolveFetchUrl(input: FetchInput): string {
  return typeof input === 'string' ? input : input instanceof URL ? input.toString() : input.url;
}

function makeGoogleFetch(profile: Record<string, unknown> = {
  sub: 'google-sub-http-1',
  email: 'Mario@Example.com',
  email_verified: true,
  name: 'Mario Rossi',
  picture: 'https://images.example/mario.png',
}): { fetchImpl: typeof fetch; calls: Array<{ url: string; init?: RequestInit }>; tokenStatus: { value: number } } {
  const calls: Array<{ url: string; init?: RequestInit }> = [];
  const tokenStatus = { value: 200 };
  const fetchImpl = (async (input: FetchInput, init?: RequestInit) => {
    const url = resolveFetchUrl(input);
    calls.push({ url, init });
    if (url === GOOGLE_TOKEN_ENDPOINT) {
      if (tokenStatus.value !== 200) {
        return new Response(JSON.stringify({ error: 'invalid_grant' }), { status: tokenStatus.value });
      }
      return new Response(JSON.stringify({ access_token: 'http-access-token' }), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    if (url === GOOGLE_USERINFO_ENDPOINT) {
      return new Response(JSON.stringify(profile), {
        status: 200,
        headers: { 'content-type': 'application/json' },
      });
    }
    return new Response('{}', { status: 404 });
  }) as typeof fetch;
  return { fetchImpl, calls, tokenStatus };
}

/* ========================================================================== */
/*               A. Nessun DATABASE_URL: tutto 503 tranne il gioco            */
/* ========================================================================== */

describe('route account senza DATABASE_URL', () => {
  it('tryRegisterAccounts collega il modulo; tutte le route account rispondono 503 accounts_disabled e /api/me funziona', async () => {
    const dataDir = makeTempDir();
    const server = await buildServer({
      logger: false,
      webDist: null,
      dataDir,
      sessionSecret: 'test-session-secret',
      nodeEnv: 'test',
      isProduction: false,
      authDevMode: true,
      publicUrl: PUBLIC_URL,
      trustProxy: false,
      databaseUrl: undefined,
    });
    try {
      expect(server.config.databaseUrl).toBeUndefined();
      // come in index.ts: registrazione prima di app.listen()
      await expect(tryRegisterAccounts(server)).resolves.toBe(true);
      await server.app.listen({ port: 0, host: '127.0.0.1' });
      const port = (server.app.server.address() as AddressInfo).port;
      const baseUrl = `http://127.0.0.1:${port}`;

      const browser = new Browser(baseUrl);
      const me = await browser.me();
      expect(me.account).toBeNull();
      expect(me.playerId).toMatch(/^[0-9a-f-]{36}$/);
      expect(browser.cookies.has('mono_sid')).toBe(true);
      const guestUid = me.playerId;

      const cases: Array<{ method: string; path: string; body?: unknown; headers?: Record<string, string> }> = [
        { method: 'POST', path: '/api/auth/magic-link', body: { email: 'mario@example.com' } },
        { method: 'POST', path: '/api/auth/magic-link', body: { email: 'non-valida' } },
        { method: 'GET', path: '/api/auth/magic-link/verify?token=abcdefabcdefabcdef' },
        { method: 'GET', path: '/api/auth/magic-link/verify?token=abcdefabcdefabcdef', headers: { accept: 'application/json' } },
        { method: 'GET', path: '/api/auth/google' },
        { method: 'GET', path: '/api/auth/google/callback?code=x&state=y' },
        { method: 'POST', path: '/api/auth/logout' },
        { method: 'GET', path: '/api/account/stats' },
      ];
      for (const c of cases) {
        const res = await browser.request(c.method, c.path, {
          ...(c.body !== undefined ? { body: c.body } : {}),
          ...(c.headers ? { headers: c.headers } : {}),
        });
        expect(res.status, `${c.method} ${c.path}`).toBe(503);
        expect(res.json, `${c.method} ${c.path}`).toMatchObject({ ok: false, code: 'accounts_disabled' });
        expect(typeof (res.json as { message?: unknown }).message).toBe('string');
        expect((res.json as { message: string }).message.length).toBeGreaterThan(10);
      }

      // il gioco ospite continua a funzionare
      const health = await browser.get('/api/health');
      expect(health.status).toBe(200);
      expect((health.json as { ok: boolean }).ok).toBe(true);
      const patch = await browser.request('PATCH', '/api/me', { body: { name: 'Mario' } });
      expect(patch.status).toBe(200);
      expect((patch.json as SessionInfo).name).toBe('Mario');
      expect((patch.json as SessionInfo).playerId).toBe(guestUid);
      const meAgain = await browser.me();
      expect(meAgain.account).toBeNull();
      expect(meAgain.playerId).toBe(guestUid);

      // hook recordMatch non lancia e non salva nulla
      await expect(
        recordMatch(
          summaryFor('senza-db', [
            { playerId: guestUid, name: 'Mario', tokenId: 'car', cash: 100, netWorth: 500, winner: true },
          ]),
        ),
      ).resolves.toBeUndefined();
    } finally {
      await server.close();
      removeDir(dataDir);
    }
  });
});

/* ========================================================================== */
/*                     B. DB attivo (repo in memoria) + Google                */
/* ========================================================================== */

describe('route account con repository in memoria', () => {
  it('Google non configurato: /api/auth/google e callback rispondono 503 google_not_configured', async () => {
    const srv = await startAccountServer({ environment: {} });
    const browser = new Browser(srv.baseUrl);
    const start = await browser.get('/api/auth/google');
    expect(start.status).toBe(503);
    expect(start.json).toMatchObject({ ok: false, code: 'google_not_configured' });
    const cb = await browser.get('/api/auth/google/callback?code=abc&state=xyz');
    expect(cb.status).toBe(503);
    expect(cb.json).toMatchObject({ ok: false, code: 'google_not_configured' });
    // nessun cookie impostato
    expect(browser.cookies.size).toBe(0);
  });

  it('flusso magic link completo: devLink, verify, cookie, /api/me, stats, storico ospite, logout', async () => {
    const srv = await startAccountServer({ environment: {} });
    const browser = new Browser(srv.baseUrl);

    // sessione ospite preesistente
    const meBefore = await browser.me();
    expect(meBefore.account).toBeNull();
    const guestUid = meBefore.playerId;
    const sidBefore = browser.cookies.get('mono_sid');
    expect(sidBefore).toBeTypeOf('string');

    // partita giocata da ospite PRIMA del collegamento: deve entrare nello storico
    const guestWin = summaryFor('guest-match-1', [
      { playerId: guestUid, name: meBefore.name, tokenId: 'car', cash: 1500, netWorth: 4200, winner: true },
      { playerId: 'altro-uid', name: 'Avversario', tokenId: 'dog', cash: 0, netWorth: 800, winner: false },
    ]);
    await recordMatch(guestWin);

    // richiesta magic link: validazione + devLink
    const bad = await browser.post('/api/auth/magic-link', { email: 'non-valida' });
    expect(bad.status).toBe(400);
    expect(bad.json).toMatchObject({ ok: false, code: 'invalid_email' });
    const emptyBody = await browser.post('/api/auth/magic-link', {});
    expect(emptyBody.status).toBe(400);
    expect(emptyBody.json).toMatchObject({ ok: false, code: 'invalid_email' });

    const sent = await browser.post('/api/auth/magic-link', { email: '  Mario@Example.COM ' });
    expect(sent.status).toBe(200);
    const sentBody = sent.json as { ok: boolean; devLink?: string };
    expect(sentBody.ok).toBe(true);
    expect(sentBody.devLink).toBeTypeOf('string');
    expect(sentBody.devLink!.startsWith(`${PUBLIC_URL}/api/auth/magic-link/verify?token=`)).toBe(true);
    expect(sent.setCookies).toHaveLength(0);
    const token = new URL(sentBody.devLink!).searchParams.get('token')!;

    // verifica: redirect a /account?linked=1, cookie mono_account con attributi corretti
    const verify = await browser.get(pathAndQuery(sentBody.devLink!));
    expect(verify.status).toBe(302);
    expect(verify.location).toBe(`${PUBLIC_URL}/account?linked=1`);
    const accountCookie = headerFor(verify.setCookies, 'mono_account');
    expect(accountCookie).toBeDefined();
    const lower = accountCookie!.toLowerCase();
    expect(lower).toContain('httponly');
    expect(lower).toContain('samesite=lax');
    expect(lower).toContain('path=/');
    expect(lower).toContain('max-age=2592000');
    expect(lower).not.toContain('secure');
    // la sessione ospite resta la stessa (uid conservato, nessun nuovo mono_sid)
    expect(headerFor(verify.setCookies, 'mono_sid')).toBeUndefined();
    expect(browser.cookies.get('mono_sid')).toBe(sidBefore);

    // /api/me espone l'account collegato e lo stesso playerId
    const meAfter = await browser.me();
    expect(meAfter.playerId).toBe(guestUid);
    expect(meAfter.name).toBe(meBefore.name);
    expect(meAfter.account).toMatchObject({
      email: 'mario@example.com',
      displayName: null,
      avatarUrl: null,
      provider: 'email',
    });
    expect(meAfter.account!.id).toBeTypeOf('string');

    // statistiche: include la partita giocata da ospite prima del collegamento
    const stats = await browser.get('/api/account/stats');
    expect(stats.status).toBe(200);
    expect(stats.json).toEqual({
      matches: 1,
      wins: 1,
      winRate: 1,
      recentMatches: [guestWin],
    });

    // una nuova partita salvata due volte conta una sola volta
    const second = summaryFor('guest-match-2', [
      { playerId: guestUid, name: 'Mario', tokenId: 'car', cash: 100, netWorth: 900, winner: false },
      { playerId: 'altro-uid', name: 'Avversario', tokenId: 'ship', cash: 900, netWorth: 3100, winner: true },
    ]);
    await recordMatch(second);
    await recordMatch(second);
    await recordMatch(guestWin);
    const stats2 = await browser.get('/api/account/stats');
    expect(stats2.status).toBe(200);
    const statsBody = stats2.json as { matches: number; wins: number; winRate: number; recentMatches: MatchSummary[] };
    expect(statsBody.matches).toBe(2);
    expect(statsBody.wins).toBe(1);
    expect(statsBody.winRate).toBe(0.5);
    expect(statsBody.recentMatches.map((m) => m.id).sort()).toEqual(['guest-match-1', 'guest-match-2']);

    // il magic link è monouso: senza Accept JSON → redirect errore
    const reuseBrowser = new Browser(srv.baseUrl);
    const reuse = await reuseBrowser.get(pathAndQuery(sentBody.devLink!));
    expect(reuse.status).toBe(302);
    expect(reuse.location).toBe(`${PUBLIC_URL}/account?error=invalid_token`);
    expect(reuseBrowser.cookies.has('mono_account')).toBe(false);
    // con Accept JSON → 400 JSON
    const reuseJson = await reuseBrowser.get(pathAndQuery(sentBody.devLink!), { accept: 'application/json' });
    expect(reuseJson.status).toBe(400);
    expect(reuseJson.json).toMatchObject({ ok: false, code: 'invalid_token' });
    // token mancante
    const missing = await reuseBrowser.get('/api/auth/magic-link/verify', { accept: 'application/json' });
    expect(missing.status).toBe(400);
    expect(missing.json).toMatchObject({ ok: false, code: 'invalid_token' });

    // logout: elimina la sessione account ma conserva la sessione ospite
    const logout = await browser.post('/api/auth/logout');
    expect(logout.status).toBe(200);
    expect(logout.json).toEqual({ ok: true });
    expect(headerFor(logout.setCookies, 'mono_account')).toBeDefined();
    expect(browser.cookies.has('mono_account')).toBe(false);
    expect(browser.cookies.get('mono_sid')).toBe(sidBefore);
    expect(srv.repo.sessions.size).toBe(0);

    const meOut = await browser.me();
    expect(meOut.account).toBeNull();
    expect(meOut.playerId).toBe(guestUid);
    const statsOut = await browser.get('/api/account/stats');
    expect(statsOut.status).toBe(401);
    expect(statsOut.json).toMatchObject({ ok: false, code: 'not_authenticated' });

    // il vecchio cookie account (se riproposto) non è più valido
    const replay = new Browser(srv.baseUrl);
    replay.cookies.set('mono_account', accountCookie!.split(';')[0]!.slice('mono_account='.length));
    expect((await replay.get('/api/account/stats')).status).toBe(401);
    expect((await replay.me()).account).toBeNull();
  });

  it('logout senza account loggato risponde comunque {ok:true}', async () => {
    const srv = await startAccountServer({ environment: {} });
    const browser = new Browser(srv.baseUrl);
    const res = await browser.post('/api/auth/logout');
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true });
    expect(headerFor(res.setCookies, 'mono_account')).toBeDefined();

    // anche con un cookie account sconosciuto/non valido
    browser.cookies.set('mono_account', 'token-inventato');
    const res2 = await browser.post('/api/auth/logout');
    expect(res2.status).toBe(200);
    expect(res2.json).toEqual({ ok: true });
    expect(browser.cookies.has('mono_account')).toBe(false);
  });

  it('rate limit HTTP: 3 richieste magic-link per IP, la quarta è 429 con Retry-After', async () => {
    const srv = await startAccountServer({ environment: {} });
    const browser = new Browser(srv.baseUrl);
    for (const email of ['a@example.com', 'b@example.com', 'c@example.com']) {
      const res = await browser.post('/api/auth/magic-link', { email });
      expect(res.status).toBe(200);
    }
    const blocked = await browser.post('/api/auth/magic-link', { email: 'd@example.com' });
    expect(blocked.status).toBe(429);
    expect(blocked.json).toMatchObject({ ok: false, code: 'rate_limited' });
    expect(blocked.headers.get('retry-after')).toBe('900');
    expect(srv.repo.magicLinks.size).toBe(3);
  });

  it('SMTP configurato: invia il link via email senza esporre devLink; il link ricevuto funziona', async () => {
    const fakeSender = vi.fn<EmailSender>(async () => undefined);
    const srv = await startAccountServer({
      environment: {
        SMTP_HOST: 'smtp.example.org',
        SMTP_PORT: '587',
        SMTP_USER: 'utente',
        SMTP_PASS: 'password',
        SMTP_FROM: 'Monopoly 3D <no-reply@example.org>',
      },
      authDevMode: true,
      emailSender: fakeSender,
    });
    const browser = new Browser(srv.baseUrl);
    const res = await browser.post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(res.status).toBe(200);
    expect(res.json).toEqual({ ok: true });
    expect(fakeSender).toHaveBeenCalledTimes(1);
    const message = fakeSender.mock.calls[0]![0];
    expect(message.to).toBe('mario@example.com');
    expect(message.expiresMinutes).toBe(15);
    expect(message.link.startsWith(`${PUBLIC_URL}/api/auth/magic-link/verify?token=`)).toBe(true);

    const verify = await browser.get(pathAndQuery(message.link));
    expect(verify.status).toBe(302);
    expect(verify.location).toBe(`${PUBLIC_URL}/account?linked=1`);
    expect((await browser.me()).account?.email).toBe('mario@example.com');
  });

  it('invio email fallito → 502 email_send_failed', async () => {
    const failing: EmailSender = async () => {
      throw new Error('SMTP rifiuta');
    };
    const srv = await startAccountServer({ environment: {}, emailSender: failing });
    const res = await new Browser(srv.baseUrl).post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(res.status).toBe(502);
    expect(res.json).toMatchObject({ ok: false, code: 'email_send_failed' });
  });

  it('produzione senza SMTP: 503 email_not_configured; con SMTP: cookie Secure e niente devLink', async () => {
    const noSmtp = await startAccountServer({
      environment: {},
      authDevMode: false,
      isProduction: true,
      emailSender: undefined,
    });
    const resNo = await new Browser(noSmtp.baseUrl).post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(resNo.status).toBe(503);
    expect(resNo.json).toMatchObject({ ok: false, code: 'email_not_configured' });

    const fakeSender = vi.fn<EmailSender>(async () => undefined);
    const prod = await startAccountServer({
      environment: { SMTP_HOST: 'smtp.example.org', SMTP_PORT: '587', SMTP_FROM: 'Monopoly 3D <no-reply@example.org>' },
      authDevMode: false,
      isProduction: true,
      emailSender: fakeSender,
    });
    const browser = new Browser(prod.baseUrl);
    const sent = await browser.post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(sent.status).toBe(200);
    expect(sent.json).toEqual({ ok: true });
    expect(fakeSender).toHaveBeenCalledTimes(1);
    const link = fakeSender.mock.calls[0]![0].link;

    const verify = await browser.get(pathAndQuery(link));
    expect(verify.status).toBe(302);
    const accountCookie = headerFor(verify.setCookies, 'mono_account')!.toLowerCase();
    expect(accountCookie).toContain('httponly');
    expect(accountCookie).toContain('samesite=lax');
    expect(accountCookie).toContain('path=/');
    expect(accountCookie).toContain('max-age=2592000');
    expect(accountCookie).toContain('secure');
    // anche il cookie ospite creato in produzione è Secure
    const sidCookie = headerFor(verify.setCookies, 'mono_sid')!.toLowerCase();
    expect(sidCookie).toContain('secure');
    expect(sidCookie).toContain('httponly');
  });

  it('se il DB non è raggiungibile: 503 accounts_unavailable, warning, /api/me resta in modalità ospite', async () => {
    const fakeSender: EmailSender = async () => undefined;
    const srv = await startAccountServer({
      environment: {
        GOOGLE_CLIENT_ID: 'cid',
        GOOGLE_CLIENT_SECRET: 'csec',
      },
      emailSender: fakeSender,
      fetchImpl: makeGoogleFetch({ sub: 'sub-down', email: 'down@example.com' }).fetchImpl,
    });
    const browser = new Browser(srv.baseUrl);
    const first = await browser.post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(first.status).toBe(200);
    const firstLink = srv.sent[0]!.link;
    const verify = await browser.get(pathAndQuery(firstLink));
    expect(verify.status).toBe(302);
    expect((await browser.me()).account?.email).toBe('mario@example.com');

    srv.repo.failWith = new Error('PostgreSQL giù');
    try {
      const stats = await browser.get('/api/account/stats');
      expect(stats.status).toBe(503);
      expect(stats.json).toMatchObject({ ok: false, code: 'accounts_unavailable' });

      // /api/me non fallisce: l'account non è risolvibile ma la sessione ospite resta valida
      const me = await browser.me();
      expect(me.account).toBeNull();
      expect(me.playerId).toBeTypeOf('string');

      const magic = await browser.post('/api/auth/magic-link', { email: 'altra@example.com' });
      expect(magic.status).toBe(503);
      expect(magic.json).toMatchObject({ ok: false, code: 'accounts_unavailable' });

      // l'avvio OAuth non tocca il DB (redirect a Google), la callback sì → 503
      const google = await browser.get('/api/auth/google');
      expect(google.status).toBe(302);
      const oauthState = new URL(google.location!).searchParams.get('state')!;
      const googleCb = await browser.get(
        `/api/auth/google/callback?code=qualcosa&state=${encodeURIComponent(oauthState)}`,
      );
      expect(googleCb.status).toBe(503);
      expect(googleCb.json).toMatchObject({ ok: false, code: 'accounts_unavailable' });

      const health = await browser.get('/api/health');
      expect(health.status).toBe(200);

      // logout: cancellato il cookie, risponde 503 perché il DB non conferma l'eliminazione
      const logout = await browser.post('/api/auth/logout');
      expect(logout.status).toBe(503);
      expect(logout.json).toMatchObject({ ok: false, code: 'accounts_unavailable' });
      expect(browser.cookies.has('mono_account')).toBe(false);
    } finally {
      srv.repo.failWith = null;
    }

    // il DB torna disponibile: le route funzionano di nuovo
    const relogin = await browser.post('/api/auth/magic-link', { email: 'mario@example.com' });
    expect(relogin.status).toBe(200);
    expect(srv.sent).toHaveLength(2);
    const again = await browser.get(pathAndQuery(srv.sent[1]!.link));
    expect(again.status).toBe(302);
    const statsAgain = await browser.get('/api/account/stats');
    expect(statsAgain.status).toBe(200);
    expect(statsAgain.json).toMatchObject({ matches: 0, wins: 0, winRate: 0, recentMatches: [] });
  });
});

/* ========================================================================== */
/*                            C. Google OAuth via HTTP                        */
/* ========================================================================== */

describe('route Google OAuth', () => {
  const googleEnv = { GOOGLE_CLIENT_ID: 'cid-http', GOOGLE_CLIENT_SECRET: 'csec-http' };

  it('GET /api/auth/google reindirizza a Google con state firmato in cookie; la callback collega l’account', async () => {
    const google = makeGoogleFetch();
    const srv = await startAccountServer({ environment: googleEnv, fetchImpl: google.fetchImpl });
    const browser = new Browser(srv.baseUrl);

    const meBefore = await browser.me();
    const sidBefore = browser.cookies.get('mono_sid');

    const start = await browser.get('/api/auth/google');
    expect(start.status).toBe(302);
    const location = new URL(start.location!);
    expect(`${location.origin}${location.pathname}`).toBe('https://accounts.google.com/o/oauth2/v2/auth');
    expect(location.searchParams.get('client_id')).toBe('cid-http');
    expect(location.searchParams.get('redirect_uri')).toBe(`${PUBLIC_URL}/api/auth/google/callback`);
    expect(location.searchParams.get('response_type')).toBe('code');
    expect(location.searchParams.get('scope')).toBe('openid email profile');
    expect(start.location).not.toContain('csec-http');
    const state = location.searchParams.get('state')!;
    expect(state).toContain('.');

    const stateCookie = headerFor(start.setCookies, OAUTH_STATE_COOKIE);
    expect(stateCookie).toBeDefined();
    const stateLower = stateCookie!.toLowerCase();
    expect(stateLower).toContain('httponly');
    expect(stateLower).toContain('samesite=lax');
    expect(stateLower).toContain('path=/api/auth/google');
    expect(stateLower).toContain('max-age=600');
    expect(browser.cookies.get(OAUTH_STATE_COOKIE)).toBe(state);

    // callback con state valido e code
    const callback = await browser.get(
      `/api/auth/google/callback?code=code-http-1&state=${encodeURIComponent(state)}`,
    );
    expect(callback.status).toBe(302);
    expect(callback.location).toBe(`${PUBLIC_URL}/account?linked=1`);
    const accountCookie = headerFor(callback.setCookies, 'mono_account');
    expect(accountCookie).toBeDefined();
    expect(browser.cookies.has('mono_account')).toBe(true);
    // state cookie eliminato dopo l'uso; sessione ospite invariata
    expect(browser.cookies.has(OAUTH_STATE_COOKIE)).toBe(false);
    expect(headerFor(callback.setCookies, OAUTH_STATE_COOKIE)).toBeDefined();
    expect(browser.cookies.get('mono_sid')).toBe(sidBefore);

    // chiamate a Google: token + userinfo
    expect(google.calls.map((c) => c.url)).toEqual([GOOGLE_TOKEN_ENDPOINT, GOOGLE_USERINFO_ENDPOINT]);
    const tokenBody = new URLSearchParams(String(google.calls[0]!.init?.body));
    expect(tokenBody.get('code')).toBe('code-http-1');
    expect(tokenBody.get('redirect_uri')).toBe(`${PUBLIC_URL}/api/auth/google/callback`);
    expect(tokenBody.get('client_secret')).toBe('csec-http');

    const meAfter = await browser.me();
    expect(meAfter.playerId).toBe(meBefore.playerId);
    expect(meAfter.account).toMatchObject({
      email: 'mario@example.com',
      displayName: 'Mario Rossi',
      avatarUrl: 'https://images.example/mario.png',
      provider: 'google',
    });
    expect(srv.repo.guests.get(meBefore.playerId)).toBe(meAfter.account!.id);
    const stats = await browser.get('/api/account/stats');
    expect(stats.status).toBe(200);
  });

  it('primo accesso in un browser senza sessione ospite: crea mono_sid e mono_account insieme', async () => {
    const google = makeGoogleFetch({ sub: 'sub-nuovo', email: 'nuovo@example.com', name: 'Nuovo' });
    const srv = await startAccountServer({ environment: googleEnv, fetchImpl: google.fetchImpl });
    const browser = new Browser(srv.baseUrl);

    const start = await browser.get('/api/auth/google');
    const state = new URL(start.location!).searchParams.get('state')!;
    expect(browser.cookies.has('mono_sid')).toBe(false);

    const callback = await browser.get(`/api/auth/google/callback?code=c&state=${encodeURIComponent(state)}`);
    expect(callback.status).toBe(302);
    expect(callback.location).toBe(`${PUBLIC_URL}/account?linked=1`);
    expect(headerFor(callback.setCookies, 'mono_sid')).toBeDefined();
    expect(headerFor(callback.setCookies, 'mono_account')).toBeDefined();

    const me = await browser.me();
    expect(me.account).toMatchObject({ email: 'nuovo@example.com', displayName: 'Nuovo', provider: 'google' });
    expect(srv.repo.guests.get(me.playerId)).toBe(me.account!.id);
  });

  it('callback con state mancante, non valido o cookie assente → redirect /account?error=oauth_failed', async () => {
    const google = makeGoogleFetch();
    const srv = await startAccountServer({ environment: googleEnv, fetchImpl: google.fetchImpl });

    // nessun cookie di state
    const b1 = new Browser(srv.baseUrl);
    const r1 = await b1.get('/api/auth/google/callback?code=abc&state=qualcosa');
    expect(r1.status).toBe(302);
    expect(r1.location).toBe(`${PUBLIC_URL}/account?error=oauth_failed`);
    expect(b1.cookies.has('mono_account')).toBe(false);

    // state alterato rispetto al cookie
    const b2 = new Browser(srv.baseUrl);
    const start = await b2.get('/api/auth/google');
    const state = new URL(start.location!).searchParams.get('state')!;
    const tampered = `${state.slice(0, -2)}${state.endsWith('AA') ? 'BB' : 'AA'}`;
    const r2 = await b2.get(`/api/auth/google/callback?code=abc&state=${encodeURIComponent(tampered)}`);
    expect(r2.status).toBe(302);
    expect(r2.location).toBe(`${PUBLIC_URL}/account?error=oauth_failed`);
    expect(b2.cookies.has('mono_account')).toBe(false);

    // parametro error restituito da Google (es. utente annulla)
    const b3 = new Browser(srv.baseUrl);
    const start3 = await b3.get('/api/auth/google');
    const state3 = new URL(start3.location!).searchParams.get('state')!;
    const r3 = await b3.get(`/api/auth/google/callback?error=access_denied&state=${encodeURIComponent(state3)}`);
    expect(r3.status).toBe(302);
    expect(r3.location).toBe(`${PUBLIC_URL}/account?error=oauth_failed`);

    // code mancante con state valido
    const b4 = new Browser(srv.baseUrl);
    const start4 = await b4.get('/api/auth/google');
    const state4 = new URL(start4.location!).searchParams.get('state')!;
    const r4 = await b4.get(`/api/auth/google/callback?state=${encodeURIComponent(state4)}`);
    expect(r4.status).toBe(302);
    expect(r4.location).toBe(`${PUBLIC_URL}/account?error=oauth_failed`);

    expect(google.calls).toHaveLength(0);
    expect(srv.repo.accounts.size).toBe(0);
  });

  it('scambio code fallito → redirect oauth_failed senza creare account né sessione', async () => {
    const google = makeGoogleFetch();
    google.tokenStatus.value = 400;
    const srv = await startAccountServer({ environment: googleEnv, fetchImpl: google.fetchImpl });
    const browser = new Browser(srv.baseUrl);
    const start = await browser.get('/api/auth/google');
    const state = new URL(start.location!).searchParams.get('state')!;
    const callback = await browser.get(`/api/auth/google/callback?code=cattivo&state=${encodeURIComponent(state)}`);
    expect(callback.status).toBe(302);
    expect(callback.location).toBe(`${PUBLIC_URL}/account?error=oauth_failed`);
    expect(browser.cookies.has('mono_account')).toBe(false);
    expect(browser.cookies.has(OAUTH_STATE_COOKIE)).toBe(false);
    expect(srv.repo.accounts.size).toBe(0);
    expect(srv.repo.sessions.size).toBe(0);
  });

  it('Google e magic link sulla stessa email convergono sullo stesso account', async () => {
    const google = makeGoogleFetch({ sub: 'sub-convergenza', email: 'mario@example.com', name: 'Mario' });
    const srv = await startAccountServer({ environment: googleEnv, fetchImpl: google.fetchImpl });

    // prima magic link
    const mailBrowser = new Browser(srv.baseUrl);
    const mail = await mailBrowser.post('/api/auth/magic-link', { email: 'mario@example.com' });
    const devLink = (mail.json as { devLink: string }).devLink;
    expect((await mailBrowser.get(pathAndQuery(devLink))).status).toBe(302);
    const accountViaMail = (await mailBrowser.me()).account!;

    // poi Google con la stessa email da un altro browser
    const googleBrowser = new Browser(srv.baseUrl);
    const start = await googleBrowser.get('/api/auth/google');
    const state = new URL(start.location!).searchParams.get('state')!;
    const cb = await googleBrowser.get(`/api/auth/google/callback?code=c&state=${encodeURIComponent(state)}`);
    expect(cb.status).toBe(302);
    const accountViaGoogle = (await googleBrowser.me()).account!;
    expect(accountViaGoogle.id).toBe(accountViaMail.id);
    expect(accountViaGoogle.provider).toBe('google');
    expect(srv.repo.accounts.size).toBe(1);
  });
});
