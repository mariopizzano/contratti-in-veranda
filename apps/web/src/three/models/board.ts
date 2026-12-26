import * as THREE from 'three';
import { BOARD_SIZE, CELL, HALF_BOARD } from '../geometry';

/** Geometrie del tabellone: tessere smussate con fughe, cornice e corpo ad angoli tondi. */

/** Metà della fuga tra due tessere e misura dello smusso. */
const GAP = 0.009;
const CHAMFER = 0.02;
/** Profondità della fuga: il corpo sotto le tessere si ferma qui. */
export const GROOVE = 0.05;

/**
 * Superficie di gioco: 40 caselle più il campo centrale, ognuna una tessera con bordo smussato.
 * Il piano superiore è a y = 0 e le UV sono proiettate dall'alto (nord = v 1), quindi il disegno del
 * tabellone resta identico a quello su un piano unico.
 */
export function boardTiles(): THREE.BufferGeometry {
  const pos: number[] = [];
  const uv: number[] = [];
  const vert = (x: number, y: number, z: number): void => {
    pos.push(x, y, z);
    uv.push((x + HALF_BOARD) / BOARD_SIZE, 1 - (z + HALF_BOARD) / BOARD_SIZE);
  };
  const quad = (a: number[], b: number[], c: number[], d: number[]): void => {
    for (const p of [a, b, c, a, c, d]) vert(p[0]!, p[1]!, p[2]!);
  };
  const tile = (x0: number, z0: number, x1: number, z1: number): void => {
    const ring = (inset: number, y: number): number[][] => [
      [x0 + inset, y, z0 + inset],
      [x0 + inset, y, z1 - inset],
      [x1 - inset, y, z1 - inset],
      [x1 - inset, y, z0 + inset],
    ];
    const top = ring(GAP + CHAMFER, 0);
    const edge = ring(GAP, -CHAMFER * 0.75);
    const foot = ring(GAP, -GROOVE);
    quad(top[0]!, top[1]!, top[2]!, top[3]!);
    for (let i = 0; i < 4; i++) {
      const j = (i + 1) % 4;
      quad(edge[i]!, edge[j]!, top[j]!, top[i]!);
      quad(foot[i]!, foot[j]!, edge[j]!, edge[i]!);
    }
  };
  const line = (i: number): number => -HALF_BOARD + i * CELL;
  for (let row = 0; row < 11; row++) {
    for (let col = 0; col < 11; col++) {
      if (row > 0 && row < 10 && col > 0 && col < 10) continue;
      tile(line(col), line(row), line(col + 1), line(row + 1));
    }
  }
  tile(line(1), line(1), line(10), line(10));
  const geo = new THREE.BufferGeometry();
  geo.setAttribute('position', new THREE.Float32BufferAttribute(pos, 3));
  geo.setAttribute('uv', new THREE.Float32BufferAttribute(uv, 2));
  geo.computeVertexNormals();
  return geo;
}

function roundedPath<T extends THREE.Path>(path: T, half: number, r: number): T {
  path.moveTo(-half + r, -half);
  path.lineTo(half - r, -half);
  path.absarc(half - r, -half + r, r, -Math.PI / 2, 0, false);
  path.lineTo(half, half - r);
  path.absarc(half - r, half - r, r, 0, Math.PI / 2, false);
  path.lineTo(-half + r, half);
  path.absarc(-half + r, half - r, r, Math.PI / 2, Math.PI, false);
  path.lineTo(-half, -half + r);
  path.absarc(-half + r, -half + r, r, Math.PI, Math.PI * 1.5, false);
  return path;
}

/** Lastra quadrata ad angoli tondi, con foro opzionale; poggia su y = 0 e cresce verso l'alto. */
export function roundedSlab(half: number, radius: number, height: number, bevel: number, hole?: { half: number; radius: number }): THREE.BufferGeometry {
  const shape = roundedPath(new THREE.Shape(), half - bevel, Math.max(0.001, radius - bevel));
  if (hole) shape.holes.push(roundedPath(new THREE.Path(), hole.half + bevel, Math.max(0.001, hole.radius)));
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, height - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 4,
    curveSegments: 14,
    steps: 1,
  });
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, bevel, 0);
  return geo;
}
