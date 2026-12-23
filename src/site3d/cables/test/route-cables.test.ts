import { describe, expect, it } from 'vitest';
import { CABLE_SPECS } from '../cable-kinds';
import { plugFor } from '../connectors';
import { coaxLossDb, extraLossDb } from '../loss';
import { type CableInput, type CablePlan, CableRouter, type RoutedRun, routeCables } from '../route-cables';
import { room, tray } from './fixture';

const byId = (plan: CablePlan, id: string): RoutedRun => {
  const run = plan.cables.find((c) => c.id === id);
  if (!run) {
    throw new Error(`${id} was not routed`);
  }

  return run;
};
const LINKS = [0, 1, 2, 3].map((i) => [`c${i}`, `left:${i}`, `right:${i}`, 'lan'] as const);

/** Smallest distance between the center lines of two cables, meters */
function closest(a: RoutedRun, b: RoutedRun): number {
  let least = Number.POSITIVE_INFINITY;
  const dense = (r: RoutedRun): number[][] =>
    r.points.flatMap((p, i) => {
      const q = r.points[Math.max(0, i - 1)];
      const n = Math.ceil(Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]) / 0.004) + 1;

      return Array.from({ length: n }, (_, k) => [0, 1, 2].map((j) => q[j] + ((p[j] - q[j]) * k) / n));
    });
  const other = dense(b);
  for (const p of dense(a)) {
    for (const q of other) {
      least = Math.min(least, Math.hypot(p[0] - q[0], p[1] - q[1], p[2] - q[2]));
    }
  }

  return least;
}

describe('cables over routes', () => {
  it('runs on a tray and not straight between its two ends', () => {
    const plan = routeCables(room(LINKS, [tray('low', 0.8, 0.3)]));
    expect(plan.warnings).toEqual([]);
    for (const c of plan.cables) {
      expect(c.on).toEqual(['low']);
      expect(c.onRoutes).toBeGreaterThan(0.8);
    }
  });

  it('gives each cable a lane of its own', () => {
    const { cables } = routeCables(room(LINKS, [tray('low', 0.8, 0.3)]));
    for (const [i, a] of cables.entries()) {
      for (const b of cables.slice(i + 1)) {
        expect(closest(a, b)).toBeGreaterThan(a.radiusM + b.radiusM - 0.001);
      }
    }
  });

  it('stacks cables when a tray is one lane wide', () => {
    const { cables } = routeCables(room(LINKS.slice(0, 2), [tray('thin', 0.8, 0.3, ['lan'], { width: 0.0075, depth: 0.045 })]));
    expect(cables[0].lanes[0].w).toBeCloseTo(cables[1].lanes[0].w, 3);
    expect(cables[0].lanes[0].d).not.toBeCloseTo(cables[1].lanes[0].d, 3);
  });

  it('moves with its tray', () => {
    const run = byId(routeCables(room(LINKS, [tray('low', 0.6, 0.4)])), 'c0');
    const middle = run.points.filter((p) => Math.abs(p[0]) < 1.5);
    for (const p of middle) {
      expect(Math.abs(p[1] - 0.6)).toBeLessThan(0.04);
    }
  });

  it('takes a nearer tray when there is one, and the other when that is gone', () => {
    const [low, near] = [tray('low', 0.5, 0.4), tray('near', 0.9, 0.2)];
    expect(byId(routeCables(room(LINKS, [low])), 'c0').on).toEqual(['low']);
    expect(byId(routeCables(room(LINKS, [low, near])), 'c0').on).toEqual(['near']);
    const router = new CableRouter();
    router.route(room(LINKS, [low, near]));
    expect(byId(router.route(room(LINKS, [low])), 'c0').on).toEqual(['low']);
  });

  it('warns and goes straight when no route takes the kind or none is near', () => {
    for (const routes of [[], [tray('mains', 0.8, 0.3, ['power'])], [tray('far', 3.5, 0.3)]]) {
      const plan = routeCables(room(LINKS.slice(0, 1), routes));
      expect(plan.warnings).toHaveLength(1);
      expect(plan.warnings[0].cable).toBe('c0');
      expect(plan.warnings[0].reason).toMatch(/straight/u);
      expect(byId(plan, 'c0').points.length).toBeGreaterThan(1);
    }
  });

  it('goes by way of routes that touch or are joined, and not over a gap', () => {
    const [a, b] = [
      tray('a', 0.8, 0.3, ['lan'], {
        path: [
          [-3, 0.8, 0.3],
          [0, 0.8, 0.3],
        ],
      }),
      tray('b', 0.8, 0.3, ['lan'], {
        path: [
          [0.02, 0.8, 0.3],
          [3, 0.8, 0.3],
        ],
      }),
    ];
    expect(byId(routeCables(room(LINKS.slice(0, 1), [a, b])), 'c0').on).toEqual(['a', 'b']);
    const apart = {
      ...b,
      path: [
        [0.5, 0.8, 0.3],
        [3, 0.8, 0.3],
      ] as const,
    };
    expect(routeCables(room(LINKS.slice(0, 1), [a, apart])).warnings).toHaveLength(1);
    expect(byId(routeCables(room(LINKS.slice(0, 1), [{ ...a, joins: ['b'] }, apart])), 'c0').on).toEqual(['a', 'b']);
  });

  it('goes through a hole that is given as one point', () => {
    const [a, b] = [
      tray('a', 0.8, 0.3, ['lan'], {
        path: [
          [-3, 0.8, 0.3],
          [-0.1, 0.8, 0.3],
        ],
        joins: ['hole'],
      }),
      tray('b', 0.8, 0.3, ['lan'], {
        path: [
          [0.1, 0.8, 0.3],
          [3, 0.8, 0.3],
        ],
        joins: ['hole'],
      }),
    ];
    const hole = tray('hole', 0, 0, ['lan'], { type: 'pass', path: [[0, 0.8, 0.3]] });
    const plan = routeCables(room(LINKS.slice(0, 1), [a, hole, b]));
    expect(plan.warnings).toEqual([]);
    expect(byId(plan, 'c0').on).toEqual(['a', 'hole', 'b']);
  });

  it('keeps the lanes of the others when a cable is added', () => {
    const routes = [tray('low', 0.8, 0.3)];
    const router = new CableRouter();
    const before = router.route(room(LINKS, routes));
    const after = router.route(room([...LINKS, ['new', 'left:4', 'right:5', 'lan']], routes));
    for (const c of before.cables) {
      expect(byId(after, c.id)).toBe(c);
    }
    expect([...router.changed]).toEqual(['new']);
  });

  it('tells how full a route is', () => {
    const routes = [tray('low', 0.8, 0.3), tray('unused', 3.5, 0.3)];
    const [one, four] = [LINKS.slice(0, 1), LINKS].map((l) => routeCables(room(l, routes)).fill);
    expect(one.low).toBeGreaterThan(0);
    expect(four.low).toBeCloseTo(one.low * 4, 0);
    expect(four.unused).toBe(0);
  });

  it('has the same answer every time', () => {
    const make = (): CableInput => room(LINKS, [tray('low', 0.8, 0.3)]);
    expect(routeCables(make())).toEqual(routeCables(make()));
  });
});

describe('plugs', () => {
  it('follow the connector of each end, not the kind of the cable', () => {
    const run = byId(routeCables(room([['x', 'left:0', 'right:4', 'lan']], [tray('low', 0.8, 0.3)])), 'x');
    expect(run.runs.flatMap((r) => r.ends.map((e) => e.plug.connector))).toEqual(['rj45', 'sma']);
  });

  it('are never made up for an unknown connector', () => {
    expect(() => plugFor('banana', 'socket', 'left:0')).toThrow(/left:0/u);
    expect(() => plugFor(undefined, 'socket', 'left:0')).toThrow(/left:0/u);
  });

  it('leave their cables room to bend', () => {
    const { cables } = routeCables(room(LINKS, [tray('low', 0.8, 0.3)]));
    for (const c of cables) {
      expect(c.bendM * 1000).toBeGreaterThanOrEqual(CABLE_SPECS[c.kind].bend - 0.5);
    }
  });
});

describe('loss of a cable, for display', () => {
  it('grows with length and frequency', () => {
    const at = (m: number, hz: number): number => coaxLossDb('rx', m, hz) ?? Number.NaN;
    expect(at(10, 150e6)).toBeCloseTo(6.1 / 3.048, 6);
    expect(at(20, 150e6)).toBeCloseTo(2 * at(10, 150e6), 6);
    expect(at(10, 1e9)).toBeGreaterThan(at(10, 450e6));
    expect(extraLossDb('rx', 10, 11.5, 150e6)).toBeCloseTo(at(1.5, 150e6), 6);
  });

  it('is unknown for cables that are not coax and for impossible values', () => {
    expect(coaxLossDb('lan', 10, 1e9)).toBeUndefined();
    expect(coaxLossDb('rx', 10, 0)).toBeUndefined();
    expect(coaxLossDb('rx', 10, Number.NaN)).toBeUndefined();
    expect(coaxLossDb('rx', -1, 1e9)).toBeUndefined();
  });
});
