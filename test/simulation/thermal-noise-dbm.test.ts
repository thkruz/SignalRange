import { describe, expect, it } from 'vitest';
import { thermalNoiseDbm } from '../../src/simulation/noise-model';

// Expected values are k T B by hand with k = 1.380649e-23 J/K (CODATA 2018, exact): 10 log10(k T B) + 30
describe('thermalNoiseDbm (kTB, no clamps)', () => {
  it('290 K in 1 MHz is -113.97519 dBm', () => {
    expect(thermalNoiseDbm(290, 1e6)).toBeCloseTo(10 * Math.log10(1.380649e-23 * 290 * 1e6) + 30, 9);
    expect(thermalNoiseDbm(290, 1e6)).toBeCloseTo(-113.97519, 5);
  });

  it('half a hertz is the exact value, not the 1 Hz value', () => {
    expect(thermalNoiseDbm(290, 0.5)).toBeCloseTo(10 * Math.log10(1.380649e-23 * 290 * 0.5) + 30, 9);
    expect(thermalNoiseDbm(290, 0.5)).toBeCloseTo(thermalNoiseDbm(290, 1) - 10 * Math.log10(2), 9);
  });

  it('a temperature under 1 mK is exact, not floored', () => {
    expect(thermalNoiseDbm(1e-4, 1e6)).toBeCloseTo(10 * Math.log10(1.380649e-23 * 1e-4 * 1e6) + 30, 9);
  });

  it('zero temperature or zero bandwidth is -Infinity dBm', () => {
    expect(thermalNoiseDbm(0, 1e6)).toBe(Number.NEGATIVE_INFINITY);
    expect(thermalNoiseDbm(290, 0)).toBe(Number.NEGATIVE_INFINITY);
  });

  it('a negative or NaN input throws', () => {
    expect(() => thermalNoiseDbm(-1, 1e6)).toThrow();
    expect(() => thermalNoiseDbm(290, -1)).toThrow();
    expect(() => thermalNoiseDbm(Number.NaN, 1e6)).toThrow();
    expect(() => thermalNoiseDbm(290, Number.NaN)).toThrow();
  });
});
