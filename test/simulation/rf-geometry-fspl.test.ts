import { freeSpacePathLossDb } from '@app/simulation/rf-geometry';
import { describe, expect, it } from 'vitest';

/**
 * Characterization of the central free-space path loss (frequencyHz, distanceKm).
 * Now computed by rftk 20log10(4 pi d f / c). Before the swap it was
 * 32.45 + 20log10(d_km) + 20log10(f_MHz); the exact constant is 32.447783..., so every
 * in-domain value moved by the same -0.002216778 dB (spread < 1e-13). Expected values below
 * are the new ones; the old ones are recomputed in the offset test.
 */
const IN_DOMAIN: Array<[number, number, number]> = [
  [137000000, 500, 129.1615946517319],
  [1500000000, 500, 149.94900848971736],
  [4000000000, 500, 158.46838313516298],
  [12000000000, 500, 168.01080822955626],
  [20000000000, 500, 172.44778322188338],
  [30000000000, 500, 175.969608402997],
  [137000000, 2000, 141.20279447829114],
  [1500000000, 2000, 161.99020831627664],
  [4000000000, 2000, 170.50958296172226],
  [12000000000, 2000, 180.0520080561155],
  [20000000000, 2000, 184.48898304844263],
  [30000000000, 2000, 188.01080822955626],
  [137000000, 35786, 166.2564577169351],
  [1500000000, 35786, 187.04387155492057],
  [4000000000, 35786, 195.5632462003662],
  [12000000000, 35786, 205.10567129475945],
  [20000000000, 35786, 209.54264628708657],
  [30000000000, 35786, 213.0644714682002],
  [137000000, 384400, 186.87786214494167],
  [1500000000, 384400, 207.66527598292714],
  [4000000000, 384400, 216.18465062837276],
  [12000000000, 384400, 225.72707572276602],
  [20000000000, 384400, 230.16405071509314],
  [30000000000, 384400, 233.68587589620677],
];

const OLD_OUT_OF_DOMAIN: Array<[number, number, number]> = [
  [1000000000, 0, -Infinity],
  [1000000000, -5, NaN],
  [0, 1000, -Infinity],
  [-1000000000, 1000, NaN],
  [NaN, 1000, NaN],
  [1000000000, NaN, NaN],
  [1000000000, Infinity, Infinity],
  [Infinity, 1000, Infinity],
];

describe('freeSpacePathLossDb characterization', () => {
  it('every in-domain value differs from the old 32.45 formula by the same constant', () => {
    const oldFormula = (f: number, d: number) => 32.45 + 20 * Math.log10(d) + 20 * Math.log10(f / 1e6);
    for (const [f, d] of IN_DOMAIN) {
      expect(freeSpacePathLossDb(f, d) - oldFormula(f, d)).toBeCloseTo(-0.002216778, 8);
    }
  });

  it('in-domain values match the recorded table', () => {
    for (const [f, d, expected] of IN_DOMAIN) {
      expect(freeSpacePathLossDb(f, d)).toBeCloseTo(expected, 9);
    }
  });

  it('out-of-domain input returns what the pre-rftk code returned', () => {
    for (const [f, d, expected] of OLD_OUT_OF_DOMAIN) {
      const got = freeSpacePathLossDb(f, d);
      if (Number.isNaN(expected)) expect(got).toBeNaN();
      else expect(got).toBe(expected);
    }
  });
});
