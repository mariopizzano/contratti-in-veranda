import * as THREE from 'three';
import { mergeGeometries } from 'three/examples/jsm/utils/BufferGeometryUtils.js';

/** Piccolo kit per comporre modelli procedurali e fonderli in poche geometrie (poche draw call). */

export interface Place {
  at?: readonly [number, number, number];
  rot?: readonly [number, number, number];
  scale?: number | readonly [number, number, number];
}

const _m = new THREE.Matrix4();
const _q = new THREE.Quaternion();
const _e = new THREE.Euler();
const _p = new THREE.Vector3();
const _s = new THREE.Vector3();

export function place<T extends THREE.BufferGeometry>(geo: T, { at = [0, 0, 0], rot = [0, 0, 0], scale = 1 }: Place = {}): T {
  const s = typeof scale === 'number' ? ([scale, scale, scale] as const) : scale;
  _m.compose(_p.set(at[0], at[1], at[2]), _q.setFromEuler(_e.set(rot[0], rot[1], rot[2])), _s.set(s[0], s[1], s[2]));
  geo.applyMatrix4(_m);
  return geo;
}

/** Fonde le parti (solo posizione, normale e, se richiesto, colore per vertice) e libera gli originali. */
export function merge(parts: ReadonlyArray<THREE.BufferGeometry | readonly [THREE.BufferGeometry, string]>): THREE.BufferGeometry {
  const color = new THREE.Color();
  const flat = parts.map((part) => {
    const [src, hex] = part instanceof THREE.BufferGeometry ? [part, null] : part;
    const geo = src.index ? src.toNonIndexed() : src.clone();
    for (const name of Object.keys(geo.attributes)) {
      if (name !== 'position' && name !== 'normal') geo.deleteAttribute(name);
    }
    geo.clearGroups();
    if (hex) {
      color.set(hex);
      const n = geo.getAttribute('position').count;
      const data = new Float32Array(n * 3);
      for (let i = 0; i < n; i++) color.toArray(data, i * 3);
      geo.setAttribute('color', new THREE.BufferAttribute(data, 3));
    }
    src.dispose();
    return geo;
  });
  const out = mergeGeometries(flat, false);
  for (const g of flat) g.dispose();
  if (!out) throw new Error('Geometrie incompatibili: impossibile fonderle');
  out.computeBoundingSphere();
  return out;
}

export const box = (w: number, h: number, d: number, p?: Place) => place(new THREE.BoxGeometry(w, h, d), p);
export const cyl = (rTop: number, rBottom: number, h: number, p?: Place, seg = 20) =>
  place(new THREE.CylinderGeometry(rTop, rBottom, h, seg), p);
export const ball = (r: number, p?: Place, seg = 16) => place(new THREE.SphereGeometry(r, seg, Math.ceil(seg * 0.7)), p);
export const pill = (r: number, len: number, p?: Place) => place(new THREE.CapsuleGeometry(r, len, 5, 12), p);
export const ring = (r: number, tube: number, p?: Place, arc = Math.PI * 2, seg = 24) =>
  place(new THREE.TorusGeometry(r, tube, 8, seg, arc), p);

/** Solido di rivoluzione da un profilo [raggio, altezza]. */
export const lathe = (profile: ReadonlyArray<readonly [number, number]>, p?: Place, seg = 32) =>
  place(new THREE.LatheGeometry(profile.map(([x, y]) => new THREE.Vector2(x, y)), seg), p);

export function outline(points: ReadonlyArray<readonly [number, number]>, smooth = false): THREE.Shape {
  const v = points.map(([x, y]) => new THREE.Vector2(x, y));
  if (!smooth) return new THREE.Shape(v);
  const curve = new THREE.CatmullRomCurve3(v.map((q) => new THREE.Vector3(q.x, q.y, 0)), true, 'catmullrom', 0.5);
  return new THREE.Shape(curve.getPoints(48).map((q) => new THREE.Vector2(q.x, q.y)));
}

/** Sagoma XY estrusa lungo Z, centrata su Z. */
export function slab(shape: THREE.Shape, depth: number, bevel = 0.012, p?: Place): THREE.BufferGeometry {
  const geo = new THREE.ExtrudeGeometry(shape, {
    depth: Math.max(0.001, depth - bevel * 2),
    bevelEnabled: bevel > 0,
    bevelThickness: bevel,
    bevelSize: bevel,
    bevelSegments: 3,
    curveSegments: 12,
    steps: 1,
  });
  geo.translate(0, 0, -(depth - bevel * 2) / 2);
  return place(geo, p);
}

/** Pianta (x avanti, y laterale) estrusa in verticale: la base poggia su y = 0. */
export function plan(shape: THREE.Shape, height: number, bevel = 0.008, p?: Place): THREE.BufferGeometry {
  const geo = slab(shape, height, bevel);
  geo.rotateX(-Math.PI / 2);
  geo.translate(0, height / 2, 0);
  return place(geo, p);
}
