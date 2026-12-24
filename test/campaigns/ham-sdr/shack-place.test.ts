import { shackLayout } from '@app/campaigns/ham-sdr/site3d/shack-layout';
import { shackPlace, shackRoute } from '@app/campaigns/ham-sdr/site3d/shack-place';
import type { Vec3 } from '@app/site3d/interaction/projection';
import { Object3D } from 'three';
import { describe, expect, it } from 'vitest';

const everything = new Map(shackLayout.items.map(({ part }) => [part, new Object3D()]));

describe('the shack as a place', () => {
  it('offers the radio kit and leaves the furniture alone', () => {
    const ids = shackPlace(everything)
      .parts()
      .map((p) => p.id);
    expect(ids).toEqual(expect.arrayContaining(['laptop', 'sdr-dongle', 'sdr-transceiver', 'antenna-tripod', 'wall-plate', 'mast']));
    for (const furniture of ['chair', 'clock', 'books', 'plant', 'toolbox', 'box']) expect(ids).not.toContain(furniture);
  });

  it('has each part at a spot that exists, with a name of its own', () => {
    const place = shackPlace(everything);
    const spots = place.spots.map((s) => s.id);
    const parts = place.parts();
    for (const part of parts) expect(spots).toContain(part.spot);
    expect(new Set(parts.map((p) => p.name)).size).toBe(parts.length);
    expect(parts.every((p) => p.name !== p.id)).toBe(true);
  });

  it('leaves out what could not be loaded', () => {
    expect(
      shackPlace(new Map([['laptop', new Object3D()]]))
        .parts()
        .map((p) => p.id)
    ).toEqual(['laptop']);
  });

  it('goes to the mast and back through the window, not through the wall', () => {
    const [bench, mast]: Vec3[] = [
      [0.08, 1.36, 0.2],
      [0.75, 1.4, -4.55],
    ];
    const out = shackRoute(bench, mast);
    expect(out).toHaveLength(2);
    expect(shackRoute(mast, bench)).toEqual([...out].reverse());
    for (const [x, y] of out) {
      expect(Math.abs(x - 0.1)).toBeLessThan(0.63);
      expect(Math.abs(y - 1.49)).toBeLessThan(0.43);
    }
    expect(shackRoute(bench, [1.2, 1.6, 1.12])).toEqual([]);
  });
});
