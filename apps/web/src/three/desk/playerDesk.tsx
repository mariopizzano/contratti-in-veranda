import { useMemo } from 'react';
import type { JSX } from 'react';
import type { GameView, Theme } from '@monopoly/protocol';
import { FELT_TOP_Y } from '../geometry';
import type { DeskAssets } from './assets';
import { allPlayerWealth } from './wealth';
import { PANEL, panelCardLocal, panelStackLocalX, panelStackLocalZ, slotForSeat } from './layout';
import { NoteStack } from './parts';

/**
 * Plance patrimonio dei giocatori non falliti + mazzette di banconote 3D.
 * Passivo da `game`/`myId`: ogni giocatore occupa lo slot stabile del proprio posto (`seat`).
 */
export function PlayerPanels({
  assets,
  theme,
  game,
  myId,
}: {
  assets: DeskAssets;
  theme: Theme;
  game: GameView;
  myId: string;
}): JSX.Element | null {
  const wealth = useMemo(() => allPlayerWealth(theme, game), [theme, game]);
  const alive = useMemo(() => (game.players ?? []).filter((p) => p && !p.bankrupt), [game.players]);
  if (alive.length === 0) return null;

  const card = panelCardLocal();
  const stackZ = panelStackLocalZ();

  return (
    <group name="desk-player-panels">
      {alive.map((player) => {
        const w = wealth.get(player.id);
        if (!w) return null;
        const slot = slotForSeat(player.seat);
        const isLocal = player.id === myId;
        const frameTex = assets.panelFrameTexture(player.id, player.color, isLocal);
        const cardTex = assets.wealthTexture(player.id, {
          name: player.name,
          color: player.color,
          tokenId: player.tokenId,
          cash: w.cash,
          immovable: w.immovableValue,
          total: w.total,
          isLocal,
          currency: assets.currency,
        });
        const stacks = assets.visibleStacks(w.cash, PANEL.maxStacks);

        return (
          <group
            key={player.id}
            name={`desk-player-${player.id}`}
            position={[slot.x, FELT_TOP_Y, slot.z]}
            rotation={[0, slot.yaw, 0]}
          >
            {/* base 3D della plancia */}
            <mesh
              geometry={assets.geoBox}
              material={assets.matBase}
              scale={[PANEL.width - 0.08, PANEL.baseThickness, PANEL.depth - 0.08]}
              position={[0, PANEL.baseThickness / 2, 0]}
            />
            {/* vassoio di legno con bordo nel colore del giocatore (più spesso per quello locale) */}
            <mesh
              geometry={assets.geoPlane}
              scale={[PANEL.width, PANEL.depth, 1]}
              rotation={[-Math.PI / 2, 0, 0]}
              position={[0, PANEL.frameY, 0]}
              renderOrder={1}
            >
              <meshBasicMaterial
                map={frameTex ?? undefined}
                color={frameTex ? '#ffffff' : '#7a4c2e'}
                transparent
                depthWrite={false}
                toneMapped={false}
              />
            </mesh>
            {/* carta patrimonio inclinata verso la camera */}
            <group position={[0, card.y, card.z]} rotation={[card.tiltX, 0, 0]}>
              <mesh
                geometry={assets.geoBox}
                material={assets.matCardBack}
                scale={[PANEL.cardW + 0.03, PANEL.cardH + 0.03, 0.03]}
                position={[0, 0, -0.018]}
              />
              <mesh geometry={assets.geoPlane} scale={[PANEL.cardW, PANEL.cardH, 1]} position={[0, 0, 0.001]} renderOrder={2}>
                <meshBasicMaterial map={cardTex ?? undefined} color={cardTex ? '#ffffff' : '#ffffff'} toneMapped={false} />
              </mesh>
            </group>
            {/* mazzette: tagli greedy, pile ordinate davanti alla carta */}
            {stacks.map((stack, i) => (
              <NoteStack
                key={stack.value}
                assets={assets}
                stack={stack}
                position={[panelStackLocalX(i, stacks.length), PANEL.stackBaseY, stackZ + (i % 2 === 0 ? -0.006 : 0.006)]}
                width={PANEL.stackW}
                depth={PANEL.stackD}
                maxHeight={0.23}
              />
            ))}
          </group>
        );
      })}
    </group>
  );
}
