import { annex1GasAttenuationDb, clearGasTables, GAS_FREQUENCY_STEP_HZ, gasAttenuationDb, gasTableCount } from '@app/simulation/gas-loss';
import { beforeEach, describe, expect, it } from 'vitest';

/**
 * Interpolation tolerance, derived from measurement: over 600 golden-ratio elevations in 0.01-90 degrees at 1, 22.235
 * and 40 GHz and station heights 0 and 1.5 km, the worst relative error of the spline against direct Annex 1 was 9.2e-4
 * (below 1 degree, where no caller goes; 1.0e-4 above 20 degrees; 2.6e-5 from 1 to 5 degrees). The test allows
 * 0.2% or 0.005 dB, whichever is larger: inside the 0.5% target with margin for the points it does not sample.
 */
const tolerance = (exact: number): number => Math.max(0.005, 0.002 * exact);

describe('gasAttenuationDb (P.676-13 Annex 1, tabulated)', { timeout: 30_000 }, () => {
  beforeEach(() => clearGasTables());

  const frequenciesGHz = [1, 2.2, 4, 8.2, 11.7, 12.345, 14.25, 18, 20, 21.5, 22, 22.235, 23.5, 26.5, 30, 35, 38.5, 40];

  for (const heightKm of [0, 1.5]) {
    it(`matches direct Annex 1 at off-grid elevations, 1-40 GHz, station height ${heightKm} km`, () => {
      let worst = 0;
      for (const f of frequenciesGHz) {
        for (let k = 0; k < 40; k++) {
          const el = 0.7 + ((k * 0.6180339887 + f * 0.137) % 1) * 89.1; // 0.7-89.8, off the grid
          const exact = annex1GasAttenuationDb(f * 1e9, el, heightKm);
          const tabulated = gasAttenuationDb(f * 1e9, el, heightKm);
          worst = Math.max(worst, Math.abs(tabulated - exact) / exact);
          expect(Math.abs(tabulated - exact), `${f} GHz el ${el.toFixed(3)} h ${heightKm}`).toBeLessThanOrEqual(tolerance(exact));
        }
      }
      expect(worst).toBeLessThan(0.002);
    }, 60_000);
  }

  it('matches Annex 1 below 1 degree and at the ends of the elevation range', () => {
    for (const f of [1, 22.235, 40]) {
      for (const el of [0, 0.05, 0.3, 0.77, 89.99, 90]) {
        const exact = annex1GasAttenuationDb(f * 1e9, el, 0);
        expect(Math.abs(gasAttenuationDb(f * 1e9, el, 0) - exact)).toBeLessThanOrEqual(tolerance(exact));
      }
    }
  });

  it('reproduces the ITU-R P.676-13 behaviour: resonance near 22.235 GHz, more loss at lower elevation, less at altitude', () => {
    expect(gasAttenuationDb(22.235e9, 30)).toBeGreaterThan(gasAttenuationDb(15e9, 30));
    expect(gasAttenuationDb(11.7e9, 5)).toBeGreaterThan(gasAttenuationDb(11.7e9, 30));
    expect(gasAttenuationDb(22.235e9, 30, 3)).toBeLessThan(gasAttenuationDb(22.235e9, 30, 0));
    expect(gasAttenuationDb(22.235e9, 30, 0, 15)).toBeGreaterThan(gasAttenuationDb(22.235e9, 30, 0));
  });

  it('is insensitive to the 100 kHz carrier quantisation', () => {
    for (const f of [11.7e9, 22.235e9, 38.5e9]) {
      const exact = annex1GasAttenuationDb(f + GAS_FREQUENCY_STEP_HZ / 2, 20, 0);
      expect(Math.abs(gasAttenuationDb(f + GAS_FREQUENCY_STEP_HZ / 2, 20, 0) - exact)).toBeLessThanOrEqual(tolerance(exact));
    }
  });

  it('builds one table per quantised frequency and height, not per Doppler-shifted frame', () => {
    for (let i = 0; i < 200; i++) gasAttenuationDb(11.7e9 + i * 100, 30, 0.1);
    expect(gasTableCount()).toBe(1);
    gasAttenuationDb(11.7e9, 30, 0.2);
    expect(gasTableCount()).toBe(2);
  });

  it('returns 0 dB below the P.676 1 GHz floor and throws outside the elevation range or for bad input', () => {
    expect(gasAttenuationDb(137.1e6, 1)).toBe(0);
    expect(() => gasAttenuationDb(1400e9, 10)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, -1)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, 91)).toThrow(RangeError);
    expect(() => gasAttenuationDb(11.7e9, Number.NaN)).toThrow(RangeError);
    expect(() => gasAttenuationDb(Number.NaN, 10)).toThrow(RangeError);
  });
});
