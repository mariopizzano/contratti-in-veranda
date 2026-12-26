import * as THREE from 'three';
import { mulberry32 } from '../materials';

/** Direzione del sole: la stessa della luce che proietta le ombre in Scene.tsx. */
export const SUN_POSITION = [13.5, 30, 18.5] as const;
const SUN = new THREE.Vector3(...SUN_POSITION).normalize();

const _c = new THREE.Color();
const _a = new THREE.Vector3();
const _b = new THREE.Vector3();
const _p = new THREE.Vector3();
const _n = new THREE.Vector3();

export type V3 = readonly [number, number, number];

/** Luce diffusa "cotta" nei colori: cielo freddo dall'alto, rimbalzo caldo dal prato, sole. */
export function bakedLight(nx: number, ny: number, nz: number): number {
  const sun = Math.max(0, nx * SUN.x + ny * SUN.y + nz * SUN.z);
  return 0.5 + 0.14 * ny + 0.62 * sun;
}

/**
 * Accumulatore di triangoli con posizione e colore già illuminato: tutto l'arredo fisso diventa poche
 * geometrie disegnate con un materiale senza luci, quindi costa pochissimo anche sui telefoni.
 */
export class Painter {
  private readonly pos: number[] = [];
  private readonly col: number[] = [];
  readonly rnd: () => number;

  constructor(seed: number) {
    this.rnd = mulberry32(seed);
  }

  get triangles(): number {
    return this.pos.length / 9;
  }

  /** Aggiunge (e libera) una geometria. `shade` scurisce verso il basso, `vary` sporca il colore. */
  add(geo: THREE.BufferGeometry, color: string, opts: { shade?: number; vary?: number; flat?: boolean } = {}): this {
    const src = geo.index ? geo.toNonIndexed() : geo;
    if (opts.flat) src.computeVertexNormals();
    const p = src.getAttribute('position');
    const n = src.getAttribute('normal');
    let lo = Infinity;
    let hi = -Infinity;
    for (let i = 0; i < p.count; i++) {
      lo = Math.min(lo, p.getY(i));
      hi = Math.max(hi, p.getY(i));
    }
    const span = Math.max(1e-3, hi - lo);
    const tint = 1 + (this.rnd() - 0.5) * (opts.vary ?? 0);
    _c.set(color);
    for (let i = 0; i < p.count; i++) {
      const y = p.getY(i);
      const k = bakedLight(n.getX(i), n.getY(i), n.getZ(i)) * tint * (1 - (opts.shade ?? 0) * (1 - (y - lo) / span));
      this.pos.push(p.getX(i), y, p.getZ(i));
      this.col.push(_c.r * k, _c.g * k, _c.b * k);
    }
    if (src !== geo) src.dispose();
    geo.dispose();
    return this;
  }

  /** Foglia o filo d'erba: rombo attorno a `at`, orientato da `dir` (asse lungo) e `normal`. */
  leaf(at: THREE.Vector3, dir: THREE.Vector3, normal: THREE.Vector3, len: number, width: number, color: THREE.Color, light: number): void {
    _a.copy(dir).normalize().multiplyScalar(len / 2);
    _b.crossVectors(normal, dir).normalize().multiplyScalar(width / 2);
    const corner = (u: number, v: number): void => {
      _p.copy(at).addScaledVector(_a, u).addScaledVector(_b, v);
      this.pos.push(_p.x, _p.y, _p.z);
      const k = light * (1 + 0.12 * u);
      this.col.push(color.r * k, color.g * k, color.b * k);
    };
    corner(-1, 0); corner(0.1, 1); corner(1, 0);
    corner(-1, 0); corner(1, 0); corner(0.1, -1);
  }

  /** Chioma: nucleo scuro irregolare e un guscio di foglie. */
  foliage(center: V3, radius: V3, leaves: number, leafSize: number, palette: readonly string[]): this {
    const core = new THREE.IcosahedronGeometry(1, 2);
    core.scale(radius[0] * 0.9, radius[1] * 0.9, radius[2] * 0.9);
    core.translate(center[0], center[1], center[2]);
    this.add(core, palette[0]!, { shade: 0.3, vary: 0.12 });
    const at = new THREE.Vector3();
    const dir = new THREE.Vector3();
    const color = new THREE.Color();
    for (let i = 0; i < leaves; i++) {
      const y = 1 - this.rnd() * 1.75;
      const a = this.rnd() * Math.PI * 2;
      const r = Math.sqrt(Math.max(0, 1 - y * y));
      _n.set(Math.cos(a) * r, y, Math.sin(a) * r);
      const out = 0.88 + this.rnd() * 0.2;
      at.set(center[0] + _n.x * radius[0] * out, center[1] + _n.y * radius[1] * out, center[2] + _n.z * radius[2] * out);
      dir.set(this.rnd() - 0.5, this.rnd() - 0.65, this.rnd() - 0.5).addScaledVector(_n, 0.25);
      const light = bakedLight(_n.x, _n.y, _n.z) * (0.85 + this.rnd() * 0.35);
      color.set(palette[1 + Math.floor(this.rnd() * (palette.length - 1))]!);
      const normal = _n.clone().addScaledVector(dir, -0.3);
      this.leaf(at, dir, normal, leafSize * (0.7 + this.rnd() * 0.7), leafSize * 0.6, color, light);
    }
    return this;
  }

  build(): THREE.BufferGeometry {
    const geo = new THREE.BufferGeometry();
    geo.setAttribute('position', new THREE.Float32BufferAttribute(this.pos, 3));
    geo.setAttribute('color', new THREE.Float32BufferAttribute(this.col, 3));
    geo.computeBoundingSphere();
    return geo;
  }
}
