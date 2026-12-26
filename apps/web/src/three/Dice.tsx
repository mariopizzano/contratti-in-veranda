import { useEffect, useMemo } from 'react';
import type { JSX } from 'react';
import { useFrame } from '@react-three/fiber';
import * as THREE from 'three';
import { RoundedBoxGeometry } from 'three/examples/jsm/geometries/RoundedBoxGeometry.js';
import type { StageController } from './controller';
import { DIE_RADIUS, DIE_SEGMENTS, DIE_SIZE } from './dice-shape';
import { DICE_SPOTS } from './geometry';
import { createDieMaterials } from './materials';
import type { DiceHandle } from './types';

/** Two 3D rounded dice resting in the middle of the board. Motion is driven imperatively by the controller. */
export function Dice({ controller }: { controller: StageController }): JSX.Element {
  const kit = useMemo(() => {
    const geo = new RoundedBoxGeometry(DIE_SIZE, DIE_SIZE, DIE_SIZE, DIE_SEGMENTS, DIE_RADIUS);
    const mats = createDieMaterials();
    const make = () => {
      const root = new THREE.Group();
      const die = new THREE.Mesh(geo, mats);
      die.castShadow = true;
      die.receiveShadow = true;
      root.add(die);
      return { root, die };
    };
    return { geo, mats, a: make(), b: make() };
  }, []);

  useEffect(
    () => () => {
      kit.geo.dispose();
      for (const m of kit.mats) {
        m.map?.dispose();
        m.dispose();
      }
    },
    [kit],
  );

  useEffect(() => {
    const handles: [DiceHandle, DiceHandle] = [
      { root: kit.a.root, die: kit.a.die },
      { root: kit.b.root, die: kit.b.die },
    ];
    controller.attachDice(handles);
    return () => controller.detachDice(handles);
  }, [controller, kit]);

  // Il tavolo dello scambio copre il centro del tabellone: i dadi non devono spuntarci sopra.
  useFrame(() => {
    const show = !controller.tradeDraft && !controller.selectedTradeId;
    kit.a.root.visible = show;
    kit.b.root.visible = show;
  });

  return (
    <>
      <primitive object={kit.a.root} position={[DICE_SPOTS[0].x, DICE_SPOTS[0].y, DICE_SPOTS[0].z]} />
      <primitive object={kit.b.root} position={[DICE_SPOTS[1].x, DICE_SPOTS[1].y, DICE_SPOTS[1].z]} />
    </>
  );
}
