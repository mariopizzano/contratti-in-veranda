import {
  useCallback,
  useEffect,
  useId,
  useRef,
  useState,
  type FormEvent,
} from 'react';
import {
  ArrowRight,
  BadgeCheck,
  Check,
  Coins,
  Gavel,
  HandCoins,
  Landmark,
  LoaderCircle,
  LogOut,
  RotateCcw,
  Skull,
  Sparkles,
  Trophy,
  X,
  ArrowLeftRight,
} from 'lucide-react';
import { AUCTION_BID_COOLDOWN_MS, type Ack, type DebtState, type GameView, type Theme } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { SkipOffline } from './SkipOffline';
import { baseRent, deckLabel, formatMoney, playerNetWorth, spaceName } from './theme';

export interface PhaseBarProps {
  game: GameView;
  theme: Theme;
  myId: string;
  currency: string;
}

/** Piccolo lock locale per evitare doppi invii mentre si attende l'esito del comando. */
function useSending() {
  const [sending, setSending] = useState<string | null>(null);
  const lockRef = useRef(false);

  const run = useCallback(async (key: string, action: () => Promise<Ack>): Promise<Ack | null> => {
    if (lockRef.current) return null;
    lockRef.current = true;
    setSending(key);
    try {
      return await action();
    } finally {
      lockRef.current = false;
      setSending(null);
    }
  }, []);

  return { sending, run };
}

/** Fallback difensivo: il prompt di fase è "pronto" ma il payload non è (ancora) disponibile. */
function PhaseFallback() {
  return (
    <section className="action-dock action-dock--status" role="status" aria-live="polite">
      <span className="luxe-spinner" aria-hidden="true" />
      <span className="action-dock__status-label">Azione in corso…</span>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Acquisto                                    */
/* -------------------------------------------------------------------------- */

/**
 * Barra acquisto (readyModal === 'purchase').
 * Il contratto è mostrato in 3D dallo Stage: qui solo nome, prezzo in pillola e comandi.
 */
export function PurchaseBar({ game, theme, myId, currency }: PhaseBarProps) {
  const pending = game.pendingPurchase;
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const { sending, run } = useSending();
  const [localError, setLocalError] = useState<string | null>(null);
  const pendingKey = pending ? `${pending.playerId}:${pending.spaceIndex}:${pending.price}` : '';

  useEffect(() => {
    setLocalError(null);
  }, [pendingKey]);

  if (!pending) return <PhaseFallback />;

  const name = spaceName(theme, pending.spaceIndex);
  const buyer = game.players.find((p) => p.id === pending.playerId) ?? null;

  if (pending.playerId !== myId) {
    return (
      <section className="action-dock action-dock--status phase-bar--waiting" role="status" aria-live="polite">
        <span className="action-dock__status-icon" aria-hidden="true">
          <Landmark size={16} />
        </span>
        <p className="action-dock__status-text">
          <strong>{buyer?.name ?? 'Un giocatore'}</strong> sta decidendo su <strong>{name}</strong>…
        </p>
      </section>
    );
  }

  const cash = buyer?.cash ?? 0;
  const canAfford = cash >= pending.price;
  const missing = Math.max(0, pending.price - cash);
  const deed = theme.spaces?.[pending.spaceIndex]?.deed;
  // Per le società il valore base è un moltiplicatore dei dadi, non una cifra.
  const rent = deed?.kind === 'utility' ? null : baseRent(deed);
  const declineLabel = game.options.auction ? "Rifiuta e metti all'asta" : 'Rifiuta';

  const buy = async () => {
    if (sending) return;
    setLocalError(null);
    const res = await run('buy', () => sendCommand({ type: 'BUY_PROPERTY' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  const decline = async () => {
    if (sending) return;
    setLocalError(null);
    const res = await run('decline', () => sendCommand({ type: 'DECLINE_PROPERTY' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  return (
    <section className="action-dock phase-bar phase-bar--purchase" aria-label={`Acquisto: ${name}`}>
      <div className="action-dock__lead">
        <p className="action-dock__eyebrow">
          <Landmark size={11} aria-hidden="true" /> Casella libera: vuoi comprarla?
        </p>
        <div className="action-dock__title-row">
          <strong className="action-dock__title">{name}</strong>
          <span className="luxe-meta-pill">
            {formatMoney(pending.price, currency)} · in cassa {formatMoney(cash, currency)}
          </span>
        </div>
        {!canAfford ? (
          <p className="action-dock__sub action-dock__sub--warn">Non puoi comprarla: ti mancano {formatMoney(missing, currency)}.</p>
        ) : (
          <p className="action-dock__sub">
            {rent ? `Se è tua, chi ci si ferma ti paga da ${formatMoney(rent, currency)} in su.` : 'Se è tua, chi ci si ferma ti paga.'}
          </p>
        )}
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
          onClick={() => {
            void decline();
          }}
          disabled={sending !== null}
        >
          {sending === 'decline' ? (
            <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
          ) : (
            <X size={15} aria-hidden="true" />
          )}
          {declineLabel}
        </button>
        <button
          type="button"
          className="btn btn-primary"
          onClick={() => {
            void buy();
          }}
          disabled={!canAfford || sending !== null}
          title={!canAfford ? `Liquidità insufficiente: ti mancano ${formatMoney(missing, currency)}` : `Compra ${name}`}
        >
          {sending === 'buy' ? (
            <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
          ) : (
            <BadgeCheck size={16} aria-hidden="true" />
          )}
          Compra {formatMoney(pending.price, currency)}
        </button>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Asta                                     */
/* -------------------------------------------------------------------------- */

/** Fine della pausa tra due offerte: fuori dal componente perché la barra si smonta a ogni animazione. */
let bidReadyAt = 0;

/** Secondi interi da attendere prima di poter offrire di nuovo (0 = pronto). */
function useBidCooldown(): { waitSeconds: number; start: () => void } {
  const [waitMs, setWaitMs] = useState(() => Math.max(0, bidReadyAt - Date.now()));

  useEffect(() => {
    if (waitMs <= 0) return undefined;
    const timer = window.setTimeout(() => setWaitMs(Math.max(0, bidReadyAt - Date.now())), Math.min(waitMs, 200));
    return () => window.clearTimeout(timer);
  }, [waitMs]);

  const start = useCallback(() => {
    bidReadyAt = Date.now() + AUCTION_BID_COOLDOWN_MS;
    setWaitMs(AUCTION_BID_COOLDOWN_MS);
  }, []);

  return { waitSeconds: Math.ceil(waitMs / 1000), start };
}

/**
 * Barra asta compatta a tre zone (info / rilancio / stato), visibile a tutti, nessuna modale.
 */
export function AuctionBar({ game, theme, myId, currency }: PhaseBarProps) {
  const auction = game.auction;
  const roomPlayers = useGameStore((s) => s.room?.players);
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const { sending, run } = useSending();
  const { waitSeconds, start: startCooldown } = useBidCooldown();
  const inputId = useId();
  const inputRef = useRef<HTMLInputElement>(null);
  const [bidInput, setBidInput] = useState(auction ? String(auction.minBid) : '');
  const [localError, setLocalError] = useState<string | null>(null);

  const spaceIndex = auction?.spaceIndex ?? -1;
  const minBid = auction?.minBid ?? 0;
  const highestBid = auction?.highestBid ?? 0;
  const highestBidder = auction?.highestBidder ?? null;

  useEffect(() => {
    if (spaceIndex < 0) return;
    setBidInput(String(minBid));
    setLocalError(null);
  }, [spaceIndex, minBid, highestBid, highestBidder]);

  if (!auction) return <PhaseFallback />;

  const name = spaceName(theme, auction.spaceIndex);
  const me = game.players.find((p) => p.id === myId) ?? null;
  const cash = me?.cash ?? 0;
  const bankrupt = Boolean(me?.bankrupt);
  const isHighest = auction.highestBidder === myId;
  const isActive = auction.activeBidders.includes(myId);
  const hasPassed = auction.passed.includes(myId);
  const canBid = isActive && !isHighest && !hasPassed && !bankrupt;
  const highestPlayer = auction.highestBidder
    ? game.players.find((p) => p.id === auction.highestBidder) ?? null
    : null;

  // Un offerente offline può tenere ferma l'asta: l'host può continuare senza di lui.
  const offlineBidderId = auction.activeBidders.find((id) => roomPlayers?.some((p) => p.id === id && !p.connected));

  const trimmed = bidInput.trim();
  const parsedBid = /^\d+$/.test(trimmed) ? Number.parseInt(trimmed, 10) : Number.NaN;
  const parsedFinite = Number.isFinite(parsedBid);
  const bidValid = canBid && parsedFinite && parsedBid >= auction.minBid && parsedBid <= cash;

  let bidError: string | null = null;
  if (canBid) {
    if (!parsedFinite) bidError = 'Inserisci un importo intero valido.';
    else if (parsedBid < auction.minBid) bidError = `L'offerta minima è ${formatMoney(auction.minBid, currency)}.`;
    else if (parsedBid > cash)
      bidError = `Liquidità insufficiente: puoi offrire al massimo ${formatMoney(cash, currency)}.`;
  }
  const shownError = localError ?? (canBid && trimmed !== '' ? bidError : null);

  const quickOffsets = Array.from(new Set([game.options.auctionMinIncrement, 50, 100])).filter((n) => n > 0);

  const placeBid = async (event: FormEvent<HTMLFormElement>) => {
    event.preventDefault();
    if (sending || !canBid || waitSeconds > 0) return;
    if (!bidValid) {
      const message = bidError ?? 'Inserisci un importo intero valido.';
      setLocalError(message);
      inputRef.current?.focus();
      return;
    }
    setLocalError(null);
    const res = await run('bid', () => sendCommand({ type: 'PLACE_BID', amount: parsedBid }));
    if (res?.ok) startCooldown();
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  const passBid = async () => {
    if (sending || !canBid) return;
    setLocalError(null);
    const res = await run('pass', () => sendCommand({ type: 'PASS_BID' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  const offerLabel = parsedFinite ? `Offri ${formatMoney(parsedBid, currency)}` : 'Offri';

  return (
    <section
      className={`action-dock phase-bar phase-bar--auction${canBid ? ' is-bidding' : ' is-watching'}`}
      aria-label={`Asta: ${name}`}
    >
      <div className="auction-bar__info">
        <p className="action-dock__eyebrow">
          <Gavel size={12} aria-hidden="true" /> ASTA · <strong className="action-dock__eyebrow-name">{name}</strong>
        </p>
        <div className="auction-bar__stats">
          <span className="auction-bar__stat">
            <span>Miglior offerta:</span>
            <strong>{highestPlayer ? `${formatMoney(highestBid, currency)} (${highestPlayer.name})` : 'nessuna'}</strong>
          </span>
          <span className="auction-bar__stat">
            <span>Minima:</span>
            <strong>{formatMoney(auction.minBid, currency)}</strong>
          </span>
        </div>
        {offlineBidderId ? <SkipOffline key={offlineBidderId} playerId={offlineBidderId} /> : null}
      </div>

      {canBid ? (
        <form className="auction-bar__bid" onSubmit={placeBid} noValidate>
          <div className="auction-bar__row">
            <div className="auction-bar__quick" role="group" aria-label="Rilanci rapidi">
              {quickOffsets.map((offset) => {
                const amount = auction.minBid + offset;
                const tooHigh = amount > cash;
                return (
                  <button
                    key={offset}
                    type="button"
                    className="auction-bar__quick-btn"
                    disabled={sending !== null || tooHigh}
                    title={
                      tooHigh
                        ? `Ti mancano ${formatMoney(amount - cash, currency)} per offrire ${formatMoney(amount, currency)}`
                        : `Imposta l'offerta a ${formatMoney(amount, currency)}`
                    }
                    aria-label={
                      tooHigh
                        ? `Rilancio di ${formatMoney(offset, currency)} non disponibile: oltre la tua liquidità`
                        : `Rilancia di ${formatMoney(offset, currency)}: imposta l'offerta a ${formatMoney(amount, currency)}`
                    }
                    onClick={() => {
                      setBidInput(String(amount));
                      setLocalError(null);
                      inputRef.current?.focus();
                    }}
                  >
                    +{offset}
                  </button>
                );
              })}
            </div>

            <div className="ui-number has-prefix auction-bar__input">
              <label htmlFor={inputId} className="sr-only">
                La tua offerta
              </label>
              <span className="ui-number__prefix" aria-hidden="true">
                {currency}
              </span>
              <input
                ref={inputRef}
                id={inputId}
                className="ui-input"
                type="number"
                inputMode="numeric"
                min={auction.minBid}
                max={cash}
                step={1}
                value={bidInput}
                onChange={(e) => {
                  setBidInput(e.target.value);
                  setLocalError(null);
                }}
                aria-invalid={Boolean(shownError)}
                aria-describedby={shownError ? `${inputId}-error` : undefined}
              />
            </div>

            <button type="submit" className="btn btn-primary auction-bar__submit" disabled={!bidValid || sending !== null || waitSeconds > 0}
              title={waitSeconds > 0 ? 'Breve pausa tra un’offerta e l’altra' : undefined}
            >
              {sending === 'bid' ? (
                <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
              ) : (
                <Gavel size={15} aria-hidden="true" />
              )}
              {sending === 'bid' ? 'Offerta…' : waitSeconds > 0 ? `Attendi ${waitSeconds} s` : offerLabel}
            </button>

            <button
              type="button"
              className="btn btn-secondary auction-bar__pass"
              onClick={() => {
                void passBid();
              }}
              disabled={sending !== null}
            >
              {sending === 'pass' ? (
                <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
              ) : (
                <ArrowRight size={15} aria-hidden="true" />
              )}
              {sending === 'pass' ? 'Passo…' : 'Passa'}
            </button>
          </div>
          {shownError ? (
            <p id={`${inputId}-error`} className="phase-bar__error" role="alert">
              {shownError}
            </p>
          ) : null}
        </form>
      ) : isHighest ? (
        <div className="auction-status-pill auction-status-pill--lead" role="status">
          <Trophy size={16} aria-hidden="true" />
          <div>
            <strong>Sei il miglior offerente</strong>
            <span>{formatMoney(highestBid, currency)} · attendi gli altri offerenti</span>
          </div>
        </div>
      ) : hasPassed ? (
        <div className="auction-status-pill" role="status">
          <div>
            <strong>Hai passato</strong>
            <span>
              {highestPlayer
                ? `In testa ${highestPlayer.name} con ${formatMoney(highestBid, currency)}`
                : 'Attendi la chiusura dell’asta'}
            </span>
          </div>
        </div>
      ) : (
        <div className="auction-status-pill" role="status">
          <div>
            <strong>{bankrupt ? 'Sei fallito: assisti all’asta' : 'Stai assistendo all’asta'}</strong>
            <span>
              {highestPlayer
                ? `${highestPlayer.name} offre ${formatMoney(highestBid, currency)}`
                : 'Nessuna offerta per ora'}
            </span>
          </div>
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                   Carta                                    */
/* -------------------------------------------------------------------------- */

/**
 * Barra carta (readyModal === 'card').
 * La carta è leggibile da tutti: il testo vive in 3D e nella live region sr-only di GameHud.
 * Solo chi ha pescato conferma con "Ho letto, continua" (o Invio/Spazio); gli altri vedono chi
 * sta leggendo e quale mazzo.
 */
export function CardBar({ game, theme, myId }: PhaseBarProps) {
  const pending = game.pendingCard;
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const { sending, run } = useSending();
  const [localError, setLocalError] = useState<string | null>(null);
  const buttonRef = useRef<HTMLButtonElement>(null);
  const mine = Boolean(pending && pending.playerId === myId && pending.text !== null);
  const pendingKey = pending ? `${pending.playerId}:${pending.deck}:${pending.cardId ?? ''}` : '';

  useEffect(() => {
    setLocalError(null);
  }, [pendingKey]);

  useEffect(() => {
    if (!mine) return;
    buttonRef.current?.focus({ preventScroll: true });
  }, [mine, pendingKey]);

  const resolve = useCallback(async () => {
    const res = await run('resolve', () => sendCommand({ type: 'RESOLVE_CARD' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  }, [clearError, run, sendCommand]);

  useEffect(() => {
    if (!mine) return;
    const onKeyDown = (event: KeyboardEvent) => {
      if (event.key !== 'Enter' && event.key !== ' ' && event.key !== 'Spacebar') return;
      if (event.repeat || event.ctrlKey || event.metaKey || event.altKey) return;
      const target = event.target instanceof Element ? event.target : null;
      if (
        target?.closest('button, a[href], input, select, textarea, [role="button"], [contenteditable="true"]')
      ) {
        return;
      }
      event.preventDefault();
      void resolve();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [mine, resolve]);

  if (!pending) return <PhaseFallback />;

  if (!mine) {
    const drawer = game.players.find((p) => p.id === pending.playerId) ?? null;
    return (
      <section className="action-dock action-dock--status phase-bar--waiting" role="status" aria-live="polite">
        <span className="luxe-spinner" aria-hidden="true" />
        <p className="action-dock__status-text">
          {pending.playerId === myId ? (
            'Stai pescando…'
          ) : (
            <>
              <strong>{drawer?.name ?? 'Un giocatore'}</strong>{' '}
              {pending.text ? `ha pescato ${deckLabel(theme, pending.deck)} e sta leggendo…` : 'sta pescando…'}
            </>
          )}
        </p>
      </section>
    );
  }

  return (
    <section className="action-dock action-dock--status phase-bar--card" aria-label="Carta pescata">
      {localError ? (
        <p className="phase-bar__error" role="alert">
          {localError}
        </p>
      ) : null}
      <div className="card-bar__group">
        <button
          ref={buttonRef}
          type="button"
          className="btn btn-primary card-bar__confirm"
          onClick={() => {
            void resolve();
          }}
          disabled={sending === 'resolve'}
          aria-keyshortcuts="Enter Space"
          title="Conferma di aver letto la carta (Invio)"
        >
          {sending === 'resolve' ? (
            <LoaderCircle size={17} className="is-spinning" aria-hidden="true" />
          ) : (
            <Check size={17} aria-hidden="true" />
          )}
          Ho letto, continua
        </button>
        <span className="card-bar__hint" aria-hidden="true">
          <kbd>Invio</kbd>
        </span>
      </div>
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                  Debito                                    */
/* -------------------------------------------------------------------------- */

const DEBT_REASON_LABELS: Record<DebtState['reason'], string> = {
  rent: 'Affitto',
  tax: 'Tassa',
  repairs: 'Spese di riparazione',
  card: 'Carta',
  jailFine: 'Cauzione / multa',
  other: 'Pagamento',
};

export interface DebtBarProps extends PhaseBarProps {
  onOpenProperties: () => void;
  onOpenTrade: () => void;
}

/**
 * Barra debito (readyModal === 'debt'): riepilogo compatto e azioni per il debitore
 * (bancarotta con conferma inline a chip corallo, mai overlay); per gli altri un pill.
 */
export function DebtBar({ game, myId, currency, onOpenProperties, onOpenTrade }: DebtBarProps) {
  const debt = game.debt;
  const sendCommand = useGameStore((s) => s.sendCommand);
  const clearError = useGameStore((s) => s.clearError);
  const { sending, run } = useSending();
  const [confirming, setConfirming] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);
  const cancelRef = useRef<HTMLButtonElement>(null);
  const titleId = useId();
  const descId = useId();
  const debtKey = debt ? `${debt.debtorId}:${debt.amount}:${debt.creditorId}:${debt.reason}` : '';

  useEffect(() => {
    setConfirming(false);
    setLocalError(null);
  }, [debtKey]);

  useEffect(() => {
    if (confirming) cancelRef.current?.focus({ preventScroll: true });
  }, [confirming]);

  if (!debt) return <PhaseFallback />;

  const debtor = game.players.find((p) => p.id === debt.debtorId) ?? null;
  const creditorLabel =
    debt.creditorId === 'bank'
      ? debt.toPot
        ? 'Parcheggio Gratuito'
        : 'Banca'
      : game.players.find((p) => p.id === debt.creditorId)?.name ?? 'Giocatore';

  if (debt.debtorId !== myId) {
    return (
      <section className="action-dock action-dock--status phase-bar--waiting" role="status" aria-live="polite">
        <span className="action-dock__status-icon action-dock__status-icon--warn" aria-hidden="true">
          <HandCoins size={16} />
        </span>
        <p className="action-dock__status-text">
          <strong>{debtor?.name ?? 'Un giocatore'}</strong> deve pagare{' '}
          <strong>{formatMoney(debt.amount, currency)}</strong>…
        </p>
      </section>
    );
  }

  const cash = debtor?.cash ?? 0;
  const canPay = cash >= debt.amount;
  const missing = Math.max(0, debt.amount - cash);
  const reasonLabel = DEBT_REASON_LABELS[debt.reason] ?? 'Pagamento';

  const pay = async () => {
    if (sending) return;
    setLocalError(null);
    const res = await run('pay', () => sendCommand({ type: 'PAY_DEBT' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  const declareBankruptcy = async () => {
    if (sending) return;
    setLocalError(null);
    const res = await run('bankrupt', () => sendCommand({ type: 'DECLARE_BANKRUPTCY' }));
    if (res && !res.ok) {
      clearError();
      setLocalError(res.message);
    }
  };

  return (
    <section className="action-dock phase-bar phase-bar--debt" aria-label="Debito da saldare">
      <div className="action-dock__lead">
        <p className="action-dock__eyebrow">
          <HandCoins size={11} aria-hidden="true" /> Debito · {reasonLabel}
        </p>
        <div className="action-dock__title-row">
          <strong className="action-dock__title">
            Devi {formatMoney(debt.amount, currency)} a {creditorLabel}
          </strong>
          <span className="luxe-meta-pill">In cassa {formatMoney(cash, currency)}</span>
        </div>
        {!canPay ? (
          <p className="action-dock__sub action-dock__sub--warn">
            Ti mancano {formatMoney(missing, currency)}: ipoteca, vendi o scambia.
          </p>
        ) : null}
        {localError ? (
          <p className="phase-bar__error" role="alert">
            {localError}
          </p>
        ) : null}
      </div>

      {confirming ? (
        <div
          className="debt-confirm"
          role="alertdialog"
          aria-modal="false"
          aria-labelledby={titleId}
          aria-describedby={descId}
        >
          <div className="debt-confirm__copy">
            <p id={titleId} className="debt-confirm__title">
              Dichiarare bancarotta?
            </p>
            <p id={descId} className="debt-confirm__text">
              Cedere tutto a {creditorLabel}. Azione irreversibile.
            </p>
          </div>
          <div className="debt-confirm__actions">
            <button
              ref={cancelRef}
              type="button"
              className="btn btn-secondary btn-sm"
              onClick={() => setConfirming(false)}
              disabled={sending !== null}
            >
              Annulla
            </button>
            <button
              type="button"
              className="btn btn-danger btn-sm"
              onClick={() => {
                void declareBankruptcy();
              }}
              disabled={sending !== null}
            >
              {sending === 'bankrupt' ? (
                <LoaderCircle size={14} className="is-spinning" aria-hidden="true" />
              ) : (
                <Skull size={14} aria-hidden="true" />
              )}
              {sending === 'bankrupt' ? 'Bancarotta…' : 'Conferma bancarotta'}
            </button>
          </div>
        </div>
      ) : (
        <div className="action-dock__actions">
          <button type="button" className="btn btn-secondary" onClick={onOpenProperties}>
            <Landmark size={14} aria-hidden="true" /> Le mie proprietà
          </button>
          <button type="button" className="btn btn-secondary" onClick={onOpenTrade}>
            <ArrowLeftRight size={14} aria-hidden="true" /> Scambia
          </button>
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              void pay();
            }}
            disabled={!canPay || sending !== null}
            title={!canPay ? `Liquidità insufficiente: ti mancano ${formatMoney(missing, currency)}` : 'Salda il debito'}
          >
            {sending === 'pay' ? (
              <LoaderCircle size={15} className="is-spinning" aria-hidden="true" />
            ) : (
              <Coins size={15} aria-hidden="true" />
            )}
            Paga {formatMoney(debt.amount, currency)}
          </button>
          <button
            type="button"
            className="btn btn-danger-ghost"
            onClick={() => setConfirming(true)}
            disabled={sending !== null}
          >
            <Skull size={14} aria-hidden="true" /> Dichiara bancarotta
          </button>
        </div>
      )}
    </section>
  );
}

/* -------------------------------------------------------------------------- */
/*                                Fine partita                                */
/* -------------------------------------------------------------------------- */

export interface GameOverBarProps extends PhaseBarProps {
  isHost: boolean;
  onReturnToLobby: () => void;
  onExit: () => void;
}

/**
 * Barra di fine partita celebrativa (readyModal === 'gameover'): niente modale classifica.
 */
export function GameOverBar({
  game,
  theme,
  myId,
  currency,
  isHost,
  onReturnToLobby,
  onExit,
}: GameOverBarProps) {
  const winnerId = game.winnerId ?? game.players.find((p) => !p.bankrupt)?.id ?? null;
  const winner = winnerId ? game.players.find((p) => p.id === winnerId) ?? null : null;
  const iWon = winnerId !== null && winnerId === myId;
  const net = winner ? playerNetWorth(game, theme, winner) : 0;

  return (
    <section
      className={`action-dock phase-bar phase-bar--gameover${iWon ? ' is-me-winner' : ''}`}
      aria-label="Partita conclusa"
    >
      <div className="gameover-bar__crest-wrap" aria-hidden="true">
        <span className="gameover-bar__crest">
          <Trophy size={21} />
        </span>
        <Sparkles className="gameover-bar__sparkle" size={15} />
      </div>
      <div className="action-dock__lead">
        <p className="action-dock__eyebrow">
          Partita conclusa · {game.turnNumber} {game.turnNumber === 1 ? 'turno' : 'turni'}
        </p>
        <div className="action-dock__title-row">
          <strong className="action-dock__title">Vincitore: {winner?.name ?? '—'}</strong>
          {iWon ? <span className="gameover-bar__you">Hai vinto!</span> : null}
          {winner ? <span className="luxe-meta-pill">Patrimonio {formatMoney(net, currency)}</span> : null}
        </div>
      </div>

      <div className="action-dock__actions">
        {isHost ? (
          <>
            <button type="button" className="btn btn-secondary" onClick={onExit}>
              <LogOut size={15} aria-hidden="true" /> Esci
            </button>
            <button type="button" className="btn btn-primary" onClick={onReturnToLobby}>
              <RotateCcw size={15} aria-hidden="true" /> Nuova partita
            </button>
          </>
        ) : (
          <button type="button" className="btn btn-primary" onClick={onExit}>
            <LogOut size={15} aria-hidden="true" /> Esci
          </button>
        )}
      </div>
    </section>
  );
}
