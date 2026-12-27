import { useEffect, useRef, useState, type FormEvent, type ReactNode } from 'react';
import { Link, useNavigate } from 'react-router-dom';
import {
  ArrowRight,
  ArrowUpRight,
  ChevronDown,
  CircleUser,
  DoorOpen,
  LoaderCircle,
  SlidersHorizontal,
} from 'lucide-react';
import { DEFAULT_ROOM_SETTINGS, type RoomSettings, type TokenId } from '@monopoly/protocol';
import { THEMES } from '@monopoly/themes';
import { useGameStore } from '../store/gameStore';
import { BrandLink } from './Brand';
import { ConnectionBanner, ErrorBanner } from './Feedback';
import { Field } from './controls';
import { HowToPlayButton } from './HowToPlay';
import { TokenPicker } from './TokenPicker';
import { DurationField, RoomRulesFields, ThemeChooser } from './OptionsFields';
import {
  DEFAULT_DISCLAIMER,
  PLAYER_COUNT_OPTIONS,
  STARTING_CASH_OPTIONS,
  chosenName,
  cleanName,
  currencyOf,
  formatMoney,
  getThemeSafe,
  isCompleteCode,
  nameError,
  normalizeCode,
  optionsWithCurrent,
} from './theme';

export interface HomeScreenProps {
  /** Slot opzionale per il box account (A10) nella barra superiore. */
  accountSlot?: ReactNode;
}

function extractCode(raw: string): string {
  // Incolla anche un link completo "https://.../r/ABCDEF".
  const match = raw.match(/\/r\/([A-Za-z0-9]{6})/);
  if (match) return normalizeCode(match[1]);
  return normalizeCode(raw);
}

function reportUnexpectedStoreError(fallback: string): void {
  if (!useGameStore.getState().error) {
    useGameStore.setState({ error: { code: 'CONNECTION_ERROR', message: fallback } });
  }
}

export function HomeScreen({ accountSlot }: HomeScreenProps) {
  const session = useGameStore((s) => s.session);
  const room = useGameStore((s) => s.room);
  const connection = useGameStore((s) => s.connection);
  const connect = useGameStore((s) => s.connect);
  const createRoom = useGameStore((s) => s.createRoom);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const clearError = useGameStore((s) => s.clearError);
  const navigate = useNavigate();

  /* ------------------------------ connessione ----------------------------- */
  useEffect(() => {
    connect();
  }, [connect]);

  // Appena la stanza esiste nello store (dopo creazione o ingresso) si entra.
  useEffect(() => {
    if (room?.code) navigate(`/r/${room.code}`, { replace: true });
  }, [room?.code, navigate]);

  /** Su telefono si mostra un modulo alla volta. */
  const [mode, setMode] = useState<'create' | 'join'>('create');

  /* ------------------------------ creazione ------------------------------- */
  const [createName, setCreateName] = useState(chosenName(session?.name));
  const createNameTouched = useRef(false);
  const createNameRef = useRef<HTMLInputElement>(null);
  const [createToken, setCreateToken] = useState<TokenId>('tophat');
  const [settings, setSettings] = useState<RoomSettings>(() => ({ ...DEFAULT_ROOM_SETTINGS }));
  const [creating, setCreating] = useState(false);
  const creatingRef = useRef(false);
  const [createAttempted, setCreateAttempted] = useState(false);

  useEffect(() => {
    if (!createNameTouched.current && session?.name) setCreateName(chosenName(session.name));
  }, [session?.name]);

  const patchSettings = (patch: Partial<RoomSettings>) => {
    setSettings((prev) => ({ ...prev, ...patch }));
  };

  const createTheme = getThemeSafe(settings.themeId);
  const createCurrency = currencyOf(createTheme);
  const createNameError = createAttempted ? nameError(createName) : null;

  const handleCreate = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (creatingRef.current) return;
    setCreateAttempted(true);
    const cleaned = cleanName(createName);
    if (nameError(cleaned)) {
      createNameRef.current?.focus();
      return;
    }
    creatingRef.current = true;
    clearError();
    setCreating(true);
    try {
      await createRoom(cleaned, createToken, settings);
    } catch {
      reportUnexpectedStoreError('Impossibile creare la stanza: controlla la connessione e riprova.');
    } finally {
      creatingRef.current = false;
      setCreating(false);
    }
    const current = useGameStore.getState().room;
    if (current?.code) navigate(`/r/${current.code}`);
  };

  /* -------------------------------- ingresso ------------------------------- */
  const [code, setCode] = useState('');
  const [joinName, setJoinName] = useState(chosenName(session?.name));
  const joinNameTouched = useRef(false);
  const codeRef = useRef<HTMLInputElement>(null);
  const joinNameRef = useRef<HTMLInputElement>(null);
  const [joinToken, setJoinToken] = useState<TokenId | null>(null);
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);
  const [joinAttempted, setJoinAttempted] = useState(false);

  useEffect(() => {
    if (!joinNameTouched.current && session?.name) setJoinName(chosenName(session.name));
  }, [session?.name]);

  const joinTokenTheme = getThemeSafe('classic');
  const joinCodeError = joinAttempted ? (isCompleteCode(code) ? null : 'Il codice stanza deve avere 6 caratteri.') : null;
  const joinNameError = joinAttempted ? nameError(joinName) : null;

  const handleJoin = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (joiningRef.current) return;
    setJoinAttempted(true);
    const cleanedCode = normalizeCode(code);
    const cleanedName = cleanName(joinName);
    if (!isCompleteCode(cleanedCode)) {
      codeRef.current?.focus();
      return;
    }
    if (nameError(cleanedName)) {
      joinNameRef.current?.focus();
      return;
    }
    joiningRef.current = true;
    clearError();
    setJoining(true);
    try {
      await joinRoom(cleanedCode, cleanedName, joinToken ?? undefined);
    } catch {
      reportUnexpectedStoreError('Impossibile entrare nella stanza: riprova tra un istante.');
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
    const current = useGameStore.getState().room;
    if (current?.code) navigate(`/r/${current.code}`);
  };

  const disclaimer = THEMES.classic?.art?.disclaimer?.trim() || DEFAULT_DISCLAIMER;
  const credit = THEMES.classic?.art?.credit?.trim();
  const advSummary = `${settings.maxPlayers} posti · ${formatMoney(settings.startingCash, createCurrency)} a testa`;

  return (
    <div className="ui-screen ui-home">
      <div className="home-shell">
        <header className="home-top">
          <BrandLink />
          <div className="home-top__actions">
            {accountSlot}
            <Link to="/account" className="btn btn-secondary home-account-link" aria-label="Account — Accedi al mio account">
              <CircleUser size={16} aria-hidden="true" /> Account
            </Link>
          </div>
        </header>

        <main className="home-main" data-mode={mode}>
          <section className="home-hero" aria-labelledby="home-title">
            <div>
              <h1 id="home-title" className="home-title">
                Il gioco che prende vita
              </h1>
              <p className="home-hero__lead">
                Gioca a Monopoly con i tuoi amici, ognuno dal proprio telefono o computer. Da 2 a 8 giocatori.
              </p>
            </div>
            <div className="home-hero__side">
              <HowToPlayButton />
              <p className={`home-trust-badge home-trust-badge--${connection === 'connected' ? 'ok' : 'warn'}`} role="status">
                {connection === 'connected' ? 'Connesso' : connection === 'offline' ? 'Offline' : 'Connessione in corso…'}
              </p>
            </div>
          </section>

          <ol className="home-steps" aria-label="Come iniziare">
            <li>
              <span>
                <strong>Crea la stanza</strong> con il tuo nome
              </span>
            </li>
            <li>
              <span>
                <strong>Manda il link</strong> ai tuoi amici
              </span>
            </li>
            <li>
              <span>
                <strong>Avvia la partita</strong> quando ci siete tutti
              </span>
            </li>
          </ol>

          <div className="home-alerts">
            <ErrorBanner />
            <ConnectionBanner />
          </div>

          <div className="home-choice" role="group" aria-label="Che cosa vuoi fare?">
            <button type="button" aria-pressed={mode === 'create'} onClick={() => setMode('create')}>
              Nuova partita
            </button>
            <button type="button" aria-pressed={mode === 'join'} onClick={() => setMode('join')}>
              Ho un codice
            </button>
          </div>

          <section className="home-grid" data-mode={mode} aria-label="Crea una stanza o entra con un codice">
            {/* --------------------------- Crea stanza --------------------------- */}
            <article className="ui-card home-card home-card--create" aria-labelledby="home-create-title">
              <h2 id="home-create-title" className="card-title">
                Crea una stanza
              </h2>
              <p className="home-card__lead">Per iniziare tu e invitare gli altri. Basta il nome, il resto è già pronto.</p>

              <form className="form-stack home-form" onSubmit={handleCreate} noValidate>
                <div className="home-form-group">
                  <Field
                    id="create-name"
                    label="Il tuo nome"
                    error={createNameError}
                    hint="È il nome che vedranno i tuoi amici."
                  >
                    <input
                      ref={createNameRef}
                      id="create-name"
                      className="ui-input"
                      type="text"
                      value={createName}
                      onChange={(e) => {
                        createNameTouched.current = true;
                        setCreateName(e.target.value);
                      }}
                      placeholder="Es. Mario"
                      autoComplete="nickname"
                      aria-invalid={Boolean(createNameError)}
                      aria-describedby={createNameError ? 'create-name-error' : 'create-name-hint'}
                    />
                  </Field>

                  <TokenPicker
                    theme={createTheme}
                    value={createToken}
                    onChange={(id) => {
                      if (id) setCreateToken(id);
                    }}
                    label="La tua pedina"
                    name="create-token"
                    className="home-token-picker"
                  />
                </div>

                <div className="home-form-group home-form-group--board">
                  <ThemeChooser
                    value={settings.themeId}
                    onChange={(themeId) => patchSettings({ themeId })}
                    name="create-theme"
                  />
                </div>

                <details className="adv">
                  <summary className="adv__summary">
                    <span className="adv__summary-main">
                      <SlidersHorizontal size={16} aria-hidden="true" />
                      <span>Cambia le regole (facoltativo)</span>
                    </span>
                    <span className="adv__summary-side">
                      <span className="adv__summary-meta">{advSummary}</span>
                      <ChevronDown size={18} aria-hidden="true" className="adv__chevron" />
                    </span>
                  </summary>
                  <div className="adv__body">
                    <p className="adv__hint">
                      Se non sai cosa scegliere, lascia tutto così: sono le regole classiche. Puoi cambiarle anche dopo.
                    </p>
                  <div className="field-row home-quick-fields">
                    <Field id="create-maxplayers" label="Giocatori al massimo">
                      <select
                        id="create-maxplayers"
                        className="ui-select"
                        value={settings.maxPlayers}
                        onChange={(e) => patchSettings({ maxPlayers: Number(e.target.value) })}
                      >
                        {PLAYER_COUNT_OPTIONS.map((n) => (
                          <option key={n} value={n}>
                            {n} giocatori
                          </option>
                        ))}
                      </select>
                    </Field>
                    <Field id="create-cash" label="Soldi iniziali a testa">
                      <select
                        id="create-cash"
                        className="ui-select"
                        value={settings.startingCash}
                        onChange={(e) => patchSettings({ startingCash: Number(e.target.value) })}
                      >
                        {optionsWithCurrent(STARTING_CASH_OPTIONS, settings.startingCash).map((n) => (
                          <option key={n} value={n}>
                            {formatMoney(n, createCurrency)}
                          </option>
                        ))}
                      </select>
                    </Field>
                  </div>
                    <DurationField settings={settings} onPatch={patchSettings} idPrefix="create" />
                    <RoomRulesFields
                      settings={settings}
                      onPatch={patchSettings}
                      idPrefix="create"
                      currency={createCurrency}
                    />
                  </div>
                </details>

                <button type="submit" className="btn btn-primary btn-lg btn-block home-submit" disabled={creating} aria-busy={creating}>
                  {creating ? (
                    <LoaderCircle size={20} className="is-spinning" aria-hidden="true" />
                  ) : (
                    <DoorOpen size={20} aria-hidden="true" />
                  )}
                  {creating ? 'Creazione in corso…' : 'Crea stanza'}
                </button>
                <p className="home-submit-note">
                  Non serve un account per giocare.
                </p>
              </form>
            </article>

            {/* --------------------------- Entra con codice --------------------------- */}
            <article className="ui-card home-card home-card--join" aria-labelledby="home-join-title">
              <h2 id="home-join-title" className="card-title">
                Entra con un codice
              </h2>
              <p className="home-card__lead">Per giocare nella stanza creata da un amico.</p>

              <form className="form-stack home-form" onSubmit={handleJoin} noValidate>
                <div className="home-form-group">
                  <Field
                    id="join-code"
                    label="Codice stanza"
                    error={joinCodeError}
                    hint="Le 6 lettere o cifre che ti ha dato il tuo amico. Va bene anche il link intero."
                  >
                    <input
                      ref={codeRef}
                      id="join-code"
                      className="ui-input code-input"
                      type="text"
                      value={code}
                      onChange={(e) => setCode(extractCode(e.target.value))}
                      placeholder="ABCDEF"
                      autoComplete="off"
                      autoCapitalize="characters"
                      autoCorrect="off"
                      spellCheck={false}
                      inputMode="text"
                      aria-invalid={Boolean(joinCodeError)}
                      aria-describedby={joinCodeError ? 'join-code-error' : 'join-code-hint'}
                    />
                    <span className="code-meter" aria-hidden="true">
                      {Array.from({ length: 6 }, (_, index) => (
                        <i key={index} className={index < code.length ? 'is-on' : ''} />
                      ))}
                      <span className="code-meter__count">{code.length}/6</span>
                    </span>
                  </Field>

                  <Field
                    id="join-name"
                    label="Il tuo nome"
                    error={joinNameError}
                    hint="È il nome che vedranno i tuoi amici."
                  >
                    <input
                      ref={joinNameRef}
                      id="join-name"
                      className="ui-input"
                      type="text"
                      value={joinName}
                      onChange={(e) => {
                        joinNameTouched.current = true;
                        setJoinName(e.target.value);
                      }}
                      placeholder="Es. Mario"
                      autoComplete="nickname"
                      aria-invalid={Boolean(joinNameError)}
                      aria-describedby={joinNameError ? 'join-name-error' : 'join-name-hint'}
                    />
                  </Field>
                </div>

                <div className="home-form-group home-token-group">
                  <TokenPicker
                    theme={joinTokenTheme}
                    value={joinToken}
                    onChange={setJoinToken}
                    label="Pedina (facoltativa)"
                    name="join-token"
                    optional
                    compact
                    className="home-token-picker"
                  />
                </div>

                <button type="submit" className="btn btn-primary btn-lg btn-block home-submit" disabled={joining} aria-busy={joining}>
                  {joining ? (
                    <LoaderCircle size={20} className="is-spinning" aria-hidden="true" />
                  ) : (
                    <ArrowRight size={20} aria-hidden="true" />
                  )}
                  {joining ? 'Ingresso in corso…' : 'Entra'}
                </button>
              </form>

              <div className="home-card__signin">
                <p>Con un account ritrovi storico e partite salvate.</p>
                <Link to="/account" className="home-signin-link">
                  Accedi al mio account <ArrowUpRight size={15} aria-hidden="true" />
                </Link>
              </div>
            </article>
          </section>
        </main>

        <footer className="home-footer">
          <p>{disclaimer}</p>
          <p className="home-footer__meta">
            Monopoly 3D · Fan Edition{credit ? ` — ${credit}` : ' — uso privato, non commerciale'}
          </p>
        </footer>
      </div>
    </div>
  );
}
