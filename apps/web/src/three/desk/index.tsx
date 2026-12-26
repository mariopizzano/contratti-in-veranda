import { useEffect, useMemo } from 'react';
import type { JSX } from 'react';
import type { GameView, Theme, TradeClickAction, TradeDraftView } from '@monopoly/protocol';
import { createDeskAssets } from './assets';
import { PlayerPanels } from './playerDesk';
import { Envelopes } from './envelopes';
import { TradeTable } from './tradeTable';
import { DraftTable } from './draftTable';

export interface DeskLayerProps {
  theme: Theme;
  game: GameView | null;
  myId: string;
  selectedTradeId: string | null;
  tradeDraft: TradeDraftView | null;
  onTradeAction: (action: TradeClickAction) => void;
}

/**
 * A7d — Livello 3D del tavolo (da montare dentro `<Scene>` dentro `<Canvas>` R3F).
 *
 * Passivo da `game`/`myId`:
 *  - plance patrimonio dei giocatori non falliti + mazzette di banconote 3D sugli 8 slot stabili attorno al tavolo;
 *  - buste 3D delle offerte aperte non selezionate;
 *  - tavolo scambio sospeso sopra il centro del tabellone per l'offerta selezionata (`selectedTradeId`);
 *  - tavolo scambio in costruzione (`tradeDraft`) con i contratti cliccabili di entrambe le parti.
 *
 * Funziona con `game === null` (non renderizza nulla) e con selezione/bozza assenti.
 */
export function DeskLayer({
  theme,
  game,
  myId,
  selectedTradeId,
  tradeDraft,
  onTradeAction,
}: DeskLayerProps): JSX.Element | null {
  const assets = useMemo(() => createDeskAssets(theme), [theme]);
  useEffect(() => {
    assets.cancelDispose();
    return () => assets.scheduleDispose();
  }, [assets]);

  const selectedTrade = useMemo(() => {
    if (!game || !selectedTradeId) return null;
    return (game.trades ?? []).find((t) => t && t.id === selectedTradeId) ?? null;
  }, [game, selectedTradeId]);

  if (!game) return null;

  const activeDraft = tradeDraft && tradeDraft.targetId ? tradeDraft : null;

  return (
    <group name="desk-layer">
      <PlayerPanels assets={assets} theme={theme} game={game} myId={myId} />
      <Envelopes
        assets={assets}
        game={game}
        myId={myId}
        selectedTradeId={activeDraft ? null : selectedTrade?.id ?? null}
      />
      {activeDraft ? (
        <DraftTable
          key={`draft-${activeDraft.myId || myId}-${activeDraft.targetId}`}
          assets={assets}
          theme={theme}
          game={game}
          draft={activeDraft}
          myId={myId}
          onTradeAction={onTradeAction}
        />
      ) : selectedTrade ? (
        <TradeTable key={`trade-${selectedTrade.id}`} assets={assets} game={game} myId={myId} trade={selectedTrade} />
      ) : null}
    </group>
  );
}
