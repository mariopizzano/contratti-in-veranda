import type { JSX } from 'react';
import type { DeskAssets } from './assets';
import { stackHeight, type BanknoteStack } from './banknotes';

/**
 * Pila di banconote 3D: scatola colorata (fianchi) + faccia superiore con la texture della banconota.
 * Geometrie e materiali sono condivisi da `DeskAssets`.
 */
export function NoteStack({
  assets,
  stack,
  position,
  width,
  depth,
  maxHeight = 0.23,
}: {
  assets: DeskAssets;
  stack: BanknoteStack;
  position: [number, number, number];
  width: number;
  depth: number;
  maxHeight?: number;
}): JSX.Element {
  const h = Math.max(0.028, stackHeight(stack.count, maxHeight));
  const mats = assets.banknoteMaterials(stack);
  const bandH = Math.min(0.05, Math.max(0.022, h * 0.5));
  const bandY = Math.max(bandH / 2, h - bandH * 0.85);
  return (
    <group position={position}>
      <mesh geometry={assets.geoBox} material={mats.side} scale={[width, h, depth]} position={[0, h / 2, 0]} />
      {/* fascia nel colore accento del taglio */}
      <mesh
        geometry={assets.geoBox}
        material={mats.band}
        scale={[width + 0.018, bandH, depth + 0.018]}
        position={[0, bandY, 0]}
      />
      <mesh
        geometry={assets.geoPlane}
        material={mats.top}
        scale={[width, depth, 1]}
        rotation={[-Math.PI / 2, 0, 0]}
        position={[0, h + 0.0015, 0]}
        renderOrder={3}
      />
    </group>
  );
}
