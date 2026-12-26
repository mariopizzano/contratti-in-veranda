import { useEffect, useMemo, useRef } from 'react';
import type { JSX } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { FLOOR_Y } from '../geometry';
import { createGlowTexture } from '../materials';
import type { QualityLevel } from '../quality';
import type { SceneTones } from '../tones';
import { HOUSES, LAWN_Y, PORCH, POST_TOP_Y, TREES, blocksView, type Tall } from './layout';
import {
  furnitureGeometry,
  gardenGeometry,
  houseGeometry,
  lightStrings,
  meadowGeometry,
  pergolaGeometry,
  railingGeometry,
  skyGeometry,
  treeGeometry,
  type StringSide,
} from './models';
import { createDeckTexture, createLawnTexture } from './textures';

const DETAIL: Record<QualityLevel, { tree: number; bush: number; plant: number; meadow: number }> = {
  low: { tree: 90, bush: 70, plant: 45, meadow: 0.3 },
  medium: { tree: 220, bush: 170, plant: 80, meadow: 0.7 },
  high: { tree: 380, bush: 280, plant: 120, meadow: 1 },
};

const PERGOLA_SOUTH: Tall = { id: 'pergola-s', x: 0, z: PORCH.south, r: 22, top: POST_TOP_Y + 1 };
/** Fili di lucine; quelli alti si nascondono come il pergolato quando la camera ci passa dietro. */
const STRINGS: ReadonlyArray<{ side: StringSide; tall: Tall | null }> = [
  { side: 'rail', tall: null },
  { side: 'north', tall: { id: 'string-n', x: 0, z: PORCH.north, r: 22, top: POST_TOP_Y } },
  { side: 'west', tall: { id: 'string-w', x: PORCH.west, z: 0, r: 18, top: POST_TOP_Y } },
  { side: 'east', tall: { id: 'string-e', x: PORCH.east, z: 0, r: 18, top: POST_TOP_Y } },
];
const PERGOLA_NORTH: Tall = { id: 'pergola-n', x: 0, z: PORCH.north, r: 22, top: POST_TOP_Y + 1 };

/** La veranda di casa e il giardino attorno al tavolo: tutto procedurale, nessun file esterno. */
export function Home({ quality, tones }: { quality: QualityLevel; tones: SceneTones }): JSX.Element {
  const detail = DETAIL[quality];

  const kit = useMemo(() => {
    return {
      railing: railingGeometry(),
      furniture: furnitureGeometry(detail.plant),
      north: pergolaGeometry('north', detail.plant),
      south: pergolaGeometry('south', detail.plant),
      garden: gardenGeometry(detail.bush),
      meadow: meadowGeometry(detail.meadow),
      trees: TREES.map((t) => treeGeometry(t, detail.tree)),
      houses: HOUSES.map((h) => houseGeometry(h)),
      bulb: new THREE.SphereGeometry(0.27, 10, 8),
      strings: STRINGS.map((s) => lightStrings(s.side)),
    };
  }, [detail]);
  useEffect(
    () => () => {
      for (const g of [kit.railing, kit.furniture, kit.north, kit.south, kit.garden, kit.meadow, kit.bulb, ...kit.trees, ...kit.strings.map((s) => s.cable)]) g.dispose();
      for (const h of kit.houses) {
        h.shell.dispose();
        h.windows.dispose();
      }
    },
    [kit],
  );

  const sky = useMemo(() => skyGeometry(tones.skyTop, tones.skyHorizon, tones.cloud), [tones]);
  useEffect(() => () => sky.dispose(), [sky]);

  const tex = useMemo(() => ({ deck: createDeckTexture(), lawn: createLawnTexture(), glow: createGlowTexture() }), []);
  useEffect(() => () => Object.values(tex).forEach((t) => t?.dispose()), [tex]);

  const paint = useMemo(
    () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color: tones.garden }),
    [tones],
  );
  const near = useMemo(
    () => new THREE.MeshBasicMaterial({ vertexColors: true, side: THREE.DoubleSide, color: tones.porch }),
    [tones],
  );
  useEffect(() => () => paint.dispose(), [paint]);
  useEffect(() => () => near.dispose(), [near]);

  // Ciò che si troverebbe fra la camera e il tabellone si toglie di mezzo.
  const tall = useRef(new Map<Tall, THREE.Object3D>());
  const hold = (o: Tall) => (obj: THREE.Object3D | null) => {
    if (obj) tall.current.set(o, obj);
    else tall.current.delete(o);
  };
  useFrame(({ camera }) => {
    for (const [o, obj] of tall.current) obj.visible = !blocksView(o, camera.position);
  });

  const shadows = quality !== 'low';
  const w = PORCH.east - PORCH.west;
  const d = PORCH.south - PORCH.north;
  return (
    <group>
      <mesh geometry={sky} renderOrder={-10} raycast={() => null}>
        <meshBasicMaterial vertexColors side={THREE.DoubleSide} fog={false} depthWrite={false} toneMapped={false} />
      </mesh>

      <mesh position={[0, LAWN_Y, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <circleGeometry args={[165, 48]} />
        <meshBasicMaterial map={tex.lawn} color={tones.garden} />
      </mesh>

      <mesh position={[0, FLOOR_Y, (PORCH.north + PORCH.south) / 2]} rotation={[-Math.PI / 2, 0, 0]} receiveShadow>
        <planeGeometry args={[w, d]} />
        <meshStandardMaterial map={tex.deck} color={tones.deck} roughness={0.85} metalness={0} envMapIntensity={0.4} />
      </mesh>
      {/* penombra sotto il tavolo, anche senza ombre in tempo reale */}
      <mesh position={[0, FLOOR_Y + 0.02, 0]} rotation={[-Math.PI / 2, 0, 0]}>
        <planeGeometry args={[42, 31]} />
        <meshBasicMaterial map={tex.glow} color="#1c0f0a" transparent opacity={0.75} depthWrite={false} />
      </mesh>

      <mesh geometry={kit.railing} material={near} />
      <mesh geometry={kit.furniture} material={near} castShadow={shadows} />
      <mesh ref={hold(PERGOLA_NORTH)} geometry={kit.north} material={near} />
      <mesh ref={hold(PERGOLA_SOUTH)} geometry={kit.south} material={near} />
      <mesh geometry={kit.garden} material={paint} />
      <mesh geometry={kit.meadow} material={paint} />
      {TREES.map((t, i) => (
        <mesh key={t.id} ref={hold(t)} geometry={kit.trees[i]} material={paint} />
      ))}
      {HOUSES.map((h, i) => (
        <group key={h.id} ref={hold(h)}>
          <mesh geometry={kit.houses[i]!.shell} material={paint} />
          <mesh geometry={kit.houses[i]!.windows}>
            <meshBasicMaterial color={tones.window} />
          </mesh>
        </group>
      ))}

      {STRINGS.map((s, i) => (
        <group key={s.side} ref={s.tall ? hold(s.tall) : undefined}>
          <mesh geometry={kit.strings[i]!.cable} material={near} />
          <Bulbs at={kit.strings[i]!.bulbs} shape={kit.bulb} glow={tex.glow} tones={tones} />
        </group>
      ))}
    </group>
  );
}

function Bulbs({ at, shape, glow, tones }: { at: THREE.Vector3[]; shape: THREE.BufferGeometry; glow: THREE.Texture | null; tones: SceneTones }): JSX.Element {
  const mesh = useRef<THREE.InstancedMesh>(null);
  useEffect(() => {
    const m = new THREE.Matrix4();
    if (!mesh.current) return;
    at.forEach((b, i) => mesh.current!.setMatrixAt(i, m.makeTranslation(b.x, b.y, b.z)));
    mesh.current.instanceMatrix.needsUpdate = true;
    mesh.current.computeBoundingSphere();
  }, [at]);
  const halo = useMemo(() => new THREE.BufferGeometry().setFromPoints(at), [at]);
  useEffect(() => () => halo.dispose(), [halo]);
  return (
    <>
      <instancedMesh ref={mesh} args={[shape, undefined, at.length]}>
        <meshBasicMaterial color={tones.bulb} toneMapped={false} />
      </instancedMesh>
      {tones.bulbGlow > 0 ? (
        <points geometry={halo} raycast={() => null}>
          <pointsMaterial map={glow} color="#ffb45e" size={3.4} sizeAttenuation transparent opacity={tones.bulbGlow} depthWrite={false} blending={THREE.AdditiveBlending} toneMapped={false} />
        </points>
      ) : null}
    </>
  );
}
