import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { TOKEN_IDS } from '@monopoly/protocol';
import { tokenGeometry } from './tokens';
import { buildingGeometry } from './buildings';
import { boardTiles } from './board';
import { CELL, HALF_BOARD } from '../geometry';

interface Bounds {
  min: THREE.Vector3;
  max: THREE.Vector3;
}

function boundsOf(geometries: readonly THREE.BufferGeometry[]): Bounds {
  const min = new THREE.Vector3(Infinity, Infinity, Infinity);
  const max = new THREE.Vector3(-Infinity, -Infinity, -Infinity);
  for (const geo of geometries) {
    const pos = geo.getAttribute('position');
    expect(pos).toBeTruthy();
    expect(pos.count).toBeGreaterThan(0);
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      expect(Number.isFinite(x)).toBe(true);
      expect(Number.isFinite(y)).toBe(true);
      expect(Number.isFinite(z)).toBe(true);
      min.x = Math.min(min.x, x);
      min.y = Math.min(min.y, y);
      min.z = Math.min(min.z, z);
      max.x = Math.max(max.x, x);
      max.y = Math.max(max.y, y);
      max.z = Math.max(max.z, z);
    }
  }
  return { min, max };
}

describe('models', () => {
  it('tokenGeometry: tre geometrie piene, posizioni finite e ingombro nei limiti', () => {
    for (const id of TOKEN_IDS) {
      const geo = tokenGeometry(id);
      for (const key of ['metal', 'dark', 'accent'] as const) {
        const pos = geo[key].getAttribute('position');
        expect(pos, `${id}.${key}`).toBeTruthy();
        expect(pos.count, `${id}.${key}`).toBeGreaterThan(0);
      }
      const { min, max } = boundsOf([geo.metal, geo.dark, geo.accent]);
      expect(min.x, `${id} min x`).toBeGreaterThanOrEqual(-0.3);
      expect(max.x, `${id} max x`).toBeLessThanOrEqual(0.3);
      expect(min.z, `${id} min z`).toBeGreaterThanOrEqual(-0.21);
      expect(max.z, `${id} max z`).toBeLessThanOrEqual(0.21);
      expect(min.y, `${id} min y`).toBeGreaterThanOrEqual(-0.01);
      expect(max.y, `${id} max y`).toBeLessThanOrEqual(0.45);
    }
  });

  it('buildingGeometry: colori nel corpo, base a y≈0 e quattro case non si sovrappongono', () => {
    for (const kind of ['house', 'hotel'] as const) {
      const { body } = buildingGeometry(kind);
      const color = body.getAttribute('color');
      expect(color, `${kind} color`).toBeTruthy();
      expect(color.count, `${kind} color`).toBeGreaterThan(0);
      const { min } = boundsOf([body]);
      expect(min.y, `${kind} base y`).toBeCloseTo(0, 2);
    }
    const house = buildingGeometry('house');
    const { min, max } = boundsOf([house.body]);
    const widthX = max.x - min.x;
    const pitch = CELL * 0.2;
    expect(widthX).toBeLessThan(pitch);
    const placed = [0, 1, 2, 3].map((i) => ({ min: min.x + i * pitch, max: max.x + i * pitch }));
    for (let i = 1; i < placed.length; i++) {
      expect(placed[i]!.min).toBeGreaterThan(placed[i - 1]!.max);
    }
  });

  it('boardTiles: y massima 0, ingombro ±HALF_BOARD e UV in [0, 1]', () => {
    const tiles = boardTiles();
    const pos = tiles.getAttribute('position');
    const uv = tiles.getAttribute('uv');
    expect(pos).toBeTruthy();
    expect(pos.count).toBeGreaterThan(0);
    expect(uv).toBeTruthy();
    expect(uv.count).toBe(pos.count);

    let maxY = -Infinity;
    let minX = Infinity;
    let maxX = -Infinity;
    let minZ = Infinity;
    let maxZ = -Infinity;
    for (let i = 0; i < pos.count; i++) {
      const x = pos.getX(i);
      const y = pos.getY(i);
      const z = pos.getZ(i);
      maxY = Math.max(maxY, y);
      minX = Math.min(minX, x);
      maxX = Math.max(maxX, x);
      minZ = Math.min(minZ, z);
      maxZ = Math.max(maxZ, z);
    }
    expect(maxY).toBeCloseTo(0, 6);
    expect(maxY).toBeLessThanOrEqual(1e-9);
    expect(Math.abs(minX + HALF_BOARD)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(maxX - HALF_BOARD)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(minZ + HALF_BOARD)).toBeLessThanOrEqual(0.02);
    expect(Math.abs(maxZ - HALF_BOARD)).toBeLessThanOrEqual(0.02);

    for (let i = 0; i < uv.count; i++) {
      const u = uv.getX(i);
      const v = uv.getY(i);
      expect(u, `u[${i}]`).toBeGreaterThanOrEqual(0);
      expect(u, `u[${i}]`).toBeLessThanOrEqual(1);
      expect(v, `v[${i}]`).toBeGreaterThanOrEqual(0);
      expect(v, `v[${i}]`).toBeLessThanOrEqual(1);
    }
  });
});
