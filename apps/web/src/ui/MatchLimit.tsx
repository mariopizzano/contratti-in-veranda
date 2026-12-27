import { useEffect, useState } from 'react';
import type { GameView, RoomState } from '@monopoly/protocol';

/** Quanto manca alla fine di una partita a tempo o a turni; niente per quelle senza limite. */
export function MatchLimit({ game, clock }: { game: GameView; clock: RoomState['clock'] }) {
  const [left, setLeft] = useState(clock?.remainingMs ?? 0);

  // Ogni room:update porta il tempo residuo calcolato dal server: si riparte da lì.
  useEffect(() => {
    if (!clock) return;
    const deadline = Date.now() + clock.remainingMs;
    setLeft(clock.remainingMs);
    if (!clock.running) return;
    const timer = window.setInterval(() => setLeft(Math.max(0, deadline - Date.now())), 1000);
    return () => window.clearInterval(timer);
  }, [clock]);

  if (game.phase === 'game_over') return null;
  const turns = (game.options.turnLimit ?? 0) * game.players.length;
  let text: string;
  let title: string;
  if (game.finalTurn || (turns > 0 && game.turnNumber >= turns)) {
    text = 'Ultimo turno';
    title = 'Finito questo turno vince il patrimonio più alto';
  } else if (clock) {
    const minutes = Math.ceil(left / 60_000);
    text = left < 60_000 ? `${Math.ceil(left / 1000)} s` : `${minutes} min`;
    title = 'Tempo rimasto: poi si finisce il turno e vince il patrimonio più alto';
  } else if (turns > 0) {
    text = `${game.turnNumber}/${turns}`;
    title = `Turno ${game.turnNumber} di ${turns}: poi vince il patrimonio più alto`;
  } else {
    return null;
  }
  return (
    <span className="hud-turn-pill__limit" title={title}>
      <span aria-hidden="true">{text}</span>
      <span className="sr-only">{title}</span>
    </span>
  );
}
