import { AlertTriangle, X } from 'lucide-react';
import { useGameStore } from '../store/gameStore';
import { ConnectionBannerView, useLocalBannerState } from './Feedback';

/**
 * Overlay globali (errore + stato connessione).
 * Va montato una sola volta vicino alla radice dell'app.
 * Se la schermata corrente mostra già un proprio banner locale, quello globale
 * viene nascosto per evitare messaggi duplicati.
 */
export function GlobalOverlays() {
  const error = useGameStore((s) => s.error);
  const clearError = useGameStore((s) => s.clearError);
  const connection = useGameStore((s) => s.connection);
  const local = useLocalBannerState();

  const showConnection = connection !== 'connected' && local.connection === 0;
  const showError = Boolean(error) && local.error === 0;

  if (!showConnection && !showError) return null;

  return (
    <div className="ui-global-overlays">
      {showConnection ? <ConnectionBannerView connection={connection} /> : null}
      {showError && error ? (
        <div className="ui-alert ui-alert--error ui-toast" role="alert">
          <AlertTriangle size={18} aria-hidden="true" className="ui-alert__icon" />
          <p className="ui-alert__text">{error.message}</p>
          <button type="button" className="ui-alert__close" onClick={clearError} aria-label="Chiudi messaggio di errore">
            <X size={16} aria-hidden="true" />
          </button>
        </div>
      ) : null}
    </div>
  );
}

/** Alias indicato nei contratti di architettura. */
export const UiOverlays = GlobalOverlays;
