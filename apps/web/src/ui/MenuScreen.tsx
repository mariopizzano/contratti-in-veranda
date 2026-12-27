import { useCallback, useEffect, useRef, useState, type ReactNode } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Camera,
  Check,
  Crosshair,
  Expand,
  Eye,
  Film,
  Gauge,
  Flag,
  History,
  Info,
  LogOut,
  Pause,
  Play,
  ShieldCheck,
  Shrink,
  Sparkles,
  Volume2,
  X,
} from 'lucide-react';
import type { AnimationSpeed, CameraMode, QualityLevel, RoomSettings } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { HowToPlayButton } from './HowToPlay';
import { ErrorBanner } from './Feedback';
import { toggleFullscreen, useFullscreen } from './fullscreen';
import { isTouch } from './mobile';
import { ruleSummaryItems, type RuleSummaryItem } from './LobbyScreen';
import { currencyOf, formatTime, getThemeSafe, themeName } from './theme';
import './styles/menu.css';

export interface MenuScreenProps {
  onClose: () => void;
}

const CAMERA_MODES: ReadonlyArray<{
  value: CameraMode;
  label: string;
  description: string;
}> = [
  {
    value: 'overview',
    label: 'Panoramica',
    description: 'Il tabellone resta sempre intero in quadro; la camera non si muove da sola.',
  },
  {
    value: 'dynamic',
    label: 'Dinamica',
    description: 'Si avvicina e segue l’azione: dadi, pedine e costruzioni, poi torna al tabellone intero.',
  },
  {
    value: 'free',
    label: 'Mia camera',
    description: 'Muovi liberamente la visuale trascinando e usando lo zoom.',
  },
];

const FOCUSABLE_SELECTOR = [
  'a[href]',
  'button:not([disabled])',
  'input:not([disabled])',
  'select:not([disabled])',
  'textarea:not([disabled])',
  '[tabindex]:not([tabindex="-1"])',
].join(',');

function focusableIn(scope: HTMLElement): HTMLElement[] {
  return Array.from(scope.querySelectorAll<HTMLElement>(FOCUSABLE_SELECTOR)).filter(
    (el) => !el.closest('[inert]') && el.getAttribute('aria-hidden') !== 'true',
  );
}

function MenuCard({
  id,
  icon,
  title,
  desc,
  className = '',
  children,
}: {
  id: string;
  icon: ReactNode;
  title: string;
  desc?: string;
  className?: string;
  children: ReactNode;
}) {
  return (
    <section className={`menu-card ${className}`.trim()} aria-labelledby={id}>
      <div className="menu-card__head">
        <span className="menu-card__icon" aria-hidden="true">
          {icon}
        </span>
        <div className="menu-card__heading">
          <h2 id={id} className="menu-card__title luxe-title">
            {title}
          </h2>
          {desc ? <p className="menu-card__desc">{desc}</p> : null}
        </div>
      </div>
      <div className="menu-card__body">{children}</div>
    </section>
  );
}

function LuxSwitch({
  id,
  label,
  description,
  checked,
  onChange,
  stateText,
}: {
  id: string;
  label: string;
  description: string;
  checked: boolean;
  onChange: (value: boolean) => void;
  stateText?: string;
}) {
  return (
    <div className={`menu-switch${checked ? ' is-on' : ''}`}>
      <div className="menu-switch__text">
        <span className="menu-switch__label" id={`${id}-label`}>
          {label}
        </span>
        <span className="menu-switch__desc" id={`${id}-desc`}>
          {description}
        </span>
      </div>
      <div className="menu-switch__control">
        <span className="menu-switch__state" aria-hidden="true">
          {stateText ?? (checked ? 'Attivo' : 'Disattivato')}
        </span>
        <button
          type="button"
          id={id}
          role="switch"
          aria-checked={checked}
          aria-labelledby={`${id}-label`}
          aria-describedby={`${id}-desc`}
          className={`menu-switch__btn${checked ? ' is-on' : ''}`}
          onClick={() => onChange(!checked)}
        >
          <span className="menu-switch__thumb" aria-hidden="true" />
        </button>
      </div>
    </div>
  );
}

/**
 * Schermata piena del Menu: camera locale, animazioni,
 * qualità, audio, riduci movimento, pausa host, regolamento, uscita e registro.
 */
export function MenuScreen({ onClose }: MenuScreenProps) {
  const navigate = useNavigate();
  const room = useGameStore((s) => s.room);
  const game = useGameStore((s) => s.game);
  const myId = useGameStore((s) => s.myId);
  const pausedStore = useGameStore((s) => s.paused);
  const animSpeed = useGameStore((s) => s.animSpeed);
  const quality = useGameStore((s) => s.quality);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const muted = useGameStore((s) => s.muted);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const themeMode = useGameStore((s) => s.themeMode);
  const setThemeMode = useGameStore((s) => s.setThemeMode);
  const log = useGameStore((s) => s.log);
  const setAnimSpeed = useGameStore((s) => s.setAnimSpeed);
  const setQuality = useGameStore((s) => s.setQuality);
  const setCameraMode = useGameStore((s) => s.setCameraMode);
  const applyCameraPreset = useGameStore((s) => s.applyCameraPreset);
  const setMuted = useGameStore((s) => s.setMuted);
  const reactionsOn = useGameStore((s) => s.reactionsOn);
  const setReactionsOn = useGameStore((s) => s.setReactionsOn);
  const setReducedMotion = useGameStore((s) => s.setReducedMotion);
  const setPaused = useGameStore((s) => s.setPaused);
  const exitRoom = useGameStore((s) => s.exitRoom);

  const withdraw = useGameStore((s) => s.withdraw);

  const [confirmExit, setConfirmExit] = useState(false);
  const [confirmResign, setConfirmResign] = useState(false);
  const [resigning, setResigning] = useState(false);
  const fullscreen = useFullscreen();

  const settings: RoomSettings | null =
    room?.settings ?? (game ? { ...game.options, maxPlayers: Math.max(2, game.players.length) } : null);
  const isHost = Boolean(room && room.hostId === myId);
  const inGame = room?.status === 'playing' || Boolean(game);
  const isPaused = pausedStore || Boolean(room?.paused);
  const canPause = isHost && (room?.status === 'playing' || Boolean(game));
  const canResign =
    room?.status === 'playing' &&
    game?.phase !== 'game_over' &&
    Boolean(game?.players.some((p) => p.id === myId && !p.bankrupt));
  const recentLog = log.slice(-6).reverse();
  const ruleItems: RuleSummaryItem[] = settings ? ruleSummaryItems(settings) : [];
  const activeCamera = CAMERA_MODES.find((m) => m.value === cameraMode) ?? CAMERA_MODES[0]!;

  const rootRef = useRef<HTMLDivElement>(null);
  const titleRef = useRef<HTMLHeadingElement>(null);
  const onCloseRef = useRef(onClose);
  onCloseRef.current = onClose;

  const handleExit = useCallback(() => exitRoom(() => navigate('/')), [exitRoom, navigate]);

  const handleResign = async () => {
    setResigning(true);
    const res = await withdraw(myId);
    setResigning(false);
    setConfirmResign(false);
    if (res.ok) onClose();
  };

  useEffect(() => {
    const root = rootRef.current;
    const previous = document.activeElement instanceof HTMLElement ? document.activeElement : null;
    const timer = window.setTimeout(() => {
      titleRef.current?.focus({ preventScroll: true });
    }, 0);

    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key === 'Escape') {
        event.preventDefault();
        event.stopPropagation();
        onCloseRef.current();
        return;
      }
      if (event.key !== 'Tab' || !root) return;
      const focusables = focusableIn(root);
      if (focusables.length === 0) {
        event.preventDefault();
        root.focus({ preventScroll: true });
        return;
      }
      const first = focusables[0]!;
      const last = focusables[focusables.length - 1]!;
      const active = document.activeElement;
      const outside = !root.contains(active);
      if (event.shiftKey) {
        if (active === first || active === root || outside) {
          event.preventDefault();
          last.focus({ preventScroll: true });
        }
      } else if (active === last || active === root || outside) {
        event.preventDefault();
        first.focus({ preventScroll: true });
      }
    };

    document.addEventListener('keydown', onKeyDown);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('keydown', onKeyDown);
      if (previous && previous !== document.body && document.contains(previous)) {
        previous.focus({ preventScroll: true });
      } else {
        const trigger = document.querySelector<HTMLElement>('.hud-action[aria-label="Menu"]');
        trigger?.focus({ preventScroll: true });
      }
    };
  }, []);

  return (
    <div
      className={`menu-screen${reducedMotion ? ' is-reduced' : ''}`}
      ref={rootRef}
      role="dialog"
      aria-modal="true"
      aria-labelledby="menu-title"
      tabIndex={-1}
      data-menu-screen
    >
      <header className="menu-top">
        <div className="menu-top__inner">
          <div className="menu-top__title">
            <p className="luxe-kicker">IMPOSTAZIONI{room ? ` · STANZA ${room.code}` : ''}</p>
            <h1 id="menu-title" ref={titleRef} className="menu-title luxe-title" tabIndex={-1}>
              Menu
            </h1>
          </div>

          <span className={`menu-status${isPaused ? ' is-paused' : ''}`} role="status">
            {isPaused ? <Pause size={14} aria-hidden="true" /> : <Play size={14} aria-hidden="true" />}
            {isPaused ? 'Partita in pausa' : 'Partita in corso'}
          </span>

          <div className="menu-top__actions">
            <HowToPlayButton />
            <button
              type="button"
              className="btn btn-primary menu-top__back"
              onClick={onClose}
              title="Torna al gioco (Esc)"
            >
              <X size={17} aria-hidden="true" /> Torna al gioco
            </button>
          </div>
        </div>
      </header>

      <div className="menu-shell">
        <ErrorBanner />

        <main className="menu-grid">
          {!fullscreen.installed && isTouch() ? (
            <MenuCard
              id="menu-fullscreen-title"
              icon={fullscreen.active ? <Shrink size={19} /> : <Expand size={19} />}
              title="Schermo intero"
              desc="Senza le barre del browser il tabellone è più grande."
            >
              {fullscreen.supported ? (
                <button type="button" className="btn btn-secondary" onClick={() => void toggleFullscreen()}>
                  {fullscreen.active ? (
                    <>
                      <Shrink size={16} aria-hidden="true" /> Esci da schermo intero
                    </>
                  ) : (
                    <>
                      <Expand size={16} aria-hidden="true" /> Gioca a schermo intero
                    </>
                  )}
                </button>
              ) : (
                <p className="menu-note">
                  <Info size={15} aria-hidden="true" />
                  <span>
                    Su iPhone tocca Condividi e poi “Aggiungi alla schermata Home”: aperto da quell’icona il gioco è a
                    schermo intero. Fallo prima di entrare in una stanza, perché l’icona parte come un nuovo giocatore.
                  </span>
                </p>
              )}
            </MenuCard>
          ) : null}

          <MenuCard
            id="menu-camera-title"
            icon={<Camera size={19} />}
            title="Camera"
            desc="Tre modi di osservare il tavolo e inquadrature rapide."
          >
            <div className="menu-field">
              <div className="luxe-segmented menu-segmented menu-segmented--camera" role="group" aria-label="Modalità camera">
                {CAMERA_MODES.map((mode) => {
                  const active = cameraMode === mode.value;
                  return (
                    <button
                      key={mode.value}
                      type="button"
                      aria-pressed={active}
                      className={active ? 'is-active' : ''}
                      onClick={() => setCameraMode(mode.value)}
                    >
                      {mode.label}
                    </button>
                  );
                })}
              </div>
              <div className="menu-mode-desc" role="status">
                <Sparkles size={14} aria-hidden="true" />
                <span>{activeCamera.description}</span>
              </div>
            </div>

            <div className="menu-presets">
              <p className="menu-subtitle">Inquadrature rapide</p>
              <div className="menu-presets__row" role="group" aria-label="Inquadrature rapide">
                <button type="button" className="btn btn-secondary" onClick={() => applyCameraPreset('overview')}>
                  <Eye size={16} aria-hidden="true" /> Panoramica
                </button>
                <button type="button" className="btn btn-secondary" onClick={() => applyCameraPreset('myToken')}>
                  <Crosshair size={16} aria-hidden="true" /> Il mio pedone
                </button>
              </div>
              <p className="menu-hint menu-hint--mouse">
                Mouse: trascina per girare, tasto destro per spostarti, rotella per lo zoom sul puntatore, doppio clic per
                avvicinarti. Tastiera: + e − per lo zoom, 0 per il tabellone intero.
              </p>
              <p className="menu-hint menu-hint--touch">
                Tocco: pizzica per lo zoom, ruota con due dita, doppio tocco per avvicinarti; da vicino un dito fa scorrere
                il tabellone.
              </p>
            </div>

            <p className="menu-note">
              <Info size={15} aria-hidden="true" />
              <span>Vale solo per te: gli altri giocatori non vedono la tua inquadratura.</span>
            </p>
          </MenuCard>

          <MenuCard
            id="menu-anim-title"
            icon={<Film size={19} />}
            title="Animazioni e prestazioni"
            desc="Ritmo della regia, qualità del tavolo 3D, suoni e comfort visivo."
          >
            <div className="menu-field">
              <p className="menu-subtitle">Velocità animazioni</p>
              <div className="luxe-segmented menu-segmented" role="group" aria-label="Velocità animazioni">
                {(
                  [
                    { value: 1 as AnimationSpeed, label: '1×' },
                    { value: 2 as AnimationSpeed, label: '2×' },
                    { value: 0 as AnimationSpeed, label: 'Istantanea' },
                  ]
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={animSpeed === option.value}
                    className={animSpeed === option.value ? 'is-active' : ''}
                    onClick={() => setAnimSpeed(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>

            <div className="menu-field">
              <p className="menu-subtitle">Aspetto</p>
              <div className="luxe-segmented menu-segmented" role="group" aria-label="Aspetto">
                {(
                  [
                    { value: 'auto', label: 'Automatico' },
                    { value: 'light', label: 'Chiaro' },
                    { value: 'dark', label: 'Scuro' },
                  ] as const
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={themeMode === option.value}
                    className={themeMode === option.value ? 'is-active' : ''}
                    onClick={() => setThemeMode(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
            </div>
            <div className="menu-field">
              <p className="menu-subtitle">Qualità grafica</p>
              <div className="luxe-segmented menu-segmented" role="group" aria-label="Qualità grafica">
                {(
                  [
                    { value: 'auto' as const, label: 'Auto' },
                    { value: 'low' as QualityLevel, label: 'Bassa' },
                    { value: 'medium' as QualityLevel, label: 'Media' },
                    { value: 'high' as QualityLevel, label: 'Alta' },
                  ]
                ).map((option) => (
                  <button
                    key={option.value}
                    type="button"
                    aria-pressed={quality === option.value}
                    className={quality === option.value ? 'is-active' : ''}
                    onClick={() => setQuality(option.value)}
                  >
                    {option.label}
                  </button>
                ))}
              </div>
              <p className="menu-hint">“Auto” adatta il dettaglio grafico al dispositivo per restare fluido.</p>
            </div>

            <div className="menu-switches">
              <LuxSwitch
                id="menu-audio"
                label="Audio"
                description={muted ? 'Effetti sonori e annunci sono silenziati.' : 'Effetti sonori e suoni del tavolo attivi.'}
                checked={!muted}
                onChange={(on) => setMuted(!on)}
                stateText={muted ? 'Silenziato' : 'Attivo'}
              />
              <LuxSwitch
                id="menu-reactions"
                label="Reazioni e dispetti"
                description="Mostra le faccine e gli scherzi con le pedine. Se li spegni non li vedi e non puoi mandarne."
                checked={reactionsOn}
                onChange={setReactionsOn}
              />
              <LuxSwitch
                id="menu-reduced-motion"
                label="Riduci movimento"
                description="Riduce transizioni e movimenti non essenziali di camera e interfaccia."
                checked={reducedMotion}
                onChange={setReducedMotion}
              />
            </div>
          </MenuCard>

          <MenuCard
            id="menu-rules-title"
            icon={<ShieldCheck size={19} />}
            title="Pausa e regolamento"
            desc={
              settings
                ? `${themeName(settings.themeId)} · valuta ${currencyOf(getThemeSafe(settings.themeId))} · regole della stanza`
                : 'Pausa della sessione e regole della stanza.'
            }
          >
            <div className={`menu-pause${isPaused ? ' is-paused' : ''}`}>
              <div className="menu-pause__row">
                <div>
                  <p className="menu-pause__title">{isPaused ? 'La partita è in pausa' : 'Partita attiva'}</p>
                  <p className="menu-pause__sub">
                    {isPaused
                      ? 'Comandi bloccati e timer sospesi per tutti i giocatori.'
                      : canPause
                        ? 'Solo l’host può sospendere il tavolo per una pausa.'
                        : 'La sospensione del tavolo è riservata all’host.'}
                  </p>
                </div>
                {canPause ? (
                  <button
                    type="button"
                    className={`btn ${isPaused ? 'btn-primary' : 'btn-secondary'}`}
                    onClick={() => setPaused(!isPaused)}
                  >
                    {isPaused ? (
                      <>
                        <Play size={16} aria-hidden="true" /> Riprendi
                      </>
                    ) : (
                      <>
                        <Pause size={16} aria-hidden="true" /> Pausa partita
                      </>
                    )}
                  </button>
                ) : null}
              </div>
              {!canPause ? (
                <p className="menu-note menu-note--compact">
                  <Info size={14} aria-hidden="true" />
                  <span>
                    {!inGame
                      ? 'La pausa è disponibile solo durante una partita in corso.'
                      : isPaused
                        ? 'La partita è in pausa: solo l’host può riprenderla.'
                        : 'Solo l’host può mettere in pausa o riprendere la partita.'}
                  </span>
                </p>
              ) : null}
            </div>

            <div className="menu-rules-block">
              <p className="menu-subtitle">Regole della stanza</p>
              {settings ? (
                <>
                  {settings.buildWithoutMonopoly ||
                  settings.freeParkingJackpot ||
                  settings.doubleGoSalary ||
                  settings.unlimitedBuildings ? (
                    <div className="menu-variants" aria-label="Varianti attive">
                      {settings.buildWithoutMonopoly ? (
                        <span className="luxe-pill luxe-pill--gold menu-variant-pill">
                          <Sparkles size={12} aria-hidden="true" /> Costruzione senza monopolio attiva
                        </span>
                      ) : null}
                      {settings.freeParkingJackpot ? (
                        <span className="luxe-pill menu-variant-pill">Jackpot parcheggio</span>
                      ) : null}
                      {settings.doubleGoSalary ? <span className="luxe-pill menu-variant-pill">Doppio VIA</span> : null}
                      {settings.unlimitedBuildings ? (
                        <span className="luxe-pill menu-variant-pill">Edifici illimitati</span>
                      ) : null}
                    </div>
                  ) : null}
                  <dl className="menu-rules">
                    {ruleItems.map((item) => {
                      const isVariantRow = item.label === 'Costruzione senza monopolio' && settings.buildWithoutMonopoly;
                      return (
                        <div key={item.label} className={`menu-rules__row${isVariantRow ? ' is-variant' : ''}`}>
                          <dt>{item.label}</dt>
                          <dd>
                            {isVariantRow ? (
                              <span className="menu-rule-pill is-gold">
                                <Check size={12} aria-hidden="true" /> {item.value}
                              </span>
                            ) : (
                              item.value
                            )}
                          </dd>
                        </div>
                      );
                    })}
                  </dl>
                </>
              ) : (
                <p className="menu-hint">
                  Le regole della stanza saranno visibili durante una partita.
                </p>
              )}
            </div>
          </MenuCard>

          <MenuCard
            id="menu-session-title"
            icon={<Gauge size={19} />}
            title="Azioni stanza"
            desc="Uscita dalla sessione e ultime vicende registrate al tavolo."
          >
            <div className="menu-exit">
              <p className="menu-exit__text">
                In partita il tuo posto resta prenotato: potrai rientrare{' '}
                {room?.portal ? 'dalla lobby' : `con il codice stanza${room ? ` ${room.code}` : ''}`}.
              </p>
              {!confirmExit ? (
                <button
                  type="button"
                  className="btn btn-danger-ghost menu-exit__btn"
                  onClick={() => setConfirmExit(true)}
                >
                  <LogOut size={16} aria-hidden="true" /> Esci dalla partita
                </button>
              ) : (
                <div className="menu-exit-confirm" role="group" aria-label="Conferma uscita dalla partita">
                  <p className="menu-exit-confirm__text">Vuoi tornare {room?.portal ? 'alla lobby' : 'alla schermata iniziale'}?</p>
                  <div className="menu-exit-confirm__actions">
                    <button type="button" className="btn btn-accent" onClick={handleExit}>
                      <LogOut size={16} aria-hidden="true" /> Esci dalla partita
                    </button>
                    <button type="button" className="btn btn-secondary" onClick={() => setConfirmExit(false)}>
                      Annulla
                    </button>
                  </div>
                </div>
              )}
            </div>

            {canResign ? (
              <div className="menu-exit">
                <p className="menu-exit__text">
                  Se ti ritiri sei fuori da questa partita: gli altri continuano e tu puoi restare a guardare.
                </p>
                {!confirmResign ? (
                  <button
                    type="button"
                    className="btn btn-danger-ghost menu-exit__btn"
                    onClick={() => setConfirmResign(true)}
                  >
                    <Flag size={16} aria-hidden="true" /> Ritirati
                  </button>
                ) : (
                  <div className="menu-exit-confirm" role="group" aria-label="Conferma ritiro">
                    <p className="menu-exit-confirm__text">
                      Le tue proprietà e il tuo denaro tornano alla banca. Non si può annullare.
                    </p>
                    <div className="menu-exit-confirm__actions">
                      <button
                        type="button"
                        className="btn btn-accent"
                        disabled={resigning}
                        onClick={() => void handleResign()}
                      >
                        <Flag size={16} aria-hidden="true" /> Sì, mi ritiro
                      </button>
                      <button
                        type="button"
                        className="btn btn-secondary"
                        disabled={resigning}
                        onClick={() => setConfirmResign(false)}
                      >
                        Annulla
                      </button>
                    </div>
                  </div>
                )}
              </div>
            ) : null}

            <div className="menu-log-block">
              <div className="menu-log-block__head">
                <p className="menu-subtitle menu-subtitle--inline">
                  <History size={13} aria-hidden="true" /> Ultime azioni
                </p>
                <span className="menu-log-block__count">Ultime 6</span>
              </div>
              {recentLog.length === 0 ? (
                <p className="menu-hint">Nessuna azione registrata finora.</p>
              ) : (
                <ol className="menu-log">
                  {recentLog.map((entry) => (
                    <li key={entry.id} className="menu-log__item">
                      <span className="menu-log__time">{formatTime(entry.ts)}</span>
                      <span className="menu-log__text">{entry.text}</span>
                    </li>
                  ))}
                </ol>
              )}
            </div>
          </MenuCard>
        </main>

        <footer className="menu-footer">
          <p>Premi <kbd>Esc</kbd> in qualsiasi momento per tornare al tavolo.</p>
        </footer>
      </div>
    </div>
  );
}
