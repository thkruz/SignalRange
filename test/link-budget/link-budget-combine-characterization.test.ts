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

/**
 * Codex audit #14/#15: rftk's combination differs from the old sum by float rounding (at most 7.1e-15 dB over these inputs).
 * mpmath at 40 digits shows both are within 4 eps of the exact value, so neither is the bit-exact one.
 * Where the old sum underflowed to +Infinity the new value is finite and exact.
 */
function expectSameToRounding(actual: number, before: number): void {
  if (before === Number.POSITIVE_INFINITY && Number.isFinite(actual)) {
    expect(actual).toBeGreaterThan(3000);
  } else if (Number.isFinite(actual) && Number.isFinite(before)) {
    expect(Math.abs(actual - before)).toBeLessThan(1e-13);
  } else {
    expect(actual).toBe(before);
  }
}

const VALUES = [-400, -60, -12.5, -3, 0, 0.001, 3.0103, 9.99, 15, 20, 31.7, 60, 120, 400, 4000, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN];

describe('LinkBudgetManager.combineCnDb characterization (rftk adoption 3)', () => {
  it('matches the earlier arithmetic to float rounding over one, two and three terms', () => {
    let cases = 0;
    for (const a of VALUES) {
      expectSameToRounding(LinkBudgetManager.combineCnDb(a), combineBefore(a));
      for (const b of VALUES) {
        expectSameToRounding(LinkBudgetManager.combineCnDb(a, b), combineBefore(a, b));
        for (const c of VALUES) {
          expectSameToRounding(LinkBudgetManager.combineCnDb(a, b, c), combineBefore(a, b, c));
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
    // Codex audit #14/#15: two 4000 dB terms no longer underflow to Infinity; mpmath 40 digits: 4000 - 10log10(2) = 3996.98970004336019
    expect(LinkBudgetManager.combineCnDb(4000, 4000)).toBe(3996.9897000433602);
  });
});
