/**
 * PRNG deterministico mulberry32.
 * `state.rngState` è l'unico stato casuale del motore: nessun Math.random / Date.now.
 */

export interface RngStep {
  /** valore uniforme in [0, 1) */
  value: number;
  /** nuovo stato del PRNG (uint32) */
  state: number;
}

/** Hash FNV-1a 32-bit con avalanche finale: converte il seed stringa in uno stato uint32. */
export function hashSeed(seed: string): number {
  let h = 2166136261 >>> 0;
  for (let i = 0; i < seed.length; i++) {
    h ^= seed.charCodeAt(i);
    h = Math.imul(h, 16777619);
  }
  h ^= h >>> 16;
  h = Math.imul(h, 0x85ebca6b);
  h ^= h >>> 13;
  h = Math.imul(h, 0xc2b2ae35);
  h ^= h >>> 16;
  return h >>> 0;
}

/** Un passo di mulberry32: dato lo stato corrente restituisce valore e nuovo stato. */
export function nextRandom(state: number): RngStep {
  const s = (state + 0x6d2b79f5) >>> 0;
  let r = s;
  r = Math.imul(r ^ (r >>> 15), r | 1);
  r ^= r + Math.imul(r ^ (r >>> 7), r | 61);
  const value = ((r ^ (r >>> 14)) >>> 0) / 4294967296;
  return { value, state: s };
}

/** Un tiro di dado (1..6) consumando un passo del PRNG. */
export function nextDie(state: number): { die: number; state: number } {
  const step = nextRandom(state);
  return { die: 1 + Math.floor(step.value * 6), state: step.state };
}

/** Indice casuale in [0, length) consumando un passo del PRNG. */
export function randomIndex(state: number, length: number): { index: number; state: number } {
  const step = nextRandom(state);
  const index = Math.min(length - 1, Math.floor(step.value * length));
  return { index, state: step.state };
}

/** Fisher-Yates deterministico (copia l'array, non lo muta). */
export function shuffleWithRng<T>(items: readonly T[], state: number): { items: T[]; state: number } {
  const arr = [...items];
  let s = state >>> 0;
  for (let i = arr.length - 1; i > 0; i--) {
    const step = nextRandom(s);
    s = step.state;
    const j = Math.floor(step.value * (i + 1));
    const tmp = arr[i];
    arr[i] = arr[j];
    arr[j] = tmp;
  }
  return { items: arr, state: s };
}
