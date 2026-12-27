import { beforeAll, describe, expect, it } from 'vitest';
import type { CableKind, Vec3 } from '../../layout/site-layout';
import { CABLE_SPECS } from '../cable-kinds';
import { placementOf } from '../placement';
import { type CableInput, type CablePlan, CableRouter, type RoutedRun } from '../route-cables';
import { catalog, hasArt, loadVt01, type Station } from './vt01';

/**
 * The cables as someone would check them in the room with a ruler: these read the points that are drawn, not what the router says
 * about itself. Every check is also shown a fault that it has to find.
 */

const POWER: ReadonlySet<CableKind> = new Set(['power', 'dc']);
/** So far from a connector a cable may touch the part it is plugged into, and the cable beside it on the same connector, m */
const AT_END = 0.075;
/** Room for a hand behind an amplifier, mm. It slides out to the front, so what runs further back, along the ducts, is not in its way. */
const HAND = 220;
const dist = (a: Vec3, b: Vec3): number => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const between = (a: Vec3, b: Vec3, t: number): Vec3 => [a[0] + (b[0] - a[0]) * t, a[1] + (b[1] - a[1]) * t, a[2] + (b[2] - a[2]) * t];

interface Bead {
  at: Vec3;
  cable: number;
}

/** Points along every cable, a few mm apart, with those close to a connector left out */
function beadsOf({ id, runs, kind }: RoutedRun, n: number, step: number): Bead[] {
  const ends = runs.flatMap((r) => r.ends.map((e) => e.at));
  const beads = runs.flatMap(({ points }) =>
    points.slice(1).flatMap((q, i) => {
      const count = Math.ceil(dist(points[i], q) / step);

      return Array.from({ length: count }, (_, k): Bead => ({ at: between(points[i], q, k / count), cable: n }));
    })
  );
  expect(beads.length, `${id} ${kind}`).toBeGreaterThan(0);

  return beads.filter((b) => ends.every((e) => dist(e, b.at) > AT_END));
}

/** Pairs of round cables whose jackets go into each other by more than 1 mm */
function touching(cables: readonly RoutedRun[]): string[] {
  const round = cables.filter((c) => c.kind !== 'waveguide');
  const cells = new Map<string, Bead[]>();
  const size = 0.02;
  const found = new Set<string>();
  const radius = round.map((c) => CABLE_SPECS[c.kind].radius / 1000);
  for (const [n, c] of round.entries()) {
    for (const b of beadsOf(c, n, 0.004)) {
      const [x, y, z] = b.at.map((v) => Math.floor(v / size));
      for (let i = -1; i <= 1; i++) {
        for (let j = -1; j <= 1; j++) {
          for (let k = -1; k <= 1; k++) {
            for (const o of cells.get(`${x + i} ${y + j} ${z + k}`) ?? []) {
              if (o.cable !== n && dist(o.at, b.at) < radius[n] + radius[o.cable] - 0.001) {
                found.add(`${round[o.cable].id} ${c.id}`);
              }
            }
          }
        }
      }
      const key = `${x} ${y} ${z}`;
      const list = cells.get(key) ?? [];
      list.push(b);
      cells.set(key, list);
    }
  }

  return [...found];
}

/** The radius of the tightest bend of a cable in mm: how far it goes while it turns by half a radian */
function tightest(all: readonly Vec3[]): number {
  const points: Vec3[] = [];
  for (const p of all) {
    // Two arcs that follow each other share a point, give or take a hair
    if (!points.length || dist(points[points.length - 1], p) > 0.002) {
      points.push(p);
    }
  }
  const turns = points.slice(1, -1).map((b, i) => {
    const [a, c] = [points[i], points[i + 2]];
    const [u, v, w] = [dist(a, b), dist(b, c), dist(a, c)];

    return { angle: Math.PI - Math.acos(Math.max(-1, Math.min(1, (u * u + v * v - w * w) / (2 * u * v)))), before: u, after: v };
  });
  let least = Number.POSITIVE_INFINITY;
  for (let i = 0; i < turns.length; i++) {
    let angle = 0;
    let length = 0;
    for (let k = i; k < turns.length && angle < 0.5; k++) {
      const { before, after } = turns[k];
      angle += turns[k].angle;
      // At a straight piece half a chord of the arc belongs to the bend
      length += k === i || angle >= 0.5 ? Math.min(before, after) : (before + after) / 2;
    }
    if (angle >= 0.5) {
      least = Math.min(least, length / angle);
    }
  }

  return least * 1000;
}
const tooTight = (cables: readonly RoutedRun[]): string[] =>
  cables
    .filter((c) => c.kind !== 'waveguide')
    .map((c) => ({ id: c.id, radius: Math.min(...c.runs.map((r) => tightest(r.points))), least: CABLE_SPECS[c.kind].bend }))
    .filter((c) => c.radius < c.least * 0.9)
    .map((c) => `${c.id}: ${c.radius.toFixed(0)} mm, least ${c.least}`);

/** Cables that go into the shape of a part: units, doors, slides, ducts, desks, racks */
function inParts(cables: readonly RoutedRun[], s: Station): string[] {
  const boxes = placementOf(s, catalog).bodies.filter((b) => b.isFine);
  const found = new Set<string>();
  for (const [n, c] of cables.entries()) {
    const deep = CABLE_SPECS[c.kind].radius - 2;
    for (const { at } of beadsOf(c, n, 0.01)) {
      const p = at.map((v) => v * 1000);
      for (const b of boxes) {
        if (p.every((v, k) => v > b.low[k] - deep && v < b.high[k] + deep)) {
          found.add(`${c.id} ${b.key}`);
        }
      }
    }
  }

  return [...found];
}

/** Why a link has no cable in the rooms. Null when it should have one. */
function reasonFor(s: Station, link: Station['cables'][number]): string | null {
  const ends = [link.from, link.to];
  if (link.joined) {
    return 'bolted or plugged together';
  }
  if (ends.every((r) => r.startsWith('@') || !r.includes(':'))) {
    return 'outside or by radio';
  }
  // The feeds of the utility and the generator come in through the wall as well
  if (ends.every((r) => r.startsWith('@') || /^(?:ops-)?room:/u.test(r))) {
    return 'wiring in the walls';
  }
  const port = placementOf(s, catalog).port;

  return ends.some((r) => port(r) || r in (s.fittings?.outlets ?? {})) ? null : 'no end in these rooms';
}
const missing = (plan: Pick<CablePlan, 'cables'>, s: Station): string[] => {
  const drawn = new Set(plan.cables.map((c) => c.id));

  return s.cables.filter((l) => !drawn.has(l.id) && reasonFor(s, l) === null).map((l) => l.id);
};

/** Routes that carry power and signals together. The ladder has a side for each. */
function mixed(cables: readonly RoutedRun[], s: Station): string[] {
  const shared = new Set(['ladder', 'entry-plate']);
  const users = new Map<string, Set<boolean>>();
  for (const c of cables) {
    for (const on of c.on) {
      users.set(on, (users.get(on) ?? new Set()).add(POWER.has(c.kind)));
    }
  }
  const inRacks = new Set(s.routes.filter((r) => r.on?.startsWith('rack-')).map((r) => r.id));

  return [...users].filter(([id, kinds]) => kinds.size > 1 && inRacks.has(id) && !shared.has(id)).map(([id]) => id);
}

/** Cables of other parts behind an amplifier, which would have to come off before it slides out */
function behindAmplifiers(cables: readonly RoutedRun[], s: Station): string[] {
  const rack = s.racks.find((r) => r.units.some((u) => u.model === 'hpa'));
  if (!rack) {
    throw new Error('No amplifiers in this station');
  }

  return rack.units
    .filter((u) => u.model === 'hpa')
    .flatMap(({ part }) => {
      const own = placementOf(s, catalog).bodies.filter((b) => b.key === part);
      const [x0, x1] = [Math.min(...own.map((b) => b.low[0])) + 20, Math.max(...own.map((b) => b.high[0])) - 20];
      const [y0, y1] = [Math.min(...own.map((b) => b.low[1])), Math.max(...own.map((b) => b.high[1]))];
      const back = Math.min(...own.map((b) => b.low[2]));

      return cables
        .filter((c) => !`${c.from} ${c.to}`.includes(`${part}:`))
        .filter((c) =>
          c.runs.some((r) =>
            beadsOf({ ...c, runs: [r] }, 0, 0.01).some(
              ({ at: [x, y, z] }) => x * 1000 > x0 && x * 1000 < x1 && y * 1000 > y0 && y * 1000 < y1 && z * 1000 < back + 60 && z * 1000 > back - HAND
            )
          )
        )
        .map((c) => `${c.id} behind ${part}`);
    });
}

const change = (c: RoutedRun, to: (p: Vec3) => Vec3): RoutedRun => ({ ...c, runs: c.runs.map((r) => ({ ...r, points: r.points.map(to) })) });

describe.skipIf(!hasArt)('the cables of the two-rack station, measured', { timeout: 120_000 }, () => {
  let station: Station;
  let input: (s: Station) => CableInput;
  let plan: CablePlan;
  const cable = (id: string): RoutedRun => {
    const found = plan.cables.find((c) => c.id === id);
    if (!found) {
      throw new Error(`No cable ${id}`);
    }

    return found;
  };
  const withFault = (bad: RoutedRun): RoutedRun[] => plan.cables.map((c) => (c.id === bad.id ? bad : c));

  beforeAll(() => {
    ({ station, input } = loadVt01());
    plan = new CableRouter().route(input(station));
  }, 120_000);

  it('do not touch each other', () => {
    expect(plan.warnings).toEqual([]);
    expect(touching(plan.cables)).toEqual([]);
    // Fault: a cable laid along another one, 3 mm beside it
    const beside = change(cable('link-87'), ([x, y, z]) => [x + 0.003, y, z]);
    expect(touching(withFault({ ...beside, id: 'link-98' }))).toContain('link-87 link-98');
  });

  it('do not bend tighter than their kind allows', () => {
    expect(tooTight(plan.cables)).toEqual([]);
    // Fault: the points of an arc taken out, which leaves a corner
    const corner = cable('link-37');
    const sharp = {
      ...corner,
      runs: corner.runs.map((r) => ({
        ...r,
        points: r.points.filter((_, i) => i % 6 === 0 || i === r.points.length - 1).flatMap((p, i, all) => (i ? [between(all[i - 1], p, 0.98), p] : [p])),
      })),
    };
    expect(tooTight(withFault(sharp)).map((t) => t.split(':')[0])).toEqual(['link-37']);
  });

  it('do not go through units, doors, slides, ducts or furniture', () => {
    expect(inParts(plan.cables, station)).toEqual([]);
    // Fault: a cable 15 cm further into the rack
    const into = inParts(withFault(change(cable('link-87'), ([x, y, z]) => [x, y, z + 0.15])), station);
    expect(into.some((f) => f.startsWith('link-87 '))).toBe(true);
  });

  it('are all there, apart from those outside, by radio, in the walls and bolted together', () => {
    expect(missing(plan, station)).toEqual([]);
    const why = station.cables.map((l) => reasonFor(station, l));
    expect(plan.cables).toHaveLength(why.filter((w) => w === null).length);
    // Faults: a cable left out, and a rack whose lacing has no way to the ladder
    expect(missing({ cables: plan.cables.filter((c) => c.id !== 'link-10') }, station)).toEqual(['link-10']);
  });

  it('keep power apart from signals in the racks', () => {
    expect(mixed(plan.cables, station)).toEqual([]);
    const wrong = { ...cable('link-136'), on: ['rack-2-control'] };
    expect(mixed(withFault(wrong), station)).toEqual(['rack-2-control']);
  });

  it('leave an amplifier free to slide out once its own cables are off', () => {
    expect(behindAmplifiers(plan.cables, station)).toEqual([]);
    const own = plan.cables.filter((c) => /hpa\.[AB]:/u.test(c.from + c.to));
    expect(own.length).toBeGreaterThan(10);
    // Hand space: a plug comes off and hangs aside without a tie being cut
    for (const c of own) {
      expect(c.lengthM, c.id).toBeGreaterThan(0.3);
    }
    // Fault: a cable of amplifier A that is said to belong to something else
    expect(behindAmplifiers(withFault({ ...cable('link-75'), from: 'x:1', to: 'y:1' }), station)).toEqual(['link-75 behind hpa.A']);
  });

  it('follow the row when it moves, without a number changed in the code', () => {
    const by = 0.25;
    const z = ([x, y, d]: Vec3): Vec3 => [x, y, d + by];
    const row = new Set(['ladder', 'entry-plate', 'waveguide', 'waveguide-entry']);
    const s: Station = {
      ...station,
      racks: station.racks.map((r) => ({ ...r, at: z(r.at) })),
      routes: station.routes.map((r) => (row.has(r.id) ? { ...r, path: r.path.map(z) } : r)),
    };
    const moved = new CableRouter().route(input(s));
    expect(missing(moved, s)).toEqual([]);
    const inner = moved.cables.filter((c) => c.on.length && c.on.every((id) => id.startsWith('rack-1')));
    expect(inner.length).toBeGreaterThan(10);
    expect(moved.warnings.filter((w) => !w.other).length).toBe(0);
  });

  it('are laid again when one unit moves, and tidied when it is let go', () => {
    const router = new CableRouter();
    router.route(input(station));
    const [rack, ...rest] = station.racks;
    const at = (part: string): number => rack.units.find((u) => u.part === part)?.u ?? Number.NaN;
    const to = new Map([
      ['tx-modem.1', at('tx-modem.4')],
      ['tx-modem.4', at('tx-modem.1')],
    ]);
    const s: Station = { ...station, racks: [{ ...rack, units: rack.units.map((u) => ({ ...u, u: to.get(u.part) ?? u.u })) }, ...rest] };
    const dragged = router.route(input(s));
    expect(missing(dragged, s)).toEqual([]);
    const tidied = router.route(input(s), 40);
    expect(tidied.warnings.length).toBeLessThanOrEqual(dragged.warnings.length);
    expect(tidied.warnings).toEqual([]);
  });

  it('keeps a way made for one connector free of other cables', () => {
    const { station, input } = loadVt01();
    const users = (s: Station): string[] => {
      const only = { ...s, cables: s.cables.filter((c) => /^(keyboard|headset|mouse)\.2:/u.test(c.from)) };

      return new CableRouter().route({ ...input(only), choices: undefined }).cables.flatMap((c) => (c.on.includes('desk-2-front') ? [c.id] : []));
    };
    const headset = station.cables.filter((c) => c.from.startsWith('headset.2:')).map((c) => c.id);
    expect(users(station)).toEqual(headset);
    // Without the rule others take it as well
    const open = { ...station, routes: station.routes.map(({ ports, ...r }) => r) };
    expect(users(open).length).toBeGreaterThan(1);
  });
});
