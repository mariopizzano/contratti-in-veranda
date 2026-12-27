import type { PlayerId } from '@monopoly/protocol';
import { anyHumanConnected } from './bots.js';
import type { RoomRecord } from './rooms.js';

export interface TimerHandle {
  cancel(): void;
}

export interface TimerScheduler {
  setTimeout(fn: () => void, ms: number): TimerHandle;
  clearTimeout(handle: TimerHandle): void;
}

/**
 * Tempo di attesa (ms) prima di passare automaticamente un offerente offline
 * che non sia l'attuale miglior offerente dell'asta.
 */
export const OFFLINE_AUCTION_PASS_MS = 30_000;

/** Scheduler reale basato su setTimeout (con unref per non bloccare l'uscita del processo). */
export const realScheduler: TimerScheduler = {
  setTimeout(fn, ms) {
    const timer = setTimeout(fn, ms);
    // In ambienti di test il timer potrebbe essere un numero/oggetto senza unref.
    if (typeof timer === 'object' && timer !== null && typeof timer.unref === 'function') {
      timer.unref();
    }
    return {
      cancel() {
        clearTimeout(timer);
      },
    };
  },
  clearTimeout(handle) {
    handle.cancel();
  },
};

/** true se `playerId` è un membro della stanza con connessione attiva. */
export function isPlayerConnected(room: RoomRecord, playerId: PlayerId): boolean {
  return room.players.some((p) => p.id === playerId && p.connected);
}

/** true se il giocatore è offline da almeno `OFFLINE_AUCTION_PASS_MS`. */
export function offlineAuctionPassDue(room: RoomRecord, playerId: PlayerId, now: number): boolean {
  const since = room.offlineSince?.[playerId];
  if (since === undefined) return false;
  return now - since >= OFFLINE_AUCTION_PASS_MS;
}

/**
 * Ritardo del prossimo timer automatico per una stanza, oppure null se non serve.
 * Regole di disconnessione:
 * - se nessun giocatore della stanza è connesso, la stanza è congelata: nessun timer;
 * - `pending_purchase` / `pending_card`: timer solo se l'attivo è connesso;
 * - `auction`: se il miglior offerente è offline l'asta attende il suo rientro (nessun timer);
 *   i giocatori connessi hanno il timer di turno; gli offline non migliori offerenti hanno
 *   il timer di `OFFLINE_AUCTION_PASS_MS` (tranne quando sono l'unico rimasto nell'asta).
 */
export function timerDelayFor(room: RoomRecord, now: number = Date.now()): number | null {
  if (room.status !== 'playing' || room.paused || !room.game) return null;
  const seconds = room.settings.turnTimerSeconds;
  if (!Number.isFinite(seconds) || seconds <= 0) return null;
  if (!anyHumanConnected(room)) return null;

  const game = room.game;
  const phase = game.phase;

  if (phase === 'pending_purchase' || phase === 'pending_card') {
    return isPlayerConnected(room, game.activePlayerId) ? seconds * 1000 : null;
  }

  if (phase !== 'auction') return null;
  const auction = game.auction;
  if (!auction) return null;

  const highest = auction.highestBidder;
  if (highest !== null && !isPlayerConnected(room, highest)) {
    // Il miglior offerente è offline: l'asta attende il rientro.
    return null;
  }

  let delay: number | null = null;
  const consider = (ms: number): void => {
    const safe = Math.max(0, ms);
    delay = delay === null ? safe : Math.min(delay, safe);
  };

  const connectedCanAct = auction.activeBidders.some(
    (id) => id !== highest && isPlayerConnected(room, id),
  );
  if (connectedCanAct) consider(seconds * 1000);

  const offlineCandidates = auction.activeBidders.filter(
    (id) => id !== highest && !isPlayerConnected(room, id),
  );
  // Un offerente offline che è l'unico rimasto nell'asta non viene auto-passato.
  if (auction.activeBidders.length > 1) {
    for (const id of offlineCandidates) {
      const since = room.offlineSince?.[id];
      const remaining = since === undefined ? OFFLINE_AUCTION_PASS_MS : since + OFFLINE_AUCTION_PASS_MS - now;
      consider(remaining);
    }
  }

  return delay;
}

/** Gestisce un solo timer per codice stanza; ogni schedule sostituisce il precedente. */
export class TimerService {
  private readonly handles = new Map<string, TimerHandle>();

  constructor(
    private readonly scheduler: TimerScheduler,
    private readonly onFire: (code: string) => void,
  ) {}

  schedule(code: string, ms: number): void {
    this.cancel(code);
    let fired = false;
    const handle = this.scheduler.setTimeout(() => {
      if (fired) return;
      fired = true;
      if (this.handles.get(code) === handle) this.handles.delete(code);
      this.onFire(code);
    }, ms);
    this.handles.set(code, handle);
  }

  cancel(code: string): void {
    const handle = this.handles.get(code);
    if (!handle) return;
    this.handles.delete(code);
    this.scheduler.clearTimeout(handle);
  }

  has(code: string): boolean {
    return this.handles.has(code);
  }

  clear(): void {
    for (const code of [...this.handles.keys()]) this.cancel(code);
  }
}
