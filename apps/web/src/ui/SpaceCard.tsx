import { useEffect, type CSSProperties } from 'react';
import { Building2, Handshake, X } from 'lucide-react';
import type { GameView, Theme } from '@monopoly/protocol';
import { useGameStore } from '../store/gameStore';
import { isPropertyTradable } from '../three/desk/wealth';
import { deedRows } from './DeedDetails';
import { canProposeTrade } from './PlayerSheet';
import { useSheetDismiss } from './useSheetDismiss';
import {
  currencyOf,
  currentRentInfo,
  deckLabel,
  formatMoney,
  groupColor,
  groupName,
  playerById,
  spaceKindLabel,
} from './theme';

export interface SpaceCardProps {
  game: GameView;
  theme: Theme;
  myId: string;
  index: number;
  onClose: () => void;
  onOpenProperties: () => void;
}

function buildingsText(houses: number): string {
  if (houses >= 5) return 'Albergo';
  return houses === 1 ? '1 casa' : `${houses} case`;
}

/**
 * Scheda rapida di una casella (clic sul tabellone): proprietario, affitto attuale e tabella affitti.
 * Pannello non modale: non blocca né i comandi né il tabellone. Si chiude con ✕, Esc o un altro clic.
 */
export function SpaceCard({ game, theme, myId, index, onClose, onOpenProperties }: SpaceCardProps) {
  const startTradeDraft = useGameStore((s) => s.startTradeDraft);
  const toggleTradeProperty = useGameStore((s) => s.toggleTradeProperty);
  const drag = useSheetDismiss(onClose);

  useEffect(() => {
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);

  const space = theme.spaces?.[index];
  if (!space) return null;

  const currency = currencyOf(theme);
  const deed = space.deed;
  const property = game.properties?.[index];
  const owner = playerById(game, property?.owner);
  const houses = property?.houses ?? 0;
  const rent = deed ? currentRentInfo(game, theme, index) : null;
  const color = space.group ? groupColor(theme, space.group) : '#8995a0';
  const kind = space.group ? groupName(theme, space.group) : spaceKindLabel(theme, space);
  const visitors = game.players.filter((p) => !p.bankrupt && p.position === index);

  let note: string | null = null;
  if (space.type === 'chance' || space.type === 'community') {
    note = `Chi si ferma qui pesca una carta ${deckLabel(theme, space.type)}.`;
  } else if (space.type === 'tax') {
    note = `Chi si ferma qui paga ${formatMoney(space.taxAmount ?? 0, currency)}.`;
  } else if (!deed) {
    note = 'Questa casella non si può acquistare.';
  }

  return (
    <aside className="space-card" aria-label={`Casella ${space.name}`} style={{ '--sc': color } as CSSProperties}>
      <header className="space-card__head" {...drag}>
        <div className="space-card__heading">
          <span className="space-card__kind">{kind}</span>
          <h2 className="space-card__name">{space.name}</h2>
        </div>
        <button type="button" className="space-card__close" onClick={onClose} aria-label="Chiudi scheda casella">
          <X size={18} aria-hidden="true" />
        </button>
      </header>

      {deed && rent ? (
        <>
          <div className="space-card__facts">
            <div>
              <span>{owner ? 'Proprietario' : 'Prezzo'}</span>
              {owner ? (
                <strong className="space-card__owner">
                  <i style={{ background: owner.color }} aria-hidden="true" />
                  {owner.id === myId ? 'Tu' : owner.name}
                </strong>
              ) : (
                <strong>{formatMoney(deed.price, currency)}</strong>
              )}
            </div>
            <div>
              <span>{owner ? 'Affitto ora' : 'Stato'}</span>
              <strong>{owner ? rent.text : 'Libera'}</strong>
            </div>
          </div>
          {property?.mortgaged ? (
            <p className="space-card__note">Ipotecata: nessun affitto finché non viene riscattata.</p>
          ) : houses > 0 ? (
            <p className="space-card__note">{buildingsText(houses)}</p>
          ) : null}
          <dl className="space-card__rows">
            {deedRows(space, currency).map((row) => (
              <div key={row.label} className={row.emphasis ? 'is-emphasis' : undefined}>
                <dt>{row.label}</dt>
                <dd>{row.value}</dd>
              </div>
            ))}
          </dl>
        </>
      ) : (
        <p className="space-card__note">{note}</p>
      )}

      {visitors.length > 0 ? (
        <p className="space-card__visitors">Qui ora: {visitors.map((p) => (p.id === myId ? 'tu' : p.name)).join(', ')}</p>
      ) : null}

      {owner?.id === myId ? (
        <div className="sheet-actions">
          <button type="button" className="btn btn-primary" onClick={onOpenProperties}>
            <Building2 size={16} aria-hidden="true" /> Gestisci proprietà
          </button>
        </div>
      ) : owner && canProposeTrade(game, myId, owner.id) && isPropertyTradable(theme, game, index) ? (
        <div className="sheet-actions">
          <button
            type="button"
            className="btn btn-primary"
            onClick={() => {
              startTradeDraft(owner.id);
              toggleTradeProperty('receive', index);
            }}
          >
            <Handshake size={16} aria-hidden="true" /> Chiedila in uno scambio
          </button>
        </div>
      ) : null}
    </aside>
  );
}
