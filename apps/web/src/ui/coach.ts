import { useCallback, useEffect, useRef, useState } from 'react';
import type { GameView } from '@monopoly/protocol';

/**
 * Suggerimenti della prima partita: una frase per situazione, mostrata una volta sola su questo
 * dispositivo. Qui c'è solo la scelta del suggerimento e la memoria; la grafica è in `CoachTip.tsx`.
 */
export type TipKey = 'roll' | 'jail' | 'wait' | 'purchase' | 'auction' | 'card' | 'debt' | 'end';

export interface CoachSituation {
  game: GameView;
  myId: string;
  busy: boolean;
  readyModal: string | null;
}

/** La situazione da spiegare adesso, o null se non c'è nulla da dire (animazioni, scelte altrui, fine partita). */
export function tipFor({ game, myId, busy, readyModal }: CoachSituation): TipKey | null {
  if (busy || game.phase === 'game_over') return null;
  const me = game.players.find((p) => p.id === myId);
  if (!me || me.bankrupt) return null;
  if (readyModal === 'purchase') return game.pendingPurchase?.playerId === myId ? 'purchase' : null;
  if (readyModal === 'card') return game.pendingCard?.playerId === myId ? 'card' : null;
  if (readyModal === 'debt') return game.debt?.debtorId === myId ? 'debt' : null;
  if (readyModal === 'auction') return game.auction?.activeBidders.includes(myId) ? 'auction' : null;
  if (readyModal !== null) return null;
  if (game.activePlayerId !== myId) return game.phase === 'awaiting_roll' ? 'wait' : null;
  if (game.phase === 'awaiting_roll') return me.inJail ? 'jail' : 'roll';
  return game.phase === 'awaiting_end_turn' ? 'end' : null;
}

const SEEN_KEY = 'monopoly3d.tips';
/** Un suggerimento rimasto a schermo meno di così non conta come letto. */
const READ_MS = 4000;

function readSeen(): Set<string> {
  try {
    const parsed: unknown = JSON.parse(window.localStorage.getItem(SEEN_KEY) ?? '[]');
    return new Set(Array.isArray(parsed) ? parsed.filter((k): k is string => typeof k === 'string') : []);
  } catch {
    return new Set();
  }
}

/** Il suggerimento da mostrare per `key` (null se già visto) e il comando per chiuderlo. */
export function useCoachTip(key: TipKey | null): { tip: TipKey | null; dismiss: () => void } {
  const [seen, setSeen] = useState(readSeen);
  const shownAt = useRef(0);
  const tip = key && !seen.has(key) ? key : null;

  const markSeen = useCallback((k: TipKey) => {
    setSeen((prev) => {
      const next = new Set(prev).add(k);
      try {
        window.localStorage.setItem(SEEN_KEY, JSON.stringify([...next]));
      } catch {
        /* memoria non disponibile: riapparirà alla prossima visita */
      }
      return next;
    });
  }, []);

  useEffect(() => {
    if (!tip) return undefined;
    shownAt.current = Date.now();
    return () => {
      if (Date.now() - shownAt.current >= READ_MS) markSeen(tip);
    };
  }, [tip, markSeen]);

  return { tip, dismiss: () => tip && markSeen(tip) };
}
