/** @file settling-checks - The checks of laying cables in small steps, one test file per station so that they run side by side */
import { describe, expect, it } from 'vitest';
import { dropUnit } from '../../editor/session';
import type { SiteLayout } from '../../layout/site-layout';
import { placementOf } from '../placement';
import { type CableInput, CableRouter, routeCables } from '../route-cables';
import { finish, inSlices } from '../steps';
import { catalog } from './vt01';

const inputOf = (layout: SiteLayout): CableInput => ({
  layout,
  placement: placementOf(layout, catalog),
  fittings: layout.fittings ?? { outlets: {}, wallSockets: {}, exits: [] },
});

/** The first rack unit with a cable, a few units up or down where it fits */
function moved(layout: SiteLayout): SiteLayout {
  for (const rack of layout.racks) {
    for (const { part } of rack.units.filter((n) => layout.cables.some((c) => c.from.startsWith(`${n.part}:`)))) {
      for (let u = 1; u < 42; u++) {
        const drop = dropUnit(layout, catalog, part, { rack: rack.id, u });
        if (drop.fit !== 'refused' && drop.layout !== layout) {
          return drop.layout;
        }
      }
    }
  }
  throw new Error('Nothing can be moved');
}

export function checkSettling(name: string, file: SiteLayout): void {
  describe(`laying the cables of ${name} in small steps`, () => {
    it('gives the cables of a fresh load, also after a drag and a laying that was dropped', { timeout: 180000 }, async () => {
      const router = new CableRouter();
      expect(await inSlices(router.settling(inputOf(file)), () => false)).toEqual(routeCables(inputOf(file)));

      const next = moved(file);
      router.drag(inputOf(next));
      let pauses = 0;
      expect(await inSlices(router.settling(inputOf(next)), () => ++pauses > 1, 1)).toBeUndefined();
      const half = router.settling(inputOf(file));
      for (let i = 0; i < 100; i++) {
        half.next();
      }
      expect(finish(router.settling(inputOf(next)))).toEqual(routeCables(inputOf(next)));
    });

    it('drags with the lanes, lengths and findings of route', { timeout: 180000 }, () => {
      const [dragged, routed] = [new CableRouter(), new CableRouter()];
      for (const router of [dragged, routed]) {
        router.settle(inputOf(file));
      }
      const input = inputOf(moved(file));
      const [a, b] = [dragged.drag(input), routed.route(input)];
      const { cables: _a, ...restA } = a;
      const { cables: _b, ...restB } = b;
      expect(restA).toEqual(restB);
      expect(a.cables.map((c) => [c.id, c.lengthM, c.on])).toEqual(b.cables.map((c) => [c.id, c.lengthM, c.on]));
    });
  });
}
