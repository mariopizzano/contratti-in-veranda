import { useEffect, useMemo, useRef, useState } from 'react';
import type { JSX } from 'react';
import { useThree, type ThreeEvent } from '@react-three/fiber';
import * as THREE from 'three';
import type { StageController } from './controller';
import { BOARD_SIZE, BOARD_TOP_Y, CELL, spaceAtPoint, spaceCenter } from './geometry';

/** Pointer travel (px) above which a press is a camera drag, not a click. */
const CLICK_SLOP = 6;
/** Due tocchi entro questo tempo (ms) avvicinano la camera al punto, o la riportano alla panoramica. */
const DOUBLE_TAP_MS = 320;

/**
 * Invisible surface over the board: hovering outlines a tile, clicking opens its quick card.
 * Inactive while a card/deed is being read or the trade table floats over the board.
 */
export function BoardPicker({
  controller,
  selected,
  onSelect,
}: {
  controller: StageController;
  selected: number | null;
  onSelect?: (space: number | null) => void;
}): JSX.Element {
  const gl = useThree((s) => s.gl);
  const lastTap = useRef({ t: 0, x: 0, y: 0 });
  const [hovered, setHovered] = useState<number | null>(null);

  const outline = useMemo(() => {
    const h = CELL / 2 - 0.02;
    const i = h - 0.06;
    const shape = new THREE.Shape([
      new THREE.Vector2(-h, -h),
      new THREE.Vector2(h, -h),
      new THREE.Vector2(h, h),
      new THREE.Vector2(-h, h),
    ]);
    shape.holes.push(
      new THREE.Path([
        new THREE.Vector2(-i, -i),
        new THREE.Vector2(-i, i),
        new THREE.Vector2(i, i),
        new THREE.Vector2(i, -i),
      ]),
    );
    return new THREE.ShapeGeometry(shape);
  }, []);
  useEffect(() => () => outline.dispose(), [outline]);

  useEffect(() => {
    gl.domElement.style.cursor = hovered !== null ? 'pointer' : '';
    return () => {
      gl.domElement.style.cursor = '';
    };
  }, [gl, hovered]);

  const blocked = (): boolean =>
    !onSelect || controller.isOverlayShown() || !!controller.tradeDraft || !!controller.selectedTradeId;

  const handleMove = (e: ThreeEvent<PointerEvent>): void => {
    // No hover state on touch: it would stay on after the finger is lifted.
    if (e.pointerType === 'touch') return;
    const next = e.buttons !== 0 || blocked() ? null : spaceAtPoint(e.point.x, e.point.z);
    setHovered((prev) => (prev === next ? prev : next));
  };

  const handleClick = (e: ThreeEvent<MouseEvent>): void => {
    if (e.delta > CLICK_SLOP || blocked()) return;
    const now = performance.now();
    const last = lastTap.current;
    const near = Math.hypot(e.clientX - last.x, e.clientY - last.y) < 28;
    if (now - last.t < DOUBLE_TAP_MS && near) {
      lastTap.current = { t: 0, x: 0, y: 0 };
      onSelect?.(null);
      controller.toggleZoomAt({ x: e.point.x, z: e.point.z });
      return;
    }
    lastTap.current = { t: now, x: e.clientX, y: e.clientY };
    const space = spaceAtPoint(e.point.x, e.point.z);
    onSelect?.(space === selected ? null : space);
  };

  const marker = (space: number, color: string, opacity: number, key: string): JSX.Element => {
    const c = spaceCenter(space);
    return (
      <mesh
        key={key}
        geometry={outline}
        position={[c.x, BOARD_TOP_Y + 0.024, c.z]}
        rotation={[-Math.PI / 2, 0, 0]}
        renderOrder={8}
        raycast={() => null}
      >
        <meshBasicMaterial color={color} transparent opacity={opacity} depthWrite={false} toneMapped={false} />
      </mesh>
    );
  };

  return (
    <group>
      <mesh
        position={[0, BOARD_TOP_Y + 0.01, 0]}
        rotation={[-Math.PI / 2, 0, 0]}
        onPointerMove={handleMove}
        onPointerOut={() => setHovered(null)}
        onClick={handleClick}
      >
        <planeGeometry args={[BOARD_SIZE, BOARD_SIZE]} />
        <meshBasicMaterial transparent opacity={0} depthWrite={false} colorWrite={false} />
      </mesh>
      {hovered !== null && hovered !== selected ? marker(hovered, '#17202a', 0.55, 'hover') : null}
      {selected !== null ? marker(selected, '#0d7a52', 1, 'selected') : null}
    </group>
  );
}
