import { skyBodies } from '@app/cctv/sky-position';
import { describe, expect, it } from 'vitest';

describe('skyBodies', () => {
  it('puts the sun overhead at the equator at noon on the equinox', () => {
    expect(skyBodies(0, 0, new Date('2026-03-20T12:07:00Z')).sun.elevation).toBeGreaterThan(89);
  });

  it('puts the noon sun at 90 - latitude + 23.4 degrees on the June solstice', () => {
    const { sun } = skyBodies(53.3, 0, new Date('2026-06-21T12:02:00Z'));
    expect(sun.elevation).toBeCloseTo(90 - 53.3 + 23.44, 1);
    expect(sun.azimuth).toBeCloseTo(180, 0);
  });

  it('puts the moon over the sun in the eclipse of 12 August 2026 at A Coruna', () => {
    const { sun, moon, moonLit } = skyBodies(43.37, -8.4, new Date('2026-08-12T18:28:00Z'));
    expect(Math.abs(sun.elevation - moon.elevation)).toBeLessThan(0.5);
    expect(Math.abs(sun.azimuth - moon.azimuth)).toBeLessThan(0.5);
    expect(moonLit).toBeLessThan(0.001);
  });

  it('shows a full moon opposite the sun in the lunar eclipse of 3 March 2026', () => {
    expect(skyBodies(20, -155, new Date('2026-03-03T11:34:00Z')).moonLit).toBeGreaterThan(0.999);
  });
});
