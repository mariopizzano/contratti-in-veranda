import { useEffect, useRef, useState, type PointerEvent } from 'react';
import { Dices, LoaderCircle } from 'lucide-react';
import { getStage } from '../stageBridge';

/**
 * Un solo tasto per i dadi: alla pressione salgono vicino allo schermo e si agitano, al rilascio
 * partono. Un clic veloce (o Invio) basta: la scena garantisce comunque una breve scossa.
 */
export function RollButton({
  label,
  loading,
  disabled,
  onRoll,
}: {
  label: string;
  loading: boolean;
  disabled: boolean;
  /** Invia il lancio; false = rifiutato, i dadi tornano al loro posto. */
  onRoll: () => Promise<boolean>;
}) {
  const [held, setHeld] = useState(false);
  const pressed = useRef(false);

  const cancel = (): void => {
    if (!pressed.current) return;
    pressed.current = false;
    setHeld(false);
    getStage()?.shakeDice(false);
  };
  const launch = (): void => {
    pressed.current = false;
    setHeld(false);
    void onRoll().then(
      (ok) => {
        if (!ok) getStage()?.shakeDice(false);
      },
      () => getStage()?.shakeDice(false),
    );
  };

  // Turno finito o vista cambiata mentre si tiene premuto: niente dadi sospesi a mezz'aria.
  const cancelRef = useRef(cancel);
  cancelRef.current = cancel;
  useEffect(() => () => cancelRef.current(), []);

  const inside = (e: PointerEvent<HTMLButtonElement>): boolean => {
    const r = e.currentTarget.getBoundingClientRect();
    return e.clientX >= r.left - 12 && e.clientX <= r.right + 12 && e.clientY >= r.top - 12 && e.clientY <= r.bottom + 12;
  };

  return (
    <button
      type="button"
      className={`btn btn-primary btn-lg dock-primary dock-roll${held ? ' is-shaking' : ''}`}
      disabled={disabled}
      title="Tieni premuto per agitare i dadi, rilascia per lanciarli"
      onPointerDown={(e) => {
        if (disabled || e.button !== 0) return;
        pressed.current = true;
        setHeld(true);
        e.currentTarget.setPointerCapture?.(e.pointerId);
        getStage()?.shakeDice(true);
      }}
      onPointerUp={(e) => {
        // Il lancio parte già qui: dopo una pressione lunga alcuni browser touch non inviano il click.
        if (!pressed.current) return;
        if (inside(e)) launch();
        else cancel();
      }}
      onPointerCancel={cancel}
      onContextMenu={(e) => e.preventDefault()}
      onClick={(e) => {
        // Clic da tastiera o tecnologie assistive (detail 0): quello del puntatore è già stato gestito.
        if (e.detail === 0) launch();
      }}
    >
      {loading ? (
        <LoaderCircle size={18} className="is-spinning" aria-hidden="true" />
      ) : (
        <Dices size={18} aria-hidden="true" />
      )}
      {held ? 'Rilascia per lanciare' : label}
    </button>
  );
}
