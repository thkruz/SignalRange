import { Atmosphere, lightThroughAir } from '@app/cctv/scene/atmosphere';
import { describe, expect, it } from 'vitest';

describe('Atmosphere', () => {
  it('reddens and dims sunlight toward the horizon', () => {
    const [highRed, , highBlue] = lightThroughAir(60);
    const [lowRed, , lowBlue] = lightThroughAir(3);
    expect(lowRed).toBeLessThan(highRed);
    expect(lowBlue / lowRed).toBeLessThan(highBlue / highRed);
  });

  it('makes a blue sky by day and a dark one at night', () => {
    const air = new Atmosphere();
    air.update({ azimuth: 180, elevation: 50 }, 1, true, 0.01);
    expect(air.ambient.z).toBeGreaterThan(air.ambient.x);
    const day = air.ambient.y;
    air.update({ azimuth: 0, elevation: -30 }, 1, true, 0.01);
    expect(air.ambient.y).toBeLessThan(day * 0.2);
    for (const v of [...air.ambient, ...air.horizon, ...air.direct]) expect(Number.isFinite(v)).toBe(true);
  });
});
