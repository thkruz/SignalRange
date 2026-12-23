import { cctvConditions, snowCover } from '@app/cctv/cctv-conditions';
import { cctvSiteFor } from '@app/cctv/cctv-sites';
import { ANTENNA_CONFIGS } from '@app/equipment/antenna/antenna-configs';
import { describe, expect, it } from 'vitest';

const dish = ANTENNA_CONFIGS.C_BAND_9M_VORTEK;
const site = cctvSiteFor('VT-01', 0, dish)!;
const tracker = ANTENNA_CONFIGS.KU_BAND_4M_LEO_TRACKER;
const galway = cctvSiteFor('GW-01', 0, tracker)!;
const at = (iso: string): number => Date.parse(iso);

describe('cctvSiteFor', () => {
  it.each([
    ['VT-01', dish, 'vermont'],
    ['ME-02', dish, 'maine'],
    ['GW-01', tracker, 'galway'],
    ['SH-02', tracker, 'shetland'],
  ])('watches the first dish at %s', (station, antenna, folder) => {
    const found = cctvSiteFor(station, 0, antenna)!;
    expect(found.assets).toBe(`${folder}/`);
    expect(found.cameras).toHaveLength(4);
  });

  it('has no picture of a dish that is not modeled', () => {
    expect(cctvSiteFor('VT-01', 1, dish)).toBeNull();
    expect(cctvSiteFor('XX-09', 0, dish)).toBeNull();
    expect(cctvSiteFor('GW-01', 0, dish)).toBeNull();
    expect(cctvSiteFor('VT-01', 0, undefined)).toBeNull();
  });
});

describe('cctvConditions', () => {
  it('is daylight on the morning shift and infrared at 2 AM station time', () => {
    const morning = cctvConditions(site, at('2026-02-10T08:00:00Z'), [], 0);
    const night = cctvConditions(site, at('2026-02-10T02:15:00Z'), [], 0);
    const noon = cctvConditions(site, at('2026-02-10T12:00:00Z'), [], 0);

    expect(morning).toMatchObject({ isInfrared: false, areLampsOn: false });
    expect(noon.sun.elevation).toBeGreaterThan(25);
    expect(noon.sun.azimuth).toBeCloseTo(180, -1.5);
    expect(night).toMatchObject({ isInfrared: true, areLampsOn: true });
  });

  it('lights the lamps at dusk before the camera goes to infrared', () => {
    const dusk = cctvConditions(galway, at('2027-04-10T19:45:00Z'), [], 0);
    expect(dusk).toMatchObject({ isInfrared: false, areLampsOn: true });
  });

  it('coats the yard in freezing rain, wets it in rain, and leaves it dry otherwise', () => {
    const noon = at('2026-05-10T12:00:00Z');
    expect(cctvConditions(site, noon, [{ type: 'ice', severity: 'severe' }], 0)).toMatchObject({ precipitation: 'sleet', ice: 1, wet: 1 });
    expect(cctvConditions(site, noon, [{ type: 'hail', severity: 'severe' }], 0)).toMatchObject({ precipitation: 'hail', ice: 0 });
    expect(cctvConditions(site, noon, [], 0)).toMatchObject({ precipitation: 'none', ice: 0, wet: 0 });
  });

  it('keeps the same clouds for the same moment', () => {
    const c = (): number => cctvConditions(galway, at('2027-04-10T12:00:00Z'), [], 0).clouds;
    expect(c()).toBe(c());
  });

  it('shows the strongest precipitation and closes the sky', () => {
    const c = cctvConditions(
      site,
      at('2026-05-10T12:00:00Z'),
      [
        { type: 'rain', severity: 'minor' },
        { type: 'storm', severity: 'severe' },
      ],
      9
    );

    expect(c).toMatchObject({ precipitation: 'rain', intensity: 1, overcast: 1, windMps: 9, snowCover: 0 });
  });

  it('settles snow on the ground when it snows out of season', () => {
    expect(cctvConditions(site, at('2026-05-10T12:00:00Z'), [{ type: 'snow', severity: 'minor' }], 0).snowCover).toBeGreaterThan(0.5);
  });

  it('shows fog without rain, and ignores weather a camera cannot see', () => {
    const at12 = at('2026-05-10T12:00:00Z');
    expect(cctvConditions(site, at12, [{ type: 'fog', severity: 'severe' }], 0)).toMatchObject({ precipitation: 'none', fog: 1 });
    expect(cctvConditions(site, at12, [{ type: 'solar', severity: 'severe' }], 0)).toMatchObject({ precipitation: 'none', fog: 0, overcast: 0 });
  });
});

describe('snowCover', () => {
  it('lies from December to March and is gone by May', () => {
    for (const day of ['2025-12-20', '2026-01-01', '2026-03-01']) expect(snowCover(site, new Date(day))).toBe(1);
    for (const day of ['2026-05-01', '2026-08-01', '2026-11-01']) expect(snowCover(site, new Date(day))).toBe(0);
  });

  it('does not lie at the Atlantic stations', () => {
    expect(snowCover(galway, new Date('2027-01-15'))).toBe(0);
  });
});
