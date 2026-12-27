import { cctvConditions } from '@app/cctv/cctv-conditions';
import { type CctvSite, cctvSiteFor } from '@app/cctv/cctv-sites';
import { PassingClouds } from '@app/cctv/scene/passing-clouds';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { describe, expect, it } from 'vitest';

const [large, small] = [ANTENNA_CONFIGS.C_BAND_9M_VORTEK, ANTENNA_CONFIGS.KU_BAND_4M_LEO_TRACKER];
const SITES: [string, CctvSite][] = [
  ['VT-01', cctvSiteFor('VT-01', 0, large)!],
  ['ME-02', cctvSiteFor('ME-02', 0, large)!],
  ['GW-01', cctvSiteFor('GW-01', 0, small)!],
  ['SH-02', cctvSiteFor('SH-02', 0, small)!],
];

describe.each(SITES)('what stands about at %s', (_, { yard, dishes, vehicles, clutter, parking }) => {
  const isInside = ({ east, north }: { east: number; north: number }): boolean => east > yard.west && east < yard.east && north > yard.south && north < yard.north;
  const isOnPad = ({ east, north }: { east: number; north: number }, margin: number): boolean =>
    dishes.some((d) => Math.max(Math.abs(east - d.east), Math.abs(north - d.north)) < d.pad / 2 + margin);

  it('keeps everything inside the fence and off the antenna pads', () => {
    for (const piece of [...vehicles, ...clutter]) expect(isInside(piece), piece.name).toBe(true);
    for (const car of vehicles) expect(isOnPad(car, 1), car.name).toBe(false);
    for (const piece of clutter) expect(isOnPad(piece, 0), piece.name).toBe(false);
    expect(isInside(parking)).toBe(true);
  });

  it('has somebody on watch at every hour', () => {
    for (let hour = 0; hour < 24; hour++) {
      const here = vehicles.filter(({ shift }) => !shift || (shift[0] < shift[1] ? hour >= shift[0] && hour < shift[1] : hour >= shift[0] || hour < shift[1]));
      expect(here.length, `${hour} h`).toBeGreaterThan(0);
    }
  });

  it('never parks one car in another', () => {
    vehicles.forEach((a, i) => {
      for (const b of vehicles.slice(i + 1)) expect(Math.hypot(a.east - b.east, a.north - b.north)).toBeGreaterThan(2.4);
    });
  });
});

describe('the hour on shift', () => {
  it('follows the sun, not the clock on the console', () => {
    const [, vermont] = SITES[0];
    // The sun is some 10 minutes ahead of Eastern time here
    expect(cctvConditions(vermont, Date.parse('2026-02-10T08:00:00Z'), [], 0).hour).toBeCloseTo(8.16, 1);
    expect(cctvConditions(vermont, Date.parse('2026-02-10T23:58:00Z'), [], 0).hour).toBeLessThan(0.5);
  });
});

describe('PassingClouds', () => {
  const shaded = (cover: number, overcast = 0): number => {
    const clouds = new PassingClouds();
    clouds.set(cover, overcast);
    let sum = 0;
    for (let x = 0; x < 760; x += 19) for (let z = 0; z < 760; z += 19) sum += clouds.shade(x, z);
    return sum / 1600;
  };

  it('shades more of the ground the more cloud there is', () => {
    expect(shaded(0)).toBeLessThan(0.02);
    expect(shaded(0.7)).toBeGreaterThan(shaded(0.4));
    expect(shaded(0.4)).toBeGreaterThan(0.15);
  });

  it('casts no single shadows under a closed sky', () => {
    expect(shaded(0.7, 1)).toBe(0);
  });

  it('drifts, faster in a wind', () => {
    const [calm, windy] = [new PassingClouds(), new PassingClouds()];
    calm.tick(1, 0);
    windy.tick(1, 15);
    expect(calm.at.value.x).toBeGreaterThan(0);
    expect(windy.at.value.x).toBeGreaterThan(calm.at.value.x);
  });
});
