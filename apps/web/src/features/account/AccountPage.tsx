import { useCallback, useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import type { AccountStats, MatchPlayerSummary, MatchSummary } from '@monopoly/protocol';
import { useGameStore } from '../../store/gameStore';
import './account.css';

/* -------------------------------------------------------------------------- */
/*                              Utility e formattazione                       */
/* -------------------------------------------------------------------------- */

const EMAIL_RE = /^[^\s@]+@[^\s@]+\.[^\s@]{2,}$/;

function isRecord(value: unknown): value is Record<string, unknown> {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function isFiniteNumber(value: unknown): value is number {
  return typeof value === 'number' && Number.isFinite(value);
}

function isAccountStats(value: unknown): value is AccountStats {
  if (!isRecord(value)) return false;
  if (!isFiniteNumber(value.matches) || !isFiniteNumber(value.wins) || !isFiniteNumber(value.winRate)) return false;
  if (!Array.isArray(value.recentMatches)) return false;
  return value.recentMatches.every(
    (m) => isRecord(m) && typeof m.id === 'string' && typeof m.themeId === 'string' && isFiniteNumber(m.finishedAt) && Array.isArray(m.players),
  );
}

function formatNumber(value: number): string {
  if (!Number.isFinite(value)) return '0';
  try {
    return new Intl.NumberFormat('it-IT').format(Math.round(value));
  } catch {
    return String(Math.round(value));
  }
}

function formatPercent(rate: number): string {
  const safe = Number.isFinite(rate) ? Math.min(1, Math.max(0, rate)) : 0;
  const pct = safe * 100;
  try {
    return `${new Intl.NumberFormat('it-IT', { maximumFractionDigits: 1 }).format(pct)}%`;
  } catch {
    return `${Math.round(pct)}%`;
  }
}

function formatDateTime(ms: number): string {
  if (!Number.isFinite(ms) || ms <= 0) return '—';
  try {
    return new Intl.DateTimeFormat('it-IT', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
      hour: '2-digit',
      minute: '2-digit',
    }).format(new Date(ms));
  } catch {
    return '—';
  }
}

function isoOrUndefined(ms: number): string | undefined {
  if (!Number.isFinite(ms) || ms <= 0) return undefined;
  try {
    return new Date(ms).toISOString();
  } catch {
    return undefined;
  }
}

function shortPlayerId(playerId: string): string {
  return playerId.length > 8 ? playerId.slice(0, 8) : playerId;
}

function providerLabel(provider: 'email' | 'google'): string {
  return provider === 'google' ? 'Google' : 'Email';
}

function errorTextForParam(error: string): string {
  switch (error) {
    case 'invalid_token':
      return 'Il link di accesso non è valido oppure è già stato usato o è scaduto. Richiedine uno nuovo.';
    case 'oauth_failed':
      return 'Accesso con Google non riuscito. Riprova oppure usa il link via email.';
    case 'accounts_disabled':
      return 'Gli account non sono attivi su questo server: puoi comunque giocare in modalità ospite.';
    case 'accounts_unavailable':
      return 'Il servizio account è temporaneamente non disponibile. Riprova tra poco.';
    default:
      return 'Accesso non riuscito. Riprova.';
  }
}

function magicLinkErrorMessage(code: string, status: number): string {
  switch (code) {
    case 'invalid_email':
      return 'L’indirizzo email non è valido. Controlla e riprova.';
    case 'rate_limited':
      return 'Hai richiesto troppi link di accesso. Attendi qualche minuto e riprova.';
    case 'email_not_configured':
      return 'L’invio delle email non è configurato su questo server. Puoi accedere con Google oppure giocare in modalità ospite.';
    case 'email_send_failed':
      return 'Non è stato possibile inviare l’email. Riprova tra qualche minuto.';
    case 'accounts_disabled':
      return 'Gli account non sono attivi su questo server: puoi comunque giocare in modalità ospite.';
    case 'accounts_unavailable':
      return 'Il servizio account è temporaneamente non disponibile. Riprova tra poco.';
    default:
      break;
  }
  if (status === 429) return 'Hai richiesto troppi link di accesso. Attendi qualche minuto e riprova.';
  if (status === 503) return 'Il servizio account non è disponibile in questo momento. Riprova tra poco.';
  return 'Non è stato possibile inviare il link di accesso. Riprova tra poco.';
}

function logoutErrorMessage(code: string): string {
  if (code === 'accounts_unavailable') {
    return 'Il servizio account non ha confermato l’uscita perché non è raggiungibile. La sessione locale è stata comunque rimossa.';
  }
  if (code === 'accounts_disabled') {
    return 'Gli account non sono attivi su questo server.';
  }
  return 'Non è stato possibile uscire dall’account. Riprova tra poco.';
}

/* -------------------------------------------------------------------------- */
/*                                  Icone                                     */
/* -------------------------------------------------------------------------- */

function GoogleIcon() {
  return (
    <svg className="account-google-icon" viewBox="0 0 24 24" width="18" height="18" aria-hidden="true" focusable="false">
      <path fill="#4285F4" d="M23.5 12.27c0-.85-.08-1.67-.22-2.45H12v4.64h6.46a5.53 5.53 0 0 1-2.4 3.62v3.01h3.88c2.27-2.09 3.56-5.17 3.56-8.82Z" />
      <path fill="#34A853" d="M12 24c3.24 0 5.96-1.07 7.94-2.91l-3.88-3.01c-1.08.72-2.45 1.15-4.06 1.15-3.13 0-5.78-2.11-6.73-4.96H1.26v3.09A12 12 0 0 0 12 24Z" />
      <path fill="#FBBC05" d="M5.27 14.27a7.2 7.2 0 0 1 0-4.54V6.64H1.26a12 12 0 0 0 0 10.72l4.01-3.09Z" />
      <path fill="#EA4335" d="M12 4.77c1.76 0 3.34.61 4.59 1.8l3.44-3.44C17.95 1.19 15.24 0 12 0A12 12 0 0 0 1.26 6.64l4.01 3.09C6.22 6.88 8.87 4.77 12 4.77Z" />
    </svg>
  );
}

function Spinner({ label }: { label?: string }) {
  return (
    <span className="account-spinner" role={label ? 'status' : undefined} aria-label={label} aria-hidden={label ? undefined : true}>
      <span className="account-spinner__ring" />
    </span>
  );
}

function LockIcon() {
  return (
    <svg viewBox="0 0 24 24" width="15" height="15" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <rect x="4" y="11" width="16" height="10" rx="2.5" />
      <path d="M8 11V8a4 4 0 0 1 8 0v3" />
    </svg>
  );
}

function ArrowLeftIcon() {
  return (
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true" focusable="false">
      <path d="M19 12H5" />
      <path d="m11 18-6-6 6-6" />
    </svg>
  );
}

function CrownIcon() {
  return (
    <svg viewBox="0 0 24 24" width="14" height="14" fill="currentColor" aria-hidden="true" focusable="false">
      <path d="M3 8.5 7.2 12 12 5l4.8 7L21 8.5l-1.6 9.2a1 1 0 0 1-1 .8H5.6a1 1 0 0 1-1-.8L3 8.5Z" />
    </svg>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Componenti interni                            */
/* -------------------------------------------------------------------------- */

function InfoRow({ icon, title, children }: { icon: ReactNode; title: string; children: ReactNode }) {
  return (
    <li className="account-info__row">
      <span className="account-info__icon" aria-hidden="true">
        {icon}
      </span>
      <span className="account-info__text">
        <strong>{title}</strong> {children}
      </span>
    </li>
  );
}

function NoticeBanner({ notice, onDismiss }: { notice: { kind: 'success' | 'error' | 'info'; text: string }; onDismiss: () => void }) {
  const isError = notice.kind === 'error';
  return (
    <div
      className={`account-notice account-notice--${notice.kind}`}
      role={isError ? 'alert' : 'status'}
      aria-live={isError ? 'assertive' : 'polite'}
    >
      <span className="account-notice__mark" aria-hidden="true">
        {isError ? '!' : notice.kind === 'success' ? '✓' : 'i'}
      </span>
      <p className="account-notice__text">{notice.text}</p>
      <button type="button" className="account-notice__close" onClick={onDismiss} aria-label="Chiudi avviso">
        ×
      </button>
    </div>
  );
}

function IdentityCard({
  sessionName,
  playerId,
  account,
}: {
  sessionName: string | null;
  playerId: string | null;
  account: { email: string; displayName: string | null; avatarUrl: string | null; provider: 'email' | 'google' } | null;
}) {
  const monogramSource = account?.displayName || account?.email || sessionName || '?';
  const monogram = monogramSource.trim().charAt(0).toUpperCase() || '?';
  const [avatarBroken, setAvatarBroken] = useState(false);
  useEffect(() => {
    setAvatarBroken(false);
  }, [account?.avatarUrl]);

  return (
    <section className="account-card account-identity" aria-labelledby="account-identity-title">
      <div className="account-identity__avatar" aria-hidden="true">
        {account?.avatarUrl && !avatarBroken ? (
          <img src={account.avatarUrl} alt="" referrerPolicy="no-referrer" onError={() => setAvatarBroken(true)} />
        ) : (
          <span>{monogram}</span>
        )}
      </div>
      <div className="account-identity__body">
        <p className="account-eyebrow">Profilo giocatore</p>
        <h1 id="account-identity-title" className="account-identity__name">
          {sessionName ?? 'Ospite'}
        </h1>
        <div className="account-identity__chips">
          <span className="account-chip account-chip--id" title={playerId ?? undefined}>
            ID <span className="account-mono">{playerId ? shortPlayerId(playerId) : '········'}</span>
          </span>
          {account ? (
            <span className="account-chip account-chip--linked">
              <span className="account-chip__dot" aria-hidden="true" />
              Account collegato
            </span>
          ) : (
            <span className="account-chip account-chip--guest">
              <span className="account-chip__dot" aria-hidden="true" />
              Modalità ospite
            </span>
          )}
        </div>
        <p className="account-identity__hint">
          {account
            ? `Accesso con ${providerLabel(account.provider)} · ${account.email}`
            : 'Stai giocando come ospite: il nome e l’ID restano quelli della sessione corrente. Collega un account per salvare lo storico delle partite.'}
        </p>
      </div>
    </section>
  );
}

function LoginPanel({ onSubmit, email, setEmail, formState }: {
  onSubmit: (event: FormEvent<HTMLFormElement>) => void;
  email: string;
  setEmail: (value: string) => void;
  formState: {
    status: 'idle' | 'submitting' | 'sent' | 'error';
    message: string | null;
    devLink: string | null;
    fieldError: string | null;
  };
}) {
  const submitting = formState.status === 'submitting';
  const invalid = formState.fieldError !== null;
  return (
    <section className="account-card account-login" aria-labelledby="account-login-title">
      <p className="account-eyebrow">Accesso</p>
      <h2 id="account-login-title" className="account-card__title">
        Collega il tuo storico
      </h2>
      <p className="account-lead">
        Entra senza password: ti inviamo un link monouso via email, valido 15 minuti. In alternativa accedi con il tuo
        account Google. La sessione ospite e le stanze a cui partecipi restano le stesse.
      </p>

      <form className="account-form" onSubmit={onSubmit} noValidate aria-describedby="account-email-help">
        <label className="account-label" htmlFor="account-email">
          Indirizzo email
        </label>
        <div className="account-form__row">
          <input
            id="account-email"
            name="email"
            type="email"
            className={`account-input${invalid ? ' account-input--invalid' : ''}`}
            placeholder="nome@esempio.it"
            autoComplete="email"
            inputMode="email"
            spellCheck={false}
            autoCapitalize="none"
            value={email}
            onChange={(event) => setEmail(event.target.value)}
            disabled={submitting}
            aria-invalid={invalid}
            aria-describedby={`account-email-help${invalid ? ' account-email-error' : ''}`}
            required
          />
          <button type="submit" className="account-btn account-btn--primary" disabled={submitting}>
            {submitting ? (
              <>
                <Spinner /> Invio in corso…
              </>
            ) : formState.status === 'sent' ? (
              'Invia di nuovo il link'
            ) : (
              'Invia link di accesso'
            )}
          </button>
        </div>
        <p id="account-email-help" className="account-help">
          Nessuna password. Per proteggere la tua casella, puoi richiedere al massimo 3 link ogni 15 minuti.
        </p>
        {formState.fieldError && (
          <p id="account-email-error" className="account-field-error" role="alert">
            {formState.fieldError}
          </p>
        )}
      </form>

      <div className="account-form__feedback" role="status" aria-live="polite">
        {formState.message && (
          <div className={`account-inline-msg account-inline-msg--${formState.status === 'sent' ? 'success' : 'error'}`}>
            <span className="account-inline-msg__mark" aria-hidden="true">
              {formState.status === 'sent' ? '✓' : '!'}
            </span>
            <div className="account-inline-msg__body">
              <p>{formState.message}</p>
              {formState.devLink && (
                <a className="account-devlink" href={formState.devLink}>
                  Apri il link di accesso di sviluppo →
                </a>
              )}
            </div>
          </div>
        )}
      </div>

      <div className="account-divider" role="separator" aria-label="oppure">
        <span>oppure</span>
      </div>

      <a className="account-btn account-btn--google" href="/api/auth/google">
        <GoogleIcon />
        Continua con Google
      </a>

      <p className="account-privacy">
        <LockIcon />
        <span>Il tuo indirizzo email non è mai mostrato agli altri giocatori: in stanza vedono solo il tuo nome.</span>
      </p>
    </section>
  );
}

function PlayerFigures({ player, isMe }: { player: MatchPlayerSummary; isMe: boolean }) {
  return (
    <li className={`account-match__player${player.winner ? ' is-winner' : ''}${isMe ? ' is-me' : ''}`}>
      <span className="account-match__player-name">
        {player.winner && (
          <span className="account-match__crown" aria-label="Vincitore">
            <CrownIcon />
          </span>
        )}
        <span className="account-match__player-label">{player.name}</span>
        {isMe && <span className="account-you">tu</span>}
      </span>
      <span className="account-match__figures">
        <span className="account-match__worth" title="Patrimonio netto">
          M {formatNumber(player.netWorth)}
        </span>
        <span className="account-match__cash" title="Liquidità">
          contanti M {formatNumber(player.cash)}
        </span>
      </span>
    </li>
  );
}

function MatchItem({ match, myPlayerId }: { match: MatchSummary; myPlayerId: string | null }) {
  const mine = myPlayerId ? match.players.find((player) => player.playerId === myPlayerId) : undefined;
  const outcome = mine ? (mine.winner ? 'win' : 'loss') : null;
  const winner = match.players.find((player) => player.winner) ?? null;
  const themeLabel = match.themeId === 'cc' ? 'CC Edition' : 'Classico';
  const players = [...match.players].sort((a, b) => Number(b.winner) - Number(a.winner) || b.netWorth - a.netWorth);
  const iso = isoOrUndefined(match.finishedAt);

  return (
    <li className="account-match">
      <div className="account-match__head">
        <div className="account-match__meta">
          <p className="account-match__theme">
            {themeLabel}
            <span aria-hidden="true"> · </span>
            <time dateTime={iso}>{formatDateTime(match.finishedAt)}</time>
          </p>
          <p className="account-match__result">
            {winner ? (
              <>
                Ha vinto <strong>{winner.playerId === myPlayerId ? 'tu' : winner.name}</strong>
              </>
            ) : (
              'Partita conclusa'
            )}
          </p>
        </div>
        {outcome && (
          <span className={`account-outcome account-outcome--${outcome}`}>
            {outcome === 'win' ? 'Vittoria' : 'Sconfitta'}
          </span>
        )}
      </div>
      <ul className="account-match__players">
        {players.map((player) => (
          <PlayerFigures key={player.playerId} player={player} isMe={player.playerId === myPlayerId} />
        ))}
      </ul>
    </li>
  );
}

function StatsSkeleton() {
  return (
    <div className="account-stats-skeleton" role="status" aria-live="polite">
      <span className="account-stats-skeleton__spinner">
        <Spinner />
      </span>
      <span>Caricamento delle statistiche…</span>
    </div>
  );
}

function Dashboard({
  accountEmail,
  statsState,
  onRetry,
  onLogout,
  onDismissNotice,
  loggingOut,
  myPlayerId,
  notice,
}: {
  accountEmail: string;
  statsState: { status: 'loading' | 'ready' | 'error'; stats: AccountStats | null; message: string | null };
  onRetry: () => void;
  onLogout: () => void;
  onDismissNotice: () => void;
  loggingOut: boolean;
  myPlayerId: string | null;
  notice: { kind: 'success' | 'error' | 'info'; text: string } | null;
}) {
  const stats = statsState.stats;
  return (
    <>
      {notice && <NoticeBanner notice={notice} onDismiss={onDismissNotice} />}
      <section className="account-card account-dashboard" aria-labelledby="account-dashboard-title">
        <div className="account-dashboard__head">
          <div>
            <p className="account-eyebrow">Storico partite</p>
            <h2 id="account-dashboard-title" className="account-card__title">
              Le tue statistiche
            </h2>
          </div>
          <button
            type="button"
            className="account-btn account-btn--subtle"
            onClick={onRetry}
            disabled={statsState.status === 'loading'}
          >
            Aggiorna
          </button>
        </div>
        <p className="account-lead account-lead--tight">
          Partite concluse registrate per <strong>{accountEmail}</strong>. Lo storico include anche le partite giocate come
          ospite prima di collegare l’account.
        </p>

        {statsState.status === 'loading' && !stats && <StatsSkeleton />}

        {statsState.status === 'error' && (
          <div className="account-error" role="alert">
            <span className="account-error__mark" aria-hidden="true">
              !
            </span>
            <div className="account-error__body">
              <p>{statsState.message ?? 'Impossibile caricare le statistiche.'}</p>
              <button type="button" className="account-btn account-btn--subtle" onClick={onRetry}>
                Riprova
              </button>
            </div>
          </div>
        )}

        {stats && (
          <>
            {statsState.status === 'loading' && (
              <p className="account-refreshing" role="status" aria-live="polite">
                <Spinner /> Aggiornamento statistiche…
              </p>
            )}
            <dl className="account-stats" aria-label="Riepilogo statistiche">
              <div className="account-stat">
                <dt>Partite giocate</dt>
                <dd>{formatNumber(stats.matches)}</dd>
              </div>
              <div className="account-stat account-stat--wins">
                <dt>Vittorie</dt>
                <dd>{formatNumber(stats.wins)}</dd>
              </div>
              <div className="account-stat account-stat--rate">
                <dt>Percentuale di vittoria</dt>
                <dd>{formatPercent(stats.winRate)}</dd>
              </div>
            </dl>

            <div className="account-recent">
              <div className="account-recent__head">
                <h3 className="account-recent__title">Ultime partite</h3>
                <span className="account-recent__count">
                  {stats.recentMatches.length === 0
                    ? 'Nessuna partita'
                    : `${stats.recentMatches.length} ${stats.recentMatches.length === 1 ? 'partita' : 'partite'}`}
                </span>
              </div>

              {stats.recentMatches.length === 0 ? (
                <div className="account-empty">
                  <span className="account-empty__mark" aria-hidden="true">
                    ♜
                  </span>
                  <p className="account-empty__title">Lo storico è ancora vuoto</p>
                  <p className="account-empty__text">
                    Gioca e concludi una partita: il risultato comparirà qui con patrimonio, vincitore e piazzamenti.
                  </p>
                  <Link to="/" className="account-btn account-btn--primary">
                    Vai al gioco
                  </Link>
                </div>
              ) : (
                <ol className="account-matches" aria-label="Ultime partite giocate">
                  {stats.recentMatches.map((match) => (
                    <MatchItem key={match.id} match={match} myPlayerId={myPlayerId} />
                  ))}
                </ol>
              )}
            </div>
          </>
        )}

        <div className="account-dashboard__footer">
          <button type="button" className="account-btn account-btn--danger" onClick={onLogout} disabled={loggingOut}>
            {loggingOut ? (
              <>
                <Spinner /> Uscita in corso…
              </>
            ) : (
              'Esci dall’account'
            )}
          </button>
          <p className="account-dashboard__footer-note">
            Uscendo dall’account la sessione ospite resta attiva: puoi continuare a giocare con lo stesso nome e ID.
          </p>
        </div>
      </section>
    </>
  );
}

/* -------------------------------------------------------------------------- */
/*                                 AccountPage                                */
/* -------------------------------------------------------------------------- */

type Notice = { kind: 'success' | 'error' | 'info'; text: string };

type StatsState = { status: 'idle' | 'loading' | 'ready' | 'error'; stats: AccountStats | null; message: string | null };

type FormState = {
  status: 'idle' | 'submitting' | 'sent' | 'error';
  message: string | null;
  devLink: string | null;
  fieldError: string | null;
};

const IDLE_FORM: FormState = { status: 'idle', message: null, devLink: null, fieldError: null };

/**
 * Pagina `/account`: sessione corrente, accesso (magic link / Google), statistiche
 * e storico delle ultime partite, logout. Nessuna dipendenza da A9: solo store,
 * react-router-dom e CSS proprio (`account.css`).
 */
export function AccountPage() {
  const session = useGameStore((s) => s.session);
  const connect = useGameStore((s) => s.connect);
  const refreshSession = useGameStore((s) => s.refreshSession);
  const navigate = useNavigate();
  const [searchParams] = useSearchParams();

  const account = session?.account ?? null;
  const accountId = account?.id ?? null;
  const playerId = session?.playerId ?? null;

  const [notice, setNotice] = useState<Notice | null>(() => {
    const err = searchParams.get('error');
    return err ? { kind: 'error', text: errorTextForParam(err) } : null;
  });
  const [sessionSyncing, setSessionSyncing] = useState<boolean>(
    () => searchParams.get('linked') === '1' && useGameStore.getState().session?.account == null,
  );
  const [sessionChecked, setSessionChecked] = useState<boolean>(() => useGameStore.getState().session !== null);

  /* --------------------------- sessione e redirect ------------------------ */

  const initialQueryRef = useRef<{ linked: boolean; error: string | null }>({
    linked: searchParams.get('linked') === '1',
    error: searchParams.get('error'),
  });

  useEffect(() => {
    const state = useGameStore.getState();
    if (state.connection === 'offline') connect();
    const { linked, error } = initialQueryRef.current;
    let cancelled = false;

    const sync = async (): Promise<void> => {
      if (linked) setSessionSyncing(true);
      await refreshSession();
      if (cancelled) return;
      setSessionChecked(true);
      if (linked) {
        setSessionSyncing(false);
        const fresh = useGameStore.getState().session;
        if (fresh?.account) {
          setNotice({
            kind: 'success',
            text: 'Account collegato! Da ora le partite concluse vengono salvate nel tuo storico.',
          });
        } else {
          setNotice({
            kind: 'error',
            text: 'Accesso non completato: il cookie dell’account non è stato accettato dal browser. Riprova.',
          });
        }
      }
    };
    void sync();

    // Pulisce i parametri di redirect (linked/error) per non ripetere l'azione al refresh.
    if (linked || error) navigate('/account', { replace: true });
    return () => {
      cancelled = true;
    };
    // Eseguito una sola volta al montaggio: i parametri iniziali sono in initialQueryRef.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  /* ------------------------------ statistiche ----------------------------- */

  const [statsState, setStatsState] = useState<StatsState>({ status: 'idle', stats: null, message: null });
  const [statsReloadKey, setStatsReloadKey] = useState(0);

  useEffect(() => {
    if (!accountId) {
      setStatsState({ status: 'idle', stats: null, message: null });
      return;
    }
    const controller = new AbortController();
    setStatsState((previous) => ({
      status: 'loading',
      stats: previous.stats,
      message: null,
    }));

    const load = async (): Promise<void> => {
      try {
        const res = await fetch('/api/account/stats', {
          method: 'GET',
          credentials: 'include',
          headers: { accept: 'application/json' },
          signal: controller.signal,
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        if (controller.signal.aborted) return;

        if (res.ok) {
          if (isAccountStats(body)) {
            setStatsState({ status: 'ready', stats: body, message: null });
          } else {
            setStatsState({ status: 'error', stats: null, message: 'Risposta del server non valida. Riprova.' });
          }
          return;
        }

        const code = isRecord(body) && typeof body.code === 'string' ? body.code : '';
        if (res.status === 401) {
          setStatsState({ status: 'idle', stats: null, message: null });
          setNotice({
            kind: 'info',
            text: 'La sessione account è scaduta. Accedi di nuovo per vedere le statistiche.',
          });
          await refreshSession();
          return;
        }
        let message = 'Impossibile caricare le statistiche. Riprova tra poco.';
        if (code === 'accounts_disabled') {
          message = 'Gli account non sono attivi su questo server: puoi comunque giocare in modalità ospite.';
        } else if (code === 'accounts_unavailable' || res.status === 503) {
          message = 'Il servizio statistiche è temporaneamente non disponibile. Riprova tra poco.';
        }
        setStatsState({ status: 'error', stats: null, message });
      } catch (err) {
        if (controller.signal.aborted) return;
        if (err instanceof DOMException && err.name === 'AbortError') return;
        setStatsState({
          status: 'error',
          stats: null,
          message: 'Impossibile contattare il server. Controlla la connessione e riprova.',
        });
      }
    };
    void load();
    return () => controller.abort();
  }, [accountId, statsReloadKey, refreshSession]);

  const retryStats = useCallback(() => {
    setStatsReloadKey((key) => key + 1);
  }, []);

  /* ------------------------------ magic link ------------------------------ */

  const [email, setEmail] = useState('');
  const [formState, setFormState] = useState<FormState>(IDLE_FORM);

  const handleEmailChange = useCallback((value: string) => {
    setEmail(value);
    setFormState((previous) => {
      if (previous.status === 'idle' || previous.status === 'submitting') return previous;
      // Modificando l'email si azzerano messaggi e link di sviluppo del tentativo precedente.
      return IDLE_FORM;
    });
  }, []);

  const handleMagicLinkSubmit = useCallback(
    async (event: FormEvent<HTMLFormElement>) => {
      event.preventDefault();
      if (formState.status === 'submitting') return;
      const value = email.trim();
      if (!EMAIL_RE.test(value)) {
        setFormState({
          status: 'error',
          fieldError: 'Inserisci un indirizzo email valido (es. nome@dominio.it).',
          message: null,
          devLink: null,
        });
        return;
      }
      setFormState({ status: 'submitting', fieldError: null, message: null, devLink: null });
      try {
        const res = await fetch('/api/auth/magic-link', {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json', accept: 'application/json' },
          body: JSON.stringify({ email: value }),
        });
        let body: unknown = null;
        try {
          body = await res.json();
        } catch {
          body = null;
        }
        const record = isRecord(body) ? body : {};
        if (res.ok && record.ok === true) {
          const devLink = typeof record.devLink === 'string' && record.devLink.length > 0 ? record.devLink : null;
          setFormState({
            status: 'sent',
            fieldError: null,
            devLink,
            message: devLink
              ? 'Modalità sviluppo: l’invio email non è configurato, quindi il link di accesso è disponibile qui sotto.'
              : 'Richiesta inviata! Se l’indirizzo è registrato o utilizzabile, riceverai a breve un’email con il link di accesso. Controlla anche la cartella spam.',
          });
          return;
        }
        const code = typeof record.code === 'string' ? record.code : '';
        setFormState({
          status: 'error',
          devLink: null,
          message: magicLinkErrorMessage(code, res.status),
          fieldError: code === 'invalid_email' ? 'Inserisci un indirizzo email valido (es. nome@dominio.it).' : null,
        });
      } catch {
        setFormState({
          status: 'error',
          devLink: null,
          fieldError: null,
          message: 'Impossibile contattare il server. Controlla la connessione e riprova.',
        });
      }
    },
    [email, formState.status],
  );

  /* -------------------------------- logout -------------------------------- */

  const [loggingOut, setLoggingOut] = useState(false);

  const handleLogout = useCallback(async () => {
    if (loggingOut) return;
    setLoggingOut(true);
    try {
      const res = await fetch('/api/auth/logout', {
        method: 'POST',
        credentials: 'include',
        headers: { accept: 'application/json' },
      });
      let body: unknown = null;
      try {
        body = await res.json();
      } catch {
        body = null;
      }
      const code = isRecord(body) && typeof body.code === 'string' ? body.code : '';
      if (!res.ok) {
        await refreshSession();
        const stillLogged = Boolean(useGameStore.getState().session?.account);
        if (!stillLogged) {
          setNotice({ kind: 'info', text: logoutErrorMessage(code) });
        } else {
          setNotice({
            kind: 'error',
            text: 'Non è stato possibile uscire dall’account. Controlla la connessione e riprova.',
          });
        }
        return;
      }
      await refreshSession();
      setStatsState({ status: 'idle', stats: null, message: null });
      setFormState(IDLE_FORM);
      setNotice({
        kind: 'success',
        text: 'Sei uscito dall’account. La sessione ospite resta attiva: puoi continuare a giocare.',
      });
    } catch {
      setNotice({
        kind: 'error',
        text: 'Impossibile contattare il server per uscire dall’account. Riprova tra poco.',
      });
    } finally {
      setLoggingOut(false);
    }
  }, [loggingOut, refreshSession]);

  /* --------------------------------- render ------------------------------- */

  const syncing = !sessionChecked || sessionSyncing;
  const dashboardNotice = account ? notice : null;

  return (
    <div className="account-page">
      <div className="account-backdrop" aria-hidden="true">
        <span className="account-backdrop__glow account-backdrop__glow--one" />
        <span className="account-backdrop__glow account-backdrop__glow--two" />
      </div>

      <div className="account-shell">
        <header className="account-topbar">
          <Link to="/" className="account-brand" aria-label="Monopoly 3D — Torna al gioco">
            <span className="account-brand__mark" aria-hidden="true">
              M
            </span>
            <span className="account-brand__text">
              <span className="account-brand__name">Monopoly 3D</span>
              <span className="account-brand__sub">Account &amp; Storico</span>
            </span>
          </Link>
          <Link to="/" className="account-btn account-btn--ghost account-backlink">
            <ArrowLeftIcon />
            Torna al gioco
          </Link>
        </header>

        <main className="account-grid">
          <div className="account-col account-col--side">
            <IdentityCard sessionName={session?.name ?? null} playerId={playerId} account={account} />

            <section className="account-card account-info" aria-labelledby="account-info-title">
              <p className="account-eyebrow">Come funziona</p>
              <h2 id="account-info-title" className="account-info__title">
                Un account, tutto lo storico
              </h2>
              <ul className="account-info__list">
                <InfoRow icon="✉" title="Link monouso.">
                  Il link via email vale 15 minuti e funziona una sola volta; puoi richiederne al massimo 3 ogni 15 minuti.
                </InfoRow>
                <InfoRow icon="♛" title="Vittorie e piazzamenti.">
                  A fine partita saldiamo il risultato: partite giocate, vittorie, percentuale e ultime 10 sfide.
                </InfoRow>
                <InfoRow icon="♜" title="Ospite quando vuoi.">
                  Senza account giochi comunque. Quando ne colleghi uno, anche le partite già giocate da ospite entrano nello storico.
                </InfoRow>
                <InfoRow icon={<LockIcon />} title="Email privata.">
                  L’indirizzo email resta visibile solo a te: nelle stanze gli altri vedono soltanto il tuo nome.
                </InfoRow>
              </ul>
            </section>
          </div>

          <div className="account-col account-col--main">
            {!account && notice && <NoticeBanner notice={notice} onDismiss={() => setNotice(null)} />}

            {syncing && !account ? (
              <section className="account-card account-syncing" role="status" aria-live="polite">
                <Spinner />
                <div>
                  <p className="account-syncing__title">Sincronizzazione della sessione…</p>
                  <p className="account-syncing__text">Recupero delle informazioni del giocatore e dell’account collegato.</p>
                </div>
              </section>
            ) : account ? (
              <Dashboard
                accountEmail={account.email}
                statsState={{
                  status: statsState.status === 'idle' ? 'loading' : statsState.status,
                  stats: statsState.stats,
                  message: statsState.message,
                }}
                onRetry={retryStats}
                onLogout={() => void handleLogout()}
                onDismissNotice={() => setNotice(null)}
                loggingOut={loggingOut}
                myPlayerId={playerId}
                notice={dashboardNotice}
              />
            ) : (
              <LoginPanel
                onSubmit={(event) => void handleMagicLinkSubmit(event)}
                email={email}
                setEmail={handleEmailChange}
                formState={formState}
              />
            )}
          </div>
        </main>

        <footer className="account-footer">
          <p>
            Monopoly 3D — Fan Edition · Progetto fan privato non commerciale, non affiliato né sponsorizzato da Hasbro.
          </p>
        </footer>
      </div>
    </div>
  );
}
