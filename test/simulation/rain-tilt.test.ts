import { describe, expect, it } from 'vitest';
import { rainTiltDeg, specificRainDbPerKm } from '../../src/simulation/rain-loss';

// P.838-3 tau: the rain loss a carrier sees depends on its polarization. Before this change every carrier was
// charged at tau = 0 (horizontal), overstating rain on vertical and circular carriers.
describe('rain polarization tilt', () => {
  it('maps carrier polarization and skew to the P.838-3 tilt', () => {
    expect(rainTiltDeg('H', 0)).toBe(0);
    expect(rainTiltDeg('V', 0)).toBe(90);
    expect(rainTiltDeg('H', 12)).toBe(12);
    expect(rainTiltDeg('V', -7)).toBe(83);
    expect(rainTiltDeg('RHCP', 30)).toBe(45);
    expect(rainTiltDeg('LHCP', 0)).toBe(45);
    expect(() => rainTiltDeg(null, 0)).toThrow(RangeError);
  });

  it('vertical < circular < horizontal at Ku band in heavy rain (oblate drops)', () => {
    const at = (tilt: number) => specificRainDbPerKm(12, 50, 30, tilt);
    expect(at(90)).toBeLessThan(at(45));
    expect(at(45)).toBeLessThan(at(0));
    // P.838-3 at 12 GHz, 50 mm/h, 30 deg: V/H = 0.855
    expect(at(90) / at(0)).toBeCloseTo(0.855, 3);
  });
});
