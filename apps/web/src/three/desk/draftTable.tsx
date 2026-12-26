import { useEffect, useState } from 'react';
import type { JSX } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type * as THREE from 'three';
import type { GameView, PlayerId, Theme, TradeClickAction, TradeDraftView } from '@monopoly/protocol';
import type { DeskAssets } from './assets';
import {
  DRAFT_TRAY,
  draftCaptionZ,
  draftItemOffsets,
  draftRowMetrics,
  draftRowZ,
  type DraftRowMetrics,
} from './layout';
import { isPropertyTradable, ownedPropertyIndexes } from './wealth';
import { NoteStack } from './parts';

type DraftSide = 'give' | 'receive';

function stop(e: ThreeEvent<MouseEvent | PointerEvent>): void {
  e.stopPropagation();
}

/**
 * Tavolo scambio 3D per la bozza in costruzione (`tradeDraft`): vassoio sospeso sopra il centro del
 * tabellone con due file di contratti cliccabili.
 *  - fila superiore (`receive`): tutti i contratti del giocatore avversario;
 *  - fila inferiore (`give`): tutti i contratti del giocatore locale.
 * I contratti inclusi nella bozza sono rialzati con cornice oro; quelli non scambiabili (gruppo con
 * edifici) sono spenti con targa "EDIFICI" e non cliccabili. Il click su un contratto scambiabile
 * chiama `onTradeAction({ type: 'toggleProperty', side, spaceIndex })`.
 */
export function DraftTable({
  assets,
  theme,
  game,
  draft,
  myId,
  onTradeAction,
}: {
  assets: DeskAssets;
  theme: Theme;
  game: GameView;
  draft: TradeDraftView;
  myId: string;
  onTradeAction: (action: TradeClickAction) => void;
}): JSX.Element {
  const [hover, setHover] = useState<string | null>(null);

  // cursore "pointer" solo sopra un contratto scambiabile; ripristinato all'uscita/smontaggio.
  useEffect(() => {
    if (typeof document === 'undefined') return;
    const prev = document.body.style.cursor;
    if (hover) document.body.style.cursor = 'pointer';
    return () => {
      document.body.style.cursor = prev;
    };
  }, [hover]);

  const target = game.players?.find((p) => p.id === draft.targetId);
  const targetName = target?.name || 'Giocatore';
  const targetColor = target?.color || '#c9a45c';
  const localId = draft.myId || myId;
  const trayTex = assets.trayTexture('draft');
  const centerTex = assets.draftCenterTexture('draft:center', 'SCAMBIO', 'Tocca un contratto per includerlo o escluderlo');

  const sides: Array<{
    side: DraftSide;
    ownerId: PlayerId;
    selectedIds: number[];
    cash: number;
    jail: number;
    kicker: string;
  }> = [
    {
      side: 'receive',
      ownerId: draft.targetId,
      selectedIds: draft.receivePropertyIds ?? [],
      cash: draft.receiveCash ?? 0,
      jail: draft.receiveJailCards ?? 0,
      kicker: 'Chiedi a',
    },
    {
      side: 'give',
      ownerId: localId,
      selectedIds: draft.givePropertyIds ?? [],
      cash: draft.giveCash ?? 0,
      jail: draft.giveJailCards ?? 0,
      kicker: 'Offri a',
    },
  ];

  return (
    <group
      name="desk-draft"
      position={[DRAFT_TRAY.cx, DRAFT_TRAY.y, DRAFT_TRAY.cz]}
      rotation={[0, DRAFT_TRAY.yaw, 0]}
    >
      {/* vassoio sospeso */}
      <mesh
        geometry={assets.geoBox}
        material={assets.matBase}
        scale={[DRAFT_TRAY.width, 0.05, DRAFT_TRAY.depth]}
        position={[0, -0.028, 0]}
      />
      <mesh
        geometry={assets.geoPlane}
        scale={[DRAFT_TRAY.width, DRAFT_TRAY.depth, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={1}
        onClick={stop}
        onPointerDown={stop}
      >
        <meshBasicMaterial
          map={trayTex ?? undefined}
          color={trayTex ? '#ffffff' : '#0e241d'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* piastra centrale: titolo + suggerimento */}
      <mesh
        geometry={assets.geoPlane}
        scale={[DRAFT_TRAY.centerW, DRAFT_TRAY.centerH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.016, 0]}
        renderOrder={3}
      >
        <meshBasicMaterial
          map={centerTex ?? undefined}
          color={centerTex ? '#ffffff' : '#10251e'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {sides.map((s) => (
        <DraftSideView
          key={s.side}
          assets={assets}
          theme={theme}
          game={game}
          side={s.side}
          ownerId={s.ownerId}
          selectedIds={s.selectedIds}
          cash={s.cash}
          jail={s.jail}
          kicker={s.kicker}
          targetName={targetName}
          targetColor={targetColor}
          hover={hover}
          onHover={setHover}
          onTradeAction={onTradeAction}
        />
      ))}
    </group>
  );
}

function DraftSideView({
  assets,
  theme,
  game,
  side,
  ownerId,
  selectedIds,
  cash,
  jail,
  kicker,
  targetName,
  targetColor,
  hover,
  onHover,
  onTradeAction,
}: {
  assets: DeskAssets;
  theme: Theme;
  game: GameView;
  side: DraftSide;
  ownerId: PlayerId;
  selectedIds: number[];
  cash: number;
  jail: number;
  kicker: string;
  targetName: string;
  targetColor: string;
  hover: string | null;
  onHover: (key: string | null) => void;
  onTradeAction: (action: TradeClickAction) => void;
}): JSX.Element {
  const zRow = draftRowZ(side);
  const zCap = draftCaptionZ(side);
  const selected = new Set(selectedIds);
  const owned = ownedPropertyIndexes(theme, game, ownerId);
  const metrics = draftRowMetrics(owned.length);
  const offsets = draftItemOffsets(metrics);

  const safeCash = Number.isFinite(cash) ? Math.max(0, Math.round(cash)) : 0;
  const safeJail = Number.isFinite(jail) ? Math.max(0, Math.trunc(jail)) : 0;

  const labelTex = assets.draftLabelTexture(`draft:label:${side}`, { kicker, name: targetName, color: targetColor });
  const cashTex = assets.cashTexture(`draft:cash:${side}`, {
    label: 'Contanti',
    amount: safeCash,
    currency: assets.currency,
    active: safeCash > 0,
    width: DRAFT_TRAY.cashW,
    height: DRAFT_TRAY.plateH,
  });
  const stacks = assets.visibleStacks(safeCash, DRAFT_TRAY.maxStacks);
  const jailTex = safeJail > 0 ? assets.jailCardTexture(`draft:jail:${side}`, safeJail) : null;
  const emptyTex = owned.length === 0 ? assets.emptyPlateTexture(`draft:empty:${side}`, 'Nessun contratto') : null;

  const itemPlateTex = assets.itemPlateTexture();
  const frameTex = assets.goldFrameTexture();
  const tagTex = assets.buildingsTagTexture();

  return (
    <group>
      {/* etichetta lato */}
      <mesh
        geometry={assets.geoPlane}
        scale={[DRAFT_TRAY.labelW, DRAFT_TRAY.plateH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[DRAFT_TRAY.labelX, 0.016, zCap]}
        renderOrder={3}
      >
        <meshBasicMaterial
          map={labelTex ?? undefined}
          color={labelTex ? '#ffffff' : '#10251e'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* contanti selezionati */}
      <mesh
        geometry={assets.geoPlane}
        scale={[DRAFT_TRAY.cashW, DRAFT_TRAY.plateH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[DRAFT_TRAY.cashX, 0.016, zCap]}
        renderOrder={3}
      >
        <meshBasicMaterial
          map={cashTex ?? undefined}
          color={cashTex ? '#ffffff' : '#10251e'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* mazzette dei contanti selezionati */}
      {stacks.map((stack, i) => (
        <NoteStack
          key={stack.value}
          assets={assets}
          stack={stack}
          position={[DRAFT_TRAY.stackXs[i]!, 0.018, zCap + (i % 2 === 0 ? -0.006 : 0.006)]}
          width={DRAFT_TRAY.stackW}
          depth={DRAFT_TRAY.stackD}
          maxHeight={0.15}
        />
      ))}

      {/* carta uscita di prigione selezionata */}
      {safeJail > 0 && jailTex && (
        <group position={[DRAFT_TRAY.jailX, 0.018, zCap]}>
          <mesh
            geometry={assets.geoBox}
            material={assets.matCardBack}
            scale={[DRAFT_TRAY.jailW + 0.025, 0.018, DRAFT_TRAY.jailH + 0.025]}
            position={[0, 0.009, 0]}
          />
          <mesh
            geometry={assets.geoPlane}
            scale={[DRAFT_TRAY.jailW, DRAFT_TRAY.jailH, 1]}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.022, 0]}
            renderOrder={3}
          >
            <meshBasicMaterial map={jailTex} color="#ffffff" toneMapped={false} />
          </mesh>
        </group>
      )}

      {/* fila contratti: tutti quelli del giocatore, cliccabili se scambiabili */}
      {owned.length === 0 ? (
        <mesh
          geometry={assets.geoPlane}
          scale={[3.6, 0.68, 1]}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.016, zRow]}
          renderOrder={2}
        >
          <meshBasicMaterial
            map={emptyTex ?? undefined}
            color={emptyTex ? '#ffffff' : '#0c1512'}
            transparent
            depthWrite={false}
            toneMapped={false}
          />
        </mesh>
      ) : (
        owned.map((spaceIndex, i) => (
          <DraftContract
            key={spaceIndex}
            assets={assets}
            spaceIndex={spaceIndex}
            side={side}
            x={metrics.xs[i]!}
            rowZ={zRow}
            metrics={metrics}
            offset={offsets}
            index={i}
            selected={selected.has(spaceIndex)}
            tradable={isPropertyTradable(theme, game, spaceIndex)}
            hovered={hover === `${side}:${spaceIndex}`}
            onHover={onHover}
            onTradeAction={onTradeAction}
            itemPlateTex={itemPlateTex}
            frameTex={frameTex}
            tagTex={tagTex}
          />
        ))
      )}
    </group>
  );
}

function DraftContract({
  assets,
  spaceIndex,
  side,
  x,
  rowZ,
  metrics,
  offset,
  index,
  selected,
  tradable,
  hovered,
  onHover,
  onTradeAction,
  itemPlateTex,
  frameTex,
  tagTex,
}: {
  assets: DeskAssets;
  spaceIndex: number;
  side: DraftSide;
  x: number;
  rowZ: number;
  metrics: DraftRowMetrics;
  offset: { cardZ: number; captionZ: number };
  index: number;
  selected: boolean;
  tradable: boolean;
  hovered: boolean;
  onHover: (key: string | null) => void;
  onTradeAction: (action: TradeClickAction) => void;
  itemPlateTex: THREE.CanvasTexture | null;
  frameTex: THREE.CanvasTexture | null;
  tagTex: THREE.CanvasTexture | null;
}): JSX.Element {
  const hoverKey = `${side}:${spaceIndex}`;
  const deedTex = assets.deedTexture(spaceIndex);
  const capTex = assets.captionTexture(spaceIndex);
  const cardW = metrics.cardW;
  const cardH = metrics.cardH;
  const capH = metrics.captionH;
  const lift = (selected ? 0.12 : 0) + (hovered && tradable ? 0.04 : 0);
  // piccoli incrementi di quota per indice: nelle file affollate la carta successiva copre la precedente senza z-fighting
  const baseY = 0.014 + index * 0.0045;
  const tagW = Math.min(0.86, cardW * 0.92);
  const tagH = tagW * (80 / 256);

  const handleClick = (e: ThreeEvent<MouseEvent>): void => {
    e.stopPropagation();
    if (!tradable) return;
    onTradeAction({ type: 'toggleProperty', side, spaceIndex });
  };
  const handleDown = (e: ThreeEvent<PointerEvent>): void => {
    e.stopPropagation();
  };
  const handleOver = (e: ThreeEvent<PointerEvent>): void => {
    e.stopPropagation();
    if (tradable) onHover(hoverKey);
  };
  const handleOut = (e: ThreeEvent<PointerEvent>): void => {
    e.stopPropagation();
    if (tradable) onHover(null);
  };

  return (
    <group
      name={`desk-draft-${side}-${spaceIndex}`}
      position={[x, 0, rowZ]}
      onClick={handleClick}
      onPointerDown={handleDown}
      onPointerOver={handleOver}
      onPointerOut={handleOut}
    >
      {/* piattino scuro sotto l'item */}
      <mesh
        geometry={assets.geoPlane}
        scale={[cardW + 0.1, metrics.itemH + 0.08, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, baseY, 0]}
        renderOrder={1}
      >
        <meshBasicMaterial
          map={itemPlateTex ?? undefined}
          color={itemPlateTex ? '#ffffff' : '#111a16'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* carta contratto: si solleva dal piattino quando è inclusa nella bozza (o in hover) */}
      <group position={[0, lift, 0]}>
        <group position={[0, baseY + 0.012, offset.cardZ]}>
        <mesh
          geometry={assets.geoBox}
          material={assets.matCardBack}
          scale={[cardW + 0.03, 0.018, cardH + 0.03]}
          position={[0, 0, 0]}
        />
        <mesh
          geometry={assets.geoPlane}
          scale={[cardW, cardH, 1]}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[0, 0.011, 0]}
          renderOrder={3}
        >
          <meshBasicMaterial map={deedTex ?? undefined} color={deedTex ? '#ffffff' : '#efe4cc'} toneMapped={false} />
        </mesh>
        {!tradable && (
          <mesh
            geometry={assets.geoPlane}
            material={assets.matDimOverlay}
            scale={[cardW, cardH, 1]}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.0135, 0]}
            renderOrder={6}
          />
        )}
        {selected && (
          <mesh
            geometry={assets.geoPlane}
            scale={[cardW * 1.12, cardH * 1.12, 1]}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.016, 0]}
            renderOrder={7}
          >
            <meshBasicMaterial
              map={frameTex ?? undefined}
              color={frameTex ? '#ffffff' : '#f4d88c'}
              transparent
              depthWrite={false}
              toneMapped={false}
            />
          </mesh>
        )}
        {!tradable && tagTex && (
          <mesh
            geometry={assets.geoPlane}
            scale={[tagW, tagH, 1]}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.0165, cardH * 0.2]}
            renderOrder={8}
          >
            <meshBasicMaterial map={tagTex} transparent depthWrite={false} toneMapped={false} />
          </mesh>
        )}
        </group>
      </group>

      {/* targhetta nome sotto la carta (resta sul piattino) */}
      <mesh
        geometry={assets.geoPlane}
        scale={[cardW, capH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, baseY + 0.018, offset.captionZ]}
        renderOrder={3}
      >
        <meshBasicMaterial map={capTex ?? undefined} color={capTex ? '#ffffff' : '#e8dcc2'} toneMapped={false} />
      </mesh>
    </group>
  );
}
