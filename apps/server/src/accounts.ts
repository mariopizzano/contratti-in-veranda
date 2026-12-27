import type { FastifyBaseLogger, FastifyInstance, FastifyRequest } from 'fastify';
import type { AccountInfo, MatchSummary } from '@monopoly/protocol';
import type { BuiltServer } from './app.js';
import type { ServerConfig } from './config.js';
import {
  setAccountInfoResolver,
  setMatchRecorder,
  type AccountInfoResolver,
} from './hooks.js';
import type { RoomManager } from './rooms.js';
import type { SessionService } from './session.js';
import type { GameIOServer } from './sockets.js';
import { describeError } from './util.js';

/**
 * Integrazione opzionale con il modulo account (A10).
 * Il modulo è atteso in `src/auth/routes.ts` oppure `src/auth/index.ts` ed esporta
 * `registerAccountRoutes(app, deps)` e `recordMatch(summary)`.
 * Se non è ancora presente, il server parte comunque in modalità ospite.
 */

export interface AccountRouteDeps {
  config: ServerConfig;
  rooms: RoomManager;
  sessions: SessionService;
  io: GameIOServer;
  log: FastifyBaseLogger;
  environment: NodeJS.ProcessEnv;
  hooks: {
    setMatchRecorder: typeof setMatchRecorder;
    setAccountInfoResolver: typeof setAccountInfoResolver;
  };
}

export type RegisterAccountRoutesFn = (app: FastifyInstance, deps: AccountRouteDeps) => void | Promise<void>;
export type RecordMatchFn = (summary: MatchSummary) => void | Promise<void>;

export interface AccountModuleBindings {
  registerAccountRoutes?: RegisterAccountRoutesFn;
  recordMatch?: RecordMatchFn;
  resolveAccountInfo?: AccountInfoResolver;
}

const ACCOUNT_MODULE_CANDIDATES = ['./auth/routes.js', './auth/index.js'];

function collectBindings(loaded: unknown, target: AccountModuleBindings): void {
  if (!loaded || typeof loaded !== 'object') return;
  const record = loaded as Record<string, unknown>;
  const sources: Array<Record<string, unknown>> = [record];
  const defaultExport = record.default;
  if (defaultExport && typeof defaultExport === 'object') {
    sources.push(defaultExport as Record<string, unknown>);
  }
  for (const source of sources) {
    if (typeof target.registerAccountRoutes !== 'function' && typeof source.registerAccountRoutes === 'function') {
      target.registerAccountRoutes = source.registerAccountRoutes as RegisterAccountRoutesFn;
    }
    if (typeof target.recordMatch !== 'function' && typeof source.recordMatch === 'function') {
      target.recordMatch = source.recordMatch as RecordMatchFn;
    }
    if (typeof target.resolveAccountInfo !== 'function' && typeof source.resolveAccountInfo === 'function') {
      target.resolveAccountInfo = source.resolveAccountInfo as AccountInfoResolver;
    }
  }
}

/** True se l'errore indica semplicemente che il file del candidato non esiste. */
function isCandidateMissing(err: unknown, candidate: string): boolean {
  const code = (err as NodeJS.ErrnoException | undefined)?.code;
  if (code !== 'ERR_MODULE_NOT_FOUND' && code !== 'MODULE_NOT_FOUND') return false;
  const message = (err instanceof Error ? err.message : String(err)).replace(/\\/g, '/');
  const suffix = candidate.replace(/^\.\//, '').replace(/\.js$/, '');
  return message.includes(suffix);
}

/**
 * Carica dinamicamente il modulo account (se esiste), collega gli hook e registra le route.
 * Restituisce true se `registerAccountRoutes` è stato eseguito con successo.
 * Da chiamare prima di `app.listen()`.
 */
export async function tryRegisterAccounts(server: BuiltServer): Promise<boolean> {
  const log = server.app.log;
  const bindings: AccountModuleBindings = {};

  for (const candidate of ACCOUNT_MODULE_CANDIDATES) {
    try {
      const loaded: unknown = await import(/* @vite-ignore */ candidate);
      collectBindings(loaded, bindings);
    } catch (err) {
      if (isCandidateMissing(err, candidate)) {
        log.debug({ candidate }, 'Modulo account non presente');
        continue;
      }
      log.warn({ candidate, err: describeError(err) }, 'Modulo account non caricato');
    }
  }

  if (!bindings.registerAccountRoutes && !bindings.recordMatch && !bindings.resolveAccountInfo) {
    log.info('Modulo account non disponibile: il server parte in modalità ospite');
    return false;
  }

  if (bindings.recordMatch) setMatchRecorder(bindings.recordMatch);
  if (bindings.resolveAccountInfo) {
    const resolver: AccountInfoResolver = (
      request: FastifyRequest,
      guestUid?: string,
    ): AccountInfo | null | Promise<AccountInfo | null> => bindings.resolveAccountInfo!(request, guestUid);
    setAccountInfoResolver(resolver);
  }
  if (!bindings.registerAccountRoutes) return false;

  try {
    await bindings.registerAccountRoutes(server.app, {
      config: server.config,
      rooms: server.rooms,
      sessions: server.sessions,
      io: server.io,
      log,
      environment: process.env,
      hooks: { setMatchRecorder, setAccountInfoResolver },
    });
    log.info('Modulo account registrato');
    return true;
  } catch (err) {
    log.error({ err: describeError(err) }, 'Registrazione delle route account fallita');
    return false;
  }
}
