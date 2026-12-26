import { useEffect, useId, useMemo, useState, type CSSProperties } from 'react';
import {
  ArrowDownLeft,
  ArrowLeftRight,
  ArrowUpRight,
  Check,
  ChevronDown,
  Handshake,
  Info,
  LoaderCircle,
  Minus,
  Plus,
  Send,
  X,
} from 'lucide-react';
import type { GameView, Theme, TradeBundle, TradeOffer } from '@monopoly/protocol';
import { sortedTrades, useGameStore } from '../store/gameStore';
import { formatMoney, groupColor, ownedPropertyIds, spaceName, totalJailCards } from './theme';
import { TokenGlyph } from './tokens';

export interface TradeBarProps {
  game: GameView;
  theme: Theme;
  myId: string;
  currency: string;
}

const CASH_STEPS_MINUS = [50, 10, 1] as const;
const CASH_STEPS_PLUS = [1, 10, 50] as const;

function groupHasBuildings(game: GameView, theme: Theme, spaceIndex: number): boolean {
  const space = theme.spaces?.[spaceIndex];
  if (!space || space.type !== 'street' || !space.group) return false;
  return (theme.spaces ?? []).some(
    (s) => s.type === 'street' && s.group === space.group && (game.properties[s.index]?.houses ?? 0) > 0,
  );
}

function describeBundle(theme: Theme, bundle: TradeBundle, currency: string): string[] {
  const parts: string[] = [];
  if (bundle.cash > 0) parts.push(formatMoney(bundle.cash, currency));
  if (bundle.jailCards > 0) {
    parts.push(
      `${bundle.jailCards} ${bundle.jailCards === 1 ? 'carta uscita di prigione' : 'carte uscita di prigione'}`,
    );
  }
  for (const id of bundle.propertyIds) parts.push(spaceName(theme, id));
  return parts;
}

/** Contenuto di un lato in poche parole, per le linguette: "2 proprietà · € 60". */
function bundleSummary(bundle: TradeBundle, currency: string): string {
  const parts: string[] = [];
  if (bundle.propertyIds.length > 0) parts.push(`${bundle.propertyIds.length} proprietà`);
  if (bundle.cash > 0) parts.push(formatMoney(bundle.cash, currency));
  if (bundle.jailCards > 0) parts.push(`${bundle.jailCards} ${bundle.jailCards === 1 ? 'carta' : 'carte'}`);
  return parts.join(' · ') || 'niente';
}

/** Sotto questa larghezza la bozza mostra un lato alla volta (stesso valore in hud-luxe.css). */
function isCompactTrade(): boolean {
  return typeof window !== 'undefined' && window.matchMedia?.('(max-width: 860px)').matches === true;
}

function isBundleEmpty(bundle: TradeBundle): boolean {
  return bundle.cash === 0 && bundle.propertyIds.length === 0 && bundle.jailCards === 0;
}

/**
 * Barra della modalità scambio (`activeView === 'trade'`).
 *
 * Niente overlay: il tavolo 3D resta visibile e mostra offerta selezionata / bozza in costruzione
 * (i contratti si possono selezionare anche cliccandoli in 3D). Qui vivono:
 * - scelta avversario + elenco offerte aperte con Accetta/Rifiuta/Annulla;
 * - composizione della bozza (denaro, carte prigione, riepilogo proprietà) e invio.
 */
export function TradeBar({ game, theme, myId, currency }: TradeBarProps) {
  const tradeDraft = useGameStore((s) => s.tradeDraft);
  const selectedTradeId = useGameStore((s) => s.selectedTradeId);
  const busy = useGameStore((s) => s.presentation.busy);
  const startTradeDraft = useGameStore((s) => s.startTradeDraft);
  const cancelTradeDraft = useGameStore((s) => s.cancelTradeDraft);
  const toggleTradeProperty = useGameStore((s) => s.toggleTradeProperty);
  const setTradeCash = useGameStore((s) => s.setTradeCash);
  const setTradeJailCards = useGameStore((s) => s.setTradeJailCards);
  const sendTradeDraft = useGameStore((s) => s.sendTradeDraft);
  const selectTrade = useGameStore((s) => s.selectTrade);
  const respondTrade = useGameStore((s) => s.respondTrade);
  const cancelTrade = useGameStore((s) => s.cancelTrade);
  const clearError = useGameStore((s) => s.clearError);
  const setActiveView = useGameStore((s) => s.setActiveView);

  const titleId = useId();
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [localError, setLocalError] = useState<{ id: string | null; message: string } | null>(null);
  const [side, setSide] = useState<'give' | 'receive'>('give');
  const [pickerOpen] = useState(isCompactTrade);

  // Ogni modifica alla bozza o alla selezione azzera l'errore inline precedente.
  useEffect(() => {
    setLocalError(null);
  }, [tradeDraft, selectedTradeId]);

  const me = game.players.find((p) => p.id === myId) ?? null;
  const meBankrupt = Boolean(me?.bankrupt);
  const candidates = game.players.filter((p) => p.id !== myId && !p.bankrupt);
  const phase = game.phase;
  const phaseAllowsTrade =
    phase === 'awaiting_roll' ||
    phase === 'awaiting_end_turn' ||
    phase === 'pending_purchase' ||
    phase === 'pending_debt';

  const proposeBlockReason =
    phase === 'game_over'
      ? 'La partita è conclusa.'
      : !phaseAllowsTrade
        ? 'Non puoi proporre scambi in questa fase.'
        : meBankrupt
          ? 'Sei fallito: non puoi proporre scambi.'
          : candidates.length === 0
            ? 'Non c’è nessun altro giocatore disponibile.'
            : '';
  const canPropose = proposeBlockReason === '';
  const respondBlockReason =
    phase === 'game_over'
      ? 'La partita è conclusa.'
      : !phaseAllowsTrade
        ? 'Non puoi rispondere a uno scambio in questa fase.'
        : meBankrupt
          ? 'Sei fallito: non puoi rispondere agli scambi.'
          : '';
  const cancelBlockReason = phase === 'game_over' ? 'La partita è conclusa.' : '';
  const busyReason = busy ? 'Attendi la fine dell’azione in corso.' : '';

  const target = tradeDraft ? game.players.find((p) => p.id === tradeDraft.targetId) ?? null : null;
  const myProps = useMemo(() => ownedPropertyIds(game, myId), [game, myId]);
  const targetProps = useMemo(
    () => (tradeDraft ? ownedPropertyIds(game, tradeDraft.targetId) : []),
    [game, tradeDraft],
  );
  const offers = sortedTrades(game.trades, myId);

  const handleSend = async () => {
    if (busyKey) return;
    setLocalError(null);
    setBusyKey('propose');
    try {
      const res = await sendTradeDraft();
      if (!res.ok) {
        clearError();
        setLocalError({ id: null, message: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleRespond = async (trade: TradeOffer, accept: boolean) => {
    if (busyKey) return;
    setLocalError(null);
    setBusyKey(`respond:${trade.id}:${accept ? 'yes' : 'no'}`);
    try {
      const res = await respondTrade(trade.id, accept);
      if (!res.ok) {
        clearError();
        setLocalError({ id: trade.id, message: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  const handleCancelOffer = async (trade: TradeOffer) => {
    if (busyKey) return;
    setLocalError(null);
    setBusyKey(`cancel:${trade.id}`);
    try {
      const res = await cancelTrade(trade.id);
      if (!res.ok) {
        clearError();
        setLocalError({ id: trade.id, message: res.message });
      }
    } finally {
      setBusyKey(null);
    }
  };

  /* ------------------------------ bozza attiva ------------------------------ */

  const shownSide = side;
  const renderDraftSide = (side: 'give' | 'receive') => {
    if (!tradeDraft) return null;
    const bundle = tradeDraft[side];
    const isGive = side === 'give';
    const owner = isGive ? me : target;
    const ownerCash = Math.max(0, owner?.cash ?? 0);
    const ownerCards = totalJailCards(owner);
    const ownerProps = isGive ? myProps : targetProps;
    const label = isGive ? `Offri a ${target?.name ?? '…'}` : `Chiedi a ${target?.name ?? '…'}`;

    return (
      <div
        className={`trade-pane trade-pane--${side}${side === shownSide ? ' is-shown' : ''}`}
        role="group"
        aria-label={label}
      >
        <div className="trade-pane__head">
          <span className="trade-pane__title">
            {isGive ? (
              <ArrowUpRight size={14} aria-hidden="true" />
            ) : (
              <ArrowDownLeft size={14} aria-hidden="true" />
            )}
            {label}
          </span>
          <span className="trade-pane__cash">
            {isGive ? 'Hai' : 'Ha'} {formatMoney(ownerCash, currency)}
          </span>
        </div>

        <div className="trade-pane__selected">
          {bundle.propertyIds.length === 0 ? (
            <span className="trade-pane__none">Nessuna proprietà selezionata</span>
          ) : (
            <ul className="trade-chips" aria-label={isGive ? 'Proprietà che offri' : 'Proprietà che chiedi'}>
              {bundle.propertyIds.map((index) => {
                const space = theme.spaces?.[index];
                const color = space?.group ? groupColor(theme, space.group) : '#b8862f';
                const name = spaceName(theme, index);
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className="trade-chip"
                      onClick={() => toggleTradeProperty(side, index)}
                      aria-label={`Rimuovi ${name} dallo scambio`}
                      title={`Rimuovi ${name}`}
                    >
                      <span className="trade-chip__dot" style={{ background: color }} aria-hidden="true" />
                      <span className="trade-chip__name">{name}</span>
                      <X size={12} aria-hidden="true" />
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </div>

        <div className="trade-control">
          <span className="trade-control__label">Denaro</span>
          <div className="trade-control__row">
            <div
              className="trade-stepper"
              role="group"
              aria-label={`${isGive ? 'Riduci il denaro che offri' : 'Riduci il denaro che chiedi'} (${formatMoney(bundle.cash, currency)})`}
            >
              {CASH_STEPS_MINUS.map((step) => (
                <button
                  key={`minus-${step}`}
                  type="button"
                  className="trade-step"
                  onClick={() => setTradeCash(side, bundle.cash - step)}
                  disabled={bundle.cash <= 0 || busyKey !== null}
                  aria-label={`Diminuisci di ${formatMoney(step, currency)}`}
                >
                  -{step}
                </button>
              ))}
            </div>
            <output className="trade-control__value" aria-label="Denaro nello scambio">
              {formatMoney(bundle.cash, currency)}
            </output>
            <div
              className="trade-stepper"
              role="group"
              aria-label={`${isGive ? 'Aumenta il denaro che offri' : 'Aumenta il denaro che chiedi'} (${formatMoney(bundle.cash, currency)})`}
            >
              {CASH_STEPS_PLUS.map((step) => (
                <button
                  key={`plus-${step}`}
                  type="button"
                  className="trade-step"
                  onClick={() => setTradeCash(side, bundle.cash + step)}
                  disabled={bundle.cash + step > ownerCash || busyKey !== null}
                  aria-label={`Aumenta di ${formatMoney(step, currency)}`}
                >
                  +{step}
                </button>
              ))}
            </div>
          </div>
          <input
            type="range"
            className="trade-slider"
            min={0}
            max={ownerCash}
            step={10}
            value={bundle.cash}
            onChange={(e) => setTradeCash(side, Number(e.target.value))}
            disabled={ownerCash === 0 || busyKey !== null}
            aria-label={isGive ? 'Denaro che offri' : 'Denaro che chiedi'}
            aria-valuetext={formatMoney(bundle.cash, currency)}
          />
        </div>

        <div className={`trade-control trade-control--cards${ownerCards === 0 ? ' is-empty' : ''}`}>
          <span className="trade-control__label">Carte esci di prigione</span>
          <div className="trade-control__row">
            <div className="trade-stepper" role="group" aria-label="Carte esci di prigione">
              <button
                type="button"
                className="trade-step trade-step--icon"
                onClick={() => setTradeJailCards(side, bundle.jailCards - 1)}
                disabled={bundle.jailCards <= 0 || busyKey !== null}
                aria-label="Togli una carta esci di prigione"
              >
                <Minus size={13} aria-hidden="true" />
              </button>
              <output className="trade-control__value">
                {bundle.jailCards} / {ownerCards}
              </output>
              <button
                type="button"
                className="trade-step trade-step--icon"
                onClick={() => setTradeJailCards(side, bundle.jailCards + 1)}
                disabled={bundle.jailCards >= ownerCards || busyKey !== null}
                aria-label="Aggiungi una carta esci di prigione"
              >
                <Plus size={13} aria-hidden="true" />
              </button>
            </div>
          </div>
        </div>

        <details className="trade-picker" open={pickerOpen}>
          <summary className="trade-picker__toggle">
            <ChevronDown size={13} aria-hidden="true" />
            Proprietà ({bundle.propertyIds.length} selezionate di {ownerProps.length})
          </summary>
          {ownerProps.length === 0 ? (
            <p className="trade-picker__empty">Nessuna proprietà.</p>
          ) : (
            <ul
              className="trade-picker__list"
              aria-label={isGive ? 'Scegli le proprietà da offrire' : 'Scegli le proprietà da chiedere'}
            >
              {ownerProps.map((index) => {
                const prop = game.properties[index];
                const space = theme.spaces?.[index];
                if (!prop) return null;
                const built = groupHasBuildings(game, theme, index);
                const selected = bundle.propertyIds.includes(index);
                const color = space?.group ? groupColor(theme, space.group) : '#b8862f';
                const name = spaceName(theme, index);
                return (
                  <li key={index}>
                    <button
                      type="button"
                      className={`trade-pick${selected ? ' is-selected' : ''}${built ? ' is-blocked' : ''}`}
                      aria-pressed={selected}
                      disabled={built || busyKey !== null}
                      title={built ? 'Il gruppo ha edifici: vendili prima di scambiarli.' : name}
                      onClick={() => toggleTradeProperty(side, index)}
                    >
                      <span className="trade-chip__dot" style={{ background: color }} aria-hidden="true" />
                      <span className="trade-pick__name">{name}</span>
                      {prop.mortgaged ? <span className="trade-pick__tag">ipotecata</span> : null}
                      {built ? <span className="trade-pick__tag trade-pick__tag--blocked">edifici</span> : null}
                      {selected ? <Check size={13} aria-hidden="true" /> : null}
                    </button>
                  </li>
                );
              })}
            </ul>
          )}
        </details>
      </div>
    );
  };

  if (tradeDraft) {
    const bothEmpty = isBundleEmpty(tradeDraft.give) && isBundleEmpty(tradeDraft.receive);
    const sending = busyKey !== null;
    return (
      <section className="trade-bar trade-bar--draft" aria-labelledby={titleId}>
        <header className="trade-bar__head">
          <div className="trade-bar__heading">
            <span className="trade-bar__icon" aria-hidden="true">
              <Handshake size={15} />
            </span>
            <h2 id={titleId} className="trade-bar__title">
              Proposta a {target?.name ?? '…'}
            </h2>
            <span className="trade-bar__sub">Clicca i contratti sul tavolo 3D o sceglili dall’elenco.</span>
          </div>
          <button
            type="button"
            className="btn btn-secondary btn-sm trade-bar__close"
            onClick={() => setActiveView('game')}
          >
            <X size={14} aria-hidden="true" /> Chiudi
          </button>
        </header>

        <div className="trade-tabs" role="group" aria-label="Lato dello scambio">
          {(['give', 'receive'] as const).map((key) => (
            <button
              key={key}
              type="button"
              className={`trade-tab trade-tab--${key}`}
              aria-pressed={side === key}
              onClick={() => setSide(key)}
            >
              <span className="trade-tab__label">
                {key === 'give' ? (
                  <ArrowUpRight size={15} aria-hidden="true" />
                ) : (
                  <ArrowDownLeft size={15} aria-hidden="true" />
                )}
                {key === 'give' ? 'Offri' : 'Chiedi'}
              </span>
              <span className="trade-tab__summary">{bundleSummary(tradeDraft[key], currency)}</span>
            </button>
          ))}
        </div>

        <div className="trade-bar__scroll">
          <div className="trade-bar__sides">
            {renderDraftSide('give')}
            {renderDraftSide('receive')}
          </div>
        </div>

        <footer className="trade-bar__foot">
          <div className="trade-bar__foot-note">
            {localError ? (
              <p className="phase-bar__error" role="alert">
                {localError.message}
              </p>
            ) : bothEmpty ? (
              <p className="trade-bar__hint">Aggiungi almeno una proprietà, del denaro o una carta.</p>
            ) : (
              <p className="trade-bar__hint">
                {target?.name ?? 'L’avversario'} riceverà la proposta e potrà accettarla o rifiutarla.
              </p>
            )}
          </div>
          <div className="trade-bar__foot-actions">
            <button
              type="button"
              className="btn btn-secondary"
              onClick={() => cancelTradeDraft()}
              disabled={sending}
            >
              Annulla
            </button>
            <button
              type="button"
              className="btn btn-primary"
              onClick={() => {
                void handleSend();
              }}
              disabled={sending || busy || bothEmpty}
              title={busy ? busyReason : bothEmpty ? 'Aggiungi almeno una voce allo scambio.' : undefined}
            >
              {busyKey === 'propose' ? (
                <LoaderCircle size={16} className="is-spinning" aria-hidden="true" />
              ) : (
                <Send size={16} aria-hidden="true" />
              )}
              {busyKey === 'propose' ? 'Invio…' : 'Invia proposta'}
            </button>
          </div>
        </footer>
      </section>
    );
  }

  /* ------------------------- nessuna bozza: offerte ------------------------- */

  const actionsDisabled = busy || busyKey !== null;

  return (
    <section className="trade-bar trade-bar--offers" aria-labelledby={titleId}>
      <header className="trade-bar__head">
        <div className="trade-bar__heading">
          <span className="trade-bar__icon" aria-hidden="true">
            <ArrowLeftRight size={15} />
          </span>
          <h2 id={titleId} className="trade-bar__title">
            Tavolo dello scambio
          </h2>
          <span className="trade-bar__sub">Scegli un avversario o un’offerta per vederla sul tavolo 3D.</span>
        </div>
        <button
          type="button"
          className="btn btn-secondary btn-sm trade-bar__close"
          onClick={() => setActiveView('game')}
        >
          <X size={14} aria-hidden="true" /> Chiudi
        </button>
      </header>

      <div className="trade-bar__body">
        <div className="trade-new">
          <div className="trade-new__head">
            <span className="trade-section__title">
              <Handshake size={13} aria-hidden="true" /> Nuova proposta
            </span>
          </div>
          {canPropose ? (
            <ul className="trade-opponents" aria-label="Scegli l’avversario">
              {candidates.map((p) => (
                <li key={p.id}>
                  <button
                    type="button"
                    className="trade-opponent"
                    style={{ '--pc': p.color } as CSSProperties}
                    onClick={() => startTradeDraft(p.id)}
                    disabled={busy || busyKey !== null}
                    title={busy ? busyReason : `Proponi uno scambio a ${p.name}`}
                    aria-label={`Proponi uno scambio a ${p.name} (${formatMoney(p.cash, currency)} in cassa)`}
                  >
                    <span className="trade-opponent__token" aria-hidden="true">
                      <TokenGlyph id={p.tokenId} />
                    </span>
                    <span className="trade-opponent__name">{p.name}</span>
                    <span className="trade-opponent__cash">{formatMoney(p.cash, currency)}</span>
                  </button>
                </li>
              ))}
            </ul>
          ) : (
            <p className="trade-new__block">
              <Info size={13} aria-hidden="true" /> {proposeBlockReason}
            </p>
          )}
        </div>

        <div className="trade-offers">
          <div className="trade-offers__head">
            <span className="trade-section__title">
              Offerte aperte <span className="trade-offers__count">{offers.length}</span>
            </span>
          </div>
          {offers.length === 0 ? (
            <p className="trade-offers__empty">Nessuna offerta aperta.</p>
          ) : (
            <ul className="trade-offers__list" aria-label="Offerte di scambio aperte">
              {offers.map((trade) => {
                const from = game.players.find((p) => p.id === trade.fromPlayerId);
                const to = game.players.find((p) => p.id === trade.toPlayerId);
                const incoming = trade.toPlayerId === myId;
                const outgoing = trade.fromPlayerId === myId;
                const selected = selectedTradeId === trade.id;
                const giveParts = describeBundle(theme, trade.give, currency);
                const receiveParts = describeBundle(theme, trade.receive, currency);
                // Etichette dal punto di vista di chi legge: `give` è sempre ciò che mette il proponente.
                const fromName = from?.name ?? 'Giocatore';
                const giveLabel = incoming ? 'Ti offre' : outgoing ? 'Offri' : `${fromName} offre`;
                const receiveLabel = incoming ? 'Ti chiede' : outgoing ? 'Chiedi' : `${fromName} chiede`;
                const direction = incoming ? 'in arrivo' : outgoing ? 'inviata' : 'tra altri';
                const tagClass = incoming ? 'tag--incoming' : outgoing ? 'tag--outgoing' : 'tag--guest';
                const errorHere = localError && localError.id === trade.id ? localError.message : null;
                const blockReason = incoming ? respondBlockReason : outgoing ? cancelBlockReason : '';
                const disabledReason = blockReason || busyReason;
                const acceptKey = `respond:${trade.id}:yes`;
                const declineKey = `respond:${trade.id}:no`;
                const cancelKey = `cancel:${trade.id}`;
                return (
                  <li
                    key={trade.id}
                    className={`trade-offer${selected ? ' is-selected' : ''}${incoming ? ' is-incoming' : ''}${outgoing ? ' is-outgoing' : ''}`}
                  >
                    <div className="trade-offer__main">
                      <button
                        type="button"
                        className="trade-offer__select"
                        onClick={() => selectTrade(selected ? null : trade.id)}
                        aria-pressed={selected}
                        aria-label={`${selected ? 'Deseleziona' : 'Seleziona'} offerta da ${from?.name ?? 'Giocatore'} a ${to?.name ?? 'Giocatore'}`}
                      >
                        <span className="trade-offer__top">
                          <span className={`tag ${tagClass}`}>{direction}</span>
                          <span className="trade-offer__who">
                            <strong>{from?.name ?? 'Giocatore'}</strong>{' '}
                            <span aria-hidden="true">→</span>
                            <span className="sr-only"> a </span>{' '}
                            <strong>{to?.name ?? 'Giocatore'}</strong>
                          </span>
                        </span>
                        <span className="trade-offer__brief">
                          <span>
                            <span className="trade-offer__dir">{giveLabel}</span> {giveParts.join(', ') || 'nulla'}
                          </span>
                          <span>
                            <span className="trade-offer__dir">{receiveLabel}</span>{' '}
                            {receiveParts.join(', ') || 'nulla'}
                          </span>
                        </span>
                      </button>

                      {incoming || outgoing ? (
                        <div className="trade-offer__actions">
                          {incoming ? (
                            <>
                              <button
                                type="button"
                                className="btn btn-secondary btn-sm"
                                onClick={() => {
                                  void handleRespond(trade, false);
                                }}
                                disabled={actionsDisabled || Boolean(disabledReason)}
                                title={disabledReason || undefined}
                              >
                                {busyKey === declineKey ? (
                                  <LoaderCircle size={14} className="is-spinning" aria-hidden="true" />
                                ) : (
                                  <X size={14} aria-hidden="true" />
                                )}
                                Rifiuta
                              </button>
                              <button
                                type="button"
                                className="btn btn-primary btn-sm"
                                onClick={() => {
                                  void handleRespond(trade, true);
                                }}
                                disabled={actionsDisabled || Boolean(disabledReason)}
                                title={disabledReason || undefined}
                              >
                                {busyKey === acceptKey ? (
                                  <LoaderCircle size={14} className="is-spinning" aria-hidden="true" />
                                ) : (
                                  <Check size={14} aria-hidden="true" />
                                )}
                                Accetta
                              </button>
                            </>
                          ) : (
                            <button
                              type="button"
                              className="btn btn-danger-ghost btn-sm"
                              onClick={() => {
                                void handleCancelOffer(trade);
                              }}
                              disabled={actionsDisabled || Boolean(disabledReason)}
                              title={disabledReason || undefined}
                            >
                              {busyKey === cancelKey ? (
                                <LoaderCircle size={14} className="is-spinning" aria-hidden="true" />
                              ) : (
                                <X size={14} aria-hidden="true" />
                              )}
                              Annulla
                            </button>
                          )}
                        </div>
                      ) : null}
                    </div>
                    {selected && (blockReason || busyReason) ? (
                      <p className="trade-offer__note">
                        <Info size={12} aria-hidden="true" /> {blockReason || busyReason}
                      </p>
                    ) : null}
                    {errorHere ? (
                      <p className="phase-bar__error" role="alert">
                        {errorHere}
                      </p>
                    ) : null}
                  </li>
                );
              })}
            </ul>
          )}
        </div>
      </div>
    </section>
  );
}
