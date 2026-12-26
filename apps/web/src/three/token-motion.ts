import type { TokenId } from '@monopoly/protocol';
import { spaceCenter } from './geometry';

/** Come si muove ogni pedina: funzioni pure, usate dal controller fotogramma per fotogramma. */

export type MotionStyle = 'tumble' | 'drive' | 'trot' | 'sail' | 'stomp' | 'spin' | 'slide' | 'push';

export const MOTION_STYLE: Record<TokenId, MotionStyle> = {
  tophat: 'tumble',
  car: 'drive',
  dog: 'trot',
  ship: 'sail',
  boot: 'stomp',
  thimble: 'spin',
  iron: 'slide',
  wheelbarrow: 'push',
};

/** Chi scivola accelera e frena sull'intero tragitto; chi salta tiene il ritmo casella per casella. */
const GLIDERS: ReadonlySet<MotionStyle> = new Set<MotionStyle>(['drive', 'sail', 'slide', 'push']);

export function isGlider(style: MotionStyle): boolean {
  return GLIDERS.has(style);
}

/** Avanzamento 0..1 lungo il tragitto, con partenza e frenata morbide per chi scivola. */
export function travelProgress(style: MotionStyle, t: number): number {
  const x = Math.max(0, Math.min(1, t));
  if (!isGlider(style)) return x;
  return x * x * (3 - 2 * x);
}

export interface MotionPose {
  /** Altezza sopra il tabellone. */
  y: number;
  /** Beccheggio: positivo = muso in su. */
  pitch: number;
  /** Rollio attorno all'asse di marcia. */
  roll: number;
  /** Rotazione aggiuntiva attorno alla verticale. */
  yaw: number;
  /** Altezza relativa: < 1 schiacciata, > 1 allungata. */
  stretch: number;
}

/**
 * Posa a metà strada tra due caselle.
 * @param u avanzamento 0..1 nella casella corrente
 * @param step indice della casella corrente
 * @param speed 0..1, velocità istantanea relativa (0 da fermo): smorza gli effetti di marcia
 */
export function motionPose(style: MotionStyle, u: number, step: number, speed = 1): MotionPose {
  const arc = Math.sin(Math.PI * u);
  const wave = Math.sin(Math.PI * 2 * (step + u));
  const side = step % 2 === 0 ? 1 : -1;
  switch (style) {
    case 'drive':
      return { y: 0.012 * Math.abs(wave) * speed, pitch: 0.05 * speed, roll: 0.035 * wave * speed, yaw: 0, stretch: 1 };
    case 'sail':
      return { y: 0.07 * speed + 0.03 * wave * speed, pitch: 0.13 * wave * speed, roll: 0.11 * Math.sin(Math.PI * (step + u)) * speed, yaw: 0, stretch: 1 };
    case 'slide':
      return { y: 0, pitch: 0, roll: 0, yaw: 0.2 * Math.sin(Math.PI * (step + u)) * speed, stretch: 1 };
    case 'push':
      return { y: 0.014 * Math.abs(wave) * speed, pitch: -0.22 * speed, roll: 0.05 * wave * speed, yaw: 0, stretch: 1 };
    case 'trot':
      return { y: 0.3 * arc, pitch: 0.42 * Math.cos(Math.PI * u) * arc, roll: 0, yaw: 0, stretch: 1 + 0.08 * arc };
    case 'stomp': {
      // sale piano, resta su e pesta forte
      const lift = u < 0.7 ? Math.sin((Math.PI / 2) * (u / 0.7)) : 1 - Math.pow((u - 0.7) / 0.3, 2);
      return { y: 0.34 * lift, pitch: 0.38 * lift * (1 - u), roll: 0.12 * side * lift, yaw: 0, stretch: 1 };
    }
    case 'spin':
      return { y: 0.36 * arc, pitch: 0, roll: 0, yaw: Math.PI * 2 * u, stretch: 1 + 0.1 * arc };
    case 'tumble':
      return { y: 0.56 * arc, pitch: -Math.PI * 2 * (u * u * (3 - 2 * u)), roll: 0, yaw: 0, stretch: 1 };
  }
}

/** Orientamento (rotazione Y) di un modello con il muso su +X che guarda nella direzione data. */
export function headingYaw(dx: number, dz: number): number {
  return Math.atan2(-dz, dx);
}

export function turnToward(from: number, to: number, t: number): number {
  let d = (to - from) % (Math.PI * 2);
  if (d > Math.PI) d -= Math.PI * 2;
  if (d < -Math.PI) d += Math.PI * 2;
  return from + d * t;
}

/** A riposo la pedina mostra il fianco alla camera, girata verso il senso di marcia. */
export function restYaw(space: number): number {
  const a = spaceCenter(space);
  const b = spaceCenter((space + 1) % 40);
  const dx = b.x - a.x;
  const goesLeft = Math.abs(dx) > 0.01 ? dx < 0 : a.x > 0;
  return goesLeft ? Math.PI + 0.3 : -0.3;
}

/** Orientamento lungo il tragitto: curva morbida tra la direzione di una casella e la successiva. */
export function pathYaw(headings: readonly number[], step: number, u: number): number {
  const here = headings[step] ?? 0;
  const SPAN = 0.35;
  if (u > 1 - SPAN && step + 1 < headings.length) {
    return turnToward(here, headings[step + 1]!, (u - (1 - SPAN)) / (2 * SPAN));
  }
  if (u < SPAN && step > 0) {
    return turnToward(headings[step - 1]!, here, 0.5 + u / (2 * SPAN));
  }
  return here;
}
