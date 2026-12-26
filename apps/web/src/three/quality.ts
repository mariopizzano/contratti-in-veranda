import type { QualityLevel } from '@monopoly/protocol';

/** Pure quality resolution helpers (no three.js / React imports). */

export type { QualityLevel };
export type QualityChoice = 'auto' | QualityLevel;

export interface QualityEnv {
  cores: number;
  width: number;
  height: number;
  dpr: number;
  coarsePointer: boolean;
}

export function detectQuality(env: QualityEnv): QualityLevel {
  let score = 0;
  if (env.cores >= 8) score += 2;
  else if (env.cores >= 4) score += 1;

  if (env.width >= 1400) score += 2;
  else if (env.width >= 900) score += 1;

  if (env.dpr >= 1.5) score += 1;
  if (env.coarsePointer) score -= 2;

  if (score <= 1) return 'low';
  if (score <= 3) return 'medium';
  return 'high';
}

export interface QualitySettings {
  /** Canvas dpr range [min, max]. */
  dpr: [number, number];
  /** Real-time shadow map from the key light (ContactShadows / blob shadows always stay on). */
  shadows: boolean;
  shadowMapSize: number;
  contactResolution: number;
  /** Multiplier for particle counts (dust, confetti, banknotes). */
  particles: number;
  /** Board texture resolution: 'hd' = 4096 canvas, 'sd' = mobile 2048 canvas. */
  boardTexture: 'hd' | 'sd';
  anisotropy: number;
}

export const QUALITY_SETTINGS: Record<QualityLevel, QualitySettings> = {
  low: {
    dpr: [1, 1.25],
    shadows: false,
    shadowMapSize: 512,
    contactResolution: 256,
    particles: 0.4,
    boardTexture: 'sd',
    anisotropy: 2,
  },
  medium: {
    dpr: [1, 1.5],
    shadows: true,
    shadowMapSize: 1024,
    contactResolution: 512,
    particles: 0.7,
    boardTexture: 'sd',
    anisotropy: 4,
  },
  high: {
    dpr: [1, 2],
    shadows: true,
    shadowMapSize: 2048,
    contactResolution: 1024,
    particles: 1,
    boardTexture: 'hd',
    anisotropy: 8,
  },
};

export function resolveQuality(choice: QualityChoice, env: QualityEnv): QualityLevel {
  return choice === 'auto' ? detectQuality(env) : choice;
}

export function readQualityEnv(): QualityEnv {
  const nav = typeof navigator !== 'undefined' ? navigator : undefined;
  const win = typeof window !== 'undefined' ? window : undefined;
  const cores = typeof nav?.hardwareConcurrency === 'number' && nav.hardwareConcurrency > 0 ? nav.hardwareConcurrency : 4;
  const width = win?.innerWidth ?? 1280;
  const height = win?.innerHeight ?? 800;
  const dpr = win?.devicePixelRatio ?? 1;
  let coarsePointer = false;
  try {
    coarsePointer = typeof win?.matchMedia === 'function' && win.matchMedia('(pointer: coarse)').matches;
  } catch {
    coarsePointer = false;
  }
  return { cores, width, height, dpr, coarsePointer };
}
