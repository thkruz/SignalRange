/**
 * Expected values come from the general polarization efficiency between two elliptical polarizations, coded here
 * from Stutzman (Polarization in Electromagnetic Systems, ch. 4):
 *   rho = 1/2 + [4 rw ra + (1 - rw^2)(1 - ra^2) cos 2(dtau)] / [2 (1 + rw^2)(1 + ra^2)]
 * with signed axial ratios (same sign = same hand). The module under test uses the ideal-wave special case.
 */
import { axialRatioFromCrossPolLoss, circularPolarizationLossDb } from '@app/equipment/antenna/circular-polarization';
import { describe, expect, it } from 'vitest';

const stutzmanRho = (rw: number, ra: number, dTauRad: number) => 0.5 + (4 * rw * ra + (1 - rw * rw) * (1 - ra * ra) * Math.cos(2 * dTauRad)) / (2 * (1 + rw * rw) * (1 + ra * ra));
const lossDb = (rho: number) => -10 * Math.log10(rho);

describe('circular polarization loss', () => {
  it('matches the general elliptical formula for an ideal circular wave, both hands, any tilt', () => {
    for (const arDb of [0.5, 1, 3, 6]) {
      const r = 10 ** (arDb / 20);
      for (const tau of [0, 0.4, 1.2]) {
        expect(circularPolarizationLossDb(r, true)).toBeCloseTo(lossDb(stutzmanRho(1, r, tau)), 9);
        expect(circularPolarizationLossDb(r, false)).toBeCloseTo(lossDb(stutzmanRho(-1, r, tau)), 9);
      }
    }
  });

  it('limits: a perfect circular antenna loses nothing; a linear one loses 3.01 dB to either hand', () => {
    expect(circularPolarizationLossDb(1, true)).toBeCloseTo(0, 12);
    expect(circularPolarizationLossDb(Number.POSITIVE_INFINITY, true)).toBeCloseTo(3.0103, 4);
    expect(circularPolarizationLossDb(1e9, false)).toBeCloseTo(3.0103, 4);
  });

  it('inverts the opposite-hand loss: the axial ratio reproduces 12, 18 and 30 dB of cross-pol loss', () => {
    for (const x of [12, 18, 30]) expect(circularPolarizationLossDb(axialRatioFromCrossPolLoss(x), false)).toBeCloseTo(x, 9);
    // By hand, 12 dB: rho = 10^-1.2 = 0.063096, a = 1 - 2 rho = 0.873809, r = (1 + sqrt(1 - a^2)) / a = 1.70091, matched loss 0.28 dB
    expect(axialRatioFromCrossPolLoss(12)).toBeCloseTo(1.70091, 4);
    expect(circularPolarizationLossDb(axialRatioFromCrossPolLoss(12), true)).toBeCloseTo(0.28, 2);
  });
});
