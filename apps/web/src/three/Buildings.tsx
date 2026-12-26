import { useLayoutEffect, useRef, useSyncExternalStore } from 'react';
import type { JSX } from 'react';
import * as THREE from 'three';
import type { Theme } from '@monopoly/protocol';
import type { StageController } from './controller';
import { buildingSlot, isStreetSide, type BuildingKind } from './geometry';
import { buildingGeometry } from './models/buildings';
import type { BuildingHandle } from './types';

/* ------------------------------------------ Models ------------------------------------------ */

const bodyMat = new THREE.MeshStandardMaterial({ vertexColors: true, roughness: 0.52, metalness: 0.02, envMapIntensity: 0.8 });
const glassMat = new THREE.MeshStandardMaterial({
  color: '#4b5560',
  roughness: 0.2,
  metalness: 0.1,
  emissive: '#ffc66e',
  emissiveIntensity: 0.75,
});

function BuildingModel({ kind }: { kind: BuildingKind }): JSX.Element {
  const geo = buildingGeometry(kind);
  return (
    <>
      <mesh geometry={geo.body} material={bodyMat} castShadow receiveShadow />
      <mesh geometry={geo.glass} material={glassMat} />
    </>
  );
}

/* ------------------------------------------ Slots ------------------------------------------ */

function BuildingSlot({
  controller,
  space,
  kind,
  index,
}: {
  controller: StageController;
  space: number;
  kind: BuildingKind;
  index: number;
}): JSX.Element {
  const ref = useRef<THREE.Group>(null);
  useLayoutEffect(() => {
    const g = ref.current;
    if (!g) return;
    const slot = buildingSlot(space, kind, index);
    if (!slot) return;
    const handle: BuildingHandle = { group: g, x: slot.x, y: slot.y, z: slot.z, rotY: slot.rotY };
    controller.attachBuildingSlot(space, kind, index, handle);
    return () => controller.detachBuildingSlot(space, kind, index, handle);
  }, [controller, space, kind, index]);

  return (
    <group ref={ref} visible={false} position={[0, -60, 0]}>
      <BuildingModel kind={kind} />
    </group>
  );
}

/**
 * All houses (4 lanes) and hotels (1 lane) for every street tile.
 * Slots stay mounted but hidden; the controller animates visibility/transforms imperatively.
 */
export function Buildings({ controller, theme }: { controller: StageController; theme: Theme }): JSX.Element {
  useSyncExternalStore(controller.subscribe, controller.getVersion, controller.getVersion);
  const slots: JSX.Element[] = [];
  const spaces = theme.spaces ?? [];
  for (const space of spaces) {
    if (space.type !== 'street' || !space.deed || !isStreetSide(space.index)) continue;
    for (let i = 0; i < 4; i++) {
      slots.push(<BuildingSlot key={`h-${space.index}-${i}`} controller={controller} space={space.index} kind="house" index={i} />);
    }
    slots.push(<BuildingSlot key={`x-${space.index}`} controller={controller} space={space.index} kind="hotel" index={0} />);
  }
  return <group>{slots}</group>;
}
