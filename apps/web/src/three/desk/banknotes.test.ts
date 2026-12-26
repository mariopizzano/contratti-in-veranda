import { describe, expect, it } from 'vitest';
import type { BanknoteDef, Theme } from '@monopoly/protocol';
import { classicTheme } from '@monopoly/themes';
import {
  BANKNOTE_FALLBACK,
  BANKNOTE_VALUES,
  MAX_VISIBLE_STACKS,
  greedyBanknotes,
  resolveBanknoteDefs,
  stackHeight,
  stackVisualNotes,
  stacksValue,
  visibleBanknoteStacks,
} from './banknotes';

const defs = resolveBanknoteDefs(classicTheme);

describe('resolveBanknoteDefs', () => {
  it('restituisce i tagli del tema ordinati dal più grande al più piccolo, con i colori del tema', () => {
    const values = defs.map((d) => d.value);
    expect(values).toEqual([...values].sort((a, b) => b - a));
    for (const v of BANKNOTE_VALUES) expect(values).toContain(v);
    const theme500 = classicTheme.banknotes.find((b) => b.value === 500)!;
    expect(defs.find((d) => d.value === 500)!.color).toBe(theme500.color);
    expect(defs.find((d) => d.value === 500)!.accent).toBe(theme500.accent);
  });

  it('completa i tagli mancanti con il fallback e non lancia su temi parziali', () => {
    const partial = { banknotes: [{ value: 100, color: '#123456', accent: '' }] } as unknown as Theme;
    const out = resolveBanknoteDefs(partial);
    expect(out.map((d) => d.value).sort((a, b) => b - a)).toEqual([500, 100, 50, 20, 10, 5, 1]);
    expect(out.find((d) => d.value === 100)!.color).toBe('#123456');
    expect(out.find((d) => d.value === 100)!.accent).toBe(BANKNOTE_FALLBACK[100]!.accent);
    expect(resolveBanknoteDefs(null).length).toBeGreaterThanOrEqual(7);
  });
});

describe('greedyBanknotes', () => {
  it('usa il greedy esatto sui tagli 500/100/50/20/10/5/1', () => {
    const g = (cash: number) => greedyBanknotes(cash, defs).map((s) => [s.value, s.count]);
    expect(g(1500)).toEqual([[500, 3]]);
    expect(g(1548)).toEqual([[500, 3], [20, 2], [5, 1], [1, 3]]);
    expect(g(987)).toEqual([[500, 1], [100, 4], [50, 1], [20, 1], [10, 1], [5, 1], [1, 2]]);
    expect(g(75)).toEqual([[50, 1], [20, 1], [5, 1]]);
    expect(g(4)).toEqual([[1, 4]]);
    expect(g(0)).toEqual([]);
  });

  it('la somma delle pile è sempre uguale alla liquidità (per importi comuni)', () => {
    for (const cash of [1, 5, 18, 99, 420, 1249, 1500, 2777, 9999, 12345]) {
      const stacks = greedyBanknotes(cash, defs);
      expect(stacksValue(stacks)).toBe(cash);
      for (let i = 1; i < stacks.length; i++) expect(stacks[i]!.value).toBeLessThan(stacks[i - 1]!.value);
    }
  });

  it('accetta valori non finiti/negativi senza lanciare e usa i colori del fallback per i tagli aggiunti', () => {
    expect(greedyBanknotes(-50, defs)).toEqual([]);
    expect(greedyBanknotes(Number.NaN, defs)).toEqual([]);
    const partial: BanknoteDef[] = [{ value: 100, color: '#111111', accent: '#222222' }];
    const stacks = greedyBanknotes(387, resolveBanknoteDefs({ banknotes: partial } as unknown as Theme));
    expect(stacksValue(stacks)).toBe(387);
    expect(stacks.find((s) => s.value === 100)!.color).toBe('#111111');
    expect(stacks.find((s) => s.value === 1)!.color).toBe(BANKNOTE_FALLBACK[1]!.color);
  });
});

describe('visibleBanknoteStacks', () => {
  it('limita il numero di pile visive scartando i tagli più piccoli', () => {
    const all = greedyBanknotes(987, defs);
    expect(all.length).toBeGreaterThan(MAX_VISIBLE_STACKS);
    const vis = visibleBanknoteStacks(987, defs);
    expect(vis.length).toBe(MAX_VISIBLE_STACKS);
    expect(vis.map((s) => s.value)).toEqual([500, 100, 50, 20, 10]);
    expect(stacksValue(vis)).toBeLessThanOrEqual(987);
    expect(visibleBanknoteStacks(1500, defs).map((s) => [s.value, s.count])).toEqual([[500, 3]]);
    expect(visibleBanknoteStacks(0, defs)).toEqual([]);
    expect(visibleBanknoteStacks(1500, defs, 2).length).toBe(1);
    expect(visibleBanknoteStacks(1500, defs, 0)).toEqual([]);
  });
});

describe('stackHeight / stackVisualNotes', () => {
  it('cresce in modo monotono con il numero di banconote e ha un tetto', () => {
    const h = (n: number) => stackHeight(n);
    expect(h(0)).toBe(0);
    expect(h(1)).toBeGreaterThan(0);
    expect(h(5)).toBeGreaterThan(h(1));
    expect(h(20)).toBeGreaterThan(h(5));
    expect(h(10000)).toBeLessThanOrEqual(0.23);
    expect(h(10000)).toBeCloseTo(0.23, 5);
    expect(stackVisualNotes(0)).toBe(1);
    expect(stackVisualNotes(3)).toBe(3);
    expect(stackVisualNotes(500)).toBeLessThanOrEqual(14);
  });
});
