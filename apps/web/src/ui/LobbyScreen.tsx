import { useEffect, useRef, useState, type CSSProperties, type FormEvent } from 'react';
import { Link, useNavigate, useParams } from 'react-router-dom';
import {
  ArrowLeft,
  Bot,
  Building2,
  Check,
  ChevronDown,
  Clock3,
  Coins,
  Copy,
  Crown,
  DoorOpen,
  Gavel,
  Hammer,
  Hourglass,
  KeyRound,
  Landmark,
  Link2,
  LoaderCircle,
  LogOut,
  Palette,
  Play,
  Share2,
  ShieldAlert,
  SlidersHorizontal,
  Timer,
  UserMinus,
  Users,
  Wallet,
  WifiOff,
} from 'lucide-react';
import type { RoomSettings, RoomState, TokenId } from '@monopoly/protocol';
import { THEMES } from '@monopoly/themes';
import { useGameStore } from '../store/gameStore';
import { BrandLink } from './Brand';
import { ConnectionBanner, ErrorBanner } from './Feedback';
import { Field, Switch } from './controls';
import { HowToPlayButton } from './HowToPlay';
import { TokenPicker } from './TokenPicker';
import { DurationField, RoomRulesFields, ThemeChooser } from './OptionsFields';
import { TokenGlyph } from './tokens';
import { useCopyFeedback } from './clipboard';
import {
  DEFAULT_DISCLAIMER,
  PLAYER_COUNT_OPTIONS,
  STARTING_CASH_OPTIONS,
  chosenName,
  cleanName,
  currencyOf,
  durationOption,
  formatMoney,
  getThemeSafe,
  inviteLinkFor,
  isCompleteCode,
  nameError,
  normalizeCode,
  optionsWithCurrent,
  themeName,
  tokenName,
} from './theme';

/* -------------------------------------------------------------------------- */
/*                                  Footer                                    */
/* -------------------------------------------------------------------------- */

function LobbyFooter() {
  const disclaimer = THEMES.classic?.art?.disclaimer?.trim() || DEFAULT_DISCLAIMER;
  return (
    <footer className="home-footer lobby-footer">
      <p>{disclaimer}</p>
    </footer>
  );
}

/* -------------------------------------------------------------------------- */
/*                              Regole (riepilogo)                            */
/* -------------------------------------------------------------------------- */

export interface RuleSummaryItem {
  label: string;
  value: string;
}

/** Riepilogo leggibile delle regole della stanza (usato in lobby e nella schermata Menu). */
export function ruleSummaryItems(settings: RoomSettings): RuleSummaryItem[] {
  const currency = currencyOf(getThemeSafe(settings.themeId));
  const money = (value: number) => formatMoney(value, currency);
  return [
    { label: 'Tema', value: themeName(settings.themeId) },
    { label: 'Posti', value: `Fino a ${settings.maxPlayers} giocatori` },
    { label: 'Capitale iniziale', value: money(settings.startingCash) },
    { label: 'Durata', value: durationOption(settings).label },
    {
      label: 'Asta',
      value: settings.auction
        ? `Obbligatoria · base ${money(settings.auctionStartBid)} · incremento ${money(settings.auctionMinIncrement)}`
        : 'Disattivata (la proprietà rifiutata resta alla banca)',
    },
    { label: 'Parcheggio Gratuito', value: settings.freeParkingJackpot ? 'Jackpot attivo' : 'Nessun jackpot' },
    {
      label: 'Stipendio sul VIA esatto',
      value: settings.doubleGoSalary ? `Doppio (${money(400)})` : `Normale (${money(200)})`,
    },
    {
      label: 'Edifici',
      value: settings.unlimitedBuildings ? 'Illimitati' : 'Scorte limitate (32 case, 12 alberghi)',
    },
    {
      label: 'Costruzione senza monopolio',
      value: settings.buildWithoutMonopoly
        ? 'Attiva (variante non ufficiale)'
        : 'Disattivata (serve il gruppo completo)',
    },
    {
      label: 'Timer decisioni',
      value: settings.turnTimerSeconds > 0 ? `${settings.turnTimerSeconds} secondi` : 'Nessun limite',
    },
  ];
}

function RuleGlyph({ label }: { label: string }) {
  switch (label) {
    case 'Tema':
      return <Palette size={14} aria-hidden="true" />;
    case 'Posti':
      return <Users size={14} aria-hidden="true" />;
    case 'Capitale iniziale':
      return <Wallet size={14} aria-hidden="true" />;
    case 'Durata':
      return <Hourglass size={14} aria-hidden="true" />;
    case 'Asta':
      return <Gavel size={14} aria-hidden="true" />;
    case 'Parcheggio Gratuito':
      return <Coins size={14} aria-hidden="true" />;
    case 'Stipendio sul VIA esatto':
      return <Landmark size={14} aria-hidden="true" />;
    case 'Edifici':
      return <Building2 size={14} aria-hidden="true" />;
    case 'Costruzione senza monopolio':
      return <Hammer size={14} aria-hidden="true" />;
    default:
      return <Timer size={14} aria-hidden="true" />;
  }
}

function RulesSummaryList({ settings }: { settings: RoomSettings }) {
  return (
    <dl className="rules-list">
      {ruleSummaryItems(settings).map((item) => (
        <div key={item.label} className="rules-list__row">
          <dt>
            <span className="rules-list__icon">
              <RuleGlyph label={item.label} />
            </span>
            <span>{item.label}</span>
          </dt>
          <dd>{item.value}</dd>
        </div>
      ))}
    </dl>
  );
}

function RulesSummary({ room }: { room: RoomState }) {
  return (
    <article className="ui-card ui-card--gilt lobby-card lobby-rules-card" aria-labelledby="lobby-rules-title">
      <div className="lobby-card__head">
        <div>
          <p className="ui-eyebrow">Regolamento del tavolo</p>
          <h2 id="lobby-rules-title" className="card-title">
            Regole della stanza
          </h2>
        </div>
      </div>
      <RulesSummaryList settings={room.settings} />
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*                         Impostazioni (solo host)                           */
/* -------------------------------------------------------------------------- */

function HostSettings({ room }: { room: RoomState }) {
  const updateSettings = useGameStore((s) => s.updateSettings);
  const settings = room.settings;
  const currency = currencyOf(getThemeSafe(settings.themeId));
  const playerCount = room.players.length;
  const maxOptions = optionsWithCurrent(
    PLAYER_COUNT_OPTIONS.filter((n) => n >= playerCount),
    settings.maxPlayers,
  );

  const rulesMeta = `${settings.auction ? 'Asta attiva' : 'Senza asta'} · ${
    settings.buildWithoutMonopoly ? 'variante libera' : 'monopolio classico'
  }`;

  return (
    <article className="ui-card ui-card--gilt lobby-card lobby-settings" aria-labelledby="lobby-settings-title">
      <div className="lobby-card__head">
        <div>
          <p className="ui-eyebrow">Facoltativo: vanno bene anche così</p>
          <h2 id="lobby-settings-title" className="card-title">
            Regole della partita
          </h2>
        </div>
        <span className="lobby-host-chip">
          <Crown size={12} aria-hidden="true" /> Host
        </span>
      </div>

      <div className="settings-block">
        <ThemeChooser
          value={settings.themeId}
          onChange={(themeId) => updateSettings({ themeId })}
          name="lobby-theme"
        />
      </div>

      <div className="field-row lobby-quick-fields">
        <Field id="lobby-maxplayers" label="Massimo giocatori">
          <select
            id="lobby-maxplayers"
            className="ui-select"
            value={settings.maxPlayers}
            onChange={(e) => updateSettings({ maxPlayers: Number(e.target.value) })}
          >
            {maxOptions.map((n) => (
              <option key={n} value={n}>
                {n} giocatori
              </option>
            ))}
          </select>
        </Field>
        <Field id="lobby-cash" label="Soldi iniziali a testa">
          <select
            id="lobby-cash"
            className="ui-select"
            value={settings.startingCash}
            onChange={(e) => updateSettings({ startingCash: Number(e.target.value) })}
          >
            {optionsWithCurrent(STARTING_CASH_OPTIONS, settings.startingCash).map((n) => (
              <option key={n} value={n}>
                {formatMoney(n, currency)}
              </option>
            ))}
          </select>
        </Field>
      </div>
      <DurationField settings={settings} onPatch={updateSettings} idPrefix="lobby" />

      <details className="adv lobby-adv">
        <summary className="adv__summary">
          <span className="adv__summary-main">
            <SlidersHorizontal size={15} aria-hidden="true" />
            <span>Regole della casa</span>
          </span>
          <span className="adv__summary-side">
            <span className="adv__summary-meta">{rulesMeta}</span>
            <ChevronDown size={17} aria-hidden="true" className="adv__chevron" />
          </span>
        </summary>
        <div className="adv__body">
          <RoomRulesFields settings={settings} onPatch={updateSettings} idPrefix="lobby" currency={currency} />
        </div>
      </details>

      <details className="lobby-rules-fold">
        <summary className="lobby-rules-fold__summary">
          <span>
            <Clock3 size={15} aria-hidden="true" /> Riepilogo regole
          </span>
          <span className="lobby-rules-fold__meta">
            {formatMoney(settings.startingCash, currency)} · {settings.maxPlayers} posti
          </span>
          <ChevronDown size={16} aria-hidden="true" className="adv__chevron" />
        </summary>
        <RulesSummaryList settings={settings} />
      </details>
    </article>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Lobby attiva                                */
/* -------------------------------------------------------------------------- */

function LobbyRoom({ room }: { room: RoomState }) {
  const navigate = useNavigate();
  const myId = useGameStore((s) => s.myId);
  const chooseToken = useGameStore((s) => s.chooseToken);
  const setReady = useGameStore((s) => s.setReady);
  const kickPlayer = useGameStore((s) => s.kickPlayer);
  const addBot = useGameStore((s) => s.addBot);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const startGame = useGameStore((s) => s.startGame);
  const { copied, copy } = useCopyFeedback(2400);
  const [copyFailed, setCopyFailed] = useState(false);
  const [shareNotice, setShareNotice] = useState('');
  const shareTimer = useRef<number | null>(null);

  useEffect(() => {
    return () => {
      if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
    };
  }, []);

  const me = room.players.find((p) => p.id === myId) ?? null;
  const host = room.players.find((p) => p.id === room.hostId) ?? null;
  const isHost = room.hostId === myId;
  const theme = getThemeSafe(room.settings.themeId);
  const link = inviteLinkFor(room.code);
  const playerCount = room.players.length;
  const maxPlayers = room.settings.maxPlayers;
  const freeSeats = Math.max(0, maxPlayers - playerCount);
  const canStart = playerCount >= 2;
  const notReadyCount = room.players.filter((p) => !p.ready && p.id !== room.hostId).length;

  const takenBy: Partial<Record<TokenId, string>> = {};
  for (const player of room.players) {
    if (player.tokenId && player.id !== myId) takenBy[player.tokenId] = player.name;
  }

  const announceShare = (message: string) => {
    setShareNotice(message);
    if (shareTimer.current !== null) window.clearTimeout(shareTimer.current);
    shareTimer.current = window.setTimeout(() => setShareNotice(''), 3200);
  };

  const handleCopy = async (): Promise<boolean> => {
    const ok = await copy(link);
    setCopyFailed(!ok);
    if (!ok) setShareNotice('');
    return ok;
  };

  const handleShare = async () => {
    setCopyFailed(false);
    if (typeof navigator !== 'undefined' && typeof navigator.share === 'function') {
      try {
        await navigator.share({
          title: `Monopoly 3D — Stanza ${room.code}`,
          text: `Ti invito al mio tavolo privato su Monopoly 3D (codice ${room.code}).`,
          url: link,
        });
        announceShare('Invito condiviso con successo.');
        return;
      } catch (error) {
        if (error instanceof DOMException && error.name === 'AbortError') return;
        // Se il foglio di condivisione non è disponibile, ripiega sulla copia.
      }
    }
    const ok = await handleCopy();
    if (ok) announceShare('Link copiato: incollalo nella chat per invitare gli amici.');
  };

  const handleLeave = () => {
    leaveRoom();
    navigate('/');
  };

  const hostName = host?.name ?? 'chi ha creato la stanza';
  const now = isHost
    ? canStart
      ? {
          title: `Siete in ${playerCount}: potete iniziare`,
          text: 'Aspetti qualcun altro? Mandagli il link. Se ci siete tutti, premi “Avvia partita”.',
        }
      : {
          title: 'Ora invita i tuoi amici',
          text: 'Manda il link qui sotto: chi lo apre entra in questa stanza. Per iniziare basta una persona, oppure aggiungi un bot e gioca subito.',
        }
    : me?.ready
      ? {
          title: 'Tutto a posto, aspetta l’inizio',
          text: `La partita parte quando ${hostName} la avvia. Non chiudere questa pagina: il tabellone si apre da solo.`,
        }
      : {
          title: 'Sei dentro!',
          text: `Scegli la pedina e segna che sei pronto. La partita la avvia ${hostName}.`,
        };

  let startHint: string;
  if (!canStart) {
    startHint = 'Il pulsante si accende appena entra un altro giocatore o aggiungi un bot.';
  } else if (notReadyCount > 0) {
    startHint = `${notReadyCount === 1 ? 'Un giocatore non ha ancora segnato' : `${notReadyCount} giocatori non hanno ancora segnato`} di essere pronto: puoi avviare lo stesso.`;
  } else {
    startHint = 'Tutti pronti!';
  }

  // Chi ha creato la stanza deve invitare: il codice sta in cima. A chi è appena entrato serve meno.
  const ticket = (
    <section className="ui-card lobby-code-card lobby-ticket" aria-labelledby="lobby-code-title">
      <span className="lobby-ticket__corner lobby-ticket__corner--tl" aria-hidden="true" />
      <span className="lobby-ticket__corner lobby-ticket__corner--br" aria-hidden="true" />
      <div className="lobby-ticket__top">
        <div className="lobby-code-card__main">
          <div className="lobby-ticket__kicker-row">
            <p className="luxe-kicker" id="lobby-code-title">
              Codice stanza
            </p>
            <span className="lobby-ticket__badge">
              <Users size={13} aria-hidden="true" /> {playerCount}/{maxPlayers} giocatori
            </span>
          </div>
          <p className="lobby-code" aria-label={`Codice stanza: ${room.code.split('').join(' ')}`}>
            {room.code}
          </p>
          <p className="lobby-code__hint">
            Chi apre il link entra subito. Oppure detta il codice: si scrive nella pagina iniziale.
          </p>
        </div>
        <div className="lobby-ticket__seal" aria-hidden="true">
          <span className="lobby-ticket__seal-ring">
            <Crown size={24} strokeWidth={1.6} />
          </span>
          <span className="lobby-ticket__seal-text">Invito riservato</span>
          <span className="lobby-ticket__seal-sub">◆ Tavolo privato ◆</span>
        </div>
      </div>

      <div className="lobby-ticket__bar">
        <span className="lobby-ticket__notch lobby-ticket__notch--left" aria-hidden="true" />
        <span className="lobby-ticket__notch lobby-ticket__notch--right" aria-hidden="true" />
        <div className="lobby-ticket__link-col">
          <button
            type="button"
            className="lobby-link-pill"
            onClick={() => {
              void handleCopy();
            }}
            title={link}
            aria-label={`Copia il link di invito: ${link}`}
          >
            <Link2 size={15} aria-hidden="true" className="lobby-link-pill__icon" />
            <code className="lobby-invite__url">{link}</code>
            <Copy size={14} aria-hidden="true" className="lobby-link-pill__copy" />
          </button>
          <span className="lobby-ticket__link-caption">Tocca il link per copiarlo</span>
        </div>
        <div className="lobby-code-card__actions">
          <div className="lobby-ticket__buttons">
            <button
              type="button"
              className={`btn btn-lg ${copied ? 'btn-secondary lobby-copied-btn' : 'btn-primary'}`}
              onClick={() => {
                void handleCopy();
              }}
            >
              {copied ? <Check size={18} aria-hidden="true" /> : <Copy size={18} aria-hidden="true" />}
              {copied ? 'Copiato!' : 'Copia link invito'}
            </button>
            <button type="button" className="btn btn-secondary btn-lg" onClick={() => void handleShare()}>
              <Share2 size={17} aria-hidden="true" /> Condividi
            </button>
          </div>
          <span className="sr-only" role="status" aria-live="polite">
            {copied ? 'Link invito copiato negli appunti.' : shareNotice}
          </span>
          {copyFailed ? (
            <p className="lobby-copy-error" role="alert">
              Copia non riuscita: tocca il link e copialo manualmente.
            </p>
          ) : shareNotice ? (
            <p className="lobby-share-notice" role="status">
              {shareNotice}
            </p>
          ) : null}
        </div>
      </div>
    </section>
  );

  return (
    <div className="ui-screen ui-lobby">
      <div className="lobby-shell">
        <header className="home-top lobby-top">
          <BrandLink />
          <span className="lobby-status-chip">
            <span className="lobby-status-chip__dot" aria-hidden="true" /> Stanza privata
          </span>
        </header>

        <main className="lobby-main">
          <div className="lobby-alerts">
            <ErrorBanner />
            <ConnectionBanner />
          </div>

          <section className="lobby-now" aria-labelledby="lobby-now-title">
            <div className="lobby-now__copy" role="status">
              <h1 id="lobby-now-title">{now.title}</h1>
              <p>{now.text}</p>
            </div>
            <HowToPlayButton />
          </section>

          {isHost ? ticket : null}

          <div className="lobby-grid">
            <div className="lobby-primary-col">
              <article className="ui-card ui-card--gilt lobby-card lobby-players-card" aria-labelledby="lobby-players-title">
                <div className="lobby-card__head">
                  <div>
                    <p className="ui-eyebrow">Giocatori</p>
                    <h2 id="lobby-players-title" className="card-title">
                      Chi c’è
                    </h2>
                  </div>
                  <span
                    className="lobby-count"
                    aria-label={`${playerCount} giocatori su ${maxPlayers} posti`}
                  >
                    <Users size={14} aria-hidden="true" /> {playerCount}/{maxPlayers}
                  </span>
                </div>

                <ul className="lobby-players">
                  {room.players.map((player, index) => {
                    const isMe = player.id === myId;
                    const canKick = isHost && !isMe;
                    return (
                      <li
                        key={player.id}
                        className={`lobby-player${isMe ? ' is-me' : ''}${player.connected ? '' : ' is-offline'}`}
                        style={{ '--pc': player.color } as CSSProperties}
                      >
                        <span className="lobby-player__seat" aria-hidden="true">
                          {String(index + 1).padStart(2, '0')}
                        </span>
                        {canKick ? (
                          <button
                            type="button"
                            className="btn btn-ghost lobby-kick"
                            onClick={() => kickPlayer(player.id)}
                            aria-label={`Rimuovi ${player.name} dalla stanza`}
                            title={`Rimuovi ${player.name} dalla stanza`}
                          >
                            <UserMinus size={16} aria-hidden="true" />
                          </button>
                        ) : null}

                        <div className="player-token-medal" aria-hidden="true">
                          <span className="player-token">
                            {player.tokenId ? <TokenGlyph id={player.tokenId} /> : <KeyRound size={24} />}
                          </span>
                        </div>

                        <div className="lobby-player__info">
                          <div className="lobby-player__name-row">
                            <span className="lobby-player__name" title={player.name}>
                              {player.name}
                            </span>
                          </div>
                          <span className="lobby-player__token-name">
                            {player.tokenId ? tokenName(theme, player.tokenId) : 'Pedina da scegliere'}
                          </span>
                        </div>

                        <div className="lobby-player__badges">
                          {player.isHost ? (
                            <span className="tag tag--host">
                              <Crown size={11} aria-hidden="true" /> Host
                            </span>
                          ) : null}
                          {isMe ? <span className="tag tag--me">Tu</span> : null}
                          {player.isBot ? (
                            <span className="tag tag--guest">
                              <Bot size={11} aria-hidden="true" /> Bot
                            </span>
                          ) : player.isGuest ? (
                            <span className="tag tag--guest">Ospite</span>
                          ) : null}
                          {!player.connected ? (
                            <span className="tag tag--offline" title="Disconnesso dalla stanza">
                              <WifiOff size={11} aria-hidden="true" /> Offline
                            </span>
                          ) : player.ready ? (
                            <span className="tag tag--ready">
                              <Check size={11} aria-hidden="true" /> Pronto
                            </span>
                          ) : player.isHost ? null : (
                            <span className="tag tag--waiting">
                              <Hourglass size={10} aria-hidden="true" /> In attesa
                            </span>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ul>

                {freeSeats > 0 ? (
                  <div className="lobby-open-seats">
                    <span className="lobby-open-seats__chairs" aria-hidden="true">
                      {Array.from({ length: Math.min(freeSeats, 6) }, (_, i) => (
                        <i key={i} />
                      ))}
                    </span>
                    <span>
                      {freeSeats === 1 ? 'C’è ancora 1 posto libero.' : `Ci sono ancora ${freeSeats} posti liberi.`}{' '}
                      <strong>Chi apre il link compare qui.</strong>
                    </span>
                    {isHost ? (
                      <button type="button" className="btn btn-secondary btn-sm lobby-add-bot" onClick={addBot}>
                        <Bot size={15} aria-hidden="true" /> Aggiungi un bot
                      </button>
                    ) : null}
                  </div>
                ) : null}
              </article>
            </div>

            <aside className="lobby-side-col" aria-label="Postazione personale e impostazioni">
              {me ? (
                <section className={`ui-card ui-card--gilt lobby-action-dock${isHost ? ' is-host' : ' is-guest'}`} aria-label="Stato e azioni della lobby">
                  <div className="lobby-action-dock__head">
                    <span className="lobby-action-dock__eyebrow">{isHost ? 'Inizio partita' : 'Sei pronto?'}</span>
                    {isHost ? null : (
                      <span className={`lobby-ready-pill${me.ready ? ' is-ready' : ''}`}>
                        <i aria-hidden="true" /> {me.ready ? 'Pronto' : 'Non pronto'}
                      </span>
                    )}
                  </div>

                  {isHost ? (
                    <div className="lobby-start">
                      <button
                        type="button"
                        className="btn btn-primary btn-lg btn-block"
                        disabled={!canStart}
                        onClick={startGame}
                        aria-describedby="lobby-start-hint"
                      >
                        <Play size={18} aria-hidden="true" /> Avvia partita
                      </button>
                      <p id="lobby-start-hint" className={`lobby-start__hint${canStart ? '' : ' is-blocked'}`}>
                        {startHint}
                      </p>
                    </div>
                  ) : (
                    <>
                      <div className="lobby-ready">
                        <Switch
                          id="lobby-ready"
                          checked={me.ready}
                          onChange={(checked) => setReady(checked)}
                          label={me.ready ? 'Sono pronto' : 'Tocca qui quando sei pronto'}
                          description={
                            me.ready
                              ? `${hostName} lo vede e può iniziare.`
                              : `Così ${hostName} sa che può iniziare.`
                          }
                        />
                      </div>
                      <div className="lobby-waiting-note" role="status">
                        <LoaderCircle size={18} className="is-spinning" aria-hidden="true" />
                        <div>
                          <strong>Tra poco si gioca</strong>
                          <span>
                            In attesa che <strong>{hostName}</strong> avvii la partita.
                          </span>
                        </div>
                      </div>
                    </>
                  )}
                </section>
              ) : null}

              {me ? (
                <section className="ui-card ui-card--gilt lobby-card lobby-token-card" aria-label="Scelta della pedina">
                  <div className="lobby-token-card__head">
                    <p className="ui-eyebrow">La tua pedina</p>
                    <p className="lobby-token-card__hint">
                      {me.tokenId
                        ? `Stai usando ${tokenName(theme, me.tokenId)}. Per cambiarla, toccane un’altra.`
                        : 'Scegli quella che vuoi muovere sul tabellone.'}
                    </p>
                  </div>
                  <TokenPicker
                    theme={theme}
                    value={me.tokenId}
                    onChange={(id) => {
                      if (id) chooseToken(id);
                    }}
                    label="Scegli la tua pedina"
                    name="lobby-token"
                    takenBy={takenBy}
                    compact
                    className="lobby-token-picker"
                  />
                </section>
              ) : null}

              {isHost ? <HostSettings room={room} /> : <RulesSummary room={room} />}

              <div className="lobby-exit-wrap">
                <button type="button" className="lobby-leave-btn" onClick={handleLeave}>
                  <LogOut size={15} aria-hidden="true" /> Esci dalla lobby
                </button>
              </div>
            </aside>
          </div>

          {isHost ? null : <div className="lobby-guest-ticket">{ticket}</div>}
        </main>

        <LobbyFooter />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                         Ingresso nella stanza (join)                       */
/* -------------------------------------------------------------------------- */

function LobbyJoin({ code, invalidCode = false }: { code: string; invalidCode?: boolean }) {
  const session = useGameStore((s) => s.session);
  const error = useGameStore((s) => s.error);
  const joinRoom = useGameStore((s) => s.joinRoom);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const clearError = useGameStore((s) => s.clearError);

  const [name, setName] = useState(chosenName(session?.name));
  const nameTouched = useRef(false);
  const nameRef = useRef<HTMLInputElement>(null);
  const [tokenId, setTokenId] = useState<TokenId | null>(null);
  const [attempted, setAttempted] = useState(false);
  const [joining, setJoining] = useState(false);
  const joiningRef = useRef(false);

  useEffect(() => {
    if (!nameTouched.current && session?.name) setName(chosenName(session.name));
  }, [session?.name]);

  const nameErr = attempted ? nameError(name) : null;
  const theme = getThemeSafe('classic');

  const handleSubmit = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (joiningRef.current) return;
    setAttempted(true);
    const cleaned = cleanName(name);
    if (nameError(cleaned)) {
      nameRef.current?.focus();
      return;
    }
    if (invalidCode || joining) return;
    joiningRef.current = true;
    setJoining(true);
    clearError();
    // Se lo store conserva ancora una stanza diversa, la si abbandona prima di entrare.
    if (useGameStore.getState().room) leaveRoom();
    try {
      await joinRoom(code, cleaned, tokenId ?? undefined);
    } catch {
      if (!useGameStore.getState().error) {
        useGameStore.setState({
          error: { code: 'CONNECTION_ERROR', message: 'Impossibile entrare nella stanza: controlla la connessione.' },
        });
      }
    } finally {
      joiningRef.current = false;
      setJoining(false);
    }
  };

  return (
    <div className="ui-screen ui-lobby ui-lobby--entry">
      <div className="lobby-shell">
        <header className="home-top">
          <BrandLink />
          <span className="lobby-status-chip">
            <span className="lobby-status-chip__dot" aria-hidden="true" /> Invito diretto
          </span>
        </header>

        <main className="lobby-entry-wrap">
          <section className="ui-card ui-card--gilt lobby-entry" aria-labelledby="lobby-entry-title">
            <div className={`lobby-entry__crest${invalidCode ? ' is-invalid' : ''}`} aria-hidden="true">
              {invalidCode ? <ShieldAlert size={26} /> : <KeyRound size={25} />}
            </div>
            <p className="luxe-kicker lobby-entry__kicker">{invalidCode ? 'Invito non riconosciuto' : 'Invito alla partita'}</p>

            {invalidCode ? (
              <>
                <h1 id="lobby-entry-title" className="card-title">
                  Codice stanza non valido
                </h1>
                {code ? <p className="lobby-entry__code">{code}</p> : null}
                <p className="card-desc">
                  Un codice stanza ha esattamente <strong>6 lettere o cifre</strong>. Controlla il link che ti è stato
                  mandato oppure chiedi all’host di condividerlo di nuovo.
                </p>
                <Link to="/" className="btn btn-primary btn-lg btn-block lobby-entry__cta">
                  <ArrowLeft size={18} aria-hidden="true" /> Torna alla home
                </Link>
              </>
            ) : (
              <>
                <h1 id="lobby-entry-title" className="card-title">
                  Entra nella stanza
                </h1>
                <div className="lobby-entry__code-frame">
                  <p className="lobby-entry__code" aria-label={`Codice stanza: ${code.split('').join(' ')}`}>
                    {code}
                  </p>
                  <span>◆</span>
                </div>
                <p className="card-desc">Un amico ti ha invitato a giocare a Monopoly. Scrivi il tuo nome ed entra: non serve registrarsi.</p>

                <div className="lobby-entry__alerts">
                  <ErrorBanner />
                  <ConnectionBanner />
                </div>

                <form className="form-stack" onSubmit={handleSubmit} noValidate>
                  <Field
                    id="lobby-join-name"
                    label="Il tuo nome"
                    error={nameErr}
                    hint="È il nome che vedranno i tuoi amici."
                  >
                    <input
                      ref={nameRef}
                      id="lobby-join-name"
                      className="ui-input"
                      type="text"
                      value={name}
                      onChange={(e) => {
                        nameTouched.current = true;
                        setName(e.target.value);
                      }}
                      placeholder="Es. Mario"
                      autoComplete="nickname"
                      aria-invalid={Boolean(nameErr)}
                      aria-describedby={nameErr ? 'lobby-join-name-error' : 'lobby-join-name-hint'}
                    />
                  </Field>

                  <TokenPicker
                    theme={theme}
                    value={tokenId}
                    onChange={setTokenId}
                    label="Pedina (facoltativa)"
                    name="lobby-join-token"
                    optional
                    compact
                    className="lobby-join-token-picker"
                  />

                  <button
                    type="submit"
                    className="btn btn-primary btn-lg btn-block"
                    disabled={joining}
                    aria-busy={joining}
                  >
                    {joining ? (
                      <LoaderCircle size={20} className="is-spinning" aria-hidden="true" />
                    ) : (
                      <DoorOpen size={20} aria-hidden="true" />
                    )}
                    {joining ? 'Ingresso in corso…' : `Entra nella stanza ${code}`}
                  </button>
                </form>

                <HowToPlayButton className="btn btn-secondary lobby-entry__help" />

                <div className="lobby-entry__links">
                  <Link to="/" className="lobby-entry__back">
                    <ArrowLeft size={15} aria-hidden="true" /> Torna alla home
                  </Link>
                  {error ? (
                    <span className="lobby-entry__error-hint">
                      La stanza potrebbe non esistere, essere al completo o avere già iniziato.
                    </span>
                  ) : null}
                </div>
              </>
            )}
          </section>
        </main>

        <LobbyFooter />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                      Stanza in partita / conclusa (attesa)                 */
/* -------------------------------------------------------------------------- */

function LobbyWaiting({ room }: { room: RoomState }) {
  const navigate = useNavigate();
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const playing = room.status === 'playing';

  const handleLeave = () => {
    leaveRoom();
    navigate('/');
  };

  return (
    <div className="ui-screen ui-lobby">
      <div className="lobby-shell">
        <header className="home-top">
          <BrandLink />
        </header>

        <div className="lobby-alerts lobby-alerts--center">
          <ErrorBanner />
          <ConnectionBanner />
        </div>

        <main className="lobby-waiting">
          <section className="ui-card ui-card--gilt lobby-waiting__card" aria-labelledby="lobby-waiting-title">
            <p className="luxe-kicker">Stanza {room.code}</p>
            {playing ? (
              <span className="lobby-waiting__spinner" aria-hidden="true">
                <LoaderCircle size={26} className="is-spinning" />
              </span>
            ) : null}
            <h1 id="lobby-waiting-title" className="card-title">
              {playing ? 'Partita in corso' : 'Partita conclusa'}
            </h1>
            <p className="card-desc">
              {playing
                ? 'Il tavolo è già stato avviato. Attendi un istante…'
                : 'La partita di questa stanza è terminata. Torna alla home per crearne una nuova o entra con un altro codice.'}
            </p>
            {!playing ? (
              <div className="lobby-waiting__actions">
                <button type="button" className="btn btn-primary btn-lg" onClick={handleLeave}>
                  <LogOut size={18} aria-hidden="true" /> Torna alla home
                </button>
              </div>
            ) : null}
          </section>
        </main>

        <LobbyFooter />
      </div>
    </div>
  );
}

/* -------------------------------------------------------------------------- */
/*                              LobbyScreen (route)                           */
/* -------------------------------------------------------------------------- */

export function LobbyScreen() {
  const params = useParams();
  const routeCode = normalizeCode(typeof params.code === 'string' ? params.code : '');
  const room = useGameStore((s) => s.room);
  const connect = useGameStore((s) => s.connect);

  useEffect(() => {
    connect();
  }, [connect]);

  if (!isCompleteCode(routeCode)) return <LobbyJoin code={routeCode} invalidCode />;
  if (!room || room.code.toUpperCase() !== routeCode) return <LobbyJoin code={routeCode} />;
  if (room.status === 'lobby') return <LobbyRoom room={room} />;
  return <LobbyWaiting room={room} />;
}
