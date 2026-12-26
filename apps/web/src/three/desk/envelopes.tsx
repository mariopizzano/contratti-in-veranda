import type { JSX } from 'react';
import type { GameView, TradeOffer } from '@monopoly/protocol';
import { FELT_TOP_Y } from '../geometry';
import type { DeskAssets } from './assets';
import { describeTradeSummary } from './wealth';
import { ENVELOPE, ENVELOPE_SLOTS } from './layout';
import type { EnvelopeMode } from './textures';

interface EnvelopeInfo {
  trade: TradeOffer;
  mode: EnvelopeMode;
  badge: string;
  party: string;
  partyColor: string;
  fromColor: string;
  toColor: string;
  summary: string;
}

function envelopeInfo(trade: TradeOffer, game: GameView, myId: string, currency: string): EnvelopeInfo {
  const from = game.players?.find((p) => p.id === trade.fromPlayerId);
  const to = game.players?.find((p) => p.id === trade.toPlayerId);
  const fromName = from?.name || 'Giocatore';
  const toName = to?.name || 'Giocatore';
  const fromColor = from?.color || '#c9a45c';
  const toColor = to?.color || '#c9a45c';

  let mode: EnvelopeMode = 'other';
  if (trade.toPlayerId === myId) mode = 'incoming';
  else if (trade.fromPlayerId === myId) mode = 'sent';
  const badge = mode === 'incoming' ? 'IN ARRIVO' : mode === 'sent' ? 'INVIATA' : 'IN ATTESA';
  const party = mode === 'incoming' ? `da ${fromName}` : mode === 'sent' ? `a ${toName}` : `${fromName} → ${toName}`;
  const partyColor = mode === 'incoming' ? fromColor : mode === 'sent' ? toColor : '#c9a45c';
  const summary = `${describeTradeSummary(trade.give, currency)}  ⇄  ${describeTradeSummary(trade.receive, currency)}`;
  return { trade, mode, badge, party, partyColor, fromColor, toColor, summary };
}

/**
 * Buste 3D delle offerte aperte non selezionate, appoggiate negli slot liberi del bordo tavolo.
 * La selezione resta alla barra UI (qui non ci sono click): mostriamo badge "IN ARRIVO"/"INVIATA",
 * il nome dell'altro giocatore, il sigillo del proponente e il riassunto dell'offerta.
 */
export function Envelopes({
  assets,
  game,
  myId,
  selectedTradeId,
}: {
  assets: DeskAssets;
  game: GameView;
  myId: string;
  selectedTradeId: string | null;
}): JSX.Element | null {
  const trades = (game.trades ?? []).filter((t): t is TradeOffer => !!t && t.id !== selectedTradeId);
  if (trades.length === 0) return null;
  const slotCount = ENVELOPE_SLOTS.length;

  return (
    <group name="desk-envelopes">
      {trades.map((trade, idx) => {
        const info = envelopeInfo(trade, game, myId, assets.currency);
        const slot = ENVELOPE_SLOTS[idx % slotCount]!;
        const layer = Math.floor(idx / slotCount);
        const tex = assets.envelopeTexture(`env:${idx}`, info);
        const sealMat = assets.sealMaterial(info.fromColor);
        const lift = layer * 0.042;
        return (
          <group
            key={trade.id}
            name={`desk-envelope-${trade.id}`}
            position={[slot.x, FELT_TOP_Y + lift, slot.z]}
            rotation={[0, ENVELOPE.yaw + layer * 0.05, 0]}
          >
            {/* base 3D */}
            <mesh
              geometry={assets.geoBox}
              material={assets.matBase}
              scale={[ENVELOPE.width + 0.04, 0.026, ENVELOPE.depth + 0.04]}
              position={[0, 0.013, 0]}
            />
            {/* busta illustrata (fronte) */}
            <mesh
              geometry={assets.geoPlane}
              scale={[ENVELOPE.width, ENVELOPE.depth, 1]}
              rotation={[-Math.PI / 2, 0, 0]}
              position={[0, 0.029, 0]}
              renderOrder={2}
            >
              <meshBasicMaterial
                map={tex ?? undefined}
                color={tex ? '#ffffff' : '#e8dcc2'}
                transparent
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            {/* sigillo ceralacca 3D del proponente */}
            <mesh
              geometry={assets.geoDisc}
              material={sealMat}
              scale={[0.125, 0.028, 0.125]}
              position={[0, 0.043, 0.085]}
              renderOrder={4}
            />
          </group>
        );
      })}
    </group>
  );
}

/** Riassunto dell'offerta per la busta (esportato per test/lead). */
export function envelopeSummary(trade: TradeOffer, game: GameView, myId: string, currency = '€'): EnvelopeInfo {
  return envelopeInfo(trade, game, myId, currency);
}
