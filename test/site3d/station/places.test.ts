import { SEAT, SPOTS } from '@app/cctv/indoor/spots';
import { isAtRack1, placesFrom } from '@app/site3d/station/places';
import { CLOSE_SPOTS } from '@app/site3d/station/tags';
import { describe, expect, it } from 'vitest';

const places = SPOTS.map(({ id }) => id).filter((id) => !CLOSE_SPOTS.includes(id));

describe('places', () => {
  it('keeps the bar short', () => {
    for (const { id } of SPOTS) expect(placesFrom(id).size).toBeLessThanOrEqual(6);
  });

  it('leads to every place by walking from one to the next', () => {
    const seen = new Set(['operations']);
    for (const id of seen) for (const next of placesFrom(id)) seen.add(next);
    expect([...seen].sort()).toEqual([...places].sort());
  });

  it('always offers the computer', () => {
    for (const { id } of SPOTS) expect(placesFrom(id).has(SEAT)).toBe(true);
  });

  it('offers the units of rack 1 at rack 1 only', () => {
    expect(
      SPOTS.map(({ id }) => id)
        .filter(isAtRack1)
        .sort()
    ).toEqual(['acu', 'gpsdo', 'racks', 'redundancy', 'tx-modem']);
  });
});
