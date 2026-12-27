import { useCallback, useEffect, useRef, useState, type CSSProperties } from 'react';
import { useNavigate } from 'react-router-dom';
import {
  Bot,
  Building2,
  Camera,
  Check,
  CircleHelp,
  Copy,
  Handshake,
  Lock,
  Menu,
  Move,
  Orbit,
  Pause,
  WifiOff,
} from 'lucide-react';
import type { CameraMode } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { ActionDock } from './ActionDock';
import { TradeBar } from './TradeBar';
import { SpaceCard } from './SpaceCard';
import { CoachTip } from './CoachTip';
import { HowToPlay } from './HowToPlay';
import { CameraControls } from './CameraControls';
import { PlayerSheet } from './PlayerSheet';
import { haptic, useScreenAwake } from './mobile';
import { PropertyCardsGallery } from './PropertyCardsGallery';
import { MenuScreen } from './MenuScreen';
import { GameResults } from './GameResults';
import { MatchLimit } from './MatchLimit';
import { ReactionBubbles, ReactionPicker } from './Reactions';
import { ConnectionBanner, ErrorBanner } from './Feedback';
import { TokenGlyph } from './tokens';
import { useCopyFeedback } from './clipboard';
import { currencyOf, deckLabel, formatMoney, getThemeSafe, ownedPropertyIds } from './theme';
import './luxe-hud/hud-luxe.css';
import './luxe-hud/hud-mobile.css';

const CAMERA_LABELS: Record<CameraMode, string> = {
  overview: 'Panoramica',
  dynamic: 'Dinamica',
  free: 'Libera',
};

const CAMERA_NEXT: Record<CameraMode, CameraMode> = {
  overview: 'dynamic',
  dynamic: 'free',
  free: 'overview',
};

/**
 * HUD di gioco — tavolo contemporaneo.
 *
 * Superfici chiare e compatte attorno al tabellone 3D:
 * - barra superiore composta (monogramma + stanza, pillola turno, icon-chip rotonde);
 * - rail giocatori verticale solo desktop (≥1100px), striscia compatta sotto i 1100px;
 * - telefono: navigazione in basso (verticale) o due colonne ai lati del tabellone (orizzontale),
 *   vedi `hud-mobile.css`;
 * - dock comandi flottante centrato (`ActionDock`) oppure comandante scambio (`TradeBar`);
 * - viste piene (`properties` / `menu`) sostituiscono interamente l'HUD senza sovrapporsi.
 */
export function GameHud() {
  const navigate = useNavigate();
  const room = useGameStore((s) => s.room);
  const game = useGameStore((s) => s.game ?? s.room?.game ?? null);
  const storeMyId = useGameStore((s) => s.myId);
  const session = useGameStore((s) => s.session);
  const paused = useGameStore((s) => s.paused);
  const reducedMotion = useGameStore((s) => s.reducedMotion);
  const cameraMode = useGameStore((s) => s.cameraMode);
  const setCameraMode = useGameStore((s) => s.setCameraMode);
  const activeView = useGameStore((s) => s.activeView);
  const setActiveView = useGameStore((s) => s.setActiveView);
  const liveAnnouncement = useGameStore((s) => s.liveAnnouncement);
  const readyModal = useGameStore((s) => s.presentation.readyModal);
  const leaveRoom = useGameStore((s) => s.leaveRoom);
  const returnToLobby = useGameStore((s) => s.returnToLobby);
  const setPaused = useGameStore((s) => s.setPaused);

  const selectedSpace = useGameStore((s) => s.selectedSpace);
  const selectSpace = useGameStore((s) => s.selectSpace);
  const busy = useGameStore((s) => s.presentation.busy);

  const [openPlayer, setOpenPlayer] = useState<string | null>(null);
  const [helpOpen, setHelpOpen] = useState(false);
  const closePlayer = useCallback(() => setOpenPlayer(null), []);
  const closeSpace = useCallback(() => selectSpace(null), [selectSpace]);

  // Le schede non restano aperte sopra dadi, pedine e carte in movimento, né sopra una nuova decisione.
  useEffect(() => {
    if (!busy && !readyModal) return;
    selectSpace(null);
    setOpenPlayer(null);
  }, [busy, readyModal, selectSpace]);
  // Una scheda alla volta.
  useEffect(() => {
    if (selectedSpace !== null || activeView !== 'game') setOpenPlayer(null);
  }, [selectedSpace, activeView]);

  useScreenAwake(Boolean(game && game.phase !== 'game_over'));
  const isMyTurn = Boolean(game && storeMyId && game.activePlayerId === storeMyId && game.phase !== 'game_over');
  useEffect(() => {
    if (isMyTurn && !useGameStore.getState().muted) haptic([30, 60, 30]);
  }, [isMyTurn]);

  const { copied, copy } = useCopyFeedback(2000);
  const playersStripRef = useRef<HTMLUListElement>(null);
  const activePlayerId = game?.activePlayerId ?? null;

  // Nella striscia compatta (tablet/mobile) porta in vista chi ha il turno.
  useEffect(() => {
    if (!activePlayerId) return;
    const strip = playersStripRef.current;
    const chip = strip?.querySelector<HTMLElement>('[data-active="true"]');
    if (!strip || !chip) return;
    if (strip.clientWidth === 0 || strip.scrollWidth <= strip.clientWidth + 4) return;
    const stripRect = strip.getBoundingClientRect();
    const chipRect = chip.getBoundingClientRect();
    if (chipRect.left >= stripRect.left - 1 && chipRect.right <= stripRect.right + 1) return;
    const delta = chipRect.left + chipRect.width / 2 - (stripRect.left + stripRect.width / 2);
    const max = strip.scrollWidth - strip.clientWidth;
    const left = Math.max(0, Math.min(max, strip.scrollLeft + delta));
    if (typeof strip.scrollTo === 'function') {
      try {
        strip.scrollTo({ left, behavior: reducedMotion ? 'auto' : 'smooth' });
      } catch {
        strip.scrollLeft = left;
      }
    } else {
      strip.scrollLeft = left;
    }
  }, [activePlayerId, reducedMotion, activeView]);

  if (!room || !game) return null;

  // Viste piene locali: sostituiscono l'HUD, senza barra superiore o dock sopra.
  if (activeView === 'properties') {
    return (
      <>
        <div className="sr-only" aria-live="polite" role="status" aria-atomic="true">
          {liveAnnouncement}
        </div>
        <PropertyCardsGallery onClose={() => setActiveView('game')} />
      </>
    );
  }
  if (activeView === 'menu') {
    return (
      <>
        <div className="sr-only" aria-live="polite" role="status" aria-atomic="true">
          {liveAnnouncement}
        </div>
        <MenuScreen onClose={() => setActiveView('game')} />
      </>
    );
  }

  const myId = storeMyId || session?.playerId || '';
  const theme = getThemeSafe(game.themeId ?? room.settings.themeId);
  const currency = currencyOf(theme);
  const isHost = room.hostId === myId;
  const isPaused = paused || Boolean(room.paused);
  const connectedMap = new Map(room.players.map((p) => [p.id, p.connected || p.autopilot === true]));
  const botIds = new Set(room.players.filter((p) => p.isBot || p.autopilot).map((p) => p.id));
  const incomingTrades = game.trades.filter((t) => t.toPlayerId === myId).length;
  const myPropertyCount = ownedPropertyIds(game, myId).length;
  const tradeOpen = activeView === 'trade';
  const cameraLabel = CAMERA_LABELS[cameraMode] ?? CAMERA_LABELS.overview;
  const CameraIcon = cameraMode === 'dynamic' ? Orbit : cameraMode === 'free' ? Move : Camera;

  const activePlayer = game.players.find((p) => p.id === game.activePlayerId) ?? null;
  const myTurnNow = Boolean(activePlayer && activePlayer.id === myId && !activePlayer.bankrupt);
  const turnText = isPaused
    ? 'Partita in pausa'
    : game.phase === 'game_over'
      ? 'Partita conclusa'
      : myTurnNow
        ? 'Il tuo turno'
        : `Turno di ${activePlayer?.name ?? '…'}`;

  // La carta è pubblica: a schermo si legge in 3D, qui la si annuncia agli screen reader di tutti.
  const pendingCard = readyModal === 'card' && game.pendingCard?.text ? game.pendingCard : null;
  const cardDrawer = pendingCard ? game.players.find((p) => p.id === pendingCard.playerId) ?? null : null;
  const cardSrText = pendingCard
    ? `${pendingCard.playerId === myId ? '' : `${cardDrawer?.name ?? 'Un giocatore'} ha pescato. `}Carta ${deckLabel(theme, pendingCard.deck)}: ${pendingCard.text}`
    : '';
  const statusText = pendingCard ? '' : liveAnnouncement;

  const togglePlayer = (id: string) => {
    selectSpace(null);
    setOpenPlayer((cur) => (cur === id ? null : id));
  };
  const sheetPlayer = openPlayer && !tradeOpen && !busy && game.players.some((p) => p.id === openPlayer) ? openPlayer : null;
  // Telefono in verticale: tutti i giocatori in vista, su una riga fino a 4 e poi su due.
  const count = game.players.length;
  const stripCols = count <= 4 ? count : Math.ceil(count / 2);

  const openProperties = () => setActiveView('properties');
  const openMenu = () => setActiveView('menu');
  const toggleTrade = () => setActiveView(tradeOpen ? 'game' : 'trade');
  const cycleCamera = () => setCameraMode(CAMERA_NEXT[cameraMode] ?? 'overview');
  const handleExit = () => {
    leaveRoom();
    navigate('/');
  };

  return (
    <div className={`ui-hud luxe-hud${reducedMotion ? ' is-reduced' : ''}${tradeOpen ? ' is-trade' : ''}${count > 4 ? ' is-crowded' : ''}`}
      style={{ '--strip-cols': stripCols, '--strip-rows': count <= 4 ? 1 : 2 } as CSSProperties}
    >
      <header className="hud-top">
        <div className="hud-top__bar">
          <div className="hud-room" title={`Stanza ${room.code}`}>
            <span className="hud-room__mark" aria-hidden="true">
              M
            </span>
            <strong className="hud-room__code" aria-label={`Codice stanza ${room.code.split('').join(' ')}`}>
              {room.code}
            </strong>
            <button
              type="button"
              className="hud-iconbtn hud-room__copy"
              onClick={() => {
                void copy(room.code);
              }}
              aria-label={copied ? 'Codice stanza copiato' : 'Copia codice stanza'}
              title={copied ? 'Copiato!' : 'Copia codice stanza'}
            >
              {copied ? <Check size={13} aria-hidden="true" /> : <Copy size={13} aria-hidden="true" />}
            </button>
            <button
              type="button"
              className="hud-iconbtn"
              onClick={() => setHelpOpen(true)}
              aria-label="Come si gioca"
              title="Come si gioca"
            >
              <CircleHelp size={17} aria-hidden="true" />
            </button>
            {isPaused ? (
              <span className="hud-chip hud-chip--warn" title="Partita in pausa">
                <Pause size={10} aria-hidden="true" />
                <span className="hud-chip__text">Pausa</span>
              </span>
            ) : null}
          </div>

          <div className={`hud-turn-pill${myTurnNow ? ' is-mine' : ''}`} title={turnText}>
            <span
              className="hud-turn-pill__token"
              style={activePlayer ? ({ '--pc': activePlayer.color } as CSSProperties) : undefined}
              aria-hidden="true"
            >
              {activePlayer && !isPaused && game.phase !== 'game_over' ? (
                <TokenGlyph id={activePlayer.tokenId} />
              ) : (
                <Pause size={12} />
              )}
            </span>
            <span className="hud-turn-pill__label">{turnText}</span>
            <MatchLimit game={game} clock={room.clock} />
          </div>

          <nav className="hud-actions" aria-label="Azioni di gioco">
            <button
              type="button"
              className="hud-action"
              onClick={openProperties}
              aria-label="Le mie proprietà"
              title={`Le mie proprietà (${myPropertyCount})`}
            >
              <Building2 size={17} aria-hidden="true" />
              <span className="hud-action__badge hud-action__badge--soft" aria-hidden="true">
                {myPropertyCount > 99 ? '99+' : myPropertyCount}
              </span>
              <span className="hud-action__label" aria-hidden="true">
                Proprietà
              </span>
            </button>
            <button
              type="button"
              className={`hud-action${tradeOpen ? ' is-active' : ''}`}
              onClick={toggleTrade}
              aria-pressed={tradeOpen}
              aria-label="Scambia"
              title={
                tradeOpen
                  ? 'Chiudi scambio'
                  : incomingTrades > 0
                    ? `Scambia — ${incomingTrades} ${incomingTrades === 1 ? 'offerta' : 'offerte'} in arrivo`
                    : 'Scambia'
              }
            >
              <Handshake size={17} aria-hidden="true" />
              {incomingTrades > 0 ? (
                <span className="hud-action__badge" aria-hidden="true">
                  {incomingTrades > 9 ? '9+' : incomingTrades}
                </span>
              ) : null}
              <span className="hud-action__label" aria-hidden="true">
                Scambia
              </span>
            </button>
            <button
              type="button"
              className="hud-action"
              onClick={cycleCamera}
              aria-label={`Camera: ${cameraLabel}`}
              title={`Camera: ${cameraLabel} — clicca per cambiare`}
            >
              <CameraIcon size={17} aria-hidden="true" />
              <span className="hud-action__label" aria-hidden="true">
                Vista
              </span>
            </button>
            <button type="button" className="hud-action" onClick={openMenu} aria-label="Menu" title="Menu">
              <Menu size={17} aria-hidden="true" />
              <span className="hud-action__label" aria-hidden="true">
                Menu
              </span>
            </button>
          </nav>

          <div className="hud-top__break" aria-hidden="true" />

          {/* Striscia compatta per tablet e mobile (<1100px): nascosta via CSS sul rail desktop. */}
          <ul className={`hud-strip${stripCols >= 4 ? ' is-tight' : ''}`} ref={playersStripRef} aria-label="Giocatori della partita">
            {game.players.map((player) => {
              const isMe = player.id === myId;
              const isActive = player.id === game.activePlayerId && !player.bankrupt;
              const connected = connectedMap.get(player.id) !== false;
              return (
                <li
                  key={player.id}
                  className={`hud-player${isActive ? ' is-active' : ''}${isMe ? ' is-me' : ''}${player.bankrupt ? ' is-bankrupt' : ''}${connected ? '' : ' is-offline'}`}
                  style={{ '--pc': player.color } as CSSProperties}
                  data-active={isActive ? 'true' : undefined}
                  aria-current={isActive ? 'true' : undefined}
                  title={`${player.name}${isMe ? ' (tu)' : ''} · ${formatMoney(player.cash, currency)}`}
                >
                  <button
                    type="button"
                    className="hud-player__open"
                    onClick={() => togglePlayer(player.id)}
                    aria-expanded={openPlayer === player.id}
                    aria-label={`Scheda di ${player.name}`}
                  />
                  <span className="hud-player__token" aria-hidden="true">
                    <TokenGlyph id={player.tokenId} />
                  </span>
                  <span className="hud-player__name">{player.name}</span>
                  <span className="hud-player__cash">{formatMoney(player.cash, currency)}</span>
                  {isActive ? <span className="hud-pulse" aria-hidden="true" /> : null}
                  {player.inJail && !player.bankrupt ? (
                    <span className="hud-flag hud-flag--jail" title="In prigione">
                      <Lock size={10} aria-hidden="true" />
                      <span className="sr-only">In prigione</span>
                    </span>
                  ) : null}
                  {!connected ? (
                    <span className="hud-strip-offline" title="Offline">
                      <WifiOff size={11} aria-hidden="true" />
                      <span className="sr-only">Offline</span>
                    </span>
                  ) : null}
                  {player.bankrupt ? <span className="sr-only">Fallito</span> : null}
                </li>
              );
            })}
          </ul>
        </div>
      </header>

      {/* Rail giocatori verticale (solo desktop ≥1100px via media query). */}
      <aside className="hud-rail" aria-label="Giocatori al tavolo">
        <ul className="hud-rail__list">
          {game.players.map((player) => {
            const isMe = player.id === myId;
            const isActive = player.id === game.activePlayerId && !player.bankrupt;
            const connected = connectedMap.get(player.id) !== false;
            const count = ownedPropertyIds(game, player.id).length;
            const inJail = player.inJail && !player.bankrupt;
            return (
              <li
                key={player.id}
                className={`hud-rail-card${isActive ? ' is-active' : ''}${isMe ? ' is-me' : ''}${player.bankrupt ? ' is-bankrupt' : ''}${connected ? '' : ' is-offline'}${inJail ? ' in-jail' : ''}`}
                style={{ '--pc': player.color } as CSSProperties}
              >
                <button
                  type="button"
                  className="hud-player__open"
                  onClick={() => togglePlayer(player.id)}
                  aria-expanded={openPlayer === player.id}
                  aria-label={`Scheda di ${player.name}`}
                />
                <span className="hud-rail-card__token" aria-hidden="true">
                  <TokenGlyph id={player.tokenId} />
                </span>
                <div className="hud-rail-card__body">
                  <div className="hud-rail-card__top">
                    <span className="hud-rail-card__name">{player.name}</span>
                    {isMe ? <span className="hud-rail-card__tu">TU</span> : null}
                    {isActive ? <span className="hud-pulse" aria-hidden="true" /> : null}
                    {inJail ? (
                      <span className="hud-rail-card__flag" title="In prigione">
                        <Lock size={11} aria-hidden="true" />
                        <span className="sr-only">In prigione</span>
                      </span>
                    ) : null}
                    {botIds.has(player.id) ? (
                      <span className="hud-rail-card__flag" title="Gioca un bot">
                        <Bot size={12} aria-hidden="true" />
                        <span className="sr-only">Gioca un bot</span>
                      </span>
                    ) : null}
                    {!connected ? (
                      <span className="hud-rail-card__offline" title="Offline">
                        <WifiOff size={10} aria-hidden="true" />
                        Offline
                      </span>
                    ) : null}
                  </div>
                  <div className="hud-rail-card__bottom">
                    <strong className="hud-rail-card__cash">{formatMoney(player.cash, currency)}</strong>
                    <span className="hud-rail-card__props" title={`${count} proprietà possedute`}>
                      <Building2 size={11} aria-hidden="true" />
                      {count}
                      <span className="sr-only"> proprietà</span>
                    </span>
                    {player.bankrupt ? <span className="hud-rail-card__bankrupt">Fallito</span> : null}
                  </div>
                </div>
              </li>
            );
          })}
        </ul>
      </aside>

      {selectedSpace !== null && !tradeOpen && !busy ? (
        <SpaceCard
          key={selectedSpace}
          game={game}
          theme={theme}
          myId={myId}
          index={selectedSpace}
          onClose={closeSpace}
          onOpenProperties={openProperties}
        />
      ) : null}

      {sheetPlayer ? (
        <PlayerSheet
          key={sheetPlayer}
          game={game}
          theme={theme}
          myId={myId}
          playerId={sheetPlayer}
          connected={connectedMap.get(sheetPlayer) !== false}
          onClose={closePlayer}
          onOpenProperties={openProperties}
          onSelectSpace={selectSpace}
        />
      ) : null}

      {!tradeOpen ? <CameraControls layout="wide" /> : null}
      {!tradeOpen && selectedSpace === null && !sheetPlayer ? <CameraControls layout="compact" /> : null}

      <ReactionBubbles players={game.players} />
      {!tradeOpen && selectedSpace === null && !sheetPlayer ? <ReactionPicker players={game.players} myId={myId} /> : null}

      <div className={`hud-dock-wrap${tradeOpen ? ' hud-dock-wrap--trade' : ''}`}>
        <CoachTip
          game={game}
          myId={myId}
          currency={currency}
          hidden={tradeOpen || isPaused || helpOpen || selectedSpace !== null || sheetPlayer !== null}
          onHelp={() => setHelpOpen(true)}
        />
        {readyModal === 'gameover' && !tradeOpen ? <GameResults game={game} theme={theme} myId={myId} /> : null}
        {tradeOpen ? (
          <TradeBar game={game} theme={theme} myId={myId} currency={currency} />
        ) : (
          <ActionDock
            game={game}
            theme={theme}
            myId={myId}
            currency={currency}
            isPaused={isPaused}
            isHost={isHost}
            connectedMap={connectedMap}
            onOpenProperties={openProperties}
            onOpenTrade={() => setActiveView('trade')}
            onResume={() => setPaused(false)}
            onReturnToLobby={returnToLobby}
            onExit={handleExit}
          />
        )}
      </div>

      {helpOpen ? <HowToPlay onClose={() => setHelpOpen(false)} /> : null}

      <div className="hud-feedback">
        <ErrorBanner />
        <ConnectionBanner />
      </div>

      <div className="sr-only" aria-live="polite" role="status" aria-atomic="true">
        {statusText}
      </div>
      <div className="sr-only" aria-live="polite" role="status" aria-atomic="true">
        {cardSrText}
      </div>
      <div className="sr-only" role="status" aria-live="polite" aria-atomic="true">
        {copied ? 'Codice stanza copiato negli appunti.' : ''}
      </div>
    </div>
  );
}
