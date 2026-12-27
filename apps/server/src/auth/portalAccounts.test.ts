import type { AddressInfo } from 'node:net';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import type { SessionInfo } from '@monopoly/protocol';
import { buildServer, type BuiltServer } from '../app.js';
import { hashToken } from '../db/pure.js';
import { setAccountInfoResolver, setMatchRecorder } from '../hooks.js';
import { makeTempDir, removeDir } from '../../tests/helpers.js';
import { registerAccountRoutes } from './index.js';
import { InMemoryAccountsRepository } from './testDoubles.js';

const SECRET = 'segreto-di-prova-lungo-almeno-32-caratteri';
const ANNA = { id: 'acc-anna', email: 'anna@example.test', displayName: 'Anna', avatarUrl: null, provider: 'email' };

let server: BuiltServer;
let repo: InMemoryAccountsRepository;
let dataDir: string;
let base: string;
let portalDown: boolean;
let calls: { url: string; headers: Headers; body: unknown }[];

/** Portale finto: conosce Anna e registra ciò che riceve. */
const portal = (async (input: string, init: RequestInit) => {
  if (portalDown) throw new TypeError('fetch failed');
  const headers = new Headers(init.headers);
  calls.push({ url: input, headers, body: init.body ? JSON.parse(init.body as string) : undefined });
  if (input.endsWith('/identity')) {
    const known = headers.get('cookie') === 'mono_account=token-anna';
    return Response.json({ ok: true, account: known ? ANNA : null });
  }
  if (input.endsWith('/auth/logout')) {
    const cookies: [string, string][] = [
      ['set-cookie', 'mono_account=; Path=/; Max-Age=0'],
      ['set-cookie', 'games_sid=nuovo; Path=/'],
    ];
    return Response.json({ ok: true }, { headers: cookies });
  }
  return Response.json({ ok: false, code: 'RATE_LIMITED', message: 'Troppe richieste.' }, { status: 429 });
}) as typeof fetch;

beforeEach(async () => {
  portalDown = false;
  calls = [];
  dataDir = makeTempDir();
  repo = new InMemoryAccountsRepository();
  server = await buildServer({
    logger: false,
    webDist: null,
    dataDir,
    nodeEnv: 'test',
    publicUrl: 'https://games.example.test/monopoly',
    trustProxy: false,
    databaseUrl: 'postgres://fake/monopoly',
    portalSecret: SECRET,
    portalOrigin: 'http://portale.interno',
  });
  registerAccountRoutes(server.app, {
    config: server.config,
    rooms: server.rooms,
    sessions: server.sessions,
    io: server.io,
    log: server.app.log,
    environment: { GOOGLE_CLIENT_ID: 'id', GOOGLE_CLIENT_SECRET: 'segreto' },
    hooks: { setMatchRecorder, setAccountInfoResolver },
    store: repo,
    fetchImpl: portal,
  });
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  base = `http://127.0.0.1:${(server.app.server.address() as AddressInfo).port}`;
});

afterEach(async () => {
  await server.close();
  removeDir(dataDir);
  setMatchRecorder(null);
  setAccountInfoResolver(null);
});

const get = (path: string, headers: Record<string, string> = {}) => fetch(base + path, { headers, redirect: 'manual' });
const post = (path: string, body: unknown, cookie = '') =>
  fetch(base + path, { method: 'POST', headers: { 'content-type': 'application/json', cookie }, body: JSON.stringify(body) });

describe('account tenuti dal portale', () => {
  it('riconosce chi è collegato, unisce le sue partite e mostra le statistiche', async () => {
    const me = (await (await get('/api/me', { cookie: 'mono_account=token-anna' })).json()) as SessionInfo;
    expect(me.account).toEqual(ANNA);
    expect(calls[0]!.headers.get('authorization')).toBe(`Bearer ${SECRET}`);
    expect(repo.guests.get(me.playerId)).toBe(ANNA.id);

    await repo.recordMatch({
      id: 'partita-1',
      themeId: 'classic',
      finishedAt: 1_700_000_000_000,
      players: [{ playerId: me.playerId, name: 'Anna', tokenId: 'dog', cash: 1, netWorth: 1, winner: true }],
    });
    const stats = await get('/api/account/stats', { cookie: 'mono_account=token-anna' });
    expect(await stats.json()).toMatchObject({ matches: 1, wins: 1 });
    expect((await get('/api/account/stats', { cookie: 'mono_account=altro' })).status).toBe(401);
  });

  it('se il portale non risponde si gioca da ospiti e non sembra un’uscita', async () => {
    portalDown = true;
    const cookie = 'mono_account=token-anna';
    expect(await (await get('/api/me', { cookie })).json()).toMatchObject({ account: null });
    expect((await get('/api/account/stats', { cookie })).status).toBe(503);
    expect((await post('/api/auth/magic-link', { email: ANNA.email })).status).toBe(503);
  });

  it('inoltra accesso e uscita senza creare account qui', async () => {
    const login = await post('/api/auth/magic-link', { email: ANNA.email });
    expect(login.status).toBe(429);
    expect(await login.json()).toMatchObject({ ok: false, code: 'rate_limited' });
    expect(calls[0]).toMatchObject({
      url: 'http://portale.interno/lobby-api/auth/link',
      body: { email: ANNA.email, next: '/monopoly/account' },
    });
    expect(calls[0]!.headers.get('x-forwarded-for')).toBe('127.0.0.1');

    const logout = await post('/api/auth/logout', {}, 'mono_account=token-anna');
    expect(logout.headers.getSetCookie()).toHaveLength(2);

    await repo.insertMagicLink(hashToken('token-vecchio-lungo'), ANNA.email, new Date(Date.now() + 60_000));
    const old = await get('/api/auth/magic-link/verify?token=token-vecchio-lungo');
    expect(old.headers.get('location')).toBe('https://games.example.test/monopoly/account?error=invalid_token');
    expect((await get('/api/auth/google')).status).toBe(503);
    expect(repo.accounts.size).toBe(0);
  });

  it('consegna al portale gli account esistenti e solo le sessioni valide', async () => {
    const auth = { authorization: `Bearer ${SECRET}` };
    const { id } = await repo.findOrCreateAccountByEmail(ANNA.email);
    await repo.createAuthSession('valida', id, new Date(Date.now() + 60_000));
    await repo.createAuthSession('scaduta', id, new Date(Date.now() - 60_000));
    expect(await (await get('/api/portal/accounts', auth)).json()).toMatchObject({
      accounts: [{ id, email: ANNA.email }],
      sessions: [{ tokenHash: 'valida', accountId: id }],
    });
    expect(repo.accounts.size).toBe(1);

    expect((await get('/api/portal/accounts')).status).toBe(401);
    repo.failWith = new Error('database spento');
    expect((await get('/api/portal/accounts', auth)).status).toBe(503);
  });
});
