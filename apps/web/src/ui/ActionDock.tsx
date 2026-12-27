import { useCallback, useEffect, useRef, useState } from 'react';
import { Check, Coins, Dices, KeyRound, Landmark, LoaderCircle, Lock, Pause, Play, WifiOff } from 'lucide-react';
import type { GameCommand, GameView, Theme } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { RollSummary } from './DiceFace';
import { RollButton } from './RollButton';
import { AuctionBar, CardBar, DebtBar, GameOverBar, PurchaseBar } from './PhaseBars';
import { HostPlayerActions } from './HostPlayerActions';
import { formatMoney } from './theme';

export interface ActionDockProps {
  game: GameView;
  theme: Theme;
  myId: string;
  currency: string;
  isPaused: boolean;
  isHost: boolean;
  /** Mappa id giocatore -> connesso (da room.players). */
  connectedMap: Map<string, boolean>;
  onOpenProperties: () => void;
  onOpenTrade: () => void;
  onResume: () => void;
  onReturnToLobby: () => void;
  onExit: () => void;
}

/**
 * Comandante flottante inferiore ("Solo carte", tavolo contemporaneo).
 *
 * Due zone: contesto a sinistra (kicker, titolo su una riga, riepilogo dadi a pillola
 * e micro-nota essenziale), azioni a destra. Nessuna modale, nessuna barra a tutta larghezza.
 */
export function ActionDock({
  game,
  theme,
  myId,
  currency,
  isPaused,
  isHost,
  connectedMap,
  onOpenProperties,
  onOpenTrade,
  onResume,
  onReturnToLobby,
  onExit,
}: ActionDockProps) {
  const busy = useGameStore((s) => s.presentation.busy);
  const readyModal = useGameStore((s) => s.presentation.readyModal);
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);

  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<string | null>(null);
  const lockRef = useRef(false);

  useEffect(() => {
    setLocalError(null);
  }, [game.phase, game.activePlayerId, game.turnNumber]);

  const run = useCallback(
    async (key: string, command: GameCommand) => {
      if (lockRef.current) return true;
      lockRef.current = true;
      setBusyKey(key);
      setLocalError(null);
      try {
        const res = await sendCommand(command);
        if (!res.ok) {
          clearError();
          setLocalError(res.message);
        }
        return res.ok;
      } finally {
        lockRef.current = false;
        setBusyKey(null);
      }
    },
    [clearError, sendCommand],
  );

  const roll = useCallback(() => run('roll', { type: 'ROLL_DICE' }), [run]);

  /* --------------------------------- pausa --------------------------------- */

  if (isPaused) {
    return (
      <section
        className="action-dock action-dock--status action-dock--paused"
        role="status"
        aria-live="polite"
        aria-label="Partita in pausa"
      >
        <span className="action-dock__status-icon action-dock__status-icon--warn" aria-hidden="true">
          <Pause size={17} />
        </span>
        <div className="action-dock__status-copy">
          <strong>Partita in pausa</strong>
          <span>{isHost ? 'Il tavolo è fermo: riprendi quando vuoi.' : 'In attesa che l’host riprenda la partita.'}</span>
        </div>
        {isHost ? (
          <button type="button" className="btn btn-primary" onClick={onResume}>
            <Play size={16} aria-hidden="true" /> Riprendi
          </button>
        ) : null}
      </section>
    );
  }

  /* ------------------------- presentazione in corso ------------------------- */

  if (busy) {
    return (
      <section
        className="action-dock action-dock--status action-dock--busy"
        role="status"
        aria-live="polite"
        aria-label="Presentazione in corso"
      >
        <span className="luxe-spinner" aria-hidden="true" />
        <span className="action-dock__status-label">Azione in corso…</span>
      </section>
    );
  }

  /* --------------------- giocatore in attesa offline ------------------------ */

  const phase = game.phase;
  const me = game.players.find((p) => p.id === myId) ?? null;
  const activePlayer = game.players.find((p) => p.id === game.activePlayerId) ?? null;
  const activeName = activePlayer?.name ?? 'Giocatore';
  const myTurn = game.activePlayerId === myId && Boolean(me) && !me?.bankrupt;

  const alive = game.players.filter((p) => !p.bankrupt);
  const nextPlayer = alive[(alive.findIndex((p) => p.id === game.activePlayerId) + 1) % alive.length] ?? null;
  const thenMe = nextPlayer?.id === myId ? ' Poi tocca a te.' : '';

  let waitingOnId: string | null = null;
  if (readyModal === 'purchase') waitingOnId = game.pendingPurchase?.playerId ?? null;
  else if (readyModal === 'card') waitingOnId = game.pendingCard?.playerId ?? null;
  else if (readyModal === 'debt') waitingOnId = game.debt?.debtorId ?? null;
  else if (readyModal === null && (phase === 'awaiting_roll' || phase === 'awaiting_end_turn')) {
    waitingOnId = game.activePlayerId;
  }
  const waitingOn = waitingOnId ? game.players.find((p) => p.id === waitingOnId) ?? null : null;
  const waitingOffline = Boolean(
    waitingOn &&
      waitingOnId &&
      waitingOnId !== myId &&
      !waitingOn.bankrupt &&
      connectedMap.get(waitingOnId) === false,
  );

  if (waitingOffline && waitingOn) {
    return (
      <section
        className="action-dock action-dock--status action-dock--offline"
        role="status"
        aria-live="polite"
      >
        <span className="action-dock__status-icon" aria-hidden="true">
          <WifiOff size={16} />
        </span>
        <div className="action-dock__status-copy">
          <strong>In attesa di {waitingOn.name}…</strong>
          <span>{isHost
              ? 'È offline. Un bot può giocare al suo posto finché non rientra.'
              : 'Il giocatore è offline: la partita riprende appena rientra.'}</span>
        </div>
        <HostPlayerActions key={waitingOn.id} playerId={waitingOn.id} />
      </section>
    );
  }

  /* --------------------- prompt di fase (solo se pronti) -------------------- */

  if (readyModal === 'purchase') {
    return <PurchaseBar game={game} theme={theme} myId={myId} currency={currency} />;
  }
  if (readyModal === 'auction') {
    return <AuctionBar game={game} theme={theme} myId={myId} currency={currency} />;
  }
  if (readyModal === 'card') {
    return <CardBar game={game} theme={theme} myId={myId} currency={currency} />;
  }
  if (readyModal === 'debt') {
    return (
      <DebtBar
        game={game}
        theme={theme}
        myId={myId}
        currency={currency}
        onOpenProperties={onOpenProperties}
        onOpenTrade={onOpenTrade}
      />
    );
  }
  if (readyModal === 'gameover') {
    return (
      <GameOverBar
        game={game}
        theme={theme}
        myId={myId}
        currency={currency}
        onReturnToLobby={onReturnToLobby}
        onExit={onExit}
      />
    );
  }

  /* --------------------------- awaiting_roll ------------------------------- */

  if (phase === 'awaiting_roll') {
    if (!myTurn || !me) {
      return (
        <section className="action-dock action-dock--turn action-dock--waiting" role="status" aria-live="polite">
          <div className="action-dock__lead">
            <p className="action-dock__eyebrow">Turno {game.turnNumber} · In attesa</p>
            <div className="action-dock__title-row">
              <strong className="action-dock__title">Turno di {activeName}</strong>
              <RollSummary />
            </div>
            <p className="action-dock__sub">
              {me?.bankrupt
                ? 'Sei fuori dalla partita: puoi assistere o scambiare.'
                : activePlayer?.inJail
                  ? `${activeName} è in prigione e prova a uscire.${thenMe}`
                  : `Sta per lanciare i dadi.${thenMe}`}
            </p>
          </div>
          <span className="action-dock__turn-gem" aria-hidden="true">
            <Dices size={17} />
          </span>
        </section>
      );
    }

    const turnBusy = busyKey !== null;
    const errors = localError ? (
      <p className="phase-bar__error" role="alert">
        {localError}
      </p>
    ) : null;

    if (me.inJail) {
      const jailTurns = me.jailTurns ?? 0;
      const attempt = Math.min(3, jailTurns + 1);
      const thirdAttempt = jailTurns >= 2;
      const cards = me.jailCards ?? { chance: 0, community: 0 };
      const chanceCards = cards.chance ?? 0;
      const communityCards = cards.community ?? 0;
      const totalCards = chanceCards + communityCards;
      const fine = 50;
      const canPayFine = me.cash >= fine;
      const missingFine = Math.max(0, fine - me.cash);
      const fineLabel = `Paga ${formatMoney(fine, currency)}`;

      const note = thirdAttempt
        ? `Ultimo tentativo: senza doppio paghi ${formatMoney(fine, currency)}.`
        : !canPayFine
          ? `Ti mancano ${formatMoney(missingFine, currency)} per la cauzione.`
          : null;

      return (
        <section
          className="action-dock action-dock--turn action-dock--roll action-dock--jail"
          aria-label="Azioni del turno in prigione"
        >
          <div className="action-dock__lead">
            <p className="action-dock__eyebrow">
              <Lock size={11} aria-hidden="true" /> In prigione · Turno {game.turnNumber} · {attempt}/3
            </p>
            <div className="action-dock__title-row">
              <strong className="action-dock__title">Scegli come uscire</strong>
              <span className="jail-attempts" aria-hidden="true">
                {[0, 1, 2].map((i) => (
                  <span key={i} className={`jail-dot${i < jailTurns ? ' is-used' : ''}`} />
                ))}
              </span>
            </div>
            {note ? <p className="action-dock__sub action-dock__sub--warn">{note}</p> : null}
            {errors}
          </div>

          {/* Tre zone con lati uguali: il lancio resta sull'asse della pagina con qualunque numero di carte. */}
          <div className="roll-zones">
            <div className="roll-zones__side roll-zones__side--start">
              <button
                type="button"
                className="btn btn-secondary"
                onClick={() => {
                  void run('fine', { type: 'PAY_JAIL_FINE' });
                }}
                disabled={turnBusy || !canPayFine}
                title={!canPayFine ? `Ti mancano ${formatMoney(missingFine, currency)}` : fineLabel}
                aria-label={
                  !canPayFine
                    ? `${fineLabel} — non disponibile: ti mancano ${formatMoney(missingFine, currency)}`
                    : fineLabel
                }
              >
                {busyKey === 'fine' ? (
                  <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
                ) : (
                  <Coins size={15} aria-hidden="true" />
                )}
                {fineLabel}
              </button>
            </div>

            <RollButton label="Tira per il doppio" loading={busyKey === 'roll'} disabled={turnBusy} onRoll={roll} />

            <div className="roll-zones__side roll-zones__side--end">
              {totalCards > 0 && chanceCards > 0 && communityCards > 0 ? (
                <>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      void run('card-chance', { type: 'USE_JAIL_CARD', deck: 'chance' });
                    }}
                    disabled={turnBusy}
                    title="Usa carta uscita di prigione (Probabilità)"
                    aria-label={`Usa carta Probabilità (${chanceCards})`}
                  >
                    <KeyRound size={14} aria-hidden="true" /> Usa carta P. ({chanceCards})
                  </button>
                  <button
                    type="button"
                    className="btn btn-secondary"
                    onClick={() => {
                      void run('card-community', { type: 'USE_JAIL_CARD', deck: 'community' });
                    }}
                    disabled={turnBusy}
                    title="Usa carta uscita di prigione (Imprevisti)"
                    aria-label={`Usa carta Imprevisti (${communityCards})`}
                  >
                    <KeyRound size={14} aria-hidden="true" /> Usa carta I. ({communityCards})
                  </button>
                </>
              ) : totalCards > 0 ? (
                <button
                  type="button"
                  className="btn btn-secondary"
                  onClick={() => {
                    void run('card', { type: 'USE_JAIL_CARD', deck: chanceCards > 0 ? 'chance' : 'community' });
                  }}
                  disabled={turnBusy}
                  title="Usa carta esci di prigione"
                >
                  <KeyRound size={14} aria-hidden="true" /> Usa carta ({totalCards})
                </button>
              ) : null}
            </div>
          </div>
        </section>
      );
    }

    const isDoubleAgain = game.rollAgain;
    const thirdDoubleRisk = isDoubleAgain && game.doublesCount >= 2;

    return (
      <section className="action-dock action-dock--turn action-dock--roll" aria-label="Azioni del tuo turno">
        <div className="action-dock__lead">
          <p className="action-dock__eyebrow">
            {isDoubleAgain ? 'Doppio · tira ancora' : `Turno ${game.turnNumber}`}
          </p>
          <div className="action-dock__title-row">
            <strong className="action-dock__title">{isDoubleAgain ? 'Hai fatto doppio!' : 'È il tuo turno'}</strong>
            <RollSummary />
          </div>
          {thirdDoubleRisk ? (
            <p className="action-dock__sub action-dock__sub--warn">Terzo doppio di fila: finiresti in prigione.</p>
          ) : null}
          {errors}
        </div>

        <div className="action-dock__actions">
          <RollButton label="Lancia i dadi" loading={busyKey === 'roll'} disabled={busyKey !== null} onRoll={roll} />
        </div>
      </section>
    );
  }

  /* --------------------------- awaiting_end_turn --------------------------- */

  if (phase === 'awaiting_end_turn') {
    if (!myTurn) {
      return (
        <section className="action-dock action-dock--turn action-dock--waiting" role="status" aria-live="polite">
          <div className="action-dock__lead">
            <p className="action-dock__eyebrow">Turno {game.turnNumber} · Fine mossa</p>
            <div className="action-dock__title-row">
              <strong className="action-dock__title">Turno di {activeName}</strong>
              <RollSummary />
            </div>
            <p className="action-dock__sub">
              {`Ha mosso e sta per finire il turno.${thenMe}`}
            </p>
          </div>
          <span className="action-dock__turn-gem" aria-hidden="true">
            <Dices size={17} />
          </span>
        </section>
      );
    }

    return (
      <section className="action-dock action-dock--turn" aria-label="Azioni di fine turno">
        <div className="action-dock__lead">
          <p className="action-dock__eyebrow">Turno {game.turnNumber} · Fine mossa</p>
          <div className="action-dock__title-row">
            <strong className="action-dock__title">Mossa completata</strong>
            <RollSummary />
          </div>
          <p className="action-dock__sub">
            {nextPlayer && nextPlayer.id !== myId
              ? `Premi “Fine turno” e tocca a ${nextPlayer.name}.`
              : 'Premi “Fine turno” per continuare.'}
          </p>
          {localError ? (
            <p className="phase-bar__error" role="alert">
              {localError}
            </p>
          ) : null}
        </div>

        <div className="action-dock__actions">
          <button
            type="button"
            className="btn btn-secondary"
            onClick={onOpenProperties}
            title="Apri le tue carte proprietà"
          >
            <Landmark size={15} aria-hidden="true" /> Gestisci proprietà
          </button>
          <button
            type="button"
            className="btn btn-primary btn-lg"
            onClick={() => {
              void run('end', { type: 'END_TURN' });
            }}
            disabled={busyKey !== null}
          >
            {busyKey === 'end' ? (
              <LoaderCircle size={18} className="is-spinning" aria-hidden="true" />
            ) : (
              <Check size={18} aria-hidden="true" />
            )}
            Fine turno
          </button>
        </div>
      </section>
    );
  }

  // Fase con prompt non ancora segnalato come pronto: nessun comando, solo attesa.
  return (
    <section className="action-dock action-dock--status" role="status" aria-live="polite">
      <span className="luxe-spinner" aria-hidden="true" />
      <span className="action-dock__status-label">Azione in corso…</span>
    </section>
  );
}
