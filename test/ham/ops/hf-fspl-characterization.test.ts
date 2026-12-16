import { describe, expect, it } from 'vitest';
import { fsplDb } from '../../../src/ham/ops/hf-propagation';

/** Characterization of the ham HF free-space loss: [freqMHz, distKm, dB] captured from 32.44 + 20log10(MHz) + 20log10(max(km, 0.1)). */
/**
 * Since the rftk adoption the in-domain values are the exact formula 20log10(4 pi d f / c), whose constant is
 * 32.447783 dB (old local constant 32.44), so every row moves by one offset: 32.447783 - 32.44 = 0.007783 dB
 * (measured 0.007783222, spread 2.8e-14 across all 49 rows).
 */
const OFFSET_DB = 0.007783;

const TABLE: ReadonlyArray<readonly [number, number, number]> = [
  [1.8, 0.05, 17.54545],
  [1.8, 0.1, 17.54545],
  [1.8, 1, 37.54545],
  [1.8, 50, 71.52485],
  [1.8, 500, 91.52485],
  [1.8, 3000, 107.087875],
  [1.8, 12000, 119.129075],
  [7, 0.05, 29.341961],
  [7, 0.1, 29.341961],
  [7, 1, 49.341961],
  [7, 50, 83.321361],
  [7, 500, 103.321361],
  [7, 3000, 118.884386],
  [7, 12000, 130.925586],
  [14, 0.05, 35.362561],
  [14, 0.1, 35.362561],
  [14, 1, 55.362561],
  [14, 50, 89.341961],
  [14, 500, 109.341961],
  [14, 3000, 124.904986],
  [14, 12000, 136.946186],
  [28, 0.05, 41.383161],
  [28, 0.1, 41.383161],
  [28, 1, 61.383161],
  [28, 50, 95.362561],
  [28, 500, 115.362561],
  [28, 3000, 130.925586],
  [28, 12000, 142.966786],
  [50, 0.05, 46.4194],
  [50, 0.1, 46.4194],
  [50, 1, 66.4194],
  [50, 50, 100.3988],
  [50, 500, 120.3988],
  [50, 3000, 135.961825],
  [50, 12000, 148.003025],
  [146, 0.05, 55.727057],
  [146, 0.1, 55.727057],
  [146, 1, 75.727057],
  [146, 50, 109.706457],
  [146, 500, 129.706457],
  [146, 3000, 145.269482],
  [146, 12000, 157.310682],
  [435, 0.05, 65.209785],
  [435, 0.1, 65.209785],
  [435, 1, 85.209785],
  [435, 50, 119.189185],
  [435, 500, 139.189185],
  [435, 3000, 154.75221],
  [435, 12000, 166.79341],
];

describe('fsplDb characterization', () => {
  it.each(TABLE)('%f MHz at %f km', (mhz, km, expected) => {
    expect(fsplDb(km, mhz * 1e6)).toBeCloseTo(expected + OFFSET_DB, 5);
  });

  it('floors distance at 0.1 km (0 and negative distances give the 0.1 km value)', () => {
    expect(fsplDb(0, 14e6)).toBe(fsplDb(0.1, 14e6));
    expect(fsplDb(-5, 14e6)).toBe(fsplDb(0.1, 14e6));
  });

  it('keeps out-of-domain results: NaN distance gives NaN, zero frequency gives -Infinity, negative frequency gives NaN', () => {
    expect(fsplDb(Number.NaN, 14e6)).toBeNaN();
    expect(fsplDb(10, 0)).toBe(Number.NEGATIVE_INFINITY);
    expect(fsplDb(10, -14e6)).toBeNaN();
  });
});
