import { describe, expect, it } from 'vitest';
import { dropUnit, EditSession, nudgeItem } from '../../editor/session';
import type { SiteLayout } from '../../layout/site-layout';
import { type CablePlan, CableRouter, routeCables } from '../route-cables';
import { catalog, hasArt, loadVt01 } from './vt01';

const STEPS = 200;
/** A fresh load to compare with costs as much as the step, so not after each one */
const EVERY = 10;

/** Everything a plan shows, in an order that does not depend on the router's history */
const seen = (p: CablePlan): string => JSON.stringify([p.cables, p.warnings.map((w) => w.reason).sort(), p.choices, p.fill, p.ties]);

describe.skipIf(!hasArt)('the cables after moves and undo', () => {
  it('are those of a fresh load', { timeout: 600_000 }, () => {
    const { station, input } = loadVt01();
    const session = new EditSession('vt-01', station, catalog);
    const router = new CableRouter();
    router.settle(input(station));
    let seed = 20261223;
    const random = (n: number): number => {
      seed = (seed * 48271) % 2147483647;

      return seed % n;
    };
    const items = station.items.filter((i) => !i.baked).map((i) => i.part);
    const move = (layout: SiteLayout): SiteLayout | undefined => {
      if (random(3) === 0) {
        const done = nudgeItem(layout, items[random(items.length)], [(random(21) - 10) / 100, 0, (random(21) - 10) / 100]);

        return done.ok === false ? undefined : done.layout;
      }
      const units = layout.racks.flatMap((r) => r.units);
      const drop = dropUnit(layout, catalog, units[random(units.length)].part, { rack: layout.racks[random(layout.racks.length)].id, u: random(42) });

      return drop.fit === 'refused' ? undefined : drop.layout;
    };
    let compared = 0;
    for (let step = 1; step <= STEPS; ) {
      if (session.canUndo && random(3) === 0) {
        session.undo();
      } else {
        const next = move(session.layout);
        if (!next) {
          continue;
        }
        // As while it is dragged there
        router.route(input(next));
        session.apply(next);
      }
      const plan = router.settle(input(session.layout));
      if (step % EVERY === 0) {
        expect(seen(plan), `step ${step}`).toBe(seen(routeCables(input(session.layout))));
        compared++;
      }
      step++;
    }
    while (session.canUndo) {
      session.undo();
    }
    expect(seen(router.settle(input(session.layout)))).toBe(seen(routeCables(input(station))));
    expect(compared).toBe(STEPS / EVERY);
  });
});
