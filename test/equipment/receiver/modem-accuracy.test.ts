/**
 * Accuracy of the modem math (phase 51 integration): erfc, clipping SDR and ADC quantization SNR against
 * independent references. Each expected value is derived outside the code under test.
 */
import { describe, expect, it } from 'vitest';
import { clippingSdrLinear, quantizationSnrLinear } from '../../../src/equipment/receiver/adc-degradation';
import { erfc } from '../../../src/equipment/receiver/modcod';

describe('erfc', () => {
  // Published values (Abramowitz and Stegun Table 7.1 / high-precision evaluation), 16 digits.
  it.each([
    [1, 0.15729920705028513],
    [2, 0.004677734981047266],
    [3, 2.209049699858544e-5],
  ])('erfc(%d) matches the published value to 1e-12 relative', (x, expected) => {
    expect(Math.abs(erfc(x) - expected) / expected).toBeLessThan(1e-12);
  });
});

describe('clippingSdrLinear', () => {
  /** Composite sigma = 1, clip level g; direct integration of E[(y - a x)^2], with no cancellation. */
  function referenceSdr(levelDbfs: number): number {
    const g = Math.sqrt(2 * 10 ** (-levelDbfs / 10));
    const phi = (x: number) => Math.exp((-x * x) / 2) / Math.sqrt(2 * Math.PI);
    const simpson = (f: (x: number) => number, lo: number, hi: number, n = 200_000) => {
      const h = (hi - lo) / n;
      let s = f(lo) + f(hi);
      for (let i = 1; i < n; i++) s += f(lo + i * h) * (i % 2 ? 4 : 2);
      return (s * h) / 3;
    };
    const clip = (x: number) => Math.max(-g, Math.min(g, x));
    const a = simpson((x) => x * clip(x) * phi(x), -12, 12);
    const d = simpson((x) => (clip(x) - a * x) ** 2 * phi(x), -12, 12);
    return (a * a) / d;
  }

  it.each([-2, -8, -12])('at %d dBFS agrees with direct quadrature to 1e-6 relative', (level) => {
    const expected = referenceSdr(level);
    expect(Math.abs(clippingSdrLinear(level) - expected) / expected).toBeLessThan(1e-6);
  });
});

describe('quantizationSnrLinear', () => {
  it('uses the exact ideal SQNR 20 log10(2) N + 10 log10(1.5) for a full-scale sine', () => {
    // 8 bit: 6.020599913 x 8 + 1.760912591 = 49.92571190 dB; in-band share Rs/(fs/2) = 30e6/100e6 = 0.3
    const expectedDb = 49.9257119 - 10 * Math.log10(0.3);
    const cfg = { targetLevel_dBFS: -8, clipThreshold_dBFS: -2, quantizationThreshold_dBFS: -20, fullScale_dBm: -22, enob: 8, sampleRate_Hz: 200e6 };
    const got = 10 * Math.log10(quantizationSnrLinear(0, 30e6, cfg as never));
    expect(got).toBeCloseTo(expectedDb, 4);
  });
});
