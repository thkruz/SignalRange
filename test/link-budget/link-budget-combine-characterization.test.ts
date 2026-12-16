import { LinkBudgetManager } from '@app/link-budget/link-budget-manager';
import { describe, expect, it } from 'vitest';

/**
 * The combination as it was before it delegated its finite sum to rftk (slice 3 of the rftk adoption).
 * Kept here so the delegation is held to the old values, including the non-finite terms rftk does not accept.
 */
function combineBefore(...termsDb: number[]): number {
  let inv = 0;
  for (const t of termsDb) {
    if (Number.isNaN(t)) {
      return Number.NaN;
    }
    if (t === Number.NEGATIVE_INFINITY) {
      return Number.NEGATIVE_INFINITY;
    }
    if (Number.isFinite(t)) {
      inv += 10 ** (-t / 10);
    }
  }

  return inv > 0 ? -10 * Math.log10(inv) : Number.POSITIVE_INFINITY;
}

const VALUES = [-400, -60, -12.5, -3, 0, 0.001, 3.0103, 9.99, 15, 20, 31.7, 60, 120, 400, 4000, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN];

describe('LinkBudgetManager.combineCnDb characterization (rftk adoption 3)', () => {
  it('matches the earlier arithmetic bit for bit over one, two and three terms', () => {
    let cases = 0;
    for (const a of VALUES) {
      expect(LinkBudgetManager.combineCnDb(a)).toBe(combineBefore(a));
      for (const b of VALUES) {
        expect(LinkBudgetManager.combineCnDb(a, b)).toBe(combineBefore(a, b));
        for (const c of VALUES) {
          expect(LinkBudgetManager.combineCnDb(a, b, c)).toBe(combineBefore(a, b, c));
          cases++;
        }
      }
    }
    expect(cases).toBe(VALUES.length ** 3);
  });

  it('keeps the non-finite rules: no terms and absent impairments are unlimited, NaN and -Infinity propagate', () => {
    expect(LinkBudgetManager.combineCnDb()).toBe(Number.POSITIVE_INFINITY);
    expect(LinkBudgetManager.combineCnDb(Number.POSITIVE_INFINITY, Number.POSITIVE_INFINITY)).toBe(Number.POSITIVE_INFINITY);
    expect(LinkBudgetManager.combineCnDb(12, Number.NaN, Number.NEGATIVE_INFINITY)).toBeNaN();
    expect(LinkBudgetManager.combineCnDb(12, Number.NEGATIVE_INFINITY)).toBe(Number.NEGATIVE_INFINITY);
    // Terms so large their reciprocals underflow to zero still read as unlimited
    expect(LinkBudgetManager.combineCnDb(4000, 4000)).toBe(Number.POSITIVE_INFINITY);
  });
});
