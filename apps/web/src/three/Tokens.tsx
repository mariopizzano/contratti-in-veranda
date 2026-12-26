import { useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from 'react';
import type { JSX, RefObject } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { GameView, TokenId } from '@monopoly/protocol';
import type { StageController } from './controller';
import { BOARD_TOP_Y, TOKEN_BASE_RADIUS } from './geometry';
import { createTokenMaterials, type TokenMaterialSet } from './materials';
import { tokenGeometry } from './models/tokens';
import type { TokenHandle, TokenVisualState } from './types';

/* ------------------------------------ Token model ------------------------------------ */

const R = TOKEN_BASE_RADIUS;
/** Altezza del piedistallo colorato. */
const BASE_H = 0.056;
/** La vista è quasi dall'alto: il modello è inclinato all'indietro per mostrare il fianco alla camera. */
const DISPLAY_TILT = -0.5;

/** Piedistallo smussato nel colore del giocatore. */
const puckGeo = new THREE.LatheGeometry(
  (
    [[0, 0], [R - 0.012, 0], [R, 0.01], [R, 0.036], [R - 0.014, BASE_H], [R - 0.05, BASE_H], [R - 0.058, BASE_H - 0.008], [0, BASE_H - 0.008]] as const
  ).map(([x, y]) => new THREE.Vector2(x, y)),
  48,
);

function TokenModel({
  tokenId,
  mats,
  modelRef,
}: {
  tokenId: TokenId;
  mats: TokenMaterialSet;
  modelRef: RefObject<THREE.Group | null>;
}): JSX.Element {
  const geo = tokenGeometry(tokenId);
  return (
    <>
      <mesh geometry={puckGeo} material={mats.ring} castShadow receiveShadow />
      <group position={[0, BASE_H + 0.02, 0.03]} rotation={[DISPLAY_TILT, 0, 0]} scale={1.34}>
        <group ref={modelRef}>
          <mesh geometry={geo.metal} material={mats.metal} castShadow />
          <mesh geometry={geo.dark} material={mats.dark} />
          <mesh geometry={geo.accent} material={mats.accent} />
        </group>
      </group>
    </>
  );
}

/* -------------------------------------- Token component -------------------------------------- */

const blobGeo = new THREE.PlaneGeometry(0.9, 0.9);

function Token({
  controller,
  token,
  active,
}: {
  controller: StageController;
  token: TokenVisualState;
  active: boolean;
}): JSX.Element {
  const rootRef = useRef<THREE.Group>(null);
  const bodyRef = useRef<THREE.Group>(null);
  const modelRef = useRef<THREE.Group>(null);
  const haloRef = useRef<THREE.Mesh>(null);
  const activeHaloRef = useRef<THREE.Mesh>(null);
  const shadowRef = useRef<THREE.Mesh>(null);

  const mats = useMemo(() => createTokenMaterials(token.color), [token.color]);
  useEffect(() => () => mats.dispose(), [mats]);

  // Active-turn glow in the owner colour (passive from the game prop).
  const activeHaloMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: token.color,
        transparent: true,
        opacity: 0.7,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
        side: THREE.DoubleSide,
      }),
    [token.color],
  );
  useEffect(() => () => activeHaloMat.dispose(), [activeHaloMat]);

  useLayoutEffect(() => {
    const root = rootRef.current;
    const body = bodyRef.current;
    const halo = haloRef.current;
    const shadow = shadowRef.current;
    if (!root || !body || !halo || !shadow) return;
    // prima l'imbardata, poi beccheggio e rollio (muso su +X)
    modelRef.current?.rotation.reorder('YZX');
    const handle: TokenHandle = { root, body, model: modelRef.current ?? undefined, halo, mats: mats.all };
    controller.attachToken(token.id, handle);
    return () => controller.detachToken(token.id, handle);
  }, [controller, token.id, token.tokenId, token.color, mats]);

  useFrame(({ clock }) => {
    const root = rootRef.current;
    const halo = haloRef.current;
    const activeHalo = activeHaloRef.current;
    const shadow = shadowRef.current;
    if (!root || !halo || !shadow) return;
    const t = clock.elapsedTime;
    if (halo.visible) {
      const s = 1 + Math.sin(t * 3.3) * 0.08;
      halo.scale.set(s, s, 1);
      mats.halo.opacity = 0.6 + 0.24 * Math.sin(t * 3.3);
    }
    if (activeHalo && activeHalo.visible) {
      const s = 1 + Math.sin(t * 2.7) * 0.07;
      activeHalo.scale.set(s, s, 1);
      activeHaloMat.opacity = 0.5 + 0.24 * Math.sin(t * 2.7 + 0.8);
    }
    // Chi è di turno galleggia appena: si riconosce a colpo d'occhio
    const model = modelRef.current;
    if (model) model.position.y = active && !controller.isTokenMoving(token.id) ? 0.03 + 0.022 * Math.sin(t * 2.7) : 0;
    // Blob shadow stays on the board surface while the token hops/teleports.
    const h = Math.max(0, root.position.y - BOARD_TOP_Y);
    shadow.position.y = BOARD_TOP_Y + 0.013 - root.position.y;
    const ss = 1 + h * 0.22;
    shadow.scale.set(ss, ss, 1);
    mats.shadow.opacity = Math.max(0.1, 0.42 - h * 0.16);
  });

  return (
    <group ref={rootRef}>
      <mesh ref={shadowRef} geometry={blobGeo} material={mats.shadow} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1} />
      {/* Active-turn halo on the board surface */}
      <mesh
        ref={activeHaloRef}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, 0.014, 0]}
        visible={active}
        material={activeHaloMat}
        renderOrder={4}
      >
        <ringGeometry args={[TOKEN_BASE_RADIUS + 0.03, TOKEN_BASE_RADIUS + 0.13, 40]} />
      </mesh>
      <group ref={bodyRef}>
        <TokenModel tokenId={token.tokenId} mats={mats} modelRef={modelRef} />
        {/* Controller-managed halo (jail) */}
        <mesh ref={haloRef} rotation={[-Math.PI / 2, 0, 0]} position={[0, 0.2, 0]} visible={false} material={mats.halo} renderOrder={4}>
          <ringGeometry args={[TOKEN_BASE_RADIUS + 0.035, TOKEN_BASE_RADIUS + 0.14, 40]} />
        </mesh>
      </group>
    </group>
  );
}

export function Tokens({ controller, game }: { controller: StageController; game: GameView | null }): JSX.Element {
  // Subscribe to structural changes (roster add/remove, theme swap).
  useSyncExternalStore(controller.subscribe, controller.getVersion, controller.getVersion);
  const activeId = game && game.phase !== 'game_over' ? game.activePlayerId : null;
  return (
    <group>
      {controller.tokens.map((t) => (
        <Token key={t.id} controller={controller} token={t} active={t.id === activeId} />
      ))}
    </group>
  );
}
