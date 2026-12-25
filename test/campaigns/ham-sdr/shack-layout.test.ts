import { shackCatalog, shackLayout } from '@app/campaigns/ham-sdr/site3d/shack-layout';
import { findPart, partTransform, portInRoom } from '@app/site3d/layout/transform';
import { parseLayout } from '@app/site3d/layout/validate';
import { describe, expect, it } from 'vitest';

describe('the layout of the radio shack', () => {
  it('is valid', () => {
    const parsed = parseLayout(shackLayout, shackCatalog);
    expect(parsed.ok === false ? parsed.problems : []).toEqual([]);
  });

  it('has the seven places of the plan', () => {
    expect(shackLayout.spots.map((s) => s.id)).toEqual(['door', 'bench', 'laptop', 'connectors', 'shelf', 'window', 'mast']);
  });

  it('knows every model it places', () => {
    expect(shackLayout.items.filter((i) => !(i.model in shackCatalog)).map((i) => i.model)).toEqual([]);
  });

  it('keeps the bench, and the arms of an antenna that reach from it to the wall, clear of the furniture', () => {
    const [, top, depth] = shackCatalog['shack-bench'].size;
    const front = -0.93 + depth / 2;
    const arms = top + 0.106 + 0.0255;
    const sill = 1.04 + 0.106 + 0.0255;
    const at = (part: string) => {
      const item = shackLayout.items.find((i) => i.part === part);
      expect(item?.prop, part).toBe(true);
      const [, height] = shackCatalog[item?.model ?? ''].size;

      return { y: item?.at[1] ?? 0, z: item?.at[2] ?? 0, height };
    };
    expect(at('armchair').z - 0.5).toBeGreaterThan(front);
    const rack = at('cable-rack');
    expect(rack.y + rack.height).toBeLessThan(arms);
    expect(at('barometer').y).toBeGreaterThan(sill + 0.1);
  });

  it('puts the starting kit on the bench top', () => {
    const bench = shackLayout.items.find((i) => i.part === 'bench');
    const [w, top, d] = shackCatalog['shack-bench'].size;
    for (const part of ['laptop', 'sdr-dongle', 'sdr-transceiver']) {
      const item = shackLayout.items.find((i) => i.part === part);
      expect(item?.at[1]).toBe(top);
      expect(Math.abs((item?.at[0] ?? 9) - (bench?.at[0] ?? 0))).toBeLessThan(w / 2);
      expect(Math.abs((item?.at[2] ?? 9) - (bench?.at[2] ?? 0))).toBeLessThan(d / 2);
    }
  });

  it('finds the ports the first connections need', () => {
    for (const end of ['sdr-dongle:RF IN', 'sdr-dongle:USB', 'laptop:USB port, right', 'sdr-transceiver:ANTENNA', 'wall-plate:Antenna A']) {
      expect(portInRoom(shackLayout, shackCatalog, end).ok, end).toBe(true);
    }
    expect(findPart(shackLayout, 'whip-long.L')).toBeTruthy();
    expect(partTransform(shackLayout, shackCatalog, 'whip-long.L')).toBeTruthy();
  });
});
