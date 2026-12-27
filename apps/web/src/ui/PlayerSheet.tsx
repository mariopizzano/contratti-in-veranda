import { useEffect, type CSSProperties } from 'react';
import { Bot, Building2, Handshake, Lock, WifiOff, X } from 'lucide-react';
import type { GameView, Theme } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { HostPlayerActions } from './HostPlayerActions';
import { TokenGlyph } from './tokens';
import { useSheetDismiss } from './useSheetDismiss';
import {
  contrastText,
  currencyOf,
  formatMoney,
  groupColor,
  ownedPropertyIds,
  playerNetWorth,
  spaceName,
  totalJailCards,
} from './theme';

/** Fasi in cui il server accetta una nuova proposta di scambio. */
export function canProposeTrade(game: GameView, myId: string, targetId: string): boolean {
  const alive = (id: string): boolean => game.players.some((p) => p.id === id && !p.bankrupt);
  return (
    myId !== targetId &&
    alive(myId) &&
    alive(targetId) &&
    ['awaiting_roll', 'awaiting_end_turn', 'pending_purchase', 'pending_debt'].includes(game.phase)
  );
}

export interface PlayerSheetProps {
  game: GameView;
  theme: Theme;
  myId: string;
  playerId: string;
  connected: boolean;
  onClose: () => void;
  onOpenProperties: () => void;
  onSelectSpace: (index: number) => void;
}

/**
 * Scheda di un giocatore: gli stessi dati del cartellino sul tavolo (che sui telefoni resta fuori
 * quadro) più l'elenco dei contratti. Pannello non modale: ✕, Esc o trascinamento in giù per chiudere.
 */
export function PlayerSheet({ game, theme, myId, playerId, connected, onClose, onOpenProperties, onSelectSpace }: PlayerSheetProps) {
  const startTradeDraft = useGameStore((s) => s.startTradeDraft);
  const busy = useGameStore((s) => s.presentation.busy);
  const seat = useGameStore((s) => s.room?.players.find((p) => p.id === playerId));
  const byBot = Boolean(seat?.isBot || seat?.autopilot);
  const drag = useSheetDismiss(onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const player = game.players.find((p) => p.id === playerId);
  if (!player) return null;

  const isMe = player.id === myId;
  const currency = currencyOf(theme);
  const total = playerNetWorth(game, theme, player);
  const props = ownedPropertyIds(game, player.id);
  const jailCards = totalJailCards(player);

  return (
    <aside
      className="space-card player-sheet"
      aria-label={`Giocatore ${player.name}`}
      style={{ '--sc': player.color, '--sc-ink': contrastText(player.color) } as CSSProperties}
    >
      <header className="player-sheet__head" {...drag}>
        <span className="player-sheet__token" aria-hidden="true">
          <TokenGlyph id={player.tokenId} />
        </span>
        <h2 className="player-sheet__name">{player.name}</h2>
        {isMe ? <span className="player-sheet__tu">TU</span> : null}
        <button type="button" className="space-card__close" onClick={onClose} aria-label="Chiudi scheda giocatore">
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      <div className="player-sheet__cash">
        <span>Liquidità</span>
        <strong>{formatMoney(player.cash, currency)}</strong>
      </div>
      <div className="player-sheet__cells">
        <div>
          <span>Immobili</span>
          <strong>{formatMoney(total - player.cash, currency)}</strong>
        </div>
        <div className="is-total">
          <span>Patrimonio</span>
          <strong>{formatMoney(total, currency)}</strong>
        </div>
      </div>

      {player.bankrupt || player.inJail || !connected || byBot || jailCards > 0 ? (
        <ul className="player-sheet__flags">
          {player.bankrupt ? <li>Fallito</li> : null}
          {player.inJail && !player.bankrupt ? (
            <li>
              <Lock size={12} aria-hidden="true" /> In prigione
            </li>
          ) : null}
          {byBot ? (
            <li>
              <Bot size={12} aria-hidden="true" /> {seat?.isBot ? 'Bot' : 'Offline: gioca un bot'}
            </li>
          ) : !connected ? (
            <li>
              <WifiOff size={12} aria-hidden="true" /> Offline
            </li>
          ) : null}
          {jailCards > 0 ? <li>Uscita di prigione × {jailCards}</li> : null}
        </ul>
      ) : null}

      {props.length > 0 ? (
        <ul className="player-sheet__props" aria-label={`Proprietà di ${player.name}`}>
          {props.map((index) => {
            const space = theme.spaces[index];
            const property = game.properties[index];
            const houses = property?.houses ?? 0;
            const status = property?.mortgaged ? 'Ipotecata' : houses >= 5 ? 'Albergo' : houses > 0 ? `${houses} ${houses === 1 ? 'casa' : 'case'}` : null;
            return (
              <li key={index}>
                <button
                  type="button"
                  className={property?.mortgaged ? 'is-mortgaged' : undefined}
                  style={{ '--gc': space?.group ? groupColor(theme, space.group) : '#5f5146' } as CSSProperties}
                  onClick={() => onSelectSpace(index)}
                >
                  <span>{spaceName(theme, index)}</span>
                  {status ? <small>{status}</small> : null}
                </button>
              </li>
            );
          })}
        </ul>
      ) : (
        <p className="space-card__note">Nessuna proprietà.</p>
      )}

      {isMe ? (
        props.length > 0 ? (
          <div className="sheet-actions">
            <button type="button" className="btn btn-primary" onClick={onOpenProperties}>
              <Building2 size={16} aria-hidden="true" /> Gestisci proprietà
            </button>
          </div>
        ) : null
      ) : (
        <div className="sheet-actions">
          <button
            type="button"
            className="btn btn-primary"
            disabled={busy || !canProposeTrade(game, myId, player.id)}
            onClick={() => startTradeDraft(player.id)}
          >
            <Handshake size={16} aria-hidden="true" /> Proponi uno scambio
          </button>
          <HostPlayerActions playerId={player.id} />
        </div>
      )}
    </aside>
  );
}
