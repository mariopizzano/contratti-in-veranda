import * as THREE from 'three';
import { FLOOR_Y } from '../geometry';
import { ball, box, cyl, lathe, ring, slab, outline } from '../models/build';
import { Painter, bakedLight } from './paint';
import { CHAIRS, FENCE, LAWN_Y, PORCH, POST_TOP_Y, RAIL_TOP_Y, type HOUSES, type TREES } from './layout';

const WHITE = '#f3ece0';
const TERRACOTTA = '#c9714a';
const NORTH = PORCH.north;
const GREENS = {
  0: ['#44803f', '#5f9d4c', '#7bb65c', '#4c8a45'],
  1: ['#7d9d42', '#a0bc56', '#bdd06a', '#8baa49'],
  2: ['#4a8562', '#69a874', '#8cc287', '#569565'],
} as const;

const lerp = (a: number, b: number, t: number): number => a + (b - a) * t;

/** Sposta una geometria già composta attorno a un punto, ruotata sull'asse verticale. */
function put(geo: THREE.BufferGeometry, x: number, y: number, z: number, yaw = 0): THREE.BufferGeometry {
  if (yaw) geo.rotateY(yaw);
  geo.translate(x, y, z);
  return geo;
}

/** Tubo lungo una curva (schienali curvati, cavi). */
function tube(points: ReadonlyArray<readonly [number, number, number]>, r: number, seg = 24, radial = 6): THREE.BufferGeometry {
  const curve = new THREE.CatmullRomCurve3(points.map((p) => new THREE.Vector3(...p)));
  return new THREE.TubeGeometry(curve, seg, r, radial, false);
}

function pillow(w: number, h: number, d: number): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(1, 20, 14);
  const p = geo.getAttribute('position');
  const sq = (v: number): number => Math.sign(v) * Math.pow(Math.abs(v), 0.45);
  for (let i = 0; i < p.count; i++) p.setXYZ(i, sq(p.getX(i)) * w * 0.5, p.getY(i) * h * 0.5, sq(p.getZ(i)) * d * 0.5);
  geo.computeVertexNormals();
  return geo;
}

/* ------------------------------------------ veranda ------------------------------------------ */

export function railingGeometry(): THREE.BufferGeometry {
  const p = new Painter(1);
  const run = (x0: number, z0: number, x1: number, z1: number): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = Math.atan2(-(z1 - z0), x1 - x0);
    const cx = (x0 + x1) / 2;
    const cz = (z0 + z1) / 2;
    p.add(put(box(len, 0.26, 0.85), cx, RAIL_TOP_Y, cz, yaw), WHITE);
    p.add(put(box(len, 0.24, 0.3), cx, RAIL_TOP_Y - 0.32, cz, yaw), '#e3dac9');
    p.add(put(box(len, 0.28, 0.4), cx, FLOOR_Y + 0.55, cz, yaw), WHITE);
    const n = Math.round(len / 1.25);
    for (let i = 1; i < n; i++) {
      const t = i / n;
      p.add(put(box(0.42, RAIL_TOP_Y - FLOOR_Y - 0.7, 0.22), lerp(x0, x1, t), (RAIL_TOP_Y + FLOOR_Y) / 2 + 0.1, lerp(z0, z1, t), yaw), WHITE, {
        shade: 0.22, vary: 0.05,
      });
    }
    for (const t of [0, 0.5, 1]) {
      // più larghi dei pali del pergolato (1×1) con cui coincidono agli angoli: facce complanari sfarfallano
      p.add(put(box(1.12, RAIL_TOP_Y - FLOOR_Y + 0.35, 1.12), lerp(x0, x1, t), (RAIL_TOP_Y + FLOOR_Y) / 2 + 0.1, lerp(z0, z1, t)), WHITE, { shade: 0.18 });
      p.add(put(box(1.3, 0.24, 1.3), lerp(x0, x1, t), RAIL_TOP_Y + 0.4, lerp(z0, z1, t)), WHITE);
    }
  };
  const { west, east, north, south } = PORCH;
  // a nord un'apertura con i gradini verso il giardino
  run(west, north, 5, north);
  run(13, north, east, north);
  run(west, north, west, south);
  run(east, north, east, south);
  // il primo gradino entra nel bordo dell'impalcato: a filo le due facce sfarfallerebbero
  for (let i = 0; i < 2; i++) p.add(box(8, 0.5, 1.9, { at: [9, FLOOR_Y - 0.35 - i * 0.45, north - 1.15 - i * 1.5] }), '#a8764c', { vary: 0.1 });
  // bordo dell'impalcato
  p.add(box(east - west + 1, 1.1, 0.4, { at: [0, FLOOR_Y - 0.56, north - 0.25] }), WHITE, { shade: 0.3 });
  p.add(box(east - west + 1, 1.1, 0.4, { at: [0, FLOOR_Y - 0.56, south + 0.25] }), WHITE, { shade: 0.3 });
  for (const x of [west - 0.25, east + 0.25]) p.add(box(0.4, 1.1, south - north, { at: [x, FLOOR_Y - 0.56, (north + south) / 2] }), WHITE, { shade: 0.3 });
  return p.build();
}

/** Pali, travi ed edera del pergolato, divisi per lato così si possono nascondere quando coprono la vista. */
export function pergolaGeometry(side: 'north' | 'south', leaves: number): THREE.BufferGeometry {
  const p = new Painter(side === 'north' ? 2 : 3);
  const z = side === 'north' ? PORCH.north : PORCH.south;
  for (const x of [PORCH.west, PORCH.east]) {
    p.add(box(1, POST_TOP_Y - FLOOR_Y, 1, { at: [x, (POST_TOP_Y + FLOOR_Y) / 2, z] }), WHITE, { shade: 0.12 });
    p.add(box(1.4, 0.4, 1.4, { at: [x, POST_TOP_Y - 0.9, z] }), WHITE);
    const ivy = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const n = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < leaves; i++) {
      const t = Math.pow(p.rnd(), 0.6);
      const y = lerp(FLOOR_Y + 5, POST_TOP_Y + 0.6, t);
      const a = y * 0.9 + p.rnd() * 1.6;
      n.set(Math.cos(a), 0.3, Math.sin(a));
      ivy.set(x + n.x * 0.85, y, z + n.z * 0.85);
      dir.set(p.rnd() - 0.5, -0.8, p.rnd() - 0.5);
      color.set(GREENS[0][1 + Math.floor(p.rnd() * 3)]!);
      p.leaf(ivy, dir, n, 0.75, 0.6, color, bakedLight(n.x, n.y, n.z));
    }
  }
  p.add(box(PORCH.east - PORCH.west + 4, 0.9, 0.6, { at: [0, POST_TOP_Y + 0.1, z] }), WHITE);
  return p.build();
}

/* ------------------------------------------ arredi ------------------------------------------ */

function chair(p: Painter, x: number, z: number, yaw: number, cushion: string): void {
  const wood = '#c08a55';
  const y = FLOOR_Y;
  const add = (g: THREE.BufferGeometry, color: string, shade = 0): void => void p.add(put(g, x, y, z, yaw), color, { shade });
  add(cyl(1.95, 1.8, 0.28, { at: [0, 3.1, 0] }, 28), wood);
  add(ring(1.5, 0.09, { at: [0, 1.5, 0], rot: [Math.PI / 2, 0, 0] }), '#a87444');
  for (const [lx, lz] of [[-1.2, -1.15], [1.2, -1.15], [-1.2, 1.15], [1.2, 1.15]] as const) {
    add(tube([[lx, 3, lz], [lx * 1.1, 1.5, lz * 1.1], [lx * 1.35, 0, lz * 1.35]], 0.17, 8), wood, 0.25);
  }
  // schienale curvato, dal lato opposto al tavolo (+z locale)
  add(tube([[-1.55, 3.1, 1.1], [-1.75, 5.2, 1.75], [-1.35, 7, 2.15], [0, 7.7, 2.3], [1.35, 7, 2.15], [1.75, 5.2, 1.75], [1.55, 3.1, 1.1]], 0.2, 36, 8), wood);
  add(tube([[-0.95, 3.1, 1.5], [-1.05, 4.9, 1.8], [-0.7, 6, 2.05], [0, 6.4, 2.12], [0.7, 6, 2.05], [1.05, 4.9, 1.8], [0.95, 3.1, 1.5]], 0.14, 30, 7), wood);
  const pad = pillow(3.5, 0.95, 3.4);
  pad.translate(0, 3.6, -0.05);
  add(pad, cushion);
  add(ring(1.62, 0.05, { at: [0, 3.6, -0.05], rot: [Math.PI / 2, 0, 0] }), '#fff3e2');
}

function pot(p: Painter, x: number, z: number, r: number, h: number, color = TERRACOTTA): void {
  p.add(put(lathe([[0, 0], [r * 0.68, 0], [r * 0.95, h * 0.82], [r * 1.08, h * 0.82], [r * 1.08, h], [r * 0.9, h], [r * 0.86, h * 0.88], [0, h * 0.88]], undefined, 24), x, FLOOR_Y, z), color, { shade: 0.25 });
  p.add(cyl(r * 0.86, r * 0.86, 0.05, { at: [x, FLOOR_Y + h * 0.9, z] }, 20), '#5b3f2c');
}

/** Pianta a foglia larga: nastri incurvati con nervatura chiara. */
function broadPlant(p: Painter, x: number, y: number, z: number, count: number, len: number, width: number, color: string, rib: string): void {
  for (let i = 0; i < count; i++) {
    const a = (i / count) * Math.PI * 2 + p.rnd() * 0.5;
    const lean = 0.35 + p.rnd() * 0.75;
    const l = len * (0.75 + p.rnd() * 0.4);
    const make = (w: number, lift: number): THREE.BufferGeometry => {
      const geo = new THREE.PlaneGeometry(w, l, 4, 10);
      const at = geo.getAttribute('position');
      for (let k = 0; k < at.count; k++) {
        const t = at.getY(k) / l + 0.5;
        const s = at.getX(k) / w;
        const breadth = Math.sin(Math.PI * Math.min(1, t * 0.94 + 0.05)) * w * s;
        const bend = lean * t * t * l * 0.55;
        at.setXYZ(k, breadth, t * l * (1 - 0.28 * lean * t), t * lean * l * 0.35 + bend * 0.6 - Math.abs(s) * w * 0.25 + lift);
      }
      geo.computeVertexNormals();
      // le foglie si vedono dai due lati: la normale guarda sempre in alto
      const n = geo.getAttribute('normal');
      for (let k = 0; k < n.count; k++) if (n.getY(k) < 0) n.setXYZ(k, -n.getX(k), -n.getY(k), -n.getZ(k));
      geo.rotateY(a);
      geo.translate(x, y, z);
      return geo;
    };
    p.add(make(width, 0), color, { vary: 0.25, shade: 0.35 });
    p.add(make(width * 0.14, 0.03), rib, { shade: 0.2 });
  }
}

export function furnitureGeometry(leaves: number): THREE.BufferGeometry {
  const p = new Painter(4);
  for (const c of CHAIRS) {
    chair(p, c.x, c.z, c.yaw, c.cushion);
  }

  // panca a ovest con cuscini
  const bx = PORCH.west + 2.3;
  p.add(box(3.6, 0.35, 13, { at: [bx, FLOOR_Y + 2.1, 3] }), '#b27a4b');
  for (const z of [-2.8, 3, 8.8]) p.add(box(3.2, 2, 0.5, { at: [bx, FLOOR_Y + 1, z] }), '#8f5f39', { shade: 0.25 });
  const mat = pillow(3.7, 1, 12.6);
  p.add(put(mat, bx, FLOOR_Y + 2.7, 3), '#f0dfae');
  const cushion = (color: string, z: number, tilt: number, spin: number): void => {
    const g = pillow(3.1, 1.1, 3.1);
    g.rotateY(spin);
    g.rotateZ(-tilt);
    p.add(put(g, bx - 0.5, FLOOR_Y + 4.1, z), color);
  };
  cushion('#7fa3c4', -1.2, 0.95, 0.1);
  cushion('#e58f83', 2, 0.8, -0.15);
  cushion('#f4e7cf', 6.8, 0.9, 0.12);

  // sgabello con libri e tazza col cuore
  const sx = -18.2;
  const sz = -7.4;
  p.add(cyl(1.55, 1.45, 0.35, { at: [sx, FLOOR_Y + 3.3, sz] }, 24), '#9a653c');
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + 0.4;
    p.add(tube([[sx + Math.cos(a) * 0.9, FLOOR_Y + 3.2, sz + Math.sin(a) * 0.9], [sx + Math.cos(a) * 1.35, FLOOR_Y, sz + Math.sin(a) * 1.35]], 0.17, 2), '#80522f', { shade: 0.25 });
  }
  p.add(put(box(2, 0.3, 1.4), sx, FLOOR_Y + 3.63, sz, 0.3), '#4f7f78');
  p.add(put(box(1.8, 0.28, 1.3), sx, FLOOR_Y + 3.92, sz, 0.05), '#d9a441');
  p.add(cyl(0.46, 0.42, 0.85, { at: [sx, FLOOR_Y + 4.48, sz] }, 20), '#faf5ec');
  p.add(cyl(0.4, 0.4, 0.02, { at: [sx, FLOOR_Y + 4.92, sz] }, 18), '#5a3420');
  p.add(ring(0.27, 0.07, { at: [sx + 0.58, FLOOR_Y + 4.48, sz] }), '#faf5ec');
  const heart = outline([[0, -0.24], [0.24, 0.02], [0.22, 0.17], [0.1, 0.2], [0, 0.1], [-0.1, 0.2], [-0.22, 0.17], [-0.24, 0.02]]);
  p.add(put(slab(heart, 0.06, 0), sx, FLOOR_Y + 4.5, sz + 0.45), '#d8433c');

  // piante in vaso negli angoli e lungo la ringhiera
  pot(p, -17.8, NORTH + 3.4, 1.8, 2.7);
  broadPlant(p, -17.8, FLOOR_Y + 2.4, NORTH + 3.4, 13, 6.4, 2, '#4f9a45', '#d9e27a');
  pot(p, 17.9, NORTH + 3.2, 1.9, 2.4, '#d8c3a0');
  broadPlant(p, 17.9, FLOOR_Y + 2.1, NORTH + 3.2, 26, 5.6, 0.7, '#5f9a5c', '#b9d38a');
  pot(p, 2, NORTH + 1.7, 1.15, 1.8, '#7fa0b5');
  p.foliage([2, FLOOR_Y + 2.7, NORTH + 1.7], [1.5, 1.2, 1.4], Math.round(leaves * 0.5), 0.55, ['#4d7d3d', '#e98fa6', '#f3b6c4', '#79ad58']);
  pot(p, -8, NORTH + 1.7, 1.2, 1.7);
  p.foliage([-8, FLOOR_Y + 2.5, NORTH + 1.7], [1.5, 1.1, 1.3], Math.round(leaves * 0.5), 0.5, ['#4b7a45', '#86b55c', '#a8c96a', '#f2d35e']);
  pot(p, 18.9, 3, 1.4, 2.1);
  broadPlant(p, 18.9, FLOOR_Y + 1.8, 3, 12, 4.8, 1.6, '#3f8a5a', '#a5d08c');
  pot(p, 18.8, 8.2, 1.1, 1.7, '#d8c3a0');
  p.foliage([18.8, FLOOR_Y + 2.6, 8.2], [1.5, 1.3, 1.5], Math.round(leaves * 0.6), 0.5, ['#4c6f55', '#8f7cc7', '#b09ae0', '#6f9a5e']);
  pot(p, -18.2, 13, 1.7, 2.4, '#7fa0b5');
  broadPlant(p, -18.2, FLOOR_Y + 2.1, 13, 13, 5.4, 1.7, '#59a04d', '#cfe08a');
  pot(p, 18, 13.4, 1.6, 2.3);
  p.foliage([18, FLOOR_Y + 3.6, 13.4], [2.2, 1.9, 2.2], leaves, 0.6, ['#3f6d3c', '#e7785e', '#f0a184', '#6fa552']);

  // annaffiatoio
  p.add(cyl(0.85, 0.95, 1.7, { at: [13.2, FLOOR_Y + 0.85, NORTH + 1.9] }, 20), '#5f9c97', { shade: 0.2 });
  p.add(tube([[13.9, FLOOR_Y + 0.6, NORTH + 1.9], [15, FLOOR_Y + 1.5, NORTH + 2], [15.5, FLOOR_Y + 2.1, NORTH + 2.1]], 0.16, 8), '#5f9c97');
  p.add(ring(0.75, 0.1, { at: [13.2, FLOOR_Y + 1.8, NORTH + 1.9] }, Math.PI), '#4d837f');
  return p.build();
}

/** Cavi delle lucine: uno alto fra i pali, uno basso lungo la ringhiera (è quello che si vede dall'alto). */
export type StringSide = 'north' | 'west' | 'east' | 'rail';

export function lightStrings(side: StringSide): { cable: THREE.BufferGeometry; bulbs: THREE.Vector3[] } {
  const p = new Painter(5);
  const bulbs: THREE.Vector3[] = [];
  const hang = (a: THREE.Vector3, b: THREE.Vector3, sag: number, spans: number, per: number): void => {
    for (let s = 0; s < spans; s++) {
      const p0 = a.clone().lerp(b, s / spans);
      const p1 = a.clone().lerp(b, (s + 1) / spans);
      const at = (t: number): THREE.Vector3 => {
        const v = p0.clone().lerp(p1, t);
        v.y -= sag * 4 * t * (1 - t);
        return v;
      };
      p.add(tube([0, 0.25, 0.5, 0.75, 1].map((t) => at(t).toArray() as [number, number, number]), 0.055, 14, 4), '#4a3a30');
      for (let i = 0; i < per; i++) {
        const v = at((i + 0.5) / per);
        p.add(cyl(0.11, 0.14, 0.26, { at: [v.x, v.y - 0.12, v.z] }, 8), '#3b2f28');
        v.y -= 0.42;
        bulbs.push(v);
      }
    }
  };
  const { west, east, north, south } = PORCH;
  const v = (x: number, y: number, z: number): THREE.Vector3 => new THREE.Vector3(x, y, z);
  const top = POST_TOP_Y - 0.8;
  if (side === 'north') hang(v(west, top, north), v(east, top, north), 2.4, 2, 6);
  if (side === 'west') hang(v(west, top, north), v(west, top, south), 2.4, 2, 6);
  if (side === 'east') hang(v(east, top, north), v(east, top, south), 2.4, 2, 6);
  if (side !== 'rail') return { cable: p.build(), bulbs };
  const low = RAIL_TOP_Y + 0.35;
  hang(v(west, low, north + 0.6), v(5, low, north + 0.6), 0.9, 4, 4);
  hang(v(13, low, north + 0.6), v(east, low, north + 0.6), 0.9, 1, 5);
  hang(v(west + 0.6, low, north), v(west + 0.6, low, south), 0.9, 5, 4);
  hang(v(east - 0.6, low, north), v(east - 0.6, low, south), 0.9, 5, 4);
  return { cable: p.build(), bulbs };
}

/* ------------------------------------------ giardino ------------------------------------------ */

export function gardenGeometry(leaves: number): THREE.BufferGeometry {
  const p = new Painter(6);
  // siepi e cespugli
  const bush = (x: number, z: number, r: number, h: number, hue: 0 | 1 | 2): void => {
    p.foliage([x, LAWN_Y + h * 0.55, z], [r, h, r * 0.95], leaves, 0.72, GREENS[hue]);
  };
  bush(-26, -20.5, 3.4, 3.2, 1);
  bush(-17, -21.5, 2.8, 2.5, 2);
  bush(-6.5, -21, 2.6, 2.3, 0);
  bush(18, -21, 3, 2.7, 1);
  bush(26.5, -18, 3.5, 3.3, 0);
  bush(-27, -8, 3, 2.6, 0);
  bush(-27.5, 6, 3.3, 2.9, 2);
  bush(-26.5, 18, 3, 2.7, 1);
  bush(27, -5, 3.1, 2.7, 2);
  bush(27.5, 9, 3.3, 3, 1);
  bush(26, 21, 2.8, 2.5, 0);
  for (let i = 0; i < 9; i++) bush(-42 + i * 10.5, -FENCE + 4, 4.2, 4 + (i % 3) * 0.7, (i % 3) as 0 | 1 | 2);
  for (let i = 0; i < 4; i++) {
    bush(-FENCE + 4, -30 + i * 19, 3.6, 3.5, ((i + 1) % 3) as 0 | 1 | 2);
    bush(FENCE - 4, -33 + i * 19, 3.6, 3.7, (i % 3) as 0 | 1 | 2);
  }

  // vialetto di pietre dai gradini al cancelletto
  for (let i = 0; i < 12; i++) {
    const t = i / 11;
    const x = 9 + Math.sin(t * 3.2) * 5 + (i % 2 ? 0.9 : -0.9);
    const z = PORCH.north - 5.2 - t * 23;
    const stone = cyl(1.55 + p.rnd() * 0.4, 1.7, 0.24, { at: [0, 0, 0] }, 7);
    stone.scale(1.15, 1, 0.8);
    p.add(put(stone, x, LAWN_Y + 0.08, z, p.rnd() * 3), i % 3 ? '#d9b9a2' : '#cbb09c', { vary: 0.14 });
  }
  for (let i = 0; i < 6; i++) {
    const stone = cyl(1.6, 1.75, 0.24, { at: [0, 0, 0] }, 7);
    p.add(put(stone, (i % 2 ? 1.1 : -1.1) + p.rnd(), LAWN_Y + 0.08, PORCH.south + 3.4 + i * 3.2, p.rnd() * 3), '#d9b9a2', { vary: 0.14 });
  }

  // staccionata
  const post = outline([[-0.72, 0], [0.72, 0], [0.72, 6], [0, 6.8], [-0.72, 6]]);
  const fence = (x0: number, z0: number, x1: number, z1: number): void => {
    const len = Math.hypot(x1 - x0, z1 - z0);
    const yaw = Math.atan2(-(z1 - z0), x1 - x0);
    const n = Math.round(len / 1.62);
    for (let i = 0; i <= n; i++) {
      const t = i / n;
      // assi con spessore vero: due facce complanari con luce diversa sfarfallano quando la camera si muove
      p.add(put(slab(post, 0.24, 0), lerp(x0, x1, t), LAWN_Y + p.rnd() * 0.25, lerp(z0, z1, t), yaw), '#a08a7c', { shade: 0.3, vary: 0.2 });
    }
  };
  fence(-FENCE, -FENCE, FENCE, -FENCE);
  fence(-FENCE, FENCE, FENCE, FENCE);
  fence(-FENCE, -FENCE, -FENCE, FENCE);
  fence(FENCE, -FENCE, FENCE, FENCE);

  // boschetto oltre la staccionata: chiude l'orizzonte
  for (let i = 0; i < 34; i++) {
    const a = (i / 34) * Math.PI * 2;
    const d = 92 + p.rnd() * 16;
    const r = 10 + p.rnd() * 5;
    p.foliage([Math.cos(a) * d, LAWN_Y + r * 0.55, Math.sin(a) * d], [r * 1.25, r, r * 1.25], Math.round(leaves * 0.5), 2.6, GREENS[(i % 3) as 0 | 1 | 2]);
  }

  // panchina sotto la quercia
  for (let i = 0; i < 3; i++) p.add(box(8, 0.2, 0.7, { at: [21.5, LAWN_Y + 2.6, -35 + i * 0.85] }), '#b08158');
  for (let i = 0; i < 2; i++) p.add(box(8, 0.7, 0.2, { at: [21.5, LAWN_Y + 3.7 + i * 1.1, -35.8] }), '#b08158');
  for (const x of [18.4, 24.6]) p.add(box(0.4, 5, 0.4, { at: [x, LAWN_Y + 2.5, -35.7] }), '#5d4a40');
  return p.build();
}

/** Prato fitto vicino alla veranda: ciuffi d'erba, margherite, fiordalisi e lavanda. */
export function meadowGeometry(density: number): THREE.BufferGeometry {
  const p = new Painter(7);
  const { rnd } = p;
  const spot = (reach: number): { x: number; z: number } => {
    for (;;) {
      const x = (rnd() * 2 - 1) * (PORCH.east + reach);
      const z = PORCH.north - reach + rnd() * (PORCH.south - PORCH.north + reach * 2);
      const inPorch = x > PORCH.west - 0.8 && x < PORCH.east + 0.8 && z > PORCH.north - 0.8 && z < PORCH.south + 0.8;
      if (!inPorch) return { x, z };
    }
  };
  const at = new THREE.Vector3();
  const dir = new THREE.Vector3();
  const n = new THREE.Vector3();
  const c = new THREE.Color();
  const grass = ['#7fae48', '#98c257', '#69993f', '#a9c964'];
  for (let i = 0; i < 2600 * density; i++) {
    const { x, z } = spot(20);
    c.set(grass[Math.floor(rnd() * 4)]!);
    for (let k = 0; k < 4; k++) {
      dir.set((rnd() - 0.5) * 0.9, 1, (rnd() - 0.5) * 0.9);
      n.set(rnd() - 0.5, 0, rnd() - 0.5);
      const h = 0.8 + rnd() * 0.9;
      at.set(x + (rnd() - 0.5) * 0.6, LAWN_Y + h * 0.45, z + (rnd() - 0.5) * 0.6);
      p.leaf(at, dir, n, h, 0.17, c, 0.95 + rnd() * 0.25);
    }
  }
  const flower = (petal: string, heart: string, size: number, x: number, z: number, y: number): void => {
    c.set(petal);
    n.set((rnd() - 0.5) * 0.5, 1, (rnd() - 0.5) * 0.5).normalize();
    const spin = rnd();
    for (let k = 0; k < 7; k++) {
      const a = ((k + spin) / 7) * Math.PI * 2;
      dir.set(Math.cos(a), 0, Math.sin(a));
      at.set(x, y, z).addScaledVector(dir, size * 0.55);
      p.leaf(at, dir, n, size, size * 0.5, c, 1.12);
    }
    p.add(ball(size * 0.26, { at: [x, y + 0.05, z], scale: [1, 0.6, 1] }, 6), heart);
  };
  for (let i = 0; i < 230 * density; i++) {
    const { x, z } = spot(15);
    flower('#fffdf4', '#f0b429', 0.42 + rnd() * 0.16, x, z, LAWN_Y + 0.9 + rnd() * 0.5);
  }
  for (let i = 0; i < 90 * density; i++) {
    const { x, z } = spot(13);
    flower(i % 2 ? '#a77bd6' : '#f08a9b', '#f6d568', 0.45, x, z, LAWN_Y + 1 + rnd() * 0.5);
  }
  // lavanda contro la ringhiera
  const spike = (x: number, z: number): void => {
    const h = 2.6 + rnd() * 1.6;
    const lean = (rnd() - 0.5) * 0.5;
    for (let k = 0; k < 9; k++) {
      const t = 0.4 + (k / 9) * 0.6;
      const a = k * 2.4;
      n.set(Math.cos(a), 0.4, Math.sin(a));
      dir.set(Math.cos(a) * 0.5, 0.9, Math.sin(a) * 0.5);
      at.set(x + lean * t + Math.cos(a) * 0.14, LAWN_Y + h * t, z + Math.sin(a) * 0.14);
      c.set(k % 2 ? '#7f69cf' : '#a08be6');
      p.leaf(at, dir, n, 0.55, 0.32, c, 0.95 + rnd() * 0.25);
    }
    c.set('#7a9a63');
    at.set(x, LAWN_Y + h * 0.3, z);
    dir.set(lean * 0.4, 1, 0);
    p.leaf(at, dir, n.set(0, 0, 1), h * 0.7, 0.1, c, 1);
  };
  const row = Math.round(70 * density);
  for (let i = 0; i < row; i++) {
    const t = i / row;
    spike(lerp(PORCH.west - 2, 3, t), PORCH.north - 1.6 - rnd() * 1.4);
    spike(PORCH.west - 1.6 - rnd() * 1.4, lerp(PORCH.north, PORCH.south, t));
    spike(PORCH.east + 1.6 + rnd() * 1.4, lerp(PORCH.north, PORCH.south, t));
  }
  return p.build();
}

export function treeGeometry(tree: (typeof TREES)[number], leaves: number): THREE.BufferGeometry {
  const p = new Painter(tree.seed);
  const h = tree.top - LAWN_Y;
  const bark = tree.hue === 1 ? '#d9cdbd' : '#7d5c48';
  const trunk = h * 0.5;
  p.add(put(lathe([[1.9, 0], [1.2, trunk * 0.15], [0.95, trunk * 0.6], [0.8, trunk]], undefined, 12), tree.x, LAWN_Y, tree.z), bark, { shade: 0.2 });
  for (let i = 0; i < 3; i++) {
    const a = i * 2.1 + tree.seed;
    p.add(tube([[tree.x, LAWN_Y + trunk * 0.65, tree.z], [tree.x + Math.cos(a) * tree.r * 0.3, LAWN_Y + trunk * 1.05, tree.z + Math.sin(a) * tree.r * 0.3]], 0.4, 3), bark);
  }
  const palette = GREENS[tree.hue];
  const puffs = 7;
  for (let i = 0; i < puffs; i++) {
    const a = (i / (puffs - 1)) * Math.PI * 2 + tree.seed;
    const mid = i === puffs - 1;
    const r = tree.r * (mid ? 0.6 : 0.46 + p.rnd() * 0.1);
    const d = mid ? 0 : tree.r * 0.52;
    const y = LAWN_Y + h * (mid ? 0.8 : 0.58 + p.rnd() * 0.1);
    p.foliage([tree.x + Math.cos(a) * d, y, tree.z + Math.sin(a) * d], [r, r * 0.8, r], leaves, 1.15, palette);
  }
  return p.build();
}

export function houseGeometry(house: (typeof HOUSES)[number]): { shell: THREE.BufferGeometry; windows: THREE.BufferGeometry } {
  const p = new Painter(house.x > 0 ? 21 : 22);
  const w = 24;
  const d = 17;
  const wallH = 15;
  const add = (g: THREE.BufferGeometry, color: string, opts = {}): void => void p.add(put(g, house.x, LAWN_Y, house.z, house.yaw), color, opts);
  // assi orizzontali: ogni corso ha una piccola ombra sotto
  const rows = 14;
  for (let i = 0; i < rows; i++) {
    const y = ((i + 0.5) / rows) * wallH;
    add(box(w, wallH / rows - 0.12, d, { at: [0, y, 0] }), house.wall, { vary: 0.05 });
    add(box(w - 0.3, 0.14, d - 0.3, { at: [0, y + wallH / rows / 2, 0] }), '#7a6a58');
  }
  for (const x of [-w / 2, w / 2]) for (const z of [-d / 2, d / 2]) add(box(0.8, wallH, 0.8, { at: [x, wallH / 2, z] }), WHITE);
  const gable = outline([[-d / 2, 0], [d / 2, 0], [0, 7.6]]);
  for (const x of [-w / 2 + 0.2, w / 2 - 0.2]) add(slab(gable, 0.4, 0, { at: [x, wallH, 0], rot: [0, Math.PI / 2, 0] }), house.wall);
  const slope = Math.hypot(d / 2 + 1.4, 8.6);
  const pitch = Math.atan2(8.6, d / 2 + 1.4);
  for (const s of [-1, 1]) {
    add(box(w + 2.6, 0.5, slope, { at: [0, wallH + 3.5, s * (d / 4 + 0.45)], rot: [s * pitch, 0, 0] }), house.roof);
    add(box(w + 2.7, 0.7, 0.3, { at: [0, wallH - 0.75, s * (d / 2 + 1.4)] }), WHITE);
  }
  add(box(2.2, 5, 2.2, { at: [w * 0.28, wallH + 7.4, -1.5] }), '#a9604a', { shade: 0.15 });

  const win = new Painter(23);
  for (const x of [-7.5, 0, 7.5]) {
    for (const y of [4.6, 11]) {
      add(box(3.7, 4.3, 0.3, { at: [x, y, d / 2 + 0.05] }), WHITE);
      for (const wx of [-0.8, 0.8]) for (const wy of [-0.95, 0.95]) win.add(put(box(1.4, 1.7, 0.1, { at: [x + wx, y + wy, d / 2 + 0.25] }), house.x, LAWN_Y, house.z, house.yaw), '#ffffff');
    }
  }
  return { shell: p.build(), windows: win.build() };
}

/** Cupola del cielo: sfumatura per quota e nuvole morbide. */
export function skyGeometry(top: string, horizon: string, cloud: string | null): THREE.BufferGeometry {
  const geo = new THREE.SphereGeometry(170, 32, 20);
  const p = geo.getAttribute('position');
  const a = new THREE.Color(horizon);
  const b = new THREE.Color(top);
  const col = new Float32Array(p.count * 3);
  const c = new THREE.Color();
  for (let i = 0; i < p.count; i++) {
    const t = Math.min(1, Math.max(0, p.getY(i) / 120));
    c.copy(a).lerp(b, Math.pow(t, 0.6)).toArray(col, i * 3);
  }
  geo.setAttribute('color', new THREE.BufferAttribute(col, 3));
  if (!cloud) return geo;
  const flat = geo.toNonIndexed();
  const pos = Array.from(flat.getAttribute('position').array);
  const cols = Array.from(flat.getAttribute('color').array);
  geo.dispose();
  flat.dispose();
  const puffs = new Painter(31);
  for (let i = 0; i < 9; i++) {
    const az = (i / 9) * Math.PI * 2 + 0.3;
    const y = 34 + puffs.rnd() * 34;
    for (let k = 0; k < 5; k++) {
      const off = (k - 2) * 0.055;
      const r = 6 + puffs.rnd() * 6 - Math.abs(k - 2) * 1.6;
      puffs.add(ball(1, { at: [Math.cos(az + off) * 150, y + puffs.rnd() * 3, Math.sin(az + off) * 150], scale: [r, r * 0.55, r] }, 12), cloud);
    }
  }
  const extra = puffs.build();
  const out = new THREE.BufferGeometry();
  out.setAttribute('position', new THREE.Float32BufferAttribute(pos.concat(Array.from(extra.getAttribute('position').array)), 3));
  out.setAttribute('color', new THREE.Float32BufferAttribute(cols.concat(Array.from(extra.getAttribute('color').array)), 3));
  extra.dispose();
  return out;
}
