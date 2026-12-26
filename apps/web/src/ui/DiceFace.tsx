import { useGameStore } from '../store/gameStore';

const PIP_POSITIONS: Record<number, number[]> = {
  1: [4],
  2: [0, 8],
  3: [0, 4, 8],
  4: [0, 2, 6, 8],
  5: [0, 2, 4, 6, 8],
  6: [0, 2, 3, 5, 6, 8],
};

/** Dado illustrato (solo decorativo: abbinare sempre un'etichetta testuale). */
export function DiceFace({ value, size = 'md' }: { value: number; size?: 'sm' | 'md' | 'lg' }) {
  const safe = Math.min(6, Math.max(1, Math.round(value)));
  const pips = PIP_POSITIONS[safe] ?? [4];
  return (
    <span className={`die die--${size}`} aria-hidden="true">
      {Array.from({ length: 9 }, (_, i) => (
        <span key={i} className={`die__cell${pips.includes(i) ? ' has-pip' : ''}`}>
          <span className="die__pip" />
        </span>
      ))}
    </span>
  );
}

/**
 * Riepilogo sobrio del tiro (es. `4 + 3 = 7`, con evidenza del doppio).
 *
 * Legge SOLO `store.presentedRoll`, aggiornato dalla regia quando i dadi 3D si fermano:
 * non accetta un tiro da fuori e non usa mai `game.lastRoll`. Durante `presentation.busy`
 * (lancio in corso) non mostra nulla: né facce né totale.
 */
export function RollSummary({ className = '' }: { className?: string }) {
  const roll = useGameStore((s) => s.presentedRoll);
  const busy = useGameStore((s) => s.presentation.busy);

  if (busy || !roll) return null;

  const [first, second] = roll.dice;
  const label = `Risultato dei dadi: ${first} più ${second}, totale ${roll.total}${roll.doubles ? ', doppio' : ''}`;

  return (
    <div
      className={`roll-summary${roll.doubles ? ' is-doubles' : ''}${className ? ` ${className}` : ''}`}
      role="img"
      aria-label={label}
    >
      <span className="roll-summary__dice" aria-hidden="true">
        <DiceFace value={first} size="sm" />
        <DiceFace value={second} size="sm" />
      </span>
      <span className="roll-summary__expr" aria-hidden="true">
        <span className="roll-summary__num">{first}</span>
        <span className="roll-summary__op">+</span>
        <span className="roll-summary__num">{second}</span>
        <span className="roll-summary__op">=</span>
        <strong className="roll-summary__total">{roll.total}</strong>
      </span>
      {roll.doubles ? (
        <span className="roll-summary__badge" aria-hidden="true">
          Doppio
        </span>
      ) : null}
    </div>
  );
}
