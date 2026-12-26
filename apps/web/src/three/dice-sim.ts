import * as THREE from 'three';
import { mulberry32 } from './materials';

/**
 * Lancio di un dado con una piccola simulazione rigida (gravità, urti e attrito sugli 8 spigoli).
 * Il risultato lo decide sempre il server: la simulazione produce solo il moto; chi la usa ruota il
 * dado di partenza (una simmetria del cubo) in modo che in cima finisca il valore già estratto.
 *
 * Il moto è lungo +X a partire dall'origine; quota 0 = centro del dado appoggiato.
 */
export interface DiceThrow {
  /** Durata in secondi, dal rilascio alla quiete. */
  duration: number;
  /** Spostamento orizzontale totale. */
  end: { x: number; z: number };
  /** Istanti (s) degli urti più forti, per polvere. */
  hits: Array<{ t: number; x: number; z: number }>;
  sample(t: number, pos: THREE.Vector3, quat: THREE.Quaternion): void;
}

const STEP = 1 / 480;
const EVERY = 4;
const FRAME = STEP * EVERY;
const MAX_T = 2.4;
const GRAVITY = 30;
const RESTITUTION = 0.36;
const FRICTION = 0.42;

export function simulateThrow(seed: number, size: number, corner: number): DiceThrow | null {
  const rnd = mulberry32(seed >>> 0);
  const half = size / 2;
  const arm = half - corner;
  const invI = 6 / (size * size);
  const p = new THREE.Vector3(0, 1.7, 0);
  const v = new THREE.Vector3(5.2 + rnd() * 1.4, 0.4 + rnd() * 1.2, (rnd() - 0.5) * 0.9);
  const w = new THREE.Vector3((rnd() - 0.5) * 16, (rnd() - 0.5) * 10, -(9 + rnd() * 9));
  const q = new THREE.Quaternion().setFromEuler(new THREE.Euler(rnd() * 6.28, rnd() * 6.28, rnd() * 6.28));

  const corners: THREE.Vector3[] = [];
  for (const x of [-arm, arm]) for (const y of [-arm, arm]) for (const z of [-arm, arm]) corners.push(new THREE.Vector3(x, y, z));

  const r = new THREE.Vector3();
  const vel = new THREE.Vector3();
  const imp = new THREE.Vector3();
  const tmp = new THREE.Vector3();
  const dq = new THREE.Quaternion();
  const up = new THREE.Vector3(0, 1, 0);

  const frames: number[] = [];
  const hits: DiceThrow['hits'] = [];
  const record = (): void => void frames.push(p.x, p.y, p.z, q.x, q.y, q.z, q.w);
  record();

  const effMass = (axis: THREE.Vector3): number => 1 / (1 + invI * tmp.crossVectors(r, axis).lengthSq());
  const push = (): void => {
    v.add(imp);
    w.addScaledVector(tmp.crossVectors(r, imp), invI);
  };

  let still = 0;
  let t = 0;
  for (let n = 1; t < MAX_T; n++) {
    t += STEP;
    v.y -= GRAVITY * STEP;
    p.addScaledVector(v, STEP);
    const wl = w.length();
    if (wl > 1e-6) {
      dq.setFromAxisAngle(tmp.copy(w).divideScalar(wl), wl * STEP);
      q.premultiply(dq).normalize();
    }
    let deepest = 0;
    let touching = 0;
    let hardest = 0;
    for (const c of corners) {
      r.copy(c).applyQuaternion(q);
      const gap = p.y + half + r.y - corner;
      if (gap > 0.002) continue;
      touching++;
      if (gap < deepest) deepest = gap;
      r.y -= corner;
      vel.crossVectors(w, r).add(v);
      const vn = vel.y;
      if (vn < 0) {
        const bounce = vn < -0.9 ? RESTITUTION : 0;
        const jn = -(1 + bounce) * vn * effMass(up);
        imp.set(0, jn, 0);
        push();
        hardest = Math.max(hardest, jn);
        // attrito: ferma lo strisciamento, entro il cono di Coulomb
        vel.crossVectors(w, r).add(v);
        vel.y = 0;
        const slip = vel.length();
        if (slip > 1e-5) {
          const dir = vel.divideScalar(slip).clone();
          const jt = Math.min(slip * effMass(dir), FRICTION * jn);
          imp.copy(dir).multiplyScalar(-jt);
          push();
        }
      }
    }
    if (deepest < 0) p.y -= deepest * 0.6;
    if (touching > 0) {
      v.multiplyScalar(1 - 0.8 * STEP);
      w.multiplyScalar(1 - 1.6 * STEP);
    }
    const last = hits[hits.length - 1];
    if (hardest > 1.1 && (!last || t - last.t > 0.12)) hits.push({ t, x: p.x, z: p.z });
    if (n % EVERY === 0) record();
    still = touching >= 3 && v.lengthSq() < 0.012 && w.lengthSq() < 0.08 ? still + 1 : 0;
    if (still > 16) break;
  }
  if (still <= 16) return null;

  const count = frames.length / 7;
  const duration = (count - 1) * FRAME;
  const last = (count - 1) * 7;
  const qa = new THREE.Quaternion();
  const qb = new THREE.Quaternion();
  return {
    duration,
    end: { x: frames[last]!, z: frames[last + 2]! },
    hits,
    sample(time, pos, quat) {
      const f = Math.max(0, Math.min(count - 1, time / FRAME));
      const i = Math.min(count - 2, Math.floor(f)) * 7;
      const k = f - i / 7;
      const g = (o: number): number => frames[i + o]! + (frames[i + 7 + o]! - frames[i + o]!) * k;
      pos.set(g(0), g(1), g(2));
      qa.fromArray(frames, i + 3);
      qb.fromArray(frames, i + 10);
      quat.slerpQuaternions(qa, qb, k);
    },
  };
}

const AXES = [
  new THREE.Vector3(1, 0, 0), new THREE.Vector3(-1, 0, 0), new THREE.Vector3(0, 1, 0),
  new THREE.Vector3(0, -1, 0), new THREE.Vector3(0, 0, 1), new THREE.Vector3(0, 0, -1),
];
const UP = new THREE.Vector3(0, 1, 0);

/** Asse locale del cubo rivolto verso l'alto e quanto è allineato (1 = perfettamente piatto). */
export function topAxis(q: THREE.Quaternion): { axis: THREE.Vector3; flatness: number } {
  const local = UP.clone().applyQuaternion(q.clone().invert());
  let best = AXES[0]!;
  for (const a of AXES) if (a.dot(local) > best.dot(local)) best = a;
  return { axis: best, flatness: best.dot(local) };
}

export interface PlannedThrow {
  throws: [DiceThrow, DiceThrow];
  duration: number;
}

/**
 * Sceglie due lanci validi (piatti, di durata simile) i cui dadi non si attraversano, dati i punti di
 * arrivo e la direzione. Deterministico per seme.
 */
export function planThrow(
  seed: number,
  size: number,
  corner: number,
  ends: readonly [{ x: number; z: number }, { x: number; z: number }],
  heading: number,
  /** Strada massima fra il primo urto e l'arresto. */
  maxRun = Infinity,
): PlannedThrow | null {
  const good: DiceThrow[] = [];
  const pa = new THREE.Vector3();
  const pb = new THREE.Vector3();
  const q = new THREE.Quaternion();
  const cos = Math.cos(heading);
  const sin = Math.sin(heading);
  const world = (d: DiceThrow, e: { x: number; z: number }, t: number, out: THREE.Vector3): void => {
    d.sample(t, out, q);
    const x = out.x - d.end.x;
    const z = out.z - d.end.z;
    out.set(e.x + x * cos + z * sin, out.y, e.z - x * sin + z * cos);
  };
  for (let i = 0; i < 90; i++) {
    const d = simulateThrow(seed * 7919 + i * 104729 + 17, size, corner);
    if (!d || d.duration < 0.75 || d.duration > 1.45) continue;
    const first = d.hits[0];
    if (first && Math.hypot(d.end.x - first.x, d.end.z - first.z) > maxRun) continue;
    d.sample(d.duration, pa, q);
    if (topAxis(q).flatness < 0.995) continue;
    for (const other of good) {
      const T = Math.max(d.duration, other.duration);
      let min = Infinity;
      for (let t = 0; t <= T; t += 0.02) {
        world(other, ends[0], t, pa);
        world(d, ends[1], t, pb);
        min = Math.min(min, pa.distanceTo(pb));
      }
      if (min > size * 1.2) return { throws: [other, d], duration: T };
    }
    good.push(d);
  }
  return null;
}
