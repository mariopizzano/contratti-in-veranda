import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import type { AddressInfo } from 'node:net';
import { io as createClient, type Socket } from 'socket.io-client';
import type {
  Ack,
  ClientToServerEvents,
  RoomState,
  ServerToClientEvents,
  SessionInfo,
} from '@monopoly/protocol';
import { buildServer, type BuiltServer } from '../src/app.js';
import type { ServerConfigOverrides } from '../src/config.js';
import type { TimerHandle, TimerScheduler } from '../src/timers.js';

/* -------------------------------------------------------------------------- */
/*                              Scheduler manuale                             */
/* -------------------------------------------------------------------------- */

/** Scheduler deterministico per testare i timer senza attese reali. */
export class ManualScheduler implements TimerScheduler {
  private current = 0;
  private seq = 0;
  private readonly timers = new Map<number, { at: number; fn: () => void }>();

  setTimeout(fn: () => void, ms: number): TimerHandle {
    const id = ++this.seq;
    this.timers.set(id, { at: this.current + ms, fn });
    return {
      cancel: () => {
        this.timers.delete(id);
      },
    };
  }

  clearTimeout(handle: TimerHandle): void {
    handle.cancel();
  }

  get pendingCount(): number {
    return this.timers.size;
  }

  /** Orologio logico allineato allo scheduler (per i test che iniettano `now`). */
  get now(): number {
    return this.current;
  }

  /** Avanza il tempo di `ms`, eseguendo in ordine di scadenza i timer (anche quelli pianificati durante l'avanzamento). */
  advance(ms: number): void {
    const target = this.current + ms;
    for (;;) {
      let nextId: number | null = null;
      let nextAt = Number.POSITIVE_INFINITY;
      for (const [id, timer] of this.timers) {
        if (timer.at <= target && timer.at < nextAt) {
          nextAt = timer.at;
          nextId = id;
        }
      }
      if (nextId === null) break;
      const timer = this.timers.get(nextId)!;
      this.timers.delete(nextId);
      this.current = Math.max(this.current, timer.at);
      timer.fn();
    }
    this.current = target;
  }
}

/* -------------------------------------------------------------------------- */
/*                                 File system                                */
/* -------------------------------------------------------------------------- */

export function makeTempDir(prefix = 'monopoly-server-test-'): string {
  return fs.mkdtempSync(path.join(os.tmpdir(), prefix));
}

export function removeDir(dir: string): void {
  try {
    fs.rmSync(dir, { recursive: true, force: true });
  } catch {
    // ignora
  }
}

/* -------------------------------------------------------------------------- */
/*                                 Test server                                */
/* -------------------------------------------------------------------------- */

export interface TestServer {
  server: BuiltServer;
  baseUrl: string;
  port: number;
  dataDir: string;
  close(): Promise<void>;
}

export async function startTestServer(
  overrides: ServerConfigOverrides & { keepDataDir?: boolean } = {},
): Promise<TestServer> {
  const { keepDataDir, ...configOverrides } = overrides;
  const ownsDataDir = !configOverrides.dataDir;
  const dataDir = configOverrides.dataDir ?? makeTempDir();
  // Con lo scheduler manuale, salvo override esplicito, anche il clock della stanza
  // avanza insieme allo scheduler: i timer basati su timestamp (offline asta) restano deterministici.
  const scheduler = configOverrides.scheduler;
  const syncedNow =
    configOverrides.now === undefined && scheduler instanceof ManualScheduler
      ? () => scheduler.now
      : undefined;
  const server = await buildServer({
    logger: false,
    webDist: null,
    sessionSecret: 'test-session-secret',
    nodeEnv: 'test',
    isProduction: false,
    authDevMode: true,
    trustProxy: false,
    ...(syncedNow ? { now: syncedNow } : {}),
    ...configOverrides,
    dataDir,
  });
  await server.app.listen({ port: 0, host: '127.0.0.1' });
  const address = server.app.server.address() as AddressInfo;
  const baseUrl = `http://127.0.0.1:${address.port}`;
  return {
    server,
    baseUrl,
    port: address.port,
    dataDir,
    async close() {
      await server.close();
      if (ownsDataDir && !keepDataDir) removeDir(dataDir);
    },
  };
}

/* -------------------------------------------------------------------------- */
/*                                  HTTP test                                 */
/* -------------------------------------------------------------------------- */

export interface HttpResult {
  status: number;
  json: unknown;
  text: string;
  headers: Headers;
}

/** Piccolo client HTTP con cookie jar per `mono_sid`. */
export class TestHttp {
  cookie = '';
  lastSetCookie: string[] = [];

  constructor(readonly baseUrl: string) {}

  async request(method: string, url: string, body?: unknown, extraHeaders: Record<string, string> = {}): Promise<HttpResult> {
    const headers: Record<string, string> = { ...extraHeaders };
    if (body !== undefined) headers['content-type'] = 'application/json';
    if (this.cookie) headers.cookie = this.cookie;
    const response = await fetch(this.baseUrl + url, {
      method,
      headers,
      body: body !== undefined ? JSON.stringify(body) : undefined,
    });
    this.lastSetCookie = response.headers.getSetCookie();
    for (const raw of this.lastSetCookie) {
      const pair = raw.split(';')[0] ?? '';
      if (pair.startsWith('mono_sid=')) this.cookie = pair;
    }
    const text = await response.text();
    let json: unknown = null;
    try {
      json = JSON.parse(text);
    } catch {
      json = null;
    }
    return { status: response.status, json, text, headers: response.headers };
  }

  async me(): Promise<SessionInfo> {
    const res = await this.request('GET', '/api/me');
    if (res.status !== 200) throw new Error(`GET /api/me ha risposto ${res.status}`);
    return res.json as SessionInfo;
  }
}

/* -------------------------------------------------------------------------- */
/*                               Socket.IO test                               */
/* -------------------------------------------------------------------------- */

export type TestClient = Socket<ServerToClientEvents, ClientToServerEvents>;

export async function connectClient(baseUrl: string, cookie?: string): Promise<TestClient> {
  const socket = createClient(baseUrl, {
    path: '/socket.io',
    transports: ['websocket'],
    reconnection: false,
    forceNew: true,
    ...(cookie ? { extraHeaders: { cookie } } : {}),
  });
  await new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('timeout connessione socket')), 5000);
    socket.once('connect', () => {
      clearTimeout(timer);
      resolve();
    });
    socket.once('connect_error', (error) => {
      clearTimeout(timer);
      reject(error);
    });
  });
  return socket;
}

export async function closeClient(socket: TestClient | undefined): Promise<void> {
  if (!socket) return;
  try {
    socket.disconnect();
    socket.close();
  } catch {
    // ignora
  }
}

type AnyEmit = { emit: (event: string, ...args: unknown[]) => void };

/** Emette un evento con ack tipizzata (l'ack è sempre l'ultimo argomento). */
export function emitAck<T = undefined>(socket: TestClient, event: string, ...args: unknown[]): Promise<Ack<T>> {
  return new Promise((resolve) => {
    (socket as unknown as AnyEmit).emit(event, ...args, (res: Ack<T>) => resolve(res));
  });
}

export interface EventLog<T> {
  events: T[];
  last(): T | undefined;
  waitFor(predicate: (event: T) => boolean, timeoutMs?: number): Promise<T>;
}

/** Colleziona gli eventi di un socket e permette di attenderne uno che soddisfi un predicato. */
export function collectEvents<T>(socket: TestClient, event: string): EventLog<T> {
  const events: T[] = [];
  const waiters: Array<{
    predicate: (event: T) => boolean;
    resolve: (event: T) => void;
    timer: NodeJS.Timeout;
  }> = [];

  (socket as unknown as { on: (ev: string, fn: (payload: T) => void) => void }).on(event, (payload: T) => {
    events.push(payload);
    for (let i = waiters.length - 1; i >= 0; i--) {
      const waiter = waiters[i]!;
      if (waiter.predicate(payload)) {
        clearTimeout(waiter.timer);
        waiters.splice(i, 1);
        waiter.resolve(payload);
      }
    }
  });

  return {
    events,
    last: () => events[events.length - 1],
    waitFor(predicate, timeoutMs = 4000) {
      const existing = events.find(predicate);
      if (existing !== undefined) return Promise.resolve(existing);
      return new Promise<T>((resolve, reject) => {
        const waiter = {
          predicate,
          resolve,
          timer: setTimeout(() => {
            const index = waiters.indexOf(waiter);
            if (index >= 0) waiters.splice(index, 1);
            reject(new Error(`timeout in attesa dell'evento ${event}`));
          }, timeoutMs),
        };
        waiters.push(waiter);
      });
    },
  };
}

/** Attende che una condizione diventi vera (polling breve). */
export async function waitUntil(condition: () => boolean, timeoutMs = 3000, label = 'condizione'): Promise<void> {
  const deadline = Date.now() + timeoutMs;
  while (Date.now() < deadline) {
    if (condition()) return;
    await new Promise((resolve) => setTimeout(resolve, 10));
  }
  throw new Error(`timeout in attesa di: ${label}`);
}

/** Crea stanza e restituisce codice + log eventi. */
export async function createRoom(
  socket: TestClient,
  name: string,
  options: { tokenId?: string; settings?: Record<string, unknown> } = {},
): Promise<{ code: string; updates: EventLog<RoomState> }> {
  const updates = collectEvents<RoomState>(socket, 'room:update');
  const res = await emitAck<{ code: string }>(socket, 'room:create', {
    name,
    ...(options.tokenId ? { tokenId: options.tokenId } : {}),
    ...(options.settings ? { settings: options.settings } : {}),
  });
  if (!res.ok) throw new Error(`room:create fallita: ${res.code} ${res.message}`);
  return { code: res.data.code, updates };
}

/** Entra in una stanza e restituisce il log degli aggiornamenti. */
export async function joinRoom(
  socket: TestClient,
  code: string,
  name?: string,
  tokenId?: string,
): Promise<EventLog<RoomState>> {
  const updates = collectEvents<RoomState>(socket, 'room:update');
  const res = await emitAck<{ code: string }>(socket, 'room:join', {
    code,
    ...(name !== undefined ? { name } : {}),
    ...(tokenId !== undefined ? { tokenId } : {}),
  });
  if (!res.ok) throw new Error(`room:join fallita: ${res.code} ${res.message}`);
  return updates;
}
