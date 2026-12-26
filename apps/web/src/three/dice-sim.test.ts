import { describe, expect, it } from 'vitest';
import * as THREE from 'three';
import { planThrow, topAxis, type DiceThrow, type PlannedThrow } from './dice-sim';
import { DIE_RADIUS, DIE_SIZE } from './dice-shape';

const ENDS: readonly [{ x: number; z: number }, { x: number; z: number }] = [
  { x: -0.68, z: 3.75 },
  { x: 0.68, z: 3.6 },
];
const HEADING = 0.5;
const SEEDS = Array.from({ length: 40 }, (_, i) => i + 1);

const planned: Array<{ seed: number; plan: PlannedThrow | null }> = SEEDS.map((seed) => ({
  seed,
  plan: planThrow(seed, DIE_SIZE, DIE_RADIUS, ENDS, HEADING),
}));

function requirePlan(plan: PlannedThrow | null, seed: number): PlannedThrow {
  if (!plan) throw new Error(`planThrow ha restituito null per il seme ${seed}`);
  return plan;
}

/** Ricostruisce la posizione nel mondo con la stessa trasformazione usata da planThrow. */
function worldPosition(
  dice: DiceThrow,
  end: { x: number; z: number },
  t: number,
  out: THREE.Vector3,
  quat: THREE.Quaternion,
): THREE.Vector3 {
  dice.sample(t, out, quat);
  const x = out.x - dice.end.x;
  const z = out.z - dice.end.z;
  const cos = Math.cos(HEADING);
  const sin = Math.sin(HEADING);
  out.set(end.x + x * cos + z * sin, out.y, end.z - x * sin + z * cos);
  return out;
}

describe('dice-sim', () => {
  it('planThrow riesce per 40 semi con durata tra 0.75 e 1.45', () => {
    for (const { seed, plan } of planned) {
      expect(plan, `seme ${seed}`).not.toBeNull();
      expect(plan!.duration, `seme ${seed}`).toBeGreaterThanOrEqual(0.75);
      expect(plan!.duration, `seme ${seed}`).toBeLessThanOrEqual(1.45);
      for (const dice of plan!.throws) {
        expect(dice.duration, `seme ${seed}`).toBeGreaterThanOrEqual(0.75);
        expect(dice.duration, `seme ${seed}`).toBeLessThanOrEqual(1.45);
      }
    }
  });

  it('ogni dado finisce piatto e a quota zero, e durante il volo non scende sotto -0.12', () => {
    const pos = new THREE.Vector3();
    const quat = new THREE.Quaternion();
    for (const { seed, plan } of planned) {
      const p = requirePlan(plan, seed);
      for (const dice of p.throws) {
        dice.sample(dice.duration, pos, quat);
        expect(topAxis(quat).flatness, `seme ${seed} flatness`).toBeGreaterThan(0.995);
        expect(Math.abs(pos.y), `seme ${seed} quota finale`).toBeLessThan(0.02);

        const steps = Math.ceil(dice.duration / 0.01);
        for (let i = 0; i <= steps; i++) {
          const t = Math.min(dice.duration, i * 0.01);
          dice.sample(t, pos, quat);
          expect(pos.y, `seme ${seed} t=${t}`).toBeGreaterThanOrEqual(-0.12);
        }
      }
    }
  });

  it('è deterministico: stesso seme, stesso risultato', () => {
    const seed = 123;
    const a = planThrow(seed, DIE_SIZE, DIE_RADIUS, ENDS, HEADING);
    const b = planThrow(seed, DIE_SIZE, DIE_RADIUS, ENDS, HEADING);
    expect(a).not.toBeNull();
    expect(b).not.toBeNull();
    expect(a!.duration).toBe(b!.duration);
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const qa = new THREE.Quaternion();
    const qb = new THREE.Quaternion();
    for (let i = 0; i < 2; i++) {
      const da = a!.throws[i]!;
      const db = b!.throws[i]!;
      expect(da.duration).toBe(db.duration);
      expect(da.end).toEqual(db.end);
      expect(da.hits).toEqual(db.hits);
      for (let k = 0; k <= 20; k++) {
        const t = (da.duration * k) / 20;
        da.sample(t, pa, qa);
        db.sample(t, pb, qb);
        expect(pa.equals(pb), `dado ${i} t=${t}`).toBe(true);
        expect(qa.equals(qb), `dado ${i} t=${t}`).toBe(true);
      }
    }
  });

  it('i due dadi non si avvicinano mai a meno di DIE_SIZE', () => {
    const pa = new THREE.Vector3();
    const pb = new THREE.Vector3();
    const q = new THREE.Quaternion();
    for (const { seed, plan } of planned) {
      const p = requirePlan(plan, seed);
      const [a, b] = p.throws;
      const steps = Math.ceil(p.duration / 0.01);
      for (let i = 0; i <= steps; i++) {
        const t = Math.min(p.duration, i * 0.01);
        worldPosition(a, ENDS[0], t, pa, q);
        worldPosition(b, ENDS[1], t, pb, q);
        expect(pa.distanceTo(pb), `seme ${seed} t=${t}`).toBeGreaterThanOrEqual(DIE_SIZE);
      }
    }
  });

  it('con una strada massima dopo il primo urto trova sempre un lancio che la rispetta', () => {
    for (const seed of SEEDS) {
      const plan = requirePlan(planThrow(seed, DIE_SIZE, DIE_RADIUS, ENDS, Math.PI / 2, 2.5), seed);
      for (const d of plan.throws) {
        const hit = d.hits[0]!;
        expect(Math.hypot(d.end.x - hit.x, d.end.z - hit.z), `seme ${seed}`).toBeLessThanOrEqual(2.5);
      }
    }
  });
});
