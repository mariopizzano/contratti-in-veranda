import { Lightbulb } from 'lucide-react';
import type { GameView } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { tipFor, useCoachTip, type TipKey } from './coach';
import { formatMoney } from './theme';

function tipText(tip: TipKey, game: GameView, currency: string): string {
  switch (tip) {
    case 'roll':
      return 'Tocca a te! Premi il pulsante verde: i dadi partono e la pedina si muove da sola. Se lo tieni premuto, prima li agiti.';
    case 'jail':
      return `Sei in prigione. Puoi pagare ${formatMoney(50, currency)}, usare una carta “Esci di prigione” se ce l’hai, oppure tirare: esci se fai doppio.`;
    case 'wait':
      return 'Non devi fare niente: quando tocca a te, qui sotto compare un pulsante verde. Intanto tocca una casella per leggerne prezzo e affitto.';
    case 'purchase':
      return `Comprala e chi ci si ferma ti paga l’affitto. Se rifiuti, ${
        game.options.auction ? 'va all’asta.' : 'resta alla banca.'
      }`;
    case 'auction':
      return 'Asta: la casella va a chi offre di più. Scegli la cifra e premi “Offri”, oppure “Passa” se non ti interessa.';
    case 'card':
      return 'Leggi la carta sul tabellone, poi premi il pulsante verde: quello che c’è scritto succede da solo.';
    case 'debt':
      return 'Non hai abbastanza soldi per pagare. Apri le tue proprietà e ipotecane qualcuna, vendi le case o fai uno scambio. Con la bancarotta esci dalla partita.';
    case 'end':
      return 'Hai finito la mossa. Se non vuoi costruire o scambiare, premi il pulsante verde per passare i dadi al prossimo.';
  }
}

/** Fumetto sopra i comandi: spiega la situazione la prima volta che capita. */
export function CoachTip({
  game,
  myId,
  currency,
  hidden,
  onHelp,
}: {
  game: GameView;
  myId: string;
  currency: string;
  hidden: boolean;
  onHelp: () => void;
}) {
  const busy = useGameStore((s) => s.presentation.busy);
  const readyModal = useGameStore((s) => s.presentation.readyModal);
  const { tip, dismiss } = useCoachTip(hidden ? null : tipFor({ game, myId, busy, readyModal }));
  if (!tip) return null;

  return (
    <aside className="coach-tip" aria-label="Suggerimento">
      <Lightbulb size={20} aria-hidden="true" className="coach-tip__icon" />
      <div className="coach-tip__body">
        <p>{tipText(tip, game, currency)}</p>
        <div className="coach-tip__actions">
          <button type="button" className="coach-tip__ok" onClick={dismiss}>
            Ho capito
          </button>
          <button type="button" className="coach-tip__more" onClick={onHelp}>
            Come si gioca
          </button>
        </div>
      </div>
    </aside>
  );
}
