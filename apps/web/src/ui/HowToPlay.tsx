import { useState } from 'react';
import { ArrowLeftRight, Building2, CircleHelp, Dices, HandCoins, Hand, Home, Trophy, X } from 'lucide-react';
import { Overlay } from './Modal';

const STEPS = [
  {
    icon: Trophy,
    title: 'Come si vince',
    text: 'Resta l’ultimo giocatore con dei soldi. Chi non riesce più a pagare esce dalla partita.',
  },
  {
    icon: Dices,
    title: 'Quando tocca a te',
    text: 'Premi “Lancia i dadi”: la pedina si muove da sola. Con un doppio tiri di nuovo. Ogni volta che passi dal VIA ricevi dei soldi.',
  },
  {
    icon: Home,
    title: 'Compra le caselle libere',
    text: 'Se ti fermi su una casella senza proprietario puoi comprarla. Se rifiuti, di solito va all’asta tra tutti.',
  },
  {
    icon: HandCoins,
    title: 'Incassa gli affitti',
    text: 'Chi si ferma su una tua casella ti paga, e tu paghi quando ti fermi su quelle degli altri. I conti li fa il gioco.',
  },
  {
    icon: Building2,
    title: 'Costruisci case e alberghi',
    text: 'Con tutte le caselle dello stesso colore puoi costruire, da “Proprietà”: gli affitti salgono molto.',
  },
  {
    icon: ArrowLeftRight,
    title: 'Scambia e ipoteca',
    text: 'Con “Scambia” proponi affari agli altri. Se finisci i soldi, ipoteca una proprietà per averne subito.',
  },
  {
    icon: Hand,
    title: 'Tocca per saperne di più',
    text: 'Tocca una casella per vederne prezzo e affitto, o un giocatore per vedere che cosa possiede.',
  },
] as const;

/** Le regole in sette frasi, leggibili in un minuto. */
export function HowToPlay({ onClose }: { onClose: () => void }) {
  return (
    <Overlay labelledBy="howto-title" onClose={onClose} layer="top" size="md" className="howto">
      <header className="howto__head">
        <h2 id="howto-title">Come si gioca</h2>
        <button type="button" className="howto__close" onClick={onClose} aria-label="Chiudi la guida">
          <X size={20} aria-hidden="true" />
        </button>
      </header>
      <ol className="howto__list">
        {STEPS.map(({ icon: Icon, title, text }) => (
          <li key={title}>
            <span className="howto__icon" aria-hidden="true">
              <Icon size={20} />
            </span>
            <div>
              <strong>{title}</strong>
              <p>{text}</p>
            </div>
          </li>
        ))}
      </ol>
      <footer className="howto__foot">
        <button type="button" className="btn btn-primary btn-lg btn-block" onClick={onClose}>
          Ho capito
        </button>
      </footer>
    </Overlay>
  );
}

/** Pulsante che apre la guida. */
export function HowToPlayButton({ className = 'btn btn-secondary' }: { className?: string }) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button type="button" className={className} onClick={() => setOpen(true)}>
        <CircleHelp size={17} aria-hidden="true" /> Come si gioca
      </button>
      {open ? <HowToPlay onClose={() => setOpen(false)} /> : null}
    </>
  );
}
