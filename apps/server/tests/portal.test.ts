import { afterEach, describe, expect, it } from 'vitest';
import { DEFAULT_ROOM_SETTINGS, type RoomState } from '@monopoly/protocol';
import { buildManifest, PORTAL_GAME_ID, readTicket, signTicket, type PortalTicket } from '../src/portal.js';
import { PORTAL_INACTIVE_TTL_MS } from '../src/rooms.js';
import {
  closeClient,
  collectEvents,
  connectClient,
  emitAck,
  makeTempDir,
  removeDir,
  startTestServer,
  type TestClient,
  type TestServer,
} from './helpers.js';

const SECRET = 'segreto-di-prova-lungo-almeno-32-caratteri';
const ANNA = 'anna-0000001';
const BRUNO = 'bruno-000001';

let server: TestServer | undefined;
const clients: TestClient[] = [];

afterEach(async () => {
  for (const client of clients.splice(0)) await closeClient(client);
  await server?.close();
  server = undefined;
});

const input = (extra: Record<string, unknown> = {}) => ({
  requestId: 'richiesta-1',
  returnPath: '/r/ABC234',
  gamePath: '/monopoly/',
  hostId: ANNA,
  options: { startingCash: 2000, auction: false },
  players: [
    { id: ANNA, name: 'Anna', choices: { tokenId: 'dog' } },
    { id: BRUNO, name: 'Bruno' },
  ],
  ...extra,
});

async function call(method: string, path: string, body?: unknown, secret = SECRET) {
  const res = await fetch(server!.baseUrl + path, {
    method,
    headers: { authorization: `Bearer ${secret}`, ...(body ? { 'content-type': 'application/json' } : {}) },
    ...(body ? { body: JSON.stringify(body) } : {}),
  });
  return { status: res.status, json: (await res.json()) as Record<string, unknown> };
}

async function create(extra: Record<string, unknown> = {}): Promise<string> {
  const res = await call('POST', '/api/portal/matches', input(extra));
  expect(res).toMatchObject({ status: 200, json: { ok: true, status: 'playing' } });
  return res.json.matchId as string;
}

const enterUrl = (ticket: Partial<PortalTicket>, secret = SECRET) =>
  `${server!.baseUrl}/api/portal/enter?t=${signTicket(secret, {
    g: PORTAL_GAME_ID,
    m: '',
    p: ANNA,
    e: Date.now() + 60_000,
    ...ticket,
  })}`;

async function enter(matchId: string, playerId: string): Promise<TestClient> {
  const res = await fetch(enterUrl({ m: matchId, p: playerId }), { redirect: 'manual' });
  expect(res.status).toBe(302);
  expect(res.headers.get('location')).toBe(`/monopoly/r/${matchId}?portale=1`);
  const client = await connectClient(server!.baseUrl, res.headers.getSetCookie()[0]!.split(';')[0]);
  clients.push(client);
  return client;
}

describe('lobby del portale', () => {
  it('è spenta senza PORTAL_SECRET o con un segreto troppo corto', async () => {
    server = await startTestServer({ portalSecret: 'corto' });
    expect((await call('GET', '/api/portal/manifest')).status).toBe(404);
  });

  it('pubblica nel manifest tutte le impostazioni con i default del gioco', async () => {
    const { options } = buildManifest();
    const { maxPlayers: _, ...defaults } = DEFAULT_ROOM_SETTINGS;
    expect(Object.fromEntries(options.map((o) => [o.key, o.default]))).toEqual(defaults);
  });

  it('richiede il segreto per le chiamate del portale', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    expect((await call('POST', '/api/portal/matches', input(), 'sbagliato')).status).toBe(401);
    expect((await call('GET', '/api/portal/accounts', undefined, '')).status).toBe(401);
  });

  it('crea la partita già avviata e una nuova richiesta uguale ritrova la stessa', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const id = await create();
    expect(await create()).toBe(id);
    const room = server.server.rooms.get(id)!;
    expect(room.settings).toMatchObject({ startingCash: 2000, auction: false, maxPlayers: 2 });
    expect(room.players.map((p) => [p.name, p.tokenId, p.isHost])).toEqual([
      ['Anna', 'dog', true],
      ['Bruno', 'tophat', false],
    ]);
  });

  it('rifiuta gruppi e percorsi non validi', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const two = input().players;
    for (const bad of [
      { returnPath: '//evil.example' },
      { returnPath: 'https://evil.example/' },
      { options: { startingCash: 1 } },
      { hostId: 'sconosciuto-1' },
      { players: [two[0], { ...two[1], name: 'ANNA' }] },
      { players: [two[0], { ...two[1], choices: { tokenId: 'dog' } }] },
      { players: [two[0]] },
    ]) {
      expect((await call('POST', '/api/portal/matches', input(bad))).status).toBe(400);
    }
    expect(server.server.rooms.count()).toBe(0);
  });

  it('fa entrare con il biglietto; un secondo dispositivo prende il posto del primo', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const id = await create();
    const pc = await enter(id, ANNA);
    const closed = collectEvents<{ code?: string }>(pc, 'room:closed');
    expect((await emitAck(pc, 'room:join', { code: id })).ok).toBe(true);

    const phone = await enter(id, ANNA);
    const updates = collectEvents<RoomState>(phone, 'room:update');
    expect((await emitAck(phone, 'room:join', { code: id })).ok).toBe(true);
    expect((await closed.waitFor(() => true)).code).toBe('MOVED');
    const state = await updates.waitFor(() => true);
    expect(state.portal).toEqual({ returnPath: '/r/ABC234' });
    expect(state.players.find((p) => p.id === ANNA)?.connected).toBe(true);
    await closeClient(pc);
    expect(server.server.rooms.get(id)!.players[0]!.connected).toBe(true);
  });

  it('non accetta biglietti falsi, scaduti o di altri giochi', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const id = await create();
    const go = async (url: string) => {
      const res = await fetch(url, { redirect: 'manual' });
      expect(res.headers.getSetCookie()).toEqual([]);
      return res.headers.get('location');
    };
    expect(await go(enterUrl({ m: id }, 'x'.repeat(40)))).toBe('/');
    expect(await go(enterUrl({ m: id, g: 'altro' }))).toBe('/');
    expect(await go(enterUrl({ m: id, e: Date.now() - 1 }))).toBe('/r/ABC234');
    expect(await go(enterUrl({ m: id, p: 'estraneo-0001' }))).toBe('/r/ABC234');
    expect(readTicket(SECRET, 'a.b.c')).toBeNull();
  });

  it('chi non ha un posto viene rimandato alla lobby', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const id = await create();
    const stranger = await connectClient(server.baseUrl);
    clients.push(stranger);
    expect(await emitAck(stranger, 'room:join', { code: id, name: 'Carla' })).toMatchObject({
      ok: false,
      code: 'PORTAL_ROOM',
      redirect: '/r/ABC234',
    });
  });

  it('riferisce il risultato anche se tutti escono, e resta valida dopo un riavvio', async () => {
    const dataDir = makeTempDir();
    server = await startTestServer({ portalSecret: SECRET, dataDir });
    const id = await create();
    const anna = await enter(id, ANNA);
    const bruno = await enter(id, BRUNO);
    await emitAck(anna, 'room:join', { code: id });
    await emitAck(bruno, 'room:join', { code: id });
    expect((await emitAck(bruno, 'game:withdraw', { playerId: BRUNO })).ok).toBe(true);
    expect((await emitAck(anna, 'room:returnToLobby')).ok).toBe(false);
    await emitAck(anna, 'room:leave');
    await emitAck(bruno, 'room:leave');
    await server.close();
    server = await startTestServer({ portalSecret: SECRET, dataDir });
    expect((await call('GET', `/api/portal/matches/${id}`)).json).toMatchObject({
      status: 'finished',
      winnerId: ANNA,
      playerIds: [ANNA, BRUNO],
    });
    await server.close();
    server = undefined;
    removeDir(dataDir);
  });

  it('dice al portale da quando non c’è nessuno, anche dopo un riavvio, e non la elimina prima di lui', async () => {
    const dataDir = makeTempDir();
    let now = Date.now();
    const options = { portalSecret: SECRET, dataDir, now: () => now };
    server = await startTestServer(options);
    const id = await create();
    const idleSince = async () => (await call('GET', `/api/portal/matches/${id}`)).json.idleSince;
    const anna = await enter(id, ANNA);
    await emitAck(anna, 'room:join', { code: id });
    expect(await idleSince()).toBeNull();

    now += 60_000;
    const left = now;
    await emitAck(anna, 'room:leave');
    now += 60_000;
    expect(await idleSince()).toBe(left);
    await server.close();
    server = await startTestServer(options);
    expect(await idleSince()).toBe(left);

    now = left + PORTAL_INACTIVE_TTL_MS - 1;
    expect(server.server.rooms.cleanup()).toEqual([]);
    now += 1;
    expect(server.server.rooms.cleanup()).toEqual([id]);
    await server.close();
    server = undefined;
    removeDir(dataDir);
  });

  it('il portale può chiudere la partita, ma non le stanze create nel gioco', async () => {
    server = await startTestServer({ portalSecret: SECRET });
    const id = await create();
    const anna = await enter(id, ANNA);
    const closed = collectEvents<{ reason: string }>(anna, 'room:closed');
    await emitAck(anna, 'room:join', { code: id });
    expect((await call('DELETE', `/api/portal/matches/${id}`)).status).toBe(200);
    await closed.waitFor(() => true);
    expect((await call('GET', `/api/portal/matches/${id}`)).status).toBe(404);

    const own = await emitAck<{ code: string }>(anna, 'room:create', { name: 'Anna' });
    if (!own.ok) throw new Error(own.message);
    expect((await call('DELETE', `/api/portal/matches/${own.data.code}`)).status).toBe(404);
  });
});
