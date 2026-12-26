import { describe, expect, it } from 'vitest';
import { TOKEN_IDS } from '@monopoly/protocol';
import {
  MOTION_STYLE,
  isGlider,
  motionPose,
  pathYaw,
  travelProgress,
  turnToward,
  type MotionStyle,
} from './token-motion';

const STYLES: MotionStyle[] = TOKEN_IDS.map((id) => MOTION_STYLE[id]);

describe('token-motion', () => {
  it('assegna uno stile a ogni TokenId e gli otto stili sono tutti diversi', () => {
    expect(TOKEN_IDS).toHaveLength(8);
    for (const id of TOKEN_IDS) {
      expect(MOTION_STYLE[id], id).toBeTruthy();
    }
    expect(new Set(STYLES).size).toBe(8);
  });

  it('travelProgress va da 0 a 1 e non decresce, per ogni stile', () => {
    for (const style of STYLES) {
      expect(travelProgress(style, 0)).toBe(0);
      expect(travelProgress(style, 1)).toBe(1);
      let prev = -Infinity;
      for (let i = 0; i <= 100; i++) {
        const p = travelProgress(style, i / 100);
        expect(Number.isFinite(p)).toBe(true);
        expect(p, `${style} at ${i / 100}`).toBeGreaterThanOrEqual(prev - 1e-12);
        prev = p;
      }
    }
  });

  it('motionPose: chi salta parte e arriva a terra; tutti i valori sono finiti, y >= 0, stretch > 0', () => {
    for (const style of STYLES) {
      for (const step of [0, 1, 2, 3]) {
        for (const speed of [0, 0.5, 1]) {
          for (let i = 0; i <= 20; i++) {
            const u = i / 20;
            const pose = motionPose(style, u, step, speed);
            for (const [name, value] of Object.entries(pose)) {
              expect(Number.isFinite(value), `${style} ${name} at u=${u} step=${step} speed=${speed}`).toBe(true);
            }
            expect(pose.y, `${style} y at u=${u}`).toBeGreaterThanOrEqual(-1e-9);
            expect(pose.stretch, `${style} stretch at u=${u}`).toBeGreaterThan(0);
          }
          if (!isGlider(style)) {
            expect(motionPose(style, 0, step, speed).y, `${style} u=0 y`).toBeCloseTo(0, 9);
            expect(motionPose(style, 1, step, speed).y, `${style} u=1 y`).toBeCloseTo(0, 9);
          }
        }
      }
    }
  });

  it('con speed 0 chi scivola ha y, pitch, roll e yaw nulli', () => {
    for (const style of STYLES.filter(isGlider)) {
      for (const step of [0, 1, 2, 3]) {
        for (let i = 0; i <= 20; i++) {
          const u = i / 20;
          const pose = motionPose(style, u, step, 0);
          expect(pose.y, `${style} y at u=${u}`).toBeCloseTo(0, 9);
          expect(pose.pitch, `${style} pitch at u=${u}`).toBeCloseTo(0, 9);
          expect(pose.roll, `${style} roll at u=${u}`).toBeCloseTo(0, 9);
          expect(pose.yaw, `${style} yaw at u=${u}`).toBeCloseTo(0, 9);
        }
      }
    }
  });

  it('turnToward sceglie sempre la via più corta, anche a cavallo di ±PI', () => {
    const pairs: Array<[number, number]> = [
      [0, Math.PI / 2],
      [0, -Math.PI / 2],
      [0, Math.PI * 1.5],
      [0, -Math.PI * 1.5],
      [Math.PI - 0.1, -Math.PI + 0.1],
      [-Math.PI + 0.1, Math.PI - 0.1],
      [3, -3],
      [-3, 3],
      [-Math.PI / 2, Math.PI / 2 + 2 * Math.PI],
    ];
    const minDelta = (from: number, to: number): number => Math.atan2(Math.sin(to - from), Math.cos(to - from));
    for (const [from, to] of pairs) {
      const expectedDelta = minDelta(from, to);
      for (const t of [0, 0.25, 0.5, 0.75, 1]) {
        const value = turnToward(from, to, t);
        const delta = minDelta(from, value);
        expect(delta, `from=${from} to=${to} t=${t}`).toBeCloseTo(expectedDelta * t, 9);
        expect(Math.abs(delta), `from=${from} to=${to} t=${t}`).toBeLessThanOrEqual(Math.PI + 1e-9);
      }
    }
  });

  it('pathYaw è continua su una curva di 90 gradi', () => {
    const headings = [0, 0, Math.PI / 2, Math.PI / 2];
    let prev: number | null = null;
    for (let step = 0; step < headings.length; step++) {
      for (let i = 0; i <= 50; i++) {
        const u = i === 50 ? 1 : i * 0.02;
        const yaw = pathYaw(headings, step, u);
        expect(Number.isFinite(yaw)).toBe(true);
        if (prev !== null) {
          const diff = Math.atan2(Math.sin(yaw - prev), Math.cos(yaw - prev));
          expect(Math.abs(diff), `step=${step} u=${u} diff=${diff}`).toBeLessThan(0.35);
        }
        prev = yaw;
      }
    }
  });
});
