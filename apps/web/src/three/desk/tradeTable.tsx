import type { JSX } from 'react';
import type { ThreeEvent } from '@react-three/fiber';
import type { GameView, TradeBundle, TradeOffer } from '@monopoly/protocol';
import type { DeskAssets } from './assets';
import { TRADE_TRAY, tradeSideCenterX, tradeSideMetrics, type TradeSideKey } from './layout';
import { NoteStack } from './parts';

function stop(e: ThreeEvent<MouseEvent | PointerEvent>): void {
  e.stopPropagation();
}

/**
 * Tavolo scambio 3D per l'offerta selezionata (`selectedTradeId`): vassoio sospeso sopra il centro
 * del tabellone. Lato sinistro = proponente che dà (`give`), lato destro = destinatario che dà
 * (`receive`). Contratti con immagine `deedCard`, contanti con mazzette/riquadro, carte prigione.
 */
export function TradeTable({
  assets,
  game,
  myId,
  trade,
}: {
  assets: DeskAssets;
  game: GameView;
  myId: string;
  trade: TradeOffer;
}): JSX.Element {
  const from = game.players?.find((p) => p.id === trade.fromPlayerId);
  const to = game.players?.find((p) => p.id === trade.toPlayerId);
  const fromName = from?.name || 'Giocatore';
  const toName = to?.name || 'Giocatore';
  const fromColor = from?.color || '#c9a45c';
  const toColor = to?.color || '#c9a45c';
  const trayTex = assets.trayTexture('trade');
  const titleTex = assets.tradeTitleTexture('trade:title', 'PROPOSTA DI SCAMBIO');

  return (
    <group
      name={`desk-trade-${trade.id}`}
      position={[TRADE_TRAY.cx, TRADE_TRAY.y, TRADE_TRAY.cz]}
      rotation={[0, TRADE_TRAY.yaw, 0]}
    >
      {/* vassoio sospeso */}
      <mesh
        geometry={assets.geoBox}
        material={assets.matBase}
        scale={[TRADE_TRAY.width, 0.05, TRADE_TRAY.depth]}
        position={[0, -0.028, 0]}
      />
      <mesh
        geometry={assets.geoPlane}
        scale={[TRADE_TRAY.width, TRADE_TRAY.depth, 1]}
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

      {/* titolo */}
      <mesh
        geometry={assets.geoPlane}
        scale={[TRADE_TRAY.titleW, TRADE_TRAY.titleH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.014, TRADE_TRAY.titleZ]}
        renderOrder={3}
      >
        <meshBasicMaterial
          map={titleTex ?? undefined}
          color={titleTex ? '#ffffff' : '#10251e'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* divisore oro tra i due lati */}
      <mesh geometry={assets.geoBox} material={assets.matGold} scale={[0.03, 0.016, 4.15]} position={[0, 0.016, 0.08]} />

      <TradeSide
        assets={assets}
        side="left"
        bundle={trade.give}
        playerName={fromName}
        playerColor={fromColor}
        sub={from?.id === myId ? 'TU OFFRI' : undefined}
      />
      <TradeSide
        assets={assets}
        side="right"
        bundle={trade.receive}
        playerName={toName}
        playerColor={toColor}
        sub={to?.id === myId ? 'TI CHIEDE' : undefined}
      />
    </group>
  );
}

function TradeSide({
  assets,
  side,
  bundle,
  playerName,
  playerColor,
  sub,
}: {
  assets: DeskAssets;
  side: TradeSideKey;
  bundle: TradeBundle;
  playerName: string;
  playerColor: string;
  sub?: string;
}): JSX.Element {
  const cx = tradeSideCenterX(side);
  // slot fisso per lato: la firma della texture (nomi/colori) cambia con l'offerta, la cache resta limitata
  const headerTex = assets.headerPlateTexture(`trade:header:${side}`, {
    kicker: 'DÀ',
    name: playerName,
    color: playerColor,
    sub,
  });

  const propertyIds = (bundle?.propertyIds ?? [])
    .filter((n) => Number.isInteger(n) && n >= 0 && n < 40)
    .slice()
    .sort((a, b) => a - b);
  const metrics = tradeSideMetrics(propertyIds.length);
  const emptyTex = propertyIds.length === 0 ? assets.emptyPlateTexture(`trade:empty:${side}`, 'Nessun contratto') : null;

  const cash = Number.isFinite(bundle?.cash) ? Math.max(0, Math.round(bundle.cash)) : 0;
  const cashTex = assets.cashTexture(`trade:cash:${side}`, {
    label: 'Contanti',
    amount: cash,
    currency: assets.currency,
    active: cash > 0,
    width: TRADE_TRAY.cashW,
    height: TRADE_TRAY.cashH,
  });
  const stacks = assets.visibleStacks(cash, TRADE_TRAY.maxStacks);
  const jail = Number.isFinite(bundle?.jailCards) ? Math.max(0, Math.trunc(bundle.jailCards)) : 0;
  const jailTex = jail > 0 ? assets.jailCardTexture(`trade:jail:${side}`, jail) : null;

  return (
    <group>
      {/* intestazione lato: pillola "DÀ" + nome nel colore giocatore */}
      <mesh
        geometry={assets.geoPlane}
        scale={[TRADE_TRAY.headerW, TRADE_TRAY.headerH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[cx, 0.014, TRADE_TRAY.headerZ]}
        renderOrder={3}
      >
        <meshBasicMaterial
          map={headerTex ?? undefined}
          color={headerTex ? '#ffffff' : '#10251e'}
          transparent
          depthWrite={false}
          toneMapped={false}
        />
      </mesh>

      {/* contratti offerti */}
      {propertyIds.length === 0 ? (
        <mesh
          geometry={assets.geoPlane}
          scale={[3.2, 0.6, 1]}
          rotation={[-Math.PI / 2, 0, 0]}
          position={[cx, 0.016, TRADE_TRAY.cardZ]}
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
        propertyIds.map((spaceIndex, i) => {
          const tex = assets.deedTexture(spaceIndex);
          const x = cx + metrics.xs[i]!;
          const step = (i % 3) * 0.0025;
          return (
            <group key={spaceIndex} position={[x, 0.014 + step, TRADE_TRAY.cardZ]}>
              <mesh
                geometry={assets.geoBox}
                material={assets.matCardBack}
                scale={[metrics.cardW + 0.03, 0.022, metrics.cardH + 0.03]}
                position={[0, 0.011, 0]}
              />
              <mesh
                geometry={assets.geoPlane}
                scale={[metrics.cardW, metrics.cardH, 1]}
                rotation={[-Math.PI / 2, 0, 0]}
                position={[0, 0.026, 0]}
                renderOrder={3}
              >
                <meshBasicMaterial map={tex ?? undefined} color={tex ? '#ffffff' : '#efe4cc'} toneMapped={false} />
              </mesh>
            </group>
          );
        })
      )}

      {/* contanti: riquadro con importo + mazzette 3D */}
      <mesh
        geometry={assets.geoPlane}
        scale={[TRADE_TRAY.cashW, TRADE_TRAY.cashH, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[cx + TRADE_TRAY.cashLocalX, 0.016, TRADE_TRAY.stripZ]}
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
      {stacks.map((stack, i) => (
        <NoteStack
          key={stack.value}
          assets={assets}
          stack={stack}
          position={[cx + TRADE_TRAY.stackLocalXs[i]!, 0.016, TRADE_TRAY.stripZ + (i % 2 === 0 ? -0.008 : 0.008)]}
          width={TRADE_TRAY.stackW}
          depth={TRADE_TRAY.stackD}
          maxHeight={0.16}
        />
      ))}

      {/* carta uscita di prigione (solo se offerta) */}
      {jail > 0 && jailTex && (
        <group position={[cx + TRADE_TRAY.jailLocalX, 0.016, TRADE_TRAY.stripZ]}>
          <mesh
            geometry={assets.geoBox}
            material={assets.matCardBack}
            scale={[TRADE_TRAY.jailW + 0.025, 0.02, TRADE_TRAY.jailH + 0.025]}
            position={[0, 0.01, 0]}
          />
          <mesh
            geometry={assets.geoPlane}
            scale={[TRADE_TRAY.jailW, TRADE_TRAY.jailH, 1]}
            rotation={[-Math.PI / 2, 0, 0]}
            position={[0, 0.024, 0]}
            renderOrder={3}
          >
            <meshBasicMaterial map={jailTex} color="#ffffff" toneMapped={false} />
          </mesh>
        </group>
      )}
    </group>
  );
}
