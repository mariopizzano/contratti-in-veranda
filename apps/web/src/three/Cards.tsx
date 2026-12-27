import { useEffect, useLayoutEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import type { DeckId, Theme } from '@monopoly/protocol';
import type { ThemeArtBundle } from '../theme-art';
import type { StageController } from './controller';
import { DECK_YAW, deckSpot, READING_CARD_ASPECT, READING_CARD_HEIGHT } from './geometry';
import type { QualityLevel } from './quality';
import { QUALITY_SETTINGS } from './quality';
import { cardBackCanvasFor, createCanvas2D, createGlowTexture, getReadingBackdropTexture, textureFromCanvas } from './materials';
import { contrastText } from '../ui/theme';
import type { CardHandle, DeedBuyer, DeedHandle, DeckHandle } from './types';

function useCanvasTexture(factory: () => HTMLCanvasElement, anisotropy: number, deps: unknown[]): THREE.CanvasTexture | null {
  // eslint-disable-next-line react-hooks/exhaustive-deps
  const tex = useMemo(() => textureFromCanvas(factory(), anisotropy), [...deps, anisotropy]);
  useEffect(() => () => tex?.dispose(), [tex]);
  return tex;
}

/* ------------------------------------------- Decks ------------------------------------------- */

const DECK_REST_Y = 0.215;
const DECK_W = 1.14;
const DECK_D = 1.58;

function Deck({
  deck,
  controller,
  theme,
  art,
  anisotropy,
}: {
  deck: DeckId;
  controller: StageController;
  theme: Theme;
  art: ThemeArtBundle | null;
  anisotropy: number;
}): JSX.Element {
  const spot = deckSpot(deck);
  const yaw = DECK_YAW[deck];
  const backTex = useCanvasTexture(() => cardBackCanvasFor(art, theme, deck), anisotropy, [art, theme, deck]);
  const topRef = useRef<THREE.Group>(null);
  const accent = deck === 'chance' ? '#b9532b' : '#2c6a89';

  useLayoutEffect(() => {
    const g = topRef.current;
    if (!g) return;
    const handle: DeckHandle = { top: g, restY: DECK_REST_Y };
    controller.attachDeck(deck, handle);
    return () => controller.detachDeck(deck, handle);
  }, [controller, deck]);

  return (
    <group position={[spot.x, spot.y, spot.z]} rotation={[0, yaw, 0]}>
      {/* Card stack body */}
      <mesh position={[0, 0.1, 0]} castShadow receiveShadow>
        <boxGeometry args={[DECK_W + 0.02, 0.2, DECK_D + 0.02]} />
        <meshStandardMaterial color={accent} roughness={0.55} metalness={0.12} envMapIntensity={0.6} />
      </mesh>
      <mesh position={[0, 0.022, 0]}>
        <boxGeometry args={[DECK_W + 0.07, 0.045, DECK_D + 0.07]} />
        <meshStandardMaterial color="#2a1b12" roughness={0.45} metalness={0.2} />
      </mesh>
      {/* Gold edge line under the top card */}
      <mesh position={[0, 0.2025, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[DECK_W + 0.06, DECK_D + 0.06]} />
        <meshBasicMaterial color="#d8b56a" toneMapped={false} />
      </mesh>
      {/* Face-down top of the stack */}
      <mesh position={[0, 0.207, 0]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[DECK_W, DECK_D]} />
        <meshStandardMaterial map={backTex ?? undefined} color={backTex ? '#ffffff' : accent} roughness={0.46} metalness={0.02} />
      </mesh>
      {/* Liftable top card (animated by the controller when drawing) */}
      <group ref={topRef} position={[0, DECK_REST_Y, 0]}>
        <mesh rotation={[-Math.PI / 2, 0, 0]}>
          <planeGeometry args={[DECK_W, DECK_D]} />
          <meshStandardMaterial
            map={backTex ?? undefined}
            color={backTex ? '#ffffff' : accent}
            roughness={0.42}
            metalness={0.02}
            side={THREE.DoubleSide}
          />
        </mesh>
      </group>
    </group>
  );
}

/* --------------------------------------- Presented card --------------------------------------- */

// Both reading planes are 2:3 (matching READING_CARD_ASPECT) so the controller's reading slot
// scales them uniformly to the exact on-screen slot size.
const CARD_W = READING_CARD_HEIGHT * READING_CARD_ASPECT;
const CARD_H = READING_CARD_HEIGHT;

function CardPresenter({ controller }: { controller: StageController }): JSX.Element {
  const groupRef = useRef<THREE.Group>(null);
  const glowRef = useRef<THREE.Mesh>(null);

  const resources = useMemo(() => {
    const glowTex = createGlowTexture();
    const backdropTex = getReadingBackdropTexture();
    return {
      cardGeo: new THREE.PlaneGeometry(CARD_W, CARD_H),
      backdropGeo: new THREE.PlaneGeometry(CARD_W * 1.24, CARD_H * 1.16),
      glowGeo: new THREE.PlaneGeometry(CARD_W * 2.3, CARD_H * 2.0),
      glowTex,
      frontMat: new THREE.MeshBasicMaterial({
        color: '#ffffff',
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        fog: false,
      }),
      backMat: new THREE.MeshBasicMaterial({
        color: '#ffffff',
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        fog: false,
      }),
      glowMat: new THREE.MeshBasicMaterial({
        map: glowTex,
        color: '#ffb056',
        transparent: true,
        opacity: 0.42,
        blending: THREE.AdditiveBlending,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
      backdropMat: new THREE.MeshBasicMaterial({
        map: backdropTex ?? undefined,
        color: '#000000',
        transparent: true,
        opacity: 0.78,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    };
  }, []);

  useEffect(
    () => () => {
      resources.cardGeo.dispose();
      resources.backdropGeo.dispose();
      resources.glowGeo.dispose();
      resources.glowTex?.dispose();
      resources.frontMat.dispose();
      resources.backMat.dispose();
      resources.glowMat.dispose();
      resources.backdropMat.dispose();
    },
    [resources],
  );

  useLayoutEffect(() => {
    const g = groupRef.current;
    const glow = glowRef.current;
    if (!g || !glow) return;
    const handle: CardHandle = {
      group: g,
      frontMat: resources.frontMat,
      backMat: resources.backMat,
      glowMat: resources.glowMat,
      glow,
    };
    controller.attachCard(handle);
    return () => controller.detachCard(handle);
  }, [controller, resources]);

  useFrame(() => {
    const g = groupRef.current;
    const glow = glowRef.current;
    if (!g || !glow) return;
    // While shown, the controller keeps the card glued to the camera reading slot (recomputed every
    // frame, so resizes and free-camera moves reposition it immediately). During the fly-in/out
    // animations the controller's timeline owns the transform.
    if (controller.cardPhase !== 'shown') return;
    if (!controller.applyReadingSlot(g)) return;
    const t = Math.max(0, (performance.now() - controller.cardShownAt) / 1000);
    const pulse = 1 + Math.sin(t * 2.1) * 0.04;
    glow.scale.set(pulse, pulse, 1);
    resources.glowMat.opacity = 0.34 + Math.sin(t * 2.4) * 0.08;
  });

  return (
    <group ref={groupRef} visible={false}>
      <mesh geometry={resources.backdropGeo} material={resources.backdropMat} position={[0, 0, -0.02]} renderOrder={39} />
      <mesh ref={glowRef} geometry={resources.glowGeo} material={resources.glowMat} position={[0, 0, -0.012]} renderOrder={40} />
      <mesh geometry={resources.cardGeo} material={resources.backMat} position={[0, 0, -0.006]} rotation={[0, Math.PI, 0]} renderOrder={41} />
      <mesh geometry={resources.cardGeo} material={resources.frontMat} position={[0, 0, 0.006]} renderOrder={42} />
    </group>
  );
}

/* ----------------------------------------- Deed card ----------------------------------------- */

const DEED_W = READING_CARD_HEIGHT * READING_CARD_ASPECT;
const DEED_H = READING_CARD_HEIGHT;

const STAMP_W = 768;
const STAMP_H = 320;

/** Timbro sul contratto spostato di lato: "Acquistato! da te", o il nome di chi l'ha preso nel suo colore. */
function drawBoughtStamp(ctx: CanvasRenderingContext2D, buyer: DeedBuyer): void {
  const fill = buyer.mine ? '#0f7a52' : buyer.color;
  ctx.clearRect(0, 0, STAMP_W, STAMP_H);
  ctx.fillStyle = '#ffffff';
  ctx.beginPath();
  ctx.roundRect(4, 4, STAMP_W - 8, STAMP_H - 8, 48);
  ctx.fill();
  ctx.fillStyle = fill;
  ctx.beginPath();
  ctx.roundRect(16, 16, STAMP_W - 32, STAMP_H - 32, 38);
  ctx.fill();
  ctx.fillStyle = contrastText(fill);
  ctx.textAlign = 'center';
  ctx.textBaseline = 'middle';
  ctx.font = '700 88px Inter, system-ui, sans-serif';
  ctx.fillText('Acquistato!', STAMP_W / 2, 92, 690);
  ctx.font = '800 136px Inter, system-ui, sans-serif';
  // Un nome lungo si accorcia: rimpicciolito non si leggerebbe sul telefono.
  let who = buyer.mine ? 'da te' : `da ${buyer.name || 'altri'}`;
  if (ctx.measureText(who).width > 860) {
    while (ctx.measureText(`${who}…`).width > 860) who = who.slice(0, -1);
    who = `${who.trimEnd()}…`;
  }
  ctx.fillText(who, STAMP_W / 2, 218, 690);
}

function DeedCard({ controller }: { controller: StageController }): JSX.Element {
  const groupRef = useRef<THREE.Group>(null);
  const stampRef = useRef<THREE.Mesh>(null);
  const stampedFor = useRef<DeedBuyer | null>(null);
  const resources = useMemo(() => {
    const backdropTex = getReadingBackdropTexture();
    const { canvas: stampCanvas, ctx: stampCtx } = createCanvas2D(STAMP_W, STAMP_H);
    const stampTex = stampCtx ? textureFromCanvas(stampCanvas, 4) : null;
    return {
      stampGeo: new THREE.PlaneGeometry(DEED_W * 1.2, (DEED_W * 1.2 * STAMP_H) / STAMP_W),
      stampCtx,
      stampTex,
      stampMat: new THREE.MeshBasicMaterial({
        map: stampTex ?? undefined,
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        opacity: 0,
        fog: false,
      }),
      geo: new THREE.PlaneGeometry(DEED_W, DEED_H),
      backdropGeo: new THREE.PlaneGeometry(DEED_W * 1.24, DEED_H * 1.16),
      frontMat: new THREE.MeshBasicMaterial({
        color: '#ffffff',
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        fog: false,
      }),
      backMat: new THREE.MeshBasicMaterial({
        color: '#e8dcc0',
        toneMapped: false,
        depthTest: false,
        depthWrite: false,
        transparent: true,
        fog: false,
      }),
      backdropMat: new THREE.MeshBasicMaterial({
        map: backdropTex ?? undefined,
        color: '#000000',
        transparent: true,
        opacity: 0.8,
        depthTest: false,
        depthWrite: false,
        toneMapped: false,
        fog: false,
      }),
    };
  }, []);

  useEffect(
    () => () => {
      resources.stampGeo.dispose();
      resources.stampTex?.dispose();
      resources.stampMat.dispose();
      resources.geo.dispose();
      resources.backdropGeo.dispose();
      resources.frontMat.dispose();
      resources.backMat.dispose();
      resources.backdropMat.dispose();
    },
    [resources],
  );

  useLayoutEffect(() => {
    const g = groupRef.current;
    if (!g) return;
    const handle: DeedHandle = { group: g, mat: resources.frontMat, backMat: resources.backMat };
    controller.attachDeed(handle);
    return () => controller.detachDeed(handle);
  }, [controller, resources]);

  useFrame(() => {
    const g = groupRef.current;
    if (!g || !controller.isDeedShown()) return;
    const st = controller.deedState;
    // Slot pose is recomputed every frame: resizes and free-camera moves keep the deed in front of
    // the camera; the controller animates pop/rise/alpha for open/close/showDeed transitions.
    if (!controller.applyReadingSlot(g, st)) return;
    resources.frontMat.opacity = st.alpha;
    resources.backMat.opacity = st.alpha;
    // l'alone scuro serve solo a leggere il contratto al centro
    resources.backdropMat.opacity = 0.8 * st.alpha * Math.max(0, 1 - st.side);
    const stamp = stampRef.current;
    if (stamp) {
      const buyer = controller.deedBuyer;
      if (buyer && buyer !== stampedFor.current && resources.stampCtx && resources.stampTex) {
        stampedFor.current = buyer;
        drawBoughtStamp(resources.stampCtx, buyer);
        resources.stampTex.needsUpdate = true;
      }
      stamp.visible = st.stamp > 0;
      stamp.scale.setScalar(1.6 - 0.6 * st.stamp);
      resources.stampMat.opacity = Math.min(1, st.stamp) * st.alpha;
    }
  });

  return (
    <group ref={groupRef} visible={false}>
      <mesh geometry={resources.backdropGeo} material={resources.backdropMat} position={[0, 0, -0.02]} renderOrder={44} />
      <mesh geometry={resources.geo} material={resources.backMat} position={[0, 0, -0.006]} rotation={[0, Math.PI, 0]} renderOrder={45} />
      <mesh geometry={resources.geo} material={resources.frontMat} position={[0, 0, 0.006]} renderOrder={46} />
      <mesh ref={stampRef} visible={false} geometry={resources.stampGeo} material={resources.stampMat} position={[0, -DEED_H * 0.12, 0.012]} rotation={[0, 0, 0.14]} renderOrder={47} />
    </group>
  );
}

/* ------------------------------------------ Bundle ------------------------------------------ */

export function Cards({
  controller,
  theme,
  art,
  quality,
}: {
  controller: StageController;
  theme: Theme;
  art: ThemeArtBundle | null;
  quality: QualityLevel;
}): JSX.Element {
  const anisotropy = QUALITY_SETTINGS[quality].anisotropy;
  return (
    <group>
      <Deck deck="chance" controller={controller} theme={theme} art={art} anisotropy={anisotropy} />
      <Deck deck="community" controller={controller} theme={theme} art={art} anisotropy={anisotropy} />
      <CardPresenter controller={controller} />
      <DeedCard controller={controller} />
    </group>
  );
}
