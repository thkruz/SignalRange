import { describe, expect, it } from 'vitest';
import catalog from '../../catalog/parts-catalog.json';
import gw from '../../layout/gw-01.json';
import gwCables from '../../layout/gw-01-cables.json';
import type { SiteLayout } from '../../layout/site-layout';
import vt from '../../layout/vt-01.json';
import vtCables from '../../layout/vt-01-cables.json';
import { CABLE_SPECS } from '../cable-kinds';
import { type Grip, hangFree } from '../free-parts';
import { naturalPlan } from '../natural';
import { dist, dot, type P, sub, unit } from '../path';
import { placementOf } from '../placement';
import { CableRouter } from '../route-cables';
import { enters } from '../space';

/** How far a cable may press into an edge, mm */
const DENT = 1;

const mm = (v: readonly number[]): P => [v[0] * 1000, v[1] * 1000, v[2] * 1000];

/** The line at even steps, so that what is measured does not depend on where its points are */
function sampled(line: readonly P[], step: number): P[] {
  const out: P[] = [];
  let left = 0;
  for (let i = 1; i < line.length; i++) {
    const long = dist(line[i], line[i - 1]);
    for (; left < long; left += step) {
      out.push([0, 1, 2].map((k) => line[i - 1][k] + ((line[i][k] - line[i - 1][k]) * left) / long) as unknown as P);
    }
    left -= long;
  }

  return out;
}

function tightest(line: readonly P[]): number {
  const p = sampled(line, 6);
  let radius = Number.POSITIVE_INFINITY;
  for (let i = 2; i < p.length - 2; i++) {
    const [a, b, c] = [p[i - 2], p[i], p[i + 2]];
    const sag = dist([(a[0] + c[0]) / 2, (a[1] + c[1]) / 2, (a[2] + c[2]) / 2], b);
    radius = Math.min(radius, (dist(a, c) / 2) ** 2 / (2 * sag || 1e-9));
  }

  return radius;
}

describe.each([
  ['Galway', gw, gwCables],
  ['Vermont', vt, vtCables],
])('hanging cables of %s', (_, room, cables) => {
  const layout = room as unknown as SiteLayout;
  const placement = placementOf(layout, catalog as unknown as Parameters<typeof placementOf>[1]);
  const plan = new CableRouter().route({ layout, placement, fittings: layout.fittings, choices: cables as never });
  const drawn = naturalPlan(plan, { layout, placement });
  const pairs = plan.cables.flatMap((c, n) =>
    c.runs.map((run, k) => ({ id: c.id, cable: c, routed: run.points.map(mm), run: drawn.cables[n].runs[k], line: drawn.cables[n].runs[k].points.map(mm) }))
  );

  it('ends in its plugs, in place and in direction', () => {
    for (const { id, routed, line, run } of pairs) {
      expect(dist(line[0], routed[0]), id).toBeLessThan(0.1);
      expect(dist(line[line.length - 1], routed[routed.length - 1]), id).toBeLessThan(0.1);
      // The router lets some plugs bend a little sooner, so 20 degrees over the first points are allowed
      for (const e of run.ends) {
        const way = dist(line[0], mm(e.at)) < 1 ? unit(sub(line[1], line[0])) : unit(sub(line[line.length - 2], line[line.length - 1]));
        expect(dot(way, e.out), id).toBeGreaterThan(0.93);
      }
    }
  });

  it('keeps the bend radius of its kind', () => {
    const tight = pairs
      // A cable that comes out of the wall turns where the router says
      .filter(({ cable, run }) => cable.kind !== 'waveguide' && run.ends.length === 2)
      .filter(({ cable, routed, line }) => tightest(line) < 0.9 * Math.min(CABLE_SPECS[cable.kind].bend, tightest(routed)))
      .map(({ id }) => id);
    expect(tight).toEqual([]);
  });

  it('does not go through a unit', () => {
    const shaped = new Set(placement.bodies.filter((b) => b.isFine).map((b) => b.key));
    const solid = placement.bodies.filter((b) => !b.key.endsWith(' front') && (b.isFine || !shaped.has(b.key)));
    const inside: string[] = [];
    for (const { id, routed, line } of pairs) {
      const ends = [line[0], line[line.length - 1]];
      const points = sampled(line, 6).filter((p) => ends.every((e) => dist(e, p) > 60));
      const near = solid.filter((b) => points.some((p) => p.every((v, k) => v > b.low[k] && v < b.high[k])));
      for (const b of near) {
        // The box a little smaller: a cable that lies on an edge is not in the unit
        if (points.some((p) => enters(b, p, p, -DENT)) && !routed.some((p, i) => i && enters(b, routed[i - 1], p, 0))) {
          inside.push(`${id} in ${b.key}`);
        }
      }
    }
    expect(inside).toEqual([]);
  }, 30000);

  it('gives the same shapes each time and leaves the plan as it was', () => {
    const before = JSON.stringify(plan);
    expect(naturalPlan(plan, { layout, placement })).toEqual(drawn);
    expect(JSON.stringify(plan)).toBe(before);
  });
});

describe('a cable that is routed around a corner in the air', () => {
  // Along x, then down, held only at both ends
  const points = Array.from({ length: 101 }, (_, i): P => (i <= 50 ? [i * 12, 1500, 0] : [600, 1500 - (i - 50) * 12, 0]));
  const grip = points.map((_, i): Grip => (i < 3 || i > 97 ? 'fixed' : 'free'));
  const [line] = hangFree([{ points, grip, radius: 2.6, bend: 21, stiff: 0.2, slack: 0.02 }], []);

  it('turns less than 45 degrees in 100 mm', () => {
    for (let i = 9; i < line.length - 9; i++) {
      const [a, b] = [unit(sub(line[i - 3], line[i - 5])), unit(sub(line[i + 5], line[i + 3]))];
      expect(dot(a, b), `at ${line[i].map(Math.round)}`).toBeGreaterThan(Math.SQRT1_2);
    }
  });

  it('keeps its ends and is a little longer than the shortest curve', () => {
    const long = line.reduce((sum, p, i) => sum + (i ? dist(p, line[i - 1]) : 0), 0);
    expect(line[0]).toEqual(points[0]);
    expect(line[100]).toEqual(points[100]);
    expect(long).toBeGreaterThan(dist(points[0], points[100]) * 1.02);
    expect(long).toBeLessThan(1200);
  });
});

it('does not fold a cable that has to turn sharply at its end into waves', () => {
  const layout = gw as unknown as SiteLayout;
  const placement = placementOf(layout, catalog as unknown as Parameters<typeof placementOf>[1]);
  const plan = new CableRouter().route({ layout, placement, fittings: layout.fittings, choices: gwCables as never });
  const [cable] = naturalPlan(plan, { layout, placement }).cables.filter((c) => c.id === 'link-21');
  // The drop behind the rack from the network bar to the power supply at the bottom
  const drop = sampled(
    cable.points.map(mm).filter((p) => p[1] < 540 && p[1] > 200),
    12
  );
  let turned = 0;
  for (let i = 2; i < drop.length; i++) {
    turned += Math.acos(Math.min(1, dot(unit(sub(drop[i - 1], drop[i - 2])), unit(sub(drop[i], drop[i - 1])))));
  }
  expect(turned).toBeLessThan(2.5);
});
