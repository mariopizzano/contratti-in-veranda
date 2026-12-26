import { useEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';
import * as THREE from 'three';
import type { GameView, Theme } from '@monopoly/protocol';
import { useFrame } from '@react-three/fiber';
import type { ThemeArtBundle } from '../theme-art';
import type { StageController } from './controller';
import type { SceneTones } from './tones';
import { Home } from './home/Home';
import { createTableTopTexture } from './home/textures';
import {
  BOARD_TOP_Y,
  BORDER_W,
  CELL,
  FELT_TOP_Y,
  FLOOR_Y,
  HALF_BOARD,
  JAIL_SPACE,
  SLAB_H,
  SLAB_HALF,
  SLAB_TOP_Y,
  TABLE_BOTTOM_Y,
  TABLE_CORNER,
  TABLE_HALF_DEPTH,
  TABLE_RADIUS,
  sideInward,
  spaceCenter,
  spaceSide,
} from './geometry';
import { GROOVE, boardTiles, roundedSlab } from './models/board';
import type { QualityLevel } from './quality';
import { QUALITY_SETTINGS } from './quality';
import {
  boardCanvasFor,
  createBoardShadowTexture,
  createGlowTexture,
  createWoodTexture,
  getMortgageTexture,
  getPlayerBadgeTexture,
  textureFromCanvas,
} from './materials';
import type { JailHandle } from './types';

/* ------------------------------------------ Table ------------------------------------------ */

/** Tavolo da veranda in legno caldo, con gli angoli tondi: il piano arriva a FELT_TOP_Y, dove poggiano tabellone e plance. */
export function Table({ tones, quality }: { tones: SceneTones; quality: QualityLevel }): JSX.Element {
  const top = useMemo(() => createTableTopTexture(quality === 'high' ? 2048 : 1024), [quality]);
  const legTex = useMemo(() => createWoodTexture(), []);
  useEffect(() => () => top?.dispose(), [top]);
  useEffect(() => () => legTex?.dispose(), [legTex]);

  const legs = { color: tones.woodPlain, roughness: 0.5, metalness: 0, map: legTex ?? undefined } as const;
  const slabGeo = useMemo(() => tableTopGeometry(), []);
  useEffect(() => () => slabGeo.dispose(), [slabGeo]);
  return (
    <group>
      <mesh position={[0, FLOOR_Y + 0.26, 0]} castShadow receiveShadow>
        <cylinderGeometry args={[3.7, 4.1, 0.52, 48]} />
        <meshStandardMaterial {...legs} />
      </mesh>
      <mesh position={[0, (FLOOR_Y + 0.52 + TABLE_BOTTOM_Y) / 2, 0]} castShadow>
        <cylinderGeometry args={[1.45, 2.3, TABLE_BOTTOM_Y - FLOOR_Y - 0.52, 40]} />
        <meshStandardMaterial {...legs} />
      </mesh>
      <mesh position={[0, TABLE_BOTTOM_Y - 0.18, 0]}>
        <cylinderGeometry args={[8.6, 7.0, 0.36, 64]} />
        <meshStandardMaterial {...legs} />
      </mesh>

      <mesh geometry={slabGeo} receiveShadow castShadow>
        <meshStandardMaterial attach="material-0" color={tones.wood} roughness={0.52} metalness={0} map={top ?? undefined} envMapIntensity={0.45} />
        <meshStandardMaterial attach="material-1" color={tones.woodPlain} roughness={0.45} envMapIntensity={0.5} />
      </mesh>
    </group>
  );
}

/** Raggio dello smusso del bordo del tavolo. */
const EDGE = 0.22;

/** Piano rettangolare dagli angoli tondi; la venatura segue le coordinate del tavolo. */
function tableTopGeometry(): THREE.BufferGeometry {
  const w = TABLE_RADIUS - EDGE;
  const h = TABLE_HALF_DEPTH - EDGE;
  const r = TABLE_CORNER - EDGE;
  const shape = new THREE.Shape();
  shape.moveTo(-w + r, -h);
  shape.lineTo(w - r, -h);
  shape.absarc(w - r, -h + r, r, -Math.PI / 2, 0, false);
  shape.lineTo(w, h - r);
  shape.absarc(w - r, h - r, r, 0, Math.PI / 2, false);
  shape.lineTo(-w + r, h);
  shape.absarc(-w + r, h - r, r, Math.PI / 2, Math.PI, false);
  shape.lineTo(-w, -h + r);
  shape.absarc(-w + r, -h + r, r, Math.PI, Math.PI * 1.5, false);
  const depth = FELT_TOP_Y - TABLE_BOTTOM_Y - EDGE * 2;
  const geo = new THREE.ExtrudeGeometry(shape, { depth, bevelEnabled: true, bevelThickness: EDGE, bevelSize: EDGE, bevelSegments: 5, curveSegments: 28 });
  const uv = geo.getAttribute('uv');
  const p = geo.getAttribute('position');
  for (let i = 0; i < uv.count; i++) uv.setXY(i, p.getX(i) / (TABLE_RADIUS * 2) + 0.5, p.getY(i) / (TABLE_RADIUS * 2) + 0.5);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, FELT_TOP_Y - EDGE - depth, 0);
  return geo;
}

/* --------------------------------------- Board surface --------------------------------------- */

/** La cornice supera appena il piano di gioco: più alta coprirebbe i prezzi della fila in basso. */
const FRAME_Y = FELT_TOP_Y + 0.06;
const FRAME_H = SLAB_TOP_Y + 0.055 - FRAME_Y;

function BoardSurface({ art, theme, quality, tones }: { art: ThemeArtBundle | null; theme: Theme; quality: QualityLevel; tones: SceneTones }): JSX.Element {
  const q = QUALITY_SETTINGS[quality];
  const boardTex = useMemo(() => {
    const canvas = boardCanvasFor(art, theme, q.boardTexture === 'hd');
    return textureFromCanvas(canvas, q.anisotropy);
  }, [art, theme, q.boardTexture, q.anisotropy]);

  useEffect(() => () => boardTex?.dispose(), [boardTex]);

  const geo = useMemo(
    () => ({
      tiles: boardTiles(),
      base: roundedSlab(SLAB_HALF + 0.05, 0.42, 0.07, 0.022),
      core: roundedSlab(SLAB_HALF - 0.03, 0.36, SLAB_H - GROOVE, 0.012),
      frame: roundedSlab(SLAB_HALF, 0.4, FRAME_H, 0.026, { half: HALF_BOARD, radius: 0.012 }),
      inlay: roundedSlab(HALF_BOARD + BORDER_W * 0.62, 0.24, 0.012, 0.004, { half: HALF_BOARD + BORDER_W * 0.46, radius: 0.18 }),
    }),
    [],
  );
  const shadowTex = useMemo(() => createBoardShadowTexture(), []);
  useEffect(
    () => () => {
      for (const g of Object.values(geo)) g.dispose();
      shadowTex?.dispose();
    },
    [geo, shadowTex],
  );

  return (
    <group>
      {/* Ombra d'appoggio sul panno */}
      <mesh position={[0, FELT_TOP_Y + 0.006, 0.12]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={1}>
        <planeGeometry args={[SLAB_HALF * 2 * 1.36, SLAB_HALF * 2 * 1.36]} />
        <meshBasicMaterial map={shadowTex ?? undefined} transparent opacity={shadowTex ? 0.42 : 0} depthWrite={false} toneMapped={false} />
      </mesh>
      {/* Corpo a strati: zoccolo chiaro, anima scura che si vede nelle fughe */}
      <mesh geometry={geo.base} position={[0, FELT_TOP_Y, 0]} castShadow receiveShadow>
        <meshStandardMaterial color={tones.edge} roughness={0.5} metalness={0} />
      </mesh>
      <mesh geometry={geo.core} position={[0, FELT_TOP_Y, 0]}>
        <meshStandardMaterial color="#1c262f" roughness={0.7} metalness={0} envMapIntensity={0.5} />
      </mesh>

      {/* Superficie di gioco: tessere smussate con il disegno del tema (nord = alto della texture) */}
      <mesh geometry={geo.tiles} position={[0, SLAB_TOP_Y + 0.006, 0]} receiveShadow>
        <meshPhysicalMaterial
          map={boardTex ?? undefined}
          color={boardTex ? '#ffffff' : '#dfe8d9'}
          roughness={0.56}
          metalness={0}
          clearcoat={quality === 'low' ? 0 : 0.25}
          clearcoatRoughness={0.4}
          envMapIntensity={0.45}
        />
      </mesh>

      {/* Cornice laccata ad angoli tondi con filetto in ottone */}
      <mesh geometry={geo.frame} position={[0, FRAME_Y, 0]} castShadow receiveShadow>
        <meshPhysicalMaterial color={tones.frame} roughness={0.42} metalness={0.05} clearcoat={0.6} clearcoatRoughness={0.22} envMapIntensity={0.9} />
      </mesh>
      <mesh geometry={geo.inlay} position={[0, FRAME_Y + FRAME_H - 0.005, 0]}>
        <meshStandardMaterial color={tones.inlay} metalness={0.5} roughness={0.32} envMapIntensity={1.4} />
      </mesh>
    </group>
  );
}

/* ------------------------------------ Passive overlays from game ------------------------------------ */

function makeFrameGeo(innerInset: number): THREE.ExtrudeGeometry {
  const outer = CELL / 2 - 0.04;
  const inner = CELL / 2 - innerInset;
  const shape = new THREE.Shape();
  shape.moveTo(-outer, -outer);
  shape.lineTo(outer, -outer);
  shape.lineTo(outer, outer);
  shape.lineTo(-outer, outer);
  shape.closePath();
  const hole = new THREE.Path();
  hole.moveTo(-inner, -inner);
  hole.lineTo(-inner, inner);
  hole.lineTo(inner, inner);
  hole.lineTo(inner, -inner);
  hole.closePath();
  shape.holes.push(hole);
  const geo = new THREE.ExtrudeGeometry(shape, { depth: 0.012, bevelEnabled: false, curveSegments: 1 });
  geo.rotateX(-Math.PI / 2);
  return geo;
}

/** Badge offset on the tile (flat on the board, always below the tokens): outer corner on the tangent side, away from buildings on the inner band. */
function badgeCorner(spaceIndex: number): { x: number; z: number } {
  const side = spaceSide(spaceIndex);
  if (side === 'corner') return { x: 0, z: 0 };
  const inw = sideInward(side);
  const tx = -inw.z;
  const tz = inw.x;
  return { x: tx * 0.39 - inw.x * 0.39, z: tz * 0.39 - inw.z * 0.39 };
}

/**
 * Passive overlays rendered straight from `game`/`myId`:
 *  - my properties: luminous thick frame in my player colour + translucent colour veil + numbered
 *    badge (1..8, colour-blind aid);
 *  - other players' properties: thin frame only;
 *  - mortgaged properties: attenuated grey frame + dark veil + IPOTECATA plaque.
 */
function BoardOverlays({ theme, game, myId }: { theme: Theme; game: GameView | null; myId: string }): JSX.Element | null {
  const { thickFrame, thinFrame } = useMemo(() => ({ thickFrame: makeFrameGeo(0.115), thinFrame: makeFrameGeo(0.068) }), []);
  useEffect(
    () => () => {
      thickFrame.dispose();
      thinFrame.dispose();
    },
    [thickFrame, thinFrame],
  );
  const mortgageTex = getMortgageTexture();

  const players = game?.players ?? [];
  const me = myId ? players.find((p) => p.id === myId) : undefined;
  const myColor = me?.color ?? '#f2c14e';
  const myIndex = me ? players.findIndex((p) => p.id === myId) + 1 : 0;
  const badgeTex = myIndex > 0 ? getPlayerBadgeTexture(myIndex, myColor) : null;

  // Shared luminous materials for my properties (subtle pulse, colour-blind safe).
  const myFrameMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: myColor,
        toneMapped: false,
        transparent: true,
        opacity: 0.92,
        depthWrite: false,
      }),
    [myColor],
  );
  const myVeilMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        color: myColor,
        toneMapped: false,
        transparent: true,
        opacity: 0.1,
        depthWrite: false,
      }),
    [myColor],
  );
  const badgeMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: badgeTex ?? undefined,
        transparent: true,
        depthWrite: false,
        toneMapped: false,
        color: badgeTex ? '#ffffff' : myColor,
      }),
    [badgeTex, myColor],
  );
  useEffect(
    () => () => {
      myFrameMat.dispose();
      myVeilMat.dispose();
      badgeMat.dispose();
    },
    [myFrameMat, myVeilMat, badgeMat],
  );
  useFrame(({ clock }) => {
    myFrameMat.opacity = 0.84 + 0.14 * Math.sin(clock.elapsedTime * 2.4);
  });

  if (!game) return null;
  const colors = new Map<string, string>();
  for (const p of players) colors.set(p.id, p.color);

  const items: JSX.Element[] = [];
  const props = game.properties ?? {};
  for (const key of Object.keys(props)) {
    const idx = Number(key);
    const prop = props[idx];
    if (!prop || !Number.isFinite(idx)) continue;
    const space = theme.spaces?.[idx];
    if (!space?.deed) continue;
    if (!prop.owner && !prop.mortgaged) continue;
    const c = spaceCenter(idx);
    const ownerColor = prop.owner ? colors.get(prop.owner) ?? '#d4af37' : null;
    const isMine = !!prop.owner && prop.owner === myId && myIndex > 0;
    const corner = isMine ? badgeCorner(idx) : null;

    items.push(
      <group key={idx} position={[c.x, 0, c.z]}>
        {ownerColor && !prop.mortgaged && isMine ? (
          <>
            {/* Translucent player-colour veil over the tile */}
            <mesh
              position={[0, BOARD_TOP_Y + 0.003, 0]}
              rotation={[-Math.PI / 2, 0, 0]}
              renderOrder={2}
              material={myVeilMat}
            >
              <planeGeometry args={[CELL * 0.94, CELL * 0.94]} />
            </mesh>
            {/* Thick luminous frame */}
            <mesh geometry={thickFrame} material={myFrameMat} position={[0, BOARD_TOP_Y + 0.002, 0]} renderOrder={3} />
          </>
        ) : null}
        {ownerColor && !prop.mortgaged && !isMine ? (
          <mesh geometry={thinFrame} position={[0, BOARD_TOP_Y + 0.002, 0]} renderOrder={2}>
            <meshStandardMaterial color={ownerColor} emissive={ownerColor} emissiveIntensity={0.35} roughness={0.4} metalness={0.3} />
          </mesh>
        ) : null}
        {ownerColor && prop.mortgaged ? (
          <mesh geometry={thinFrame} position={[0, BOARD_TOP_Y + 0.002, 0]} renderOrder={2}>
            <meshStandardMaterial color="#6a6a6a" emissive="#222222" emissiveIntensity={0.2} roughness={0.6} metalness={0.2} transparent opacity={0.55} />
          </mesh>
        ) : null}
        {prop.mortgaged ? (
          <>
            <mesh position={[0, BOARD_TOP_Y + 0.004, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={4}>
              <planeGeometry args={[CELL * 0.95, CELL * 0.95]} />
              <meshBasicMaterial color="#050505" transparent opacity={0.46} depthWrite={false} toneMapped={false} />
            </mesh>
            <mesh position={[0, BOARD_TOP_Y + 0.018, 0]} rotation={[-Math.PI / 2, 0, 0]} renderOrder={6}>
              <planeGeometry args={[CELL * 0.88, CELL * 0.25]} />
              <meshBasicMaterial map={mortgageTex ?? undefined} transparent depthWrite={false} toneMapped={false} />
            </mesh>
          </>
        ) : null}
        {isMine && badgeTex && corner ? (
          <mesh
            position={[corner.x, BOARD_TOP_Y + 0.02, corner.z]}
            rotation={[-Math.PI / 2, 0, 0]}
            renderOrder={prop.mortgaged ? 3 : 7}
            material={badgeMat}
          >
            <planeGeometry args={[0.32, 0.32]} />
          </mesh>
        ) : null}
      </group>,
    );
  }
  return <group>{items}</group>;
}

/* ------------------------------------------ Jail cell ------------------------------------------ */

export function JailCell({ controller }: { controller: StageController }): JSX.Element {
  const groupRef = useRef<THREE.Group>(null!);
  const glowTex = useMemo(() => createGlowTexture(), []);
  const glowMat = useMemo(
    () =>
      new THREE.MeshBasicMaterial({
        map: glowTex,
        color: '#ff9a52',
        transparent: true,
        opacity: 0.62,
        blending: THREE.AdditiveBlending,
        depthWrite: false,
        toneMapped: false,
      }),
    [glowTex],
  );
  useEffect(
    () => () => {
      glowTex?.dispose();
      glowMat.dispose();
    },
    [glowTex, glowMat],
  );

  useEffect(() => {
    const g = groupRef.current;
    if (!g) return;
    const handle: JailHandle = {
      setActive: (active: boolean) => {
        g.visible = active;
      },
    };
    controller.attachJail(handle);
    return () => controller.detachJail(handle);
  }, [controller]);

  const c = spaceCenter(JAIL_SPACE);
  // Bars along the two inner sides of the jail cell (towards the board centre) forming a corner cage.
  const xBars = [-0.08, -0.32, -0.56];
  const zBars = [0.08, 0.32, 0.56];
  const H = 0.54;

  return (
    <group ref={groupRef} position={[c.x, BOARD_TOP_Y, c.z]} visible={false}>
      {/* Warm halo on the floor of the jail cell */}
      <mesh position={[0, 0.006, 0]} rotation={[-Math.PI / 2, 0, 0]} material={glowMat}>
        <planeGeometry args={[CELL * 1.12, CELL * 1.12]} />
      </mesh>
      <group>
        {/* Vertical bars on the +X side */}
        {xBars.map((z, i) => (
          <mesh key={`x${i}`} position={[0.6, H / 2, z]} castShadow>
            <cylinderGeometry args={[0.021, 0.021, H, 10]} />
            <meshStandardMaterial color="#2b2c33" metalness={0.88} roughness={0.38} envMapIntensity={1} />
          </mesh>
        ))}
        {/* Vertical bars on the -Z side */}
        {zBars.map((x, i) => (
          <mesh key={`z${i}`} position={[x, H / 2, -0.6]} castShadow>
            <cylinderGeometry args={[0.021, 0.021, H, 10]} />
            <meshStandardMaterial color="#2b2c33" metalness={0.88} roughness={0.38} envMapIntensity={1} />
          </mesh>
        ))}
        {/* Corner post */}
        <mesh position={[0.6, H / 2 + 0.01, -0.6]} castShadow>
          <cylinderGeometry args={[0.03, 0.03, H + 0.02, 12]} />
          <meshStandardMaterial color="#3a3b44" metalness={0.9} roughness={0.32} envMapIntensity={1.1} />
        </mesh>
        {/* Top & bottom rails */}
        <mesh position={[0.3, H - 0.02, -0.6]}>
          <boxGeometry args={[0.66, 0.035, 0.04]} />
          <meshStandardMaterial color="#3a3b44" metalness={0.9} roughness={0.34} />
        </mesh>
        <mesh position={[0.6, H - 0.02, -0.3]}>
          <boxGeometry args={[0.04, 0.035, 0.66]} />
          <meshStandardMaterial color="#3a3b44" metalness={0.9} roughness={0.34} />
        </mesh>
        <mesh position={[0.3, 0.03, -0.6]}>
          <boxGeometry args={[0.66, 0.04, 0.045]} />
          <meshStandardMaterial color="#3a3b44" metalness={0.9} roughness={0.34} />
        </mesh>
        <mesh position={[0.6, 0.03, -0.3]}>
          <boxGeometry args={[0.045, 0.04, 0.66]} />
          <meshStandardMaterial color="#3a3b44" metalness={0.9} roughness={0.34} />
        </mesh>
        {/* Small brass plate on top of the corner post */}
        <mesh position={[0.6, H + 0.02, -0.6]}>
          <sphereGeometry args={[0.045, 14, 10]} />
          <meshStandardMaterial color="#c9a45c" metalness={0.95} roughness={0.24} envMapIntensity={1.3} />
        </mesh>
      </group>
    </group>
  );
}

/* ------------------------------------------ Board bundle ------------------------------------------ */

export function Board({
  controller,
  theme,
  art,
  game,
  quality,
  myId,
  tones,
}: {
  controller: StageController;
  theme: Theme;
  art: ThemeArtBundle | null;
  game: GameView | null;
  quality: QualityLevel;
  myId: string;
  tones: SceneTones;
}): JSX.Element {
  return (
    <group>
      <Home quality={quality} tones={tones} />
      <Table tones={tones} quality={quality} />
      <BoardSurface art={art} theme={theme} quality={quality} tones={tones} />
      <BoardOverlays theme={theme} game={game} myId={myId} />
    </group>
  );
}
