import { useEffect, useSyncExternalStore } from 'react';
import { AlertTriangle, CloudOff, LoaderCircle, RefreshCw, X } from 'lucide-react';
import { useGameStore, type GameStoreState } from '../store/gameStore';

type BannerKind = 'error' | 'connection';

interface LocalBannerState {
  error: number;
  connection: number;
}

let localBannerState: LocalBannerState = { error: 0, connection: 0 };
const localBannerListeners = new Set<() => void>();

function emitLocalBanner(): void {
  for (const listener of localBannerListeners) listener();
}

function subscribeLocalBanner(listener: () => void): () => void {
  localBannerListeners.add(listener);
  return () => {
    localBannerListeners.delete(listener);
  };
}

function getLocalBannerSnapshot(): LocalBannerState {
  return localBannerState;
}

/** Quanti banner locali (per tipo) sono montati: GlobalOverlays evita i duplicati. */
export function useLocalBannerState(): LocalBannerState {
  return useSyncExternalStore(subscribeLocalBanner, getLocalBannerSnapshot, getLocalBannerSnapshot);
}

function adjustLocalBanner(kind: BannerKind, delta: number): void {
  const next = Math.max(0, localBannerState[kind] + delta);
  if (next === localBannerState[kind]) return;
  localBannerState = { ...localBannerState, [kind]: next };
  emitLocalBanner();
}

function useRegisterLocalBanner(kind: BannerKind): void {
  useEffect(() => {
    adjustLocalBanner(kind, 1);
    return () => adjustLocalBanner(kind, -1);
  }, [kind]);
}

/* -------------------------------------------------------------------------- */
/*                               Banner errore                                */
/* -------------------------------------------------------------------------- */

export function ErrorBanner({ className = '' }: { className?: string }) {
  useRegisterLocalBanner('error');
  const error = useGameStore((s) => s.error);
  const clearError = useGameStore((s) => s.clearError);
  if (!error) return null;
  return (
    <div className={`ui-alert ui-alert--error ${className}`.trim()} role="alert" data-ui-error-banner>
      <AlertTriangle size={18} aria-hidden="true" className="ui-alert__icon" />
      <p className="ui-alert__text">{error.message}</p>
      <button type="button" className="ui-alert__close" onClick={clearError} aria-label="Chiudi messaggio di errore">
        <X size={16} aria-hidden="true" />
      </button>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                           Banner stato connessione                         */
/* -------------------------------------------------------------------------- */

type ConnectionState = GameStoreState['connection'];

const CONNECTION_COPY: Record<Exclude<ConnectionState, 'connected'>, { title: string; text: string }> = {
  connecting: { title: 'Connessione in corso…', text: 'Stiamo aprendo il collegamento con il tavolo di gioco.' },
  reconnecting: { title: 'Riconnessione in corso…', text: 'Collegamento interrotto: stiamo riprendendo la sessione.' },
  offline: { title: 'Sei offline.', text: 'Nessun collegamento al server: controlla la rete e riprova.' },
};

export function ConnectionBannerView({ connection, className = '' }: { connection: ConnectionState; className?: string }) {
  if (connection === 'connected') return null;
  const copy = CONNECTION_COPY[connection];
  const Icon = connection === 'offline' ? CloudOff : connection === 'reconnecting' ? RefreshCw : LoaderCircle;
  return (
    <div className={`ui-alert ui-alert--connection ${className}`.trim()} role="status" aria-live="polite">
      <Icon size={18} aria-hidden="true" className={`ui-alert__icon${connection !== 'offline' ? ' is-spinning' : ''}`} />
      <p className="ui-alert__text">
        <strong>{copy.title}</strong> {copy.text}
      </p>
    </div>
  );
}

export function ConnectionBanner({ className = '' }: { className?: string }) {
  useRegisterLocalBanner('connection');
  const connection = useGameStore((s) => s.connection);
  return <ConnectionBannerView connection={connection} className={className} />;
}
