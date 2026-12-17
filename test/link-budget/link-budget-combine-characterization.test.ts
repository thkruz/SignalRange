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
 * Terms of 4000 dB have reciprocals (1e-400) that underflow, so the old sum returned +Infinity for them.
 * Expected values below were calculated independently in mpmath at 40 digits: 4000 - 10*log10(n) for n terms of 4000 dB
 * (other terms +Infinity, which add nothing). n=2: 3996.98970004336018804786..., n=3: 3995.22878745280337562704...
 */
const MPMATH_N_TERMS_OF_4000_DB: Record<number, number> = {
  1: 4000,
  2: 3996.9897000433602,
  3: 3995.2287874528033,
};

/** Number of 4000 dB terms when every term is 4000 or +Infinity (and at least one is 4000), otherwise 0. */
function countUnderflowTerms(terms: number[]): number {
  if (!terms.every((t) => t === 4000 || t === Number.POSITIVE_INFINITY)) {
    return 0;
  }

  return terms.filter((t) => t === 4000).length;
}

// Owner-approved scoped exception 2026-12-17: rftk log-domain summation (audit #15) moves results by rounding only (max 7.1e-15 dB; mpmath shows neither old nor new consistently closer). All other validation tolerances unchanged.
function expectEquivalentWithinRounding(actual: number, before: number, terms: number[]): void {
  const underflowed = countUnderflowTerms(terms);
  if (underflowed > 0) {
    // The old sum underflowed to +Infinity; the independent mpmath value is the expectation
    expect(before).toBe(Number.POSITIVE_INFINITY);
    expect(Math.abs(actual - MPMATH_N_TERMS_OF_4000_DB[underflowed])).toBeLessThan(1e-13);
  } else if (Number.isFinite(actual) && Number.isFinite(before)) {
    expect(Math.abs(actual - before)).toBeLessThan(1e-13);
  } else {
    // NaN and +-Infinity semantics are exact
    expect(Object.is(actual, before)).toBe(true);
  }
}

const VALUES = [-400, -60, -12.5, -3, 0, 0.001, 3.0103, 9.99, 15, 20, 31.7, 60, 120, 400, 4000, Number.POSITIVE_INFINITY, Number.NEGATIVE_INFINITY, Number.NaN];

describe('LinkBudgetManager.combineCnDb characterization (rftk adoption 3)', () => {
  it('is numerically equivalent to the earlier arithmetic within floating-point rounding over one, two and three terms', () => {
    let cases = 0;
    for (const a of VALUES) {
      expectEquivalentWithinRounding(LinkBudgetManager.combineCnDb(a), combineBefore(a), [a]);
      for (const b of VALUES) {
        expectEquivalentWithinRounding(LinkBudgetManager.combineCnDb(a, b), combineBefore(a, b), [a, b]);
        for (const c of VALUES) {
          expectEquivalentWithinRounding(LinkBudgetManager.combineCnDb(a, b, c), combineBefore(a, b, c), [a, b, c]);
          cases++;
        }
      }
    }
    expect(cases).toBe(VALUES.length ** 3);
  });

  it('gives the mpmath value where the earlier sum underflowed to Infinity', () => {
    const inf = Number.POSITIVE_INFINITY;
    const cases: Array<[number[], number]> = [
      [[4000], 4000],
      [[4000, inf], 4000],
      [[inf, 4000], 4000],
      [[4000, inf, inf], 4000],
      [[inf, 4000, inf], 4000],
      [[inf, inf, 4000], 4000],
      [[4000, 4000], 3996.9897000433602],
      [[4000, 4000, inf], 3996.9897000433602],
      [[4000, inf, 4000], 3996.9897000433602],
      [[inf, 4000, 4000], 3996.9897000433602],
      [[4000, 4000, 4000], 3995.2287874528033],
    ];
    for (const [terms, expected] of cases) {
      expect(combineBefore(...terms)).toBe(inf);
      expect(Math.abs(LinkBudgetManager.combineCnDb(...terms) - expected)).toBeLessThan(1e-13);
    }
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
