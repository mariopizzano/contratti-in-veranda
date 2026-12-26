/**
 * A7d — Mazzette di banconote 3D: calcolo greedy dei tagli (puro, testabile in Node).
 *
 * I colori vengono da `theme.banknotes`; se un taglio standard manca nel tema si usa un
 * fallback locale così qualunque importo resta rappresentabile.
 */
import type { BanknoteDef, Theme } from '@monopoly/protocol';

/** Tagli standard in ordine decrescente. */
export const BANKNOTE_VALUES = [500, 100, 50, 20, 10, 5, 1] as const;

/** Colori di riserva per i tagli standard (usati solo se il tema non li definisce). */
export const BANKNOTE_FALLBACK: Record<number, { color: string; accent: string }> = {
  500: { color: '#f3bf73', accent: '#7a4410' },
  100: { color: '#e8d3a0', accent: '#6f5320' },
  50: { color: '#cdb0e6', accent: '#5b357f' },
  20: { color: '#a8d5a2', accent: '#2f6a3c' },
  10: { color: '#a9d6ee', accent: '#2d6384' },
  5: { color: '#f4b6c8', accent: '#9c365c' },
  1: { color: '#f5f0e6', accent: '#7a6c52' },
};

const NEUTRAL = { color: '#8d9488', accent: '#2b2b2b' };

export interface BanknoteStack {
  value: number;
  count: number;
  color: string;
  accent: string;
}

/** Numero massimo di pile mostrate accanto a una plancia (limite visivo). */
export const MAX_VISIBLE_STACKS = 5;

/**
 * Tagli del tema ordinati dal più grande al più piccolo, completati con i tagli standard mancanti.
 * Accetta anche temi parziali o malformati (mai lancia).
 */
export function resolveBanknoteDefs(theme: Pick<Theme, 'banknotes'> | null | undefined): BanknoteDef[] {
  const byValue = new Map<number, BanknoteDef>();
  const raw = Array.isArray(theme?.banknotes) ? theme!.banknotes : [];
  for (const d of raw) {
    if (!d || typeof d.value !== 'number' || !Number.isFinite(d.value) || d.value <= 0) continue;
    const value = Math.trunc(d.value);
    if (value <= 0 || byValue.has(value)) continue;
    const fb = BANKNOTE_FALLBACK[value] ?? NEUTRAL;
    byValue.set(value, {
      value,
      color: typeof d.color === 'string' && d.color ? d.color : fb.color,
      accent: typeof d.accent === 'string' && d.accent ? d.accent : fb.accent,
    });
  }
  for (const value of BANKNOTE_VALUES) {
    if (byValue.has(value)) continue;
    const fb = BANKNOTE_FALLBACK[value] ?? NEUTRAL;
    byValue.set(value, { value, color: fb.color, accent: fb.accent });
  }
  return [...byValue.values()].sort((a, b) => b.value - a.value);
}

/** Scomposizione greedy esatta di `cash` nei tagli disponibili (dal più grande al più piccolo). */
export function greedyBanknotes(cash: number, defs: ReadonlyArray<BanknoteDef>): BanknoteStack[] {
  let rem = Math.max(0, Math.floor(Number.isFinite(cash) ? cash : 0));
  const sorted = [...defs]
    .filter((d) => d && Number.isFinite(d.value) && d.value > 0)
    .map((d) => ({ ...d, value: Math.trunc(d.value) }))
    .filter((d) => d.value > 0)
    .sort((a, b) => b.value - a.value);
  const out: BanknoteStack[] = [];
  for (const d of sorted) {
    const count = Math.floor(rem / d.value);
    if (count <= 0) continue;
    const fb = BANKNOTE_FALLBACK[d.value] ?? NEUTRAL;
    out.push({
      value: d.value,
      count,
      color: d.color || fb.color,
      accent: d.accent || fb.accent,
    });
    rem -= count * d.value;
  }
  return out;
}

/**
 * Pile effettivamente mostrate accanto alla plancia: greedy esatto, poi al massimo `maxStacks`
 * pile (si scartano i tagli più piccoli, valore trascurabile) per non affollare il tavolo.
 */
export function visibleBanknoteStacks(cash: number, defs: ReadonlyArray<BanknoteDef>, maxStacks = MAX_VISIBLE_STACKS): BanknoteStack[] {
  const all = greedyBanknotes(cash, defs);
  const cap = Math.max(0, Math.trunc(maxStacks));
  return all.slice(0, cap);
}

/** Somma delle banconote rappresentate (per test/verifiche). */
export function stacksValue(stacks: ReadonlyArray<BanknoteStack>): number {
  return stacks.reduce((sum, s) => sum + s.value * s.count, 0);
}

/** Altezza 3D di una pila di `count` banconote (cresce sublineare, con tetto). */
export function stackHeight(count: number, maxHeight = 0.23): number {
  const n = Math.max(0, Math.trunc(Number.isFinite(count) ? count : 0));
  if (n <= 0) return 0;
  return Math.min(maxHeight, 0.042 + 0.03 * Math.sqrt(n));
}

/** Numero di banconote disegnate nella pila (solo estetica: non influenza il valore). */
export function stackVisualNotes(count: number, cap = 14): number {
  const n = Math.max(1, Math.trunc(Number.isFinite(count) ? count : 1));
  return Math.min(cap, n);
}
