import { FLOOR_Y } from '../geometry';

/** Pianta della veranda e del giardino (unità del tavolo: 1 ≈ 15 cm, nord = −Z). */
export const PORCH = { west: -21, east: 21, north: -14.8, south: 17.5 } as const;
export const LAWN_Y = FLOOR_Y - 1.1;
export const RAIL_TOP_Y = FLOOR_Y + 4.1;
export const POST_TOP_Y = 12;
export const FENCE = 50;

/** Sedie accostate al tavolo (yaw 0 = schienale verso sud). */
export const CHAIRS: ReadonlyArray<{ x: number; z: number; yaw: number; cushion: string }> = [
  { x: -8.4, z: -11.7, yaw: Math.PI + 0.12, cushion: '#8fb0c9' },
  { x: 7.4, z: -11.6, yaw: Math.PI - 0.16, cushion: '#e8c15f' },
  { x: -9, z: 12.4, yaw: -0.15, cushion: '#e79a86' },
  { x: 9.6, z: 12.2, yaw: 0.2, cushion: '#e79a86' },
];

export interface Tall {
  id: string;
  x: number;
  z: number;
  /** Ingombro in pianta e quota massima. */
  r: number;
  top: number;
}

export const TREES: ReadonlyArray<Tall & { hue: 0 | 1 | 2; seed: number }> = [
  { id: 'oak', x: 13, z: -40, r: 11, top: 27, hue: 0, seed: 11 },
  { id: 'birch', x: -17, z: -44, r: 9, top: 23, hue: 1, seed: 12 },
  { id: 'west', x: -43, z: -20, r: 9, top: 22, hue: 0, seed: 13 },
  { id: 'east', x: 43, z: -22, r: 9, top: 21, hue: 2, seed: 14 },
  { id: 'sw', x: -42, z: 24, r: 8, top: 18, hue: 2, seed: 15 },
  { id: 'se', x: 42, z: 27, r: 8, top: 19, hue: 1, seed: 16 },
  { id: 'far-n', x: -2, z: -62, r: 13, top: 28, hue: 0, seed: 17 },
  { id: 'far-s', x: 6, z: 62, r: 11, top: 22, hue: 0, seed: 18 },
];

export const HOUSES: ReadonlyArray<Tall & { yaw: number; wall: string; roof: string }> = [
  { id: 'yellow', x: -48, z: -66, r: 15, top: 24, yaw: 0.45, wall: '#e7c667', roof: '#59677a' },
  { id: 'blue', x: 50, z: -64, r: 15, top: 24, yaw: -0.45, wall: '#7d97b3', roof: '#4b5668' },
  { id: 'rose', x: 74, z: 14, r: 14, top: 22, yaw: -1.6, wall: '#d99a83', roof: '#6b4f4a' },
];

/**
 * Un oggetto alto sparisce solo quando la camera gli arriva addosso o ci finisce dietro: altrimenti
 * girando la vista un albero coprirebbe il tabellone.
 */
export function blocksView(o: Tall, cam: { x: number; y: number; z: number }): boolean {
  const camR = Math.hypot(cam.x, cam.z);
  const objR = Math.hypot(o.x, o.z);
  if (camR < objR - o.r - 3) return false;
  // quota della visuale camera → centro del tavolo sopra l'oggetto
  const sight = cam.y * Math.min(1, (objR + o.r) / Math.max(0.01, camR));
  if (sight > o.top + 2) return false;
  const cross = Math.abs(cam.x * o.z - cam.z * o.x) / Math.max(0.01, camR);
  const along = (cam.x * o.x + cam.z * o.z) / Math.max(0.01, camR);
  return along > 0 && cross < o.r + 9;
}
