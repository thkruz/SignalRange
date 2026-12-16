import { describe, expect, it } from 'vitest';
import { mismatchLossDb } from '../../../src/ham/rf/antenna-model';

/** Characterization of mismatchLossDb: -10log10(1 - m^2) with m clamped to [0, 0.99]. */
const POINTS: ReadonlyArray<readonly [number, number]> = [
  [0.1, 0.043648054],
  [0.2, 0.177287669],
  [1 / 3, 0.511525224],
  [0.5, 1.249387366],
  [0.8, 4.436974992],
];

describe('mismatchLossDb characterization', () => {
  it('is 0 for a perfect match', () => {
    expect(mismatchLossDb(0) + 0).toBe(0);
  });

  it.each(POINTS)('|G| = %f', (g, expected) => {
    expect(mismatchLossDb(g)).toBeCloseTo(expected, 6);
  });

  it('clamps above 0.99 (|G| = 0.99, 1, 5 and Infinity all give the 0.99 value)', () => {
    const cap = mismatchLossDb(0.99);
    expect(cap).toBeCloseTo(-10 * Math.log10(1 - 0.99 ** 2), 9);
    for (const g of [1, 5, Number.POSITIVE_INFINITY]) expect(mismatchLossDb(g)).toBe(cap);
  });

  it('clamps negative magnitude to 0 and passes NaN through', () => {
    expect(mismatchLossDb(-0.5) + 0).toBe(0);
    expect(mismatchLossDb(Number.NaN)).toBeNaN();
  });
});
