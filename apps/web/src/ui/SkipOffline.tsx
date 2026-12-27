import { useEffect, useState } from 'react';
import { Bot, UserX } from 'lucide-react';
import { useGameStore } from '../store/gameStore';

/**
 * Solo per l'host, su un giocatore offline ancora in gioco: far giocare un bot finché non rientra
 * (subito, reversibile) oppure «Continua senza [nome]» (dopo un'attesa, definitivo).
 * Il server impone l'attesa minima; qui si mostra il conto alla rovescia e si chiede conferma.
 */
export function SkipOffline({ playerId }: { playerId: string }) {
  const room = useGameStore((s) => s.room);
  const game = useGameStore((s) => s.game);
  const myId = useGameStore((s) => s.myId);
  const withdraw = useGameStore((s) => s.withdraw);
  const setAutopilot = useGameStore((s) => s.setAutopilot);
  const [confirming, setConfirming] = useState(false);
  const [sending, setSending] = useState(false);

  const player = room?.players.find((p) => p.id === playerId);
  const inPlay = game?.phase !== 'game_over' && game?.players.some((p) => p.id === playerId && !p.bankrupt);
  const wait = player?.removableInMs ?? 0;
  const [left, setLeft] = useState(() => Math.ceil(wait / 1000));

  // Ogni room:update porta l'attesa residua calcolata dal server: si riparte da lì.
  useEffect(() => {
    const deadline = Date.now() + wait;
    const tick = () => setLeft(Math.max(0, Math.ceil((deadline - Date.now()) / 1000)));
    tick();
    if (wait <= 0) return;
    const timer = window.setInterval(tick, 500);
    return () => window.clearInterval(timer);
  }, [player, wait]);

  if (!room || room.status !== 'playing' || room.hostId !== myId || playerId === myId) return null;
  if (!player || player.connected || !inPlay) return null;

  if (!confirming) {
    return (
      <div className="skip-offline">
        {!player.autopilot ? (
          <button
            type="button"
            className="btn btn-primary"
            disabled={sending}
            onClick={() => {
              setSending(true);
              void setAutopilot(playerId).finally(() => setSending(false));
            }}
          >
            <Bot size={15} aria-hidden="true" /> Fai giocare un bot
          </button>
        ) : null}
        <button type="button" className="btn btn-secondary" disabled={left > 0} onClick={() => setConfirming(true)}>
          <UserX size={15} aria-hidden="true" /> Continua senza {player.name}
          {left > 0 ? ` (${left} s)` : ''}
        </button>
      </div>
    );
  }

  return (
    <div className="skip-offline" role="group" aria-label={`Conferma: continua senza ${player.name}`}>
      <p className="skip-offline__text">
        {player.name} non potrà più giocare questa partita. Le sue proprietà tornano alla banca.
      </p>
      <button
        type="button"
        className="btn btn-accent"
        disabled={sending}
        onClick={() => {
          setSending(true);
          void withdraw(playerId).finally(() => {
            setSending(false);
            setConfirming(false);
          });
        }}
      >
        Conferma
      </button>
      <button type="button" className="btn btn-secondary" disabled={sending} onClick={() => setConfirming(false)}>
        Annulla
      </button>
    </div>
  );
}
