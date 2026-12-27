import type { FastifyRequest } from 'fastify';
import type { AccountInfo, MatchSummary } from '@monopoly/protocol';
import { describeError } from './util.js';

/**
 * Punti di integrazione tra il server di gioco (A5) e il modulo account (A10).
 * Il modulo account viene caricato dinamicamente da `index.ts` (se presente) e
 * collega qui i propri hook; in assenza del modulo il gioco ospite funziona.
 */

export type MatchRecorder = (summary: MatchSummary) => void | Promise<void>;

/** Risolve le informazioni account per la sessione HTTP corrente (usato da GET /api/me). */
export type AccountInfoResolver = (
  request: FastifyRequest,
  guestUid?: string,
) => AccountInfo | null | Promise<AccountInfo | null>;

let matchRecorder: MatchRecorder | null = null;
let accountInfoResolver: AccountInfoResolver | null = null;

/** Collega (o scollega con null) il registratore dei risultati di partita (A10). */
export function setMatchRecorder(recorder: MatchRecorder | null): void {
  matchRecorder = recorder;
}

export function getMatchRecorder(): MatchRecorder | null {
  return matchRecorder;
}

/** Collega (o scollega con null) il risolutore AccountInfo per /api/me. */
export function setAccountInfoResolver(resolver: AccountInfoResolver | null): void {
  accountInfoResolver = resolver;
}

export function getAccountInfoResolver(): AccountInfoResolver | null {
  return accountInfoResolver;
}

export interface HookLogger {
  warn(obj: unknown, msg?: string): void;
}

/**
 * Invoca l'hook matchRecorder in modo sicuro: eventuali errori (anche asincroni)
 * vengono loggati senza far fallire il server né esporre dati sensibili.
 */
export function recordMatchSummary(summary: MatchSummary, log?: HookLogger): void {
  const recorder = matchRecorder;
  if (!recorder) return;
  try {
    const result = recorder(summary);
    if (result && typeof (result as Promise<void>).then === 'function') {
      void Promise.resolve(result).catch((err: unknown) => {
        log?.warn({ err: describeError(err), matchId: summary.id }, 'Salvataggio risultato partita fallito');
      });
    }
  } catch (err) {
    log?.warn({ err: describeError(err), matchId: summary.id }, 'Salvataggio risultato partita fallito');
  }
}

/** Interroga il risolutore account, se registrato. */
export async function resolveAccountInfo(request: FastifyRequest, guestUid?: string): Promise<AccountInfo | null> {
  const resolver = accountInfoResolver;
  if (!resolver) return null;
  return (await resolver(request, guestUid)) ?? null;
}
